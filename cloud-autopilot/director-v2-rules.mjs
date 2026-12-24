// V77.2 bounded research grammar. Closed observed bars only; no dynamic code.
import {families as v1Families,lookbacks,thresholds,stops,ratios,directions,periods,directorSignal} from './director-rules.mjs';
export {lookbacks,thresholds,stops,ratios,directions,periods};
export const families=Object.freeze([...v1Families,'compressionBreak','retestBreak']);
export const regimes=['any','trend','range'],volumes=['any','aboveMean'],riskModes=['fixed','atr'],exits=['bracket','trail','breakEven','time'];
export const grammar=Object.freeze({family:families,lookback:lookbacks,threshold:thresholds,stop:stops,ratio:ratios,direction:directions,period:periods,regime:regimes,volume:volumes,risk:riskModes,exit:exits});
export function normalizeHypothesis(x){
 const keys=Object.keys(grammar);
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==keys.length||keys.some(k=>!Object.hasOwn(x,k)||!grammar[k].includes(x[k])))throw Error('Unsupported V77.2 hypothesis.');
 return Object.fromEntries(keys.map(k=>[k,x[k]]));
}
export const hypothesisId=x=>Object.keys(grammar).map(k=>x[k]).join(':');
const observed=a=>a.every(b=>!b.synthetic);
const range=a=>Math.max(...a.map(b=>b.high))-Math.min(...a.map(b=>b.low));
export function signalV2(bars,i,h,count=()=>{}){
 const n=h.lookback,b=bars[i],prev=bars[i-1];
 if(i<n+1||!observed(bars.slice(i-n-1,i+1)))return 0;
 const ref=bars.slice(i-n,i);
 const path=ref.slice(1).reduce((s,b,k)=>s+Math.abs(b.close-ref[k].close),0),eff=path?Math.abs(ref.at(-1).close-ref[0].close)/path:0;
 let side=0;
 if(h.family==='compressionBreak'){
  const half=Math.floor(n/2),a=ref.slice(0,half),z=ref.slice(-half);
  if(range(a)<=0||range(z)>range(a)*.65)return 0;
  const high=Math.max(...z.map(b=>b.high)),low=Math.min(...z.map(b=>b.low));
  side=prev.close<=high+h.threshold&&b.close>high+h.threshold?1:prev.close>=low-h.threshold&&b.close<low-h.threshold?-1:0;
 }else if(h.family==='retestBreak'){
  // Prior range excludes breakout and retest candles; retest on current close.
  const base=bars.slice(i-n-1,i-1),high=Math.max(...base.map(b=>b.high)),low=Math.min(...base.map(b=>b.low));
  side=prev.close>high+h.threshold&&b.low<=high+h.threshold&&b.low>=high-h.threshold&&b.close>high+h.threshold?1:
   prev.close<low-h.threshold&&b.high>=low-h.threshold&&b.high<=low+h.threshold&&b.close<low-h.threshold?-1:0;
 }else side=directorSignal(bars,i,h);
 if(!side)return 0;count("discoveryV2RawTriggers");
 if(h.regime==="trend"&&eff<.55||h.regime==="range"&&eff>.35){count("discoveryContextRejected");return 0;}
 if(h.volume==="aboveMean"&&b.volume<1.25*ref.reduce((s,b)=>s+b.volume,0)/n){count("discoveryVolumeRejected");return 0;}
 return side;
}
export function bracketV2(bars,i,h){
 let stop=h.stop;
 if(h.risk==='atr'){
  if(i<14||!observed(bars.slice(i-14,i+1)))return null;
  const atr=bars.slice(i-13,i+1).reduce((s,b,k)=>s+Math.max(b.high-b.low,Math.abs(b.high-bars[i-14+k].close),Math.abs(b.low-bars[i-14+k].close)),0)/14;
  // Skip volatility that requires a stop beyond the registered ceiling;
  // never clamp down to an artificially tight stop, or increase dollar risk.
  stop=Math.max(8,Math.ceil(atr*1.5));if(stop>h.stop)return null;
 }
 return {stopTicks:stop,targetTicks:Math.round(stop*h.ratio)};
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
