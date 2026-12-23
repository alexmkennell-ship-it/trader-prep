# Cloudflare Autopilot deployment

This is an isolated private Worker, not a modification to the public TraderPrep site. Uses a single SQLite-backed Durable Object for state and a 120-day private journal, plus a weekday once-per-minute UTC Cron Trigger. The stock desk exposes a bearer-protected route on workers.dev. Preview URLs remain disabled. The first deployment uses CHECK mode; it will never submit orders in that mode. The Cloudflare Free plan supports SQLite Durable Objects, subject to its current quotas. Provider API usage and OPRA subscriptions may cost money.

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

## Paper Trading stock desk

The authenticated POST /desk route on workers.dev is for the TraderPrep app only. Other routes return 404. Cron and the original options runner remain separate from browser requests. CHECK and NO are the deployed defaults. Production secrets must be encrypted. Revoke or rotate credentials previously stored in plaintext. Never paste provider keys into the app.

1. Set ALPACA_PAPER_KEY and ALPACA_PAPER_SECRET for a dedicated simulated account. Set OPENAI_API_KEY for AI features. Set PAPER_DESK_TOKEN to a unique random password of 32–200 ASCII characters (use a password manager). This bearer credential grants full access to the desk. Use only on trusted devices. The app holds it in memory.
2. Open Paper Trading → Alpaca Paper on the main TraderPrep site. Verify equity and positions in locked mode. Check Cloudflare logs for connectivity_passed if running the options connectivity test.
3. To permit stock paper tickets, explicitly set RUN_MODE to STOCKS and PAPER_EXECUTE to YES in production runtime settings and deploy together. A Git build can reset these to the locked defaults. Never select PAPER for stocks. PAPER is the separate legacy options runner.
4. For automatic sessions add ALPACA_PAPER_ACCOUNT_ID matching the dedicated paper account UUID. Start from flat with no open orders. Start requires an explicit in-app confirmation and permits at most two submissions over 30 minutes. Each check can cost OpenAI credits. Stop blocks new automated submissions, it does not cancel in-flight orders or flatten positions. Review outstanding orders directly at Alpaca after interruption. If a submit is ambiguous the desk blocks additional trades pending reconciliation against recent account orders. Do not retry blindly.
5. Set PAPER_EXECUTE to NO to lock orders. Stop sessions before changing configuration. No live order URL is implemented.

Practice runs entirely in the browser on fictional prices with deterministic demo decisions. It resets on reload. For local verification run node --test cloud-autopilot/desk.test.mjs.

## Fractional paper sizing

The desk accepts a $1–$250 dollar budget (default $25) for assets Alpaca marks as fractionable. Server-side sizing rounds the share quantity down to nine decimal places, uses a day-limit order, and rechecks the quote and account before submission. The desk allows at most $250 in attempted buy notional per New York calendar day, and blocks new buys at a $25 account-equity loss from the previous close. These are fixed experimental limits; the loss gate does not guarantee a maximum loss or close existing positions. Orders placed outside the desk are not included in the buy-attempt counter. Sells can review a dollar amount or the available long position. Legacy automated sessions and review tickets are invalidated when upgraded. The browser locks trading if the fractional backend is not yet available.

### OpenAI model

The Worker defaults to `gpt-6-luna` for stock AI and the options snapshot grader. It uses strict Responses API outputs with reasoning disabled. Before rollout, verify the effective `OPENAI_MODEL` in the Worker’s Variables and Secrets and that the existing OpenAI project can use Luna. Do not change trading flags or secrets as part of the model update. The MES replay does not use this model. The stock journal reports estimated standard token costs, not invoices.

### Prospective SPY market-open shadow (V76.6)

