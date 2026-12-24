import test from 'node:test';
import assert from 'node:assert/strict';
import {grammar,normalizeHypothesis,hypothesisId,signalV2,bracketV2,nextStopV2,atr,stopTicksFor,tradingRisk,approvableRisk,families,stops} from './director-v2-rules.mjs';
import {evaluation,rank,drawdownReview,maxDrawdown,walkForward,permutation,directionReview,verdict,rng} from './director-v2-stats.mjs';
import {directorTick,directorCommand,deterministicProposals,parseProposals,proposalRequest,directorBlocksPurge,feasibleStops,execute,signalStream,replayStream,passiveTrades,benchmarkSession,scoreBenchmark,newBenchmark} from './futures-director-v2.mjs';
import {ledgerIndex,registerTrials,trialCount} from './research-ledger.mjs';
import {cacheControl,configureCache,storeCache,fingerprint} from './futures-cache.mjs';
import {syntheticFutures,futuresReplay} from './futures-replay.mjs';
import {futuresLab} from './futures.mjs';
import {Storage,fillCache,finishedHistory,campaign,syntheticSession,marketSession,markets,defaultRisk,approvedRisk} from './director-v2-synthetic.mjs';
const V77='futuresDiscovery:v1',V1='futuresDirector:v1',V2='futuresDirector:v2';
const h={family:'channelBreak',lookback:10,threshold:.1,stop:1,ratio:2,direction:'both',period:'all',regime:'any',volume:'any',exit:'bracket'};
const bar=(i,p=100)=>({time:new Date(Date.UTC(2026,0,5,14,30+i)).toISOString(),instrumentId:1,high:p+4,low:p-4,open:p,close:p,volume:100});
const fixture=async(mes=100,mnq=0)=>{const s=new Storage();await fillCache(s,'MES',0,mes,markets.random,1);if(mnq)await fillCache(s,'MNQ',0,mnq,markets.random,2);await finishedHistory(s);return s};
const command=(s,action,id,extra={})=>directorCommand(s,{action:'futuresDirectorV2'+action,id,confirm:true,directorVersion:2,maxCents:0,markets:['MES'],maxTradeRisk:defaultRisk,...extra});
const until=async(s,done,env={})=>{let r=await directorCommand(s,{action:'futuresDirectorV2Status'});for(let i=0;i<2000&&!done(r.job);i++)r=await directorTick(s,env);assert.ok(done(r.job));return r};
const phase=(j,p='MES')=>j.products.find(x=>x.product===p).phase;
const withFetch=async(fake,run)=>{const f=globalThis.fetch;globalThis.fetch=fake;try{await run()}finally{globalThis.fetch=f}};
const aiReply=(body,usage={input_tokens:5000,output_tokens:600})=>new Response(JSON.stringify({status:'completed',model:'gpt-6-luna',usage,output:[{content:[{type:'output_text',text:JSON.stringify(body)}]}]}));

