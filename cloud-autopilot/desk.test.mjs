import {database} from './test-db.mjs';
import {test,mock} from 'node:test';
// Regular-session fixtures must be independent of the time CI happens to run.
mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-17T17:30:00Z')});
import assert from 'node:assert/strict';
import {handle,route} from './desk.mjs';
function setup(){
 const env={RUN_MODE:'STOCKS',PAPER_EXECUTE:'YES',ALPACA_PAPER_KEY:'stub',ALPACA_PAPER_SECRET:'stub',OPENAI_API_KEY:'stub',ALPACA_PAPER_ACCOUNT_ID:'12345678-1234-1234-1234-123456789abc'};
 const obj={env,ctx:{storage:{sql:database(),async setAlarm(t){data.alarm=t},async get(){},async put(){}}}};
 const calls=[],data={orders:[],positions:[],age:0,price:42,fractionable:true,equity:2000,lastEquity:2000};
 global.fetch=async(url,opt)=>{
  const path=new URL(url).pathname;
  if(path==='/v2/account'&&data.accountBlock){const b=data.accountBlock;data.accountBlock=null;await b}
  assert.ok(['paper-api.alpaca.markets','data.alpaca.markets','api.openai.com'].includes(new URL(url).hostname));
  if(path==='/v2/orders:by_client_order_id'){
   const ref=new URL(url).searchParams.get('client_order_id');
   const o=data.orders.find(x=>x.client_order_id===ref);
   return o?Response.json(o):new Response(null,{status:404});
  }
  if(path==='/v2/orders'&&url.includes('status=open'))return Response.json(data.orders.filter(o=>!['filled','canceled','expired','rejected'].includes(o.status)));
  if(path==='/v2/orders'&&opt.method==='POST'){
   assert.equal(url,'https://paper-api.alpaca.markets/v2/orders');
   calls.push(JSON.parse(opt.body));if(data.postBlock)await data.postBlock;
   if(data.reject)return Response.json({message:data.rejectMessage||'order rejected by risk check'},{status:data.reject});
   if(data.fail)throw Error('timeout');
   if(data.fill){
    const o={...calls.at(-1),id:crypto.randomUUID(),status:'new',filled_qty:'0'};
    if(o.side==='buy'){
     Object.assign(o,{status:'filled',filled_avg_price:'42',filled_qty:o.qty});
     data.positions=[{symbol:'ABC',side:'long',qty:o.qty,avg_entry_price:'42',current_price:'42'}];
    }
    data.orders.push(o);return Response.json(o);
   }
   return Response.json({...calls.at(-1),status:'new',id:env.ALPACA_PAPER_ACCOUNT_ID,filled_qty:'0'});
  }
  if(path==='/v1/responses'&&data.block)await data.block;
  if(path.startsWith('/v2/orders/')){const o=data.orders.find(o=>path==='/v2/orders/'+o.id);if(o)return Response.json(o);if(path==='/v2/orders/'+env.ALPACA_PAPER_ACCOUNT_ID)return Response.json({...calls[0],id:env.ALPACA_PAPER_ACCOUNT_ID,status:'filled',filled_qty:calls[0].qty});}
  const now=new Date(Date.now()-data.age).toISOString();
  const results={
   '/v2/account':{status:'ACTIVE',id:'12345678-1234-1234-1234-123456789abc',cash:2000,buying_power:2000,equity:data.equity,last_equity:data.lastEquity},
   '/v2/clock':data.clock??{timestamp:new Date(),is_open:true,next_close:new Date(Date.now()+3600000)},
   '/v2/assets/ABC':{symbol:'ABC',class:'us_equity',status:'active',tradable:true,fractionable:data.fractionable},
   '/v2/stocks/ABC/quotes/latest':{quote:{ap:data.price,bp:data.price-(data.spread??.01),t:now}},
   '/v2/orders':data.orders,'/v2/positions':data.positions,
   '/v2/stocks/ABC/bars':{bars:Array.from({length:30},(_,i)=>({t:new Date(Math.floor(Date.now()/60000)*60000-(i+1)*60000).toISOString(),o:42,h:42.1,l:41.9,c:42,v:22,vw:42}))},
   '/v2/stocks/SPY/bars':{bars:Array.from({length:30},(_,i)=>({t:new Date(Math.floor(Date.now()/60000)*60000-(i+1)*60000).toISOString(),o:400,h:401,l:399,c:400,v:100,vw:400}))},
   '/v1/responses':{status:'completed',usage:{input_tokens:200,output_tokens:20},output:[{content:[{type:'output_text',text:JSON.stringify({side:data.side||'buy',reason:'test'})}]}]}
  };
  assert.ok(path in results,path);return Response.json(results[path]);
 };
 const send=async(action,options={})=>(await handle(obj,{json:async()=>({action,guardVersion:1,strategyVersion:1,manageExit:true,symbol:'ABC',qty:1,side:'buy',...options})},action==='tick')).json();
 return {env,send,calls,data,obj};
}
test('unconfigured or wrong origin cannot use desk',async()=>{
 for(const origin of ['https://trader-prep.alexmkennell.workers.dev','https://example.org']){
  const r=await route(new Request('https://test/desk',{method:'POST',headers:{origin}}),{});
  assert.ok([401,404].includes(r.status));
 }
});
test('CHECK and disabled execution block reviews',async()=>{
 const {send,env}=setup();env.RUN_MODE='CHECK';assert.ok((await send('review')).error);
 env.RUN_MODE='STOCKS';env.PAPER_EXECUTE='NO';assert.ok((await send('start',{confirm:true})).error);
});
test('manual approval is single-use and bound to server ticket',async()=>{
 const {send,calls}=setup();const {ticket}=await send('review');assert.equal(calls.length,0);
 await send('confirm',{id:ticket.id,qty:50});await send('confirm',{id:ticket.id});
 assert.equal(calls.length,1);assert.equal(calls[0].qty,'1');assert.equal(calls[0].type,'limit');
});
test('reject bad symbol, shorts, stale, oversized, open orders and mismatched account',async()=>{
 const {send,data,env}=setup();
 for(const options of [{symbol:'../x'},{side:'sell'},{qty:11},{qty:1.2}])assert.ok((await send('review',options)).error);
 data.age=61000;assert.ok((await send('review')).error);
 data.age=0;data.orders=[{}];assert.ok((await send('review')).error);
 data.orders=[];env.ALPACA_PAPER_ACCOUNT_ID='other';assert.ok((await send('review')).error);
});
test('AI Assist never submits without approval and rechecks quote',async()=>{
 const {send,calls,data}=setup();const {ticket}=await send('assist');assert.equal(ticket.reason,'test');assert.equal(calls.length,0);
 data.price=99;assert.ok((await send('confirm',{id:ticket.id})).error);assert.equal(calls.length,0);
});
test('ambiguous submit blocks further tickets',async()=>{
 const {send,data}=setup();const {ticket}=await send('review');data.fail=true;
 assert.ok((await send('confirm',{id:ticket.id})).error);assert.ok((await send('review')).error);
});
test('automated tick requires explicit start, no additional immediate order',async()=>{
 const {send,calls}=setup();await send('tick');await send('start');await send('tick');assert.equal(calls.length,0);
 await send('start',{confirm:true});await send('tick');await send('tick');assert.equal(calls.length,1);
 await send('stop');assert.ok((await send('status')).auto); // guard retains unresolved buy
});
test('emergency stop while AI is working suppresses submission',async()=>{
 const {send,data,calls}=setup();let release;
 data.block=new Promise(r=>release=r);await send('start',{confirm:true});
 const work=send('tick');await new Promise(r=>setImmediate(r));await send('stop');release();await work;
 assert.equal(calls.length,0);assert.ok(!(await send('status')).auto);
});
test('provider redirects are rejected without following the Location header',async()=>{
 const {send}=setup();
 let hits=0;
 global.fetch=async(url,opt)=>{
  assert.equal(opt.redirect,'manual');
  hits++;
  return new Response(null,{status:302,headers:{Location:'https://example.invalid/'}});
 };
 const result=await send('review');
 assert.match(result.error,/302/);
 assert.equal(hits,6);
});

