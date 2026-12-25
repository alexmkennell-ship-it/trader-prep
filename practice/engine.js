// Generated from production replay sources; do not edit by hand.
const TraderPrepPractice=(()=>{
// director-rules.mjs SHA256 b315a9837759dc2d74c76ad363f18a4d0fbe6c13f4fe6736c1d50882ec0d086b
const m0=(()=>{
// V77.1: bounded strategy grammar. Model proposals are data, never code.
// All references end before or at the current closed candle; fills are next bar.
const families=Object.freeze(['openingBreak','channelBreak','failedSweep','meanReclaim','impulse','trendPullback']);
const lookbacks=[5,10,15,20,30,45];
const thresholds=[1,2,4,8];
const stops=[8,12,16,20,24,28,32];
const ratios=[1.5,2,2.5,3];
const directions=['both','long','short'],periods=['all','early','late'];
const fields=['family','lookback','threshold','stop','ratio','direction','period'];
function normalizeHypothesis(x){
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==fields.length||fields.some(k=>!Object.hasOwn(x,k))||!families.includes(x.family)||!lookbacks.includes(x.lookback)||!thresholds.includes(x.threshold)||!stops.includes(x.stop)||!ratios.includes(x.ratio)||!directions.includes(x.direction)||!periods.includes(x.period))throw Error('Unsupported research hypothesis.');
 return Object.fromEntries(fields.map(k=>[k,x[k]]));
}
const hypothesisId=x=>fields.map(k=>x[k]).join(':');
function directorSignal(bars,i,h){
 const n=h.lookback,t=h.threshold;
 if(i<n+1)return 0;
 const b=bars[i],prev=bars[i-1],ref=h.family==='openingBreak'?bars.slice(0,n):bars.slice(i-n,i);
 if(ref.length!==n||ref.some(x=>x.synthetic)||b.synthetic||prev.synthetic)return 0;
 const hi=Math.max(...ref.map(x=>x.high)),lo=Math.min(...ref.map(x=>x.low)),mean=ref.reduce((s,x)=>s+x.close,0)/n;
 switch(h.family){
  case 'openingBreak':case 'channelBreak':return prev.close<=hi+t&&b.close>hi+t?1:prev.close>=lo-t&&b.close<lo-t?-1:0;
  case 'failedSweep':return b.low<=lo-t&&b.high<hi&&b.close>lo&&b.close<hi?1:b.high>=hi+t&&b.low>lo&&b.close<hi&&b.close>lo?-1:0;
  case 'meanReclaim':return prev.close<=mean-t&&b.close>mean?1:prev.close>=mean+t&&b.close<mean?-1:0;
  case 'impulse':{const prior=bars[i-n-1].close,base=ref[0].close;return prev.close-prior<=t&&b.close-base>t?1:prev.close-prior>=-t&&b.close-base<-t?-1:0}
  case 'trendPullback':{const half=Math.floor(n/2),a=ref.slice(0,half).reduce((s,x)=>s+x.close,0)/half,z=ref.slice(-half).reduce((s,x)=>s+x.close,0)/half;return z-a>=t&&prev.close<=z&&b.close>z?1:a-z>=t&&prev.close>=z&&b.close<z?-1:0}
  default:return 0;
 }
}

return {families,lookbacks,thresholds,stops,ratios,directions,normalizeHypothesis,hypothesisId,directorSignal,periods};
})();
// director-v2-rules.mjs SHA256 085c928c5ac64d9f7fbd80da26943c6c8a84fe316ffcc0e5f26e0252a3f10026
const m1=(()=>{
// V77.2 bounded research grammar. Closed observed bars only; no dynamic code.
// Entry thresholds and stops are multiples of trailing one-minute ATR, so the
// same hypothesis means the same thing on MES and MNQ.
const {families : v1Families,lookbacks,ratios,directions,periods,directorSignal}=m0;

const families=Object.freeze([...v1Families,'compressionBreak','retestBreak']);
const thresholds=[.1,.25,.5,1],stops=[.75,1,1.5,2,3];
const regimes=['any','trend','range'],volumes=['any','surge'],exits=['bracket','trail','breakEven','time'];
const grammar=Object.freeze({family:families,lookback:lookbacks,threshold:thresholds,stop:stops,ratio:ratios,direction:directions,period:periods,regime:regimes,volume:volumes,exit:exits});
// Operational limits. These bound the simulated position and are never relaxed
// by a research result. Each market has its own planned-loss ceiling, equal to
// the largest loss the original 32-tick grammar allowed there: (32+1)*tick + $2.
const tradingRisk=Object.freeze({contracts:1,capital:500,maxTradeRisk:Object.freeze({MES:43.25,MNQ:18.5}),maxDailyLoss:50,maxTrades:3});
// The only other ceiling that exists. It applies to one campaign, and only when
// the operator picks it at Start; the choice is stored and cannot change later.
const approvableRisk=Object.freeze({MES:Object.freeze([43.25]),MNQ:Object.freeze([18.5,43.25])});
const tickValues=Object.freeze({MES:1.25,MNQ:.5});
const atrPeriod=14,minStopTicks=8;
function normalizeHypothesis(x){
 const keys=Object.keys(grammar);
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==keys.length||keys.some(k=>!Object.hasOwn(x,k)||!grammar[k].includes(x[k])))throw Error('Unsupported V77.2 hypothesis.');
 return Object.fromEntries(keys.map(k=>[k,x[k]]));
}
const hypothesisId=x=>Object.keys(grammar).map(k=>x[k]).join(':');
const observed=a=>a.every(b=>!b.synthetic);
const range=a=>Math.max(...a.map(b=>b.high))-Math.min(...a.map(b=>b.low));
// Trailing true range in ticks through the current CLOSED bar.
function atr(bars,i){
 if(i<atrPeriod||!observed(bars.slice(i-atrPeriod,i+1)))return null;
 let sum=0;
 for(let k=i-atrPeriod+1;k<=i;k++){const b=bars[k],c=bars[k-1].close;sum+=Math.max(b.high-b.low,Math.abs(b.high-c),Math.abs(b.low-c))}
 return sum/atrPeriod;
}
// Returns null when the volatility-sized stop would exceed the per-trade cap.
// The trade is skipped; the stop is never squeezed to fit and risk never rises.
function stopTicksFor(atrTicks,multiple,product,ceiling,commission=1){
 if(!approvableRisk[product]?.includes(ceiling))throw Error('Unapproved risk ceiling.');
 if(atrTicks===null)return null;
 const stop=Math.max(minStopTicks,Math.ceil(atrTicks*multiple-1e-9));
 return (stop+1)*tickValues[product]+2*commission>ceiling+1e-9?null:stop;
}
function signalV2(bars,i,h,count=()=>{}){
 const n=h.lookback,b=bars[i],prev=bars[i-1];
 if(i<n+1||!observed(bars.slice(i-n-1,i+1)))return 0;
 const a=atr(bars,i);if(a===null)return 0;
 const t=Math.max(1,Math.round(h.threshold*a)),ref=bars.slice(i-n,i);
 let side=0;
 if(h.family==='compressionBreak'){
  const half=Math.floor(n/2),first=ref.slice(0,half),z=ref.slice(-half);
  if(range(first)<=0||range(z)>range(first)*.65)return 0;
  const high=Math.max(...z.map(b=>b.high)),low=Math.min(...z.map(b=>b.low));
  side=prev.close<=high+t&&b.close>high+t?1:prev.close>=low-t&&b.close<low-t?-1:0;
 }else if(h.family==='retestBreak'){
  // Prior range excludes breakout and retest candles; retest on current close.
  const base=bars.slice(i-n-1,i-1),high=Math.max(...base.map(b=>b.high)),low=Math.min(...base.map(b=>b.low));
  side=prev.close>high+t&&b.low<=high+t&&b.low>=high-t&&b.close>high+t?1:
   prev.close<low-t&&b.high>=low-t&&b.high<=low+t&&b.close<low-t?-1:0;
 }else side=directorSignal(bars,i,{...h,threshold:t});
 if(!side)return 0;count('discoveryV2RawTriggers');
 if(h.regime!=='any'){
  const path=ref.slice(1).reduce((s,x,k)=>s+Math.abs(x.close-ref[k].close),0),eff=path?Math.abs(ref.at(-1).close-ref[0].close)/path:0;
  if(h.regime==='trend'&&eff<.55||h.regime==='range'&&eff>.35){count('discoveryContextRejected');return 0}
 }
 if(h.volume==='surge'&&b.volume<1.25*ref.reduce((s,x)=>s+x.volume,0)/n){count('discoveryVolumeRejected');return 0}
 return side;
}
function bracketV2(bars,i,h,{product,ceiling,commission=1}){
 const stop=stopTicksFor(atr(bars,i),h.stop,product,ceiling,commission);
 return stop===null?null:{stopTicks:stop,targetTicks:Math.round(stop*h.ratio)};
}
// Stop updates use observed close, become active on NEXT bar, and never widen.
function nextStopV2(p,close,h,commissionTicks,slipTicks){
 const gain=(close-p.entry)*p.side;
 if(h.exit==='trail'&&gain>=p.stopTicks)return p.side===1?Math.max(p.liveStop,close-p.stopTicks):Math.min(p.liveStop,close+p.stopTicks);
 if(h.exit==='breakEven'&&gain>=p.stopTicks){
  const breakeven=p.entry+p.side*(Math.ceil(commissionTicks)+slipTicks);
  // Never set a stop on the adverse side of the current close.
  if((close-breakeven)*p.side>0)return p.side===1?Math.max(p.liveStop,breakeven):Math.min(p.liveStop,breakeven);
 }
 return p.liveStop;
}

return {lookbacks,ratios,directions,periods,families,thresholds,regimes,grammar,tradingRisk,approvableRisk,tickValues,atrPeriod,normalizeHypothesis,hypothesisId,atr,stopTicksFor,signalV2,bracketV2,nextStopV2};
})();
// futures-rules.mjs SHA256 e7a38b84e553cd91a8e9c36f05ce43ec94ccb5581dae3d8c8b7980d9f5f77660
const m2=(()=>{
// Deterministic experimental futures strategies. All signals use only closed bars.
const strategyRevision=9;
const legacyTickSettings=Object.freeze({fixedStop:12,fixedTarget:24,atrMin:8,atrMax:24,atrMultiplier:1.5,atrRewardRatio:2,crtMaxStop:24,crtMaxTarget:0,maxDailyLoss:50,maxTrades:3});
const defaultTickSettings=Object.freeze({...legacyTickSettings,atrMin:12,atrMax:32,atrMultiplier:2});
function normalizeTickSettings(value=defaultTickSettings){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!Object.hasOwn(defaultTickSettings,k)))throw Error('Invalid tick settings.');
 const v={...defaultTickSettings,...value};
 for(const [key,min,max] of [['fixedStop',1,200],['fixedTarget',1,400],['atrMin',1,200],['atrMax',1,200],['crtMaxStop',1,200],['crtMaxTarget',0,400],['maxDailyLoss',1,1000],['maxTrades',1,10]]){
  if(!Number.isInteger(v[key])||v[key]<min||v[key]>max)throw Error('Invalid '+key+(['maxDailyLoss','maxTrades'].includes(key)?' limit.':' tick limit.'));
 }
 if(v.atrMin>v.atrMax||!Number.isFinite(v.atrMultiplier)||v.atrMultiplier<.25||v.atrMultiplier>4||!Number.isFinite(v.atrRewardRatio)||v.atrRewardRatio<.5||v.atrRewardRatio>4||v.atrMax*v.atrRewardRatio>400)throw Error('Invalid ATR settings (min <= max, multiplier 0.25–4, reward ratio 0.5–4, target at most 400 ticks).');
 if(v.crtMaxTarget&&v.crtMaxTarget<1)throw Error('Invalid CRT target cap.');
 return v;
}
const revision5Strategies=Object.freeze([
 {id:'sma',name:'SMA crossover',description:'5/15 minute simple moving-average crossover (V73 baseline).'},
 {id:'ema',name:'EMA trend',description:'9/21 minute exponential moving-average crossover.'},
 {id:'vwap',name:'Window VWAP',description:'Cross the volume-weighted typical-price proxy anchored to the selected replay window, with 15-minute trend confirmation.'},
 {id:'vwapBounce',name:'VWAP bounce',description:'Three prior closes on the trend side of window VWAP, five-minute VWAP slope, retest of prior closed-bar VWAP within a one-tick touch / four-tick penetration, directional rejection and 15 SMA confirmation.'},
 {id:'vwapBounceRelaxed',name:'VWAP bounce relaxed',description:'Same trend and rejection rules as strict bounce, with a four-tick touch tolerance and twelve-tick maximum penetration.'},
 {id:'crt',name:'CRT range sweep',description:'Experimental 15-minute reference candle: sweep one boundary and close back inside; target the opposite boundary, stop one tick beyond the sweep, minimum 1:1 planned reward/risk, configurable risk/target eligibility caps; next eligible open.'},
 {id:'momentum',name:'RSI momentum',description:'14-minute simple RSI crosses 55/45 with 15-minute SMA trend confirmation.'},
 {id:'adaptive',name:'ATR adaptive',description:'5/15 SMA crossover with 14-minute ATR-based stop and configurable min/max, multiplier and target ratio.'}
].map(Object.freeze));
// Adaptive routing and the reserve variant share one signal path. The prior eight
// strategies remain unmodified and independently simulated.
const revision6Strategies=Object.freeze([...revision5Strategies,
 Object.freeze({id:'regime',name:'Regime selector',description:'Experimental closed-bar regime routing: directional trend → SMA + ATR; orderly pullback → strict VWAP bounce; otherwise no trade. Not an AI prediction.'}),
 Object.freeze({id:'regimeReserve',name:'Regime selector + reserve',description:'Same selector, with only session-end equity above starting capital moved to a permanently protected simulated reserve.'})
]);
const strategies=Object.freeze([...revision6Strategies,
 Object.freeze({id:'signalFirst',name:'Signal-first selector',description:'All eight closed-bar rules propose candidates; fixed market, modeled net reward/risk and remaining loss-budget filters select at most one.'}),
 Object.freeze({id:'signalFirstReserve',name:'Signal-first + reserve',description:'Same signal-first rules, with excess session-end working equity swept to a protected reserve.'})
]);
const isReserveStrategy=id=>id==='regimeReserve'||id==='signalFirstReserve'||id==='expectancyReserve';
const isSignalFirstStrategy=id=>id==='signalFirst'||id==='signalFirstReserve';
const isExpectancyStrategy=id=>['expectancy','expectancyReserve','expectancyConservative','expectancyStrict','expectancyLong'].includes(id);
const isSelectorStrategy=id=>id==='regime'||id==='regimeReserve'||isSignalFirstStrategy(id)||isExpectancyStrategy(id);
// Keep metadata only for previously saved studies; no new breakout simulations.
const revision2Strategies=Object.freeze(revision5Strategies.filter(x=>!['vwapBounceRelaxed','crt'].includes(x.id)));
const legacyStrategies=Object.freeze(revision2Strategies.map(x=>x.id==='vwapBounce'?Object.freeze({id:'breakout',name:'Opening-range breakout',description:'Historical revision 1 breakout.'}):x));
// Frozen, untrained research hypothesis. Features use the last 30 observed
// close-to-close changes (31 bars) and their true ranges, never a later bar.
function classifyRegime(bars,i){
 if(i<30||bars.slice(i-30,i+1).some(b=>b.synthetic))return {kind:'warmup'};
 let travel=0,recentRange=0,priorRange=0;
 for(let j=i-29;j<=i;j++){
  const b=bars[j],prev=bars[j-1].close;
  travel+=Math.abs(b.close-prev);
  const tr=Math.max(b.high-b.low,Math.abs(b.high-prev),Math.abs(b.low-prev));
  if(j>i-10)recentRange+=tr;else priorRange+=tr;
 }
 const delta=bars[i].close-bars[i-30].close;
 const efficiency=travel?Math.abs(delta)/travel:0;
 const ratio=priorRange?2*recentRange/priorRange:null;
 const direction=Math.sign(delta);
 const features={efficiency,volatilityRatio:ratio,direction};
 if(ratio===null||ratio>=1.8||ratio<=.55)return {kind:'volatility',...features};
 if(!direction||efficiency<.25)return {kind:'unclear',...features};
 if(efficiency>=.55)return {kind:'trend',strategy:'adaptive',...features};
 return {kind:'pullback',strategy:'vwapBounce',...features};
}
function selectorRule(bars,diagnostics,cfg){
 const count=k=>{if(diagnostics)diagnostics[k]=(diagnostics[k]||0)+1};
 const routes={adaptive:ruleFor('adaptive',bars,null,cfg),vwapBounce:ruleFor('vwapBounce',bars,null,cfg)};
 return i=>{
  count('selectorChecks');
  const regime=classifyRegime(bars,i);
  count({warmup:'selectorWarmup',volatility:'selectorVolatility',unclear:'selectorUnclear',trend:'selectorTrend',pullback:'selectorPullback'}[regime.kind]);
  if(!regime.strategy)return null;
  const signal=routes[regime.strategy](i);
  if(!signal){count('selectorNoSignal');return null}
  if(signal.side!==regime.direction){count('selectorOpposite');return null}
  count(regime.strategy==='adaptive'?'selectorATRSignals':'selectorVWAPSignals');count('signals');
  return {...signal,route:regime};
 };
}
// These are modeled payout magnitudes, NOT probabilities or expected returns.
 // Stops/targets are measured from the slipped entry fill; the exit incurs one
 // further slippage allowance and two commissions in net P&L.