test('strict bounded grammar rejects arbitrary code and risk changes',()=>{
 assert.deepEqual(normalizeHypothesis(h),h);
 for(const x of [{...h,code:'eval'},{...h,stop:100},{...h,exit:'unlimited'},{...h,maxDailyLoss:500},{...h,stop:'1'}])assert.throws(()=>normalizeHypothesis(x));
});
test('each market has its own frozen ceiling and nothing outside the approved list is accepted',()=>{
 assert.deepEqual(tradingRisk,{contracts:1,capital:500,maxTradeRisk:{MES:43.25,MNQ:18.5},maxDailyLoss:50,maxTrades:3});assert.deepEqual(approvableRisk,{MES:[43.25],MNQ:[18.5,43.25]});
 for(const o of [tradingRisk,tradingRisk.maxTradeRisk,approvableRisk,approvableRisk.MES,approvableRisk.MNQ])assert.ok(Object.isFrozen(o));
 assert.equal((32+1)*1.25+2,tradingRisk.maxTradeRisk.MES);assert.equal((32+1)*.5+2,tradingRisk.maxTradeRisk.MNQ);
 for(const [product,tick] of [['MES',1.25],['MNQ',.5]])for(const cap of approvableRisk[product])for(let a=1;a<200;a+=.5)for(const m of stops){const s=stopTicksFor(a,m,product,cap);if(s!==null){assert.ok((s+1)*tick+2<=cap);assert.ok(s>=a*m-1e-6,'stop squeezed to fit')}}
 for(const [p,c] of [['MES',18.5],['MES',50],['MNQ',50],['MNQ',undefined],['MYM',18.5]])assert.throws(()=>stopTicksFor(10,1,p,c),/Unapproved/);
 const input=syntheticSession(rng(1),'MNQ',Date.UTC(2026,0,5,14,30));for(const ceiling of [50,null])assert.throws(()=>execute(input,h,{ceiling}),/Unapproved/);
});
test('no executed trade ever plans to lose more than its own market ceiling',()=>{
 const r=rng(9),pick=a=>a[Math.floor(r()*a.length)];let n=0;
 for(let k=0;k<1500;k++){const product=pick(['MES','MNQ']),ceiling=pick(approvableRisk[product]),x=Object.fromEntries(Object.entries(grammar).map(([q,v])=>[q,pick(v)]));for(const t of execute(syntheticSession(r,product,Date.UTC(2026,0,5,14,30),markets.profitable),x,{ceiling}).tradeAudit){n++;assert.ok((t.stopTicks+1)*(product==='MES'?1.25:.5)+2<=ceiling)}}
 assert.ok(n>200);
});
test('volatility scaling makes MNQ tradable; the old 32-tick ceiling did not',()=>{
 const usable=(product,cap)=>{let n=0,old=0,all=0;for(let s=0;s<20;s++){const bars=syntheticSession(rng(s),product,Date.UTC(2026,0,5,14,30)).bars.map(b=>({...b,high:b.high*4,low:b.low*4,close:b.close*4}));for(let i=14;i<119;i++){const a=atr(bars,i);all++;if(stopTicksFor(a,stops[0],product,cap)!==null)n++;if(Math.ceil(a*1.5)<=32)old++}}return [n/all,old/all]};
 const [mnq,old]=usable('MNQ',43.25);assert.ok(mnq>.9);assert.equal(old,0);assert.ok(usable('MES',43.25)[0]>.9);assert.equal(usable('MNQ',18.5)[0],0);
});
test('signals and ATR only see closed current and previous observed bars',()=>{
 const bars=Array.from({length:40},(_,i)=>bar(i));bars[20]={...bars[20],high:112,close:110,volume:200};
 assert.equal(signalV2(bars,20,h),1);const future=structuredClone(bars);future[21].close=1000;future[21].high=2000;
 assert.equal(signalV2(future,20,h),1);assert.equal(atr(future,20),atr(bars,20));assert.deepEqual(bracketV2(future,20,h,{product:'MES',ceiling:43.25}),bracketV2(bars,20,h,{product:'MES',ceiling:43.25}));
 assert.equal(signalV2(bars,20,{...h,volume:'surge'}),1);bars[20].volume=100;assert.equal(signalV2(bars,20,{...h,volume:'surge'}),0);
 assert.equal(bracketV2(bars.map(b=>({...b,low:50,high:150})),20,h,{product:'MES',ceiling:43.25}),null);
 bars[15].synthetic=true;assert.equal(atr(bars,20),null);
});
test('no lookahead: replacing the future never changes a decision or completed trade',()=>{
 const r=rng(5),pick=a=>a[Math.floor(r()*a.length)];let trades=0;
 for(let n=0;n<600;n++){
  const product=pick(['MES','MNQ']),input=syntheticSession(r,product,Date.UTC(2026,0,5,14,30),markets.profitable),x=Object.fromEntries(Object.entries(grammar).map(([k,v])=>[k,pick(v)])),k=20+Math.floor(r()*95);
  const run=i=>futuresReplay(i,{capital:500,strategyId:'directorV2',fast:1,slow:2,tickSettings:{fixedStop:20,fixedTarget:40,maxDailyLoss:50,maxTrades:3},research:{direction:x.direction,period:x.period,range:30,hypothesis:x,maxTradeRisk:43.25}});
  const other=syntheticSession(r,product,Date.UTC(2026,0,5,14,30)),shift=input.bars[k].close-other.bars[k].close,changed={...input,bars:input.bars.map((b,i)=>i<=k?b:{...other.bars[i],open:other.bars[i].open+shift,high:other.bars[i].high+shift,low:other.bars[i].low+shift,close:other.bars[i].close+shift})};
  const at=input.bars[k].time,seen=q=>[q.trades.filter(t=>t.exitBar<=at),q.decisions.filter(d=>d.time<=at),q.equity.filter(e=>e.time<=at)],a=run(input);trades+=a.trades.length;
  assert.deepEqual(seen(a),seen(run(changed)));
 }
 assert.ok(trades>100);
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
test('time exit executes at next open, not a future intrabar price',()=>{
 const bars=Array.from({length:120},(_,i)=>({...bar(i,7000),high:7000,low:7000}));
 bars[15]={...bars[15],close:7001,high:7001};
 for(let i=16;i<120;i++)bars[i]={...bars[i],open:7001,close:7001,low:7001,high:7001};
 bars[36]={...bars[36],open:7002,close:7002,low:6990,high:7015};
 const t=execute({product:'MES',source:'synthetic',bars},{...h,exit:'time'}).tradeAudit[0];
 assert.equal(t.entryTime,bars[16].time);assert.equal(t.exitBar,bars[36].time);assert.equal(t.reason,'time exit');assert.equal(t.exitPrice,7001.75);
});
test('supplied benchmark signals reject malformed input and never bypass the trading window',()=>{
 const input=syntheticFutures(),run=(schedule,x=h)=>futuresReplay(input,{capital:500,strategyId:'directorV2',fast:1,slow:2,tickSettings:{fixedStop:20,fixedTarget:40,maxDailyLoss:50,maxTrades:3},research:{direction:x.direction,period:x.period,range:30,hypothesis:x,maxTradeRisk:43.25,schedule}});
 const r=run([{i:30,side:-1}]);assert.equal(r.trades.length,1);assert.equal(r.trades[0].entryTime,input.bars[31].time);assert.equal(r.trades[0].side,'short');assert.equal(run([]).trades.length,0);
 for(const bad of [[{i:30,side:2}],[{i:40,side:1},{i:30,side:1}],[{i:-1,side:1}],'x'])assert.throws(()=>run(bad));
 assert.throws(()=>futuresReplay(input,{strategyId:'director',fast:1,slow:2,tickSettings:{fixedStop:24,fixedTarget:48,maxDailyLoss:50,maxTrades:3},research:{direction:'both',period:'all',range:30,schedule:[],hypothesis:{family:'openingBreak',lookback:10,threshold:2,stop:24,ratio:2,direction:'both',period:'all'}}}));
 // A signal that arrives while a trade is open is lost, not carried forward.
 const two=run([{i:30,side:-1},{i:31,side:-1}]);assert.equal(two.trades.length,1);
 assert.equal(run([{i:72,side:1}],{...h,period:'early'}).trades.length,0);assert.equal(run([{i:40,side:1}],{...h,period:'late'}).trades.length,0);assert.equal(run([{i:40,side:1}],{...h,direction:'short'}).trades.length,0);
});
test('every benchmark trade enters inside the candidate window, for every family and period',()=>{
 const inputs=Array.from({length:12},(_,i)=>marketSession('profitable','MES',40,i,12));let n=0;
 for(const family of families)for(const period of ['early','late']){
  const x={...h,family,period},streams=inputs.map(i=>signalStream(i,x));
  for(const [k,input] of inputs.entries())for(let m=0;m<12;m++)for(const t of replayStream(input,x,streams[(k+m)%12],43.25).trades){n++;const minute=(Date.parse(t.entryTime)-Date.parse(input.bars[0].time))/60000;assert.ok(period==='early'?minute<=60:minute>60,family+' '+minute)}
 }
 assert.ok(n>300);
});
test('replaying a rule through its own signal list reproduces it exactly',()=>{
 const r=rng(3),pick=a=>a[Math.floor(r()*a.length)];let n=0;
 for(let k=0;k<1200;k++){const p=pick(['MES','MNQ']),x=Object.fromEntries(Object.entries(grammar).map(([q,v])=>[q,pick(v)])),input=syntheticSession(r,p,Date.UTC(2026,0,5,14,30),markets.profitable),a=execute(input,x,{ceiling:43.25}),b=replayStream(input,x,signalStream(input,x),43.25);n+=a.trades;assert.equal(b.netPnl,a.pnl);assert.equal(b.trades.length,a.trades)}
 assert.ok(n>150);
});
test('each path deals out every signal day once, so opportunities match without looking at outcomes',()=>{
 for(let m=0;m<50;m++)assert.deepEqual([...permutation(49,m)].sort((a,b)=>a-b),Array.from({length:49},(_,i)=>i));
 const input=marketSession('profitable','MES',1,0,1),x={...h,period:'early'},before=signalStream(input,x),after=structuredClone(input);
 // Later prices decide wins and losses, but cannot change earlier signals.
 for(let i=50;i<120;i++)for(const k of ['open','high','low','close'])after.bars[i][k]+=20;assert.deepEqual(signalStream(after,x).filter(v=>Math.abs(v)<50),before.filter(v=>Math.abs(v)<50));
});
const stat=(id,pnls)=>{const s={sessions:0,trades:0,gains:0,losses:0,pnl:0,squares:0};for(const p of pnls){s.sessions++;if(p){s.trades++;s.pnl+=p;s.squares+=p*p;if(p>0)s.gains+=p;else s.losses-=p}}return {id,stats:s}};
const scored=(name,x,seed,n=49)=>{const inputs=Array.from({length:n},(_,i)=>marketSession(name,'MES',seed,i,n)),b=newBenchmark();b.streams=inputs.map(i=>signalStream(i,x));for(const i of inputs)benchmarkSession(b,i,x,43.25,'s'+seed);scoreBenchmark(b);return b};
test('direction review removes what simply being long or short would have earned',()=>{
 const r=rng(1),day=(long,skill)=>{const drift=10+20*(r()-.5);return {pnl:long*(drift+skill+30*(r()-.5)),long,short:0,passive:{long:drift,short:-drift-4}}},days=skill=>Array.from({length:200},()=>day(Math.floor(r()*4),skill));
 const none=directionReview(days(0)),some=directionReview(days(12));assert.ok(Math.abs(none.t)<2);assert.ok(none.market>1500);assert.ok(some.t>4);
 assert.equal(directionReview([{pnl:0,long:0,short:0,passive:{long:null,short:null}}]).t,null);
});
test('passive trades stay inside the window and share the candidate stop, exits and costs',()=>{
 const up=marketSession({strength:0,trend:.3},'MES',3,0,1);for(const period of ['all','early','late']){const p=passiveTrades(up,{...h,period},43.25);assert.ok(p.long>p.short,period)}
 assert.deepEqual(passiveTrades({...up,product:'MNQ',bars:up.bars.map(b=>({...b,high:b.high+40,low:b.low-40}))},h,18.5),{long:null,short:null});
});
test('benchmarks credit a planted edge and not a rising market',()=>{
 const x={...h,lookback:30,stop:1.5,exit:'trail'},real=scored('profitable',x,1);assert.ok(real.p<=.05&&real.direction.t>=2);
 const rising=scored('drift',{...x,direction:'long'},1);assert.ok(rising.direction.market>500);assert.ok(rising.p>.05&&rising.direction.t<2);assert.deepEqual([rising.streams,rising.days],[[],[]]);
});
test('zero-trade and under-traded hypotheses can never outrank ones that traded',()=>{
 const loser=stat('loser',Array.from({length:72},(_,i)=>i%3?-30:50)),idle=stat('idle',Array(72).fill(0)),lucky=stat('lucky',[90,80,...Array(70).fill(0)]);
 const r=rank([idle,lucky,loser]);assert.deepEqual(r.map(x=>[x.id,x.rankable]),[['loser',true],['lucky',false],['idle',false]]);
});
test('historical drawdown scales with sample length and is separate from account capacity',()=>{
 const r=rng(3),days=n=>Array.from({length:n},()=>r()<.5?56.75:-33.25);
 for(const n of [72,300,500]){const x=drawdownReview(days(n),1);assert.equal(x.clustered,false);assert.ok(x.limit>0)}
 const long=drawdownReview(days(500),1);assert.ok(long.observed>150);assert.equal(long.clustered,false);assert.equal(long.capital.fits,false);
 assert.equal(drawdownReview([...Array(40).fill(-33.25),...Array(60).fill(56.75)],1).clustered,true);assert.equal(maxDrawdown([10,-5,-5,20]),10);
});
test('walk-forward picks from earlier sessions only and stays flat without a leader',()=>{
 const n=72,mk=(id,f)=>({id,daily:Array.from({length:n},(_,i)=>f(i)),dailyTrades:Array(n).fill(1)});
 const early=mk('early',i=>i<36?(i%4?20:-20):-10),late=mk('late',i=>i<36?-10+i%2:30+i%2),w=walkForward([early,late],36);
 assert.deepEqual(w.folds.map(f=>f.trainedOn),[36,48,60]);assert.equal(w.folds[0].id,'early');assert.equal(w.folds[0].pnl,-120);assert.equal(w.folds[2].id,'late');
 const flat=walkForward([mk('bad',i=>-10+i%2)],36);assert.ok(flat.folds.every(f=>f.id===null&&f.pnl===0));
 const changed=structuredClone([early,late]);changed[1].daily.fill(500,48);assert.equal(walkForward(changed,36).folds[0].id,'early');
});
test('verdict separates a loss from thin evidence',()=>{
 const build=a=>({...stat('x',a).stats,overshoots:0}),good=Array.from({length:49},(_,i)=>i%5<3?56:-33),weak=Array.from({length:49},(_,i)=>i%5<2?56+i%2:-33),args=(a,paths)=>({training:{trades:70},oos:build(a),oosStress:build(a.map(x=>x-2)),validation:build(a.slice(0,24)),holdout:build(a.slice(24)),series:a,paths,direction:{t:3},seed:1});
 assert.equal(verdict(args(good,Array(200).fill(-100))).outcome,'historical-candidate');for(const x of [{direction:{t:1.9}},{direction:{t:null}},{validation:build(good.slice(0,19))},{holdout:build(good.slice(30))}])assert.equal(verdict({...args(good,Array(200).fill(-100)),...x}).outcome,'inconclusive');assert.equal(verdict(args(good,Array(200).fill(5000))).outcome,'inconclusive');
 const thin=verdict(args(weak,Array(200).fill(-900)));assert.equal(thin.outcome,'inconclusive');assert.ok(thin.sessionsNeeded>49);assert.equal(verdict(args(good.map(x=>-x),[0])).outcome,'holdout-rejected');
});
test('first round covers every family; later rounds refine ranked traders, never idle entries',()=>{
 const cal={bars:100,atr:1600,usable:{.75:100,1:95,1.5:70,2:10,3:0}};assert.deepEqual(feasibleStops(cal),[.75,1,1.5]);
 const first=deterministicProposals([],0,cal);assert.equal(first.length,12);assert.deepEqual(new Set(first.slice(0,8).map(x=>x.family)),new Set(families));assert.ok(first.every(x=>x.stop===1.5));
 const entry=(x,pnls)=>({id:hypothesisId(x),h:x,disc:{...stat('',pnls).stats,split:{long:100,short:-50,early:10,late:20}}});
 const idle=entry({...first[0]},Array(36).fill(0)),trader=entry({...first[1]},Array.from({length:36},(_,i)=>i%2?30:-31)),next=deterministicProposals([idle,trader],1,cal);
 assert.equal(next[0].family,first[1].family);assert.equal(next[0].direction,'long');assert.equal(new Set(next.map(hypothesisId)).size,12);assert.ok(next.filter(x=>x.family===first[1].family).length>=10);
 for(const round of [1,2])assert.equal(deterministicProposals([idle],round,cal).length,12);
});
test('malformed, oversized and executable proposals reject',()=>{
 const wrap=(b,status='completed')=>({status,output:[{content:[{type:'output_text',text:JSON.stringify(b)}]}]}),analysis='x'.repeat(1200);
 assert.equal(parseProposals(wrap({analysis,hypotheses:[h]})).analysis,analysis);assert.throws(()=>parseProposals(wrap({analysis,hypotheses:[h]},'incomplete')));
 assert.throws(()=>parseProposals(wrap({analysis,hypotheses:[{...h,code:'x'}]})));assert.throws(()=>parseProposals(wrap({analysis,hypotheses:Array(7).fill(h)})));assert.equal(parseProposals(wrap({analysis,hypotheses:Array(6).fill(h)})).hypotheses.length,4);
});
test('preflight shows eligibility before Start; ineligible or stale starts register nothing',async()=>{
 const s=await fixture(100,30);let r=await directorCommand(s,{action:'futuresDirectorV2Status'});
 assert.deepEqual(r.preflight.markets.map(m=>[m.product,m.eligible,m.training]),[['MES',true,60],['MNQ',false,18]]);assert.match(r.preflight.markets[1].reason,/Needs 50 complete training windows/);
 for(const m of [undefined,[],['MES','MNQ'],['MNQ']])await assert.rejects(command(s,'Start',null,{markets:m}),/eligibility changed/);
 for(const maxTradeRisk of [undefined,{MES:43.25},{MES:50,MNQ:18.5},{MES:43.25,MNQ:30},{...defaultRisk,MYM:1}])await assert.rejects(command(s,'Start',null,{maxTradeRisk}),/risk ceiling/);
 const thin=await fixture(30);await assert.rejects(command(thin,'Start'),/No market has enough/);
 for(const x of [s,thin]){assert.equal(await x.get(V2),undefined);assert.equal(await x.get('researchLedger:v1'),undefined)}
});
test('a market turned away for too little data uses the topped-up cache; searched markets keep their split',async()=>{
 const s=await fixture(100,40),old=await s.get(V1);await fillCache(s,'MNQ',40,150,markets.random,2);await fillCache(s,'MES',100,130,markets.random,1);
 const [mes,mnq]=(await directorCommand(s,{action:'futuresDirectorV2Status'})).preflight.markets;
 assert.equal(mes.source,'V77.1');assert.equal(mes.training,60);assert.equal(mnq.source,'current cache');assert.equal(mnq.training,90);assert.ok(mnq.canEvaluate);
 assert.deepEqual(mnq.tradableShare[18.5],0);assert.ok(mnq.tradableShare[43.25]>.9);
 // Default MNQ ceiling: MNQ sits out, spends nothing and tests nothing.
 await assert.rejects(command(s,'Start',null,{markets:['MES','MNQ']}),/eligibility changed/);const t=new Storage();t.map=structuredClone(s.map);
 let r=await command(t,'Start');assert.equal(phase(r.job,'MNQ'),'volatility-ineligible');assert.equal(r.job.products[1].hypotheses,0);assert.equal(r.job.products[1].maxTradeRisk,18.5);
 // Approval applies to this campaign, is stored, and leaves MES alone.
 r=await command(s,'Start',null,{markets:['MES','MNQ'],maxTradeRisk:approvedRisk});assert.deepEqual(r.job.products.map(p=>p.maxTradeRisk),[43.25,43.25]);assert.equal(phase(r.job,'MNQ'),'calibrating');assert.deepEqual(r.tradingRisk.maxTradeRisk,defaultRisk);assert.deepEqual(await s.get(V1),old);
});
test('explicit start only: no autostart, no network at $0, V77 and V77.1 untouched, ledger permanent',async()=>{
 const s=await fixture(),before=structuredClone([...s.map].filter(([k])=>k.startsWith(V77)||k.startsWith(V1)));
 await withFetch(async()=>{throw Error('unexpected network')},async()=>{
  assert.equal(await directorTick(s,{V771_DIRECTOR_AUTOSTART:'YES',OPENAI_API_KEY:'x'}),null);
  await assert.rejects(command(s,'Start',null,{maxCents:101}));const old=await s.get(V1);await s.put(V1,{...old,status:'running'});await assert.rejects(command(s,'Start'),/V77\.1/);await s.put(V1,old);
  let r=await command(s,'Start');const id=r.job.id;await assert.rejects(command(s,'Start'),/no reset or renewed budget/);
  await command(s,'Pause',id);assert.ok(await directorBlocksPurge(s));await command(s,'Resume',id);
  r=await until(s,j=>j.status!=='running',{OPENAI_API_KEY:'x'});assert.equal(r.job.status,'completed');assert.equal(phase(r.job,'MNQ'),'insufficient-cache');
  const p=r.job.products[0];assert.equal(p.hypotheses,36);assert.equal(p.trials,146+36);assert.equal(r.job.ai.attempts.length,0);assert.equal(p.journal.flatMap(x=>x.summary).length,36);assert.equal(p.baselines.length,2);
  assert.deepEqual([...s.map].filter(([k])=>k.startsWith(V77)||k.startsWith(V1)),before);assert.ok(!await directorBlocksPurge(s));
  const index=await ledgerIndex(s);assert.equal(trialCount(index,'MES'),182);for(const c of index.chunks)assert.ok((await s.get('researchLedger:v1:'+c.key)).rows.every(x=>x.outcome));
  await configureCache(s,await cacheControl(s),false);assert.equal(trialCount(await ledgerIndex(s),'MES'),182);
 });
});
test('ledger is append-only and carries earlier campaigns forward exactly once',async()=>{
 const s=await fixture(),d=await s.get(V77),v=await s.get(V1),ids=Object.keys(d.jobs.MES.training);
 for(const id of ids.slice(0,100))d.jobs.MES.training[id]={...d.jobs.MES.training[id],sessions:60,trades:30,pnl:-5};
 v.jobs.MES.entries=[{id:'legacy',stats:{sessions:60,trades:40,pnl:9,squares:900}}];await s.put(V77,d);await s.put(V1,v);
 const r=await command(s,'Start');assert.equal(r.job.products[0].trials,147);assert.deepEqual(r.job.products[0].memory.tested,['legacy']);
 const index=await ledgerIndex(s),base={key:'k',campaign:'c',version:'x',product:'MES',from:'a',to:'b'};registerTrials(index,{...base,rows:[{id:'1'}]});
 assert.deepEqual(registerTrials(index,{...base,rows:[{id:'1'}]}),{});assert.equal(trialCount(index,'MES'),148);assert.throws(()=>registerTrials(index,{...base,rows:[{id:'1'},{id:'2'}]}),/append-only/);assert.throws(()=>registerTrials(index,{...base,key:'k2',rows:[{id:'1'},{id:'1'}]}));
});
test('temporary errors retry, then stall and resume with the same work, budget and trials',async()=>{
 const s=await fixture();await command(s,'Start');await until(s,j=>phase(j)==='training'&&j.products[0].next===5);
 const get=s.get.bind(s),clean=await get(V2);let down=true;s.get=async k=>{if(down&&k.startsWith('futuresBars'))throw Error('storage reset');return get(k)};
 let now=1e12,r=await directorTick(s,{},now);assert.equal(r.job.status,'running');assert.equal(r.job.retry.count,1);assert.match(r.job.message,/retrying \(1\/5\)/);
 await directorTick(s,{},now+1000);assert.equal((await get(V2)).retry.count,1);
 for(let i=0;i<6;i++){now+=3600000;r=await directorTick(s,{},now)}
 assert.equal(r.job.status,'stalled');assert.ok(await directorBlocksPurge(s));let j=await get(V2);assert.deepEqual(j.jobs,clean.jobs);assert.deepEqual(j.ai,clean.ai);
 await assert.rejects(command(s,'Start'));down=false;r=await command(s,'Resume',j.id);assert.equal(r.job.status,'running');await directorTick(s);assert.equal((await get(V2)).jobs.MES.next,6);
 // A single blip clears itself without the operator.
 down=true;await directorTick(s,{},now);down=false;r=await directorTick(s,{},now+3600000);assert.equal(r.job.retry,null);assert.equal(r.job.products[0].next,7);
});
test('interrupting a campaign anywhere gives exactly the uninterrupted result',async()=>{
 const build=async()=>{const s=new Storage();await fillCache(s,'MES',0,100,markets.profitable,1);await finishedHistory(s);return s};
 const a=await campaign(await build(),{risk:defaultRisk}),s=await build(),put=s.put.bind(s);let n=0,r=await command(s,'Start');
 s.put=async(k,v)=>{if(++n%9===0)throw Error('write lost');return put(k,v)};
 for(let i=0,now=1e12;i<3000&&r.job?.status!=='completed';i++,now+=3600000)try{r=await directorTick(s,{},now)}catch{}
 assert.ok(n>200);const drop=(k,v)=>['at','created','campaign'].includes(k)?undefined:v;
 assert.deepEqual(JSON.parse(JSON.stringify(r.job.products,drop)),JSON.parse(JSON.stringify(a.job.products,drop)));
});
test('incomplete windows are excluded everywhere without shifting session alignment',async()=>{
 const full=new Storage();await fillCache(full,'MES',0,121,markets.profitable,1);
 const rows=[...full.map].filter(([k])=>k.startsWith('futuresBars')).map(([,v])=>v),s=new Storage(),c=await cacheControl(s);await configureCache(s,c,true);
 for(const [i,row] of rows.entries()){const input=[10,60,110].includes(i)?{...row.input,missingEdges:1}:row.input;await storeCache(s,c,row.spec,input,await fingerprint(input))}
 await finishedHistory(s);const r=await campaign(s),p=r.job.products[0],e=(await s.get(V2)).jobs.MES.entries[0];
 assert.equal(p.excluded,3);assert.equal(e.daily.length,70);assert.equal(p.discoverySessions,35);assert.equal(p.phase,'historical-candidate');assert.equal(p.validation.sessions+p.holdout.sessions,48);
 assert.equal((await s.get(V2+':'+r.job.id+':MES:0:10')).excluded,true);
});
test('missing bars can never shrink validation or holdout below 20 complete sessions',async()=>{
 const full=new Storage();await fillCache(full,'MES',0,121,markets.profitable,1);const rows=[...full.map].filter(([k])=>k.startsWith('futuresBars')).map(([,v])=>v);
 for(const [first,last,want] of [[72,76,false],[96,101,false],[72,75,true]]){ // validation 24 -> 19, holdout 25 -> 19, validation 24 -> 20
  const s=new Storage(),c=await cacheControl(s);await configureCache(s,c,true);
  for(const [i,row] of rows.entries()){const input=i>=first&&i<=last?{...row.input,missingEdges:1}:row.input;await storeCache(s,c,row.spec,input,await fingerprint(input))}
  await finishedHistory(s);const m=(await directorCommand(s,{action:'futuresDirectorV2Status'})).preflight.markets[0];assert.equal(m.canEvaluate,want);assert.equal(m.unusable,last-first+1);if(!want)assert.match(m.reason,/20 complete windows/);
  const r=await campaign(s),p=r.job.products[0];assert.equal(p.phase,want?'historical-candidate':'training-candidate-only');
  if(!want){assert.equal(p.validation.sessions+p.holdout.sessions,0);assert.equal(r.ledger[0].evaluations.length,0)}
 }
});
test('preflight never measures volatility on validation or holdout prices',async()=>{
 // Poison later prices: an indicator touching them would throw on null.
 const s=await fixture(100),keys=[...s.map.keys()].filter(k=>k.startsWith('futuresBars')),get=s.get.bind(s),touched=[];
 s.get=async k=>{const v=await get(k),i=keys.indexOf(k);if(i>=0)for(const b of v.input.bars)for(const f of ['high','low','close','open']){const x=b[f];Object.defineProperty(b,f,{enumerable:true,get(){if(!hashing)touched.push(i);return x}})}return v};
 let hashing=false;const stringify=JSON.stringify;JSON.stringify=(...a)=>{hashing=true;try{return stringify(...a)}finally{hashing=false}};
 try{const m=(await directorCommand(s,{action:'futuresDirectorV2Status'})).preflight.markets[0];assert.deepEqual([m.training,m.validation,m.holdout],[60,20,20]);assert.ok(m.tradableShare[43.25]>.9)}finally{JSON.stringify=stringify}
 assert.deepEqual(new Set(touched),new Set(Array.from({length:30},(_,i)=>i)));
});
test('changed data blocks the campaign instead of being replaced, and resume rechecks it',async()=>{
 const s=await fixture();await command(s,'Start');await until(s,j=>phase(j)==='training');
 const manifest=[...s.map.keys()].find(k=>k.endsWith('MES:manifest')),saved=await s.get(manifest),bad=structuredClone(saved);bad[0].dataId='wrong';await s.put(manifest,bad);
 let r=await directorTick(s);assert.equal(r.job.status,'blocked');assert.match(r.job.message,/window changed/);const id=r.job.id;
 await command(s,'Resume',id);r=await directorTick(s);assert.equal(r.job.status,'blocked');await s.put(manifest,saved);await command(s,'Resume',id);r=await directorTick(s);assert.equal(r.job.status,'running');assert.equal(r.job.products[0].next,1);
 const t=await fixture(),v=await t.get(V1);await t.put(V1+':'+v.id+':MES:0:0',{date:'2026-04-02',dataId:'other'});await command(t,'Start');r=await directorTick(t);assert.equal(r.job.status,'blocked');assert.match(r.job.message,/V77\.1 training snapshot identity/);
 assert.equal((await command(t,'Cancel',r.job.id)).job.status,'cancelled');assert.ok(!await directorBlocksPurge(t));
});
test('allowance is reserved before each request; uncertain cost blocks all further calls',async()=>{
 for(const fail of [async()=>{throw Error('mock provider timeout')},async()=>new Response('x',{status:500}),async()=>aiReply({analysis:'a',hypotheses:[]},null),async()=>aiReply({analysis:'a',hypotheses:[]},{input_tokens:900000,output_tokens:10})]){
  const s=await fixture();let calls=0;await command(s,'Start',null,{maxCents:100});
  await withFetch(async(url,opts)=>{calls++;assert.equal(url,'https://api.openai.com/v1/responses');const saved=await s.get(V2);assert.equal(saved.ai.reservedCents,15);assert.equal(saved.ai.attempts[0].status,'reserved');const req=JSON.parse(opts.body);assert.equal(req.store,false);assert.equal(req.tools,undefined);assert.ok(!opts.body.includes('instrumentId'));return fail()},async()=>{
   const r=await until(s,j=>j.products[0].round===3&&phase(j)==='training',{OPENAI_API_KEY:'test'});assert.equal(calls,1);assert.equal(r.job.ai.blocked,true);assert.equal(r.job.ai.reservedCents,15);assert.equal(r.job.products[0].hypotheses,36);
  });
 }
});
test('a request interrupted before its cost is saved blocks every later request',async()=>{
 for(const where of ['during the call','while saving the reply']){
  const s=await fixture();let calls=0,now=1e12;await command(s,'Start',null,{maxCents:100});await until(s,j=>phase(j)==='planning');const put=s.put.bind(s);
  await withFetch(async()=>{calls++;if(where==='during the call')throw Object.assign(Error('evicted'),{});s.put=async()=>{s.put=put;throw Error('evicted')};return aiReply({analysis:'a',hypotheses:[]})},async()=>{
   if(where==='during the call'){s.put=async(k,v)=>{await put(k,v);if(calls===0&&v?.ai?.attempts.length)s.put=async()=>{throw Error('evicted')}};await assert.rejects(directorTick(s,{OPENAI_API_KEY:'t'},now));s.put=put}
   else await directorTick(s,{OPENAI_API_KEY:'t'},now);
   let j=await s.get(V2);assert.equal(j.ai.blocked,true);assert.equal(j.ai.attempts[0].status,'reserved');assert.equal(j.ai.reservedCents,15);
   let r;for(let i=0;i<400;i++){r=await directorTick(s,{OPENAI_API_KEY:'t'},now+=3600000);if(r.job.status!=='running')break}
   assert.equal(r.job.status,'completed');assert.equal(calls,1);assert.equal(r.job.ai.reservedCents,15);assert.equal(r.job.products[0].hypotheses,36);
  });
 }
});
test('one unusable but fully priced reply costs that round only; total stays inside the allowance',async()=>{
 const s=await fixture();let calls=0;await command(s,'Start',null,{maxCents:45});
 await withFetch(async()=>++calls===1?new Response(JSON.stringify({status:'incomplete',model:'gpt-6-luna',usage:{input_tokens:5000,output_tokens:1600},output:[]})):aiReply({analysis:'try',hypotheses:[{...h,lookback:15,ratio:2.5,exit:'time'},{...h,stop:3}]}),async()=>{
  const r=await until(s,j=>j.status!=='running',{OPENAI_API_KEY:'test'});assert.equal(calls,3);assert.equal(r.job.ai.blocked,false);assert.equal(r.job.ai.reservedCents,45);assert.ok(r.job.ai.estimatedCost>0&&r.job.ai.estimatedCost<.01);
  const j=r.job.products[0].journal;assert.match(j[0].analysis,/fallback/);assert.equal(j[1].source,'OpenAI gpt-6-luna');assert.equal(j[1].infeasible.length,1);assert.equal(r.job.products[0].hypotheses,36);
 });
 const low=await fixture();await command(low,'Start',null,{maxCents:14});await withFetch(async()=>{throw Error('no')},async()=>{const r=await until(low,j=>phase(j)==='training',{OPENAI_API_KEY:'test'});assert.equal(r.job.ai.attempts.length,0)});
});
test('model sees discovery-block figures only, with every family and unit defined',async()=>{
 const s=await fixture();await command(s,'Start');await until(s,j=>j.products[0].round===2&&phase(j)==='planning');
 const p=(await s.get(V2)).jobs.MES,text=JSON.stringify(proposalRequest(p,'MES',1)),input=JSON.parse(proposalRequest(p,'MES',1).input[1].content);
 assert.ok(input.leaders.length&&[...input.leaders,...input.worst].every(x=>x.sessions===30&&x.trades>=10));assert.equal(p.discovery,30);
 for(const f of families)assert.match(text,new RegExp(f+': '));assert.match(text,/1\.25 times/);assert.ok(!/holdout|walkForward|validationStress/.test(text));
 const altered=structuredClone(p);for(const e of altered.entries){e.daily.fill(999,30);e.stats.pnl=1e6}assert.equal(JSON.stringify(proposalRequest(altered,'MES',1)),text);
 assert.deepEqual(deterministicProposals(altered.entries,1,p.cal),deterministicProposals(p.entries,1,p.cal));
});
test('purge guard, route and cron work without touching earlier campaigns',async()=>{
 const s=await fixture(),obj={ctx:{storage:s},env:{OPENAI_API_KEY:'test',V771_DIRECTOR_AUTOSTART:'YES'}},old=await s.get(V1);
 await futuresLab(obj,{action:'futuresDiscoveryTick'});assert.equal(await s.get(V2),undefined);
 await futuresLab(obj,{action:'futuresDirectorV2Start',directorVersion:2,confirm:true,maxCents:0,markets:['MES'],maxTradeRisk:defaultRisk});
 const r=await futuresLab(obj,{action:'futuresDirectorV2Status'});assert.equal(r.job.status,'running');
 assert.match((await futuresLab(obj,{action:'futuresCacheConfigure',strategyRevision:9,confirm:true,enabled:false})).error,/active research campaign/);
 for(let i=0;i<5;i++)await futuresLab(obj,{action:'futuresDiscoveryTick'});assert.equal((await s.get(V2)).jobs.MES.next,1);assert.deepEqual(await s.get(V1),old);
});
