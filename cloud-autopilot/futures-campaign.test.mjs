import {test} from 'node:test';
import assert from 'node:assert/strict';
import {campaignPlan,campaignManage,completeSession,reportRun,modelRevision} from './futures-campaign.mjs';
import {syntheticFutures,compareFutures} from './futures-replay.mjs';
import {futuresLab} from './futures.mjs';
const now=Date.parse('2026-12-17T23:00:00Z');
const plan={product:'MES',count:5,endDate:'2026-12-14'};
function fixture(){
 const data=new Map();
 const storage={async get(k){return structuredClone(data.get(k))},async put(k,v){if(typeof k==="object"){for(const [key,value] of Object.entries(k))data.set(key,structuredClone(value))}else data.set(k,structuredClone(v))},async delete(k){return data.delete(k)}};
 return {data,storage,obj:{env:{DATABENTO_API_KEY:'fake-key-not-a-secret-for-tests'},ctx:{storage}}};
}
test('fixed chronological plan, weekdays, DST and preassigned validation',()=>{
 const r=campaignPlan(plan,now);
 assert.deepEqual(r.sessions.map(x=>x.date),['2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-14']);
 assert.deepEqual(r.sessions.map(x=>x.phase),['research','research','research','validation','validation']);
 const dst=campaignPlan({...plan,endDate:'2026-11-03'},now);
 assert.equal(dst.sessions[0].start.slice(11,16),'13:30');assert.equal(dst.sessions.at(-1).start.slice(11,16),'14:30');
 assert.throws(()=>campaignPlan({...plan,count:101},now));assert.throws(()=>campaignPlan({...plan,endDate:'2026-12-17'},now));
});
test('carry balances, chronological split and drawdown across daily peaks',()=>{
 const r={...campaignPlan(plan,now),modelRevision,id:'test'};
 for(let i=0;i<5;i++){r.sessions[i].state='reserved';completeSession(r,i,syntheticFutures(),.001,0)}
 const result=reportRun(r);
 for(const p of result.portfolios){
  assert.equal(p.overall.trades,p.research.trades+p.validation.trades);
  assert.equal(p.validation.start,p.research.end);
  assert.equal(p.overall.netPnl,p.research.netPnl+p.validation.netPnl);
  assert.equal(p.overall.daily.length,5);
  assert.ok(p.overall.maxDrawdown>=Math.max(p.research.maxDrawdown,p.validation.maxDrawdown));
  for(let i=1;i<5;i++)assert.equal(r.sessions[i].results.find(x=>x.id===p.id).start,r.sessions[i-1].results.find(x=>x.id===p.id).end);
  assert.ok(Math.abs(p.overall.netPnl-p.overall.daily.reduce((n,d)=>n+d.pnl,0))<1e-7);
 }
 assert.equal(result.next,-1);assert.ok(!JSON.stringify(result).includes('"pnls"'));
});
test('cross-day drawdown and consecutive losses use actual realized sequence',()=>{
 const r={...campaignPlan(plan,now),modelRevision:'v75-model1-r5',id:'test'};
 for(let i=0;i<2;i++){r.sessions[i].state='done';r.sessions[i].results=['sma','ema','vwap','vwapBounce','vwapBounceRelaxed','crt','momentum','adaptive'].map(id=>i===0?{id,start:500,end:520,pnl:20,min:495,max:540,drawdown:20,fees:4,pnls:[30,-10]}:{id,start:520,end:490,pnl:-30,min:480,max:525,drawdown:45,fees:4,pnls:[-15,-15]})}
 const p=reportRun(r).portfolios[0].overall;
 assert.equal(p.maxDrawdown,60);assert.equal(p.maxConsecutiveLosses,3);assert.equal(p.profitFactor,.75);assert.equal(p.expectancy,-2.5);assert.equal(p.netPnl,-10);
});
test('one paid session, explicit consent, persistent resume and fixed next day',async t=>{
 const {obj,storage,data}=fixture();let calls=[];const old=global.fetch;t.after(()=>global.fetch=old);
 global.fetch=async(url,opts)=>{calls.push(url);if(url.includes('metadata.get_cost'))return Response.json(.001);
  const start=new URLSearchParams(opts.body).get('start');
  return new Response(syntheticFutures().bars.map((b,i)=>JSON.stringify({hd:{ts_event:new Date(Date.parse(start)+i*60000).toISOString(),rtype:33,instrument_id:b.instrumentId},open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})).join('\n'))};
 const c=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan});assert.ok(c.run,c.error);assert.equal(calls.length,0);
 const id=c.run.id,date=c.run.sessions[0].date;
 assert.ok((await futuresLab(obj,{action:'futuresRunQuote',strategyRevision:9,runId:id,date:c.run.sessions[1].date})).error);assert.equal(calls.length,0);
 const q=await futuresLab(obj,{action:'futuresRunQuote',strategyRevision:9,runId:id,date});assert.ok(q.quote,q.error);assert.equal(calls.length,1);
 assert.ok((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id})).error);
 const done=await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true});assert.ok(done.run,done.error);assert.equal(done.run.next,1);assert.equal(calls.length,3);
 assert.ok((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true})).error);
 const restored=await futuresLab({...obj,ctx:{storage}},{action:'futuresRunGet',runId:id});assert.deepEqual(restored.run,done.run);
 const listed=await futuresLab(obj,{action:'futuresRuns'});assert.equal(listed.runs[0].completed,1);
 assert.ok((await futuresLab(obj,{action:'futuresRunSkip',runId:id,date,confirm:true})).error);
 const skipped=await futuresLab(obj,{action:'futuresRunSkip',runId:id,date:done.run.sessions[1].date,confirm:true});assert.equal(skipped.run.next,2);assert.equal(skipped.run.sessions[1].state,'excluded');
 assert.equal(calls.length,3);
 assert.ok(!JSON.stringify([...data]).includes('"bars"'));
});
test('failed reserved session requires explicit retry and skip never downloads',async t=>{
 const {obj,storage}=fixture();const old=global.fetch;t.after(()=>global.fetch=old);let paid=0;
 global.fetch=async(url)=>{if(url.includes('metadata.get_cost'))return Response.json(.001);paid++;throw Error('lost connection')};
 const {run}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan});const date=run.sessions[0].date;
 const q=await futuresLab(obj,{action:'futuresRunQuote',strategyRevision:9,runId:run.id,date});
 assert.ok((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true})).error);
 const restored=await futuresLab({...obj,ctx:{storage}},{action:'futuresRunGet',runId:run.id});assert.equal(restored.run.sessions[0].state,'failed');
 assert.ok((await futuresLab(obj,{action:'futuresRunQuote',strategyRevision:9,runId:run.id,date})).error);
 assert.equal(paid,1);
 const skipped=await futuresLab(obj,{action:'futuresRunSkip',runId:run.id,date,confirm:true});assert.equal(skipped.run.next,1);
 const st=await futuresLab(obj,{action:'futuresStatus'});assert.equal(st.downloads,1);assert.equal(st.estimatedReserved,.001);
});

