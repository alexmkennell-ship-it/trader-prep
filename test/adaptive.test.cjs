const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const engine=vm.runInNewContext(fs.readFileSync('practice/engine.js','utf8')+'\nTraderPrepPractice');
const plain=x=>JSON.parse(JSON.stringify(x));
test('router is causal and independent of synthetic generator metadata; one route per closed bar',()=>{
 const policy={compression:'compressionBreak',opening:'openingBreak',trend:'trendPullback',range:'failedSweep'};
 for(const scenario of Object.keys(engine.scenarios)){
  const bars=engine.createInput('MES',scenario,12026,7).bars;
  const a=engine.adaptiveSchedule(bars,policy);
  const b=engine.adaptiveSchedule(bars.map((x,i)=>i<=60?x:{...x,open:x.open+100,high:x.high+100,low:x.low+100,close:x.close+100,volume:99999}),policy);
  for(const k of ['rule','learned']){assert.deepEqual(plain(a[k].filter(x=>x.i<=60)),plain(b[k].filter(x=>x.i<=60)));assert.equal(new Set(a[k].map(x=>x.i)).size,a[k].length)}
  assert.deepEqual(plain(a.observed.filter(x=>x.i<=60)),plain(b.observed.filter(x=>x.i<=60)));
  assert.ok(a.rule.every(s=>s.i>=21&&s.i<bars.length-1));
  assert.ok(a.learned.every(s=>policy[s.regime]===s.family));
  assert.equal(engine.adaptiveSchedule(bars,{}).learned.length,0);
 }
});
test('adaptive experiment freezes before verification, reconciles independent portfolios and attributes every fill',()=>{
 const e=engine.adaptiveExperiment({product:'MES',sessions:100,seed:12026});assert.throws(()=>e.report(),/Complete/);
 const first=e.step(20);assert.equal(first.phase,'discovery');assert.equal(first.done,20);
 let status;do{status=e.step(20)}while(!status.completed);
 const r=plain(e.report());assert.equal(r.source,'synthetic');assert.equal(r.journal.length,200);assert.notEqual(r.options.seeds.discovery,r.options.seeds.verification);
 assert.equal(Object.keys(r.results.verification.fixed).length,8);
 for(const [context,f] of Object.entries(r.policy))if(f){const x=r.training[context][f];assert.ok(x.base.every(v=>v>0)&&x.stress.every(v=>v>0)&&x.baseSessions.every(v=>v>=5)&&x.stressSessions.every(v=>v>=5))}
 for(const phase of ['discovery','verification']){
  const rows=r.journal.filter(x=>x.phase===phase);assert.equal(rows.length,100);
  for(const [f,exits] of Object.entries(r.results[phase].fixed))for(const m of Object.values(exits)){assert.equal(m.halves.reduce((a,b)=>a+b,0),m.pnl);assert.ok(m.trades<=300&&m.stressTrades<=300);assert.equal(Object.values(m.conditions).reduce((a,b)=>a+b.sessions,0),100)}
  for(const row of rows){
   for(const kind of phase==='discovery'?['rule']:['rule','learned']){
    const x=row[kind];assert.ok(x.trades.length<=3&&x.stressTrades.length<=3);assert.equal(x.trades.reduce((sum,t)=>sum+t.pnl,0),x.basePnl);assert.equal(x.stressTrades.reduce((sum,t)=>sum+t.pnl,0),x.stressPnl);
    for(const t of [...x.trades,...x.stressTrades]){assert.ok(r.contexts[t.regime].includes(t.family));assert.equal(row.decisions.find(d=>d.i===t.signalBar)[kind],t.family);if(kind==='learned')assert.equal(r.policy[t.regime],t.family)}
   }
   if(phase==='discovery')assert.equal(row.learned,null);
  }
  for(const kind of phase==='discovery'?['rule']:['rule','learned']){
   assert.equal(rows.reduce((sum,row)=>sum+row[kind].basePnl,0),r.results[phase][kind].pnl);
   assert.equal(rows.reduce((sum,row)=>sum+row[kind].stressPnl,0),r.results[phase][kind].stress);
  }
 }
});
test('adaptive options and partial reports fail closed',()=>{
 for(const o of [{product:'SPY',seed:1,sessions:100},{product:'MES',seed:-1,sessions:100},{product:'MES',seed:1,sessions:20}])assert.throws(()=>engine.adaptiveExperiment(o));
 const e=engine.adaptiveExperiment({product:'MNQ',seed:2,sessions:100});assert.throws(()=>e.step(0));assert.throws(()=>e.report());assert.equal(e.step(1).done,1);
});
