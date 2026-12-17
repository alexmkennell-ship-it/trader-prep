// Deterministic experimental futures strategies. All signals use only closed bars.
export const strategyRevision=2;
export const strategies=Object.freeze([
 {id:'sma',name:'SMA crossover',description:'5/15 minute simple moving-average crossover (V73 baseline).'},
 {id:'ema',name:'EMA trend',description:'9/21 minute exponential moving-average crossover.'},
 {id:'vwap',name:'Window VWAP',description:'Cross the volume-weighted typical-price proxy anchored to the selected replay window, with 15-minute trend confirmation.'},
 {id:'vwapBounce',name:'VWAP bounce',description:'Three prior closes on the trend side of window VWAP, five-minute VWAP slope, retest of prior closed-bar VWAP within a one-tick touch / four-tick penetration, directional rejection and 15 SMA confirmation.'},
 {id:'momentum',name:'RSI momentum',description:'14-minute simple RSI crosses 55/45 with 15-minute SMA trend confirmation.'},
 {id:'adaptive',name:'ATR adaptive',description:'5/15 SMA crossover with 14-minute ATR-based stop (8–24 ticks) and a 2:1 target.'}
].map(Object.freeze));
// Keep metadata only for previously saved studies; no new breakout simulations.
export const legacyStrategies=Object.freeze(strategies.map(x=>x.id==='vwapBounce'?Object.freeze({id:'breakout',name:'Opening-range breakout',description:'Historical revision 1 breakout.'}):x));
export function ruleFor(id,bars){
 if(!strategies.some(x=>x.id===id))throw Error('Unsupported strategy');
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
  let side=0,stopTicks=12,targetTicks=24;
  if(id==='sma'||id==='adaptive'){
   side=cross(sma(i-1,5)-sma(i-1,15),sma(i,5)-sma(i,15));
   if(id==='adaptive'){
    const atr=bars.slice(i-13,i+1).reduce((s,b,k)=>{const prev=bars[i-14+k].close;return s+Math.max(b.high-b.low,Math.abs(b.high-prev),Math.abs(b.low-prev))},0)/14;
    stopTicks=Math.min(24,Math.max(8,Math.ceil(atr*1.5)));targetTicks=stopTicks*2;
   }
  }else if(id==='ema'){
   if(!contiguous(i,22))return null;
   side=cross(ema(i-1,9)-ema(i-1,21),ema(i,9)-ema(i,21));
  }else if(id==='vwap'){
   side=cross(bars[i-1].close-vwap(i-1),bars[i].close-vwap(i));
   if(side*(bars[i].close-sma(i,15))<=0)side=0;
  }else if(id==='vwapBounce'){
   // Prices are in integer ticks. Retest a level known before this candle opens.
   const level=vwap(i-1),current=vwap(i),slope=level-vwap(i-6),b=bars[i],trend=sma(i,15);
   const recent=bars.slice(i-3,i).map((p,j)=>p.close-vwap(i-3+j));
   if(slope>0&&recent.every(d=>d>0)&&b.low<=level+1&&b.low>=level-4&&b.close>Math.max(level,current,trend)&&b.close>b.open)side=1;
   else if(slope<0&&recent.every(d=>d<0)&&b.high>=level-1&&b.high<=level+4&&b.close<Math.min(level,current,trend)&&b.close<b.open)side=-1;
  }else if(id==='momentum'){
   const prev=rsi(i-1),next=rsi(i);
   side=prev<=55&&next>55&&bars[i].close>sma(i,15)?1:prev>=45&&next<45&&bars[i].close<sma(i,15)?-1:0;
  }
  return side?{side,stopTicks,targetTicks}:null;
 };
}
