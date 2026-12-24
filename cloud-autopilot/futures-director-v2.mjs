// V77.2 expanded research director; isolated from broker, data-download and stock paths.
// No model-generated executable code. No model gets validation/holdout data.
import {discoveryTrainingSeed,discoveryPlans,addResult,metrics} from './futures-discovery.mjs';
import {cacheControl,discoveryCacheSpecs,readCache,fingerprint} from './futures-cache.mjs';
import {futuresReplay} from './futures-replay.mjs';
import {defaultTickSettings} from './futures-rules.mjs';
import {families,normalizeHypothesis,hypothesisId,grammar} from './director-v2-rules.mjs';
import {usage} from './decisions.mjs';

export const directorVersion=2;
export const directorActions=['futuresDirectorV2Status','futuresDirectorV2Start','futuresDirectorV2Pause','futuresDirectorV2Resume','futuresDirectorV2Cancel'];
const products=['MES','MNQ'],KEY='futuresDirector:v2',PREFIX=KEY+':';
const model='gpt-6-luna',reservationCents=15,maxOutput=1600;
const limits=Object.freeze({rounds:3,batch:12,maxAIRequests:6,maxAuthorizationCents:100,minTraining:50,minEval:20,minTrainingTrades:20,minEvalTrades:20,minTotalTrades:100,trainingPenalty:4.5,evalPenalty:2,minPF:1.3,maxDrawdown:150,maxDailyLoss:50,maxTrades:3,capital:500});
export const researchNotes=Object.freeze([
 {title:'Toby Crabel: short-term price patterns',url:'https://crabel.com/who-we-are/',note:'Test compression and expansion, using only bars available at signal time; not proof of a micro-futures edge.'},
 {title:'Linda Bradford Raschke: Trading the Open',url:'https://www.youtube.com/watch?v=Gze_mwL4-Z4',note:'Her published interview discusses liquid opening periods; test active trade management as a new hypothesis, not as exact replication.'},
 {title:'Raschke: Trading Rituals interview',url:'https://lindaraschke.net/wp-content/uploads/2013/11/rituals.pdf',note:'Volatility and time horizon inform stop distance; test protective trailing and time exits without loosening risk.'},
 {title:'Jim Simons: TED interview',url:'https://www.ted.com/talks/jim_simons_the_mathematician_who_cracked_wall_street',note:'Use statistical patterns, not purported proprietary rules; compare with fixed control and log failures.'},
 {title:'Trend following evidence (Hurst, Ooi, Pedersen)',url:'https://www.aqr.com/Insights/Research/Journal-Article/A-Century-of-Evidence-on-Trend-Following-Investing',note:'Long-horizon multi-market study, not a two-hour intraday validation. Test trend and volatility context.'},
 {title:'Richard Dennis / Turtle risk normalization',url:'https://www.tradingwithrayner.com/wp-content/uploads/2014/11/turtle-strategy-revised.pdf',note:'Longer-term diversified futures methodology; adapt volatility normalization without increasing position size or risk.'},
 {title:'Paul Tudor Jones: risk management interview summary',url:'https://focusdst.com/lessons-from-a-trading-great-paul-tudor-jones-ptj/',note:'Risk and asymmetric payoff matter; test trade quality, not promises of profits.'},
 {title:'Intraday price reversals (Grant, Wolf, Yu)',url:'https://doi.org/10.1016/j.jbankfin.2004.04.006',note:'Costs weakened reversal results; test net of base and stressed costs. Previous close unavailable in opening-only bars.'},
 {title:'Intraday momentum (Gao et al.)',url:'https://ideas.repec.org/a/eee/jfinec/v129y2018i2p394-414.html',note:'Opening-to-closing SPY result cannot be replicated with opening-only data.'},
 {title:'Backtest overfitting (Bailey et al.)',url:'https://doi.org/10.21314/jcf.2016.322',note:'Report search breadth, do not retune on evaluation, require fresh prospectively registered paper testing.'}
]);
const err=(ok,m)=>{if(!ok)throw Error(m)};
const blank=()=>({sessions:0,trades:0,wins:0,gains:0,losses:0,pnl:0,squares:0,fees:0,peak:0,drawdown:0,maxDailyDrawdown:0,overshoots:0,longs:0,shorts:0,riskRejected:0,diagnostics:{},autopsy:{grossProxy:0,slippage:0,mae:0,mfe:0,losersWithMFE:0,exitReasons:{}}});
const diagKeys=['discoveryV2RawTriggers','discoveryContextRejected','discoveryVolumeRejected','discoveryVolatilityRejected','discoveryEligibleBars','discoveryWarmupBars','discoveryPositionBars','discoveryLossGateBars','discoveryTradeCapBars','discoveryRawSignals','discoveryFilterRejected','discoveryEntryAttempts','discoveryEntryBlocked','discoveryRiskRejected','limitExpiredUntouched','limitRejectedRisk','trendRejected','retestRejected','rejectionRejected','riskRejected','entryRiskRejected','selectorNoSignal','selectorOpposite','selectorUnclear','selectorVolatility'];
const summarize=(r,slipTicks)=>({pnl:r.netPnl,trades:r.trades.length,wins:r.trades.filter(x=>x.pnl>0).length,gains:r.trades.reduce((s,x)=>s+Math.max(0,x.pnl),0),losses:r.trades.reduce((s,x)=>s+Math.max(0,-x.pnl),0),fees:r.fees,drawdown:r.maxDrawdown,overshoot:r.netPnl < -limits.maxDailyLoss||r.minEquity<limits.capital-limits.maxDailyLoss,longs:r.trades.filter(x=>x.side==='long').length,shorts:r.trades.filter(x=>x.side==='short').length,riskRejected:r.diagnostics.discoveryRiskRejected??0,diagnostics:Object.fromEntries(diagKeys.filter(k=>r.diagnostics[k]).map(k=>[k,r.diagnostics[k]])),
 tradeAudit:r.trades.map(t=>({side:t.side,entryTime:t.entryTime,exitBar:t.exitBar,entryPrice:t.entryPrice,exitPrice:t.exitPrice,stopTicks:t.stopTicks,targetTicks:t.targetTicks,pnl:t.pnl,fees:t.fees,reason:t.reason,mae:t.maxAdverseDollars,mfe:t.maxFavorableDollars})),
 autopsy:{grossProxy:r.netPnl+r.fees+r.trades.length*2*slipTicks*(r.product==='MES'?1.25:.5),slippage:r.trades.length*2*slipTicks*(r.product==='MES'?1.25:.5),mae:r.trades.reduce((v,t)=>v+t.maxAdverseDollars,0),mfe:r.trades.reduce((v,t)=>v+t.maxFavorableDollars,0),losersWithMFE:r.trades.filter(t=>t.pnl<0&&t.maxFavorableDollars>0).length,exitReasons:r.trades.reduce((x,t)=>(x[t.reason]=(x[t.reason]??0)+1,x),{})}});
