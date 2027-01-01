"use strict";
import {ruleFor,strategies,strategyRevision,normalizeTickSettings,isReserveStrategy,isSignalFirstStrategy,candidateEconomics} from "./futures-rules.mjs";
import {normalizeHypothesis,directorSignal} from './director-rules.mjs';
import {normalizeHypothesis as normalizeV2,signalV2,bracketV2,nextStopV2,approvableRisk} from './director-v2-rules.mjs';
export const limitStrategyId="vwapBounceLimit";
export function futuresReplay(input,settings={}) {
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
 const aiSchedule=research&&strategyId==="aiShadow"?research.aiSchedule:null;
 if(strategyId==="aiShadow"&&(!Array.isArray(aiSchedule)||aiSchedule.some((x,k)=>!Number.isInteger(x?.i)||x.i<30||x.i>input.bars.length-2||![1,-1].includes(x.side)||k&&x.i<=aiSchedule[k-1].i)))throw Error("Invalid AI shadow schedule");
 const aiSupplied=aiSchedule&&new Map(aiSchedule.map(x=>[x.i,x.side]));
 const extraRule=research&&['openingRange','rangeReversion','director','directorV2','aiShadow'].includes(strategyId);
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
   if(strategyId==='aiShadow'){const side=aiSupplied.get(i)||0;if(side){pending={side,stopTicks:cfg.fixedStop,targetTicks:cfg.fixedTarget};count('signals')}}else if(strategyId==='sma'){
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
export function syntheticFutures(product="MES"){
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


export function compareFutures(input,capital=500,tickSettings){
 const portfolios=strategies.map(meta=>{
  const {decisions,...result}=futuresReplay(input,{strategyId:meta.id,capital,tickSettings});
  // A reserve sweep takes place only after all positions close. It cannot
  // change this session's trades; campaigns carry working and reserved cash separately.
  const protectedReserve=isReserveStrategy(meta.id)?Math.max(0,result.endingEquity-capital):0;
  return {...meta,...result,...(isReserveStrategy(meta.id)?{protectedReserve,workingCapital:result.endingEquity-protectedReserve}: {})};
 });
 return {comparisonVersion:1,strategyRevision,portfolios};
}
