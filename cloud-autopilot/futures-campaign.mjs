import {futuresReplay,compareFutures} from './futures-replay.mjs';
import {strategies,legacyStrategies,revision2Strategies,strategyRevision,normalizeTickSettings,legacyTickSettings} from './futures-rules.mjs';
export const campaignVersion=1,modelRevision='v75-model1-r'+strategyRevision;
export const campaignActions=['futuresRuns','futuresRunsExport','futuresRunCreate','futuresRunGet','futuresRunQuote','futuresRunSkip','futuresRunDelete'];
const DAY=86400000,MAX_RUNS=50;
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const dateFormat=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'2-digit',hourCycle:'h23'});
const dayStamp=t=>new Date(t).toISOString().slice(0,10);
export function campaignPlan(body,now=Date.now()){
 const {product,endDate,count,capital=500}=body;
 const tickSettings=normalizeTickSettings(body.tickSettings);
 check(Number.isInteger(capital)&&capital>=250&&capital<=100000,'Choose whole-dollar simulated starting equity from $250 to $100,000.');
 check(['MES','MNQ','MYM','M2K'].includes(product),'Unsupported contract.');
 check([5,10,20,30].includes(count),'Select 5, 10, 20 or 30 sessions.');
 const last=typeof endDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(endDate)?Date.parse(endDate+'T00:00:00Z'):NaN;
 check(Number.isFinite(last)&&dayStamp(last)===endDate&&last>=now-366*DAY&&last<now,'Choose an end date within the past year.');
 let dates=[];for(let t=last;dates.length<count;t-=DAY){const d=new Date(t).getUTCDay();if(d!==0&&d!==6)dates.push(dayStamp(t))}
 dates.reverse();
 const split=Math.floor(count*.7);
 const sessions=dates.map((date,i)=>{
  const h=+dateFormat.format(new Date(date+'T12:00:00Z'))===7?13:14;
  const start=date+'T'+h+':30:00.000Z',end=date+'T'+(h+2)+':30:00.000Z';
  check(Date.parse(end)<=now-DAY,'All planned sessions must be at least 24 hours old.');
  return {date,start,end,phase:i<split?'research':'validation',state:'pending'};
 });
 return {product,count,endDate,capital,tickSettings,split,sessions};
}
const key=id=>'futuresRun:'+id;
const indexKey='futuresRunIndex';
export async function loadRun(storage,id){
 check(typeof id==='string'&&/^[0-9a-f-]{36}$/.test(id),'Invalid saved run.');
 const r=await storage.get(key(id));check(r,'Saved run not found.');return r;
}
export async function saveRun(storage,r){await storage.put(key(r.id),r)}
export function nextSession(r){return r.sessions.findIndex(s=>!['done','excluded'].includes(s.state))}
export function runLabel(r){return {id:r.id,product:r.product,count:r.count,endDate:r.endDate,capital:r.capital??500,tickSettings:normalizeTickSettings(r.modelRevision===modelRevision?r.tickSettings:{...legacyTickSettings,...r.tickSettings}),modelRevision:r.modelRevision,created:r.created,completed:r.sessions.filter(s=>s.state==='done').length,excluded:r.sessions.filter(s=>s.state==='excluded').length}}
export async function campaignManage(storage,body){
 if(body.action==='futuresRuns'||body.action==='futuresRunsExport'){
  const ids=await storage.get(indexKey)||[],runs=[],bulk=body.action==='futuresRunsExport';
  // Futures Lab serializes all campaign actions. Export a consistent set of derived
  // reports without changing the studies, reserving data, or reaching any provider.
  for(const id of ids){const r=await storage.get(key(id));if(r)runs.push(bulk?reportRun(r):runLabel(r))}
  if(bulk)return {campaignVersion,exportVersion:1,exportedAt:new Date().toISOString(),studyCount:runs.length,studies:runs};
  return {campaignVersion,maxSavedStudies:MAX_RUNS,runs};
 }
 if(body.action==='futuresRunCreate'){
  const oldIds=await storage.get(indexKey)||[],ids=[];for(const id of oldIds)if(await storage.get(key(id)))ids.push(id);
  check(ids.length<MAX_RUNS,'Saved run limit reached ('+MAX_RUNS+'). Existing runs are retained.');
  const plan=campaignPlan(body),r={...plan,id:crypto.randomUUID(),modelRevision,created:Date.now()};
  // Write index first so a storage failure never silently evicts prior results.
  await storage.put(indexKey,[r.id,...ids]);await saveRun(storage,r);return {campaignVersion,maxSavedStudies:MAX_RUNS,run:reportRun(r)};
 }
 const r=await loadRun(storage,body.runId);
 if(body.action==='futuresRunGet')return {campaignVersion,run:reportRun(r)};
 if(body.action==='futuresRunDelete'){
  check(body.confirm===true,'Explicitly confirm saved study deletion.');
  // Delete data first; stale index references are filtered and pruned on next create.
  await storage.delete(key(r.id));const ids=await storage.get(indexKey)||[];await storage.put(indexKey,ids.filter(id=>id!==r.id));return {campaignVersion,deleted:r.id};
 }
 check(r.modelRevision===modelRevision,'This run uses an earlier strategy revision and is read-only.');
 const i=nextSession(r);check(i>=0,'This run is complete.');
 const s=r.sessions[i];
 if(body.action==='futuresRunSkip'){
  check(body.confirm===true&&body.date===s.date&&['pending','failed','reserved'].includes(s.state),'Explicitly confirm exclusion of the next planned session.');
  // Exclusions are visible; no replacement dates or post-result exclusions.
  s.state='excluded';s.reason='Operator marked unavailable; may have incurred data cost.';await saveRun(storage,r);return {campaignVersion,run:reportRun(r)};
 }
 throw Error('Unknown campaign action.');
}
function metrics(days,id,start){
 let equity=start,peak=start,dd=0,positive=0,negative=0,n=0,wins=0,streak=0,maxStreak=0,fees=0;
 const daily=[],diagnostics={},exitReasons={};let capitalBlockedSessions=0,losses=0,excursionCount=0,mfeSum=0,maeSum=0,maxMfe=0,maxMae=0;
 for(const d of days){
  if(d.state!=='done')continue;
  const x=d.results.find(v=>v.id===id);if(!x)throw Error('Missing portfolio result.');
  dd=Math.max(dd,x.drawdown,peak-x.min);peak=Math.max(peak,x.max);equity=x.end;
  fees+=x.fees;
  if(x.start<251)capitalBlockedSessions++;
  for(const [k,v] of Object.entries(x.diagnostics||{}))if(Number.isFinite(v))diagnostics[k]=(diagnostics[k]||0)+v;
  for(const pnl of x.pnls){n++;if(pnl>0){positive+=pnl;wins++;streak=0}else if(pnl<0){negative-=pnl;losses++;streak++;maxStreak=Math.max(maxStreak,streak)}else streak=0}
  if(x.excursions){
   const e=x.excursions;excursionCount+=e.count;mfeSum+=e.mfeSum;maeSum+=e.maeSum;maxMfe=Math.max(maxMfe,e.maxMfe);maxMae=Math.max(maxMae,e.maxMae);
   for(const [reason,count] of Object.entries(x.exitReasons||{}))exitReasons[reason]=(exitReasons[reason]||0)+count;
  }
  daily.push({date:d.date,phase:d.phase,pnl:x.pnl,end:equity,drawdown:x.drawdown,trades:x.pnls.length,capitalBlocked:x.start<251});
 }
 return {start,end:equity,netPnl:equity-start,returnPct:start>0?100*(equity-start)/start:null,maxDrawdown:dd,trades:n,winRate:n?wins/n:null,profitFactor:negative?positive/negative:null,noLosses:negative===0&&positive>0,expectancy:n?(positive-negative)/n:null,maxConsecutiveLosses:maxStreak,fees,daily,diagnostics,averageWin:wins?positive/wins:null,averageLoss:losses?-negative/losses:null,exitReasons:excursionCount?exitReasons:null,excursions:excursionCount?{count:excursionCount,averageMfe:mfeSum/excursionCount,averageMae:maeSum/excursionCount,maxMfe,maxMae}:null,capitalBlockedSessions,capitalBlockedAtEnd:equity<251};
}
export function reportRun(r){
 const list=r.modelRevision==='v75-model1-r1'?legacyStrategies:r.modelRevision==='v75-model1-r2'?revision2Strategies:['v75-model1-r3','v75-model1-r4',modelRevision].includes(r.modelRevision)?strategies:null;
 check(list,'Unknown saved strategy revision.');
 const portfolios=list.map(meta=>{
  const research=metrics(r.sessions.filter(s=>s.phase==='research'),meta.id,r.capital??500);
  const validation=metrics(r.sessions.filter(s=>s.phase==='validation'),meta.id,research.end);
  return {id:meta.id,name:meta.id==='adaptive'?'SMA + ATR stops':meta.name,overall:metrics(r.sessions,meta.id,r.capital??500),research,validation};
 });
 const {sessions,...rest}=r;
 return {...rest,capital:r.capital??500,tickSettings:normalizeTickSettings(r.modelRevision===modelRevision?r.tickSettings:{...legacyTickSettings,...r.tickSettings}),editable:r.modelRevision===modelRevision,sessions:sessions.map(({results,...s})=>s),portfolios,next:nextSession(r)};
}
export function completeSession(r,i,input,estimate,missingEdges){
 check(r.modelRevision===modelRevision&&i===nextSession(r)&&r.sessions[i].state==='reserved','Saved run/session changed.');
 // Validate the same input even when all portfolios have exhausted their balances.
 const baseline=compareFutures(input,r.capital??500,r.tickSettings);
 const prior=reportRun(r);
 const results=strategies.map(meta=>{
  const capital=prior.portfolios.find(x=>x.id===meta.id).overall.end;
  const x=capital===(r.capital??500)?baseline.portfolios.find(x=>x.id===meta.id):capital>0?futuresReplay(input,{strategyId:meta.id,capital,tickSettings:r.tickSettings}):null;
  const trades=x?.trades??[],exitReasons={};
  for(const t of trades)exitReasons[t.reason]=(exitReasons[t.reason]||0)+1;
  const excursions={count:trades.length,mfeSum:trades.reduce((n,t)=>n+t.maxFavorableDollars,0),maeSum:trades.reduce((n,t)=>n+t.maxAdverseDollars,0),maxMfe:Math.max(0,...trades.map(t=>t.maxFavorableDollars)),maxMae:Math.max(0,...trades.map(t=>t.maxAdverseDollars))};
  return {exitReasons,excursions,id:meta.id,start:capital,end:x?.endingEquity??capital,pnl:x?.netPnl??0,min:x?.minEquity??capital,max:x?.maxEquity??capital,drawdown:x?.maxDrawdown??0,fees:x?.fees??0,pnls:x?.trades.map(t=>t.pnl)??[],diagnostics:x?.diagnostics??{}};
 });
 Object.assign(r.sessions[i],{state:'done',results,estimate,missingEdges,syntheticMinutes:baseline.portfolios[0].syntheticMinutes,instrumentId:baseline.portfolios[0].instrumentId});
 delete r.sessions[i].reason;
 return r;
}
