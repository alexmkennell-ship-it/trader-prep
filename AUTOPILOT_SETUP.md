# TraderPrep Autopilot — forward-testing prototype

## What this is (and is not)

A Node 22+ local process that samples one explicitly selected option contract every 10 seconds during the exchange session. It records observations, applies fixed experimental gates, requests structured AI grades on qualifying fresh OPRA samples (at most one request/minute), and optionally sends one-contract limit orders to **Alpaca's paper environment only**. No live trading endpoint exists in the code. This is not a validated strategy. It samples latest snapshots, not a complete options-flow tape; side is estimated against a strictly earlier quote, and missed/ambiguous prints are possible. An AI grade is signal quality, not calibrated probability of profit.

Free indicative data is delayed and modified; it is observation-only, never accepted for broker execution. In observation mode, the runner journals snapshots but may not generate grades from delayed data. Real-time OPRA entitlement is needed for the forward signal experiment. Check Alpaca's current plan terms and market data agreement before paying or transferring data to an AI provider. The model receives only numeric derived features and the open-interest date, not keys or account details. API calls may cost money.

## Set up on your own computer

1. Create a separate paper account at https://app.alpaca.markets/ and obtain its PAPER API key and secret. Use only an empty dedicated paper account; do not use it for manual trades.
2. Get an OpenAI project API key at https://platform.openai.com/api-keys, configure billing and usage alerts. Do not paste secrets into chat, GitHub, or TraderPrep's public dashboard.
3. Install Node.js 22+, clone this repository and check out the autopilot-paper-lab branch. Select a currently valid standard OCC option symbol from Alpaca's option chain. The runner does not choose contracts automatically. Use a contract with at least seven days to expiration if testing paper orders.
4. In a private PowerShell session, enter credentials as environment variables without saving them to shell history. Example (PowerShell 7):
```powershell
$env:ALPACA_PAPER_KEY = Read-Host 'Paper API key' -MaskInput
$env:ALPACA_PAPER_SECRET = Read-Host 'Paper API secret' -MaskInput
$env:OPENAI_API_KEY = Read-Host 'OpenAI project key' -MaskInput
$env:OPTION_SYMBOL = Read-Host 'Exact OCC option symbol'
$env:OPTION_FEED = 'indicative'
$env:PAPER_EXECUTE = 'NO'
node --test test/*.test.js
node autopilot-runner.cjs --check
node autopilot-runner.cjs --once
node autopilot-runner.cjs
```
The --check command authenticates to the paper endpoint, retrieves a quote and calls the AI with synthetic features without placing any orders. The last command runs in the foreground with automatic polling; keep the computer awake, stop with Ctrl+C. No cloud job is deployed or configured. Running outside market hours logs market_closed and does not test data or AI connectivity. With an OPRA subscription, set OPTION_FEED=opra and retain PAPER_EXECUTE=NO first. Inspect several sessions of logs before enabling paper submission. The default model is gpt-4o-mini; OPENAI_MODEL can override it.

## Optional paper broker execution

Only after checking observation logs and tests, stop the runner and set:
```powershell
$env:OPTION_FEED = 'opra'
$env:ALPACA_PAPER_ACCOUNT_ID = Read-Host 'Dedicated paper account ID'
$env:PAPER_EXECUTE = 'YES'
node autopilot-runner.cjs
```
The account ID must match the ID returned by the paper account endpoint, not an account number. The fixed initial budget is $250 including a $1.30 estimated round-trip fee buffer; maximum one long standard contract and three buy attempts/day, no short sales. Limits use refreshed quotes, not market orders. Exits attempt a limit sell at the latest bid on a 20% loss/40% gain or 30 minutes before close. No new entries within 60 minutes of close or seven days of expiry. Limit exits can fail to fill; stale quotes, network outages, outstanding orders, blocked accounts, expiration or a stopped runner can leave simulated positions open. Manually supervise positions and cancel/close in Alpaca Paper dashboard as needed. Never run multiple instances, share the account, or change contract with open exposure.

## Audit and recovery

Private logs live at ~/.traderprep-autopilot/forward.jsonl, with state.json and runner.lock in the same folder. They include sampled quotes, numerical features, grades/reasons, simulated account equity and position snapshots when execution is enabled, broker order acknowledgements, and errors. They are not a verified fill ledger, and there is no live browser dashboard connection. Keep logs private; do not commit or publish them. Evaluate results across at least 60–90 days with fixed rules, realistic costs, drawdown and a matched baseline; the current forward runner does not yet automate independent rule-only or market benchmark accounts.

If a submission has an uncertain outcome the runner persists the client order ID and stops rather than retrying. Inspect that ID in the paper account before editing state or restarting. Never delete state while a position or order is open. If the runner was killed, verify it is not running before removing a stale runner.lock. Archive private logs/state before changing symbols, after all exposure has been closed. The browser replay lab is separate and imports only its documented quote schema; the forward log is not directly importable.

References: https://docs.alpaca.markets/us/reference/optionsnapshots ; https://docs.alpaca.markets/us/docs/options-trading ; https://developers.openai.com/api/docs/guides/structured-outputs

## Cloudflare option

See [Cloudflare deployment](cloud-autopilot/README.md) for the separate private Worker with scheduled checks and durable state. Do not run both versions against the same paper account.
