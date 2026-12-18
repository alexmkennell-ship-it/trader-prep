// Historical-data only. No brokerage API, trading credentials, scheduled downloads or automatic retries.
import {compareFutures} from './futures-replay.mjs';
import {strategyRevision,normalizeTickSettings,defaultTickSettings} from './futures-rules.mjs';
import {campaignVersion,studyCounts,campaignActions,campaignManage,loadRun,saveRun,nextSession,reportRun,completeSession,modelRevision,forwardStudyVersion,isForwardOpen} from './futures-campaign.mjs';
import {cacheControl,cacheInfo,configureCache,readCache,storeCache,fingerprint} from './futures-cache.mjs';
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
async function savePair(storage,run,pair){
 if(!pair)return saveRun(storage,run);
 // A multi-key durable-object put is atomic; neither study advances alone.
 await storage.put({['futuresRun:'+run.id]:run,['futuresRun:'+pair.id]:pair});
}
const day=()=>new Date().toISOString().slice(0,10);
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
export async function futuresLab(obj,body){
 if(obj.futuresBusy)return {error:'Futures Lab busy. Wait for the current request to finish.'};
 obj.futuresBusy=true;
 const storage=obj.ctx.storage;
 try{
  const env=obj.env,cache=await cacheControl(storage);
  const cached=async spec=>{try{return await readCache(storage,cache,spec)}catch(e){throw new LabError(e.message)}};
  const state=await storage.get('futuresBudget')||{};
  if(state.day!==day()){state.day=day();state.estimated=0;state.downloads=0;state.ticket=null}
  if(body.action==='futuresStatus')return {futuresVersion:1,comparisonVersion:1,strategyRevision,campaignVersion,forwardStudyVersion,configured:!!env.DATABENTO_API_KEY,cache:cacheInfo(cache),defaultTickSettings,limits,estimatedReserved:state.estimated,downloads:state.downloads};
  if(body.action==='futuresCacheConfigure'){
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
   await savePair(storage,run,pair);
   return {campaignVersion,run:reportRun(run),pairedRun:reportRun(pair)};
  }
  if(campaignActions.includes(body.action)&&body.action!=='futuresRunQuote'){
   try{return await campaignManage(storage,body)}catch(e){throw new LabError(e.message)}
  }
  need(['futuresQuote','futuresRunQuote','futuresReplay','futuresBatchQuote','futuresBatchStep'].includes(body.action),'Unknown futures lab action.');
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
  if(batch){
   need(Array.isArray(batch.items)&&batch.runId===body.runId&&body.index===batch.offset,'Batch changed. Get a new estimate.');
  }else need(body.action==='futuresReplay'&&!ticket?.items,'Use the approved batch action or request a new estimate.');
  const t=batch?{...batch.items[batch.offset],id:batch.id,expires:batch.expires,strategyRevision:batch.strategyRevision,tickSettings:batch.tickSettings,pairedTickSettings:batch.pairedTickSettings}:ticket;
  need(body.confirm===true&&typeof body.id==='string'&&t?.id===body.id&&Date.now()<t.expires,'Get a fresh estimate and explicitly confirm the download.');
  need(t.strategyRevision===strategyRevision,'Strategy revision changed. Request a fresh estimate.');
  const tickSettings=tickConfig(t.tickSettings);
  let run=null,pair=null,index=-1;
  if(t.campaign){try{run=await loadRun(storage,t.campaign.runId)}catch(e){throw new LabError(e.message)}index=t.campaign.index;const session=run.sessions[index];need(run.modelRevision===modelRevision&&nextSession(run)===index&&session?.state===t.campaign.state&&session.date===t.campaign.date&&JSON.stringify(tickConfig(run.tickSettings))===JSON.stringify(tickSettings),'Saved run changed; request a new estimate.')}
  if(t.paired){
   need(run&&t.paired.index===index,'Paired approval changed. Request a fresh estimate.');
   pair=await pairedRun(storage,run,t.paired.runId);
   need(pair&&JSON.stringify(snapshot(pair,index))===JSON.stringify(t.paired)&&JSON.stringify(tickConfig(pair.tickSettings))===JSON.stringify(tickConfig(t.pairedTickSettings)),'Paired study changed. Request a fresh estimate.');
  }
  const hit=t.cached?await cached(t.spec):null;
  need(!t.cached||hit&&hit.dataId===t.cacheId,'Approved cached session unavailable or changed. No paid fallback; get a fresh quote.');
  // If a paid quote is no longer necessary, require fresh (free) approval.
  need(t.cached||!await cached(t.spec),'Session is now cached. Get a fresh zero-download quote.');
  const cost=t.cached?0:await estimate(env,t.spec);
  need(Date.now()<t.expires&&state.day===day(),'Quote expired or UTC day changed. Request a new estimate.');
  need(t.cached||cost<=t.cost&&cost<=limits.maxEstimatedPerRun&&state.estimated+t.cost<=limits.maxEstimatedPerDay&&state.downloads<limits.maxDownloadsPerDay,'Estimate changed or budget exhausted. Request a new estimate.');
  // Reserve original approved estimate and consume ID durably BEFORE paid request.
  if(!t.cached){state.estimated+=t.cost;state.downloads++}state.ticket=null;await storage.put('futuresBudget',state);
  if(run){
   for(const r of [run,pair].filter(Boolean)){
    r.sessions[index].state='reserved';r.sessions[index].estimate=r===pair?0:t.cost;r.sessions[index].reason=t.cached?'Cached replay reserved; no new data charge.':'Download reserved; if interrupted, actual billing is unknown.';
   }
   await savePair(storage,run,pair);
  }
  try{
  const input=hit?.input??decodeBars(await provider(env,'timeseries.get_range',t.spec,{encoding:'json',compression:'none',pretty_px:'true',pretty_ts:'true',map_symbols:'false',limit:String(limits.maxMinutes+1)},true),t.spec);
  const dataId=hit?.dataId??await fingerprint(input);
  // Store only after a successful replay validator. Cache failure never loses
  // simulated results or silently retries a metered request.
  const retain=async()=>{try{return !!hit||await storeCache(storage,cache,t.spec,input,dataId)}catch{return false}};
  if(run){
   // Simulate copies so any validation failure leaves both original reservations intact.
   const completed=structuredClone(run),pairedCompleted=pair?structuredClone(pair):null;
   try{
    completeSession(completed,index,input,cost,input.missingEdges);
    if(pairedCompleted){completeSession(pairedCompleted,index,input,0,input.missingEdges);pairedCompleted.sessions[index].sharedDownload=true;pairedCompleted.sessions[index].sharedWith=completed.id;completed.sessions[index].sharedDownload=true;completed.sessions[index].sharedWith=pairedCompleted.id}
   }catch(e){throw new LabError('Data rejected by the campaign replay validator. The download may still be billed.')}
   const cacheStored=await retain();
   for(const r of [completed,pairedCompleted].filter(Boolean)){
    Object.assign(r.sessions[index],{...(isForwardOpen(r)?{completedAt:Date.now()}:{}),dataId,dataSource:t.cached?'cache':'download',cacheStored});
   }
   await savePair(storage,completed,pairedCompleted);
   run=completed;pair=pairedCompleted;
   // Reissue only the next offset after a fully saved result; an interrupted request loses approval, never repeats a paid download.
   if(batch&&batch.offset+1<batch.items.length&&state.day===day()&&Date.now()<batch.expires){state.ticket={...batch,offset:batch.offset+1};await storage.put('futuresBudget',state)}
   return {futuresVersion:1,comparisonVersion:1,strategyRevision,campaignVersion,run:reportRun(run),...(pair?{pairedRun:reportRun(pair)}:{}),batchNext:state.ticket?.items?state.ticket.offset:null,cache:cacheInfo(cache),cacheStored,cached:!!t.cached,estimatedReserved:state.estimated,downloads:state.downloads,limits};}
  let comparison;try{comparison=compareFutures(input,500,tickSettings)}catch(e){throw new LabError('Data rejected by the replay validator. The download may still be billed.')}
  const cacheStored=await retain();
  // Only derived simulation and cache metadata are sent to the client.
  const summary=comparison.portfolios[0];
  return {futuresVersion:1,comparisonVersion:1,strategyRevision,spec:t.spec,tickSettings,estimate:cost,dataId,cache:cacheInfo(cache),cacheStored,cached:!!t.cached,estimatedReserved:state.estimated,downloads:state.downloads,missingEdges:input.missingEdges,result:summary,comparison,limits};
  }catch(e){if(run&&run.sessions[index].state==='reserved'){for(const r of [run,pair].filter(Boolean)){r.sessions[index].state='failed';r.sessions[index].reason=t.cached?'Cached simulation failed; no new download.':'Download or simulation failed; data cost may have been billed.'}await savePair(storage,run,pair)}throw e}
 }catch(e){return {error:e instanceof LabError?e.message:'Futures Lab unavailable. Check Databento usage before retrying.'}}
 finally{obj.futuresBusy=false}
}
