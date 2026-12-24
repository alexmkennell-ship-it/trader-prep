import test from 'node:test';
import assert from 'node:assert/strict';
import {Storage} from './director-v2-synthetic.mjs';
import {researchPlan,researchPlanActions} from './research-plan.mjs';
import {hypothesisId} from './director-v2-rules.mjs';
import {futuresLab} from './futures.mjs';
import {handle,route} from './desk.mjs';
const h={family:'compressionBreak',lookback:20,threshold:.1,stop:2,ratio:2,direction:'long',period:'all',regime:'any',volume:'any',exit:'bracket'};
const id=hypothesisId(h),campaign='source-campaign',key='futuresDirector:v2',now=Date.parse('2026-12-24T23:00:00Z');
const status={action:researchPlanActions[0],id:campaign,product:'MES'},register={...status,action:researchPlanActions[1],ids:[id],researchPlanVersion:1,confirm:true};
async function fixture(){
 const s=new Storage(),entry={id,h,round:2,stats:{sessions:88,trades:30}};
 await s.put(key,{id:campaign,status:'completed',jobs:{MES:{entries:[entry],ceiling:43.25},MNQ:{entries:[entry],ceiling:43.25}}});
 await s.put(key+':'+campaign+':plans',{MES:[{date:'2026-11-01'}],MNQ:[{date:'2026-11-01'}]});return s;
}
test('register only an explicit prospective fixed plan, no old campaign changes or network access',async()=>{
 const s=await fixture(),before=structuredClone(s.map);const original=global.fetch;global.fetch=()=>{throw Error('unexpected network')};
 try{
  assert.deepEqual(await researchPlan(s,status,now),{researchPlanVersion:1,plan:null,eligible:true});assert.deepEqual(s.map,before);
  const {plan}=await researchPlan(s,register,now);assert.equal(plan.status,'registered-not-running');assert.equal(plan.dates.length,60);assert.equal(plan.after,'2026-12-24');assert.equal(plan.dates[0],'2026-12-25');assert.ok(plan.dates.every(x=>x>plan.after&&![0,6].includes(new Date(x+'T12:00:00Z').getUTCDay())));assert.equal(new Set(plan.dates).size,60);assert.equal(plan.risk.maxTradeRisk,43.25);assert.equal(plan.maxAiCents,0);assert.equal(plan.maxNewDataCents,0);assert.deepEqual(plan.hypotheses[0].configuration,h);
  assert.deepEqual(await researchPlan(s,status,now+86400000),{researchPlanVersion:1,plan,eligible:false});
  for(const [k,v] of before)assert.deepEqual(await s.get(k),v);
  assert.equal(s.map.size,before.size+1);
  await assert.rejects(researchPlan(s,register,now+1),/already registered/);
  const mnq=(await researchPlan(s,{...register,product:'MNQ'},now)).plan;assert.equal(mnq.risk.maxTradeRisk,18.5);
 }finally{global.fetch=original}
});
test('reject unauthorized, unrecorded, duplicate and invalid registrations without writes',async()=>{
 const s=await fixture(),before=structuredClone(s.map);
 for(const patch of [{confirm:false},{researchPlanVersion:3},{ids:[]},{ids:[id,id]},{ids:['unknown']},{id:'wrong'},{product:'MYM'}])await assert.rejects(researchPlan(s,{...register,...patch},now));
 assert.deepEqual(s.map,before);
 const j=await s.get(key);j.status='running';await s.put(key,j);await assert.rejects(researchPlan(s,register,now),/completed/);
});
test('prospective dates use Central date, never source dates; futures mutex prevents concurrent registration',async()=>{
 const s=await fixture();const p=(await researchPlan(s,register,Date.parse('2026-12-25T02:00:00Z'))).plan;assert.equal(p.after,'2026-12-24');
 const t=await fixture(),obj={ctx:{storage:t},env:{},futuresBusy:false};
 const [a,b]=await Promise.all([futuresLab(obj,register),futuresLab(obj,register)]);assert.equal([a,b].filter(x=>x.plan).length,1);assert.equal([a,b].filter(x=>x.error).length,1);
 const res=await handle(obj,{json:async()=>status});assert.equal(res.status,200);assert.ok((await res.json()).plan);
});
test('plan routing is desk authenticated and isolated from stock engine',async t=>{
 const {timingSafeEqual}=await import('node:crypto'),prev=crypto.subtle.timingSafeEqual;crypto.subtle.timingSafeEqual=(a,b)=>timingSafeEqual(Buffer.from(a),Buffer.from(b));t.after(()=>{if(prev)crypto.subtle.timingSafeEqual=prev;else delete crypto.subtle.timingSafeEqual});
 const token='strong-test-token-only-not-a-real-secret-1234567890',origin='https://trader-prep.alexmkennell.workers.dev';let calls=0;
 const env={PAPER_DESK_TOKEN:token,AUTOPILOT:{getByName(name){assert.equal(name,'futures-lab-v1');return {async fetch(url,opt){calls++;assert.deepEqual(JSON.parse(opt.body),status);return Response.json({researchPlanVersion:1})}}}}};
 const req=authorization=>new Request('https://test/desk',{method:'POST',headers:{origin,authorization},body:JSON.stringify(status)});
 assert.equal((await route(req('Bearer '+token.replace('strong','wrong-')),env)).status,401);assert.equal(calls,0);
 assert.equal((await route(req('Bearer '+token),env)).status,200);assert.equal(calls,1);
});
test('V77.5 plan excludes published holidays before selecting 60 regular dates; legacy plans remain immutable',async()=>{
 const s=await fixture(),{plan}=await researchPlan(s,{...register,researchPlanVersion:2},now);
 assert.equal(plan.dates.length,60);assert.equal(plan.dates[0],'2026-12-28');assert.equal(plan.calendar.revision,'cme-regular-2026-2027-v1');
 for(const d of ['2026-12-25','2027-01-01','2027-01-18','2027-02-15']){assert.ok(plan.calendar.excludedHolidays.includes(d));assert.ok(!plan.dates.includes(d))}
 await assert.rejects(researchPlan(s,register,now),/already registered/);
 const t=await fixture();await assert.rejects(researchPlan(t,{...register,researchPlanVersion:2},Date.parse('2027-12-01T14:00:00Z')),/calendar coverage unavailable/);
});
