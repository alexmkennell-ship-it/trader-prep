# Trader Prep

A browser dashboard for market prep, trends, risk views and a profit log. Run `python3 -m http.server 8080` here and visit http://localhost:8080.

## Data and privacy

The installed shell can load offline. Live quotes, watch updates and remote profit logging require connectivity. The shell cache excludes data requests. Settings saved in browser storage are accessible on that profile. Avoid shared devices and never commit personal keys or logs.

## Development

Run `node --test test/*.test.js` for the session-time examples. Test navigation with the icon font blocked and a narrow viewport. When changing cached assets, increment the version in sw.js. Use mock services while testing the profit log.
