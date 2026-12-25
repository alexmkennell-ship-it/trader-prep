# V77.8 — Market Regime Intelligence II

Frontend-only, browser-local synthetic practice. The April registered forward test, historical cache, paid data allowance, AI, broker and backend are not changed. V77.7 Adaptive lab and Single strategy remain available.

## Predeclared protocol

- One discovery set and three independent seeded verification sets, each 100, 300 or 1,000 generated sessions. Eight scenarios cycle in a fixed order. The three distinct seeds are XOR-derived at start.
- Closed-bar range breach over the previous 20 bars (0.1 mean-range buffer), persisting for at most three bars while the close holds beyond the breached range. Quiet/shock exclusions retained. Breakout trades must agree with breach direction. Otherwise the prior causal regime classifier applies.
- Current volume and true range confirmations each require at least 1.25 times the preceding 20-bar average. These are fixed design choices, not optimized on these verification results.
- Six independent portfolios: legacy route, breakout-aware route, same breakout-aware map with volume only, true-range only, both, and a primary map trained without planted breakout scenarios and with both filters. Every map freezes before verification. Discovery requires positive base and stress in both halves and at least five distinct active days per half at both cost levels; no eligible route means stand aside. Discovery attributions are diagnostic, because independent candidate replays share risk across contexts within each family.
- Compare each portfolio on identical sessions under base and stressed slippage. Shuffle the donor signal schedule cyclically by a nonzero seeded offset among sessions of the same generated scenario. This avoids comparing planted donor signals to unplanted paths. It is a diagnostic, not a formal significance test.
- Primary verdict considers only non-planted verification sessions. For each of three seeds: positive base and stress, base beats shuffled control, at least 20 active days, no observed base or stress daily loss gate overshoots. No selection or refit from verification.
- One contract; original $43.25 MES / $18.50 MNQ planned loss limits, $50 daily gate and three trades per day. Replay costs and next-open fills unchanged. Gaps can exceed planned risk; a gate is not a guaranteed realized loss cap.
- Report includes three sets, all/planted/non-planted metrics, all six variants, frozen policies, discovery statistics and per-session verification journals with modeled fills. Aggregate drawdown concatenates separate seeded sessions; not account equity. No interim performance.

The synthetic generator is simplified, and even non-planted scenarios can contain artificial structure. Repeated seeds reproduce an experiment, not new evidence. Synthetic performance does not establish real-world profitability or qualify candidates for the active forward study.
