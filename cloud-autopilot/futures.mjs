import {campaignActions as mesCampaignActions,campaignAdvance,campaignStatus,campaignStop,campaignSession,campaignTick} from './mes-ai-campaign.mjs';
import {scoreTick,scoreStatus,scoreStop} from './mes-ai-score.mjs';
import {lunaTick,lunaStatus,lunaStop} from './mes-ai-luna.mjs';
import {comparisonTick,comparisonStatus,comparisonStop} from './mes-ai-comparison.mjs';
import {collectionActions,collectionCommand,collectionTick} from './research-collection.mjs';
import {forwardActions,forwardCommand,forwardTick,forwardBlocksPurge} from './research-forward.mjs';
import {researchPlan,researchPlanActions} from './research-plan.mjs';
import {researchAudit,researchAuditAction} from './research-audit.mjs';
import {directorActions as directorV2Actions,directorCommand as directorV2Command,directorTick as directorV2Tick,directorBlocksPurge as directorV2BlocksPurge} from './futures-director-v2.mjs';
import {directorActions,directorCommand,directorTick,directorBlocksPurge} from './futures-director.mjs';
// Historical-data only. No brokerage API, trading credentials, broker access or automatic retries of failed downloads.
import {compareFutures} from './futures-replay.mjs';
import {strategyRevision,normalizeTickSettings,defaultTickSettings} from './futures-rules.mjs';
import {campaignVersion,studyCounts,campaignActions,campaignManage,loadRun,runUpdate,nextSession,reportRun,completeSession,modelRevision,forwardStudyVersion,isForwardOpen} from './futures-campaign.mjs';
import {cacheControl,cacheInfo,configureCache,readCache,storeCache,fingerprint} from './futures-cache.mjs';
import {discoveryActions,discoveryCommand,discoveryTick,discoveryBlocksPurge} from './futures-discovery.mjs';
const products=['MES','MNQ','MYM','M2K'],minute=60000;
export const limits=Object.freeze({maxEstimatedPerRun:.10,maxEstimatedPerDay:1,maxDownloadsPerDay:1000,maxStudySessions:studyCounts.at(-1),maxBatchSessions:30,maxMinutes:360,quoteLifetimeMs:120000});
class LabError extends Error {}
function tickConfig(value){try{return normalizeTickSettings(value)}catch(e){throw new LabError(e.message)}}
const need=(condition,message)=>{if(!condition)throw new LabError(message)};
const snapshot=(run,index)=>({runId:run.id,index,date:run.sessions[index].date,state:run.sessions[index].state});
const samePlan=(a,b)=>!isForwardOpen(a)&&!isForwardOpen(b)&&a.id!==b.id&&a.modelRevision===modelRevision&&b.modelRevision===modelRevision&&a.product===b.product&&a.capital===b.capital&&a.sessions.length===b.sessions.length&&a.sessions.every((x,i)=>['date','start','end','phase','state'].every(k=>x[k]===b.sessions[i][k]));
async function pairedRun(storage,primary,id){
 if(id===undefined||id===null||id==='')return null;
 let paired;try{paired=await loadRun(storage,id)}catch(e){throw new LabError(e.message)}
 need(samePlan(primary,paired),'Paired studies must have identical contract, capital, dates, progress and current revision. Create two matching plans before downloads.');
 need(JSON.stringify(tickConfig(primary.tickSettings))!==JSON.stringify(tickConfig(paired.tickSettings)),'Paired studies must use different settings.');
 return paired;
}
async function savePair(storage,run,pair,index,extra={}){
 // Persist both study rows and any budget reservation atomically.
 await storage.put({...runUpdate(run,index),...(pair?runUpdate(pair,index):{}),...extra});
}
const day=()=>new Date(Date.now()).toISOString().slice(0,10);
const queryTime=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s?Date.parse(s):NaN;
// Conservative regular-window validation: avoid weekend, daily halt and overnight
// illiquidity. Not a holiday calendar; extraordinary closures can still reject data.
const central=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function regularWindow(from,to){
 for(let t=from;t<to;t+=600000){const p=Object.fromEntries(central.formatToParts(t).map(x=>[x.type,x.value])),m=+p.hour*60+ +p.minute;
  if(!['Mon','Tue','Wed','Thu','Fri'].includes(p.weekday)||m<510||m>=900)return false;
 }
 return true;
}
export function requestSpec(body,now=Date.now()){
 const {product,start,end}=body,from=queryTime(start),to=queryTime(end);
 need(products.includes(product),'Select a supported micro futures contract.');
 need(Number.isFinite(from)&&Number.isFinite(to)&&from%600000===0&&to%600000===0&&to-from>=30*minute&&to-from<=limits.maxMinutes*minute&&to<=now-24*60*minute,'Choose a completed 30–360 minute UTC window on 10-minute boundaries, at least 24 hours old.');
 need(regularWindow(from,to),'For this lab, choose a weekday 8:30 AM–3:00 PM Central window to avoid routine closed periods. Holiday closures may still affect data.');
 return {product,start,end};
}
function params(s){return {dataset:'GLBX.MDP3',schema:'ohlcv-1m',symbols:s.product+'.v.0',stype_in:'continuous',stype_out:'instrument_id',start:s.start,end:s.end}}
async function provider(env,method,s,extra={},post=false){
 const key=env.DATABENTO_API_KEY;
 need(typeof key==='string'&&key.length>=20,'Databento key is not configured on the Worker.');
 const p=params(s);if(method==='metadata.get_cost')delete p.stype_out;
 const form=new URLSearchParams({...p,...extra});
 const url='https://hist.databento.com/v0/'+method+(post?'':'?'+form);
 let r;
 try{r=await fetch(url,{method:post?'POST':'GET',redirect:'manual',cache:'no-store',headers:{Authorization:'Basic '+btoa(key+':'),...(post?{'Content-Type':'application/x-www-form-urlencoded'}:{})},body:post?form:undefined,signal:AbortSignal.timeout(18000)})}catch(e){
  const kind=e?.name==='TimeoutError'||e?.name==='AbortError'?'timeout':e?.name==='TypeError'?'request rejected':'network error';
  throw new LabError('Databento connection unavailable ('+kind+'). Check the provider before retrying.');
 }
 need(!(r.status>=300&&r.status<400),'Databento returned a redirect. Request blocked to protect credentials.');
 need(r.ok,'Databento returned HTTP '+r.status+'. Check data availability, entitlements and billing.');
 need(!r.headers.get('x-warning'),'Databento returned a data warning. Review the selected window.');
 const reader=r.body?.getReader();need(reader,'Empty provider response.');
 let bytes=0,out='';const decoder=new TextDecoder('utf-8',{fatal:true});
 try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;need(bytes<=512000,'Historical response exceeds the lab size limit.');out+=decoder.decode(value,{stream:true})}out+=decoder.decode()}finally{try{await reader.cancel()}catch{}}
 return out;
}
async function estimate(env,s){
 const text=await provider(env,'metadata.get_cost',s,{limit:String(limits.maxMinutes+1)});
 let value;try{value=JSON.parse(text)}catch{}
 need(typeof value==='number'&&Number.isFinite(value)&&value>=0,'Databento cost estimate unavailable.');
 return value;
}
const decimal=v=>(typeof v==='number'||typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v))?Number(v):NaN;
export function decodeBars(text,s){
 const lines=text.trim().split(/\r?\n/).filter(Boolean);need(lines.length>=17&&lines.length<=limits.maxMinutes,'Not enough bars or unexpected provider row count.');
 const from=Date.parse(s.start),to=Date.parse(s.end),bars=[];let previous=null,id=null,gaps=0;
 for(const line of lines){
  let r;try{r=JSON.parse(line)}catch{throw new LabError('Invalid Databento JSON record.')}
  const raw=r?.hd?.ts_event,stamp=typeof raw==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00(?:\.0{1,9})?Z$/.test(raw)?Date.parse(raw):NaN;
  const instrumentId=r?.hd?.instrument_id;
  need(Number.isInteger(instrumentId)&&instrumentId>0&&r.hd.rtype===33&&Number.isFinite(stamp)&&stamp>=from&&stamp<to&&stamp%minute===0,'Unexpected Databento minute record.');
  if(id===null)id=instrumentId;need(id===instrumentId,'Contract roll detected. Select a shorter single-contract window.');
  if(previous){
   const n=(stamp-Date.parse(previous.time))/minute-1;
   need(Number.isInteger(n)&&n>=0&&n<=3,'Missing or unordered data; choose a smaller uninterrupted window.');
   for(let j=1;j<=n;j++){const p=previous.close;bars.push({time:new Date(Date.parse(previous.time)+j*minute).toISOString(),instrumentId,open:p,high:p,low:p,close:p,volume:0,synthetic:true});gaps++}
  }
  const b={time:new Date(stamp).toISOString(),instrumentId,open:decimal(r.open),high:decimal(r.high),low:decimal(r.low),close:decimal(r.close),volume:decimal(r.volume)};
  bars.push(b);previous=b;
 }
 need(gaps/bars.length<=.05,'Too many missing minutes for a reliable replay.');
 const missingEdges=(Date.parse(bars[0].time)-from+to-minute-Date.parse(bars.at(-1).time))/minute;
 need(missingEdges<=3,'Historical window is incomplete at its boundaries.');
 return {source:'databento',product:s.product,bars,missingEdges};
}
export const futuresObjectName='futures-lab-v1';
export const studyActions=['futuresStudyStatus','futuresStudyAuthorize','futuresStudyPause','futuresStudyResume'];
const activeKey='futuresStudyActive';
const jobKey=id=>'futuresStudy:'+id;
const stopKey=id=>'futuresStudyStop:'+id;
const maxStudyCents=10000;
const studyId=id=>typeof id==='string'&&/^[0-9a-f-]{36}$/.test(id);
const progress=run=>({
 completed:run.sessions.filter(s=>s.state==='done').length,
 excluded:run.sessions.filter(s=>s.state==='excluded').length,
 count:run.count,nextDate:run.sessions[nextSession(run)]?.date??null
});
const untilTomorrow=()=>Date.parse(day()+'T00:00:00Z')+86400000+1000;
const moreThan=(a,b)=>a-b>1e-12; // Provider quotes are decimal dollars.
async function studyStatus(storage,id){
 const activeRunId=(await storage.get(activeKey))??null;
 const job=await storage.get(jobKey(id));
 const stopping=activeRunId===id&&await storage.get(stopKey(id));
 return {studyAutomationVersion:1,activeRunId,job:stopping&&job?{...job,status:'stopping'}:job??null};
}
async function saveJob(storage,job){
 const active=['running','waiting'].includes(job.status);
 await storage.put({[jobKey(job.runId)]:job,[activeKey]:active?job.runId:null});
}
async function scheduleJob(storage,job,time){
 // Set the alarm first so a crash cannot strand a newly activated authorization.
 await storage.setAlarm(time);
 job.nextAt=time;
 await saveJob(storage,job);
}
async function manageStudy(storage,body,activeId){
 const id=body.runId,key=jobKey(id);
 let job=await storage.get(key);
 if(body.action==='futuresStudyPause'){
  need(activeId===id&&job,'This study is not running.');
  job.status='paused';job.message='Paused by operator.';job.nextAt=null;
  await saveJob(storage,job);
  await storage.deleteAlarm();
  return studyStatus(storage,id);
 }
 need(body.strategyRevision===strategyRevision&&body.confirm===true,'Explicitly confirm the current historical study.');
 need(!activeId,'Pause the active historical study first.');
 let run;try{run=await loadRun(storage,id)}catch(e){throw new LabError(e.message)}
 const i=nextSession(run);
 need(!isForwardOpen(run)&&run.modelRevision===modelRevision&&i>=0,'Choose an unfinished current historical study.');
 need(run.sessions[i].state==='pending','Resolve the failed or reserved session before continuing.');
 const resuming=body.action==='futuresStudyResume';
 if(resuming)need(job?.status==='paused'&&job.strategyRevision===strategyRevision,'Authorize this study before continuing.');
 const pair=await pairedRun(storage,run,resuming?job.pairedRunId:body.pairedRunId);
 if(!resuming){
  need(Number.isInteger(body.maxCents)&&body.maxCents>=0&&body.maxCents<=maxStudyCents,'Enter a study budget from $0 to $100 in whole cents.');
  need(!moreThan(job?.reserved??0,body.maxCents/100),'The allowance cannot be lower than estimates already reserved.');
  job={runId:id,pairedRunId:pair?.id??null,strategyRevision,maxCents:body.maxCents,reserved:job?.reserved??0};
 }
 Object.assign(job,progress(run),{status:'running',message:null});
 await storage.delete(stopKey(id));
 await scheduleJob(storage,job,Date.now()+1000);
 return studyStatus(storage,id);
}
export async function futuresLab(obj,body,alarm=false){
 const storage=obj.ctx.storage;
 if(body.action===mesCampaignActions[0])return campaignStatus(storage);
 if(body.action===mesCampaignActions[2])return campaignSession(storage,body.index);
 if(body.action==='futuresAIComparisonStatus')return comparisonStatus(storage);
 if(body.action==='futuresMESScoreRepeatStatus')return scoreStatus(storage,true);
 if(body.action==='futuresMESScoreStatus')return scoreStatus(storage);
 if(body.action==='futuresMESLunaStatus')return lunaStatus(storage);
 if(studyActions.includes(body.action)&&!studyId(body.runId))return {error:'Invalid saved run.'};
 if(body.action===collectionActions[0]){try{return await collectionCommand(storage,body)}catch(e){return {error:e.message}}}
 if(body.action==='futuresStudyStatus')return studyStatus(storage,body.runId);
 if([forwardActions[0],forwardActions[3]].includes(body.action)){try{return await forwardCommand(storage,body)}catch(e){return {error:e.message}}}
 if(body.action===researchPlanActions[0]){try{return await researchPlan(storage,body)}catch(e){return {error:e.message}}}
 if(body.action===researchAuditAction){try{return await researchAudit(storage,body)}catch(e){return {error:e.message}}}
 if(body.action==='futuresDirectorV2Status')return directorV2Command(storage,body);
 if(body.action==='futuresDirectorStatus')return directorCommand(storage,body);
 if(body.action==='futuresDiscoveryStatus')return discoveryCommand(storage,body);
 if(obj.futuresBusy){
  if(alarm){await storage.setAlarm(Date.now()+5000);return}
  if(body.action==='futuresStudyPause'&&await storage.get(activeKey)===body.runId){
   await storage.put(stopKey(body.runId),true);
   return studyStatus(storage,body.runId);
  }
  return {error:'Futures Lab busy. Wait for the current request to finish.'};
 }
 obj.futuresBusy=true;
 let job=null;
 try{
  if(body.action===mesCampaignActions[1])return campaignStop(storage);
  if(body.action===campaignAdvance)return campaignTick(storage,obj.env);
  if(body.action==='futuresAIComparisonStop')return comparisonStop(storage);
  if(body.action==='futuresMESScoreRepeatStop')return await scoreStop(storage,true);
  if(body.action==='futuresMESScoreRepeatAdvance')return await scoreTick(storage,obj.env,{repeat:true,resume:body.resume===true});
  if(body.action==='futuresMESScoreStop')return scoreStop(storage);
  if(body.action==='futuresMESScoreAdvance')return scoreTick(storage,obj.env,{resume:body.resume===true});
  if(body.action==='futuresMESLunaStop')return lunaStop(storage);
  if(body.action==='futuresMESLunaAdvance')return lunaTick(storage,obj.env);
  if(body.action==='futuresAIComparisonAdvance')return comparisonTick(storage,obj.env,{autoStart:obj.env.MES_AI_COMPARISON_20270101==='YES'});
  if(collectionActions.includes(body.action)){try{return await collectionCommand(storage,body)}catch(e){throw new LabError(e.message)}}
  if([forwardActions[1],forwardActions[2]].includes(body.action)){try{return await forwardCommand(storage,body)}catch(e){throw new LabError(e.message)}}
  if(body.action===researchPlanActions[1]){try{return await researchPlan(storage,body)}catch(e){throw new LabError(e.message)}}
  if(discoveryActions.includes(body.action)){try{if(body.action==='futuresDiscoveryStart')need(!await directorBlocksPurge(storage)&&!await directorV2BlocksPurge(storage),'The research director is already using the frozen cache.');return await discoveryCommand(storage,body)}catch(e){throw new LabError(e.message)}}
  if(directorV2Actions.includes(body.action)){try{return await directorV2Command(storage,body)}catch(e){throw new LabError(e.message)}}
  if(directorActions.includes(body.action)){try{if(body.action==='futuresDirectorStart')need(!await directorV2BlocksPurge(storage),'V77.2 is using the frozen cache.');return await directorCommand(storage,body)}catch(e){throw new LabError(e.message)}}
  if(body.action==='futuresDiscoveryTick'){
   try{await comparisonTick(storage,obj.env,{autoStart:obj.env.MES_AI_COMPARISON_20270101==='YES'})}catch(e){console.warn('MES AI comparison blocked or unavailable')}
   const prior=await discoveryTick(storage,{autoStart:obj.env.V77_RESEARCH_AUTOSTART==='YES'});if(prior?.job&&!['running','paused'].includes(prior.job.status)){const v1=await directorTick(storage,obj.env);if(v1?.job?.status==='completed')await directorV2Tick(storage,obj.env);}await forwardTick(storage);
   if(new Date().getUTCMinutes()%15===0)await collectionTick(storage,{limits,estimate:s=>estimate(obj.env,s),download:async s=>decodeBars(await provider(obj.env,'timeseries.get_range',s,{encoding:'json',compression:'none',pretty_px:'true',pretty_ts:'true',map_symbols:'false',limit:String(limits.maxMinutes+1)},true),s)});
   return prior;}
  const activeId=await storage.get(activeKey);
  if(studyActions.includes(body.action))return await manageStudy(storage,body,activeId);
  const active=activeId?await storage.get(jobKey(activeId)):null;
  if(alarm){
   if(!active)return;
   job=active;
   if(await storage.get(stopKey(job.runId))){
    job.status='paused';job.message='Paused by operator.';job.nextAt=null;
    await saveJob(storage,job);
    return;
   }
   // A running alarm may be interrupted. Reload durable state before doing work again.
   await storage.setAlarm(Date.now()+60000);
  }else if(active&&['futuresRunSkip','futuresRunDelete','futuresRunQuote','futuresBatchQuote','futuresBatchStep'].includes(body.action)){
   const locked=[active.runId,active.pairedRunId].filter(Boolean);
   need(!locked.includes(body.runId)&&!locked.includes(body.pairedRunId),'Pause the active authorization before changing this study.');
  }
  const env=obj.env,cache=await cacheControl(storage);
  const cached=async spec=>{try{return await readCache(storage,cache,spec)}catch(e){throw new LabError(e.message)}};
  const state=await storage.get('futuresBudget')||{};
  if(state.day!==day()){state.day=day();state.estimated=0;state.downloads=0;state.ticket=null}
  if(body.action==='futuresStatus')return {futuresVersion:1,comparisonVersion:1,strategyRevision,campaignVersion,forwardStudyVersion,studyAutomationVersion:1,maxStudyCents,configured:!!env.DATABENTO_API_KEY,cache:cacheInfo(cache),defaultTickSettings,limits,estimatedReserved:state.estimated,downloads:state.downloads};
  if(body.action==='futuresCacheConfigure'){
   need(!await discoveryBlocksPurge(storage)&&!await directorBlocksPurge(storage)&&!await directorV2BlocksPurge(storage)&&(body.enabled===true||!await forwardBlocksPurge(storage)),'Cancel the active research campaign before changing its cache.');
   need(body.strategyRevision===strategyRevision&&body.confirm===true&&typeof body.enabled==='boolean','Explicitly confirm the current private cache setting.');
   state.ticket=null;await storage.put('futuresBudget',state);
   try{await configureCache(storage,cache,body.enabled)}catch(e){throw new LabError('Cache setting or purge failed. Check status and retry before using the cache.')}
   return {campaignVersion,strategyRevision,cache:cacheInfo(cache)};
  }
  if(['futuresRunCreate','futuresRunQuote','futuresQuote','futuresBatchQuote','futuresBatchStep'].includes(body.action))need(body.strategyRevision===strategyRevision,'Refresh TraderPrep to the current strategy revision before creating or quoting a new run.');
  if(body.action==='futuresRunSkip'&&body.pairedRunId){
   let run;try{run=await loadRun(storage,body.runId)}catch(e){throw new LabError(e.message)}
   const pair=await pairedRun(storage,run,body.pairedRunId),i=nextSession(run);
   need(pair&&body.confirm===true&&i>=0&&run.sessions[i].date===body.date&&['pending','failed','reserved'].includes(run.sessions[i].state),'Explicitly confirm exclusion of the next session in both matching studies.');
   for(const r of [run,pair]){r.sessions[i].state='excluded';r.sessions[i].reason='Operator marked unavailable in both paired studies; previous data cost may have been billed.'}
   await savePair(storage,run,pair,i);
   return {campaignVersion,run:reportRun(run),pairedRun:reportRun(pair)};
  }
  if(campaignActions.includes(body.action)&&body.action!=='futuresRunQuote'){
   try{return await campaignManage(storage,body)}catch(e){throw new LabError(e.message)}
  }
  need(alarm||['futuresQuote','futuresRunQuote','futuresReplay','futuresBatchQuote','futuresBatchStep'].includes(body.action),'Unknown futures lab action.');
  if(body.action==='futuresBatchQuote'){
   let run;try{run=await loadRun(storage,body.runId)}catch(e){throw new LabError(e.message)}
   const pair=await pairedRun(storage,run,body.pairedRunId);
   need(!isForwardOpen(run),'Forward study uses individual completed session approvals, not batches.');
   const first=nextSession(run);
   need(run.modelRevision===modelRevision&&first>=0,'Run complete or from earlier revision.');
   // Quote a chronological prefix, not all 100 sessions in one Worker request.
   // Every prefix has its own confirmation, expiry and durable offsets.
   const entries=run.sessions.map((session,index)=>({session,index})).filter(x=>x.index>=first&&!['done','excluded'].includes(x.session.state)).slice(0,limits.maxBatchSessions);
   need(entries.length>0&&entries.every(x=>x.session.state==='pending'),'Resolve any failed or reserved session individually before batch approval.');
   const planned=[];
   for(const {session,index} of entries){
    const spec=requestSpec({product:run.product,start:session.start,end:session.end}),hit=await cached(spec);
    planned.push({spec,index,cacheId:hit?.dataId??null});
   }
   const paidCount=planned.filter(x=>!x.cacheId).length;
   need(!paidCount||state.downloads+paidCount<=limits.maxDownloadsPerDay,'Batch exceeds remaining daily downloads.');
   need(Date.now()-(state.lastQuote||0)>=5000,'Wait five seconds before requesting another estimate.');
   state.lastQuote=Date.now();state.ticket=null;await storage.put('futuresBudget',state);
   const items=[];
   // Bounded parallel free metadata requests only; no historical data until explicit approval.
   for(let j=0;j<planned.length;j+=5){
    const group=planned.slice(j,j+5).map(async ({spec,index,cacheId})=>{
     const cost=cacheId?0:await estimate(env,spec);
     need(cost<=limits.maxEstimatedPerRun,'A session exceeds the per-download estimate cap.');
     return {spec,cost,cached:!!cacheId,...(cacheId?{cacheId}:{}),campaign:snapshot(run,index),...(pair?{paired:snapshot(pair,index)}:{})};
    });
    const settled=await Promise.allSettled(group);for(const x of settled){if(x.status==='rejected')throw x.reason;items.push(x.value)}
   }
   const total=items.reduce((n,x)=>n+x.cost,0);
   need(state.day===day()&&(!paidCount||state.estimated+total<=limits.maxEstimatedPerDay),'Batch exceeds remaining daily estimated spending or UTC day changed.');
   const batch={id:crypto.randomUUID(),strategyRevision,runId:run.id,tickSettings:tickConfig(run.tickSettings),...(pair?{pairedRunId:pair.id,pairedTickSettings:tickConfig(pair.tickSettings)}:{}),items,total,paidCount,cachedCount:items.length-paidCount,expires:Date.now()+15*60000,offset:0};
   state.ticket=batch;await storage.put('futuresBudget',state);
   return {campaignVersion,comparisonVersion:1,strategyRevision,batch,cache:cacheInfo(cache),estimatedReserved:state.estimated,downloads:state.downloads,limits};
  }
  if(body.action==='futuresQuote'||body.action==='futuresRunQuote'){
   let campaign=null,spec,tickSettings,paired=null,pairedTickSettings;
   if(body.action==='futuresRunQuote'){
    let run;try{run=await loadRun(storage,body.runId)}catch(e){throw new LabError(e.message)}
    const i=nextSession(run),session=run.sessions[i];
    need(run.modelRevision===modelRevision&&session&&session.date===body.date&&['pending','failed','reserved'].includes(session.state),'Run changed, complete or from an earlier model revision.');
    need(session.state==='pending'||body.retry===true,'Previous download may have been billed. Explicitly acknowledge retry or mark unavailable.');
    spec=requestSpec({product:run.product,start:session.start,end:session.end});
    campaign=snapshot(run,i);tickSettings=tickConfig(run.tickSettings);
    const pair=await pairedRun(storage,run,body.pairedRunId);
    if(pair){paired=snapshot(pair,i);pairedTickSettings=tickConfig(pair.tickSettings)}
   }else {spec=requestSpec(body);tickSettings=tickConfig(body.tickSettings);}
   need(Date.now()-(state.lastQuote||0)>=5000,'Wait five seconds before requesting another estimate.');
   state.lastQuote=Date.now();state.ticket=null;await storage.put('futuresBudget',state);
   const hit=await cached(spec);
   need(hit||state.downloads<limits.maxDownloadsPerDay,'Daily download limit reached. Resets at midnight UTC.');
   const cost=hit?0:await estimate(env,spec);
   need(hit||cost<=limits.maxEstimatedPerRun&&state.estimated+cost<=limits.maxEstimatedPerDay&&state.downloads<limits.maxDownloadsPerDay,'Estimate exceeds the lab spending or download limit.');
   state.ticket={id:crypto.randomUUID(),strategyRevision,spec,tickSettings,cost,cached:!!hit,...(hit?{cacheId:hit.dataId}:{}),expires:Date.now()+limits.quoteLifetimeMs,...(campaign?{campaign}:{}),...(paired?{paired,pairedTickSettings}:{})};
   await storage.put('futuresBudget',state);
   return {futuresVersion:1,comparisonVersion:1,strategyRevision,campaignVersion,quote:state.ticket,cache:cacheInfo(cache),estimatedReserved:state.estimated,downloads:state.downloads,limits};
  }
  const ticket=state.ticket,batch=body.action==='futuresBatchStep'?ticket:null;
  let t,autoRun=null,autoPair=null;
  if(job){
   need(job.strategyRevision===strategyRevision,'Strategy revision changed. Authorize the study again.');
   autoRun=await loadRun(storage,job.runId);
   const i=nextSession(autoRun);
   Object.assign(job,progress(autoRun));
   if(i<0){
    Object.assign(job,{status:'complete',message:null,nextAt:null});
    await saveJob(storage,job);await storage.deleteAlarm();return;
   }
   need(!isForwardOpen(autoRun)&&autoRun.modelRevision===modelRevision,'Study revision changed.');
   const session=autoRun.sessions[i];
   need(session.state==='pending','Resolve the failed or reserved session before continuing. Check Databento usage.');
   autoPair=await pairedRun(storage,autoRun,job.pairedRunId);
   const spec=requestSpec({product:autoRun.product,start:session.start,end:session.end});
   const hit=await cached(spec);
   if(!hit){
    need(job.maxCents>0,'The next session is missing from the cache. Authorize a download allowance or mark it unavailable.');
    if(state.downloads>=limits.maxDownloadsPerDay){
     Object.assign(job,{status:'waiting',message:'Daily download limit reached. Resumes after midnight UTC.'});
     await scheduleJob(storage,job,untilTomorrow());return;
    }
    const nextQuote=(state.lastQuote||0)+5000;
    if(Date.now()<nextQuote){await scheduleJob(storage,job,nextQuote);return}
    state.lastQuote=Date.now();await storage.put('futuresBudget',state);
   }
   const cost=hit?0:await estimate(env,spec);
   if(state.day!==day()){await scheduleJob(storage,job,Date.now()+1000);return}
   need(cost<=limits.maxEstimatedPerRun,'The next session exceeds the $0.10 per-download estimate cap.');
   need(!moreThan(job.reserved+cost,job.maxCents/100),'The next estimate exceeds the remaining study allowance. Set a new total allowance to continue.');
   if(!hit&&state.estimated+cost>limits.maxEstimatedPerDay){
    Object.assign(job,{status:'waiting',message:'Daily estimated spending limit reached. Resumes after midnight UTC.'});
    await scheduleJob(storage,job,untilTomorrow());return;
   }
   t={spec,cost,cached:!!hit,cacheId:hit?.dataId,expires:Date.now()+limits.quoteLifetimeMs,campaign:snapshot(autoRun,i),
    tickSettings:autoRun.tickSettings,...(autoPair?{paired:snapshot(autoPair,i),pairedTickSettings:autoPair.tickSettings}:{})};
  }else{
   if(batch){
    need(Array.isArray(batch.items)&&batch.runId===body.runId&&body.index===batch.offset,'Batch changed. Get a new estimate.');
   }else need(body.action==='futuresReplay'&&!ticket?.items,'Use the approved batch action or request a new estimate.');
   t=batch?{...batch.items[batch.offset],id:batch.id,expires:batch.expires,strategyRevision:batch.strategyRevision,tickSettings:batch.tickSettings,pairedTickSettings:batch.pairedTickSettings}:ticket;
   need(body.confirm===true&&typeof body.id==='string'&&t?.id===body.id&&Date.now()<t.expires,'Get a fresh estimate and explicitly confirm the download.');
   need(t.strategyRevision===strategyRevision,'Strategy revision changed. Request a fresh estimate.');
   if(active){
    const locked=[active.runId,active.pairedRunId].filter(Boolean);
    need(!locked.includes(t.campaign?.runId)&&!locked.includes(t.paired?.runId),'Pause the active authorization before changing this study.');
   }
  }
  const tickSettings=tickConfig(t.tickSettings);
  let run=null,pair=null,index=-1;
  if(t.campaign){try{run=autoRun??await loadRun(storage,t.campaign.runId)}catch(e){throw new LabError(e.message)}index=t.campaign.index;const session=run.sessions[index];need(run.modelRevision===modelRevision&&nextSession(run)===index&&session?.state===t.campaign.state&&session.date===t.campaign.date&&JSON.stringify(tickConfig(run.tickSettings))===JSON.stringify(tickSettings),'Saved run changed; request a new estimate.')}
  if(t.paired){
   need(run&&t.paired.index===index,'Paired approval changed. Request a fresh estimate.');
   pair=autoPair??await pairedRun(storage,run,t.paired.runId);
   need(pair&&JSON.stringify(snapshot(pair,index))===JSON.stringify(t.paired)&&JSON.stringify(tickConfig(pair.tickSettings))===JSON.stringify(tickConfig(t.pairedTickSettings)),'Paired study changed. Request a fresh estimate.');
  }
  const hit=t.cached?await cached(t.spec):null;
  need(!t.cached||hit&&hit.dataId===t.cacheId,'Approved cached session unavailable or changed. No paid fallback; get a fresh quote.');
  // If a paid quote is no longer necessary, require fresh (free) approval.
  need(t.cached||!await cached(t.spec),'Session is now cached. Get a fresh zero-download quote.');
  const cost=t.cached?0:await estimate(env,t.spec);
  need(Date.now()<t.expires&&state.day===day(),'Quote expired or UTC day changed. Request a new estimate.');
  need(t.cached||cost<=t.cost&&cost<=limits.maxEstimatedPerRun&&state.estimated+t.cost<=limits.maxEstimatedPerDay&&state.downloads<limits.maxDownloadsPerDay,'Estimate changed or budget exhausted. Request a new estimate.');
  // Reserve the approved estimate and session together before any paid request.
  if(job&&await storage.get(stopKey(job.runId))){
   Object.assign(job,{status:'paused',message:'Paused by operator.',nextAt:null});
   await saveJob(storage,job);await storage.deleteAlarm();return;
  }
  if(!t.cached){state.estimated+=t.cost;state.downloads++}
  if(!job)state.ticket=null;
  if(job)job.reserved+=t.cost;
  const reservation={futuresBudget:state,...(job?{[jobKey(job.runId)]:job}:{})};
  if(run){
   for(const r of [run,pair].filter(Boolean)){
    r.sessions[index].state='reserved';r.sessions[index].estimate=r===pair?0:t.cost;r.sessions[index].reason=t.cached?'Cached replay reserved; no new data charge.':'Download reserved; if interrupted, actual billing is unknown.';
   }
   await savePair(storage,run,pair,index,reservation);
  }else await storage.put(reservation);
  try{
  const input=hit?.input??decodeBars(await provider(env,'timeseries.get_range',t.spec,{encoding:'json',compression:'none',pretty_px:'true',pretty_ts:'true',map_symbols:'false',limit:String(limits.maxMinutes+1)},true),t.spec);
  const dataId=hit?.dataId??await fingerprint(input);
  // Store only after a successful replay validator. Cache failure never loses
  // simulated results or silently retries a metered request.
  const retain=async()=>{try{return !!hit||await storeCache(storage,cache,t.spec,input,dataId)}catch{return false}};
  if(run){
   // Simulate copies so any validation failure leaves both original reservations intact.
   const copySession=r=>{
    const sessions=r.sessions.slice();sessions[index]={...sessions[index]};
    return {...r,sessions};
   };
   const completed=copySession(run),pairedCompleted=pair?copySession(pair):null;
   try{
    completeSession(completed,index,input,cost,input.missingEdges);
    if(pairedCompleted){completeSession(pairedCompleted,index,input,0,input.missingEdges);pairedCompleted.sessions[index].sharedDownload=true;pairedCompleted.sessions[index].sharedWith=completed.id;completed.sessions[index].sharedDownload=true;completed.sessions[index].sharedWith=pairedCompleted.id}
   }catch(e){throw new LabError('Data rejected by the campaign replay validator. The download may still be billed.')}
   const cacheStored=await retain();
   for(const r of [completed,pairedCompleted].filter(Boolean)){
    Object.assign(r.sessions[index],{...(isForwardOpen(r)?{completedAt:Date.now()}:{}),dataId,dataSource:t.cached?'cache':'download',cacheStored});
   }
   await savePair(storage,completed,pairedCompleted,index);
   run=completed;pair=pairedCompleted;
   if(job){
    Object.assign(job,progress(run));
    const stopping=await storage.get(stopKey(job.runId));
    Object.assign(job,{status:job.nextDate===null?'complete':stopping?'paused':'running',message:stopping&&job.nextDate!==null?'Paused by operator.':null,nextAt:null});
    if(job.status==='running')await scheduleJob(storage,job,Date.now()+(t.cached?1000:5000));
    else{await saveJob(storage,job);await storage.deleteAlarm()}
    return;
   }
   // Reissue only the next offset after a fully saved result; an interrupted request loses approval, never repeats a paid download.
   if(batch&&batch.offset+1<batch.items.length&&state.day===day()&&Date.now()<batch.expires){state.ticket={...batch,offset:batch.offset+1};await storage.put('futuresBudget',state)}
   return {futuresVersion:1,comparisonVersion:1,strategyRevision,campaignVersion,run:reportRun(run),...(pair?{pairedRun:reportRun(pair)}:{}),batchNext:state.ticket?.items?state.ticket.offset:null,cache:cacheInfo(cache),cacheStored,cached:!!t.cached,estimatedReserved:state.estimated,downloads:state.downloads,limits};}
  let comparison;try{comparison=compareFutures(input,500,tickSettings)}catch(e){throw new LabError('Data rejected by the replay validator. The download may still be billed.')}
  const cacheStored=await retain();
  // Only derived simulation and cache metadata are sent to the client.
  const summary=comparison.portfolios[0];
  return {futuresVersion:1,comparisonVersion:1,strategyRevision,spec:t.spec,tickSettings,estimate:cost,dataId,cache:cacheInfo(cache),cacheStored,cached:!!t.cached,estimatedReserved:state.estimated,downloads:state.downloads,missingEdges:input.missingEdges,result:summary,comparison,limits};
  }catch(e){if(run&&run.sessions[index].state==='reserved'){for(const r of [run,pair].filter(Boolean)){r.sessions[index].state='failed';r.sessions[index].reason=t.cached?'Cached simulation failed; no new download.':'Download or simulation failed; data cost may have been billed.'}await savePair(storage,run,pair,index)}throw e}
 }catch(e){
  const error=e instanceof LabError?e.message:'Futures Lab unavailable. Check Databento usage before retrying.';
  if(job){
   // Reload the authorization so a failed write never reports money as reserved.
   const saved=await storage.get(jobKey(job.runId));
   if(saved){Object.assign(saved,{status:'paused',message:error,nextAt:null});await saveJob(storage,saved)}
   await storage.deleteAlarm();
   return;
  }
  return {error};
 }
 finally{obj.futuresBusy=false}
}

