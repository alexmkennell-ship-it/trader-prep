# TraderPrep | Futures-first simplification plan
**Decision date:** December 28, 2026  
**Status:** Direction agreed; implementation pending
**Architecture constraint:** TraderPrep must run unattended from the hosted app without the user's laptop or NinjaTrader Desktop running.  
**Baseline:** TraderPrep V78.5 (stocks) and NinjaTrader Futures V0.2 (virtual research)

## 1. Objective

Transform TraderPrep from a collection of research engines and stock-trading tools into a focused futures research and AI-assisted simulation platform. The primary outcome is evidence of a repeatable net trading edge, not more features, trading frequency or a daily dollar target.

Keep MES as the first test market and MNQ as the secondary market. Do not authorize real-money trading, paid data purchases, new subscriptions or changes to production with this document.

## 2. Why we are changing direction

Today's results establish a useful comparison baseline, not an edge.

| December 28 trial | Closed virtual trades | Net modeled P&L |
|---|---:|---:|
| SPY, V78.5, SMA + ATR | 3 | +$0.03 |
| SPY, V78.5, Relaxed VWAP | 1 | -$0.03 |
| SPY, combined recorded trades | 4 | $0.00 |
| MES, V0.2, SMA + ATR | 2 | -$36.50 |
| MES, V0.2, Strict VWAP | 0 | $0.00 |
| MES, V0.2, rule-based regime selector | 0 | $0.00 |
| MES, V0.2, no-trade benchmark | 0 | $0.00 |

The MES run covered 120 one-minute bars (12:50–14:49 Central), with 30 warmup bars, 480 logged decisions, approximately 10-minute delayed/unverified observations, and four independent $500 virtual portfolios. SMA + ATR recorded $50.75 peak-to-trough drawdown, $4 modeled fees and $5 modeled slippage. Net P&L already includes execution costs; do not deduct them twice.

The selector avoided the two losing SMA trades, but did not make a profitable trade. Its decisions were programmed rules, not AI inference. Earlier historical MES/MNQ tests also failed to establish persistent profitability after costs. The existing engineering is valuable, but profitability remains unverified.

**Evidence:** TraderPrep_2026-12-28_Trades.csv; TraderPrep_2026-12-28_Decision_Journal.json; decisions(2).csv; status(2).csv; trades(2).csv; TraderPrepFuturesStrategy_V02.cs; the December 28 TraderPrep dashboard capture.

## 3. Scope of simplification

| Component | Decision | Implementation boundary |
|---|---|---|
| V78.5 stock application | Freeze / retain fallback | Record source commit, deployment version and settings. Do not alter or shut down production as part of planning. |
| Alpaca paper-trading integration | Retire from new edition | Archive adapter and documentation; no new futures dependency on Alpaca. |
| Stock strategies, SPY/QQQ analysis and IEX | Archive | Preserve data, source, prior results and reproducibility; exclude from default futures workflow. |
| Overlapping research engines | Consolidate | One shared replay/backtest implementation with consistent time, costs and fill rules. Keep prior engines read-only until parity is verified. |
| Automatic strategy generation and parameter search | Pause | Re-enable only against a specified research hypothesis, bounded search and reserved validation data. |
| Rigid regime routing | Simplify | Keep market features and rule-based selector as benchmarks; avoid treating the label as the final AI decision. |
| Multiple trading interfaces | Consolidate | Hosted data and virtual execution; optional NinjaTrader local comparison; existing Sites dashboard for monitoring/import/export. |
| Advanced research settings | Hide from main UI | Preserve controls in an advanced configuration interface, not the normal daily workflow. |
| Repeated batch approvals | Consolidate | One explicitly bounded campaign authorization; preserve cost limits and stop conditions. |
| Existing safeguards | Keep / strengthen | Independent risk enforcement, no-trade behavior, simulation-only lock, spend caps, journals, cost accounting and validation. |
| Historical datasets and results | Keep | Preserve provenance, cached data, original studies and version identifiers. No permanent deletion. |

## 4. Target architecture

