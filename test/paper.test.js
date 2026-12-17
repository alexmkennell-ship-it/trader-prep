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

test('fractional desk exposes dollar sizing and full-position review',()=>{const html=fs.readFileSync('paper.html','utf8'),js=fs.readFileSync('paper.js','utf8');assert.match(html,/id="tradeAmount"[^>]*value="25"/);assert.match(html,/id="sellAll"/);assert.match(js,/fractionalVersion!==1/);assert.match(js,/amount:tradeAmount\(\)/);});

test('account UUID display is read-only and authenticated-only',()=>{const html=fs.readFileSync('paper.html','utf8'),js=fs.readFileSync('paper.js','utf8');assert.match(html,/id="paperAccountInfo" hidden/);assert.match(html,/id="paperAccountId"[^>]*readonly/);assert.match(js,/connected&&typeof data\?\.paperAccountId/);assert.match(js,/navigator\.clipboard\.writeText\(id\)/);});

test('Strategy Lab preview is separate from order controls and new sessions opt into exit management',()=>{
 const js=fs.readFileSync('paper.js','utf8');
 const sample=JSON.parse(js.match(/const labSample=(.*);/)[1]);
 assert.equal(sample.sample,true);
 assert.equal(sample.books.length,5);
 for(const b of sample.books){
  assert.equal(b.curve.length,sample.labels.length);
  assert.equal(b.curve[0],25);
 }
 assert.match(js,/confirm:true,manageExit:true/);
 assert.match(js,/api\(labMode\)/);
 assert.doesNotMatch(js.slice(js.indexOf('async function loadLab')), /perform\('|api\('start'/);
});

test('existing exposure and new sessions need separate explicit confirmations',()=>{
 const js=fs.readFileSync('paper.js','utf8');
 assert.match(js,/if\(confirm\(question\)\).*perform\('protectExisting'/);
 assert.match(js,/manageExit:true,guardVersion:1/);
 assert.match(js,/data.positions.length===1&&p.side==='long'/);
 assert.match(js,/connected&&!data.auto&&o.client_order_id/);
});
test('Strategy Lab measures recovered dips and resets for each new position',()=>{
 const js=fs.readFileSync('paper.js','utf8');
 const labDips=Function(js.slice(js.indexOf('function labDips'),js.indexOf('function drawLab'))+';return labDips')();
 const fills=[{side:'Buy',time:'a'},{side:'Sell',time:'c'},{side:'Buy',time:'d'}];
 const dips=labDips(['start','a','b','c','d'],{fills,curve:[25,25,24.5,26,25.75]});
 assert.equal(dips.get(fills[1]),.5);
 assert.equal(dips.get(fills[2]),.25);
});
test('Alpaca session label expires at the boundary or after a missed refresh',()=>{
 const js=fs.readFileSync('paper.js','utf8');
 const state=Function(js.slice(js.indexOf('function marketState'),js.indexOf('function showStockClock'))+';return marketState')();
 const m={at:1000,next:2000,open:false};
 assert.equal(state(m,1200),'closed');assert.equal(state(m,2000),'unknown');
 assert.equal(state({...m,open:true},1200),'open');
 assert.equal(state({...m,next:90000},50000),'unknown');
 assert.equal(state(null,2000),'unknown');
});

test('monitor displays distinct snapshot and price timestamps',()=>{const html=fs.readFileSync('paper.html','utf8'),js=fs.readFileSync('paper.js','utf8');for(const id of ['engineHeartbeat','engineTick','guardCheck','quoteAge','accountAge','openPnl','realizedPnl'])assert.ok(html.includes('id="'+id+'"'));assert.match(js,/if\(result.partial\)/);assert.match(js,/journal-tracked realized gross/);});
