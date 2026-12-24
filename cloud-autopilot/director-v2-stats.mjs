// Pure statistics for the V77.2 director. No storage, network or trading calls.
// Historical evaluation thresholds live here; operational limits do not (see
// tradingRisk in director-v2-rules.mjs).
import {addResult,metrics} from './futures-discovery.mjs';
export const evaluation=Object.freeze({
 minTrainingSessions:50,minEvalSessions:20,minTrainingTrades:20,minDiscoveryTrades:10,tradesPerSession:.25,minOosTrades:20,minTotalTrades:60,
 discoveryShare:.5,walkForwardFolds:3,trainingT:1.5,oosT:2,minPF:1.1,benchmarkPaths:200,passiveStep:4,benchmarkP:.05,
 drawdownShuffles:500,drawdownPercentile:.99,capitalPercentile:.95,capitalDrawdown:150,minFeasible:.25
});
export function rng(seed){let s=seed|0;return()=>{s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
export function seedFrom(text){let h=2166136261;for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619)}return h|0}
export function describe(m){
 const x=metrics(m,1),se=x.mean===null||x.score===null?0:x.mean-x.score;
 return {...x,t:se>0?x.mean/se:null};
}
export const minTrades=(sessions,floor)=>Math.max(floor,Math.ceil(evaluation.tradesPerSession*sessions));
// Not trading is not a result. Entries below the minimum are listed as
// under-traded and can never lead, seed a mutation or be selected.
export function rank(entries,pick=e=>e.stats,floor=evaluation.minTrainingTrades){
 const rows=entries.map(e=>{const m=describe(pick(e));return {...e,m,rankable:m.sessions>0&&m.trades>=minTrades(m.sessions,floor)&&m.t!==null}});
 return rows.sort((a,b)=>Number(b.rankable)-Number(a.rankable)||(a.rankable?b.m.t-a.m.t:b.m.trades-a.m.trades)||a.id.localeCompare(b.id));
}
export function maxDrawdown(series){let sum=0,peak=0,dd=0;for(const x of series){sum+=x;peak=Math.max(peak,sum);dd=Math.max(dd,peak-sum)}return dd}
const quantile=(a,q)=>{const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(q*s.length))]};
// Historical drawdown, judged against the same sessions in random order. That
// scales with sample length and flags loss clustering, not merely a long test.
// The capital estimate is separate: it says whether the account could sit
// through it, and is reported without deciding whether the signal is real.
export function drawdownReview(series,seed){
 const r=rng(seed),observed=maxDrawdown(series),shuffled=[],resampled=[];
 for(let k=0;k<evaluation.drawdownShuffles;k++){
  const a=[...series];for(let i=a.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]]}
  shuffled.push(maxDrawdown(a));resampled.push(maxDrawdown(series.map(()=>series[Math.floor(r()*series.length)])));
 }
 const limit=quantile(shuffled,evaluation.drawdownPercentile),stress=quantile(resampled,evaluation.capitalPercentile);
 return {observed,limit,clustered:observed>limit+1e-9,capital:{stressDrawdown:stress,limit:evaluation.capitalDrawdown,fits:Math.max(observed,stress)<=evaluation.capitalDrawdown}};
}
const fromSeries=(series,trades,from,to)=>{const m={sessions:0,trades:0,wins:0,gains:0,losses:0,pnl:0,squares:0,peak:0,drawdown:0};for(let i=from;i<to;i++){m.sessions++;m.trades+=trades[i];m.pnl+=series[i];m.squares+=series[i]**2}return m};
// Anchored walk-forward. Hypotheses were generated from the discovery block
// only; each fold picks its winner from earlier sessions and trades the next
// block. A fold with no positive rankable leader stays flat.
export function walkForward(entries,discovery){
 const n=entries[0]?.daily.length??0,folds=[],k=evaluation.walkForwardFolds;
 for(let f=0;f<k;f++){
  const from=discovery+Math.floor((n-discovery)*f/k),to=discovery+Math.floor((n-discovery)*(f+1)/k);
  const best=rank(entries,e=>fromSeries(e.daily,e.dailyTrades,0,from),evaluation.minDiscoveryTrades)[0];
  const id=best?.rankable&&best.m.t>0?best.id:null,e=entries.find(x=>x.id===id),out=e?fromSeries(e.daily,e.dailyTrades,from,to):null;
  folds.push({trainedOn:from,tested:to-from,id,pnl:out?.pnl??0,trades:out?.trades??0});
 }
 return {folds,pnl:folds.reduce((s,x)=>s+x.pnl,0),trades:folds.reduce((s,x)=>s+x.trades,0)};
}
export function permutation(n,seed){const r=rng(seed),a=Array.from({length:n},(_,i)=>i);for(let i=n-1;i>0;i--){const j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
// What is left after removing the pay-off of just being long or short.
// days: {pnl,long,short} for the candidate plus {passive:{long,short}}, the
// average result of one trade opened at evenly spaced bars of that session's
// permitted window with the same stop, exits and costs (null if none fit).
// The candidate is charged that market-wide average for each trade it made. For
// skill-free entries the difference averages zero however many trades each day's
// wins and losses allowed (Wald's identity), so trade counts need no matching.
// The t-statistic uses per-day terms that include the error in the averages.
export function directionReview(days){
 const n=days.length,sides=['long','short'],avg={},rate={};
 for(const s of sides){const v=days.map(d=>d.passive[s]).filter(x=>x!==null);avg[s]=v.length?v.reduce((a,x)=>a+x,0)/v.length:0;rate[s]=days.reduce((a,d)=>a+d[s],0)/n}
 const z=days.map(d=>sides.reduce((v,s)=>v-rate[s]*(d.passive[s]??avg[s])-(d[s]-rate[s])*avg[s],d.pnl)),mean=z.reduce((a,x)=>a+x,0)/n;
 const se=n>1?Math.sqrt(z.reduce((a,x)=>a+(x-mean)**2,0)/(n-1)/n):0,pnl=days.reduce((a,d)=>a+d.pnl,0);
 return {t:se>0?mean/se:null,excess:mean*n,market:pnl-mean*n,longTrade:avg.long,shortTrade:avg.short};
}
export function benchmarkP(observed,paths){return (1+paths.filter(x=>x>=observed-1e-9).length)/(paths.length+1)}
export function trainingRejections(e,wf,seed){
 const x=describe(e.stats),fails=[];
 if(x.sessions<evaluation.minTrainingSessions)fails.push('insufficient sessions');
 if(x.trades<minTrades(x.sessions,evaluation.minTrainingTrades))fails.push('insufficient trades');
 if(!(x.pnl>0))fails.push('nonpositive net P&L');
 if(!(x.t>=evaluation.trainingT))fails.push('weak training evidence');
 if(!(x.losses>0&&x.profitFactor>=evaluation.minPF))fails.push('profit factor');
 if(x.overshoots)fails.push('daily risk overshoot');
 if(wf&&!(wf.pnl>0))fails.push('walk-forward');
 if(seed!==undefined&&x.sessions&&drawdownReview(e.daily,seed).clustered)fails.push('clustered drawdown');
 return fails;
}
// Validation only screens out clear failures; the decision uses validation and
// holdout together, once.
export const validationFails=(base,stress)=>!(base.pnl>0)||base.overshoots>0||stress.overshoots>0;
export function verdict({training,oos,oosStress,validation,holdout,series,paths,direction,seed}){
 const x=describe(oos),s=describe(oosStress),drawdown=drawdownReview(series,seed),p=benchmarkP(x.pnl,paths),reasons=[],thin=[];
 if(!(x.pnl>0))reasons.push('nonpositive net P&L');
 if(!(s.pnl>0))reasons.push('nonpositive under stressed slippage');
 if(!(holdout.pnl>0))reasons.push('holdout lost money');
 if(x.overshoots||s.overshoots)reasons.push('daily risk overshoot');
 if(!(x.losses===0?x.gains>0:x.profitFactor>=evaluation.minPF))reasons.push('profit factor');
 if(drawdown.clustered)reasons.push('clustered drawdown');
 if(!(x.t>=evaluation.oosT))thin.push('out-of-sample evidence below t='+evaluation.oosT);
 if(!(p<=evaluation.benchmarkP))thin.push('not distinguishable from random entries');
 if(!(direction.t>=evaluation.oosT))thin.push('no clear skill beyond the market direction');
 if(Math.min(validation.sessions,holdout.sessions)<evaluation.minEvalSessions)thin.push('too few complete later sessions');
 if(x.trades<evaluation.minOosTrades)thin.push('insufficient out-of-sample trades');
 if(training.trades+x.trades<evaluation.minTotalTrades)thin.push('insufficient total trades');
 const sd=x.t?x.mean/x.t*Math.sqrt(x.sessions):0;
 return {outcome:reasons.length?'holdout-rejected':thin.length?'inconclusive':'historical-candidate',reasons:[...reasons,...thin],t:x.t,benchmarkP:p,direction,drawdown,
  // Out-of-sample sessions for ~80% power if the measured edge were the truth.
  sessionsNeeded:x.mean>0&&sd>0?Math.ceil(((evaluation.oosT+.84)*sd/x.mean)**2):null};
}
// Rough best t-statistic expected from luck alone across this many trials.
export const luckT=trials=>trials>1?Math.sqrt(2*Math.log(trials)):0;
export {addResult};