1. **Market-data adapter:** provider-authorized MES/MNQ observations delivered to a hosted process, completed one-minute bars, timestamps, feed health, contract identity and any verified available price/volume context. Label delayed and unknown-quality feeds clearly. No real-time claims without verification.
2. **Decision engine:** AI reads only decision-time information and returns a structured buy/sell/hold proposal with concise evidence and confidence/uncertainty. Keep the rule-based engine as an independent benchmark. AI abstains or fails closed on incomplete data, malformed output, timeout or exhausted budget. AI cannot change its risk limits.
3. **Risk manager:** deterministic code enforces simulation-only mode, position limits, preapproved stop and target brackets, daily loss/trade caps, maximum acceptable data staleness, duplicate-order prevention and emergency shutdown. Existing positions must have safe management even if the AI becomes unavailable. Stops are modeled risk controls, not guarantees of fills or losses.
4. **Execution and replay:** one common decision/trade contract and a consistent virtual fill model across simulated arms. Keep next-bar or other explicitly specified causal execution, conservative cost/slippage assumptions and no look-ahead. No brokerage order submission in the initial edition.
5. **Research journal/dashboard:** preserve all decisions, rejected entries, timestamps, model/configuration, fees, slippage, trades and P&L by arm. Use the existing TraderPrep Sites dashboard for viewing/comparing/exporting results. Record missing runs and feed quality.

**Revised hosting requirement (December 28):** TraderPrep remains the phone-accessible control plane. A hosted service owns market-data collection, strategy decisions, virtual execution, risk enforcement and durable logging so sessions continue when the app is closed and the user's laptop is off. Reuse the existing Cloudflare backend where technically suitable; verify scheduling, persistence, runtime limits and data transport requirements before choosing whether an additional always-on hosted process is needed. NinjaTrader Desktop is optional for independent local trials, not a production dependency. Evaluate authorized futures data feeds (including the existing Databento research integration) and paper/simulation paths against live data availability, terms, latency and cost. A cloud futures data entitlement or broker API has not been confirmed; no subscription, paid API request or broker access is authorized by this plan. If no suitable hosted data source is available within the approved budget, retain historical replay and clearly label delayed observation instead of making laptop use mandatory or claiming live simulation. Keep all credentials server-side. Verify restart recovery, disconnect handling, deduplicated decisions, and the ability to stop a session remotely.

## 5. Initial experimental scope

Test a small fixed set of hypotheses: the user's three-consecutive-candle reversal idea (formalize exact candle direction, entry timing and exit rules before testing), trend continuation, mean reversion and opening-range breakout. Existing SMA + ATR and VWAP results remain benchmarks. Do not assume any strategy is profitable.

| Arm | Role |
|---|---|
| A — Rule-based | Fixed, documented signal rules and optional fixed regime selector |
| B — AI-assisted | AI interprets the same available market observations and proposes an action |
| C — No trade | Cash preservation benchmark, without artificial fills |

Run all arms on identical market observations, windows, cost assumptions, starting virtual capital and risk constraints. Record each arm separately, never pool portfolio results. Version and lock strategy rules, AI prompt/model and execution settings before evaluation; compare against a frozen historical holdout and prospective unseen sessions. Any revised rule starts a new comparison cohort.

Begin with delayed-feed research if that is all that is available; it is not live execution evidence. Only call a subsequent trial real-time after confirming actual timestamps, latency and feed status. Compare AI cost and latency as well as trading performance; use cached local data wherever authorized and avoid one API request per tick.

## 6. Development sequence and acceptance gates

