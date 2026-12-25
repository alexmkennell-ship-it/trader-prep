const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const e=vm.runInNewContext(fs.readFileSync('practice/engine.js','utf8')+'\nTraderPrepPractice');
const plain=x=>JSON.parse(JSON.stringify(x));
test('breakout classification and confirmation are causal; legacy signal routes unchanged',()=>{
 const policy={compression:'compressionBreak',opening:'openingBreak',trend:'channelBreak',range:'failedSweep',breakout:'retestBreak'};
 for(const condition of Object.keys(e.scenarios)){
  const bars=e.createInput('MES',condition,111,7).bars;
  const s=e.regimeSchedule(bars),b=e.regimeSchedule(bars.map((x,i)=>i<=60?x:{...x,open:x.open+200,high:x.high+200,low:x.low+200,close:x.close+200,volume:999999}));
  const a=e.adaptiveSchedule(bars,policy);
  const route=e.regimeRoute(s,policy,'legacy');
  assert.deepEqual(plain(route.map(({i,side,family,regime})=>({i,side,family,regime}))),plain(a.learned));
  for(const variant of ['legacy','split','volume','volatility','both','noPlantBoth']){
   const r=e.regimeRoute(s,policy,variant);
   assert.deepEqual(plain(r.filter(x=>x.i<=60)),plain(e.regimeRoute(b,policy,variant).filter(x=>x.i<=60)));
   assert.equal(new Set(r.map(x=>x.i)).size,r.length);
   if(['volume','both','noPlantBoth'].includes(variant))assert.ok(r.every(x=>x.volume));
   if(['volatility','both','noPlantBoth'].includes(variant))assert.ok(r.every(x=>x.volatility));
   if(variant==='both')assert.deepEqual(plain(r),plain(e.regimeRoute(s,policy,'split').filter(x=>x.volume&&x.volatility)));
  }
  assert.equal(e.regimeRoute(s,{},'both').length,0);
 }
});
test('developing breakout uses an actual range breach and direction, not an ordinary drift label',()=>{
 const bars=Array.from({length:60},(_,i)=>({open:100,high:101,low:99,close:100,volume:100}));
 bars[40]={open:100,low:99,high:106,close:105,volume:200};
 const x=e.regimeObservation(bars,40);
 assert.equal(x.regime,'breakout');assert.equal(x.direction,1);assert.equal(x.volume,true);assert.equal(x.volatility,true);
 bars[41]={open:105,low:100,high:105,close:100,volume:100};
 assert.notEqual(e.regimeObservation(bars,41).regime,'breakout');
});
test('four-set experiment stratifies, freezes, reconciles, and uses non-self matched controls',()=>{
 const job=e.regimeExperiment({product:'MES',seed:1724819555,sessions:100});
 assert.throws(()=>job.report(),/Complete/);assert.throws(()=>job.step(0));
 let s;do{s=job.step(20)}while(!s.completed);
 const r=plain(job.report());assert.equal(s.total,400);assert.equal(r.journal.length,300);
 assert.equal(new Set([r.options.seeds.discovery,...r.options.seeds.verification]).size,4);
 assert.deepEqual(r.discoveryCounts,{ordinary:88,planted:12});
 for(const [k,p] of Object.entries(r.policies))for(const [regime,f] of Object.entries(p))if(f){
  const v=r.training[k][regime][f];assert.ok(v.base.every(x=>x>0)&&v.stress.every(x=>x>0)&&v.baseSessions.every(x=>x>=5)&&v.stressSessions.every(x=>x>=5));
 }
 for(const set of r.results.verification){
  const rows=r.journal.filter(x=>x.seed===set.seed);assert.equal(rows.length,100);
  assert.equal(new Set(rows.map(x=>x.donorSession)).size,100);
  for(const row of rows){
   assert.notEqual(row.session,row.donorSession);
   assert.equal((row.session-1)%8,(row.donorSession-1)%8);
   for(const [k,x] of Object.entries(row.variants)){
    assert.ok(x.trades.length<=3&&x.stressTrades.length<=3);
    assert.equal(x.trades.reduce((a,t)=>a+t.pnl,0),x.basePnl);
    assert.equal(x.stressTrades.reduce((a,t)=>a+t.pnl,0),x.stressPnl);
    const p=r.policies[k==='legacy'?'legacy':k==='noPlantBoth'?'noPlantBoth':'split'];
    assert.ok([...x.trades,...x.stressTrades].every(t=>p[t.regime]===t.family));
   }
   assert.ok(row.variants.both.signals<=row.variants.volume.signals&&row.variants.both.signals<=row.variants.volatility.signals);
  }
  for(const [k,m] of Object.entries(set.variants)){
   assert.equal(m.all.pnl,m.ordinary.pnl+m.planted.pnl);
   assert.equal(m.all.stress,m.ordinary.stress+m.planted.stress);
   assert.equal(m.all.pnl,rows.reduce((a,row)=>a+row.variants[k].basePnl,0));
   assert.equal(m.all.random,rows.reduce((a,row)=>a+row.variants[k].shuffledPnl,0));
  }
 }
 for(const [k,m] of Object.entries(r.results.overall))assert.equal(m.all.pnl,r.results.verification.reduce((a,v)=>a+v.variants[k].all.pnl,0));
});