function candidateEconomics(signal,context){
 const {tickValue,commission,slipTicks,remainingRisk}=context;
 const risk=(signal.stopTicks+slipTicks)*tickValue+2*commission;
 const reward=(signal.targetTicks-slipTicks)*tickValue-2*commission;
 const ratio=reward/risk;
 return {risk,reward,ratio,reason:!Number.isFinite(ratio)||ratio<1.25?'cost':risk>remainingRisk+1e-9?'budget':null};
}
function resolveCandidate(signal,entry,cfg){
 if(signal.stopLevel===undefined)return signal;
 const risk=signal.side*(entry-signal.stopLevel),reward=signal.side*(signal.targetLevel-entry);
 if(risk<1||risk>cfg.crtMaxStop||reward<risk||(cfg.crtMaxTarget>0&&reward>cfg.crtMaxTarget))return null;
 return {...signal,stopTicks:risk,targetTicks:reward};
}
// Every candidate has exactly one signal-stage outcome. The entry stage is
// audited separately; a candidate that passes is not a filled trade.
function chooseCandidate(candidates,regime,close,context,cfg,count=()=>{}){
 const eligible=[];
 const reject=(id,reason)=>count('candidate_'+id+'_'+reason);
 for(const {id,signal} of candidates){
  count('candidate_'+id+'_seen');
  if(regime.kind==='warmup'||regime.kind==='volatility'){reject(id,regime.kind);continue}
  if(regime.kind==='unclear'&&!['vwapBounce','vwapBounceRelaxed','crt'].includes(id)){reject(id,'unclear');continue}
  if(regime.kind!=='unclear'&&signal.side!==regime.direction){reject(id,'opposite');continue}
  const planned=resolveCandidate(signal,close+signal.side*context.slipTicks,cfg);
  if(!planned){reject(id,'structure');continue}
  const economics=candidateEconomics(planned,context);
  if(economics.reason){reject(id,economics.reason);continue}
  eligible.push({id,signal,economics});
 }
 if(new Set(eligible.map(x=>x.signal.side)).size>1){for(const x of eligible)reject(x.id,'conflict');return null}
 // Stable order from the frozen original lineup, after net payout ratio and
 // lower modeled risk. Duplicate signals do not count as extra votes.
 eligible.sort((a,b)=>b.economics.ratio-a.economics.ratio||a.economics.risk-b.economics.risk||revision5Strategies.findIndex(x=>x.id===a.id)-revision5Strategies.findIndex(x=>x.id===b.id));
 const best=eligible[0];if(!best)return null;
 for(const x of eligible.slice(1))reject(x.id,'competing');
 count('candidate_'+best.id+'_selected');count('signals');
 const {strategy:ignored,...features}=regime;
 return {...best.signal,route:{...features,kind:'signalFirst',regime:regime.kind,strategy:best.id,estimatedRisk:best.economics.risk,estimatedReward:best.economics.reward,netRatio:best.economics.ratio,candidates:candidates.length}};
}
function signalFirstRule(bars,diagnostics,cfg){
 const count=k=>{if(diagnostics)diagnostics[k]=(diagnostics[k]||0)+1};
 const rules=revision5Strategies.map(({id})=>({id,rule:ruleFor(id,bars,null,cfg)}));
 return (i,context)=>{
  if(!context||![context.tickValue,context.commission,context.slipTicks,context.remainingRisk].every(Number.isFinite))throw Error('Signal-first replay requires modeled cost and risk context.');
  count('candidateChecks');
  const candidates=rules.map(({id,rule})=>({id,signal:rule(i)})).filter(x=>x.signal);
  if(!candidates.length){count('candidateNoSignal');return null}
  count('candidateBars');return chooseCandidate(candidates,classifyRegime(bars,i),bars[i].close,context,cfg,count);
 };
}
function ruleFor(id,bars,diagnostics=null,tickSettings=defaultTickSettings){
 const cfg=normalizeTickSettings(tickSettings);
 const count=k=>{if(diagnostics)diagnostics[k]=(diagnostics[k]||0)+1};
 if(!strategies.some(x=>x.id===id))throw Error('Unsupported strategy');
 if(id==='regime'||id==='regimeReserve')return selectorRule(bars,diagnostics,cfg);
 if(isSignalFirstStrategy(id))return signalFirstRule(bars,diagnostics,cfg);
 const sma=(i,n)=>bars.slice(i-n+1,i+1).reduce((s,b)=>s+b.close,0)/n;
 const contiguous=(i,n)=>i>=n-1&&!bars.slice(i-n+1,i+1).some(b=>b.synthetic);
 const ema=(i,n)=>{
  const window=bars.slice(0,i+1);let value=window[0].close;
  for(let j=1;j<window.length;j++)value+=2/(n+1)*(window[j].close-value);
  return value;
 };
 const vwap=i=>{let pv=0,v=0;for(let j=0;j<=i;j++){const b=bars[j];pv+=(b.high+b.low+b.close)/3*b.volume;v+=b.volume}return v?pv/v:NaN};
 const rsi=i=>{let up=0,down=0;for(let j=i-13;j<=i;j++){const d=bars[j].close-bars[j-1].close;up+=Math.max(d,0);down+=Math.max(-d,0)}return up+down?100*up/(up+down):50};
 const cross=(p,a)=>p<=0&&a>0?1:p>=0&&a<0?-1:0;
 return i=>{
  if(!contiguous(i,16))return null;
  let side=0,stopTicks=cfg.fixedStop,targetTicks=cfg.fixedTarget;
  if(id==='sma'||id==='adaptive'){
   count('evaluated');
   side=cross(sma(i-1,5)-sma(i-1,15),sma(i,5)-sma(i,15));
   if(id==='adaptive'){
    const atr=bars.slice(i-13,i+1).reduce((s,b,k)=>{const prev=bars[i-14+k].close;return s+Math.max(b.high-b.low,Math.abs(b.high-prev),Math.abs(b.low-prev))},0)/14;
    stopTicks=Math.min(cfg.atrMax,Math.max(cfg.atrMin,Math.ceil(atr*cfg.atrMultiplier)));targetTicks=Math.max(1,Math.round(stopTicks*cfg.atrRewardRatio));
   }
  }else if(id==='ema'){
   if(!contiguous(i,22))return null;
   side=cross(ema(i-1,9)-ema(i-1,21),ema(i,9)-ema(i,21));
  }else if(id==='vwap'){
   side=cross(bars[i-1].close-vwap(i-1),bars[i].close-vwap(i));
   if(side*(bars[i].close-sma(i,15))<=0)side=0;
  }else if(id==='vwapBounce'||id==='vwapBounceRelaxed'){
   // Prices are in integer ticks. Retest a level known before this candle opens.
   const level=vwap(i-1),current=vwap(i),slope=level-vwap(i-6),b=bars[i],trend=sma(i,15);
   const recent=bars.slice(i-3,i).map((p,j)=>p.close-vwap(i-3+j));
   const touch=id==='vwapBounce'?1:4,penetration=id==='vwapBounce'?4:12;
   count('evaluated');
   const direction=slope>0&&recent.every(d=>d>0)?1:slope<0&&recent.every(d=>d<0)?-1:0;
   if(!direction)count('trendRejected');
   else if(direction===1?b.low>level+touch||b.low<level-penetration:b.high<level-touch||b.high>level+penetration)count('retestRejected');
   else if(direction===1?b.close<=Math.max(level,current,trend)||b.close<=b.open:b.close>=Math.min(level,current,trend)||b.close>=b.open)count('rejectionRejected');
   else {side=direction;count('signals')}
  }else if(id==='crt'){
   // Use a fully closed aligned 15-minute reference block, fixed for the next block.
   const at=Math.floor(i/15)*15,ref=bars.slice(at-15,at),b=bars[i];
   count('evaluated');
   if(ref.length!==15||ref.some(x=>x.synthetic)){count('referenceRejected');return null}
   const hi=Math.max(...ref.map(x=>x.high)),lo=Math.min(...ref.map(x=>x.low));
   if(b.low<lo&&b.high<=hi&&b.close>lo&&b.close<hi)side=1;
   else if(b.high>hi&&b.low>=lo&&b.close<hi&&b.close>lo)side=-1;
   if(!side){count('sweepRejected');return null}
   const stopLevel=side===1?b.low-1:b.high+1,targetLevel=side===1?hi:lo;
   // Final distances are resolved from the actual modeled entry next minute.
   const risk=side*(b.close-stopLevel),reward=side*(targetLevel-b.close);
   if(risk<1||risk>cfg.crtMaxStop||reward<risk||(cfg.crtMaxTarget>0&&reward>cfg.crtMaxTarget)){count('riskRejected');return null}
   count('signals');return {side,stopTicks:risk,targetTicks:reward,stopLevel,targetLevel};
  }else if(id==='momentum'){
   const prev=rsi(i-1),next=rsi(i);
   side=prev<=55&&next>55&&bars[i].close>sma(i,15)?1:prev>=45&&next<45&&bars[i].close<sma(i,15)?-1:0;
  }
  if(side&&!['vwapBounce','vwapBounceRelaxed','crt'].includes(id))count('signals');
  return side?{side,stopTicks,targetTicks}:null;
 };
}