- [ ] **Checkpoint:** inventory repository branches, dependencies, deployed versions, datasets and current settings; create a safe source checkpoint and record rollback steps. No production changes.
- [ ] **Isolate futures edition:** separate clean build/branch, hosted unattended virtual execution, documented remote start/stop and configuration, simulation-only enforcement; remove inactive stock dependencies from the new build.
- [ ] **Unify replay:** deterministic reproducibility, causal decisions, consistent net cost math, conservative fill behavior, data-gap handling and parity tests on archived benchmarks.
- [ ] **AI integration:** structured decision schema and bounded requests; keep secrets private, fail closed on outage or invalid data, log model/prompt version, latency and costs. Require explicit spending authorization before any new paid API/data use.
- [ ] **Three-arm comparison:** replay historical data and then run prospective, non-order-submitting market observations with frozen rules. Keep results traceable to run ID, source and version.
- [ ] **Dashboard:** present one clear futures workflow with remote start/stop, run status and heartbeat, independent arm results, trade logs, drawdown, costs, feed quality, AI participation and edge status; verify mobile view and imports/exports.
- [ ] **Review:** report net expectancy, P&L, trade count, win rate, drawdown, costs, exposure, performance across conditions and uncertainty. Require positive out-of-sample net expectancy and robust prospective validation against fixed baselines before considering escalation. Pre-register sample-size and risk acceptance criteria before evaluating; no trading merely because a calendar deadline arrives.
- [ ] **Separate approval:** any retirement of production services, real-time data subscription, paid API campaign, deployment or real order capability needs its own explicit authorization.

## 7. Non-negotiable constraints

- No real-money orders or live routing in the new edition.
- No automatic increase in model spending or risk limits.
- Retain existing hard budget checks, session/daily caps and approval boundaries until explicitly reviewed; stop before exceeding any cap.
- No trades simply to meet a daily profit target.
- No changing strategy parameters after every loss; preserve failed hypotheses.
- No deletion of the existing code, historical data or evidence.
- No claim of profitable edge from one session, zero trades, synthetic tests, delayed feeds or in-sample tuning.
- No unnecessary feature expansion until AI's incremental value has been tested.
- Laptop-off operation is an acceptance requirement for the hosted trial: start from TraderPrep, close the app, power down the laptop, verify continuing hosted heartbeats and decisions, reopen the app and stop the session remotely.

## 8. Decisions deferred

The new edition's release number, exact bar features, AI model/call frequency, virtual portfolio parameters, validation sample sizes, actual hosted futures feed availability, entitlements, runtime choice, and optional NinjaTrader comparison details remain to be specified before implementation. V0.3 is a proposed next futures milestone, not a deployed version.

**Success means:** a smaller, auditable system capable of answering one question fairly: does adding AI improve risk-adjusted futures performance after all costs compared with a simple fixed strategy and not trading?

**Current state:** this document records agreed direction and proposed implementation gates only. No files in the trading repository, services, deployments, brokerage settings or spending permissions were changed.

## 9. Approved scope lock — December 28, 2026

Alex agreed to these five additional product decisions:

1. **Independent AI arm.** AI independently interprets the same decision-time observations as the rule-based arm and may propose buy, sell or hold without a strategy signal prerequisite. Deterministic risk controls remain authoritative. Neither a model output nor an AI confidence score can override the protections.
2. **Separate research and paper modes.** Research can propose hypotheses and change parameters on training data; paper mode uses frozen, versioned candidates and cannot change settings mid-session. A candidate is not declared validated until it passes preregistered unseen-data gates. A separate experimental shadow cohort may compare unvalidated candidates without order submission.
3. **Five primary tabs.** Dashboard (performance and health), Paper Trading (remote start/stop and session monitoring), Research (replay and study comparison), Journal (decisions and trades), Settings (risk, market, spending controls). Advanced settings are secondary; no redundant interfaces.
4. **Post-session feedback, not self-modification.** AI may review entries, abstentions, mistakes, losses, costs and comparison results after the session, with bounded spend. It can propose changes as research hypotheses, but cannot silently modify prompts, trading rules or risk, or reclassify already-evaluated sessions as unseen.
5. **MES first.** Initial implementation and prospective comparisons focus exclusively on MES. Retain MNQ datasets and compatibility, but defer MNQ expansion until MES has reproducible, positive net out-of-sample evidence and an explicit review.

**Scope freeze:** No additional feature work until the hosted, laptop-independent, simulation-only three-arm comparison is operational and producing auditable evidence. No production deployment, paid data subscription or new paid-model campaign is authorized by this approval.

