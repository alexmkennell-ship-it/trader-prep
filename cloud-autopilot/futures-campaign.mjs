import {futuresReplay,compareFutures,limitStrategyId} from './futures-replay.mjs';
import {strategies,revision5Strategies,revision6Strategies,legacyStrategies,revision2Strategies,strategyRevision,normalizeTickSettings,legacyTickSettings,defaultTickSettings,isReserveStrategy,isSelectorStrategy,isExpectancyStrategy} from './futures-rules.mjs';
export const campaignVersion=1,modelRevision='v76-model1-r'+strategyRevision;
// Predeclared parallel hypotheses, never fitted to the current study.
// All require at least 20 closed trades in the selected candidate's lookback.
export const expectancyPolicies=Object.freeze({
 expectancy:Object.freeze({lookback:30,minSessions:20,minTrades:20,sePenalty:1}),
 expectancyConservative:Object.freeze({lookback:30,minSessions:20,minTrades:20,sePenalty:2}),
 expectancyStrict:Object.freeze({lookback:30,minSessions:20,minTrades:20,sePenalty:2.5}),
 expectancyLong:Object.freeze({lookback:60,minSessions:50,minTrades:20,sePenalty:2})
});
// Single-window replay retains the twelve existing rules; expectancy requires study history.
export const revision8CampaignStrategies=Object.freeze([...strategies,
 Object.freeze({id:'expectancy',name:'Walk-forward · 1 SE'}),
 Object.freeze({id:'expectancyReserve',name:'Walk-forward · 1 SE + reserve'}),
 Object.freeze({id:'expectancyConservative',name:'Walk-forward · 2 SE'}),
 Object.freeze({id:'expectancyStrict',name:'Walk-forward · 2.5 SE'}),
 Object.freeze({id:'expectancyLong',name:'Walk-forward · 60 days / 2 SE'}),
 Object.freeze({id:'noTrade',name:'No trade · benchmark'})
]);
export const campaignStrategies=Object.freeze([...revision8CampaignStrategies,Object.freeze({id:limitStrategyId,name:'Strict VWAP · limit entry'})]);
export const limitExperiment=Object.freeze({id:limitStrategyId,benchmark:'noTrade',product:'MES',window:'midday',count:100,endDate:'2026-06-12',capital:1000,tickSettings:defaultTickSettings,minValidationTrades:20,sePenalty:2,offsetTicks:1,tradeThroughTicks:1,expiryMinutes:1,costLevels:Object.freeze([4.5,6.5,8.5])});
export const forwardStudyVersion=1;
export const forwardOpenPolicy=Object.freeze({id:'expectancyConservative',candidates:Object.freeze(['vwapBounce','adaptive']),...expectancyPolicies.expectancyConservative,product:'MES',window:'open',capital:1000,count:100,tickSettings:defaultTickSettings,minValidationTrades:20,minimumDataAgeHours:24,fixedEvaluation:Object.freeze({ids:Object.freeze(['vwapBounce','adaptive']),phase:'overall',basis:'carried',benchmark:'noTrade',minCompletedSessions:90,minTrades:20,sePenalty:2.5}),selectorEvaluation:Object.freeze({primary:false,phase:'validation',expected:'inconclusive'})});
export const forwardOpenStrategies=Object.freeze([campaignStrategies.find(x=>x.id==='vwapBounce'),campaignStrategies.find(x=>x.id==='adaptive'),Object.freeze({id:'expectancyConservative',name:'Open selector · 2 SE'}),campaignStrategies.find(x=>x.id==='noTrade')]);
export const isForwardOpen=r=>r?.mode==='forwardOpen'&&r.forwardStudyVersion===forwardStudyVersion;
export const resetStrategies=Object.freeze(campaignStrategies.filter(x=>!isReserveStrategy(x.id)));
const policyId=id=>id==='expectancyReserve'?'expectancy':id;

