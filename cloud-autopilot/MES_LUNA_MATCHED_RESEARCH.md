# MES matched-model research — Luna (Jan 1, 2027)

Status: user approved research-only deployment and explicit launch January 1, 2027. No paid market data or broker orders.

## Purpose
Compare GPT-6 Luna to the original GPT-4o mini four-arm campaign. This is a model-only comparison, not a revised entry prompt or feedback-learning experiment. Both use the same cached MES windows, five-minute checkpoints, features, strict JSON schema, simulated risk settings, model output cap, and replay engine. The baseline must complete and its exact cache IDs and replay reports must still match before Luna starts. The baseline journal remains read-only; a separate Luna journal records its fingerprint, baseline model and baseline cost.

The completed baseline was verified in the authenticated dashboard: 90/90 decisions, five of five windows complete, $0.0064 recorded AI cost (rounded), zero AI trades. Fixed-rule results: SMA -$11.00, strict VWAP and regime selector $0.00, reversal -$155.75, continuation -$84.00. The original cloud journal is not reset.

## Controls
- Model: `gpt-6-luna`; Responses API, reasoning effort none, no temperature, store false, strict JSON schema, default processing tier; no tools.
- Cost: standard short-context rates USD $0.10 input, $0.01 cached input, $0.125 cache write and $0.50 output per million tokens. Reference: https://developers.openai.com/api/docs/models/gpt-6-luna
- Reserve one cent before each request, hard $1 reservation ceiling, max 90 decisions across five complete 120-minute windows. Validate response model, completed output, tier, token counts, usage and schema. Unknown cost or interruption blocks further requests; no automatic AI retry.
- Reads existing data only. No provider download or broker order calls. Same futures mutex. Separate one-shot cloud timer, with explicit authenticated launch; no Luna cron autostart.
- `MES_AI_LUNA_20270101 = "YES"` authorizes the separate study; it still requires an explicit launch. Existing GPT-4o mini campaign, production stock behavior and risk controls stay unchanged.
- Authenticated endpoints: `futuresMESLunaStatus`, `futuresMESLunaAdvance`, `futuresMESLunaStop`. Separate dashboard launch/status/export controls are provided by frontend PR #112.

## Interpretation
Report both base and stressed net P/L, trade counts, win rate, worst session drawdown, abstention rate and actual AI cost. No-trade is a valid benchmark. Do not claim live edge from five matched historical windows. If Luna also abstains, separately test a calibrated scoring/decision-feedback protocol on disjoint validation sessions; do not change this model-only comparison retroactively.
