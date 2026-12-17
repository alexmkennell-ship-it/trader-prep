import {test} from 'node:test';
import assert from 'node:assert/strict';
import {protect,observe,markSale,stream,disconnect} from './guard.mjs';
const quote=(bp,age=0)=>({bp,ap:bp+.01,t:new Date(Date.now()-age).toISOString()});
function setup(){
 const g={symbol:'GLD',account:'paper',buyRef:'buy',maxQty:.25,placed:Date.now(),until:Date.now()+1800000,close:Date.now()+3600000};
 const state={orders:[{client_order_id:'buy',id:crypto.randomUUID(),symbol:'GLD',side:'buy',status:'filled',filled_qty:'.25',filled_avg_price:'100'}],
  position:{qty:'.25',avg_entry_price:'100',symbol:'GLD',current_price:'100',side:'long'},quote:quote(100),cancels:[]};
 const io={
  read:async path=>{
   if(path.startsWith('/v2/orders:'))return state.orders.find(o=>path.endsWith(o.client_order_id));
   if(path.startsWith('/v2/orders?'))return state.orders.filter(o=>['new','pending_cancel','partially_filled'].includes(o.status));
   if(path==='/v2/positions')return state.position?[state.position]:[];
   if(path==='/v2/clock')return {is_open:true,next_close:new Date(g.close).toISOString()};
   if(path.includes('quotes/latest'))return {quote:state.quote};
   throw Error(path);
  },
  account:async()=>({id:'paper'}),save:async()=>{},current:()=>!state.stopped,log:()=>{},loss:()=>state.loss,note:()=>crypto.randomUUID(),
  cancel:async id=>state.cancels.push(id),watch:()=>{},
  post:async o=>{
   if(state.reject&&o.type==='stop')return {stopDeclined:true};
   const order={...o,id:crypto.randomUUID(),filled_qty:'0',status:'new'};
   state.orders.push(order);
   if(state.timeout)throw Error('lost reply');
   return order;
  }
 };
 return {g,state,io,tick:()=>protect(g,io)};
}
test('small green wiggles do not arm trailing, rising prices never cap profit',async()=>{
 const {g,tick,state}=setup();await tick();
 for(const b of [100.7,100.05,101,104,112,111.6]){
  assert.ok(observe(g,quote(b)));assert.ok(!g.exit);await tick();
 }
 assert.equal(g.trail,112*.995);assert.equal(state.cancels.length,0);
 assert.equal(observe(g,quote(108,20000)),false);assert.ok(!g.exit);
 observe(g,quote(111.4));await tick();assert.equal(state.cancels.length,1);
 await tick();assert.equal(state.orders.length,2);
 state.orders[1].status='canceled';await tick();await tick();
 assert.equal(state.orders.length,3);assert.equal(state.orders[2].type,'market');assert.ok(!g.finished);
 Object.assign(state.orders[2],{filled_qty:'.25',status:'filled'});state.position=null;
 await tick();assert.ok(g.finished);
});
test('broker fills during cancel race never produce another sell',async()=>{
 const {g,tick,state}=setup();await tick();g.close=Date.now()+180000;await tick();
 Object.assign(state.orders[1],{status:'filled',filled_qty:'.25'});state.position=null;
 await tick();assert.equal(state.orders.length,2);assert.ok(g.finished);
});
test('partial entry cancels remaining buy before protecting only filled shares',async()=>{
 const {tick,state}=setup();Object.assign(state.orders[0],{status:'partially_filled',filled_qty:'.1'});
 await tick();assert.equal(state.cancels.length,1);state.orders[0].status='canceled';
 state.position.qty='.1';await tick();assert.equal(state.orders[1].qty,'0.1');
});
test('stop rejection leads to verified emergency exit, lost response only reconciles',async()=>{
 const a=setup();a.state.reject=true;await a.tick();await a.tick();assert.equal(a.state.orders[1].type,'market');
 const b=setup();b.state.timeout=true;await assert.rejects(b.tick());await b.tick();assert.equal(b.state.orders.length,2);
});
test('daily loss and close terminate even a profitable run',async()=>{
 for(const reason of ['loss','close']){
  const {state,tick,g}=setup();await tick();observe(g,quote(116));
  if(reason==='loss')state.loss=true;else g.close=Date.now()+180000;
  await tick();assert.equal(state.cancels.length,1);
 }
});
test('wrong account, changed quantity, foreign order and Stop interrupt submission',async()=>{
 for(const reason of ['account','quantity','foreign','stop']){
  const {io,tick,state}=setup();
  if(reason==='account')io.account=async()=>({id:'other'});
  if(reason==='quantity')state.position.qty='1';
  if(reason==='foreign')state.orders.push({id:'other',status:'new'});
  if(reason==='stop')io.save=async()=>{state.stopped=true};
  await assert.rejects(tick());assert.ok(!state.orders.some(o=>o.side==='sell'));
 }
});
test('stream subscribes only after auth and wakes on trailing breach',async()=>{
 const {g,tick}=setup();await tick();
 const old=global.fetch,events={},sent=[],wake=[],obj={env:{}};
 try{
  global.fetch=async url=>{
   assert.equal(url,'https://stream.data.alpaca.markets/v2/iex');
   return {webSocket:{accept(){},close(){},addEventListener(k,f){events[k]=f},send(v){sent.push(JSON.parse(v))}}};
  };
  await stream(obj,g,()=>true,x=>wake.push(x));
  const message=row=>events.message({data:JSON.stringify([row])});
  message({T:'success',msg:'authenticated'});assert.deepEqual(sent[1].quotes,['GLD']);
  message({T:'q',S:'ABC',...quote(500)});assert.ok(!g.high);
  message({T:'q',S:'GLD',...quote(102)});message({T:'q',S:'GLD',...quote(101)});
  assert.equal(wake.at(-1),true);disconnect(obj);assert.equal(obj.feed,null);
 }finally{global.fetch=old}
});
test('dollar dip, recovery and partial exits use original lot and cumulative fills once',()=>{
 const g={entry:100,qty:.25};
 observe(g,quote(98,30000));assert.equal(g.dip,undefined);
 for(const price of [98,104,101])observe(g,quote(price));
 assert.deepEqual(g.dip,{basis:25,peak:1,worst:.5,drawdown:.75,existing:false});
 const sale={client_order_id:'tpd-1',filled_qty:.125,filled_avg_price:102};
 markSale(g,sale);markSale(g,sale);
 observe(g,quote(96));assert.equal(g.dip.drawdown,1.25);
 markSale(g,{...sale,filled_qty:.25,filled_avg_price:97});
 assert.equal(g.dip.worst,.75);assert.equal(g.dip.drawdown,1.75);
});

