import {fillHoldDeadline} from './strategy.mjs';
// The stream can request a reconciliation. It never sends an order itself.
const done=o=>['filled','canceled','expired','rejected'].includes(o.status);
const matching=(o,g,ref,side)=>o?.client_order_id===ref&&o.side===side&&o.symbol===g.symbol&&typeof o.id==='string'&&/^[a-f0-9-]{36}$/.test(o.id);
// Mark the original lot, carrying realized proceeds across partial exits.
function markDip(g,price){
 if(!(g.qty>0&&g.entry>0&&price>0))return;
 let remaining=g.qty,pnl=0;
 for(const sale of Object.values(g.sales||{})){
  remaining-=sale.qty;pnl+=sale.qty*(sale.avg-g.entry);
 }
 if(remaining < -1e-8)return;
 pnl+=Math.max(0,remaining)*(price-g.entry);
 if(!Number.isFinite(pnl))return;
 const d=g.dip??={basis:g.entry*g.qty,worst:0,peak:0,drawdown:0,existing:!!g.existing};
 d.worst=Math.max(d.worst,-pnl);
 d.peak=Math.max(d.peak,pnl);
 d.drawdown=Math.max(d.drawdown,d.peak-pnl);
}
export function markSale(g,o){
 const qty=+o.filled_qty,avg=+o.filled_avg_price,key=o.client_order_id;
 if(!(qty>0&&qty<=g.qty&&avg>0&&Number.isFinite(avg)))return;
 const sales=g.sales??={};
 if(sales[key]?.qty>=qty)return;
 const prev=sales[key];
 sales[key]={qty,avg};
 markDip(g,prev?(avg*qty-prev.avg*prev.qty)/(qty-prev.qty):avg);
}
export function observe(g,q,now=Date.now()){
 const t=Date.parse(q?.t),b=q?.bp;
 if(!Number.isFinite(t)||now-t>15000||t>now+1000||t<(g.stamp||0)||!Number.isFinite(b)||b<=0||
   !Number.isFinite(q.ap)||q.ap<b||q.ap/b>1.02||!g.entry)return false;
 markDip(g,b);g.stamp=t;g.bid=b;g.ask=q.ap;g.high=Math.max(g.high||g.entry,b);
 if(g.high>=g.entry*1.01)g.trail=g.high*.995;
 if(g.trail&&b<=g.trail)g.exit||='0.5% pullback after +1%';
 const holdDeadline=g.strategyVersion===1?g.holdUntil:g.until;
 if(Number.isFinite(holdDeadline)&&now>=holdDeadline&&b<=g.entry)g.exit||=g.strategyVersion===1?'30-minute post-fill review · no executable gain':'Entry window ended without a gain';
 return true;
}
export function disconnect(obj){
 const f=obj.feed;obj.feed=null;
 try{f?.ws?.close(1000,'session ended')}catch{}
}
export async function stream(obj,g,current,wake){
 if(obj.feed?.g===g&&Date.now()-obj.feed.last<45000)return;
 disconnect(obj);
 const f=obj.feed={g,last:Date.now(),live:false};
 try{
  const res=await fetch('https://stream.data.alpaca.markets/v2/iex',{headers:{Upgrade:'websocket'},redirect:'manual',signal:AbortSignal.timeout(8000)});
  const ws=f.ws=res.webSocket;
  if(!ws)throw Error();
  ws.accept();
  if(obj.feed!==f||!current()){ws.close();return}
  const drop=()=>{if(obj.feed===f)disconnect(obj)};
  ws.addEventListener('close',drop);ws.addEventListener('error',drop);
  ws.addEventListener('message',e=>{
   if(obj.feed!==f||!current())return drop();
   try{
    const rows=JSON.parse(typeof e.data==='string'?e.data:new TextDecoder().decode(e.data));
    const wasHigh=g.high,wasWorst=g.dip?.worst,wasDrop=g.dip?.drawdown;
    for(const r of rows){
     if(r.T==='error')return drop();
     if(r.T==='success'&&r.msg==='authenticated')ws.send(JSON.stringify({action:'subscribe',quotes:[g.symbol]}));
     if(r.T==='q'&&r.S===g.symbol&&observe(g,r)){f.last=Date.now();f.live=true}
    }
    if((g.exit&&!f.woken)||(g.high!==wasHigh||g.dip?.worst!==wasWorst||g.dip?.drawdown!==wasDrop)&&(!f.saved||Date.now()-f.saved>=2000)){
     f.woken=!!g.exit;
     f.saved=Date.now();wake(!!g.exit);
    }
   }catch{drop()}
  });
  ws.send(JSON.stringify({action:'auth',key:obj.env.ALPACA_PAPER_KEY,secret:obj.env.ALPACA_PAPER_SECRET}));
 }catch{if(obj.feed===f)disconnect(obj)}
}