test('legacy saved study preserves breakout and cannot mix new revision',async()=>{
 const {storage}=fixture();
 const r={...campaignPlan(plan,now),modelRevision:'v75-model1-r1',id:'12345678-1234-1234-1234-123456789abc'};
 r.sessions[0].state='done';
 r.sessions[0].results=['sma','ema','vwap','breakout','momentum','adaptive'].map(id=>({id,start:500,end:510,pnl:10,min:490,max:510,drawdown:10,fees:2,pnls:[10]}));
 await storage.put('futuresRun:'+r.id,r);
 const out=await campaignManage(storage,{action:'futuresRunGet',runId:r.id});
 assert.equal(out.run.editable,false);
 assert.equal(out.run.portfolios.find(p=>p.id==='breakout').overall.netPnl,10);
 assert.ok(!out.run.portfolios.some(p=>p.id==='vwapBounce'));
 await assert.rejects(campaignManage(storage,{action:'futuresRunSkip',runId:r.id,date:r.sessions[1].date,confirm:true}),/read-only/);
});

test('revision 2 saved studies remain readable, with capital warning and explicit deletion',async()=>{
 const {storage}=fixture();
 const r={...campaignPlan(plan,now),modelRevision:'v75-model1-r2',id:'12345678-1234-1234-1234-123456789abc'};
 r.sessions[0].state='done';r.sessions[0].results=['sma','ema','vwap','vwapBounce','momentum','adaptive'].map(id=>({id,start:500,end:245,pnl:-255,min:245,max:500,drawdown:255,fees:2,pnls:[-255]}));
 await storage.put('futuresRun:'+r.id,r);await storage.put('futuresRunIndex',[r.id]);
 const out=await campaignManage(storage,{action:'futuresRunGet',runId:r.id});
 assert.equal(out.run.portfolios.length,6);assert.equal(out.run.editable,false);assert.equal(out.run.portfolios[0].validation.capitalBlockedAtEnd,true);
 await assert.rejects(campaignManage(storage,{action:'futuresRunDelete',runId:r.id}),/confirm/);
 assert.equal((await campaignManage(storage,{action:'futuresRunDelete',runId:r.id,confirm:true})).deleted,r.id);
 assert.equal((await campaignManage(storage,{action:'futuresRuns'})).runs.length,0);
});
test('batch estimate never downloads; one confirmation per ordered offset, durable resume and duplicate refusal',async t=>{
 const {obj,storage}=fixture();const old=global.fetch;t.after(()=>global.fetch=old);let paid=0,free=0;
 global.fetch=async(url,opts)=>{if(url.includes('metadata.get_cost')){free++;return Response.json(.001)}
  paid++;const start=new URLSearchParams(opts.body).get('start');
  return new Response(syntheticFutures().bars.map((b,i)=>JSON.stringify({hd:{ts_event:new Date(Date.parse(start)+i*60000).toISOString(),rtype:33,instrument_id:b.instrumentId},open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})).join('\n'))};
 const {run}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan,capital:1000});
 assert.equal(run.capital,1000);assert.equal(run.portfolios.length,19);
 const q=await futuresLab(obj,{action:'futuresBatchQuote',strategyRevision:9,runId:run.id});
 assert.ok(q.batch,q.error);assert.equal(q.batch.items.length,5);assert.equal(free,5);assert.equal(paid,0);
 const req={action:'futuresBatchStep',strategyRevision:9,runId:run.id,id:q.batch.id,index:0,confirm:true};
 assert.ok((await futuresLab(obj,{...req,confirm:false})).error);assert.ok((await futuresLab(obj,{...req,index:1})).error);assert.equal(paid,0);
 const done=await futuresLab(obj,req);assert.ok(done.run,done.error);assert.equal(done.batchNext,1);assert.equal(paid,1);assert.equal(done.run.portfolios[0].overall.start,1000);
 assert.ok((await futuresLab(obj,req)).error);assert.equal(paid,1);
 for(let index=1;index<5;index++){const result=await futuresLab(obj,{...req,index});assert.ok(result.run,result.error);assert.equal(result.batchNext,index===4?null:index+1)}
 assert.equal(paid,5);assert.equal((await futuresLab(obj,{action:'futuresRunGet',runId:run.id})).run.next,-1);
 assert.equal((await futuresLab(obj,{action:'futuresStatus'})).downloads,5);
});
test('batch price increase prevents paid download, failed session cannot reuse approval',async t=>{
 const {obj,storage}=fixture();const old=global.fetch;t.after(()=>global.fetch=old);let paid=0,cost=.001;
 global.fetch=async(url)=>{if(url.includes('metadata.get_cost'))return Response.json(cost);paid++;throw Error('lost connection')};
 const {run}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan});
 const q=await futuresLab(obj,{action:'futuresBatchQuote',strategyRevision:9,runId:run.id});
 const req={action:'futuresBatchStep',strategyRevision:9,runId:run.id,id:q.batch.id,index:0,confirm:true};
 cost=.002;assert.ok((await futuresLab(obj,req)).error);assert.equal(paid,0);
 cost=.001;assert.ok((await futuresLab(obj,req)).error);assert.equal(paid,1);
 assert.ok((await futuresLab(obj,req)).error);assert.equal(paid,1);
 assert.equal((await futuresLab(obj,{action:'futuresStatus'})).downloads,1);
});

