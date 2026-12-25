const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const e=vm.runInNewContext(fs.readFileSync('practice/engine.js','utf8')+'\nTraderPrepPractice');
const plain=x=>JSON.parse(JSON.stringify(x));
test('independent filtered map can qualify when unfiltered route does not',()=>{
 const ctx={compression:['compressionBreak','retestBreak'],opening:['openingBreak','impulse'],trend:['trendPullback','channelBreak','retestBreak'],range:['failedSweep','meanReclaim'],quiet:[],shock:[],uncertain:[],breakout:['channelBreak','openingBreak','compressionBreak','retestBreak','impulse']};
 const bad=()=>({base:[-1,-1],stress:[-2,-2],baseSessions:[10,10],stressSessions:[10,10]});
 const stats=Object.fromEntries(['none','volume','volatility','both'].map(k=>[k,Object.fromEntries(Object.entries(ctx).map(([c,fs])=>[c,Object.fromEntries(fs.map(f=>[f,bad()]))]))]));
 stats.volume.breakout.channelBreak={base:[20,30],stress:[10,20],baseSessions:[7,7],stressSessions:[6,6]};
 const p=e.diagnosticFreeze(stats);
 assert.equal(p.none.breakout,null);assert.equal(p.volume.breakout,'channelBreak');assert.deepEqual(plain(p.primary.breakout),{family:'channelBreak',filter:'volume'});
 const s={split:{channelBreak:[{i:23,side:1,family:'channelBreak',regime:'breakout',volume:true,volatility:false},{i:24,side:1,family:'channelBreak',regime:'breakout',volume:false,volatility:true}]}};
 assert.equal(e.diagnosticRoute(s,p,'none').length,0);assert.equal(e.diagnosticRoute(s,p,'primary').length,1);
 assert.equal(e.diagnosticRoute(s,p,'primary')[0].i,23);
});
test('paired calibration controls share prefix and causal signal; raw diagnostics are causal',()=>{
 for(const product of ['MES','MNQ'])for(let i=0;i<16;i++){
  const edge=e.diagnosticControlInput(product,42,i,true),nil=e.diagnosticControlInput(product,42,i,false);
  const at=edge.bars.findIndex(b=>b.volume===5000);assert.ok(at>=35&&at<65);
  assert.deepEqual(plain(edge.bars.slice(0,at+1)),plain(nil.bars.slice(0,at+1)));
  const a=e.diagnosticControlRoute(edge),b=e.diagnosticControlRoute(nil);
  assert.deepEqual(plain(a.filter(s=>s.i<=at)),plain(b.filter(s=>s.i<=at)));
  const x=e.diagnosticSampleSignals(edge.bars),y=e.diagnosticSampleSignals(edge.bars.map((b,j)=>j<=at?b:{...b,open:b.open+20,high:b.high+20,low:b.low+20,close:b.close+20,volume:2000}));
  assert.deepEqual(plain(Object.entries(x).filter(([,s])=>s.i<=at)),plain(Object.entries(y).filter(([,s])=>s.i<=at)));
 }
});
test('diagnostic four-set experiment reconciles all rows and passes paired control',()=>{
 const j=e.diagnosticExperiment({product:'MES',seed:1247519020,sessions:100});assert.throws(()=>j.report(),/Complete/);assert.throws(()=>j.step(0));
 let s;do{s=j.step(20)}while(!s.completed);
 const r=plain(j.report());assert.equal(s.total,800);assert.equal(r.journal.length,300);assert.equal(r.calibrationJournal.length,600);
 assert.deepEqual(r.discoveryCounts,{ordinary:88,planted:12});
 assert.equal(r.calibration.passed,true);assert.equal(r.calibration.verdicts.edge.accepted,true);assert.equal(r.calibration.verdicts.null.accepted,false);
 for(const set of r.calibration.verification){const rows=r.calibrationJournal.filter(x=>x.seed===set.seed);assert.equal(rows.length,200);assert.notEqual(set.seed,set.marketSeed);for(const k of ['edge','null'])assert.equal(set[k].pnl,rows.filter(x=>x.kind===k).reduce((a,x)=>a+x.basePnl,0))}
 for(const row of r.discoveryJournal){
  assert.notEqual((row.session-1)%8,7);
  assert.ok(row.signal.i+10<120);
  assert.equal(row.entryFilled,!!row.bracket);
  if(row.matchedExits){assert.equal(Object.keys(row.matchedExits.base).length,4);assert.equal(Object.keys(row.matchedExits.stress).length,4)}
 }
 const exits=['bracket','trail','breakEven','time'];
 for(const [f,b] of Object.entries(r.diagnostics.exits)){
  const rows=r.discoveryJournal.filter(x=>x.family===f&&x.matchedExits);
  assert.equal(b.matched,rows.length);
  for(const cost of ['base','stress'])for(const exit of exits)assert.equal(b[cost][exit],rows.reduce((a,x)=>a+x.matchedExits[cost][exit],0));
  const fills=r.discoveryJournal.filter(x=>x.family===f&&x.entryFilled),aggregate=r.diagnostics.entry[f].all;
  if(aggregate){assert.equal(aggregate.fills,fills.length);assert.equal(aggregate.horizonNet,fills.reduce((a,x)=>a+x.horizonNet,0))}
 }
 for(const set of r.results.verification){
  const rows=r.journal.filter(x=>x.seed===set.seed);assert.equal(rows.length,100);
  for(const [k,m] of Object.entries(set.variants)){
   assert.equal(m.all.pnl,m.ordinary.pnl+m.planted.pnl);
   assert.equal(m.all.pnl,rows.reduce((a,row)=>a+row.variants[k].basePnl,0));
  }
  for(const row of rows){
   assert.notEqual(row.session,row.donorSession);
   assert.equal((row.session-1)%8,(row.donorSession-1)%8);
   for(const [k,x] of Object.entries(row.variants)){
    assert.ok(x.trades.length<=3&&x.stressTrades.length<=3);
    assert.equal(x.trades.reduce((a,t)=>a+t.pnl,0),x.basePnl);
    for(const t of [...x.trades,...x.stressTrades]){
     const route=r.policies[k][t.regime],filter=k==='primary'?route.filter:k;
     assert.equal(k==='primary'?route.family:route,t.family);
     if(['volume','both'].includes(filter))assert.ok(t.volumeConfirmed);
     if(['volatility','both'].includes(filter))assert.ok(t.volatilityConfirmed);
    }
   }
  }
 }
});
