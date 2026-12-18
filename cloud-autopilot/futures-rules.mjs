// Deterministic experimental futures strategies. All signals use only closed bars.
export const strategyRevision=8;
export const legacyTickSettings=Object.freeze({fixedStop:12,fixedTarget:24,atrMin:8,atrMax:24,atrMultiplier:1.5,atrRewardRatio:2,crtMaxStop:24,crtMaxTarget:0,maxDailyLoss:50,maxTrades:3});
export const defaultTickSettings=Object.freeze({...legacyTickSettings,atrMin:12,atrMax:32,atrMultiplier:2});
export function normalizeTickSettings(value=defaultTickSettings){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!Object.hasOwn(defaultTickSettings,k)))throw Error('Invalid tick settings.');
 const v={...defaultTickSettings,...value};
 for(const [key,min,max] of [['fixedStop',1,200],['fixedTarget',1,400],['atrMin',1,200],['atrMax',1,200],['crtMaxStop',1,200],['crtMaxTarget',0,400],['maxDailyLoss',1,1000],['maxTrades',1,10]]){
  if(!Number.isInteger(v[key])||v[key]<min||v[key]>max)throw Error('Invalid '+key+(['maxDailyLoss','maxTrades'].includes(key)?' limit.':' tick limit.'));
 }
 if(v.atrMin>v.atrMax||!Number.isFinite(v.atrMultiplier)||v.atrMultiplier<.25||v.atrMultiplier>4||!Number.isFinite(v.atrRewardRatio)||v.atrRewardRatio<.5||v.atrRewardRatio>4||v.atrMax*v.atrRewardRatio>400)throw Error('Invalid ATR settings (min <= max, multiplier 0.25–4, reward ratio 0.5–4, target at most 400 ticks).');
 if(v.crtMaxTarget&&v.crtMaxTarget<1)throw Error('Invalid CRT target cap.');
 return v;
}
export const revision5Strategies=Object.freeze([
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
export const revision6Strategies=Object.freeze([...revision5Strategies,
 Object.freeze({id:'regime',name:'Regime selector',description:'Experimental closed-bar regime routing: directional trend → SMA + ATR; orderly pullback → strict VWAP bounce; otherwise no trade. Not an AI prediction.'}),
 Object.freeze({id:'regimeReserve',name:'Regime selector + reserve',description:'Same selector, with only session-end equity above starting capital moved to a permanently protected simulated reserve.'})
]);
export const strategies=Object.freeze([...revision6Strategies,
 Object.freeze({id:'signalFirst',name:'Signal-first selector',description:'All eight closed-bar rules propose candidates; fixed market, modeled net reward/risk and remaining loss-budget filters select at most one.'}),
 Object.freeze({id:'signalFirstReserve',name:'Signal-first + reserve',description:'Same signal-first rules, with excess session-end working equity swept to a protected reserve.'})
]);
export const isReserveStrategy=id=>id==='regimeReserve'||id==='signalFirstReserve'||id==='expectancyReserve';
export const isSignalFirstStrategy=id=>id==='signalFirst'||id==='signalFirstReserve';
export const isExpectancyStrategy=id=>['expectancy','expectancyReserve','expectancyConservative','expectancyStrict','expectancyLong'].includes(id);
export const isSelectorStrategy=id=>id==='regime'||id==='regimeReserve'||isSignalFirstStrategy(id)||isExpectancyStrategy(id);
// Keep metadata only for previously saved studies; no new breakout simulations.
export const revision2Strategies=Object.freeze(revision5Strategies.filter(x=>!['vwapBounceRelaxed','crt'].includes(x.id)));
export const legacyStrategies=Object.freeze(revision2Strategies.map(x=>x.id==='vwapBounce'?Object.freeze({id:'breakout',name:'Opening-range breakout',description:'Historical revision 1 breakout.'}):x));
// Frozen, untrained research hypothesis. Features use the last 30 observed
// close-to-close changes (31 bars) and their true ranges, never a later bar.
export function classifyRegime(bars,i){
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
export function candidateEconomics(signal,context){
 const {tickValue,commission,slipTicks,remainingRisk}=context;
 const risk=(signal.stopTicks+slipTicks)*tickValue+2*commission;
 const reward=(signal.targetTicks-slipTicks)*tickValue-2*commission;
 const ratio=reward/risk;
 return {risk,reward,ratio,reason:!Number.isFinite(ratio)||ratio<1.25?'cost':risk>remainingRisk+1e-9?'budget':null};
}
export function resolveCandidate(signal,entry,cfg){
 if(signal.stopLevel===undefined)return signal;
 const risk=signal.side*(entry-signal.stopLevel),reward=signal.side*(signal.targetLevel-entry);
 if(risk<1||risk>cfg.crtMaxStop||reward<risk||(cfg.crtMaxTarget>0&&reward>cfg.crtMaxTarget))return null;
 return {...signal,stopTicks:risk,targetTicks:reward};
}
// Every candidate has exactly one signal-stage outcome. The entry stage is
// audited separately; a candidate that passes is not a filled trade.
export function chooseCandidate(candidates,regime,close,context,cfg,count=()=>{}){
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
export function ruleFor(id,bars,diagnostics=null,tickSettings=defaultTickSettings){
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
