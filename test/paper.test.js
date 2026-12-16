const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const build = require('../tools/embed-paper.cjs');
test('Paper workspace includes the current HTML, styles, script and CSP hash',()=>{
 const html=fs.readFileSync('index.html','utf8');
 assert.ok(html.includes('frame.srcdoc=')&&html.includes('href="#paper"'));
 assert.ok(build(html)===html,'Run node tools/embed-paper.cjs');
});

test('stock picker includes stocks, index ETFs, custom ticker and practice-only demo',()=>{
 const html=fs.readFileSync('paper.html','utf8');
 for(const ticker of ['AAPL','NVDA','SPY','QQQ','IWM','DIA','CUSTOM','DEMO']) assert.ok(html.includes('value="'+ticker+'"'));
 assert.ok(html.includes('id="stockPicker"')&&html.includes('id="customTicker" hidden'));
});
