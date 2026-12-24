// V77.6 separate opt-in acquisition. Never writes a plan, evaluation ledger,
// forward result, candidate, trade or AI record. Only exact frozen real-data
// windows are retained, using existing immutable cache and shared daily budget.
import {collectionContext,openingSpec,validInput,protocol} from './research-forward.mjs';
import {cacheControl,cacheInfo,readCache,storeCache,fingerprint} from './futures-cache.mjs';
export const collectionActions=['futuresResearchCollectionStatus','futuresResearchCollectionAuthorize','futuresResearchCollectionPause'];
const keyFor=(id,p)=>'futuresResearchCollection:v1:'+id+':'+p;
const products=['MES','MNQ'], HOUR=3600000, DAY=24*HOUR;
const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
export const collectionLimits=Object.freeze({maxCents:600,maxPerWindowCents:10,checkIntervalMinutes:15});
const day=now=>new Date(now).toISOString().slice(0,10);
const current=(ctx,now)=>ctx?.j.status==='collecting'&&now<Date.parse(ctx.j.deadline);
const due=(ctx,now)=>ctx.p.dates.filter((d,i)=>!ctx.j.complete.includes(i)&&now>=Date.parse(openingSpec(ctx.p.product,d).end)+protocol.minimumAgeHours*HOUR);
const untouched=()=>({status:'disabled',maxCents:0,reservedCents:0,entries:[],message:'No automatic downloads authorized.'});
async function publicView(storage,ctx,job,cache,now){
 const other=ctx.p.product==='MES'?'MNQ':'MES',j=await storage.get(keyFor(ctx.p.sourceCampaign,other));
 const globalBlock=j?.pending||j?.status==='blocked'?other:null;
 return {collectionVersion:1,eligible:current(ctx,now)&&cache.enabled&&job.status!=='blocked'&&!job.pending&&!globalBlock,cache:cacheInfo(cache),job:{...job,status:current(ctx,now)?job.status:'inactive'},awaitingCache:current(ctx,now)?due(ctx,now):[],limits:collectionLimits,globalBlock};
}
export async function collectionCommand(storage,body,now=Date.now()){
 const {id,product}=body,ctx=await collectionContext(storage,id,product);
 assert(ctx,'Choose an activated frozen forward plan.');
 const key=keyFor(id,product),cache=await cacheControl(storage),job=await storage.get(key)??untouched();
 if(body.action===collectionActions[0])return publicView(storage,ctx,job,cache,now);
 assert(body.confirm===true&&body.collectionVersion===1,'Explicitly confirm the collection setting.');
 if(body.action===collectionActions[2]){
  assert(!job.pending&&job.status==='enabled','Collection is not running or requires billing review.');
  job.status='paused';job.message='Paused by operator. Forward evaluation is unchanged.';await storage.put(key,job);
 }else{
  assert(body.action===collectionActions[1]&&current(ctx,now)&&cache.enabled,'Active forward plan and enabled private cache required.');
  assert((await publicView(storage,ctx,job,cache,now)).eligible,'Interrupted/failed download may have been billed. Automatic collection remains blocked; inspect provider usage and cache manually.');
  assert(Number.isInteger(body.maxCents)&&body.maxCents>=job.reservedCents&&body.maxCents<=collectionLimits.maxCents,'Choose a total estimated allowance from already-reserved cents to $6.');
  // No automatic download on authorization; only scheduled ticks may purchase.
  Object.assign(job,{status:'enabled',maxCents:body.maxCents,authorizedAt:new Date(now).toISOString(),message:'Authorized for exact frozen windows only.',nextAt:0});
  await storage.put(key,job);
 }
 return publicView(storage,ctx,job,cache,now);
}
export async function collectionTick(storage,{estimate,download,limits},now=Date.now(),clock=()=>Date.now()){
 // No network after the fixed cutoff, outside weekday cron, or without opt-in.
 const c=await storage.get('futuresDirector:v2');if(c?.status!=='completed')return;
 const jobs=await Promise.all(products.map(async p=>({product:p,key:keyFor(c.id,p),job:await storage.get(keyFor(c.id,p))})));
 // Fail closed across both authorized collectors on any ambiguous reservation.
 if(jobs.some(({job})=>job?.pending||job?.status==='blocked'))return;
 for(const {product,key,job} of jobs){
  if(job?.status!=='enabled'||now<(job.nextAt??0))continue;
  const block=async(status,message)=>{Object.assign(job,{status,message});await storage.put(key,job)};
  try{
   const ctx=await collectionContext(storage,c.id,product);if(!current(ctx,now))continue;
   const cache=await cacheControl(storage);if(!cache.enabled){await block('paused','Private cache disabled.');return}
   const eligible=due(ctx,now);
   let spec=null,date=null;
   for(const d of eligible){
    const s=openingSpec(product,d),hit=await readCache(storage,cache,s);
    if(hit){if(!validInput(hit,s)){job.invalidCachedDates??=[];if(!job.invalidCachedDates.includes(d)){job.invalidCachedDates.push(d);job.message='Incomplete immutable cache for '+d+'; no replacement. Later dates may still be collected.';await storage.put(key,job)}}continue}
    if(job.entries.some(x=>x.date===d)){await block('blocked','An attempted date is no longer retained. Inspect provider usage; no repeat download.');return}
    spec=s;date=d;break;
   }
   if(!spec)continue;
   if(cache.keys.length>=cacheInfo(cache).capacity){await block('paused','Private cache is full; no download attempted. Do not purge an active forward cache.');return}
   const today=day(now),state=await storage.get('futuresBudget')??{};
   if(state.day!==today)Object.assign(state,{day:today,estimated:0,downloads:0,ticket:null});
   if(!Number.isFinite(state.estimated)||state.estimated<0||!Number.isInteger(state.downloads)||state.downloads<0){await block('paused','Invalid shared budget state.');return}
   if(state.downloads>=limits.maxDownloadsPerDay||state.estimated>=limits.maxEstimatedPerDay){job.nextAt=Date.parse(today+'T00:00:00Z')+DAY;job.message='Shared daily budget exhausted; waiting until next UTC day.';await storage.put(key,job);return}
   // Metadata estimate only, with no orders or AI. Round up to whole cents;
   // pricing is estimated by the provider, not a guarantee of the final bill.
   const cost=await estimate(spec),cents=Math.ceil(cost*100);
   assert(Number.isFinite(cost)&&cost>=0,'Invalid provider estimate.');
   if(cost>limits.maxEstimatedPerRun||cents>collectionLimits.maxPerWindowCents||job.reservedCents+cents>job.maxCents){await block('paused','Estimated allowance insufficient for '+date+'; no download attempted.');return}
   if(state.estimated+cents/100>limits.maxEstimatedPerDay+1e-12){job.nextAt=Date.parse(today+'T00:00:00Z')+DAY;job.message='Shared daily estimate limit; waiting until next UTC day.';await storage.put(key,job);return}
   const at=clock();
   if(day(at)!==today||!current(ctx,at)){job.nextAt=at+collectionLimits.checkIntervalMinutes*60000;await storage.put(key,job);return}
   // Reserve both budgets atomically BEFORE the provider request. A crash,
   // incomplete response or cache write failure never results in a retry.
   job.reservedCents+=cents;job.pending={date,cents,at:new Date(at).toISOString()};
   job.entries.push({...job.pending,status:'reserved'});job.nextAt=at+collectionLimits.checkIntervalMinutes*60000;
   state.estimated+=cents/100;state.downloads++;state.ticket=null;
   await storage.put({[key]:job,futuresBudget:state});
   try{
    const input=await download(spec);
    assert(validInput({input},spec)&&input.bars.every(b=>b.low>0&&b.volume>0&&[b.open,b.high,b.low,b.close].every(x=>Math.abs(x*4-Math.round(x*4))<1e-5)),'Provider returned an incomplete or invalid window.');
    assert(await storeCache(storage,cache,spec,input,await fingerprint(input)),'Unable to retain the downloaded window.');
    job.entries.at(-1).status='stored';job.pending=null;job.message='Retained '+date+'; evaluator will process it separately.';
    await storage.put(key,job);
   }catch{
    // Leave the durable reservation intact; no automatic retry even if no
    // charge ultimately appeared. Operator can manually investigate billing.
    const saved=await storage.get(key);if(saved){saved.status='blocked';saved.message='Download interrupted or incomplete for '+date+'; cost may have been billed. No automatic retry.';await storage.put(key,saved)}
   }
   return;
  }catch(e){
   const saved=await storage.get(key);
   if(saved?.pending){saved.status='blocked';saved.message='Reserved download not reconciled. No automatic retry.';await storage.put(key,saved)}
   else await block('paused','Collection stopped before download; check cache, estimate and provider availability.');
   return;
  }
 }
}
