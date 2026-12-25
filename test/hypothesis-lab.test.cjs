const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const e=vm.runInNewContext(fs.readFileSync('practice/engine.js','utf8')+'\nTraderPrepPractice');
const plain=x=>JSON.parse(JSON.stringify(x));
test('frozen hypotheses are exact exclusive confirmation slices of first raw signals',()=>{
 assert.deepEqual(plain(e.frozenHypotheses.map(x=>[x.family,x.filter,x.exit])),[['failedSweep','volumeOnly','bracket'],['openingBreak','both','trail'],['channelBreak','both','trail']]);
 assert.equal(e.hypothesisFilter({volume:true,volatility:true},'volumeOnly'),false);
 assert.equal(e.hypothesisFilter({volume:true,volatility:false},'volumeOnly'),true);
 assert.equal(e.hypothesisFilter({volume:true,volatility:true},'both'),true);
 for(const c of Object.keys(e.scenarios)){
  const bars=e.createInput('MES',c,8123,4).bars;
  const s=e.hypothesisSchedules(bars),raw=e.diagnosticSampleSignals(bars);
  const changed=e.hypothesisSchedules(bars.map((x,i)=>i<=60?x:{...x,open:x.open+100,high:x.high+100,low:x.low+100,close:x.close+100,volume:999999}));
  for(const h of e.frozenHypotheses){
   const x=s[h.id],sample=raw[h.family];
   assert.deepEqual(plain(x.unfiltered),plain(sample?[sample]:[]));
   assert.deepEqual(plain(x.filtered),plain(e.hypothesisFilter(sample,h.filter)?[sample]:[]));
   for(const k of ['unfiltered','filtered'])assert.deepEqual(plain(x[k].filter(x=>x.i<=60)),plain(changed[h.id][k].filter(x=>x.i<=60)));
  }
 }
});
test('all predeclared gate checks are required, including both costs and activity',()=>{
 const ok={pnl:200,stress:100,activeSessions:20,stressActiveSessions:20,dailyOvershoots:0,stressOvershoots:0};
 const bad={pnl:50,stress:25};
 const m={filtered:{ordinary:ok},unfiltered:{ordinary:bad},shuffled:{ordinary:bad}};
 assert.equal(e.hypothesisGate(m).passed,true);
 for(const [key,value] of [['pnl',0],['stress',0],['stressActiveSessions',19],['activeSessions',19],['dailyOvershoots',1],['stressOvershoots',1]])assert.equal(e.hypothesisGate({...m,filtered:{ordinary:{...ok,[key]:value}}}).passed,false);
 assert.equal(e.hypothesisGate({...m,unfiltered:{ordinary:{pnl:201,stress:25}}}).passed,false);
 assert.equal(e.hypothesisGate({...m,shuffled:{ordinary:{pnl:50,stress:101}}}).passed,false);
 // Known prior seed collision must be rejected.
 assert.throws(()=>e.hypothesisExperiment({product:'MES',sessions:100,seed:272491484^0x62c91a73}),/overlaps/);
});
test('three-set experiment reconciles every frozen candidate and comparator; no training or replacement entries',()=>{
 const j=e.hypothesisExperiment({product:'MES',sessions:100,seed:78001});assert.throws(()=>j.report(),/Complete/);assert.throws(()=>j.step(0));
 let s;do{s=j.step(20)}while(!s.completed);
 const r=plain(j.report());assert.equal(s.total,300);assert.equal(r.journal.length,300);
 assert.equal(new Set(r.options.seeds).size,3);assert.deepEqual(r.options.seeds,plain(e.hypothesisSeeds(78001)));assert.equal(r.training,undefined);
 for(const set of r.results.sets){
  const rows=r.journal.filter(x=>x.seed===set.seed);assert.equal(rows.length,100);
  assert.equal(new Set(rows.map(x=>x.donorSession)).size,100);
  for(const row of rows){
   assert.notEqual(row.session,row.donorSession);assert.equal((row.session-1)%8,(row.donorSession-1)%8);
   const donor=rows.find(x=>x.session===row.donorSession);
   for(const h of r.hypotheses){
    const x=row.hypotheses[h.id];assert.deepEqual(x.shuffled.signal,donor.hypotheses[h.id].filtered.signal);
    assert.deepEqual(x.filtered.signal,e.hypothesisFilter(x.unfiltered.signal,h.filter)?x.unfiltered.signal:null);
    for(const y of Object.values(x)){
     assert.ok(y.trades.length<=1&&y.stressTrades.length<=1);
     assert.equal(y.trades.reduce((a,t)=>a+t.pnl,0),y.basePnl);assert.equal(y.stressTrades.reduce((a,t)=>a+t.pnl,0),y.stressPnl);
     if(!y.signal)assert.equal(y.trades.length+y.stressTrades.length,0);
    }
   }
  }
  for(const h of r.hypotheses){
   for(const [k,m] of Object.entries(set.hypotheses[h.id])){
    assert.equal(m.all.sessions,100);assert.equal(m.ordinary.sessions,88);assert.equal(m.planted.sessions,12);
    assert.equal(m.all.pnl,m.ordinary.pnl+m.planted.pnl);assert.equal(m.all.stress,m.ordinary.stress+m.planted.stress);
    assert.equal(m.all.pnl,rows.reduce((a,row)=>a+row.hypotheses[h.id][k].basePnl,0));
    assert.equal(m.all.stress,rows.reduce((a,row)=>a+row.hypotheses[h.id][k].stressPnl,0));
   }
   const verdict=r.verdicts[h.id].sets.find(x=>x.seed===set.seed);
   assert.deepEqual(verdict.checks,plain(e.hypothesisGate(set.hypotheses[h.id]).checks));
  }
 }
 for(const h of r.hypotheses){
  for(const [k,m] of Object.entries(r.results.overall[h.id]))assert.equal(m.all.pnl,r.results.sets.reduce((a,set)=>a+set.hypotheses[h.id][k].all.pnl,0));
  assert.equal(r.verdicts[h.id].passed,r.verdicts[h.id].sets.every(x=>x.passed));
 }
});