test('terminal partial exit is archived and only remainder is submitted after restart',async()=>{
 const {g,io,state,tick}=setup();await tick();
 g.exit='close';await tick();state.orders[1].status='canceled';await tick();
 Object.assign(state.orders[2],{status:'canceled',filled_qty:'.1',filled_avg_price:'101'});
 state.position.qty='.15';
 const restored=JSON.parse(JSON.stringify(g));
 await protect(restored,io);
 assert.equal(state.orders[3].qty,'0.15');assert.equal(state.orders[3].type,'market');
 Object.assign(state.orders[3],{status:'filled',filled_qty:'.15',filled_avg_price:'101'});state.position=null;
 await protect(restored,io);assert.ok(restored.finished);assert.equal(state.orders.length,4);
});
test('bounded failed exits fall back to a stop, then retain it',async()=>{
 const {g,state,tick}=setup();await tick();g.exit='close';await tick();
 state.orders[1].status='canceled';await tick();
 for(let i=2;i<=4;i++){assert.equal(state.orders[i].type,'market');state.orders[i].status='rejected';await tick()}
 assert.equal(state.orders[5].type,'stop');assert.equal(state.orders[5].qty,'0.25');
 await tick();assert.equal(state.orders.length,6);assert.equal(g.exitAttempts,3);assert.equal(g.fallbackAttempts,1);
});
test('ambiguous exit reply reconciles existing ID without issuing a duplicate after restart',async()=>{
 const {g,state,tick,io}=setup();await tick();g.exit='close';await tick();state.orders[1].status='canceled';
 state.timeout=true;await assert.rejects(tick());const restored=JSON.parse(JSON.stringify(g));
 await protect(restored,io);assert.equal(state.orders.length,3);assert.equal(restored.exitRef,state.orders[2].client_order_id);
});

test('late V71 fill receives its own 30-minute review window; protective trail still triggers',async()=>{
 const {g,tick,state}=setup();g.strategyVersion=1;g.placed=Date.now()-28*60000;g.until=Date.now()+120000;
 state.orders[0].filled_at=new Date().toISOString();await tick();
 assert.ok(g.holdUntil>Date.now()+29*60000);
 const t=g.until+1000;
 assert.ok(observe(g,{bp:99.99,ap:100,t:new Date(t).toISOString()},t));assert.ok(!g.exit);
 const end=g.holdUntil+1;
 assert.ok(observe(g,{bp:99.99,ap:100,t:new Date(end).toISOString()},end));assert.match(g.exit,/post-fill/);
});
test('V71 still requests close-out before hold review deadline',async()=>{
 const {g,tick,state}=setup();g.strategyVersion=1;g.close=Date.now()+240000;
 state.orders[0].filled_at=new Date().toISOString();await tick();
 assert.equal(state.orders[1].type,'market');assert.match(g.exit,/before close/);
});
