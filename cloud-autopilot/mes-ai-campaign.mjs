// Frozen V79.2 study: new cached MES dates only, no market-data calls or order routes.
import {scoreRequest,scoreReport,scoreStatus,scoreSpecs} from './mes-ai-score.mjs';
import {comparisonStatus,checkpoints,validateInput} from './mes-ai-comparison.mjs';
import {lunaStatus,lunaUsage} from './mes-ai-luna.mjs';
import {cacheControl,readCache,fingerprint} from './futures-cache.mjs';
export const campaignActions=['futuresMESCampaignStatus','futuresMESCampaignStop','futuresMESCampaignSession'];
export const campaignKey='mesAIComparison:2027-01-02:score-v3';
export const campaignAdvance='futuresMESCampaignTick';
const N=30, LIMIT=1000000, RESERVE=10000, MAX_ATTEMPTS=630; // integer microdollars, $1 total
const sessionKey=i=>campaignKey+':session:'+i;
const terminal=new Set(['complete','blocked','stopped','budget_exhausted']);
const prior=async s=>Promise.all([comparisonStatus(s),lunaStatus(s),scoreStatus(s),scoreStatus(s,true)]);
const blank=()=>({status:'not_started',protocol:'score-v3',model:'gpt-6-luna',targetSessions:N,primaryThreshold:65,minScoreGap:10,diagnosticThresholds:[55,75],budgetMicrodollars:LIMIT,chargedMicrodollars:0,uncertainMicrodollars:0,cost:0,reservedCents:0,attemptCount:0,accepted:0,sessions:[],capitalModel:{referenceCapital:500,assumedMargin:250,entryCommission:1,smallAccounts:[100,200],minimumModeledEntryEquity:251,note:'Both small accounts fail modeled margin gate; not a broker margin quote or live-trading recommendation.'}});
function aggregate(j){
 const map=new Map();
 for(const x of j.sessions.filter(x=>x.result).sort((a,b)=>a.spec.start.localeCompare(b.spec.start)))for(const arm of x.result)for(const r of arm.scenarios){
  const key=arm.arm+":"+r.slipTicks;
  const a=map.get(key)??{arm:arm.arm,slipTicks:r.slipTicks,sessions:0,net:0,trades:0,wins:0,fees:0,worstSessionDrawdown:0,sessionCloseDrawdown:0,peak:0};
  a.sessions++;a.net+=r.net;a.trades+=r.trades;a.wins+=r.wins;a.fees+=r.fees;a.worstSessionDrawdown=Math.max(a.worstSessionDrawdown,r.drawdown);a.peak=Math.max(a.peak,a.net);a.sessionCloseDrawdown=Math.max(a.sessionCloseDrawdown,a.peak-a.net);map.set(key,a);
 }
 return [...map.values()].map(({peak,...a})=>({...a,winRate:a.trades?a.wins/a.trades:null}));
}
export async function campaignStatus(s){return await s.get(campaignKey)??blank()}
export async function campaignSession(s,i){const j=await campaignStatus(s);return Number.isInteger(i)&&i>=0&&i<j.sessions.length?await s.get(sessionKey(i))??{status:'pending'}:{error:'Invalid session'};}
export async function campaignStop(s){const j=await campaignStatus(s);if(!terminal.has(j.status)){j.status='stopped';await s.put(campaignKey,j)}return j}
function parse(p,i){
 if(p?.status!=='completed'||!Array.isArray(p.output)||p.output.some(x=>!Array.isArray(x?.content)))throw Error('incomplete');
 const o=p.output.flatMap(x=>x.content);
 if(o.length!==1||o[0]?.type!=='output_text')throw Error('unexpected_output');
 const d=JSON.parse(o[0].text);
 if(!d||Object.keys(d).sort().join(',')!=='longScore,reason,shortScore'||![d.longScore,d.shortScore].every(x=>Number.isInteger(x)&&x>=0&&x<=100)||typeof d.reason!=='string'||!d.reason.trim()||d.reason.length>500)throw Error('invalid_score');
 return {i,...d};
}
export async function campaignTick(s,env,{fetcher=fetch}={}){
 let j=await campaignStatus(s);
 if(env.MES_AI_SCORE_CAMPAIGN_20270102!=='YES'||terminal.has(j.status))return j;
 const finish=async(status,reason)=>{j.status=status;j.reason=reason;await s.put(campaignKey,j);return j};
 if(j.status==='not_started'){
  const old=await prior(s);
  if(old[0].status!=='complete'||old[1].status!=='complete'||!['complete','blocked'].includes(old[2].status)||old[3].status!=='complete'||old.some(x=>x.attempts?.some(a=>a.status==='reserved')))return finish('blocked','Prior studies must be settled before the new campaign');
  const c=await cacheControl(s);
  for(const spec of scoreSpecs(c,old.flatMap(x=>x.sessions),500)){
   if(j.sessions.length===N)break;
   try{const r=await readCache(s,c,spec);if(r&&validateInput(r.input)&&r.input.bars.length===120&&checkpoints(r.input.bars).length===18)j.sessions.push({spec,dataId:r.dataId,accepted:0,result:null})}catch{}
  }
  if(j.sessions.length!==N)return finish('blocked','Fewer than 30 valid disjoint cached MES opening sessions; no paid data or AI requested');
  j.priorFingerprints=await Promise.all(old.map(fingerprint));j.status='running';j.createdAt=Date.now();await s.put(campaignKey,j);
 }
 if(!env.OPENAI_API_KEY)return finish('blocked','Missing AI key');
 if(!Array.isArray(j.priorFingerprints)||JSON.stringify(await Promise.all((await prior(s)).map(fingerprint)))!==JSON.stringify(j.priorFingerprints))return finish('blocked','Prior journals changed');
 if(![j.chargedMicrodollars,j.uncertainMicrodollars,j.attemptCount,j.accepted].every(x=>Number.isSafeInteger(x)&&x>=0)||j.chargedMicrodollars+j.uncertainMicrodollars>LIMIT||j.accepted!==j.sessions.reduce((n,x)=>n+x.accepted,0))return finish('blocked','Journal accounting failed');
 const idx=j.sessions.findIndex(x=>!x.result);if(idx<0)return finish('complete','');
 const summary=j.sessions[idx];let row;
 try{row=await readCache(s,await cacheControl(s),summary.spec)}catch{return finish('blocked','Cache unavailable')}
 if(!row||row.dataId!==summary.dataId||!validateInput(row.input)||row.input.bars.length!==120)return finish('blocked','Frozen cache missing or changed');
 const cp=checkpoints(row.input.bars);const log=await s.get(sessionKey(idx))??{spec:summary.spec,dataId:summary.dataId,decisions:[],attempts:[]};
 const save=()=>s.put({[campaignKey]:j,[sessionKey(idx)]:log});
 if(log.dataId!==summary.dataId||log.decisions.length!==summary.accepted||log.decisions.some((d,i)=>d.i!==cp[i])||log.attempts.filter(a=>a.status==='complete').length!==log.decisions.length)return finish('blocked','Session journal integrity failed');
 // An unknown prior request retains its full reservation. Never replay it blindly.
 if(log.attempts.at(-1)?.status==='reserved'){log.attempts.at(-1).status='interrupted';j.status='blocked';j.reason='Interrupted request; full reservation retained';await save();return j}
 if(log.decisions.length===cp.length){
  const {result}=scoreReport(row.input,log.decisions);log.result=result;
  summary.result=result.map(a=>({arm:a.arm,scenarios:a.scenarios.map(({tradeJournal,...r})=>r)}));
  j.aggregate=aggregate(j);
  if(j.sessions.every(x=>x.result))j.status='complete';
  await save();return j;
 }
 if(j.attemptCount>=MAX_ATTEMPTS||j.chargedMicrodollars+j.uncertainMicrodollars+RESERVE>LIMIT)return finish('budget_exhausted','Hard request or dollar ceiling reached');
 const i=cp[log.decisions.length],req=scoreRequest(row.input.bars,i);
 if(new TextEncoder().encode(JSON.stringify(req)).length>6000)return finish('blocked','Request too large');
 const a={i,status:'reserved',reservedMicrodollars:RESERVE};log.attempts.push(a);j.attemptCount++;j.uncertainMicrodollars+=RESERVE;j.reservedCents=(j.chargedMicrodollars+j.uncertainMicrodollars)/10000;await save();
 let stage='transport';
 try{
  const r=await fetcher('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify(req),redirect:'manual',signal:AbortSignal.timeout(18000)});
  if(!r.ok){stage='http';a.httpStatus=r.status;throw Error('http')}
  stage='response_json';const p=await r.json();stage='usage_validation';const u=lunaUsage(p);const charge=Math.ceil(u.cost*1e6);
  if(charge>RESERVE)throw Error('unverified charge');
  a.usage=u;a.chargedMicrodollars=charge;j.chargedMicrodollars+=charge;j.uncertainMicrodollars-=RESERVE;j.cost=j.chargedMicrodollars/1e6;
  stage='score_validation';const d=parse(p,i);log.decisions.push(d);a.status='complete';summary.accepted++;j.accepted++;j.failuresInRow=0;
 }catch(e){
  a.status='failed';a.failureStage=stage;a.errorName=String(e?.name).slice(0,40);j.failuresInRow=(j.failuresInRow||0)+1;
  // Only independently bounded, transient failures may retry on a later tick.
  const retry=stage==='transport'||stage==='response_json'||stage==='score_validation'||(stage==='http'&&([408,409,429].includes(a.httpStatus)||a.httpStatus>=500));
  if(!retry||j.failuresInRow>=3){j.status='blocked';j.reason='AI response or usage failed validation; reservations retained where uncertain'}
 }
 j.reservedCents=(j.chargedMicrodollars+j.uncertainMicrodollars)/10000;await save();return j;
}
