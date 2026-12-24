// V77.2 expanded research director; isolated from broker, data-download and stock paths.
// No model-generated executable code. No model gets walk-forward, validation or
// holdout results. Reads V77/V77.1 records; never writes to them.
import {discoveryTrainingSeed,discoveryPlans,addResult,metrics} from './futures-discovery.mjs';
import {cacheControl,discoveryCacheSpecs,readCache,fingerprint} from './futures-cache.mjs';
import {futuresReplay} from './futures-replay.mjs';
import {defaultTickSettings} from './futures-rules.mjs';
import {families,normalizeHypothesis,hypothesisId,grammar,stops,lookbacks,thresholds,tradingRisk,approvableRisk,tickValues,signalV2,atr,atrPeriod,stopTicksFor} from './director-v2-rules.mjs';
import {evaluation,describe,rank,walkForward,permutation,directionReview,benchmarkP,trainingRejections,validationFails,verdict,luckT,rng,seedFrom} from './director-v2-stats.mjs';
import {ledgerIndex,registerTrials,completeTrials,registerEvaluation,trialCount,evaluationUsed,ledgerSummary} from './research-ledger.mjs';
import {usage} from './decisions.mjs';

export const directorVersion=2;
export const directorActions=['futuresDirectorV2Status','futuresDirectorV2Start','futuresDirectorV2Pause','futuresDirectorV2Resume','futuresDirectorV2Cancel'];
const products=['MES','MNQ'],tickValue=tickValues,KEY='futuresDirector:v2',PREFIX=KEY+':',V1='futuresDirector:v1',V77='futuresDiscovery:v1';
const model='gpt-6-luna',reservationCents=15,maxOutput=1600,calibrationRows=40,maxRetries=5;
const limits=Object.freeze({rounds:3,batch:12,aiBatch:4,maxAIRequests:6,maxAuthorizationCents:100,...evaluation,capital:tradingRisk.capital,maxDailyLoss:tradingRisk.maxDailyLoss,maxTrades:tradingRisk.maxTrades});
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
// Integrity failures stop at once. Anything else is treated as temporary and
// retried. Both keep all completed work and can be resumed.
class IntegrityError extends Error{}
const intact=(ok,m)=>{if(!ok)throw new IntegrityError(m)};
const holdsCache=['running','paused','stalled','blocked'];
const blank=()=>({sessions:0,trades:0,wins:0,gains:0,losses:0,pnl:0,squares:0,fees:0,peak:0,drawdown:0,maxDailyDrawdown:0,overshoots:0,longs:0,shorts:0,riskRejected:0,split:{long:0,short:0,early:0,late:0},diagnostics:{},autopsy:{grossProxy:0,slippage:0,mae:0,mfe:0,losersWithMFE:0,exitReasons:{}}});
const diagKeys=['discoveryV2RawTriggers','discoveryContextRejected','discoveryVolumeRejected','discoveryVolatilityRejected','discoveryEligibleBars','discoveryWarmupBars','discoveryPositionBars','discoveryLossGateBars','discoveryTradeCapBars','discoveryRawSignals','discoveryFilterRejected','discoveryEntryAttempts','discoveryEntryBlocked','discoveryRiskRejected'];
const minuteOf=(t,r)=>Math.round((Date.parse(t.entryTime)-Date.parse(r.equity[0].time))/60000);
function summarize(r,slipTicks){
 const sum=f=>r.trades.reduce((s,t)=>s+f(t),0),slippage=r.trades.length*2*slipTicks*tickValue[r.product];
 return {pnl:r.netPnl,trades:r.trades.length,wins:r.trades.filter(x=>x.pnl>0).length,gains:sum(x=>Math.max(0,x.pnl)),losses:sum(x=>Math.max(0,-x.pnl)),fees:r.fees,drawdown:r.maxDrawdown,overshoot:r.netPnl < -tradingRisk.maxDailyLoss||r.minEquity<tradingRisk.capital-tradingRisk.maxDailyLoss,longs:r.trades.filter(x=>x.side==='long').length,shorts:r.trades.filter(x=>x.side==='short').length,riskRejected:r.diagnostics.discoveryRiskRejected??0,
  split:{long:sum(t=>t.side==='long'?t.pnl:0),short:sum(t=>t.side==='short'?t.pnl:0),early:sum(t=>minuteOf(t,r)<=60?t.pnl:0),late:sum(t=>minuteOf(t,r)>60?t.pnl:0)},
  diagnostics:Object.fromEntries(diagKeys.filter(k=>r.diagnostics[k]).map(k=>[k,r.diagnostics[k]])),
  tradeAudit:r.trades.map(t=>({side:t.side,entryTime:t.entryTime,exitBar:t.exitBar,entryPrice:t.entryPrice,exitPrice:t.exitPrice,stopTicks:t.stopTicks,targetTicks:t.targetTicks,pnl:t.pnl,fees:t.fees,reason:t.reason,mae:t.maxAdverseDollars,mfe:t.maxFavorableDollars})),
  autopsy:{grossProxy:r.netPnl+r.fees+slippage,slippage,mae:sum(t=>t.maxAdverseDollars),mfe:sum(t=>t.maxFavorableDollars),losersWithMFE:r.trades.filter(t=>t.pnl<0&&t.maxFavorableDollars>0).length,exitReasons:r.trades.reduce((x,t)=>(x[t.reason]=(x[t.reason]??0)+1,x),{})}};
}
function accumulate(m,r){
 addResult(m,r);
 for(const k of Object.keys(m.split))m.split[k]+=r.split[k];
 for(const [k,v] of Object.entries(r.diagnostics))m.diagnostics[k]=(m.diagnostics[k]??0)+v;
 for(const k of ['grossProxy','slippage','mae','mfe','losersWithMFE'])m.autopsy[k]+=r.autopsy[k];
 for(const [k,v] of Object.entries(r.autopsy.exitReasons))m.autopsy.exitReasons[k]=(m.autopsy.exitReasons[k]??0)+v;
}
const replaySettings=(slipTicks,stop=20,ratio=2)=>({capital:tradingRisk.capital,fast:1,slow:2,slipTicks,tickSettings:{...defaultTickSettings,fixedStop:stop,fixedTarget:Math.round(stop*ratio),maxDailyLoss:tradingRisk.maxDailyLoss,maxTrades:tradingRisk.maxTrades}});
export function execute(input,h,{stress=false,ceiling=tradingRisk.maxTradeRisk[input.product]}={}){
 const slipTicks=stress?2:1;
 return summarize(futuresReplay(input,{...replaySettings(slipTicks),strategyId:'directorV2',research:{direction:h.direction,period:h.period,range:30,hypothesis:h,maxTradeRisk:ceiling}}),slipTicks);
}
// Reference only: the two promising-but-failed V77.1 settings, replayed exactly
// as registered. They are reported beside new work and can never be selected.
const references=[['trendPullback',45,4,28,2,'both','early'],['channelBreak',30,8,24,2,'both','late']].map(([family,lookback,threshold,stop,ratio,direction,period])=>({family,lookback,threshold,stop,ratio,direction,period}));
function executeReference(input,h){return summarize(futuresReplay(input,{...replaySettings(1,h.stop,h.ratio),strategyId:'director',research:{direction:h.direction,period:h.period,range:30,hypothesis:h}}),1)}
// Every bar where the rule fires inside its permitted window, whether or not a
// position was open. Depends on prices only, never on wins or losses.
// Signed so it stores compactly: 34 is long on bar 34, -34 short.
export function signalStream(input,h){
 const bars=input.bars.map(b=>({...b,open:Math.round(b.open*4),high:Math.round(b.high*4),low:Math.round(b.low*4),close:Math.round(b.close*4)})),out=[];
 for(let i=2;i<bars.length-1;i++){
  if(h.period==='early'&&i>=60||h.period==='late'&&i<60)continue;
  const side=signalV2(bars,i,h);if(side&&!(h.direction==='long'&&side<0)&&!(h.direction==='short'&&side>0))out.push(side*i);
 }
 return out;
}
const asSchedule=stream=>stream.map(x=>({i:Math.abs(x),side:Math.sign(x)}));
export const replayStream=(input,h,stream,ceiling)=>futuresReplay(input,{...replaySettings(1),strategyId:'directorV2',research:{direction:h.direction,period:h.period,range:30,hypothesis:h,maxTradeRisk:ceiling,schedule:asSchedule(stream)}});
// Average result of a single long, and a single short, opened without a signal.
export function passiveTrades(input,h,ceiling){
 const lo=Math.max(atrPeriod,h.lookback+1,h.period==='late'?60:0),hi=h.period==='early'?59:117,out={};
 for(const [name,side] of [['long',1],['short',-1]]){
  const pnl=[];for(let i=lo;i<=hi;i+=evaluation.passiveStep){const r=replayStream(input,{...h,direction:'both'},[side*i],ceiling);if(r.trades.length)pnl.push(r.trades[0].pnl)}
  out[name]=pnl.length?pnl.reduce((a,x)=>a+x,0)/pnl.length:null;
 }
 return out;
}
export const newBenchmark=()=>({streams:[],paths:Array(evaluation.benchmarkPaths).fill(0),trades:0,days:[],p:null,mean:null,direction:null});
// Random-entry benchmark. Each path deals the candidate's complete signal days
// to other sessions, so every path has the same opportunities, times of day and
// long/short signals, and the engine decides what executes. Nothing is
// conditioned on how trades turned out.
export function benchmarkSession(b,input,h,ceiling,salt){
 const at=b.days.length,n=b.streams.length,own=execute(input,h,{ceiling});
 for(let m=0;m<evaluation.benchmarkPaths;m++){const r=replayStream(input,h,b.streams[permutation(n,seedFrom(salt+':'+m))[at]],ceiling);b.paths[m]+=r.netPnl;b.trades+=r.trades.length}
 b.days.push({pnl:own.pnl,long:own.longs,short:own.shorts,passive:passiveTrades(input,h,ceiling)});
}
export function scoreBenchmark(b){
 const pnl=b.days.reduce((s,d)=>s+d.pnl,0);b.p=benchmarkP(pnl,b.paths);b.mean=b.paths.reduce((s,x)=>s+x,0)/b.paths.length;b.trades/=b.paths.length;b.direction=directionReview(b.days);b.streams=[];b.days=[];
}
const make=x=>normalizeHypothesis({lookback:20,threshold:.1,stop:1,ratio:2,direction:'both',period:'all',regime:'any',volume:'any',exit:'bracket',...x});
export const feasibleStops=cal=>stops.filter(s=>cal.bars&&cal.usable[s]/cal.bars>=evaluation.minFeasible);
// Widest volatility multiple that is usually tradable inside the risk cap.
const baseStop=cal=>{const ok=feasibleStops(cal);return ok.filter(s=>cal.usable[s]/cal.bars>=.6&&s<=2).at(-1)??ok[0]};
const discoveryRank=entries=>rank(entries,e=>e.disc,evaluation.minDiscoveryTrades);
function mutations(e,allowed){
 const h=e.h,s=e.disc.split,near=(a,x,d)=>a[a.indexOf(x)+d],out=[];
 const add=x=>{if(Object.values(x).every(v=>v!==undefined))out.push({...h,...x})};
 if(h.direction==='both'&&s.long*s.short<0)add({direction:s.long>s.short?'long':'short'});
 if(h.period==='all'&&s.early*s.late<0)add({period:s.early>s.late?'early':'late'});
 add({exit:h.exit==='trail'?'bracket':'trail'});add({stop:near(allowed,h.stop,1)});add({volume:h.volume==='any'?'surge':'any'});add({lookback:near(lookbacks,h.lookback,1)});
 add({ratio:h.ratio===3?2:3});add({regime:h.regime==='any'?'trend':'any'});add({threshold:near(thresholds,h.threshold,1)});add({lookback:near(lookbacks,h.lookback,-1)});
 add({stop:near(allowed,h.stop,-1)});add({exit:'time'});add({exit:'breakEven'});add({regime:'range'});
 return out;
}
export function deterministicProposals(entries,round,cal){
 const allowed=feasibleStops(cal),stop=baseStop(cal),out=[],seen=new Set(entries.map(e=>e.id));
 const add=h=>{h=normalizeHypothesis(h);const id=hypothesisId(h);if(allowed.includes(h.stop)&&!seen.has(id)){seen.add(id);out.push(h)}};
 // Round 1 always covers every family once before any refinement.
 if(round===0){
  for(const family of families)add(make({family,stop}));
  add(make({family:'channelBreak',stop,lookback:30,volume:'surge',exit:'trail'}));add(make({family:'openingBreak',stop,lookback:30,exit:'trail'}));
  add(make({family:'meanReclaim',stop,lookback:30,threshold:.5,regime:'range'}));add(make({family:'trendPullback',stop,lookback:45,exit:'trail'}));
 }else{
  // Refine up to three families that actually traded enough to be ranked.
  const leaders=[];
  for(const e of discoveryRank(entries))if(e.rankable&&leaders.length<3&&!leaders.some(x=>x.h.family===e.h.family))leaders.push(e);
  const lists=leaders.map(e=>mutations(e,allowed));
  for(let i=0;i<Math.max(0,...lists.map(x=>x.length));i++)for(const list of lists)if(list[i])add(list[i]);
 }
 for(const lookback of [10,30,45,15,5])for(const family of families)add(make({family,stop,lookback,threshold:round===1?.25:.5}));
 return out.slice(0,limits.batch);
}
// The generator (deterministic or model) sees discovery-block figures only.
const compact=e=>{const x=describe(e.disc),r=n=>n===null?null:Math.round(n*100)/100;return {id:e.id,trades:x.trades,sessions:x.sessions,net:r(x.pnl),t:r(x.t),profitFactor:r(x.profitFactor),riskRejected:x.riskRejected,split:Object.fromEntries(Object.entries(x.split).map(([k,v])=>[k,r(v)])),fees:r(x.fees),slippage:r(x.autopsy.slippage),mae:r(x.autopsy.mae),mfe:r(x.autopsy.mfe),exits:x.autopsy.exitReasons,contextRejected:x.diagnostics.discoveryContextRejected??0,volumeRejected:x.diagnostics.discoveryVolumeRejected??0,volatilityRejected:x.diagnostics.discoveryVolatilityRejected??0}};
const feasibility=cal=>({averageAtrTicks:cal.bars?Math.round(cal.atr/cal.bars*10)/10:null,usableStopShare:Object.fromEntries(stops.map(s=>[s,cal.bars?Math.round(cal.usable[s]/cal.bars*100)/100:0]))});
const schema={type:'object',additionalProperties:false,required:['analysis','hypotheses'],properties:{analysis:{type:'string'},hypotheses:{type:'array',items:{type:'object',additionalProperties:false,required:Object.keys(grammar),properties:Object.fromEntries(Object.entries(grammar).map(([k,v])=>[k,{type:typeof v[0]==='string'?'string':v.every(Number.isInteger)?'integer':'number',enum:v}]))}}}};
export function proposalRequest(p,product,round){
 const system=`You are a research director, not a trading agent. Propose at most ${limits.aiBatch} distinct hypotheses from the supplied grammar. No code, orders, external data, or evaluation access. Explain failures and costs, not expected profit. Research sources motivate hypotheses only.
Units: one-minute bars, 08:30-10:30 Chicago. lookback is minutes. threshold and stop are multiples of the trailing 14-minute average true range (ATR). ratio is target distance divided by stop distance. A trade whose stop would risk more than $${p.ceiling} is skipped, so avoid stop multiples with a low usableStopShare. One contract, $50 daily loss gate, three trades maximum, all fixed.
Families (signal on a closed bar, entry next open): openingBreak: close crosses the high/low of the first lookback minutes by threshold. channelBreak: close crosses the prior lookback high/low by threshold. failedSweep: bar trades beyond the prior range by threshold, then closes back inside; trades the reversal. meanReclaim: previous close at least threshold beyond the lookback mean, current close crosses back through it. impulse: lookback-minute price change crosses threshold; trades with it. trendPullback: second half of the lookback averages at least threshold beyond the first half and price reclaims the recent average; trades with the trend. compressionBreak: recent half-range at most 65% of the earlier half, then a close beyond it by threshold. retestBreak: breakout close, then a retest of the level and a close beyond it.
direction limits side; early is signals in the first hour, late the second. regime uses prior close-path efficiency (trend at least .55, range at most .35) regardless of direction. surge needs volume of at least 1.25 times the lookback mean.
Exits: bracket is fixed; trail and breakEven arm after a one-risk-unit favorable close and act from the next bar; time exits after 20 bars at next open. Stop and target always remain.
Results shown cover the discovery block only and only entries with enough trades to rank; underTraded lists ones that did not trade enough. Keep analysis under 120 words.`;
 const ranked=discoveryRank(p.entries),input=JSON.stringify({product,round:round+1,tickValue:tickValue[product],volatility:feasibility(p.cal),literature:researchNotes.map(({title,note})=>({title,note})),priorV771Tried:p.memory.tested,leaders:ranked.filter(e=>e.rankable).slice(0,5).map(compact),worst:ranked.filter(e=>e.rankable).slice(5).slice(-3).map(compact),underTraded:ranked.filter(e=>!e.rankable).map(e=>({id:e.id,trades:e.m.trades})),alreadyTried:p.entries.map(e=>e.id)});
 err(new TextEncoder().encode(system+input+JSON.stringify(schema)).length<=24000,'Director request too large.');
 return {model,reasoning:{effort:'none'},store:false,service_tier:'default',max_output_tokens:maxOutput,input:[{role:'system',content:system},{role:'user',content:input}],text:{format:{type:'json_schema',name:'research_hypotheses_v2',strict:true,schema}}};
}
export function parseProposals(result){
 err(result?.status==='completed','AI response incomplete.');
 const content=result.output?.flatMap(o=>o.content||[]).find(x=>x.type==='output_text');
 const x=JSON.parse(content?.text??'null');err(x&&typeof x.analysis==='string'&&x.analysis.length<=8000&&Array.isArray(x.hypotheses)&&x.hypotheses.length<=6,'Invalid AI hypothesis response.');
 return {analysis:x.analysis,hypotheses:x.hypotheses.map(normalizeHypothesis).slice(0,limits.aiBatch)};
}
async function aiProposals(storage,j,p,product,env){
 const fallback=analysis=>({analysis,hypotheses:[],source:'adaptive fallback'});
 if(!env.OPENAI_API_KEY||j.ai.blocked||j.ai.attempts.length>=limits.maxAIRequests||j.ai.reservedCents+reservationCents>j.ai.maxCents)return fallback('No AI request available within allowance; deterministic adaptive exploration.');
 if(j.ai.attempts.some(a=>a.product===product&&a.round===p.round))return fallback('Previous request was already reserved; no retry.');
 let request;
 try{request=proposalRequest(p,product,p.round)}catch{return fallback('Bounded prompt could not be constructed; using adaptive fallback.')}
 const a={product,round:p.round,at:Date.now(),reservedCents:reservationCents,status:'reserved'};j.ai.attempts.push(a);j.ai.reservedCents+=reservationCents;
 // Spending stays blocked until this call's cost is confirmed AND saved, so a
 // Worker that dies mid-request can never make another one.
 j.ai.blocked=true;
 // Persist reservation BEFORE any external request; timeout/interrupt is never
 // refunded or automatically retried. No raw bars or evaluation metrics sent.
 await storage.put(KEY,j);
 let billed=false;
 try{
  const r=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},redirect:'manual',signal:AbortSignal.timeout(18000),body:JSON.stringify(request)});
  if(!r.ok)throw Error('OpenAI HTTP '+r.status);
  const x=await r.json(),u=usage(x,model);
  a.usage=u;if(u.cost!=null)j.ai.estimatedCost+=u.cost;
  err(u.cost!=null&&u.cost*100<=reservationCents&&u.output<=maxOutput&&u.input<=30000,'Unknown or out-of-bound AI usage; further calls blocked.');
  billed=true;j.ai.blocked=false;
  const parsed=parseProposals(x);a.status='completed';return {...parsed,source:'OpenAI '+model};
 }catch(e){a.status='failed';a.message=String(e.message).slice(0,120);return fallback((billed?'AI reply unusable; this round uses the fallback. ':'AI request unavailable; no retry. ')+a.message)}
}
const roundKey=(j,product,round)=>j.id+':'+product+':r'+round;
async function planRound(storage,j,p,product,plan,env){
 const proposed=await aiProposals(storage,j,p,product,env),seen=new Set(p.entries.map(e=>e.id)),allowed=feasibleStops(p.cal),entries=[];
 const deterministic=deterministicProposals(p.entries,p.round,p.cal),suggested=new Set(proposed.hypotheses.map(hypothesisId));
 const infeasible=proposed.hypotheses.filter(h=>!allowed.includes(h.stop)).map(hypothesisId);
 for(const h of [...(p.round===0?deterministic.slice(0,families.length):[]),...proposed.hypotheses,...deterministic]){
  const id=hypothesisId(h);if(seen.has(id)||!allowed.includes(h.stop))continue;seen.add(id);
  entries.push({id,h,source:suggested.has(id)?proposed.source:'adaptive grammar',round:p.round,stats:blank(),disc:blank(),daily:[],dailyTrades:[]});
  if(entries.length===limits.batch)break;
 }
 err(entries.length===limits.batch,'No complete novel hypothesis batch remains.');
 p.entries.push(...entries);p.journal.push({round:p.round+1,analysis:proposed.analysis,source:proposed.source,ids:entries.map(x=>x.id),...(infeasible.length?{infeasible}:{})});p.next=0;p.phase='training';
 // Trials enter the permanent ledger before any of them sees a price.
 const index=await ledgerIndex(storage),training=plan.filter(x=>x.phase==='training');
 const puts=registerTrials(index,{key:roundKey(j,product,p.round),campaign:j.id,version:'77.2',product,from:training[0].date,to:training.at(-1).date,rows:entries.map(e=>({id:e.id,source:e.source}))});
 p.trials=trialCount(index,product);
 await storage.put({...puts,[KEY]:j});
}
const complete=input=>input.missingEdges===0&&input.bars.length===120&&!input.bars.some(b=>b.synthetic);
const enoughLater=n=>n.validation>=evaluation.minEvalSessions&&n.holdout>=evaluation.minEvalSessions;
// Completeness of cached windows, plus volatility when asked. Volatility is only
// ever asked for in the discovery block; validation and holdout windows get a
// bar count and nothing else. Snapshots are immutable, so
// each is read once per Worker lifetime. An unreadable window counts as unusable
// and is not remembered.
const scanned=new WeakMap();
async function scan(storage,control,product,spec,volatility){
 if(!scanned.has(storage))scanned.set(storage,new Map());
 const memo=scanned.get(storage),k=product+':'+spec.start+':'+spec.end;let w=memo.get(k);
 if(!w||volatility&&w.ok&&!w.atr){let hit;try{hit=await readCache(storage,control,spec)}catch{}if(!hit)return {ok:false};w={ok:complete(hit.input)};if(volatility&&w.ok)w.atr=atrSeries(hit.input);memo.set(k,w)}
 return w;
}
function atrSeries(input){const bars=input.bars.map(b=>({high:b.high*4,low:b.low*4,close:b.close*4})),out=[];for(let i=atrPeriod;i<119;i++)out.push(atr(bars,i));return out}
// V77.1 results are carried over by reading them; those records never change.
async function choosePlans(storage){
 const seed=await discoveryTrainingSeed(storage),prior=await storage.get(V1);
 if(!seed||prior?.status!=='completed')return {ready:false,message:!seed?'Wait for V77 discovery to complete.':'Wait until the V77.1 director campaign is completed.'};
 const oldPlans=await storage.get(V1+':'+prior.id+':plans');err(oldPlans,'Missing V77.1 frozen plans.');
 const control=await cacheControl(storage),live=discoveryPlans(discoveryCacheSpecs(control)),index=await ledgerIndex(storage),plans={},eligibility=[];
 for(const product of products){
  // Dates already searched keep their original split. A market that was only
  // ever turned away for too little data has seen no results, so it may use
  // whatever the cache holds now.
  const inV771=prior.jobs[product].phase!=='insufficient-cache'||prior.jobs[product].entries.some(e=>e.stats.sessions>0),inV77=seed.products[product].leaders.some(x=>x.sessions>0);
  const source=inV771?'V77.1':inV77?'V77':'current cache',plan=plans[product]=inV771?oldPlans[product]:inV77?seed.plans[product]:live[product];
  // Count complete sessions only: a window with missing bars is not evidence.
  const usable={training:0,validation:0,holdout:0},planned=plan.filter(x=>x.phase==='training').length,ranges=[];
  for(const [i,row] of plan.entries()){const discovery=row.phase==='training'&&i<Math.floor(planned*evaluation.discoveryShare),w=await scan(storage,control,product,row.spec,discovery);if(w.ok){usable[row.phase]++;if(discovery)ranges.push(...w.atr)}}
  const {training,validation,holdout}=usable,tradableShare=Object.fromEntries(approvableRisk[product].map(c=>[c,ranges.length?ranges.filter(a=>stopTicksFor(a,stops[0],product,c)!==null).length/ranges.length:0]));
  const later=plan.filter(x=>x.phase!=='training'),touched=seed.products[product].evaluationTouched||!!prior.jobs[product].selected||!!later.length&&evaluationUsed(index,product,later[0].date,later.at(-1).date);
  const eligible=training>=evaluation.minTrainingSessions;
  eligibility.push({product,source,planned,training,validation,holdout,unusable:plan.length-training-validation-holdout,tradableShare,eligible,canEvaluate:eligible&&!touched&&enoughLater(usable),evaluationTouched:touched,
   reason:!eligible?`Needs ${evaluation.minTrainingSessions} complete training windows (about ${Math.ceil(evaluation.minTrainingSessions/.6)} cached opening windows); has ${training}.`:touched?'Later dates were already used, so a training candidate cannot be confirmed here.':!enoughLater(usable)?`Needs ${evaluation.minEvalSessions} complete windows in both validation and holdout to confirm a candidate.`:null});
 }
 return {ready:eligibility.some(x=>x.eligible),message:eligibility.some(x=>x.eligible)?null:'No market has enough cached opening windows yet.',seed,prior,plans,eligibility,index};
}
// Which markets can run depends on the ceiling the operator approves for each.
const runnable=(eligibility,ceilings)=>eligibility.filter(x=>x.eligible&&x.tradableShare[ceilings[x.product]]>=evaluation.minFeasible).map(x=>x.product);
const calibration=()=>({bars:0,atr:0,usable:Object.fromEntries(stops.map(s=>[s,0]))});
async function initialize(storage,maxCents,markets,ceilings){
 const c=await choosePlans(storage);err(c.ready,c.message);
 const open=runnable(c.eligibility,ceilings);err(open.length,'No market can trade inside the chosen risk ceilings.');
 // The operator confirms which markets run; skipping one is a decision.
 err(Array.isArray(markets)&&markets.length===open.length&&open.every(x=>markets.includes(x)),'Market eligibility changed. Refresh and confirm the markets that will run: '+open.join(', ')+'.');
 const {seed,prior,plans,index}=c,j={id:crypto.randomUUID(),created:Date.now(),version:directorVersion,seedId:seed.id,status:'running',retry:null,jobs:{},ai:{maxCents,reservedCents:0,attempts:[],estimatedCost:0,blocked:false}};
 const puts={};
 // Bring earlier campaigns into the permanent record (copy, not move).
 const v77=await storage.get(V77);
 for(const product of products){
  const e=c.eligibility.find(x=>x.product===product),old=prior.jobs[product],training=list=>list.filter(x=>x.phase==='training');
  const rows77=Object.entries(v77?.jobs[product]?.training??{}).filter(([,m])=>m.sessions>0).map(([id,m])=>({id,outcome:{trades:m.trades,pnl:m.pnl,sessions:m.sessions}}));
  // V77.1 baselines repeat V77 candidates, so they are not new trials.
  const rows771=old.entries.filter(x=>x.stats.sessions>0).map(x=>({id:x.id,outcome:{trades:x.stats.trades,pnl:x.stats.pnl,sessions:x.stats.sessions}}));
  const oldPlans={v77:training(seed.plans[product]),v771:training(plans[product])};
  if(rows77.length)Object.assign(puts,registerTrials(index,{key:'v77:'+seed.id+':'+product,campaign:seed.id,version:'77',product,from:oldPlans.v77[0]?.date,to:oldPlans.v77.at(-1)?.date,rows:rows77}));
  if(rows771.length)Object.assign(puts,registerTrials(index,{key:'v771:'+prior.id+':'+product,campaign:prior.id,version:'77.1',product,from:oldPlans.v771[0]?.date,to:oldPlans.v771.at(-1)?.date,rows:rows771}));
  if(e.evaluationTouched){const later=plans[product].filter(x=>x.phase!=='training');if(later.length)Object.assign(puts,registerEvaluation(index,{campaign:seed.id,version:'77/77.1',product,id:'earlier campaign',from:later[0].date,to:later.at(-1).date}))}
  j.jobs[product]={count:plans[product].length,trainingCount:e.planned,source:e.source,canEvaluate:e.canEvaluate,round:0,next:0,phase:open.includes(product)?'calibrating':e.eligible?'volatility-ineligible':'insufficient-cache',discoveryRows:Math.floor(e.planned*evaluation.discoveryShare),discovery:0,usable:{training:0,validation:0,holdout:0},ceiling:ceilings[product],cal:calibration(),
   memory:{campaign:prior.id,leaders:rank(old.entries).filter(x=>x.rankable).slice(0,5).map(x=>({id:x.id,net:x.m.pnl,trades:x.m.trades,t:x.m.t})),tested:old.entries.map(x=>x.id)},
   baselines:open.includes(product)?references.map(h=>({id:'V77.1 reference:'+Object.values(h).join(':'),h,stats:blank()})):[],entries:[],journal:[],excluded:0,trials:trialCount(index,product),selected:null,walkForward:null,rejections:null,benchmark:null,result:null,
   validation:blank(),validationStress:blank(),holdout:blank(),holdoutStress:blank(),oos:blank(),oosStress:blank(),oosDaily:[],oosBenchmark:null};
 }
 j.policy=await policy();
 await storage.put({...puts,[KEY]:j,[PREFIX+j.id+':plans']:plans});return j;
}
// Source notes only motivate ideas, so editing one does not void a campaign.
const policy=()=>fingerprint({directorVersion,limits,grammar,tradingRisk,approvableRisk});
const benchmarkView=b=>b&&{p:b.p,mean:b.mean,paths:evaluation.benchmarkPaths,trades:b.trades,direction:b.direction};
async function report(storage,j){
 const shared={directorVersion,limits,tradingRisk,approvableRisk,evaluation,researchNotes,ledger:ledgerSummary(await ledgerIndex(storage),products)};
 if(!j){const c=await choosePlans(storage);return {...shared,job:null,preflight:{ready:c.ready,message:c.message,markets:c.eligibility??[]}}}
 return {...shared,job:{id:j.id,status:j.status,created:j.created,seedId:j.seedId,message:j.message??null,retry:j.retry,ai:j.ai,products:products.map(product=>{
  const p=j.jobs[product],doneRounds=p.entries.filter(e=>e.round<p.round||p.phase!=='training'),view=e=>({id:e.id,source:e.source,...e.m,rankable:e.rankable,rejections:e.rankable?trainingRejections(e):['not enough trades to rank']});
  const total=['training','benchmark'].includes(p.phase)?p.trainingCount:p.count;
  return {product,round:Math.min(limits.rounds,p.round+1),phase:p.phase,next:p.next,count:total,trainingCount:p.trainingCount,discoverySessions:p.discovery,source:p.source,maxTradeRisk:p.ceiling,usable:p.usable,canEvaluate:p.canEvaluate,excluded:p.excluded,hypotheses:p.entries.length,trials:p.trials,luckT:luckT(p.trials),volatility:feasibility(p.cal),memory:p.memory,selected:p.selected,journal:p.journal,
   provisional:rank(p.entries.filter(e=>e.round===p.round&&e.stats.sessions>0)).filter(e=>e.rankable).slice(0,3).map(view),leaders:rank(doneRounds).filter(e=>e.rankable).slice(0,5).map(view),underTraded:rank(doneRounds).filter(e=>!e.rankable).length,
   baselines:p.baselines.filter(x=>x.stats.sessions).map(x=>({id:x.id,trades:x.stats.trades,net:x.stats.pnl,sessions:x.stats.sessions,diagnostics:x.stats.diagnostics})),
   walkForward:p.walkForward,rejections:p.rejections,benchmark:benchmarkView(p.benchmark),laterBenchmark:benchmarkView(p.oosBenchmark),result:p.result,validation:metrics(p.validation),validationStress:metrics(p.validationStress),holdout:metrics(p.holdout),holdoutStress:metrics(p.holdoutStress)};
 })}};
}
export async function directorBlocksPurge(storage){const j=await storage.get(KEY);return !!j&&holdsCache.includes(j.status)}
export async function directorCommand(storage,body){
 let j=await storage.get(KEY);
 if(body.action==='futuresDirectorV2Status')return report(storage,j);
 err(body.confirm===true&&body.directorVersion===directorVersion,'Confirm the current director version.');
 if(body.action==='futuresDirectorV2Start'){
  err(!j,'A director campaign is already registered; no reset or renewed budget.');
  err(Number.isInteger(body.maxCents)&&body.maxCents>=0&&body.maxCents<=limits.maxAuthorizationCents,'Enter a total AI allowance of 0–100 cents.');
  // Each market's ceiling must be stated. MNQ above its $18.50 default is the
  // operator's approval for this campaign only.
  const ceilings=body.maxTradeRisk;err(ceilings&&Object.keys(ceilings).length===products.length&&products.every(p=>approvableRisk[p].includes(ceilings[p])),'Choose an approved per-trade risk ceiling for each market.');
  return report(storage,await initialize(storage,body.maxCents,body.markets,{...ceilings}));
 }
 err(j&&body.id===j.id,'Director campaign not found.');
 if(body.action==='futuresDirectorV2Pause'){err(j.status==='running','Director is not running.');j.status='paused'}
 else if(body.action==='futuresDirectorV2Resume'){
  // Continues from the last committed window with the same budget, plan and
  // trials. An integrity problem that still exists stops it again.
  err(['paused','stalled','blocked'].includes(j.status),'Director is not paused or stopped.');j.status='running';j.retry=null;j.message=null;
 }
 else if(body.action==='futuresDirectorV2Cancel'){err(holdsCache.includes(j.status),'Director is not active.');j.status='cancelled'}
 else throw Error('Unknown director action.');
 await storage.put(KEY,j);return report(storage,j);
}
const terminal=new Set(['insufficient-cache','volatility-ineligible','no-training-edge','training-candidate-only','validation-rejected','holdout-rejected','inconclusive','historical-candidate']);
const manifestKey=(j,product)=>PREFIX+j.id+':'+product+':manifest';
async function calibrate(storage,j,p,product,plan){
 // Records the identity of every window, later ones included, without
 // computing anything from their prices. Volatility uses the discovery block.
 const manifest=p.next?await storage.get(manifestKey(j,product)):[],control=await cacheControl(storage);intact(manifest?.length===p.next,'Window manifest is incomplete.');
 for(let n=0;n<calibrationRows&&p.next<plan.length;n++){
  const row=plan[p.next],hit=await readCache(storage,control,row.spec);err(hit,'Frozen cached window unavailable; no paid fallback.');
  if(row.phase==='training'&&p.source==='V77.1'){const earlier=await storage.get(V1+':'+p.memory.campaign+':'+product+':0:'+p.next);intact(earlier?.dataId===hit.dataId&&earlier?.date===row.date,'V77.1 training snapshot identity changed.')}
  const ok=complete(hit.input);
  if(row.phase==='training'&&ok){
   if(p.next<p.discoveryRows){
    p.discovery++;const bars=hit.input.bars.map(b=>({high:b.high*4,low:b.low*4,close:b.close*4}));
    for(let i=atrPeriod;i<119;i++){const a=atr(bars,i);p.cal.bars++;p.cal.atr+=a;for(const s of stops)if(stopTicksFor(a,s,product,p.ceiling)!==null)p.cal.usable[s]++}
   }
  }
  if(ok)p.usable[row.phase]++;else p.excluded++;
  manifest.push({dataId:hit.dataId,ok});p.next++;
 }
 if(p.next===plan.length){p.next=0;p.canEvaluate=p.canEvaluate&&enoughLater(p.usable);p.phase=p.usable.training<evaluation.minTrainingSessions?'insufficient-cache':feasibleStops(p.cal).length?'planning':'volatility-ineligible'}
 await storage.put({[KEY]:j,[manifestKey(j,product)]:manifest});
}
async function finishRound(storage,j,p,product,plan){
 const rows=rank(p.entries.filter(x=>x.round===p.round)).map(x=>({id:x.id,rankable:x.rankable,trades:x.m.trades,pnl:x.m.pnl,t:x.m.t,rejections:x.rankable?trainingRejections(x):['not enough trades to rank'],autopsy:x.stats.autopsy,fees:x.stats.fees,diagnostics:x.stats.diagnostics}));
 p.journal.at(-1).summary=rows;
 const puts=await completeTrials(storage,roundKey(j,product,p.round),rows.map(x=>({id:x.id,outcome:{trades:x.trades,pnl:x.pnl,t:x.t,rejections:x.rejections}})));
 if(++p.round<limits.rounds)p.phase='planning';
 else{
  p.walkForward=walkForward(p.entries,p.discovery);
  const best=rank(p.entries)[0];
  p.rejections=best.rankable?trainingRejections(best,p.walkForward,seedFrom(j.policy+product)):['no hypothesis traded enough to rank'];
  if(p.rejections.length)p.phase='no-training-edge';
  else{p.selected=best.id;p.phase='benchmark';p.next=0;p.benchmark=newBenchmark()}
 }
 await storage.put({...puts,[KEY]:j});
}
async function finishBenchmark(storage,j,p,product,plan){
 const e=p.entries.find(x=>x.id===p.selected),b=p.benchmark;let puts={};
 scoreBenchmark(b);
 const why=b.p>evaluation.benchmarkP?'not distinguishable from random entries':!(b.direction.t>=evaluation.trainingT)?'no clear skill beyond the market direction':null;
 if(why){p.phase='no-training-edge';p.rejections=[why];p.selected=null}
 else if(!p.canEvaluate)p.phase='training-candidate-only';
 else{
  // Spend the later dates in the ledger before reading the first one.
  const later=plan.filter(x=>x.phase!=='training');
  puts=registerEvaluation(await ledgerIndex(storage),{campaign:j.id,version:'77.2',product,id:e.id,from:later[0].date,to:later.at(-1).date});p.phase='validation';
 }
 await storage.put({...puts,[KEY]:j});
}
// Training windows, or validation plus holdout once the holdout result is fixed.
// First collects the candidate's signals for every complete window, a batch per
// tick, then scores one window per tick.
async function benchmarkStep(storage,j,p,product,plan){
 const later=p.phase==='confirmation',b=later?p.oosBenchmark:p.benchmark,h=p.entries.find(x=>x.id===p.selected).h,manifest=await storage.get(manifestKey(j,product)),control=await cacheControl(storage);intact(manifest?.length===plan.length,'Window manifest is incomplete.');
 const [from,to]=later?[p.trainingCount,plan.length]:[0,p.trainingCount],rows=[];for(let i=from;i<to;i++)if(manifest[i].ok)rows.push(i);
 const read=async i=>{const hit=await readCache(storage,control,plan[i].spec);err(hit,'Frozen cached window unavailable; no paid fallback.');intact(manifest[i].dataId===hit.dataId,'Cached window changed since the campaign was registered.');return hit.input};
 if(b.streams.length<rows.length)for(const i of rows.slice(b.streams.length,b.streams.length+calibrationRows))b.streams.push(signalStream(await read(i),h));
 else{const i=rows[b.days.length];benchmarkSession(b,await read(i),h,p.ceiling,j.policy+product+p.phase);p.next=b.days.length===rows.length?to:i+1}
 if(later&&p.next===to){
  scoreBenchmark(b);
  p.result=verdict({training:p.entries.find(x=>x.id===p.selected).stats,oos:p.oos,oosStress:p.oosStress,validation:p.validation,holdout:p.holdout,series:p.oosDaily,paths:b.paths,direction:b.direction,seed:seedFrom(j.policy+product+'oos')});p.phase=p.result.outcome;
 }
 await storage.put(KEY,j);
}
async function step(storage,j,env){
 intact(j.policy===await policy(),'Director research policy changed; restore the registered version to continue.');
 const plans=await storage.get(PREFIX+j.id+':plans');intact(plans,'Missing frozen plan.');
 const product=products.find(x=>!terminal.has(j.jobs[x].phase));
 if(!product){j.status='completed';await storage.put(KEY,j);return}
 const p=j.jobs[product],plan=plans[product];
 if(p.phase==='calibrating')return calibrate(storage,j,p,product,plan);
 if(p.phase==='planning')return planRound(storage,j,p,product,plan,env);
 if(p.phase==='training'&&p.next===p.trainingCount)return finishRound(storage,j,p,product,plan);
 if(p.phase==='benchmark'&&p.next===p.trainingCount)return finishBenchmark(storage,j,p,product,plan);
 if(p.phase==='benchmark'||p.phase==='confirmation')return benchmarkStep(storage,j,p,product,plan);
 const row=plan[p.next],stage=p.phase;intact(row&&row.phase===stage,'Unexpected director phase/window.');
 const hit=await readCache(storage,await cacheControl(storage),row.spec);err(hit,'Frozen cached window unavailable; no paid fallback.');
 const seen=(await storage.get(manifestKey(j,product)))?.[p.next];intact(seen?.dataId===hit.dataId,'Cached window changed since the campaign was registered.');
 const index=p.next,recordKey=PREFIX+j.id+':'+product+':'+(p.phase==='training'?p.round:p.phase)+':'+index,results=[];
 const selected=p.selected&&p.entries.find(x=>x.id===p.selected);
 if(seen.ok&&p.phase==='training'){
  for(const e of p.entries.filter(e=>e.round===p.round)){
   const r=execute(hit.input,e.h,{ceiling:p.ceiling});if(e.daily.length<p.discovery)accumulate(e.disc,r);
   accumulate(e.stats,r);e.daily.push(r.pnl);e.dailyTrades.push(r.trades);results.push({id:e.id,...r});
  }
  if(p.round===0)for(const b of p.baselines){const r=executeReference(hit.input,b.h);accumulate(b.stats,r);results.push({id:b.id,...r})}
 }else if(seen.ok){
  const base=execute(hit.input,selected.h,{ceiling:p.ceiling}),stress=execute(hit.input,selected.h,{stress:true,ceiling:p.ceiling});
  for(const [m,r] of [[p[p.phase],base],[p[p.phase+'Stress'],stress],[p.oos,base],[p.oosStress,stress]])accumulate(m,r);
  p.oosDaily.push(base.pnl);
  results.push({id:selected.id,...base,stress});
 }
 p.next++;
 if(p.phase==='validation'&&plan[p.next]?.phase==='holdout')p.phase=validationFails(p.validation,p.validationStress)?'validation-rejected':'holdout';
 else if(p.phase==='holdout'&&p.next===plan.length){p.phase='confirmation';p.next=p.trainingCount;p.oosBenchmark=newBenchmark()}
 await storage.put({[KEY]:j,[recordKey]:{date:row.date,phase:row.phase,dataId:hit.dataId,results,excluded:!seen.ok}});
}
export async function directorTick(storage,env={},now=Date.now()){
 const j=await storage.get(KEY);
 if(!j)return null; // Explicit new V77.2 authorization only; never auto-start.
 if(j.status!=='running'||j.retry&&now<j.retry.at)return report(storage,j);
 j.retry=null;j.message=null;
 try{await step(storage,j,env);return report(storage,j)}
 catch(e){
  // Discard the partial step and record the problem against the last commit.
  // If storage itself is down this throws, and the next cron tick starts from
  // the same committed state.
  const durable=await storage.get(KEY),why=String(e.message).slice(0,160);if(!durable)throw e;
  const count=(durable.retry?.count??0)+1;
  if(e instanceof IntegrityError){durable.status='blocked';durable.message='Stopped to protect the results: '+why}
  else if(count>maxRetries){durable.status='stalled';durable.message='Stopped after repeated errors; nothing was lost. Resume to continue. '+why}
  else{durable.retry={count,at:now+2**(count-1)*60000};durable.message='Temporary problem, retrying ('+count+'/'+maxRetries+'): '+why}
  await storage.put(KEY,durable);return report(storage,durable);
 }
}
