// Strategy v1 (TraderPrep V71). Entry filters are not used for protective exits.
export const strategy=Object.freeze({version:1,entryWindowMs:1800000,holdMs:1800000,maxEntrySpreadBps:20,maxEntryDriftBps:20,maxQuoteAgeMs:15000});
const minute=60000,round=(n,d=4)=>Number.isFinite(n)?+n.toFixed(d):null;
export function spreadBps(q){
 const b=q?.bp,a=q?.ap;
 return Number.isFinite(b)&&Number.isFinite(a)&&b>0&&a>=b?(a-b)/((a+b)/2)*10000:Infinity;
}
export function entryEligible(q,now=Date.now()){
 const age=now-Date.parse(q?.t);
 return age>=0&&age<=strategy.maxQuoteAgeMs&&spreadBps(q)<=strategy.maxEntrySpreadBps;
}
export function closedBars(rows,now=Date.now()){
 const cutoff=Math.floor(now/minute)*minute;
 const seen=new Set(),out=[];
 for(const b of Array.isArray(rows)?rows:[]){
  const t=Date.parse(b?.t);
  if(!Number.isFinite(t)||t%minute!==0||t+minute>cutoff||t<cutoff-30*minute||seen.has(t))continue;
  if(![b.o,b.h,b.l,b.c].every(v=>Number.isFinite(v)&&v>0)||b.l>Math.min(b.o,b.c)||b.h<Math.max(b.o,b.c)||!Number.isFinite(b.v)||b.v<=0)continue;
  seen.add(t);out.push({t,o:b.o,h:b.h,l:b.l,c:b.c,v:b.v,vw:Number.isFinite(b.vw)&&b.vw>=b.l&&b.vw<=b.h?b.vw:null});
 }
 return out.sort((a,b)=>a.t-b.t);
}
export function features({symbol,q,bars,benchmark,close,budget,shares=0,now=Date.now()}){
 const series=closedBars(bars,now),index=closedBars(benchmark,now);
 if(series.length<5||now-(series.at(-1).t+minute)>180000)throw Error('Need recent completed IEX minute bars.');
 const first=series[0],last=series.at(-1),mid=(q.bp+q.ap)/2,vol=series.reduce((n,b)=>n+b.v,0);
 const vwap=series.every(b=>b.vw!==null)?series.reduce((n,b)=>n+b.vw*b.v,0)/vol:null;
 const usableIndex=index.length>=5&&now-(index.at(-1).t+minute)<=180000;
 return {strategyVersion:1,symbol,at:new Date(now).toISOString(),marketFeed:'IEX',minutesToClose:Math.max(0,round((close-now)/minute,2)),shares,budget,bid:q.bp,ask:q.ap,spreadBps:round(spreadBps(q)),spreadCostAtBudget:round(budget*(q.ap-q.bp)/q.ap,6),
  lookbackMinutes:30,barsAvailable:series.length,latestBarEnd:new Date(last.t+minute).toISOString(),returnPct:round(100*(last.c/first.o-1)),rangeHigh:Math.max(...series.map(b=>b.h)),rangeLow:Math.min(...series.map(b=>b.l)),volume:vol,vwap:round(vwap??NaN),midVsVwapPct:vwap===null?null:round(100*(mid/vwap-1)),spyReturnPct:usableIndex?round(100*(index.at(-1).c/index[0].o-1)):null,spyBarsAvailable:usableIndex?index.length:0,
  oldestFirst:series.map(b=>[new Date(b.t).toISOString(),b.o,b.h,b.l,b.c,b.v,b.vw])};
}
export function fillHoldDeadline(g,order,now=Date.now()){
 // Partial fills may not have filled_at. Use the first observed positive fill,
 // or the terminal observation, not the original entry-window start.
 const filled=Date.parse(order?.filled_at);
 const start=Number.isFinite(filled)&&filled>=g.placed&&filled<=now?filled:(g.firstFillObservedAt??now);
 return {fillAt:start,holdUntil:start+strategy.holdMs};
}
