'use strict';
const $=id=>document.getElementById(id);
const money=n=>Number.isFinite(+n)?(+n).toLocaleString('en-US',{style:'currency',currency:'USD'}):'—';
const stamp=t=>new Date(t).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const say=s=>$('message').textContent=s;
const hide=id=>$(id).hidden=true;
const show=id=>$(id).hidden=false;
const fmt=(el,v)=>{el.textContent=money(v);el.className=v<0?'down':'up'};
let connected=false,token='',mode=0,ticket,view,version=0,busy=false,ready=false;
const local={cash:10000,qty:0,entry:0,orders:[],price:50,step:0,auto:null};
function demo(){
 const d=local;
 return {cash:d.cash,equity:d.cash+d.qty*d.price,power:d.cash,day:d.cash+d.qty*d.price-10000,
 positions:d.qty?[{symbol:'DEMO',qty:d.qty,entry:d.entry,last:d.price,pnl:d.qty*(d.price-d.entry)}]:[],
 orders:d.orders,auto:d.auto,enabled:true};
}
function execute(t){
 if(t.side==='buy'){
  if(local.cash<t.limit*t.qty)throw Error('Insufficient practice cash.');
  local.entry=(local.entry*local.qty+t.limit*t.qty)/(local.qty+t.qty);
  local.qty+=t.qty;local.cash-=t.qty*t.limit;
 }else{
  if(local.qty<t.qty)throw Error('Buy shares before selling them.');
  local.qty-=t.qty;local.cash+=t.qty*t.limit;
 }
 local.orders.unshift({...t,at:Date.now(),status:'filled',filled:t.qty,price:t.limit});
 local.orders.length=Math.min(local.orders.length,50);
}
function sample(side,qty,reason){
 if(!Number.isInteger(qty)||qty<1||qty>10)throw Error('Enter 1–10 shares.');
 if(side==='sell'&&qty>local.qty)throw Error('No available practice shares.');
 return {symbol:'DEMO',qty,side,limit:local.price,reason,until:Date.now()+30000};
}
async function api(action,params={}){
 if(!token)throw Error('Connect with your desk passcode.');
 let r;
 try{r=await fetch('https://trader-prep-autopilot.alexmkennell.workers.dev/desk',{
 method:'POST',redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(40000),
 headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action,...params})})}
 catch{throw Error('No response. Refresh and verify order status before retrying.')}
 const data=await r.json();
 if(!r.ok||data.error)throw Error(data.error||'Connection unavailable.');
 return data;
}
function item(target,left,right,detail){
 const box=document.createElement('div'),line=document.createElement('div'),title=document.createElement('strong'),value=document.createElement('span'),note=document.createElement('small');
 box.className='item';line.className='row';title.textContent=left;value.textContent=right;note.textContent=detail;
 line.append(title,value);box.append(line,note);$(target).append(box);return box;
}
function clearTicket(){ticket=null;hide('review')}
const tradeAmount=()=>Number($('tradeAmount').value);
const validAmount=()=>Number.isFinite(tradeAmount())&&tradeAmount()>=1&&tradeAmount()<=250&&Math.abs(tradeAmount()*100-Math.round(tradeAmount()*100))<1e-7;
function controls(){
 const sim=!connected;
 const locked=busy||!view?.enabled||view?.warning||view?.auto||view?.pending||(connected&&view?.fractionalVersion!==1);
 $('symbol').readOnly=sim;
 $('stockPicker').disabled=sim||busy||!!view?.auto||!!view?.pending;
 $('symbol').disabled=busy||!!view?.auto||!!view?.pending;
 $('trade').hidden=mode!==0;$('units').hidden=!sim||mode!==0;$('dollars').hidden=sim;$('sellAll').hidden=sim||mode!==0;$('action').hidden=mode===0;
 $('tradeAmount').disabled=busy||!!view?.auto||!!view?.pending;
 $('riskInfo').hidden=sim;
 $('action').textContent=mode===1?(sim?'See sample idea':'Ask AI for an idea'):(sim?'Start demo · 20 sec':'Start Autopilot · 30 min');
 for(const id of ['action','buy','sell','confirm','sellAll'])$(id).disabled=!!locked||(connected&&(!/^[A-Z]{1,5}$/.test(symbol())||(!validAmount()&&!['sellAll','confirm'].includes(id))));
 if(connected&&view?.fractionalVersion===1){const r=view.risk||{}; $('riskInfo').textContent='Desk buy attempts today: '+money(view.riskUsed)+' / '+money(r.dailyBuyMax)+' · Account loss from prior close: '+(view.lossUsed==null?'Unavailable':money(view.lossUsed))+' / '+money(r.dailyLossMax)+' entry threshold.';}else $('riskInfo').textContent='Fractional backend update required. Trading controls are locked until connected.';
 $('help').textContent=(sim?[
 'Fictional DEMO shares · '+money(local.price)+' each. Practice fills at the reviewed price.',
 'Sample only. A local rule suggests buying when flat and selling when held. No AI call.',
 'Practice a two-step round trip. Buys one fictional share then sells it on the next cycle. No AI call.'
 ]:[
 'Set a dollar amount ($1–$250) for eligible fractional stocks or ETFs. Day-limit orders may fill partially or remain open. Sell all reviews your available long position.',
 'AI reviews recent IEX bars and the quote, using your dollar budget for buys. A sell idea closes the available long position. Your approval is required.',
 'Requires an empty dedicated paper account. AI checks one eligible stock every 5 minutes for 30 minutes. Up to one buy within your dollar budget and one sell. API charges may apply.'
 ])[mode];
}
function showAccountInfo(data){
 const id=connected&&typeof data?.paperAccountId==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(data.paperAccountId)?data.paperAccountId:'';
 $('paperAccountId').value=id;
 $('paperAccountInfo').hidden=!id;
 $('copyAccountStatus').textContent='';
 $('accountMatch').textContent=data?.accountIdStatus==='matched'?'Configured UUID matches.':data?.accountIdStatus==='mismatch'?'Configured UUID does not match. Trading stays locked.':'Account UUID is not configured for Autopilot.';
}
$('copyAccountId').onclick=async()=>{
 const field=$('paperAccountId'),id=field.value;
 if(!connected||!id||$('paperAccountInfo').hidden)return;
 try{await navigator.clipboard.writeText(id);$('copyAccountStatus').textContent='UUID copied.';}
 catch{field.focus();field.select();field.setSelectionRange(0,id.length);$('copyAccountStatus').textContent='UUID selected. Use your device’s Copy command.';}
};
function draw(data){
 view=data;showAccountInfo(data);
 $('label').textContent=connected?'Alpaca • Paper equity':'Practice • Fictional equity';
 $('asof').textContent=connected?stamp(Date.now()):'Session only';
 $('equity').textContent=money(data.equity);fmt($('day'),data.day);$('day').append(connected?' today':' session');
 $('cash').textContent='Cash '+money(data.cash);$('power').textContent='Buying power '+money(data.power);
 $('state').textContent=data.auto?'Active · '+data.auto.symbol+(data.auto.budget?' · '+money(data.auto.budget):'')+' until '+new Date(data.auto.until).toLocaleTimeString():'Autopilot off';
 $('notice').textContent=[data.warning,!data.enabled&&data.accountIdStatus!=='mismatch'?'Locked. The Worker needs STOCKS mode and PAPER_EXECUTE set to YES.':'',data.pending?'Order unconfirmed. Check Alpaca before submitting again.':'',data.notice].filter(Boolean).join(' ');
 $('foot').textContent=connected?'Stop prevents new automated orders. It leaves submitted orders and positions in place. Closing this page clears your passcode.':'Practice uses an invented price path. Reloading resets this account. No orders reach Alpaca.';
 $('positions').textContent=data.positions?.length?'':data.warning?'Unavailable':'No open positions';
 for(const p of data.positions||[])item('positions',p.qty+' × '+p.symbol,money(p.pnl)+' open','Entry '+money(p.entry)+' · Last '+money(p.last));
 $('orders').textContent=data.orders?.length?'':data.warning?'Unavailable':'No orders yet';
 for(const o of data.orders||[]){
  const reason=o.reason||data.notes?.find(n=>n.client_order_id===o.client_order_id)?.reason||'';
  const row=item('orders',o.side.toUpperCase()+' '+o.qty+' '+o.symbol,o.status,stamp(o.at)+' · '+o.filled+' filled · '+money(o.price)+' '+reason);
  if(connected&&o.client_order_id?.startsWith('tpd-')&&['new','accepted','partially_filled','pending_new'].includes(o.status)){
   const b=document.createElement('button');b.textContent='Cancel order';b.onclick=()=>{if(confirm('Request cancellation of this paper order?'))perform('cancel',{id:o.id})};row.append(b);
  }
 }
 controls();
}
async function refresh(v=version){
 const result=connected?await api('status'):demo();
 if(v!==version)return;
 ready=true;last=Date.now();hide('login');show('desk');draw(result);
}
async function perform(action,params={}){
 if(busy&&action!=='stop')return;
 const v=++version;
 busy=true;controls();say('Working…');
 try{
  let r={};
  if(action==='stop'){local.auto=null;clearTicket()}
  if(connected&&action!=='refresh')r=await api(action,params);
  if(!connected){
   if(action==='review')r.ticket=sample(params.side,params.qty,'Manual practice');
   if(action==='assist')r.ticket=sample(local.qty?'sell':'buy',1,'Sample rule · '+(local.qty?'exit one share':'open one share'));
   if(action==='confirm'){execute(params.ticket);r.message='Practice fill recorded.'}
   if(action==='start'){
    if(local.qty)throw Error('Close the practice position first.');
    local.auto={symbol:'DEMO',until:Date.now()+20000,next:Date.now()+4000,bought:false};
   }
   if(action==='stop')r.message='Demo stopped. Held shares remain open.';
  }
  if(v!==version)return;
  say(r.message||'');
  if(r.ticket){
   ticket=r.ticket;const t=ticket;
   $('summary').textContent=t.side.toUpperCase()+' '+t.qty+' × '+t.symbol+' at '+money(t.limit);
   $('reason').textContent=money(t.limit*t.qty)+' total · '+t.reason+' · Review expires in 30 seconds.';
   $('confirm').textContent=connected?'Submit paper limit order':'Confirm practice fill';show('review');
  }else await refresh(v);
 }catch(e){if(v===version){say(e.message);if(connected&&['confirm','stop','start'].includes(action))await refresh(v).catch(()=>{})}}
 finally{if(v===version){busy=false;controls()}}
}
function change(remote){
 if(busy||view?.auto){say('Stop Autopilot or wait for the current request first.');return}
 version++;ready=false;connected=remote;token='';view=null;showAccountInfo(null);clearTicket();say('');local.auto=null;
 $('practice').setAttribute('aria-pressed',!remote);$('connect').setAttribute('aria-pressed',remote);
 $('stockPicker').value=remote?'':'DEMO';$('symbol').value=remote?'':'DEMO';hide('customTicker');$('pass').value='';
 if(remote){hide('desk');show('login');$('pass').focus()}else refresh();
}
$('practice').onclick=()=>change(false);$('connect').onclick=()=>change(true);
$('unlock').onclick=()=>{if(busy)return;const value=$('pass').value.trim();$('pass').value='';
 if(value.length<32||/^(PK|AK|sk-)/.test(value)){say('Use a separate 32+ character desk passcode. Never use an API key here.');return}
 token=value;perform('refresh')};
