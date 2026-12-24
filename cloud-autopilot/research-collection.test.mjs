import test from 'node:test';
import assert from 'node:assert/strict';
import {Storage,syntheticSession} from './director-v2-synthetic.mjs';
import {researchPlan} from './research-plan.mjs';
import {forwardCommand,forwardActions,openingSpec,forwardBlocksPurge} from './research-forward.mjs';
import {collectionCommand,collectionActions,collectionTick} from './research-collection.mjs';
import {hypothesisId} from './director-v2-rules.mjs';
import {cacheControl,configureCache,readCache,storeCache,fingerprint} from './futures-cache.mjs';
import {rng} from './director-v2-stats.mjs';
import {limits,futuresLab} from './futures.mjs';
const campaign='test-collection',product='MES',id=campaign,now=Date.parse('2026-12-24T14:00:00Z');
const h={family:'openingBreak',lookback:20,threshold:.1,stop:1,ratio:2,direction:'both',period:'all',regime:'any',volume:'any',exit:'bracket'};
const status={id,product,action:collectionActions[0]},authorize={...status,action:collectionActions[1],confirm:true,collectionVersion:1,maxCents:600};
async function fixture(){
 const s=new Storage();
 await s.put('futuresDirector:v2',{id,status:'completed',jobs:{MES:{entries:[{id:hypothesisId(h),h,round:1,stats:{sessions:88,trades:30}}]}}});
 await s.put('futuresDirector:v2:'+id+':plans',{MES:[{date:'2026-11-01'}]});
 const {plan}=await researchPlan(s,{action:'futuresResearchPlanRegister',id,product,ids:[hypothesisId(h)],confirm:true,researchPlanVersion:1},now);
 const {run}=await forwardCommand(s,{action:forwardActions[1],id,product,confirm:true,researchForwardVersion:1},now);
 await configureCache(s,await cacheControl(s),true);
 const spec=openingSpec(product,plan.dates[0]),age=Date.parse(spec.end)+86400000;
 const input=syntheticSession(rng(42),product,Date.parse(spec.start));
 let quotes=0,downloads=0;
 const provider={limits,estimate:async()=>{quotes++;return .011},download:async x=>{downloads++;assert.deepEqual(x,spec);let reserved=await s.get('futuresBudget');assert.equal(reserved.estimated,.02);assert.equal(reserved.downloads,1);return input}};
 const tick=t=>collectionTick(s,provider,t,()=>t);
 return {s,plan,run,spec,input,age,provider,tick,counts:()=>[quotes,downloads]};
}
test('no collection without explicit allowance; future data time locked; budgets reserved before fetch; only exact plan cache writes',async()=>{
 const f=await fixture(),{s,age,spec,tick}=f;const source=[...s.map].filter(([k])=>k.includes('ResearchPlan')||k.includes('ResearchForward')||k==='researchLedger:v1');
 await tick(age);assert.deepEqual(f.counts(),[0,0]);
 await assert.rejects(collectionCommand(s,{...authorize,confirm:false},now),/confirm/);
 await collectionCommand(s,authorize,now);assert.deepEqual(f.counts(),[0,0]);
 await tick(age-1);assert.deepEqual(f.counts(),[0,0]);await tick(age);
 assert.deepEqual(f.counts(),[1,1]);assert.ok(await readCache(s,await cacheControl(s),spec));
 const r=await collectionCommand(s,status,age);assert.equal(r.job.reservedCents,2);assert.equal(r.job.entries[0].status,'stored');assert.equal(r.job.pending,null);
 await tick(age+3600000);assert.deepEqual(f.counts(),[1,1]);
 for(const [k,v] of source)assert.deepEqual(await s.get(k),v);
 assert.equal(await forwardBlocksPurge(s),true);
});
test('zero budget blocks nonzero estimate; cap cannot be reset; pre-cached data never downloaded',async()=>{
 const f=await fixture(),{s,age,tick,provider,spec,input}=f;
 await collectionCommand(s,{...authorize,maxCents:0},now);await tick(age);
 assert.deepEqual(f.counts(),[1,0]);assert.equal((await collectionCommand(s,status,age)).job.status,'paused');
 await storeCache(s,await cacheControl(s),spec,input,await fingerprint(input));
 await collectionCommand(s,authorize,age);await tick(age+1);assert.deepEqual(f.counts(),[1,0]);
 await assert.rejects(collectionCommand(s,{...authorize,maxCents:601},age),/allowance/);
});
test('interrupted provider cannot repeat; pending reservation blocks later automatic downloads and authorization',async()=>{
 const {s,age,tick,provider}=await fixture();let calls=0;provider.download=async()=>{calls++;throw Error('interrupted')};
 await collectionCommand(s,authorize,now);await tick(age);await tick(age+86400000);
 const r=await collectionCommand(s,status,age);assert.equal(calls,1);assert.equal(r.job.status,'blocked');assert.equal(r.job.pending.cents,2);
 await assert.rejects(collectionCommand(s,authorize,age),/blocked/);
});
test('pause, cancellation, deadline and unavailable capacity prevent downloads',async()=>{
 const f=await fixture(),{s,age,tick,run}=f;await collectionCommand(s,authorize,now);
 await collectionCommand(s,{...authorize,action:collectionActions[2]},now);await tick(age);assert.deepEqual(f.counts(),[0,0]);
 await collectionCommand(s,authorize,age);await tick(Date.parse(run.deadline));assert.deepEqual(f.counts(),[0,0]);
 await forwardCommand(s,{action:forwardActions[2],id,product,confirm:true,researchForwardVersion:1},age);await tick(age);assert.deepEqual(f.counts(),[0,0]);
});
test('manual cache purge is refused while forward test is active',async()=>{
 const {s}=await fixture(),result=await futuresLab({ctx:{storage:s},env:{}},{action:'futuresCacheConfigure',strategyRevision:9,confirm:true,enabled:false});
 assert.match(result.error,/active research/);assert.equal((await cacheControl(s)).enabled,true);
});
test('daily remaining cap and incomplete window fail closed',async()=>{
 const {s,age,tick,provider}=await fixture();await collectionCommand(s,authorize,now);
 const today=new Date(age).toISOString().slice(0,10);
 await s.put('futuresBudget',{day:today,estimated:.99,downloads:1});
 await tick(age);assert.equal((await collectionCommand(s,status,age)).job.reservedCents,0);
 const f=await fixture();await collectionCommand(f.s,authorize,now);f.provider.download=async()=>({...f.input,bars:f.input.bars.slice(1)});
 await f.tick(f.age);assert.equal((await collectionCommand(f.s,status,f.age)).job.status,'blocked');assert.equal(await readCache(f.s,await cacheControl(f.s),f.spec),null);
});
