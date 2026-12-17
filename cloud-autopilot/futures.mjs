// Historical-data only. No brokerage API, trading credentials, scheduled downloads or automatic retries.
import {compareFutures} from './futures-replay.mjs';
import {strategyRevision,normalizeTickSettings,defaultTickSettings} from './futures-rules.mjs';
import {campaignVersion,campaignActions,campaignManage,loadRun,saveRun,nextSession,reportRun,completeSession,modelRevision} from './futures-campaign.mjs';
const products=['MES','MNQ','MYM','M2K'],minute=60000;
export const limits=Object.freeze({maxEstimatedPerRun:.10,maxEstimatedPerDay:.50,maxDownloadsPerDay:100,maxMinutes:360,quoteLifetimeMs:120000});
class LabError extends Error {}
function tickConfig(value){try{return normalizeTickSettings(value)}catch(e){throw new LabError(e.message)}}
const need=(condition,message)=>{if(!condition)throw new LabError(message)};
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
  const env=obj.env;
  const state=await storage.get('futuresBudget')||{};
  if(state.day!==day()){state.day=day();state.estimated=0;state.downloads=0;state.ticket=null}
  if(body.action==='futuresStatus')return {futuresVersion:1,comparisonVersion:1,strategyRevision,campaignVersion,configured:!!env.DATABENTO_API_KEY,defaultTickSettings,limits,estimatedReserved:state.estimated,downloads:state.downloads};
  if(['futuresRunCreate','futuresRunQuote','futuresQuote','futuresBatchQuote','futuresBatchStep'].includes(body.action))need(body.strategyRevision===strategyRevision,'Refresh TraderPrep to the current strategy revision before creating or quoting a new run.');
  if(campaignActions.includes(body.action)&&body.action!=='futuresRunQuote'){
   try{return await campaignManage(storage,body)}catch(e){throw new LabError(e.message)}
  }
  need(['futuresQuote','futuresRunQuote','futuresReplay','futuresBatchQuote','futuresBatchStep'].includes(body.action),'Unknown futures lab action.');
  if(body.action==='futuresBatchQuote'){
   let run;try{run=await loadRun(storage,body.runId)}catch(e){throw new LabError(e.message)}
   const first=nextSession(run);
   need(run.modelRevision===modelRevision&&first>=0,'Run complete or from earlier revision.');
   const entries=run.sessions.map((session,index)=>({session,index})).filter(x=>x.index>=first&&!['done','excluded'].includes(x.session.state));
   need(entries.length>0&&entries.every(x=>x.session.state==='pending'),'Resolve any failed or reserved session individually before batch approval.');
   need(state.downloads+entries.length<=limits.maxDownloadsPerDay,'Batch exceeds remaining daily downloads.');
   need(Date.now()-(state.lastQuote||0)>=5000,'Wait five seconds before requesting another estimate.');
   state.lastQuote=Date.now();state.ticket=null;await storage.put('futuresBudget',state);
   const items=[];
   // Bounded parallel free metadata requests only; no historical data until explicit approval.
   for(let j=0;j<entries.length;j+=5){
    const group=entries.slice(j,j+5).map(async ({session,index})=>{
     const spec=requestSpec({product:run.product,start:session.start,end:session.end}),cost=await estimate(env,spec);
     need(cost<=limits.maxEstimatedPerRun,'A session exceeds the per-download estimate cap.');
     return {spec,cost,campaign:{runId:run.id,index,date:session.date,state:'pending'}};
    });
    const settled=await Promise.allSettled(group);for(const x of settled){if(x.status==='rejected')throw x.reason;items.push(x.value)}
   }
   const total=items.reduce((n,x)=>n+x.cost,0);
   need(state.day===day()&&state.estimated+total<=limits.maxEstimatedPerDay,'Batch exceeds remaining daily estimated spending or UTC day changed.');
   const batch={id:crypto.randomUUID(),strategyRevision,runId:run.id,tickSettings:tickConfig(run.tickSettings),items,total,expires:Date.now()+15*60000,offset:0};
   state.ticket=batch;await storage.put('futuresBudget',state);
   return {campaignVersion,comparisonVersion:1,strategyRevision,batch,estimatedReserved:state.estimated,downloads:state.downloads,limits};
  }
  if(body.action==='futuresQuote'||body.action==='futuresRunQuote'){
   let campaign=null,spec,tickSettings;
   if(body.action==='futuresRunQuote'){
    let run;try{run=await loadRun(storage,body.runId)}catch(e){throw new LabError(e.message)}
    const i=nextSession(run),session=run.sessions[i];
    need(run.modelRevision===modelRevision&&session&&session.date===body.date&&['pending','failed','reserved'].includes(session.state),'Run changed, complete or from an earlier model revision.');
    need(session.state==='pending'||body.retry===true,'Previous download may have been billed. Explicitly acknowledge retry or mark unavailable.');
    spec=requestSpec({product:run.product,start:session.start,end:session.end});
    campaign={runId:run.id,index:i,date:session.date,state:session.state};tickSettings=tickConfig(run.tickSettings);
   }else {spec=requestSpec(body);tickSettings=tickConfig(body.tickSettings);}
   need(Date.now()-(state.lastQuote||0)>=5000,'Wait five seconds before requesting another estimate.');
   state.lastQuote=Date.now();state.ticket=null;await storage.put('futuresBudget',state);
   need(state.downloads<limits.maxDownloadsPerDay,'Daily download limit reached. Resets at midnight UTC.');
   const cost=await estimate(env,spec);
   need(cost<=limits.maxEstimatedPerRun&&state.estimated+cost<=limits.maxEstimatedPerDay&&state.downloads<limits.maxDownloadsPerDay,'Estimate exceeds the lab spending or download limit.');
   state.ticket={id:crypto.randomUUID(),strategyRevision,spec,tickSettings,cost,expires:Date.now()+limits.quoteLifetimeMs,...(campaign?{campaign}:{})};
   await storage.put('futuresBudget',state);
   return {futuresVersion:1,comparisonVersion:1,strategyRevision,campaignVersion,quote:state.ticket,estimatedReserved:state.estimated,downloads:state.downloads,limits};
  }
  const ticket=state.ticket,batch=body.action==='futuresBatchStep'?ticket:null;
  if(batch){
   need(Array.isArray(batch.items)&&batch.runId===body.runId&&body.index===batch.offset,'Batch changed. Get a new estimate.');
  }else need(body.action==='futuresReplay'&&!ticket?.items,'Use the approved batch action or request a new estimate.');
  const t=batch?{...batch.items[batch.offset],id:batch.id,expires:batch.expires,strategyRevision:batch.strategyRevision,tickSettings:batch.tickSettings}:ticket;
  need(body.confirm===true&&typeof body.id==='string'&&t?.id===body.id&&Date.now()<t.expires,'Get a fresh estimate and explicitly confirm the download.');
  need(t.strategyRevision===strategyRevision,'Strategy revision changed. Request a fresh estimate.');
  const tickSettings=tickConfig(t.tickSettings);
  let run=null,index=-1;
  if(t.campaign){try{run=await loadRun(storage,t.campaign.runId)}catch(e){throw new LabError(e.message)}index=t.campaign.index;const session=run.sessions[index];need(run.modelRevision===modelRevision&&nextSession(run)===index&&session?.state===t.campaign.state&&session.date===t.campaign.date&&JSON.stringify(tickConfig(run.tickSettings))===JSON.stringify(tickSettings),'Saved run changed; request a new estimate.')}
  const cost=await estimate(env,t.spec);
  need(Date.now()<t.expires&&state.day===day(),'Quote expired or UTC day changed. Request a new estimate.');
  need(cost<=t.cost&&cost<=limits.maxEstimatedPerRun&&state.estimated+t.cost<=limits.maxEstimatedPerDay&&state.downloads<limits.maxDownloadsPerDay,'Estimate changed or budget exhausted. Request a new estimate.');
  // Reserve original approved estimate and consume ID durably BEFORE paid request.
  state.estimated+=t.cost;state.downloads++;state.ticket=null;await storage.put('futuresBudget',state);
  if(run){run.sessions[index].state='reserved';run.sessions[index].estimate=t.cost;run.sessions[index].reason='Download reserved; if interrupted, actual billing is unknown.';await saveRun(storage,run)}
  try{
  const raw=await provider(env,'timeseries.get_range',t.spec,{encoding:'json',compression:'none',pretty_px:'true',pretty_ts:'true',map_symbols:'false',limit:String(limits.maxMinutes+1)},true);
  const input=decodeBars(raw,t.spec);
  if(run){try{completeSession(run,index,input,cost,input.missingEdges)}catch(e){throw new LabError('Data rejected by the campaign replay validator. The download may still be billed.')}
   await saveRun(storage,run);
   // Reissue only the next offset after a fully saved result; an interrupted request loses approval, never repeats a paid download.
   if(batch&&batch.offset+1<batch.items.length&&state.day===day()&&Date.now()<batch.expires){state.ticket={...batch,offset:batch.offset+1};await storage.put('futuresBudget',state)}
   return {futuresVersion:1,comparisonVersion:1,strategyRevision,campaignVersion,run:reportRun(run),batchNext:state.ticket?.items?state.ticket.offset:null,estimatedReserved:state.estimated,downloads:state.downloads,limits};}
  let comparison;try{comparison=compareFutures(input,500,tickSettings)}catch(e){throw new LabError('Data rejected by the replay validator. The download may still be billed.')}
  // No raw provider data stored or sent to the client. Private derived simulation only.
  const summary=comparison.portfolios[0];
  return {futuresVersion:1,comparisonVersion:1,strategyRevision,spec:t.spec,tickSettings,estimate:cost,estimatedReserved:state.estimated,downloads:state.downloads,missingEdges:input.missingEdges,result:summary,comparison,limits};
  }catch(e){if(run&&run.sessions[index].state==='reserved'){run.sessions[index].state='failed';run.sessions[index].reason='Download or simulation failed; data cost may have been billed.';await saveRun(storage,run)}throw e}
 }catch(e){return {error:e instanceof LabError?e.message:'Futures Lab unavailable. Check Databento usage before retrying.'}}
 finally{obj.futuresBusy=false}
}