return {strategyRevision,legacyTickSettings,defaultTickSettings,normalizeTickSettings,revision5Strategies,revision6Strategies,strategies,isReserveStrategy,isSignalFirstStrategy,isExpectancyStrategy,isSelectorStrategy,revision2Strategies,legacyStrategies,classifyRegime,candidateEconomics,resolveCandidate,chooseCandidate,ruleFor};
})();
// futures-replay.mjs SHA256 01cd380da7b0df0544b2c065ba15b18fb3644da65fc382bc416e573cc4455a97
const m3=(()=>{
"use strict";
const {ruleFor,strategies,strategyRevision,normalizeTickSettings,isReserveStrategy,isSignalFirstStrategy,candidateEconomics}=m2;
const {normalizeHypothesis,directorSignal}=m0;
const {normalizeHypothesis : normalizeV2,signalV2,bracketV2,nextStopV2,approvableRisk}=m1;
const limitStrategyId="vwapBounceLimit";
function futuresReplay(input,settings={}) {
 const specs={MES:{tick:.25,multiplier:5},MNQ:{tick:.25,multiplier:2},MYM:{tick:1,multiplier:.5},M2K:{tick:.1,multiplier:5}};
 const {capital=500,margin=250,commission=1,slipTicks=1,stopTicks=12,targetTicks=24,maxDailyLoss=settings.tickSettings?.maxDailyLoss??50,maxTrades=settings.tickSettings?.maxTrades??3,fast=5,slow=15,strategyId="sma"}=settings;
 const cfg=normalizeTickSettings({...settings.tickSettings??{fixedStop:stopTicks,fixedTarget:targetTicks},maxDailyLoss,maxTrades});
 const spec=specs[input?.product];
 const limitEntry=strategyId===limitStrategyId;
 // V77 discovery mode is deliberately opt-in; existing saved-study semantics
 // and all stock paths remain unchanged.
 const research=settings.research??null;
 if(research&&(!['both','long','short'].includes(research.direction)||!['all','early','late'].includes(research.period)||!Number.isInteger(research.range)||research.range<15||research.range>45))throw Error('Invalid research filter');
 const hypothesis=research&&strategyId==='director'?normalizeHypothesis(research.hypothesis):null;
 const expanded=research&&strategyId==='directorV2'?normalizeV2(research.hypothesis):null;
 // Benchmark runs: the same engine, trading window, stops, exits, costs and risk
 // gates, but signal bars and sides are supplied. A supplied signal counts only on
 // its own bar, exactly like a real one; it is never carried forward.
 const schedule=expanded&&research.schedule!==undefined?research.schedule:null;
 if(research?.schedule!==undefined&&(!expanded||!Array.isArray(schedule)||schedule.some((x,k)=>!Number.isInteger(x?.i)||x.i<0||![1,-1].includes(x.side)||k&&x.i<=schedule[k-1].i)))throw Error('Invalid benchmark schedule');
 const supplied=schedule&&new Map(schedule.map(x=>[x.i,x.side]));
 if(expanded&&!approvableRisk[input?.product]?.includes(research.maxTradeRisk))throw Error('Unapproved risk ceiling.');
 const extraRule=research&&['openingRange','rangeReversion','director','directorV2'].includes(strategyId);
 if(!limitEntry&&!extraRule&&!strategies.some(x=>x.id===strategyId))throw Error("Unknown strategy");
 if(!spec||!["databento","synthetic"].includes(input?.source))throw Error("Select a supported product and source");
 if(![capital,margin,commission,slipTicks,stopTicks,targetTicks,maxDailyLoss,maxTrades,fast,slow].every(Number.isFinite)||capital<=0||margin<=0||commission<0||!Number.isInteger(slipTicks)||slipTicks<0||!Number.isInteger(stopTicks)||stopTicks<1||!Number.isInteger(targetTicks)||targetTicks<1||maxDailyLoss<=0||!Number.isInteger(maxTrades)||maxTrades<1||!Number.isInteger(fast)||!Number.isInteger(slow)||fast<1||slow<=fast||slow>100)throw Error("Invalid replay settings");
 const {tick,multiplier}=spec;
 if(!Array.isArray(input.bars)||input.bars.length<=slow+1||input.bars.length>1440)throw Error("Use one contiguous session of 17–1,440 minute bars (enough for lookback)");
 if(input.bars[0]?.synthetic||input.bars.at(-1)?.synthetic)throw Error('Replay must start and end on observed bars');
 const id=input.bars[0]?.instrumentId;
 if(!Number.isInteger(id))throw Error("Instrument ID is required");
 let prevTime=null;
 const bars=input.bars.map((b,i)=>{
  const time=typeof b.time==="string"&&b.time.endsWith("Z")?Date.parse(b.time):NaN;
  if(!Number.isFinite(time)||time%60000!==0||(prevTime!==null&&time-prevTime!==60000))throw Error("Missing or unordered minute bars at row "+(i+1)+". Use a contiguous window.");
  prevTime=time;
  if(b.instrumentId!==id)throw Error("Contract rollover or multiple instruments detected; use one contract");
  if(![b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.low<=0||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||b.volume<0||(!b.synthetic&&b.volume===0)||(b.synthetic&&(b.volume!==0||b.open!==b.high||b.open!==b.low||b.open!==b.close)))throw Error("Invalid OHLCV row "+(i+1));
  for(const p of [b.open,b.high,b.low,b.close])if(Math.abs(p/tick-Math.round(p/tick))>1e-5)throw Error("Price off tick grid at row "+(i+1));
  return {...b,open:Math.round(b.open/tick),high:Math.round(b.high/tick),low:Math.round(b.low/tick),close:Math.round(b.close/tick)};
 });
 let cash=capital,peak=capital,trough=capital,drawdown=0,pos=null,pending=null,entryDisabled=false;
 const trades=[],equity=[],decisions=[],diagnostics={};
 const count=k=>diagnostics[k]=(diagnostics[k]||0)+1;
 const tickValue=tick*multiplier,rule=extraRule?null:ruleFor(limitEntry?"vwapBounce":strategyId,bars,diagnostics,cfg),signalFirst=isSignalFirstStrategy(strategyId);
 const context=()=>({tickValue,commission,slipTicks,remainingRisk:Math.min(cash,Math.max(0,maxDailyLoss+cash-capital))});
 const audit=(signal,reason)=>{if(signalFirst&&signal?.route)count('candidate_'+signal.route.strategy+'_'+reason)};
 const mark=ticks=>cash+(pos?(ticks-pos.entry)*pos.side*tickValue-commission:0);
 const observe=value=>{trough=Math.min(trough,value);peak=Math.max(peak,value);drawdown=Math.max(drawdown,peak-value);if(capital-value>=maxDailyLoss||value<0)entryDisabled=true;};
 function close(b,ticks,reason){
  const p=pos,fill=ticks-p.side*slipTicks,pnl=(fill-p.entry)*p.side*tickValue-commission*2-(p.entryPenalty??0);
  cash+=(fill-p.entry)*p.side*tickValue-commission;
  p.adverse=Math.max(p.adverse,Math.max(0,-pnl));
  p.favorable=Math.max(p.favorable,Math.max(0,pnl));
  trades.push({stopTicks:p.stopTicks,targetTicks:p.targetTicks,side:p.side===1?"long":"short",entryTime:p.time,exitBar:b.time,entryPrice:p.entry*tick,exitPrice:fill*tick,pnl,fees:commission*2,reason,maxAdverseDollars:p.adverse,maxFavorableDollars:p.favorable,...(limitEntry?{limitPrice:p.entry*tick,signalTime:p.signalTime,entryPenalty:p.entryPenalty}:{}),...(p.route?{route:p.route}: {})});
  pos=null;observe(cash);
 }
 const mean=(i,n)=>bars.slice(i-n+1,i+1).reduce((s,b)=>s+b.close,0)/n;
 for(let i=0;i<bars.length;i++){
  const b=bars[i],last=i===bars.length-1;
  if(b.synthetic){audit(pending,'entryGap');if(limitEntry&&pending)count('limitExpiredGap');pending=null;equity.push({time:b.time,value:mark(b.close),synthetic:true});continue;}
  observe(mark(b.open));
  if(research&&pending){count('discoveryEntryAttempts');if(pos||entryDisabled||last||trades.length>=maxTrades||cash<margin+commission)count('discoveryEntryBlocked');}
  if(pending&&!pos&&!entryDisabled&&!last&&trades.length<maxTrades&&cash<margin+commission)count('capitalBlockedSignals');
  if(pending?.stopLevel!==undefined){
   const fill=b.open+pending.side*slipTicks,risk=pending.side*(fill-pending.stopLevel),reward=pending.side*(pending.targetLevel-fill);
   if(risk<1||risk>cfg.crtMaxStop||reward<risk||(cfg.crtMaxTarget>0&&reward>cfg.crtMaxTarget)){count('entryRiskRejected');audit(pending,'entryStructure');pending=null}
   else pending={...pending,stopTicks:risk,targetTicks:reward};
  }
  if(signalFirst&&pending){
   const econ=candidateEconomics(pending,context());
   if(econ.reason){audit(pending,econ.reason==='cost'?'entryCost':'entryBudget');pending=null}
   else if(pos||entryDisabled||last||trades.length>=maxTrades||cash<margin+commission){audit(pending,pos?'entryBusy':entryDisabled?'entryGate':last?'entryEnd':trades.length>=maxTrades?'entryTradeCap':'entryMargin');pending=null}
   else pending={...pending,route:{...pending.route,entryRisk:econ.risk,entryReward:econ.reward,entryNetRatio:econ.ratio}};
  }
  // A limit is posted after the preceding close and lives for this minute only.
  // A mere touch is not a fill; a trade-through of at least one tick is required.
  // No favorable opening price improvement. Retain the entry slippage as an
  // explicit cost, not as a fictional execution worse than the limit.
  const entryPenalty=limitEntry?slipTicks*tickValue:0;
  if(limitEntry&&pending){
   if(pos||entryDisabled||last||trades.length>=maxTrades||cash<margin+commission){count('limitRejectedRisk');pending=null}
   else if(!(pending.side===1?b.low<=pending.limit-1:b.high>=pending.limit+1)){count('limitExpiredUntouched');pending=null}
  }
  if(research&&pending){
   // Risk is measured from the slipped fill, with exit slippage, round-trip
   // fees and adverse limit-entry allowance. Opening gaps can still exceed a stop.
   const loss=(pending.stopTicks+slipTicks)*tickValue+2*commission+entryPenalty;
   if(!Number.isFinite(loss)||loss>context().remainingRisk+1e-9){count('discoveryRiskRejected');pending=null}
  }
  let filledLimit=false;
  if(pending&&!pos&&!entryDisabled&&!last&&trades.length<maxTrades&&cash>=margin+commission){
   audit(pending,'filled');
   pos={side:pending.side,entry:limitEntry?pending.limit:b.open+pending.side*slipTicks,time:b.time,adverse:0,favorable:0,stopTicks:pending.stopTicks,targetTicks:pending.targetTicks,...(limitEntry?{entryPenalty,signalTime:pending.signalTime}:{}),...(pending.route?{route:pending.route}:{})};cash-=commission+entryPenalty;
   if(expanded){pos.liveStop=pos.entry-pos.side*pos.stopTicks;pos.entryIndex=i;}
   if(limitEntry){filledLimit=true;count("limitFilled")}
   decisions.push({time:b.time,action:"entry",side:pending.side===1?"long":"short",...(pending.route?{route:pending.route}:{})});
  }
  pending=null;
  if(pos){
   const p=pos,stop=expanded?p.liveStop:p.entry-p.side*p.stopTicks,target=p.entry+p.side*p.targetTicks;
   // Loss threshold is evaluated at the adverse end of the minute; the stop and target are
   // evaluated with stop-first ambiguity. The adverse mark is clipped to the chosen stop fill
   // except when an opening gap passes the stop. No claim of true intrabar path.
   if(expanded&&p.timeExit){const gap=p.side===1?b.open<=stop:b.open>=stop;close(b,b.open,gap?"gap through stop":"time exit");}
   if(pos){
   const adverse=p.side===1?b.low:b.high;
   const gapStop=p.side===1?b.open<=stop:b.open>=stop;
   const stopHit=p.side===1?b.low<=stop:b.high>=stop;
   const targetHit=p.side===1?b.high>=target:b.low<=target;
   const adverseMark=gapStop?b.open:stopHit?stop:adverse;
   p.adverse=Math.max(p.adverse,Math.max(0,-(adverseMark-p.entry)*p.side*tickValue+2*commission+(p.entryPenalty??0)));
   observe(mark(adverseMark));
   // Conservative minute-bar MFE: do not credit the favorable extreme on
   // a stop-first bar (unknown ordering), or movement beyond a target.
   const favorableMark=filledLimit?p.entry:gapStop||stopHit?b.open:targetHit?target:p.side===1?b.high:b.low;
   p.favorable=Math.max(p.favorable,Math.max(0,(favorableMark-p.entry)*p.side*tickValue-2*commission-(p.entryPenalty??0)));
   if(filledLimit&&stopHit)count("limitStopOnFill");
   if(filledLimit&&targetHit&&!stopHit)count("limitTargetDeferred");
   if(gapStop)close(b,b.open,"gap through stop");
   else if(stopHit)close(b,stop,targetHit?"stop first (ambiguous bar)":"stop");
   else if(targetHit&&!filledLimit)close(b,target,"target");
   else if(entryDisabled)close(b,b.close,"loss threshold (bar close)");
   else if(last)close(b,b.close,"end of replay");
   else if(expanded){p.liveStop=nextStopV2(p,b.close,expanded,2*commission/tickValue,slipTicks);if(expanded.exit==="time"&&i-p.entryIndex+1>=20)p.timeExit=true;}
   }
  }
  const value=mark(b.close);observe(value);equity.push({time:b.time,value});
  if(research){if(last)count('discoveryEndBars');else if(pos)count('discoveryPositionBars');else if(entryDisabled)count('discoveryLossGateBars');else if(trades.length>=maxTrades)count('discoveryTradeCapBars');else if(i<slow||bars.slice(i-slow,i+1).some(b=>b.synthetic))count('discoveryWarmupBars');else count('discoveryEligibleBars');}
  if(!pos&&!last&&!entryDisabled&&i>=slow&&trades.length<maxTrades&&!bars.slice(i-slow,i+1).some(b=>b.synthetic)){
   if(strategyId==='sma'){
    const a=mean(i,fast)-mean(i,slow),p=mean(i-1,fast)-mean(i-1,slow);
    const side=p<=0&&a>0?1:p>=0&&a<0?-1:0;
    if(side){pending={side,stopTicks:cfg.fixedStop,targetTicks:cfg.fixedTarget};count('signals')}
   }else if(expanded){
    const side=supplied?supplied.get(i)??0:signalV2(bars,i,expanded,count);
    if(side){count("signals");const bracket=bracketV2(bars,i,expanded,{product:input.product,ceiling:research.maxTradeRisk,commission});if(bracket)pending={side,...bracket};else count("discoveryVolatilityRejected");}
   }else if(hypothesis){
    const side=directorSignal(bars,i,hypothesis);if(side){pending={side,stopTicks:cfg.fixedStop,targetTicks:cfg.fixedTarget};count('signals')}
   }else if(extraRule){
    const n=research.range, b=bars[i], prev=bars[i-1];
    if(i>=n){
     const ref=strategyId==='openingRange'?bars.slice(0,n):bars.slice(i-n,i);
     if(ref.length===n&&!ref.some(x=>x.synthetic)){
      const hi=Math.max(...ref.map(x=>x.high)),lo=Math.min(...ref.map(x=>x.low));
      const side=strategyId==='openingRange'?(prev.close<=hi&&b.close>hi?1:prev.close>=lo&&b.close<lo?-1:0):(b.low<lo&&b.close>lo&&b.close<hi?1:b.high>hi&&b.close<hi&&b.close>lo?-1:0);
      if(side){pending={side,stopTicks:cfg.fixedStop,targetTicks:cfg.fixedTarget};count('signals')}
     }
    }
   }else pending=rule(i,context());
   if(research&&pending){
    count('discoveryRawSignals');
    if((research.direction==='long'&&pending.side!==1)||(research.direction==='short'&&pending.side!==-1)||(research.period==='early'&&i>=60)||(research.period==='late'&&i<60)){count('discoveryFilterRejected');pending=null}
   }
   if(limitEntry&&pending){pending={...pending,limit:b.close-pending.side,signalTime:b.time};count("limitOrders")}
   if(pending)decisions.push({time:b.time,action:"signal after close",side:pending.side===1?"long":"short",...(pending.route?{route:pending.route}:{})});
  }
 }
 return {strategyId,strategyRevision,source:input.source,syntheticMinutes:bars.filter(b=>b.synthetic).length,product:input.product,instrumentId:id,capital,assumedMargin:margin,endingEquity:cash,netPnl:cash-capital,fees:trades.reduce((s,t)=>s+t.fees,0),...(limitEntry?{modeledEntryPenalty:trades.reduce((s,t)=>s+t.entryPenalty,0)}:{}),maxDrawdown:drawdown,minEquity:trough,maxEquity:peak,winRate:trades.length?trades.filter(t=>t.pnl>0).length/trades.length:null,entryDisabled,diagnostics,capitalBlockedAtStart:capital<margin+commission,capitalBlockedAtEnd:cash<margin+commission,trades,equity,decisions,baselinePnl:0,settings:{capital,margin,commission,slipTicks,stopTicks:cfg.fixedStop,targetTicks:cfg.fixedTarget,maxDailyLoss,maxTrades,fast,slow,tickSettings:cfg}};
}
function syntheticFutures(product="MES"){
 const ticks={MES:.25,MNQ:.25,MYM:1,M2K:.1};if(!ticks[product])throw Error("Unknown product");
 const tick=ticks[product],base=product==="MES"?7000:product==="MNQ"?24000:product==="MYM"?45000:2000;
 const bars=[];let last=Math.round(base/tick);
 for(let i=0;i<120;i++){
  const step=i<20?-2:i<45?3:i<70?-3:i<95?2:-2;
  const open=last,close=open+step;last=close;
  bars.push({time:new Date(Date.UTC(2026,0,5,14,30+i)).toISOString(),instrumentId:1,open:open*tick,high:(Math.max(open,close)+1)*tick,low:(Math.min(open,close)-1)*tick,close:close*tick,volume:100});
 }
 return {source:"synthetic",product,bars};
}


function compareFutures(input,capital=500,tickSettings){
 const portfolios=strategies.map(meta=>{
  const {decisions,...result}=futuresReplay(input,{strategyId:meta.id,capital,tickSettings});
  // A reserve sweep takes place only after all positions close. It cannot
  // change this session's trades; campaigns carry working and reserved cash separately.
  const protectedReserve=isReserveStrategy(meta.id)?Math.max(0,result.endingEquity-capital):0;
  return {...meta,...result,...(isReserveStrategy(meta.id)?{protectedReserve,workingCapital:result.endingEquity-protectedReserve}: {})};
 });
 return {comparisonVersion:1,strategyRevision,portfolios};
}

return {limitStrategyId,futuresReplay,syntheticFutures,compareFutures};
})();
// All generated inputs remain source: synthetic. This module holds no token,
// storage, network call, historical data, broker, or research campaign access.
const {futuresReplay}=m3,{defaultTickSettings}=m2,{grammar,normalizeHypothesis,tradingRisk,signalV2}=m1;
const revision='practice-1 / replay-77.2';
const scenarios=Object.freeze({
 random:'Random walk (no planted timing edge)',
 up:'One-way upward drift (direction, not skill)',
 down:'One-way downward drift (direction, not skill)',
 range:'Mean-reverting range',
 chop:'Alternating direction and volatility',
 shock:'Volatility jump halfway through session',
 quiet:'Low volatility',
 breakout:'Planted volume-backed breakout (artificial edge)',
});
const exits=['bracket','trail','breakEven','time'];
const modelRisk={MES:43.25,MNQ:18.5};
function rng(seed){let s=seed|0;return()=>{s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function createInput(product,condition,seed,index){
 const r=rng((seed^Math.imul(index+1,0x9e3779b9))|0),normal=()=>Math.sqrt(-2*Math.log(1-r()))*Math.cos(2*Math.PI*r());
 const base=(product==='MES'?7000:25000)*4,vol=product==='MES'?14:50,s=1+(.4*r()-.2),at=25+Math.floor(r()*50),side=r()<.5?1:-1;
 let p=base;const bars=[],time=Date.UTC(2000,0,3,14,30);
 for(let i=0;i<120;i++){
  const o=Math.round(p);let hi=o,lo=o,v=vol*s,drift=0,volume=0;
  if(condition==='up')drift=.12*v;
  if(condition==='down')drift=-.12*v;
  if(condition==='range')drift=.17*(base-p);
  if(condition==='chop'){drift=(Math.floor(i/12)%2?1:-1)*side*.23*v;v*=Math.floor(i/15)%2?1.4:.65}
  if(condition==='shock')v*=i<60?.65:2.0;
  if(condition==='quiet')v*=.35;
  if(condition==='breakout'&&i>=at&&i<at+30){drift=side*v*(i===at?2.2:.45);if(i===at)volume=1000}
  for(let k=0;k<10;k++){p+=normal()*v/Math.sqrt(10)+drift/10;hi=Math.max(hi,Math.round(p));lo=Math.min(lo,Math.round(p))}
  bars.push({time:new Date(time+i*60000).toISOString(),instrumentId:1,open:o/4,high:hi/4,low:lo/4,close:Math.round(p)/4,volume:Math.max(1,Math.round((800+400*r())*v/vol+volume))});
 }
 return {source:'synthetic',product,missingEdges:0,bars};
}
function normalize(options){
 const {product,scenario,seed,sessions,configuration}=options;
 if(!Object.hasOwn(modelRisk,product)||scenario!=='mixed'&&!Object.hasOwn(scenarios,scenario)||!Number.isInteger(seed)||seed<0||seed>2147483647||![100,300,1000].includes(sessions))throw Error('Choose a market, scenario, session count and whole-number seed.');
 const h=normalizeHypothesis({...configuration,exit:'bracket'});
 return {product,scenario,seed,sessions,configuration:h};
}
function replay(input,h,stress=false,schedule){
 return futuresReplay(input,{capital:500,fast:1,slow:2,slipTicks:stress?2:1,tickSettings:{...defaultTickSettings,maxDailyLoss:50,maxTrades:3},strategyId:'directorV2',research:{direction:h.direction,period:h.period,range:30,hypothesis:h,maxTradeRisk:modelRisk[input.product],...(schedule?{schedule}:{})}});
}
function signals(input,h){
 const b=input.bars.map(x=>({...x,open:x.open*4,high:x.high*4,low:x.low*4,close:x.close*4})),out=[];
 for(let i=2;i<b.length-1;i++){
  if(h.period==='early'&&i>=60||h.period==='late'&&i<60)continue;
  const side=signalV2(b,i,h);if(side&&(h.direction==='both'||side===(h.direction==='long'?1:-1)))out.push({i,side});
 }
 return out;
}
const blank=()=>({pnl:0,trades:0,wins:0,fees:0,stress:0,random:0,randomTrades:0,halves:[0,0],stressHalves:[0,0],riskRejected:0,overshoots:0,stressOvershoots:0,drawdown:0,peak:0,conditions:{},exitReasons:{}});
function accumulate(m,r,stress,control,half,condition){
 m.pnl+=r.netPnl;m.trades+=r.trades.length;m.wins+=r.trades.filter(t=>t.pnl>0).length;m.fees+=r.fees;
 m.stress+=stress.netPnl;m.random+=control.netPnl;m.randomTrades+=control.trades.length;
 m.halves[half]+=r.netPnl;m.stressHalves[half]+=stress.netPnl;
 m.riskRejected+=r.diagnostics.discoveryRiskRejected??0;
 m.overshoots+=Number(r.minEquity<450||r.netPnl< -50);m.stressOvershoots+=Number(stress.minEquity<450||stress.netPnl< -50);
 m.peak=Math.max(m.peak,m.pnl);m.drawdown=Math.max(m.drawdown,m.peak-m.pnl);
 for(const t of r.trades)m.exitReasons[t.reason]=(m.exitReasons[t.reason]??0)+1;
 const x=m.conditions[condition]??={sessions:0,pnl:0,trades:0,stress:0,random:0};
 x.sessions++;x.pnl+=r.netPnl;x.trades+=r.trades.length;x.stress+=stress.netPnl;x.random+=control.netPnl;
}
// Chunked, cancellable synchronous steps. The caller yields to browser UI
// between slices. No timer, provider call or real data needed to advance.
function experiment(options){
 const o=normalize(options),types=Object.keys(scenarios),results=Object.fromEntries(exits.map(x=>[x,blank()]));
 const condition=i=>o.scenario==='mixed'?types[i%types.length]:o.scenario;
 const session=i=>createInput(o.product,condition(i),o.seed,i);
 // Non-zero cyclic offset, fixed before any result, donor schedule from a
 // different generated day. No count conditioning and no p-value claim.
 const shift=1+Math.floor(rng(o.seed^0x3fa12d)()*(o.sessions-1));
 const config=o.configuration;let done=0;
 const sample=session(0).bars.map(b=>b.close);
 return {options:o,sample,step(max=4){
  if(!Number.isInteger(max)||max<1||max>20)throw Error('Invalid chunk size.');
  for(let n=0;n<max&&done<o.sessions;n++,done++){
   const market=session(done),donor=session((done+shift)%o.sessions),stream=signals(donor,config);
   for(const exit of exits){
    const h={...config,exit},r=replay(market,h),stress=replay(market,h,true),control=replay(market,h,false,stream);
    accumulate(results[exit],r,stress,control,Number(done>=Math.floor(o.sessions/2)),condition(done));
   }
  }
  return {done,total:o.sessions,completed:done===o.sessions};
 },report(){
  if(done!==o.sessions)throw Error('Complete the experiment first.');
  return {revision,source:'synthetic',options:o,randomControl:'signal days cyclically shuffled; timing/side opportunities preserved, trade counts may differ',risk:{contracts:1,capital:500,maxTradeRisk:modelRisk[o.product],maxDailyLoss:50,maxTrades:3},sample,results:JSON.parse(JSON.stringify(results))};
 }};
}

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

return Object.freeze({revision,scenarios,grammar,createInput,experiment,adaptiveExperiment,adaptiveSchedule,detectRegime,adaptiveRevision,regimeExperiment,regimeObservation,regimeSchedule,regimeRoute,regimeSeeds,regimeRevision,diagnosticExperiment,diagnosticRevision,diagnosticFreeze,diagnosticRoute,diagnosticControlInput,diagnosticControlRoute,diagnosticFilter,diagnosticSampleSignals,hypothesisExperiment,hypothesisRevision,hypothesisSeeds,hypothesisSchedules,hypothesisFilter,hypothesisGate,frozenHypotheses});
})();