test('dollar tickets buy fractional quantities under budget at high share prices',async()=>{
 const {send,calls,data}=setup();data.price=400;
 const {ticket}=await send('review',{amount:25});
 assert.equal(ticket.qty,0.0625);assert.equal(ticket.limit,400);
 await send('confirm',{id:ticket.id});assert.equal(calls[0].qty,'0.0625');assert.equal(calls[0].time_in_force,'day');
});
test('fractional eligibility and budget are checked server-side',async()=>{
 const {send,data}=setup();data.fractionable=false;
 assert.match((await send('review',{amount:25})).error,/not eligible/);
 data.fractionable=true;
 for(const amount of [0,251,-1,12.345,'25'])assert.ok((await send('review',{amount})).error);
});
test('daily attempted-buy cap includes previous submissions',async()=>{
 const {send,calls,data}=setup();data.price=400;
 let r=await send('review',{amount:200});await send('confirm',{id:r.ticket.id});
 assert.match((await send('review',{amount:51})).error,/Daily buy cap/);
 assert.equal(calls.length,1);
});
test('daily loss gate blocks buys but allows closing a fractional long',async()=>{
 const {send,data,calls}=setup();data.price=400;data.equity=1975;
 assert.match((await send('review',{amount:25})).error,/Daily loss threshold/);
 data.positions=[{symbol:'ABC',side:'long',qty:'0.0625',qty_available:'0.0625'}];
 const {ticket}=await send('review',{amount:25,side:'sell',sellAll:true});
 assert.equal(ticket.qty,0.0625);await send('confirm',{id:ticket.id});assert.equal(calls[0].side,'sell');
});
test('Autopilot accepts high-price eligible ticker using dollar cap',async()=>{
 const {send,data,calls}=setup();data.price=400;
 assert.ok((await send('start',{confirm:true,amount:25})).message);
 await send('tick');assert.equal(calls[0].qty,'0.0625');
});

