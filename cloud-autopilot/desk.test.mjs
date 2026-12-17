import {database} from './test-db.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handle,route} from './desk.mjs';
function setup(){
 const env={RUN_MODE:'STOCKS',PAPER_EXECUTE:'YES',ALPACA_PAPER_KEY:'stub',ALPACA_PAPER_SECRET:'stub',OPENAI_API_KEY:'stub',ALPACA_PAPER_ACCOUNT_ID:'12345678-1234-1234-1234-123456789abc'};
 const obj={env,ctx:{storage:{sql:database(),async get(){},async put(){}}}};
 const calls=[],data={orders:[],positions:[],age:0,price:42,fractionable:true,equity:2000,lastEquity:2000};
 global.fetch=async(url,opt)=>{
  const path=new URL(url).pathname;
  assert.ok(['paper-api.alpaca.markets','data.alpaca.markets','api.openai.com'].includes(new URL(url).hostname));
  if(path==='/v2/orders'&&opt.method==='POST'){
   assert.equal(url,'https://paper-api.alpaca.markets/v2/orders');
   calls.push(JSON.parse(opt.body));if(data.fail)throw Error('timeout');
   return Response.json({status:'new',id:env.ALPACA_PAPER_ACCOUNT_ID});
  }
  if(path==='/v1/responses'&&data.block)await data.block;
  if(path==='/v2/orders/'+env.ALPACA_PAPER_ACCOUNT_ID)return Response.json({...calls[0],id:env.ALPACA_PAPER_ACCOUNT_ID,status:'filled',filled_qty:calls[0].qty});
  const now=new Date(Date.now()-data.age).toISOString();
  const results={
   '/v2/account':{status:'ACTIVE',id:'12345678-1234-1234-1234-123456789abc',cash:2000,buying_power:2000,equity:data.equity,last_equity:data.lastEquity},
   '/v2/clock':{is_open:true,next_close:new Date(Date.now()+3600000)},
   '/v2/assets/ABC':{symbol:'ABC',class:'us_equity',status:'active',tradable:true,fractionable:data.fractionable},
   '/v2/stocks/ABC/quotes/latest':{quote:{ap:data.price,bp:data.price-.01,t:now}},
   '/v2/orders':data.orders,'/v2/positions':data.positions,
   '/v2/stocks/ABC/bars':{bars:Array(5).fill({t:now,c:42,v:22})},
   '/v1/responses':{status:'completed',usage:{input_tokens:200,output_tokens:20},output:[{content:[{type:'output_text',text:JSON.stringify({side:data.side||'buy',reason:'test'})}]}]}
  };
  assert.ok(path in results,path);return Response.json(results[path]);
 };
 const send=async(action,options={})=>(await handle(obj,{json:async()=>({action,symbol:'ABC',qty:1,side:'buy',...options})},action==='tick')).json();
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
 await send('stop');assert.ok(!(await send('status')).auto);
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
 await send('start',{confirm:true,manageExit:true});await send('tick');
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
 const {send,calls,data,env}=setup();
 data.side='hold';await send('assist');
 data.side='buy';const {ticket}=await send('assist');
 const before=await send('decisions');
 assert.equal(before.summary.holds,1);assert.equal(before.summary.inputs,400);
 assert.equal(before.summary.outputs,40);assert.equal(before.groups.length,0);
 assert.equal(calls.length,0);
 await send('confirm',{id:ticket.id});
 data.orders=[{...calls[0],status:'filled',filled_qty:calls[0].qty,filled_avg_price:'41.95',filled_at:new Date().toISOString()}];
 await send('status');await send('status');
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
