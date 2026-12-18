import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ruleFor,chooseCandidate,candidateEconomics,defaultTickSettings,revision6Strategies,revision5Strategies} from './futures-rules.mjs';
import {futuresReplay,syntheticFutures} from './futures-replay.mjs';
import {campaignPlan,completeSession,reportRun,modelRevision} from './futures-campaign.mjs';
const context={tickValue:1.25,commission:1,slipTicks:1,remainingRisk:50};
const trend={kind:'trend',direction:1,efficiency:.6,volatilityRatio:1};
const signal=(side=1,stopTicks=12,targetTicks=24)=>({side,stopTicks,targetTicks});
function select(candidates,regime=trend,ctx=context){
 const diagnostics={};
 const result=chooseCandidate(candidates,regime,100,ctx,defaultTickSettings,k=>diagnostics[k]=(diagnostics[k]||0)+1);
 return {result,diagnostics};
}
test('candidate economics models exit slippage and both commissions, not an expected return',()=>{
 assert.deepEqual(candidateEconomics(signal(),context),{risk:18.25,reward:26.75,ratio:26.75/18.25,reason:null});
 assert.equal(candidateEconomics(signal(1,12,12),context).reason,'cost');
 assert.equal(candidateEconomics(signal(),{...context,remainingRisk:18}).reason,'budget');
 assert.equal(candidateEconomics(signal(),{...context,remainingRisk:18.25}).reason,null);
});
test('selection considers all signals, vetoes opposite/volatile/unclear and rejects conflicting qualified sides',()=>{
 let a=select([{id:'sma',signal:signal()},{id:'adaptive',signal:signal(1,24,48)},{id:'ema',signal:signal(-1)}]);
 assert.equal(a.result.route.strategy,'adaptive');assert.equal(a.diagnostics.candidate_sma_competing,1);assert.equal(a.diagnostics.candidate_ema_opposite,1);
 a=select([{id:'sma',signal:signal()},{id:'vwapBounce',signal:signal()},{id:'vwapBounceRelaxed',signal:signal(-1)}],{...trend,kind:'unclear'});
 assert.equal(a.result,null);assert.equal(a.diagnostics.candidate_sma_unclear,1);assert.equal(a.diagnostics.candidate_vwapBounce_conflict,1);assert.equal(a.diagnostics.candidate_vwapBounceRelaxed_conflict,1);
 a=select([{id:'sma',signal:signal()}],{kind:'volatility'});
 assert.equal(a.result,null);assert.equal(a.diagnostics.candidate_sma_volatility,1);
 a=select([{id:'vwapBounceRelaxed',signal:signal()},{id:'vwapBounce',signal:signal()}]);assert.equal(a.result.route.strategy,'vwapBounce');
 a=select([{id:'adaptive',signal:signal(1,32,64)},{id:'sma',signal:signal()}],trend,{...context,remainingRisk:20});
 assert.equal(a.result.route.strategy,'sma');assert.equal(a.diagnostics.candidate_adaptive_budget,1);
});
function sample(seed){
 let n=seed,close=28000;
 const rand=()=>((n=(Math.imul(n,1664525)+1013904223)>>>0)/2**32);
 return {...syntheticFutures(),bars:syntheticFutures().bars.map((b,i)=>{
  const open=close;close=open+(Math.floor(i/30)%2===0?1:-1)+Math.floor(rand()*11)-5;
  return {...b,open:open/4,close:close/4,high:(Math.max(open,close)+1+Math.floor(rand()*4))/4,low:(Math.min(open,close)-1-Math.floor(rand()*4))/4,volume:1+Math.floor(rand()*20)};
 })};
}
test('routed orders are exact underlying closed-bar signals, prefix invariant, and all diagnostic stages reconcile',()=>{
 let filled=0,structural=0;
 for(let seed=1;seed<=80;seed++){
  const input=sample(seed),bars=input.bars.map(b=>({...b,open:b.open*4,high:b.high*4,low:b.low*4,close:b.close*4})),rule=ruleFor('signalFirst',bars);
  for(let i=0;i<bars.length;i++){
   const s=rule(i,context);
   assert.deepEqual(s,ruleFor('signalFirst',bars.slice(0,i+1))(i,context));
   if(s){const {route,...order}=s;assert.deepEqual(order,ruleFor(route.strategy,bars)(i));}
  }
  const r=futuresReplay(input,{capital:1000,strategyId:'signalFirst'}),reserve=futuresReplay(input,{capital:1000,strategyId:'signalFirstReserve'});
  assert.deepEqual(r.trades,reserve.trades);
  assert.ok(r.trades.length<=3);
  let cash=1000;
  for(const t of r.trades){
   filled++;if(t.route.strategy==='crt')structural++;
   assert.ok(t.route.entryNetRatio>=1.25);
   assert.ok(t.route.entryRisk<=Math.min(cash,50+cash-1000)+1e-9);
   assert.equal(t.route.entryRisk,(t.stopTicks+1)*1.25+2);
   cash+=t.pnl;
  }
  const d=r.diagnostics;
  for(const {id} of revision5Strategies){
   const g=k=>d['candidate_'+id+'_'+k]||0;
   assert.equal(g('seen'),['warmup','volatility','unclear','opposite','structure','cost','budget','conflict','competing','selected'].reduce((n,k)=>n+g(k),0));
   assert.equal(g('selected'),['entryStructure','entryCost','entryBudget','entryGap','entryBusy','entryGate','entryEnd','entryTradeCap','entryMargin','filled'].reduce((n,k)=>n+g(k),0));
   assert.equal(g('filled'),r.trades.filter(t=>t.route.strategy===id).length);
  }
 }
 assert.ok(filled>0);assert.ok(structural>0);
});
test('revision 6 keeps its ten exact reports read-only and new reserve carries working balances',()=>{
 const r={...campaignPlan({product:'MES',count:5,endDate:'2026-12-14',capital:275},Date.parse('2026-12-17T23:00:00Z')),modelRevision,id:'test'};
 for(let i=0;i<5;i++){r.sessions[i].state='reserved';completeSession(r,i,sample(i+1),.001,0)}
 const current=reportRun(r),reserve=current.portfolios.find(x=>x.id==='signalFirstReserve');
 assert.equal(current.portfolios.length,18);
 assert.ok(reserve.overall.daily.every(d=>d.end===d.workingCapital+d.protectedReserve));
 assert.ok(reserve.overall.daily.every((d,i,a)=>!i||d.protectedReserve>=a[i-1].protectedReserve));
 assert.equal(reserve.validation.startingReserve,reserve.research.protectedReserve);
 const previous=structuredClone(r);previous.modelRevision='v76-model1-r6';for(const s of previous.sessions)s.results=s.results.filter(x=>revision6Strategies.some(y=>x.id===y.id));
 const legacy=reportRun(previous);assert.equal(legacy.editable,false);assert.deepEqual(legacy.portfolios,current.portfolios.slice(0,10));assert.equal(legacy.tickSettings.atrMin,12);
});
