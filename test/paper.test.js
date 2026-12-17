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

test('monitor clock skew and stale/partial snapshots are represented honestly',()=>{
 const js=fs.readFileSync('paper.js','utf8');
 const source=js.slice(js.indexOf('let monitorServerAt='),js.indexOf('function showGuard'));
 const nodes=new Map();const $=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',hidden:false});return nodes.get(id)};
 let now=1000000;
 const get=Function('$','show','hide','money','Date',source+';let connected=true,view=null;return {updateMonitor,setClock(a,b){monitorServerAt=a;monitorReceivedAt=b},disconnect(){connected=false}}')($,id=>$(id).hidden=false,id=>$(id).hidden=true,n=>'$'+Number(n).toFixed(2),{now:()=>now});
 const server=500000;
 get.setClock(server,now);get.updateMonitor({monitor:{at:server,lastQuote:server-5000,lastEngineTick:server-10000},partial:true,accountAsOf:server-20000,positions:[{pnl:.25}],journalRealized:{pnl:.44,count:2}});
 assert.match($('engineHeartbeat').textContent,/0s ago/);assert.match($('quoteAge').textContent,/5s ago/);assert.match($('accountAge').textContent,/20s ago.*Cached/);
 assert.match($('openPnl').textContent,/0.25/);assert.match($('realizedPnl').textContent,/0.44/);
 now+=31000;get.updateMonitor({monitor:{at:server}});assert.match($('engineHeartbeat').textContent,/stale/);assert.match($('accountAge').textContent,/Unavailable/);
 get.disconnect();get.updateMonitor();assert.equal($('monitorPanel').hidden,true);
});

test('existing-position protection stays available for a fresh late-alert snapshot but not stale or unmatched snapshots',()=>{
 const js=fs.readFileSync('paper.js','utf8'),source=js.slice(js.indexOf('function showGuard'),js.indexOf('function draw(data)'));
 const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,textContent:'',onclick:null});return nodes.get(id)};
 const showGuard=Function('$','show','hide','money','connected',source+';return showGuard')($,id=>$(id).hidden=false,id=>$(id).hidden=true,n=>'$'+Number(n).toFixed(2),true);
 const data={deskVersion:71,strategyVersion:1,recoveryVersion:1,guardVersion:1,enabled:true,accountAsOf:Date.now(),accountIdStatus:'matched',positions:[{symbol:'ABC',qty:.5,entry:42,side:'long'}],warning:'Late order found',lateAlert:['tpd-1']};
 showGuard(data);assert.equal($('adopt').hidden,false);
 showGuard({...data,accountAsOf:null});assert.equal($('adopt').hidden,true);
 showGuard({...data,partial:true});assert.equal($('adopt').hidden,true);
 showGuard({...data,accountIdStatus:'mismatch'});assert.equal($('adopt').hidden,true);
 showGuard({...data,pending:'unknown'});assert.equal($('adopt').hidden,true);
});

test('V71 shows post-fill review and estimated execution costs without changing protection recovery',()=>{
 const js=fs.readFileSync('paper.js','utf8'),html=fs.readFileSync('paper.html','utf8');
 assert.match(js,/strategyVersion:1,amount:tradeAmount\(\)/);
 assert.match(js,/No-gain review/);assert.match(js,/Estimated execution cost vs quote/);
 assert.match(html,/Paper v71/);assert.match(html,/20 bps/);
});
