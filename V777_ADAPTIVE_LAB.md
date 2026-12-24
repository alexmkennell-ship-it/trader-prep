# V77.7 — Adaptive Simulation Lab
Strategy Lab → Simulator → Adaptive lab. This frontend-only feature has no network,
broker, AI, historical-data, campaign, or forward-plan access. The previous manual
simulator remains under Single strategy. Backend stays at V77.6.

* Baseline: the same 20-minute / 0.1 ATR trigger / 1 ATR stop / 2R, both sides,
  across eight fixed families and four exits, plus a predeclared context router.
* The detector sees closed price/volume bars only. Its contexts are compression,
  opening momentum, trend, range, quiet, volatility shock and uncertain. Context
  thresholds and compatible families are hand-authored, not proven predictors.
* Discovery separately replays compatible family signals with fixed bracket,
  attributes executed fills to their causal context, and retains one family per
  context only if both halves have positive base and stress net and at least
  five distinct active days in each cost model. This is an exploratory gate,
  not statistical significance. Family-level risk interactions affect attribution.
* Freeze before the distinct XOR-derived verification seed is evaluated. Each
  router uses one shared replay, one contract, one daily gate and one trade cap
  (no blending of separately executed portfolios). All routers use fixed bracket
  for fair attribution. No-trade is always possible. Fixed family/exit ranks are
  retrospective; the verification result compares to the best observed fixed
  benchmark, not a prospective choice of its own exit. Shuffled signals are a
  diagnostic control, not a matched-trade statistical test.
* 100/300/1000 sessions per phase. Seed repetition reproduces, not independently
  verifies; generator assumptions remain the same. Simulated budgets reset daily;
  gap/slippage can overshoot daily gates. Full journal and results downloadable
  after both phases, no persistent automatic history or background operation.
  This is not evidence of a tradable real market edge.
