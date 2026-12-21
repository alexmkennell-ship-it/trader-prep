import assert from 'node:assert/strict';
import {test} from 'node:test';
import {register,advance,stockOpen,central,nextWeekday,shouldTick,stockSignals} from './stock-open.mjs';
import {route} from './desk.mjs';
const open=Date.parse('2026-12-21T14:30:00Z'),m=60000;
const env={OPENAI_MODEL:'gpt-6-luna',ALPACA_PAPER_KEY:'fixture',ALPACA_PAPER_SECRET:'fixture',OPENAI_API_KEY:'fixture'};
function fixture(){const map=new Map(),storage={async get(k){return structuredClone(map.get(k))},async put(k,v){map.set(k,structuredClone(v))},async list({prefix,reverse,limit,end}){const keys=[...map.keys()].filter(k=>k.startsWith(prefix)&&(!end||k<end)).sort();if(reverse)keys.reverse();return new Map(keys.slice(0,limit).map(k=>[k,structuredClone(map.get(k))]))}};return {ctx:{storage},env}}
const getStudy=o=>o.ctx.storage.get('stock-open-v1');
const putStudy=(o,s)=>o.ctx.storage.put('stock-open-v1',s);
const quote=(ts,price=500)=>({quote:{t:new Date(ts).toISOString(),bp:price-.01,ap:price}});
function bars(n){return Array.from({length:n},(_,i)=>{const c=i<15?500-i*.03:500+(i-15)*.2;return {t:new Date(open+i*m).toISOString(),o:c-.01,h:c+.02,l:c-.02,c,v:100,vw:c}})}
test('registration is future only, one date, immutable and no provider requests',async t=>{
 t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected provider request')});
 const obj=fixture(),now=open-m*20;assert.equal(nextWeekday(now),'2026-12-22');
 const sunday=Date.parse('2026-12-20T22:30:00Z');assert.equal(nextWeekday(sunday),'2026-12-21');assert.deepEqual(central(open),{date:'2026-12-21',m:510});
 assert.equal(nextWeekday(Date.parse('2027-03-12T22:00:00Z')),'2027-03-15');assert.equal(shouldTick(Date.parse('2027-03-15T13:30:00Z')),true);
 assert.equal(shouldTick(open-m),false);assert.equal(shouldTick(open+120*m),true);
 assert.ok((await stockOpen(obj,{action:'stockOpenRegister',confirm:true,includeAI:false,date:'2026-12-20'},sunday)).error);
 const d=await stockOpen(obj,{action:'stockOpenRegister',confirm:true,includeAI:false},sunday);assert.equal(d.study.date,'2026-12-21');assert.equal(d.study.portfolios.length,6);assert.ok(d.study.portfolios.every(p=>p.cash===50&&!p.position));
 assert.ok((await stockOpen(obj,{action:'stockOpenRegister',confirm:true,includeAI:false},sunday)).error);
 assert.equal((await stockOpen(obj,{action:'stockOpenCancel'},sunday)).study.status,'canceled');
 assert.ok((await stockOpen(obj,{action:'stockOpenRegister',confirm:true,includeAI:false},sunday)).error);
});
test('auth routes only registered actions to separate shadow durable object',async t=>{
 const {timingSafeEqual}=await import('node:crypto');const previous=crypto.subtle.timingSafeEqual;
 crypto.subtle.timingSafeEqual=(a,b)=>timingSafeEqual(Buffer.from(a),Buffer.from(b));t.after(()=>{if(previous)crypto.subtle.timingSafeEqual=previous;else delete crypto.subtle.timingSafeEqual});
 const token='test-desk-token-only-123456789012345678901234',origin='https://trader-prep.alexmkennell.workers.dev';let calls=0;
 const e={PAPER_DESK_TOKEN:token,AUTOPILOT:{getByName(name){assert.equal(name,'stock-open-v1');return {async fetch(_u,o){calls++;assert.equal(JSON.parse(o.body).action,'stockOpenStatus');return Response.json({stockOpenVersion:1});}}}}};
 const req=a=>new Request('https://test/desk',{method:'POST',headers:{origin,authorization:'Bearer '+a},body:JSON.stringify({action:'stockOpenStatus'})});
 assert.equal((await route(req('wrong-'+token),e)).status,401);assert.equal(calls,0);assert.equal((await route(req(token),e)).status,200);assert.equal(calls,1);
});
test('only closed bars, long-only independent portfolios, duplicate and stale observations never fill',async()=>{
 const obj=fixture();let s=register(open-86400000,false);s.model='gpt-6-luna';await putStudy(obj,s);
 let calls=0;const get=async(_e,path)=>{calls++;return path.includes('/bars?')?{bars:bars(150)}:quote(open+22*m)};
 await advance(env,obj.ctx.storage,open-m,{get});assert.equal(calls,0);
 await advance(env,obj.ctx.storage,open+22*m,{get});s=await getStudy(obj);assert.equal(s.bars.length,22);assert.equal(s.observed,1);
 assert.equal(s.portfolios.find(p=>p.id==='none').cash,50);
 assert.ok(s.portfolios.every(p=>p.cash>=0));const before=calls;await advance(env,obj.ctx.storage,open+22*m,{get});assert.equal(calls,before);
 const stale=async()=>quote(open);await advance(env,obj.ctx.storage,open+23*m,{get:stale});s=await getStudy(obj);assert.equal(s.missed,1);assert.equal(s.observed,1);
 assert.deepEqual(stockSignals(bars(15)),{});
});
test('fresh observed stop and window end use actual bid with slippage; reserve cannot fund trades',async()=>{
 const obj=fixture();const s=register(open-86400000,false);s.model='gpt-6-luna';s.observed=110;
 for(const p of s.portfolios.filter(p=>p.id!=='none')){p.cash=0;p.position={qty:.1,price:500,cost:50,at:open,stop:499,target:501,signal:p.id}}
 await putStudy(obj,s);const now=open+120*m;await advance(env,obj.ctx.storage,now,{get:async()=>quote(now,510)});
 const out=await getStudy(obj);assert.equal(out.status,'complete');assert.equal(out.portfolios[0].trades[0].reason,'window end');
 const reserve=out.portfolios.find(p=>p.id==='regimeReserve');assert.equal(reserve.cash,50);assert.ok(reserve.reserve>0);assert.equal(reserve.position,null);
 assert.equal(out.portfolios.find(p=>p.id==='none').cash,50);
});
test('missing close quote leaves position unresolved, never invents a fill',async()=>{
 const obj=fixture();const s=register(open-86400000,false);s.observed=110;s.portfolios[0].cash=0;s.portfolios[0].position={qty:.1,price:500,cost:50,at:open,stop:499,target:501};
 await putStudy(obj,s);await advance(env,obj.ctx.storage,open+122*m,{get(){throw Error('must not fetch outside window')}});
 const d=await stockOpen(obj,{action:'stockOpenStatus'});assert.equal(d.study.status,'incomplete');assert.equal(d.study.portfolios[0].net,null);assert.equal(d.study.portfolios[0].trades.length,0);
});
test('optional AI is separately opted in, uses bounded calls and refuses malformed/failed results',async()=>{
 const obj=fixture(),s=register(open-86400000,true);s.model='gpt-6-luna';await putStudy(obj,s);
 const now=open+20*m;let attempts=0;const get=async(_e,path)=>path.includes('/bars?')?{bars:bars(20)}:quote(now);
 const ask=async(_e,model,input)=>{attempts++;assert.equal(model,'gpt-6-luna');assert.equal(input.symbol,'SPY');return {side:'error',tokens:{cost:.001}}};
 await advance(env,obj.ctx.storage,now,{get,ask});let out=await getStudy(obj);assert.equal(attempts,1);assert.equal(out.aiAttempts,1);assert.equal(out.aiCost,.001);assert.equal(out.portfolios.find(p=>p.id==='ai').position,null);
 out.aiAttempts=24;await putStudy(obj,out);await advance(env,obj.ctx.storage,now+5*m,{get:async(_e,path)=>path.includes('/bars?')?{bars:bars(25)}:quote(now+5*m),ask});assert.equal(attempts,1);
 const no=fixture(),n=register(open-86400000,false);await putStudy(no,n);await advance(env,no.ctx.storage,now,{get,ask});assert.equal(attempts,1);
});
test('model connectivity check requires explicit approval and permits a single synthetic request per day',async t=>{
 const obj=fixture();let calls=0;t.mock.method(globalThis,'fetch',async(url,opt)=>{calls++;assert.equal(url,'https://api.openai.com/v1/responses');const b=JSON.parse(opt.body);assert.deepEqual(b.reasoning,{effort:'none'});assert.equal(b.model,'gpt-6-luna');assert.deepEqual(JSON.parse(b.input[1].content),{synthetic:true});return Response.json({model:b.model,status:'completed',output:[{content:[{type:'output_text',text:'{"side":"hold","reason":"synthetic"}'}]}],usage:{input_tokens:10,output_tokens:10}})});
 assert.ok((await stockOpen(obj,{action:'stockOpenModelCheck'},open)).error);assert.equal(calls,0);
 assert.equal((await stockOpen(obj,{action:'stockOpenModelCheck',confirm:true},open)).modelCheck,'passed');assert.equal(calls,1);
 assert.ok((await stockOpen(obj,{action:'stockOpenModelCheck',confirm:true},open)).error);assert.equal(calls,1);
});
test('SMA signal fills only at a second observed quote, exits on later observed stop and cannot reenter the same minute',async()=>{
 const obj=fixture(),s=register(open-86400000,false);await putStudy(obj,s);
 const at=open+18*m;let quotes=0;
 await advance(env,obj.ctx.storage,at,{get:async(_e,path)=>path.includes('/bars?')?{bars:bars(100)}:quote(at,++quotes===1?500:501)});
 let out=await getStudy(obj),p=out.portfolios.find(p=>p.id==='adaptive');assert.equal(quotes,2);assert.equal(p.signals,1);assert.ok(p.position);assert.ok(Math.abs(p.position.price-501.0501)<1e-9);assert.ok(p.cash>=0);
 const later=at+m;
 await advance(env,obj.ctx.storage,later,{get:async(_e,path)=>path.includes('/bars?')?{bars:bars(100)}:quote(later,500)});
 out=await getStudy(obj);p=out.portfolios.find(p=>p.id==='adaptive');assert.equal(p.position,null);assert.equal(p.trades.length,1);assert.equal(p.trades[0].reason,'observed stop');assert.ok(p.trades[0].net<0);
});