// A persisted client ID is written before each POST. Ambiguous submissions
// are only looked up by that ID, never repeated on a new alarm.
export async function protect(g,io){
 const {read,save,current,log,post}=io;
 const check=()=>{if(!current())throw Error('Inactive')};
 const finish=msg=>{g.finished=true;return msg};
 const verify=(ok)=>{if(!ok)throw Error('Account or order changed')};
 const account=await io.account();
 verify(account.id===g.account);check();
 const lookup=async(ref,side,intent)=>{
  let order;
  if(io.resolve&&intent){
   verify(intent.ref===ref&&intent.symbol===g.symbol&&intent.side===side&&intent.account===g.account);
   const result=await io.resolve(intent);
   if(result.waiting){g.awaitingBroker=intent;g.unverified=true;await save();return {waiting:true}}
   if(g.awaitingBroker?.ref===ref)g.awaitingBroker=null;
   if(result.absent){await save();return {absent:true}}
   order=result.order;
   verify(Math.abs(+order.qty-intent.qty)<1e-9);
  }else order=await read('/v2/orders:by_client_order_id?client_order_id='+encodeURIComponent(ref));
  verify(matching(order,g,ref,side));log(order);return order;
 };
 if(!g.entry){
  const buy=await lookup(g.buyRef,'buy',g.buyIntent);
  if(buy.waiting)return 'URGENT · Entry order unverified. Contact Alpaca; no new entries.';
  if(buy.absent)return finish('Entry confirmed not submitted. No automatic retry.');
  verify(!g.buyId||g.buyId===buy.id);
  if(g.strategyVersion===1&&+buy.filled_qty>0&&!g.firstFillObservedAt){g.firstFillObservedAt=Date.now();await save()}
  if(!done(buy)){
   if(g.entryClosed||+buy.filled_qty>0||Date.now()>=g.until||Date.now()-g.placed>30000){
    check();if(buy.status!=='pending_cancel')await io.cancel(buy.id);
    return 'Canceling unfilled entry quantity · stop pending';
   }
   return 'Waiting for entry fill · no stop yet';
  }
  if(+buy.filled_qty===0)return finish('Entry ended without a fill.');
  verify(+buy.filled_qty>0&&+buy.filled_qty<=g.maxQty&&Number.isFinite(+buy.filled_avg_price)&&+buy.filled_avg_price>=1);
  g.qty=+buy.filled_qty;g.entry=+buy.filled_avg_price;
  if(g.strategyVersion===1)Object.assign(g,fillHoldDeadline(g,buy));
  g.floor=Math.floor(g.entry*99+1e-8)/100;
  await save();
 }
 const [positions,open,clock]=await Promise.all([read('/v2/positions'),read('/v2/orders?status=open&limit=500'),read('/v2/clock')]);
 check();
 if(clock?.is_open===false)g.marketClosed=true;
 const p=positions.find(p=>p.symbol===g.symbol);
 // Previously confirmed terminal sell orders are never reused. Carry their
 // filled quantities into the remaining-lot calculation across restarts.
 let stop,exit,remaining=+(g.qty-(g.closedSells||[]).reduce((n,o)=>n+o.filled,0)).toFixed(9);
 verify(remaining>=0&&remaining<=g.qty);
 const archive=(o,kind)=>{
  verify(done(o)&&Number.isFinite(+o.filled_qty)&&+o.filled_qty>=0&&+o.filled_qty<=+o.qty);
  (g.closedSells??=[]).push({ref:o.client_order_id,filled:+o.filled_qty,kind});
  if(kind==='stop'){g.stopRef=null;g.stopQty=null;g.stopIntent=null}
  else{g.exitRef=null;g.exitQty=null;g.exitIntent=null}
 };
 if(g.stopRef){
  stop=await lookup(g.stopRef,'sell',g.stopIntent);
  if(stop.waiting)return 'URGENT · Stop submission unverified. Contact Alpaca; no duplicate sell.';
  if(stop.absent){const prepared=g.stopIntent?.phase==='prepared';g.stopRef=null;g.stopQty=null;g.stopIntent=null;g.stopState='absent';stop=null;if(!prepared)g.exit||='Protective stop not submitted';await save()}
  if(stop){
  verify(+stop.qty===(g.stopQty??g.qty)&&['stop','market'].includes(stop.type));
  remaining=+(remaining-Number(stop.filled_qty)).toFixed(9);
  verify(remaining>=0&&remaining<=g.qty);
  g.stopState=stop.status;
  markSale(g,stop);
  if(!done(stop)&&+stop.filled_qty>0)return 'Stop partially filled · verifying remainder';
  if(done(stop)&&remaining>0){archive(stop,'stop');stop=null;g.exit||='Protective stop unavailable';await save()}
  }
 }
 if(g.exitRef){
  exit=await lookup(g.exitRef,'sell',g.exitIntent);
  if(exit.waiting)return 'URGENT · Exit submission unverified. Contact Alpaca; no duplicate sell.';
  if(exit.absent){g.exitRef=null;g.exitQty=null;g.exitIntent=null;exit=null;await save()}
  if(exit){
  verify(+exit.qty===(g.exitQty??remaining)&&+exit.qty===remaining&&exit.type==='market');
  markSale(g,exit);
  if(!done(exit))return 'Exit '+exit.status+' · checking fill';
  remaining=+(remaining-Number(exit.filled_qty)).toFixed(9);
  verify(remaining>=0);
  if(remaining>0){archive(exit,'exit');exit=null;await save()}
  }
 }
 if(remaining===0){
  if(positions.length||open.length){g.unverified=true;return 'URGENT · Sell filled but account or orders are not flat. Verify in Alpaca.';}
  return finish('Exit fill confirmed · position closed.');
 }
 verify(remaining>0&&positions.length===1&&p?.side==='long'&&Math.abs(+p.qty-remaining)<1e-9&&
  Math.abs(+p.avg_entry_price-g.entry)<Math.max(.011,g.entry*.0001));
 verify(open.every(o=>stop&&o.id===stop.id));
 const brokerClose=Date.parse(clock.next_close);
 if(!clock.is_open||!Number.isFinite(brokerClose)||brokerClose<=Date.now()){
  g.marketClosed=true;g.exit||='Market closed with unresolved exposure';g.unverified=true;
  return 'URGENT · Market closed with shares remaining. Verify in Alpaca; management retained.';
 }
 if(Date.now()>=g.close){g.close=brokerClose;g.exit||='Prior session exposure';g.exitAttempts=0;g.fallbackAttempts=0;await save()}
 g.marketClosed=false;
 const close=Math.min(g.close,brokerClose);
 verify(close>Date.now());
 if(Date.now()>=close-300000)g.exit||='Five minutes before close';
 if(io.loss(account))g.exit||='Daily loss threshold';
 const send=async(type,reason)=>{
  verify(!open.length&&+(p.qty_available??p.qty)>=remaining);
  check();
  const id=io.note(account,p,reason,remaining,type);
  const ref='tpd-'+id;
  const intent={ref,account:g.account,symbol:g.symbol,side:'sell',qty:remaining,beforeQty:remaining,at:Date.now(),phase:'prepared'};
  if(type==='stop'){g.stopRef=ref;g.stopQty=remaining;g.stopIntent=intent;if(g.exit)g.fallbackAttempts=(g.fallbackAttempts||0)+1}
  else{g.exitRef=ref;g.exitQty=remaining;g.exitIntent=intent;g.exitAttempts=(g.exitAttempts||0)+1}
  await save();check();
  verify(Date.now()<close);
  intent.phase='dispatching';await save();check();verify(Date.now()<close);
  const order=await post({symbol:g.symbol,qty:String(remaining.toFixed(9).replace(/0+$/,'').replace(/\.$/,'')),side:'sell',type,
   time_in_force:'day',client_order_id:ref,...(type==='stop'?{stop_price:g.floor.toFixed(2)}:{})});
  if(order?.orderDeclined||type==='stop'&&order.stopDeclined){
   intent.phase='rejected';
   if(type==='stop'){g.stopState='rejected';g.exit||='Stop rejected · emergency exit'}
   // The broker's rejection may still represent a duplicate ID: verify absence
   // before clearing the identity or submitting a replacement.
   if(!io.resolve){if(type==='stop'){g.stopRef=null;g.stopQty=null;g.stopIntent=null}else{g.exitRef=null;g.exitQty=null;g.exitIntent=null}}
   await save();return 'URGENT · Broker declined '+type+'. Rechecking remaining exposure.';
  }
  verify(matching(order,g,ref,'sell')&&+order.qty===remaining);intent.phase='acknowledged';log(order);markSale(g,order);
  if(type==='stop'){
   g.stopState=order.status;
   if(order.status==='new')io.watch();
  }
  return (type==='stop'?'Stop':'Exit')+' '+order.status+' · verifying with Alpaca';
 };
 if(!stop&&!g.exit){
  if(+p.current_price>0&&+p.current_price<=g.floor)g.exit='Price already through stop';

  else return send('stop','1% protective stop');
 }
 if(stop&&!done(stop)){
  // After bounded market-exit failures leave the fallback broker stop intact.
  if(g.exit&&(g.exitAttempts||0)>=3)return 'URGENT · Market exit retry limit reached. Fallback stop '+stop.status+'; verify in Alpaca.';
  if(!g.exit){
   io.watch();
   if(!g.stamp||Date.now()-g.stamp>10000||Date.now()>=(g.strategyVersion===1?g.holdUntil:g.until)&&g.stamp<(g.strategyVersion===1?g.holdUntil:g.until)){
    try{observe(g,(await read('/v2/stocks/'+g.symbol+'/quotes/latest?feed=iex')).quote)}catch{}
   }
   if(!g.exit)return 'Stop '+stop.status+(g.trail?' · trailing from $'+g.high.toFixed(2):' · trail arms at +1%');
  }
  // Never remove a triggered stop or compete with a fill in flight.
  if(stop.type==='market'||+p.current_price<=g.floor||(g.bid<=g.floor&&Date.now()-g.stamp<15000))return 'Checking protective stop execution';
  if(stop.status==='new'&&(!g.cancelAt||Date.now()-g.cancelAt>10000)){
   check();await io.cancel(stop.id);g.cancelAt=Date.now();
  }
  return 'Exit requested · waiting for stop cancellation';
 }
 if(g.exit&&!g.exitRef){
  if((g.exitAttempts||0)<3)return send('market',g.exit);
  if((g.fallbackAttempts||0)<1&&+p.current_price>g.floor)return send('stop','Fallback stop after incomplete exit');
  g.unverified=true;return 'URGENT · Exit retry limit reached; no verified stop. Manual action required in Alpaca.';
 }
 throw Error('Unconfirmed order');
}
