import {test} from 'node:test';
import assert from 'node:assert/strict';
import {campaignPlan,campaignManage,completeSession,reportRun,modelRevision} from './futures-campaign.mjs';
import {syntheticFutures} from './futures-replay.mjs';
import {futuresLab} from './futures.mjs';
const now=Date.parse('2026-12-17T23:00:00Z');
const plan={product:'MES',count:5,endDate:'2026-12-14'};
function fixture(){
 const data=new Map();
 const storage={async get(k){return structuredClone(data.get(k))},async put(k,v){data.set(k,structuredClone(v))}};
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
 for(let i=0;i<2;i++){r.sessions[i].state='done';r.sessions[i].results=['sma','ema','vwap','vwapBounce','momentum','adaptive'].map(id=>i===0?{id,start:500,end:520,pnl:20,min:495,max:540,drawdown:20,fees:4,pnls:[30,-10]}:{id,start:520,end:490,pnl:-30,min:480,max:525,drawdown:45,fees:4,pnls:[-15,-15]})}
 const p=reportRun(r).portfolios[0].overall;
 assert.equal(p.maxDrawdown,60);assert.equal(p.maxConsecutiveLosses,3);assert.equal(p.profitFactor,.75);assert.equal(p.expectancy,-2.5);assert.equal(p.netPnl,-10);
});
test('one paid session, explicit consent, persistent resume and fixed next day',async t=>{
 const {obj,storage,data}=fixture();let calls=[];const old=global.fetch;t.after(()=>global.fetch=old);
 global.fetch=async(url,opts)=>{calls.push(url);if(url.includes('metadata.get_cost'))return Response.json(.001);
  const start=new URLSearchParams(opts.body).get('start');
  return new Response(syntheticFutures().bars.map((b,i)=>JSON.stringify({hd:{ts_event:new Date(Date.parse(start)+i*60000).toISOString(),rtype:33,instrument_id:b.instrumentId},open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})).join('\n'))};
 const c=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:2,...plan});assert.ok(c.run,c.error);assert.equal(calls.length,0);
 const id=c.run.id,date=c.run.sessions[0].date;
 assert.ok((await futuresLab(obj,{action:'futuresRunQuote',strategyRevision:2,runId:id,date:c.run.sessions[1].date})).error);assert.equal(calls.length,0);
 const q=await futuresLab(obj,{action:'futuresRunQuote',strategyRevision:2,runId:id,date});assert.ok(q.quote,q.error);assert.equal(calls.length,1);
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
 const {run}=await futuresLab(obj,{action:'futuresRunCreate',strategyRevision:2,...plan});const date=run.sessions[0].date;
 const q=await futuresLab(obj,{action:'futuresRunQuote',strategyRevision:2,runId:run.id,date});
 assert.ok((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true})).error);
 const restored=await futuresLab({...obj,ctx:{storage}},{action:'futuresRunGet',runId:run.id});assert.equal(restored.run.sessions[0].state,'failed');
 assert.ok((await futuresLab(obj,{action:'futuresRunQuote',strategyRevision:2,runId:run.id,date})).error);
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