test('authenticated status shows provider UUID without unlocking a mismatch',async()=>{
 const {send,env,calls}=setup();
 const expected=env.ALPACA_PAPER_ACCOUNT_ID;
 env.ALPACA_PAPER_ACCOUNT_ID='wrong';
 const status=await send('status');
 assert.equal(status.paperAccountId,expected);
 assert.equal(status.accountIdStatus,'mismatch');
 assert.equal(status.enabled,false);
 assert.equal(status.positions,undefined);
 assert.match((await send('review',{amount:25})).error,/Paper account mismatch/);
 assert.equal(calls.length,0);
 delete env.ALPACA_PAPER_ACCOUNT_ID;
 assert.equal((await send('status')).accountIdStatus,'missing');
 assert.match((await send('start',{confirm:true,amount:25})).error,/dedicated paper account UUID/);
 env.ALPACA_PAPER_ACCOUNT_ID=expected;
 assert.equal((await send('status')).accountIdStatus,'matched');
 assert.equal((await send('status')).enabled,true);
});
async function runner(){
 const x=setup(),{send,obj,calls,data}=x;
 await send('start',{confirm:true,manageExit:true});
 // Session persisted by the previous release retains the original exit policy.
 (await obj.deskReady).auto.guard=false;
 await send('tick');
 const s=await obj.deskReady;
 s.auto.until=Date.now()-1;
 data.positions=[{symbol:'ABC',qty:calls[0].qty,side:'long',avg_entry_price:'42'}];
 data.price=43;return {...x,s};
}
test('entry window expires flat without new orders',async()=>{
 const {send,obj,calls}=setup();await send('start',{confirm:true,manageExit:true});
 (await obj.deskReady).auto.until=0;await send('tick');assert.equal(calls.length,0);
});
test('profitable runner trails, exits once and cannot reenter',async()=>{
 const {send,calls,data}=await runner();
 await send('tick');assert.ok((await send('status')).auto.managing);
 data.price=44;await send('tick');assert.equal(calls.length,1);
 data.price=43.75;await send('tick');await send('tick');
 assert.deepEqual(calls.map(x=>x.side),['buy','sell']);
});
for(const reason of ['close','loss','stop','changed','stale'])test('runner handles '+reason,async()=>{
 const {s,send,calls,data}=await runner();
 if(reason==='close')s.auto.close=Date.now()+240000;
 if(reason==='loss')data.price=41;
 if(reason==='changed')data.positions[0].qty=1;
 if(reason==='stop')await send('stop');
 if(reason==='stale')data.age=62000;
 await send('tick');
 assert.equal(calls.length,['close','loss'].includes(reason)?2:1);
 if(reason==='stale')assert.ok((await send('status')).auto);
});
test('holds, AI costs and ticket outcomes persist without triggering submission on reads',async()=>{
 const {send,calls,data,env,obj}=setup();
 data.side='hold';await send('assist');
 data.side='buy';const {ticket}=await send('assist');
 const before=await send('decisions');
 assert.equal(before.summary.holds,1);assert.equal(before.summary.inputs,400);
 assert.equal(before.summary.outputs,40);assert.equal(before.groups.length,0);
 assert.equal(calls.length,0);
 await send('confirm',{id:ticket.id});
 data.orders=[{...calls[0],id:env.ALPACA_PAPER_ACCOUNT_ID,status:'filled',filled_qty:calls[0].qty,filled_avg_price:'41.95',filled_at:new Date().toISOString()}];
 obj.ctx.waitUntil=()=>{};await send('tick');await obj.syncing;
 const report=await send('decisions');
 assert.equal(report.groups[0].fills,1);assert.equal(report.groups[0].exits,0);
 assert.equal(report.rows.find(d=>d.id===ticket.id).avg,41.95);
 assert.equal(calls.length,1);
 env.ALPACA_PAPER_ACCOUNT_ID='other';assert.ok((await send('decisions')).error);
});
test('post-window holds are separately identified and consume zero tokens',async()=>{
 const {send}=await runner();await send('tick');
 const r=await send('decisions');
 assert.equal(r.summary.inputs,200);
 assert.equal(r.rows.find(x=>x.source==='Trailing exit').usage,null);
});
test('legacy clients must reload before starting',async()=>{
 const {send}=setup();assert.match((await send('start',{confirm:true,guardVersion:null})).error,/Refresh/);
});
test('new paper session places a fractional stop, keeps monitoring and confirms the fill',async()=>{
 const {send,data,calls}=setup();data.fill=true;
 await send('start',{confirm:true});await send('tick');
 assert.deepEqual(calls.map(o=>o.type),['limit','stop']);
 assert.equal(calls[1].stop_price,'41.58');assert.equal(calls[1].qty,calls[0].qty);
 assert.equal(calls[1].time_in_force,'day');
 assert.ok(data.alarm);assert.ok((await send('cancel',{id:data.orders[1].id})).error);
 await send('tick');assert.equal((await send('status')).protection.stop,'new');
 Object.assign(data.orders[1],{status:'filled',filled_qty:calls[1].qty,filled_avg_price:'41.40'});
 data.positions=[];await send('tick');
 const r=await send('status');assert.equal(r.auto,null);assert.match(r.notice,/confirmed/);
 assert.equal(calls.length,2);
 const journal=await send('decisions');assert.equal(journal.summary.inputs,200);
 assert.ok(journal.groups.find(x=>x.source==='Broker stop').net<0);
 assert.ok(Math.abs(journal.summary.worstDip-.60*calls[1].qty)<1e-8);assert.equal(journal.rows.filter(d=>d.dip).length,2);
});
test('existing position is detected read-only until confirmed and never generates a buy',async()=>{
 const {send,data,calls,env}=setup();data.fill=true;
 data.positions=[{symbol:'ABC',qty:'0.5',avg_entry_price:'42',side:'long',current_price:'42'}];
 const x={account:env.ALPACA_PAPER_ACCOUNT_ID,confirm:true,qty:.5,entry:42};
 assert.equal((await send('status')).positions[0].symbol,'ABC');
 await send('tick');assert.ok((await send('start',{confirm:true})).error);
 for(const mod of [{confirm:false},{qty:.49},{entry:43},{account:'other'}])assert.ok((await send('protectExisting',{...x,...mod})).error);
 assert.equal(calls.length,0);await send('protectExisting',x);
 assert.deepEqual(calls.map(o=>o.side),['sell']);assert.equal(calls[0].type,'stop');
 assert.ok((await send('status')).protection.existing);
});
test('paper status uses Alpaca clock and discards stale readings without hiding positions',async()=>{
 const {send,data}=setup();
 const r=await send('status');assert.equal(r.market.open,true);assert.equal(r.deskVersion,71);
 const next=Date.now()+900000;
 data.clock={timestamp:new Date(),is_open:false,next_open:new Date(next)};
 const closed=await send('status');assert.equal(closed.market.open,false);assert.equal(closed.market.next,next);
 data.clock.timestamp=new Date(Date.now()-60000);
 const stale=await send('status');assert.equal(stale.market,undefined);assert.deepEqual(stale.positions,[]);
});

