# V77.2 — expanded research director (review only)

V77.1's training failed to establish a robust MES edge; MNQ had insufficient
cache. V77.2 is a separate, explicitly authorized research campaign. It does
not reset or replace V77.1, change stock Autopilot, place broker orders, or
download market data.

## Research scope

- Curated source summaries (citations in futures-director-v2.mjs) motivate
  compression/expansion, breakout retests, market context, volatility-normalized
  stops, and protective/time exits. They are hypotheses, not verified replication
  of professional traders or claims of profitability.
- Eight validated rule families; three rounds of 12 distinct hypotheses per
  eligible market. Fixed comparison controls are registered alongside new
  variants. AI sees compact completed training aggregates and prior V77.1
  training memory, never raw bars, model-generated executable code or later
  evaluation results.
- One explicit new allowance (0–100 cents; default UI 0); reserve 15 cents
  per attempt before request, maximum six requests, no paid retries.
  Known usage is an estimate, not a provider invoice.
- Frozen cached windows, no paid fallback, identity checks against previously
  replayed V77.1 training windows; per-session execution and trade diagnostics.
  Gross proxy adds modeled fees and slippage to observed net P&L; it is not an
  independent frictionless replay. Stop/target ambiguity uses conservative
  minute-bar ordering; stop updates apply to the following bar.
- Prior evaluation reuse is blocked when known to have occurred; other prior
  studies may have used later dates, so all historic findings remain
  exploratory. Only a frozen passing candidate gets later base/stress testing.
  Prospectively registered paper validation is still required.

## Independent review before merge

Check no-lookahead signal and protective exit timing; price gaps/stops and risk
caps; cost accounting; frozen date and data identity; complete vs provisional
ranking; protection against prior evaluation reuse and training feedback
leakage; transaction/reservation interruption and pause/cancel/resume; cache
purge guards; no changes to stock execution or V77.1 campaign; one-time new
authorization; frontend/backend contract and service-worker version.

Do not merge, deploy, launch research, or invoke paid providers until the
user separately approves after review. No expectation of profitability.
