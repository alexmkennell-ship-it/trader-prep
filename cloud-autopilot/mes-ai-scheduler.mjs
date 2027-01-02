// Dedicated one-off research timer. No broker or market-data access.
export const mesSchedulerName='mes-ai-scheduler-20270101';
export const mesScheduleKey='mesAICloudSchedule:v1';
export const mesLunaSchedulerName='mes-ai-luna-scheduler-20270101';
export const mesLunaScheduleKey='mesAICloudSchedule:luna-v1';
export const mesScoreSchedulerName='mes-ai-score-scheduler-20270101';
export const mesScoreScheduleKey='mesAICloudSchedule:score-v1';
export const mesScoreRepeatSchedulerName='mes-ai-score-repeat-scheduler-20270101';
export const mesScoreRepeatScheduleKey='mesAICloudSchedule:score-v2';
const cap=150, interval=60000;
export async function mesSchedule(storage,env,advance,{launch=false,now=Date.now,luna=false,score=false,repeat=false}={}){
 const key=repeat?mesScoreRepeatScheduleKey:score?mesScoreScheduleKey:luna?mesLunaScheduleKey:mesScheduleKey;
 if((repeat?env.MES_AI_SCORE_REPEAT_20270101:score?env.MES_AI_SCORE_20270101:luna?env.MES_AI_LUNA_20270101:env.MES_AI_COMPARISON_20270101)!=='YES')return {status:'disabled'};
 let job=await storage.get(key);
 if(!job){if(!launch)return {status:'not_started'};job={status:'running',ticks:0};await storage.put(key,job)}
 // An explicit scoring launch can request one recovery; alarms cannot.
 if(score&&!repeat&&launch&&job.status==='blocked'&&!job.resumeUsed){job.status='running';job.resumeUsed=true;job.resumePending=true;await storage.put(key,job)}
 if(repeat&&launch&&['batch_paused','blocked'].includes(job.status)){job.status='running';job.resumePending=true;await storage.put(key,job)}
 if(job.status!=='running')return {status:job.status};
 if(job.ticks>=(repeat?300:cap)){job.status='scheduler_limit';await storage.put(key,job);await storage.deleteAlarm();return {status:job.status}}
 // Set the next wake-up before the request. The original campaign mutex and
 // durable reservation make concurrent ticks safe; never reset paid state.
 job.ticks++;await storage.put(key,job);await storage.setAlarm(now()+interval);
 let result;
 try{result=await advance((score||repeat)&&job.resumePending===true)}catch{return {status:'scheduled',reason:'Background retry will check existing campaign state'}}
 if(result?.error&&/busy/i.test(result.error))return {status:'scheduled',reason:'Research lab busy'};
 if(result?.status==='running'){if(job.resumePending){job.resumePending=false;await storage.put(key,job)}return {status:'running'}}
 if(result?.status==='not_started'||(repeat&&result?.status==='queued')){return {status:'scheduled'}}
 job.status=result?.status||'scheduler_blocked';await storage.put(key,job);await storage.deleteAlarm();
 return {status:job.status};
}
