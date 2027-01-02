// Isolated, predeclared scoring research. No data buys, orders, feedback into prompts, or model changes.
import {comparisonStatus,observation,checkpoints,validateInput,makeReport} from './mes-ai-comparison.mjs';
import {lunaStatus,lunaUsage} from './mes-ai-luna.mjs';
import {cacheControl,discoveryCacheSpecs,readCache,fingerprint} from './futures-cache.mjs';
import {futuresReplay} from './futures-replay.mjs';
export const scoreActions=['futuresMESScoreStatus','futuresMESScoreAdvance','futuresMESScoreStop','futuresMESScoreRepeatStatus','futuresMESScoreRepeatAdvance','futuresMESScoreRepeatStop'];
export const scoreKey='mesAIComparison:2027-01-01:score-v1';
export const scoreRepeatKey='mesAIComparison:2027-01-01:score-v2';
const MODEL='gpt-6-luna',CAP=90,primary=65,gap=10;
// score-v2 only: every retry spends its own one-cent reservation inside the same fresh $1.
const REPEAT_CAP=100,MAX_TRIES=3;
const retryable=a=>['transport','response_json','score_validation','interrupted'].includes(a.failureStage)||(a.failureStage==='http'&&([408,409,429].includes(a.httpStatus)||a.httpStatus>=500));
const uncertainReason='AI request not safely completed; no automatic retry';
const prompt='Historical MES research only. Rate the relative setup quality of a hypothetical long and short NOW, independently, with fixed 12-tick stop and 24-tick target and fees/slippage. Score each from 0 to 100: 0 poor, 25 weak, 50 mixed/neutral, 65 favorable, 80 strong, 100 exceptional. These are ordinal evidence scores, not probabilities. Use the whole scale honestly; do not default to zero merely because evidence is uncertain. Score both sides even when neither is favorable. No trade instruction. Brief rationale. No future information or outside tools.';
const schema={type:'object',additionalProperties:false,properties:{longScore:{type:'integer'},shortScore:{type:'integer'},reason:{type:'string'}},required:['longScore','shortScore','reason']};
export function scoreRequest(b,i){const f=observation(b,i);f.minutesLeft=b.length-1-i;return {model:MODEL,reasoning:{effort:'none'},store:false,max_output_tokens:160,service_tier:'default',input:[{role:'system',content:prompt},{role:'user',content:JSON.stringify(f)}],text:{format:{type:'json_schema',name:'mes_score',strict:true,schema}}}}
// Diagnosis only: names the rule a paid response broke. It never accepts or repairs a response.
function rejection(p){
 if(p?.status!=='completed')return 'incomplete_response';
 if(!Array.isArray(p.output)||p.output.some(x=>!x||!Array.isArray(x.content)))return 'unexpected_output';
 const o=p.output.flatMap(x=>x.content);if(o.length!==1||o[0]?.type!=='output_text')return 'unexpected_output';
 let d;try{d=JSON.parse(o[0].text)}catch{return 'invalid_json'}
 if(!d||Object.keys(d).sort().join(',')!=='longScore,reason,shortScore')return 'wrong_fields';
 if(!validScore(d.longScore)||!validScore(d.shortScore))return 'score_out_of_range';
 return typeof d.reason==='string'&&d.reason.length>500?'reason_too_long':'empty_reason';
}
const rejectedText=p=>String((Array.isArray(p?.output)?p.output:[]).flatMap(x=>x?.content||[]).map(x=>x?.text??x?.refusal??'').join('\n')).slice(0,2000);
const validScore=x=>Number.isInteger(x)&&x>=0&&x<=100;
function parse(payload,i){const o=payload?.output?.flatMap(x=>x.content||[])||[];if(payload?.status!=='completed'||o.length!==1||o[0].type!=='output_text')throw Error('Incomplete score');const d=JSON.parse(o[0].text);if(!d||Object.keys(d).sort().join(',')!=='longScore,reason,shortScore'||!validScore(d.longScore)||!validScore(d.shortScore)||typeof d.reason!=='string'||!d.reason.trim()||d.reason.length>500)throw Error('Invalid score');return {i,...d}}
function side(d,threshold){if(d.longScore>=threshold&&d.longScore-d.shortScore>=gap)return 1;if(d.shortScore>=threshold&&d.shortScore-d.longScore>=gap)return -1;return 0}
function replay(input,aiSchedule,slipTicks){const r=futuresReplay(input,{strategyId:'aiShadow',research:{direction:'both',period:'all',range:30,aiSchedule},capital:500,margin:250,commission:1,slipTicks,stopTicks:12,targetTicks:24,maxDailyLoss:50,maxTrades:3});return {slipTicks,net:r.netPnl,trades:r.trades.length,wins:r.trades.filter(t=>t.pnl>0).length,drawdown:r.maxDrawdown,fees:r.fees,tradeJournal:r.trades}}
export function scoreReport(input,decisions){const cp=checkpoints(input.bars);if(decisions.length!==cp.length||decisions.some((d,j)=>d.i!==cp[j]||!validScore(d.longScore)||!validScore(d.shortScore)))throw Error('Incomplete scores');
 const result=makeReport(input,decisions.map(d=>({i:d.i,direction:0,approveLong:false,approveShort:false}))).filter(a=>a.arm.startsWith('A ')||a.arm==='D No trade');
 for(const threshold of [55,primary,75]){const aiSchedule=decisions.map(d=>({i:d.i,side:side(d,threshold)})).filter(d=>d.side);result.push({arm:'Score '+threshold+(threshold===primary?' (primary)':' (diagnostic)'),scenarios:[1,2].map(s=>replay(input,aiSchedule,s))})}
 // Each hypothetical direction is replayed independently, not additive portfolio returns.
 const observations=decisions.flatMap(d=>[1,-1].map(dir=>{const score=dir===1?d.longScore:d.shortScore;return {i:d.i,side:dir,score,selected:side(d,primary)===dir,scenarios:[1,2].map(s=>{const r=replay(input,[{i:d.i,side:dir}],s);return {slipTicks:s,filled:r.trades===1,net:r.trades===1?r.net:null,reason:r.tradeJournal[0]?.reason??'not filled'}})}}));
 return {result,observations};
}
const local=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function scoreSpecs(c,used,limit=30){const days=new Set(used.map(s=>s.spec.start.slice(0,10)));const seen=new Set();return discoveryCacheSpecs(c).filter(s=>s.product==='MES'&&local.format(new Date(s.start))==='08:30'&&Date.parse(s.end)-Date.parse(s.start)===120*60000&&!days.has(s.start.slice(0,10))).sort((a,b)=>b.start.localeCompare(a.start)).filter(s=>{const day=s.start.slice(0,10);if(seen.has(day))return false;seen.add(day);return true}).slice(0,limit)}
export async function scoreStatus(storage,repeat=false){return await storage.get(repeat?scoreRepeatKey:scoreKey)??{status:'not_started',model:MODEL,cost:0,reservedCents:0,sessions:[],...(repeat?{protocol:'score-v2',priorCost:0}:{} )}}
export async function scoreStop(storage,repeat=false){const j=await scoreStatus(storage,repeat);if(j.status!=='complete'){j.status='stopped';await storage.put(repeat?scoreRepeatKey:scoreKey,j)}return j}
export async function scoreTick(storage,env,{fetcher=fetch,resume=false,repeat=false}={}){
 const key=repeat?scoreRepeatKey:scoreKey;
 let j=await scoreStatus(storage,repeat);if((repeat?env.MES_AI_SCORE_REPEAT_20270101:env.MES_AI_SCORE_20270101)!=='YES')return {...j,launchEnabled:false};
 const finish=async(status,reason)=>{j.status=status;j.reason=reason;await storage.put(key,j);return j};
 if(j.status==='not_started'||(repeat&&j.status==='queued')){
  let priorScore=null;
  if(repeat){
   priorScore=await scoreStatus(storage);
   if(priorScore.status==='running')return finish('queued','Waiting for the first score study to complete; no new requests');
   if(!['complete','blocked'].includes(priorScore.status)||priorScore.protocol!=='score-v1'||priorScore.model!==MODEL||priorScore.sessions.length!==5||priorScore.sessions.some(x=>!Array.isArray(x.decisions)||x.decisions.length>18)||priorScore.attempts?.some(a=>a.status==='reserved'))return finish('blocked','First score study must be complete or safely blocked before repeat; no requests made');
  }
  const orig=await comparisonStatus(storage),luna=await lunaStatus(storage);if(orig.status!=='complete'||luna.status!=='complete'||luna.model!==MODEL||await fingerprint(orig)!==luna.baselineFingerprint)return {...j,reason:'Both prior matched campaigns must be complete and intact'};
  const sessions=[];let checked=0,invalid=0;
  try{const c=await cacheControl(storage);for(const spec of scoreSpecs(c,[...orig.sessions,...luna.sessions,...(priorScore?.sessions||[])])){if(sessions.length===5)break;checked++;try{const row=await readCache(storage,c,spec);if(row&&validateInput(row.input)&&row.input.bars.length===120&&checkpoints(row.input.bars).length===18)sessions.push({spec,dataId:row.dataId,decisions:[],result:null,observations:null});else invalid++}catch{invalid++}}}catch{return finish('blocked','Private cache preflight failed')}
  if(sessions.length!==5)return finish('blocked','Fewer than five eligible disjoint cached opening sessions; no paid data requested');
  j={status:'running',reason:'',model:MODEL,protocol:repeat?'score-v2':'score-v1',primaryThreshold:primary,minScoreGap:gap,diagnosticThresholds:[55,75],priorFingerprint:await fingerprint(luna),priorCost:repeat?0:orig.cost+luna.cost,...(repeat?{priorScoreFingerprint:await fingerprint(priorScore),historicalPriorCost:orig.cost+luna.cost+priorScore.cost,budgetScope:'fresh $1',batchLimit:30,batchSize:30}:{}),cost:0,reservedCents:0,attempts:[],sessions,checked,invalid,createdAt:Date.now()};await storage.put(key,j);
 }
 // Only the explicit scheduler launch may recover exactly one failed request.
 const recovering=!repeat&&resume===true&&j.status==='blocked'&&j.reason===uncertainReason&&!j.recovery&&
  Array.isArray(j.attempts)&&j.attempts.length===j.reservedCents&&
  j.attempts.filter(a=>a.status==='failed_or_uncertain').length===1&&
  j.attempts.at(-1)?.status==='failed_or_uncertain'&&j.attempts.slice(0,-1).every(a=>a.status==='complete');
 if(repeat&&resume===true&&j.status==='batch_paused'&&j.batchLimit<REPEAT_CAP&&j.reservedCents===j.batchLimit){j.batchLimit=Math.min(REPEAT_CAP,j.batchLimit+30);j.status='running';j.reason='';await storage.put(key,j)}
 // Explicit launch may continue a repeat stopped by a failed request; saved decisions and reservations are kept.
 // Unverified usage is never resumable because its cost is unknown.
 if(repeat&&resume===true&&j.status==='blocked'&&j.reason===uncertainReason&&Array.isArray(j.attempts)&&j.attempts.at(-1)?.status==='failed_or_uncertain'&&j.attempts.at(-1).failureStage!=='usage_validation'&&!j.attempts.some(a=>a.status==='reserved')){j.status='running';j.reason='';j.failuresInRow=0;await storage.put(key,j)}
 if(j.status!=='running'&&!recovering)return j;
 // Before anything else: the journal must account for every attempt, reservation and saved decision.
 if(repeat&&(!Array.isArray(j.attempts)||j.attempts.length!==j.reservedCents||j.attempts.some(a=>a.reservedCents!==1)||j.attempts.filter(a=>a.status==='complete').length!==j.sessions.reduce((n,x)=>n+x.decisions.length,0)))return finish('blocked','Reservation integrity check failed; no request made');
 const failed=async(a,stage)=>{
  a.status='failed_or_uncertain';a.failureStage=stage;
  if(!repeat)return finish('blocked',uncertainReason);
  j.failuresInRow=(j.failuresInRow||0)+1;
  if(!retryable(a)||j.failuresInRow>=MAX_TRIES)return finish('blocked',uncertainReason);
  await storage.put(key,j);return j; // still running: the next one-minute alarm retries this checkpoint
 };
 // The lab mutex is held for the whole request, so a leftover reservation means the Worker restarted mid-request.
 if(repeat&&j.attempts.at(-1)?.status==='reserved')return failed(j.attempts.at(-1),'interrupted');
 if(j.attempts.some(a=>a.status==='reserved'))return finish('blocked','Unresolved AI reservation');
 if(!env.OPENAI_API_KEY)return finish('blocked','Missing AI key');
 if(repeat&&await fingerprint(await scoreStatus(storage))!==j.priorScoreFingerprint)return finish('blocked','First score journal changed');
 if(await fingerprint(await lunaStatus(storage))!==j.priorFingerprint)return finish('blocked','Prior Luna journal changed');
 const s=j.sessions.find(x=>!x.result);if(!s)return finish('complete','');
 let row;try{row=await readCache(storage,await cacheControl(storage),s.spec)}catch{return finish('blocked','Cached input unavailable')}
 if(!row||row.dataId!==s.dataId||!validateInput(row.input)||row.input.bars.length!==120)return finish('blocked','Cached input changed or missing');
 const cp=checkpoints(row.input.bars);
 if(s.decisions.length===cp.length){const r=scoreReport(row.input,s.decisions);s.result=r.result;s.observations=r.observations;if(j.sessions.every(x=>x.result))j.status='complete';await storage.put(key,j);return j}
 if(repeat&&j.batchLimit<REPEAT_CAP&&j.reservedCents>=j.batchLimit)return finish('batch_paused','30-request batch saved; explicit launch required for the next batch');
 const i=cp[s.decisions.length];
 if(recovering){
  const a=j.attempts.at(-1);
  if(a.dataId!==s.dataId||a.i!==i||j.sessions.reduce((n,x)=>n+x.decisions.length,0)!==j.attempts.length-1)return j;
 }
 if(j.reservedCents+1>(repeat?REPEAT_CAP:CAP+(recovering||j.recovery?1:0))||j.priorCost+(j.reservedCents+1)/100>1)return finish('budget_exhausted','Combined cap reached');
 const req=scoreRequest(row.input.bars,i);if(new TextEncoder().encode(JSON.stringify(req)).length>6000)return finish('blocked','Request too large');
 if(recovering){j.recovery={dataId:s.dataId,i,authorizedAt:Date.now(),originalAttempt:j.attempts.length-1};j.status='running';j.reason=''}
 const a={dataId:s.dataId,i,status:'reserved',reservedCents:1};j.attempts.push(a);j.reservedCents++;await storage.put(key,j);
 let stage='transport',p;const started=Date.now();try{const r=await fetcher('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify(req),redirect:'manual',signal:AbortSignal.timeout(18000)});if(!r.ok){a.httpStatus=r.status;stage='http';throw Error('AI request unsuccessful')}stage='response_json';p=await r.json();if(p?.status!=='completed')a.incompleteReason=String(p?.incomplete_details?.reason??p?.status).slice(0,60);stage='usage_validation';const u=lunaUsage(p);a.usage=u;j.cost+=u.cost;stage='score_validation';s.decisions.push(parse(p,i));a.status='complete';if(repeat)j.failuresInRow=0}catch(e){a.errorName=String(e?.name).slice(0,40);a.elapsedMs=Date.now()-started;if(stage==='score_validation'){try{a.rejection=rejection(p);if(repeat)a.rejectedText=rejectedText(p)}catch{a.rejection='unexpected_output'}}return failed(a,stage)}
 await storage.put(key,j);return j;
}

