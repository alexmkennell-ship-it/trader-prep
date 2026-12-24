# V77.4 Research Intelligence

- Strategy Lab now has three primary destinations: Research (existing campaign and controls), Results (read-only reconciled analytics) and Trade history (existing audit and CSV). Manual studies, cache/archive and stocks remain in Advanced tools.
- Results group only the selected market, test stage and recorded cost scenario. References are excluded. Counts and aggregate P&L represent independent, possibly overlapping replays, not an account. Zero-trade configurations remain in the denominator.
- Central-time entry buckets, direction/family heatmap, exit reasons, favorable excursion, same-parameter exit comparisons, training round counts and all configuration memory are derived from the V77.3 reconciled audit records. The existing director's reported rejection reasons are shown when available. No new model selection rule is introduced.
- Extra-cost sensitivity subtracts a selected additional dollar amount from each **recorded** trade. It does not re-simulate fills, stops, risk gates, trade counts or slippage. Recorded stressed later replays are shown separately.
- Fresh-data plan registration is explicit, authenticated and one-time per completed source campaign/market. Up to three saved training configurations, default risk limits, cost assumptions, and 60 future weekdays are locked; no selection is automatic. No actual prospective execution/evaluation is implemented in this release. Registering cannot start a campaign, request market data, place trades or invoke AI. A later reviewed evaluator must honor the frozen plan, account for missing/closed sessions without replacing dates, and retain independent evidence requirements.
- No broker, AI allowance, cache, simulator, or existing campaign selection rule changed. No automatic trading eligibility. Existing historical holdout does not become new training data.

Release backend first. No production merge is implied by this build.
