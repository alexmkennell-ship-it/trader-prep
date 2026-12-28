const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const s=fs.readFileSync('paper.js','utf8'),html=fs.readFileSync('paper.html','utf8'),data=JSON.parse(fs.readFileSync('research/intelligence-data.json','utf8'));
const pure=s.slice(s.indexOf('// V78.1 stock regime replay:'),s.indexOf('// End pure stock regime replay.'));
const {stockReplayCSV,stockReplaySessions,stockReplayPolicy,stockReplayRun,stockReplayDemo,stockRegime,stockHistoryWeeks,stockHistoryValidate,stockDiscoveryConfigs,stockDiscoveryDay,stockDiscoveryRun,stockDiagnosticConfigs,stockDiagnosticFeatures,stockDiagnosticDay,stockDiagnosticRun,stockCachePack}=Function(pure+';return {stockReplayCSV,stockReplaySessions,stockReplayPolicy,stockReplayRun,stockReplayDemo,stockRegime,stockHistoryWeeks,stockHistoryValidate,stockDiscoveryConfigs,stockDiscoveryDay,stockDiscoveryRun,stockDiagnosticConfigs,stockDiagnosticFeatures,stockDiagnosticDay,stockDiagnosticRun,stockCachePack}')();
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

test('historical API requests are completed weeks only and feed response cannot drift',()=>{
 const now=Date.parse('2026-12-26T12:00Z'),weeks=stockHistoryWeeks('2026-12-14',4,now);assert.deepEqual(weeks,['2026-11-23','2026-11-30','2026-12-07','2026-12-14']);assert.throws(()=>stockHistoryWeeks('2026-12-21',4,now));assert.throws(()=>stockHistoryWeeks('2026-12-13',4,now));
 const bars=stockReplayDemo().slice(0,600),week='2026-01-05',coverage=stockReplaySessions(bars).sessions.map(x=>({date:x.date,count:120,complete:true})),r={historyVersion:1,source:'alpaca',adjustment:'raw',symbol:'SPY',feed:'iex',week,bars,coverage,cached:false};
 assert.equal(stockHistoryValidate(r,'SPY','iex',week),r);assert.throws(()=>stockHistoryValidate(r,'SPY','sip',week));assert.throws(()=>stockHistoryValidate({...r,bars:bars.slice(1)},'SPY','iex',week));assert.throws(()=>stockHistoryValidate({...r,bars:[...bars.slice(1),bars[1]]},'SPY','iex',week));
 const replay=stockReplayRun(bars,'alpaca','SPY');assert.equal(replay.sessions,5);assert.equal(replay.promotion,false);
});
test('data fetch is user authorized, single route, bounded and not coupled to execution',()=>{
 const section=s.slice(s.indexOf('const historyRun=async'),s.indexOf(" $('stockReplayExport').onclick="));
 assert.ok(section.indexOf('if(!confirm(')<section.indexOf("api(discovery?'stockHistoryCacheWeek'"));assert.match(section,/historyStop\|\|historyAuth\(\)!==auth/);
 assert.equal((section.match(/api\(/g)||[]).length,1);assert.match(section,/r.sessions!==complete/);assert.match(html,/id="stockHistoryRun"/);
});
test('52 synthetic weeks / 31,200 opening bars replay without losing sessions or changing fixed sleeve',()=>{
 const weeks=stockHistoryWeeks('2025-12-29',52,Date.parse('2026-01-06T00:00Z')),day=86400000;
 const sample=stockReplaySessions(stockReplayDemo()).sessions,fmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'});let all=[];
 for(const week of weeks){const start=Date.parse(week+'T00:00Z'),bars=[],coverage=[];
  for(let d=0;d<5;d++){const date=new Date(start+d*day).toISOString().slice(0,10),guess=start+d*day+14.5*3600000,offset=(Number(fmt.format(guess))-9)*3600000,base=guess-offset;
   for(const [i,b] of sample[(all.length/120+d)%sample.length].rows.entries())bars.push({time:base+i*60000,o:b.o,h:b.h,l:b.l,c:b.c});coverage.push({date,count:120,complete:true})}
  stockHistoryValidate({historyVersion:1,source:'alpaca',adjustment:'raw',symbol:'SPY',feed:'iex',week,bars,coverage,cached:false},'SPY','iex',week);all.push(...bars)
 }
 const r=stockReplayRun(all,'synthetic','DEMO');assert.equal(all.length,31200);assert.equal(r.sessions,260);assert.equal(r.cut,156);assert.equal(r.excluded,0);assert.equal(r.promotion,false);assert.ok(r.results.every(x=>x.base.trades<=x.sessions*3&&x.stress.trades<=x.sessions*3));
});
test('stock discovery freezes a 72-candidate grid; causal fills and gating reserve later data',()=>{
 const configs=stockDiscoveryConfigs();assert.equal(configs.length,72);assert.equal(new Set(configs.map(c=>c.id)).size,72);
 const rows=stockReplaySessions(stockReplayDemo()).sessions[0].rows;for(const c of configs){const full=stockDiscoveryDay(rows,c,5),partial=stockDiscoveryDay(rows,c,5,60);assert.deepEqual(partial.fills,full.fills.filter(x=>x.exit<60));assert.ok(full.trades<=c.cap);assert.ok(full.fills.every(x=>x.entry>c.lookback&&x.exit>=x.entry))}
 const sample=stockReplaySessions(stockReplayDemo()).sessions,bars=[];for(let j=0;j<60;j++)for(const [i,b] of sample[j%sample.length].rows.entries())bars.push({...b,time:Date.parse('2025-12-01T14:30:00Z')+j*86400000+i*60000});const r=stockDiscoveryRun(bars,'synthetic','DEMO','iex');assert.equal(r.sessions,60);assert.equal(r.candidates,72);assert.deepEqual([r.split.training,r.split.validation,r.split.reserved],[30,15,15]);assert.equal(r.promotion,false);if(!r.selected){assert.equal(r.later,null);assert.equal(r.holdout,null)}else if(!r.later.passed)assert.equal(r.holdout,null);
 // Alter only the reserved/validation paths: training ranking and selection must not change.
 const late=bars.map((b,i)=>i>=bars.length/2?{...b,o:b.o*2,h:b.h*2,l:b.l*2,c:b.c*2}:b),r2=stockDiscoveryRun(late,'synthetic','DEMO','iex');assert.deepEqual(r.scored,r2.scored);assert.deepEqual(r.selected,r2.selected);
});

test('paired diagnostic grid is causal, accounts for rejected opportunities, and freezes before validation',()=>{
 const configs=stockDiagnosticConfigs();assert.equal(configs.length,256);assert.equal(new Set(configs.map(c=>c.id)).size,256);
 const sample=stockReplaySessions(stockReplayDemo()).sessions;for(const {rows} of sample){const features=stockDiagnosticFeatures(rows);assert.deepEqual(stockDiagnosticFeatures(rows.slice(0,60)),features.slice(0,60));for(const c of configs){const full=stockDiagnosticDay(rows,c,5,features),partial=stockDiagnosticDay(rows,c,5,features,60);assert.deepEqual(partial.fills,full.fills.filter(x=>x.exit<60));assert.equal(full.diag.raw,full.diag.rejected+full.diag.accepted);assert.equal(full.diag.raw,full.diag.lowVol+full.diag.normalVol+full.diag.highVol);assert.ok(full.trades<=2);assert.ok(full.fills.every(x=>x.entry>20&&x.exit>=x.entry));if(c.gate==='none')assert.equal(full.diag.rejected,0)}}
 const bars=[];for(let j=0;j<60;j++)for(const [i,b] of sample[j%sample.length].rows.entries())bars.push({...b,time:Date.parse('2025-12-01T14:30:00Z')+j*86400000+i*60000});const r=stockDiagnosticRun(bars,'synthetic','DEMO','iex');assert.equal(r.candidates,256);assert.equal(r.sessions,60);assert.equal(r.promotion,false);assert.deepEqual([r.split.training,r.split.validation,r.split.reserved],[30,15,15]);assert.equal(r.gates.length,4);assert.equal(r.gates[0].rejectionRate,0);assert.ok(r.scored.every(x=>x.stress.trades<=60));
 for(const gate of r.gates)assert.equal(gate.raw,r.gates[0].raw);if(!r.selected){assert.equal(r.later,null);assert.equal(r.holdout,null)}else if(!r.later.passed)assert.equal(r.holdout,null);
 const late=bars.map((b,i)=>i>=bars.length/2?{...b,o:b.o*2,h:b.h*2,l:b.l*2,c:b.c*2}:b);const r2=stockDiagnosticRun(late,'synthetic','DEMO','iex');assert.deepEqual(r.scored,r2.scored);assert.deepEqual(r.selected,r2.selected);
});

test('private export requires complete cache-only records, whitelists fields, and local event study never reads the later sample',()=>{
 const weeks=stockHistoryWeeks('2026-01-26',13,Date.parse('2026-02-05T00:00Z')),sample=stockReplaySessions(stockReplayDemo()).sessions,records=weeks.map((week,j)=>{let bars=[],coverage=[];for(let d=0;d<5;d++){const t=Date.parse(week+'T14:30:00Z')+d*86400000;for(const [i,b] of sample[(j+d)%sample.length].rows.entries())bars.push({time:t+i*60000,o:b.o,h:b.h,l:b.l,c:b.c,secret:'omit'});coverage.push({date:new Date(t).toISOString().slice(0,10),count:120,complete:true,secret:'omit'})}return{historyVersion:1,source:'alpaca',adjustment:'raw',symbol:'SPY',feed:'iex',week,bars,coverage,cached:true,secret:'omit'}});
 const pack=stockCachePack('SPY','iex',weeks,records);assert.equal(pack.completeSessions,65);assert.equal(pack.barCount,7800);assert.doesNotMatch(JSON.stringify(pack),/secret|omit/);assert.throws(()=>stockCachePack('SPY','iex',weeks,records.slice(1)));assert.throws(()=>stockCachePack('SPY','iex',weeks,records.map((r,i)=>i? r:{...r,cached:false})));
 const local=require('../tools/stock-local.cjs');assert.deepEqual(local.validatePack(pack),pack);assert.throws(()=>local.validatePack({...pack,barCount:0}));const sessions=stockReplaySessions(pack.records.flatMap(r=>r.bars)).sessions,r=local.eventStudy(sessions);assert.equal(r.configurations,36);assert.equal(r.training,32);assert.equal(r.untested,33);assert.ok(r.results.every(x=>x.trades<=32&&x.fills.every(f=>f.entry+f.hold<=120)));const later=sessions.map((d,i)=>i<32?d:{...d,rows:[]});assert.deepEqual(local.eventStudy(later),r);
});
