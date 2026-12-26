# V78.1 historical stock transfer route

Authenticated POST /desk action stockHistoryWeek, historyVersion 1, confirm true. Caller supplies an allowlisted symbol (SPY, QQQ, NVDA, AAPL, TSLA), explicit feed (iex or sip), and completed Monday UTC date. Existing authentication and origin checks are reused; the dedicated stock-history-v1 Durable Object is separate from execution, existing stock shadow, and futures. No changes to order logic, schedules, AI provider or Databento.

On a miss, GET the exchange calendar and paginated 1-minute Alpaca bars (raw adjustment; maximum two 10,000-row pages). Keep only 09:30–11:29 New York time; validate every bar and report every calendar session including zero-bar sessions. Do not fabricate data. Cache successful responses per symbol/feed/week; 60 new weeks per UTC day, with failed requests consuming the reserved allowance. Cached weeks incur no new market data calls. No automatic fallback, no subscription purchase, no provider retry. Auth credentials never enter the browser. Current cache has no expiration or refresh UI; provider corrections and incomplete windows may require a future explicitly authorized cache-maintenance feature.

Frontend: 4/13/26/52 weeks, user confirmation, stop after current week, no partial replay, IEX and SIP explicit separate provenance. Historical SIP access depends on Alpaca entitlement. Service infrastructure usage is not guaranteed free; no priced data API, AI requests, or trading actions are invoked by this route.

Tests are mocked and synthetic. Actual authenticated provider validation requires deployed backend and user's desk connection; no historical results are claimed before then.
