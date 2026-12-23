// V77.1 research director; isolated from broker, data-download and stock paths.
// No model-generated executable code. No model gets validation/holdout data.
import {discoveryTrainingSeed,discoveryPlans,discoveryCandidates,addResult,metrics} from './futures-discovery.mjs';
import {cacheControl,discoveryCacheSpecs,readCache,fingerprint} from './futures-cache.mjs';
import {futuresReplay} from './futures-replay.mjs';
import {defaultTickSettings} from './futures-rules.mjs';
import {families,lookbacks,thresholds,stops,ratios,directions,periods,normalizeHypothesis,hypothesisId} from './director-rules.mjs';
import {usage} from './decisions.mjs';

export const directorVersion=1;
export const directorActions=['futuresDirectorStatus','futuresDirectorStart','futuresDirectorPause','futuresDirectorResume','futuresDirectorCancel'];
const products=['MES','MNQ'],KEY='futuresDirector:v1',PREFIX=KEY+':';
const model='gpt-6-luna',reservationCents=15,maxOutput=1600;
const limits=Object.freeze({rounds:3,batch:12,baselineDiagnostics:12,maxAIRequests:6,maxAuthorizationCents:100,minTraining:50,minEval:20,minTrainingTrades:20,minEvalTrades:20,minTotalTrades:100,trainingPenalty:4.2,evalPenalty:2,minPF:1.3,maxDrawdown:150,maxDailyLoss:50,maxTrades:3,capital:500});
export const researchNotes=Object.freeze([
 {title:'Opening range breakout (Holmberg, Lönnbark & Lundström, 2013)',doi:'10.1016/j.frl.2012.09.001',note:'Crude-oil futures paper motivates threshold breakouts; does not establish an MES/MNQ edge.'},
 {title:'Market intraday momentum (Gao et al., 2018)',doi:'10.1016/j.jfineco.2018.05.009',note:'ETF opening-to-closing momentum motivates directional hypotheses; this two-hour window cannot reproduce their full-day test.'},
 {title:'The Probability of Backtest Overfitting (Bailey et al.)',doi:'10.2139/ssrn.2326253',note:'Adaptive search increases selection bias. Treat all historical tests as exploration and require prospectively registered paper validation.'}
]);
const err=(ok,m)=>{if(!ok)throw Error(m)};
const blank=()=>({sessions:0,trades:0,wins:0,gains:0,losses:0,pnl:0,squares:0,fees:0,peak:0,drawdown:0,maxDailyDrawdown:0,overshoots:0,longs:0,shorts:0,riskRejected:0,diagnostics:{}});
const diagKeys=['discoveryEligibleBars','discoveryWarmupBars','discoveryPositionBars','discoveryLossGateBars','discoveryTradeCapBars','discoveryRawSignals','discoveryFilterRejected','discoveryEntryAttempts','discoveryEntryBlocked','discoveryRiskRejected','limitExpiredUntouched','limitRejectedRisk','trendRejected','retestRejected','rejectionRejected','riskRejected','entryRiskRejected','selectorNoSignal','selectorOpposite','selectorUnclear','selectorVolatility'];
const summarize=r=>({pnl:r.netPnl,trades:r.trades.length,wins:r.trades.filter(x=>x.pnl>0).length,gains:r.trades.reduce((s,x)=>s+Math.max(0,x.pnl),0),losses:r.trades.reduce((s,x)=>s+Math.max(0,-x.pnl),0),fees:r.fees,drawdown:r.maxDrawdown,overshoot:r.netPnl < -limits.maxDailyLoss||r.minEquity<limits.capital-limits.maxDailyLoss,longs:r.trades.filter(x=>x.side==='long').length,shorts:r.trades.filter(x=>x.side==='short').length,riskRejected:r.diagnostics.discoveryRiskRejected??0,diagnostics:Object.fromEntries(diagKeys.filter(k=>r.diagnostics[k]).map(k=>[k,r.diagnostics[k]]))});
function accumulate(m,r){addResult(m,r);for(const [k,v] of Object.entries(r.diagnostics))m.diagnostics[k]=(m.diagnostics[k]??0)+v}
export function directorRejections(m,training=true){
 const x=metrics(m,training?limits.trainingPenalty:limits.evalPenalty),fails=[];
 if(x.sessions<(training?limits.minTraining:limits.minEval))fails.push('insufficient sessions');
 if(x.trades<(training?limits.minTrainingTrades:limits.minEvalTrades))fails.push('insufficient trades');
 if(!(x.pnl>0))fails.push('nonpositive net P&L');
 if(!(x.score>0))fails.push('nonpositive conservative score');
 if(!(x.losses>0&&x.profitFactor>=limits.minPF))fails.push('profit factor');
 if(x.overshoots!==0)fails.push('risk overshoot');
 if(x.drawdown>limits.maxDrawdown)fails.push('drawdown');
 return fails;
}
const ranked=entries=>entries.map(e=>({...e,m:metrics(e.stats,limits.trainingPenalty),rejections:directorRejections(e.stats)})).sort((a,b)=>(b.m.score??-Infinity)-(a.m.score??-Infinity)||a.id.localeCompare(b.id));
const make=(family,lookback,threshold,stop,ratio,direction='both',period='all')=>normalizeHypothesis({family,lookback,threshold,stop,ratio,direction,period});
function baseline(){
 // A representative configuration from each legacy rule, including strict
 // VWAP/selector and limit fills so their rejection causes become measurable.
 const all=discoveryCandidates(),ids=[...new Set(all.map(c=>c.strategy))];
 return ids.slice(0,limits.baselineDiagnostics).map(s=>all.find(c=>c.strategy===s&&c.tickSettings.fixedStop===12&&c.tickSettings.fixedTarget===24&&c.filter.direction==='both'&&c.filter.period==='all')??all.find(c=>c.strategy===s)).map(c=>({id:'baseline:'+c.id,legacy:c,source:'V77 diagnostic baseline',stats:blank()}));
}
function execute(input,e,stress=false){
 if(e.legacy){const c=e.legacy;return summarize(futuresReplay(input,{capital:limits.capital,strategyId:c.strategy,tickSettings:c.tickSettings,research:c.filter,slipTicks:stress?2:1}))}
 const h=e.h;
 return summarize(futuresReplay(input,{capital:limits.capital,strategyId:'director',fast:1,slow:2,slipTicks:stress?2:1,tickSettings:{...defaultTickSettings,fixedStop:h.stop,fixedTarget:Math.round(h.stop*h.ratio),maxDailyLoss:limits.maxDailyLoss,maxTrades:limits.maxTrades},research:{direction:h.direction,period:h.period,range:30,hypothesis:h}}));
}
export function deterministicProposals(entries,round){
 // Round 1 deliberately diversifies signals rather than simply relaxing risk.
 // Later rounds mutate the best training candidates, prioritizing sparse
 // signals and cost/risk failures, with diverse new families as a fallback.
 const out=[],seen=new Set(entries.map(e=>e.id));
 const add=h=>{const id=hypothesisId(h);if(!seen.has(id)){seen.add(id);out.push(h)}};
 if(round>0){
  const best=ranked(entries.filter(e=>e.h)),familySeen=new Set();
  for(const e of best){
   const h=e.h;if(familySeen.has(h.family))continue;familySeen.add(h.family);
   const sparse=e.stats.trades<limits.minTrainingTrades,risk=e.stats.riskRejected>0;
   const n=lookbacks[Math.max(0,lookbacks.indexOf(h.lookback)-1)],t=thresholds[Math.max(0,thresholds.indexOf(h.threshold)-1)],stop=stops[Math.max(0,stops.indexOf(h.stop)-1)];
   add(make(h.family,sparse?n:h.lookback,sparse?t:h.threshold,risk?stop:h.stop,h.ratio,'both','all'));
   add(make(h.family,h.lookback,h.threshold,h.stop,ratios[(ratios.indexOf(h.ratio)+1)%ratios.length],e.stats.longs>e.stats.shorts?'long':'short',h.period));
   if(out.length>=limits.batch)break;
  }
 }
 for(const n of [10,20,5,30,15,45])for(const family of families){
  add(make(family,n,round===0?2:4,round===0?16:20,2));
  add(make(family,n,1,12,2.5));
 }
 return out.slice(0,limits.batch);
}
const compact=e=>({id:e.id,net:Math.round(e.stats.pnl*100)/100,trades:e.stats.trades,sessions:e.stats.sessions,score:metrics(e.stats,limits.trainingPenalty).score,overshoots:e.stats.overshoots,riskRejected:e.stats.riskRejected,diagnostics:e.stats.diagnostics,rejections:directorRejections(e.stats)});
const schema={type:'object',additionalProperties:false,required:['analysis','hypotheses'],properties:{analysis:{type:'string'},hypotheses:{type:'array',items:{type:'object',additionalProperties:false,required:['family','lookback','threshold','stop','ratio','direction','period'],properties:{family:{type:'string',enum:families},lookback:{type:'integer',enum:lookbacks},threshold:{type:'integer',enum:thresholds},stop:{type:'integer',enum:stops},ratio:{type:'number',enum:ratios},direction:{type:'string',enum:directions},period:{type:'string',enum:periods}}}}}};
export function proposalRequest(p,product,round){
 const system='You are a quantitative research director, not a trading agent. Suggest up to six novel, distinct hypotheses in the supplied fixed grammar. Analyze the aggregate training failures, especially low signal count, entry filters, risk rejections, and modeled costs. Do not claim expected profits. No new data, orders, executable code, or validation access. Use literature as motivation, not proof. threshold is integer ticks; lookback is minutes. openingBreak: opening high/low threshold cross; channelBreak: rolling high/low threshold cross; failedSweep: sweep and close back inside; meanReclaim: cross prior rolling mean from threshold distance; impulse: rolling return threshold cross; trendPullback: rising/falling rolling half-means plus price reclaim. stop and ratio define fixed bracket. Keep $50 simulated daily risk and three trades unchanged. Return concise analysis and hypotheses.';
 const input=JSON.stringify({product,round:round+1,literature:researchNotes,priorV77:p.seed.leaders.map(x=>({id:x.id,trades:x.trades,pnl:x.pnl,score:x.score,riskRejected:x.riskRejected})),diagnostics:p.baselines.map(compact),leaders:ranked(p.entries).slice(0,8).map(compact),alreadyTried:p.entries.map(e=>e.id)});
 // Reserve well above the worst modeled short-text usage of this bounded
 // payload. No tools, retries, long-context input, or service tier override.
 err(new TextEncoder().encode(system+input+JSON.stringify(schema)).length<=24000,'Director request too large.');
 return {model,reasoning:{effort:'none'},store:false,service_tier:'default',max_output_tokens:maxOutput,input:[{role:'system',content:system},{role:'user',content:input}],text:{format:{type:'json_schema',name:'research_hypotheses',strict:true,schema}}};
}
export function parseProposals(result){
 err(result?.status==='completed','AI response incomplete.');
 const content=result.output?.flatMap(o=>o.content||[]).find(x=>x.type==='output_text');
 const x=JSON.parse(content?.text??'null');err(x&&typeof x.analysis==='string'&&Array.isArray(x.hypotheses)&&x.hypotheses.length<=6,'Invalid AI hypothesis response.');
 return {analysis:x.analysis.slice(0,500),hypotheses:x.hypotheses.map(normalizeHypothesis)};
}
async function aiProposals(storage,j,p,product,env){
 if(!env.OPENAI_API_KEY||j.ai.blocked||j.ai.attempts.length>=limits.maxAIRequests||j.ai.reservedCents+reservationCents>j.ai.maxCents)return {analysis:'No AI request available within allowance; deterministic adaptive exploration.',hypotheses:[],source:'adaptive fallback'};
 const prior=j.ai.attempts.find(a=>a.product===product&&a.round===p.round);
 if(prior)return {analysis:'Previous request was already reserved; no retry.',hypotheses:[],source:'adaptive fallback'};
 let request;
 try{request=proposalRequest(p,product,p.round)}catch{return {analysis:'Bounded prompt could not be constructed; using adaptive fallback.',hypotheses:[],source:'adaptive fallback'}}
 const a={product,round:p.round,at:Date.now(),reservedCents:reservationCents,status:'reserved'};j.ai.attempts.push(a);j.ai.reservedCents+=reservationCents;
 // Persist reservation BEFORE any external request; timeout/interrupt is never
 // refunded or automatically retried. No raw bars or prior holdout metrics sent.
 await storage.put(KEY,j);
 try{
  const r=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},redirect:'manual',signal:AbortSignal.timeout(18000),body:JSON.stringify(request)});
  if(!r.ok)throw Error('OpenAI HTTP '+r.status);
  const x=await r.json(),u=usage(x,model);
  a.usage=u;
  if(u.cost==null||u.cost*100>reservationCents||u.output>maxOutput||u.input>30000){j.ai.blocked=true;throw Error('Unknown or out-of-bound AI usage; further calls blocked.')}
  j.ai.estimatedCost+=u.cost;
  const parsed=parseProposals(x);a.status='completed';return {...parsed,source:'OpenAI '+model};
 }catch(e){a.status='failed';a.message=String(e.message).slice(0,120);j.ai.blocked=true;return {analysis:'AI request unavailable; no retry. '+a.message,hypotheses:[],source:'adaptive fallback'}}
}
async function planRound(storage,j,p,product,env){
 const proposed=await aiProposals(storage,j,p,product,env),seen=new Set(p.entries.map(e=>e.id)),entries=[];
 // Include at most six model proposals; the rest are bounded deterministic
 // mutations. Repeated suggestions cannot inflate the experiment count.
 for(const h of [...proposed.hypotheses,...deterministicProposals(p.entries,p.round)]){
  const id=hypothesisId(h);if(seen.has(id))continue;seen.add(id);entries.push({id,h,source:proposed.hypotheses.some(x=>hypothesisId(x)===id)?proposed.source:'adaptive grammar',round:p.round,stats:blank()});
  if(entries.length===limits.batch)break;
 }
 err(entries.length>0,'No novel hypotheses remain.');
 p.entries.push(...entries);p.journal.push({round:p.round+1,analysis:proposed.analysis,source:proposed.source,ids:entries.map(x=>x.id)});p.next=0;p.phase='training';
 await storage.put(KEY,j);
}
function newState(seed,plans,maxCents){
 const jobs={};
 for(const product of products){
  const plan=plans[product],n=plan.filter(x=>x.phase==='training').length;
  jobs[product]={count:plan.length,trainingCount:n,round:0,next:0,phase:n>=limits.minTraining?'planning':'insufficient-cache',seed:seed.products[product],baselines:baseline(),entries:[],journal:[],excluded:0,selected:null,validation:blank(),validationStress:blank(),holdout:blank(),holdoutStress:blank()};
 }
 return {id:crypto.randomUUID(),created:Date.now(),version:directorVersion,seedId:seed.id,status:products.some(p=>jobs[p].phase==='planning')?'running':'insufficient-cache',jobs,ai:{maxCents,reservedCents:0,attempts:[],estimatedCost:0,blocked:false}};
}
async function initialize(storage,maxCents){
 const seed=await discoveryTrainingSeed(storage);if(!seed)return null;
 const live=discoveryPlans(discoveryCacheSpecs(await cacheControl(storage))),plans={};
 for(const product of products){
  // A product with V77 observations must retain the original training cutoff.
  // A previously empty product may use a newly populated, frozen cache.
  plans[product]=seed.plans[product].length?seed.plans[product]:live[product];
 }
 const j=newState(seed,plans,maxCents);
 j.policy=await fingerprint({directorVersion,limits,researchNotes,families,lookbacks,thresholds,stops,ratios,directions,periods});
 await storage.put({[KEY]:j,[PREFIX+j.id+':plans']:plans});return j;
}
function report(j){
 if(!j)return {directorVersion,limits,researchNotes,job:null};
 return {directorVersion,limits,researchNotes,job:{id:j.id,status:j.status,created:j.created,seedId:j.seedId,message:j.message??null,ai:j.ai,products:products.map(product=>{
  const p=j.jobs[product];
  return {product,round:Math.min(limits.rounds,p.round+1),phase:p.phase,next:p.next,count:p.phase==='training'?p.trainingCount:p.count,trainingCount:p.trainingCount,excluded:p.excluded,hypotheses:p.entries.length,selected:p.selected,journal:p.journal,leaders:ranked(p.entries).slice(0,5).map(e=>({id:e.id,source:e.source,...e.m,rejections:e.rejections})),baselines:p.baselines.filter(x=>x.stats.sessions).map(compact),validation:metrics(p.validation),validationStress:metrics(p.validationStress),holdout:metrics(p.holdout),holdoutStress:metrics(p.holdoutStress)};
 })}};
}
export async function directorBlocksPurge(storage){const j=await storage.get(KEY);return !!j&&['running','paused'].includes(j.status)}
export async function directorCommand(storage,body){
 let j=await storage.get(KEY);
 if(body.action==='futuresDirectorStatus')return report(j);
 err(body.confirm===true&&body.directorVersion===directorVersion,'Confirm the current director version.');
 if(body.action==='futuresDirectorStart'){
  err(!j||j.status==='insufficient-cache'&&products.every(p=>j.jobs[p].entries.length===0),'A director campaign is already registered; no reset or renewed budget.');
  err(Number.isInteger(body.maxCents)&&body.maxCents>=0&&body.maxCents<=limits.maxAuthorizationCents,'Enter a total AI allowance of 0–100 cents.');
  j=await initialize(storage,body.maxCents);err(j,'Wait for V77 discovery to complete.');return report(j);
 }
 err(j&&body.id===j.id,'Director campaign not found.');
 if(body.action==='futuresDirectorPause'){err(j.status==='running','Director is not running.');j.status='paused'}
 else if(body.action==='futuresDirectorResume'){err(j.status==='paused','Director is not paused.');j.status='running'}
 else if(body.action==='futuresDirectorCancel'){err(['running','paused'].includes(j.status),'Director is not active.');j.status='cancelled'}
 else throw Error('Unknown director action.');
 await storage.put(KEY,j);return report(j);
}
const terminal=new Set(['insufficient-cache','no-training-edge','training-candidate-only','validation-rejected','holdout-rejected','historical-candidate']);
export async function directorTick(storage,env={}){
 let j=await storage.get(KEY);
 try{
  if(!j){
   if(env.V771_DIRECTOR_AUTOSTART!=='YES')return null;
   const cap=Number(env.V771_DIRECTOR_BUDGET_CENTS??0);
   err(Number.isInteger(cap)&&cap>=0&&cap<=limits.maxAuthorizationCents,'Invalid director authorization.');
   j=await initialize(storage,cap);if(!j)return null;
  }
  if(j.status!=='running')return report(j);
  err(j.policy===await fingerprint({directorVersion,limits,researchNotes,families,lookbacks,thresholds,stops,ratios,directions,periods}),'Director research policy changed; campaign stopped.');
  const plans=await storage.get(PREFIX+j.id+':plans');err(plans,'Missing frozen plan.');
  const product=products.find(x=>!terminal.has(j.jobs[x].phase));
  if(!product){j.status='completed';await storage.put(KEY,j);return report(j)}
  const p=j.jobs[product],plan=plans[product];
  if(p.phase==='planning'){await planRound(storage,j,p,product,env);return report(j)}
  if(p.phase==='training'&&p.next===p.trainingCount){
   // Save full training metrics and all failure reasons in the journal; only
   // training feedback can shape later rounds.
   p.journal.at(-1).summary=ranked(p.entries.filter(x=>x.round===p.round)).map(x=>({id:x.id,trades:x.m.trades,pnl:x.m.pnl,score:x.m.score,rejections:x.rejections}));
   if(++p.round<limits.rounds){p.phase='planning';await storage.put(KEY,j);return report(j)}
   const best=ranked(p.entries).find(x=>!x.rejections.length);
   if(!best){p.phase='no-training-edge';await storage.put(KEY,j);return report(j)}
   p.selected=best.id;
   if(p.seed.evaluationTouched||plan.filter(x=>x.phase==='validation').length<limits.minEval||plan.filter(x=>x.phase==='holdout').length<limits.minEval){p.phase='training-candidate-only';await storage.put(KEY,j);return report(j)}
   p.phase='validation';await storage.put(KEY,j);return report(j);
  }
  const row=plan[p.next];err(row&&row.phase===p.phase,'Unexpected director phase/window.');
  const hit=await readCache(storage,await cacheControl(storage),row.spec);err(hit,'Frozen cached window unavailable; no paid fallback.');
  const index=p.next,results=[];
  if(hit.input.missingEdges!==0||hit.input.bars.length!==120||hit.input.bars.some(b=>b.synthetic))p.excluded++;
  else if(p.phase==='training'){
   const choices=[...p.entries.filter(e=>e.round===p.round),...(p.round===0?p.baselines:[])];
   for(const e of choices){const r=execute(hit.input,e);accumulate(e.stats,r);results.push({id:e.id,...r})}
  }else{
   const e=p.entries.find(x=>x.id===p.selected);err(e,'Missing frozen winner.');
   const base=execute(hit.input,e),stress=execute(hit.input,e,true);
   accumulate(p[p.phase],base);accumulate(p[p.phase+'Stress'],stress);results.push({id:e.id,...base,stress});
  }
  p.next++;
  if(p.phase==='validation'&&plan[p.next]?.phase==='holdout')p.phase=directorRejections(p.validation,false).length||directorRejections(p.validationStress,false).length?'validation-rejected':'holdout';
  if(p.phase==='holdout'&&p.next===plan.length){
   const n=p.entries.find(e=>e.id===p.selected).stats.trades+p.validation.trades+p.holdout.trades;
   p.phase=directorRejections(p.holdout,false).length||directorRejections(p.holdoutStress,false).length||n<limits.minTotalTrades?'holdout-rejected':'historical-candidate';
  }
  await storage.put({[KEY]:j,[PREFIX+j.id+':'+product+':'+(row.phase==='training'?p.round:row.phase)+':'+index]:{date:row.date,phase:row.phase,dataId:hit.dataId,results,excluded:!results.length}});
  return report(j);
 }catch(e){const durable=await storage.get(KEY);if(!durable)throw e;durable.status='failed';durable.message='Director stopped: '+String(e.message).slice(0,160);await storage.put(KEY,durable);return report(durable)}
}
