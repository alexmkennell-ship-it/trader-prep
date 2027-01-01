// Second, matched research campaign. Original GPT-4o mini journal is read-only.
import {comparisonStatus,requestFor,makeReport,validateInput,checkpoints} from './mes-ai-comparison.mjs';
import {cacheControl,readCache,fingerprint} from './futures-cache.mjs';
import {isLuna,responseOptions} from './ai-model.mjs';
import {usage} from './decisions.mjs';
export const lunaActions=['futuresMESLunaStatus','futuresMESLunaStop','futuresMESLunaAdvance'];
export const lunaKey='mesAIComparison:2027-01-01:luna-v1';
const MODEL='gpt-6-luna',MAX_CENTS=100,MAX_BYTES=6000,MAX_OUTPUT=160;
export function lunaRequest(b,i){
 const {temperature,model,...same}=requestFor(b,i);
 return {...same,model:MODEL,...responseOptions(MODEL)};
}
export function lunaUsage(payload){
 if(!isLuna(payload?.model))throw Error('Unexpected model');
 if(payload.service_tier!=null&&!['default','standard'].includes(payload.service_tier))throw Error('Unexpected processing tier');
 const u=usage(payload,MODEL);
 if(u.cost===null||!Number.isFinite(u.cost)||u.cost<0||u.input>MAX_BYTES||u.output>MAX_OUTPUT||u.cost*100>1)throw Error('Unverified Luna usage');
 const total=payload?.usage?.total_tokens;
 if(total!=null&&total!==u.input+u.output)throw Error('Inconsistent token totals');
 const reasoning=payload?.usage?.output_tokens_details?.reasoning_tokens;
 if(reasoning!=null&&reasoning!==0)throw Error('Unexpected reasoning tokens');
 return u;
}
function decision(payload,i){
 if(payload.status!=='completed')throw Error('Incomplete AI response');
 const output=payload.output?.flatMap(o=>o.content||[])||[];
 if(output.length!==1||output[0].type!=='output_text')throw Error('Unexpected output');
 const x=JSON.parse(output[0].text);
 if(!x||Object.keys(x).sort().join(',')!=='action,approveLong,approveShort,reason'||!['buy','sell','hold'].includes(x.action)||typeof x.approveLong!=='boolean'||typeof x.approveShort!=='boolean'||typeof x.reason!=='string'||!x.reason.trim()||x.reason.length>500)throw Error('Invalid model response');
 return {i,direction:x.action==='buy'?1:x.action==='sell'?-1:0,approveLong:x.approveLong,approveShort:x.approveShort,reason:x.reason};
}
export async function lunaStatus(storage){return await storage.get(lunaKey)??{status:'not_started',model:MODEL,reservedCents:0,cost:0,sessions:[]}}
export async function lunaStop(storage){const j=await lunaStatus(storage);j.status='stopped';await storage.put(lunaKey,j);return j}
export async function lunaTick(storage,env,{fetcher=fetch}={}){
 let j=await lunaStatus(storage);
 // A separately enabled and explicitly launched campaign, never a restart of baseline.
 if(env.MES_AI_LUNA_20270101!=='YES')return {...j,launchEnabled:false};
 const finish=async(status,reason)=>{j.status=status;j.reason=reason;await storage.put(lunaKey,j);return j};
 if(j.status==='not_started'){
  const original=await comparisonStatus(storage);
  // Wait without creating a terminal record if original experiment is unfinished.
  if(original.status!=='complete')return {...j,reason:'Original GPT-4o mini campaign must complete first'};
  if(original.model!=='gpt-4o-mini'||!Array.isArray(original.sessions)||!original.sessions.length||original.sessions.length>5||original.sessions.some(s=>!Array.isArray(s.result)))return {...j,reason:'Original baseline is invalid'};
  const sessions=[];let baselineFingerprint;
  try{
   const c=await cacheControl(storage);baselineFingerprint=await fingerprint(original);
   for(const s of original.sessions){
    const row=await readCache(storage,c,s.spec);
    if(!row||row.dataId!==s.dataId||!validateInput(row.input)||JSON.stringify(makeReport(row.input,s.decisions))!==JSON.stringify(s.result))throw Error('Unmatched baseline window');
    sessions.push({spec:s.spec,dataId:s.dataId,decisions:[],result:null});
   }
  }catch{return {...j,reason:'Baseline cache or replay does not match exactly'}}
  j={status:'running',reason:'',model:MODEL,baselineModel:original.model,baselineFingerprint,baselineCost:original.cost,reservedCents:0,cost:0,attempts:[],sessions,createdAt:Date.now()};
  await storage.put(lunaKey,j);
 }
 if(j.status!=='running')return j;
 if(j.attempts.some(a=>a.status==='reserved'))return finish('blocked','Unresolved AI reservation');
 if(!env.OPENAI_API_KEY)return finish('blocked','Missing AI key');
 const original=await comparisonStatus(storage);
 if(await fingerprint(original)!==j.baselineFingerprint)return finish('blocked','Original baseline changed');
 const s=j.sessions.find(x=>!x.result);
 if(!s)return finish('complete','');
 let row;try{row=await readCache(storage,await cacheControl(storage),s.spec)}catch{return finish('blocked','Cached input unavailable')}
 if(!row||row.dataId!==s.dataId||!validateInput(row.input))return finish('blocked','Cached input changed or missing');
 const b=row.input.bars,cp=checkpoints(b);
 if(s.decisions.length===cp.length){
  s.result=makeReport(row.input,s.decisions);if(j.sessions.every(x=>x.result))j.status='complete';await storage.put(lunaKey,j);return j;
 }
 if(j.reservedCents+1>MAX_CENTS)return finish('budget_exhausted','Reservation cap reached');
 const i=cp[s.decisions.length],req=lunaRequest(b,i);
 if(new TextEncoder().encode(JSON.stringify(req)).length>MAX_BYTES)return finish('blocked','Request too large');
 const a={dataId:s.dataId,i,status:'reserved',reservedCents:1};j.attempts.push(a);j.reservedCents++;await storage.put(lunaKey,j);
 try{
  const r=await fetcher('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify(req),redirect:'manual',signal:AbortSignal.timeout(18000)});
  if(!r.ok)throw Error('AI request unsuccessful');
  const payload=await r.json(),u=lunaUsage(payload);a.usage=u;j.cost+=u.cost;
  s.decisions.push(decision(payload,i));a.status='complete';
 }catch{a.status='failed_or_uncertain';return finish('blocked','AI request not safely completed; no automatic retry')}
 await storage.put(lunaKey,j);return j;
}
