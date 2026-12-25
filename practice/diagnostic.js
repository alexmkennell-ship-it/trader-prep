// V77.9: independent confirmation fitting, discovery-only matched exit/entry
// diagnostics and paired positive/null controls. No desk, data, or AI calls.
const diagnosticRevision='diagnostic-1 / replay-77.2';
const diagnosticFilters=Object.freeze(['none','volume','volatility','both']);
function diagnosticFilter(s,k){return (k!=='volume'&&k!=='both'||s.volume)&&(k!=='volatility'&&k!=='both'||s.volatility)}
function diagnosticScore(x){return x.stress[0]+x.stress[1]}
function diagnosticEligible(x){return x.base.every(v=>v>0)&&x.stress.every(v=>v>0)&&x.baseSessions.every(v=>v>=5)&&x.stressSessions.every(v=>v>=5)}
function diagnosticFreeze(stats){
 const policies=Object.fromEntries(diagnosticFilters.map(k=>[k,choosePolicy(stats[k],regimeContexts)]));
 // One predeclared primary route per context across independently trained
 // filters; rank solely by discovery stressed P&L, fixed tie order.
 const primary=Object.fromEntries(Object.entries(regimeContexts).map(([regime,fs])=>{
  const candidates=diagnosticFilters.flatMap(k=>fs.map(f=>({filter:k,family:f,x:stats[k][regime][f]}))).filter(c=>diagnosticEligible(c.x));
  candidates.sort((a,b)=>diagnosticScore(b.x)-diagnosticScore(a.x)||diagnosticFilters.indexOf(a.filter)-diagnosticFilters.indexOf(b.filter)||fs.indexOf(a.family)-fs.indexOf(b.family));
  const c=candidates[0];return [regime,c?Object.freeze({family:c.family,filter:c.filter}):null];
 }));
 return Object.freeze({...policies,primary:Object.freeze(primary)});
}
function diagnosticRoute(s,policies,k){
 return Object.values(s.split).flat().filter(x=>{
  const p=policies[k][x.regime];
  return k==='primary'?p?.family===x.family&&diagnosticFilter(x,p.filter):p===x.family&&diagnosticFilter(x,k);
 }).sort((a,b)=>a.i-b.i);
}
const diagnosticVariants=[...diagnosticFilters,'primary'];
function diagnosticMetrics(){return Object.fromEntries(diagnosticVariants.map(k=>[k,{all:metric(),ordinary:metric(),planted:metric()}]))}
function diagnosticEntryBin(){return {signals:0,fills:0,horizonNet:0,horizonPositive:0,bracketNet:0,bracketWins:0}}
function diagnosticExitBin(){return {matched:0,base:Object.fromEntries(exits.map(x=>[x,0])),stress:Object.fromEntries(exits.map(x=>[x,0]))}}
function diagnosticEntryKeys(s){return ['all','regime:'+s.regime,'compatibility:'+(s.compatible?'compatible':'outside route map'),'time:'+(s.i<60?'early':'late'),'side:'+(s.side===1?'long':'short'),'confirmation:'+(s.volume?s.volatility?'both':'volume':s.volatility?'volatility':'none')]}
function diagnosticSampleSignals(bars){
 const ticks=bars.map(x=>({...x,open:x.open*4,high:x.high*4,low:x.low*4,close:x.close*4}));
 const h=Object.fromEntries(adaptiveFamilies.map(f=>[f,hypothesis(f)])),out={};
 // Explore raw signals even outside the constrained route map. Sample at
 // most one per family/day, leaving ten bars for a fixed-horizon diagnostic.
 for(let i=21;i+10<ticks.length;i++){
  const o=regimeObservation(ticks,i);
  for(const f of adaptiveFamilies){
   if(out[f])continue;
   const side=signalV2(ticks,i,h[f]);
   if(side)out[f]={i,side,family:f,regime:o.regime,volume:o.volume,volatility:o.volatility,compatible:regimeContexts[o.regime].includes(f)&&(!o.direction||o.direction===side)};
  }
  if(Object.keys(out).length===adaptiveFamilies.length)break;
 }
 return out;
}
function diagnosticSample(input,signal,f,diagnostics,journal,sessionIndex){
 // Entry sampling uses no future values, only the known session length.
 if(!signal)return;
 const route=[signal],base=replay(input,hypothesis(f),false,route),stress=replay(input,hypothesis(f),true,route);
 const fill=base.trades[0],stressFill=stress.trades[0],bins=diagnostics.entry[f],keys=diagnosticEntryKeys(signal);
 const multiplier=input.product==='MES'?5:2,slip=.25;
 // Counterfactual fixed-horizon mark from actual modeled entry; ignores
 // protective exits, not an executable strategy. Fees + exit slip included.
 const horizon=fill?(input.bars[signal.i+10].close-fill.entryPrice)*signal.side*multiplier-2-slip*multiplier:null;
 for(const k of keys){const b=bins[k]??=diagnosticEntryBin();b.signals++;if(fill){b.fills++;b.horizonNet+=horizon;b.horizonPositive+=Number(horizon>0);b.bracketNet+=fill.pnl;b.bracketWins+=Number(fill.pnl>0)}}
 const row={session:sessionIndex+1,family:f,signal,entryFilled:!!fill,horizonNet:horizon,bracket:fill??null,matchedExits:null};
 if(fill&&stressFill&&fill.entryTime===stressFill.entryTime){
  const b=diagnostics.exits[f],values={base:{bracket:fill.pnl},stress:{bracket:stressFill.pnl}};
  // All exit comparators replay exactly that same isolated candidate with
  // identical initial entry and cost assumption. No later entries allowed.
  let matched=true;
  for(const exit of exits.filter(x=>x!=='bracket')){
   for(const [cost,original] of [['base',fill],['stress',stressFill]]){
    const t=replay(input,hypothesis(f,exit),cost==='stress',route).trades[0];
    if(!t||t.entryTime!==original.entryTime||t.entryPrice!==original.entryPrice||t.stopTicks!==original.stopTicks||t.targetTicks!==original.targetTicks){matched=false;continue}
    values[cost][exit]=t.pnl;
   }
  }
  if(matched){b.matched++;for(const cost of ['base','stress'])for(const exit of exits)b[cost][exit]+=values[cost][exit];row.matchedExits=values}
 }
 journal.push(row);
}
// Separate paired artificial control: identical pre-signal paths and marker
// under both scenarios, then random walk vs planted continuation. The detector
// sees only the prefix; neither condition name nor planting time is supplied.
function diagnosticControlInput(product,seed,index,edge){
 const random=rng((seed^Math.imul(index+1,0x6ac690c5))>>>0),base=(product==='MES'?7000:25000)*4;
 const at=35+Math.floor(random()*30),side=random()<.5?-1:1;
 const bars=[],time=Date.UTC(2000,0,3,14,30);let p=base;
 for(let i=0;i<120;i++){
  const open=p,z=Math.floor(random()*7)-3;
  if(i<at)p=base+Math.max(-5,Math.min(5,p-base+z));
  else if(i===at){const ref=bars.slice(i-20,i);p=side===1?Math.max(...ref.map(b=>b.high*4))+4:Math.min(...ref.map(b=>b.low*4))-4}
  else p+=z+(edge&&i<=at+20?side*4:0);
  const high=Math.max(open,p)+1,low=Math.min(open,p)-1;
  bars.push({time:new Date(time+i*60000).toISOString(),instrumentId:1,open:open/4,high:high/4,low:low/4,close:p/4,volume:i===at?5000:1000});
 }
 return {source:'synthetic',product,missingEdges:0,bars};
}
function diagnosticControlRoute(input){return regimeSchedule(input.bars).split.channelBreak.filter(x=>x.regime==='breakout'&&x.volume&&x.volatility)}
function diagnosticCalibrationStats(){return {base:[0,0],stress:[0,0],baseTrades:[0,0],stressTrades:[0,0],baseSessions:[0,0],stressSessions:[0,0]}}
function diagnosticRobust(m){return m.pnl>0&&m.stress>0&&m.pnl>m.random&&m.activeSessions>=20&&m.dailyOvershoots===0&&m.stressOvershoots===0}
function diagnosticExperiment(options){
 const o=normalize({...options,scenario:'mixed',configuration:hypothesis('openingBreak')});
 const seeds={discovery:o.seed,verification:regimeSeeds(o.seed)},types=Object.keys(scenarios),condition=i=>types[i%types.length],market=(seed,i)=>createInput(o.product,condition(i),seed,i);
 const stats=Object.fromEntries(diagnosticFilters.map(k=>[k,trainingStats(regimeContexts)]));
 const discoveryCounts={ordinary:0,planted:0};
 const diagnostics={entry:Object.fromEntries(adaptiveFamilies.map(f=>[f,{}])),exits:Object.fromEntries(adaptiveFamilies.map(f=>[f,diagnosticExitBin()]))};
 const results={overall:diagnosticMetrics(),verification:seeds.verification.map(seed=>({seed,variants:diagnosticMetrics()}))};
 const calibration={pairsPerSet:100,discoverySeed:(seeds.discovery^0x0798de35)>>>0,training:{edge:diagnosticCalibrationStats(),null:diagnosticCalibrationStats()},verification:seeds.verification.map(marketSeed=>({marketSeed,seed:(marketSeed^0x0798de35)>>>0,edge:metric(),null:metric()}))};
 const discoveryJournal=[],journal=[],calibrationJournal=[];
 const perSet=o.sessions+calibration.pairsPerSet,total=4*perSet,h=hypothesis('openingBreak');let done=0,policies=null;
 function fit(input,s,half,i){
  const samples=diagnosticSampleSignals(input.bars);
  for(const f of adaptiveFamilies){
   // Independent replays; reuse identical schedules, but never require an
   // unfiltered map to qualify first.
   const seen=new Map();
   for(const k of diagnosticFilters){
    const route=s.split[f].filter(x=>diagnosticFilter(x,k));if(!route.length)continue;
    const key=route.map(x=>x.i).join(',');
    if(!seen.has(key))seen.set(key,[false,true].map(stress=>tradeJournal(replay(input,hypothesis(f),stress,route),route,input.bars)));
    const [base,stress]=seen.get(key);recordTraining(stats[k],base,half,false);recordTraining(stats[k],stress,half,true);
   }
   diagnosticSample(input,samples[f],f,diagnostics,discoveryJournal,i);
  }
 }
 function session(phase,i){
  const seed=phase===0?seeds.discovery:seeds.verification[phase-1],input=market(seed,i),half=Number(i>=Math.floor(o.sessions/2)),c=condition(i),group=c==='breakout'?'planted':'ordinary',s=regimeSchedule(input.bars);
  if(!phase){discoveryCounts[group]++;if(group==='ordinary')fit(input,s,half,i);return}
  const n=Math.floor((o.sessions-1-i%types.length)/types.length)+1;
  const shift=1+Math.floor(rng(seed^Math.imul(i%types.length+1,0x52be19))()*(n-1));
  const donorIndex=i%types.length+types.length*((Math.floor(i/types.length)+shift)%n);
  const donor=regimeSchedule(market(seed,donorIndex).bars),row={seed,session:i+1,condition:c,donorSession:donorIndex+1,regimeBars:s.regimeBars,variants:{}};
  const replayCache=new Map();
  function evaluate(route,stress){const key=Number(stress)+':'+route.map(x=>x.i+'/'+x.side).join(',');if(!replayCache.has(key))replayCache.set(key,replay(input,h,stress,route));return replayCache.get(key)}
  for(const k of diagnosticVariants){
   const route=diagnosticRoute(s,policies,k),controlRoute=diagnosticRoute(donor,policies,k);
   const base=evaluate(route,false),stress=evaluate(route,true),control=evaluate(controlRoute,false);
   for(const stage of [results.overall,results.verification[phase-1].variants])for(const stratum of ['all',group])addMetric(stage[k][stratum],base,stress,half,c,control);
   row.variants[k]={signals:route.length,basePnl:base.netPnl,stressPnl:stress.netPnl,shuffledPnl:control.netPnl,trades:regimeJournal(base,route,input.bars),stressTrades:regimeJournal(stress,route,input.bars)};
  }
  journal.push(row);
 }
 function calibrate(phase,i){
  const seed=phase===0?calibration.discoverySeed:calibration.verification[phase-1].seed,half=Number(i>=50);
  for(const kind of ['edge','null']){
   const input=diagnosticControlInput(o.product,seed,i,kind==='edge'),route=diagnosticControlRoute(input);
   const base=replay(input,h,false,route),stress=replay(input,h,true,route);
   if(!phase){
    const x=calibration.training[kind];
    for(const [key,r] of [['base',base],['stress',stress]]){x[key][half]+=r.netPnl;x[key+'Trades'][half]+=r.trades.length;x[key+'Sessions'][half]+=Number(r.trades.length>0)}
   }else{
    const shift=1+Math.floor(rng(seed^0x68fa54)()*99),donor=(i+shift)%100;
    const control=replay(input,h,false,diagnosticControlRoute(diagnosticControlInput(o.product,seed,donor,kind==='edge')));
    addMetric(calibration.verification[phase-1][kind],base,stress,half,kind,control);
    calibrationJournal.push({seed,kind,session:i+1,donorSession:donor+1,signals:route.length,basePnl:base.netPnl,stressPnl:stress.netPnl,shuffledPnl:control.netPnl,trades:regimeJournal(base,route,input.bars),stressTrades:regimeJournal(stress,route,input.bars)});
   }
  }
 }
 return {step(max=1){
  if(!Number.isInteger(max)||max<1||max>20)throw Error('Invalid chunk size.');
  for(let n=0;n<max&&done<total;n++){
   const phase=Math.floor(done/perSet),i=done%perSet;
   if(i<o.sessions)session(phase,i);else calibrate(phase,i-o.sessions);
   done++;if(done===perSet)policies=diagnosticFreeze(stats);
  }
  return {done,total,completed:done===total,phase:done<perSet?'discovery':'verification',verification:Math.min(3,Math.floor(done/perSet)),calibration:done%perSet>=o.sessions};
 },report(){
  if(done!==total)throw Error('Complete all four sets and control pairs first.');
  const primary=results.overall.primary.ordinary;
  const controlVerdicts=Object.fromEntries(['edge','null'].map(k=>[k,{discoveryEligible:diagnosticEligible(calibration.training[k]),accepted:diagnosticEligible(calibration.training[k])&&calibration.verification.every(v=>diagnosticRobust(v[k]))}]));
  const calibrationPassed=controlVerdicts.edge.accepted&&!controlVerdicts.null.accepted;
  const robust=calibrationPassed&&results.verification.every(v=>diagnosticRobust(v.variants.primary.ordinary));
  const status=!calibrationPassed?'calibration inconclusive or failed':!primary.trades?'no eligible trades':robust?'promising non-planted synthetic result':'not supported across fresh seeds';
  return JSON.parse(JSON.stringify({revision:diagnosticRevision,source:'synthetic',protocol:{filters:diagnosticFilters,primary:'discovery-selected family and filter per context',horizonBars:10,controlPairsPerSet:100,minimumActiveDaysPerDiscoveryHalf:5,minimumActiveDaysPerVerificationSet:20},options:{product:o.product,sessionsPerSet:o.sessions,seeds,configuration:baselineConfig},risk:{contracts:1,capital:500,maxTradeRisk:modelRisk[o.product],maxDailyLoss:50,maxTrades:3},contexts:regimeContexts,policies,training:stats,discoveryCounts,diagnostics,calibration:{...calibration,verdicts:controlVerdicts,passed:calibrationPassed},results,status,discoveryJournal,journal,calibrationJournal}));
 }};
}