test('decision journal distinguishes unobserved history, stale quote, data gap, spread, warmup, and benchmark',async()=>{
 const obj=fixture(),s=register(open-86400000,false);s.observed=10;s.lastMinute=Math.floor((open+9*m)/m);await putStudy(obj,s);
 const run=async(n,qs,bs)=>advance(env,obj.ctx.storage,open+n*m,{get:async(_e,path)=>path.includes('/bars?')?{bars:bs}:qs});
 await run(10,quote(open),[]);
 await run(11,quote(open+11*m),bars(10));
 const wide=quote(open+12*m);wide.quote.bp=499;
 await run(12,wide,bars(12));
 await run(13,quote(open+13*m),bars(13));
 await run(13,quote(open+13*m),bars(13)); // duplicate never recorded
 const out=await getStudy(obj),j=out.journal;
 assert.equal(j.length,4);assert.equal(out.journalStartedAt,open+10*m);
 assert.deepEqual(j.map(r=>r.decisions.vwapBounce.code),['quote_stale','bar_gap','spread_wide','warmup']);
 assert.deepEqual(j[1].bars,{code:'bar_gap',actual:10,expected:11});
 assert.ok(j.every(r=>r.decisions.none.code==='benchmark'));
 assert.deepEqual((await stockOpen(obj,{action:'stockOpenStatus'})).study.journal,j);
 assert.ok(!('bars' in (await stockOpen(obj,{action:'stockOpenStatus'})).study));
});
test('AI journal preserves exact hold reason and does not add paid calls; minute schedule is explicit',async()=>{
 const obj=fixture(),s=register(open-86400000,true);s.model='gpt-6-luna';await putStudy(obj,s);let asks=0,quotes=0,barCalls=0;
 for(const n of [5,6,10])await advance(env,obj.ctx.storage,open+n*m,{get:async(_e,path)=>{if(path.includes('/bars?')){barCalls++;return {bars:bars(n)}}quotes++;return quote(open+n*m)},ask:async()=>{asks++;return {side:'hold',reason:'No clean setup after spread.',tokens:{cost:.001}}}});
 const out=await getStudy(obj);assert.equal(asks,2);assert.equal(quotes,5);assert.equal(barCalls,3);
 assert.deepEqual(out.journal.map(r=>r.decisions.ai.code),['ai_hold','ai_not_scheduled','ai_hold']);
 assert.equal(out.journal[0].decisions.ai.aiReason,'No clean setup after spread.');
 assert.equal(out.aiAttempts,2);assert.equal(out.aiCost,.002);
});
test('journal records entry and observed stop, plus exact no-signal and short-only checks',async()=>{
 const obj=fixture(),s=register(open-86400000,false);await putStudy(obj,s);
 for(const n of [16,18,19]){let q=0;await advance(env,obj.ctx.storage,open+n*m,{get:async(_e,path)=>path.includes('/bars?')?{bars:bars(n)}:quote(open+n*m,n===18&&++q===2?501:500)})}
 const j=(await getStudy(obj)).journal;
 assert.equal(j[0].decisions.regime.code,'regime_warmup');
 assert.equal(j[1].decisions.adaptive.code,'entry');assert.equal(j[2].decisions.adaptive.code,'exit');
 assert.equal(j[2].decisions.adaptive.detail,'observed stop');
});

