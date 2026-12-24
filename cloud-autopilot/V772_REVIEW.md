# V77.2 patch: notes for independent review

Status: patches only. Not pushed, merged, deployed or launched. No paid API
request was made and no data was bought. All results below come from synthetic
prices or mocked replies; none of them says anything about real MES or MNQ.

Base commits: backend `80dfe12` (PR #83), frontend `21dcd9a` (PR #84).

## The six blockers

| # | Problem | Fix | Where to look |
|---|---|---|---|
| 1 | Zero-trade ideas ranked first | Ideas below a minimum trade count (20 in training, 10 in the discovery block, or 0.25 per session if higher) cannot lead, seed a variation, reach the AI as a leader, or be selected. Ranking uses the t-statistic | `rank` in `director-v2-stats.mjs` |
| 2 | MNQ stops capped at 8 points | Stops and triggers are multiples of each market's trailing one-minute ATR. A stop that would break the per-trade cap is skipped, never squeezed | `director-v2-rules.mjs` |
| 3 | Gates rejected real edges | Staged evidence, described below | `director-v2-stats.mjs` |
| 4 | One error ended the campaign | Temporary errors retry up to 5 times with backoff, then `stalled`. Data or policy mismatches go to `blocked`. Both resume from the last committed window with the same budget and trials | `directorTick` |
| 5 | MNQ locked to a short old plan | A market V77/V77.1 never searched uses the current cache. Searched markets keep their original split. Start shows eligibility and needs the operator to confirm the exact markets | `choosePlans`, `initialize` |
| 6 | Browser smoke test failed | Version check and action allowlists fixed; the test now drives the new panel with real backend responses | `tools/workspace-smoke.cjs` |

## Second pass: ChatGPT's findings

Each was reproduced against the first patch before being fixed.

| Finding | Reproduced | Fix |
|---|---|---|
| Interrupted AI request did not block later ones | First call left `reserved`; two more calls went out | Spending is blocked in the same write that reserves the call. It reopens only when the call's cost is confirmed and saved. An interruption at any point leaves it blocked, and Resume does not clear it |
| Random benchmark matched scheduled, not executed, trades | Candidate 166 trades (85 long); random paths averaged 112 (57 long) | Entry bars are redrawn until the executed trade count matches in every session. The candidate's own long/short trades are dealt across its sessions, so both totals match exactly |
| Missing bars could shrink validation and holdout | A candidate was accepted on 12 and 13 sessions | Only complete sessions count, before Start and again in calibration. Below 20 in either, no later date is read or marked used, and the verdict checks again |
| MNQ ceiling rose from $18.50 to $43.25 | Yes | Separate ceilings: MES $43.25, MNQ $18.50. The only alternative is MNQ $43.25, chosen by the operator at Start for that campaign |

The count-matching benchmark in row 2 has since been replaced; see the next section.

## Third pass: benchmark bias

| Finding | Reproduced | Fix |
|---|---|---|
| Benchmark trades outside the permitted window | Yes. Supplied entries were carried forward while a trade was open | A supplied signal counts only on its own bar, and the engine applies the candidate's own period and direction filters to it |
| One-way markets accepted | Yes, `drift MES 1 121 2062` | Now `inconclusive`: 10.9% of random versions match it, and direction-only trades explain about $355 of its $730 later profit |
| Matching trade counts after seeing outcomes | Bias is real in principle: wins and losses decide how many trades a day allows | Removed. Nothing is conditioned on outcomes |
| Preflight measured volatility on later windows | Yes, computed and discarded | Preflight asks for volatility in the discovery block only. Later windows get a completeness check. A test traps any other price read |

**Random-entry benchmark, redesigned.** For each session the rule's full signal list is recorded: every bar
where it fires in its window, whether or not a trade was open. That list depends on prices, not on
wins or losses. Each of 200 paths deals whole signal days to other sessions. Every path therefore has
exactly the same opportunities, times of day and long/short signals, and the engine decides what executes.
Replaying a rule through its own signal list reproduces its trades exactly (tested).

Executed trade counts can differ between the candidate and the paths, on purpose. A better strategy hits
the daily loss gate less often and so trades more. Forcing counts to match hid that.

**Direction check, new** (`directionReview`). In every session, single trades are opened long and short at
every fourth bar of the candidate's window with its stop, exits and costs. The candidate is charged that average
for each trade it made, by side. What is left must have t >= 1.5 in training and t >= 2 on later data.
For entries without skill the remainder averages zero however many trades each day allowed (Wald's identity),
so outcome-dependent trade counts do not bias it.

**Error rates with no selection.** Six rules fixed in advance, on `drift`, `random` and `changingVolDrift`, 2,160 runs
of 49 sessions: benchmark flagged 3.3% (nominal 5%), direction check 1.2% (nominal about 2.5%), both 1.1%.

The old benchmark did not over-flag the three fixed long-only rules tried on `drift` and `random` (3 of 180). Its false
acceptances appeared in full campaigns, after selection. I have not isolated how much came from the
window bug and how much from count matching.

## Research flow

1. **Calibrate.** Fingerprint every window. Measure volatility on the discovery
   block (first half of training) only. Later windows are fingerprinted, not analyzed.
2. **Three rounds of 12.** Round 1 covers all eight families. Later rounds refine up to
   three families. The generator and the AI see discovery-block figures only.
3. **Walk-forward.** Three anchored folds over the second half of training. Each fold picks its
   leader from earlier sessions. Stitched P&L must be positive.
4. **Two benchmarks.** At most 5% of 200 random versions may match the candidate, and it must beat
   simply trading the market's direction (t >= 1.5 here).
5. **Validation**, then **holdout**, each read once. The verdict pools both: t >= 2, positive under
   doubled slippage, positive holdout, profit factor >= 1.1, random benchmark <= 5%, direction check t >= 2, no daily risk overshoot.
   Both benchmarks run on later data in a separate `confirmation` pass, after the holdout result is fixed.
   Thin evidence is reported as `inconclusive`, with an estimate of the sessions needed.

A pass is still only a historical candidate. Prospective paper validation remains required.

## Risk limits versus historical drawdown

- **Operational limits** (`tradingRisk`, frozen): one contract, $50 daily loss gate, three trades, and a
  planned-loss ceiling per market: $43.25 MES, $18.50 MNQ. Both equal the largest loss PR #83 allowed there.
- **MNQ needs a decision.** At $18.50 the widest MNQ stop is 32 ticks (8 points). On synthetic prices at
  normal volatility no stop fits, so MNQ sits out: nothing tested, no later dates used. Start shows the fit on the real
  cache for both ceilings. Choosing $43.25 is the approval; it is stored with the campaign and cannot change.
- **Historical drawdown** (`drawdownReview`) compares the observed drawdown with 500 reshuffles of the
  same sessions, so it scales with sample length and flags clustered losses.
- **Account fit** is reported separately against the old $150 figure. It does not decide the verdict
  and changes no limit.

## Permanent experiment memory

`research-ledger.mjs` stores every hypothesis before it sees a price, its outcome once, and each use of
later dates. It imports V77 and V77.1 trials by copying them. Nothing in the app deletes it, including
Cancel and cache purge. Studies run by hand before V77 are not itemized. The trial count feeds a displayed
"luck alone" yardstick; it is not a formal correction. The clean test is that one frozen idea per market
meets the later dates once.

## Thresholds that changed

| Check | PR #83 | Patch |
|---|---|---|
| Training score | mean > 4.5 standard errors | t >= 1.5, plus walk-forward and benchmark |
| Later data | validation and holdout each > 2 standard errors | pooled t >= 2, holdout positive |
| Profit factor | 1.3 | 1.1 |
| Trades | 20 / 20 / 20, 100 total | 20 training, 20 later, 60 total |
| Drawdown | fixed $150 | 99th percentile of reshuffled sessions |

The statistical bar is lower in training and is replaced by two new tests. No operational limit is looser.

AI handling: a reply whose cost is known but whose content is unusable now costs that round only. A
timeout, HTTP error, unknown cost or out-of-bounds usage still blocks every later call. Reservations, the
100-cent cap, six-request limit and no-retry rule are unchanged. At most four ideas per reply are used (was six).

## Calibration

`node director-v2-calibrate.mjs <market> <MES|MNQ> <campaigns> 121 20000`, $0 AI path. The rules were settled on
seeds 1000 to 1119, 2062 and a few test seeds. The seeds below (20000 up) were run once, afterwards, and nothing was changed in response.

| Market | Product | Right answer | Accepted | Later dates used |
|---|---|---|---|---|
| profitable | MES | accept | 47 of 60 | 60 of 60 |
| profitable | MNQ | accept | 37 of 60 | 60 of 60 |
| profitableDrift | MES | accept | 50 of 60 | 59 of 60 |
| profitableVol | MES | accept | 14 of 60 | 59 of 60 |
| moderate | MES | accept | 7 of 60 | 50 of 60 |
| random | MES | reject | 0 of 200 | 42 of 200 |
| random | MNQ | reject | 0 of 200 | 76 of 200 |
| costKilled | MES | reject | 0 of 60 | 9 of 60 |
| decayed | MES | reject | 0 of 40 | 40 of 40 |
| drift | MES | reject | 0 of 150 | 49 of 150 |
| drift | MNQ | reject | 1 of 100 | 38 of 100 |
| downtrend | MES | reject | 0 of 100 | 33 of 100 |
| reversal | MES | reject | 0 of 100 | 35 of 100 |
| changingVol | MES | reject | 0 of 100 | 14 of 100 |
| changingVolDrift | MES | reject | 0 of 100 | 25 of 100 |

MNQ rows use the $43.25 ceiling. Market definitions are in `director-v2-synthetic.mjs`.

- On development seeds 1000 to 1059, `drift MES` went from 7 of 60 accepted to 0 of 60, and `profitable MES` from 48 to 53 of 60.
- `profitable` is a deliberately strong edge. `moderate` is about half as strong, and 121 sessions usually cannot confirm it.
- `profitableVol` shows a real cost of the risk cap: when volatility jumps 50% after training, MES stops often no longer
  fit $43.25, so the strategy barely trades and cannot be confirmed.
- A random market can still use up the later dates before being rejected; see the last column.

## Tests

| Check | Result |
|---|---|
| Backend module tests | 233 of 233 pass |
| Backend root tests | 22 of 22 pass |
| Frontend tests | 30 of 30 pass |
| Browser smoke, 390px and 1280px | pass |
| Old versus new replay engine, all 146 V77 candidates on 150 sessions | 21,900 of 21,900 identical |
| Separate execution model versus the engine | 20,000 sessions, 10,686 trades, 0 differences |
| Altered-future check | 4,000 runs, 0 changed decisions |
| Campaign with every ninth storage write lost | same result as an uninterrupted run |
| Largest synthetic campaign (490 windows) | at most about 60 ms CPU per tick here, largest stored value 146 KB |

The replay comparison, separate model and 4,000-run check were run outside the repo. The suite carries a
600-run lookahead test. The PR #83 test "fixed control reproduces V77.1 exactly" is gone because the fixed controls now
run on the V77.1 rule engine itself, as reference entries that can never be selected.

## Known limits

- One two-hour window of one-minute bars. Nothing here widens the data; that needs a separate decision.
- Even at $43.25, MNQ stops wider than about 81 ticks (20 points) cannot fit. In volatile periods MNQ ideas will be skipped often.
- Synthetic prices have no gaps or news. Volatility changes only in the markets named for it.
- The direction check removes the average market direction. A rule that reads each day's own trend correctly counts as skill.
- `limits` in the API response keeps its name but its fields changed. PR #83 was never deployed, so no migration is included.
- Deploy the backend before the frontend.

## Suggested review questions

1. Can any walk-forward, validation or holdout figure reach the generator or the AI prompt?
2. Can any path exceed a market's own ceiling, one contract, $50 a day or three trades, or raise MNQ without the operator choosing it?
3. Can Resume, retry or a lost write double-count a window, re-send a paid request or add budget?
4. Can later dates be read before their use is written to the ledger?
5. Are V77, V77.1 and every stock-trading path unchanged?
6. Is dealing whole signal days across sessions a fair null when volatility differs from day to day?
7. Are the thresholds above justified, and is the synthetic edge too easy?
