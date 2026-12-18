import {test} from 'node:test';
import assert from 'node:assert/strict';
import {futuresLab} from './futures.mjs';
import {syntheticFutures} from './futures-replay.mjs';
import {cacheControl,storeCache} from './futures-cache.mjs';
const rev=9,plan={product:'MES',count:5,endDate:'2026-12-14',capital:1000};
function fixture(t){
 const map=new Map(),calls=[];
 const storage={async get(k){return structuredClone(map.get(k))},async put(k,v){if(typeof k==='object')for(const [key,value] of Object.entries(k))map.set(key,structuredClone(value));else map.set(k,structuredClone(v))},async delete(k){map.delete(k)}};
 const obj={ctx:{storage},env:{DATABENTO_API_KEY:'mock-key-no-real-requests'}};
 const old=global.fetch;t.after(()=>global.fetch=old);
 global.fetch=async(url,opt)=>{calls.push({url,method:opt.method});if(url.includes('metadata.get_cost'))return Response.json(.001);
  const p=new URLSearchParams(opt.body),start=Date.parse(p.get('start')),product=p.get('symbols').split('.')[0];
  const bars=syntheticFutures(product).bars;
  return new Response(bars.map((b,i)=>JSON.stringify({hd:{ts_event:new Date(start+i*60000).toISOString(),rtype:33,instrument_id:1},open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})).join('\n'));
 };
 const req=body=>futuresLab(obj,{strategyRevision:rev,...body});
 const configure=enabled=>req({action:'futuresCacheConfigure',enabled,confirm:true});
 const clearTimer=async()=>{const b=await storage.get('futuresBudget');if(b){delete b.lastQuote;await storage.put('futuresBudget',b)}};
 const create=async(extra={})=>{const r=await req({action:'futuresRunCreate',...plan,...extra});assert.ok(r.run,r.error);return r.run};
 const quote=async(r,extra={})=>{await clearTimer();return req({action:'futuresRunQuote',runId:r.id,date:r.sessions[r.next].date,...extra})};
 const replay=id=>req({action:'futuresReplay',id,confirm:true});
 return {map,calls,storage,obj,req,configure,clearTimer,create,quote,replay};
}
test('opt-in only; cache exact window, no provider call or budget use on hit even at cap, exports exclude bars',async t=>{
 const f=fixture(t);
 assert.equal((await f.req({action:'futuresStatus'})).cache.enabled,false);
 assert.ok((await f.req({action:'futuresCacheConfigure',enabled:true})).error);
 const a=await f.create();let q=await f.quote(a);assert.equal(q.quote.cached,false);
 let r=await f.replay(q.quote.id);assert.equal(r.cacheStored,false);assert.equal((await f.req({action:'futuresStatus'})).cache.count,0);
 assert.equal((await f.configure(true)).cache.enabled,true);
 const b=await f.create();q=await f.quote(b);r=await f.replay(q.quote.id);assert.ok(r.run,r.error);assert.equal(r.cacheStored,true);assert.equal(r.cache.count,1);
 const c=await f.create(),n=f.calls.length;
 const budget=await f.storage.get('futuresBudget');budget.estimated=1;budget.downloads=1000;await f.storage.put('futuresBudget',budget);
 delete f.obj.env.DATABENTO_API_KEY;
 q=await f.quote(c);assert.ok(q.quote,q.error);assert.equal(q.quote.cached,true);assert.equal(q.quote.cost,0);assert.equal(f.calls.length,n);
 const denied=await f.req({action:'futuresReplay',id:q.quote.id});assert.ok(denied.error);
 const cached=await f.replay(q.quote.id);assert.ok(cached.run,cached.error);assert.equal(cached.downloads,1000);assert.equal(cached.estimatedReserved,1);assert.equal(f.calls.length,n);
 assert.deepEqual(cached.run.portfolios,r.run.portfolios);assert.equal(cached.run.sessions[0].dataId,r.run.sessions[0].dataId);assert.equal(cached.run.sessions[0].dataSource,'cache');
 assert.ok((await f.replay(q.quote.id)).error);assert.equal(f.calls.length,n);
 const exportData=await f.req({action:'futuresRunsExport'});assert.ok(!JSON.stringify(exportData).includes('"bars"'));
 for(const extra of [{window:'midday'},{product:'MNQ'}]){const other=await f.create(extra);assert.match((await f.quote(other)).error,/download limit/)}
 const d=await f.create();q=await f.quote(d);assert.ok(q.quote,q.error);
 await f.configure(false);assert.equal((await f.req({action:'futuresStatus'})).cache.count,0);
 assert.ok((await f.replay(q.quote.id)).error);assert.equal(f.calls.length,n);assert.ok(![...f.map.keys()].some(k=>k.startsWith('futuresBars:')));
 assert.equal((await f.req({action:'futuresRunGet',runId:c.id})).run.next,1);
});
test('mixed batches reserve only paid misses; cache-only batch works after daily limits and pairs',async t=>{
 const f=fixture(t);await f.configure(true);
 const a=await f.create();const q=await f.quote(a);assert.ok((await f.replay(q.quote.id)).run);
 const b=await f.create(),pair=await f.create({tickSettings:{maxTrades:1}});
 const s=await f.storage.get('futuresBudget');s.downloads=996;await f.storage.put('futuresBudget',s);await f.clearTimer();
 const mixed=await f.req({action:'futuresBatchQuote',runId:b.id,pairedRunId:pair.id});assert.ok(mixed.batch,mixed.error);assert.equal(mixed.batch.paidCount,4);assert.equal(mixed.batch.cachedCount,1);
 for(let i=0;i<5;i++){
  const done=await f.req({action:'futuresBatchStep',runId:b.id,id:mixed.batch.id,index:i,confirm:true});
  assert.ok(done.run,done.error);assert.equal(done.cached,i===0);assert.equal(done.run.sessions[i].dataId,done.pairedRun.sessions[i].dataId);
 }
 assert.equal((await f.req({action:'futuresStatus'})).downloads,1000);
 const c=await f.create();await f.clearTimer();const calls=f.calls.length;
 const batch=await f.req({action:'futuresBatchQuote',runId:c.id});assert.ok(batch.batch,batch.error);assert.equal(batch.batch.paidCount,0);assert.equal(batch.batch.cachedCount,5);
 for(let i=0;i<5;i++){const done=await f.req({action:'futuresBatchStep',runId:c.id,id:batch.batch.id,index:i,confirm:true});assert.ok(done.run,done.error)}
 assert.equal(f.calls.length,calls);assert.equal((await f.req({action:'futuresStatus'})).downloads,1000);
});
test('missing/corrupt cached snapshot fails closed rather than charging, full cache does not evict',async t=>{
 const f=fixture(t);await f.configure(true);
 const a=await f.create();let q=await f.quote(a);assert.ok((await f.replay(q.quote.id)).run);
 const b=await f.create();q=await f.quote(b);assert.ok(q.quote.cached);const n=f.calls.length;
 const key=[...f.map.keys()].find(k=>k.startsWith('futuresBars:'));f.map.delete(key);
 assert.match((await f.replay(q.quote.id)).error,/missing or invalid/);assert.equal(f.calls.length,n);
 const control=await cacheControl(f.storage);control.keys=Array.from({length:500},(_,i)=>'old-'+i);
 assert.equal(await storeCache(f.storage,control,{...plan,start:'different',end:'different'},{},'x'),false);assert.equal(control.keys.length,500);
});