$('refresh').onclick=()=>{if(!connected||ready)perform('refresh')};
const symbol=()=>$('symbol').value.trim().toUpperCase();
$('stockPicker').onchange=()=>{
 if(!connected||busy||view?.auto||view?.pending)return;
 clearTicket();say('');
 const choice=$('stockPicker').value;
 $('symbol').value=choice==='CUSTOM'?'':choice;
 $('customTicker').hidden=choice!=='CUSTOM';
 if(choice==='CUSTOM')$('symbol').focus();
 controls();
};
for(const [i,b] of Array.from($('modes').children).entries())b.onclick=()=>{
 if(busy)return;mode=i;clearTicket();say('');for(const el of $('modes').children)el.setAttribute('aria-pressed',el===b);controls();
};
for(const side of ['buy','sell'])$(side).onclick=()=>{clearTicket();perform('review',connected?{symbol:symbol(),side,amount:tradeAmount()}:{symbol:symbol(),side,qty:Number($('qty').value)})};
$('sellAll').onclick=()=>{clearTicket();perform('review',{symbol:symbol(),side:'sell',amount:25,sellAll:true})};
$('action').onclick=()=>{
 clearTicket();
 if(mode===1)return perform('assist',connected?{symbol:symbol(),amount:tradeAmount()}:{symbol:symbol()});
 if(confirm(connected?'Allow automated Alpaca PAPER orders for '+symbol()+' for 30 minutes? Up to one '+money(tradeAmount())+' buy and one sell. Stops do not close positions.':'Start the fictional two-order demo?'))perform('start',connected?{symbol:symbol(),confirm:true,amount:tradeAmount()}:{symbol:symbol(),confirm:true});
};
$('confirm').onclick=()=>{
 if(!ticket||busy)return;const t=ticket;clearTicket();
 if(Date.now()>=t.until)return say('Review expired.');
 perform('confirm',connected?{id:t.id}:{ticket:t});
};
$('symbol').oninput=()=>{clearTicket();controls()};
$('tradeAmount').oninput=()=>{clearTicket();controls()};
$('qty').oninput=$('discard').onclick=clearTicket;
$('stop').onclick=()=>perform('stop');
let last=0;
setInterval(()=>{
 if(ticket&&ticket.until<=Date.now()){clearTicket();say('Review expired.')}
 if(!ready||busy||ticket)return;
 if(connected){
  if(Date.now()-last>=20000&&!document.hidden){last=Date.now();const v=version;refresh(v).catch(()=>{if(version===v)say('Refresh failed. Values may be stale.')})}
  return;
 }
 local.price=+(50+Math.sin(++local.step*.73)*.64+Math.sin(local.step*.28)*.9).toFixed(2);
 const a=local.auto;
 if(a&&Date.now()>=a.until)local.auto=null;
 else if(a&&Date.now()>=a.next){
  execute(sample(a.bought?'sell':'buy',1,'Practice automation'));
  if(a.bought)local.auto=null;else{a.bought=true;a.next=Date.now()+6000}
 }
 draw(demo());
},2500);
change(false);
