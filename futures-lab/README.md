# Private Futures Lab
Separate offline replay. No Alpaca, live broker, AI calls or automatic downloads. Defaults: $500 fictional capital, $250 assumed margin, $1 commission per side, one tick slippage, three trades per window. These are hypothetical, not actual margin or fee quotes. OHLC minute data cannot establish intrabar fills; stop-first ambiguity, gap stops and next-open signals are modeled. Liquidation, overnight margin, exchange price limits and order queue are not modeled. Never treat synthetic results as evidence of profitability.

## Local setup
Create a Databento account and confirm credits and data rights. Install Python 3 and run `python -m pip install databento`. Set DATABENTO_API_KEY securely in your local environment; never in source or GitHub. From futures-lab:
```
python download.py --product MES --start 2026-12-15T14:30:00Z --end 2026-12-15T21:00:00Z
```
This estimates the cost only. Add `--download` to authorize a request subject to the default $0.10 estimated-cost cap, then type DOWNLOAD at the prompt. Actual charges may differ. Continuous front contract data is rejected if instrument ID changes or minute gaps occur; select a smaller contiguous window. Keep downloaded JSON private. Open index.html locally or serve with `python -m http.server 8080` from futures-lab and visit localhost:8080. Import session.json, or run the explicitly synthetic demo. Run `node --test replay.test.js` for tests.

Docs: https://databento.com/docs/api-historical/metadata/metadata-get-cost and https://databento.com/docs/api-historical/timeseries/timeseries-get-range