test('saved custom tick settings persist through sessions, revision 3 reads original defaults',async()=>{
 const {storage}=fixture();
 const {run}=await campaignManage(storage,{action:'futuresRunCreate',...plan,capital:1000,tickSettings:{fixedStop:20,fixedTarget:40,atrMin:16,atrMax:16}});
 assert.equal(run.tickSettings.fixedStop,20);assert.equal(run.tickSettings.atrMax,16);
 const r=await storage.get('futuresRun:'+run.id);
 r.sessions[0].state='reserved';completeSession(r,0,syntheticFutures(),.001,0);
 assert.equal(reportRun(r).tickSettings.fixedTarget,40);
 assert.equal(reportRun(r).portfolios.find(p=>p.id==='sma').overall.netPnl,compareFutures(syntheticFutures(),1000,r.tickSettings).portfolios.find(p=>p.id==='sma').netPnl);
 const legacy={...r,modelRevision:'v75-model1-r3',tickSettings:undefined};
 assert.equal(reportRun(legacy).tickSettings.fixedStop,12);assert.equal(reportRun(legacy).editable,false);
});

test('Preset A is frozen and revision 4 defaults remain historically accurate',async()=>{
 const {storage}=fixture();
 const {run}=await campaignManage(storage,{action:'futuresRunCreate',...plan});
 assert.deepEqual(run.tickSettings,{fixedStop:12,fixedTarget:24,atrMin:12,atrMax:32,atrMultiplier:2,atrRewardRatio:2,crtMaxStop:24,crtMaxTarget:0,maxDailyLoss:50,maxTrades:3});
 const saved=await storage.get('futuresRun:'+run.id);
 const old=reportRun({...saved,modelRevision:'v75-model1-r4',tickSettings:undefined});
 assert.equal(old.editable,false);assert.equal(old.tickSettings.atrMin,8);assert.equal(old.tickSettings.atrMax,24);assert.equal(old.tickSettings.atrMultiplier,1.5);
 assert.throws(()=>campaignPlan({...plan,tickSettings:{maxTrades:11}},now),/limit/);
 assert.throws(()=>campaignPlan({...plan,tickSettings:{maxDailyLoss:0}},now),/limit/);
});
test('paired batch: two immutable configurations, one download per date, shared provenance and no bars stored',async t=>{
 const {obj,data,storage}=fixture(),old=global.fetch;t.after(()=>global.fetch=old);let paid=0,free=0;
 global.fetch=async(url,opts)=>{if(url.includes('metadata.get_cost')){free++;return Response.json(.001)}
  paid++;const start=new URLSearchParams(opts.body).get('start');
  return new Response(syntheticFutures().bars.map((b,i)=>JSON.stringify({hd:{ts_event:new Date(Date.parse(start)+i*60000).toISOString(),rtype:33,instrument_id:b.instrumentId},open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})).join('\n'))};
 const {run:a}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan,capital:1000});
 const {run:b}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan,capital:1000,tickSettings:{atrMin:8,atrMax:24,atrMultiplier:1.5,maxTrades:1,maxDailyLoss:25}});
 // Four remaining slots cannot pay for a five-session paired batch.
 const day=new Date().toISOString().slice(0,10);
 await storage.put('futuresBudget',{day,downloads:996,estimated:.10});
 const request={action:'futuresBatchQuote',strategyRevision:9,runId:a.id,pairedRunId:b.id};
 assert.match((await futuresLab(obj,request)).error,/remaining daily downloads/);assert.equal(free,0);assert.equal(paid,0);
 await storage.put('futuresBudget',{day,downloads:995,estimated:.10});
 const q=await futuresLab(obj,request);
 assert.ok(q.batch,q.error);assert.equal(q.batch.pairedRunId,b.id);assert.equal(q.batch.total,.005);assert.equal(paid,0);
 assert.equal(free,5);
 const req={action:'futuresBatchStep',strategyRevision:9,runId:a.id,id:q.batch.id,index:0,confirm:true};
 assert.ok((await futuresLab(obj,{...req,confirm:false})).error);assert.equal(paid,0);
 for(let index=0;index<5;index++){
  const result=await futuresLab(obj,{...req,index,pairedRunId:'ignored',tickSettings:{maxTrades:10}});assert.ok(result.run,result.error);
  assert.equal(result.pairedRun.id,b.id);assert.equal(result.run.sessions[index].sharedWith,b.id);assert.equal(result.pairedRun.sessions[index].sharedWith,a.id);
  assert.equal(result.pairedRun.sessions[index].estimate,0);assert.equal(result.pairedRun.tickSettings.maxTrades,1);assert.equal(result.pairedRun.tickSettings.maxDailyLoss,25);
  assert.ok(result.pairedRun.portfolios.every(p=>p.overall.daily.every(d=>d.trades<=1)));
  assert.equal(paid,index+1);
 }
 assert.equal((await futuresLab(obj,{action:'futuresStatus'})).downloads,1000);
 assert.equal((await futuresLab(obj,{action:'futuresRunGet',runId:b.id})).run.next,-1);
 assert.ok(!JSON.stringify([...data]).includes('"bars"'));
 assert.ok((await futuresLab(obj,req)).error);assert.equal(paid,5);
});
test('paired quote refuses mismatched or identical plan and refuses changed secondary before paid request',async t=>{
 const {obj,storage}=fixture(),old=global.fetch;t.after(()=>global.fetch=old);let calls=0;
 global.fetch=async()=>{calls++;return Response.json(.001)};
 const {run:a}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan});
 const {run:b}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan,tickSettings:{maxTrades:1}});
 const {run:c}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan,capital:1000});
 const {run:d}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan,window:'midday',tickSettings:{maxTrades:1}});
 const req={action:'futuresRunQuote',strategyRevision:9,runId:a.id,date:a.sessions[0].date};
 assert.ok((await futuresLab(obj,{...req,pairedRunId:a.id})).error);
 assert.ok((await futuresLab(obj,{...req,pairedRunId:c.id})).error);
 assert.match((await futuresLab(obj,{...req,pairedRunId:d.id})).error,/identical contract, capital, dates/);assert.equal(calls,0);
 const q=await futuresLab(obj,{...req,pairedRunId:b.id});assert.ok(q.quote,q.error);assert.equal(q.quote.paired.runId,b.id);assert.equal(calls,1);
 await futuresLab(obj,{action:'futuresRunSkip',runId:b.id,date:b.sessions[0].date,confirm:true});
 assert.ok((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true})).error);assert.equal(calls,1);
});
test('failed paired download marks both failed with one reservation; no automatic repeats',async t=>{
 const {obj}=fixture(),old=global.fetch;t.after(()=>global.fetch=old);let paid=0;
 global.fetch=async url=>{if(url.includes('metadata.get_cost'))return Response.json(.001);paid++;throw Error('offline')};
 const {run:a}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan});
 const {run:b}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan,tickSettings:{maxTrades:1}});
 const q=await futuresLab(obj,{action:'futuresRunQuote',strategyRevision:9,runId:a.id,pairedRunId:b.id,date:a.sessions[0].date});assert.ok(q.quote,q.error);
 assert.ok((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true})).error);
 for(const r of [a,b])assert.equal((await futuresLab(obj,{action:'futuresRunGet',runId:r.id})).run.sessions[0].state,'failed');
 assert.ok((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true})).error);
 assert.equal(paid,1);assert.equal((await futuresLab(obj,{action:'futuresStatus'})).downloads,1);
 const skip={action:'futuresRunSkip',runId:a.id,pairedRunId:b.id,date:a.sessions[0].date};
 assert.ok((await futuresLab(obj,{...skip,confirm:false})).error);
 const skipped=await futuresLab(obj,{...skip,confirm:true});assert.equal(skipped.run.next,1);assert.equal(skipped.pairedRun.next,1);assert.equal(skipped.pairedRun.sessions[0].state,'excluded');assert.equal(paid,1);
});
test('campaign excursion and exit statistics reconcile; older records do not invent diagnostics',()=>{
 const r={...campaignPlan({...plan,capital:1000},now),modelRevision,id:'test'};
 r.sessions[0].state='reserved';completeSession(r,0,syntheticFutures(),.01,0);
 for(const p of reportRun(r).portfolios){
  const x=p.overall;
  if(x.trades){assert.equal(Object.values(x.exitReasons).reduce((n,v)=>n+v,0),x.trades);assert.equal(x.excursions.count,x.trades);assert.ok(x.excursions.maxMae>=x.excursions.averageMae);assert.ok(x.excursions.maxMfe>=x.excursions.averageMfe)}
 }
});


