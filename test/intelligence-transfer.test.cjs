const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const s=fs.readFileSync('paper.js','utf8'),html=fs.readFileSync('paper.html','utf8'),data=JSON.parse(fs.readFileSync('research/intelligence-data.json','utf8'));
const pure=s.slice(s.indexOf('// V78.1 stock regime replay:'),s.indexOf('// End pure stock regime replay.'));
const {stockReplayCSV,stockReplaySessions,stockReplayPolicy,stockReplayRun,stockReplayDemo,stockRegime}=Function(pure+';return {stockReplayCSV,stockReplaySessions,stockReplayPolicy,stockReplayRun,stockReplayDemo,stockRegime}')();
test('batch snapshot matches verified checkpoint evidence; no promotion',()=>{
 assert.equal(data.uniqueSyntheticSessions,106100);assert.equal(data.productionPromotion,false);assert.deepEqual(data.batches.map(b=>b.batch),[4,5,6,7,8,9]);assert.equal(data.batches.at(-1).details.diagnostic.pools.baseline1.stress,35917);assert.equal(data.batches.at(-1).details.diagnostic.pools.baseline5.stress,33255);
 const raw=html.match(/<template id="researchSnapshot">([\s\S]*?)<\/template>/)[1].replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');assert.deepEqual(JSON.parse(raw),data);
});
test('stock replay is deterministic and splits chronological data, reserve cannot trade',()=>{
 const bars=stockReplayDemo(),r=stockReplayRun(bars,'synthetic','DEMO');assert.equal(r.sessions,10);assert.equal(r.cut,6);assert.equal(r.promotion,false);assert.equal(r.results.length,8);assert.deepEqual(r,stockReplayRun(bars,'synthetic','DEMO'));assert.ok(r.results.filter(x=>x.policy==='reserve').every(x=>x.base.trades===0&&x.stress.net===0));assert.ok(r.results.some(x=>x.base.trades>0));assert.ok(r.results.every(x=>x.stress.trades<=x.sessions*3&&x.stress.drawdown>=0));assert.doesNotMatch(pure,/\b(?:api|fetch|localStorage|sessionStorage)\s*\(/);
});
test('minute CSV validates chronology, OHLC and duplicates; incomplete sessions fail closed',()=>{
 const row='2026-01-05T14:30:00Z,100,101,99,100';assert.equal(stockReplayCSV('timestamp,open,high,low,close\n'+row).length,1);assert.throws(()=>stockReplayCSV('timestamp,open,high,low,close\n2026-01-05T14:30:00,100,101,99,100'));assert.throws(()=>stockReplayCSV('timestamp,open,high,low,close\n'+row.replace(',101,',',98,')));const bars=stockReplayDemo();assert.throws(()=>stockReplaySessions([...bars,bars[0]]));assert.equal(stockReplaySessions(bars.slice(1)).excluded,1);assert.throws(()=>stockReplayRun(bars.slice(0,120),'user-import','SPY'));
});
test('classifier is causal; trades enter after signal and exits are bounded to session',()=>{
 const rows=stockReplaySessions(stockReplayDemo()).sessions[0].rows;for(let i=19;i<rows.length;i++)assert.equal(stockRegime(rows,i),stockRegime(rows.slice(0,i+1),i));for(const policy of ['selector5','selector1','abstain1']){const r=stockReplayPolicy(rows,policy,5);for(const f of r.fills){assert.ok(f.entryMinute>=20&&f.exitMinute>=f.entryMinute&&f.exitMinute<120)}}
});
test('stock transfer and intelligence controls are present and separate from execution',()=>{
 for(const id of ['riBatch','riPolicy','stockReplayRun','stockReplayDemo','stockReplayExport','stockReplayTable'])assert.ok(html.includes('id="'+id+'"'));assert.match(s,/if\(labKind==='futures'&&\['practice','intelligence'\].includes\(futuresView\)\)return/);
});
