# V78.0 — Hypothesis Lab

Frontend-only synthetic research. Keeps V77.9 Diagnostics, V77.8 Regime Lab, V77.7 Adaptive Lab and manual simulator. No orders, API charges, cache changes, backend changes, or changes to the registered April forward test.

## Frozen protocol (from V77.9 MES seed 272491484)

Three fixed hypotheses, not selected or adjusted after verification:

1. Failed Sweep · volume confirmed, true range NOT confirmed (exclusive volume-only diagnostic bucket) · fixed bracket.
2. Opening Break · volume AND true range confirmed · trailing stop.
3. Channel Break · volume AND true range confirmed · trailing stop.

All use the original diagnostic sample: first raw family signal per session with at least ten remaining bars, regardless of context map. No search for a replacement signal when the first is unconfirmed or risk-rejected. 20-bar lookback, 0.1 ATR trigger, 1 ATR stop, 2R target; volume and true-range thresholds 1.25× trailing averages. Only one signal opportunity per independent portfolio per session. MNQ is an exploratory transfer of MES-discovered hypotheses, not independently discovered.

Three verification seeds derived from a master using new distinct XOR constants, with explicitly known prior discovery/verification paths excluded. 100, 300 or 1,000 sessions per seed; 1,000 default because rarer signals need many days. Repeating a seed is reproducibility, not new evidence. No training, configuration selection, or mid-run results. Explicit planted breakout scenario excluded from primary verdict and separately reported; other scenarios are still simplified synthetic structures.

## Controls and decision

Each fixed hypothesis compares three independent portfolios on identical paths under base and stressed slippage:
- Filtered first signal.
- Identical first signal without confirmation requirement; same exit and risk rules.
- Whole filtered schedule shifted to a different session of the same scenario via seeded bijective cyclic permutation. Donor signal metadata describes the donor, not the receiver; fills are replayed on receiver prices.
- No-trade benchmark is zero.

All three non-planted sets must independently have at least 20 active days at BOTH cost levels, positive base/stress net, beat both comparators in base/stress net (including no-trade days), and show no daily loss gate overshoots. Any failure blocks a positive verdict; insufficient activity is explicitly labeled. No automatic combination of hypotheses. These are conservative synthetic screens, not formal significance tests or proof of live edge.

Risk and replay unchanged: one contract, $43.25 MES / $18.50 MNQ planned loss, $50 daily loss gate, 3 trade/day limit (here one signal/day), same fee/slippage and next-open entry assumptions. Gaps may exceed limits. Export contains full per-session signals, fills, control donor, costs, grouped results and exact check outcomes. No persistency unless user exports.
