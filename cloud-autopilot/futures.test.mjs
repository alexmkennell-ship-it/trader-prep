import {test} from 'node:test';
import assert from 'node:assert/strict';
import {futuresLab,decodeBars,requestSpec} from './futures.mjs';
import {futuresReplay,syntheticFutures} from './futures-replay.mjs';
const spec={product:'MES',start:'2026-01-05T14:30:00.000Z',end:'2026-01-05T16:30:00.000Z'};
const records=()=>syntheticFutures().bars.map(b=>({hd:{ts_event:b.time,rtype:33,instrument_id:b.instrumentId},open:String(b.open),high:String(b.high),low:String(b.low),close:String(b.close),volume:String(b.volume)}));
const ndjson=a=>a.map(x=>JSON.stringify(x)).join('\n');
test('real-shaped JSON validates instrument, time, price and gaps',()=>{
 const rows=records();rows.splice(20,1);const x=decodeBars(ndjson(rows),spec);
 assert.equal(x.bars.length,120);assert.equal(x.bars[20].synthetic,true);
 const r=futuresReplay(x);assert.equal(r.syntheticMinutes,1);assert.ok(!r.trades.some(t=>t.entryTime===x.bars[20].time||t.exitBar===x.bars[20].time));
 rows[30].hd.instrument_id=2;assert.throws(()=>decodeBars(ndjson(rows),spec),/roll/);
});
test('reject excess gaps and invalid requested time or symbol',()=>{
 const rows=records();rows.splice(20,4);assert.throws(()=>decodeBars(ndjson(rows),spec),/Missing/);
 assert.throws(()=>requestSpec({...spec,product:'ES'}));assert.throws(()=>requestSpec({...spec,end:'2026-01-05T14:31:00.000Z'}));
 assert.throws(()=>requestSpec(spec,Date.parse(spec.end)));
});
function setup(t){
 const stored=new Map();let costs=[.02,.02],calls=[],fail=false;
 const original=global.fetch;t.after(()=>global.fetch=original);
 global.fetch=async(url,options)=>{
  calls.push({url,options});
  if(url.includes('metadata.get_cost'))return Response.json(costs.shift()??.02);
  if(fail)throw Error('mock failure');
  return new Response(ndjson(records()));
 };
 const obj={env:{DATABENTO_API_KEY:'fake-test-key-never-a-real-key'},ctx:{storage:{async get(k){return structuredClone(stored.get(k))},async put(k,s){if(typeof k==="object"){for(const [key,val] of Object.entries(k))stored.set(key,structuredClone(val))}else stored.set(k,structuredClone(s))},async delete(k){return stored.delete(k)}}}};
 return {obj,calls,costs,setFail:()=>fail=true};
}
test('estimate is free-only; explicit single-use approval reserves before download',async t=>{
 const {obj,calls}=setup(t);
 assert.equal((await futuresLab(obj,{action:'futuresStatus'})).configured,true);assert.equal(calls.length,0);
 const q=await futuresLab(obj,{action:'futuresQuote',strategyRevision:7,...spec});assert.equal(q.quote.cost,.02);
 assert.equal(calls.length,1);assert.match(calls[0].url,/metadata.get_cost/);
 assert.ok((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id})).error);assert.equal(calls.length,1);
 const x=await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true});assert.equal(x.result.source,'databento');assert.equal(x.comparison.portfolios.length,12);assert.deepEqual(x.result,x.comparison.portfolios[0]);assert.equal(x.estimatedReserved,.02);assert.equal(calls.length,3);assert.equal(calls[2].options.method,'POST');
 assert.ok((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true})).error);assert.equal(calls.length,3);
 assert.equal(x.result.netPnl,x.result.trades.reduce((a,b)=>a+b.pnl,0));
});
test('price increases and excessive estimates never download',async t=>{
 const {obj,calls,costs}=setup(t);costs.splice(0,2,.02,.03);
 const q=await futuresLab(obj,{action:'futuresQuote',strategyRevision:7,...spec});assert.ok((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true})).error);
 assert.equal(calls.length,2);assert.ok(calls.every(x=>x.url.includes('metadata.get_cost')));
});
test('failure consumes approval and reservation; retry cannot duplicate charges',async t=>{
 const {obj,calls,setFail}=setup(t);const q=await futuresLab(obj,{action:'futuresQuote',strategyRevision:7,...spec});setFail();
 assert.ok((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true})).error);
 assert.equal((await futuresLab(obj,{action:'futuresStatus'})).estimatedReserved,.02);
 assert.ok((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true})).error);assert.equal(calls.length,3);
});

