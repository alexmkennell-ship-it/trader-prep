// V77.2 bounded research grammar. Closed observed bars only; no dynamic code.
// Entry thresholds and stops are multiples of trailing one-minute ATR, so the
// same hypothesis means the same thing on MES and MNQ.
import {families as v1Families,lookbacks,ratios,directions,periods,directorSignal} from './director-rules.mjs';
export {lookbacks,ratios,directions,periods};
export const families=Object.freeze([...v1Families,'compressionBreak','retestBreak']);
export const thresholds=[.1,.25,.5,1],stops=[.75,1,1.5,2,3];
export const regimes=['any','trend','range'],volumes=['any','surge'],exits=['bracket','trail','breakEven','time'];
export const grammar=Object.freeze({family:families,lookback:lookbacks,threshold:thresholds,stop:stops,ratio:ratios,direction:directions,period:periods,regime:regimes,volume:volumes,exit:exits});
// Operational limits. These bound the simulated position and are never relaxed
// by a research result. Each market has its own planned-loss ceiling, equal to
// the largest loss the original 32-tick grammar allowed there: (32+1)*tick + $2.
export const tradingRisk=Object.freeze({contracts:1,capital:500,maxTradeRisk:Object.freeze({MES:43.25,MNQ:18.5}),maxDailyLoss:50,maxTrades:3});
// The only other ceiling that exists. It applies to one campaign, and only when
// the operator picks it at Start; the choice is stored and cannot change later.
export const approvableRisk=Object.freeze({MES:Object.freeze([43.25]),MNQ:Object.freeze([18.5,43.25])});
export const tickValues=Object.freeze({MES:1.25,MNQ:.5});
export const atrPeriod=14,minStopTicks=8;
export function normalizeHypothesis(x){
 const keys=Object.keys(grammar);
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==keys.length||keys.some(k=>!Object.hasOwn(x,k)||!grammar[k].includes(x[k])))throw Error('Unsupported V77.2 hypothesis.');
 return Object.fromEntries(keys.map(k=>[k,x[k]]));
}
export const hypothesisId=x=>Object.keys(grammar).map(k=>x[k]).join(':');
const observed=a=>a.every(b=>!b.synthetic);
const range=a=>Math.max(...a.map(b=>b.high))-Math.min(...a.map(b=>b.low));
// Trailing true range in ticks through the current CLOSED bar.
export function atr(bars,i){
 if(i<atrPeriod||!observed(bars.slice(i-atrPeriod,i+1)))return null;
 let sum=0;
 for(let k=i-atrPeriod+1;k<=i;k++){const b=bars[k],c=bars[k-1].close;sum+=Math.max(b.high-b.low,Math.abs(b.high-c),Math.abs(b.low-c))}
 return sum/atrPeriod;
}
// Returns null when the volatility-sized stop would exceed the per-trade cap.
// The trade is skipped; the stop is never squeezed to fit and risk never rises.
export function stopTicksFor(atrTicks,multiple,product,ceiling,commission=1){
 if(!approvableRisk[product]?.includes(ceiling))throw Error('Unapproved risk ceiling.');
 if(atrTicks===null)return null;
 const stop=Math.max(minStopTicks,Math.ceil(atrTicks*multiple-1e-9));
 return (stop+1)*tickValues[product]+2*commission>ceiling+1e-9?null:stop;
}
export function signalV2(bars,i,h,count=()=>{}){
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
export function bracketV2(bars,i,h,{product,ceiling,commission=1}){
 const stop=stopTicksFor(atr(bars,i),h.stop,product,ceiling,commission);
 return stop===null?null:{stopTicks:stop,targetTicks:Math.round(stop*h.ratio)};
}
// Stop updates use observed close, become active on NEXT bar, and never widen.
export function nextStopV2(p,close,h,commissionTicks,slipTicks){
 const gain=(close-p.entry)*p.side;
 if(h.exit==='trail'&&gain>=p.stopTicks)return p.side===1?Math.max(p.liveStop,close-p.stopTicks):Math.min(p.liveStop,close+p.stopTicks);
 if(h.exit==='breakEven'&&gain>=p.stopTicks){
  const breakeven=p.entry+p.side*(Math.ceil(commissionTicks)+slipTicks);
  // Never set a stop on the adverse side of the current close.
  if((close-breakeven)*p.side>0)return p.side===1?Math.max(p.liveStop,breakeven):Math.min(p.liveStop,breakeven);
 }
 return p.liveStop;
}
