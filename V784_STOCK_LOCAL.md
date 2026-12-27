# V78.4: Private offline stock research

Research only. In Strategy Lab → Advanced tools → Alpaca research, select the exact cached symbol/feed/week range and click **Prepare private cache export**. A cache miss fails closed. The existing worker route is unchanged. The export contains only whitelisted one-minute OHLC and calendar coverage, never broker account data or desk credentials. Download or copy the JSON privately; do not commit raw market data or research results to the public repository. Existing cache contains no volume or afternoon bars.

Run locally from the repository:

```sh
node tools/stock-local.cjs /private/path/SPY-cache.json /private/path/SPY-research.json
```

The runner validates the complete manifest and coverage, records SHA-256 provenance, reproduces V2, and evaluates a fixed 36-cell training-only event study (5/10/15/30-minute opening range × breakout/retest/sweep-reclaim × 15/30/60-minute hold). One $50 virtual entry per session with next-open execution and 2/5 bps modeled costs per side. Time-matched other-training-day returns are a diagnostic control, not an executable benchmark. Later sessions are not evaluated by the event study. Previous aggregate data exposure means the sample is reused and not independent prospective validation. No strategies are promoted; no new data, AI, trading or futures changes.
