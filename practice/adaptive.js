// V77.7 synthetic-only research. No access to condition labels, seed, future
// candles or execution state in the detector/router. Every route shares the
// same stop/target/exit settings and a single session-level replay risk gate.
const adaptiveRevision='adaptive-1 / replay-77.2';
const adaptiveFamilies=grammar.family.slice();
const baselineConfig={lookback:20,threshold:.1,stop:1,ratio:2,direction:'both',period:'all',regime:'any',volume:'any',exit:'bracket'};
const contexts=Object.freeze({
 compression:Object.freeze(['compressionBreak','retestBreak']),
 opening:Object.freeze(['openingBreak','impulse']),
 trend:Object.freeze(['trendPullback','channelBreak','retestBreak']),
 range:Object.freeze(['failedSweep','meanReclaim']),
 quiet:Object.freeze([]),shock:Object.freeze([]),uncertain:Object.freeze([])
});
const hypothesis=(family,exit='bracket')=>({...baselineConfig,family,exit});
function extent(b){return Math.max(...b.map(x=>x.high))-Math.min(...b.map(x=>x.low))}
function meanRange(b){return b.reduce((s,x)=>s+x.high-x.low,0)/b.length}
// Only observed closed bars through i. Rules are fixed, not optimized on the
// synthetic generator's condition labels. Current-bar volume is known at close.
function detectRegime(bars,i){
 if(!Number.isInteger(i)||i<21||i>=bars.length)return 'uncertain';
 const prior=bars.slice(i-20,i),first=prior.slice(0,10),recent=prior.slice(10),b=bars[i];
 if([...prior,b].some(x=>x.synthetic))return 'uncertain';
 const width=extent(first),narrow=extent(recent),oldVol=meanRange(first),newVol=meanRange([...recent.slice(1),b]);
 const path=prior.slice(1).reduce((s,x,k)=>s+Math.abs(x.close-prior[k].close),0);
 const efficiency=path?Math.abs(prior.at(-1).close-prior[0].close)/path:0;
 const volAvg=prior.reduce((s,x)=>s+x.volume,0)/prior.length;
 if(oldVol<=0||newVol<=0||newVol<oldVol*.5)return 'quiet';
 if(newVol>1.8*oldVol)return 'shock';
 if(width>0&&narrow<=.65*width)return 'compression';
 if(i<50&&(efficiency>=.4||b.volume>=1.25*volAvg))return 'opening';
 if(efficiency>=.5)return 'trend';
 if(efficiency<=.25)return 'range';
 return 'uncertain';
}
// All schedules are computed before execution from causal closed-bar signals;
// a supplied schedule preserves the next-open fills and shared daily limits.
function adaptiveSchedule(bars,policy=null){
 const tickBars=bars.map(x=>({...x,open:x.open*4,high:x.high*4,low:x.low*4,close:x.close*4}));
 const all=Object.fromEntries(adaptiveFamilies.map(f=>[f,[]]));
 const compatible=Object.fromEntries(adaptiveFamilies.map(f=>[f,[]]));
 const observed=[],rule=[],learned=[],regimeBars=Object.fromEntries(Object.keys(contexts).map(k=>[k,0]));
 const h=Object.fromEntries(adaptiveFamilies.map(f=>[f,hypothesis(f)]));
 for(let i=21;i<tickBars.length-1;i++){
  const regime=detectRegime(tickBars,i);regimeBars[regime]++;
  const candidates=[];
  for(const f of adaptiveFamilies){const side=signalV2(tickBars,i,h[f]);if(side){const s={i,side,family:f,regime};all[f].push(s);if(contexts[regime].includes(f)){compatible[f].push(s);candidates.push(s)}}}
  const first=contexts[regime].map(f=>candidates.find(s=>s.family===f)).find(Boolean);
  const chosen=policy&&Object.hasOwn(policy,regime)?candidates.find(s=>s.family===policy[regime]):null;
  if(first)rule.push(first);if(chosen)learned.push(chosen);
  observed.push({i,regime,candidates:candidates.map(x=>({family:x.family,side:x.side})),rule:first?.family??null,learned:chosen?.family??null});
 }
 return {all,compatible,rule,learned,regimeBars,observed};
}
function metric(){return {pnl:0,stress:0,trades:0,stressTrades:0,wins:0,fees:0,profitableSessions:0,activeSessions:0,drawdown:0,peak:0,dailyOvershoots:0,stressOvershoots:0,random:null,randomTrades:null,halves:[0,0],stressHalves:[0,0],conditions:{}}}
function addMetric(m,r,s,half,condition,c=null){
 m.pnl+=r.netPnl;m.stress+=s.netPnl;m.trades+=r.trades.length;m.stressTrades+=s.trades.length;m.wins+=r.trades.filter(t=>t.pnl>0).length;m.fees+=r.fees;
 m.profitableSessions+=Number(r.netPnl>0);m.activeSessions+=Number(r.trades.length>0);
 m.peak=Math.max(m.peak,m.pnl);m.drawdown=Math.max(m.drawdown,m.peak-m.pnl);
 m.dailyOvershoots+=Number(r.minEquity<450||r.netPnl< -50);m.stressOvershoots+=Number(s.minEquity<450||s.netPnl< -50);
 m.halves[half]+=r.netPnl;m.stressHalves[half]+=s.netPnl;
 if(c){m.random=(m.random??0)+c.netPnl;m.randomTrades=(m.randomTrades??0)+c.trades.length}
 const x=m.conditions[condition]??={sessions:0,pnl:0,stress:0,trades:0};
 x.sessions++;x.pnl+=r.netPnl;x.stress+=s.netPnl;x.trades+=r.trades.length;
}
function tradeJournal(r,schedule,bars){
 const byTime=new Map(schedule.map(s=>[bars[s.i+1].time,s]));
 return r.trades.map(t=>{const signal=byTime.get(t.entryTime);if(!signal)throw Error('Unattributed adaptive fill');return {...t,family:signal.family,regime:signal.regime,signalBar:signal.i}});
}
function trainingStats(groups=contexts){return Object.fromEntries(Object.entries(groups).map(([regime,families])=>[regime,Object.fromEntries(families.map(f=>[f,{base:[0,0],stress:[0,0],baseTrades:[0,0],stressTrades:[0,0],baseSessions:[0,0],stressSessions:[0,0]}]))]))}
function recordTraining(stats,trades,half,stress){
 const active=new Set();
 for(const t of trades){const r=stats[t.regime][t.family],key=stress?'stress':'base';r[key][half]+=t.pnl;r[key+'Trades'][half]++;active.add(t.regime+':'+t.family)}
 for(const k of active){const [regime,family]=k.split(':');stats[regime][family][stress?'stressSessions':'baseSessions'][half]++}
}
// Discovery attributions are diagnostic because opportunities in other
// contexts competed for the same family's risk budget. Require positive net
// after both cost assumptions and 5 distinct active days in each half; weak
// or sparse evidence yields no route. Verification never refits this map.
function choosePolicy(stats,groups=contexts){
 return Object.freeze(Object.fromEntries(Object.entries(groups).map(([regime,families])=>{
  const eligible=families.filter(f=>{const x=stats[regime][f];return x.base.every(v=>v>0)&&x.stress.every(v=>v>0)&&x.baseSessions.every(v=>v>=5)&&x.stressSessions.every(v=>v>=5)});
  eligible.sort((a,b)=>stats[regime][b].stress.reduce((s,v)=>s+v,0)-stats[regime][a].stress.reduce((s,v)=>s+v,0)||families.indexOf(a)-families.indexOf(b));
  return [regime,eligible[0]??null];
 })));
}
function phaseMetrics(){return {fixed:Object.fromEntries(adaptiveFamilies.map(f=>[f,Object.fromEntries(exits.map(e=>[e,metric()]))])),rule:metric(),learned:metric()}}
function adaptiveExperiment(options){
 const o=normalize({...options,scenario:'mixed',configuration:hypothesis('openingBreak')});
 const types=Object.keys(scenarios),verificationSeed=(o.seed^0x53a9b4d1)>>>0;
 // Distinct seeds fixed at Start, and same generated paths for each strategy.
 const seeds={discovery:o.seed,verification:verificationSeed};
 const stats=trainingStats(),results={discovery:phaseMetrics(),verification:phaseMetrics()},journal=[];
 let policy=null,done=0;
 const condition=i=>types[i%types.length];
 const market=(seed,i)=>createInput(o.product,condition(i),seed,i);
 const total=2*o.sessions;
 function session(phase,i){
  const seed=seeds[phase],input=market(seed,i),m=results[phase],half=Number(i>=Math.floor(o.sessions/2)),schedules=adaptiveSchedule(input.bars,policy);
  // Independent portfolios are compared, never added into an account.
  for(const f of adaptiveFamilies){
   for(const exit of exits){const h=hypothesis(f,exit),base=replay(input,h,false,schedules.all[f]),stress=replay(input,h,true,schedules.all[f]);addMetric(m.fixed[f][exit],base,stress,half,condition(i))}
   if(phase==='discovery'&&schedules.compatible[f].length){
    const h=hypothesis(f),base=replay(input,h,false,schedules.compatible[f]),stress=replay(input,h,true,schedules.compatible[f]);
    recordTraining(stats,tradeJournal(base,schedules.compatible[f],input.bars),half,false);
    recordTraining(stats,tradeJournal(stress,schedules.compatible[f],input.bars),half,true);
   }
  }
  // Rule router is predeclared. Learned router is only evaluated AFTER freeze.
  const h=hypothesis('openingBreak'),offset=1+Math.floor(rng(seed^0x2f4bb2)()*(o.sessions-1));
  const donor=adaptiveSchedule(market(seed,(i+offset)%o.sessions).bars,policy);
  const row={phase,session:i+1,generatedCondition:condition(i),regimeBars:schedules.regimeBars,decisions:schedules.observed.filter(d=>d.candidates.length),rule:null,learned:null};
  for(const kind of phase==='discovery'?['rule']:['rule','learned']){
   const schedule=schedules[kind],base=replay(input,h,false,schedule),stress=replay(input,h,true,schedule),control=replay(input,h,false,donor[kind]);
   addMetric(m[kind],base,stress,half,condition(i),control);
   row[kind]={signals:schedule.length,basePnl:base.netPnl,stressPnl:stress.netPnl,trades:tradeJournal(base,schedule,input.bars),stressTrades:tradeJournal(stress,schedule,input.bars)};
  }
  journal.push(row);
 }
 return {step(max=1){
  if(!Number.isInteger(max)||max<1||max>20)throw Error('Invalid chunk size.');
  for(let n=0;n<max&&done<total;n++){
   const phase=done<o.sessions?'discovery':'verification';session(phase,done%o.sessions);done++;
   if(done===o.sessions)policy=choosePolicy(stats);
  }
  return {done,total,completed:done===total,phase:done<o.sessions?'discovery':'verification'};
 },report(){
  if(done!==total)throw Error('Complete both phases first.');
  const v=results.verification.learned,bestFixed=Math.max(...Object.values(results.verification.fixed).flatMap(x=>Object.values(x).map(r=>r.pnl)));
  const status=v.trades===0?'no eligible trades':v.pnl>0&&v.stress>0&&v.halves.every(x=>x>0)&&v.stressHalves.every(x=>x>0)&&v.pnl>v.random&&v.pnl>bestFixed?'promising synthetic result':'not supported by this simulation';
  return JSON.parse(JSON.stringify({revision:adaptiveRevision,source:'synthetic',options:{product:o.product,sessionsPerPhase:o.sessions,seeds,configuration:baselineConfig},risk:{contracts:1,capital:500,maxTradeRisk:modelRisk[o.product],maxDailyLoss:50,maxTrades:3},contexts,policy,training:stats,results:{discovery:{fixed:results.discovery.fixed,rule:results.discovery.rule},verification:results.verification},status,journal}));
 }};
}