test('a new registration archives finished trial decisions and results before replacing, without raw market data',async t=>{
 t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected provider request')});
 const obj=fixture(),s=register(open-86400000,false);
 s.status='complete';s.observed=120;s.bars=bars(120);s.lastQuote=quote(open).quote;s.lastQuoteAt=open;
 s.journalStartedAt=open;s.journal=[{at:open,phase:'session',minute:510,decisions:{none:{code:'benchmark',detail:'test'}}}];
 await putStudy(obj,s);
 const next=await stockOpen(obj,{action:'stockOpenRegister',includeAI:false,confirm:true},open+121*m);
 assert.equal(next.study.date,'2026-12-22');assert.equal(next.study.journal.length,0);
 const list=await stockOpen(obj,{action:'stockOpenHistory'});assert.equal(list.entries.length,1);assert.equal(list.entries[0].date,s.date);assert.equal(list.entries[0].journalMinutes,1);
 const {archive}=await stockOpen(obj,{action:'stockOpenArchive',date:s.date});assert.equal(archive.status,'complete');assert.deepEqual(archive.journal,s.journal);assert.equal(archive.barsAvailable,120);assert.equal(archive.observed,120);assert.ok(!('bars' in archive));assert.ok(!('lastQuote' in archive));assert.ok(!('lastQuoteAt' in archive));
 assert.ok((await stockOpen(obj,{action:'stockOpenArchive',date:'../stock-open-v1'})).error);
 assert.ok((await stockOpen(obj,{action:'stockOpenHistory',before:'2026-02-30'})).error);
 // Old V76.6 trial has no journal; archive honestly retains the available summary.
 const nextStudy=await getStudy(obj);delete nextStudy.journal;nextStudy.status='canceled';await putStudy(obj,nextStudy);
 assert.equal((await stockOpen(obj,{action:'stockOpenRegister',includeAI:false,confirm:true},open+86400000)).study.date,'2026-12-23');
 const legacy=(await stockOpen(obj,{action:'stockOpenArchive',date:nextStudy.date})).archive;assert.equal(legacy.status,'canceled');assert.ok(!legacy.journal);
 assert.deepEqual((await stockOpen(obj,{action:'stockOpenHistory'})).entries.map(x=>x.date),['2026-12-22','2026-12-21']);
});
test('archive write failure refuses replacement and retry preserves original journal',async()=>{
 const obj=fixture(),s=register(open-86400000,false);s.status='complete';s.journal=[{at:open,phase:'session',decisions:{}}];await putStudy(obj,s);
 const store=obj.ctx.storage,put=store.put;store.put=async(k,v)=>{if(k.startsWith('stock-open-history:'))throw Error('fixture disk error');return put(k,v)};
 const req={action:'stockOpenRegister',includeAI:false,confirm:true};
 assert.ok((await stockOpen(obj,req,open+121*m)).error);assert.deepEqual(await getStudy(obj),s);
 store.put=put;assert.equal((await stockOpen(obj,req,open+121*m)).study.date,'2026-12-22');
 assert.deepEqual((await stockOpen(obj,{action:'stockOpenArchive',date:s.date})).archive.journal,s.journal);
});
test('history pages are bounded and cursor excludes prior page without skipping or repeating',async()=>{
 const obj=fixture();
 const dates=Array.from({length:45},(_,i)=>new Date(open+i*86400000).toISOString().slice(0,10)).sort().reverse();
 for(const date of dates)await obj.ctx.storage.put('stock-open-history:'+date,{date,status:'complete',journalMinutes:120});
 const a=await stockOpen(obj,{action:'stockOpenHistory'}),b=await stockOpen(obj,{action:'stockOpenHistory',before:a.nextBefore}),c=await stockOpen(obj,{action:'stockOpenHistory',before:b.nextBefore});
 assert.equal(a.entries.length,20);assert.equal(b.entries.length,20);assert.equal(c.entries.length,5);assert.equal(c.nextBefore,null);
 assert.deepEqual([...a.entries,...b.entries,...c.entries].map(x=>x.date),dates);
});
test('incremental status resends the mutable last row and resets for mismatched or invalid cursors',async()=>{
 const obj=fixture(),s=register(open-86400000,true);s.status='running';s.journal=Array.from({length:100},(_,i)=>({at:open+i*m,phase:'session',decisions:{ai:{code:'ai_hold',detail:'fixture'}}}));
 s.journal[99].decisions.ai.code='ai_pending';await putStudy(obj,s);
 const result=await stockOpen(obj,{action:'stockOpenStatus'});assert.equal(result.study.journal.length,100);
 const cursor={date:s.date,registeredAt:s.registeredAt,count:100};
 s.journal[99].decisions.ai.code='ai_hold';s.journal.push({at:open+100*m,phase:'session',decisions:{ai:{code:'ai_not_scheduled'}}});await putStudy(obj,s);
 const update=await stockOpen(obj,{action:'stockOpenStatus',cursor});
 assert.deepEqual(update.journalSync,{offset:99,total:101});assert.equal(update.study.journal.length,2);
 assert.deepEqual([...result.study.journal.slice(0,99),...update.study.journal],s.journal);
 for(const invalid of [{...cursor,date:'2026-12-20'},{...cursor,count:102},{...cursor,registeredAt:0},{...cursor,count:-1}]){
  const full=await stockOpen(obj,{action:'stockOpenStatus',cursor:invalid});assert.deepEqual(full.journalSync,{offset:0,total:101});
 }
 assert.ok(JSON.stringify(update).length<JSON.stringify(result).length/2);
});