export const studyCounts=Object.freeze([5,10,20,30,50,75,100,250,500,750,1000]);
export const campaignActions=['futuresRuns','futuresRunsExport','futuresRunCreate','futuresRunGet','futuresRunQuote','futuresRunSkip','futuresRunDelete'];
const DAY=86400000,MAX_RUNS=50;
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const dateFormat=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'2-digit',hourCycle:'h23'});
const dayStamp=t=>new Date(t).toISOString().slice(0,10);
// All windows are within the existing conservative provider validation range.
export const studyWindows=Object.freeze({open:[510,630],midday:[660,780],afternoon:[780,900]});
const settingsFor=r=>normalizeTickSettings([modelRevision,'v76-model1-r8','v76-model1-r7','v76-model1-r6','v75-model1-r5'].includes(r.modelRevision)?r.tickSettings:{...legacyTickSettings,...r.tickSettings});
export function sweepReserve(working,protectedReserve,target){
 const transfer=Math.max(0,working-target);
 return {workingCapital:working-transfer,protectedReserve:protectedReserve+transfer,transfer};
}
export function forwardOpenPlan(now=Date.now()){
 const p=forwardOpenPolicy,parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]));
 const today=Date.parse(parts.year+'-'+parts.month+'-'+parts.day+'T00:00:00Z'),dates=[];
 for(let t=today+DAY;dates.length<p.count;t+=DAY){const d=new Date(t).getUTCDay();if(d!==0&&d!==6)dates.push(dayStamp(t))}
 const split=Math.floor(p.count*.7);
 const sessions=dates.map((date,i)=>{
  const offset=12-Number(dateFormat.format(new Date(date+'T12:00:00Z'))),t=Date.parse(date+'T00:00:00Z');
  const start=new Date(t+(510+60*offset)*60000).toISOString(),end=new Date(t+(630+60*offset)*60000).toISOString();
  check(Date.parse(start)>now,'Forward registration must precede every session.');
  return {date,start,end,phase:i<split?'research':'validation',state:'pending'};
 });
 return {mode:'forwardOpen',forwardStudyVersion,registeredAt:now,registeredPolicy:p,product:p.product,count:p.count,endDate:dates.at(-1),capital:p.capital,window:p.window,tickSettings:p.tickSettings,split,sessions};
}
export function campaignPlan(body,now=Date.now()){
 if(body.mode==='forwardOpen'){
  check(['product','endDate','count','capital','window','tickSettings','registeredPolicy','policy','fixedEvaluation','selectorEvaluation'].every(k=>body[k]===undefined),'Forward study settings are fixed by the server.');
  return forwardOpenPlan(now);
 }
 check(body.mode===undefined||body.mode==='historical','Unknown study mode.');
 const {product,endDate,count,capital=500,window='open'}=body;
 check(typeof window==='string'&&Object.hasOwn(studyWindows,window),'Choose a supported Central trading window.');
 const tickSettings=normalizeTickSettings(body.tickSettings);
 check(Number.isInteger(capital)&&capital>=250&&capital<=100000,'Choose whole-dollar simulated starting equity from $250 to $100,000.');
 check(['MES','MNQ','MYM','M2K'].includes(product),'Unsupported contract.');
 check(studyCounts.includes(count),'Choose a supported study size from 5 to 1,000 sessions.');
 const last=typeof endDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(endDate)?Date.parse(endDate+'T00:00:00Z'):NaN;
 check(Number.isFinite(last)&&dayStamp(last)===endDate&&last>=now-366*DAY&&last<now,'Choose an end date within the past year.');
 let dates=[];for(let t=last;dates.length<count;t-=DAY){const d=new Date(t).getUTCDay();if(d!==0&&d!==6)dates.push(dayStamp(t))}
 dates.reverse();
 const split=Math.floor(count*.7);
 const sessions=dates.map((date,i)=>{
  const offset=12-Number(dateFormat.format(new Date(date+'T12:00:00Z')));
  const [a,b]=studyWindows[window];
  const from=Date.parse(date+'T00:00:00Z')+(a+60*offset)*60000,to=Date.parse(date+'T00:00:00Z')+(b+60*offset)*60000;
  const start=new Date(from).toISOString(),end=new Date(to).toISOString();
  check(Date.parse(end)<=now-DAY,'All planned sessions must be at least 24 hours old.');
  return {date,start,end,phase:i<split?'research':'validation',state:'pending'};
 });
 return {product,count,endDate,capital,window,tickSettings,split,sessions};
}
const key=id=>'futuresRun:'+id;
const indexKey='futuresRunIndex';
const sessionPrefix=id=>key(id)+':session:';
const sessionKey=(id,i)=>sessionPrefix(id)+String(i).padStart(4,'0');
export async function loadRun(storage,id){
 check(typeof id==='string'&&/^[0-9a-f-]{36}$/.test(id),'Invalid saved run.');
 const r=await storage.get(key(id));check(r,'Saved run not found.');
 if(r.segmented){
  const rows=await storage.list({prefix:sessionPrefix(id)});
  for(const [name,session] of rows)r.sessions[Number(name.slice(-4))]=session;
 }
 return r;
}
export function runUpdate(r,i){
 if(r.count<=100)return {[key(r.id)]:r};
 // Keep the immutable plan separate from results so writes stay bounded at 1,000 sessions.
 if(i===undefined)return {[key(r.id)]:{...r,segmented:true}};
 return {[sessionKey(r.id,i)]:r.sessions[i]};
}
export async function saveRun(storage,r,i){
 if(r.count<=100)await storage.put(key(r.id),r);
 else await storage.put(runUpdate(r,i));
}
export function nextSession(r){return r.sessions.findIndex(s=>!['done','excluded'].includes(s.state))}
export function runLabel(r){return {...(isForwardOpen(r)?{mode:r.mode,forwardStudyVersion}:{}),id:r.id,product:r.product,count:r.count,endDate:r.endDate,window:r.window??'open',capital:r.capital??500,tickSettings:settingsFor(r),modelRevision:r.modelRevision,created:r.created,completed:r.sessions.filter(s=>s.state==='done').length,excluded:r.sessions.filter(s=>s.state==='excluded').length}}
export async function campaignManage(storage,body){
 if(body.action==='futuresRuns'||body.action==='futuresRunsExport'){
  const ids=await storage.get(indexKey)||[],runs=[],bulk=body.action==='futuresRunsExport';
  // Futures Lab serializes all campaign actions. Export a consistent set of derived
  // reports without changing the studies, reserving data, or reaching any provider.
  for(const id of ids){const meta=await storage.get(key(id));if(meta){const r=meta.segmented?await loadRun(storage,id):meta;runs.push(bulk?reportRun(r):runLabel(r))}}
  if(bulk)return {campaignVersion,exportVersion:1,exportedAt:new Date().toISOString(),studyCount:runs.length,studies:runs};
  return {campaignVersion,maxSavedStudies:MAX_RUNS,runs};
 }
 if(body.action==='futuresRunCreate'){
  const oldIds=await storage.get(indexKey)||[],ids=[];for(const id of oldIds){const existing=await storage.get(key(id));if(existing){ids.push(id);check(body.mode!=='forwardOpen'||!isForwardOpen(existing)||nextSession(existing)<0,'An unfinished US-open forward study already exists. Continue it from Saved studies.')}}
  check(ids.length<MAX_RUNS,'Saved run limit reached ('+MAX_RUNS+'). Existing runs are retained.');
  const plan=campaignPlan(body),r={...plan,id:crypto.randomUUID(),modelRevision,created:Date.now()};
  // Write index first so a storage failure never silently evicts prior results.
  await storage.put(indexKey,[r.id,...ids]);await saveRun(storage,r);return {campaignVersion,maxSavedStudies:MAX_RUNS,run:reportRun(r)};
 }
 const r=await loadRun(storage,body.runId);
 if(body.action==='futuresRunGet')return {campaignVersion,run:reportRun(r)};
 if(body.action==='futuresRunDelete'){
  check(body.confirm===true,'Explicitly confirm saved study deletion.');
  // Delete data first; stale index references are filtered and pruned on next create.
  await storage.delete(key(r.id));
  if(r.segmented){
   const keys=[...(await storage.list({prefix:sessionPrefix(r.id)})).keys()];
   for(let i=0;i<keys.length;i+=128)await storage.delete(keys.slice(i,i+128));
  }
  const ids=await storage.get(indexKey)||[];await storage.put(indexKey,ids.filter(id=>id!==r.id));return {campaignVersion,deleted:r.id};
 }
 check(r.modelRevision===modelRevision,'This run uses an earlier strategy revision and is read-only.');
 const i=nextSession(r);check(i>=0,'This run is complete.');
 const s=r.sessions[i];
 if(body.action==='futuresRunSkip'){
  check(body.confirm===true&&body.date===s.date&&['pending','failed','reserved'].includes(s.state),'Explicitly confirm exclusion of the next planned session.');
  // Exclusions are visible; no replacement dates or post-result exclusions.
  if(isForwardOpen(r)){check(Date.now()>=Date.parse(s.end)+DAY,'Wait until the forward session is at least 24 hours old.');s.excludedAt=Date.now();}
  s.state='excluded';s.reason='Operator marked unavailable; may have incurred data cost.';await saveRun(storage,r,i);return {campaignVersion,run:reportRun(r)};
 }
 throw Error('Unknown campaign action.');
}
function metrics(days,id,start,startingReserve=0){
 let equity=start,peak=start,dd=0,positive=0,negative=0,n=0,wins=0,streak=0,maxStreak=0,fees=0;
 const isReserve=isReserveStrategy(id),isSelector=isSelectorStrategy(id);
 let protectedReserve=startingReserve,workingCapital=start-startingReserve;
 const daily=[],diagnostics={},exitReasons={};let capitalBlockedSessions=0,losses=0,excursionCount=0,mfeSum=0,maeSum=0,maxMfe=0,maxMae=0;
 for(const d of days){
  if(d.state!=='done')continue;
  const x=d.results.find(v=>v.id===id);if(!x)throw Error('Missing portfolio result.');
  dd=Math.max(dd,x.drawdown,peak-x.min);peak=Math.max(peak,x.max);equity=x.end;
  fees+=x.fees;
  if(id!=='noTrade'&&(isReserve?x.workingStart:x.start)<251)capitalBlockedSessions++;
  if(isReserve){check(Number.isFinite(x.reserveEnd)&&Number.isFinite(x.workingEnd),'Missing reserve result.');protectedReserve=x.reserveEnd;workingCapital=x.workingEnd;}
  for(const [k,v] of Object.entries(x.diagnostics||{}))if(Number.isFinite(v))diagnostics[k]=(diagnostics[k]||0)+v;
  for(const pnl of x.pnls){n++;if(pnl>0){positive+=pnl;wins++;streak=0}else if(pnl<0){negative-=pnl;losses++;streak++;maxStreak=Math.max(maxStreak,streak)}else streak=0}
  if(x.excursions){
   const e=x.excursions;excursionCount+=e.count;mfeSum+=e.mfeSum;maeSum+=e.maeSum;maxMfe=Math.max(maxMfe,e.maxMfe);maxMae=Math.max(maxMae,e.maxMae);
   for(const [reason,count] of Object.entries(x.exitReasons||{}))exitReasons[reason]=(exitReasons[reason]||0)+count;
  }
  daily.push({date:d.date,phase:d.phase,pnl:x.pnl,end:equity,drawdown:x.drawdown,trades:x.pnls.length,capitalBlocked:id!=='noTrade'&&(isReserve?x.workingStart:x.start)<251,...(isReserve?{workingCapital,protectedReserve,reserveTransfer:x.reserveTransfer}:{}),...(isSelector?{routes:x.routes??[]}: {})});
 }
 return {start,end:equity,netPnl:equity-start,returnPct:start>0?100*(equity-start)/start:null,maxDrawdown:dd,trades:n,winRate:n?wins/n:null,profitFactor:negative?positive/negative:null,noLosses:negative===0&&positive>0,expectancy:n?(positive-negative)/n:null,maxConsecutiveLosses:maxStreak,fees,daily,diagnostics,averageWin:wins?positive/wins:null,averageLoss:losses?-negative/losses:null,exitReasons:excursionCount?exitReasons:null,excursions:excursionCount?{count:excursionCount,averageMfe:mfeSum/excursionCount,averageMae:maeSum/excursionCount,maxMfe,maxMae}:null,capitalBlockedSessions,capitalBlockedAtEnd:id!=='noTrade'&&(isReserve?workingCapital:equity)<251,...(isReserve?{workingCapital,protectedReserve,startingReserve}: {})};
}
export function reportRun(r){
 const list=isForwardOpen(r)?forwardOpenStrategies:r.modelRevision==='v75-model1-r1'?legacyStrategies:r.modelRevision==='v75-model1-r2'?revision2Strategies:['v75-model1-r3','v75-model1-r4','v75-model1-r5'].includes(r.modelRevision)?revision5Strategies:r.modelRevision==='v76-model1-r6'?revision6Strategies:r.modelRevision==='v76-model1-r7'?strategies:r.modelRevision==='v76-model1-r8'?revision8CampaignStrategies:r.modelRevision===modelRevision?campaignStrategies:null;
 check(list,'Unknown saved strategy revision.');
 const portfolios=list.map(meta=>{
  const research=metrics(r.sessions.filter(s=>s.phase==='research'),meta.id,r.capital??500);
  const validation=metrics(r.sessions.filter(s=>s.phase==='validation'),meta.id,research.end,research.protectedReserve??0);
  return {id:meta.id,name:meta.id==='adaptive'?'SMA + ATR stops':meta.name,overall:metrics(r.sessions,meta.id,r.capital??500),research,validation};
 });
 const {sessions,segmented,...rest}=r;
 const dailyReset=[modelRevision,'v76-model1-r8'].includes(r.modelRevision)?list.filter(x=>!isReserveStrategy(x.id)).map(meta=>({id:meta.id,name:meta.id==='adaptive'?'SMA + ATR stops':meta.name,overall:resetMetrics(sessions,meta.id),research:resetMetrics(sessions.filter(s=>s.phase==='research'),meta.id),validation:resetMetrics(sessions.filter(s=>s.phase==='validation'),meta.id)})):undefined;
 return {...rest,window:r.window??'open',capital:r.capital??500,tickSettings:settingsFor(r),editable:r.modelRevision===modelRevision,sessions:sessions.map(({results,shadow,...s})=>s),portfolios,...(dailyReset?{dailyReset,expectancyPolicies:isForwardOpen(r)?{expectancyConservative:expectancyPolicies.expectancyConservative}:expectancyPolicies}:{}),...(isForwardOpen(r)?{forwardOpen:forwardOpenReport(r,portfolios)}:r.modelRevision===modelRevision?{limitExperiment:limitExperimentReport(r,portfolios,dailyReset)}:{}),next:nextSession(r)};
}
// The registered decision uses the carried-balance portfolio, not the best
// observed result. Cost stress is a same-fills arithmetic sensitivity, not a
// re-simulation with a changed risk gate or an optimized transaction cost.
function evaluateDailyRows(rows,minTrades,sePenalty,minSessions=2){
 const n=rows.length,trades=rows.reduce((a,x)=>a+x.trades,0),netPnl=rows.reduce((a,x)=>a+x.pnl,0),mean=n?netPnl/n:null;
 const se=n>1?Math.sqrt(rows.reduce((a,x)=>a+(x.pnl-mean)**2,0)/(n-1)/n):null,score=se===null?null:mean-sePenalty*se;
 const outcome=n<minSessions||trades<minTrades||score===null?'inconclusive':netPnl>0&&score>0?'passed':'failed';
 return {sessions:n,trades,netPnl,mean,se,score,outcome};
}
export function evaluateLimitValidation(rows,minTrades=limitExperiment.minValidationTrades){
 return evaluateDailyRows(rows,minTrades,limitExperiment.sePenalty);
}
export function evaluateForwardFixed(rows,rule=forwardOpenPolicy.fixedEvaluation){
 return evaluateDailyRows(rows,rule.minTrades,rule.sePenalty,rule.minCompletedSessions);
}
function limitExperimentReport(r,portfolios,dailyReset){
 const preset=settingsFor(r);
 const planMatches=['product','window','count','endDate','capital'].every(k=>r[k]===limitExperiment[k])&&Object.entries(limitExperiment.tickSettings).every(([k,v])=>preset[k]===v);
 const candidate=portfolios.find(p=>p.id===limitStrategyId).validation,benchmark=portfolios.find(p=>p.id==='noTrade').validation;
 const baseline=portfolios.find(p=>p.id==='vwapBounce').validation;
 const {outcome,...assessment}=evaluateLimitValidation(candidate.daily);
 const baseCost=r.product==='MES'?4.5:3;
 const sensitivity=[...new Set([baseCost,...limitExperiment.costLevels.filter(x=>x>baseCost)])].map(cost=>({cost,netPnl:candidate.netPnl-(cost-baseCost)*candidate.trades}));
 const complete=nextSession(r)<0;
 return {policy:limitExperiment,planMatches,complete,status:!planMatches?'exploratory':!complete?'pending':outcome,assessment,baselinePnl:baseline.netPnl,benchmarkPnl:benchmark.netPnl,dailyResetPnl:dailyReset.find(p=>p.id===limitStrategyId).validation.netPnl,baseCost,sensitivity,excludedValidation:r.sessions.filter(s=>s.phase==='validation'&&s.state==='excluded').length,orders:candidate.diagnostics.limitOrders??0,filled:candidate.diagnostics.limitFilled??0,expiredUntouched:candidate.diagnostics.limitExpiredUntouched??0,expiredGap:candidate.diagnostics.limitExpiredGap??0,rejectedRisk:candidate.diagnostics.limitRejectedRisk??0};
}
// Daily reset is an alternate research view, not an account equity curve.
// Keep compact, auditable closed-trade summaries even when carried capital is blocked.
function shadowSummary(id,x){
 const pnls=x?.trades.map(t=>t.pnl)??[];
 return {id,pnl:x?.netPnl??0,trades:pnls.length,wins:pnls.filter(v=>v>0).length,gains:pnls.reduce((a,v)=>a+Math.max(0,v),0),losses:pnls.reduce((a,v)=>a+Math.max(0,-v),0),drawdown:x?.maxDrawdown??0,fees:x?.fees??0};
}
function resetMetrics(days,id){
 let pnl=0,trades=0,wins=0,gains=0,losses=0,drawdown=0,fees=0,winningDays=0,tradingDays=0;
 const daily=[];
 for(const d of days){
  if(d.state!=='done')continue;
  const x=d.shadow?.find(v=>v.id===id);check(x,'Missing daily reset result.');
  pnl+=x.pnl;trades+=x.trades;wins+=x.wins;gains+=x.gains;losses+=x.losses;fees+=x.fees;
  drawdown=Math.max(drawdown,x.drawdown);if(x.pnl>0)winningDays++;if(x.trades)tradingDays++;
  daily.push({date:d.date,...x});
 }
 return {netPnl:pnl,sessions:daily.length,trades,wins,winRate:trades?wins/trades:null,profitFactor:losses?gains/losses:null,noLosses:gains>0&&losses===0,expectancy:trades?pnl/trades:null,meanSessionPnl:daily.length?pnl/daily.length:null,maxSessionDrawdown:drawdown,winningDays,tradingDays,fees,daily};
}
// Prospective policy is locked before the first session. Only results actually
// completed (server timestamp) before today's open count, even when the operator
// catches up late. No current-session bars, retroactive date choice or cross-study history.
export function selectForwardOpen(sessions,index,p=forwardOpenPolicy){
 const cutoff=Date.parse(sessions[index].start);
 const history=sessions.slice(0,index).filter(s=>s.state==='done'&&Number.isFinite(s.completedAt)&&s.completedAt<=cutoff).slice(-p.lookback);
 const n=history.length;
 const evidence=p.candidates.map(id=>{
  const rows=history.map(s=>{const x=s.shadow?.find(v=>v.id===id);check(x,'Missing prior forward daily reset result.');return x});
  const {outcome,...v}=evaluateDailyRows(rows,p.minTrades,p.sePenalty);
  return {strategy:id,...v,eligible:n>=p.minSessions&&v.trades>=p.minTrades&&v.score!==null&&v.score>0};
 });
 const eligible=evidence.filter(c=>c.eligible).sort((a,b)=>b.score-a.score);
 const shared={priorSessions:n,eligible:eligible.length,evidence,asOf:new Date(cutoff).toISOString(),historyDates:history.map(s=>s.date)};
 if(!eligible.length)return {...shared,strategy:null,reason:n<p.minSessions?'warmup':'no positive evidence'};
 return {...shared,...eligible[0],eligible:eligible.length,reason:'selected'};
}
function forwardOpenReport(r,portfolios){
 const p=r.registeredPolicy;
 check(p&&p.fixedEvaluation&&p.selectorEvaluation,'Missing registered forward evaluation policy.');
 const x=portfolios.find(x=>x.id===p.id).validation;
 const {outcome,...assessment}=evaluateDailyRows(x.daily,p.minValidationTrades,p.sePenalty);
 const completed=nextSession(r)<0;
 const decisions=r.sessions.filter(s=>s.state==='done').map(s=>s.walkForward[p.id]);
 // BOTH fixed rules are independently judged on every completed prospective
 // session; the research/validation boundary remains a descriptive view.
 const fixedAssessments=p.fixedEvaluation.ids.map(id=>{
  const x=portfolios.find(q=>q.id===id).overall;
  const {outcome,...assessment}=evaluateForwardFixed(x.daily,p.fixedEvaluation);
  return {id,status:completed?outcome:'pending',assessment};
 });
 const benchmarkPnl=portfolios.find(x=>x.id===p.fixedEvaluation.benchmark).overall.netPnl;
 return {policy:p,status:!completed?'pending':outcome,complete:completed,assessment,fixedAssessments,benchmarkPnl,
  selected:decisions.filter(d=>d.strategy).length,warmup:decisions.filter(d=>d.reason==='warmup').length,abstained:decisions.filter(d=>d.reason==='no positive evidence').length,
  excluded:r.sessions.filter(s=>s.state==='excluded').length};
}
// Freeze today's choice using only completed preceding sessions in THIS study.
// Rank the original eight benchmarks by mean daily NET P&L minus the fixed
// policy's SE penalty; require its history and trade minimums and positive score.
// No future/current prices, no cross-study data, no fitted weights or probability claim.
export function selectExpectancy(sessions,index,id='expectancy'){
 const policy=expectancyPolicies[id];check(Object.hasOwn(expectancyPolicies,id),'Unknown expectancy policy.');
 const history=sessions.slice(0,index).filter(s=>s.state==='done').slice(-policy.lookback);
 const n=history.length;
 if(n<policy.minSessions)return {strategy:null,reason:'warmup',priorSessions:n,eligible:0};
 const candidates=revision5Strategies.map(meta=>{
  const rows=history.map(s=>{const x=s.shadow?.find(v=>v.id===meta.id);check(x,'Missing prior daily reset result.');return x});
  const trades=rows.reduce((a,x)=>a+x.trades,0),net=rows.reduce((a,x)=>a+x.pnl,0),mean=net/n;
  const se=Math.sqrt(rows.reduce((a,x)=>a+(x.pnl-mean)**2,0)/(n-1)/n),score=mean-policy.sePenalty*se;
  return {strategy:meta.id,trades,net,mean,se,score};
 }).filter(c=>c.trades>=policy.minTrades&&c.score>0).sort((a,b)=>b.score-a.score);
 if(!candidates.length)return {strategy:null,reason:'no positive evidence',priorSessions:n,eligible:0};
 return {...candidates[0],reason:'selected',priorSessions:n,eligible:candidates.length};
}
export function completeSession(r,i,input,estimate,missingEdges,now=Date.now()){
 check(r.modelRevision===modelRevision&&i===nextSession(r)&&r.sessions[i].state==='reserved','Saved run/session changed.');
 // Decide before observing any current-session replay or price.
 const forward=isForwardOpen(r);
 if(forward)check(!!r.registeredPolicy?.fixedEvaluation&&r.registeredAt<Date.parse(r.sessions[i].start)&&now>=Date.parse(r.sessions[i].end)+DAY,'Forward session not eligible yet.');
 const walkForward=forward?{expectancyConservative:selectForwardOpen(r.sessions,i,r.registeredPolicy)}:Object.fromEntries(Object.keys(expectancyPolicies).map(id=>[id,selectExpectancy(r.sessions,i,id)]));
 // Validate the same input even when all portfolios have exhausted their balances.
 const resetCapital=r.capital??500;
 const baseline=forward?{portfolios:forwardOpenPolicy.candidates.map(strategyId=>({...futuresReplay(input,{strategyId,capital:resetCapital,tickSettings:r.tickSettings}),id:strategyId}))}:compareFutures(input,resetCapital,r.tickSettings);
 const previous=r.sessions.slice(0,i).findLast(s=>s.state==='done');
 const limitReset=forward?null:futuresReplay(input,{strategyId:limitStrategyId,capital:resetCapital,tickSettings:r.tickSettings});
 const resetReplay=id=>id===limitStrategyId?limitReset:baseline.portfolios.find(x=>x.id===id);
 const decisionFor=id=>isExpectancyStrategy(id)?walkForward[policyId(id)]:null;
 const strategyFor=id=>id==='noTrade'?null:isExpectancyStrategy(id)?decisionFor(id).strategy:id;
 const shadow=(forward?forwardOpenStrategies:resetStrategies).map(meta=>shadowSummary(meta.id,resetReplay(strategyFor(meta.id))));
 // Equivalent choices with identical working cash share the same deterministic replay.
 // This uses the already-downloaded bars; no provider or quote changes.
 const replays=new Map();
 function replay(strategyId,capital){
  if(!strategyId||capital<=0)return null;
  if(capital===resetCapital)return resetReplay(strategyId);
  const key=JSON.stringify([strategyId,capital]);
  if(!replays.has(key))replays.set(key,futuresReplay(input,{strategyId,capital,tickSettings:r.tickSettings}));
  return replays.get(key);
 }
 const results=(forward?forwardOpenStrategies:campaignStrategies).map(meta=>{
  const last=previous?.results.find(x=>x.id===meta.id);
  if(previous)check(last,'Missing preceding portfolio result.');
  const capital=last?.end??resetCapital,isReserve=isReserveStrategy(meta.id),isSelector=isSelectorStrategy(meta.id);
  const reserveStart=isReserve?(last?.reserveEnd??0):0,workingStart=capital-reserveStart;
  const decision=decisionFor(meta.id),x=replay(strategyFor(meta.id),workingStart);
  const workingClose=x?.endingEquity??workingStart;
  const sweep=isReserve?sweepReserve(workingClose,reserveStart,r.capital??500):null;
  const trades=x?.trades??[],exitReasons={};
  for(const t of trades)exitReasons[t.reason]=(exitReasons[t.reason]||0)+1;
  const excursions={count:trades.length,mfeSum:trades.reduce((n,t)=>n+t.maxFavorableDollars,0),maeSum:trades.reduce((n,t)=>n+t.maxAdverseDollars,0),maxMfe:Math.max(0,...trades.map(t=>t.maxFavorableDollars)),maxMae:Math.max(0,...trades.map(t=>t.maxAdverseDollars))};
  return {exitReasons,excursions,id:meta.id,start:capital,end:workingClose+reserveStart,pnl:x?.netPnl??0,min:(x?.minEquity??workingStart)+reserveStart,max:(x?.maxEquity??workingStart)+reserveStart,drawdown:x?.maxDrawdown??0,fees:x?.fees??0,pnls:x?.trades.map(t=>t.pnl)??[],diagnostics:x?.diagnostics??{},
   ...(isSelector?{routes:trades.map(t=>({entryTime:t.entryTime,side:t.side,reason:t.reason,pnl:t.pnl,route:decision?{kind:'expectancy',policy:policyId(meta.id),strategy:decision.strategy,priorSessions:decision.priorSessions,score:decision.score}:t.route}))}: {}),
   ...(isReserve?{workingStart,workingEnd:sweep.workingCapital,reserveStart,reserveEnd:sweep.protectedReserve,reserveTransfer:sweep.transfer}: {})};
 });
 Object.assign(r.sessions[i],{state:'done',...(forward?{completedAt:now}:{}),results,shadow,walkForward,estimate,missingEdges,syntheticMinutes:baseline.portfolios[0].syntheticMinutes,instrumentId:baseline.portfolios[0].instrumentId});
 delete r.sessions[i].reason;
 return r;
}
