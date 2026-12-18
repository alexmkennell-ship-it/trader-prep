import {test} from 'node:test';
import assert from 'node:assert/strict';
import {campaignPlan,forwardOpenPlan,forwardOpenPolicy,selectForwardOpen,evaluateForwardFixed,completeSession,reportRun,modelRevision} from './futures-campaign.mjs';
import {futuresLab,requestSpec} from './futures.mjs';
import {futuresReplay,syntheticFutures} from './futures-replay.mjs';
const DAY=86400000,registered=Date.parse('2026-12-18T18:00:00Z');
const makeRun=()=>({...forwardOpenPlan(registered),id:'12345678-1234-1234-1234-123456789abc',modelRevision,created:registered});
const inputFor=s=>{const x=syntheticFutures();x.bars=x.bars.map((b,i)=>({...b,time:new Date(Date.parse(s.start)+i*60000).toISOString()}));return x};
test('forward registration locks future weekdays, preset, contract, split and DST',()=>{
 const r=makeRun();assert.deepEqual(r.registeredPolicy.fixedEvaluation,{ids:['vwapBounce','adaptive'],phase:'overall',basis:'carried',benchmark:'noTrade',minCompletedSessions:90,minTrades:20,sePenalty:2.5});assert.equal(r.sessions[0].date,'2026-12-21');assert.equal(r.sessions.length,100);assert.equal(r.split,70);assert.equal(r.capital,1000);assert.equal(r.product,'MES');
 assert.equal(r.sessions[0].start,'2026-12-21T14:30:00.000Z');
 assert.equal(r.sessions.find(s=>s.date==='2027-03-15').start,'2027-03-15T13:30:00.000Z');
 for(const s of r.sessions){assert.ok(Date.parse(s.start)>registered);assert.ok([1,2,3,4,5].includes(new Date(s.start).getUTCDay()));assert.equal(Date.parse(s.end)-Date.parse(s.start),7200000);assert.doesNotThrow(()=>requestSpec({product:r.product,start:s.start,end:s.end},Date.parse(s.end)+DAY))}
 assert.throws(()=>campaignPlan({mode:'forwardOpen',endDate:'2026-12-01'},registered),/fixed/);
 assert.throws(()=>campaignPlan({mode:'forwardOpen',tickSettings:{fixedStop:1}},registered),/fixed/);
 assert.throws(()=>campaignPlan({mode:'forwardOpen',fixedEvaluation:{sePenalty:0}},registered),/fixed/);
 const ctNight=forwardOpenPlan(Date.parse('2026-12-18T02:00:00Z'));assert.equal(ctNight.sessions[0].date,'2026-12-18');
});
test('selector uses only two fixed candidates and evidence completed before the target open',()=>{
 const r=makeRun(),i=31,cut=Date.parse(r.sessions[i].start);
 for(let j=0;j<i;j++){const s=r.sessions[j];s.state='done';s.completedAt=Date.parse(s.end)+DAY;s.shadow=[{id:'vwapBounce',pnl:20,trades:1},{id:'adaptive',pnl:-10,trades:2},{id:'crt',pnl:10000,trades:100}]}
 const d=selectForwardOpen(r.sessions,i);assert.equal(d.strategy,'vwapBounce');assert.ok(d.priorSessions>=20);assert.equal(d.evidence.length,2);assert.ok(d.historyDates.every(date=>r.sessions.find(s=>s.date===date).completedAt<=cut));
 const late=r.sessions.slice(0,i).filter(s=>s.completedAt>cut);for(const s of late)s.shadow[0].pnl=-100000;
 assert.deepEqual(selectForwardOpen(r.sessions,i),d);
 for(let j=0;j<i;j++)r.sessions[j].completedAt=cut+1;
 assert.equal(selectForwardOpen(r.sessions,i).reason,'warmup');assert.equal(selectForwardOpen(r.sessions,i).priorSessions,0);
});
test('a full prospective study keeps four independent portfolios, timestamps and a no-trade benchmark',()=>{
 const r=makeRun();const first=r.sessions[0];let p=reportRun(r);
 assert.equal(p.forwardOpen.status,'pending');assert.deepEqual(p.forwardOpen.fixedAssessments.map(x=>x.status),['pending','pending']);assert.equal(p.limitExperiment,undefined);assert.equal(p.portfolios.length,4);assert.equal(p.dailyReset.length,4);
 first.state='reserved';assert.throws(()=>completeSession(r,0,inputFor(first),0,0,Date.parse(first.end)+DAY-1),/eligible/);
 for(let i=0;i<100;i++){
  const s=r.sessions[i];s.state='reserved';const input=inputFor(s),before=selectForwardOpen(r.sessions,i);
  completeSession(r,i,input,.001,0,Date.parse(s.end)+DAY);
  assert.equal(s.completedAt,Date.parse(s.end)+DAY);assert.deepEqual(s.walkForward.expectancyConservative,before);
  for(const id of forwardOpenPolicy.candidates){const result=s.results.find(x=>x.id===id),expected=futuresReplay(input,{strategyId:id,capital:result.start,tickSettings:r.tickSettings});assert.equal(result.pnl,expected.netPnl)}
  assert.equal(s.results.find(x=>x.id==='noTrade').end,1000);assert.equal(s.results.length,4);
  if(i===90)assert.ok(reportRun(r).forwardOpen.fixedAssessments.every(v=>v.status==='pending'));
 }
 p=reportRun(r);assert.equal(p.forwardOpen.complete,true);assert.ok(['passed','failed','inconclusive'].includes(p.forwardOpen.status));assert.equal(p.forwardOpen.assessment.sessions,30);
 assert.equal(p.forwardOpen.benchmarkPnl,0);
 for(const verdict of p.forwardOpen.fixedAssessments){
  const x=p.portfolios.find(q=>q.id===verdict.id).overall;
  assert.equal(verdict.assessment.sessions,100);assert.equal(verdict.assessment.netPnl,x.netPnl);
  const {outcome,...assessment}=evaluateForwardFixed(x.daily);assert.deepEqual(verdict.assessment,assessment);assert.equal(verdict.status,outcome);
 }assert.equal(p.forwardOpen.selected+p.forwardOpen.warmup+p.forwardOpen.abstained,100);
 assert.ok(Buffer.byteLength(JSON.stringify(r))<2_000_000);
});
test('create registers without provider calls; rejects duplicate study, future quote, batch and future skip',async t=>{
 const data=new Map(),storage={async get(k){return structuredClone(data.get(k))},async put(k,v){data.set(k,structuredClone(v))},async delete(k){data.delete(k)}};
 const obj={env:{DATABENTO_API_KEY:'fake-key-not-secret-for-tests'},ctx:{storage}};
 const calls=[];t.mock.method(globalThis,'fetch',async(...args)=>{calls.push(args);throw Error('Unexpected provider call')});
 const req=body=>futuresLab(obj,{strategyRevision:9,...body});
 const status=await req({action:'futuresStatus'});assert.equal(status.forwardStudyVersion,1);
 const created=await req({action:'futuresRunCreate',mode:'forwardOpen'});assert.ok(created.run,created.error);
 const run=created.run;assert.ok((await req({action:'futuresRunCreate',mode:'forwardOpen'})).error);
 const opts={runId:run.id,date:run.sessions[0].date};
 assert.ok((await req({action:'futuresRunQuote',...opts})).error);
 assert.match((await req({action:'futuresBatchQuote',...opts})).error,/individual/);
 assert.ok((await req({action:'futuresRunSkip',...opts,confirm:true})).error);
 const list=await req({action:'futuresRuns'});assert.equal(list.runs[0].mode,'forwardOpen');assert.equal(list.runs[0].completed,0);
 const all=await req({action:'futuresRunsExport'});assert.equal(all.studies[0].forwardOpen.status,'pending');
 assert.equal(calls.length,0);
});

