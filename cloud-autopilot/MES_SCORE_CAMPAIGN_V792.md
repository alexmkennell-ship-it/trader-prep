# V79.2 — 30 unseen MES sessions
One-time operator-authorized research campaign. A dedicated minute cron advances the
durable campaign; the existing production cron remains unchanged. It stops itself at
completion, budget exhaustion, three consecutive transient failures, uncertain
interruption, invalid usage, cache/manifest mismatch or authenticated stop.
No new market data, broker calls, or orders. Old journals and thresholds are unchanged.
The sample is the 30 latest valid cached 08:30 Chicago two-hour MES windows disjoint
from all four prior comparison and score journals; no paid call if fewer than 30 exist.
18 checkpoints per session, 540 accepted decisions, at most 630 attempts.
Score 65 + 10-point lead primary; 55/75 diagnostic only. Same cost/slippage and
same-session non-AI comparator strategies. Research is not proof of an edge.
Per-request one-cent reservation is persisted before dispatch; verified usage releases
unused reservation, but unknown charges remain fully reserved. Integer microdollar
accounting rounds verified estimates up; combined charged + uncertain reserve <= $1.
Only known transient errors retry, max three consecutively. Interrupted requests
retain full reserve and stop. Existing journals' budget controls are untouched.
The status page displays matched arms, P/L, trades, fees and drawdown in the saved
data. Session reports are retrievable under authenticated desk action
futuresMESCampaignSession with zero-based index; futuresMESCampaignStop stops permanently.
Capital model uses $500 reference, $250 assumed margin, $1 entry commission, and no
reinvestment. $100 and $200 fail the modeled entry requirement; not actual broker terms.
No live approval implied. A 30-session run needs about 9.5 hours at one tick per minute,
plus any retries or busy intervals. After completion disable the dedicated cron in a
future deployment to avoid unnecessary no-op worker invocations.
