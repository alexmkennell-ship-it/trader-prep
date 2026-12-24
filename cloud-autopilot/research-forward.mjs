// V77.5: a cache-only, prospectively frozen replication evaluator.
// No provider/broker/AI calls, no mutable candidate selection, no interim P&L.
// Each tick does at most one day's collection OR one candidate/day benchmark.
import {regularDates} from './research-calendar.mjs';
import {cacheControl,readCache,fingerprint} from './futures-cache.mjs';
import {execute,signalStream,replayStream,newBenchmark,benchmarkSession,scoreBenchmark} from './futures-director-v2.mjs';
import {evaluation,describe,drawdownReview,seedFrom} from './director-v2-stats.mjs';
import {addResult} from './futures-discovery.mjs';
import {normalizeHypothesis,hypothesisId,tradingRisk,atr} from './director-v2-rules.mjs';
import {ledgerIndex,registerEvaluation,evaluationUsed} from './research-ledger.mjs';

export const forwardActions=['futuresResearchForwardStatus','futuresResearchForwardActivate','futuresResearchForwardCancel','futuresResearchForwardAudit'];
const source='futuresDirector:v2',prefix='futuresResearchPlan:v1:',runPrefix='futuresResearchForward:v1:',DAY=86400000;
const requireThat=(ok,msg)=>{if(!ok)throw Error(msg)};
const format=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'2-digit',hourCycle:'h23'});
export const protocol=Object.freeze({version:1,replay:'directorV2-77.2',minimumAgeHours:24,graceDays:7,minComplete:40,minEachHalf:20,minTrades:20,t:2.5,alpha:.05,paths:evaluation.benchmarkPaths,minPF:evaluation.minPF,diagnostics:['fixed bracket','08:30–09:00','09:00–09:30','09:30–10:00','10:00–10:30','volume surge','stronger trigger','lower relative ATR']});
export function openingSpec(product,date){
 const offset=12-Number(format.format(new Date(date+'T12:00:00Z'))),midnight=Date.parse(date+'T00:00:00Z');
 return {product,start:new Date(midnight+(510+60*offset)*60000).toISOString(),end:new Date(midnight+(630+60*offset)*60000).toISOString()};
}
export function validInput(row,spec){
 const b=row?.input?.bars,t=Date.parse(spec.start);
 return row?.input?.source==='databento'&&row.input.product===spec.product&&row.input.missingEdges===0&&b?.length===120&&b.every((x,i)=>!x.synthetic&&Date.parse(x.time)===t+i*60000&&[x.open,x.high,x.low,x.close,x.volume].every(Number.isFinite)&&x.volume>=0&&x.high>=Math.max(x.open,x.close,x.low)&&x.low<=Math.min(x.open,x.close)&&x.instrumentId===b[0].instrumentId);
}
const planKey=(id,product)=>prefix+id+':'+product;
const jobKey=(id,product)=>runPrefix+id+':'+product;
const rowKey=(key,i)=>key+':day:'+i;
const benchKey=(key,k)=>key+':benchmark:'+k;
const terminal=new Set(['completed','blocked','cancelled']);
const empty=()=>({sessions:0,trades:0,wins:0,gains:0,losses:0,pnl:0,squares:0,fees:0,peak:0,drawdown:0,maxDailyDrawdown:0,overshoots:0,longs:0,shorts:0,riskRejected:0});
const summary=r=>({...Object.fromEntries(['pnl','trades','wins','gains','losses','fees','drawdown','overshoot','longs','shorts','riskRejected'].map(k=>[k,r[k]])),tradeAudit:r.tradeAudit});
const simple=r=>({pnl:r.netPnl,trades:r.trades.length,overshoot:r.netPnl < -tradingRisk.maxDailyLoss||r.minEquity<tradingRisk.capital-tradingRisk.maxDailyLoss,tradeAudit:r.trades.map(t=>({side:t.side,entryTime:t.entryTime,exitBar:t.exitBar,entryPrice:t.entryPrice,exitPrice:t.exitPrice,stopTicks:t.stopTicks,targetTicks:t.targetTicks,pnl:t.pnl,fees:t.fees,reason:t.reason,mae:t.maxAdverseDollars,mfe:t.maxFavorableDollars}))});
const compact=m=>{const x=describe(m);return {sessions:x.sessions,trades:x.trades,pnl:x.pnl,winRate:x.winRate,profitFactor:x.profitFactor,t:x.t,drawdown:x.drawdown,overshoots:x.overshoots,riskRejected:x.riskRejected}};
const publicJob=(j,p,now)=>j?{status:j.status,activatedAt:j.activatedAt,deadline:j.deadline,complete:j.complete.length,completeDates:j.complete.map(i=>p.dates[i]),awaitingCache:j.status==='collecting'?p.dates.filter((d,i)=>!j.complete.includes(i)&&now>=Date.parse(openingSpec(p.product,d).end)+DAY):[],missing:j.missing??[],benchmarkDone:j.bi??0,benchmarkTotal:j.complete.length*j.count,protocol:j.protocol,reason:j.reason??null,results:j.status==='completed'?j.results:null}:null;
function validatePlan(p,product,id){
 requireThat(p?.version===1&&p.product===product&&p.sourceCampaign===id&&p.status==='registered-not-running'&&p.replayRevision===protocol.replay&&p.maxAiCents===0&&p.maxNewDataCents===0,'Unsupported frozen plan.');
 requireThat(p.dates?.length===60&&p.dates.every((d,i)=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&d>p.after&&(!i||d>p.dates[i-1])&&new Date(d+'T12:00:00Z').getUTCDay()%6!==0),'Invalid frozen dates.');
 if(p.calendar){const expected=regularDates(p.after);requireThat(JSON.stringify(expected.dates)===JSON.stringify(p.dates)&&JSON.stringify(expected.calendar)===JSON.stringify(p.calendar),'Invalid frozen calendar.')}
 requireThat(p.window?.start==='08:30'&&p.window.end==='10:30'&&p.window.zone==='America/Chicago'&&p.costs?.commissionPerSide===1&&p.costs.baseSlipTicks===1&&p.costs.stressSlipTicks===2,'Unsupported frozen costs/window.');
 requireThat(p.risk?.contracts===tradingRisk.contracts&&p.risk.capital===tradingRisk.capital&&p.risk.maxTradeRisk===tradingRisk.maxTradeRisk[product]&&p.risk.maxDailyLoss===tradingRisk.maxDailyLoss&&p.risk.maxTrades===tradingRisk.maxTrades,'Unsupported frozen risk.');
 requireThat(p.hypotheses?.length>=1&&p.hypotheses.length<=3&&new Set(p.hypotheses.map(h=>h.id)).size===p.hypotheses.length&&p.hypotheses.every(h=>hypothesisId(normalizeHypothesis(h.configuration))===h.id),'Unsupported frozen configurations.');
}
export async function forwardCommand(storage,body,now=Date.now()){
 const {product,id}=body;requireThat(['MES','MNQ'].includes(product),'Choose MES or MNQ.');
 const campaign=await storage.get(source);requireThat(campaign?.id===id&&campaign.status==='completed','Choose the completed source campaign.');
 const p=await storage.get(planKey(id,product)),key=jobKey(id,product),j=await storage.get(key);
 if(!p){requireThat(body.action===forwardActions[0],'Register a fixed plan first.');return {researchForwardVersion:1,eligible:false,run:null}}
 validatePlan(p,product,id);
 if(body.action===forwardActions[3]){
  requireThat(j?.status==='completed','Forward trade journal is available only after the full evaluation completes.');
  requireThat(j.planHash===await fingerprint(p)&&Number.isInteger(body.offset)&&body.offset>=0&&body.offset<=60&&body.offset%10===0,'Invalid audit page or frozen plan.');
  const rows=[];for(let i=body.offset;i<Math.min(60,body.offset+10);i++){
   if(!j.complete.includes(i))continue;const r=await storage.get(rowKey(key,i));requireThat(r?.index===i&&r.date===p.dates[i]&&r.candidates?.length===p.hypotheses.length,'Missing saved forward journal.');
   const candidates=r.candidates.map((c,k)=>{const scenarios=[{label:'base',...c.base},{label:'stress',...c.stress},...c.diagnostics.map((d,n)=>({label:protocol.diagnostics[n],...d}))];
    for(const d of scenarios)requireThat(Array.isArray(d.tradeAudit)&&d.tradeAudit.length===d.trades&&Math.abs(d.tradeAudit.reduce((n,t)=>n+t.pnl,0)-d.pnl)<1e-6,'Forward trade journal does not reconcile.');
    return {id:p.hypotheses[k].id,scenarios:scenarios.map(({label,pnl,trades,tradeAudit})=>({label,pnl,trades,tradeAudit}))};});
   rows.push({index:i,date:r.date,candidates});
  }
  return {researchForwardAuditVersion:1,id,product,offset:body.offset,nextOffset:body.offset+10<60?body.offset+10:null,rows};
 }
 const before=now<Date.parse(openingSpec(product,p.dates[0]).start);
 if(body.action===forwardActions[0])return {researchForwardVersion:1,eligible:!j&&before,run:publicJob(j,p,now),reason:!j&&!before?'Registration passed its first session before activation; it cannot be retroactively tested.':null};
 if(body.action===forwardActions[2]){requireThat(body.confirm===true&&body.researchForwardVersion===1&&j&&!terminal.has(j.status),'Explicitly confirm cancellation of an active test.');j.status='cancelled';j.reason='Cancelled by operator; dates and collected evidence remain reserved.';await storage.put(key,j);return {researchForwardVersion:1,eligible:false,run:publicJob(j,p,now)}}
 requireThat(body.action===forwardActions[1]&&body.confirm===true&&body.researchForwardVersion===1,'Explicitly confirm activation.');
 requireThat(!j&&before,'Activate once, before the first frozen session opens.');
 const index=await ledgerIndex(storage);
 requireThat(!evaluationUsed(index,product,p.dates[0],p.dates.at(-1)),'These dates intersect an existing evaluation.');
 const active={status:'collecting',activatedAt:new Date(now).toISOString(),deadline:new Date(Date.parse(openingSpec(product,p.dates.at(-1)).end)+DAY*(1+protocol.graceDays)).toISOString(),planHash:await fingerprint(p),protocolHash:await fingerprint(protocol),protocol,complete:[],count:p.hypotheses.length};
 // Register dates before reading any bars. This does not touch the source campaign.
 const puts=registerEvaluation(index,{campaign:'forward:'+id,version:'77.5',product,id:p.hypotheses.map(h=>h.id).join('|'),from:p.dates[0],to:p.dates.at(-1)});
 await storage.put({...puts,[key]:active});
 return {researchForwardVersion:1,eligible:false,run:publicJob(active,p,now)};
}
// Exploratory controls are fixed in the protocol, reported only after completion,
// and NEVER qualify for promotion. Each is an independent full session replay.
export function diagnosticControls(input,h,ceiling){
 const bracket={...h,exit:'bracket'},stream=signalStream(input,bracket);
 const result=[simple(replayStream(input,bracket,stream,ceiling))];
 // Buckets refer to the actual next-bar entry time, not the signal time.
 for(let n=0;n<4;n++)result.push(simple(replayStream(input,bracket,stream.filter(x=>Math.floor((Math.abs(x)+1)/30)===n),ceiling)));
 const surge={...bracket,volume:'surge'},strong={...bracket,threshold:Math.min(1,bracket.threshold===.1?.25:bracket.threshold===.25?.5:1)};
 result.push(simple(replayStream(input,surge,signalStream(input,surge),ceiling)),simple(replayStream(input,strong,signalStream(input,strong),ceiling)));
 // Compare current closed ATR to the previous 14 observed ATRs; require a
 // complete lookback and <= its mean. No future volatility or bar is used.
 const bars=input.bars.map(b=>({...b,high:b.high*4,low:b.low*4,close:b.close*4}));
 const atrs=bars.map((_,i)=>atr(bars,i));
 result.push(simple(replayStream(input,bracket,stream.filter(x=>{const i=Math.abs(x),ref=atrs.slice(i-14,i);return i>=28&&ref.length===14&&ref.every(a=>a!==null)&&atrs[i]<=ref.reduce((s,a)=>s+a,0)/14}),ceiling)));
 return result;
}
function collect(input,p){
 return p.hypotheses.map(({configuration:h})=>({base:summary(execute(input,h,{ceiling:p.risk.maxTradeRisk})),stress:summary(execute(input,h,{ceiling:p.risk.maxTradeRisk,stress:true})),stream:signalStream(input,h),diagnostics:diagnosticControls(input,h,p.risk.maxTradeRisk)}));
}
export function assess(rows,p,k,b){
 const base=empty(),stress=empty(),halves=[empty(),empty()],stressHalves=[empty(),empty()],diagnostics=protocol.diagnostics.map(label=>({label,pnl:0,trades:0,overshoots:0})),series=[];
 for(const row of rows){
  const c=row.candidates[k],half=Number(row.index>=30);addResult(base,c.base);addResult(stress,c.stress);addResult(halves[half],c.base);addResult(stressHalves[half],c.stress);series.push(c.base.pnl);
  c.diagnostics.forEach((d,i)=>{diagnostics[i].pnl+=d.pnl;diagnostics[i].trades+=d.trades;diagnostics[i].overshoots+=Number(d.overshoot)});
 }
 const x=describe(base),drawdown=series.length?drawdownReview(series,seedFrom(p.sourceCampaign+':'+p.product+':'+k)):null,thin=[],fail=[];
 if(rows.length<60)thin.push('one or more planned dates unavailable; cache coverage may be selective');
 if(rows.length<protocol.minComplete||halves.some(m=>m.sessions<protocol.minEachHalf))thin.push('insufficient complete dates in one or both fixed halves');
 if(x.trades<protocol.minTrades)thin.push('insufficient trades');
 if(!series.length||!b?.direction)thin.push('benchmark unavailable');
 if(!(x.t>=protocol.t))thin.push('weak session-level evidence');
 if(!(b?.p<=protocol.alpha/p.hypotheses.length))thin.push('random-entry benchmark did not pass multiplicity-adjusted threshold');
 if(!(b?.direction?.t>=protocol.t))thin.push('no clear edge beyond direction');
 if(!(base.pnl>0&&stress.pnl>0&&halves.every(m=>m.pnl>0)&&stressHalves.every(m=>m.pnl>0)))fail.push('base and stressed net must be positive in both halves');
 if(!(x.losses===0?x.gains>0:x.profitFactor>=protocol.minPF))fail.push('profit factor');
 if(base.overshoots||stress.overshoots)fail.push('daily risk overshoot');
 if(drawdown?.clustered||drawdown&&!drawdown.capital.fits)fail.push('drawdown/capital stress');
 // Missing dates or too few trades are inconclusive, never a validation pass.
 return {id:p.hypotheses[k].id,outcome:rows.length<60||halves.some(m=>m.sessions<protocol.minEachHalf)||x.trades<protocol.minTrades?'inconclusive':fail.length?'rejected':thin.length?'inconclusive':'prospective-evidence',reasons:[...fail,...thin],base:compact(base),stress:compact(stress),halves:halves.map(compact),stressHalves:stressHalves.map(compact),benchmark:b?{p:b.p,threshold:protocol.alpha/p.hypotheses.length,mean:b.mean,direction:b.direction}:null,drawdown,diagnostics};
}
async function rowsFor(storage,key,j){
 const rows=[];for(const i of j.complete){const row=await storage.get(rowKey(key,i));requireThat(row?.index===i&&row.candidates?.length===j.count,'Missing saved session evidence.');rows.push(row)}
 return rows.sort((a,b)=>a.index-b.index);
}
async function tickProduct(storage,p,key,j,now){
 validatePlan(p,p.product,p.sourceCampaign);
 requireThat(j.planHash===await fingerprint(p)&&j.protocolHash===await fingerprint(protocol),'Frozen plan or evaluation protocol changed.');
 const control=await cacheControl(storage);
 if(j.status==='collecting'){
  // Retry missing dates until the fixed deadline. Missing windows are never
  // backfilled after the cutoff or replaced with different days.
  for(let i=0;i<p.dates.length;i++){
   if(j.complete.includes(i))continue;
   const spec=openingSpec(p.product,p.dates[i]);
   if(now<Date.parse(spec.end)+DAY||now>=Date.parse(j.deadline))continue;
   const row=await readCache(storage,control,spec);if(!validInput(row,spec))continue;
   const saved={index:i,date:p.dates[i],dataId:row.dataId,candidates:collect(row.input,p)};
   j.complete.push(i);j.complete.sort((a,b)=>a-b);
   await storage.put({[rowKey(key,i)]:saved,[key]:j});return;
  }
  if(now<Date.parse(j.deadline)&&j.complete.length<60)return;
  const rows=await rowsFor(storage,key,j);
  j.missing=p.dates.filter((_,i)=>!j.complete.includes(i));
  j.status='benchmarking';j.bi=0;
  await storage.put({[key]:j,...Object.fromEntries(p.hypotheses.map((_,k)=>[benchKey(key,k),{...newBenchmark(),streams:rows.map(r=>r.candidates[k].stream)}]))});return;
 }
 if(j.status==='benchmarking'){
  const n=j.complete.length;
  if(j.bi<n*j.count){
   const k=Math.floor(j.bi/n),i=j.complete[j.bi%n],saved=await storage.get(rowKey(key,i)),spec=openingSpec(p.product,p.dates[i]),row=await readCache(storage,control,spec);
   requireThat(validInput(row,spec)&&row.dataId===saved?.dataId,'Cached snapshot unavailable or changed during benchmark. No result can be issued.');
   const b=await storage.get(benchKey(key,k));requireThat(b?.streams?.length===n&&b.days.length===j.bi%n,'Missing saved session benchmark.');
   benchmarkSession(b,row.input,p.hypotheses[k].configuration,p.risk.maxTradeRisk,p.sourceCampaign+':forward:'+p.product+':'+k);
   j.bi++;await storage.put({[key]:j,[benchKey(key,k)]:b});return;
  }
  const rows=await rowsFor(storage,key,j);
  const results=[],puts={};
  for(let k=0;k<j.count;k++){const b=await storage.get(benchKey(key,k));requireThat(b?.days?.length===n,'Missing saved session benchmark.');if(n)scoreBenchmark(b);results.push(assess(rows,p,k,n?b:null));puts[benchKey(key,k)]=b}
  j.results=results;j.status='completed';await storage.put({...puts,[key]:j});
 }
}
export async function forwardTick(storage,now=Date.now()){
 const c=await storage.get(source);if(c?.status!=='completed')return;
 for(const product of ['MES','MNQ']){
  const key=jobKey(c.id,product),j=await storage.get(key);if(!j||terminal.has(j.status))continue;
  try{const p=await storage.get(planKey(c.id,product));requireThat(p,'Frozen plan missing.');await tickProduct(storage,p,key,j,now)}
  catch(e){ // A corrupted snapshot fails closed; transient storage errors retry.
   // Re-read persisted state, not a possibly partially mutated in-memory job.
   const old=await storage.get(key);
   if(/Frozen|Unsupported|Invalid frozen|Missing saved session|Stored historical session|Cached snapshot/.test(e.message)){
    old.status='blocked';old.reason=e.message;await storage.put(key,old);
   }else throw e;
  }
 }
}

// Read-only acquisition context. The evaluator protocol, plan and evidence are unchanged.
export async function collectionContext(storage,id,product){
 const c=await storage.get(source);
 if(c?.id!==id||c.status!=='completed'||!['MES','MNQ'].includes(product))return null;
 const p=await storage.get(planKey(id,product)),j=await storage.get(jobKey(id,product));
 if(!p||!j)return null;
 validatePlan(p,product,id);
 requireThat(j.planHash===await fingerprint(p)&&j.protocolHash===await fingerprint(protocol),'Frozen plan or protocol changed.');
 return {p,j};
}
export async function forwardBlocksPurge(storage){
 const c=await storage.get(source);if(!c?.id)return false;
 for(const product of ['MES','MNQ']){
  const j=await storage.get(jobKey(c.id,product));
  if(j&&['collecting','benchmarking'].includes(j.status))return true;
 }
 return false;
}