test('busy status returns read-only heartbeat without acquiring or releasing trade lock',async()=>{
 const {send,obj,calls,env}=setup();
 obj.deskBusy=true;obj.lastEngineTick=Date.now()-1000;
 obj.deskReady=Promise.resolve({auto:{guard:true,account:env.ALPACA_PAPER_ACCOUNT_ID,stamp:Date.now()-2000,stopState:'new',floor:40}});
 const r=await send('status');
 assert.equal(r.partial,true);assert.equal(r.monitorVersion,1);assert.equal(r.monitor.protection.floor,40);
 assert.equal(r.accountAsOf,undefined);assert.equal(r.positions,undefined);assert.equal(obj.deskBusy,true);assert.equal(calls.length,0);
 env.ALPACA_PAPER_ACCOUNT_ID='other';
 assert.equal((await send('status')).monitor.protection,null);
});
test('full snapshot has independent timestamps and realized journal scope',async()=>{
 const {send}=setup();
 const r=await send('status');assert.equal(r.monitorVersion,1);assert.ok(r.monitor.at>0);assert.ok(r.accountAsOf>0);
 assert.deepEqual(r.journalRealized,{count:0,pnl:0});
});

test('Stop during in-flight entry retains guard and protects resulting fill',async()=>{
 const {send,data,calls,obj}=setup();data.fill=true;
 let release;data.postBlock=new Promise(r=>release=r);
 await send('start',{confirm:true});const work=send('tick');
 while(!calls.length)await new Promise(r=>setImmediate(r));
 await send('stop');data.postBlock=null;release();await work;
 assert.equal(calls[0].side,'buy');assert.equal(calls[1].type,'stop');
 const state=await obj.deskReady;assert.equal(state.auto.entryClosed,true);
 assert.ok((await send('status')).auto);
});
test('definite broker rejection unlocks without refunding attempt budget',async()=>{
 for(const code of [403,422]){
  const {send,data,calls}=setup();const {ticket}=await send('review',{amount:25});
  data.reject=code;assert.match((await send('confirm',{id:ticket.id})).error,/rejected/);
  data.reject=null;const status=await send('status');assert.equal(status.pending,null);
  assert.ok(status.riskUsed>0);assert.ok((await send('review',{amount:25})).ticket);
  assert.equal(calls.length,1);
 }
});
test('unknown order remains locked on 404, positive lookup reconciles',async()=>{
 const {send,data,calls}=setup();const {ticket}=await send('review',{amount:25});
 data.fail=true;await send('confirm',{id:ticket.id});data.fail=false;
 assert.match((await send('reconcile')).message,/remains locked/);
 assert.ok((await send('review')).error);
 data.orders=[{...calls[0],id:crypto.randomUUID(),status:'filled',filled_qty:calls[0].qty,filled_avg_price:'42'}];
 assert.match((await send('reconcile')).message,/identity reconciled/);
 assert.equal((await send('status')).pending,null);assert.equal(calls.length,1);
});
test('slow status does not block trading tick',async()=>{
 const {send,data,calls}=setup();data.fill=true;await send('start',{confirm:true});
 let release;data.accountBlock=new Promise(r=>release=r);
 const status=send('status');await new Promise(r=>setImmediate(r));
 await send('tick');assert.equal(calls[1].type,'stop');
 release();assert.equal((await status).partial,true);
});
test('guard stays active across close and Stop until unresolved position reconciled',async()=>{
 const {send,data,calls,obj}=setup();data.fill=true;
 await send('start',{confirm:true});await send('tick');await send('stop');
 const state=await obj.deskReady;state.auto.close=Date.now()-1;
 data.clock={is_open:false,next_close:new Date(Date.now()+86400000)};
 await send('tick');assert.ok((await send('status')).auto);assert.equal(state.auto.marketClosed,true);
 assert.equal(calls.length,2);
});

test('persisted uncertain entry recovers after object eviction without another buy',async()=>{
 const {send,obj,data,calls}=setup();data.fail=true;
 await send('start',{confirm:true});await send('tick');assert.equal(calls.length,1);
 const saved=JSON.parse(JSON.stringify(await obj.deskReady));
 assert.ok(saved.pending);assert.equal(saved.auto.bought,true);
 const entry={...calls[0],id:crypto.randomUUID(),status:'filled',filled_qty:calls[0].qty,filled_avg_price:'42'};
 data.orders=[entry];data.positions=[{symbol:'ABC',side:'long',qty:entry.qty,avg_entry_price:'42',current_price:'42'}];data.fail=false;data.fill=true;
 const restored={env:obj.env,ctx:{storage:{...obj.ctx.storage,async get(){return saved}}}};
 await handle(restored,null,true);assert.equal(calls.length,2);assert.equal(calls[1].type,'stop');
 const status=await (await handle(restored,{json:async()=>({action:'status'})})).json();assert.equal(status.pending,null);assert.ok(status.auto);
 const savedAgain=JSON.parse(JSON.stringify(await restored.deskReady));
 const next={env:obj.env,ctx:{storage:{...obj.ctx.storage,async get(){return savedAgain}}}};
 await handle(next,null,true);assert.equal(calls.length,2);
});
test('definite rejection of automated entry ends guard and retains buy attempt budget',async()=>{
 const {send,data,calls}=setup();data.reject=403;
 await send('start',{confirm:true});await send('tick');
 const status=await send('status');assert.equal(status.pending,null);assert.equal(status.auto,null);assert.ok(status.riskUsed>0);
 await send('tick');assert.equal(calls.length,1);
});