test('full prospective fixed-rule assessment counts no-trade days, requires 90 completed days and 20 trades, uses 2.5 SE',()=>{
 const sparse=Array.from({length:100},(_,i)=>({pnl:i<19?20:0,trades:i<19?1:0}));
 assert.equal(evaluateForwardFixed(sparse).outcome,'inconclusive');
 const winner=Array.from({length:100},(_,i)=>({pnl:i<40?20:0,trades:i<40?1:0}));
 assert.equal(evaluateForwardFixed(winner.slice(0,89)).outcome,'inconclusive');
 assert.equal(evaluateForwardFixed(winner).outcome,'passed');
 const losing=winner.map(x=>({pnl:-x.pnl,trades:x.trades}));assert.equal(evaluateForwardFixed(losing).outcome,'failed');
 // 2.0 < mean / SE < 2.5: positive result does not pass the stricter fixed-rule threshold.
 const marginal=Array.from({length:100},(_,i)=>({pnl:i<61?10:-10,trades:1}));
 const a=evaluateForwardFixed(marginal);assert.ok(a.mean/a.se>2&&a.mean/a.se<2.5);assert.equal(a.outcome,'failed');
 // Early profits cannot be silently discarded when the final 30 days lose.
 const mixed=Array.from({length:100},(_,i)=>({pnl:i<70?30:-10,trades:1}));
 assert.equal(evaluateForwardFixed(mixed).outcome,'passed');assert.equal(evaluateForwardFixed(mixed.slice(70)).outcome,'inconclusive');
});