test('bulk export returns all current, legacy and unfinished derived reports with no spending or writes',async t=>{
 const {obj,storage,data}=fixture();const old=global.fetch;t.after(()=>global.fetch=old);let calls=0;global.fetch=async()=>{calls++;throw Error('Provider must not be called')};
 const {run:a}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan,capital:1000});assert.ok(a);
 const {run:b}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan,tickSettings:{atrMin:8,atrMax:24,atrMultiplier:1.5}});assert.ok(b);
 const saved=await storage.get('futuresRun:'+a.id);saved.sessions[0].state='reserved';completeSession(saved,0,syntheticFutures(),.001,0);await storage.put('futuresRun:'+a.id,saved);
 const legacy={...campaignPlan(plan,now),modelRevision:'v75-model1-r1',id:crypto.randomUUID()};delete legacy.tickSettings;legacy.sessions[0].state='excluded';await storage.put('futuresRun:'+legacy.id,legacy);
 await storage.put('futuresRunIndex',[b.id,a.id,legacy.id,crypto.randomUUID()]);
 await storage.put('futuresBudget',{day:new Date().toISOString().slice(0,10),downloads:3,estimated:.01,ticket:{id:'existing-approval'}});
 const before=structuredClone([...data]);
 const exported=await futuresLab(obj,{action:'futuresRunsExport'});assert.equal(exported.exportVersion,1);assert.equal(exported.studyCount,3);assert.ok(Number.isFinite(Date.parse(exported.exportedAt)));
 assert.deepEqual(exported.studies.map(r=>r.id),[b.id,a.id,legacy.id]);
 assert.equal(exported.studies[0].next,0);assert.equal(exported.studies[1].next,1);assert.equal(exported.studies[1].capital,1000);
 assert.equal(exported.studies[2].tickSettings.atrMin,8);assert.equal(exported.studies[2].editable,false);assert.equal(exported.studies[2].sessions[0].state,'excluded');
 for(const r of exported.studies)assert.deepEqual(r,(await futuresLab(obj,{action:'futuresRunGet',runId:r.id})).run);
 assert.doesNotMatch(JSON.stringify(exported),/"bars"|"pnls"|"existing-approval"/);assert.equal(calls,0);assert.deepEqual([...data],before);
 const empty=await futuresLab(fixture().obj,{action:'futuresRunsExport'});assert.equal(empty.studyCount,0);assert.deepEqual(empty.studies,[]);
});