test('never-created manual order requires three spaced observations and exact broker-confirmed release',async()=>{
 const {send,data,obj,env,calls}=setup();const {ticket}=await send('review',{amount:25});
 data.fail=true;await send('confirm',{id:ticket.id});data.fail=false;
 const state=await obj.deskReady;state.pendingOrder.at=Date.now()-120000;
 const ref=state.pending,opts={brokerConfirmedAbsent:true,confirm:true,account:env.ALPACA_PAPER_ACCOUNT_ID,ref};
 await send('reconcile',opts);assert.ok((await send('status')).pending);
 for(let i=0;i<2;i++){state.pendingOrder.lastMissingAt=Date.now()-16000;await send('reconcile')}
 assert.equal((await send('status')).recovery.checks,3);
 assert.ok((await send('reconcile',{...opts,ref:'wrong'})).error);
 assert.ok((await send('status')).pending);
 await send('reconcile',opts);assert.equal((await send('status')).pending,null);assert.equal(calls.length,1);
});
test('never-created auto buy remains guarded until broker-confirmed absence, no repeat buy',async()=>{
 const {send,data,obj,env,calls}=setup();data.fail=true;
 await send('start',{confirm:true});await send('tick');data.fail=false;
 const state=await obj.deskReady;state.pendingOrder.at=Date.now()-120000;
 for(let i=0;i<3;i++){state.pendingOrder.lastMissingAt=Date.now()-16000;await send('reconcile')}
 const status=await send('status');assert.equal(status.recovery.checks,3);
 await send('reconcile',{brokerConfirmedAbsent:true,confirm:true,account:env.ALPACA_PAPER_ACCOUNT_ID,ref:status.recovery.ref});
 const after=await send('status');assert.equal(after.auto,null);assert.equal(after.pending,null);assert.equal(calls.length,1);
});
test('stop rejected with generic message is reconciled and exits remaining position',async()=>{
 const {send,data,calls}=setup();data.fill=true;
 const original=global.fetch;
 global.fetch=async(url,opt)=>{if(opt.method==='POST'&&JSON.parse(opt.body).type==='stop'){calls.push(JSON.parse(opt.body));return Response.json({message:'order rejected by risk check'},{status:422})}return original(url,opt)};
 await send('start',{confirm:true});await send('tick');await send('tick');
 assert.deepEqual(calls.map(x=>x.type),['limit','stop','market']);
});
test('restart before dispatching a prepared stop recovers without broker confirmation',async()=>{
 const {send,data,obj,calls}=setup();data.fill=true;
 await send('start',{confirm:true});await send('tick');
 const state=JSON.parse(JSON.stringify(await obj.deskReady));state.auto.stopIntent.phase='prepared';data.orders=data.orders.filter(o=>o.side==='buy');
 const restored={env:obj.env,ctx:{storage:{...obj.ctx.storage,async get(){return state}}}};
 await handle(restored,null,true);
 assert.deepEqual(calls.map(x=>x.type),['limit','stop','stop']);
 assert.notEqual(calls[1].client_order_id,calls[2].client_order_id);
});
test('missing market exit does not repeat until confirmed, then sends remaining quantity',async()=>{
 const {send,data,obj,calls,env}=setup();data.fill=true;
 await send('start',{confirm:true});await send('tick');
 const state=await obj.deskReady,g=state.auto;g.exit='close';data.orders[1].status='canceled';data.fail=true;
 await send('tick');data.fail=false;
 assert.equal(calls[2].type,'market');assert.equal(g.exitIntent.phase,'dispatching');
 g.exitIntent.at=Date.now()-120000;
 for(let i=0;i<3;i++){g.exitIntent.lastMissingAt=Date.now()-16000;await send('reconcile')}
 const status=await send('status');assert.equal(status.recovery.checks,3);assert.equal(calls.length,3);
 await send('reconcile',{brokerConfirmedAbsent:true,confirm:true,account:env.ALPACA_PAPER_ACCOUNT_ID,ref:status.recovery.ref});
 assert.equal(calls.length,4);assert.equal(calls[3].qty,calls[2].qty);assert.notEqual(calls[3].client_order_id,calls[2].client_order_id);
});

test('operator retry after exhausted exit attempts needs verified remaining position and confirmation',async()=>{
 const {send,data,obj,calls,env}=setup();data.fill=true;
 await send('start',{confirm:true});await send('tick');
 const g=(await obj.deskReady).auto;g.exit='close';g.exitAttempts=3;g.fallbackAttempts=1;
 data.orders[1].status='canceled';await send('tick');assert.equal(calls.length,2);
 const opts={symbol:'ABC',account:env.ALPACA_PAPER_ACCOUNT_ID,confirm:true};
 assert.equal((await send('status')).retryExitEligible,true);
 assert.ok((await send('retryExit',{...opts,confirm:false})).error);assert.equal(calls.length,2);
 await send('retryExit',opts);assert.equal(calls.length,3);assert.equal(calls[2].type,'market');assert.equal(g.exitAttempts,3);
 assert.ok((await send('retryExit',opts)).error);assert.equal(calls.length,3);
});
test('flat release requires terminal broker orders and no unknown submission',async()=>{
 const {send,data,obj,calls,env}=setup();data.fill=true;
 await send('start',{confirm:true});await send('tick');
 const opts={account:env.ALPACA_PAPER_ACCOUNT_ID,confirm:true};
 assert.ok((await send('releaseFlat',opts)).error);
 data.positions=[];assert.ok((await send('releaseFlat',opts)).error);
 data.orders[1].status='canceled';assert.ok((await send('releaseFlat',opts)).message);
 assert.equal((await send('status')).auto,null);assert.equal(calls.length,2);
});
test('uncertain stop that never reached broker needs confirmation before replacement exit',async()=>{
 const {send,data,obj,calls,env}=setup();data.fill=true;
 const original=global.fetch;let failStop=true;
 global.fetch=async(url,opt)=>{if(opt.method==='POST'&&JSON.parse(opt.body).type==='stop'&&failStop){calls.push(JSON.parse(opt.body));throw Error('timeout')}return original(url,opt)};
 await send('start',{confirm:true});await send('tick');failStop=false;
 const g=(await obj.deskReady).auto;g.stopIntent.at=Date.now()-120000;
 for(let i=0;i<3;i++){g.stopIntent.lastMissingAt=Date.now()-16000;await send('reconcile')}
 const status=await send('status');assert.equal(status.recovery.checks,3);assert.equal(calls.length,2);
 await send('reconcile',{brokerConfirmedAbsent:true,confirm:true,account:env.ALPACA_PAPER_ACCOUNT_ID,ref:status.recovery.ref});
 assert.equal(calls.length,3);assert.equal(calls[2].type,'market');assert.notEqual(calls[2].client_order_id,calls[1].client_order_id);
});

