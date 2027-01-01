import test from 'node:test';import assert from 'node:assert/strict';
import {syntheticFutures} from './futures-replay.mjs';
import {comparisonTick,comparisonStatus,requestFor} from './mes-ai-comparison.mjs';
import {lunaTick,lunaStatus,lunaRequest,lunaUsage,lunaKey} from './mes-ai-luna.mjs';
import {configureCache,cacheControl,storeCache,fingerprint} from './futures-cache.mjs';
class Store{m=new Map();async get(k){return structuredClone(this.m.get(k))}async put(k,v){if(typeof k==='string')this.m.set(k,structuredClone(v));else for(const [a,b] of Object.entries(k))this.m.set(a,structuredClone(b))}}
const env={MES_AI_LUNA_20270101:'YES',OPENAI_API_KEY:'test'};
const hold={action:'hold',approveLong:false,approveShort:false,reason:'mock'};
const payload=(model='gpt-6-luna',decision=hold)=>({model,status:'completed',service_tier:'default',usage:{input_tokens:300,output_tokens:50,total_tokens:350,input_tokens_details:{cached_tokens:100,cache_write_tokens:20},output_tokens_details:{reasoning_tokens:0}},output:[{content:[{type:'output_text',text:JSON.stringify(decision)}]}]});
const reply=p=>({ok:true,json:async()=>p});
async function cached(){
 const s=new Store(),x=syntheticFutures('MES');x.source='databento';await configureCache(s,await cacheControl(s),true);
 const spec={product:'MES',start:x.bars[0].time,end:new Date(Date.parse(x.bars.at(-1).time)+60000).toISOString()};
 await storeCache(s,await cacheControl(s),spec,x,await fingerprint(x));return {s,x};
}
async function baseline(){
 const {s,x}=await cached();let j;
 for(let i=0;i<20;i++)j=await comparisonTick(s,env,{autoStart:true,fetcher:async()=>reply(payload('gpt-4o-mini'))});
 assert.equal(j.status,'complete');return {s,x,j};
}
test('Luna changes only model and response options, not prompt, schema, features or limits',()=>{
 const b=syntheticFutures('MES').bars,a=requestFor(b,30),c=lunaRequest(b,30);
 assert.equal(c.model,'gpt-6-luna');assert.deepEqual(c.reasoning,{effort:'none'});assert.equal(Object.hasOwn(c,'temperature'),false);assert.equal(c.store,false);assert.equal(c.service_tier,'default');assert.equal(c.max_output_tokens,160);
 const {model,temperature,...same}=a;const {model:newModel,reasoning,...rest}=c;assert.deepEqual(rest,same);
});
test('Luna cost includes cached reads and writes; invalid usage, model and tier rejected',()=>{
 assert.ok(Math.abs(lunaUsage(payload()).cost-((180*.10+100*.01+20*.125+50*.50)/1e6))<1e-12);
 assert.throws(()=>lunaUsage(payload('gpt-4o-mini')));assert.throws(()=>lunaUsage({...payload(),model:undefined}));assert.throws(()=>lunaUsage({...payload(),service_tier:'priority'}));
 const x=payload();x.usage.input_tokens_details.cache_write_tokens=301;assert.throws(()=>lunaUsage(x));
 const y=payload();y.usage.output_tokens_details.reasoning_tokens=1;assert.throws(()=>lunaUsage(y));
 const z=payload();z.usage.total_tokens=100;assert.throws(()=>lunaUsage(z));
});
test('disabled and incomplete baseline make zero calls',async()=>{
 const {s}=await cached();const fetcher=()=>assert.fail('unexpected AI call');assert.equal((await lunaTick(s,{}, {fetcher})).launchEnabled,false);assert.equal((await lunaTick(s,env,{fetcher})).status,'not_started');assert.equal((await lunaStatus(s)).reservedCents,0)
});
test('full matched replay preserves original journal, cache IDs and rule reports',async()=>{
 const {s,j}=await baseline();let calls=0,l;
 const fetcher=async(url,opts)=>{calls++;assert.equal(url,'https://api.openai.com/v1/responses');const req=JSON.parse(opts.body);assert.equal(req.model,'gpt-6-luna');return reply(payload())};
 for(let i=0;i<20;i++)l=await lunaTick(s,env,{fetcher});
 assert.equal(l.status,'complete');assert.equal(calls,18);assert.equal(l.reservedCents,18);assert.equal(l.baselineFingerprint,await fingerprint(j));assert.deepEqual(await comparisonStatus(s),j);assert.equal(l.sessions[0].dataId,j.sessions[0].dataId);assert.deepEqual(l.sessions[0].result,j.sessions[0].result);
 assert.equal((await lunaTick(s,env,{fetcher})).status,'complete');assert.equal(calls,18)
});
test('invalid model or incomplete paid response stops safely without retry',async()=>{
 const {s}=await baseline();let calls=0;const fetcher=async()=>{calls++;return reply({...payload(),status:'incomplete'})};
 let l=await lunaTick(s,env,{fetcher});assert.equal(l.status,'blocked');assert.equal(l.reservedCents,1);assert.ok(l.cost>0);assert.equal(l.sessions[0].decisions.length,0);
 await lunaTick(s,env,{fetcher});assert.equal(calls,1);
});
test('unresolved reservation and budget ceiling fail without new calls',async()=>{
 const {s}=await baseline();let l=await lunaTick(s,env,{fetcher:async()=>reply(payload())});l.reservedCents=100;await s.put(lunaKey,l);const none=()=>assert.fail('unexpected AI call');assert.equal((await lunaTick(s,env,{fetcher:none})).status,'budget_exhausted');
 l.status='running';l.reservedCents=1;l.attempts[0].status='reserved';await s.put(lunaKey,l);assert.equal((await lunaTick(s,env,{fetcher:none})).status,'blocked')
});
test('cached input missing or baseline altered blocks before spending',async()=>{
 const {s,j}=await baseline();const key=[...s.m.keys()].find(k=>k.startsWith('futuresBars:'));s.m.delete(key);
 assert.equal((await lunaTick(s,env,{fetcher:()=>assert.fail('unexpected AI call')})).status,'not_started');assert.deepEqual(await comparisonStatus(s),j)
});
