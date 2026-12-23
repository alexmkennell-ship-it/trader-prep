import test from 'node:test';
import assert from 'node:assert/strict';
import {directorSignal,normalizeHypothesis,hypothesisId,families} from './director-rules.mjs';
import {directorTick,directorCommand,directorBlocksPurge,deterministicProposals,parseProposals,proposalRequest,directorRejections} from './futures-director.mjs';
import {cacheControl,configureCache,storeCache,fingerprint} from './futures-cache.mjs';
import {discoveryCandidates,discoveryPlans,discoveryTick} from './futures-discovery.mjs';
import {syntheticFutures,futuresReplay} from './futures-replay.mjs';
import {futuresLab} from './futures.mjs';
class Storage{
 constructor(){this.map=new Map();this.reads=[]}
 async get(k){this.reads.push(k);return structuredClone(this.map.get(k))}
 async put(k,v){const obj=typeof k==='string'?{[k]:v}:k;for(const [key,val] of Object.entries(obj))this.map.set(key,structuredClone(val))}
 async delete(k){this.map.delete(k)}
}
const KEY='futuresDirector:v1',opts={V771_DIRECTOR_AUTOSTART:'YES',V771_DIRECTOR_BUDGET_CENTS:'100'};
const h={family:'openingBreak',lookback:10,threshold:2,stop:12,ratio:2,direction:'both',period:'all'};
async function fixture(n=100){
 const s=new Storage(),c=await cacheControl(s);await configureCache(s,c,true);
 const specs=[];
 for(let i=0;i<n;i++){
  const d=new Date(Date.UTC(2022+Math.floor(i/25),0,3+i%25)),spec={product:'MES',start:new Date(+d+14.5*3600000).toISOString(),end:new Date(+d+16.5*3600000).toISOString()};
  const bars=syntheticFutures().bars.map((b,j)=>({...b,time:new Date(Date.parse(spec.start)+j*60000).toISOString(),open:7000,high:7000,low:7000,close:7000}));
  const input={source:'databento',product:'MES',missingEdges:0,bars};
  await storeCache(s,c,spec,input,await fingerprint(input));specs.push(spec);
 }
 await discoveryTick(s,{autoStart:true});
 const j=s.map.get('futuresDiscovery:v1'),plans=discoveryPlans(specs);
 j.status='completed';j.jobs.MES.status='no-training-edge';j.jobs.MES.next=plans.MES.filter(x=>x.phase==='training').length;
 await s.put('futuresDiscovery:v1',j);return s;
}
const cmd=async(s,action,id)=>directorCommand(s,{action,id,confirm:true,directorVersion:1});
test('strict grammar disallows executable payloads, budget settings and unknown parameters',()=>{
 assert.throws(()=>normalizeHypothesis({...h,code:'evil'}));assert.throws(()=>normalizeHypothesis({...h,stop:100}));assert.throws(()=>normalizeHypothesis({...h,period:'night'}));
 assert.equal(hypothesisId(normalizeHypothesis(h)),hypothesisId(h));
 const proposals=deterministicProposals([],0);assert.equal(proposals.length,12);assert.equal(new Set(proposals.map(hypothesisId)).size,12);
 assert.equal(new Set(proposals.map(x=>x.family)).size,families.length);
});
test('director signals never depend on future candles and enter after the signal bar',()=>{
 const bars=syntheticFutures().bars.map((b,i)=>({...b,open:100,close:100,high:101,low:99}));
 bars[20]={...bars[20],close:106,high:106};bars[21]={...bars[21],close:110,high:110};
 assert.equal(directorSignal(bars,20,h),1);
 const mutated=structuredClone(bars);mutated[21].close=1;assert.equal(directorSignal(mutated,20,h),1);
 const result=futuresReplay(syntheticFutures(),{strategyId:'director',fast:1,slow:2,tickSettings:{fixedStop:12,fixedTarget:24,maxDailyLoss:50,maxTrades:3},research:{direction:'both',period:'all',range:30,hypothesis:h}});
 for(const t of result.trades)assert.ok(result.decisions.some(d=>d.action==='signal after close'&&Date.parse(t.entryTime)-Date.parse(d.time)===60000));
 assert.ok(result.diagnostics.discoveryEligibleBars>0);
});
test('AI output is untrusted and requires completed strict hypotheses',()=>{
 const result={status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({analysis:'test',hypotheses:[h]})}]}]};
 assert.deepEqual(parseProposals(result).hypotheses,[h]);assert.throws(()=>parseProposals({...result,status:'incomplete'}));
 result.output[0].content[0].text=JSON.stringify({analysis:'test',hypotheses:[{...h,maxDailyLoss:500}]});assert.throws(()=>parseProposals(result));
});
test('autonomous rounds preserve holdout, journal all training experiments, and never pay when no key',async()=>{
 const s=await fixture();let r;const fetcher=globalThis.fetch;globalThis.fetch=async()=>{throw Error('unexpected network')};
 try{
  r=await directorTick(s,opts);assert.equal(r.job.products[0].hypotheses,12);assert.equal(r.job.ai.attempts.length,0);assert.ok(await directorBlocksPurge(s));
  const id=r.job.id;await cmd(s,'futuresDirectorPause',id);r=await directorTick(s,opts);assert.equal(r.job.products[0].next,0);r=await cmd(s,'futuresDirectorResume',id);
  for(let i=0;i<200&&r.job.status==='running';i++)r=await directorTick(s,opts);
  assert.equal(r.job.status,'completed');const p=r.job.products[0];assert.equal(p.phase,'no-training-edge');assert.equal(p.hypotheses,36);assert.equal(p.journal.length,3);assert.equal(p.leaders[0].sessions,60);assert.equal(p.baselines.length,12);assert.equal(p.validation.sessions,0);assert.equal(p.holdout.sessions,0);
  assert.equal(p.journal.flatMap(x=>x.ids).length,36);assert.equal(new Set(p.journal.flatMap(x=>x.ids)).size,36);assert.equal(await directorBlocksPurge(s),false);
  const plans=s.map.get(KEY+':'+id+':plans'),held=plans.MES.filter(x=>x.phase!=='training');
  for(const row of held)assert.ok(!s.reads.some(k=>k.startsWith('futuresBars:')&&k.includes(row.spec.start)));
  await assert.rejects(directorCommand(s,{action:'futuresDirectorStart',directorVersion:1,confirm:true,maxCents:100}));
 }finally{globalThis.fetch=fetcher}
});
test('AI request reservation precedes fetch; only bounded training aggregates and no tools sent',async()=>{
 const s=await fixture(),original=globalThis.fetch;let calls=0;
 globalThis.fetch=async(url,req)=>{
  calls++;assert.equal(url,'https://api.openai.com/v1/responses');
  const state=s.map.get(KEY);assert.equal(state.ai.reservedCents,15);assert.equal(state.ai.attempts[0].status,'reserved');
  const body=JSON.parse(req.body);assert.equal(body.store,false);assert.equal(body.max_output_tokens,1600);assert.equal(body.tools,undefined);assert.ok(!req.body.includes('instrumentId'));assert.ok(!req.body.includes('holdoutStress'));
  return new Response(JSON.stringify({status:'completed',model:'gpt-6-luna',usage:{input_tokens:1000,output_tokens:100},output:[{content:[{type:'output_text',text:JSON.stringify({analysis:'Explore channel breakout',hypotheses:[h]})}]}]}));
 };
 try{const r=await directorTick(s,{...opts,OPENAI_API_KEY:'test'});assert.equal(calls,1);assert.equal(r.job.ai.attempts[0].status,'completed');assert.equal(r.job.ai.maxCents,100);assert.equal(r.job.products[0].journal[0].source,'OpenAI gpt-6-luna');assert.ok(r.job.products[0].journal[0].ids.includes(hypothesisId(h)));}
 finally{globalThis.fetch=original}
});
test('provider error consumes reservation, blocks further paid attempts, and uses deterministic fallback',async()=>{
 const s=await fixture(),orig=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error('network timeout')};
 try{
  let r=await directorTick(s,{...opts,OPENAI_API_KEY:'test'});assert.equal(r.job.ai.reservedCents,15);assert.equal(r.job.ai.blocked,true);assert.equal(r.job.products[0].journal[0].source,'adaptive fallback');
  const j=s.map.get(KEY);j.jobs.MES.next=j.jobs.MES.trainingCount;await s.put(KEY,j);
  await directorTick(s,{...opts,OPENAI_API_KEY:'test'});r=await directorTick(s,{...opts,OPENAI_API_KEY:'test'});assert.equal(calls,1);assert.equal(r.job.ai.reservedCents,15);
 }finally{globalThis.fetch=orig}
});
test('a zero-dollar or sub-reservation allowance never makes a provider request',async()=>{
 const s=await fixture(),orig=globalThis.fetch;globalThis.fetch=async()=>{throw Error('unexpected paid call')};
 try{const r=await directorTick(s,{...opts,V771_DIRECTOR_BUDGET_CENTS:'0',OPENAI_API_KEY:'test'});assert.equal(r.job.ai.attempts.length,0);assert.equal(r.job.products[0].hypotheses,12)}finally{globalThis.fetch=orig}
});
test('purge and duplicate legacy campaign blocked while director running; cron resumes through futuresLab',async()=>{
 const s=await fixture(),obj={ctx:{storage:s},env:{...opts,V77_RESEARCH_AUTOSTART:'YES'}};
 await futuresLab(obj,{action:'futuresDiscoveryTick'});const r=await futuresLab(obj,{action:'futuresDirectorStatus'});assert.equal(r.job.status,'running');
 const purge=await futuresLab(obj,{action:'futuresCacheConfigure',strategyRevision:9,confirm:true,enabled:false});assert.match(purge.error,/Cancel the active research/);
 const start=await futuresLab(obj,{action:'futuresDiscoveryStart',discoveryVersion:1,confirm:true});assert.match(start.error,/director/);
 await futuresLab(obj,{action:'futuresDiscoveryTick'});assert.equal((await futuresLab(obj,{action:'futuresDirectorStatus'})).job.products[0].next,1);
});
