// V78.0: frozen hypotheses from V77.9 discovery diagnostics (MES seed
// 272491484). No fitting, tuning, AI, data, or broker access.
const hypothesisRevision='hypothesis-1 / replay-77.2';
const frozenHypotheses=Object.freeze([
 Object.freeze({id:'failedSweepVolume',family:'failedSweep',filter:'volumeOnly',exit:'bracket',label:'Failed Sweep · volume only · bracket'}),
 Object.freeze({id:'openingBreakBoth',family:'openingBreak',filter:'both',exit:'trail',label:'Opening Break · both · trailing'}),
 Object.freeze({id:'channelBreakBoth',family:'channelBreak',filter:'both',exit:'trail',label:'Channel Break · both · trailing'})
]);
// New seed derivation, distinct from V77.7–V77.9. Reject known prior
// discovery/verification seeds; repeating a V78 master reproduces the trial.
const previousHypothesisSeeds=new Set([12026,20261224,1724819555,895950002,1247519020,435295741,1401116975,2091845175,272491484,1133795085,166009823,650724551,2132168800,1345982328,1403623979,433641209,921995745]);
const hypothesisSeeds=seed=>[0x62c91a73,0x0e754b9d,0x4596d12f].map(x=>(seed^x)>>>0);
const hypothesisProtocol=Object.freeze({sets:3,sourceDiscoverySeed:272491484,firstRawSignalOnly:true,minimumRemainingBars:10,minimumActiveDaysPerSet:20,comparisons:['noTrade','unfiltered','shuffled'],primary:'ordinary',filterThreshold:1.25,stressSlippageTicks:2});
function hypothesisFilter(signal,filter){
 return !!signal&&(filter==='volumeOnly'?signal.volume&&!signal.volatility:filter==='both'?signal.volume&&signal.volatility:false);
}
function hypothesisSchedules(bars){
 // Exactly the V77.9 sample definition: earliest raw signal per family,
 // regardless of compatible regime. Never hunt for a later qualifying signal.
 const samples=diagnosticSampleSignals(bars);
 return Object.fromEntries(frozenHypotheses.map(h=>{
  const x=samples[h.family],unfiltered=x?[x]:[];
  return [h.id,{unfiltered,filtered:hypothesisFilter(x,h.filter)?[x]:[]}];
 }));
}
function hypothesisMetric(){return {...metric(),sessions:0,stressActiveSessions:0,signaledSessions:0}}
function hypothesisAccumulate(m,b,s,half,c,route){
 addMetric(m,b,s,half,c);
 m.sessions++;m.stressActiveSessions+=Number(s.trades.length>0);m.signaledSessions+=Number(route.length>0);
}
const hypothesisComparators=['filtered','unfiltered','shuffled'];
function hypothesisResults(){
 return Object.fromEntries(frozenHypotheses.map(h=>[h.id,Object.fromEntries(hypothesisComparators.map(k=>[k,{all:hypothesisMetric(),ordinary:hypothesisMetric(),planted:hypothesisMetric()}]))]));
}
function hypothesisGate(metrics){
 const f=metrics.filtered.ordinary,u=metrics.unfiltered.ordinary,s=metrics.shuffled.ordinary;
 // Same session sample including stand-aside days. Predeclared rather than
 // choosing the best P&L or tuning thresholds after seeing verification.
 const checks={
  sufficientActivity:f.activeSessions>=hypothesisProtocol.minimumActiveDaysPerSet&&f.stressActiveSessions>=hypothesisProtocol.minimumActiveDaysPerSet,
  positiveBase:f.pnl>0,positiveStress:f.stress>0,
  beatsUnfilteredBase:f.pnl>u.pnl,beatsUnfilteredStress:f.stress>u.stress,
  beatsShuffledBase:f.pnl>s.pnl,beatsShuffledStress:f.stress>s.stress,
  noOvershoot:f.dailyOvershoots===0&&f.stressOvershoots===0
 };
 return {passed:Object.values(checks).every(Boolean),checks};
}
function hypothesisExperiment(options){
 const o=normalize({...options,scenario:'mixed',configuration:hypothesis('openingBreak')});
 const seeds=hypothesisSeeds(o.seed);
 if(seeds.some(s=>previousHypothesisSeeds.has(s)))throw Error('This master seed overlaps a recorded earlier experiment. Generate a new seed.');
 const types=Object.keys(scenarios),condition=i=>types[i%types.length],market=(seed,i)=>createInput(o.product,condition(i),seed,i);
 const results={overall:hypothesisResults(),sets:seeds.map(seed=>({seed,hypotheses:hypothesisResults()}))},journal=[];
 const total=seeds.length*o.sessions;let done=0;
 function session(set,i){
  const seed=seeds[set],c=condition(i),group=c==='breakout'?'planted':'ordinary',half=Number(i>=Math.floor(o.sessions/2));
  const input=market(seed,i),schedules=hypothesisSchedules(input.bars);
  // Whole filtered signal schedule from another session of the SAME
  // synthetic scenario. Bijective nonzero offset per scenario, same
  // first-signal/no-trade frequency in distribution, actual fills may differ.
  const n=Math.floor((o.sessions-1-i%types.length)/types.length)+1;
  const shift=1+Math.floor(rng(seed^Math.imul(i%types.length+1,0x7e948a09))()*(n-1));
  const donorIndex=i%types.length+types.length*((Math.floor(i/types.length)+shift)%n);
  const donor=hypothesisSchedules(market(seed,donorIndex).bars);
  const row={seed,session:i+1,condition:c,donorSession:donorIndex+1,hypotheses:{}};
  for(const h of frozenHypotheses){
   const config=hypothesis(h.family,h.exit),routes={...schedules[h.id],shuffled:donor[h.id].filtered},out={};
   const cache=new Map();
   function run(route,stress){
    const key=Number(stress)+':'+route.map(x=>x.i+'/'+x.side).join(',');
    if(!cache.has(key))cache.set(key,replay(input,config,stress,route));
    return cache.get(key);
   }
   for(const k of hypothesisComparators){
    const route=routes[k],b=run(route,false),s=run(route,true);
    for(const scope of [results.overall,results.sets[set].hypotheses])for(const stratum of ['all',group])hypothesisAccumulate(scope[h.id][k][stratum],b,s,half,c,route);
    out[k]={signal:route[0]??null,basePnl:b.netPnl,stressPnl:s.netPnl,trades:regimeJournal(b,route,input.bars),stressTrades:regimeJournal(s,route,input.bars)};
   }
   row.hypotheses[h.id]=out;
  }
  journal.push(row);
 }
 return {step(max=1){
  if(!Number.isInteger(max)||max<1||max>20)throw Error('Invalid chunk size.');
  for(let j=0;j<max&&done<total;j++){session(Math.floor(done/o.sessions),done%o.sessions);done++}
  return {done,total,completed:done===total,set:Math.min(seeds.length,Math.floor(done/o.sessions)+1)};
 },report(){
  if(done!==total)throw Error('Complete all three frozen verification sets first.');
  const verdicts=Object.fromEntries(frozenHypotheses.map(h=>{
   const checks=results.sets.map(s=>({seed:s.seed,...hypothesisGate(s.hypotheses[h.id])}));
   const passed=checks.every(x=>x.passed),adequate=checks.every(x=>x.checks.sufficientActivity);
   return [h.id,{passed,status:passed?'passes synthetic screens':!adequate?'insufficient activity':'not supported across seeds',sets:checks}];
  }));
  return JSON.parse(JSON.stringify({revision:hypothesisRevision,source:'synthetic',protocol:hypothesisProtocol,hypotheses:frozenHypotheses,options:{product:o.product,sessionsPerSet:o.sessions,masterSeed:o.seed,seeds,configuration:baselineConfig},risk:{contracts:1,capital:500,maxTradeRisk:modelRisk[o.product],maxDailyLoss:50,maxTrades:3},results,verdicts,status:Object.values(verdicts).some(v=>v.passed)?'at least one hypothesis passes synthetic screens':'stand aside · no supported hypothesis',journal}));
 }};
}
