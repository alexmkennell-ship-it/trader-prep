import test from 'node:test';
import assert from 'node:assert/strict';
import {discoveryCandidates,discoveryPlans,discoveryCommand,discoveryTick,discoveryBlocksPurge,addResult,metrics} from './futures-discovery.mjs';
import {cacheControl,configureCache,storeCache,fingerprint} from './futures-cache.mjs';
import {futuresReplay,syntheticFutures} from './futures-replay.mjs';
import {futuresLab} from './futures.mjs';
class Storage{
 constructor(){this.map=new Map();this.reads=[]}
 async get(k){this.reads.push(k);return structuredClone(this.map.get(k))}
 async put(k,v){const obj=typeof k==='string'?{[k]:v}:k;for(const [key,val] of Object.entries(obj))this.map.set(key,structuredClone(val))}
 async delete(k){this.map.delete(k)}
}
const spec=(i,product='MES')=>({product,start:new Date(Date.UTC(2026,0,5+i,14,30)).toISOString(),end:new Date(Date.UTC(2026,0,5+i,16,30)).toISOString()});
async function fixture(n=100){
 const storage=new Storage(),control=await cacheControl(storage);await configureCache(storage,control,true);
 for(let i=0;i<n;i++){
  // Winter only across years to avoid DST changes; exact weekday open times.
  const d=new Date(Date.UTC(2022+Math.floor(i/25),0,3+i%25));
  const s={product:'MES',start:new Date(+d+14.5*3600000).toISOString(),end:new Date(+d+16.5*3600000).toISOString()};
  const source=syntheticFutures();const bars=source.bars.map((b,j)=>({...b,time:new Date(Date.parse(s.start)+j*60000).toISOString(),open:7000,high:7000,low:7000,close:7000}));
  const input={source:'databento',product:'MES',missingEdges:0,bars};
  await storeCache(storage,control,s,input,await fingerprint(input));
 }
 return storage;
}
test('146 deduplicated frozen hypotheses include limit, opening range, reversion and restricted risk',()=>{
 const c=discoveryCandidates();assert.equal(c.length,146);assert.equal(new Set(c.map(x=>x.id)).size,c.length);
 for(const strategy of ['openingRange','rangeReversion','regime','vwapBounceLimit'])assert.ok(c.some(x=>x.strategy===strategy));
 assert.ok(c.every(x=>x.tickSettings.maxDailyLoss===50&&x.tickSettings.maxTrades===3));
});
test('plans deduplicate exact opening windows and lock chronology',()=>{
 const specs=Array.from({length:100},(_,i)=>spec(i%58));const p=discoveryPlans([...specs,spec(0,'MNQ'),{...spec(0),start:spec(0).end}]);
 assert.equal(p.MES.length,new Set(p.MES.map(x=>x.date)).size);assert.equal(p.MNQ.length,1);
 assert.ok(p.MES.every((x,i)=>!i||p.MES[i-1].date<x.date));
 assert.equal(p.MES[0].phase,'training');assert.equal(p.MES.at(-1).phase,'holdout');
});
test('research entry gate rejects risk that exceeds remaining budget, unlike legacy',()=>{
 const input=syntheticFutures(), settings={strategyId:'sma',tickSettings:{fixedStop:12,fixedTarget:24,maxDailyLoss:10}};
 const legacy=futuresReplay(input,settings),research=futuresReplay(input,{...settings,research:{direction:'both',period:'all',range:30}});
 assert.ok(legacy.trades.length>0);assert.equal(research.trades.length,0);assert.ok(research.diagnostics.discoveryRiskRejected>0);
});
test('no data provider calls, no broker calls, and insufficient cache is explicit',async()=>{
 const storage=new Storage(),obj={ctx:{storage},env:{V77_RESEARCH_AUTOSTART:'YES'}};
 const original=globalThis.fetch;globalThis.fetch=async()=>{throw Error('network forbidden')};
 try{const r=await futuresLab(obj,{action:'futuresDiscoveryTick'});assert.equal(r.job.status,'insufficient-cache');assert.equal(await discoveryBlocksPurge(storage),false);assert.equal((await futuresLab(obj,{action:'futuresDiscoveryStatus'})).job.status,'insufficient-cache')}
 finally{globalThis.fetch=original}
});
test('auto-start and resume process exactly one immutable cached session; no validation access after failed training',async()=>{
 const s=await fixture();
 let r=await discoveryTick(s,{autoStart:true});assert.equal(r.job.status,'running');assert.equal(r.job.products[0].next,1);
 assert.ok(await discoveryBlocksPurge(s));const id=r.job.id;
 const command=action=>discoveryCommand(s,{action,confirm:true,discoveryVersion:1,id});
 await command('futuresDiscoveryPause');r=await discoveryTick(s);assert.equal(r.job.products[0].next,1);
 await command('futuresDiscoveryResume');r=await discoveryTick(s);assert.equal(r.job.products[0].next,2);
 assert.equal(r.job.products[0].leaders[0].sessions,2);
 // Report must not contain raw bars or permit a duplicate start.
 assert.ok(!JSON.stringify(r).includes('instrumentId'));await assert.rejects(command('futuresDiscoveryStart'));
 const j=s.map.get('futuresDiscovery:v1'), plans=s.map.get('futuresDiscovery:v1:'+id+':plans');
 // Simulate completed, zero-return training to verify that no holdout data is even read.
 j.jobs.MES.next=plans.MES.findIndex(x=>x.phase==='validation');j.jobs.MES.status='training';for(const m of Object.values(j.jobs.MES.training))m.sessions=j.jobs.MES.next;
 await s.put('futuresDiscovery:v1',j);s.reads=[];
 r=await discoveryTick(s);assert.equal(r.job.products[0].status,'no-training-edge');assert.equal(s.reads.filter(x=>x.startsWith('futuresBars:')).length,0);
 r=await discoveryTick(s);assert.equal(r.job.status,'completed');assert.equal(await discoveryBlocksPurge(s),false);
 await assert.rejects(command('futuresDiscoveryStart'));
});
test('failed atomic session write never persists aggregate progress without its ledger',async()=>{
 const s=await fixture(),original=s.put.bind(s);let fail=true;
 s.put=async(k,v)=>{if(fail&&typeof k==='object'&&Object.keys(k).some(x=>/:MES:\d{4}$/.test(x))){fail=false;throw Error('write failure')}return original(k,v)};
 const r=await discoveryTick(s,{autoStart:true});assert.equal(r.job.status,'failed');assert.equal(r.job.products[0].next,0);
});
test('qualification metrics include zero sessions and cost-aware win/loss, not trade-only mean',()=>{
 const m={sessions:0,trades:0,wins:0,gains:0,losses:0,pnl:0,squares:0,fees:0,peak:0,drawdown:0,maxDailyDrawdown:0,overshoots:0,longs:0,shorts:0,riskRejected:0};
 for(const pnl of [30,-10,0])addResult(m,{pnl,trades:pnl?1:0,wins:pnl>0?1:0,gains:Math.max(0,pnl),losses:Math.max(0,-pnl),fees:pnl?2:0,drawdown:Math.max(0,-pnl),overshoot:false,longs:pnl?1:0,shorts:0,riskRejected:0});
 const x=metrics(m);assert.equal(x.sessions,3);assert.equal(x.profitFactor,3);assert.equal(x.mean,20/3);assert.equal(x.drawdown,10);assert.ok(x.score<0);
});
