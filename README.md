# Trader Prep

Mobile market dashboard with a device-local profit and loss journal. Run `python3 -m http.server 8080` from the repo and open http://localhost:8080.

## Dashboard

Select markets individually or by group. Prep uses the full selection for headlines. The first selected market in grid order determines the ETF for daily movement, Trend and Risk. The lower label on each button identifies the ETF. ETF bars can diverge from the corresponding futures contract.

The schedule indicator uses typical Central Time hours. It does not include holidays or earlier product closes. Check [Topstep hours](https://help.topstep.com/en/articles/8284206-when-and-what-products-can-i-trade) before relying on it. Signal scores are heuristic. Delays are possible and a score cannot give the odds of a profitable trade.

## Privacy and offline behavior

AK and BG entries stay in the current browser on this origin. The optional note and signed dollar amount are stored locally. Use Export JSON to save a copy before clearing site data. Prior spreadsheet history stays separate. Anyone with access to the browser profile may see the local log.

The service worker caches only application files. Quotes, headlines and active-view notifications require connectivity. A custom proxy receives intraday market requests. Optional news and daily-data keys are browser-stored and sent directly to the chosen providers. Use a trusted device.

## Development

Run `node --test test/*.test.js` for session boundaries, delayed bars, sparse chart series and daily close alignment. Update the shell version in sw.js whenever a cached file changes. Deploy the HTML, CSS, manifest, icons and all four browser scripts over HTTPS.

## Autopilot Lab (experimental)

See [setup and safety notes](AUTOPILOT_SETUP.md) for the local paper-only runner and credential configuration. No secrets belong in the browser or repository.

### V75.5 historical Futures Lab
New studies default to Preset A (ATR 12–32 ticks, 2× ATR, 2:1 target). Fixed exits remain 12/24, CRT remains 24-tick risk cap / uncapped structural target, the daily modeled loss gate defaults to $50 and the trade cap to 3. Limits are frozen per study and per quote. Revision 1–4 studies remain read-only with original settings.

Create two revision-5 studies with matching contract, starting equity, dates, and session states but different settings. Set `pairedRunId` on a session or batch quote to simulate both on each explicitly approved download; quote and revalidation bind both studies. Each paid request is reserved once. Both records are saved together; both retain independent equity and risk settings. Raw market bars are not retained, and previous downloads cannot be replayed. The paired skip command requires explicit confirmation and excludes the same date from both plans.

Study reports include average winning and losing trade, exit reasons and estimated adverse/favorable excursions from minute bars. These are conservative modeled metrics, not true intrabar paths.

### V75.6 bulk study export
The authenticated, read-only `futuresRunsExport` action returns a single snapshot of all indexed derived campaign reports. It does not contact Databento, change the daily budget, consume approval, or modify studies.
