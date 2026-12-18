import test from 'node:test';
import assert from 'node:assert/strict';
import {futuresReplay,compareFutures,limitStrategyId} from './futures-replay.mjs';
import {campaignPlan,completeSession,reportRun,modelRevision,evaluateLimitValidation,limitExperiment} from './futures-campaign.mjs';
const fixture=(entry,after={open:116,high:140,low:115,close:139},mirror=false)=>{
 const bars=Array.from({length:20},(_,i)=>({open:100+i,high:101+i,low:99+i,close:100+i,volume:100}));
 bars.push({open:112,high:117,low:109,close:116,volume:100}, {volume:100,...entry}, {volume:100,...after}, {open:139,high:140,low:138,close:139,volume:100});
 if(mirror)for(const b of bars){const {open,high,low,close}=b;Object.assign(b,{open:300-open,high:300-low,low:300-high,close:300-close})}
 return {source:'synthetic',product:'MES',bars:bars.map((b,i)=>({...b,time:new Date(Date.UTC(2026,1,1,17,i)).toISOString(),instrumentId:1,open:b.open/4,high:b.high/4,low:b.low/4,close:b.close/4}))};
};
const replay=(input,settings={})=>futuresReplay(input,{strategyId:limitStrategyId,capital:1000,maxTrades:1,...settings});
test('strict signal posts a limit one tick better, touch expires, through fills at limit without price improvement; target not credited until later bar',()=>{
 const miss=replay(fixture({open:116,high:117,low:115,close:116}));
 assert.equal(miss.trades.length,0);assert.equal(miss.diagnostics.limitExpiredUntouched,1);
 for(const mirror of [false,true]){
  const r=replay(fixture({open:116,high:140,low:114,close:116},undefined,mirror));
  assert.equal(r.trades.length,1);const t=r.trades[0];
  assert.equal(t.entryPrice,(mirror?185:115)/4);assert.equal(t.limitPrice,t.entryPrice);
  assert.equal(Date.parse(t.entryTime)-Date.parse(t.signalTime),60000);
  assert.equal(t.reason,'target');assert.ok(Date.parse(t.exitBar)>Date.parse(t.entryTime));
  assert.equal(t.pnl,24*1.25-4.5);assert.equal(t.entryPenalty,1.25);assert.equal(r.fees,2);
  assert.equal(r.netPnl,t.pnl);assert.equal(r.diagnostics.limitTargetDeferred,1);
 }
 const gap=replay(fixture({open:113,high:116,low:112,close:115}));
 assert.equal(gap.trades[0].entryPrice,115/4);
});
test('fill bar stop takes priority over target, gap through stop pessimistic, synthetic gap expires',()=>{
 for(const mirror of [false,true]){
  const r=replay(fixture({open:116,high:140,low:102,close:115},undefined,mirror));
  assert.equal(r.trades[0].pnl,-12*1.25-4.5);
  assert.equal(r.trades[0].reason,'stop first (ambiguous bar)');assert.equal(r.diagnostics.limitStopOnFill,1);
 }
 const gap=replay(fixture({open:100,high:110,low:99,close:109}));
 assert.equal(gap.trades[0].reason,'gap through stop');assert.equal(gap.trades[0].pnl,-15*1.25-4.5);
 const synthetic=fixture({open:116,high:116,low:116,close:116,volume:0,synthetic:true});
 const r=replay(synthetic);assert.equal(r.trades.length,0);assert.equal(r.diagnostics.limitExpiredGap,1);
 const blocked=replay(fixture({open:116,high:117,low:114,close:116}),{capital:250});assert.equal(blocked.trades.length,0);
});
test('only the next minute can fill, no signal-bar lookahead, existing single replay unchanged',()=>{
 const x=fixture({open:116,high:117,low:115,close:116},{open:116,high:139,low:114,close:139});
 const r=replay(x);assert.equal(r.trades.length,0);
 const signals=r.decisions.filter(d=>d.action==='signal after close');
 assert.ok(signals.length);assert.deepEqual(signals.slice(0,1),replay(fixture({open:116,high:140,low:114,close:116})).decisions.filter(d=>d.action==='signal after close').slice(0,1));
 assert.equal(compareFutures(x).portfolios.length,12);
});
test('registered scoring requires positive mean minus two daily SE and 20 trades, includes zero-trade sessions',()=>{
 const days=Array.from({length:30},(_,i)=>({pnl:i<20?10:0,trades:i<20?1:0}));
 assert.equal(evaluateLimitValidation(days).outcome,'passed');
 assert.equal(evaluateLimitValidation(days.slice(0,19)).outcome,'inconclusive');
 assert.equal(evaluateLimitValidation(Array.from({length:30},(_,i)=>({trades:1,pnl:i===0?1000:-1}))).outcome,'failed');
 assert.equal(evaluateLimitValidation(Array.from({length:30},()=>({trades:1,pnl:-1}))).outcome,'failed');
});
test('campaign adds only limit variant, legacy r8 readable, registered plan gates verdict and same-fills cost sensitivity',()=>{
 const plan={product:'MES',count:100,endDate:'2026-06-12',capital:1000,window:'midday'};
 const r={...campaignPlan(plan,Date.parse('2026-12-18T18:00:00Z')),modelRevision,id:'test'};
 let p=reportRun(r);assert.equal(p.limitExperiment.status,'pending');assert.equal(p.limitExperiment.planMatches,true);
 assert.equal(p.portfolios.length,19);assert.equal(p.dailyReset.length,16);
 for(let i=0;i<100;i++){
  r.sessions[i].state='reserved';
  completeSession(r,i,fixture({open:116,high:140,low:114,close:116}),0,0);
 }
 p=reportRun(r);const x=p.limitExperiment;
 assert.equal(x.status,'passed');assert.equal(x.assessment.trades,30);
 assert.equal(x.assessment.netPnl,30*25.5);
 assert.deepEqual(x.sensitivity.map(s=>s.netPnl),[765,705,645]);
 assert.equal(x.benchmarkPnl,0);assert.equal(x.orders,30);assert.equal(x.filled,30);
 const legacy=structuredClone(r);legacy.modelRevision='v76-model1-r8';
 for(const d of legacy.sessions){d.results=d.results.filter(p=>p.id!==limitStrategyId);d.shadow=d.shadow.filter(p=>p.id!==limitStrategyId)}
 const old=reportRun(legacy);assert.equal(old.editable,false);assert.equal(old.limitExperiment,undefined);assert.deepEqual(old.portfolios,p.portfolios.slice(0,18));assert.deepEqual(old.dailyReset,p.dailyReset.slice(0,15));
 assert.equal(reportRun({...r,window:'open'}).limitExperiment.status,'exploratory');
 assert.equal(limitExperiment.endDate,'2026-06-12');
});