test('Cloudflare-compatible redirect handling never follows a provider redirect',async t=>{
 const {obj}=setup(t);let calls=0;
 global.fetch=async(url,options)=>{calls++;assert.equal(options.redirect,'manual');return new Response(null,{status:307,headers:{Location:'https://untrusted.example/'}})};
 const r=await futuresLab(obj,{action:'futuresQuote',strategyRevision:7,...spec});
 assert.match(r.error,/redirect/);assert.equal(calls,1);
 assert.equal((await futuresLab(obj,{action:'futuresStatus'})).downloads,0);
});

test('1000-download cap allows existing 250-download accounts to continue and retains reservations',async t=>{
 const {obj,calls}=setup(t);
 const today=new Date().toISOString().slice(0,10);
 await obj.ctx.storage.put('futuresBudget',{day:today,downloads:250,estimated:.0022});
 const q=await futuresLab(obj,{action:'futuresQuote',strategyRevision:7,...spec});
 assert.equal(q.limits.maxDownloadsPerDay,1000);assert.equal(q.limits.maxEstimatedPerDay,1);assert.equal(q.limits.maxEstimatedPerRun,.10);
 assert.ok(q.quote,q.error);
 assert.equal((await futuresLab(obj,{action:'futuresReplay',id:q.quote.id})).error.includes('confirm'),true);
 const r=await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true});
 assert.equal(r.downloads,251);assert.ok(Math.abs(r.estimatedReserved-.0222)<1e-9);assert.equal(calls.filter(c=>c.options.method==='POST').length,1);
 await obj.ctx.storage.put('futuresBudget',{day:today,downloads:999,estimated:.03});
 const last=await futuresLab(obj,{action:'futuresQuote',strategyRevision:7,...spec});assert.ok(last.quote,last.error);
 const done=await futuresLab(obj,{action:'futuresReplay',id:last.quote.id,confirm:true});assert.equal(done.downloads,1000);assert.equal(done.estimatedReserved,.05);
 // Remove quote rate-limit timer to check the hard download boundary independently.
 const reserved=await obj.ctx.storage.get('futuresBudget');delete reserved.lastQuote;await obj.ctx.storage.put('futuresBudget',reserved);
 const n=calls.length;assert.match((await futuresLab(obj,{action:'futuresQuote',strategyRevision:7,...spec})).error,/download limit/);assert.equal(calls.length,n);
 const retained=await futuresLab(obj,{action:'futuresStatus'});assert.equal(retained.downloads,1000);assert.equal(retained.estimatedReserved,.05);
});
test('daily dollar limit still applies with count capacity available',async t=>{
 const {obj,calls}=setup(t);
 await obj.ctx.storage.put('futuresBudget',{day:new Date().toISOString().slice(0,10),downloads:999,estimated:.99});
 assert.ok((await futuresLab(obj,{action:'futuresQuote',strategyRevision:7,...spec})).error);
 assert.equal(calls.length,1);assert.equal(calls[0].options.method,'GET');
});

test('outdated clients and pre-upgrade approvals cannot trigger paid data',async t=>{
 const {obj,calls}=setup(t);
 assert.match((await futuresLab(obj,{action:'futuresQuote',...spec})).error,/current strategy revision/);
 assert.match((await futuresLab(obj,{action:'futuresQuote',strategyRevision:5,...spec})).error,/current strategy revision/);
 assert.equal(calls.length,0);
 await obj.ctx.storage.put('futuresBudget',{day:new Date().toISOString().slice(0,10),downloads:0,estimated:0,ticket:{id:'old-ticket',spec,cost:.02,expires:Date.now()+120000}});
 assert.match((await futuresLab(obj,{action:'futuresReplay',id:'old-ticket',confirm:true})).error,/revision changed/);
 assert.equal(calls.length,0);
});

test('single-window tick settings are validated before estimate and frozen into approval',async t=>{
 const {obj,calls}=setup(t);
 const bad=await futuresLab(obj,{action:'futuresQuote',strategyRevision:7,...spec,tickSettings:{fixedStop:0}});
 assert.match(bad.error,/tick limit/);assert.equal(calls.length,0);
 const q=await futuresLab(obj,{action:'futuresQuote',strategyRevision:7,...spec,tickSettings:{fixedStop:20,fixedTarget:40}});
 assert.equal(q.quote.tickSettings.fixedStop,20);
 const result=await futuresLab(obj,{action:'futuresReplay',id:q.quote.id,confirm:true,tickSettings:{fixedStop:1,fixedTarget:1}});
 assert.ok(result.comparison,result.error);assert.equal(result.tickSettings.fixedStop,20);assert.equal(result.tickSettings.fixedTarget,40);
});