test('late buy after confirmed absence is detected and blocks new entries after restart',async()=>{
 const {send,data,obj,env,calls}=setup();data.fail=true;
 await send('start',{confirm:true});await send('tick');data.fail=false;
 const state=await obj.deskReady;state.pendingOrder.at=Date.now()-120000;
 for(let i=0;i<3;i++){state.pendingOrder.lastMissingAt=Date.now()-16000;await send('reconcile')}
 const ref=state.pending;
 await send('reconcile',{brokerConfirmedAbsent:true,confirm:true,account:env.ALPACA_PAPER_ACCOUNT_ID,ref});
 assert.equal(state.lateWatch.length,1);assert.equal(state.auto,null);
 data.orders=[{...calls[0],id:crypto.randomUUID(),status:'filled',filled_qty:calls[0].qty,filled_avg_price:'42'}];
 data.positions=[{symbol:'ABC',side:'long',qty:calls[0].qty,avg_entry_price:'42',current_price:'42'}];
 const saved=JSON.parse(JSON.stringify(state)),restored={env,ctx:{storage:{...obj.ctx.storage,async get(){return saved}}}};
 await handle(restored,null,true);
 const status=await(await handle(restored,{json:async()=>({action:'status'})})).json();
 assert.deepEqual(status.lateAlert,[ref]);assert.match(status.warning,/appeared/);
 assert.equal(calls.length,1);
});
test('late stop on a flat account is flagged, not silently ignored',async()=>{
 const {send,data,obj,calls,env}=setup();data.fill=true;
 const original=global.fetch;let failStop=true;
 global.fetch=async(url,opt)=>{if(opt.method==='POST'&&JSON.parse(opt.body).type==='stop'&&failStop){calls.push(JSON.parse(opt.body));throw Error('timeout')}return original(url,opt)};
 await send('start',{confirm:true});await send('tick');failStop=false;
 const state=await obj.deskReady,g=state.auto;g.stopIntent.at=Date.now()-120000;
 for(let i=0;i<3;i++){g.stopIntent.lastMissingAt=Date.now()-16000;await send('reconcile')}
 const ref=g.stopRef;
 await send('reconcile',{brokerConfirmedAbsent:true,confirm:true,account:env.ALPACA_PAPER_ACCOUNT_ID,ref});
 const exit=data.orders.find(o=>o.type==='market');Object.assign(exit,{status:'filled',filled_qty:exit.qty,filled_avg_price:'42'});data.positions=[];
 data.orders.push({...calls[1],id:crypto.randomUUID(),status:'new',filled_qty:'0'});
 await send('tick');const status=await send('status');
 assert.deepEqual(status.lateAlert,[ref]);assert.ok(status.auto);assert.equal(calls.length,3);
 assert.ok((await send('releaseFlat',{account:env.ALPACA_PAPER_ACCOUNT_ID,confirm:true})).error);
});
test('unrelated open order explains why missing evidence cannot advance',async()=>{
 const {send,data,obj}=setup();const {ticket}=await send('review',{amount:25});data.fail=true;
 await send('confirm',{id:ticket.id});data.fail=false;
 (await obj.deskReady).pendingOrder.at=Date.now()-120000;
 data.orders=[{id:crypto.randomUUID(),symbol:'XYZ',status:'new',client_order_id:'outside'}];
 await send('reconcile');const status=await send('status');assert.equal(status.recovery.checks,0);assert.match(status.recovery.blocked,/open broker order/);
});