test('50-study capacity preserves existing results, refuses the 51st and exports every saved study without provider calls',async t=>{
 const {obj,storage,data}=fixture();const old=global.fetch;t.after(()=>global.fetch=old);let calls=0;global.fetch=async()=>{calls++;throw Error('Provider must not be called')};
 // Simulated existing completed 30-day studies at the old capacity.
 const template={...campaignPlan({...plan,count:30,capital:1000},now),modelRevision,created:now};
 for(let i=0;i<30;i++){template.sessions[i].state='reserved';completeSession(template,i,syntheticFutures(),.001,0)}
 const originalIds=[];
 for(let i=0;i<12;i++){const id=crypto.randomUUID();originalIds.push(id);await storage.put('futuresRun:'+id,{...template,id})}
 await storage.put('futuresRunIndex',originalIds);
 const original=await Promise.all(originalIds.map(id=>storage.get('futuresRun:'+id)));
 const created=[];
 for(let i=12;i<50;i++){
  const result=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan});
  assert.ok(result.run,result.error);assert.equal(result.maxSavedStudies,50);created.push(result.run.id);
 }
 const list=await futuresLab(obj,{action:'futuresRuns'});assert.equal(list.maxSavedStudies,50);assert.equal(list.runs.length,50);
 assert.deepEqual(list.runs.map(r=>r.id),[...created.reverse(),...originalIds]);
 const before=structuredClone([...data]);
 const refused=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:9,...plan});
 assert.match(refused.error,/limit reached \(50\)/);assert.deepEqual([...data],before);
 const exported=await futuresLab(obj,{action:'futuresRunsExport'});assert.equal(exported.studyCount,50);
 assert.deepEqual(exported.studies.map(r=>r.id),list.runs.map(r=>r.id));
 for(const r of original){assert.deepEqual(await storage.get('futuresRun:'+r.id),r);assert.deepEqual(exported.studies.find(s=>s.id===r.id),reportRun(r))}
 assert.deepEqual([...data],before);assert.equal(calls,0);
});

