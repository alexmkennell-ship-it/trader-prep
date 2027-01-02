import test from 'node:test';
import assert from 'node:assert/strict';
import {syntheticFutures} from './futures-replay.mjs';
import {configureCache,cacheControl,storeCache,fingerprint} from './futures-cache.mjs';
import {campaignTick,campaignStatus,campaignStop,campaignSession,campaignKey} from './mes-ai-campaign.mjs';
import {scoreKey,scoreRepeatKey} from './mes-ai-score.mjs';
import {lunaKey} from './mes-ai-luna.mjs';
class Store{m=new Map();async get(k){return structuredClone(this.m.get(k))}async put(k,v){if(typeof k==='string')this.m.set(k,structuredClone(v));else for(const [a,b] of Object.entries(k))this.m.set(a,structuredClone(b))}}
const env={MES_AI_SCORE_CAMPAIGN_20270102:'YES',OPENAI_API_KEY:'test'};
const mock=(longScore=72)=>({ok:true,json:async()=>({model:'gpt-6-luna',status:'completed',service_tier:'default',usage:{input_tokens:300,output_tokens:50,total_tokens:350,output_tokens_details:{reasoning_tokens:0}},output:[{content:[{type:'output_text',text:JSON.stringify({longScore,shortScore:43,reason:'Mock evidence'})}]}]})});
async function setup(n=34){
 const s=new Store();await configureCache(s,await cacheControl(s),true);const rows=[];
 for(let day=0;day<n;day++){const x=syntheticFutures('MES');x.source='databento';x.bars.forEach((b,i)=>b.time=new Date(Date.UTC(2026,0,day+1,14,30+i)).toISOString());const spec={product:'MES',start:x.bars[0].time,end:new Date(Date.parse(x.bars.at(-1).time)+60000).toISOString()};const dataId=await fingerprint(x);await storeCache(s,await cacheControl(s),spec,x,dataId);rows.push({spec,dataId})}
 for(const [i,key] of ['mesAIComparison:2027-01-01:v1',lunaKey,scoreKey,scoreRepeatKey].entries())await s.put(key,{status:'complete',sessions:[rows[i]],cost:.001});
 return s;
}
test('30 disjoint sessions, 540 paid decisions, frozen rules, one budget, no duplicate after completion',async()=>{
 const s=await setup();let j,calls=0;const f=async(url,opts)=>{assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(JSON.parse(opts.body).model,'gpt-6-luna');calls++;return mock()};
 for(let i=0;i<575;i++){j=await campaignTick(s,env,{fetcher:f});if(j.status!=='running')break}
 assert.equal(j.status,'complete');assert.equal(j.sessions.length,30);assert.equal(j.accepted,540);assert.equal(calls,540);assert.equal(j.uncertainMicrodollars,0);assert.ok(j.chargedMicrodollars<1000000);assert.ok(j.sessions.every(x=>x.result.length===9));assert.ok(JSON.stringify(j).length<125000);assert.equal((await campaignSession(s,0)).decisions.length,18);
 await campaignTick(s,env,{fetcher:f});assert.equal(calls,540);
});
test('insufficient cache, enabled flag, stop, and budget fail closed',async()=>{
 const s=await setup(33),never=()=>assert.fail('unexpected request');assert.equal((await campaignTick(s,{}, {fetcher:never})).status,'not_started');assert.equal((await campaignTick(s,env,{fetcher:never})).status,'blocked');
 const s2=await setup();await campaignStop(s2);assert.equal((await campaignTick(s2,env,{fetcher:never})).status,'stopped');
 const s3=await setup();let j=await campaignTick(s3,env,{fetcher:async()=>mock()});j.uncertainMicrodollars=995000;await s3.put(campaignKey,j);assert.equal((await campaignTick(s3,env,{fetcher:never})).status,'budget_exhausted');
});
test('valid usage but invalid score is billed, isolated retries; unknown usage stops retaining full reserve',async()=>{
 const s=await setup();let j=await campaignTick(s,env,{fetcher:async()=>mock(101)});assert.equal(j.accepted,0);assert.ok(j.chargedMicrodollars>0);assert.equal(j.uncertainMicrodollars,0);
 j=await campaignTick(s,env,{fetcher:async()=>{throw new Error('transport')}});assert.equal(j.uncertainMicrodollars,10000);
 j=await campaignTick(s,env,{fetcher:async()=>mock()});assert.equal(j.accepted,1);assert.equal(j.uncertainMicrodollars,10000);
 j=await campaignTick(s,env,{fetcher:async()=>({ok:true,json:async()=>({model:'unknown'})})});assert.equal(j.status,'blocked');assert.equal(j.uncertainMicrodollars,20000);
});
test('prior journals changed after launch: no additional requests',async()=>{
 const s=await setup();await campaignTick(s,env,{fetcher:async()=>mock()});await s.put(scoreKey,{status:'stopped'});assert.equal((await campaignTick(s,env,{fetcher:()=>assert.fail()})).status,'blocked');
});
