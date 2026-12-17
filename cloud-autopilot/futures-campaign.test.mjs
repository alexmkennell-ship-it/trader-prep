import {test} from 'node:test';
import assert from 'node:assert/strict';
import {campaignPlan,campaignManage,completeSession,reportRun,modelRevision} from './futures-campaign.mjs';
import {syntheticFutures,compareFutures} from './futures-replay.mjs';
import {futuresLab} from './futures.mjs';
const now=Date.parse('2026-12-17T23:00:00Z');
const plan={product:'MES',count:5,endDate:'2026-12-14'};
function fixture(){
 const data=new Map();
 const storage={async get(k){return structuredClone(data.get(k))},async put(k,v){data.set(k,structuredClone(v))},async delete(k){return data.delete(k)}};
 return {data,storage,obj:{env:{DATABENTO_API_KEY:'fake-key-not-a-secret-for-tests'},ctx:{storage}}};
}
test('fixed chronological plan, weekdays, DST and preassigned validation',()=>{
 const r=campaignPlan(plan,now);
 assert.deepEqual(r.sessions.map(x=>x.date),['2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-14']);
 assert.deepEqual(r.sessions.map(x=>x.phase),['research','research','research','validation','validation']);
 const dst=campaignPlan({...plan,endDate:'2026-11-03'},now);
 assert.equal(dst.sessions[0].start.slice(11,16),'13:30');assert.equal(dst.sessions.at(-1).start.slice(11,16),'14:30');
 assert.throws(()=>campaignPlan({...plan,count:31},now));assert.throws(()=>campaignPlan({...plan,endDate:'2026-12-17'},now));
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
 const r={...campaignPlan(plan,now),modelRevision,id:'test'};
 for(let i=0;i<2;i++){r.sessions[i].state='done';r.sessions[i].results=['sma','ema','vwap','vwapBounce','vwapBounceRelaxed','crt','momentum','adaptive'].map(id=>i===0?{id,start:500,end:520,pnl:20,min:495,max:540,drawdown:20,fees:4,pnls:[30,-10]}:{id,start:520,end:490,pnl:-30,min:480,max:525,drawdown:45,fees:4,pnls:[-15,-15]})}
 const p=reportRun(r).portfolios[0].overall;
 assert.equal(p.maxDrawdown,60);assert.equal(p.maxConsecutiveLosses,3);assert.equal(p.profitFactor,.75);assert.equal(p.expectancy,-2.5);assert.equal(p.netPnl,-10);
});
test('one paid session, explicit consent, persistent resume and fixed next day',async t=>{
 const {obj,storage,data}=fixture();let calls=[];const old=global.fetch;t.after(()=>global.fetch=old);
 global.fetch=async(url,opts)=>{calls.push(url);if(url.includes('metadata.get_cost'))return Response.json(.001);
  const start=new URLSearchParams(opts.body).get('start');
  return new Response(syntheticFutures().bars.map((b,i)=>JSON.stringify({hd:{ts_event:new Date(Date.parse(start)+i*60000).toISOString(),rtype:33,instrument_id:b.instrumentId},open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})).join('\n'))};
 const c=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:4,...plan});assert.ok(c.run,c.error);assert.equal(calls.length,0);
 const id=c.run.id,date=c.run.sessions[0].date;
 assert.ok((await futuresLab(obj,{action:'futuresRunQuote',strategyRevision:4,runId:id,date:c.run.sessions[1].date})).error);assert.equal(calls.length,0);
 const q=await futuresLab(obj,{action:'futuresRunQuote',strategyRevision:4,runId:id,date});assert.ok(q.quote,q.error);assert.equal(calls.length,1);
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
 const {run}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:4,...plan});const date=run.sessions[0].date;
 const q=await futuresLab(obj,{action:'futuresRunQuote',strategyRevision:4,runId:run.id,date});
 assert.ok((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true})).error);
 const restored=await futuresLab({...obj,ctx:{storage}},{action:'futuresRunGet',runId:run.id});assert.equal(restored.run.sessions[0].state,'failed');
 assert.ok((await futuresLab(obj,{action:'futuresRunQuote',strategyRevision:4,runId:run.id,date})).error);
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
 const {run}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:4,...plan,capital:1000});
 assert.equal(run.capital,1000);assert.equal(run.portfolios.length,8);
 const q=await futuresLab(obj,{action:'futuresBatchQuote',strategyRevision:4,runId:run.id});
 assert.ok(q.batch,q.error);assert.equal(q.batch.items.length,5);assert.equal(free,5);assert.equal(paid,0);
 const req={action:'futuresBatchStep',strategyRevision:4,runId:run.id,id:q.batch.id,index:0,confirm:true};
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
 const {run}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:4,...plan});
 const q=await futuresLab(obj,{action:'futuresBatchQuote',strategyRevision:4,runId:run.id});
 const req={action:'futuresBatchStep',strategyRevision:4,runId:run.id,id:q.batch.id,index:0,confirm:true};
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
