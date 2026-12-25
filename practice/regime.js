// V77.8: predeclared synthetic-only breakout distinction and confirmation ablations.
// Generator labels are used solely for offline stratification, never for routing.
const regimeRevision='regime-2 / replay-77.2';
const regimeContexts=Object.freeze({...contexts,breakout:Object.freeze(['channelBreak','openingBreak','compressionBreak','retestBreak','impulse'])});
const regimeVariants=Object.freeze(['legacy','split','volume','volatility','both','noPlantBoth']);
const regimeSeeds=seed=>[seed^0x53a9b4d1,seed^0x19d8f803,seed^0x36f4a71b].map(x=>x>>>0);
const regimeProtocol=Object.freeze({rangeLookback:20,breakoutPersistence:3,breakoutBufferPriorMeanRange:.1,volumeRatio:1.25,trueRangeRatio:1.25,minimumActiveDaysPerDiscoveryHalf:5,verificationSeeds:3,minimumPrimaryActiveDaysPerSeed:20,primary:'noPlantBoth'});
function trueRange(bars,i){const b=bars[i],p=bars[i-1].close;return Math.max(b.high-b.low,Math.abs(b.high-p),Math.abs(b.low-p))}
function regimeObservation(bars,i){
 const legacy=detectRegime(bars,i);
 if(i<23||i>=bars.length||bars.slice(i-23,i+1).some(b=>b.synthetic))return {regime:legacy,legacy,direction:0,volume:false,volatility:false};
 const prior=bars.slice(i-20,i),avgVolume=prior.reduce((s,b)=>s+b.volume,0)/20;
 const avgTR=prior.reduce((s,b,k)=>s+trueRange(bars,i-20+k),0)/20;
 const volume=avgVolume>0&&bars[i].volume>=regimeProtocol.volumeRatio*avgVolume;
 const volatility=avgTR>0&&trueRange(bars,i)>=regimeProtocol.trueRangeRatio*avgTR;
 // Distinguish a recently breached range from mere directional persistence.
 // A recent breach must still be held at the current close.
 let direction=0;
 if(legacy!=='shock'&&legacy!=='quiet'){
  for(let j=i;j>i-regimeProtocol.breakoutPersistence;j--){
   const past=bars.slice(j-20,j),hi=Math.max(...past.map(b=>b.high)),lo=Math.min(...past.map(b=>b.low)),buffer=.1*meanRange(past);
   const close=bars[j].close,now=bars[i].close;
   if(close>hi+buffer&&now>hi+buffer){direction=1;break}
   if(close<lo-buffer&&now<lo-buffer){direction=-1;break}
  }
 }
 return {legacy,regime:direction?'breakout':legacy,direction,volume,volatility};
}
function regimeSchedule(bars){
 const ticks=bars.map(x=>({...x,open:x.open*4,high:x.high*4,low:x.low*4,close:x.close*4}));
 const legacy=Object.fromEntries(adaptiveFamilies.map(f=>[f,[]])),split=Object.fromEntries(adaptiveFamilies.map(f=>[f,[]]));
 const hypotheses=Object.fromEntries(adaptiveFamilies.map(f=>[f,hypothesis(f)]));
 const regimeBars=Object.fromEntries(Object.keys(regimeContexts).map(k=>[k,0]));
 for(let i=21;i<ticks.length-1;i++){
  const o=regimeObservation(ticks,i);regimeBars[o.regime]++;
  for(const f of adaptiveFamilies){
   const side=signalV2(ticks,i,hypotheses[f]);if(!side)continue;
   if(contexts[o.legacy].includes(f))legacy[f].push({i,side,family:f,regime:o.legacy,volume:o.volume,volatility:o.volatility});
   if(regimeContexts[o.regime].includes(f)&&(!o.direction||o.direction===side))split[f].push({i,side,family:f,regime:o.regime,volume:o.volume,volatility:o.volatility});
  }
 }
 return {legacy,split,regimeBars};
}
function regimeRoute(schedule,policy,variant){
 const map=variant==='legacy'?schedule.legacy:schedule.split;
 const requireVolume=['volume','both','noPlantBoth'].includes(variant),requireVolatility=['volatility','both','noPlantBoth'].includes(variant);
 const out=Object.values(map).flat().filter(s=>policy[s.regime]===s.family&&(!requireVolume||s.volume)&&(!requireVolatility||s.volatility));
 return out.sort((a,b)=>a.i-b.i);
}
function regimeJournal(r,route,bars){
 const signals=new Map(route.map(x=>[x.i,x]));
 return tradeJournal(r,route,bars).map(t=>({...t,volumeConfirmed:signals.get(t.signalBar).volume,volatilityConfirmed:signals.get(t.signalBar).volatility}));
}
function regimeMetrics(){return Object.fromEntries(regimeVariants.map(k=>[k,{all:metric(),ordinary:metric(),planted:metric()}]))}
function regimeExperiment(options){
 const o=normalize({...options,scenario:'mixed',configuration:hypothesis('openingBreak')});
 const seeds={discovery:o.seed,verification:regimeSeeds(o.seed)},types=Object.keys(scenarios);
 const condition=i=>types[i%types.length],market=(seed,i)=>createInput(o.product,condition(i),seed,i);
 const stats={legacy:trainingStats(),split:trainingStats(regimeContexts),noPlantBoth:trainingStats(regimeContexts)};
 const discoveryCounts={ordinary:0,planted:0};
 const results={overall:regimeMetrics(),verification:seeds.verification.map(seed=>({seed,variants:regimeMetrics()}))},journal=[];
 const total=4*o.sessions,h=hypothesis('openingBreak');
 let done=0,policies=null;
 function fit(input,s,half,group){
  const groups=group==='planted'?['legacy','split']:['legacy','split','noPlantBoth'];
  for(const k of groups){
   for(const f of adaptiveFamilies){
    const schedule=(k==='legacy'?s.legacy[f]:s.split[f]).filter(x=>k!=='noPlantBoth'||x.volume&&x.volatility);
    if(!schedule.length)continue;
    for(const stress of [false,true])recordTraining(stats[k],tradeJournal(replay(input,hypothesis(f),stress,schedule),schedule,input.bars),half,stress);
   }
  }
 }
 function freeze(){
  policies=Object.freeze({legacy:choosePolicy(stats.legacy),split:choosePolicy(stats.split,regimeContexts),noPlantBoth:choosePolicy(stats.noPlantBoth,regimeContexts)});
 }
 function session(phase,i){
  const seed=phase===0?seeds.discovery:seeds.verification[phase-1],input=market(seed,i),half=Number(i>=Math.floor(o.sessions/2)),c=condition(i),group=c==='breakout'?'planted':'ordinary',s=regimeSchedule(input.bars);
  if(!phase){discoveryCounts[group]++;fit(input,s,half,group);return}
  // Shuffle whole schedules between different sessions from the same scenario.
  // Cycle by a nonzero seeded offset within each stratum; no self-match.
  const n=Math.floor((o.sessions-1-i%types.length)/types.length)+1;
  const shift=1+Math.floor(rng(seed^Math.imul(i%types.length+1,0x52be19))()*(n-1));
  const donorIndex=i%types.length+types.length*((Math.floor(i/types.length)+shift)%n);
  const donor=regimeSchedule(market(seed,donorIndex).bars),row={seed,session:i+1,condition:c,donorSession:donorIndex+1,regimeBars:s.regimeBars,variants:{}};
  for(const k of regimeVariants){
   const p=policies[k==='legacy'?'legacy':k==='noPlantBoth'?'noPlantBoth':'split'];
   const route=regimeRoute(s,p,k),controlRoute=regimeRoute(donor,p,k);
   const base=replay(input,h,false,route),stress=replay(input,h,true,route),control=replay(input,h,false,controlRoute);
   for(const stage of [results.overall,results.verification[phase-1].variants])for(const stratum of ['all',group])addMetric(stage[k][stratum],base,stress,half,c,control);
   row.variants[k]={signals:route.length,riskRejected:base.diagnostics.discoveryRiskRejected??0,volatilityRejected:base.diagnostics.discoveryVolatilityRejected??0,basePnl:base.netPnl,stressPnl:stress.netPnl,shuffledPnl:control.netPnl,trades:regimeJournal(base,route,input.bars),stressTrades:regimeJournal(stress,route,input.bars)};
  }
  journal.push(row);
 }
 return {step(max=1){
  if(!Number.isInteger(max)||max<1||max>20)throw Error('Invalid chunk size.');
  for(let n=0;n<max&&done<total;n++){session(Math.floor(done/o.sessions),done%o.sessions);done++;if(done===o.sessions)freeze()}
  return {done,total,completed:done===total,phase:done<o.sessions?'discovery':'verification',verification:Math.min(3,Math.floor(done/o.sessions))};
 },report(){
  if(done!==total)throw Error('Complete all four phases first.');
  const primary=results.overall.noPlantBoth.ordinary;
  const robust=results.verification.every(v=>{const m=v.variants.noPlantBoth.ordinary;return m.pnl>0&&m.stress>0&&m.pnl>m.random&&m.activeSessions>=20&&m.dailyOvershoots===0&&m.stressOvershoots===0});
  const status=!primary.trades?'no eligible trades':robust?'promising non-planted synthetic result':'not supported across fresh seeds';
  return JSON.parse(JSON.stringify({revision:regimeRevision,source:'synthetic',protocol:regimeProtocol,options:{product:o.product,sessionsPerSet:o.sessions,seeds,configuration:baselineConfig},risk:{contracts:1,capital:500,maxTradeRisk:modelRisk[o.product],maxDailyLoss:50,maxTrades:3},contexts:regimeContexts,policies,training:stats,discoveryCounts,results,status,journal}));
 }};
}
