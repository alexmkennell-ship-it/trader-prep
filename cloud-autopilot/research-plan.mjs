// V77.4/V77.5: immutable, prospective replication registration. No replay, cache,
// broker, provider, AI, alarm or existing campaign mutation. Execution is not
// enabled by this version; a future evaluator must honor this manifest.
import {regularDates} from './research-calendar.mjs';
import {normalizeHypothesis,hypothesisId,tradingRisk} from './director-v2-rules.mjs';
export const researchPlanActions=['futuresResearchPlanStatus','futuresResearchPlanRegister'];
const prefix='futuresResearchPlan:v1:',sourceKey='futuresDirector:v2',products=['MES','MNQ'];
const need=(ok,msg)=>{if(!ok)throw Error(msg)};
const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});
function centralDay(now){const parts=Object.fromEntries(dayFormat.formatToParts(now).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day}
function futureWeekdays(after){
 const dates=[],d=new Date(after+'T12:00:00Z');
 while(dates.length<60){d.setUTCDate(d.getUTCDate()+1);if(d.getUTCDay()!==0&&d.getUTCDay()!==6)dates.push(d.toISOString().slice(0,10))}
 return dates;
}
export async function researchPlan(storage,body,now=Date.now()){
 need(products.includes(body.product),'Choose MES or MNQ.');
 const campaign=await storage.get(sourceKey);
 need(campaign&&body.id===campaign.id,'Choose the current saved campaign.');
 const key=prefix+campaign.id+':'+body.product,existing=await storage.get(key);
 if(body.action===researchPlanActions[0])return {researchPlanVersion:1,plan:existing??null,eligible:!existing&&campaign.status==='completed'};
 need(body.action===researchPlanActions[1]&&body.confirm===true&&[1,2].includes(body.researchPlanVersion),'Explicitly confirm plan registration.');
 need(campaign.status==='completed','Only a completed research campaign can be registered for replication.');
 need(!existing,'A fixed prospective plan is already registered for this campaign and market.');
 const ids=body.ids,p=campaign.jobs[body.product];
 need(Array.isArray(ids)&&ids.length>=1&&ids.length<=3&&new Set(ids).size===ids.length&&ids.every(id=>typeof id==='string'&&id.length<=120),'Select one to three distinct saved configurations.');
 const hypotheses=ids.map(id=>{const e=p.entries.find(x=>x.id===id&&x.stats?.sessions>0&&x.stats?.trades>0);need(e,'Only recorded, non-reference training configurations may be registered.');const h=normalizeHypothesis(e.h);need(hypothesisId(h)===id,'Saved configuration does not reconcile.');return {id,configuration:h,sourceRound:e.round+1}});
 const sourcePlan=(await storage.get(sourceKey+':'+campaign.id+':plans'))?.[body.product];
 need(Array.isArray(sourcePlan)&&sourcePlan.length&&sourcePlan.every(r=>typeof r.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(r.date)&&Number.isFinite(Date.parse(r.date))),'Source date coverage unavailable.');
 const registeredAt=new Date(now).toISOString(),after=[centralDay(now),...sourcePlan.map(r=>r.date)].sort().at(-1),schedule=body.researchPlanVersion===2?regularDates(after):{dates:futureWeekdays(after)},dates=schedule.dates;
 const plan={version:1,sourceCampaign:campaign.id,sourceVersion:'77.2',product:body.product,registeredAt,after,dates,...(schedule.calendar?{calendar:schedule.calendar}:{}),hypotheses,status:'registered-not-running',risk:{contracts:tradingRisk.contracts,capital:tradingRisk.capital,maxTradeRisk:tradingRisk.maxTradeRisk[body.product],maxDailyLoss:tradingRisk.maxDailyLoss,maxTrades:tradingRisk.maxTrades},window:{start:'08:30',end:'10:30',zone:'America/Chicago'},costs:{commissionPerSide:1,baseSlipTicks:1,stressSlipTicks:2},replayRevision:'directorV2-77.2',maxNewDataCents:0,maxAiCents:0,policy:body.researchPlanVersion===2?'Fixed regular-session prospective replication. Separate explicit activation required; cache-only. No purchases, selection or trading. Dates cannot be replaced; missing sessions must be reported.':'Fixed prospective replication only. No automatic execution, downloads, selection or trading. Dates cannot be replaced; missing or closed sessions must be reported. Independent evaluation protocol must be implemented and reviewed before testing.'};
 await storage.put(key,plan);
 return {researchPlanVersion:1,plan,eligible:false};
}
