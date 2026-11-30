const {test} = require('node:test');
const assert = require('node:assert/strict');
const flow = require('./workflow.json');

const nodes = new Map(flow.nodes.map((node) => [node.name, node]));
const geocode = {results: [
  {name: 'Baku', country: 'Azerbaijan', country_code: 'AZ', latitude: 40.38, longitude: 49.89},
]};
const cityWeather = {
  current: {temperature_2m: 14, wind_speed_10m: 22, weather_code: 3},
  daily: {
    time: ['2026-11-28', '2026-11-29', '2026-11-30'],
    weather_code: [3, 61, 0],
    temperature_2m_min: [9, 8, 7],
    temperature_2m_max: [14, 12, 13],
  },
};
const rates = {
  result: 'success', base_code: 'USD', time_last_update_unix: 1795824000,
  rates: {USD: 1, AZN: 1.7, EUR: 0.85},
};
const unavailable = 'Service unavailable, try again later';
const usage = 'Usage: /rate USD AZN';

function expression(value, current, selectNode) {
  return typeof value === 'string' && value.startsWith('={{ ')
    ? new Function('$json', '$', 'return (' + value.slice(4, -3) + ');')(current, selectNode)
    : value;
}

// Follow the exported node connections with deterministic HTTP responses.
// Telegram I/O and n8n's runtime are outside the scope of this test harness.
function run(text, responses = {}) {
  const outputs = new Map();
  const requests = [];
  const selectNode = (name) => ({first: () => ({json: outputs.get(name)})});
  let name = 'Telegram Trigger';
  let current = {message: {chat: {id: 42}, ...(text === undefined ? {} : {text})}};
  for (let steps = 0; steps < flow.nodes.length; steps++) {
    const node = nodes.get(name);
    const {parameters} = node;
    let output = 0;
    if (node.type.endsWith('.code')) {
      current = new Function('$json', '$', parameters.jsCode)(current, selectNode).json;
    } else if (node.type.endsWith('.switch')) {
      output = parameters.rules.values.findIndex(({conditions}) => {
        const [condition] = conditions.conditions;
        return expression(condition.leftValue, current, selectNode) === condition.rightValue;
      });
      assert.notEqual(output, -1, name + ' needs a matching route');
    } else if (node.type.endsWith('.httpRequest')) {
      const evaluate = (value) => expression(value, current, selectNode);
      const query = parameters.specifyQuery === 'json'
        ? evaluate(parameters.jsonQuery)
        : Object.fromEntries((parameters.queryParameters?.parameters ?? [])
          .map(({name, value}) => [name, evaluate(value)]));
      requests.push({name, url: evaluate(parameters.url), query});
      const response = responses[name];
      assert.ok(response, 'Missing fixture for ' + name);
      if (response instanceof Error) {
        assert.equal(node.onError, 'continueErrorOutput');
        assert.equal(parameters.options.timeout, 6000);
        output = 1;
        current = {error: response.message};
      } else {
        current = response;
      }
    } else if (node.type.endsWith('.telegram')) {
      return {
        text: expression(parameters.text, current, selectNode),
        chatId: expression(parameters.chatId, current, selectNode),
        requests,
      };
    }
    outputs.set(name, current);
    const next = flow.connections[name]?.main[output] ?? [];
    assert.equal(next.length, 1, name + ' must route to exactly one next node');
    name = next[0].node;
  }
  assert.fail('No Telegram reply');
}

test('export is inactive and contains no credential bindings or bot tokens', () => {
  assert.equal(flow.active, false);
  assert.ok(flow.nodes.every((node) => !Object.hasOwn(node, 'credentials')));
  assert.doesNotMatch(JSON.stringify(flow), /\b\d{6,}:[\w-]{25,}\b/);
});

