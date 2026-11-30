# Weather and Currency Telegram Bot

An n8n workflow for current weather, a three-day forecast and currency rates. It uses the public Open-Meteo Geocoding and Forecast APIs and the open-access ExchangeRate-API (including AZN). The APIs require no keys. Telegram requires a bot token.

| Send | Expected reply |
| --- | --- |
| `/start` | Greeting and command examples |
| `/help` | All available commands with examples |
| `/weather Baku` | Baku, Azerbaijan with temperature, wind and conditions |
| `/forecast Baku` | Three city-local dates with daily lows, highs and conditions |
| `/rate usd azn` | USD-to-AZN rate and the provider's UTC update date |
| `/weather Bakuu` | City not found, with a spelling suggestion |
| `/weather` | Usage: /weather Baku |
| `/rate usd` | Usage: /rate USD AZN |
| `/rate USD ZZZ` | Usage and examples of supported codes |
| `/unknown` or `hello` | Short help reply |

Use the English city name or a spelling with equivalent diacritics. Add a two-letter country code to narrow ambiguous names, for example `/weather Paris, FR`.

## Run in n8n

1. In Telegram, open [@BotFather](https://t.me/BotFather), send `/newbot`, and follow the prompts. Keep the token in an n8n credential.
2. Open an n8n workspace. n8n Cloud provides a public HTTPS webhook. For Docker, start your HTTPS tunnel and substitute its public hostname before running:

   ```sh
   docker volume create n8n_data
   docker run --rm -it -p 127.0.0.1:5678:5678 \
     -e WEBHOOK_URL=https://YOUR-PUBLIC-TUNNEL/ -e N8N_PROXY_HOPS=1 \
     -v n8n_data:/home/node/.n8n docker.n8n.io/n8nio/n8n
   ```

   Point the tunnel at `http://localhost:5678`. Keep the tunnel running while Telegram uses its webhook. Open the self-hosted n8n editor at `http://localhost:5678`.

3. In a blank workflow, open the editor menu and choose **Import from File**. Select [workflow.json](workflow.json).
4. Create a **Telegram API** credential with your BotFather token. Select it in both **Telegram Trigger** and **Send Telegram Reply**.
5. Save and publish (or activate, depending on your n8n version). Open your bot's direct chat and try the commands above. Telegram registers one webhook per bot. Finish test-mode listening before relying on the production webhook.

## Workflow design

**Parse and Validate** normalizes input, rejects malformed arguments and builds help replies. **Route Command** switches between a direct reply, city lookup and currency lookup. **Resolve City** accepts an exact normalized name from geocoding results and uses a fuzzy result as a possible suggestion. The second weather HTTP node reads the resolved coordinates from that step. Both current conditions and the three-day forecast use those coordinates.

The three HTTP nodes have a six-second timeout. Each error output goes to **Service Unavailable**, which replies in the original chat. Response formatting nodes also check for missing or malformed provider data.

A single USD rate table gives both currency values and one update timestamp. Dividing the quote currency's USD-based rate by the base currency's USD-based rate supports any two currencies in that table. Requesting the chosen base directly would simplify the arithmetic but would spread traffic across base-specific URLs and require classifying provider errors for unsupported base codes.

## Verification

Run the dependency-free tests with Node.js 22 or later:

```sh
node --test workflow.test.cjs
```

The harness executes the exported Code nodes and follows the Switch rules and connections with HTTP fixtures. It covers the mentor's three inputs, validation of empty and malformed input, two-stage weather lookup, timeouts and API errors. It leaves live webhook delivery and credentials to the Telegram check below.

### Telegram screenshots

Live Telegram screenshots are pending a connected, published n8n workflow. Capture the replies for every row in the command table in the bot's chat and add them here. Include the misspelled city and invalid `/rate usd` screenshots.

### Check the failure route in n8n

Make a separate test copy with a separate test bot. Change a single HTTP node's URL to a deliberately unreachable host such as `https://unreachable.invalid/`, publish the copy, and send the matching command. Telegram should reply `Service unavailable, try again later`. Repeat for the other HTTP nodes as needed, then restore the original URLs.

## API and setup references

- [n8n Telegram Trigger](https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.telegramtrigger/) and [webhook troubleshooting](https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.telegramtrigger/common-issues/)
- [Telegram BotFather tutorial](https://core.telegram.org/bots/tutorial)
- [Open-Meteo Geocoding API](https://open-meteo.com/en/docs/geocoding-api) and [Forecast API](https://open-meteo.com/en/docs)
- [ExchangeRate-API Open Access](https://www.exchangerate-api.com/docs/free)