test('late-watch scans use one history request per minute, including across restart',async()=>{
 const {send,data,obj,env}=setup();
 await send('status');
 const state=await obj.deskReady;
 state.lateWatch=Array.from({length:10},(_,i)=>({ref:'tpd-watch-'+i,account:env.ALPACA_PAPER_ACCOUNT_ID,symbol:'ABC',side:'buy',qty:.5,at:Date.now(),submittedAt:Date.now()-60000}));
 const original=global.fetch;let list=0,individual=0;
 global.fetch=async(url,opt)=>{if(url.includes('status=all&limit=500&after='))list++;if(url.includes('by_client_order_id'))individual++;return original(url,opt)};
 await send('tick');await send('tick');assert.equal(list,1);assert.equal(individual,0);
 const restored={env,ctx:{storage:{...obj.ctx.storage,async get(){return JSON.parse(JSON.stringify(state))}}}};
 await handle(restored,null,true);assert.equal(list,1);
 const saved=await restored.deskReady;saved.lateScanAt=Date.now()-60001;
 await handle(restored,null,true);assert.equal(list,2);assert.equal(individual,0);
});
test('late history at provider limit locks new tickets rather than asserting complete surveillance',async()=>{
 const {send,data,obj,env,calls}=setup();await send('status');const state=await obj.deskReady;
 state.lateWatch=[{ref:'tpd-watch',account:env.ALPACA_PAPER_ACCOUNT_ID,symbol:'ABC',side:'buy',qty:.5,at:Date.now()}];
 const original=global.fetch;
 global.fetch=async(url,opt)=>url.includes('status=all&limit=500&after=')?Response.json(Array.from({length:500},(_,i)=>({client_order_id:'other-'+i}))):original(url,opt);
 await send('tick');assert.equal((await send('status')).lateWatchError,true);
 assert.match((await send('status')).lateWatchReason,/500/);assert.ok((await send('review')).error);assert.equal(calls.length,0);
});
test('explicit rejection does not add a watch',async()=>{
 const {send,data,obj}=setup();const {ticket}=await send('review',{amount:25});data.reject=422;
 await send('confirm',{id:ticket.id});assert.equal((await send('status')).lateWatchCount,0);
});
test('late-alert existing long may be protected but cannot initiate another buy',async()=>{
 const {send,data,obj,env,calls}=setup();await send('status');
 const state=await obj.deskReady;state.lateAlert=['tpd-late'];state.lateWatchError=true;
 data.positions=[{symbol:'ABC',qty:'.5',avg_entry_price:'42',current_price:'42',side:'long'}];data.fill=true;
 assert.ok((await send('review')).error);
 const result=await send('protectExisting',{confirm:true,account:env.ALPACA_PAPER_ACCOUNT_ID,qty:.5,entry:42});
 assert.ok(result.message);assert.deepEqual(calls.map(o=>o.type),['stop']);
 assert.ok((await send('status')).lateAlert.length);
});
test('unflat managed session backs off after close',async()=>{
 const {send,data,obj,calls}=setup();data.fill=true;await send('start',{confirm:true});await send('tick');
 const state=await obj.deskReady;state.auto.close=Date.now()-1;
 data.clock={is_open:false,next_close:new Date(Date.now()+86400000)};
 data.positions.push({symbol:'XYZ',side:'long',qty:'1',avg_entry_price:'1'});
 await send('tick');assert.ok(data.alarm-Date.now()>=59000);assert.equal(calls.length,2);
});

test('V71 spread and quote freshness gates apply to automated entries, not manual tickets',async()=>{
 const {send,data,calls}=setup();
 data.spread=.12;
 assert.match((await send('start',{confirm:true})).error,/20 bps/);
 assert.ok((await send('review')).ticket);
 data.spread=.01;data.age=16000;
 assert.match((await send('start',{confirm:true})).error,/20 bps/);
 data.age=0;await send('start',{confirm:true});data.spread=.12;await send('tick');
 assert.equal(calls.length,0);
 assert.match((await send('status')).notice,/Entry filter/);
});
test('V71 records AI inputs and rechecks spread before automated submission',async()=>{
 const {send,data,calls}=setup();const original=global.fetch;
 let received;
 global.fetch=async(url,opt)=>{if(url.includes('/v1/responses')){received=JSON.parse(JSON.parse(opt.body).input[1].content);data.spread=.12}return original(url,opt)};
 await send('start',{confirm:true});await send('tick');assert.equal(calls.length,0);
 assert.equal(received.strategyVersion,1);assert.equal(received.barsAvailable,30);assert.equal(received.vwap,42);assert.equal(received.spyBarsAvailable,30);
 const d=await send('decisions');assert.deepEqual(d.rows.find(x=>x.source==='AI Autopilot').strategyInput,received);
});
test('V71 older client cannot start new strategy',async()=>{
 const {send,calls}=setup();assert.match((await send('start',{confirm:true,strategyVersion:0})).error,/V71/);assert.equal(calls.length,0);
});

test('post-AI price drift skips a check without ending the entry window',async()=>{
 const {send,data,calls,obj}=setup();const original=global.fetch;
 let request;
 global.fetch=async(url,opt)=>{if(url.includes('/v1/responses')){request=JSON.parse(opt.body);data.price=42.10}return original(url,opt)};
 await send('start',{confirm:true});await send('tick');
 assert.equal(calls.length,0);const status=await send('status');assert.ok(status.auto);
 assert.match(status.notice,/next scheduled check/);
 const d=await send('decisions');const hold=d.rows.find(x=>x.source==='Entry filter');
 assert.ok(hold.relatedDecision);const ai=d.rows.find(x=>x.id===hold.relatedDecision);
 assert.equal(ai.promptMeta.system,request.input[0].content);assert.equal(ai.promptMeta.temperature,null);assert.equal(ai.promptMeta.reasoningEffort,'none');
 const state=await obj.deskReady;state.auto.next=0;
 global.fetch=original;data.fill=true;await send('tick');
 assert.equal(calls[0].type,'limit');assert.equal(calls[1].type,'stop');
});
test('very wide or old quotes skip rather than terminate an active entry window',async()=>{
 const {send,data,calls,obj}=setup();
 await send('start',{confirm:true});data.spread=2;await send('tick');
 assert.ok((await send('status')).auto);assert.equal(calls.length,0);
 data.spread=.01;data.age=65000;(await obj.deskReady).auto.next=0;
 await send('tick');assert.ok((await send('status')).auto);assert.equal(calls.length,0);
});

test('opening bell with fewer than five regular-session bars waits without calling AI',async()=>{
 const {send,calls}=setup();
 mock.timers.setTime(Date.parse('2026-12-17T14:32:00Z'));
 const original=global.fetch;let ai=0;
 global.fetch=async(url,opt)=>{if(url.includes('/v1/responses'))ai++;return original(url,opt)};
 try{
  await send('start',{confirm:true});await send('tick');
  const status=await send('status');assert.ok(status.auto);assert.match(status.notice,/regular-session/);
  assert.equal(ai,0);assert.equal(calls.length,0);
 }finally{mock.timers.setTime(Date.parse('2026-12-17T17:30:00Z'))}
});