function accumulate(m,r){addResult(m,r);for(const [k,v] of Object.entries(r.diagnostics))m.diagnostics[k]=(m.diagnostics[k]??0)+v;for(const k of ['grossProxy','slippage','mae','mfe','losersWithMFE'])m.autopsy[k]+=r.autopsy[k];for(const [k,v] of Object.entries(r.autopsy.exitReasons))m.autopsy.exitReasons[k]=(m.autopsy.exitReasons[k]??0)+v}
export function directorRejections(m,training=true){
 const x=metrics(m,training?limits.trainingPenalty:limits.evalPenalty),fails=[];
 if(x.sessions<(training?limits.minTraining:limits.minEval))fails.push('insufficient sessions');
 if(x.trades<(training?limits.minTrainingTrades:limits.minEvalTrades))fails.push('insufficient trades');
 if(!(x.pnl>0))fails.push('nonpositive net P&L');
 if(!(x.score>0))fails.push('nonpositive conservative score');
 if(!(x.losses>0&&x.profitFactor>=limits.minPF))fails.push('profit factor');
 if(x.overshoots!==0)fails.push('risk overshoot');
 if(Math.max(x.drawdown,x.maxDailyDrawdown)>limits.maxDrawdown)fails.push('drawdown');
 return fails;
}
const ranked=entries=>entries.map(e=>({...e,m:metrics(e.stats,limits.trainingPenalty),rejections:directorRejections(e.stats)})).sort((a,b)=>(b.m.score??-Infinity)-(a.m.score??-Infinity)||a.id.localeCompare(b.id));
const make=(family,lookback,threshold,stop,ratio,direction='both',period='all',regime='any',volume='any',risk='fixed',exit='bracket')=>normalizeHypothesis({family,lookback,threshold,stop,ratio,direction,period,regime,volume,risk,exit});
function execute(input,e,stress=false){
 const h=e.h,slipTicks=stress?2:1;
 return summarize(futuresReplay(input,{capital:limits.capital,strategyId:'directorV2',fast:1,slow:2,slipTicks,tickSettings:{...defaultTickSettings,fixedStop:h.stop,fixedTarget:Math.round(h.stop*h.ratio),maxDailyLoss:limits.maxDailyLoss,maxTrades:limits.maxTrades},research:{direction:h.direction,period:h.period,range:30,hypothesis:h}}),slipTicks);
}
export function deterministicProposals(entries,round){
 const out=[],seen=new Set(entries.map(e=>e.id));
 const add=h=>{h=normalizeHypothesis(h);const id=hypothesisId(h);if(!seen.has(id)){seen.add(id);out.push(h)}};
 // Registered controls for promising-but-failed V77.1 families, plus distinct exit tests.
 const controls=[make('trendPullback',45,4,28,2,'both','early'),make('channelBreak',30,8,24,2,'both','late')];
 if(round===0){
  for(const h of controls){add(h);add({...h,exit:'trail'});add({...h,exit:'breakEven'});add({...h,exit:'time'});}
  add(make('compressionBreak',20,2,24,2,'both','all','any','any','atr','trail'));
  add(make('retestBreak',15,2,24,2,'both','all','trend','aboveMean','atr','time'));
 }
 if(round>0)for(const e of ranked(entries).slice(0,4)){
  const h=e.h;
  for(const exit of ['trail','breakEven','time','bracket'])add({...h,exit});
  add({...h,regime:'trend'});add({...h,regime:'range'});add({...h,volume:'aboveMean'});add({...h,risk:'atr'});
 }
 for(const family of families)for(const exit of ['trail','time','breakEven','bracket'])for(const risk of ['fixed','atr'])add(make(family,20,4,24,2,'both','all','any','any',risk,exit));
 return out.slice(0,limits.batch);
}
const compact=e=>({id:e.id,net:Math.round(e.stats.pnl*100)/100,trades:e.stats.trades,sessions:e.stats.sessions,score:metrics(e.stats,limits.trainingPenalty).score,overshoots:e.stats.overshoots,riskRejected:e.stats.riskRejected,autopsy:e.stats.autopsy,diagnostics:e.stats.diagnostics,rejections:directorRejections(e.stats)});
const schema={type:'object',additionalProperties:false,required:['analysis','hypotheses'],properties:{analysis:{type:'string'},hypotheses:{type:'array',items:{type:'object',additionalProperties:false,required:Object.keys(grammar),properties:Object.fromEntries(Object.entries(grammar).map(([k,v])=>[k,{type:typeof v[0]==='string'?'string':k==='ratio'?'number':'integer',enum:v}]))}}}};
export function proposalRequest(p,product,round){
 const system='You are a research director, not a trading agent. Propose at most six distinct hypotheses from the supplied grammar. No code, orders, external data, or holdout access. Interpret training failures and costs, not expected profit. Research sources motivate hypotheses only. Entry lookback is minutes, threshold ticks, stop ticks is the fixed distance or ATR ceiling; ATR uses 1.5 times trailing 14-minute true range, skips above ceiling. Regime uses prior close-path efficiency; volume compares current closed bar to previous lookback mean. CompressionBreak tests a contracted recent half-range followed by a close breakout; retestBreak tests breakout then retest on subsequent close. Exit bracket is fixed; trail and breakEven arm after a one-risk-unit favorable closed-bar move and update for next bar; time exits after 20 closed bars at next open. Stop and target remain protective; $50 daily risk, three trades and all fees unchanged. Compare fixed controls before interpreting variants. Older training aggregates were selected from the same historical dates; selection bias is material. Return concise analysis and hypotheses.';
 const input=JSON.stringify({product,round:round+1,literature:researchNotes,priorV771:p.memory,leaders:ranked(p.entries).filter(e=>e.stats.sessions>=limits.minTraining&&(e.round<p.round||(p.phase==='training'&&p.next===p.trainingCount))).slice(0,5).map(compact),alreadyTried:p.entries.map(e=>e.id)});
 err(new TextEncoder().encode(system+input+JSON.stringify(schema)).length<=24000,'Director request too large.');
 return {model,reasoning:{effort:'none'},store:false,service_tier:'default',max_output_tokens:maxOutput,input:[{role:'system',content:system},{role:'user',content:input}],text:{format:{type:'json_schema',name:'research_hypotheses_v2',strict:true,schema}}};
}
export function parseProposals(result){
 err(result?.status==='completed','AI response incomplete.');
 const content=result.output?.flatMap(o=>o.content||[]).find(x=>x.type==='output_text');
 const x=JSON.parse(content?.text??'null');err(x&&typeof x.analysis==='string'&&x.analysis.length<=8000&&Array.isArray(x.hypotheses)&&x.hypotheses.length<=6,'Invalid AI hypothesis response.');
 return {analysis:x.analysis,hypotheses:x.hypotheses.map(normalizeHypothesis)};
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
 const deterministic=deterministicProposals(p.entries,p.round);
 const controls=p.round===0?[deterministic[0],deterministic[4],deterministic[1],deterministic[6],deterministic[8],deterministic[9]]:[];
 for(const h of [...controls,...proposed.hypotheses,...deterministic]){
  const id=hypothesisId(h);if(seen.has(id))continue;seen.add(id);entries.push({id,h,source:proposed.hypotheses.some(x=>hypothesisId(x)===id)?proposed.source:'adaptive grammar',round:p.round,stats:blank()});
  if(entries.length===limits.batch)break;
 }
 err(entries.length===limits.batch,'No complete novel hypothesis batch remains.');
 p.entries.push(...entries);p.journal.push({round:p.round+1,analysis:proposed.analysis,source:proposed.source,ids:entries.map(x=>x.id)});p.next=0;p.phase='training';
 await storage.put(KEY,j);
}
function newState(seed,plans,maxCents,prior){
 const jobs={};
 for(const product of products){
  const plan=plans[product],n=plan.filter(x=>x.phase==='training').length;
  jobs[product]={count:plan.length,trainingCount:n,round:0,next:0,phase:n>=limits.minTraining?'planning':'insufficient-cache',seed:{...seed.products[product],evaluationTouched:seed.products[product].evaluationTouched||!!prior.jobs[product]?.selected},memory:{campaign:prior.id,leaders:prior.jobs[product].entries.filter(e=>e.stats.sessions>=limits.minTraining).map(e=>({id:e.id,net:e.stats.pnl,trades:e.stats.trades,score:metrics(e.stats,4.2).score})).sort((a,b)=>b.score-a.score).slice(0,5),tested:prior.jobs[product].entries.map(e=>e.id),baselines:prior.jobs[product].baselines.map(e=>({id:e.id,trades:e.stats.trades,net:e.stats.pnl,riskRejects:e.stats.diagnostics?.discoveryRiskRejected??0}))},baselines:[],entries:[],journal:[],excluded:0,selected:null,validation:blank(),validationStress:blank(),holdout:blank(),holdoutStress:blank()};
 }
 return {id:crypto.randomUUID(),created:Date.now(),version:directorVersion,seedId:seed.id,status:products.some(p=>jobs[p].phase==='planning')?'running':'insufficient-cache',jobs,ai:{maxCents,reservedCents:0,attempts:[],estimatedCost:0,blocked:false}};
}
async function initialize(storage,maxCents){
 const seed=await discoveryTrainingSeed(storage);if(!seed)return null;
 const prior=await storage.get('futuresDirector:v1');
 err(prior?.status==='completed','Wait until the V77.1 director campaign is completed.');
 const oldPlans=await storage.get('futuresDirector:v1:'+prior.id+':plans');err(oldPlans,'Missing V77.1 frozen plans.');
 const live=discoveryPlans(discoveryCacheSpecs(await cacheControl(storage))),plans={};
 for(const product of products){
  // A product with V77 observations must retain the original training cutoff.
  // A previously empty product may use a newly populated, frozen cache.
  plans[product]=oldPlans[product].length?oldPlans[product]:seed.plans[product].length?seed.plans[product]:live[product];
 }
 const j=newState(seed,plans,maxCents,prior);
 j.policy=await fingerprint({directorVersion,limits,researchNotes,grammar});
 await storage.put({[KEY]:j,[PREFIX+j.id+':plans']:plans});return j;
}
function report(j){
 if(!j)return {directorVersion,limits,researchNotes,job:null};
 return {directorVersion,limits,researchNotes,job:{id:j.id,status:j.status,created:j.created,seedId:j.seedId,message:j.message??null,ai:j.ai,products:products.map(product=>{
  const p=j.jobs[product];
  return {product,round:Math.min(limits.rounds,p.round+1),phase:p.phase,next:p.next,count:p.phase==='training'?p.trainingCount:p.count,trainingCount:p.trainingCount,excluded:p.excluded,hypotheses:p.entries.length,memory:p.memory,selected:p.selected,journal:p.journal,provisional:ranked(p.entries.filter(e=>e.round===p.round&&e.stats.sessions>0)).slice(0,3).map(e=>({id:e.id,...e.m,rejections:e.rejections})),leaders:ranked(p.entries).filter(e=>e.stats.sessions>=limits.minTraining&&(e.round<p.round||(p.phase==='training'&&p.next===p.trainingCount))).slice(0,5).map(e=>({id:e.id,source:e.source,...e.m,rejections:e.rejections})),baselines:p.baselines.filter(x=>x.stats.sessions).map(compact),validation:metrics(p.validation),validationStress:metrics(p.validationStress),holdout:metrics(p.holdout),holdoutStress:metrics(p.holdoutStress)};
 })}};
}
export async function directorBlocksPurge(storage){const j=await storage.get(KEY);return !!j&&['running','paused'].includes(j.status)}
export async function directorCommand(storage,body){
 let j=await storage.get(KEY);
 if(body.action==='futuresDirectorV2Status')return report(j);
 err(body.confirm===true&&body.directorVersion===directorVersion,'Confirm the current director version.');
 if(body.action==='futuresDirectorV2Start'){
  err(!j,'A director campaign is already registered; no reset or renewed budget.');
  err(Number.isInteger(body.maxCents)&&body.maxCents>=0&&body.maxCents<=limits.maxAuthorizationCents,'Enter a total AI allowance of 0–100 cents.');
  j=await initialize(storage,body.maxCents);err(j,'Wait for V77 discovery to complete.');return report(j);
 }
 err(j&&body.id===j.id,'Director campaign not found.');
 if(body.action==='futuresDirectorV2Pause'){err(j.status==='running','Director is not running.');j.status='paused'}
 else if(body.action==='futuresDirectorV2Resume'){err(j.status==='paused','Director is not paused.');j.status='running'}
 else if(body.action==='futuresDirectorV2Cancel'){err(['running','paused'].includes(j.status),'Director is not active.');j.status='cancelled'}
 else throw Error('Unknown director action.');
 await storage.put(KEY,j);return report(j);
}
const terminal=new Set(['insufficient-cache','no-training-edge','training-candidate-only','validation-rejected','holdout-rejected','historical-candidate']);
export async function directorTick(storage,env={}){
 let j=await storage.get(KEY);
 try{
  if(!j)return null; // Explicit new V77.2 authorization only; never auto-start.
  if(j.status!=='running')return report(j);
  err(j.policy===await fingerprint({directorVersion,limits,researchNotes,grammar}),'Director research policy changed; campaign stopped.');
  const plans=await storage.get(PREFIX+j.id+':plans');err(plans,'Missing frozen plan.');
  const product=products.find(x=>!terminal.has(j.jobs[x].phase));
  if(!product){j.status='completed';await storage.put(KEY,j);return report(j)}
  const p=j.jobs[product],plan=plans[product];
  if(p.phase==='planning'){await planRound(storage,j,p,product,env);return report(j)}
  if(p.phase==='training'&&p.next===p.trainingCount){
   // Save full training metrics and all failure reasons in the journal; only
   // training feedback can shape later rounds.
   p.journal.at(-1).summary=ranked(p.entries.filter(x=>x.round===p.round)).map(x=>({id:x.id,trades:x.m.trades,pnl:x.m.pnl,score:x.m.score,rejections:x.rejections,autopsy:x.stats.autopsy,fees:x.stats.fees,diagnostics:x.stats.diagnostics}));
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
  // Verify reused training snapshots against earlier durable replay identities.
  if(p.phase==='training'){
   if(p.memory.tested.length){const earlier=await storage.get('futuresDirector:v1:'+p.memory.campaign+':'+product+':0:'+index);err(earlier?.dataId===hit.dataId&&earlier?.date===row.date,'V77.1 training snapshot identity changed.');}
   if(p.round>0){const earlier=await storage.get(PREFIX+j.id+':'+product+':0:'+index);err(earlier?.dataId===hit.dataId&&earlier?.date===row.date,'V77.2 training snapshot identity changed.');}
  }
  if(hit.input.missingEdges!==0||hit.input.bars.length!==120||hit.input.bars.some(b=>b.synthetic))p.excluded++;
  else if(p.phase==='training'){
   const choices=p.entries.filter(e=>e.round===p.round);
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
