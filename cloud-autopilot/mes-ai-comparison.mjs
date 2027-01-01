// Research-only. Pure data features and fixed schedule; never orders or data fetches.
import {futuresReplay} from './futures-replay.mjs';
import {cacheControl,discoveryCacheSpecs,readCache} from './futures-cache.mjs';
import {usage} from './decisions.mjs';
export const comparisonActions=['futuresAIComparisonStatus','futuresAIComparisonStop','futuresAIComparisonAdvance'];
const KEY='mesAIComparison:2027-01-01:v1',MODEL='gpt-4o-mini',MAX=100,RESERVE=1,MAX_OUTPUT=160;
const names=['SMA cross','Strict VWAP','Regime selector','Three-candle reversal','Three-candle continuation'];
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const sgn=x=>Math.sign(x);
const valid=b=>b.every((x,i)=>!x.synthetic&&x.volume>0&&[x.open,x.high,x.low,x.close,x.volume].every(Number.isFinite)&&x.high>=Math.max(x.open,x.close)&&x.low<=Math.min(x.open,x.close)&&(!i||Date.parse(x.time)-Date.parse(b[i-1].time)===60000)&&x.instrumentId===b[0].instrumentId);
export const validateInput=x=>{try{if(x.product!=="MES"||x.source!=="databento"||!valid(x.bars)||x.bars.length<60||x.bars.length>120)return false;futuresReplay(x,{strategyId:"aiShadow",research:{direction:"both",period:"all",range:30,aiSchedule:[]}});return true}catch{return false}};
export const checkpoints=b=>Array.from({length:Math.max(0,Math.ceil((b.length-31)/5))},(_,n)=>30+5*n).filter(i=>i<b.length-1);
const sma=(b,i,n)=>mean(b.slice(i-n+1,i+1).map(x=>x.close));
const vwap=(b,i)=>b.slice(0,i+1).reduce((s,x)=>s+(x.high+x.low+x.close)/3*x.volume,0)/b.slice(0,i+1).reduce((s,x)=>s+x.volume,0);
const tr=(b,i)=>Math.max(b[i].high-b[i].low,Math.abs(b[i].high-b[i-1].close),Math.abs(b[i].low-b[i-1].close));
const round=x=>Math.round(x*100)/100;
export function observation(b,i){
 const p=b.slice(0,i+1),c=p[i].close,t=.25,ref=p[i-30].close;
 // Relative derived features only, no raw vendor bars, timestamps, symbols or contract identifiers sent.
 const dif=p.slice(i-9,i+1).map(x=>round((x.close-x.open)/t));
 const travel=p.slice(i-29).reduce((s,x,j)=>s+Math.abs(x.close-p[i-30+j].close),0);
 const efficiency=travel?Math.abs(c-ref)/travel:0, recent=mean(Array.from({length:10},(_,j)=>tr(p,i-j))),prior=mean(Array.from({length:20},(_,j)=>tr(p,i-10-j)));
 return {bodyTicks:dif,return5:round((c-p[i-5].close)/t),return15:round((c-p[i-15].close)/t),return30:round((c-ref)/t),distanceVWAPTicks:round((c-vwap(p,i))/t),sma5minus15Ticks:round((sma(p,i,5)-sma(p,i,15))/t),atrTicks:round(mean(Array.from({length:14},(_,j)=>tr(p,i-j)))/t),efficiency:round(efficiency),volatilityRatio:prior?round(recent/prior):null,volumeRatio:round(mean(p.slice(i-4).map(x=>x.volume))/mean(p.slice(i-19,i-4).map(x=>x.volume))),minutesLeft:0 /* overwritten with the predeclared session length */};
}
export function candidateSignals(b,i){
 const p=b.slice(0,i+1),x=p[i],prev=sma(p,i-1,5)-sma(p,i-1,15),curr=sma(p,i,5)-sma(p,i,15),smaSide=prev<=0&&curr>0?1:prev>=0&&curr<0?-1:0;
 const level=vwap(p,i-1),current=vwap(p,i),slope=level-vwap(p,i-6),trend=sma(p,i,15),tick=.25;
 let w=slope>0&&p.slice(i-3,i).every((a,j)=>a.close>vwap(p,i-3+j))?1:slope<0&&p.slice(i-3,i).every((a,j)=>a.close<vwap(p,i-3+j))?-1:0;
 if(w===1&&(x.low>level+tick||x.low<level-4*tick||x.close<=Math.max(level,current,trend)||x.close<=x.open))w=0;
 if(w===-1&&(x.high<level-tick||x.high>level+4*tick||x.close>=Math.min(level,current,trend)||x.close>=x.open))w=0;
 const o=observation(p,i),dir=sgn(o.return30),r=o.volatilityRatio,e=o.efficiency;
 let regime=r===null||r>=1.8||r<=.55||!dir||e<.25?0:e>=.55?smaSide:w; if(regime!==dir)regime=0;
 const bodies=p.slice(i-2).map(z=>sgn(z.close-z.open)),three=bodies.every(s=>s===1)?1:bodies.every(s=>s===-1)?-1:0;
 return Object.fromEntries(names.map((n,j)=>[n,[smaSide,w,regime,-three,three][j]]));
}
export function makeReport(input,decisions){
 const expected=checkpoints(input.bars);
 if(decisions.length!==expected.length||decisions.some((d,j)=>d.i!==expected[j]||![-1,0,1].includes(d.direction)||typeof d.approveLong!=='boolean'||typeof d.approveShort!=='boolean'))throw Error('Incomplete or invalid model decisions');
 const maps=Object.fromEntries([...names.map(n=>['A '+n,[]]),...names.map(n=>['B AI-filtered '+n,[]]),['C Independent AI',[]],['D No trade',[]]]);
 for(const d of decisions){
  const candidates=candidateSignals(input.bars,d.i);
  for(const n of names){const side=candidates[n];if(side){maps['A '+n].push({i:d.i,side});if(side===1?d.approveLong:d.approveShort)maps['B AI-filtered '+n].push({i:d.i,side})}}
  if(d.direction)maps['C Independent AI'].push({i:d.i,side:d.direction});
 }
 return Object.entries(maps).map(([arm,aiSchedule])=>({arm,scenarios:[1,2].map(slipTicks=>{
  const r=futuresReplay(input,{strategyId:'aiShadow',research:{direction:'both',period:'all',range:30,aiSchedule},capital:500,margin:250,commission:1,slipTicks,stopTicks:12,targetTicks:24,maxDailyLoss:50,maxTrades:3});
  return {slipTicks,net:r.netPnl,trades:r.trades.length,wins:r.trades.filter(t=>t.pnl>0).length,drawdown:r.maxDrawdown,fees:r.fees,tradeJournal:r.trades};
 })}));
}
const system='Historical MES simulation only. From the supplied relative price and volume features, independently choose buy, sell or hold for a fixed 12 tick stop and 24 tick target. Also independently approve or reject a hypothetical long and short entry now. Prefer hold/reject unless evidence supports a favorable opportunity after costs. Do not infer future data; no external tools. Return brief concrete rationale. Do not set risk or submit orders.';
const schema={type:'object',additionalProperties:false,properties:{action:{type:'string',enum:['buy','sell','hold']},approveLong:{type:'boolean'},approveShort:{type:'boolean'},reason:{type:'string'}},required:['action','approveLong','approveShort','reason']};
export function requestFor(b,i){const f=observation(b,i);f.minutesLeft=b.length-1-i;return {model:MODEL,store:false,temperature:0,max_output_tokens:MAX_OUTPUT,service_tier:'default',input:[{role:'system',content:system},{role:'user',content:JSON.stringify(f)}],text:{format:{type:'json_schema',name:'mes_shadow',strict:true,schema}}}}
const local=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function manifest(c){const seen=new Set();return discoveryCacheSpecs(c).filter(s=>s.product==='MES'&&local.format(new Date(s.start))==='08:30'&&Date.parse(s.end)-Date.parse(s.start)>=60*60000&&Date.parse(s.end)-Date.parse(s.start)<=120*60000).sort((a,b)=>b.start.localeCompare(a.start)||b.end.localeCompare(a.end)).filter(s=>{const day=s.start.slice(0,10);if(seen.has(day))return false;seen.add(day);return true}).slice(0,30)}
export async function comparisonStatus(storage){return await storage.get(KEY)??{status:'not_started',reservedCents:0,cost:0,sessions:[]}}
export async function comparisonStop(storage){const j=await comparisonStatus(storage);j.status='stopped';await storage.put(KEY,j);return j}
export async function comparisonTick(storage,env,{autoStart=false,fetcher=fetch}={}){
 let j=await comparisonStatus(storage);
 if(j.status==='not_started'){
  if(!autoStart)return j;
  const sessions=[];let checked=0,invalid=0;
  try{const c=await cacheControl(storage);for(const spec of manifest(c)){if(sessions.length>=5)break;checked++;try{const row=await readCache(storage,c,spec);if(row&&validateInput(row.input))sessions.push({spec,dataId:row.dataId,decisions:[],result:null});else invalid++}catch{invalid++}}}catch{j={status:'blocked',reason:'Private cache preflight failed',reservedCents:0,cost:0,sessions:[]};await storage.put(KEY,j);return j}
  j={status:sessions.length?'running':'blocked',reason:sessions.length?'':'No complete cached MES opening sessions',model:MODEL,checked,invalid,reservedCents:0,cost:0,attempts:[],sessions,createdAt:Date.now()};await storage.put(KEY,j);
 }
 if(j.status!=='running'||!autoStart)return j;
 // Durable reservation survives abrupt interruption; no retry or fallback on uncertain usage.
 if(j.attempts.some(a=>a.status==='reserved')){j.status='blocked';j.reason='Unresolved AI reservation';await storage.put(KEY,j);return j}
 if(!env.OPENAI_API_KEY){j.status='blocked';j.reason='Missing AI key';await storage.put(KEY,j);return j}
 const s=j.sessions.find(x=>!x.result);
 if(!s){j.status='complete';await storage.put(KEY,j);return j}
 const row=await readCache(storage,await cacheControl(storage),s.spec);
 if(!row||row.dataId!==s.dataId||!validateInput(row.input)){j.status='blocked';j.reason='Cached input changed or missing';await storage.put(KEY,j);return j}
 const b=row.input.bars,cp=checkpoints(b);
 if(s.decisions.length===cp.length){s.result=makeReport(row.input,s.decisions);if(j.sessions.every(x=>x.result))j.status='complete';await storage.put(KEY,j);return j}
 if(j.reservedCents+RESERVE>MAX){j.status='budget_exhausted';await storage.put(KEY,j);return j}
 const i=cp[s.decisions.length],req=requestFor(b,i);
 // Bounded text only; $0.01 reservations are deliberately conservative for small requests.
 if(new TextEncoder().encode(JSON.stringify(req)).length>6000){j.status='blocked';j.reason='Request too large';await storage.put(KEY,j);return j}
 const a={dataId:s.dataId,i,status:'reserved',reservedCents:RESERVE};j.attempts.push(a);j.reservedCents+=RESERVE;await storage.put(KEY,j);
 try{
  const r=await fetcher('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify(req),redirect:'manual',signal:AbortSignal.timeout(18000)});
  if(!r.ok)throw Error('AI request unsuccessful');
  const payload=await r.json(),u=usage(payload,MODEL);a.usage=u;
  if(u.cost===null||u.input>6000||u.output>MAX_OUTPUT||u.cost*100>RESERVE||!/^gpt-4o-mini(?:-\d{4}-\d{2}-\d{2})?$/.test(u.model))throw Error('Unverified AI usage');
  j.cost+=u.cost;
  const x=JSON.parse(payload.output?.flatMap(o=>o.content||[]).find(c=>c.type==='output_text')?.text||'{}');
  if(!['buy','sell','hold'].includes(x.action)||typeof x.approveLong!=='boolean'||typeof x.approveShort!=='boolean'||typeof x.reason!=='string'||x.reason.length>500)throw Error('Invalid model response');
  s.decisions.push({i,direction:x.action==='buy'?1:x.action==='sell'?-1:0,approveLong:x.approveLong,approveShort:x.approveShort,reason:x.reason});a.status='complete';
 }catch(e){j.status='blocked';j.reason='AI request not safely completed; no automatic retry';a.status='failed_or_uncertain'}
 await storage.put(KEY,j);return j;
}