test('start, help, plain text, unknown commands and non-text updates all reply', () => {
  assert.match(run('/start welcome').text, /^Hi!/);
  const help = run('/help@WeatherBot').text;
  for (const command of ['/start', '/help', '/weather Baku', '/forecast Baku', '/rate USD AZN']) {
    assert.ok(help.includes(command));
  }
  for (const input of ['hi', '/unknown', '', undefined]) {
    const reply = run(input);
    assert.match(reply.text, /Send \/help/);
    assert.equal(reply.chatId, 42);
    assert.deepEqual(reply.requests, []);
  }
});

test('missing and malformed arguments are rejected before HTTP calls', () => {
  for (const input of ['/rate', '/rate usd', '/rate USD A2N', '/rate USD AZN EUR', '/rate ßD AZN']) {
    assert.deepEqual(run(input), {text: usage, chatId: 42, requests: []});
  }
  assert.equal(run('/weather').text, 'Usage: /weather Baku');
  assert.equal(run('/forecast   ').text, 'Usage: /forecast Baku');
  assert.equal(run('/weather Baku, Azerbaijan').text, 'Usage: /weather Baku');
});

test('weather request uses the geocoder coordinates for a multiword city', () => {
  const newYork = {name: 'New York', country: 'United States', country_code: 'US', latitude: 40.71, longitude: -74.01};
  const reply = run('/WEATHER   New   York, us', {'Geocode City': {results: [newYork]}, 'Fetch Weather': cityWeather});
  assert.deepEqual(reply.requests.map(({name}) => name), ['Geocode City', 'Fetch Weather']);
  assert.equal(reply.requests[0].query.name, 'New York');
  assert.equal(reply.requests[0].query.countryCode, 'US');
  assert.equal(reply.requests[1].query.latitude, newYork.latitude);
  assert.equal(reply.requests[1].query.longitude, newYork.longitude);
  assert.match(reply.text, /New York, United States\nConditions: Overcast\nTemperature: 14 °C\nWind: 22 km\/h/);
});

test('misspelling gets City not found even with fuzzy geocoder results', () => {
  for (const results of [geocode, {generationtime_ms: 0.4}]) {
    const reply = run('/weather Bakuu', {'Geocode City': results});
    assert.match(reply.text, /^City not found.*\/weather Baku/);
    assert.equal(reply.requests.length, 1);
  }
});

test('forecast requests three days and formats exactly three rows', () => {
  const reply = run('/forecast Baku', {'Geocode City': geocode, 'Fetch Weather': cityWeather});
  assert.equal(reply.requests[1].query.forecast_days, 3);
  assert.match(reply.text, /^3-day forecast · Baku, Azerbaijan/);
  assert.equal(reply.text.match(/^2026-/gm).length, 3);
});

test('HTTP errors, timeouts and invalid API payloads get a fallback reply', () => {
  for (const failure of [new Error('HTTP 503'), new Error('ETIMEDOUT'), {unexpected: true}]) {
    assert.equal(run('/weather Baku', {'Geocode City': failure}).text, unavailable);
    assert.equal(run('/weather Baku', {'Geocode City': geocode, 'Fetch Weather': failure}).text, unavailable);
    assert.equal(run('/rate usd azn', {'Fetch Exchange Rates': failure}).text, unavailable);
  }
});

test('rates accept lowercase, use the published date and compute cross-rates', () => {
  assert.match(run('/rate usd azn', {'Fetch Exchange Rates': rates}).text,
    /^1 USD = 1\.7 AZN\nUpdated: 2026-11-28 \(UTC\)/);
  assert.match(run('/rate eur azn', {'Fetch Exchange Rates': rates}).text, /^1 EUR = 2 AZN\n/);
  assert.match(run('/rate azn azn', {'Fetch Exchange Rates': rates}).text, /^1 AZN = 1 AZN\n/);
});

test('unknown three-letter codes are rejected in either position', () => {
  for (const input of ['/rate ZZZ AZN', '/rate USD ZZZ']) {
    assert.ok(run(input, {'Fetch Exchange Rates': rates}).text.startsWith(usage));
  }
});
