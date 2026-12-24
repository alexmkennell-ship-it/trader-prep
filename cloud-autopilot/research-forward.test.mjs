import test from 'node:test';
import assert from 'node:assert/strict';
import {Storage,syntheticSession} from './director-v2-synthetic.mjs';
import {researchPlan} from './research-plan.mjs';
import {forwardActions,forwardCommand,forwardTick,openingSpec,diagnosticControls,assess,protocol} from './research-forward.mjs';
import {hypothesisId} from './director-v2-rules.mjs';
import {rng} from './director-v2-stats.mjs';
import {cacheControl,configureCache,storeCache,fingerprint} from './futures-cache.mjs';
import {futuresLab} from './futures.mjs';
const h={family:'openingBreak',lookback:20,threshold:.1,stop:1,ratio:2,direction:'both',period:'all',regime:'any',volume:'any',exit:'bracket'};
const id=hypothesisId(h),campaign='prospective-test',key='futuresDirector:v2',now=Date.parse('2026-12-24T14:00:00Z');
const status={action:forwardActions[0],id:campaign,product:'MES'},activate={...status,action:forwardActions[1],confirm:true,researchForwardVersion:1};
async function fixture(when=now){
 const s=new Storage(),entry={id,h,round:2,stats:{sessions:88,trades:30}};
 await s.put(key,{id:campaign,status:'completed',jobs:{MES:{entries:[entry]}}});
 await s.put(key+':'+campaign+':plans',{MES:[{date:'2026-11-01'}]});
 const {plan}=await researchPlan(s,{action:'futuresResearchPlanRegister',id:campaign,product:'MES',ids:[id],confirm:true,researchPlanVersion:1},when);
 return {s,plan};
}
async function hit(s,plan,i,damaged=false){
 const spec=openingSpec('MES',plan.dates[i]),input=syntheticSession(rng(i+33),'MES',Date.parse(spec.start),{strength:.45,scale:.6});
 if(damaged)input.bars[0].synthetic=true;
 const c=await cacheControl(s);if(!c.enabled)await configureCache(s,c,true);
 await storeCache(s,c,spec,input,await fingerprint(input));return spec;
}
const noNetwork=async fn=>{const old=global.fetch;global.fetch=()=>{throw Error('unexpected network')};try{return await fn()}finally{global.fetch=old}};
test('activation explicit, immutable, one-time and before first opening: no network, ledger reserved before bars',()=>noNetwork(async()=>{
 const {s,plan}=await fixture(),before=structuredClone(s.map);
 assert.equal((await forwardCommand(s,status,now)).eligible,true);assert.deepEqual(s.map,before);
 await assert.rejects(forwardCommand(s,{...activate,confirm:false},now),/confirm/);
 await assert.rejects(forwardCommand(s,activate,Date.parse(openingSpec('MES',plan.dates[0]).start)),/before/);
 const r=await forwardCommand(s,activate,now);assert.equal(r.run.status,'collecting');assert.equal(r.run.results,null);
 await assert.rejects(forwardCommand(s,activate,now),/once/);
 for(const [k,v] of before)assert.deepEqual(await s.get(k),v);
 assert.equal((await s.get('researchLedger:v1')).evaluations[0].version,'77.5');
 assert.equal(openingSpec('MES','2027-01-05').start,'2027-01-05T14:30:00.000Z');
 assert.equal(openingSpec('MES','2027-07-05').start,'2027-07-05T13:30:00.000Z');
}));
test('time lock, complete-window requirement, no early P&L, missed dates never replaced, benchmark idempotent',()=>noNetwork(async()=>{
 const {s,plan}=await fixture(),start=await forwardCommand(s,activate,now);
 const spec=await hit(s,plan,0);await hit(s,plan,1,true);
 const age=Date.parse(spec.end)+86400000;
 await forwardTick(s,age-1);assert.equal((await forwardCommand(s,status,age-1)).run.complete,0);
 await forwardTick(s,age);const r=(await forwardCommand(s,status,age)).run;assert.equal(r.complete,1);assert.equal(r.results,null);assert.deepEqual(r.completeDates,[plan.dates[0]]);
 await forwardTick(s,age);assert.equal((await forwardCommand(s,status,age)).run.complete,1);
 await assert.rejects(forwardCommand(s,{...status,action:forwardActions[3],offset:0},age),/only after/);
 const end=Date.parse(start.run.deadline);await forwardTick(s,end);
 assert.equal((await forwardCommand(s,status,end)).run.status,'benchmarking');
 await forwardTick(s,end);assert.equal((await forwardCommand(s,status,end)).run.benchmarkDone,1);
 await forwardTick(s,end);const done=(await forwardCommand(s,status,end)).run;assert.equal(done.status,'completed');assert.equal(done.missing.length,59);assert.equal(done.results[0].outcome,'inconclusive');assert.equal(done.results[0].base.sessions,1);
 const audit=await forwardCommand(s,{...status,action:forwardActions[3],offset:0},end);assert.equal(audit.rows.length,1);assert.equal(audit.rows[0].candidates[0].scenarios.length,10);assert.equal(audit.rows[0].candidates[0].scenarios[0].pnl,done.results[0].base.pnl);
 await hit(s,plan,2);const before=structuredClone(s.map);await forwardTick(s,end+86400000);assert.deepEqual(s.map,before);
}));
test('cancel preserves evidence and plan and is terminal; stale plan or corrupt cache fails closed',()=>noNetwork(async()=>{
 const {s,plan}=await fixture();await forwardCommand(s,activate,now);
 const spec=await hit(s,plan,0),t=Date.parse(spec.end)+86400000;await forwardTick(s,t);
 await assert.rejects(forwardCommand(s,{...activate,action:forwardActions[2],confirm:false},t),/confirm/);
 const r=await forwardCommand(s,{...activate,action:forwardActions[2]},t);assert.equal(r.run.status,'cancelled');assert.equal(r.run.complete,1);assert.equal(r.run.results,null);
 const before=structuredClone(s.map);await forwardTick(s,t+86400000);assert.deepEqual(s.map,before);
 const f=await fixture();await forwardCommand(f.s,activate,now);const cacheSpec=await hit(f.s,f.plan,0),c=await cacheControl(f.s),row=await f.s.get(c.keys[0]);row.input.bars[0].close+=1;await f.s.put(c.keys[0],row);
 await forwardTick(f.s,Date.parse(cacheSpec.end)+86400000);assert.equal((await forwardCommand(f.s,status)).run.status,'blocked');
}));
test('same snapshot must remain available during benchmark, no retrospective result on purge',()=>noNetwork(async()=>{
 const {s,plan}=await fixture(),a=await forwardCommand(s,activate,now),spec=await hit(s,plan,0);
 await forwardTick(s,Date.parse(spec.end)+86400000);const end=Date.parse(a.run.deadline);await forwardTick(s,end);
 await configureCache(s,await cacheControl(s),false);await forwardTick(s,end);
 const r=(await forwardCommand(s,status,end)).run;assert.equal(r.status,'blocked');assert.equal(r.results,null);
}));
test('diagnostics deterministic, bounded, full-session independent actual replays',()=>{
 const input=syntheticSession(rng(22),'MES',Date.parse('2027-01-05T14:30:00Z'),{strength:.45,scale:.5});
 const a=diagnosticControls(input,h,43.25);assert.deepEqual(a,diagnosticControls(input,h,43.25));assert.equal(a.length,protocol.diagnostics.length);assert.ok(a.every(x=>Number.isFinite(x.pnl)&&x.trades<=3));
});
test('qualifier requires both fixed halves, stress, benchmark multiplicity and direction; no diagnostic promotion',()=>{
 const p={sourceCampaign:'x',product:'MES',hypotheses:[{id:'a'},{id:'b'},{id:'c'}]};
 const result=(i)=>({pnl:i%5===0?-10:25,trades:1,wins:i%5===0?0:1,gains:i%5===0?0:25,losses:i%5===0?10:0,fees:2,drawdown:10,overshoot:false,longs:1,shorts:0,riskRejected:0});
 const rows=Array.from({length:60},(_,i)=>({index:i,candidates:[{base:result(i),stress:result(i),diagnostics:protocol.diagnostics.map(()=>({pnl:100,trades:1,overshoot:false}))}]}));
 const good={p:.005,mean:0,direction:{t:4}};assert.equal(assess(rows,p,0,good).outcome,'prospective-evidence');
 assert.equal(assess(rows,p,0,{...good,p:.02}).outcome,'inconclusive');
 assert.equal(assess(rows,p,0,{...good,direction:{t:1}}).outcome,'inconclusive');
 assert.equal(assess(rows.slice(0,40),p,0,good).outcome,'inconclusive');
 const losing=structuredClone(rows);for(const r of losing.slice(30))r.candidates[0].stress.pnl=-1;
 assert.equal(assess(losing,p,0,good).outcome,'rejected');
});
test('futures mutex protects simultaneous activation and no network',()=>noNetwork(async()=>{
 const {s}=await fixture(Date.now()),obj={ctx:{storage:s},env:{},futuresBusy:false};
 const pair=await Promise.all([futuresLab(obj,activate),futuresLab(obj,activate)]);assert.equal(pair.filter(x=>x.run).length,1);assert.equal(pair.filter(x=>x.error).length,1);
}));
test('even otherwise favorable evidence with one unverified missing weekday cannot pass',()=>{
 const p={sourceCampaign:'x',product:'MES',hypotheses:[{id:'a'}]},rows=Array.from({length:59},(_,i)=>{const b={pnl:i%5===0?-10:25,trades:1,wins:i%5===0?0:1,gains:i%5===0?0:25,losses:i%5===0?10:0,fees:2,drawdown:10,overshoot:false,longs:1,shorts:0,riskRejected:0};return {index:i,candidates:[{base:b,stress:b,diagnostics:protocol.diagnostics.map(()=>({pnl:100,trades:1,overshoot:false}))}]}});
 const r=assess(rows,p,0,{p:.005,mean:0,direction:{t:4}});assert.equal(r.outcome,'inconclusive');assert.ok(r.reasons.some(x=>x.includes('coverage may be selective')));
});
test('complete 60-date prospective campaign: real benchmark, no live provider, no interim profit',()=>noNetwork(async()=>{
 const {s,plan}=await fixture(),a=await forwardCommand(s,activate,now);
 for(let i=0;i<60;i++){const spec=await hit(s,plan,i);await forwardTick(s,Date.parse(spec.end)+86400000);assert.equal((await forwardCommand(s,status)).run.results,null)}
 const end=Date.parse(a.run.deadline);await forwardTick(s,end);
 for(let i=0;i<60;i++){await forwardTick(s,end);assert.equal((await forwardCommand(s,status,end)).run.results,null)}
 await forwardTick(s,end);const j=(await forwardCommand(s,status,end)).run;assert.equal(j.status,'completed');assert.equal(j.complete,60);assert.equal(j.benchmarkDone,60);assert.equal(j.results[0].base.sessions,60);assert.equal(j.results[0].halves[0].sessions,30);assert.equal(j.results[0].halves[1].sessions,30);assert.ok(j.results[0].benchmark.p>=1/201&&j.results[0].benchmark.p<=1);
}));
test('forward actions reject unauthenticated access and use the isolated futures lab object',async t=>{
 const {route}=await import('./desk.mjs'),{timingSafeEqual}=await import('node:crypto'),old=crypto.subtle.timingSafeEqual;
 crypto.subtle.timingSafeEqual=(a,b)=>timingSafeEqual(Buffer.from(a),Buffer.from(b));t.after(()=>{if(old)crypto.subtle.timingSafeEqual=old;else delete crypto.subtle.timingSafeEqual});
 const token='test-only-token-with-32-or-more-characters',origin='https://trader-prep.alexmkennell.workers.dev';let called=0;
 const env={PAPER_DESK_TOKEN:token,AUTOPILOT:{getByName(name){assert.equal(name,'futures-lab-v1');return {async fetch(url,opt){assert.ok(forwardActions.includes(JSON.parse(opt.body).action));called++;return Response.json({ok:true})}}}}};
 for(const action of forwardActions){
  const req=auth=>new Request('https://test/desk',{method:'POST',headers:{origin,authorization:'Bearer '+auth},body:JSON.stringify({...status,action})});
  assert.equal((await route(req(token.replace('test','fake')),env)).status,401);
  assert.equal((await route(req(token),env)).status,200);
 }assert.equal(called,4);
});
