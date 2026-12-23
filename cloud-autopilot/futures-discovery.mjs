// V77.0: autonomous, cache-only, deterministic hypothesis discovery.
// This module intentionally has no network, broker, AI-provider or paid-data calls.
import {futuresReplay,limitStrategyId} from './futures-replay.mjs';
import {defaultTickSettings} from './futures-rules.mjs';
import {cacheControl,discoveryCacheSpecs,readCache,fingerprint} from './futures-cache.mjs';
export const discoveryVersion=1;
export const discoveryActions=['futuresDiscoveryStatus','futuresDiscoveryStart','futuresDiscoveryPause','futuresDiscoveryResume','futuresDiscoveryCancel'];
const KEY='futuresDiscovery:v1',PREFIX='futuresDiscovery:v1:';
const err=(ok,msg)=>{if(!ok)throw Error(msg)};
const products=['MES','MNQ'];
const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});
const timeFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const key=(id,product,i)=>PREFIX+id+':'+product+':'+String(i).padStart(4,'0');
const blank=()=>({sessions:0,trades:0,wins:0,gains:0,losses:0,pnl:0,squares:0,fees:0,peak:0,drawdown:0,maxDailyDrawdown:0,overshoots:0,longs:0,shorts:0,riskRejected:0});
const limits=Object.freeze({minTrainingDays:50,minEvaluationDays:20,minTrainingTrades:20,minEvaluationTrades:20,minTotalTrades:100,minProfitFactor:1.3,minHoldoutScoreSE:2,trainingSE:3.5,maxSimulatedDailyLoss:50,maxTrades:3,capital:500,maxCampaignDrawdown:150,maxCandidates:180});
export function discoveryCandidates(){
 const candidates=[];
 const add=(strategy,stop,target,direction='both',period='all',range=30,extra={})=>{
  const tickSettings={...defaultTickSettings,fixedStop:stop,fixedTarget:target,maxDailyLoss:50,maxTrades:3,...extra};
  const id=[strategy,stop,target,direction,period,range,extra.atrMultiplier??'',extra.atrRewardRatio??'',extra.crtMaxStop??''].join(':');
  if(!candidates.some(x=>x.id===id))candidates.push({id,strategy,tickSettings,filter:{direction,period,range}});
 };
 for(const strategy of ['sma','ema','vwap','vwapBounce','vwapBounceRelaxed','momentum',limitStrategyId,'openingRange','rangeReversion']){
  for(const stop of [8,12,20])for(const ratio of [1.5,2,3])add(strategy,stop,Math.round(stop*ratio));
  for(const direction of ['long','short'])add(strategy,12,24,direction);
  for(const period of ['early','late'])add(strategy,12,24,'both',period);
 }
 for(const strategy of ['regime','adaptive']){
  for(const atrMultiplier of [1,1.5,2])for(const atrRewardRatio of [1.5,2,3])add(strategy,12,24,'both','all',30,{atrMultiplier,atrRewardRatio});
  for(const direction of ['long','short'])add(strategy,12,24,direction);
 }
 for(const range of [15,45])for(const strategy of ['openingRange','rangeReversion'])add(strategy,12,24,'both','all',range);
 for(const crtMaxStop of [12,24,32])add('crt',12,24,'both','all',30,{crtMaxStop});
 err(candidates.length<=limits.maxCandidates,'Candidate grid exceeds the hard cap.');
 return candidates;
}
export function discoveryPlans(specs){
 const plans={};
 // A single canonical 2h opening window per product/day. Exact matching;
 // no overlapping windows, duplicate day weighting, or synthetic data.
 for(const product of products){
  const dates=new Map();
  for(const s of specs){
   if(s.product!==product||Date.parse(s.end)-Date.parse(s.start)!==7200000||timeFormat.format(new Date(s.start))!=='08:30')continue;
   const d=dayFormat.format(new Date(s.start));if(!dates.has(d))dates.set(d,s);
  }
  const ordered=[...dates.entries()].sort((a,b)=>a[0].localeCompare(b[0]));
  const n=ordered.length,a=Math.floor(n*.6),b=Math.floor(n*.8);
  plans[product]=ordered.map(([date,spec],i)=>({date,spec,phase:i<a?'training':i<b?'validation':'holdout'}));
 }
 return plans;
}
function summarize(result){
 const trades=result.trades;
 return {pnl:result.netPnl,trades:trades.length,wins:trades.filter(x=>x.pnl>0).length,gains:trades.reduce((s,x)=>s+Math.max(0,x.pnl),0),losses:trades.reduce((s,x)=>s+Math.max(0,-x.pnl),0),fees:result.fees,drawdown:result.maxDrawdown,overshoot:result.netPnl<-50||result.minEquity<limits.capital-50,longs:trades.filter(x=>x.side==='long').length,shorts:trades.filter(x=>x.side==='short').length,riskRejected:result.diagnostics.discoveryRiskRejected??0};
}
export function addResult(m,r){
 m.sessions++;m.trades+=r.trades;m.wins+=r.wins;m.gains+=r.gains;m.losses+=r.losses;m.pnl+=r.pnl;m.squares+=r.pnl*r.pnl;m.fees+=r.fees;m.peak=Math.max(m.peak,m.pnl);m.drawdown=Math.max(m.drawdown,m.peak-m.pnl);m.maxDailyDrawdown=Math.max(m.maxDailyDrawdown,r.drawdown);m.overshoots+=r.overshoot?1:0;m.longs+=r.longs;m.shorts+=r.shorts;m.riskRejected+=r.riskRejected;return m;
}
export function metrics(m,penalty=2){
 const mean=m.sessions?m.pnl/m.sessions:null;
 const se=m.sessions>1?Math.sqrt(Math.max(0,(m.squares-m.pnl*m.pnl/m.sessions)/(m.sessions-1))/m.sessions):null;
 return {...m,mean,score:se===null?null:mean-penalty*se,profitFactor:m.losses?m.gains/m.losses:null,winRate:m.trades?m.wins/m.trades:null};
}
function eligible(m,stage){
 const training=stage==='training',x=metrics(m,training?limits.trainingSE:limits.minHoldoutScoreSE);
 return x.sessions>=(training?limits.minTrainingDays:limits.minEvaluationDays)&&x.trades>=(training?limits.minTrainingTrades:limits.minEvaluationTrades)&&x.pnl>0&&x.score>0&&x.losses>0&&x.profitFactor>=limits.minProfitFactor&&x.overshoots===0&&x.drawdown<=limits.maxCampaignDrawdown;
}
function runCandidate(input,c,stress=false){return futuresReplay(input,{capital:limits.capital,strategyId:c.strategy,tickSettings:c.tickSettings,research:c.filter,slipTicks:stress?2:1})}
function makeState(plans,now){
 const candidates=discoveryCandidates();
 const jobs={};
 for(const product of products){
  const plan=plans[product];
  const sufficient=plan.filter(x=>x.phase==='training').length>=limits.minTrainingDays&&plan.filter(x=>x.phase==='validation').length>=limits.minEvaluationDays&&plan.filter(x=>x.phase==='holdout').length>=limits.minEvaluationDays;
  jobs[product]={count:plan.length,next:0,status:sufficient?'pending':'insufficient-cache',training:Object.fromEntries(candidates.map(c=>[c.id,blank()])),selected:null,validation:blank(),validationStress:blank(),holdout:blank(),holdoutStress:blank()};
 }
 return {id:crypto.randomUUID(),version:discoveryVersion,created:now,status:products.some(p=>jobs[p].status==='pending')?'running':'insufficient-cache',jobs,candidates:candidates.length,mode:'cache-only',message:'Historical exploration only. No broker or paid data calls.'};
}
function report(j){
 if(!j)return {discoveryVersion,job:null,limits};
 return {discoveryVersion,limits,job:{id:j.id,version:j.version,created:j.created,status:j.status,mode:j.mode,candidates:j.candidates,message:j.message,products:products.map(product=>{
  const p=j.jobs[product],leaders=Object.entries(p.training).map(([id,m])=>({id,...metrics(m,limits.trainingSE)})).sort((a,b)=>(b.score??-Infinity)-(a.score??-Infinity)||a.id.localeCompare(b.id)).slice(0,5);
  return {product,count:p.count,next:p.next,excluded:p.excluded??0,status:p.status,selected:p.selected,leaders,validation:metrics(p.validation),validationStress:metrics(p.validationStress),holdout:metrics(p.holdout),holdoutStress:metrics(p.holdoutStress)};
 })}};
}
async function initialize(storage){
 const control=await cacheControl(storage),plans=discoveryPlans(discoveryCacheSpecs(control)),j=makeState(plans,Date.now());
 // The immutable plans and mutable status are atomically registered.
 j.policyId=await fingerprint({version:discoveryVersion,candidates:discoveryCandidates(),limits});
 await storage.put({[KEY]:j,[PREFIX+j.id+':plans']:plans});
 return j;
}
export async function discoveryCommand(storage,body){
 let j=await storage.get(KEY);
 if(body.action==='futuresDiscoveryStatus')return report(j);
 err(body.confirm===true&&body.discoveryVersion===discoveryVersion,'Explicitly confirm the current discovery campaign.');
 if(body.action==='futuresDiscoveryStart'){
  err(!j||['cancelled','insufficient-cache','completed','failed'].includes(j.status),'A campaign is already registered; pause or resume it instead.');
  // One run of this frozen policy. Repeated starts after completed would turn
  // consumed holdout sessions into reusable validation. Cancelled or failed
  // runs are also not silently reset; a future version must register new data.
  err(!j||j.status==='insufficient-cache'&&products.every(p=>j.jobs[p].next===0),'This frozen campaign has already been registered. Do not reuse its holdout.');
  return report(await initialize(storage));
 }
 err(j&&j.id===body.id,'Discovery campaign not found.');
 if(body.action==='futuresDiscoveryPause'){err(j.status==='running','Campaign is not running.');j.status='paused'}
 else if(body.action==='futuresDiscoveryResume'){err(j.status==='paused','Campaign is not paused.');j.status='running'}
 else if(body.action==='futuresDiscoveryCancel'){err(['running','paused'].includes(j.status),'Campaign is not active.');j.status='cancelled'}
 else throw Error('Unknown discovery action.');
 await storage.put(KEY,j);return report(j);
}
export async function discoveryBlocksPurge(storage){
 const j=await storage.get(KEY);return !!j&&['running','paused'].includes(j.status);
}
export async function discoveryTick(storage,{autoStart=false}={}){
 let j=await storage.get(KEY);
 if(!j){if(!autoStart)return null;j=await initialize(storage)}
 if(j.status!=='running')return report(j);
 const plans=await storage.get(PREFIX+j.id+':plans');
 try{
  err(plans,'Immutable discovery plan missing.');
  const product=products.find(p=>['pending','training','validation','holdout'].includes(j.jobs[p].status));
  if(!product){j.status='completed';await storage.put(KEY,j);return report(j)}
  const p=j.jobs[product],plan=plans[product],row=plan[p.next];
  if(!row){p.status='completed';await storage.put(KEY,j);return report(j)}
  const candidates=discoveryCandidates();
  err(candidates.length===j.candidates&&j.policyId===await fingerprint({version:discoveryVersion,candidates,limits}),'Registered discovery policy changed.');
  let choices;
  if(row.phase==='training'){p.status='training';choices=candidates}
  else{
   if(!p.selected){
    // Freeze one winner using training only. No validation bar is read unless a
    // candidate has passed the predeclared training gate.
    const ranked=candidates.filter(c=>eligible(p.training[c.id],'training')).sort((a,b)=>metrics(p.training[b.id],limits.trainingSE).score-metrics(p.training[a.id],limits.trainingSE).score||a.id.localeCompare(b.id));
    if(!ranked.length){p.status='no-training-edge';await storage.put(KEY,j);return report(j)}
    p.selected=ranked[0].id;p.status='validation';
    await storage.put(KEY,j);
   }
   if(row.phase==='holdout'&&p.status!=='holdout'){
    if(!eligible(p.validation,'evaluation')||!eligible(p.validationStress,'evaluation')){p.status='validation-rejected';await storage.put(KEY,j);return report(j)}
    p.status='holdout';await storage.put(KEY,j);
   }
   choices=candidates.filter(c=>c.id===p.selected);err(choices.length===1,'Frozen candidate missing.');
  }
  const control=await cacheControl(storage),hit=await readCache(storage,control,row.spec);
  err(hit,'Registered cached session missing; no paid fallback.');
  if(hit.input.missingEdges!==0||hit.input.bars.length!==120||hit.input.bars.some(b=>b.synthetic)){
   // Predeclared quality exclusion, before any strategy sees prices.
   const index=p.next;p.next++;p.excluded=(p.excluded??0)+1;
   if(p.next===plan.length)p.status='incomplete-holdout';
   await storage.put({[KEY]:j,[key(j.id,product,index)]:{date:row.date,phase:row.phase,dataId:hit.dataId,excluded:'Incomplete observed bars'}});
   return report(j);
  }
  const results=[];
  for(const c of choices){
   const base=runCandidate(hit.input,c),summary=summarize(base);
   if(row.phase==='training'){addResult(p.training[c.id],summary);results.push({id:c.id,...summary})}
   else{
    const stress=runCandidate(hit.input,c,true),stressed=summarize(stress);
    addResult(p[row.phase],summary);addResult(p[row.phase+'Stress'],stressed);
    results.push({id:c.id,...summary,stress:stressed,tradesDetail:base.trades,decisions:base.decisions,diagnostics:base.diagnostics});
   }
  }
  const index=p.next;p.next++;
  if(p.next===plan.length){
   const n=p.training[p.selected]?.trades??0;
   p.status=eligible(p.holdout,'evaluation')&&eligible(p.holdoutStress,'evaluation')&&n+p.validation.trades+p.holdout.trades>=limits.minTotalTrades?'historical-candidate':'holdout-rejected';
  }
  // Each recorded session and its aggregate progress commit together; a
  // retried or interrupted tick cannot double count a simulated session.
  await storage.put({[KEY]:j,[key(j.id,product,index)]:{date:row.date,phase:row.phase,dataId:hit.dataId,results}});
  return report(j);
 }catch(e){const durable=await storage.get(KEY);durable.status='failed';durable.message='Discovery stopped: '+String(e.message).slice(0,160);await storage.put(KEY,durable);return report(durable)}
}

export async function discoveryTrainingSeed(storage){
 const j=await storage.get(KEY);
 if(!j||!['completed','insufficient-cache','failed','cancelled'].includes(j.status))return null;
 const plans=await storage.get(PREFIX+j.id+':plans');
 if(!plans)return null;
 return {id:j.id,status:j.status,plans,products:Object.fromEntries(products.map(product=>{
  const p=j.jobs[product],trainingCount=plans[product].filter(x=>x.phase==='training').length;
  const leaders=Object.entries(p.training).map(([id,m])=>({id,...metrics(m,limits.trainingSE)})).sort((a,b)=>(b.score??-Infinity)-(a.score??-Infinity)||a.id.localeCompare(b.id)).slice(0,8);
  return [product,{leaders,status:p.status,evaluationTouched:p.next>trainingCount||!!p.selected}];
 }))};
}
