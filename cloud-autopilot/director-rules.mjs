// V77.1: bounded strategy grammar. Model proposals are data, never code.
// All references end before or at the current closed candle; fills are next bar.
export const families=Object.freeze(['openingBreak','channelBreak','failedSweep','meanReclaim','impulse','trendPullback']);
export const lookbacks=[5,10,15,20,30,45];
export const thresholds=[1,2,4,8];
export const stops=[8,12,16,20,24,28,32];
export const ratios=[1.5,2,2.5,3];
export const directions=['both','long','short'],periods=['all','early','late'];
const fields=['family','lookback','threshold','stop','ratio','direction','period'];
export function normalizeHypothesis(x){
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==fields.length||fields.some(k=>!Object.hasOwn(x,k))||!families.includes(x.family)||!lookbacks.includes(x.lookback)||!thresholds.includes(x.threshold)||!stops.includes(x.stop)||!ratios.includes(x.ratio)||!directions.includes(x.direction)||!periods.includes(x.period))throw Error('Unsupported research hypothesis.');
 return Object.fromEntries(fields.map(k=>[k,x[k]]));
}
export const hypothesisId=x=>fields.map(k=>x[k]).join(':');
export function directorSignal(bars,i,h){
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