Register one fixed next weekday, 8:30–10:30 Central, before the session. Independent $50 long-only virtual portfolios use the existing closed-bar VWAP/ATR/regime rules on a fixed half-basis-point grid and sampled IEX bid/ask plus 1 bp per side. The optional AI shadow is separately authorized at registration (up to 24 requests, shared virtual exit assumptions, immutable requested model). The private stock-open Durable Object only reads market data; it has no brokerage order path. No-trade is the benchmark. Missing quotes are never filled retrospectively; an unresolved position at window close is labeled incomplete. The latest trial is retained, and stopping prevents new observations. Tests do not contact providers. Its results are exploratory and independent of the existing stock desk and registered MES study. The synthetic Luna check requires separate explicit approval and is limited to one attempt per Central day.

### V77.0 autonomous cache-only futures discovery

V77 registers an immutable set of retained, exact US-open MES/MNQ sessions,
one window per market/date. It evaluates 146 bounded, authored research
hypotheses per eligible product using the same conservative minute-bar replay,
with an additional pre-entry maximum modeled stop-loss check. A gap can still
exceed a stop; overshoots disqualify a candidate. The existing V76.8 studies
and stock paper desk are not changed. The research campaign is daily-reset
simulation, not an investable equity curve.

A weekday Worker cron processes one cached session per tick, with atomic
session/progress checkpoints. The initial launch registers automatically when
`V77_RESEARCH_AUTOSTART=YES`. If the cache is insufficient, add sessions through
the existing explicitly authorized V76.8 runner and start discovery in the lab.
A registered campaign has a 60/20/20 chronological training/validation/holdout
split; candidates and thresholds are frozen before replay. Only one eligible
training candidate is carried forward per product. Validation and holdout use
the base and higher-slippage replay independently; insufficient sample,
negative lower-bound score, risk overshoot or drawdown rejects qualification.
The later historical partition may already have been viewed by earlier studies;
passing is an exploratory candidate ONLY and requires prospectively registered
paper testing. No live or paper orders are submitted by this module.

The module makes zero new provider or model API calls, does not change existing
Databento budgets or cache limits, and cannot download missing data. Its fixed
hypothesis grid is the first phase, not an autonomous LLM strategy-authoring
service. Cache disabling requires cancellation of an active/paused campaign.
Cancellation retains the record and prevents resetting the same frozen test.

### V77.1 — AI Research Director

An isolated one-time adaptive research campaign begins only after V77 discovery reaches a terminal state. It retains the original product-specific training cutoff, never trains on the later V77 validation/holdout windows, and refuses new historical evaluation if V77 already used them. A previously empty product can register a newly populated cache snapshot. Each eligible product runs three rounds of 12 distinct hypotheses, plus representative V77 baseline replays in round one. The closed-bar rule grammar includes anchored/rolling breakouts, failed sweeps, mean reclaims, impulse and trend pullbacks. Signal, risk, entry, limit-fill and opportunity diagnostics are recorded; the next round uses training-only aggregates. Historical results remain exploratory; there is no broker or trading promotion.

AI requests use GPT-6 Luna with structured output, fixed grammar, no tools, a bounded prompt and 1,600-output-token maximum. The user-approved first campaign has a $1 total AI allowance; each request reserves $0.15 before transmission, with at most six requests, no retries after failure/uncertain usage, and deterministic adaptive fallback. This is a conservative request reservation, not a provider billing guarantee; known estimated usage and attempted requests are reported separately. No raw bars, holdout metrics, broker data or credentials are included in model prompts. No Databento downloads are made. The weekday cron processes one cached training window per tick and saves an atomic ledger. Pause/resume/cancel are authenticated; no reset of a consumed campaign or budget. The existing stock/paper behavior and data budget controls are unchanged.

Research references (motivation only): Holmberg et al. (2013), https://doi.org/10.1016/j.frl.2012.09.001; Gao et al. (2018), https://doi.org/10.1016/j.jfineco.2018.05.009; Bailey et al., https://doi.org/10.2139/ssrn.2326253. Neither the crude oil nor ETF result establishes an MES/MNQ edge in this opening-only window; fresh prospectively registered paper testing is mandatory.
