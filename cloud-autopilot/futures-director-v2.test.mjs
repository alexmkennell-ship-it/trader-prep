import test from 'node:test';
import assert from 'node:assert/strict';
import {grammar,normalizeHypothesis,hypothesisId,signalV2,bracketV2,nextStopV2} from './director-v2-rules.mjs';
import {directorTick,directorCommand,deterministicProposals,parseProposals,proposalRequest,directorBlocksPurge} from './futures-director-v2.mjs';
import {cacheControl,configureCache,storeCache,fingerprint} from './futures-cache.mjs';
import {discoveryPlans,discoveryTick} from './futures-discovery.mjs';
import {syntheticFutures,futuresReplay} from './futures-replay.mjs';
import {futuresLab} from './futures.mjs';
import {directorCommand as startV1} from './futures-director.mjs';
class Storage{
 constructor(){this.map=new Map();this.reads=[]}
 async get(k){this.reads.push(k);return structuredClone(this.map.get(k))}
 async put(k,v){for(const [key,val] of Object.entries(typeof k==='string'?{[k]:v}:k))this.map.set(key,structuredClone(val))}
 async delete(k){this.map.delete(k)}
}
const V1='futuresDirector:v1',V2='futuresDirector:v2';
const h={family:'openingBreak',lookback:10,threshold:2,stop:24,ratio:2,direction:'both',period:'all',regime:'any',volume:'any',risk:'fixed',exit:'bracket'};
const bar=(i,p=100)=>({time:new Date(Date.UTC(2026,0,5,14,30+i)).toISOString(),instrumentId:1,high:p+1,low:p-1,open:p,close:p,volume:100});
const replay=(input,x)=>futuresReplay(input,{strategyId:'directorV2',fast:1,slow:2,tickSettings:{fixedStop:x.stop,fixedTarget:Math.round(x.stop*x.ratio),maxDailyLoss:50,maxTrades:3},research:{direction:x.direction,period:x.period,range:30,hypothesis:x}});
async function fixture(n=100){
 const s=new Storage(),c=await cacheControl(s);await configureCache(s,c,true);
 const specs=[];
 for(let i=0;i<n;i++){
  const d=new Date(Date.UTC(2022+Math.floor(i/25),0,3+i%25)),spec={product:'MES',start:new Date(+d+14.5*3600000).toISOString(),end:new Date(+d+16.5*3600000).toISOString()};
  const bars=syntheticFutures().bars.map((b,j)=>({...b,time:new Date(Date.parse(spec.start)+j*60000).toISOString(),open:7000,high:7000,low:7000,close:7000}));
  const input={source:'databento',product:'MES',missingEdges:0,bars};await storeCache(s,c,spec,input,await fingerprint(input));specs.push(spec);
 }
 await discoveryTick(s,{autoStart:true});
 const j=s.map.get('futuresDiscovery:v1'),plans=discoveryPlans(specs);
 j.status='completed';j.jobs.MES.status='no-training-edge';j.jobs.MES.next=plans.MES.filter(x=>x.phase==='training').length;
 await s.put('futuresDiscovery:v1',j);
 await startV1(s,{action:'futuresDirectorStart',directorVersion:1,confirm:true,maxCents:0});
 const prior=await s.get(V1);prior.status='completed';prior.jobs.MES.phase='no-training-edge';await s.put(V1,prior);
 return s;
}
const command=(s,action,id,maxCents=0)=>directorCommand(s,{action:'futuresDirectorV2'+action,id,confirm:true,directorVersion:2,maxCents});
test('strict bounded V2 grammar rejects arbitrary code and risk changes',()=>{
 assert.deepEqual(normalizeHypothesis(h),h);for(const x of [{...h,code:'eval'},{...h,stop:100},{...h,exit:'unlimited'},{...h,maxDailyLoss:500}])assert.throws(()=>normalizeHypothesis(x));
 const p=deterministicProposals([],0);assert.equal(p.length,12);assert.equal(new Set(p.map(hypothesisId)).size,12);
 for(const x of Object.keys(grammar))assert.ok(Object.hasOwn(p[0],x));
});
test('expanded signals and ATR only see closed current and previous observed bars',()=>{
 const bars=Array.from({length:40},(_,i)=>bar(i));bars[20]={...bars[20],high:107,close:106,volume:200};
 assert.equal(signalV2(bars,20,h),1);const future=structuredClone(bars);future[21].close=1000;
 assert.equal(signalV2(future,20,h),1);assert.deepEqual(bracketV2(future,20,{...h,risk:'atr'}),bracketV2(bars,20,{...h,risk:'atr'}));
 assert.equal(signalV2(bars,20,{...h,volume:'aboveMean'}),1);bars[20].volume=100;assert.equal(signalV2(bars,20,{...h,volume:'aboveMean'}),0);
 const huge=bars.map(b=>({...b,low:50,high:150}));assert.equal(bracketV2(huge,20,{...h,risk:'atr'}),null);
});
test('protective stops never widen and break even accounts for commissions and exit slippage',()=>{
 for(const side of [1,-1]){
  const p={entry:100,side,stopTicks:12,liveStop:100-side*12};
  assert.equal(nextStopV2(p,100+side*12,{...h,exit:'breakEven'},1.6,1),100+side*3);
  p.liveStop=100+side*8;
  assert.equal(nextStopV2(p,100+side*13,{...h,exit:'trail'},1.6,1),p.liveStop);
  assert.equal(nextStopV2(p,100+side*30,{...h,exit:'trail'},1.6,1),100+side*18);
 }
});
test('fixed control reproduces V77.1 replay exactly',()=>{
 const {regime,volume,risk,exit,...old}=h,input=syntheticFutures();
 const a=replay(input,h),b=futuresReplay(input,{strategyId:'director',fast:1,slow:2,tickSettings:{fixedStop:h.stop,fixedTarget:48,maxDailyLoss:50,maxTrades:3},research:{direction:'both',period:'all',range:30,hypothesis:old}});
 assert.deepEqual(a.trades,b.trades);assert.equal(a.netPnl,b.netPnl);assert.equal(a.maxDrawdown,b.maxDrawdown);const {discoveryV2RawTriggers,...rest}=a.diagnostics;assert.deepEqual(rest,b.diagnostics);
});
test('time exit executes at next open, not a future intrabar price',()=>{
 const bars=Array.from({length:120},(_,i)=>({...bar(i,7000),high:7000,low:7000}));
 bars[15]={...bars[15],close:7001,high:7001};
 for(let i=16;i<120;i++)bars[i]={...bars[i],open:7001,close:7001,low:7001,high:7001};
 bars[36]={...bars[36],open:7002,close:7002,low:6990,high:7015};
 const r=replay({product:'MES',source:'synthetic',bars},{...h,exit:'time'});
 const t=r.trades[0];assert.ok(t);assert.equal(t.entryTime,bars[16].time);assert.equal(t.exitBar,bars[36].time);assert.equal(t.reason,'time exit');assert.equal(t.exitPrice,7001.75);
});
test('full AI explanation retained; malformed proposals reject',()=>{
 const analysis='x'.repeat(1200),result={status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({analysis,hypotheses:[h]})}]}]};
 assert.equal(parseProposals(result).analysis,analysis);assert.throws(()=>parseProposals({...result,status:'incomplete'}));
 result.output[0].content[0].text=JSON.stringify({analysis,hypotheses:[{...h,code:'x'}]});assert.throws(()=>parseProposals(result));
});
test('new explicit allowance, no autostart or old campaign mutation, three training rounds with no data calls',async()=>{
 const s=await fixture(),old=await s.get(V1),f=globalThis.fetch;globalThis.fetch=async()=>{throw Error('unexpected network')};
 try{
  assert.equal(await directorTick(s,{V771_DIRECTOR_AUTOSTART:'YES',OPENAI_API_KEY:'x'}),null);
  await assert.rejects(command(s,'Start',null,101));await s.put(V1,{...old,status:'running'});await assert.rejects(command(s,'Start'));await s.put(V1,old);
  let r=await command(s,'Start');assert.equal(r.job.ai.maxCents,0);assert.equal(r.job.products[1].phase,'insufficient-cache');
  const id=r.job.id;await assert.rejects(command(s,'Start'));await command(s,'Pause',id);assert.ok(await directorBlocksPurge(s));await command(s,'Resume',id);
  r=await directorTick(s,{OPENAI_API_KEY:'x'});assert.equal(r.job.products[0].hypotheses,12);assert.equal(r.job.products[0].leaders.length,0);
  const req=proposalRequest((await s.get(V2)).jobs.MES,'MES',0);assert.ok(req.input[1].content.includes('priorV771'));assert.ok(!req.input[1].content.includes('holdout'));
  for(let i=0;i<200&&r.job.status==='running';i++)r=await directorTick(s,{OPENAI_API_KEY:'x'});
  assert.equal(r.job.status,'completed');assert.equal(r.job.products[0].phase,'no-training-edge');assert.equal(r.job.products[0].hypotheses,36);assert.equal(r.job.products[0].journal.length,3);assert.equal(r.job.ai.attempts.length,0);
  assert.equal(r.job.products[0].validation.sessions,0);assert.equal(r.job.products[0].holdout.sessions,0);assert.deepEqual(await s.get(V1),old);
  assert.ok(!await directorBlocksPurge(s));assert.equal(r.job.products[0].journal.flatMap(x=>x.summary).length,36);
 }finally{globalThis.fetch=f}
});
test('V2 cache purge guard and route work without old director reset',async()=>{
 const s=await fixture(),obj={ctx:{storage:s},env:{}};const old=await s.get(V1);
 await futuresLab(obj,{action:'futuresDirectorV2Start',directorVersion:2,confirm:true,maxCents:0});
 const r=await futuresLab(obj,{action:'futuresDirectorV2Status'});assert.equal(r.job.status,'running');
 const fail=await futuresLab(obj,{action:'futuresCacheConfigure',strategyRevision:9,confirm:true,enabled:false});assert.match(fail.error,/active research campaign/);
 assert.deepEqual(await s.get(V1),old);
});
test('paid allowance is separately reserved before request, errors consume reservation and never retry',async()=>{
 const s=await fixture(),orig=globalThis.fetch;let calls=0;
 globalThis.fetch=async(url,opts)=>{
  calls++;assert.equal(url,'https://api.openai.com/v1/responses');const saved=await s.get(V2);assert.equal(saved.ai.reservedCents,15);assert.equal(saved.ai.attempts[0].status,'reserved');
  const req=JSON.parse(opts.body);assert.equal(req.store,false);assert.equal(req.tools,undefined);assert.ok(!opts.body.includes('instrumentId'));assert.ok(!opts.body.includes('holdoutStress'));
  throw Error('mock provider timeout');
 };
 try{
  await command(s,'Start',null,100);let r=await directorTick(s,{OPENAI_API_KEY:'test'});assert.equal(r.job.ai.blocked,true);assert.equal(r.job.ai.reservedCents,15);
  const j=await s.get(V2);j.jobs.MES.next=j.jobs.MES.trainingCount;await s.put(V2,j);
  await directorTick(s,{OPENAI_API_KEY:'test'});r=await directorTick(s,{OPENAI_API_KEY:'test'});assert.equal(calls,1);assert.equal(r.job.ai.reservedCents,15);
 }finally{globalThis.fetch=orig}
});
test('training never silently replaces V77.1 cached data identity',async()=>{
 const s=await fixture(),prior=await s.get(V1);
 prior.jobs.MES.entries=[{id:'legacy',stats:{sessions:0}}];await s.put(V1,prior);
 const plans=await s.get(V1+':'+prior.id+':plans');await s.put(V1+':'+prior.id+':MES:0:0',{dataId:'wrong',date:plans.MES[0].date});
 await command(s,'Start');await directorTick(s);const r=await directorTick(s);
 assert.equal(r.job.status,'failed');assert.match(r.job.message,/snapshot identity changed/);
});
test('v2 cron advances only after completed V77.1 and without starting a new campaign',async()=>{
 const s=await fixture(),obj={ctx:{storage:s},env:{OPENAI_API_KEY:'test',V771_DIRECTOR_AUTOSTART:'YES'}};
 await futuresLab(obj,{action:'futuresDiscoveryTick'});assert.equal(await s.get(V2),undefined);
 await command(s,'Start');await futuresLab(obj,{action:'futuresDiscoveryTick'});await futuresLab(obj,{action:'futuresDiscoveryTick'});
 assert.equal((await s.get(V2)).jobs.MES.next,1);
});
