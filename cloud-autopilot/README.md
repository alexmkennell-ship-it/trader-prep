# Cloudflare Autopilot deployment

This is an isolated private Worker, not a modification to the public TraderPrep site. Uses a single SQLite-backed Durable Object for state and a 120-day private journal, plus a weekday once-per-minute UTC Cron Trigger. No public HTTP endpoint or preview URL. The first deployment uses CHECK mode; it will never submit orders in that mode. The Cloudflare Free plan supports SQLite Durable Objects, subject to its current quotas. Provider API usage and OPRA subscriptions may cost money.

## Deploy from a Windows terminal with Git and Node.js 22+

```powershell
git clone --branch autopilot-paper-lab --single-branch https://github.com/alexmkennell-ship-it/trader-prep.git trader-prep-autopilot
cd trader-prep-autopilot/cloud-autopilot
npx wrangler@4 login
npx wrangler@4 deploy
```

Review Wrangler's selected Cloudflare account and Worker name before confirming. This creates a separate Worker named trader-prep-autopilot; stop if an unrelated Worker already uses this name.

## Add encrypted Worker secrets

Use the Cloudflare dashboard: Workers & Pages > trader-prep-autopilot > Settings > Variables and Secrets. Add the following as **Secret**, not plain text, or use the CLI commands below. Paste each key only into the Cloudflare prompt, never into source files, GitHub, or chat.

```powershell
npx wrangler@4 secret put ALPACA_PAPER_KEY
npx wrangler@4 secret put ALPACA_PAPER_SECRET
npx wrangler@4 secret put OPENAI_API_KEY
```

In the dashboard, confirm RUN_MODE=CHECK, OPTION_FEED=indicative, PAPER_EXECUTE=NO. The check uses a read-only SPY chain request solely to verify connectivity; SPY is not selected for trading. It verifies Alpaca paper authentication, receipt of an options quote, and structured OpenAI response to synthetic features. It does not verify quote freshness or generate a real signal. The check attempts once every 15 minutes after an initial failure, and stops after success. Cron runs Monday–Friday UTC; trigger propagation may take several minutes.

## Verify

```powershell
npx wrangler@4 tail
```

Look for "Autopilot: connectivity_passed" in Worker logs. Errors are logged without credential values. No orders are sent. Verify the corresponding paper account remains flat. The Worker has no public dashboard or journal export endpoint yet; use Cloudflare logs for connectivity and status. For persistent logs, the Durable Object's SQLite journal holds the private data.

## Observation and later paper execution

After confirming connectivity, select an exact valid standard OCC option symbol in the Alpaca option chain and edit the Worker variables in wrangler.toml: OPTION_SYMBOL, RUN_MODE=OBSERVE, OPTION_FEED=indicative (or opra if entitled). Redeploy using npx wrangler@4 deploy. Keep PAPER_EXECUTE=NO. The feed samples one contract every minute when the market is open. These are sparse snapshots, not a comprehensive flow tape; previous quotes often become stale before the next sample, so grades/signals may be rare or absent. Delayed indicative data is observation-only. Do not equate a score with probability of profit. Check the market-data agreement before sharing derived features with an AI service.

The paper-order code is present but should remain disabled until end-to-end provider testing, forward-signal validation, and a reliable flow-data approach are complete. It requires explicit PAPER mode, PAPER_EXECUTE=YES, a fresh OPRA quote, and dedicated ALPACA_PAPER_ACCOUNT_ID secret. The experimental one-contract cap, $250 budget and three attempted entries/day apply. Limit orders may remain unfilled. Do not switch contracts while exposure exists. Manual reconciliation is required after uncertain order submission. The program has no public reset route. To stop new ticks, set RUN_MODE=OFF and deploy; if paper positions were ever enabled, supervise and close them separately in Alpaca Paper. Stopping the Worker does not liquidate positions.

Validation: seven stubbed runtime/configuration checks passed before commit. Actual Wrangler build, Cloudflare deployment, remote scheduler and provider connectivity have not been run from ChatGPT. Full flow ingestion, dashboard integration, independent matched forward baselines and fill reconciliation remain future work.

## Git-connected dashboard deployment

For the separate trader-prep-autopilot Worker, set production branch to autopilot-paper-lab, root directory to cloud-autopilot, build command empty and deploy command to npx wrangler@4 deploy. Do not point it at the repo root or select static assets. Disable preview builds. Keep the existing trader-prep site unchanged.