test('extended session plans remain fixed and chronological across DST',()=>{
 for(const count of [50,75,100,250,500,750,1000]){
  const r=campaignPlan({...plan,count},now);
  assert.equal(r.sessions.length,count);
  assert.equal(r.split,Math.floor(count*.7));
  assert.equal(r.sessions.filter(s=>s.phase==='research').length,r.split);
  assert.equal(r.sessions.filter(s=>s.phase==='validation').length,count-r.split);
  assert.equal(new Set(r.sessions.map(s=>s.date)).size,count);
  assert.ok(r.sessions.every((s,i)=>i===0||s.date>r.sessions[i-1].date));
  assert.ok(r.sessions.every(s=>![0,6].includes(new Date(s.date+'T00:00:00Z').getUTCDay())));
  assert.ok(r.sessions.some(s=>s.start.slice(11,16)==='13:30'));
  assert.ok(r.sessions.some(s=>s.start.slice(11,16)==='14:30'));
 }
 for(const count of [31,99,101,1001,'100'])assert.throws(()=>campaignPlan({...plan,count},now),/supported study size/);
});

test('100-session study completes in four explicit approvals, reserves one download per session and exports 70/30 results',async t=>{
 const {obj,storage}=fixture(),old=global.fetch;t.after(()=>global.fetch=old);
 let free=0,paid=0;const data=syntheticFutures().bars;
 global.fetch=async(url,opts)=>{
  if(url.includes('metadata.get_cost')){free++;return Response.json(.001)}
  paid++;const start=Date.parse(new URLSearchParams(opts.body).get('start'));
  return new Response(data.map((b,i)=>JSON.stringify({hd:{ts_event:new Date(start+i*60000).toISOString(),rtype:33,instrument_id:b.instrumentId},open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})).join('\n'));
 };
 const request=body=>futuresLab(obj,{strategyRevision:9,...body});
 const {run}=await request({action:'futuresRunCreate',...plan,count:100,capital:1000});
 assert.equal(run.modelRevision,'v76-model1-r9');
 assert.equal(run.portfolios.length,19);
 const day=new Date().toISOString().slice(0,10);
 await storage.put('futuresBudget',{day,downloads:900,estimated:.1});
 let saved=run;
 for(const count of [30,30,30,10]){
  const previous=paid;
  const budget=await storage.get('futuresBudget');delete budget.lastQuote;await storage.put('futuresBudget',budget);
  const q=await request({action:'futuresBatchQuote',runId:run.id});
  assert.ok(q.batch,q.error);assert.equal(q.batch.items.length,count);
  assert.equal(paid,previous);assert.equal(q.batch.items[0].campaign.index,previous);
  assert.equal(q.batch.items.at(-1).campaign.index,previous+count-1);
  assert.equal(q.batch.paidCount,count);assert.equal(q.batch.cachedCount,0);
  const req={action:'futuresBatchStep',runId:run.id,id:q.batch.id,index:0,confirm:true};
  assert.ok((await request({...req,confirm:false})).error);
  assert.equal(paid,previous);
  for(let index=0;index<count;index++){
   const d=await request({...req,index});assert.ok(d.run,d.error);
   assert.equal(d.batchNext,index===count-1?null:index+1);
   assert.equal(d.downloads,900+previous+index+1);
   assert.equal(d.run.sessions[previous+index].state,'done');
   assert.equal(d.run.sessions[previous+index].cacheStored,false);
   saved=d.run;
  }
  assert.ok((await request({...req,index:count})).error);
  assert.equal(paid,previous+count);
 }
 assert.equal(saved.next,-1);assert.equal(paid,100);assert.equal(free,200);
 const status=await request({action:'futuresStatus'});
 assert.equal(status.downloads,1000);assert.ok(Math.abs(status.estimatedReserved-.2)<1e-9);
 assert.equal(status.cache.enabled,false);assert.equal(status.cache.count,0);
 const report=(await request({action:'futuresRunsExport'})).studies[0];
 assert.equal(report.id,run.id);assert.equal(report.editable,true);
 for(const p of report.portfolios){
  assert.equal(p.overall.daily.length,100);
  assert.equal(p.research.daily.length,70);assert.equal(p.validation.daily.length,30);
  assert.equal(p.validation.start,p.research.end);
  assert.ok(Math.abs(p.overall.netPnl-p.research.netPnl-p.validation.netPnl)<1e-7);
 }
 assert.ok(!JSON.stringify(report).includes('"bars"'));
});