test('bulk study export requires private desk authentication and routes to Futures Lab only',async t=>{
 // Cloudflare adds this SubtleCrypto extension; use Node's constant-time equivalent in the test runtime.
 const {timingSafeEqual}=await import('node:crypto');const previous=crypto.subtle.timingSafeEqual;
 crypto.subtle.timingSafeEqual=(a,b)=>timingSafeEqual(Buffer.from(a),Buffer.from(b));t.after(()=>{if(previous)crypto.subtle.timingSafeEqual=previous;else delete crypto.subtle.timingSafeEqual});
 const token='a-strong-test-token-not-a-real-secret-1234567890',origin='https://trader-prep.alexmkennell.workers.dev';
 let calls=0;
 const env={PAPER_DESK_TOKEN:token,AUTOPILOT:{getByName(name){assert.equal(name,'futures-lab-v1');return {async fetch(url,options){calls++;assert.equal(JSON.parse(options.body).action,'futuresRunsExport');return Response.json({studies:[]})}}}}};
 const request=(authorization)=>new Request('https://test/desk',{method:'POST',headers:{origin,authorization,'content-type':'application/json'},body:JSON.stringify({action:'futuresRunsExport'})});
 assert.equal((await route(request('Bearer '+token.replace('a-strong','b-strong')),env)).status,401);assert.equal(calls,0);
 assert.equal((await route(request('Bearer '+token),env)).status,200);assert.equal(calls,1);
});

test('private cache controls require desk authentication and route only to Futures Lab',async t=>{
 const {timingSafeEqual}=await import('node:crypto'),previous=crypto.subtle.timingSafeEqual;
 crypto.subtle.timingSafeEqual=(a,b)=>timingSafeEqual(Buffer.from(a),Buffer.from(b));t.after(()=>{if(previous)crypto.subtle.timingSafeEqual=previous;else delete crypto.subtle.timingSafeEqual});
 const token='strong-desk-test-token-never-a-real-secret-1234567890',origin='https://trader-prep.alexmkennell.workers.dev';
 let calls=0;
 const body={action:'futuresCacheConfigure',strategyRevision:9,enabled:true,confirm:true};
 const env={PAPER_DESK_TOKEN:token,AUTOPILOT:{getByName(name){assert.equal(name,'futures-lab-v1');return {async fetch(url,options){calls++;assert.deepEqual(JSON.parse(options.body),body);return Response.json({cache:{enabled:true,count:0,capacity:500}})}}}}};
 const request=authorization=>new Request('https://test/desk',{method:'POST',headers:{origin,authorization,'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await route(request('Bearer wrong-desk-test-token-never-a-real-secret-1234567890'),env)).status,401);assert.equal(calls,0);
 assert.equal((await route(request('Bearer '+token),env)).status,200);assert.equal(calls,1);
});

test('Luna stock assist uses strict no-reasoning Responses and journals returned model and cost',async()=>{
 const {send,calls}=setup(), fetchFixture=global.fetch;
 let request;
 global.fetch=async(url,opt)=>{
  if(new URL(url).pathname!=='/v1/responses')return fetchFixture(url,opt);
  request=JSON.parse(opt.body);
  return Response.json({model:'gpt-6-luna',status:'completed',usage:{input_tokens:1000,output_tokens:100,input_tokens_details:{cached_tokens:300,cache_write_tokens:200}},output:[{content:[{type:'output_text',text:'{"side":"buy","reason":"fixture"}'}]}]});
 };
 const {ticket}=await send('assist');
 assert.equal(ticket.reason,'fixture');assert.equal(calls.length,0);
 assert.equal(request.model,'gpt-6-luna');assert.deepEqual(request.reasoning,{effort:'none'});
 assert.equal(request.store,false);assert.ok(!('temperature' in request));
 assert.equal(request.text.format.strict,true);
 const journal=await send('decisions');
 const row=journal.rows.find(d=>d.usage?.model==='gpt-6-luna');
 assert.equal(row.promptMeta.reasoningEffort,'none');
 assert.ok(Math.abs(row.usage.cost-.000128)<1e-12);
});

test('Luna refusals, incomplete responses, malformed JSON and provider errors cannot submit',async()=>{
 for(const failed of [
  {status:'completed',output:[{content:[{type:'refusal',refusal:'fixture'}]}]},
  {status:'incomplete',output:[{content:[{type:'output_text',text:'{"side":"buy","reason":"fixture"}'}]}]},
  {status:'completed',output:[{content:[{type:'output_text',text:'{'}]}]},
  null
 ]){
  const {send,calls}=setup(), fetchFixture=global.fetch;
  global.fetch=async(url,opt)=>new URL(url).pathname!=='/v1/responses'?fetchFixture(url,opt):
   failed?Response.json(failed):new Response(null,{status:503});
  assert.ok((await send('assist')).error);
  await send('start',{confirm:true});await send('tick');
  assert.equal(calls.length,0);
 }
});

test('explicit legacy stock override preserves the original request shape',async()=>{
 const {send,env}=setup(), fetchFixture=global.fetch;
 env.OPENAI_MODEL='gpt-4o-mini-2024-07-18';
 let request;
 global.fetch=async(url,opt)=>{
  if(new URL(url).pathname==='/v1/responses')request=JSON.parse(opt.body);
  return fetchFixture(url,opt);
 };
 assert.ok((await send('assist')).ticket);
 assert.equal(request.model,env.OPENAI_MODEL);assert.equal(request.temperature,0);
 assert.ok(!('reasoning' in request));
});
