import test from 'node:test';
import assert from 'node:assert/strict';
import {Storage,runMarket} from './director-v2-synthetic.mjs';
import {researchAudit} from './research-audit.mjs';
import {futuresLab} from './futures.mjs';
import {handle,route} from './desk.mjs';
const sum=(a,k)=>a.reduce((s,r)=>s+r[k],0);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
const key='futuresDirector:v2', action='futuresResearchAudit';
const profitable=runMarket('profitable',{product:'MES',seed:1});
const random=runMarket('random',{product:'MES',seed:1});
async function readCampaign(s){
 const catalog=await researchAudit(s,{action});
 assert.equal(catalog.available,true);
 for(const market of catalog.markets)for(const segment of market.segments){
  const rows=[];let offset=0;
  do{
   const p=await researchAudit(s,{action,id:catalog.campaign.id,product:market.product,segment:segment.key,offset});
   assert.equal(p.offset,offset);assert.ok(p.rows.length<=20*segment.candidates.length*2);
   rows.push(...p.rows);offset=p.nextOffset;
  }while(offset!==null);
  assert.equal(new Set(rows.map(r=>JSON.stringify([r.index,r.id,r.scenario]))).size,rows.length);
  for(const c of segment.candidates)for(const scenario of c.stress?['base','stress']:['base']){
   const m=scenario==='base'?c:c.stress,selected=rows.filter(r=>r.id===c.id&&r.scenario===scenario),trades=selected.flatMap(r=>r.trades);
   assert.equal(selected.length,m.sessions);assert.equal(trades.length,m.trades);
   near(sum(trades,'pnl'),m.pnl);near(sum(trades,'fees'),m.fees);near(sum(selected,'slippage'),m.slippage);
   for(const row of selected){
    const original=(await s.get(key+':'+catalog.campaign.id+':'+market.product+':'+segment.key+':'+row.index)).results.find(r=>r.id===row.id);
    assert.deepEqual(row.trades,(scenario==='base'?original:original.stress).tradeAudit);
   }
  }
 }
 return catalog;
}
test('saved completed campaign: every candidate, reference, base and stressed trade reconciles without writes or cache access',async()=>{
 const {storage:s}=await profitable,before=structuredClone(s.map),reads=[],get=s.get.bind(s);
 s.get=async k=>{reads.push(k);assert.ok(k.startsWith(key));return get(k)};
 try{
  const catalog=await readCampaign(s);
  assert.deepEqual(catalog.markets[0].segments.map(s=>s.key),['0','1','2','validation','holdout']);
  assert.equal(catalog.markets[0].segments[0].candidates.filter(c=>c.reference).length,2);
  assert.deepEqual(catalog.markets[1].segments,[]);
  assert.deepEqual(s.map,before);
 }finally{s.get=get}
});
test('rejected campaign never reads unrun evaluation records; no data/broker/AI calls',async()=>{
 const {storage:s}=await random,before=structuredClone(s.map),reads=[],get=s.get.bind(s);s.get=async k=>{reads.push(k);return get(k)};
 const originalFetch=global.fetch;global.fetch=()=>{throw Error('network forbidden')};
 try{
  const c=await readCampaign(s);assert.ok(c.markets[0].segments.every(s=>s.stage==='training'));
  assert.ok(reads.every(k=>k.startsWith(key)&&!/:validation:|:holdout:/.test(k)));assert.deepEqual(s.map,before);
  const denied=await futuresLab({ctx:{storage:s},env:{},futuresBusy:true},{action,id:c.campaign.id,product:'MES',segment:'holdout',offset:0});
  assert.match(denied.error,/No saved results/);
  const response=await handle({ctx:{storage:s},env:{}},{json:async()=>({action})});assert.equal(response.status,200);assert.equal((await response.json()).researchAuditVersion,1);
  const noAuth=await route(new Request('https://example.com/desk',{method:'POST',headers:{Origin:'https://trader-prep.alexmkennell.workers.dev'},body:JSON.stringify({action})}),{});
  assert.equal(noAuth.status,401);
 }finally{s.get=get;global.fetch=originalFetch}
});
test('empty, active, invalid and damaged records are handled without rebuilding anything',async()=>{
 const empty=new Storage();assert.equal((await researchAudit(empty,{action})).campaign,null);
 const {storage:original}=await profitable,s=new Storage();s.map=structuredClone(original.map);
 const j=await s.get(key);await s.put(key,{...j,status:'running'});
 assert.equal((await researchAudit(s,{action})).available,false);
 const body={action,id:j.id,product:'MES',segment:'0',offset:0};
 await assert.rejects(researchAudit(s,body),/available after/);
 await s.put(key,j);
 for(const bad of [{id:'other'},{product:'MYM'},{segment:'../../other'},{offset:-1},{offset:1},{offset:10000}])await assert.rejects(researchAudit(s,{...body,...bad}));
 const recordKey=key+':'+j.id+':MES:0:0',record=await s.get(recordKey);
 record.results[0].tradeAudit=undefined;await s.put(recordKey,record);
 await assert.rejects(researchAudit(s,body),/detail is incomplete/);
});
test('research audit is authenticated and routes exclusively to the futures object',async t=>{
 const {timingSafeEqual}=await import('node:crypto'),previous=crypto.subtle.timingSafeEqual;
 crypto.subtle.timingSafeEqual=(a,b)=>timingSafeEqual(Buffer.from(a),Buffer.from(b));t.after(()=>{if(previous)crypto.subtle.timingSafeEqual=previous;else delete crypto.subtle.timingSafeEqual});
 const token='strong-test-token-only-not-a-real-secret-1234567890',origin='https://trader-prep.alexmkennell.workers.dev';
 let calls=0;
 const env={PAPER_DESK_TOKEN:token,AUTOPILOT:{getByName(name){assert.equal(name,'futures-lab-v1');return {async fetch(url,opt){calls++;assert.deepEqual(JSON.parse(opt.body),{action});return Response.json({researchAuditVersion:1})}}}}};
 const request=authorization=>new Request('https://test/desk',{method:'POST',headers:{origin,authorization},body:JSON.stringify({action})});
 assert.equal((await route(request('Bearer '+token.replace('strong','wrong-')),env)).status,401);assert.equal(calls,0);
 const r=await route(request('Bearer '+token),env);assert.equal(r.status,200);assert.equal((await r.json()).researchAuditVersion,1);assert.equal(calls,1);
});
