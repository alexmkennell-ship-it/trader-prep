import {test} from 'node:test';
import assert from 'node:assert/strict';
import {futuresLab,limits} from './futures.mjs';
import {loadRun} from './futures-campaign.mjs';
import {cacheControl,configureCache,fingerprint,storeCache} from './futures-cache.mjs';
import {syntheticFutures} from './futures-replay.mjs';

const startTime=Date.parse('2026-12-21T20:00:00Z');
function fixture(t){
 const data=new Map();
 let alarm=null,now=startTime;
 t.mock.method(Date,'now',()=>now);
 const storage={
  async get(key){return structuredClone(data.get(key))},
  async put(key,value){
   for(const [k,v] of typeof key==='string'?[[key,value]]:Object.entries(key))data.set(k,structuredClone(v));
  },
  async list({prefix}){return new Map([...data].filter(([key])=>key.startsWith(prefix)).map(([key,value])=>[key,structuredClone(value)]))},
  async delete(key){for(const k of [key].flat())data.delete(k)},
  async setAlarm(time){alarm=time},
  async deleteAlarm(){alarm=null}
 };
 const newObject=()=>({ctx:{storage},env:{DATABENTO_API_KEY:'test-key-for-historical-data-only'}});
 let obj=newObject();
 const request=(action,params={})=>futuresLab(obj,{action,strategyRevision:9,...params});
 return {storage,request,get alarm(){return alarm},async advance(){
  assert.ok(alarm&&alarm>=now);
  now=alarm;alarm=null;obj=newObject(); // Model hibernation or instance replacement between steps.
  return futuresLab(obj,{},true);
 }};
}
const usual={product:'MNQ',count:5,endDate:'2026-12-18'};
function barsFor(session,product){
 return {...syntheticFutures(product),source:'databento',missingEdges:0,bars:syntheticFutures(product).bars.map((b,i)=>({...b,time:new Date(Date.parse(session.start)+i*60000).toISOString()}))};
}
function vendorBody(options){
 const f=new URLSearchParams(options.body);
 const input=barsFor({start:f.get('start')},f.get('symbols').split('.')[0]);
 return new Response(input.bars.map(b=>JSON.stringify({hd:{ts_event:b.time,rtype:33,instrument_id:b.instrumentId},open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})).join('\n'));
}
async function prepare(f,plan=usual){
 const {run,error}=await f.request('futuresRunCreate',plan);
 assert.ok(run,error);
 const params={runId:run.id,confirm:true};
 return {run,params,status:async()=>(await f.request('futuresStudyStatus',params)).job};
}

test('one authorization advances a 1,000-session MNQ study through 31 cached sessions and resumes after pause',async t=>{
 const f=fixture(t),{run,params,status}=await prepare(f,{...usual,count:1000});
 assert.equal(limits.maxStudySessions,1000);
 assert.equal(run.sessions.length,1000);assert.equal(run.split,700);
 t.mock.method(globalThis,'fetch',()=>assert.fail('A cache-only authorization must never reach Databento.'));
 const cache=await cacheControl(f.storage);await configureCache(f.storage,cache,true);
 for(const s of run.sessions.slice(0,32)){
  const spec={product:run.product,start:s.start,end:s.end},input=barsFor(s,run.product);
  await storeCache(f.storage,cache,spec,input,await fingerprint(input));
 }
 assert.ok((await f.request('futuresStudyAuthorize',{...params,confirm:false,maxCents:0})).error);
 assert.equal(f.alarm,null);
 assert.equal((await f.request('futuresStudyAuthorize',{...params,maxCents:0})).job.status,'running');
 for(let i=0;i<31;i++)await f.advance();
 assert.equal((await status()).completed,31);
 assert.equal((await f.request('futuresStudyPause',params)).job.status,'paused');
 assert.equal(f.alarm,null);
 assert.equal((await f.request('futuresStudyResume',params)).job.maxCents,0);
 await f.advance();await f.advance();
 const stopped=await status();
 assert.equal(stopped.completed,32);assert.equal(stopped.status,'paused');assert.match(stopped.message,/missing from the cache/);
 const report=(await f.request('futuresRunGet',params)).run;
 assert.equal(report.next,32);assert.ok(report.sessions.slice(0,32).every(s=>s.dataSource==='cache'));
 assert.equal((await f.storage.get('futuresRun:'+run.id)).sessions[31].state,'pending');
 assert.equal((await f.request('futuresStatus')).downloads,0);
});

test('daily cap waits until midnight UTC and paired studies share one reserved download',async t=>{
 const f=fixture(t),{run,params,status}=await prepare(f),{run:pair}=await prepare(f,{...usual,tickSettings:{fixedStop:18}});
 await f.storage.put('futuresBudget',{day:'2026-12-21',estimated:.95,downloads:18,ticket:null});
 let paid=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(url.includes('metadata.get_cost'))return Response.json(.06);
  paid++;
  assert.equal((await f.storage.get('futuresBudget')).estimated,.06);
  assert.equal((await f.storage.get('futuresStudy:'+run.id)).reserved,.06);
  assert.equal((await loadRun(f.storage,run.id)).sessions[0].state,'reserved');
  assert.equal((await loadRun(f.storage,pair.id)).sessions[0].state,'reserved');
  return vendorBody(options);
 });
 assert.equal((await f.request('futuresStudyAuthorize',{...params,maxCents:10,pairedRunId:pair.id})).job.status,'running');
 assert.match((await f.request('futuresRunSkip',{runId:pair.id,confirm:true,date:pair.sessions[0].date})).error,/Pause/);
 await f.advance();
 assert.equal(paid,0);assert.equal((await status()).status,'waiting');
 assert.equal(f.alarm,Date.parse('2026-12-22T00:00:01Z'));
 await f.advance();await f.advance();
 const job=await status();
 assert.equal(paid,1);assert.equal(job.completed,1);assert.equal(job.status,'paused');
 assert.match(job.message,/remaining study allowance/);
 assert.equal((await loadRun(f.storage,pair.id)).sessions[0].dataId,(await loadRun(f.storage,run.id)).sessions[0].dataId);
 assert.equal((await f.request('futuresStatus')).downloads,1);
});

test('increased quotes block paid calls and failed downloads require individual resolution',async t=>{
 const f=fixture(t),{run,params,status}=await prepare(f);
 let quotes=0,paid=0;
 t.mock.method(globalThis,'fetch',async url=>{
  if(url.includes('metadata.get_cost'))return Response.json(++quotes===1?.01:.02);
  paid++;throw Error('Connection lost');
 });
 await f.request('futuresStudyAuthorize',{...params,maxCents:25});
 await f.advance();
 assert.equal(paid,0);assert.equal((await status()).reserved,0);
 assert.match((await status()).message,/Estimate changed/);
 await f.request('futuresStudyResume',params);
 await f.advance();
 if((await status()).status==='running')await f.advance();
 assert.equal(paid,1);assert.equal((await status()).reserved,.02);assert.equal((await status()).status,'paused');
 assert.match((await f.request('futuresStudyResume',params)).error,/failed or reserved/);
 assert.equal(f.alarm,null);
 assert.equal((await loadRun(f.storage,run.id)).sessions[0].state,'failed');
});
