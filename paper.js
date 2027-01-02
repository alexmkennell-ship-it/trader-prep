'use strict';
const $=id=>document.getElementById(id);
const money=n=>Number.isFinite(+n)?(+n).toLocaleString('en-US',{style:'currency',currency:'USD'}):'—';
const stamp=t=>new Date(t).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const say=s=>$('message').textContent=s;
const hide=id=>$(id).hidden=true;
const show=id=>$(id).hidden=false;
const fmt=(el,v)=>{el.textContent=money(v);el.className=v<0?'down':'up'};
let connected=false,token='',mode=2,ticket,view,version=0,busy=false,ready=false;
let currentPage='autopilot';
const pages={autopilot:['autopilotPage','Autopilot'],journal:['historyModal','Journal'],lab:['lab','Strategy Lab'],settings:['settingsPage','Settings']};
const embedded=window.parent!==window;
// about:srcdoc has an inherited base URL, not a usable location.origin.
const hostOrigin=embedded?new URL(document.baseURI).origin:location.origin;
let lastSupervision=null,lastMode=null;
function needsSupervision(){return !!(connected&&token&&(busy||!ready||view?.partial||view?.warning||view?.auto||view?.pending||view?.positions?.length||view?.orders?.some(o=>!['filled','canceled','expired','rejected'].includes(o.status))));}
function publishSupervision(){
 const risk=needsSupervision(),modeLabel=connected?'paper':'demo';
 if(embedded&&lastMode!==modeLabel){lastMode=modeLabel;parent.postMessage({type:'traderprep:mode',mode:modeLabel},hostOrigin)}
 if(embedded&&risk!==lastSupervision){lastSupervision=risk;parent.postMessage({type:'traderprep:supervision',required:risk},hostOrigin)}
}
if(embedded)document.body.classList.add('embedded');
function navigate(page){if(!Object.hasOwn(pages,page))return;if(embedded)parent.postMessage({type:'traderprep:navigate',page},hostOrigin);else showPage(page)}
function showPage(page){
 if(!Object.hasOwn(pages,page))return;
 if(page!==currentPage){clearTicket();labSeq++;jSeq++;selection=null;if(page!=='autopilot'){returnToJournal=false;returnToLab=false}}
 currentPage=page;for(const [key,[id]] of Object.entries(pages))$(id).hidden=key!==page;
 $('pageTitle').textContent=pages[page][1];document.title=pages[page][1]+' · TraderPrep';
 $('refresh').hidden=page!=='autopilot'||!ready;
 $('recoveryPanel').open=page==='autopilot';
 if(page==='lab')loadSelectedLab();else if(page==='journal')openJournal();
 window.scrollTo(0,0);
}
function connectionUI(){
 $('demoBanner').hidden=connected;
 $('standaloneMode').textContent=connected?'PAPER ONLY':'DEMO';
 $('refresh').hidden=currentPage!=='autopilot'||!ready;
 $('globalSafety').hidden=!ready;
 $('connectionSummary').textContent=!connected?'Demo active · fictional funds':!ready?'Paper account · not connected':view?.accountIdStatus==='matched'?'Paper account connected · UUID verified':'Paper account · verification required';
 $('disconnectAccount').hidden=!connected||!token;
 $('disconnectAccount').disabled=busy||!!view?.auto||!!view?.pending;
 $('practice').disabled=busy||!!view?.auto||!!view?.pending;
 $('connect').disabled=busy||!!view?.auto||!!view?.pending;
 $('accountShortcut').hidden=!connected||!ready||view?.accountIdStatus==='matched';
 publishSupervision();
}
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
async function api(action,params={},auth=token){
 if(!auth)throw Error('Connect with your desk passcode.');
 let r;
 try{r=await fetch('https://trader-prep-autopilot.alexmkennell.workers.dev/desk',{
 method:'POST',redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(action==='futuresBatchQuote'?120000:40000),
 headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:JSON.stringify({action,...params})})}
 catch{throw Error(['stockHistoryWeek','stockHistoryCacheWeek'].includes(action)?'Historical data request unavailable. No order was requested.':'No response. Refresh and verify order status before retrying.')}
 const data=await r.json();
 if(!r.ok||data.error)throw Error(data.error||'Connection unavailable.');
 return data;
}
function item(target,left,right,detail){
 const box=document.createElement('div'),line=document.createElement('div'),title=document.createElement('strong'),value=document.createElement('span'),note=document.createElement('small');
 box.className='item';line.className='row';title.textContent=left;value.textContent=right;note.textContent=detail;
 line.append(title,value);box.append(line,note);(typeof target==='string'?$(target):target).append(box);return box;
}
function clearTicket(){ticket=null;hide('review')}
const tradeAmount=()=>Number($('tradeAmount').value);
const validAmount=()=>Number.isFinite(tradeAmount())&&tradeAmount()>=1&&tradeAmount()<=250&&Math.abs(tradeAmount()*100-Math.round(tradeAmount()*100))<1e-7;
function controls(){
 const sim=!connected;
 connectionUI();
 const locked=(connected&&(!view?.accountIdStatus||view.accountIdStatus!=='matched'||view?.deskVersion!==71||view?.strategyVersion!==1||view?.recoveryVersion!==1||view?.partial))||(connected&&mode===2&&view?.guardVersion!==1)||busy||!view?.enabled||view?.warning||view?.auto||view?.pending||(connected&&view?.fractionalVersion!==1);
 $('symbol').readOnly=sim;
 const recovery=view?.recovery,canRecover=connected&&view?.recoveryVersion===1&&view.accountIdStatus==='matched'&&!view.partial&&!busy;
 $('reconcilePending').hidden=sim||!(view?.pending||recovery);
 $('reconcilePending').disabled=!canRecover;
 $('recoveryInfo').hidden=sim||!recovery;
 $('recoveryInfo').textContent=recovery?'Unverified order '+recovery.ref+' · '+Math.min(3,recovery.checks||0)+'/3 spaced absence checks. A missing record is not proof that no order exists. Contact Alpaca support.'+(recovery.blocked?' '+recovery.blocked:''):'';
 $('confirmAbsent').hidden=sim||!recovery;
 $('confirmAbsent').disabled=!canRecover||(recovery?.checks||0)<3;
 $('releaseFlat').hidden=sim||(!view?.auto&&!view?.lateAlert?.length)||!!recovery||!!view?.pending||!Array.isArray(view?.positions)||view.positions.length!==0;
 $('releaseFlat').disabled=!canRecover;
 $('lateOrderInfo').hidden=sim||!(view?.lateWatchCount||view?.lateWatchError||view?.lateAlert?.length);
 $('lateOrderInfo').textContent=view?.lateAlert?.length?'URGENT: late broker order '+view.lateAlert.join(', ')+'. Check Alpaca directly; new trades are locked.':view?.lateWatchError?'Late-order surveillance unavailable. New trading locked. '+(view.lateWatchReason||''):'Watching '+(view?.lateWatchCount||0)+' previously absent order ID(s).';
 $('retryExit').hidden=sim||!view?.retryExitEligible;
 $('retryExit').disabled=!canRecover;
 $('recoveryPanel').hidden=['reconcilePending','confirmAbsent','releaseFlat','retryExit'].every(id=>$(id).hidden);
 $('stockPicker').disabled=sim||busy||!!view?.auto||!!view?.pending;
 $('symbol').disabled=busy||!!view?.auto||!!view?.pending;
 $('trade').hidden=mode!==0;$('units').hidden=!sim||mode!==0;$('dollars').hidden=sim;$('sellAll').hidden=sim||mode!==0;$('action').hidden=mode===0;
 $('tradeAmount').disabled=busy||!!view?.auto||!!view?.pending;
 $('riskInfo').hidden=sim;
 $('action').textContent=mode===1?(sim?'See sample idea':'Ask AI for an idea'):(sim?'Start demo · 20 sec':'Start · 30 min entry window');
 for(const id of ['action','buy','sell','confirm','sellAll'])$(id).disabled=!!locked||(connected&&(!/^[A-Z]{1,5}$/.test(symbol())||(!validAmount()&&!['sellAll','confirm'].includes(id))));
 if(connected&&view?.fractionalVersion===1){const r=view.risk||{}; $('riskInfo').textContent='Desk buy attempts today: '+money(view.riskUsed)+' / '+money(r.dailyBuyMax)+' · Account loss from prior close: '+(view.lossUsed==null?'Unavailable':money(view.lossUsed))+' / '+money(r.dailyLossMax)+' entry threshold.';}else $('riskInfo').textContent='Fractional backend update required. Trading controls are locked until connected.';
 $('help').textContent=(sim?[
 'Fictional DEMO shares · '+money(local.price)+' each. Practice fills at the reviewed price.',
 'Sample only. A local rule suggests buying when flat and selling when held. No AI call.',
 'Practice a two-step round trip. Buys one fictional share then sells it on the next cycle. No AI call.'
 ]:[
 'Set a dollar amount ($1–$250) for eligible fractional stocks or ETFs. Day-limit orders may fill partially or remain open. Sell all reviews your available long position.',
 'AI reviews recent IEX bars and the quote, using your dollar budget for buys. A sell idea closes the available long position. Your approval is required.',
 'Requires an empty dedicated paper account. AI checks every 5 minutes for a 30-minute entry window. New buys require fresh quotes and a spread of 20 bps (0.20%) or less. One buy, then rule-based exits; the no-gain review starts at fill. A 1% DAY stop is requested after fill. At +1% a 0.5% trail arms. No profit cap. API charges may apply.'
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
const exitTerms='SUPERVISED PAPER ONLY: stay available and monitor Alpaca; a lost order may leave shares unprotected until the broker confirms its status. Request a 1% DAY stop after fill. At +1% trail by 0.5% without a profit cap. Exit at or below entry after the 30-minute post-fill review window (new V71 sessions), on a $25 daily account loss, on stop rejection, or 5 minutes before close. Managed exits cancel the stop before a market sell. Gaps and slippage are possible. Verify fills. Stop entries keeps managed positions under exit protection. Manual or legacy positions require review.';
const ctClock=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
function marketState(m,now){
 if(typeof m?.open!=='boolean'||!Number.isFinite(m.at)||!Number.isFinite(m.next)||Math.abs(now-m.at)>=45000||m.next<=now)return 'unknown';
 return m.open?'open':'closed';
}
function showStockClock(){
 const m=view?.market,state=marketState(m,Date.now()),label=$('stockState'),next=$('stockNext');
 const title=!connected?'Demo · Simulated prices':!ready?'Alpaca · Connect for market hours':state==='unknown'?'Alpaca stocks · Status unavailable':state==='open'?'Alpaca stocks · Open':'Alpaca stocks · Closed';
 if(label.textContent!==title)label.textContent=title;
 label.dataset.state=state;
 const detail=state==='unknown'?'':(m.open?'Closes ':'Opens ')+ctClock.format(m.next)+' CT';
 if(next.textContent!==detail)next.textContent=detail;
 $('deskBuild').textContent='UI v79.1 · Paper v71'+(connected&&ready?' · Engine '+(view?.deskVersion?'v'+view.deskVersion:'unknown'):'');
}
let monitorServerAt=0,monitorReceivedAt=0;
const monitorNow=()=>monitorServerAt?monitorServerAt+Math.max(0,Date.now()-monitorReceivedAt):Date.now();
const ageText=t=>Number.isFinite(t)&&t>0?Math.max(0,Math.floor((monitorNow()-t)/1000))+'s ago':'Unavailable';
function updateMonitor(data=view){
 if(!connected){hide('monitorPanel');return}
 show('monitorPanel');
 const m=data?.monitor;
 $('engineHeartbeat').textContent=!m?'Engine telemetry unavailable':monitorNow()-m.at>30000?'Heartbeat stale':'Worker responded '+ageText(m.at);
 $('engineTick').textContent='Last tick received: '+ageText(m?.lastEngineTick);
 $('guardCheck').textContent='Last completed protection check: '+ageText(m?.lastGuardCheck);
 $('quoteAge').textContent='Last observed protected-position quote: '+ageText(m?.lastQuote)+(m?.stream?' · IEX stream':'');
 $('accountAge').textContent='Account snapshot: '+ageText(data?.accountAsOf)+(data?.partial?' · Cached while engine busy':'')+(data?.warning?' · Verify in Alpaca':'');
 const g=m?.protection;
 $('guardMonitor').textContent=g?'Stop: '+(g.stop||'unconfirmed')+' · Floor '+(g.floor==null?'—':money(g.floor))+' · Trail '+(g.trail==null?'not armed':money(g.trail))+(g.dip?' · Worst loss '+money(g.dip.worst)+' · Peak drop '+money(g.dip.drawdown):''):'No active protection telemetry.';
 const p=data?.positions;
 const valid=Array.isArray(p)&&p.every(x=>x.pnl!=null&&Number.isFinite(+x.pnl));
 $('openPnl').textContent='Open P&L: '+(valid?money(p.reduce((sum,x)=>sum+Number(x.pnl),0)):'Unavailable');
 $('realizedPnl').textContent='Today’s journal-tracked realized gross P&L: '+(data?.journalRealized?money(data.journalRealized.pnl)+' · '+data.journalRealized.count+' sell records':'Unavailable');
}
function showGuard(data){
 const g=data.protection,p=data.positions?.[0];
 hide('adopt');hide('protection');$('adopt').onclick=null;
 if(!connected||data.guardVersion!==1)return;
 show('protection');
 const heading=$('guardTitle'),detail=$('guardText');
 if(g?.bought){
  heading.textContent=g.exit?'Exit in progress':g.stop==='new'?'DAY stop on file · '+money(g.floor):'Stop status · '+(g.stop||'awaiting confirmation');
  detail.textContent=[g.entry?'Entry '+money(g.entry):'Waiting for fill',g.high?'Best bid seen '+money(g.high):'',
   g.trail?'Trail '+money(g.trail):'Trail arms at +1%',g.stream?'IEX streaming':g.stop==='new'?'Quote polling / connecting':'',g.exit,g.dip?dipText(g.dip):'Awaiting dip data',
   data.auto?.holdUntil?'No-gain review '+new Date(data.auto.holdUntil).toLocaleTimeString():'',g.stamp?'Last quote '+new Date(g.stamp).toLocaleTimeString():'',data.warning?'Status may be stale. Verify in Alpaca.':''].filter(Boolean).join(' · ');
  return;
 }
 if(data.auto||!p){
  heading.textContent=data.auto?(g?'Watching for entry':'Legacy session'):'Paper protection';
  detail.textContent=g?'AI reviews entries every 5 minutes. Price monitoring starts after entry.':data.auto?'Current session uses the earlier rules.':'New Autopilot sessions request a 1% DAY stop. A 0.5% trail arms at +1%. Manual orders require separate protection.';
  return;
 }
 heading.textContent=p.symbol+' · Outside Autopilot';
 detail.textContent='TraderPrep sees '+p.qty+' shares at '+money(p.entry)+'. Check existing orders in Alpaca. Managing these shares requires confirmation during regular hours, no open orders and a single long position with a cost of $250 or less.';
 if(data.deskVersion===71&&data.strategyVersion===1&&data.recoveryVersion===1&&data.enabled&&data.accountAsOf&&!data.partial&&(!data.warning||data.lateWatchError||data.lateAlert?.length)&&!data.pending&&data.accountIdStatus==='matched'&&data.positions.length===1&&p.side==='long'&&+p.entry*+p.qty<=250.0000001){
  show('adopt');
  $('adopt').onclick=()=>{
   if(busy||view!==data)return;
   const question='Manage the exit of all '+p.qty+' '+p.symbol+' PAPER shares at average entry '+money(p.entry)+'? No new buys. A sale may happen immediately if already below the stop. '+exitTerms;
   if(confirm(question)){clearTicket();perform('protectExisting',{symbol:p.symbol,account:data.paperAccountId,qty:+p.qty,entry:+p.entry,guardVersion:1,confirm:true})}
  };
 }
}
function draw(data){
 view=data;showStockClock();showAccountInfo(data);showGuard(data);updateMonitor(data);
 $('label').textContent=connected?'Alpaca • Paper equity':'Demo • Fictional equity';
 $('asof').textContent=connected?(data.accountAsOf?stamp(data.accountAsOf):'Snapshot time unavailable'):'Session only';
 $('equity').textContent=money(data.equity);fmt($('day'),data.day);$('day').append(connected?' today':' session');
 $('cash').textContent='Cash '+money(data.cash);$('power').textContent='Buying power '+money(data.power);
 $('state').textContent=data.auto?'Active · '+data.auto.symbol+(data.auto.budget?' · '+money(data.auto.budget):'')+(data.protection?.bought?' · Exit only':data.auto.managing?' · Exit only · 0.5% trail':' · Entries until '+new Date(data.auto.until).toLocaleTimeString()):data.warning&&!data.accountAsOf?'Session state unverified':'Autopilot off';
 $('notice').textContent=[(data.warning==='URGENT · Previously absent order appeared. Check Alpaca; new entries locked.'&&data.lateAlert?.length||data.warning==='Late-order surveillance unavailable; new entries locked.'&&data.lateWatchError)?'':data.warning,!data.enabled&&data.accountIdStatus!=='mismatch'?'Locked. The Worker needs STOCKS mode and PAPER_EXECUTE set to YES.':'',data.pending?'Order unconfirmed. Check Alpaca before submitting again.':'',data.notice].filter(Boolean).join(' ');
 $('foot').textContent=connected?'Stop entries prevents new automated buys. With engine V71, managed positions and outstanding entries remain under exit supervision. Manual or legacy positions require separate review. Closing this page clears your passcode.':'Practice uses an invented price path. Reloading resets this account. No orders reach Alpaca.';
 $('priorityCards').classList.toggle('has-exposure',!!(data.positions?.length||data.auto||data.pending||data.warning));
 $('positions').textContent=data.positions?.length?'':data.warning?'Unavailable':'No open positions';
 for(const p of data.positions||[])item('positions',p.qty+' × '+p.symbol,money(p.pnl)+' open','Entry '+money(p.entry)+' · Last '+money(p.last)+(+p.entry>0&&+p.qty>0&&Number.isFinite(+p.pnl)?' · '+(100*+p.pnl/(+p.entry*+p.qty)).toFixed(2)+'%':''));
 $('orders').textContent=data.orders?.length?'':data.warning?'Unavailable':'No orders yet';
 for(const o of data.orders||[]){
  const reason=o.reason||data.notes?.find(n=>n.client_order_id===o.client_order_id)?.reason||'';
  const row=item('orders',o.side.toUpperCase()+' '+o.qty+' '+o.symbol,o.status,stamp(o.at)+' · '+o.filled+' filled · '+(o.type||'')+' '+(o.price==null?'':money(o.price))+' '+reason);
  if(connected&&!data.auto&&o.client_order_id?.startsWith('tpd-')&&['new','accepted','partially_filled','pending_new'].includes(o.status)){
   const b=document.createElement('button');b.textContent='Cancel order';b.onclick=()=>{if(confirm(o.type==='stop'?'Cancel this protective stop? Your paper position may be unprotected.':'Request cancellation of this paper order?'))perform('cancel',{id:o.id})};row.append(b);
  }
 }
 controls();
}
async function refresh(v=version){
 const result=connected?await api('status'):demo();
 if(v!==version)return;
 if(Number.isFinite(result.monitor?.at)){monitorServerAt=result.monitor.at;monitorReceivedAt=Date.now()}
 if(result.partial){
  last=Date.now();
  if(!ready||!view){say('Engine busy. Tap Connect again for the full account snapshot.');return}
  view={...view,monitor:result.monitor,partial:true,warning:result.warning};
  updateMonitor(view);$('notice').textContent=result.warning;controls();return;
 }
 if(result.warning&&!result.accountAsOf){result.accountAsOf=null;}
 if(!result.warning&&$('message').textContent==='Refresh failed. Values may be stale.')say('');
 ready=true;last=Date.now();hide('login');show('desk');draw(result);if(connected&&returnToJournal){returnToJournal=false;navigate('journal')}if(connected&&returnToLab){returnToLab=false;navigate('lab')}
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
 }catch(e){if(v===version){say(e.message);if(connected&&['confirm','stop','start','protectExisting'].includes(action))await refresh(v).catch(()=>{})}}
 finally{if(v===version){busy=false;controls()}}
}
function change(remote){
 if(busy||view?.auto||view?.pending){say('Resolve the active session or pending order before switching accounts.');return false}
 resetJournal();resetFutures();returnToLab=false;version++;ready=false;connected=remote;token='';view=null;monitorServerAt=0;monitorReceivedAt=0;showStockClock();updateMonitor(null);showAccountInfo(null);clearTicket();say('');local.auto=null;
 $('practice').setAttribute('aria-pressed',!remote);$('connect').setAttribute('aria-pressed',remote);
 $('stockPicker').value=remote?'':'DEMO';$('symbol').value=remote?'':'DEMO';hide('customTicker');$('pass').value='';
 if(remote){hide('desk');show('login')}else refresh();
 connectionUI();return true;
}
$('practice').onclick=()=>{if(!connected){navigate('autopilot');return}if(confirm('Enable offline Demo? This clears your paper connection from this page. No broker order will be sent.')){if(change(false))navigate('autopilot')}};
$('connect').onclick=()=>{if(connected&&ready){navigate('autopilot');return}if(change(true))navigate('autopilot')};
$('disconnectAccount').onclick=()=>{if(confirm('Disconnect this page from the paper account? This does not cancel broker orders or stop server-side management.'))change(true)};
$('settingsOpen').onclick=()=>navigate('settings');
$('accountShortcut').onclick=()=>navigate('settings');
$('backAutopilot').onclick=()=>navigate('autopilot');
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
 if(connected&&view?.guardVersion!==1)return say('Refresh to load protection.');
 if(confirm(connected?'Allow one Alpaca PAPER buy of up to '+money(tradeAmount())+' in '+symbol()+' within 30 minutes? AI checks every 5 minutes while flat. Cancel any unfilled remainder. '+exitTerms:'Start the fictional two-order demo?'))perform('start',connected?{symbol:symbol(),confirm:true,manageExit:true,guardVersion:1,strategyVersion:1,amount:tradeAmount()}:{symbol:symbol(),confirm:true});
};
$('confirm').onclick=()=>{
 if(!ticket||busy)return;const t=ticket;clearTicket();
 if(Date.now()>=t.until)return say('Review expired.');
 perform('confirm',connected?{id:t.id}:{ticket:t});
};
$('symbol').oninput=()=>{clearTicket();controls()};
$('tradeAmount').oninput=()=>{clearTicket();controls()};
$('qty').oninput=$('discard').onclick=clearTicket;
$('stop').onclick=()=>{if(connected&&![70,71].includes(view?.deskVersion)){if(!confirm('Older engine: Stop may leave an unprotected position. Verify directly in Alpaca. Continue?'))return}perform('stop')};
$('reconcilePending').onclick=()=>perform('reconcile');
$('confirmAbsent').onclick=()=>{
 const ref=view?.recovery?.ref,account=view?.paperAccountId;
 if(!ref||!account||(view.recovery.checks||0)<3||view.partial)return;
 if(confirm('Only continue if Alpaca support or its trading team confirmed that this exact order was never created: '+ref+'. Existing shares may require an immediate managed exit. Never use this button solely because an order is missing from the dashboard. Confirm broker finding?'))
  perform('reconcile',{brokerConfirmedAbsent:true,confirm:true,account,ref});
};
$('retryExit').onclick=()=>{
 const account=view?.paperAccountId,symbol=view?.auto?.symbol;
 if(account&&symbol&&view.retryExitEligible&&!view.partial&&confirm('Authorize one additional paper market sell attempt for verified remaining '+symbol+' shares? Execution and price are not guaranteed.'))
  perform('retryExit',{account,symbol,confirm:true});
};
$('releaseFlat').onclick=()=>{
 if(view?.paperAccountId&&!view.partial&&confirm('Release the managed session only if all positions and orders have been resolved? The server will verify the paper account is flat, all tracked orders are terminal, and no submission is uncertain. No order will be sent.'))
  perform('releaseFlat',{confirm:true,account:view.paperAccountId});
};
let last=0;
document.addEventListener('visibilitychange',()=>{if(!document.hidden){showStockClock();if(connected)last=0}});
setInterval(()=>{
 if(connected){showStockClock();updateMonitor();}
 if(ticket&&ticket.until<=Date.now()){clearTicket();say('Review expired.')}
 if(!ready||busy||ticket)return;
 if(connected){
  if(Date.now()-last>=(view?.market?.next<=Date.now()?3000:view?.protection?.bought?7500:20000)&&!document.hidden){last=Date.now();const v=version;refresh(v).catch(()=>{if(version===v){say('Refresh failed. Values may be stale.');if(view){view={...view,warning:'Refresh failed'};updateMonitor();controls()}}})}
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

// Fictional one-session preview generated with the server comparison engine.
const labSample={"labels":["Start","Sample 09:30","Sample 09:35","Sample 09:40","Sample 09:45","Sample 09:50","Sample 09:55","Sample 10:00","Sample 10:05","Sample 10:10","Sample 10:15","Sample 10:20","Sample 10:25","Sample 10:30","Sample 10:35","Sample 10:40","Sample 10:45","Sample 10:50","Sample 10:55","Sample 11:00","Sample 11:05","Sample 11:10","Sample 11:15","Sample 11:20","Sample 11:25","Sample 11:30","Sample 11:35","Sample 11:40","Sample 11:45","Sample 11:50","Sample 11:55","Sample 12:00","Sample 12:05","Sample 12:10","Sample 12:15","Sample 12:20","Sample 12:25","Sample 12:30","Sample 12:35","Sample 12:40","Sample 12:45","Sample 12:50","Sample 12:55","Sample 13:00","Sample 13:05","Sample 13:10","Sample 13:15","Sample 13:20","Sample 13:25","Sample 13:30","Sample 13:35","Sample 13:40","Sample 13:45","Sample 13:50","Sample 13:55","Sample 14:00","Sample 14:05","Sample 14:10","Sample 14:15","Sample 14:20","Sample 14:25","Sample 14:30","Sample 14:35","Sample 14:40","Sample 14:45","Sample 14:50","Sample 14:55","Sample 15:00","Sample 15:05","Sample 15:10","Sample 15:15","Sample 15:20","Sample 15:25","Sample 15:30","Sample 15:35","Sample 15:40","Sample 15:45","Sample 15:50","Sample 15:55"],"gaps":0,"books":[{"id":0,"name":"Trend","rule":"Buy when the 5-bar EMA rises above the 13-bar EMA. Exit on a reversal.","cash":25.12524256253124,"shares":0,"basis":0,"entry":null,"equity":25.12524256253124,"peak":25.34083472552557,"drawdown":0.008507697766449884,"realized":0.12524256253124122,"wins":2,"closed":3,"curve":[25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25.04070805,25.02805519,25.05543185,25.16032538,25.25242223,25.24231793,25.17000421,25.14505443,25.18621193,25.19537767,25.10401552,25.09146351,25.09146351,25.09146351,25.09146351,25.09146351,25.09146351,25.09146351,25.09146351,25.09146351,25.09146351,25.09146351,25.09146351,25.09146351,25.09146351,25.07321141,25.09388094,25.19895628,25.31369671,25.33550815,25.2805108,25.25727368,25.30635958,25.34083473,25.27490063,25.15212302,25.13954696,25.13954696,25.13954696,25.13954696,25.13954696,25.13954696,25.13954696,25.13954696,25.13954696,25.13954696,25.13954696,25.13954696,25.13954696,25.12659901,25.13781147,25.12524256],"fills":[{"time":"Sample 11:40","side":"Buy","price":100.61306978,"qty":0.248476664,"reason":"Trend entry","pnl":null},{"time":"Sample 12:35","side":"Sell","price":100.98116677,"qty":0.248476664,"reason":"0.5% trailing exit","pnl":0.09146351},{"time":"Sample 13:45","side":"Buy","price":100.94083047,"qty":0.248575956,"reason":"Trend entry","pnl":null},{"time":"Sample 14:40","side":"Sell","price":101.1342661,"qty":0.248575956,"reason":"0.5% trailing exit","pnl":0.04808345},{"time":"Sample 15:45","side":"Buy","price":101.05005303,"qty":0.248783114,"reason":"Trend entry","pnl":null},{"time":"Sample 15:55","side":"Sell","price":100.99255557,"qty":0.248783114,"reason":"Scheduled session exit","pnl":-0.0143044}],"pending":null,"start":945,"high":0,"net":0.12524256,"open":0},{"id":1,"name":"RSI rebound","rule":"Buy when 7-bar RSI recovers above 30. Exit at 60 or higher.","cash":25.34537360765315,"shares":0,"basis":0,"entry":null,"equity":25.34537360765315,"peak":25.358052633939764,"drawdown":0.003096056368014688,"realized":0.3453736076531513,"wins":3,"closed":3,"curve":[25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25.02043962,24.99070949,25.00140989,25.11185317,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.09929724,25.04856358,25.03410546,25.12176613,25.2562815,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.24365336,25.35805263,25.34537361,25.34537361,25.34537361,25.34537361],"fills":[{"time":"Sample 11:15","side":"Buy","price":99.5814812,"qty":0.251050694,"reason":"RSI rebound entry","pnl":null},{"time":"Sample 11:35","side":"Sell","price":99.97700786,"qty":0.251050694,"reason":"RSI rebound exit","pnl":0.09929724},{"time":"Sample 13:20","side":"Buy","price":99.98927809,"qty":0.251019886,"reason":"RSI rebound entry","pnl":null},{"time":"Sample 13:40","side":"Sell","price":100.56435649,"qty":0.251019886,"reason":"RSI rebound exit","pnl":0.14435612},{"time":"Sample 15:35","side":"Buy","price":100.22824751,"qty":0.251861665,"reason":"RSI rebound entry","pnl":null},{"time":"Sample 15:40","side":"Sell","price":100.632121,"qty":0.251861665,"reason":"RSI rebound exit","pnl":0.10172025}],"pending":null,"start":935,"high":0,"net":0.34537361,"open":0},{"id":2,"name":"Breakout","rule":"Buy above the prior 10 highs on above-average volume. Exit below the prior five lows.","cash":24.945331579025503,"shares":0,"basis":0,"entry":null,"equity":24.945331579025503,"peak":25.19877061696019,"drawdown":0.01210763899908951,"realized":-0.05466842097449742,"wins":1,"closed":3,"curve":[25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,25,24.97488026,25.00219876,25.10686943,25.19877062,25.18868778,25.1165277,25.09163093,25.13270098,25.14184725,25.05067921,24.92425653,24.91179441,24.91179441,24.91179441,24.91179441,24.91179441,24.91179441,24.91179441,24.91179441,24.91179441,24.91179441,24.91179441,24.91179441,24.91179441,24.893673,24.91419452,25.01851746,25.13243629,25.15409154,25.09948801,25.07641728,25.1251517,25.15937998,25.09391801,24.97201956,24.95953355,24.95953355,24.95953355,24.95953355,24.95953355,24.95953355,24.95953355,24.95953355,24.95953355,24.95953355,24.95953355,24.95953355,24.95953355,24.94667831,24.95781048,24.94533158],"fills":[{"time":"Sample 11:45","side":"Buy","price":100.82728872,"qty":0.247948747,"reason":"Breakout entry","pnl":null},{"time":"Sample 12:40","side":"Sell","price":100.47154749,"qty":0.247948747,"reason":"30 min · no net gain","pnl":-0.08820559},{"time":"Sample 13:45","side":"Buy","price":100.94083047,"qty":0.246796011,"reason":"Breakout entry","pnl":null},{"time":"Sample 14:40","side":"Sell","price":101.1342661,"qty":0.246796011,"reason":"0.5% trailing exit","pnl":0.04773914},{"time":"Sample 15:45","side":"Buy","price":101.05005303,"qty":0.247001686,"reason":"Breakout entry","pnl":null},{"time":"Sample 15:55","side":"Sell","price":100.99255557,"qty":0.247001686,"reason":"Scheduled session exit","pnl":-0.01420197}],"pending":null,"start":945,"high":0,"net":-0.05466842,"open":0},{"id":3,"name":"VWAP reclaim","rule":"Buy a move back above session VWAP. Exit on a close below it.","cash":25.121642632090296,"shares":0,"basis":0,"entry":null,"equity":25.121642632090296,"peak":25.25765702020514,"drawdown":0.007943217677038428,"realized":0.12164263209029613,"wins":3,"closed":4,"curve":[25,25,25,25,25,25,25,25,25,25,25,25,24.972601,24.8622744,24.84984326,24.84984326,24.84984326,24.84984326,24.84984326,24.84984326,24.84984326,24.84984326,24.84984326,24.84984326,24.84984326,24.84984326,24.84984326,24.89030681,24.87772994,24.90494218,25.00920568,25.10074938,25.09070576,25.01882638,24.99402646,25.03493675,25.04404744,24.95323403,24.94075742,24.94075742,24.94075742,24.94075742,24.94075742,24.94075742,24.94075742,24.94075742,24.94075742,24.94075742,24.94075742,24.94075742,24.94075742,24.99660603,24.99091214,25.01151382,25.11624427,25.23060809,25.25234792,25.1975311,25.17437025,25.22329503,25.25765702,25.19193935,25.06956473,25.05702995,25.05702995,25.05702995,25.05702995,25.05702995,25.05702995,25.05702995,25.05702995,25.05702995,25.05702995,25.05702995,25.05702995,25.12338329,25.12299889,25.13420974,25.12164263],"fills":[{"time":"Sample 10:25","side":"Buy","price":100.90394066,"qty":0.247760393,"reason":"VWAP reclaim entry","pnl":null},{"time":"Sample 10:35","side":"Sell","price":100.29788439,"qty":0.247760393,"reason":"VWAP reclaim exit","pnl":-0.15015674},{"time":"Sample 11:40","side":"Buy","price":100.61306978,"qty":0.246984246,"reason":"VWAP reclaim entry","pnl":null},{"time":"Sample 12:35","side":"Sell","price":100.98116677,"qty":0.246984246,"reason":"0.5% trailing exit","pnl":0.09091416},{"time":"Sample 13:40","side":"Buy","price":100.66497116,"qty":0.247760041,"reason":"VWAP reclaim entry","pnl":null},{"time":"Sample 14:40","side":"Sell","price":101.1342661,"qty":0.247760041,"reason":"0.5% trailing exit","pnl":0.11627253},{"time":"Sample 15:40","side":"Buy","price":100.73280346,"qty":0.248747469,"reason":"VWAP reclaim entry","pnl":null},{"time":"Sample 15:55","side":"Sell","price":100.99255557,"qty":0.248747469,"reason":"Scheduled session exit","pnl":0.06461268}],"pending":null,"start":940,"high":0,"net":0.12164263,"open":0},{"id":4,"name":"Buy & hold","rule":"Benchmark. Buy at the first open and keep the shares through the comparison.","cash":8.871821322031792e-8,"shares":0.251139028,"basis":24.999999911281787,"entry":99.54645484763837,"equity":25.4756411353589,"peak":25.602124623046457,"drawdown":0.02261155218770272,"realized":0,"wins":0,"closed":0,"curve":[25,25.11390289,25.24029953,25.27420515,25.25320901,25.28482995,25.38457165,25.44970862,25.40742427,25.32042476,25.29537025,25.32825354,25.31314504,25.20131394,25.07736815,25.04057244,25.06488649,25.0424278,24.94635586,24.87425121,24.90818662,24.99629833,25.02924329,24.9995027,25.01020687,25.12068901,25.25524102,25.30901287,25.29622443,25.32389443,25.42991186,25.52299551,25.51278294,25.4396944,25.41447729,25.45607578,25.46533973,25.37299866,25.24494934,25.19037393,25.20700616,25.18990655,25.09055179,24.99283912,24.99435338,25.06658111,25.09866087,25.06045246,25.04598747,25.13368975,25.26826896,25.33751338,25.33174184,25.35262449,25.45878326,25.57470679,25.59674312,25.5411787,25.51770198,25.567294,25.60212462,25.53551068,25.41146711,25.34389908,25.35429046,25.34539182,25.24913416,25.13173608,25.10168711,25.15510151,25.18473267,25.1392355,25.09922364,25.15864542,25.28529579,25.36492972,25.36454162,25.37586026,25.47564114],"fills":[{"time":"Sample 09:30","side":"Buy","price":99.54645485,"qty":0.251139028,"reason":"First available open","pnl":null}],"pending":null,"start":570,"high":0,"net":0.47564114,"open":0.47564114}],"sample":true};
let returnToLab=false,labMode='labReplay',labSeq=0,selection=null;
const palette=['#8ceac7','#c3abff','#ffba76','#7fc6ff','#f59abb'];
const pct=n=>(n>0?'+':'')+(n*100).toFixed(2)+'%';
function plotLab(data){
 const svg=$('curves');svg.replaceChildren();
 const add=(type,attrs)=>{
  const el=document.createElementNS(svg.namespaceURI,type);
  for(const [key,value] of Object.entries(attrs))el.setAttribute(key,value);
  svg.append(el);return el;
 };
 const values=data.books.flatMap(b=>b.curve);
 const range=Math.max(.01,...values.map(x=>Math.abs(x-25)));
 for(const k of [1,0,-1]){
  const y=69-k*57;
  add('line',{x1:49,x2:339,y1:y,y2:y,stroke:k?'#413c51':'#807491'});
  add('text',{x:0,y:y+3,fill:'#d4cce5','font-size':10}).textContent=pct(k*range/25);
 }
 for(const b of data.books.slice().sort((a,b)=>(a.id===selection)-(b.id===selection))){
  const points=b.curve.map((v,i)=>[49+i*290/Math.max(1,b.curve.length-1),69-(v-25)*57/range].join(',')).join(' ');
  add('polyline',{points,fill:'none',stroke:palette[b.id],'stroke-width':b.id===selection?2.6:1.35,'stroke-dasharray':b.id===4?'5 3':'none'});
 }
}
function labDips(labels,b){
 const dips=new Map();
 let start;
 for(const f of b.fills){
  const i=labels.indexOf(f.time);
  if(i<1)continue;
  if(f.side==='Buy')start={i,f};
  else if(f.side==='Sell'&&start){
   const base=b.curve[start.i-1],low=Math.min(base,...b.curve.slice(start.i,i+1));
   dips.set(f,Math.max(0,base-low));start=null;
  }
 }
 if(start){
  const base=b.curve[start.i-1];
  dips.set(start.f,Math.max(0,base-Math.min(...b.curve.slice(start.i))));
 }
 return dips;
}
function drawLab(data){
 show('labBody');
 $('labInstrument').textContent=data.sample?'Fictional demo':'GLD · '+(labMode==='labReplay'?'Replay':'Forward');
 $('labDates').textContent=data.sample?'One invented session':data.first+' → '+data.last+' · '+data.complete+'/5 sessions complete';
 $('through').textContent=data.labels.length>1?'Last bar · '+data.labels.at(-1)+' ET':'Waiting for first completed bar';
 const ranked=data.books.slice().sort((a,b)=>b.net-a.net);
 selection??=ranked[0].id;
 const buttons=[];
 function select(b){
  selection=b.id;plotLab(data);
  buttons.forEach((button,i)=>button.setAttribute('aria-pressed',i===selection));
  $('portfolio').textContent=b.name+' · '+money(b.equity);
  $('rule').textContent=b.rule;
  $('stats').textContent='Net '+money(b.net)+' · Realized '+money(b.realized)+' · Open '+money(b.open)+' · Cash '+money(b.cash)+' · '+(b.closed?Math.round(100*b.wins/b.closed)+'% wins':'No closed trades')+(b.id===4?'':' · '+money(b.net-data.books[4].net)+' vs hold')+(b.pending?' · Pending '+b.pending:'');
  const dips=labDips(data.labels,b);
  let peak=25,drop=0;
  for(const v of b.curve){peak=Math.max(peak,v);drop=Math.max(drop,peak-v)}
  $('stats').textContent+=' · Portfolio peak drop '+jMoney(drop)+' · Dips measured at bar closes';
  $('ledgerTitle').textContent='Trade history · '+b.fills.length+' fills';
  $('ledger').replaceChildren();
  for(const f of b.fills.slice().reverse()){
   const row=document.createElement('p');
   row.textContent=f.time+' ET · '+f.side+' '+f.qty+' @ '+money(f.price)+' · '+f.reason+(f.pnl==null?'':' · P&L '+money(f.pnl));
   if(dips.has(f))row.textContent+=' · Worst dip '+jMoney(dips.get(f));
   $('ledger').append(row);
  }
 }
 $('labList').replaceChildren();
 for(const b of ranked){
  const btn=document.createElement('button');btn.className='rank';buttons[b.id]=btn;
  for(const [i,label] of [b.name,pct(b.net/25),pct(b.drawdown).replace('+',''),b.closed].entries()){
   const span=document.createElement('span');span.textContent=label;
   if(!i)span.style.color=palette[b.id];
   btn.append(span);
  }
  btn.onclick=()=>select(b);$('labList').append(btn);
 }
 select(data.books[selection]);
}
// Prospective one-day SPY simulation; never uses desk order actions.
let stockOpenBusy=false,stockOpenData=null,stockOpenArchived=null,stockOpenHistoryBefore=null,stockOpenHistoryBusy=false,stockOpenHistorySeq=0;
const stockJournalClock=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'});
const stockJournalLabel=code=>({bar_gap:'Missing opening-window bars',ai_hold:'AI chose hold',ai_not_scheduled:'AI not scheduled',quote_stale:'Stale quote',position_open:'Holding position',vwap_trend:'VWAP trend rejected',vwap_retest:'VWAP retest rejected',vwap_rejection:'VWAP confirmation rejected',no_signal:'No entry signal',regime_no_signal:'Routed strategy did not signal',benchmark:'No-trade benchmark',entry:'Virtual entry',exit:'Virtual exit',window_exit:'Window exit'}[code]||String(code).replace(/_/g,' '));
const stockJournalStudy=()=>stockOpenArchived||stockOpenData?.study;
function stockOpenJournalRender(study){
 $('stockOpenJournalTitle').textContent='Decision journal'+(study?' · '+study.date:'')+(stockOpenArchived?' (archived)':'');
 $('stockOpenHistoryCurrent').hidden=!stockOpenArchived;
 const rows=Array.isArray(study?.journal)?study.journal:[];
 const session=rows.filter(r=>r.phase==='session');
 const elapsed=study?.status==='complete'||study?.status==='incomplete'?120:session.length?Math.max(...session.map(r=>r.minute))-510+1:0;
 const absent=Math.max(0,elapsed-session.length);
 $('stockOpenJournalCoverage').textContent=rows.length?
  session.length+' recorded decision minutes'+(rows.length>session.length?' · '+(rows.length-session.length)+' closing checks':'')+(absent?' · '+absent+' elapsed minutes unrecorded (no inferred reasons)':'')+' · First recorded '+stockJournalClock.format(rows[0].at)+' CT.':
  'No minute-by-minute decisions recorded yet. Earlier V76.6 observations cannot be reconstructed.';
 $('stockOpenJournalContent').hidden=!rows.length;
 if(!rows.length)return;
 const select=$('stockOpenJournalPortfolio'),chosen=select.value;
 select.replaceChildren();
 for(const p of study.portfolios){const option=document.createElement('option');option.value=p.id;option.textContent=p.name;select.append(option)}
 if(study.portfolios.some(p=>p.id===chosen))select.value=chosen;
 const id=select.value,counts=new Map();
 for(const r of rows){const d=r.decisions?.[id];if(d)counts.set(d.code,(counts.get(d.code)||0)+1)}
 const ordered=[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
 $('stockOpenJournalCounts').replaceChildren();
 for(const [code,n] of ordered)item('stockOpenJournalCounts',stockJournalLabel(code),String(n),'Recorded checks');
 const filter=$('stockOpenJournalFilter'),prior=filter.value;filter.replaceChildren();
 for(const [code,name] of [['','All reasons'],...ordered.map(([c])=>[c,stockJournalLabel(c)])]){const option=document.createElement('option');option.value=code;option.textContent=name;filter.append(option)}
 if(counts.has(prior))filter.value=prior;
 $('stockOpenJournalRows').replaceChildren();
 for(const r of [...rows].reverse()){
  const d=r.decisions?.[id];if(!d||filter.value&&d.code!==filter.value)continue;
  const context=[d.detail,d.aiReason&&d.aiReason!==d.detail?'AI: '+d.aiReason:null,r.bars?'Bars '+r.bars.actual+'/'+r.bars.expected:null,r.quote?.spreadBps!=null?'Spread '+r.quote.spreadBps.toFixed(2)+' bps':null].filter(Boolean).join(' · ');
  item('stockOpenJournalRows',stockJournalClock.format(r.at)+' CT',stockJournalLabel(d.code),context);
 }
}
$('stockOpenJournalPortfolio').onchange=()=>{$('stockOpenJournalFilter').value='';stockOpenJournalRender(stockJournalStudy())};
$('stockOpenJournalFilter').onchange=()=>stockOpenJournalRender(stockJournalStudy());
$('stockOpenJournalExport').onclick=()=>{const s=stockJournalStudy();if(!s?.journal?.length)return;downloadStudyJSON({journalVersion:1,date:s.date,symbol:s.symbol,status:s.status,journalStartedAt:s.journalStartedAt,observed:s.observed,missed:s.missed,portfolios:s.portfolios.map(({id,name})=>({id,name})),journal:s.journal},'traderprep-stock-journal-'+s.date+'.json')};
function stockOpenHistoryControls(){
 const enabled=!!(connected&&ready&&token&&stockOpenData?.journalHistoryVersion===1&&!stockOpenHistoryBusy);
 $('stockOpenHistoryLoad').disabled=!enabled;
 $('stockOpenHistoryDate').disabled=!enabled||$('stockOpenHistoryDate').options.length<=1;
 $('stockOpenHistoryOpen').disabled=!enabled||!$('stockOpenHistoryDate').value;
 $('stockOpenHistoryMore').hidden=!stockOpenHistoryBefore;
 $('stockOpenHistoryMore').disabled=!enabled;
}
function clearStockOpenHistory(){
 stockOpenHistorySeq++;stockOpenHistoryBusy=false;stockOpenArchived=null;stockOpenHistoryBefore=null;
 const select=$('stockOpenHistoryDate');select.replaceChildren(new Option('Choose an archived date',''));
 $('stockOpenHistoryMessage').textContent='';stockOpenHistoryControls();
}
async function stockOpenHistoryRequest(action,params={}){
 if(stockOpenHistoryBusy||!connected||!ready||!token||stockOpenData?.journalHistoryVersion!==1)return;
 const t=token,seq=++stockOpenHistorySeq;stockOpenHistoryBusy=true;stockOpenHistoryControls();$('stockOpenHistoryMessage').textContent='Loading…';
 try{
  const d=await api(action,params);
  if(seq!==stockOpenHistorySeq||t!==token||!connected||!ready)return;
  if(d.journalHistoryVersion!==1)throw Error('Journal history unavailable.');
  if(action==='stockOpenHistory'){
   const select=$('stockOpenHistoryDate');if(!params.before)select.replaceChildren(new Option('Choose an archived date',''));
   for(const entry of d.entries||[])if(!Array.from(select.options).some(o=>o.value===entry.date))select.append(new Option(entry.date+' · '+entry.status+' · '+entry.journalMinutes+' recorded minutes',entry.date));
   stockOpenHistoryBefore=d.nextBefore||null;
   $('stockOpenHistoryMessage').textContent=select.options.length>1?'Choose a saved date.':'No previous trials archived yet.';
  }else{
   stockOpenArchived=d.archive;
   $('stockOpenHistoryMessage').textContent='Viewing archived journal: '+d.archive.date+'. Live trial results above are unchanged.';
   stockOpenJournalRender(stockJournalStudy());
  }
 }catch(e){if(seq===stockOpenHistorySeq&&t===token)$('stockOpenHistoryMessage').textContent=e.message}
 finally{if(seq===stockOpenHistorySeq){stockOpenHistoryBusy=false;stockOpenHistoryControls()}}
}
$('stockOpenHistoryLoad').onclick=()=>stockOpenHistoryRequest('stockOpenHistory');
$('stockOpenHistoryMore').onclick=()=>{if(stockOpenHistoryBefore)stockOpenHistoryRequest('stockOpenHistory',{before:stockOpenHistoryBefore})};
$('stockOpenHistoryDate').onchange=stockOpenHistoryControls;
$('stockOpenHistoryOpen').onclick=()=>stockOpenHistoryRequest('stockOpenArchive',{date:$('stockOpenHistoryDate').value});
$('stockOpenHistoryCurrent').onclick=()=>{stockOpenHistorySeq++;stockOpenHistoryBusy=false;stockOpenArchived=null;$('stockOpenHistoryMessage').textContent='Viewing current trial.';stockOpenJournalRender(stockJournalStudy());stockOpenHistoryControls()};
function mergeStockOpenStatus(previous,d){
 if(!d.journalSync||!d.study)return d; // backward-compatible full response
 const {offset,total}=d.journalSync,base=previous?.study,rows=d.study.journal;
 if(!Number.isInteger(offset)||offset<0||!Number.isInteger(total)||!Array.isArray(rows)||offset+rows.length!==total)throw Error('Invalid journal update; refresh again.');
 if(offset&&(base?.date!==d.study.date||base?.registeredAt!==d.study.registeredAt||!Array.isArray(base.journal)||base.journal.length<offset))throw Error('Journal changed; refresh again.');
 return {...d,study:{...d.study,journal:[...(offset?base.journal.slice(0,offset):[]),...rows]}};
}
function stockOpenRender(d){
 const auth=!!(connected&&ready&&token);if(!auth){d=null;clearStockOpenHistory()}stockOpenData=d;const study=d?.study,active=study&&['registered','running'].includes(study.status);
 $('stockOpenStatus').textContent=!auth?'Connect to view the trial.':!d?'Checking trial…':study?study.date+' · '+study.status+' · SPY · $50 each':'No open trial registered.';
 $('stockOpenModel').textContent=d?'Configured AI model: '+d.model:'';
 $('stockOpenRegister').disabled=!auth||!d||!!active||stockOpenBusy;
 $('stockOpenAI').disabled=!auth||!d||!!active||stockOpenBusy||d?.model!=='gpt-6-luna';
 if(!auth||!d||active||d?.model!=='gpt-6-luna')$('stockOpenAI').checked=false;
 $('stockOpenRefresh').disabled=!auth||stockOpenBusy;
 $('stockOpenCancel').hidden=!active;$('stockOpenCancel').disabled=stockOpenBusy;
 $('stockOpenCheckModel').disabled=!auth||stockOpenBusy||d?.model!=='gpt-6-luna';
 $('stockOpenResults').hidden=!study;
 stockOpenHistoryControls();
 if(!study)return;
 stockOpenJournalRender(stockJournalStudy());
 $('stockOpenCoverage').textContent=[study.observed+' observed quote minutes / 120',study.missed+' failed quote minutes',study.barsAvailable+' completed bars',study.ai?study.aiAttempts+' AI attempts · estimated '+Number(study.aiCost||0).toFixed(6)+' USD'+(study.aiUnknown?' · '+study.aiUnknown+' unknown cost':''):'AI shadow off',study.note].filter(Boolean).join(' · ');
 $('stockOpenRanking').replaceChildren();
 for(const p of study.portfolios){
  item($('stockOpenRanking'),p.name,p.net===null?'Unresolved':money(p.net),'Drawdown '+money(p.drawdown)+' · '+p.trades.length+' closed · '+p.signals+' signals'+(p.position?' · virtual position open':'')+(p.reserve?' · reserve '+money(p.reserve):''));
  if(p.trades.length){const dt=document.createElement('details'),title=document.createElement('summary');title.textContent=p.name+' trade history';dt.append(title);
   for(const t of p.trades)item(dt,t.reason,money(t.net),stamp(t.entryAt)+' → '+stamp(t.exitAt));$('stockOpenRanking').append(dt);}
 }
}
async function stockOpenRequest(action,params={}){
 if(stockOpenBusy||!connected||!ready||!token)return;
 const sessionToken=token;stockOpenBusy=true;stockOpenRender(stockOpenData);$('stockOpenMessage').textContent='';
 try{
  const previous=stockOpenData,study=previous?.study;
  const cursor=action==='stockOpenStatus'&&study&&Array.isArray(study.journal)?{date:study.date,registeredAt:study.registeredAt,count:study.journal.length}:null;
  let d=await api(action,cursor?{...params,cursor}:params);
  if(token!==sessionToken||!connected||!ready)return;
  if(d.stockOpenVersion!==1)throw Error('V76.6 backend update required.');
  if(d.modelCheck){$('stockOpenMessage').textContent='Luna synthetic check passed · estimated '+(d.usage?.cost==null?'cost unknown':Number(d.usage.cost).toFixed(6)+' USD');}
  else {
   try{stockOpenData=mergeStockOpenStatus(previous,d)}
   catch(e){
    if(action!=='stockOpenStatus'||!cursor)throw e;
    d=await api('stockOpenStatus');if(token!==sessionToken||!connected||!ready)return;
    stockOpenData=mergeStockOpenStatus(null,d);
   }
   if(action==='stockOpenRegister'){clearStockOpenHistory()}
  }
 }catch(e){$('stockOpenMessage').textContent=e.message}
 finally{stockOpenBusy=false;stockOpenRender(stockOpenData);}
}
$('stockOpenRefresh').onclick=()=>stockOpenRequest('stockOpenStatus');
$('stockOpenRegister').onclick=()=>{const includeAI=$('stockOpenAI').checked;if(confirm('Register the next weekday SPY open trial? No broker orders.'+(includeAI?' Includes up to 24 metered OpenAI calls.':' No AI calls.')))stockOpenRequest('stockOpenRegister',{confirm:true,includeAI});};
$('stockOpenCancel').onclick=()=>{if(confirm('Stop this virtual trial? Open virtual positions will be unresolved and the date cannot be restarted.'))stockOpenRequest('stockOpenCancel');};
$('stockOpenCheckModel').onclick=()=>{if(confirm('Send one synthetic Luna request? This uses your OpenAI API balance but no broker or market data.'))stockOpenRequest('stockOpenModelCheck',{confirm:true});};
setInterval(()=>{if(currentPage==='lab'&&labKind==='stocks'&&connected&&ready&&!document.hidden)stockOpenRequest('stockOpenStatus')},60000);

async function loadLab(){
 if(connected&&ready&&token)stockOpenRequest('stockOpenStatus');else {stockOpenData=null;stockOpenRender(null);}
 const seq=++labSeq,auth=connected&&ready&&!!token;
 const replay=labMode==='labReplay';
 $('replay').setAttribute('aria-pressed',replay);$('forward').setAttribute('aria-pressed',!replay);
 $('labConnect').hidden=auth;$('labReload').hidden=!auth;
 hide('labBody');
 if(!auth){
  $('labStatus').textContent=replay?'Preview only · Invented prices. Sign in for market data.':'Sign in to see the five-session forward test.';
  if(replay)drawLab(labSample);return;
 }
 $('labStatus').textContent='Checking completed bars…';
 try{
  const data=await api(labMode);
  if(seq!==labSeq)return;
  $('labStatus').textContent=[data.warning,data.empty?data.empty+' missing sessions':'',data.gaps?data.gaps+' data gaps':'',data.labels.length===1?'Waiting for the first session':'IEX · Simulated fills only','Synced '+stamp(data.updated)].filter(Boolean).join(' · ');
  drawLab(data);
 }catch(e){if(seq===labSeq)$('labStatus').textContent=e.message}
}
function openLab(){navigate('lab')}
$('labOpen').onclick=openLab;
$('labClose').onclick=()=>navigate('autopilot');
$('labConnect').onclick=()=>{
 if(!connected&&!change(true))return;
 if(connected){returnToLab=true;returnToJournal=false;navigate('autopilot')}
};
$('replay').onclick=()=>{selection=null;labMode='labReplay';loadLab()};
$('forward').onclick=()=>{selection=null;labMode='labForward';loadLab()};
$('labReload').onclick=loadLab;
setInterval(()=>{if(currentPage==='lab'&&labKind==='stocks'&&connected&&ready&&labMode==='labForward'&&!document.hidden)loadLab()},300000);
// Futures requests have their own state and never invoke paper-order actions.
const originalTickDefaults=Object.freeze({fixedStop:12,fixedTarget:24,atrMin:8,atrMax:24,atrMultiplier:1.5,atrRewardRatio:2,crtMaxStop:24,crtMaxTarget:0,maxDailyLoss:50,maxTrades:3});
const tickDefaults=Object.freeze({...originalTickDefaults,atrMin:12,atrMax:32,atrMultiplier:2});
// V75.5 starts with Preset A; older browser defaults cannot silently override it.
const tickStorageKey='traderprep.futures.tickSettings.v2';
const tickKeys=Object.keys(tickDefaults);
function validateTickSettings(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!tickKeys.includes(k)))throw Error('Invalid tick settings.');
 const v={...tickDefaults,...value};
 for(const [key,min,max] of [['fixedStop',1,200],['fixedTarget',1,400],['atrMin',1,200],['atrMax',1,200],['crtMaxStop',1,200],['crtMaxTarget',0,400],['maxDailyLoss',1,1000],['maxTrades',1,10]])if(!Number.isInteger(v[key])||v[key]<min||v[key]>max)throw Error('Check '+key+' limit.');
 if(v.atrMin>v.atrMax||!Number.isFinite(v.atrMultiplier)||v.atrMultiplier<.25||v.atrMultiplier>4||!Number.isFinite(v.atrRewardRatio)||v.atrRewardRatio<.5||v.atrRewardRatio>4||v.atrMax*v.atrRewardRatio>400)throw Error('Check ATR bounds, multiplier and target ratio (target at most 400 ticks).');
 return v;
}
function sameTickSettings(a,b){try{return JSON.stringify(validateTickSettings(a))===JSON.stringify(validateTickSettings(b))}catch{return false}}
function tickText(value){const v=validateTickSettings(value??tickDefaults);return 'Fixed '+v.fixedStop+'/'+v.fixedTarget+' ticks · ATR '+v.atrMin+'–'+v.atrMax+' ticks, '+v.atrMultiplier+'× ATR, '+v.atrRewardRatio+':1 target · CRT risk ≤ '+v.crtMaxStop+' ticks, '+(v.crtMaxTarget?'target ≤ '+v.crtMaxTarget+' ticks' :'structural target uncapped')+' · $'+v.maxDailyLoss+' daily loss gate · '+v.maxTrades+' trades/session'}
let tickSettings={...tickDefaults};
try{const saved=localStorage.getItem(tickStorageKey);if(saved)tickSettings=validateTickSettings(JSON.parse(saved))}catch{}
function gateWarning(v){
 const max=Math.max(v.fixedStop,v.atrMax,v.crtMaxStop);
 const contracts=['MES','MNQ','MYM','M2K'].filter(p=>(max+1)*(p==='MES'?1.25:.5)+2>=v.maxDailyLoss);
 return contracts.length?'Loss gate may override the widest configured stop on '+contracts.join(', ')+'. Prior losses can trigger it sooner.':'The modeled loss gate may still override stops after prior session losses.';
}
function renderTickSettings(){for(const k of tickKeys)$('tick_'+k).value=tickSettings[k];$('tickSettingsSummary').textContent=tickText(tickSettings);$('campaignTickPreview').textContent='New study: '+tickText(tickSettings);$('futuresTickPreview').textContent='New replay: '+tickText(tickSettings);$('tickGateWarning').textContent=gateWarning(tickSettings)}
function saveTickSettings(reset=false){
 if(futuresBusy||batchRunning){$('tickSettingsStatus').textContent='Finish or stop the current historical request first.';return}
 try{
  const next=reset==='original'?{...originalTickDefaults}:reset?{...tickDefaults}:validateTickSettings(Object.fromEntries(tickKeys.map(k=>[k,$('tick_'+k).value.trim()===''?NaN:Number($('tick_'+k).value)])));
  tickSettings=next;let saved=true;try{localStorage.setItem(tickStorageKey,JSON.stringify(next))}catch{saved=false}
  clearFuturesQuote();clearCampaignQuote();renderTickSettings();$('tickSettingsStatus').textContent=saved?'Saved on this browser. New studies and replays use these settings. Existing studies are unchanged.':'Applied for this session; browser storage unavailable. Existing studies are unchanged.';
 }catch(e){$('tickSettingsStatus').textContent=e.message}
}
let labKind='futures',futuresView='intelligence',futuresSeq=0,futuresBusy=false,futuresConfigured=false,futuresQuote=null,futuresResult=null,futuresDailyLimit=null,futuresDailyBudget=null,futuresCache=null,futuresProviderReady=false;
const futuresFields=['futuresProduct','futuresStart','futuresEnd'];
function futuresControls(){
 const auth=connected&&ready&&!!token;
 $('futuresSignIn').hidden=auth;$('directorV2Connect').hidden=auth;$('futuresCacheConnect').hidden=auth;
 $('futuresCacheToggle').disabled=!auth||!futuresCache||futuresBusy||batchRunning;
 $('futuresCacheCheck').disabled=!auth||futuresBusy||batchRunning;$('futuresCheck').disabled=!auth||futuresBusy;
 $('futuresEstimate').disabled=!auth||!futuresConfigured||futuresBusy;
 $('futuresDownload').disabled=!auth||!futuresConfigured||futuresBusy||!futuresQuote;
 for(const id of futuresFields)$(id).disabled=futuresBusy;
 campaignControls();
}
function clearFuturesQuote(){futuresQuote=null;hide('futuresApproval');$('futuresQuoteText').textContent='';futuresControls()}
function resetFutures(){
 resetResearchAudit();
 directorV2Seq++;directorV2Job=null;directorV2Preflight=null;directorV2Data=null;$('directorV2MnqRisk').value='18.5';$('directorV2Risk').textContent='';directorV2Busy=false;$('directorV2Results').replaceChildren();$('directorV2Sources').replaceChildren();$('directorV2Status').textContent='Connect and refresh to see the expanded director.';$('directorV2Budget').textContent='';directorV2Controls();
 directorSeq++;directorJob=null;directorBusy=false;$('directorResults').replaceChildren();$('directorStatus').textContent='Connect and refresh to see the director.';$('directorBudget').textContent='';directorControls();
 discoverySeq++;discoveryJob=null;discoveryBusy=false;$('discoveryResults').replaceChildren();$('discoveryStatus').textContent='Connect and refresh to see the research campaign.';discoveryControls();
 futuresSeq++;futuresBusy=false;futuresConfigured=false;futuresDailyLimit=null;futuresDailyBudget=null;futuresCache=null;futuresProviderReady=false;renderCache(null);resetCampaign();clearFuturesQuote();
 hide('futuresResults');futuresResult=null;$('futuresRanking').replaceChildren();$('futuresLedger').replaceChildren();$('futuresCurve').replaceChildren();
 for(const id of ['futuresMessage','futuresStatusText','futuresBudget','futuresWindow','futuresNet','futuresDip','futuresEquity','futuresTrades','futuresCosts','futuresGaps','futuresBaseline','futuresResultSymbol'])$(id).textContent='';
}
function renderCache(cache){
 if(cache&&typeof cache.enabled==='boolean'&&Number.isInteger(cache.count)&&Number.isInteger(cache.capacity)){futuresCache=cache;}
 const c=futuresCache;
 $('futuresCacheStatus').textContent=!c?'Check lab status to view the private cache.':(c.enabled?'Retention enabled':'Retention disabled')+' · '+c.count+' / '+c.capacity+' saved windows'+(c.count>=c.capacity?' · Full: new downloads will not be retained.':'')+(!c.enabled&&c.count?' · Purge incomplete; retry clearing.':'');
 $('futuresCacheToggle').textContent=c?.enabled||c?.count?'Disable & clear cache':'Enable private cache';
}
async function toggleFuturesCache(){
 if(!futuresCache||futuresBusy||batchRunning||!connected||!ready||!token)return;
 const enabled=!futuresCache.enabled&&!futuresCache.count;
 if(!confirm(enabled?'Enable private market-data retention? Confirm your Databento dataset terms permit personal/internal storage and reuse. Validated historical windows will be stored privately on the Worker (up to 500); never included in report exports. Earlier downloads cannot be recovered.':'Disable retention and permanently clear all cached market data? Saved studies stay intact. Future replays may require a new approved download.'))return;
 clearCampaignQuote();clearFuturesQuote();const seq=++futuresSeq;futuresBusy=true;futuresControls();
 try{const d=await api('futuresCacheConfigure',{strategyRevision:9,enabled,confirm:true});if(seq!==futuresSeq)return;renderCache(d.cache);futuresConfigured=futuresProviderReady||futuresCache?.enabled===true;}
 catch(e){if(seq===futuresSeq){$('futuresCacheStatus').textContent=e.message+' Check lab status before retrying.';futuresCache=null}}
 finally{if(seq===futuresSeq){futuresBusy=false;futuresControls()}}
}
$('futuresCacheToggle').onclick=toggleFuturesCache;
 $('futuresCacheCheck').onclick=futuresStatus;
function futuresBudgetText(d){
 if(d.cache)renderCache(d.cache);
 if(Number.isInteger(d.limits?.maxDownloadsPerDay)&&d.limits.maxDownloadsPerDay>0)futuresDailyLimit=d.limits.maxDownloadsPerDay;
 if(Number.isFinite(d.limits?.maxEstimatedPerDay)&&d.limits.maxEstimatedPerDay>0)futuresDailyBudget=d.limits.maxEstimatedPerDay;
 const text='UTC daily reserved estimates: '+Number(d.estimatedReserved||0).toFixed(4)+' / '+(futuresDailyBudget?.toFixed(2)??'—')+' USD · '+(d.downloads||0)+' / '+(futuresDailyLimit??'—')+' downloads. Not actual charges.';
 $('futuresBudget').textContent=text;$('campaignBudget').textContent=text;
}
async function futuresStatus(){
 if(futuresBusy)return;
 if(!(connected&&ready&&token)){$('futuresStatusText').textContent='Connect the paper desk for private historical data access.';futuresControls();return}
 const seq=++futuresSeq;futuresBusy=true;futuresConfigured=false;clearFuturesQuote();
 $('futuresStatusText').textContent='Checking historical lab…';
 try{const d=await api('futuresStatus');if(seq!==futuresSeq)return;
  if(d.futuresVersion!==1||d.comparisonVersion!==1||d.strategyRevision!==9||![100,1000].includes(d.limits?.maxStudySessions)||d.limits?.maxBatchSessions!==30)throw Error('V76.5 futures backend update required.');
  futuresProviderReady=d.configured===true;futuresConfigured=futuresProviderReady||d.cache?.enabled===true;campaignAvailable=d.campaignVersion===1;forwardAvailable=d.forwardStudyVersion===1;
  studyAutomationAvailable=d.studyAutomationVersion===1&&d.limits?.maxStudySessions===1000&&d.maxStudyCents===10000;
  for(const option of $('campaignCount').options)if(Number(option.value)>100)option.disabled=!studyAutomationAvailable;
  if(!studyAutomationAvailable&&Number($('campaignCount').value)>100)$('campaignCount').value='100';
  futuresBudgetText(d);
  $('futuresStatusText').textContent=d.configured===true?'Historical lab available · Worker key configured (provider access not yet tested).':d.cache?.enabled?'Private cache available; key missing for new downloads.':'Databento key missing in Cloudflare.';
 }catch(e){if(seq===futuresSeq)$('futuresStatusText').textContent=e.message}
 finally{if(seq===futuresSeq){futuresBusy=false;futuresControls();if(campaignMode&&campaignAvailable)listCampaigns()}}
}
function selectLab(kind,section='research'){
 if(batchRunning){batchStop=true;}
 labKind=kind;if(kind==='futures')futuresView=section;labSeq++;selection=null;
 $('stockLabTab').setAttribute('aria-pressed',kind==='stocks');
 for(const [id,key] of [['futuresIntelTab','intelligence'],['futuresLabTab','research'],['futuresResultsTab','results'],['futuresTradeTab','trades'],['futuresPracticeTab','practice'],['futuresToolsTab','tests'],['futuresArchiveTab','archive']])$(id).setAttribute('aria-pressed',kind==='futures'&&section===key);
 $('stockLabPage').hidden=kind!=='stocks';$('futuresLabPage').hidden=kind!=='futures';
 $('researchOverview').hidden=futuresView!=='intelligence';$('practicePanel').hidden=futuresView!=='practice';$('directorV2Panel').hidden=futuresView!=='research';$('researchAuditPanel').hidden=!['results','trades'].includes(futuresView);$('researchIntel').hidden=futuresView!=='results';$('researchTradeHistory').hidden=futuresView!=='trades';$('researchAuditTitle').textContent=futuresView==='results'?'Research results':'Trade history';$('futuresToolsPanel').hidden=futuresView!=='tests';$('futuresArchivePanel').hidden=futuresView!=='archive';
 loadSelectedLab();if(kind==='futures'&&['results','trades'].includes(section)&&!researchAuditChoices.length&&!researchAuditBusy)loadResearchAudit();window.scrollTo(0,0);
}
let discoveryJob=null,discoveryBusy=false,discoverySeq=0;
function discoveryControls(){
 const auth=connected&&ready&&!!token, status=discoveryJob?.status;
 $('discoveryRefresh').disabled=!auth||discoveryBusy;
 $('discoveryStart').disabled=!auth||discoveryBusy||!!status&&status!=='insufficient-cache';
 $('discoveryPause').disabled=!auth||discoveryBusy||status!=='running';
 $('discoveryResume').disabled=!auth||discoveryBusy||status!=='paused';
 $('discoveryCancel').disabled=!auth||discoveryBusy||!['running','paused'].includes(status);
}
function renderDiscovery(data){
 if(data.discoveryVersion!==1)throw Error('V77 research backend not available yet.');
 discoveryJob=data.job;const target=$('discoveryResults');target.replaceChildren();
 if(!discoveryJob){$('discoveryStatus').textContent='No campaign registered. Start a zero-download campaign from the retained cache.';return}
 const j=discoveryJob;
 $('discoveryStatus').textContent=j.status.replaceAll('-',' ')+' · '+j.candidates+' hypotheses · $0 new data or AI-provider charges. '+(j.message||'');
 for(const p of j.products){
  const title=p.product+' · '+p.status.replaceAll('-',' '),detail=p.next+' / '+p.count+' windows processed · '+(p.excluded??0)+' excluded'+(p.selected?' · Frozen candidate: '+p.selected:'');
  item(target,title,detail,p.selected?'Historical candidate evaluation only':'Training uses fixed candidate grid; no strategy selected yet.');
  if(p.leaders?.length&&p.leaders.some(x=>x.trades))for(const [i,x] of p.leaders.slice(0,3).entries())item(target,'Training #'+(i+1)+' · '+x.id,money(x.pnl),x.trades+' trades · PF '+(x.profitFactor==null?'—':x.profitFactor.toFixed(2))+' · conservative daily score '+(x.score==null?'—':money(x.score)));
  if(p.selected)for(const [label,m] of [['Validation',p.validation],['Validation · stressed',p.validationStress],['Holdout',p.holdout],['Holdout · stressed',p.holdoutStress]])if(m?.sessions)item(target,label,money(m.pnl),m.trades+' trades · '+m.sessions+' sessions · max closing drawdown '+money(m.drawdown)+' · risk-limit overshoots '+m.overshoots);
 }
}
async function refreshDiscovery(action='futuresDiscoveryStatus'){
 if(discoveryBusy||!connected||!ready||!token){discoveryControls();return}
 const change=action!=='futuresDiscoveryStatus';
 if(change&&!confirm(action==='futuresDiscoveryStart'?'Register a cache-only discovery campaign? No paid downloads or orders will be made.':action==='futuresDiscoveryCancel'?'Cancel this frozen campaign? Its historical holdout cannot be reused by restarting.':'Confirm discovery campaign '+action.slice('futuresDiscovery'.length).toLowerCase()+'?'))return;
 const seq=++discoverySeq;discoveryBusy=true;discoveryControls();
 try{const params=change?{discoveryVersion:1,confirm:true,...(discoveryJob?{id:discoveryJob.id}:{})}:{};const d=await api(action,params);if(seq===discoverySeq)renderDiscovery(d)}
 catch(e){if(seq===discoverySeq)$('discoveryStatus').textContent=e.message}
 finally{if(seq===discoverySeq){discoveryBusy=false;discoveryControls()}}
}
$('discoveryRefresh').onclick=()=>refreshDiscovery();
for(const kind of ['Start','Pause','Resume','Cancel'])$('discovery'+kind).onclick=()=>refreshDiscovery('futuresDiscovery'+kind);
setInterval(()=>{if(currentPage==='lab'&&labKind==='futures'&&futuresView!=='intelligence'&&!document.hidden&&!futuresBusy&&!batchRunning)refreshDiscovery()},30000);
function loadSelectedLab(){if(labKind==='futures'&&['practice','intelligence'].includes(futuresView))return;if(labKind==='futures'){refreshDirectorV2();refreshDirector();refreshDiscovery();futuresControls();if(!futuresBusy&&(!futuresConfigured||campaignMode&&!campaignAvailable))futuresStatus();else if(campaignMode&&!futuresBusy)listCampaigns()}else loadLab()}
let directorJob=null,directorBusy=false,directorSeq=0;
function directorControls(){
 const auth=connected&&ready&&!!token,status=directorJob?.status;
 $('directorRefresh').disabled=!auth||directorBusy;
 $('directorStart').disabled=!auth||directorBusy||!!status&&status!=='insufficient-cache';
 $('directorPause').disabled=!auth||directorBusy||status!=='running';
 $('directorResume').disabled=!auth||directorBusy||status!=='paused';
 $('directorCancel').disabled=!auth||directorBusy||!['running','paused'].includes(status);
}
function renderDirector(data){
 if(data.directorVersion!==1)throw Error('V77.1 research director backend not available yet.');
 directorJob=data.job;const target=$('directorResults');target.replaceChildren();
 if(!directorJob){$('directorStatus').textContent='Waiting for the original V77 campaign to finish, or start the director.';$('directorBudget').textContent='';return}
 const j=directorJob,a=j.ai;
 $('directorStatus').textContent=j.status.replaceAll('-',' ')+' · '+(j.message||'Historical research only; no trading.');
 $('directorBudget').textContent='AI allowance '+money(a.maxCents/100)+' total · '+money(a.reservedCents/100)+' reserved · known usage estimate '+(a.estimatedCost==null?'unknown':'$'+a.estimatedCost.toFixed(4))+(a.attempts.some(x=>x.status!=='completed')?' (unconfirmed charges possible)':'')+' · '+a.attempts.length+'/6 attempts'+(a.blocked?' · AI paused; adaptive fallback active':'')+' · $0 new data charges';
 for(const p of j.products){
  const stage=p.phase.replaceAll('-',' '),next=p.phase==='training'?p.next+' / '+p.trainingCount+' training windows':p.next+' / '+p.count+' windows';
  item(target,p.product+' · '+stage,'Round '+p.round+'/3 · '+next,p.hypotheses+' new hypotheses registered · '+p.excluded+' excluded windows'+(p.selected?' · Frozen candidate: '+p.selected:''));
  const past=p.journal?.at(-1);if(past)item(target,'Latest research decision',past.source,past.analysis);
  if(p.leaders?.length)for(const [i,x] of p.leaders.slice(0,3).entries())item(target,'Candidate '+(i+1)+' · '+x.id,money(x.pnl),x.trades+' trades · '+x.sessions+' sessions · score '+(x.score==null?'—':money(x.score))+' · '+(x.rejections?.join(', ')||'Training gate passed'));
  if(p.baselines?.length){
   const d=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Legacy baseline diagnostics ('+p.baselines.length+')';d.append(summary);target.append(d);
   for(const b of p.baselines){const x=b.diagnostics||{};item(d,b.id,b.trades+' trades', 'Signals '+(x.discoveryRawSignals||0)+' · filter rejects '+(x.discoveryFilterRejected||0)+' · risk rejects '+(x.discoveryRiskRejected||0)+' · unfilled limits '+(x.limitExpiredUntouched||0)+' · eligible minutes '+(x.discoveryEligibleBars||0))}
  }
  if(p.selected)for(const [label,m] of [['Validation',p.validation],['Validation stressed',p.validationStress],['Holdout',p.holdout],['Holdout stressed',p.holdoutStress]])if(m?.sessions)item(target,label,money(m.pnl),m.trades+' trades · '+m.sessions+' sessions · risk overshoots '+m.overshoots);
  if(p.journal?.length){const d=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Experiment journal ('+p.journal.length+' rounds)';d.append(summary);target.append(d);for(const r of p.journal){item(d,'Round '+r.round,r.source,r.analysis);for(const x of r.summary||[])item(d,x.id,money(x.pnl),x.trades+' trades · '+(x.rejections.join(', ')||'Training gate passed'))}}
 }
}
async function refreshDirector(action='futuresDirectorStatus'){
 if(directorBusy||!connected||!ready||!token){directorControls();return}
 const change=action!=='futuresDirectorStatus';
 if(change&&!confirm(action==='futuresDirectorStart'?'Start a one-time cache-only director with a maximum $1 OpenAI allowance and no paid data downloads or orders?':action==='futuresDirectorCancel'?'Cancel the frozen director campaign? The budget and campaign cannot be reset.':'Confirm director '+action.slice('futuresDirector'.length).toLowerCase()+'?'))return;
 const seq=++directorSeq;directorBusy=true;directorControls();
 try{const d=await api(action,change?{directorVersion:1,confirm:true,...(directorJob?{id:directorJob.id}:{}),...(action==='futuresDirectorStart'?{maxCents:100}:{})}:{});if(seq===directorSeq)renderDirector(d)}
 catch(e){if(seq===directorSeq)$('directorStatus').textContent=e.message}
 finally{if(seq===directorSeq){directorBusy=false;directorControls()}}
}
$('directorRefresh').onclick=()=>refreshDirector();
for(const kind of ['Start','Pause','Resume','Cancel'])$('director'+kind).onclick=()=>refreshDirector('futuresDirector'+kind);
setInterval(()=>{if(currentPage==='lab'&&labKind==='futures'&&futuresView!=='intelligence'&&!document.hidden&&!futuresBusy&&!batchRunning)refreshDirector()},30000);
let directorV2Job=null,directorV2Preflight=null,directorV2Data=null,directorV2Busy=false,directorV2Seq=0;
const directorV2Risks=()=>({MES:43.25,MNQ:Number($('directorV2MnqRisk').value)});
const directorV2Fits=m=>m.tradableShare[directorV2Risks()[m.product]]>=.25;
const directorV2Ready=()=>(directorV2Preflight?.markets||[]).filter(m=>m.eligible&&directorV2Fits(m)).map(m=>m.product);
const directorV2Stopped=['paused','stalled','blocked'];
function directorV2Controls(){
 researchAuditControls();
 const auth=connected&&ready&&!!token,status=directorV2Job?.status;
 $('directorV2Setup').hidden=!!status||!auth;$('directorV2Start').hidden=!!status||!auth;
 $('directorV2Pause').hidden=status!=='running';$('directorV2Resume').hidden=!directorV2Stopped.includes(status);
 $('directorV2CancelDetails').hidden=!['running',...directorV2Stopped].includes(status);
 $('directorV2Connect').hidden=auth;
 $('directorV2Allowance').disabled=!auth||directorV2Busy||!!status;
 $('directorV2MnqRisk').disabled=!auth||directorV2Busy||!!status;
 $('directorV2Refresh').disabled=!auth||directorV2Busy;
 $('directorV2Start').disabled=!auth||directorV2Busy||!!status||!directorV2Ready().length;
 $('directorV2Pause').disabled=!auth||directorV2Busy||status!=='running';
 $('directorV2Resume').disabled=!auth||directorV2Busy||!directorV2Stopped.includes(status);
 $('directorV2Cancel').disabled=!auth||directorV2Busy||!['running',...directorV2Stopped].includes(status);
}
let directorV2OpenDetails=new Set();
function directorV2Details(target,title,key=title){const d=document.createElement('details'),summary=document.createElement('summary');d.dataset.researchDetail=key;d.open=directorV2OpenDetails.has(key);summary.textContent=title;d.append(summary);target.append(d);return d}
const directorV2Direction=d=>'Left after removing '+money(d.market)+' that trades in the same direction earned without a signal · t '+directorV2T(d.t);
const directorV2T=x=>x==null?'—':x.toFixed(2);
function renderDirectorV2(data){
 if(data.directorVersion!==2||!data.approvableRisk)throw Error('V77.2 research director backend not available yet.');
 directorV2Data=data;directorV2Job=data.job;directorV2Preflight=data.preflight??null;const sourceBox=$('directorV2Sources');sourceBox.replaceChildren();
 for(const x of data.researchNotes||[]){const a=document.createElement('a');a.textContent=x.title;a.href=x.url;a.target='_blank';a.rel='noopener noreferrer';const line=document.createElement('p');line.append(a,document.createTextNode(' — '+x.note));sourceBox.append(line)}
 const target=$('directorV2Results'),risk=data.tradingRisk;directorV2OpenDetails=new Set([...target.querySelectorAll('details[open][data-research-detail]')].map(d=>d.dataset.researchDetail));target.replaceChildren();
 $('directorV2Risk').textContent='Simulated trading limits, never changed by research: '+risk.contracts+' contract · planned loss per trade up to '+Object.entries(data.job?Object.fromEntries(data.job.products.map(p=>[p.product,p.maxTradeRisk])):directorV2Risks()).map(([k,v])=>money(v)+' '+k).join(' and ')+' · '+money(risk.maxDailyLoss)+' daily loss gate · '+risk.maxTrades+' trades a day.';
 const history=target=>{for(const m of data.ledger||[])if(m.trials)item(target,m.product+' experiment memory',m.trials+' ideas tested',m.campaigns.map(c=>'V'+c.version+': '+c.trials+' on '+c.from+' to '+c.to).join(' · ')+(m.evaluations.length?' · later dates already used '+m.evaluations.length+' time(s)':' · later dates unused'))};
 if(!directorV2Job){
  const f=directorV2Preflight;$('directorV2Status').textContent=f?.ready?'Ready. Check which markets will run, choose an allowance, then start.':f?.message||'Not ready yet.';$('directorV2Budget').textContent='';
  for(const m of f?.markets||[])item(target,m.product+' · '+(directorV2Ready().includes(m.product)?'will run':'will not run'),m.training+' / '+m.validation+' / '+m.holdout,'Complete training, validation and holdout windows from '+m.source+(m.unusable?' · '+m.unusable+' incomplete':'')+(m.reason?' · '+m.reason:'')+(m.eligible?' · '+Object.entries(m.tradableShare).sort((a,b)=>a[0]-b[0]).map(([k,v])=>'at '+money(Number(k))+' a trade, the tightest stop fits '+Math.round(v*100)+'% of the time').join(', '):''));
  history(target);return;
 }
 const j=directorV2Job,a=j.ai;
 $('directorV2Status').textContent=j.status.replaceAll('-',' ')+' · '+(j.message||'Historical research only; no trading.');
 $('directorV2Budget').textContent='AI allowance '+money(a.maxCents/100)+' total · '+money(a.reservedCents/100)+' reserved · known usage estimate '+(a.estimatedCost==null?'unknown':'$'+a.estimatedCost.toFixed(4))+(a.attempts.some(x=>x.status!=='completed')?' (unconfirmed charges possible)':'')+' · '+a.attempts.length+'/6 attempts'+(a.blocked?' · AI paused; adaptive fallback active':'')+' · $0 new data charges';
 for(const p of j.products){
  const stage=p.phase.replaceAll('-',' '),next=p.next+' / '+p.count+(['training','benchmark'].includes(p.phase)?' training windows':' windows');
  const progress=item(target,p.product+' · '+stage,'Round '+p.round+'/3 · '+next,p.hypotheses+' new hypotheses registered · '+p.trials+' ideas tested on this market so far · '+p.excluded+' excluded windows'+(p.selected?' · Frozen candidate: '+p.selected:'')+(p.rejections?.length?' · Not selected: '+p.rejections.join(', '):''));
  progress.classList.add('research-market');
  if(p.count>0&&['training','benchmark','validation','holdout','confirmation','calibrating'].includes(p.phase)){const bar=document.createElement('progress');bar.max=p.count;bar.value=Math.min(p.count,p.next);bar.setAttribute('aria-label',p.product+' '+stage+' progress');progress.append(bar)}
  if(p.phase==='insufficient-cache')progress.append(Object.assign(document.createElement('small'),{textContent:'No eligible cached windows. This campaign will not research this market.'}));
  const autopsy=x=>{const a=x.autopsy;if(!a||!x.trades)return '';return ' · gross proxy '+money(a.grossProxy)+' · fees '+money(x.fees??0)+' · modeled slippage '+money(a.slippage)+' · avg MAE '+money(a.mae/x.trades)+' · avg MFE '+money(a.mfe/x.trades)+' · losing trades with positive excursion '+a.losersWithMFE+' · exits '+Object.entries(a.exitReasons).map(([k,v])=>k+': '+v).join(', ')};
  for(const [label,rows] of [['Completed-round candidate',p.leaders],['Current round (provisional)',p.phase==='training'&&p.next<p.trainingCount?p.provisional:[]]])if(rows?.length){
   const heading=document.createElement('h3');heading.className='research-candidate-heading';heading.textContent=label==='Current round (provisional)'?'Current leaders · provisional':'Completed-round leaders';target.append(heading);
   for(const [i,x] of rows.slice(0,3).entries()){
    const family=x.id.split(':')[0].replace(/([a-z])([A-Z])/g,'$1 $2');
    const card=item(target,(i+1)+'. '+family.charAt(0).toUpperCase()+family.slice(1),money(x.pnl),x.trades+' trades · '+x.sessions+' sessions · '+(x.rejections?.join(', ')||'Training gate passed — not independently validated'));
    card.classList.add('research-candidate');card.querySelector('.row span').className=x.pnl<0?'down':'up';
    const detail=directorV2Details(card,'Strategy details',p.product+':'+x.id);item(detail,'Configuration',x.id,'t '+directorV2T(x.t)+' (luck alone could reach about '+directorV2T(p.luckT)+' after '+p.trials+' ideas)'+autopsy(x));
   }
  }
  const past=p.journal?.at(-1);if(past)item(directorV2Details(target,'Latest research decision',p.product+':decision'),'AI / rule proposal',past.source,past.analysis);
  if(p.underTraded)item(target,'Too few trades to rank',String(p.underTraded),'Listed in the journal. They cannot lead or be selected.');
  if(p.walkForward)item(target,'Walk-forward',money(p.walkForward.pnl),p.walkForward.trades+' trades · '+p.walkForward.folds.map((f,i)=>'Fold '+(i+1)+': '+(f.id?money(f.pnl):'stayed flat')).join(' · '));
  if(p.benchmark?.p!=null)item(target,'Random-entry benchmark',Math.round(p.benchmark.p*1000)/10+'%','Share of '+p.benchmark.paths+' random-entry versions that matched it in training. Each uses the same signals on shuffled days · they averaged '+money(p.benchmark.mean)+' on '+Math.round(p.benchmark.trades)+' trades');
  if(p.benchmark?.direction)item(target,'Direction check',money(p.benchmark.direction.excess),directorV2Direction(p.benchmark.direction));
  if(p.selected)for(const [label,m] of [['Validation',p.validation],['Validation stressed',p.validationStress],['Holdout',p.holdout],['Holdout stressed',p.holdoutStress]])if(m?.sessions)item(target,label,money(m.pnl),m.trades+' trades · '+m.sessions+' sessions · risk overshoots '+m.overshoots);
  if(p.result){const r=p.result,d=r.drawdown;
   item(target,'Verdict on later data',r.outcome.replaceAll('-',' '),'t '+directorV2T(r.t)+' · matched by '+Math.round(r.benchmarkP*1000)/10+'% of random versions'+(r.reasons.length?' · '+r.reasons.join(', '):'')+(r.sessionsNeeded?' · about '+r.sessionsNeeded+' later sessions needed to confirm an edge this size':''));
   item(target,'Direction check on later data',money(r.direction.excess),directorV2Direction(r.direction));
   item(target,'Historical drawdown',money(d.observed),(d.clustered?'Losses clustered more than chance explains':'Normal for this many sessions')+' (limit '+money(d.limit)+')');
   item(target,'Could the account sit through it?',d.capital.fits?'Yes':'No','Plan for a '+money(d.capital.stressDrawdown)+' drawdown over a stretch this long · comfort limit '+money(d.capital.limit)+'. This does not change the trading limits.');
  }
  if(p.volatility?.averageAtrTicks)item(directorV2Details(target,p.product+' volatility fit'),'Average one-minute range',p.volatility.averageAtrTicks+' ticks',Object.entries(p.volatility.usableStopShare).sort((a,b)=>a[0]-b[0]).map(([k,v])=>k+'× stop fits the risk cap '+Math.round(v*100)+'% of the time').join(' · '));
  if(p.memory){const d=directorV2Details(target,'V77.1 training memory ('+p.memory.tested.length+' hypotheses)',p.product+':prior');for(const x of p.memory.leaders)item(d,x.id,money(x.net),x.trades+' trades · prior training only');}
  if(p.baselines?.length){const d=directorV2Details(target,'V77.1 reference settings ('+p.baselines.length+')',p.product+':reference');for(const b of p.baselines)item(d,b.id,money(b.net),b.trades+' trades · for comparison only, never selected')}
  if(p.journal?.length){const d=directorV2Details(target,'Experiment journal ('+p.journal.length+' rounds)',p.product+':journal');for(const r of p.journal){item(d,'Round '+r.round,r.source,r.analysis);for(const x of r.summary||[])item(d,x.id,money(x.pnl),x.trades+' trades · '+(x.rejections.join(', ')||'Training gate passed')+autopsy(x))}}
 }
 history(target);if(researchAuditChoices.length&&$('researchIntelStage').value&&$('researchIntelScenario').value&&!intelligenceMemoryLoaded){renderResearchIntelligence()}
}
async function refreshDirectorV2(action='futuresDirectorV2Status'){
 if(directorV2Busy||!connected||!ready||!token){directorV2Controls();return}
 const change=action!=='futuresDirectorV2Status',start=action==='futuresDirectorV2Start',maxCents=Number($('directorV2Allowance').value),markets=directorV2Ready();
 const risks=directorV2Risks(),skipped=(directorV2Preflight?.markets||[]).filter(m=>!markets.includes(m.product)).map(m=>m.product);
 if(change&&!confirm(start?'Start a new one-time V77.2 campaign on '+markets.join(' and ')+' with a maximum '+money(maxCents/100)+' OpenAI allowance, no paid data downloads or orders?'+(markets.includes('MNQ')&&risks.MNQ>18.5?' You are approving a simulated MNQ loss of up to '+money(risks.MNQ)+' per trade, up from $18.50, for this campaign.':'')+(skipped.length?' '+skipped.join(' and ')+' will be left out of this campaign for good; check its details first if you want it included.':''):action==='futuresDirectorV2Cancel'?'Cancel the frozen expanded campaign? The budget and campaign cannot be reset.':'Confirm expanded director '+action.slice('futuresDirectorV2'.length).toLowerCase()+'?'))return;
 const seq=++directorV2Seq;directorV2Busy=true;directorV2Controls();
 try{const d=await api(action,change?{directorVersion:2,confirm:true,...(directorV2Job?{id:directorV2Job.id}:{}),...(start?{maxCents,markets,maxTradeRisk:risks}:{})}:{});if(seq===directorV2Seq)renderDirectorV2(d)}
 catch(e){if(seq===directorV2Seq)$('directorV2Status').textContent=e.message}
 finally{if(seq===directorV2Seq){directorV2Busy=false;directorV2Controls()}}
}
$('directorV2MnqRisk').onchange=()=>{if(directorV2Data&&!directorV2Job)renderDirectorV2(directorV2Data);directorV2Controls()};
$('directorV2Refresh').onclick=()=>refreshDirectorV2();
for(const kind of ['Start','Pause','Resume','Cancel'])$('directorV2'+kind).onclick=()=>refreshDirectorV2('futuresDirectorV2'+kind);
setInterval(()=>{if(currentPage==='lab'&&labKind==='futures'&&futuresView!=='intelligence'&&!document.hidden&&!futuresBusy&&!batchRunning)refreshDirectorV2()},30000);
// The trade journal only reads committed simulation records. Nothing here starts research.
let researchAuditSeq=0,researchAuditBusy=false,researchAuditCatalog=null,researchAuditChoices=[],researchAuditPage=0,researchAuditRows=[];
const researchAuditPageSize=20;
function researchAuditControls(){
 const auth=connected&&ready&&!!token;
 $('researchAuditLoad').disabled=!auth||researchAuditBusy;
 $('researchAuditMarket').disabled=!auth||researchAuditBusy;
}
function resetResearchAudit(){
 researchAuditSeq++;researchAuditBusy=false;researchAuditCatalog=null;researchAuditChoices=[];researchAuditRows=[];researchAuditPage=0;
 for(const id of ['researchAuditMarket','researchAuditCandidate','researchAuditSummary','researchAuditRows','researchAuditCurve'])$(id).replaceChildren();
 $('researchAuditStatus').textContent='Connect to view saved research.';hide('researchAuditContent');hide('researchAuditMarketPicker');$('researchIntelOutput').replaceChildren();$('researchIntelStage').replaceChildren();$('researchIntelScenario').replaceChildren();$('researchIntelExtra').value='0';resetFreshPlan();
 $('researchAuditOutcome').value='all';$('researchAuditDate').value='';
}
const auditName=id=>{const name=id.split(':')[0].replace(/([a-z])([A-Z])/g,'$1 $2');return name.charAt(0).toUpperCase()+name.slice(1)};
const auditSum=(a,k)=>a.reduce((s,r)=>s+r[k],0);
const auditRound=(s)=>s.stage==='training'?'Round '+s.round+' training':s.stage.charAt(0).toUpperCase()+s.stage.slice(1);
function auditOption(select,value,label){const o=document.createElement('option');o.value=value;o.textContent=label;select.append(o)}
async function loadResearchAudit(){
 if(researchAuditBusy||!connected||!ready||!token)return;
 const seq=++researchAuditSeq;researchAuditBusy=true;researchAuditControls();hide('researchAuditContent');hide('researchAuditMarketPicker');researchAuditRows=[];researchAuditChoices=[];
 $('researchAuditStatus').textContent='Checking saved research…';
 try{
  const d=await api('futuresResearchAudit');if(seq!==researchAuditSeq)return;
  if(d.researchAuditVersion!==1)throw Error('Trade journal backend is not available yet.');
  researchAuditCatalog=d;
  if(!d.campaign||!d.available){$('researchAuditStatus').textContent=d.campaign?'Trade details are available once research is completed or cancelled.':'No V77.2 campaign has been saved.';return}
  const markets=d.markets.filter(m=>m.segments.length);
  if(!markets.length){$('researchAuditStatus').textContent='No simulated trade sessions were saved.';return}
  const select=$('researchAuditMarket');select.replaceChildren();for(const m of markets)auditOption(select,m.product,m.product);
  show('researchAuditMarketPicker');await loadResearchAuditMarket(seq,markets[0].product);
 }catch(e){if(seq===researchAuditSeq)$('researchAuditStatus').textContent=e.message}
 finally{if(seq===researchAuditSeq){researchAuditBusy=false;researchAuditControls()}}
}
async function loadResearchAuditMarket(seq,product){
 const catalog=researchAuditCatalog,market=catalog?.markets.find(m=>m.product===product);
 if(!market)throw Error('No saved research for that market.');
 hide('researchAuditContent');researchAuditRows=[];researchAuditChoices=[];const choices=[],all=[];
 for(const segment of market.segments){
  let offset=0,pages=0;const rows=[];
  do{
   $('researchAuditStatus').textContent='Reading '+product+' · '+auditRound(segment)+' · page '+(pages+1)+'…';
   const d=await api('futuresResearchAudit',{id:catalog.campaign.id,product,segment:segment.key,offset});if(seq!==researchAuditSeq)return;
   if(d.researchAuditVersion!==1||d.campaign?.id!==catalog.campaign.id||d.product!==product||d.segment!==segment.key||d.offset!==offset||d.stage!==segment.stage||d.round!==segment.round||!Array.isArray(d.rows)||++pages>25||d.nextOffset!==null&&d.nextOffset!==offset+20)throw Error('Saved journal pagination was inconsistent.');
   rows.push(...d.rows);offset=d.nextOffset;
  }while(offset!==null);
  if(new Set(rows.map(r=>JSON.stringify([r.index,r.id,r.scenario]))).size!==rows.length)throw Error('Saved journal contains duplicate records.');
  for(const c of segment.candidates){
   for(const scenario of c.stress?['base','stress']:['base']){
    const expected=scenario==='stress'?c.stress:c,actual=rows.filter(r=>r.id===c.id&&r.scenario===scenario),trades=actual.flatMap(r=>r.trades.map((t,i)=>({...t,date:r.date,index:r.index,tradeNumber:i+1,product,id:r.id,reference:r.reference,stage:segment.stage,round:segment.round,scenario,slippage:r.trades.length?r.slippage/r.trades.length:0})));
    if(actual.length!==expected.sessions||trades.length!==expected.trades||Math.abs(auditSum(actual,'pnl')-expected.pnl)>.000001||Math.abs(auditSum(actual,'fees')-expected.fees)>.000001||Math.abs(auditSum(actual,'slippage')-expected.slippage)>.000001||Math.abs(auditSum(trades,'pnl')-expected.pnl)>.000001)throw Error('Saved trades do not reconcile with campaign totals; export blocked.');
    trades.sort((a,b)=>a.index-b.index||a.tradeNumber-b.tradeNumber);
    choices.push({candidate:c,segment,scenario,expected,trades});all.push(...trades);
   }
  }
  if(rows.some(r=>!segment.candidates.some(c=>c.id===r.id&&(r.scenario==='base'||c.stress&&r.scenario==='stress'))))throw Error('Unexpected candidate in saved journal.');
 }
 if(seq!==researchAuditSeq)return;
 researchAuditChoices=choices;researchAuditRows=all;
 const select=$('researchAuditCandidate');select.replaceChildren();
 // Keep the different hypotheses, stages and stress variants isolated.
 const order=choices.map((c,i)=>({c,i})).sort((a,b)=>Number(a.c.candidate.reference)-Number(b.c.candidate.reference)||['training','validation','holdout'].indexOf(a.c.segment.stage)-['training','validation','holdout'].indexOf(b.c.segment.stage)||b.c.expected.pnl-a.c.expected.pnl);
 for(const {c,i} of order)auditOption(select,String(i),auditName(c.candidate.id)+' · '+auditRound(c.segment)+(c.candidate.reference?' · reference only':'')+(c.scenario==='stress'?' · stressed':'')+' · '+money(c.expected.pnl)+' · #'+(i+1));
 $('researchAuditStatus').textContent=product+' · '+all.length+' saved simulated trade rows across '+choices.length+' separate strategy/stage scenarios. Totals reconciled to the campaign.';
 $('researchAuditOutcome').value='all';$('researchAuditDate').value='';researchAuditPage=0;
 if(choices.length){show('researchAuditContent');renderResearchAudit();setupResearchIntelligence();loadFreshPlan(seq,product)}
}
function auditSelected(){return researchAuditChoices[Number($('researchAuditCandidate').value)]}
function auditFiltered(c){
 const outcome=$('researchAuditOutcome').value,date=$('researchAuditDate').value;
 return c.trades.filter(t=>(!date||t.date===date)&&(outcome==='all'||outcome==='wins'&&t.pnl>0||outcome==='losses'&&t.pnl<0||outcome==='flat'&&t.pnl===0));
}
function renderResearchAudit(){
 const c=auditSelected();if(!c)return;
 const trades=c.trades,expected=c.expected,summary=$('researchAuditSummary');summary.replaceChildren();
 const net=item(summary,'Modeled net P&L',money(expected.pnl),auditRound(c.segment)+' · '+(c.scenario==='stress'?'stressed costs':'base costs')+(c.candidate.reference?' · reference only':''));
 net.querySelector('.row span').className=expected.pnl<0?'down':'up';
 item(summary,'Trades / sessions',trades.length+' / '+expected.sessions,trades.length?'Win rate '+(trades.filter(t=>t.pnl>0).length/trades.length*100).toFixed(1)+'% · Avg '+money(expected.pnl/trades.length)+' per trade':'No recorded trades.');
 item(summary,'Modeled costs',money(expected.fees+expected.slippage),'Fees '+money(expected.fees)+' · slippage '+money(expected.slippage));
 const details=document.createElement('details'),label=document.createElement('summary'),config=document.createElement('p');label.textContent='Strategy configuration';config.textContent=c.candidate.id;details.append(label,config);summary.append(details);
 const svg=$('researchAuditCurve');svg.replaceChildren();let total=0,peak=0,drawdown=0;const values=[0,...trades.map(t=>{total+=t.pnl;peak=Math.max(peak,total);drawdown=Math.max(drawdown,peak-total);return total})],lo=Math.min(...values),hi=Math.max(...values),range=hi-lo||1;
 if(trades.length){const line=document.createElementNS('http://www.w3.org/2000/svg','polyline');line.setAttribute('points',values.map((v,i)=>(10+320*i/(values.length-1)).toFixed(2)+','+(110-(v-lo)/range*100).toFixed(2)).join(' '));line.setAttribute('fill','none');line.setAttribute('stroke','currentColor');line.setAttribute('stroke-width','2');svg.append(line)}
 $('researchAuditCurveLabel').textContent=trades.length?'Cumulative realized simulated P&L, not account equity · closed-trade drawdown '+money(drawdown)+' · starts at $0.':'No trades to chart.';
 const filtered=auditFiltered(c),pages=Math.max(1,Math.ceil(filtered.length/researchAuditPageSize));researchAuditPage=Math.max(0,Math.min(researchAuditPage,pages-1));
 $('researchAuditCount').textContent=filtered.length+' of '+trades.length+' trades · Page '+(researchAuditPage+1)+' / '+pages;
 const target=$('researchAuditRows');target.replaceChildren();
 for(const t of filtered.slice(researchAuditPage*researchAuditPageSize,(researchAuditPage+1)*researchAuditPageSize)){
  const box=item(target,t.date+' · '+t.side.toUpperCase()+' · '+t.reason,money(t.pnl),futuresTime(t.entryTime)+' → '+futuresTime(t.exitBar)+' · '+t.entryPrice+' → '+t.exitPrice+' · Stop / target '+t.stopTicks+'/'+t.targetTicks+' ticks · MAE '+money(t.mae)+' · MFE '+money(t.mfe)+' · Fees '+money(t.fees)+' · Slippage '+money(t.slippage));
  box.querySelector('.row span').className=t.pnl<0?'down':'up';
 }
 if(!filtered.length)target.textContent='No trades match this selection.';
 $('researchAuditPrev').disabled=researchAuditPage===0;$('researchAuditNext').disabled=researchAuditPage>=pages-1;
}
function exportResearchAudit(rows,scope){
 if(!connected||!ready||!token||!researchAuditCatalog||researchAuditBusy)return;
 const columns=['campaign','version','product','stage','round','scenario','id','reference','date','index','tradeNumber','entryTime','exitBar','side','entryPrice','exitPrice','stopTicks','targetTicks','reason','pnl','fees','slippage','mae','mfe'];
 const cell=x=>'"'+String(x??'').replaceAll('"','""').replace(/^([=+@-])/,(m)=>typeof x==='number'?m:"'"+m)+'"';
 const csv=[columns.join(','),...rows.map(t=>columns.map(k=>cell(k==='campaign'?researchAuditCatalog.campaign.id:k==='version'?'77.2':t[k])).join(','))].join('\r\n')+'\r\n';
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download='TraderPrep-V77.2-'+$('researchAuditMarket').value+'-'+scope+'.csv';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('researchAuditLoad').onclick=loadResearchAudit;
$('researchAuditMarket').onchange=async()=>{if(researchAuditBusy)return;const seq=++researchAuditSeq;researchAuditBusy=true;researchAuditControls();try{await loadResearchAuditMarket(seq,$('researchAuditMarket').value)}catch(e){if(seq===researchAuditSeq)$('researchAuditStatus').textContent=e.message}finally{if(seq===researchAuditSeq){researchAuditBusy=false;researchAuditControls()}}};
for(const id of ['researchAuditCandidate','researchAuditOutcome','researchAuditDate'])$(id).onchange=()=>{researchAuditPage=0;renderResearchAudit()};
$('researchAuditPrev').onclick=()=>{researchAuditPage--;renderResearchAudit()};$('researchAuditNext').onclick=()=>{researchAuditPage++;renderResearchAudit()};
$('researchAuditExport').onclick=()=>{const c=auditSelected();if(c)exportResearchAudit(auditFiltered(c),'selection')};
$('researchAuditExportAll').onclick=()=>exportResearchAudit(researchAuditRows,'all-scenarios');
// V77.4 research intelligence: pure descriptive statistics of reconciled saved replays.
const intelligenceClock=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const intelligenceBucket=t=>{const [h,m]=intelligenceClock.format(new Date(t.entryTime)).split(':').map(Number);return String(h).padStart(2,'0')+':'+(m<30?'00':'30')};
const intelligenceFamily=c=>c.candidate.id.split(':')[0];
function intelligenceStats(trades,extra=0){
 const n=trades.length,net=auditSum(trades,'pnl'),fees=auditSum(trades,'fees'),slippage=auditSum(trades,'slippage'),losses=trades.filter(t=>t.pnl<0);
 return {n,net,fees,slippage,gross:net+fees+slippage,adjusted:net-n*extra,avg:n?net/n:null,wins:trades.filter(t=>t.pnl>0).length,losses:losses.length,favorable:losses.filter(t=>t.mfe>0).length,favorable20:losses.filter(t=>t.mfe>=20).length,favorable30:losses.filter(t=>t.mfe>=30).length};
}
function intelligenceAnalyze(choices,stage,scenario,extra=0){
 if(!['training','validation','holdout'].includes(stage)||!['base','stress'].includes(scenario)||!Number.isFinite(extra)||extra<0)throw Error('Invalid analysis scope.');
 const selected=choices.filter(c=>!c.candidate.reference&&c.segment.stage===stage&&c.scenario===scenario);
 const candidates=selected.map(c=>({...c,metrics:intelligenceStats(c.trades,extra)}));
 const trades=selected.flatMap(c=>c.trades),families=[...new Set(selected.map(intelligenceFamily))].sort();
 const groups=(key,values)=>values.map(value=>({key:value,...intelligenceStats(trades.filter(t=>key(t)===value),extra)}));
 const times=[...new Set(trades.map(intelligenceBucket))].sort(),rounds=[...new Set(selected.map(c=>c.segment.round))].filter(Number.isInteger).sort((a,b)=>a-b);
 const compare=new Map();
 for(const c of candidates){const parts=c.candidate.id.split(':');if(parts.length!==10)continue;const mode=parts.pop(),key=parts.join(':');if(!compare.has(key))compare.set(key,[]);compare.get(key).push({mode,...c.metrics,id:c.candidate.id,round:c.segment.round});}
 return {stage,scenario,extra,total:intelligenceStats(trades,extra),candidates,positive:candidates.filter(c=>c.metrics.net>0).length,adjustedPositive:candidates.filter(c=>c.metrics.adjusted>0).length,grossPositive:candidates.filter(c=>c.metrics.gross>0).length,dates:new Set(trades.map(t=>t.date)).size,
  rounds:rounds.map(round=>{const cs=candidates.filter(c=>c.segment.round===round);return {round,count:cs.length,positive:cs.filter(c=>c.metrics.net>0).length,best:Math.max(...cs.map(c=>c.metrics.net)),...intelligenceStats(cs.flatMap(c=>c.trades),extra)}}),
  directions:groups(t=>t.side,['long','short']),times:groups(intelligenceBucket,times),exits:groups(t=>t.reason,[...new Set(trades.map(t=>t.reason))].sort()),
  families:families.map(family=>{const cs=candidates.filter(c=>intelligenceFamily(c)===family),ts=cs.flatMap(c=>c.trades);return {family,count:cs.length,positive:cs.filter(c=>c.metrics.net>0).length,best:Math.max(...cs.map(c=>c.metrics.net)),...intelligenceStats(ts,extra),cells:times.map(time=>intelligenceStats(ts.filter(t=>intelligenceBucket(t)===time),extra)),directions:['long','short'].map(side=>intelligenceStats(ts.filter(t=>t.side===side),extra))}}),
  matchedExits:[...compare].filter(([,rows])=>new Set(rows.map(r=>r.mode)).size>1).map(([key,rows])=>({key,rows:rows.sort((a,b)=>b.net-a.net)}))};
}
// End pure intelligence calculations.
function intelligencePart(parent,title){const section=document.createElement('section'),h=document.createElement('h3');h.textContent=title;section.className='intel-part';section.append(h);parent.append(section);return section}
function intelligenceMetric(parent,label,value,detail){const box=item(parent,label,value,detail);box.classList.add('intel-metric');return box}
function intelMoney(value){return value==null?'—':money(value)}
let intelligenceMemoryLoaded=false;
function renderResearchIntelligence(){
 const panel=$('researchIntelOutput');panel.replaceChildren();
 const stage=$('researchIntelStage').value,scenario=$('researchIntelScenario').value,extra=Number($('researchIntelExtra').value);
 const a=intelligenceAnalyze(researchAuditChoices,stage,scenario,extra),m=a.total;
 if(!a.candidates.length){panel.textContent='No saved non-reference results for this stage and cost scenario.';return}
 const heading=intelligencePart(panel,'Evidence · '+stage+' / '+scenario);
 const memo=directorV2Job?.id===researchAuditCatalog?.campaign?.id?directorV2Job.products.find(p=>p.product===$('researchAuditMarket').value):null;intelligenceMemoryLoaded=!!memo;
 if(memo)item(heading,'Research verdict',String(memo.result?.outcome??memo.phase).replaceAll('-',' '),memo.rejections?.length?memo.rejections.join(', '):'See Research for independent-test evidence. Paper only.');
 const p=document.createElement('p');p.className='futures-note';p.textContent='Independent replays on overlapping market sessions, not an account or a combined strategy. '+(stage==='training'?'Training only; not evidence of a validated edge.':'Unchanged recorded later-stage results; refer to the Research verdict for approval status.')+' '+a.dates+' distinct dates with recorded trades.';heading.append(p);
 const metrics=document.createElement('div');metrics.className='intel-metrics';heading.append(metrics);
 intelligenceMetric(metrics,'Strategies',a.candidates.length+'',a.positive+' positive after modeled costs');
 intelligenceMetric(metrics,'Simulated rows',String(m.n),'Includes overlapping trades');
 intelligenceMetric(metrics,'Before modeled costs · sum of tests',money(m.gross),a.grossPositive+' positive configurations');
 intelligenceMetric(metrics,'After modeled costs · sum of tests',money(m.net),money(m.fees)+' fees · '+money(m.slippage)+' slippage');
 intelligenceMetric(metrics,'Extra-cost sensitivity',money(m.adjusted),a.adjustedPositive+' positive at +'+money(extra)+' per recorded trade');
 if(a.rounds.length){const s=intelligencePart(panel,'Training rounds');for(const r of a.rounds)item(s,'Round '+r.round,r.positive+' / '+r.count+' positive','Best '+money(r.best)+' · '+r.n+' trade rows · same training dates may repeat')}
 const times=intelligencePart(panel,'Entry time · Central');for(const t of a.times){const x=item(times,t.key,intelMoney(t.avg),t.n+' trades · '+t.wins+' wins · net '+money(t.net));x.querySelector('.row span').className=t.avg<0?'down':'up'}
 const direction=intelligencePart(panel,'Trade direction');for(const t of a.directions)item(direction,t.key,intelMoney(t.avg),t.n+' trades · net '+money(t.net));
 const heat=intelligencePart(panel,'Strategy families · average net per trade');const note=document.createElement('p');note.className='futures-note';note.textContent='Cells show average P&L and trade count; a blank cell means no trades. Small samples are not robust evidence.';heat.append(note);
 const scroll=document.createElement('div');scroll.className='intel-scroll';const table=document.createElement('table');table.className='intel-heatmap';const hr=table.createTHead().insertRow();for(const x of ['Family',...a.times.map(t=>t.key),'Long','Short']){const th=document.createElement('th');th.scope='col';th.textContent=x;hr.append(th)}
 const tbody=table.createTBody();for(const f of a.families){const tr=tbody.insertRow(),name=document.createElement('th');name.scope='row';name.textContent=auditName(f.family);tr.append(name);for(const cell of [...f.cells,...f.directions]){const td=tr.insertCell();td.textContent=cell.n?intelMoney(cell.avg)+' · '+cell.n:'—';td.className=cell.avg==null?'':cell.avg>0?'intel-positive':cell.avg<0?'intel-negative':''}}
 scroll.append(table);heat.append(scroll);
 const family=intelligencePart(panel,'Strategy family comparison');for(const f of a.families)item(family,auditName(f.family),f.positive+' / '+f.count+' positive','Best '+money(f.best)+' · average '+intelMoney(f.avg)+' / trade · '+f.n+' rows');
 const excursions=intelligencePart(panel,'Exit quality');item(excursions,'Losing trades with favorable excursion',m.favorable+' / '+m.losses,m.favorable20+' reached $20 and '+m.favorable30+' reached $30 of modeled favorable excursion. This does not prove those gains were executable.');
 for(const e of a.exits)item(excursions,e.key,money(e.net),e.n+' rows · '+e.wins+' wins');
 const matched=intelligencePart(panel,'Matched exit rules');if(!a.matchedExits.length)matched.append('No exact configuration matches with different exits in this scope.');
 for(const group of a.matchedExits){const details=document.createElement('details'),label=document.createElement('summary');label.textContent=auditName(group.key)+' · '+group.rows.length+' exit variants';details.append(label);const cfg=document.createElement('p');cfg.textContent=group.key;details.append(cfg);for(const r of group.rows)item(details,r.mode,money(r.net),r.n+' rows · average '+intelMoney(r.avg)+' · round '+(r.round??'—'));matched.append(details)}
 const memory=intelligencePart(panel,'Experiment memory');const list=document.createElement('details'),listLabel=document.createElement('summary');listLabel.textContent='All '+a.candidates.length+' configurations';list.append(listLabel);memory.append(list);
 for(const c of [...a.candidates].sort((x,y)=>y.metrics.net-x.metrics.net)){
  const d=document.createElement('details'),label=document.createElement('summary');label.textContent=auditName(c.candidate.id)+' · '+money(c.metrics.net)+' · '+c.metrics.n+' trades';d.append(label);
  const found=stage==='training'?memo?.journal?.find(r=>r.round===c.segment.round)?.summary?.find(x=>x.id===c.candidate.id):null;
  item(d,'Configuration',c.candidate.id,(stage==='training'?'Training gate: ':'Historical training gate not shown for this later stage: ')+(found?(found.rejections?.length?found.rejections.join(', '):'passed; not independent validation'):'not available in this audit')+' · net after extra costs '+money(c.metrics.adjusted));list.append(d);
 }
}

function setupResearchIntelligence(){
 intelligenceMemoryLoaded=false;
 const stage=$('researchIntelStage');stage.replaceChildren();
 for(const value of ['training','validation','holdout'])if(researchAuditChoices.some(c=>!c.candidate.reference&&c.segment.stage===value))auditOption(stage,value,value.charAt(0).toUpperCase()+value.slice(1));
 if(stage.options.length){setupIntelScenario();renderResearchIntelligence()}else $('researchIntelOutput').textContent='No non-reference results available.';
}
function setupIntelScenario(){
 const stage=$('researchIntelStage').value,scenario=$('researchIntelScenario');scenario.replaceChildren();
 for(const value of ['base','stress'])if(researchAuditChoices.some(c=>!c.candidate.reference&&c.segment.stage===stage&&c.scenario===value))auditOption(scenario,value,value==='base'?'Base costs':'Recorded stress replay');
}
$('researchIntelStage').onchange=()=>{setupIntelScenario();renderResearchIntelligence()};
$('researchIntelScenario').onchange=$('researchIntelExtra').onchange=renderResearchIntelligence;
let freshPlan=null,freshPlanBusy=false,freshPlanEligible=false,freshPlanContext=null;
let freshForward=null,freshForwardBusy=false,freshForwardEligible=false;
function resetFreshPlan(){
 freshPlan=null;freshPlanBusy=false;freshPlanEligible=false;freshPlanContext=null;
 freshForward=null;freshForwardBusy=false;freshForwardEligible=false;resetCollection();hide('freshForwardPanel');$('freshForwardDetails').replaceChildren();$('freshForwardStatus').textContent='';forwardControls();
 $('freshPlanStatus').textContent='Load saved results to check plan registration.';$('freshPlanOptions').replaceChildren();$('freshPlanDetails').replaceChildren();$('freshPlanRegister').disabled=true;$('freshPlanRegister').hidden=false;$('freshPlanChooser').hidden=true;$('freshPlanChooser').open=false;
}
function freshPlanControls(){
 const checked=$('freshPlanOptions').querySelectorAll('input:checked').length,auth=connected&&ready&&!!token;
 for(const x of $('freshPlanOptions').querySelectorAll('input'))x.disabled=!auth||freshPlanBusy||!!freshPlan||!x.checked&&checked>=3;
 $('freshPlanRegister').disabled=!auth||freshPlanBusy||!!freshPlan||!freshPlanEligible||checked<1||checked>3;
}
function renderFreshPlan(response,product){
 if(response.researchPlanVersion!==1)throw Error('Fresh-plan backend is not available yet.');
 freshPlan=response.plan;freshPlanEligible=response.eligible===true;
 const options=$('freshPlanOptions'),details=$('freshPlanDetails');options.replaceChildren();details.replaceChildren();
 $('freshPlanRegister').hidden=!!freshPlan;$('freshPlanChooser').hidden=!!freshPlan||!freshPlanEligible;
 if(freshPlan){
  if(freshPlan.product!==product||freshPlan.sourceCampaign!==researchAuditCatalog.campaign.id||!Array.isArray(freshPlan.dates)||freshPlan.dates.length!==60||!Array.isArray(freshPlan.hypotheses))throw Error('Registered plan does not match the loaded campaign.');
  $('freshPlanStatus').textContent='Plan registered and locked · not running. Activate the separate forward evaluator below before the first session.';
  item(details,'Prospective dates',freshPlan.dates[0]+' to '+freshPlan.dates.at(-1),(freshPlan.calendar?'60 planned regular-session dates · published holidays excluded before registration: '+(freshPlan.calendar.excludedHolidays.join(', ')||'none')+'. Missing sessions are not replaced. Registered ':'60 planned weekdays · holidays or missing sessions must be reported, not replaced. Registered ')+new Date(freshPlan.registeredAt).toLocaleString());
  item(details,'Frozen simulated risk',money(freshPlan.risk.maxTradeRisk)+' / trade',freshPlan.risk.contracts+' contract · '+money(freshPlan.risk.maxDailyLoss)+' daily loss gate · '+freshPlan.risk.maxTrades+' trades/day · evaluator uses $0 new data and AI; acquisition is separate.');
  for(const h of freshPlan.hypotheses)item(details,auditName(h.id),h.id,'Source training round '+h.sourceRound+' · not a validated strategy.');
  return;
 }
 $('freshPlanStatus').textContent=freshPlanEligible?'Choose up to three saved configurations. No selection is made automatically. This is a reservation of future dates, not a validation run.':'Only a completed campaign can be registered.';
 if(freshPlanEligible){
  const choices=researchAuditChoices.filter(c=>!c.candidate.reference&&c.segment.stage==='training'&&c.scenario==='base'&&c.trades.length>0);
  for(const c of choices){const label=document.createElement('label'),input=document.createElement('input'),span=document.createElement('span');input.type='checkbox';input.value=c.candidate.id;input.onchange=freshPlanControls;span.textContent=auditName(c.candidate.id)+' · '+c.candidate.id+' · '+money(c.expected.pnl)+' training; '+c.trades.length+' trades';label.append(input,span);options.append(label)}
 }
 freshPlanControls();
}
async function loadFreshPlan(seq,product){
 resetFreshPlan();const id=researchAuditCatalog?.campaign?.id;if(!id||seq!==researchAuditSeq)return;
 freshPlanContext={seq,product,id};freshPlanBusy=true;freshPlanControls();
 try{const result=await api('futuresResearchPlanStatus',{id,product});if(seq===researchAuditSeq){renderFreshPlan(result,product);if(freshPlan)await loadForwardTest(freshPlanContext)}}
 catch(e){if(seq===researchAuditSeq)$('freshPlanStatus').textContent=e.message}
 finally{if(seq===researchAuditSeq){freshPlanBusy=false;freshPlanControls()}}
}
$('freshPlanRegister').onclick=async()=>{
 const ctx=freshPlanContext;if(!ctx||ctx.seq!==researchAuditSeq||freshPlanBusy||freshPlan||!freshPlanEligible||!connected||!ready||!token)return;
 const ids=[...$('freshPlanOptions').querySelectorAll('input:checked')].map(x=>x.value);if(ids.length<1||ids.length>3)return;
 if(!confirm('Permanently register these '+ids.length+' '+ctx.product+' configurations for 60 future regular-session dates (published holiday dates excluded)? Default simulated risk applies. Registration alone does not execute a test. No paid data or AI. The plan cannot be edited or reset; activate before the first session.'))return;
 freshPlanBusy=true;freshPlanControls();
 try{const result=await api('futuresResearchPlanRegister',{id:ctx.id,product:ctx.product,ids,confirm:true,researchPlanVersion:2});if(ctx.seq===researchAuditSeq){renderFreshPlan(result,ctx.product);if(freshPlan)await loadForwardTest(ctx)}}
 catch(e){if(ctx.seq===researchAuditSeq){$('freshPlanStatus').textContent=e.message+' · Refresh saved research to verify registration before retrying.';freshPlanEligible=false}}
 finally{if(ctx.seq===researchAuditSeq){freshPlanBusy=false;freshPlanControls()}}
};
// V77.5: only the backend can activate a frozen test. No interim performance.
function forwardControls(){
 const auth=connected&&ready&&!!token,active=['collecting','benchmarking'].includes(freshForward?.status);
 $('freshForwardRefresh').disabled=!auth||freshForwardBusy||!freshPlan;
 $('freshForwardActivate').hidden=!freshForwardEligible||!!freshForward;
 $('freshForwardActivate').disabled=!auth||freshForwardBusy||!freshForwardEligible||!!freshForward;
 $('freshForwardCancel').hidden=!active;$('freshForwardCancel').disabled=!auth||freshForwardBusy||!active;
 $('freshForwardExport').hidden=freshForward?.status!=='completed';$('freshForwardExport').disabled=!auth||freshForwardBusy||freshForward?.status!=='completed';
}
function renderForwardTest(data,ctx){
 if(data.researchForwardVersion!==1)throw Error('Forward evaluator is not available yet.');
 const j=data.run;freshForward=j;freshForwardEligible=data.eligible===true;
 const out=$('freshForwardDetails');out.replaceChildren();
 $('freshForwardStatus').textContent=j?({collecting:'Active · collecting completed cached sessions',benchmarking:'Active · independent benchmark evaluation',completed:'Completed · prospective research only',cancelled:'Cancelled · dates remain reserved',blocked:'Blocked · no validated result'}[j.status]??'Unknown state'):(data.reason||'Not active. Activate before the first scheduled session. $0 new data and AI.');
 if(!j)return;
 $('freshPlanStatus').textContent='Plan registered and locked · '+j.status+'.';
 item(out,'Complete cached sessions',j.complete+' / 60','At least 40 total and 20 in each fixed half for adequate coverage; any unverified missing date prevents a positive verdict. Cache-only; no broker orders.');
 item(out,'Fixed data cutoff',new Date(j.deadline).toLocaleString(),'Only sessions at least 24 hours old are eligible. Missing dates are never replaced.');
 if(j.awaitingCache?.length){const d=document.createElement('details'),label=document.createElement('summary');label.textContent=j.awaitingCache.length+' elapsed dates need complete cached data';d.append(label);item(d,'Awaiting cache',j.awaitingCache.join(', '),'Authorize scheduled collection below or use separately approved data. Do not retune on these dates.');out.append(d)}
 if(j.missing?.length)item(out,'Missing or closed dates',String(j.missing.length),j.missing.join(', '));
 if(j.status==='benchmarking')item(out,'Benchmark progress',j.benchmarkDone+' / '+j.benchmarkTotal,'Performance remains hidden until all candidates finish.');
 if(j.status==='collecting')item(out,'Results withheld','Until completion','No interim performance or strategy changes. Refresh checks progress only.');
 if(j.reason)item(out,'Status detail',j.reason,'The frozen configuration and dates remain recorded.');
 if(j.status!=='completed')return;
 if(!Array.isArray(j.results)||j.results.length!==freshPlan.hypotheses.length||!freshPlan.hypotheses.every(h=>j.results.some(r=>r.id===h.id)))throw Error('Forward results do not reconcile with the registered plan.');
 for(const r of j.results){
  const d=document.createElement('details'),label=document.createElement('summary');label.textContent=auditName(r.id)+' · '+r.outcome;d.append(label);out.append(d);
  item(d,'Base net / stressed net',money(r.base.pnl)+' / '+money(r.stress.pnl),r.base.trades+' base trades · '+r.base.sessions+' complete dates · session t '+(r.base.t==null?'unavailable':r.base.t.toFixed(2)));
  item(d,'Fixed halves · base / stressed',r.halves.map((x,i)=>money(x.pnl)+' / '+money(r.stressHalves[i].pnl)).join(' | '),'Both halves must be positive at both costs.');
  if(r.benchmark)item(d,'Random-entry p-value',r.benchmark.p.toFixed(4),'Required ≤ '+r.benchmark.threshold.toFixed(4)+' · direction t '+(r.benchmark.direction?.t==null?'unavailable':r.benchmark.direction.t.toFixed(2)));
  if(r.drawdown)item(d,'Drawdown stress',money(r.drawdown.capital.stressDrawdown),'Capital stress fit: '+(r.drawdown.capital.fits?'yes':'no'));
  item(d,'Evidence verdict',r.outcome,r.reasons.length?r.reasons.join(' · '):'Prospective evidence only; not authorization to trade.');
  const diagnostic=document.createElement('details'),title=document.createElement('summary');title.textContent='Exploratory entry and exit controls · not eligible to lead';diagnostic.append(title);d.append(diagnostic);
  for(const q of r.diagnostics)item(diagnostic,q.label,money(q.pnl),q.trades+' trades · '+q.overshoots+' daily risk overshoots · independent session replay');
  item(diagnostic,'Interpretation','Not validation','Filters may duplicate the original configuration; different trade counts and overlapping dates are not independent. No control can become a candidate from this test.');
 }
}
async function loadForwardTest(ctx,action='futuresResearchForwardStatus'){
 if(!ctx||ctx!==freshPlanContext||ctx.seq!==researchAuditSeq||!freshPlan||freshForwardBusy||!connected||!ready||!token)return;
 freshForwardBusy=true;show('freshForwardPanel');forwardControls();
 try{
  const result=await api(action,{id:ctx.id,product:ctx.product,...(action==='futuresResearchForwardStatus'?{}:{confirm:true,researchForwardVersion:1})});
  if(ctx===freshPlanContext&&ctx.seq===researchAuditSeq){renderForwardTest(result,ctx);if(result.run)await loadCollection(ctx);}
 }catch(e){if(ctx===freshPlanContext&&ctx.seq===researchAuditSeq){$('freshForwardStatus').textContent=e.message+' · Refresh to verify before retrying.';freshForwardEligible=false}}
 finally{if(ctx===freshPlanContext&&ctx.seq===researchAuditSeq){freshForwardBusy=false;forwardControls()}}
}
$('freshForwardRefresh').onclick=()=>loadForwardTest(freshPlanContext);
$('freshForwardActivate').onclick=()=>{if(!freshForwardEligible||freshForwardBusy||!freshPlan||!confirm('Activate the immutable 60-date prospective evaluator? It will automatically replay only complete, retained historical windows at least 24 hours old. No new data purchases, orders, or AI calls. Results are hidden until completion; missing dates are not replaced.'))return;loadForwardTest(freshPlanContext,'futuresResearchForwardActivate')};
$('freshForwardCancel').onclick=()=>{if(freshForwardBusy||!['collecting','benchmarking'].includes(freshForward?.status)||!confirm('Cancel permanently? Dates stay reserved, evidence is retained, and this plan cannot be restarted.'))return;loadForwardTest(freshPlanContext,'futuresResearchForwardCancel')};
$('freshForwardExport').onclick=async()=>{
 const ctx=freshPlanContext,run=freshForward;if(!ctx||ctx.seq!==researchAuditSeq||run?.status!=='completed'||freshForwardBusy||!connected||!ready||!token)return;
 freshForwardBusy=true;forwardControls();
 try{
  const rows=[];
  for(let offset=0;offset<60;offset+=10){
   const page=await api('futuresResearchForwardAudit',{id:ctx.id,product:ctx.product,offset});
   if(ctx!==freshPlanContext||ctx.seq!==researchAuditSeq||!connected||!token)return;
   if(page.researchForwardAuditVersion!==1||page.id!==ctx.id||page.product!==ctx.product||page.offset!==offset||page.nextOffset!==(offset+10<60?offset+10:null)||!Array.isArray(page.rows)||page.rows.some(r=>r.date!==freshPlan.dates[r.index]||r.index<offset||r.index>=offset+10||r.candidates.length!==freshPlan.hypotheses.length))throw Error('Invalid audit page.');
   rows.push(...page.rows);
  }
  if(new Set(rows.map(r=>r.date)).size!==run.complete||rows.length!==run.complete||!run.completeDates.every(d=>rows.some(r=>r.date===d)))throw Error('Forward date coverage did not reconcile.');
  for(const result of run.results)for(const scenario of ['base','stress']){
   const records=rows.map(r=>r.candidates.find(c=>c.id===result.id)?.scenarios.find(s=>s.label===scenario));
   if(records.some(r=>!r||!Array.isArray(r.tradeAudit)||r.trades!==r.tradeAudit.length||Math.abs(r.pnl-r.tradeAudit.reduce((n,t)=>n+t.pnl,0))>1e-6)||records.reduce((n,r)=>n+r.trades,0)!==result[scenario].trades||Math.abs(records.reduce((n,r)=>n+r.pnl,0)-result[scenario].pnl)>1e-6)throw Error('Forward trade totals did not reconcile.');
  }
  downloadStudyJSON({researchForwardAuditVersion:1,plan:freshPlan,run,rows},'TraderPrep-V77.5-'+ctx.product+'-forward-journal.json');
  $('freshForwardStatus').textContent='Completed · reconciled trade journal exported.';
 }catch(e){if(ctx===freshPlanContext&&ctx.seq===researchAuditSeq)$('freshForwardStatus').textContent=e.message+' · No export created.'}
 finally{if(ctx===freshPlanContext&&ctx.seq===researchAuditSeq){freshForwardBusy=false;forwardControls()}}
};
function utcField(id){const v=$(id).value;if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v))throw Error('Enter both UTC times.');return v+':00.000Z'}
const futureClock=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
function futuresTime(s){const t=new Date(s);return Number.isFinite(+t)?futureClock.format(t):'—'}
function updateFuturesTimes(){for(const id of ['futuresStart','futuresEnd']){let v='';try{v=futuresTime(utcField(id))}catch{}$(id+'CT').textContent=v}}
function futuresSpec(){return {product:$('futuresProduct').value,start:utcField('futuresStart'),end:utcField('futuresEnd')}}
async function getFuturesEstimate(){
 if(futuresBusy||!futuresConfigured||!connected||!ready||!token)return;
 let spec;try{spec=futuresSpec()}catch(e){$('futuresMessage').textContent=e.message;return}
 clearCampaignQuote();clearFuturesQuote();hide('futuresResults');const seq=++futuresSeq;futuresBusy=true;futuresControls();
 $('futuresMessage').textContent='Requesting cost estimate only…';
 try{const d=await api('futuresQuote',{...spec,strategyRevision:9,tickSettings:{...tickSettings}});if(seq!==futuresSeq)return;
  const q=d.quote;
  if(q&&typeof q.cached!=='boolean'||q?.cached&&q.cost!==0)throw Error('Invalid cached quote.');
  if(d.futuresVersion!==1||d.comparisonVersion!==1||!q||typeof q.id!=='string'||!Number.isFinite(q.cost)||q.cost<0||q.cost>.10||!Number.isFinite(q.expires)||q.expires<=Date.now()||!['product','start','end'].every(k=>q.spec?.[k]===spec[k])||!q.tickSettings||!sameTickSettings(q.tickSettings,tickSettings))throw Error('Unexpected estimate. Request a fresh quote.');
  futuresQuote=q;futuresBudgetText(d);
  $('futuresQuoteText').textContent=q.spec.product+' · '+futuresTime(q.spec.start)+' to '+futuresTime(q.spec.end)+(q.cached?' · Cached data · zero new downloads. Quote expires ':' · estimated '+q.cost.toFixed(6)+' USD (not actual billing). Quote expires ')+new Date(q.expires).toLocaleTimeString()+'. '+tickText(q.tickSettings);
  show('futuresApproval');$('futuresDownload').textContent=q.cached?'Replay cached data · $0':'Confirm download & simulate';$('futuresMessage').textContent=q.cached?'No provider request or new download.':'Confirm only if you approve metered historical data.';
 }catch(e){if(seq===futuresSeq)$('futuresMessage').textContent=e.message}
 finally{if(seq===futuresSeq){futuresBusy=false;futuresControls()}}
}
function renderFutures(d){
 const list=d.comparison?.portfolios;
 const ids=revision7CampaignIds;
 if(d.futuresVersion!==1||d.comparisonVersion!==1||d.comparison?.comparisonVersion!==1||!Array.isArray(list)||list.length!==ids.length||!ids.every(id=>list.filter(r=>r.id===id).length===1)||list.some(r=>r.source!=='databento'||r.product!==d.spec.product||!Array.isArray(r.trades)||!Array.isArray(r.equity)||![r.netPnl,r.endingEquity,r.maxDrawdown,r.fees,r.capital].every(Number.isFinite)))throw Error('Invalid strategy comparison.');
 futuresResult=d;
 $('futuresComparisonNote').textContent='Twelve portfolios · eight benchmarks and four selector variants · '+(d.cached?'cached data, no new download':'one data download')+' · each starts at $500. Ranked for this window only. AI Autopilot not simulated. '+tickText(d.tickSettings);
 const rank=$('futuresRanking');rank.replaceChildren();
 const sorted=[...list].sort((a,b)=>b.netPnl-a.netPnl||a.maxDrawdown-b.maxDrawdown||a.id.localeCompare(b.id));
 for(const r of sorted){
  const b=document.createElement('button');b.className='futures-rank';b.dataset.strategy=r.id;
  const title=document.createElement('strong'),meta=document.createElement('small'),value=document.createElement('strong');
  title.textContent=r.id==='adaptive'?'SMA + ATR stops':r.name;meta.textContent='Drawdown '+money(r.maxDrawdown)+' · '+r.trades.length+' '+(r.trades.length===1?'trade':'trades')+(r.capitalBlockedAtEnd?' · below entry margin':'');fmt(value,r.netPnl);
  const left=document.createElement('span');left.append(title,meta);b.append(left,value);
  b.onclick=()=>renderPortfolio(r.id);rank.append(b);
 }
 renderPortfolio('sma');futuresBudgetText(d);show('futuresResults');
}
function renderPortfolio(id){
 const d=futuresResult,r=d?.comparison?.portfolios.find(x=>x.id===id);if(!r)return;
 $('futuresSelected').textContent=r.id==='adaptive'?'SMA + ATR stops':r.name;$('futuresRule').textContent=r.description;
 for(const b of $('futuresRanking').querySelectorAll('button'))b.setAttribute('aria-pressed',b.dataset.strategy===id);
 $('futuresResultSymbol').textContent=r.product+' · SIM';
 $('futuresWindow').textContent=futuresTime(d.spec.start)+' – '+futuresTime(d.spec.end)+' · Instrument '+r.instrumentId;
 fmt($('futuresNet'),r.netPnl);$('futuresDip').textContent=money(r.maxDrawdown);$('futuresEquity').textContent=money(r.endingEquity);
 $('futuresTrades').textContent=r.trades.length+' / '+(r.winRate==null?'—':(100*r.winRate).toFixed(1)+'%');
 $('futuresCosts').textContent='Modeled trade commissions '+money(r.fees)+' · Data estimate '+Number(d.estimate).toFixed(6)+' USD.'+(d.cached?' Cached replay.':d.cacheStored?' Session retained.':d.cache?.enabled?' Session was not retained.':'');
 $('futuresGaps').textContent=r.syntheticMinutes+' synthetic gap minute(s) · '+d.missingEdges+' missing boundary minute(s).';
 $('futuresBaseline').textContent='No-trade baseline '+money(r.baselinePnl)+' · Starting balance '+money(r.capital)+' (fictional).';
 $('futuresReserve').hidden=!isReserve(id);
 $('futuresReserve').textContent=isReserve(id)?'Working capital '+money(r.workingCapital)+' · Protected reserve '+money(r.protectedReserve)+' · Combined '+money(r.endingEquity)+' (session-end sweep).':'';
 const svg=$('futuresCurve');svg.replaceChildren();
 const values=r.equity.map(p=>p.value);
 if(values.length>1&&values.every(Number.isFinite)){
  const low=Math.min(r.capital,...values),high=Math.max(r.capital,...values),range=high-low||1;
  const y=v=>114-(v-low)/range*100;
  const line=document.createElementNS('http://www.w3.org/2000/svg','polyline');
  line.setAttribute('points',values.map((v,i)=>(10+320*i/(values.length-1)).toFixed(2)+','+y(v).toFixed(2)).join(' '));line.setAttribute('fill','none');line.setAttribute('stroke','currentColor');line.setAttribute('stroke-width','2');svg.append(line);
 }
 $('futuresDiagnostics').textContent=diagnosticText(r.diagnostics)+(r.capitalBlockedAtEnd?' · Ending equity below $251 entry requirement.':'');
 $('futuresLedger').replaceChildren();
 for(const t of r.trades)item('futuresLedger',t.side.toUpperCase()+' · '+t.reason,money(t.pnl),futuresTime(t.entryTime)+' → '+futuresTime(t.exitBar)+' · '+t.entryPrice+' → '+t.exitPrice+' · worst adverse '+money(t.maxAdverseDollars)+' · favorable '+(t.maxFavorableDollars==null?'—':money(t.maxFavorableDollars))+' · stop/target '+t.stopTicks+'/'+t.targetTicks+' ticks'+(t.route?' · '+routeText(t.route):''));
 if(!r.trades.length)$('futuresLedger').textContent='No simulated trades.';
}
async function runFuturesReplay(){
 const q=futuresQuote;
 if(futuresBusy||!futuresConfigured||!connected||!ready||!token||!q)return;
 if(q.expires<=Date.now()){clearFuturesQuote();$('futuresMessage').textContent='Quote expired. Request a new estimate.';return}
 if(!confirm(q.cached?'Replay this exact cached window without a new download?':'Approve one Databento historical download for '+q.spec.product+' from '+q.spec.start+' to '+q.spec.end+'? Estimated cost '+q.cost.toFixed(6)+' USD. Actual charges may differ; no broker order will be placed.'))return;
 clearFuturesQuote();const seq=++futuresSeq;futuresBusy=true;futuresControls();
 $('futuresMessage').textContent=q.cached?'Replaying private cached window…':'Downloading approved window and simulating…';
 try{const d=await api('futuresReplay',{id:q.id,confirm:true});if(seq!==futuresSeq)return;renderFutures(d);$('futuresMessage').textContent='Historical simulation complete. No broker orders sent.'}
 catch(e){if(seq===futuresSeq)$('futuresMessage').textContent=e.message+' Check Databento usage before requesting another download.'}
 finally{if(seq===futuresSeq){futuresBusy=false;futuresControls()}}
}
$('futuresIntelTab').onclick=()=>selectLab('futures','intelligence');$('stockLabTab').onclick=()=>selectLab('stocks');$('futuresLabTab').onclick=()=>selectLab('futures','research');
$('futuresPracticeTab').onclick=()=>selectLab('futures','practice');$('futuresResultsTab').onclick=()=>selectLab('futures','results');$('futuresTradeTab').onclick=()=>selectLab('futures','trades');
$('futuresToolsTab').onclick=()=>selectLab('futures','tests');$('futuresArchiveTab').onclick=()=>selectLab('futures','archive');
$('futuresCheck').onclick=futuresStatus;$('futuresEstimate').onclick=getFuturesEstimate;$('futuresDownload').onclick=runFuturesReplay;
$('futuresSignIn').onclick=()=>{if(!connected&&!change(true))return;returnToLab=true;returnToJournal=false;navigate('autopilot')};
$('directorV2Connect').onclick=$('futuresSignIn').onclick;$('futuresCacheConnect').onclick=$('futuresSignIn').onclick;
for(const id of futuresFields)$(id).oninput=()=>{updateFuturesTimes();clearFuturesQuote();hide('futuresResults');$('futuresMessage').textContent='Request an estimate for the new selection.'};
const defaultDate=new Date(Date.now()-3*86400000);
while([0,6].includes(defaultDate.getUTCDay()))defaultDate.setUTCDate(defaultDate.getUTCDate()-1);
const defaultDay=defaultDate.toISOString().slice(0,10);
const summerOffset=Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric',hourCycle:'h23'}).format(new Date(defaultDay+'T12:00:00Z')))===7?13:14;
$('futuresStart').value=defaultDay+'T'+summerOffset+':30';$('futuresEnd').value=defaultDay+'T'+(summerOffset+2)+':30';updateFuturesTimes();
// Multi-session research uses the same single-use paid approval path.
let campaignMode=false,campaignAvailable=false,forwardAvailable=false,campaignRun=null,campaignQuote=null,campaignPhase='overall',campaignSelected='sma',campaignList=[],campaignMaxSaved=12;
const revision5CampaignIds=['sma','ema','vwap','vwapBounce','vwapBounceRelaxed','crt','momentum','adaptive'];
const revision6CampaignIds=[...revision5CampaignIds,'regime','regimeReserve'];
const revision7CampaignIds=[...revision6CampaignIds,'signalFirst','signalFirstReserve'];
const expectancyPolicies=Object.freeze({
 expectancy:{lookback:30,minSessions:20,minTrades:20,sePenalty:1},
 expectancyConservative:{lookback:30,minSessions:20,minTrades:20,sePenalty:2},
 expectancyStrict:{lookback:30,minSessions:20,minTrades:20,sePenalty:2.5},
 expectancyLong:{lookback:60,minSessions:50,minTrades:20,sePenalty:2}
});
const expectancyIds=Object.keys(expectancyPolicies);
const revision8CampaignIds=[...revision7CampaignIds,'expectancy','expectancyReserve','expectancyConservative','expectancyStrict','expectancyLong','noTrade'];
const campaignIds=[...revision8CampaignIds,'vwapBounceLimit'];
const forwardIds=['vwapBounce','adaptive','expectancyConservative','noTrade'];
const isForwardOpen=r=>r?.mode==='forwardOpen'&&r.forwardStudyVersion===1;
const studyCounts=[5,10,20,30,50,75,100,250,500,750,1000],batchSize=30;
const isReserve=id=>id==='regimeReserve'||id==='signalFirstReserve'||id==='expectancyReserve';
const isSelector=id=>['regime','regimeReserve','signalFirst','signalFirstReserve','expectancyReserve',...expectancyIds].includes(id);
const windowNames={open:'US open · 8:30–10:30 AM CT',midday:'Midday · 11 AM–1 PM CT',afternoon:'Afternoon · 1–3 PM CT'};
const windowName=w=>windowNames[w??'open']??'Unknown window';
const revision2CampaignIds=revision5CampaignIds.filter(id=>!['vwapBounceRelaxed','crt'].includes(id));
const legacyCampaignIds=revision2CampaignIds.map(id=>id==='vwapBounce'?'breakout':id);
let batchQuote=null,batchRunning=false,batchStop=false;
let studyAutomationAvailable=false,studyInfo=null,studyTimer=null,studyBusy=false,studyNeedsReport=false;
const currentStudyInfo=()=>studyInfo?.runId===campaignRun?.id?studyInfo:null;
function pairedStudyOptions(){
 const select=$('campaignPair'),old=select.value,r=campaignRun;
 select.replaceChildren(new Option('None — one study',''));
 if(!r?.editable||isForwardOpen(r))return;
 const done=r.sessions.filter(x=>x.state==='done').length,excluded=r.sessions.filter(x=>x.state==='excluded').length;
 for(const p of campaignList.filter(p=>!isForwardOpen(p)&&p.id!==r.id&&p.modelRevision===r.modelRevision&&p.product===r.product&&p.count===r.count&&p.endDate===r.endDate&&(p.window??'open')===(r.window??'open')&&p.capital===r.capital&&p.completed===done&&(p.excluded??0)===excluded)){
  if(p.tickSettings&&sameTickSettings(p.tickSettings,r.tickSettings))continue;
  select.append(new Option(p.id.slice(0,8)+' · '+(p.tickSettings?tickText(p.tickSettings):'matching plan'),p.id));
 }
 if([...select.options].some(o=>o.value===old))select.value=old;
}
function rememberPair(r){
 if(!validCampaign(r))throw Error('Invalid paired study result.');
 const x={id:r.id,product:r.product,capital:r.capital,count:r.count,endDate:r.endDate,window:r.window,modelRevision:r.modelRevision,tickSettings:r.tickSettings,completed:r.sessions.filter(s=>s.state==='done').length,excluded:r.sessions.filter(s=>s.state==='excluded').length};
 campaignList=[x,...campaignList.filter(y=>y.id!==x.id)];
}
function campaignControls(){
 const auth=connected&&ready&&!!token,available=auth&&campaignAvailable&&!futuresBusy&&!batchRunning;
 const next=campaignRun?.sessions?.[campaignRun.next],writable=campaignRun?.editable===true,forward=isForwardOpen(campaignRun),eligible=!forward||!!next&&Date.now()>=Date.parse(next.end)+86400000;
 $('campaignSignIn').hidden=auth;
 $('campaignStatus').textContent=!auth?'Connect the paper desk to open private studies.':!campaignAvailable?'Multi-day backend not verified. Refresh list to check.':futuresConfigured?'Saved studies available · historical data only.':'Saved studies available · Databento key not configured.';
 $('campaignCreate').disabled=!available;
 $('campaignForwardCreate').disabled=!available||!forwardAvailable||campaignList.some(r=>isForwardOpen(r)&&r.completed+(r.excluded??0)<r.count);
 $('campaignForwardNote').textContent=available&&!forwardAvailable?'V76.5 backend required to register a forward study.':campaignList.some(r=>isForwardOpen(r)&&r.completed+(r.excluded??0)<r.count)?'An unfinished forward study is available in Saved studies.':'';
 $('campaignPairRow').hidden=forward;
 $('campaignBatchEstimate').hidden=forward;
 if(studyAutomationAvailable)$('campaignBatchEstimate').hidden=true;
 const automation=auth&&studyAutomationAvailable&&!!campaignRun&&!forward&&writable;
 const info=currentStudyInfo(),job=info?.job,active=!!info?.activeRunId,own=info?.activeRunId===campaignRun?.id&&active;
 $('studyAutomation').hidden=!automation;
 $('studyAllowance').disabled=active||studyBusy||!info;
 $('studyAuthorize').disabled=!automation||!info||active||studyBusy||!available||!futuresConfigured||next?.state!=='pending';
 $('studyAuthorize').textContent=job?'Update allowance & run':'Authorize study & run';
 $('studyResume').hidden=job?.status!=='paused'||active;
 $('studyResume').disabled=!available||studyBusy||next?.state!=='pending';
 $('studyPause').hidden=!own;
 $('studyPause').disabled=studyBusy||job?.status==='stopping';
 $('campaignPair').disabled=forward||!available||!writable||!next;
 $('campaignExport').disabled=!campaignRun;
 $('campaignExportAll').disabled=!available;
 $('campaignOpen').disabled=!available||!$('campaignSaved').value;
 $('campaignRefresh').disabled=!auth||futuresBusy;
 $('campaignEstimate').disabled=!available||!futuresConfigured||!next||!writable||!eligible;
 $('campaignSkip').disabled=!available||!next||!writable||!eligible;
 $('campaignDownload').disabled=!available||!futuresConfigured||!campaignQuote;
 $('campaignCompare').disabled=!available||!campaignRun||!$('campaignReference').value;
 $('campaignDelete').disabled=!available||!$('campaignSaved').value;
 $('campaignBatchEstimate').disabled=forward||!available||!futuresConfigured||!writable||!next||campaignRun.sessions.slice(campaignRun.next).filter(s=>!['done','excluded'].includes(s.state)).slice(0,batchSize).some(s=>s.state!=='pending');
 $('campaignBatchDownload').disabled=!available||!futuresConfigured||!batchQuote;
 $('campaignBatchStop').hidden=!batchRunning;
 if(own)for(const id of ['campaignPair','campaignEstimate','campaignSkip','campaignDownload'])$(id).disabled=true;
 for(const id of ['campaignProduct','campaignCount','campaignCapital','campaignEndDate','campaignWindow','campaignSaved','campaignReference','futuresSingleTab','futuresCampaignTab'])$(id).disabled=futuresBusy||batchRunning;
}
function clearCampaignQuote(){batchQuote=null;hide('campaignBatchApproval');campaignQuote=null;hide('campaignApproval');$('campaignQuoteText').textContent='';campaignControls()}
function resetCampaign(){
 clearTimeout(studyTimer);studyAutomationAvailable=false;studyInfo=null;studyBusy=false;studyNeedsReport=false;
 $('studyState').textContent='';$('studyAllowance').value='1.00';
 batchStop=true;batchRunning=false;batchQuote=null;hide('campaignBatchApproval');
 campaignAvailable=false;forwardAvailable=false;campaignRun=null;campaignList=[];campaignMaxSaved=12;campaignPhase='overall';campaignSelected='sma';$('campaignWalkPolicy').value='expectancy';clearCampaignQuote();
 hide('campaignRun');hide('campaignResults');hide('campaignLimitExperiment');hide('campaignForwardReport');
 $('campaignSaved').replaceChildren(new Option('Select a saved study',''));$('campaignReference').replaceChildren(new Option('Choose reference study',''));$('campaignPair').replaceChildren(new Option('None — one study',''));
 for(const id of ['campaignRanking','campaignDaily','campaignCalendar','campaignComparison','campaignCurve','campaignRouteLog','campaignResetRanking','campaignWalkLog'])$(id).replaceChildren();
 for(const id of ['campaignMessage','campaignBudget','campaignListNote','campaignExportNote','campaignCompareNote','campaignProgress','campaignTitle','campaignNext'])$(id).textContent='';
}
function setCampaignMode(on){
 if(futuresBusy||batchRunning)return;campaignMode=on;clearFuturesQuote();clearCampaignQuote();
 $('futuresSingleTab').setAttribute('aria-pressed',!on);$('futuresCampaignTab').setAttribute('aria-pressed',on);
 $('futuresSinglePanel').hidden=on;$('futuresCampaignPanel').hidden=!on;loadSelectedLab();
}
function updateCampaignLists(){
 const saved=$('campaignSaved'),ref=$('campaignReference'),old=saved.value;
 saved.replaceChildren(new Option('Select a saved study',''));ref.replaceChildren(new Option('Choose reference study',''));
 for(const r of campaignList){
  const label=(isForwardOpen(r)?'Forward US open · ':'')+r.product+' · '+r.endDate+' · '+windowName(r.window)+' · '+r.completed+'/'+r.count+' complete · '+r.modelRevision+(r.tickSettings?' · ATR '+r.tickSettings.atrMin+'–'+r.tickSettings.atrMax+' / '+r.tickSettings.atrMultiplier+'×':'');
  saved.append(new Option(label,r.id));if(r.id!==campaignRun?.id)ref.append(new Option(label,r.id));
 }
 if(campaignList.some(r=>r.id===(campaignRun?.id||old)))saved.value=campaignRun?.id||old;
 $('campaignListNote').textContent=campaignList.length+' / '+campaignMaxSaved+' saved studies · reports contain derived results only.';
 pairedStudyOptions();campaignControls();
}
function rememberCampaign(r){
 const item={...(isForwardOpen(r)?{mode:r.mode,forwardStudyVersion:r.forwardStudyVersion}:{}),id:r.id,product:r.product,count:r.count,endDate:r.endDate,window:r.window,capital:r.capital,tickSettings:r.tickSettings,modelRevision:r.modelRevision,completed:r.sessions.filter(s=>s.state==='done').length,excluded:r.sessions.filter(s=>s.state==='excluded').length};
 campaignList=[item,...campaignList.filter(x=>x.id!==item.id)];updateCampaignLists();
}
async function campaignRequest(action,params,apply,messageId='campaignMessage'){
 if(futuresBusy||!campaignAvailable||!connected||!ready||!token)return false;
 const seq=++futuresSeq;futuresBusy=true;campaignControls();
 $(messageId).textContent='Working…';
 try{const d=await api(action,{...params,strategyRevision:9});if(seq!==futuresSeq)return false;
  if(d.campaignVersion!==1)throw Error('V76.5 backend update required.');
  if(Number.isSafeInteger(d.maxSavedStudies)&&d.maxSavedStudies>0)campaignMaxSaved=d.maxSavedStudies;
  $(messageId).textContent='';apply(d);return true;
 }catch(e){if(seq===futuresSeq)$(messageId).textContent=e.message;return false}
 finally{if(seq===futuresSeq){futuresBusy=false;futuresControls()}}
}
async function listCampaigns(){
 if(!campaignAvailable){if(!futuresBusy&&connected&&ready&&token)futuresStatus();return}
 await campaignRequest('futuresRuns',{},d=>{if(!Array.isArray(d.runs))throw Error('Invalid saved studies.');campaignList=d.runs;updateCampaignLists()},'campaignListNote');
}
function validCampaign(r){
 if(!r||typeof r.id!=='string'||!Array.isArray(r.sessions)||!studyCounts.includes(r.count)||r.sessions.length!==r.count||!Array.isArray(r.portfolios))return false;
 const forward=isForwardOpen(r);
 const ids=forward?forwardIds:r.modelRevision==='v75-model1-r1'?legacyCampaignIds:r.modelRevision==='v75-model1-r2'?revision2CampaignIds:['v75-model1-r3','v75-model1-r4','v75-model1-r5'].includes(r.modelRevision)?revision5CampaignIds:r.modelRevision==='v76-model1-r6'?revision6CampaignIds:r.modelRevision==='v76-model1-r7'?revision7CampaignIds:r.modelRevision==='v76-model1-r8'?revision8CampaignIds:r.modelRevision==='v76-model1-r9'?campaignIds:null;
 if(!ids||r.portfolios.length!==ids.length||!ids.every(id=>r.portfolios.filter(p=>p.id===id).length===1))return false;
 if(['v76-model1-r6','v76-model1-r7','v76-model1-r8','v76-model1-r9'].includes(r.modelRevision)&&!Object.hasOwn(windowNames,r.window))return false;
 if(['v76-model1-r8','v76-model1-r9'].includes(r.modelRevision)){
  const resetIds=ids.filter(id=>!isReserve(id));
  if(!Array.isArray(r.dailyReset)||r.dailyReset.length!==resetIds.length||!resetIds.every(id=>r.dailyReset.filter(p=>p.id===id).length===1))return false;
  if(!r.dailyReset.every(p=>['overall','research','validation'].every(k=>{const x=p[k];return x&&Array.isArray(x.daily)&&[x.netPnl,x.trades,x.sessions,x.tradingDays,x.maxSessionDrawdown].every(Number.isFinite)})))return false;
  const policyIds=forward?['expectancyConservative']:expectancyIds;
  if(!r.expectancyPolicies||!policyIds.every(id=>Object.entries(expectancyPolicies[id]).every(([k,v])=>r.expectancyPolicies[id]?.[k]===v)))return false;
  if(!r.sessions.filter(s=>s.state==='done').every(s=>policyIds.every(id=>{
   const d=s.walkForward?.[id],p=expectancyPolicies[id];
   if(!d||!Number.isInteger(d.priorSessions)||d.priorSessions<0||d.priorSessions>p.lookback||!['warmup','no positive evidence','selected'].includes(d.reason))return false;
   return d.reason==='selected'?(forward?['vwapBounce','adaptive']:revision5CampaignIds).includes(d.strategy)&&[d.trades,d.net,d.mean,d.se,d.score].every(Number.isFinite)&&d.score>0&&d.trades>=p.minTrades&&d.priorSessions>=p.minSessions:d.strategy===null;
  })))return false;
 }
 if(forward){
  const x=r.forwardOpen,a=x?.assessment;
  if(r.modelRevision!=='v76-model1-r9'||r.product!=='MES'||r.window!=='open'||r.count!==100||r.capital!==1000||!sameTickSettings(r.tickSettings,tickDefaults)||!Number.isFinite(r.registeredAt)||!r.sessions.every(s=>Date.parse(s.start)>r.registeredAt&&(s.state!=='done'||Number.isFinite(s.completedAt)&&s.completedAt>=Date.parse(s.end)+86400000&&Array.isArray(s.walkForward.expectancyConservative.evidence)))||!x||x.policy?.id!=='expectancyConservative'||!['pending','passed','failed','inconclusive'].includes(x.status)||!a||![a.sessions,a.trades,a.netPnl,x.selected,x.warmup,x.abstained,x.excluded].every(Number.isFinite)||![a.mean,a.se,a.score].every(v=>v===null||Number.isFinite(v)))return false;
  const rule=x.policy.fixedEvaluation;
  if(!rule||rule.phase!=='overall'||rule.basis!=='carried'||rule.benchmark!=='noTrade'||rule.minCompletedSessions!==90||rule.minTrades!==20||rule.sePenalty!==2.5||JSON.stringify(rule.ids)!==JSON.stringify(['vwapBounce','adaptive'])||x.policy.selectorEvaluation?.primary!==false||JSON.stringify(r.registeredPolicy)!==JSON.stringify(x.policy)||typeof x.complete!=='boolean'||x.benchmarkPnl!==0||!Array.isArray(x.fixedAssessments)||x.fixedAssessments.length!==2||!rule.ids.every(id=>x.fixedAssessments.filter(v=>v.id===id).length===1)||!x.fixedAssessments.every(v=>{const a=v.assessment;return (x.complete?['passed','failed','inconclusive']:['pending']).includes(v.status)&&a&&[a.sessions,a.trades,a.netPnl].every(Number.isFinite)&&[a.mean,a.se,a.score].every(n=>n===null||Number.isFinite(n))}))return false;
 }
 if(!forward&&r.modelRevision==='v76-model1-r9'){
  const x=r.limitExperiment,a=x?.assessment;
  if(!x||x.policy?.id!=='vwapBounceLimit'||x.policy.minValidationTrades!==20||x.policy.sePenalty!==2||typeof x.planMatches!=='boolean'||typeof x.complete!=='boolean'||!['pending','exploratory','passed','failed','inconclusive'].includes(x.status)||!a||![a.sessions,a.trades,a.netPnl,x.baselinePnl,x.benchmarkPnl,x.dailyResetPnl,x.baseCost,x.excludedValidation,x.orders,x.filled,x.expiredUntouched,x.expiredGap,x.rejectedRisk].every(Number.isFinite)||![a.mean,a.se,a.score].every(v=>v===null||Number.isFinite(v))||!Array.isArray(x.sensitivity)||!x.sensitivity.every(v=>Number.isFinite(v.cost)&&Number.isFinite(v.netPnl)))return false;
 }
 return r.portfolios.every(p=>['overall','research','validation'].every(k=>{
  const x=p[k];
  if(!x||!Array.isArray(x.daily)||![x.netPnl,x.end,x.start,x.maxDrawdown].every(Number.isFinite))return false;
  if(isReserve(p.id)&&(![x.workingCapital,x.protectedReserve,x.startingReserve].every(Number.isFinite)||x.protectedReserve<0||Math.abs(x.end-x.workingCapital-x.protectedReserve)>1e-6))return false;
  if(isSelector(p.id)&&!x.daily.every(d=>Array.isArray(d.routes)))return false;
  return true;
 }));
}
function normalizeStudyReport(r){
 if(!validCampaign(r))throw Error('Invalid saved study.');
 // Revision 5 introduced Preset A; earlier revisions default to Original.
 return {...r,window:r.window??'open',tickSettings:validateTickSettings(['v75-model1-r5','v76-model1-r6','v76-model1-r7','v76-model1-r8','v76-model1-r9'].includes(r.modelRevision)?(r.tickSettings??tickDefaults):{...originalTickDefaults,...r.tickSettings})};
}
function renderCampaign(r){
 r=normalizeStudyReport(r);
 if(campaignRun?.id!==r.id){studyInfo=null;studyNeedsReport=false;$('studyAllowance').value='1.00';$('studyState').textContent='Checking study authorization…';}
 campaignRun=r;clearCampaignQuote();rememberCampaign(r);
 if(studyAutomationAvailable)scheduleStudyPoll(0);
 const done=r.sessions.filter(s=>s.state==='done').length,excluded=r.sessions.filter(s=>s.state==='excluded').length,next=r.sessions[r.next];
 $('campaignTitle').textContent=(isForwardOpen(r)?'Forward US open · ':'')+r.product+' · '+r.count+' sessions · '+money(r.capital??500)+' start · '+windowName(r.window);$('campaignRevision').textContent=r.modelRevision;
 $('campaignProgress').textContent=done+' completed · '+excluded+' excluded · '+(r.count-done-excluded)+' remaining';
 $('campaignProgressBar').style.width=((done+excluded)/r.count*100)+'%';
 $('campaignNext').textContent=next?'Next: '+next.date+' · '+next.phase+' · '+next.state+(next.reason?' · '+next.reason:''):'Study complete. No further downloads.';
 if(isForwardOpen(r)&&next&&Date.now()<Date.parse(next.end)+86400000)$('campaignNext').textContent+=' · Available after '+futuresTime(Date.parse(next.end)+86400000)+' (24-hour historical-data delay). Refresh/open the study then.';
 if(r.editable!==true)$('campaignNext').textContent+=' · Earlier strategy revision: read-only. Create a new study to test current strategies.';
 $('campaignEstimate').textContent=next&&next.state!=='pending'?'Estimate retry (may cost again)':'Estimate next session';
 $('campaignCalendar').replaceChildren();
 for(const d of r.sessions)item('campaignCalendar',d.date+' · '+d.phase,d.state,d.reason||(windowName(r.window)+(d.sharedDownload?' · shared data':'')+(d.dataSource==='cache'?' · cache hit':d.dataSource==='download'?' · downloaded'+(d.cacheStored?' & retained':' · not retained'):'')));
 $('campaignResultsNote').textContent=done+' of '+r.count+' planned sessions completed. '+excluded+' excluded. '+(next?'Partial results.':'Completed plan.')+' No-trade baseline: $0.00.';$('campaignTickSnapshot').textContent='Locked study settings: '+tickText(r.tickSettings);
 $('campaignComparison').replaceChildren();$('campaignCompareNote').textContent='';
 show('campaignRun');show('campaignResults');renderCampaignPhase();campaignControls();
}
function renderCampaignPhase(){
 const r=campaignRun;if(!r)return;
 if(!r.portfolios.some(p=>p.id===campaignSelected))campaignSelected=r.portfolios[0].id;
 for(const k of ['overall','research','validation'])$('campaign'+k[0].toUpperCase()+k.slice(1)).setAttribute('aria-pressed',campaignPhase===k);
 const rank=$('campaignRanking');rank.replaceChildren();
 const list=[...r.portfolios].sort((a,b)=>b[campaignPhase].netPnl-a[campaignPhase].netPnl||a[campaignPhase].maxDrawdown-b[campaignPhase].maxDrawdown||a.id.localeCompare(b.id));
 for(const p of list){
  const x=p[campaignPhase],b=document.createElement('button');b.className='futures-rank';b.dataset.campaignStrategy=p.id;
  const left=document.createElement('span'),title=document.createElement('strong'),meta=document.createElement('small'),value=document.createElement('strong');
  title.textContent=p.name;meta.textContent='Drawdown '+money(x.maxDrawdown)+' · '+x.trades+' '+(x.trades===1?'trade':'trades')+(x.capitalBlockedSessions?' · '+x.capitalBlockedSessions+' capital-blocked sessions':x.capitalBlockedAtEnd?' · below entry margin':'');left.append(title,meta);fmt(value,x.netPnl);b.append(left,value);
  b.onclick=()=>{campaignSelected=p.id;renderCampaignPortfolio()};rank.append(b);
 }
 renderDailyReset(r);
 renderLimitExperiment(r);
 renderForwardOpen(r);
 renderCampaignPortfolio();
}
function renderLimitExperiment(r){
 const x=r.limitExperiment,available=r.modelRevision==='v76-model1-r9'&&!!x;
 $('campaignLimitExperiment').hidden=!available;
 $('campaignLimitMetrics').replaceChildren();$('campaignLimitSensitivity').replaceChildren();
 if(!available)return;
 const labels={pending:'Pending — finish the registered study',exploratory:'Exploratory only — settings or dates differ from the registered plan',passed:'Met the registered thresholds (not proof of an edge)',failed:'Did not meet the registered thresholds',inconclusive:'Inconclusive — insufficient validation evidence'};
 $('campaignLimitStatus').textContent=labels[x.status];
 const a=x.assessment,usd=v=>v==null?'—':money(v);
 item('campaignLimitMetrics','Limit variant · carried validation',money(a.netPnl),a.trades+' closed trades · '+a.sessions+' completed sessions · '+x.excludedValidation+' excluded');
 item('campaignLimitMetrics','Daily P&L score',usd(a.score),'Mean '+usd(a.mean)+' − 2 × sample SE '+usd(a.se)+'; includes zero-trade sessions');
 item('campaignLimitMetrics','Original strict VWAP bounce',money(x.baselinePnl),'Carried validation · unchanged market entries');
 item('campaignLimitMetrics','No trade',money(x.benchmarkPnl),'Carried validation benchmark');
 item('campaignLimitMetrics','Limit variant · daily reset',money(x.dailyResetPnl),'Supporting evidence only, not an account balance');
 item('campaignLimitMetrics','Limit orders',x.filled+' / '+x.orders+' filled',x.expiredUntouched+' not through price · '+x.expiredGap+' missing next minute · '+x.rejectedRisk+' risk blocked');
 for(const v of x.sensitivity)item('campaignLimitSensitivity',money(v.cost)+' round trip',money(v.netPnl),v.cost===x.baseCost?'Modeled base costs':'Same fills, higher costs only');
}
function renderForwardOpen(r){
 const x=r.forwardOpen,forward=isForwardOpen(r);
 $('campaignForwardReport').hidden=!forward;$('campaignForwardMetrics').replaceChildren();
 if(!forward)return;
 const labels={pending:'Pending',passed:'Met locked thresholds',failed:'Did not meet thresholds',inconclusive:'Inconclusive'};
 $('campaignForwardVerdict').textContent=x.complete?'Plan complete — independent primary verdicts below.':'Pending — finish all planned sessions before judging either fixed rule.';
 $('campaignForwardRegistration').textContent='Registered '+futuresTime(r.registeredAt)+' · '+r.sessions[0].date+' to '+r.endDate+' · 100 planned weekdays · selector validation begins '+r.sessions[r.split].date;
 for(const v of x.fixedAssessments){
  const a=v.assessment;
  item('campaignForwardMetrics',strategyName(v.id)+' · '+labels[v.status],money(a.netPnl),a.trades+' closed trades · '+a.sessions+' completed days · full study mean − 2.5 SE '+(a.score==null?'—':money(a.score)));
 }
 item('campaignForwardMetrics','No trade · full study benchmark',money(x.benchmarkPnl),'Primary comparison for each fixed rule');
 const a=x.assessment;
 item('campaignForwardMetrics','Selector · secondary validation · '+labels[x.status],money(a.netPnl),a.trades+' closed trades · '+a.sessions+' completed days · mean − 2 SE '+(a.score==null?'—':money(a.score))+' · inconclusive expected');
 item('campaignForwardMetrics','Selector activity across completed sessions',x.selected+' selected',x.warmup+' warmup · '+x.abstained+' insufficient evidence · '+x.excluded+' unavailable');

}
function renderDailyReset(r){
 const available=['v76-model1-r8','v76-model1-r9'].includes(r.modelRevision);
 $('campaignReset').hidden=!available;$('campaignWalkForward').hidden=!available;
 $('campaignResetRanking').replaceChildren();$('campaignWalkLog').replaceChildren();
 if(!available)return;
 const ranked=[...r.dailyReset].sort((a,b)=>b[campaignPhase].netPnl-a[campaignPhase].netPnl);
 for(const p of ranked){const x=p[campaignPhase];item('campaignResetRanking',p.name,money(x.netPnl),x.trades+' trades · '+x.tradingDays+'/'+x.sessions+' days traded · max session drawdown '+money(x.maxSessionDrawdown)+' · expectancy '+(x.expectancy==null?'—':money(x.expectancy)))}
 const select=$('campaignWalkPolicy'),forward=isForwardOpen(r);
 for(const o of select.options){o.hidden=forward&&o.value!=='expectancyConservative';o.disabled=o.hidden}
 if(forward||!r.expectancyPolicies[select.value])select.value=forward?'expectancyConservative':'expectancy';
 const id=select.value,p=r.expectancyPolicies[id];
 $('campaignWalkNote').textContent='Up to '+p.lookback+' prior completed sessions · minimum '+p.minSessions+' sessions and '+p.minTrades+' candidate trades · penalty '+p.sePenalty+' SE.'+(forward?' Only strict VWAP and SMA + ATR; evidence must have been saved by the session open.':'');
 const days=r.sessions.filter(s=>s.state==='done'&&(campaignPhase==='overall'||s.phase===campaignPhase));
 const picked=days.filter(s=>s.walkForward[id].strategy).length;
 item('campaignWalkLog','Choices',picked+' / '+days.length,'Remaining sessions abstained (warmup or insufficient evidence).');
 for(const s of days){const d=s.walkForward[id];item('campaignWalkLog',s.date,d.strategy?strategyName(d.strategy):'No trade',d.strategy?d.priorSessions+' prior sessions · '+d.trades+' prior trades · net '+money(d.net)+' · score '+money(d.score)+' / session':d.reason+' · '+d.priorSessions+' prior sessions');
  if(forward)for(const e of d.evidence)item('campaignWalkLog',strategyName(e.strategy),e.eligible?'Qualified':'Not qualified',e.trades+' prior trades · score '+(e.score==null?'—':money(e.score))+' · '+e.sessions+' completed before open');
 }
}
function renderCampaignPortfolio(){
 const p=campaignRun?.portfolios.find(x=>x.id===campaignSelected);if(!p)return;
 const x=p[campaignPhase],reserve=isReserve(p.id),selector=isSelector(p.id);
 $('campaignReserve').hidden=!reserve;$('campaignReserveNote').hidden=!reserve;$('campaignRoutes').hidden=!selector;
 $('campaignWorking').textContent=reserve?money(x.workingCapital):'';$('campaignProtected').textContent=reserve?money(x.protectedReserve):'';
 $('campaignRouteLog').replaceChildren();
 if(selector){
  for(const d of x.daily)for(const t of d.routes)item('campaignRouteLog',futuresTime(t.entryTime)+' · '+String(t.side).toUpperCase(),money(t.pnl),routeText(t.route)+' · exit '+t.reason);
  if(!$('campaignRouteLog').children.length)$('campaignRouteLog').textContent='No routed trades in this period.';
 }
 for(const b of $('campaignRanking').querySelectorAll('button'))b.setAttribute('aria-pressed',b.dataset.campaignStrategy===p.id);
 $('campaignSelected').textContent=p.name;fmt($('campaignNet'),x.netPnl);$('campaignEquity').textContent=money(x.end);$('campaignDrawdown').textContent=money(x.maxDrawdown);
 $('campaignTrades').textContent=x.trades+' / '+(x.winRate==null?'—':(x.winRate*100).toFixed(1)+'%');
 $('campaignFactor').textContent=x.noLosses?'∞':x.profitFactor==null?'—':x.profitFactor.toFixed(2);
 $('campaignExpectancy').textContent=x.expectancy==null?'—':money(x.expectancy);$('campaignStreak').textContent=x.maxConsecutiveLosses;
 $('campaignReturn').textContent=x.returnPct==null?'—':x.returnPct.toFixed(2)+'%';
 $('campaignPhaseNote').textContent='Period start '+money(x.start)+' · '+x.daily.length+' completed sessions · '+money(x.fees)+' modeled commissions. '+(campaignPhase==='validation'?'Validation starts at carried research equity.':'Daily closing equity; intraday drawdown reported separately.');
 $('campaignAverageWin').textContent=x.averageWin==null?'—':money(x.averageWin);
 $('campaignAverageLoss').textContent=x.averageLoss==null?'—':money(x.averageLoss);
 $('campaignMfe').textContent=x.excursions?money(x.excursions.averageMfe)+' avg / '+money(x.excursions.maxMfe)+' max':'—';
 $('campaignMae').textContent=x.excursions?money(x.excursions.averageMae)+' avg / '+money(x.excursions.maxMae)+' max':'—';
 $('campaignExitReasons').textContent=x.exitReasons?Object.entries(x.exitReasons).map(([reason,n])=>reason+': '+n).join(' · '):'No exit reasons recorded for this period.';
 $('campaignDiagnostics').textContent=diagnosticText(x.diagnostics)+(x.capitalBlockedSessions?' · '+x.capitalBlockedSessions+' session(s) started below $251 entry requirement.':'')+(x.capitalBlockedAtEnd?' · Ending working capital below modeled entry requirement.':'');
 $('campaignDaily').replaceChildren();
 for(const d of x.daily)item('campaignDaily',d.date+' · '+d.phase,money(d.pnl),'Equity '+money(d.end)+' · day drawdown '+money(d.drawdown)+' · '+d.trades+' '+(d.trades===1?'trade':'trades')+(reserve?' · Working '+money(d.workingCapital)+' · Saved '+money(d.protectedReserve)+' · Swept '+money(d.reserveTransfer):''));
 if(!x.daily.length)$('campaignDaily').textContent='No completed sessions in this period.';
 const svg=$('campaignCurve');svg.replaceChildren();const values=[x.start,...x.daily.map(d=>d.end)];
 if(values.length>1&&values.every(Number.isFinite)){
  const low=Math.min(...values),high=Math.max(...values),range=high-low||1;
  const line=document.createElementNS('http://www.w3.org/2000/svg','polyline');line.setAttribute('points',values.map((v,i)=>(10+320*i/(values.length-1)).toFixed(2)+','+(114-(v-low)/range*100).toFixed(2)).join(' '));line.setAttribute('fill','none');line.setAttribute('stroke','currentColor');line.setAttribute('stroke-width','2');svg.append(line);
 }
}
async function createForwardOpen(){
 if(!forwardAvailable||$('campaignForwardCreate').disabled)return;
 if(!confirm('Register 100 future MES US-open weekdays with $1,000 and Preset A? Both fixed rules are judged separately on all completed sessions (90 sessions, 20 trades, positive net and mean − 2.5 SE). The 2 SE selector is secondary. Dates, rules and thresholds cannot change. No data downloads or orders.'))return;
 clearCampaignQuote();clearFuturesQuote();
 await campaignRequest('futuresRunCreate',{mode:'forwardOpen'},d=>{if(!isForwardOpen(d.run))throw Error('Unexpected forward study response.');campaignPhase='overall';campaignSelected='expectancyConservative';renderCampaign(d.run)},'campaignForwardStatus');
}
async function createCampaign(){
 clearCampaignQuote();clearFuturesQuote();
 await campaignRequest('futuresRunCreate',{product:$('campaignProduct').value,count:Number($('campaignCount').value),endDate:$('campaignEndDate').value,window:$('campaignWindow').value,capital:Number($('campaignCapital').value),tickSettings:{...tickSettings}},d=>{campaignPhase='overall';campaignSelected='sma';renderCampaign(d.run)},'campaignListNote');
}
async function openCampaign(){
 const id=$('campaignSaved').value;if(!id)return;clearCampaignQuote();clearFuturesQuote();
 await campaignRequest('futuresRunGet',{runId:id},d=>{campaignPhase='overall';campaignSelected='sma';renderCampaign(d.run)},'campaignListNote');
}
async function quoteCampaign(){
 const r=campaignRun,next=r?.sessions[r.next],pairedRunId=$('campaignPair').value;if(!next||!futuresConfigured)return;
 const retry=next.state!=='pending';if(retry&&!confirm('The previous download may have been billed. Request another estimate for this same session?'))return;
 clearCampaignQuote();clearFuturesQuote();
 await campaignRequest('futuresRunQuote',{runId:r.id,date:next.date,retry,...(pairedRunId?{pairedRunId}:{})},d=>{
  const q=d.quote;
  if(q&&typeof q.cached!=='boolean'||q?.cached&&q.cost!==0)throw Error('Invalid cached quote.');
  if(!q||!q.tickSettings||!sameTickSettings(q.tickSettings,r.tickSettings)||q.campaign?.runId!==r.id||q.campaign?.date!==next.date||q.spec?.product!==r.product||q.spec?.start!==next.start||q.spec?.end!==next.end||typeof q.id!=='string'||!Number.isFinite(q.cost)||q.cost<0||q.cost>.10||!Number.isFinite(q.expires)||q.expires<=Date.now())throw Error('Unexpected estimate.');
  if((q.paired?.runId??'')!==pairedRunId||pairedRunId&&(!q.pairedTickSettings||!sameTickSettings(q.pairedTickSettings,campaignList.find(p=>p.id===pairedRunId)?.tickSettings)))throw Error('Unexpected paired study approval.');
  campaignQuote=q;futuresBudgetText(d);$('campaignQuoteText').textContent=next.date+' · '+windowName(r.window)+(q.cached?' · Cached session · zero new downloads · expires ':' · estimated '+q.cost.toFixed(6)+' USD · expires ')+new Date(q.expires).toLocaleTimeString()+' · '+tickText(q.tickSettings)+(q.paired?' · Paired study '+q.paired.runId.slice(0,8)+': '+tickText(q.pairedTickSettings)+(q.cached?' · cached data for both.':' · one download for both.'):'');$('campaignDownload').textContent=q.cached?'Replay cached session · $0':'Confirm one session & simulate';show('campaignApproval');
 });
}
async function downloadCampaign(){
 const q=campaignQuote,r=campaignRun;if(!q||!r||futuresBusy||!futuresConfigured)return;
 if(q.expires<=Date.now()){clearCampaignQuote();$('campaignMessage').textContent='Quote expired. Get another estimate.';return}
 if(!confirm(q.cached?'Replay cached session '+q.campaign.date+' without a new download?'+(q.paired?' Includes paired study.':''):'Approve one historical download for '+q.spec.product+' on '+q.campaign.date+' ('+windowName(r.window)+')? Estimate '+q.cost.toFixed(6)+' USD. Actual charges may differ. No orders.'+(q.paired?' One download also runs paired study '+q.paired.runId.slice(0,8)+'. '+tickText(q.pairedTickSettings):'')))return;
 clearCampaignQuote();
 const ok=await campaignRequest('futuresReplay',{id:q.id,confirm:true},d=>{if(q.paired){if(d.pairedRun?.id!==q.paired.runId)throw Error('Paired result missing. Refresh studies.');rememberPair(d.pairedRun)}renderCampaign(d.run);futuresBudgetText(d)});
 if(!ok&&connected&&ready&&token&&campaignRun?.id===r.id&&!futuresBusy){
  const message=$('campaignMessage').textContent;
  await campaignRequest('futuresRunGet',{runId:r.id},d=>renderCampaign(d.run));
  if(connected&&ready&&campaignRun?.id===r.id)$('campaignMessage').textContent=message+' Check Databento usage before retrying.';
 }
}
function routeText(r){
 if(!r)return 'Route details unavailable';
 if(r.kind==='expectancy')return 'Walk-forward → '+strategyName(r.strategy)+' · '+r.priorSessions+' prior sessions · score '+money(r.score)+' / session';
 if(r.kind==='signalFirst')return 'Signal-first → '+strategyName(r.strategy)+' · '+r.regime+' · '+r.candidates+' candidate(s) · modeled net reward/risk '+Number(r.entryNetRatio??r.netRatio).toFixed(2)+' · modeled stop risk '+money(r.entryRisk??r.estimatedRisk);
 const strategy=r.strategy==='adaptive'?'SMA + ATR':r.strategy==='vwapBounce'?'Strict VWAP bounce':'Unknown';
 return (r.kind==='trend'?'Directional trend':'Orderly pullback')+' → '+strategy+' · efficiency '+Number(r.efficiency).toFixed(2)+' · volatility ratio '+Number(r.volatilityRatio).toFixed(2)+' · matched direction';
}
const strategyName=id=>({sma:'SMA',ema:'EMA',vwap:'VWAP',vwapBounce:'Strict VWAP bounce',vwapBounceRelaxed:'Relaxed VWAP bounce',crt:'CRT',momentum:'RSI',adaptive:'SMA + ATR'}[id]??id);
function diagnosticText(d){
 const labels={candidateChecks:'Eligible signal-first checks',candidateNoSignal:'No strategy signal',candidateBars:'Bars with candidates',evaluated:'Eligible bars evaluated',trendRejected:'Trend filter rejected',retestRejected:'Retest filter rejected',rejectionRejected:'Rejection / SMA filter rejected',signals:'Signals',referenceRejected:'Reference rejected',sweepRejected:'No valid sweep',riskRejected:'Risk filter rejected',entryRiskRejected:'Next-open risk rejected',capitalBlockedSignals:'Capital-blocked signals',selectorChecks:'Selector checks',selectorWarmup:'Warmup / gap skips',selectorVolatility:'Volatility skips',selectorUnclear:'Unclear direction skips',selectorTrend:'Trend routes',selectorPullback:'Pullback routes',selectorNoSignal:'No qualified signal',selectorOpposite:'Opposite-direction skips',selectorATRSignals:'ATR signals',selectorVWAPSignals:'VWAP signals'};
 const parts=Object.entries(d||{}).filter(([k,v])=>labels[k]&&Number.isFinite(v)).map(([k,v])=>labels[k]+': '+v);
 const outcomes={seen:'candidates',warmup:'warmup/gap',volatility:'volatility',unclear:'unclear trend',opposite:'opposite direction',structure:'structural risk',cost:'net reward/risk',budget:'loss budget',conflict:'opposing candidates',competing:'lower rank',selected:'selected',entryStructure:'next-open structure',entryCost:'next-open reward/risk',entryBudget:'next-open budget',entryGap:'next-open gap',entryBusy:'position occupied',entryGate:'loss gate',entryEnd:'session ended',entryTradeCap:'trade cap',entryMargin:'margin',filled:'filled'};
 for(const id of revision5CampaignIds){
  const row=Object.entries(outcomes).filter(([k])=>Number.isFinite(d?.['candidate_'+id+'_'+k])).map(([k,v])=>v+' '+d['candidate_'+id+'_'+k]);
  if(row.length)parts.push(strategyName(id)+': '+row.join(', '));
 }
 return parts.length?parts.join(' · '):'No detailed signal diagnostics recorded for this period.';
}
async function deleteCampaign(){
 const id=$('campaignSaved').value,r=campaignList.find(x=>x.id===id);if(!r||batchRunning||!confirm('Permanently delete '+r.product+' study ending '+r.endDate+' ('+r.completed+'/'+r.count+' completed)? This cannot be undone and does not refund data charges.'))return;
 clearCampaignQuote();clearFuturesQuote();
 await campaignRequest('futuresRunDelete',{runId:id,confirm:true},d=>{if(d.deleted!==id)throw Error('Unexpected deletion response.');if(campaignRun?.id===id){campaignRun=null;studyInfo=null;studyNeedsReport=false;hide('campaignRun');hide('campaignResults')}campaignList=campaignList.filter(x=>x.id!==id);updateCampaignLists()},'campaignListNote');
}
function scheduleStudyPoll(delay=6000){
 clearTimeout(studyTimer);
 if(studyAutomationAvailable&&campaignRun&&!isForwardOpen(campaignRun))studyTimer=setTimeout(refreshStudyProgress,delay);
}
function showStudyProgress(id,d){
 if(d.studyAutomationVersion!==1||d.job&&d.job.runId!==id)throw Error('Unexpected study authorization response.');
 const previous=currentStudyInfo()?.job;
 studyInfo={runId:id,activeRunId:d.activeRunId,job:d.job};
 const job=d.job;
 if(job&&!previous)$('studyAllowance').value=(job.maxCents/100).toFixed(2);
 let status=d.activeRunId&&d.activeRunId!==id?'Another historical study is active.':'Ready for authorization.';
 if(job){
  const labels={running:'Running',waiting:'Waiting for daily reset',stopping:'Pausing after the current session',paused:'Paused',complete:'Complete'};
  status=[labels[job.status],job.completed+'/'+job.count+' completed',job.excluded+' excluded',
   '$'+job.reserved.toFixed(6)+' estimated reserved of '+money(job.maxCents/100),job.nextDate?'Next '+job.nextDate:null,job.message].filter(Boolean).join(' · ');
 }
 if($('studyState').textContent!==status)$('studyState').textContent=status;
 const session=campaignRun.sessions[campaignRun.next];
 if(job&&['complete','paused'].includes(job.status)&&(previous?.status!==job.status||job.nextDate!==(session?.date??null)))studyNeedsReport=true;
 campaignControls();
}
async function refreshStudyProgress(){
 const r=campaignRun,auth=token;
 if(!r||isForwardOpen(r)||!connected||!ready||!auth||!studyAutomationAvailable)return;
 if(document.hidden||window.frameElement?.hidden||currentPage!=='lab'||labKind!=='futures'||futuresView!=='tests'||!campaignMode||studyBusy||futuresBusy||batchRunning){scheduleStudyPoll();return}
 try{
  const d=await api('futuresStudyStatus',{runId:r.id});
  if(campaignRun?.id!==r.id||token!==auth||studyBusy)return;
  showStudyProgress(r.id,d);
  if(studyNeedsReport&&!futuresBusy){
   studyNeedsReport=false;
   if(!await campaignRequest('futuresRunGet',{runId:r.id},result=>renderCampaign(result.run),'campaignListNote'))studyNeedsReport=true;
  }
 }catch(e){if(campaignRun?.id===r.id&&token===auth)$('studyState').textContent=e.message}
 finally{scheduleStudyPoll()}
}
async function manageStudy(action){
 const r=campaignRun,auth=token;
 if(!r||!auth||!studyAutomationAvailable||studyBusy||!currentStudyInfo())return;
 const params={runId:r.id,strategyRevision:9,confirm:true};
 if(action==='futuresStudyAuthorize'){
  const amount=$('studyAllowance').valueAsNumber,cents=Math.round(amount*100);
  if(!Number.isFinite(amount)||amount<0||amount>100||Math.abs(amount*100-cents)>1e-7){
   $('studyState').textContent='Enter a dollar amount from $0 to $100, with up to two decimals.';return;
  }
  const pair=$('campaignPair').value;
  if(!confirm('Authorize automatic '+r.product+' historical replays for this '+r.count+'-session study'+(pair?' and paired study '+pair.slice(0,8):'')+'? '+(cents?'Total estimated allowance '+money(amount)+', with existing per-session and daily limits. Actual charges may differ.':'Cached windows only. No Databento downloads.')+' The study can keep running when you leave this page.'))return;
  params.maxCents=cents;
  if(pair)params.pairedRunId=pair;
 }
 clearCampaignQuote();clearFuturesQuote();studyBusy=true;campaignControls();
 try{
  const d=await api(action,params);
  if(campaignRun?.id===r.id&&token===auth)showStudyProgress(r.id,d);
 }catch(e){if(campaignRun?.id===r.id&&token===auth)$('studyState').textContent=e.message}
 finally{studyBusy=false;campaignControls();scheduleStudyPoll()}
}
$('studyAuthorize').onclick=()=>manageStudy('futuresStudyAuthorize');
$('studyResume').onclick=()=>manageStudy('futuresStudyResume');
$('studyPause').onclick=()=>manageStudy('futuresStudyPause');
async function estimateBatch(){
 const r=campaignRun,pairedRunId=$('campaignPair').value;if(!r||!r.editable||futuresBusy||batchRunning)return;
 clearCampaignQuote();clearFuturesQuote();
 await campaignRequest('futuresBatchQuote',{runId:r.id,...(pairedRunId?{pairedRunId}:{})},d=>{
  const q=d.batch,remaining=r.sessions.slice(r.next).filter(s=>!['done','excluded'].includes(s.state));
  if(!q||!q.tickSettings||!sameTickSettings(q.tickSettings,r.tickSettings)||q.runId!==r.id||q.strategyRevision!==9||typeof q.id!=='string'||q.offset!==0||!Number.isFinite(q.expires)||q.expires<=Date.now()||!Array.isArray(q.items)||q.items.length!==Math.min(batchSize,remaining.length)||!q.items.length||!q.items.every((x,i)=>x.campaign?.runId===r.id&&x.campaign?.index===r.sessions.indexOf(remaining[i])&&x.campaign?.date===remaining[i].date&&x.campaign?.state==='pending'&&x.spec?.product===r.product&&x.spec?.start===remaining[i].start&&x.spec?.end===remaining[i].end&&Number.isFinite(x.cost)&&x.cost>=0&&x.cost<=.10)||!Number.isFinite(q.total)||Math.abs(q.total-q.items.reduce((n,x)=>n+x.cost,0))>1e-9||q.total>1)throw Error('Invalid batch quote.');
  if((q.pairedRunId??'')!==pairedRunId||pairedRunId&&(!q.pairedTickSettings||!sameTickSettings(q.pairedTickSettings,campaignList.find(p=>p.id===pairedRunId)?.tickSettings)||!q.items.every(x=>x.paired?.runId===pairedRunId&&x.paired?.date===x.campaign.date)))throw Error('Unexpected paired batch approval.');
  const cachedCount=q.items.filter(x=>x.cached===true).length,paidCount=q.items.length-cachedCount;
  if(q.items.some(x=>typeof x.cached!=='boolean'||x.cached&&x.cost!==0)||(q.paidCount!==undefined&&q.paidCount!==paidCount)||(q.cachedCount!==undefined&&q.cachedCount!==cachedCount))throw Error('Invalid cache/download counts.');
  batchQuote={...q,paidCount,cachedCount};futuresBudgetText(d);$('campaignBatchText').textContent=q.items.length+' of '+remaining.length+' remaining sessions · '+cachedCount+' cached · '+paidCount+' new downloads · '+q.items[0].campaign.date+' to '+q.items.at(-1).campaign.date+' · '+windowName(r.window)+' · total estimate '+q.total.toFixed(6)+' USD · expires '+new Date(q.expires).toLocaleTimeString()+'. Each price is checked again; actual charges may differ. '+tickText(q.tickSettings)+(q.pairedRunId?' · Paired study '+q.pairedRunId.slice(0,8)+': '+tickText(q.pairedTickSettings)+' · '+paidCount+' new downloads for both.':'');$('campaignBatchDownload').textContent=paidCount?'Approve '+paidCount+' downloads & simulate':'Replay approved cached batch · $0';show('campaignBatchApproval');
 });
}
async function runBatch(){
 const q=batchQuote,r=campaignRun;
 if(!q||!r||futuresBusy||batchRunning||!connected||!ready||!token)return;
 if(q.expires<=Date.now()){clearCampaignQuote();$('campaignMessage').textContent='Batch quote expired. Request another estimate.';return}
 if(!confirm('Approve '+q.paidCount+' historical downloads and '+q.cachedCount+' cached replays for '+r.product+' · '+windowName(r.window)+' at a total estimated cost of '+q.total.toFixed(6)+' USD? Actual charges may differ. Stop prevents further requests, not the current request. No orders.'+(q.pairedRunId?' These downloads also run paired study '+q.pairedRunId.slice(0,8)+'. '+tickText(q.pairedTickSettings):'')))return;
 clearCampaignQuote();batchRunning=true;batchStop=false;const seq=++futuresSeq;futuresBusy=true;futuresControls();
 let message='Batch paused. Request a new estimate for remaining sessions.';
 try{
  for(let index=0;index<q.items.length;index++){
   if(batchStop||seq!==futuresSeq||!connected||!ready||!token||document.hidden||window.frameElement?.hidden||currentPage!=='lab'||labKind!=='futures'||futuresView!=='tests'||!campaignMode||campaignRun?.id!==r.id||Date.now()>=q.expires)break;
   $('campaignMessage').textContent=(q.items[index].cached?'Replaying cached session ':'Downloading approved session ')+(index+1)+' of '+q.items.length+' · '+q.items[index].campaign.date;
   const d=await api('futuresBatchStep',{strategyRevision:9,runId:r.id,id:q.id,index,confirm:true});
   if(seq!==futuresSeq)return;
   if(d.campaignVersion!==1||d.run?.id!==r.id)throw Error('Unexpected batch response.');
   if(q.pairedRunId){if(d.pairedRun?.id!==q.pairedRunId)throw Error('Paired result missing. Refresh studies.');rememberPair(d.pairedRun)}
   renderCampaign(d.run);futuresBudgetText(d);
   if(index===q.items.length-1){message=d.run.next===-1?'Study complete. All approved sessions saved.':'Batch complete. All approved sessions saved. Estimate the next batch to continue.';break}
   if(d.batchNext!==index+1)break;
  }
 }catch(e){message=e.message+' Batch stopped. Refresh the study and check Databento usage before retrying.'}
 finally{if(seq===futuresSeq){batchRunning=false;futuresBusy=false;futuresControls();$('campaignMessage').textContent=message}}
}
async function skipCampaign(){
 const r=campaignRun,s=r?.sessions[r.next],pairedRunId=$('campaignPair').value;if(!s||!confirm('Mark '+s.date+' unavailable? This permanently excludes the session, may bias results, and does not reverse any data charges.'+(pairedRunId?' Exclude from BOTH studies, including '+pairedRunId.slice(0,8)+'.':'')))return;
 clearCampaignQuote();clearFuturesQuote();
 await campaignRequest('futuresRunSkip',{runId:r.id,date:s.date,confirm:true,...(pairedRunId?{pairedRunId}:{})},d=>{if(pairedRunId){if(d.pairedRun?.id!==pairedRunId)throw Error('Paired result missing. Refresh studies.');rememberPair(d.pairedRun)}renderCampaign(d.run)});
}
async function compareCampaign(){
 const a=campaignRun,id=$('campaignReference').value;if(!a||!id||a.id===id)return;
 await campaignRequest('futuresRunGet',{runId:id},d=>{
  const b=d.run;if(!validCampaign(b))throw Error('Invalid reference study.');
  $('campaignComparison').replaceChildren();
  const matchedDates=a.product===b.product&&(a.capital??500)===(b.capital??500)&&a.count===b.count&&a.sessions.every((s,i)=>s.date===b.sessions[i].date&&s.start===b.sessions[i].start&&s.end===b.sessions[i].end&&s.state===b.sessions[i].state&&['done','excluded'].includes(s.state));
  const same=matchedDates&&sameTickSettings(a.tickSettings??originalTickDefaults,b.tickSettings??originalTickDefaults);
  const identicalData=matchedDates&&a.sessions.every((s,i)=>s.state==='excluded'||!!s.dataId&&s.dataId===b.sessions[i].dataId);
  const shared=matchedDates&&a.sessions.every((s,i)=>s.state==='excluded'||s.sharedWith===b.id&&b.sessions[i].sharedWith===a.id);
  $('campaignCompareNote').textContent=a.modelRevision+' vs '+b.modelRevision+' · '+(same?'Matching completed plans.':matchedDates?'Matching completed session dates and capital; different settings. Parameter comparison, not identical rules.':'Different capital, dates, exclusions or unfinished plan: not like-for-like.')+(shared?' Identical shared downloads.':identicalData?' Identical data fingerprints.':'')+' '+(a.modelRevision===b.modelRevision?'Same model revision.':'Different model revisions.');
  for(const p of a.portfolios){const prior=b.portfolios.find(x=>x.id===p.id);item('campaignComparison',p.name,money(p.overall.netPnl),prior?'Reference '+money(prior.overall.netPnl)+(matchedDates?' · difference '+money(p.overall.netPnl-prior.overall.netPnl):''):'Not present in reference revision')} for(const p of b.portfolios.filter(x=>!a.portfolios.some(y=>y.id===x.id)))item('campaignComparison',p.name,'Reference '+money(p.overall.netPnl),'Not present in current revision');
 },'campaignMessage');
}
$('futuresSingleTab').onclick=()=>setCampaignMode(false);$('futuresCampaignTab').onclick=()=>setCampaignMode(true);
$('campaignSignIn').onclick=$('futuresSignIn').onclick;
$('campaignCreate').onclick=createCampaign;$('campaignForwardCreate').onclick=createForwardOpen;$('campaignOpen').onclick=openCampaign;$('campaignRefresh').onclick=listCampaigns;
$('campaignDelete').onclick=deleteCampaign;$('campaignBatchEstimate').onclick=estimateBatch;$('campaignBatchDownload').onclick=runBatch;$('campaignBatchStop').onclick=()=>{batchStop=true;$('campaignMessage').textContent='Stopping after the current request…'};
$('campaignEstimate').onclick=quoteCampaign;$('campaignDownload').onclick=downloadCampaign;$('campaignSkip').onclick=skipCampaign;
$('campaignPair').onchange=()=>{clearCampaignQuote();campaignControls()};
function downloadStudyJSON(payload,filename){
 const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function exportAllStudies(){
 let count=0;
 const ok=await campaignRequest('futuresRunsExport',{},d=>{
  if(d.exportVersion!==1||!Number.isInteger(d.studyCount)||!Array.isArray(d.studies)||d.studies.length!==d.studyCount||new Set(d.studies.map(r=>r?.id)).size!==d.studyCount||typeof d.exportedAt!=='string'||!Number.isFinite(Date.parse(d.exportedAt)))throw Error('Invalid bulk export. No file created; refresh and retry.');
  const studies=d.studies.map(normalizeStudyReport);
  count=studies.length;
  if(count)downloadStudyJSON({exportVersion:1,exportedAt:d.exportedAt,studyCount:count,studies},'TraderPrep-All-Studies-'+new Date(d.exportedAt).toISOString().slice(0,10)+'.json');
 },'campaignExportNote');
 if(ok)$('campaignExportNote').textContent=count?'Export prepared: '+count+' saved '+(count===1?'study':'studies')+'. No historical data downloaded.':'No saved studies to export.';
}
$('campaignExportAll').onclick=exportAllStudies;
$('campaignExport').onclick=()=>{
 const r=campaignRun;if(!r)return;
 downloadStudyJSON({exportVersion:1,exportedAt:new Date().toISOString(),study:r},'TraderPrep-'+r.product+'-'+r.endDate+'-'+r.id.slice(0,8)+'.json');
};
$('campaignCompare').onclick=compareCampaign;$('campaignSaved').onchange=campaignControls;$('campaignReference').onchange=campaignControls;
for(const k of ['overall','research','validation'])$('campaign'+k[0].toUpperCase()+k.slice(1)).onclick=()=>{campaignPhase=k;renderCampaignPhase()};
$('campaignWalkPolicy').onchange=()=>{if(campaignRun)renderDailyReset(campaignRun)};
$('campaignEndDate').value=defaultDay;
$('tickSettingsSave').onclick=()=>saveTickSettings();$('tickSettingsReset').onclick=()=>saveTickSettings(true);$('tickSettingsOriginal').onclick=()=>saveTickSettings('original');renderTickSettings();
let returnToJournal=false,jSeq=0,jKind='day',jPage=0;
const jClock=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'});
const jCost=n=>n==null?'Cost unavailable':'$'+n.toFixed(7);
const jMoney=n=>Math.abs(n)>0&&Math.abs(n)<.01?n.toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:5}):money(n);
function dipText(d){
 const has=v=>typeof v==='number'&&Number.isFinite(v);
 return [has(d.basis)?'Cost '+jMoney(d.basis):'',has(d.worst)?'Worst dip '+jMoney(d.worst):'',has(d.basis)&&has(d.worst)?'Low value '+jMoney(d.basis-d.worst):'',has(d.drawdown)?'Peak drop '+jMoney(d.drawdown):'',d.existing?'Since protection started':''].filter(Boolean).join(' · ')||'Awaiting dip data';
}
function jAdd(parent,tag,value,cls){
 const el=document.createElement(tag);el.textContent=value;if(cls)el.className=cls;parent.append(el);return el;
}
function resetJournal(){
 returnToJournal=false;jSeq++;hide('jResults');hide('jPrivate');
 $('jEntries').replaceChildren();$('jSources').replaceChildren();
 for(const id of ['jStatus','jNet','jCounts','jTokens','jDip','jMissed','jWarn','jWins','jPage','jRange'])$(id).textContent='';
}
function openJournal(){
 const auth=connected&&ready&&!!token;
 $('jGate').hidden=auth;$('jPrivate').hidden=!auth;
 if(auth){
  const x=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',month:'2-digit',day:'2-digit',year:'numeric'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
  $('jDate').value=x.year+'-'+x.month+'-'+x.day;
  loadReport();
 }
}
function renderEntry(d){
 const row=jAdd($('jEntries'),'section','');
 const top=jAdd(row,'div','','row');
 jAdd(top,'strong',d.side.toUpperCase()+' · '+d.symbol,d.side==='buy'?'up':d.side==='sell'?'down':'');
 jAdd(top,'small',jClock.format(d.at)+' ET');
 jAdd(row,'p',d.source+' · Bid '+money(d.bid)+' / Ask '+money(d.ask));
 jAdd(row,'p',d.reason,'rationale');
 if(d.proposed)jAdd(row,'p','Original AI choice · '+d.proposed+' · '+d.originalReason);
 if(d.status)jAdd(row,'p',d.status+' · '+d.qty+' shares · '+(d.orderType==='stop'?'Stop '+money(d.stopPrice):d.orderType==='market'?'Market':'Limit '+money(d.limit)));
 else if(['buy','sell'].includes(d.side))jAdd(row,'p','No submission recorded');
 if(d.dip)jAdd(row,'p',dipText(d.dip));
 if(d.strategyInput)jAdd(row,'p','AI input · '+d.strategyInput.barsAvailable+' completed bars · Spread '+d.strategyInput.spreadBps+' bps · SPY return '+(d.strategyInput.spyReturnPct==null?'unavailable':d.strategyInput.spyReturnPct+'%'));
 if(Number.isFinite(d.stopFillDifference))jAdd(row,'p','Stop-price difference: '+jMoney(d.stopFillDifference)+' · positive = adverse (not fees)');
 if(d.relatedDecision)jAdd(row,'p','AI opportunity skipped before submission');
 if(d.executionCosts){const c=d.executionCosts;jAdd(row,'p','Estimated execution cost vs quote: '+jMoney(c.fillVsMid)+' · half-spread '+jMoney(c.halfSpread)+' · fill vs touch '+jMoney(c.fillVsQuotedTouch)+(c.indicative?' · indicative IEX quote':'')+' (excludes fees; includes price movement)');}
 if(d.avg){
  jAdd(row,'p',d.filled+' filled @ '+jMoney(d.avg)+' · '+jClock.format(d.fillTime)+' ET');
  if(d.side==='sell')jAdd(row,'p',d.pnl==null?'Entry basis unavailable':'Entry '+jMoney(d.basis)+' → Exit '+jMoney(d.avg)+' · '+jMoney(d.pnl),d.pnl>=0?'up':'down');
 }
 if(d.target){
  const alt=d.held?'Sell now vs hold':'Buy now vs stay out';
  jAdd(row,'p',d.mark?'30 min · '+jMoney(d.mark)+' · '+alt+' '+jMoney(d.delta)+'/share':d.noBar?'30 min · No matching bar':'30 min · Awaiting price');
 }
 const info=jAdd(row,'details','');jAdd(info,'summary','Position and API usage');
 jAdd(info,'p',d.held+' shares held'+(d.basis?' · Basis '+jMoney(d.basis):'')+(d.budget?' · Budget '+money(d.budget):''));
 const u=d.usage;
 jAdd(info,'p',u?[u.model,u.input==null?'Tokens unavailable':u.input+' in ('+u.cached+' cached) · '+u.output+' out',jCost(u.cost)].filter(Boolean).join(' · '):'No AI call');
}
function showReport({summary:s,groups,rows,page,start,end}){
 jPage=page;
 const sum=k=>groups.reduce((a,b)=>a+(b[k]||0),0);
 const net=sum('net'),exits=sum('exits'),wins=sum('wins');
 $('jRange').textContent=jKind==='day'?start:start+' – '+new Date(Date.parse(end)-86400000).toISOString().slice(0,10);
 $('jNet').textContent=exits?jMoney(net):'—';$('jNet').className=exits?(net>=0?'up':'down'):'';
 $('jWins').textContent=exits?wins+' of '+exits+' sells profitable · '+Math.round(100*wins/exits)+'%':'No realized results yet';
 $('jSources').replaceChildren();
 for(const g of groups)jAdd($('jSources'),'p',g.source+' · '+g.fills+(g.fills===1?' order with fills':' orders with fills')+(g.exits?' · '+jMoney(g.net):''));
 $('jCounts').textContent=(s.buys||0)+' buy decisions · '+(s.sells||0)+' sell decisions · '+(s.holds||0)+' holds';
 $('jFillCounts').textContent=Number.isInteger(s.buySubmissions)?s.buySubmissions+' buy submission records · '+s.sellSubmissions+' sell submission records · '+s.buyFilled+' buy orders with fills · '+s.sellFilled+' sell orders with fills (by decision date)':sum('fills')+' confirmed orders with fills in this reporting period. Decision counts include skipped opportunities.';
 $('jTokens').textContent='AI tokens · '+(s.inputs||0)+' in / '+(s.outputs||0)+' out · Est. '+jCost(s.cost||0);
 $('jDip').textContent=s.worstDip==null?'No managed dip data for this period.':'Worst observed trade dip '+jMoney(s.worstDip)+' · Largest peak drop '+jMoney(s.maxDrawdown);
 $('jMissed').textContent=s.measured?'Alternative ahead after 30 min · '+(s.better||0)+' of '+s.measured+' holds before costs.':'No 30-minute hold comparisons available yet.';
 $('jWarn').textContent=[s.pending?s.pending+' orders awaiting confirmation':'',s.errors?s.errors+' evaluation errors':'',s.unknown?s.unknown+' unpriced evaluations':'',sum('missing')?sum('missing')+' sells missing basis':''].filter(Boolean).join(' · ');
 $('jEntries').replaceChildren();rows.forEach(renderEntry);
 if(!s.n)jAdd($('jEntries'),'p','No decisions this period. Recording starts with the first paper evaluation after the journal update.');
 $('jPrev').disabled=!page;$('jNext').disabled=(page+1)*30>=s.n;
 $('jPage').textContent=s.n?page*30+1+'–'+(page*30+rows.length)+' of '+s.n:'0 decisions';
 show('jResults');
}
async function loadReport(page=0){
 const seq=++jSeq;
 for(const kind of ['day','week','month'])$('j'+kind).setAttribute('aria-pressed',kind===jKind);
 hide('jResults');$('jStatus').textContent='Loading report…';
 try{
  const data=await api('decisions',{kind:jKind,date:$('jDate').value,page});
  if(seq!==jSeq)return;
  $('jStatus').textContent='';showReport(data);
 }catch(e){if(seq===jSeq)$('jStatus').textContent=e.message}
}
$('historyOpen').onclick=()=>navigate('journal');
$('historyClose').onclick=()=>navigate('autopilot');
$('jSign').onclick=()=>{
 if(!connected&&!change(true))return;
 if(connected){returnToLab=false;returnToJournal=true;navigate('autopilot')}
};
for(const kind of ['day','week','month'])$('j'+kind).onclick=()=>{jKind=kind;loadReport()};
$('jDate').onchange=()=>loadReport();
$('jRefresh').onclick=()=>loadReport(jPage);
$('jPrev').onclick=()=>{loadReport(jPage-1);window.scrollTo(0,0)};
$('jNext').onclick=()=>{loadReport(jPage+1);window.scrollTo(0,0)};

// V77.6 isolated browser-only practice. Controls freeze for each experiment.
const practiceNames={openingBreak:'Opening Break',channelBreak:'Channel Break',failedSweep:'Failed Sweep',meanReclaim:'Mean Reclaim',impulse:'Impulse',trendPullback:'Trend Pullback',compressionBreak:'Compression Break',retestBreak:'Retest Break',bracket:'Fixed bracket',trail:'Trailing stop',breakEven:'Break-even stop',time:'Time exit'};
const practiceFields={family:'practiceFamily',lookback:'practiceLookback',threshold:'practiceThreshold',stop:'practiceStop',ratio:'practiceRatio',direction:'practiceDirection',period:'practicePeriod',regime:'practiceRegime',volume:'practiceVolume'};
let practiceJob=null,practiceResult=null,practiceSerial=0;
const practiceInputs=['practiceProduct','practiceScenario','practiceSessions','practiceSeed',...Object.values(practiceFields)];
function practiceControls(running){
 for(const id of practiceInputs)$(id).disabled=running;
 $('practiceRun').disabled=running;$('practiceNewSeed').disabled=running;$('practiceStopRun').disabled=!running;
 $('practiceExport').hidden=!practiceResult||running;
 $('adaptiveTab').disabled=running;$('manualPracticeTab').disabled=running;$('regimeTab').disabled=running;$('diagnosticTab').disabled=running;$('hypothesisTab').disabled=running;
}
function practiceOptions(){
 const engine=TraderPrepPractice;
 auditOption($('practiceScenario'),'mixed','Mixed · all eight conditions');
 for(const [id,name] of Object.entries(engine.scenarios))auditOption($('practiceScenario'),id,name);
 const defaults={family:'openingBreak',lookback:20,threshold:.1,stop:1,ratio:2,direction:'both',period:'all',regime:'any',volume:'any'};
 for(const [key,id] of Object.entries(practiceFields)){
  for(const value of engine.grammar[key])auditOption($(id),String(value),practiceNames[value]??String(value));
  $(id).value=String(defaults[key]);
 }
}
function renderPractice(report){
 const out=$('practiceResults');out.replaceChildren();show('practiceResults');
 item(out,'Completed practice sessions',String(report.options.sessions),report.options.product+' · seed '+report.options.seed+' · four independent exit rules, same generated paths.');
 item(out,'No-trade benchmark','$0.00','No broker account, no accumulated account balance.');
 const chart=document.createElementNS('http://www.w3.org/2000/svg','svg');chart.setAttribute('viewBox','0 0 340 120');chart.setAttribute('role','img');chart.setAttribute('aria-label','First synthetic session price path');chart.classList.add('practice-chart');
 const values=report.sample,lo=Math.min(...values),hi=Math.max(...values);
 const line=document.createElementNS('http://www.w3.org/2000/svg','polyline');line.setAttribute('points',values.map((v,i)=>(6+328*i/(values.length-1)).toFixed(2)+','+(110-100*(v-lo)/Math.max(hi-lo,.25)).toFixed(2)).join(' '));line.setAttribute('fill','none');line.setAttribute('stroke','currentColor');line.setAttribute('stroke-width','2');chart.append(line);out.append(chart);
 item(out,'Example session','Synthetic price path','First of the generated sessions; not actual MES or MNQ prices.');
 for(const [exit,r] of Object.entries(report.results)){
  const d=document.createElement('details'),label=document.createElement('summary');
  label.textContent=practiceNames[exit]+' · '+money(r.pnl)+' modeled net';d.append(label);out.append(d);
  item(d,'Base / stress net',money(r.pnl)+' / '+money(r.stress),r.trades+' base trades · '+(r.trades?(100*r.wins/r.trades).toFixed(1)+'% wins':'no trades')+' · fees '+money(r.fees)+'; modeled slippage in net.');
  item(d,'Shuffled signal control',money(r.random),r.randomTrades+' control trades · opportunity schedules from different generated sessions; not matched executions or a significance test.');
  item(d,'First / second half',r.halves.map(money).join(' / '),'Stress: '+r.stressHalves.map(money).join(' / ')+' · halves are diagnostic, not untouched holdout.');
  item(d,'Risk and drawdown',money(r.drawdown),r.riskRejected+' risk rejections · '+r.overshoots+' base / '+r.stressOvershoots+' stress daily overshoots · cumulative closed-session drawdown.');
  item(d,'Exit outcomes',Object.entries(r.exitReasons).map(([k,v])=>k+': '+v).join(' · ')||'No trades','Same entry hypothesis; different exits can affect later entries.');
  for(const [condition,c] of Object.entries(r.conditions))item(d,TraderPrepPractice.scenarios[condition],money(c.pnl),c.sessions+' sessions · '+c.trades+' trades · stressed '+money(c.stress)+' · shuffled control '+money(c.random));
 }
 const note=document.createElement('p');note.className='futures-note';note.textContent='Compare robustness across conditions, stress and shuffled signals rather than choosing the largest total. Artificially planted edges are exercises; no outcome establishes market profitability.';out.append(note);
}
function practiceStep(serial){
 if(serial!==practiceSerial||!practiceJob)return;
 try{
  const status=practiceJob.step(4);$('practiceProgress').value=100*status.done/status.total;
  $('practiceStatus').textContent='Generated and replayed '+status.done+' / '+status.total+' sessions.';
  if(!status.completed){setTimeout(()=>practiceStep(serial),0);return}
  practiceResult=practiceJob.report();practiceJob=null;renderPractice(practiceResult);
  $('practiceStatus').textContent='Completed · synthetic practice only. Try a different seed or market condition.';
 }catch(e){practiceJob=null;practiceResult=null;$('practiceStatus').textContent=e.message;hide('practiceResults')}
 practiceControls(false);
}
if(typeof TraderPrepPractice!=='undefined'){
 practiceOptions();
 $('practiceNewSeed').onclick=()=>{$('practiceSeed').value=String(crypto.getRandomValues(new Uint32Array(1))[0]>>>1)};
 $('practiceRun').onclick=()=>{
  if(practiceJob||adaptiveJob||regimeJob||diagnosticJob||hypothesisJob)return;practiceResult=null;hide('practiceResults');hide('practiceExport');
  try{
   const config={exit:'bracket'};for(const [key,id] of Object.entries(practiceFields)){const value=$(id).value;config[key]=['lookback','threshold','stop','ratio'].includes(key)?Number(value):value}
   if(!$('practiceSeed').value.trim())throw Error('Enter a whole-number seed.');
   practiceJob=TraderPrepPractice.experiment({product:$('practiceProduct').value,scenario:$('practiceScenario').value,sessions:Number($('practiceSessions').value),seed:Number($('practiceSeed').value),configuration:config});
   practiceControls(true);show('practiceProgress');$('practiceProgress').value=0;practiceStep(++practiceSerial);
  }catch(e){practiceJob=null;$('practiceStatus').textContent=e.message;practiceControls(false)}
 };
 $('practiceStopRun').onclick=()=>{practiceSerial++;practiceJob=null;practiceResult=null;practiceControls(false);$('practiceStatus').textContent='Stopped. Partial results discarded; nothing was registered.'};
 $('practiceExport').onclick=()=>{if(practiceResult)downloadStudyJSON(practiceResult,'TraderPrep-synthetic-'+practiceResult.options.product+'-'+practiceResult.options.seed+'.json')};
}

// V77.7 browser-only adaptive research. Separate from desk and forward state.
const adaptiveRegimes={compression:'Compression',opening:'Opening momentum',trend:'Trend',range:'Range',quiet:'Quiet',shock:'Volatility shock',uncertain:'Uncertain'};
let adaptiveJob=null,adaptiveReport=null,adaptiveSerial=0;
function chooseSimulator(mode){
 for(const [key,tab,panel] of [['hypothesis','hypothesisTab','hypothesisPanel'],['diagnostic','diagnosticTab','diagnosticPanel'],['regime','regimeTab','regimePanel'],['adaptive','adaptiveTab','adaptivePanel'],['manual','manualPracticeTab','manualPracticePanel']]){
  $(tab).setAttribute('aria-pressed',mode===key);$(panel).hidden=mode!==key;
 }
}
function adaptiveControls(running){
 for(const id of ['adaptiveProduct','adaptiveSessions','adaptiveSeed','adaptiveRun','adaptiveNewSeed','adaptiveTab','manualPracticeTab','regimeTab','diagnosticTab','hypothesisTab'])$(id).disabled=running;
 $('adaptiveStop').disabled=!running;$('adaptiveExport').hidden=!adaptiveReport||running;
}
function adaptiveSeedNote(){
 const raw=$('adaptiveSeed').value,seed=Number(raw);$('adaptiveSeedNote').textContent=raw.trim()&&Number.isInteger(seed)&&seed>=0&&seed<=2147483647?'Verification seed: '+((seed^0x53a9b4d1)>>>0)+' · distinct fixed paths; repeat a seed to reproduce, not to get new evidence.':'Enter a whole-number seed.';
}
function adaptiveMetric(parent,label,r){
 item(parent,label,money(r.pnl),r.trades+' trades · stressed '+money(r.stress)+(r.random===null?'':' · shuffled '+money(r.random))+' · drawdown '+money(r.drawdown)+' · '+r.dailyOvershoots+' base / '+r.stressOvershoots+' stress daily overshoots');
}
function renderAdaptive(report){
 const out=$('adaptiveResults');out.replaceChildren();show('adaptiveResults');const v=report.results.verification;
 item(out,'Verification verdict',report.status,report.options.sessionsPerPhase+' fresh-seed sessions · synthetic evidence only, never an approved trading strategy.');
 adaptiveMetric(out,'Evidence-gated selector',v.learned);
 adaptiveMetric(out,'Fixed-rule selector',v.rule);
 item(out,'No trade','$0.00','Each portfolio independently resets its simulated risk budget every session.');
 const map=document.createElement('details');const head=document.createElement('summary');head.textContent='Frozen route map · discovery evidence';map.append(head);out.append(map);map.open=true;
 for(const [regime,f] of Object.entries(report.policy)){
  const r=f&&report.training[regime][f];
  item(map,adaptiveRegimes[regime],f?practiceNames[f]:'Stand aside',r?'Discovery cost-stressed halves '+r.stress.map(money).join(' / ')+' · '+r.stressSessions.join(' / ')+' active days':'No eligible route met the discovery gate, or context is intentionally excluded.');
 }
 const d=document.createElement('details'),s=document.createElement('summary');s.textContent='Fixed strategy comparison · verification';d.append(s);out.append(d);
 const ranked=Object.entries(v.fixed).map(([f,exits])=>({f,exits,best:Math.max(...Object.values(exits).map(r=>r.pnl))})).sort((a,b)=>b.best-a.best);
 for(const x of ranked){const family=document.createElement('details'),label=document.createElement('summary');label.textContent=practiceNames[x.f]+' · best observed '+money(x.best);family.append(label);d.append(family);for(const [exit,r] of Object.entries(x.exits))adaptiveMetric(family,practiceNames[exit],r)}
 const conditions=document.createElement('details'),conditionTitle=document.createElement('summary');conditionTitle.textContent='Verification by generated market condition';conditions.append(conditionTitle);out.append(conditions);
 for(const [key,r] of Object.entries(v.learned.conditions))item(conditions,TraderPrepPractice.scenarios[key],money(r.pnl),r.sessions+' sessions · '+r.trades+' trades · stress '+money(r.stress)+' · fixed-rule '+money(v.rule.conditions[key].pnl));
 const journal=report.journal.filter(x=>x.phase==='verification'),routeCounts={};let abstained=0;
 for(const x of journal){if(!x.learned.trades.length)abstained++;for(const t of x.learned.trades){const y=routeCounts[t.family]??={trades:0,pnl:0};y.trades++;y.pnl+=t.pnl}}
 item(out,'Verification journal',journal.length+' sessions',abstained+' without an executed learned-route trade · full signal and fill details in export.');
 for(const [f,r] of Object.entries(routeCounts))item(out,practiceNames[f],money(r.pnl),r.trades+' executed trades');
 item(out,'Verification halves',v.learned.halves.map(money).join(' / '),'Stress '+v.learned.stressHalves.map(money).join(' / ')+' · discovery evidence is separate; fixed strategy ranks are retrospective.');
}
function adaptiveStep(serial){
 if(serial!==adaptiveSerial||!adaptiveJob)return;
 try{
  const s=adaptiveJob.step(1);$('adaptiveProgress').value=100*s.done/s.total;
  $('adaptiveStatus').textContent=(s.phase==='discovery'?'Discovery · learning routes':'Verification · routes frozen')+' · '+s.done+' / '+s.total+' sessions';
  if(!s.completed){setTimeout(()=>adaptiveStep(serial),0);return}
  adaptiveReport=adaptiveJob.report();adaptiveJob=null;renderAdaptive(adaptiveReport);$('adaptiveStatus').textContent='Completed · synthetic adaptive research only.';
 }catch(e){adaptiveJob=null;adaptiveReport=null;hide('adaptiveResults');$('adaptiveStatus').textContent=e.message}
 adaptiveControls(false);
}
if(typeof TraderPrepPractice!=='undefined'&&TraderPrepPractice.adaptiveExperiment){
 $('adaptiveTab').onclick=()=>chooseSimulator('adaptive');$('manualPracticeTab').onclick=()=>chooseSimulator('manual');
 $('adaptiveSeed').oninput=adaptiveSeedNote;
 $('adaptiveNewSeed').onclick=()=>{$('adaptiveSeed').value=String(crypto.getRandomValues(new Uint32Array(1))[0]>>>1);adaptiveSeedNote()};
 adaptiveSeedNote();
 $('adaptiveRun').onclick=()=>{
  if(adaptiveJob||practiceJob||regimeJob||diagnosticJob||hypothesisJob)return;adaptiveReport=null;hide('adaptiveResults');hide('adaptiveExport');
  try{
   if(!$('adaptiveSeed').value.trim())throw Error('Enter a whole-number seed.');
   adaptiveJob=TraderPrepPractice.adaptiveExperiment({product:$('adaptiveProduct').value,seed:Number($('adaptiveSeed').value),sessions:Number($('adaptiveSessions').value)});
   adaptiveControls(true);show('adaptiveProgress');$('adaptiveProgress').value=0;adaptiveStep(++adaptiveSerial);
  }catch(e){adaptiveJob=null;adaptiveControls(false);$('adaptiveStatus').textContent=e.message}
 };
 $('adaptiveStop').onclick=()=>{adaptiveSerial++;adaptiveJob=null;adaptiveReport=null;adaptiveControls(false);hide('adaptiveResults');$('adaptiveStatus').textContent='Stopped · partial results discarded. No research records changed.'};
 $('adaptiveExport').onclick=()=>{if(adaptiveReport)downloadStudyJSON(adaptiveReport,'TraderPrep-adaptive-'+adaptiveReport.options.product+'-'+adaptiveReport.options.seeds.discovery+'.json')};
}

// V77.8 multi-seed synthetic research, isolated from all desk APIs.
const regimeNames={legacy:'V77.7-style route map',split:'Breakout-aware map',volume:'Volume confirmation',volatility:'Volatility confirmation',both:'Both confirmations',noPlantBoth:'Primary · no planted training'};
let regimeJob=null,regimeReport=null,regimeSerial=0;
function regimeControls(running){
 for(const id of ['regimeProduct','regimeSessions','regimeSeed','regimeRun','regimeNewSeed','regimeTab','adaptiveTab','manualPracticeTab','diagnosticTab','hypothesisTab'])$(id).disabled=running;
 $('regimeStop').disabled=!running;$('regimeExport').hidden=!regimeReport||running;
}
function regimeSeedNote(){
 const raw=$('regimeSeed').value,seed=Number(raw);$('regimeSeedNote').textContent=raw.trim()&&Number.isInteger(seed)&&seed>=0&&seed<=2147483647?'Verification seeds: '+TraderPrepPractice.regimeSeeds(seed).join(' / ')+' · fixed at start.':'Enter a whole-number seed.';
}
function regimeDetail(parent,label){
 const d=document.createElement('details'),s=document.createElement('summary');s.textContent=label;d.append(s);parent.append(d);return d;
}
function renderRegime(report){
 const out=$('regimeResults');out.replaceChildren();show('regimeResults');
 const v=report.results.overall,p=v.noPlantBoth;
 item(out,'Primary verdict',report.status,'Synthetic only · no planted breakouts in discovery or primary score. No strategy is approved for trading.');
 adaptiveMetric(out,'Primary · non-planted sessions',p.ordinary);
 adaptiveMetric(out,'Same policy · planted sessions',p.planted);
 item(out,'Stand aside benchmark','$0.00','No-trade remains available; all portfolios use separate daily risk budgets.');
 const seeds=regimeDetail(out,'Three independent verification sets');seeds.open=true;
 for(const set of report.results.verification)adaptiveMetric(seeds,'Seed '+set.seed+' · non-planted',set.variants.noPlantBoth.ordinary);
 const variants=regimeDetail(out,'Compare confirmation filters');variants.open=true;
 for(const [k,m] of Object.entries(v)){
  item(variants,regimeNames[k],money(m.ordinary.pnl),m.ordinary.trades+' non-planted trades · stressed '+money(m.ordinary.stress)+' · shuffled '+money(m.ordinary.random)+' · planted '+money(m.planted.pnl)+' · all '+money(m.all.pnl));
 }
 const maps=regimeDetail(out,'Frozen discovery route maps');
 for(const [name,policy] of Object.entries(report.policies)){
  const d=regimeDetail(maps,regimeNames[name]);
  for(const [regime,f] of Object.entries(policy)){
   const x=f&&report.training[name][regime][f];
   item(d,regime==='breakout'?'Developing breakout':adaptiveRegimes[regime],f?practiceNames[f]:'Stand aside',x?'Discovery stressed halves '+x.stress.map(money).join(' / ')+' · active days '+x.stressSessions.join(' / '):'No eligible route');
  }
 }
 const diagnostics=regimeDetail(out,'Detected market contexts · non-planted');
 const rows=report.journal.filter(x=>x.condition!=='breakout'),baseTrades=rows.flatMap(x=>x.variants.noPlantBoth.trades);
 for(const regime of Object.keys(report.contexts)){
  const n=rows.reduce((sum,x)=>sum+x.regimeBars[regime],0),trades=baseTrades.filter(x=>x.regime===regime);
  item(diagnostics,regime==='breakout'?'Developing breakout':adaptiveRegimes[regime],String(n)+' bars',trades.length+' primary fills · '+money(trades.reduce((sum,t)=>sum+t.pnl,0)));
 }
 const conditions=regimeDetail(out,'Primary results by generated condition');
 for(const [key,r] of Object.entries(p.all.conditions))item(conditions,TraderPrepPractice.scenarios[key],money(r.pnl),r.sessions+' sessions · '+r.trades+' trades · stressed '+money(r.stress));
 const note=document.createElement('p');note.className='futures-note';note.textContent='The volume and volatility thresholds are fixed at 1.25× trailing averages. Comparison filters share a discovery map; the primary map is fitted only on non-planted sessions. These are simplified synthetic conditions, not independent evidence of a real market edge. Export all verification fills and the frozen maps.';out.append(note);
}
function regimeStep(serial){
 if(serial!==regimeSerial||!regimeJob)return;
 try{
  const s=regimeJob.step(2);$('regimeProgress').value=100*s.done/s.total;
  $('regimeStatus').textContent=(s.phase==='discovery'?'Discovery':'Verification '+s.verification+'/3')+' · '+s.done+' / '+s.total+' sessions';
  if(!s.completed){setTimeout(()=>regimeStep(serial),0);return}
  regimeReport=regimeJob.report();regimeJob=null;renderRegime(regimeReport);$('regimeStatus').textContent='Completed · synthetic regime research only.';
 }catch(e){regimeJob=null;regimeReport=null;hide('regimeResults');$('regimeStatus').textContent=e.message}
 regimeControls(false);
}
if(typeof TraderPrepPractice!=='undefined'&&TraderPrepPractice.regimeExperiment){
 $('regimeTab').onclick=()=>chooseSimulator('regime');$('regimeSeed').oninput=regimeSeedNote;
 $('regimeNewSeed').onclick=()=>{$('regimeSeed').value=String(crypto.getRandomValues(new Uint32Array(1))[0]>>>1);regimeSeedNote()};
 regimeSeedNote();
 $('regimeRun').onclick=()=>{
  if(regimeJob||adaptiveJob||practiceJob||diagnosticJob||hypothesisJob)return;regimeReport=null;hide('regimeResults');hide('regimeExport');
  try{
   if(!$('regimeSeed').value.trim())throw Error('Enter a whole-number seed.');
   regimeJob=TraderPrepPractice.regimeExperiment({product:$('regimeProduct').value,seed:Number($('regimeSeed').value),sessions:Number($('regimeSessions').value)});
   regimeControls(true);show('regimeProgress');$('regimeProgress').value=0;regimeStep(++regimeSerial);
  }catch(e){regimeJob=null;regimeControls(false);$('regimeStatus').textContent=e.message}
 };
 $('regimeStop').onclick=()=>{regimeSerial++;regimeJob=null;regimeReport=null;regimeControls(false);hide('regimeResults');$('regimeStatus').textContent='Stopped · partial results discarded. No research records changed.'};
 $('regimeExport').onclick=()=>{if(regimeReport)downloadStudyJSON(regimeReport,'TraderPrep-regime-'+regimeReport.options.product+'-'+regimeReport.options.seeds.discovery+'.json')};
}

// V77.9: diagnostics are browser-local and do not access paper desk state.
const diagnosticNames={none:'No confirmation',volume:'Volume',volatility:'Volatility',both:'Both confirmations',primary:'Discovery-selected routes'};
const diagnosticContext=k=>k==='breakout'?'Developing breakout':adaptiveRegimes[k]??k;
let diagnosticJob=null,diagnosticReport=null,diagnosticSerial=0;
function diagnosticControls(running){
 for(const id of ['diagnosticProduct','diagnosticSessions','diagnosticSeed','diagnosticRun','diagnosticNewSeed','diagnosticTab','regimeTab','adaptiveTab','manualPracticeTab','hypothesisTab'])$(id).disabled=running;
 $('diagnosticStop').disabled=!running;$('diagnosticExport').hidden=!diagnosticReport||running;
}
function diagnosticSeedNote(){
 const raw=$('diagnosticSeed').value,seed=Number(raw);$('diagnosticSeedNote').textContent=raw.trim()&&Number.isInteger(seed)&&seed>=0&&seed<=2147483647?'Verification seeds: '+TraderPrepPractice.regimeSeeds(seed).join(' / ')+' · fixed at start.':'Enter a whole-number seed.';
}
function diagnosticMean(sum,n){return n?money(sum/n):'—'}
function renderDiagnostic(r){
 const out=$('diagnosticResults');out.replaceChildren();show('diagnosticResults');
 item(out,'Primary verdict',r.status,'Frozen routes · only non-planted verification contributes to the verdict. No strategy approved for trading.');
 adaptiveMetric(out,'Primary · non-planted',r.results.overall.primary.ordinary);
 adaptiveMetric(out,'Primary · planted',r.results.overall.primary.planted);
 const control=regimeDetail(out,'Calibration · can the lab detect a known edge?');control.open=true;
 item(control,'Paired control check',r.calibration.passed?'Passed':'Inconclusive / failed','Known artificial cue must pass; paired random continuation must not pass. This validates a fixed control, not general market skill.');
 for(const [k,v] of Object.entries(r.calibration.verdicts)){
  item(control,k==='edge'?'Known planted continuation':'No-edge random continuation',v.accepted?'Accepted':'Not accepted','Discovery '+(v.discoveryEligible?'eligible':'ineligible')+' · verification stress '+r.calibration.verification.map(x=>money(x[k].stress)).join(' / '));
 }
 const independent=regimeDetail(out,'Independent confirmation maps · verification');independent.open=true;
 for(const [k,m] of Object.entries(r.results.overall)){
  const n=k==='primary'?Object.values(r.policies.primary).filter(Boolean).length:Object.values(r.policies[k]).filter(Boolean).length;
  item(independent,diagnosticNames[k],money(m.ordinary.pnl),n+' frozen routes · '+m.ordinary.trades+' non-planted trades · stress '+money(m.ordinary.stress)+' · shuffled '+money(m.ordinary.random)+' · planted '+money(m.planted.pnl));
 }
 const seeds=regimeDetail(out,'Primary · three independent verification sets');
 for(const set of r.results.verification)adaptiveMetric(seeds,'Seed '+set.seed,set.variants.primary.ordinary);
 const route=regimeDetail(out,'Primary frozen route map');
 for(const [context,p] of Object.entries(r.policies.primary))item(route,diagnosticContext(context),p?practiceNames[p.family]:'Stand aside',p?diagnosticNames[p.filter]:'No eligible candidate');
 const training=regimeDetail(out,'Discovery evidence · all entry candidates');
 for(const [k,contexts] of Object.entries(r.training)){
  const d=regimeDetail(training,diagnosticNames[k]+' · independent fitting');
  const candidates=Object.entries(contexts).flatMap(([regime,fs])=>Object.entries(fs).map(([family,x])=>({regime,family,x}))).sort((a,b)=>b.x.stress.reduce((s,v)=>s+v,0)-a.x.stress.reduce((s,v)=>s+v,0));
  for(const {regime,family,x} of candidates){
   const eligible=r.policies[k][regime]===family;
   item(d,practiceNames[family]+' · '+diagnosticContext(regime),money(x.stress.reduce((s,v)=>s+v,0)),(eligible?'Selected · ':'')+'Base halves '+x.base.map(money).join(' / ')+' · stress halves '+x.stress.map(money).join(' / ')+' · stress active days '+x.stressSessions.join(' / '));
  }
 }
 const entry=regimeDetail(out,'Entry quality · discovery only');entry.open=true;
 item(entry,'10-bar mark','Diagnostic only','Earliest raw signal per family and session, even outside the route map. When modeled entry fills, compare its 10-bar mark after costs (ignores actual protective exits). Repeated families can overlap.');
 for(const [f,bins] of Object.entries(r.diagnostics.entry)){
  const b=bins.all;if(!b)continue;
  const d=regimeDetail(entry,practiceNames[f]+' · '+diagnosticMean(b.horizonNet,b.fills)+' / filled entry');
  for(const [k,x] of Object.entries(bins)){
   const [type,value]=k.split(':');const label=type==='regime'?diagnosticContext(value):type==='confirmation'?diagnosticNames[value]:value?type+' · '+value:'All sampled entries';
   item(d,label,diagnosticMean(x.horizonNet,x.fills),x.fills+' / '+x.signals+' fills · '+x.horizonPositive+' positive 10-bar marks · '+x.bracketWins+' bracket wins · bracket avg '+diagnosticMean(x.bracketNet,x.fills));
  }
 }
 const exit=regimeDetail(out,'Exit quality · matched discovery entries');exit.open=true;
 for(const [f,b] of Object.entries(r.diagnostics.exits)){
  const d=regimeDetail(exit,practiceNames[f]+' · '+b.matched+' matched entries');
  for(const [k,x] of Object.entries(b.base))item(d,practiceNames[k],diagnosticMean(x,b.matched),'Average stressed '+diagnosticMean(b.stress[k],b.matched)+' · same entry and original bracket risk; no replacement trades');
 }
 const note=document.createElement('p');note.className='futures-note';note.textContent='Discovery diagnostics are exploratory; raw signals outside the predefined route map are not candidates for automatic selection. Control pairs are separate from normal training and deliberately simplified. Synthetic results do not establish market profitability. Export the report for full discovery samples and verification fills.';out.append(note);
}
function diagnosticStep(serial){
 if(serial!==diagnosticSerial||!diagnosticJob)return;
 try{
  const s=diagnosticJob.step(2);$('diagnosticProgress').value=100*s.done/s.total;
  $('diagnosticStatus').textContent=(s.phase==='discovery'?'Discovery':'Verification '+s.verification+'/3')+(s.calibration?' · paired calibration':'')+' · '+s.done+' / '+s.total+' work units';
  if(!s.completed){setTimeout(()=>diagnosticStep(serial),0);return}
  diagnosticReport=diagnosticJob.report();diagnosticJob=null;renderDiagnostic(diagnosticReport);$('diagnosticStatus').textContent='Completed · synthetic strategy diagnostics only.';
 }catch(e){diagnosticJob=null;diagnosticReport=null;hide('diagnosticResults');$('diagnosticStatus').textContent=e.message}
 diagnosticControls(false);
}
if(typeof TraderPrepPractice!=='undefined'&&TraderPrepPractice.diagnosticExperiment){
 $('diagnosticTab').onclick=()=>chooseSimulator('diagnostic');$('diagnosticSeed').oninput=diagnosticSeedNote;
 $('diagnosticNewSeed').onclick=()=>{$('diagnosticSeed').value=String(crypto.getRandomValues(new Uint32Array(1))[0]>>>1);diagnosticSeedNote()};diagnosticSeedNote();
 $('diagnosticRun').onclick=()=>{
  if(diagnosticJob||regimeJob||adaptiveJob||practiceJob||hypothesisJob)return;diagnosticReport=null;hide('diagnosticResults');hide('diagnosticExport');
  try{
   if(!$('diagnosticSeed').value.trim())throw Error('Enter a whole-number seed.');
   diagnosticJob=TraderPrepPractice.diagnosticExperiment({product:$('diagnosticProduct').value,seed:Number($('diagnosticSeed').value),sessions:Number($('diagnosticSessions').value)});
   diagnosticControls(true);show('diagnosticProgress');$('diagnosticProgress').value=0;diagnosticStep(++diagnosticSerial);
  }catch(e){diagnosticJob=null;diagnosticControls(false);$('diagnosticStatus').textContent=e.message}
 };
 $('diagnosticStop').onclick=()=>{diagnosticSerial++;diagnosticJob=null;diagnosticReport=null;diagnosticControls(false);hide('diagnosticResults');$('diagnosticStatus').textContent='Stopped · partial results discarded. No research records changed.'};
 $('diagnosticExport').onclick=()=>{if(diagnosticReport)downloadStudyJSON(diagnosticReport,'TraderPrep-diagnostic-'+diagnosticReport.options.product+'-'+diagnosticReport.options.seeds.discovery+'.json')};
}

// V78.0: frozen, browser-local Hypothesis Lab. No desk state.
let hypothesisJob=null,hypothesisReport=null,hypothesisSerial=0;
function hypothesisControls(running){
 for(const id of ['hypothesisProduct','hypothesisSessions','hypothesisSeed','hypothesisRun','hypothesisNewSeed','hypothesisTab','diagnosticTab','regimeTab','adaptiveTab','manualPracticeTab'])$(id).disabled=running;
 $('hypothesisStop').disabled=!running;$('hypothesisExport').hidden=!hypothesisReport||running;
}
function hypothesisSeedNote(){
 const raw=$('hypothesisSeed').value,seed=Number(raw);$('hypothesisSeedNote').textContent=raw.trim()&&Number.isInteger(seed)&&seed>=0&&seed<=2147483647?'Verification seeds: '+TraderPrepPractice.hypothesisSeeds(seed).join(' / ')+' · repeat a master only to reproduce.':'Enter a whole-number seed.';
}
const hypothesisCheckNames={sufficientActivity:'20 active days at both cost levels',positiveBase:'positive base P&L',positiveStress:'positive stressed P&L',beatsUnfilteredBase:'beats unfiltered at base costs',beatsUnfilteredStress:'beats unfiltered at stressed costs',beatsShuffledBase:'beats shuffled at base costs',beatsShuffledStress:'beats shuffled at stressed costs',noOvershoot:'no observed daily gate overshoot'};
function hypothesisMetricLine(parent,name,m){
 item(parent,name,money(m.pnl),m.trades+' trades · stress '+money(m.stress)+' · '+diagnosticMean(m.pnl,m.trades)+' avg / trade · '+m.activeSessions+' / '+m.stressActiveSessions+' base / stress active days · '+m.dailyOvershoots+' / '+m.stressOvershoots+' overshoots');
}
function renderHypothesis(r){
 const out=$('hypothesisResults');out.replaceChildren();show('hypothesisResults');
 item(out,'Hypothesis verdict',r.status,'Three fixed independent hypotheses; a synthetic pass never approves trading.');
 item(out,'No-trade benchmark','$0.00','Separate simulated portfolios. No combined account equity.');
 for(const h of r.hypotheses){
  const v=r.verdicts[h.id],a=r.results.overall[h.id];
  const d=regimeDetail(out,h.label+' · '+v.status);d.open=true;
  hypothesisMetricLine(d,'Filtered · non-planted',a.filtered.ordinary);
  hypothesisMetricLine(d,'Unfiltered · same first signal',a.unfiltered.ordinary);
  hypothesisMetricLine(d,'Shuffled · same-scenario donor',a.shuffled.ordinary);
  hypothesisMetricLine(d,'Filtered · planted separately',a.filtered.planted);
  const set=regimeDetail(d,'Three verification sets · pass rules');
  for(const gate of v.sets){
   const m=r.results.sets.find(x=>x.seed===gate.seed).hypotheses[h.id];
   const block=regimeDetail(set,'Seed '+gate.seed+' · '+(gate.passed?'Passed':'Not passed'));
   hypothesisMetricLine(block,'Filtered',m.filtered.ordinary);
   hypothesisMetricLine(block,'Unfiltered',m.unfiltered.ordinary);
   hypothesisMetricLine(block,'Shuffled',m.shuffled.ordinary);
   const fails=Object.entries(gate.checks).filter(([,ok])=>!ok).map(([key])=>hypothesisCheckNames[key]);
   item(block,'Pass rules',gate.passed?'All passed':'Not met',fails.join(' · ')||'Every predeclared check passed.');
  }
  const conditions=regimeDetail(d,'Filtered result by generated condition');
  for(const [key,x] of Object.entries(a.filtered.all.conditions))item(conditions,TraderPrepPractice.scenarios[key],money(x.pnl),x.sessions+' sessions · '+x.trades+' trades · stress '+money(x.stress));
 }
 const note=document.createElement('p');note.className='futures-note';note.textContent='Gate results are conservative screens, not formal statistical significance tests. The synthetic scenarios are simplified. Do not pick the best seed or alter a hypothesis after looking at these verification results. Export to retain the complete journal.';out.append(note);
}
function hypothesisStep(serial){
 if(serial!==hypothesisSerial||!hypothesisJob)return;
 try{
  const s=hypothesisJob.step(4);$('hypothesisProgress').value=100*s.done/s.total;
  $('hypothesisStatus').textContent='Verification '+s.set+'/3 · '+s.done+' / '+s.total+' sessions';
  if(!s.completed){setTimeout(()=>hypothesisStep(serial),0);return}
  hypothesisReport=hypothesisJob.report();hypothesisJob=null;renderHypothesis(hypothesisReport);$('hypothesisStatus').textContent='Completed · frozen synthetic hypotheses only.';
 }catch(e){hypothesisJob=null;hypothesisReport=null;hide('hypothesisResults');$('hypothesisStatus').textContent=e.message}
 hypothesisControls(false);
}
if(typeof TraderPrepPractice!=='undefined'&&TraderPrepPractice.hypothesisExperiment){
 $('hypothesisTab').onclick=()=>chooseSimulator('hypothesis');$('hypothesisSeed').oninput=hypothesisSeedNote;
 $('hypothesisNewSeed').onclick=()=>{$('hypothesisSeed').value=String(crypto.getRandomValues(new Uint32Array(1))[0]>>>1);hypothesisSeedNote()};hypothesisSeedNote();
 $('hypothesisRun').onclick=()=>{
  if(hypothesisJob||diagnosticJob||regimeJob||adaptiveJob||practiceJob)return;hypothesisReport=null;hide('hypothesisResults');hide('hypothesisExport');
  try{
   if(!$('hypothesisSeed').value.trim())throw Error('Enter a whole-number seed.');
   hypothesisJob=TraderPrepPractice.hypothesisExperiment({product:$('hypothesisProduct').value,seed:Number($('hypothesisSeed').value),sessions:Number($('hypothesisSessions').value)});
   hypothesisControls(true);show('hypothesisProgress');$('hypothesisProgress').value=0;hypothesisStep(++hypothesisSerial);
  }catch(e){hypothesisJob=null;hypothesisControls(false);$('hypothesisStatus').textContent=e.message}
 };
 $('hypothesisStop').onclick=()=>{hypothesisSerial++;hypothesisJob=null;hypothesisReport=null;hypothesisControls(false);hide('hypothesisResults');$('hypothesisStatus').textContent='Stopped · partial results discarded. No research records changed.'};
 $('hypothesisExport').onclick=()=>{if(hypothesisReport)downloadStudyJSON(hypothesisReport,'TraderPrep-hypotheses-'+hypothesisReport.options.product+'-'+hypothesisReport.options.masterSeed+'.json')};
}

// Separate acquisition authorization, never sent by the simulator.
let collectionState=null,collectionBusy=false,collectionSeq=0;
function resetCollection(){
 collectionState=null;collectionBusy=false;collectionSeq++;hide('collectionPanel');$('collectionDetails').replaceChildren();$('collectionStatus').textContent='No automatic downloads authorized.';collectionControls();
}
function collectionControls(){
 const auth=connected&&ready&&!!token,job=collectionState?.job;
 $('collectionAuthorize').disabled=!auth||collectionBusy||!collectionState?.eligible||job?.status==='enabled'||Number($('collectionAllowance').value)<(job?.reservedCents??0);
 $('collectionPause').disabled=!auth||collectionBusy||job?.status!=='enabled'||!!job?.pending;
 $('collectionRefresh').disabled=!auth||collectionBusy||!freshPlan;$('collectionAllowance').disabled=collectionBusy||job?.status==='enabled'||!!job?.pending||job?.status==='blocked';
}
async function loadCollection(ctx,action='futuresResearchCollectionStatus',maxCents){
 if(!ctx||ctx!==freshPlanContext||ctx.seq!==researchAuditSeq||!freshForward||collectionBusy||!connected||!ready||!token)return;
 collectionBusy=true;show('collectionPanel');collectionControls();const seq=++collectionSeq;
 try{
  const r=await api(action,{id:ctx.id,product:ctx.product,...(action==='futuresResearchCollectionStatus'?{}:{confirm:true,collectionVersion:1,...(action==='futuresResearchCollectionAuthorize'?{maxCents}:{})})});
  if(seq!==collectionSeq||ctx!==freshPlanContext)return;
  if(r.collectionVersion!==1)throw Error('Scheduled collection backend is unavailable.');
  collectionState=r;const j=r.job,details=$('collectionDetails');details.replaceChildren();
  $('collectionStatus').textContent=j.status+' · '+j.message;
  item(details,'Lifetime estimated budget reserved',money(j.reservedCents/100)+' / '+money(j.maxCents/100),'Provider billing may differ. At most $0.10 estimate per session and existing shared $1/day cap.');
  item(details,'Cache occupancy',r.cache.count+' / '+r.cache.capacity,r.cache.enabled?'Private cache enabled':'Enable private cache before authorizing; no downloads without retention.');
  item(details,'Elapsed dates awaiting evaluator',String(r.awaitingCache.length),r.awaitingCache.join(', ')||'No elapsed eligible dates outstanding.');
  if(r.globalBlock)item(details,'Automatic collection blocked',r.globalBlock+' needs billing review','No scheduled download on either market until reviewed.');
  if(j.invalidCachedDates?.length)item(details,'Incomplete immutable cache',String(j.invalidCachedDates.length),j.invalidCachedDates.join(', ')+' · no replacements; later windows may still be collected.');
  if(j.pending)item(details,'Billing review required',j.pending.date,'May have been billed. All automatic collection is blocked; check Databento usage. No retry.');
  if(j.entries.length)item(details,'Downloaded by collector',String(j.entries.filter(x=>x.status==='stored').length),j.entries.at(-1).date+' · '+j.entries.at(-1).status);
  if(action!=='futuresResearchCollectionStatus'||j.status==='enabled')$('collectionAllowance').value=String(j.maxCents);
 }catch(e){if(seq===collectionSeq&&ctx===freshPlanContext){collectionState=null;$('collectionStatus').textContent=e.message+' · Refresh before retrying.'}}
 finally{if(seq===collectionSeq&&ctx===freshPlanContext){collectionBusy=false;collectionControls()}}
}
$('collectionAllowance').onchange=collectionControls;
$('collectionRefresh').onclick=()=>loadCollection(freshPlanContext);
$('collectionAuthorize').onclick=()=>{
 const cents=Number($('collectionAllowance').value),ctx=freshPlanContext;if(!collectionState?.eligible||collectionBusy||!ctx)return;
 if(!confirm('Authorize Databento historical downloads for this exact frozen '+ctx.product+' plan only, with '+money(cents/100)+' total estimated allowance including prior reservations? Existing $0.10/window and $1/day estimate caps apply. Provider charges may differ from estimates. No broker orders or AI. Failed/ambiguous downloads stop automatic collection.'))return;
 loadCollection(ctx,'futuresResearchCollectionAuthorize',cents);
};
$('collectionPause').onclick=()=>{if(collectionBusy||collectionState?.job?.status!=='enabled'||!confirm('Pause future automatic downloads? Previously reserved estimates remain recorded. Forward evaluation will continue using cached sessions.'))return;loadCollection(freshPlanContext,'futuresResearchCollectionPause')};

/* V78.1: read-only aggregate local research. No provider or broker access. */
function initResearchOverview(){
 const data=JSON.parse($('researchSnapshot').content.textContent);
 const dollars=n=>Number.isFinite(n)?money(n):'—',count=n=>Number.isFinite(n)?n.toLocaleString('en-US'):'—',pct=n=>Number.isFinite(n)?(100*n).toFixed(1)+'%':'—';
 const readable={baseline20:'Original 20-minute baseline',dense3:'Dense confirmation',stableReturn:'Stable return',stableBoundaryRetry:'Stable boundary retry',perfect:'Perfect current label',causalSame:'Adaptive causal selector',causalRaw:'Without confidence filter',causalStatic:'Static classifier',baseline5:'Existing · 5-minute refresh',baseline1:'Existing · 1-minute refresh',refitLong5:'Refit long · 5 minutes',refitLong1:'Refit long · 1 minute',fast1:'Fast detector',medium1:'Medium detector',adaptive1:'Adaptive detector',slowVeto1:'Disagreement veto',consensus1:'Fast/medium consensus',alarmConsensus1:'Price-alarm consensus',oracle5:'Perfect label · 5 minutes',oracle1:'Perfect label · 1 minute'};
 const title=k=>readable[k]||k.replace(/([a-z])([A-Z])/g,'$1 $2');
 const make=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
 const fill=(id,rows)=>{const body=$(id).querySelector('tbody');body.replaceChildren();for(const row of rows){const tr=make('tr');for(const v of row)tr.append(make('td',String(v)));body.append(tr)}};
 const batches=data.batches,latest=batches.at(-1),b8=batches.find(b=>b.batch===8),p9=latest.details.diagnostic;
 $('riAsOf').textContent='Snapshot '+data.asOf;$('riUnique').textContent=count(data.uniqueSyntheticSessions);$('riLatest').textContent=String(data.newestBatch).padStart(2,'0');
 const mapRows=[['Directional','Channel Break · fixed bracket','candidate'],['Mean-reverting','Failed Sweep · trailing stop','candidate'],['Compression','Stand aside','hold'],['Other / uncertain','Stand aside','hold']];
 for(const [ctx,strat,state] of mapRows){const row=make('div',undefined,'ri-map-row');row.append(make('strong',ctx),make('span',strat,state));$('riMap').append(row)}
 const bars=[['Perfect current label',p9.pools.oracle1.stress],['1-minute refresh',p9.pools.baseline1.stress],['5-minute refresh',p9.pools.baseline5.stress],['Static label',b8.pools.causalStatic.stress]];
 const max=Math.max(...bars.map(x=>x[1]));
 for(const [label,value] of bars){const row=make('div',undefined,'ri-bar-row'),legend=make('div',undefined,'ri-bar-label'),track=make('div',undefined,'ri-bar-track'),bar=make('progress');legend.append(make('span',label),make('strong',dollars(value)));bar.max=max;bar.value=value;bar.setAttribute('aria-label',label+' '+dollars(value));track.append(bar);row.append(legend,track);$('riBars').append(row)}
 fill('riRecognition',['baseline5','baseline1','fast1','adaptive1'].map(k=>[title(k),pct(p9.lag[k].directional.within10Fraction),pct(p9.lag[k]['mean-reverting'].within10Fraction)]));
 for(const b of [...batches].reverse()){const o=make('option',String(b.batch).padStart(2,'0')+' · '+b.title);o.value=String(b.batch);$('riBatch').append(o)}
 for(const b of data.earlier){const e=make('p',String(b.batch).padStart(2,'0')+' · '+b.title+' — '+b.assessment);$('riEarlier').append(e)}
 const defaultKeys={4:'dense3',5:'stableReturn',6:'stableBoundaryRetry',7:'stableBoundaryRetry',8:'causalSame',9:'baseline1'};
 function current(){return batches.find(b=>String(b.batch)===$('riBatch').value)||latest}
 function renderPolicy(){
  const b=current(),k=$('riPolicy').value,m=b.pools[k];if(!m)return;
  $('riVerdict').textContent=b.stage+' · '+b.assessment;
  const metrics=[['Simulated trades',count(m.trades)],['Stressed net',dollars(m.stress)],['Base net',dollars(m.base)],['Observed gate overshoots',count(m.overshoots)]];
  $('riMetrics').replaceChildren();for(const [label,value] of metrics){const e=make('div');e.append(make('small',label),make('strong',value));$('riMetrics').append(e)}
  fill('riGroupTable',b.groups.map((g,i)=>{const x=g.metrics[k]||{};return [g.model+' · '+(i+1),count(x.trades),dollars(x.base),dollars(x.stress)]}));
  fill('riPoolTable',Object.entries(b.pools).map(([key,x])=>[title(key),count(x.trades),dollars(x.stress)]));
  $('riArchive').textContent='Source: '+b.archive+' · SHA-256 '+b.sha256.slice(0,12)+'… · aggregate only; full checkpoint contains journal.';
 }
 function renderBatch(){const b=current();$('riPolicy').replaceChildren();for(const k of Object.keys(b.pools)){const o=make('option',title(k));o.value=k;$('riPolicy').append(o)}$('riPolicy').value=defaultKeys[b.batch]||Object.keys(b.pools)[0];renderPolicy()}
 $('riBatch').onchange=renderBatch;$('riPolicy').onchange=renderPolicy;$('riExport').onclick=()=>downloadStudyJSON(data,'TraderPrep-Local-Research-Intelligence-2026-12-26.json');
 $('riHistorical').onclick=()=>selectLab('futures','research');$('riForward').onclick=()=>selectLab('futures','results');$('riSimulator').onclick=()=>selectLab('futures','practice');
 renderBatch();
}
try{initResearchOverview()}catch(e){console.error(e);$('riVerdict').textContent='Research snapshot unavailable. Existing paper controls remain available.'}
// V78.1 stock regime replay: pure, offline, provisional transfer hypotheses.
function stockReplayCSV(text){
 const lines=text.trim().replace(/^\uFEFF/,'').split(/\r?\n/);if(lines.length>200001)throw Error('Maximum 200,000 rows.');
 const headers=lines.shift().split(',').map(x=>x.trim().toLowerCase());const fields=['timestamp','open','high','low','close'];
 if(!fields.every(k=>headers.includes(k)))throw Error('CSV needs timestamp, open, high, low, close.');
 const bars=lines.filter(x=>x.trim()).map(line=>{const cols=line.split(',');const t=cols[headers.indexOf('timestamp')]?.trim();if(!t||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(t))throw Error('Timestamp must be ISO with explicit timezone.');
 const time=Date.parse(t),[o,h,l,c]=fields.slice(1).map(k=>{const v=cols[headers.indexOf(k)]?.trim();return v?Number(v):NaN});
 if(!Number.isFinite(time)||time%60000||![o,h,l,c].every(x=>Number.isFinite(x)&&x>0)||h<Math.max(o,c,l)||l>Math.min(o,c))throw Error('Invalid minute or OHLC row.');
 return {time,o,h,l,c}});
 return bars;
}
function stockReplaySessions(bars){
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}),days=new Map(),seen=new Set();
 for(const b of bars){if(seen.has(b.time))throw Error('Duplicate timestamp. Use one symbol only.');seen.add(b.time);const p=Object.fromEntries(fmt.formatToParts(b.time).map(x=>[x.type,x.value])),m=+p.hour*60+ +p.minute;if(m<570||m>=690)continue;const d=p.year+'-'+p.month+'-'+p.day;if(!days.has(d))days.set(d,[]);days.get(d).push({...b,m})}
 let excluded=0;const sessions=[];for(const [date,rows] of [...days].sort(([a],[b])=>a.localeCompare(b))){rows.sort((a,b)=>a.time-b.time);if(rows.length!==120||rows.some((r,i)=>r.m!==570+i)){excluded++;continue}sessions.push({date,rows})}return {sessions,excluded};
}
function stockRegime(rows,i){
 if(i<19)return 'uncertain';const w=rows.slice(i-19,i+1),first=w[0].c,last=w.at(-1).c,move=(last-first)/first,travel=w.slice(1).reduce((a,b,j)=>a+Math.abs(b.c-w[j].c),0),eff=travel?Math.abs(last-first)/travel:0,span=(Math.max(...w.map(b=>b.h))-Math.min(...w.map(b=>b.l)))/first;
 if(span<.0018)return 'compression';if(eff>=.45&&move>.0015)return 'up';if(eff>=.45&&move<-.0015)return 'down';if(eff<=.27)return 'range';return 'uncertain';
}
function stockReplayPolicy(rows,policy,bps){
 let cash=0,peak=0,drawdown=0,p=null,pending=null,regime='uncertain',confirmed='uncertain',streak=0,trades=0;const fills=[];
 const cost=bps/10000;function exit(price,i,reason){const pnl=p.qty*price*(1-cost)-50;cash+=pnl;peak=Math.max(peak,cash);drawdown=Math.max(drawdown,peak-cash);fills.push({entryMinute:p.i,exitMinute:i,regime:p.regime,reason,pnl});p=null;trades++}
 for(let i=0;i<rows.length;i++){const b=rows[i];
  if(pending&&!p){const entry=b.o*(1+cost);p={entry,qty:50/entry,stop:entry*.995,target:entry*1.01,i,regime:pending,max:entry};pending=null}
  if(p){if(b.o<=p.stop)exit(b.o,i,'gap-stop');else if(b.l<=p.stop)exit(p.stop,i,'stop');else if(p.regime==='up'&&b.h>=p.target)exit(p.target,i,'target');else if(i===rows.length-1)exit(b.c,i,'session-end');else if(p.regime==='range'){p.max=Math.max(p.max,b.h);if(p.max>=p.entry*1.003)p.stop=Math.max(p.stop,p.max*.997)}}
  if(policy!=='reserve'&&i>=19&&i<rows.length-1){
   const cadence=policy==='selector5'?5:1;if((i-19)%cadence===0){const next=stockRegime(rows,i);if(next!==regime){regime=next;streak=1;confirmed='uncertain'}else streak++;if(policy!=='abstain1'||streak>=3)confirmed=regime}
   if(!p&&trades<3&&cash> -1){const prev=rows.slice(i-10,i),hi=Math.max(...prev.map(r=>r.h)),lo=Math.min(...prev.map(r=>r.l));if(confirmed==='up'&&b.c>hi)pending='up';else if(confirmed==='range'&&b.l<lo&&b.c>lo)pending='range'}
  }
 }
 return {net:cash,trades,drawdown,fills};
}
function stockReplayRun(bars,source,symbol){
 const {sessions,excluded}=stockReplaySessions(bars);if(sessions.length<2)throw Error('At least two complete 120-minute sessions are needed.');
 const cut=Math.max(1,Math.floor(sessions.length*.6)),policies=['reserve','selector5','selector1','abstain1'];const results=[];
 for(const policy of policies)for(const [segment,days] of [['Earlier',sessions.slice(0,cut)],['Later',sessions.slice(cut)]]){
  const calc=bps=>{let net=0,peak=0,drawdown=0,trades=0;const journal=[];for(const day of days){const r=stockReplayPolicy(day.rows,policy,bps);for(const f of r.fills){net+=f.pnl;peak=Math.max(peak,net);drawdown=Math.max(drawdown,peak-net);journal.push({date:day.date,...f})}trades+=r.trades}return {net,drawdown,trades,journal}};
  results.push({policy,segment,sessions:days.length,base:calc(2),stress:calc(5)});
 }
 return {schema:1,source,symbol,sessions:sessions.length,excluded,first:sessions[0].date,last:sessions.at(-1).date,cut,results,promotion:false};
}
function stockReplayDemo(){
 const bars=[];for(let d=0;d<10;d++){const start=Date.UTC(2026,0,5+d+2*Math.floor(d/5),14,30);let prior=100;for(let i=0;i<120;i++){const slope=d%3===0?.023:d%3===1?-.018:0,c=100+slope*i+.13*Math.sin(i*.75+d),o=prior;bars.push({time:start+i*60000,o,c,h:Math.max(o,c)+.015,l:Math.min(o,c)-.015});prior=c}}return bars;
}
function stockHistoryWeeks(end,weeks,now=Date.now()){
 const day=86400000,t=Date.parse(end+'T00:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(end)||!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==end||new Date(t).getUTCDay()!==1||t+7*day>now-15*60000||![4,13,26,52].includes(weeks)||t-(weeks-1)*7*day<Date.UTC(2016,0,1))throw Error('Choose a completed Monday and supported lookback since 2016.');
 return Array.from({length:weeks},(_,i)=>new Date(t-(weeks-1-i)*7*day).toISOString().slice(0,10));
}
function stockHistoryValidate(r,symbol,feed,week){
 if(r?.historyVersion!==1||r.source!=='alpaca'||r.adjustment!=='raw'||r.symbol!==symbol||r.feed!==feed||r.week!==week||!Array.isArray(r.bars)||r.bars.length>600||!Array.isArray(r.coverage)||r.coverage.length>5||typeof r.cached!=='boolean')throw Error('Unexpected Alpaca history response.');
 const start=Date.parse(week+'T00:00:00Z'),end=start+7*86400000;
 for(const b of r.bars)if(!Number.isFinite(b.time)||b.time%60000||b.time<start||b.time>=end||![b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)||b.h<Math.max(b.o,b.c,b.l)||b.l>Math.min(b.o,b.c))throw Error('Invalid historical bar.');
 const counts=new Map();for(const c of r.coverage){if(!/^\d{4}-\d{2}-\d{2}$/.test(c.date)||counts.has(c.date)||Date.parse(c.date)<start||Date.parse(c.date)>=end||!Number.isInteger(c.count)||c.count<0||c.count>120||c.complete!==(c.count===120))throw Error('Invalid history coverage.');counts.set(c.date,c.count)}
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}),actual=new Map(),seen=new Set();
 for(const b of r.bars){const p=Object.fromEntries(fmt.formatToParts(b.time).map(x=>[x.type,x.value])),d=p.year+'-'+p.month+'-'+p.day,m=+p.hour*60+ +p.minute;if(m<570||m>=690||seen.has(b.time)||!counts.has(d))throw Error('Invalid opening-window history.');seen.add(b.time);actual.set(d,(actual.get(d)||0)+1)}
 for(const [d,n] of counts)if((actual.get(d)||0)!==n)throw Error('Alpaca coverage does not reconcile.');
 return r;
}
// Stock discovery v1: fixed configurations; only training ranks candidates.
function stockDiscoveryConfigs(){
 const out=[];for(const setup of ['breakout','pullback','failed-sweep'])for(const [lookback,cadence] of [[15,5],[30,15],[45,30]])for(const stop of [1.5,2.5])for(const reward of [1.5,2.5])for(const [hold,cap] of [[30,1],[60,2]])out.push({id:[setup,lookback,cadence,stop,reward,hold,cap].join('/'),setup,lookback,cadence,stop,reward,hold,cap});
 return out;
}
function stockDiscoveryDay(rows,config,bps,cutoff=rows.length){
 let pos=null,pending=null,net=0,regime='uncertain',prevRegime='uncertain',trades=0;const fills=[],cost=bps/10000;
 const close=(price,i,reason)=>{const pnl=pos.qty*price*(1-cost)-50;net+=pnl;trades++;fills.push({entry:pos.i,exit:i,pnl,reason});pos=null};
 for(let i=0;i<cutoff;i++){
  const b=rows[i];if(pending&&!pos){const entry=b.o*(1+cost),risk=Math.max(entry*.0012,pending.atr*config.stop);pos={i,qty:50/entry,stop:entry-risk,target:entry+risk*config.reward};pending=null}
  if(pos){if(b.o<=pos.stop)close(b.o,i,'gap-stop');else if(b.l<=pos.stop)close(pos.stop,i,'stop');else if(b.h>=pos.target)close(pos.target,i,'target');else if(i-pos.i+1>=config.hold||i===rows.length-1)close(b.c,i,'time');}
  if(i<config.lookback||i>=rows.length-1)continue;
  const w=rows.slice(i-config.lookback+1,i+1),prior=rows.slice(i-10,i),hi=Math.max(...prior.map(x=>x.h)),lo=Math.min(...prior.map(x=>x.l)),first=w[0].c,travel=w.slice(1).reduce((n,x,j)=>n+Math.abs(x.c-w[j].c),0),move=(b.c-first)/first,eff=travel?Math.abs(b.c-first)/travel:0,span=(Math.max(...w.map(x=>x.h))-Math.min(...w.map(x=>x.l)))/first;
  const current=span<.0018?'compression':eff>=.40&&move>.001?'up':eff>=.40&&move<-.001?'down':eff<=.30?'range':'uncertain';
  if((i-config.lookback)%config.cadence===0){prevRegime=regime;regime=current}
  // Require current closed-bar state to agree with two cadence observations; do not trade disagreement.
  if(!pos&&!pending&&trades<config.cap&&net> -1&&current===regime&&regime===prevRegime){
   const mean=prior.reduce((n,x)=>n+x.c,0)/prior.length;
   const signal=config.setup==='breakout'?regime==='up'&&b.c>hi:config.setup==='pullback'?regime==='up'&&rows[i-1].c<=mean&&b.c>mean:regime==='range'&&b.l<lo&&b.c>lo;
   if(signal){const atr=rows.slice(i-13,i+1).reduce((n,x,j)=>{const priorClose=rows[i-14+j].c;return n+Math.max(x.h-x.l,Math.abs(x.h-priorClose),Math.abs(x.l-priorClose))},0)/14;if(atr>0)pending={atr}}
  }
 }
 return {net,trades,fills};
}
function stockDiscoveryMetrics(days,config,bps){
 let net=0,peak=0,drawdown=0,trades=0,positive=0;const group=[0,0,0],journal=[];
 for(let i=0;i<days.length;i++){const d=days[i],r=stockDiscoveryDay(d.rows,config,bps);if(r.net>0)positive++;group[Math.min(2,Math.floor(i*3/days.length))]+=r.net;for(const f of r.fills){net+=f.pnl;trades++;peak=Math.max(peak,net);drawdown=Math.max(drawdown,peak-net);journal.push({date:d.date,...f})}}
 return {net,trades,drawdown,positive,groups:group,journal};
}
function stockDiscoveryRun(bars,source,symbol,feed){
 const {sessions,excluded}=stockReplaySessions(bars);if(sessions.length<40)throw Error('Discovery requires at least 40 complete sessions.');
 const trainEnd=Math.floor(sessions.length*.5),validateEnd=Math.floor(sessions.length*.75),train=sessions.slice(0,trainEnd),validation=sessions.slice(trainEnd,validateEnd),reserved=sessions.slice(validateEnd);
 const configs=stockDiscoveryConfigs(),summary=m=>({net:m.net,trades:m.trades,drawdown:m.drawdown,positive:m.positive,groups:m.groups});
 const scored=configs.map(config=>{const base=summary(stockDiscoveryMetrics(train,config,2)),stress=summary(stockDiscoveryMetrics(train,config,5));return {config,base,stress,eligible:base.net>0&&stress.net>0&&stress.trades>=15&&stress.groups.every(x=>x>0)}});
 scored.sort((a,b)=>b.stress.net-a.stress.net||a.config.id.localeCompare(b.config.id));const qualified=scored.filter(x=>x.eligible),chosen=qualified[0]||null;
 let later=null,holdout=null;
 if(chosen){const config=chosen.config,base=stockDiscoveryMetrics(validation,config,2),stress=stockDiscoveryMetrics(validation,config,5),passed=base.net>0&&stress.net>0&&stress.trades>=8&&stress.groups.every(x=>x>0);later={base,stress,passed};if(passed){const base=stockDiscoveryMetrics(reserved,config,2),stress=stockDiscoveryMetrics(reserved,config,5);holdout={base,stress,passed:base.net>0&&stress.net>0&&stress.trades>=8&&stress.groups.every(x=>x>0)}}}
 return {version:1,source,symbol,feed,sessions:sessions.length,excluded,split:{training:train.length,validation:validation.length,reserved:reserved.length,trainingFirst:train[0].date,trainingLast:train.at(-1).date,validationFirst:validation[0].date,validationLast:validation.at(-1).date,reservedFirst:reserved[0].date,reservedLast:reserved.at(-1).date},candidates:scored.length,eligible:qualified.length,scored,selected:chosen,later,holdout,promotion:false,limitation:'Prior baseline exposed aggregate results across these dates. New configurations are frozen before validation; reserved data are not fully independent prospective evidence.'};
}

// V78.3 paired entry diagnostics: compare identical exit configurations with and without regime gates.
function stockDiagnosticConfigs(){
 const out=[];for(const setup of ['channel','opening-range','pullback','failed-sweep'])for(const gate of ['none','relaxed','consensus','relaxed-vol'])for(const window of [5,10])for(const stop of [1.5,2.5])for(const reward of [2,3])for(const hold of [20,45])out.push({id:[setup,gate,window,stop,reward,hold].join('/'),setup,gate,window,stop,reward,hold,cap:2});return out;
}
function stockDiagnosticFeatures(rows){
 const f=[];for(let i=0;i<rows.length;i++){
  if(i<20){f.push(null);continue}const b=rows[i],recent=rows.slice(i-14,i+1),first=recent[0].c,move=(b.c-first)/first,travel=recent.slice(1).reduce((a,x,j)=>a+Math.abs(x.c-recent[j].c),0),eff=travel?Math.abs(b.c-first)/travel:0;
  const tr=j=>Math.max(rows[j].h-rows[j].l,Math.abs(rows[j].h-rows[j-1].c),Math.abs(rows[j].l-rows[j-1].c));let atr=0,priorAtr=0;for(let j=i-9;j<=i;j++)atr+=tr(j)/10;for(let j=i-19;j<=i-10;j++)priorAtr+=tr(j)/10;
  const range=recent.reduce((a,x)=>[Math.min(a[0],x.l),Math.max(a[1],x.h)],[Infinity,-Infinity]),span=(range[1]-range[0])/first,regime=span<.0018?'compression':eff>=.4&&move>.001?'up':eff>=.4&&move<-.001?'down':eff<=.3?'range':'uncertain';
  const relaxed=move>.00025&&eff>=.18?'up':move<-.00025&&eff>=.18?'down':'range';const vol=priorAtr>0?atr/priorAtr:0;
  const setups={};for(const w of [5,10]){const prior=rows.slice(i-w,i),before=rows[i-1],hi=Math.max(...prior.map(x=>x.h)),lo=Math.min(...prior.map(x=>x.l)),mean=prior.reduce((a,x)=>a+x.c,0)/w,openHi=Math.max(...rows.slice(0,w).map(x=>x.h));setups[w]={channel:b.c>hi,'opening-range':before.c<=openHi&&b.c>openHi,pullback:before.c<=mean&&b.c>mean,'failed-sweep':b.l<lo&&b.c>lo};}
  f.push({atr,vol,regime,relaxed,setups});
 }return f;
}
function stockDiagnosticDay(rows,config,bps,features=stockDiagnosticFeatures(rows),cutoff=rows.length){
 let pos=null,pending=null,net=0;const fills=[],cost=bps/10000,diag={raw:0,rejected:0,accepted:0,capacity:0,lowVol:0,normalVol:0,highVol:0};
 const close=(price,i,reason)=>{const pnl=pos.qty*price*(1-cost)-50;net+=pnl;fills.push({entry:pos.i,exit:i,pnl,reason,vol:pos.vol});pos=null};
 for(let i=0;i<cutoff;i++){const b=rows[i];if(pending&&!pos){const entry=b.o*(1+cost),risk=Math.max(entry*.0008,pending.atr*config.stop);pos={i,qty:50/entry,stop:entry-risk,target:entry+risk*config.reward,vol:pending.vol};pending=null}
  if(pos){if(b.o<=pos.stop)close(b.o,i,'gap-stop');else if(b.l<=pos.stop)close(pos.stop,i,'stop');else if(b.h>=pos.target)close(pos.target,i,'target');else if(i-pos.i+1>=config.hold||i===rows.length-1)close(b.c,i,'time')}
  const x=features[i];if(!x||i>=rows.length-1||!x.setups[config.window][config.setup]||x.atr<=0)continue;diag.raw++;const desired=config.setup==='failed-sweep'?'range':'up',vol=x.vol<.75?'lowVol':x.vol>1.5?'highVol':'normalVol';diag[vol]++;
  const gate=config.gate==='none'||(config.gate==='relaxed'&&x.relaxed===desired)||(config.gate==='relaxed-vol'&&x.relaxed===desired&&vol==='normalVol')||(config.gate==='consensus'&&x.regime===desired&&features[i-5]?.regime===desired);
  if(!gate){diag.rejected++;continue}diag.accepted++;if(pos||pending||fills.length>=config.cap||net<=-1){diag.capacity++;continue}pending={atr:x.atr,vol};
 }return {net,trades:fills.length,fills,diag};
}
function stockDiagnosticMetrics(days,config,bps,withJournal=false){
 let net=0,peak=0,drawdown=0,trades=0,positive=0;const groups=[0,0,0],journal=[],diag={raw:0,rejected:0,accepted:0,capacity:0,lowVol:0,normalVol:0,highVol:0},byVol={lowVol:{trades:0,net:0},normalVol:{trades:0,net:0},highVol:{trades:0,net:0}};
 for(let i=0;i<days.length;i++){const d=days[i],r=stockDiagnosticDay(d.rows,config,bps,d.features);if(r.net>0)positive++;groups[Math.min(2,Math.floor(i*3/days.length))]+=r.net;for(const k of Object.keys(diag))diag[k]+=r.diag[k];for(const f of r.fills){net+=f.pnl;trades++;peak=Math.max(peak,net);drawdown=Math.max(drawdown,peak-net);byVol[f.vol].trades++;byVol[f.vol].net+=f.pnl;if(withJournal)journal.push({date:d.date,...f})}}
 return {net,trades,drawdown,positive,groups,diag,byVol,...(withJournal?{journal}:{})};
}
function stockDiagnosticRun(bars,source,symbol,feed){
 const {sessions,excluded}=stockReplaySessions(bars);if(sessions.length<40)throw Error('Discovery requires at least 40 complete sessions.');const a=Math.floor(sessions.length*.5),b=Math.floor(sessions.length*.75),train=sessions.slice(0,a).map(d=>({...d,features:stockDiagnosticFeatures(d.rows)})),validation=sessions.slice(a,b),reserved=sessions.slice(b);
 const pass=(base,stress,min)=>base.net>0&&stress.net>0&&stress.trades>=min&&stress.groups.every(x=>x>0),configs=stockDiagnosticConfigs(),scored=configs.map(config=>{const base=stockDiagnosticMetrics(train,config,2),stress=stockDiagnosticMetrics(train,config,5);return {config,base,stress,eligible:pass(base,stress,15)}}).sort((x,y)=>y.stress.net-x.stress.net||x.config.id.localeCompare(y.config.id)),qualified=scored.filter(x=>x.eligible),chosen=qualified[0]||null;
 const evaluate=(days,config)=>{const featureDays=days.map(d=>({...d,features:stockDiagnosticFeatures(d.rows)})),base=stockDiagnosticMetrics(featureDays,config,2,true),stress=stockDiagnosticMetrics(featureDays,config,5,true);return {base,stress,passed:pass(base,stress,8)}};
 let later=null,holdout=null;if(chosen){later=evaluate(validation,chosen.config);if(later.passed)holdout=evaluate(reserved,chosen.config)}
 const gates=['none','relaxed','consensus','relaxed-vol'].map(gate=>{const pool=scored.filter(x=>x.config.gate===gate),active=pool.filter(x=>x.stress.trades>0),best=active[0]||null,raw=pool.reduce((s,x)=>s+x.stress.diag.raw,0),rejected=pool.reduce((s,x)=>s+x.stress.diag.rejected,0);return {gate,candidates:pool.length,eligible:pool.filter(x=>x.eligible).length,best,raw,rejected,rejectionRate:raw?rejected/raw:0}});
 return {version:2,source,symbol,feed,sessions:sessions.length,excluded,split:{training:train.length,validation:validation.length,reserved:reserved.length,trainingFirst:train[0].date,trainingLast:train.at(-1).date,validationFirst:validation[0].date,validationLast:validation.at(-1).date,reservedFirst:reserved[0].date,reservedLast:reserved.at(-1).date},candidates:scored.length,eligible:qualified.length,scored,gates,selected:chosen,later,holdout,promotion:false,limitation:'Repeated discovery on reused SPY dates; neither reserved nor validation is independent prospective evidence. OHLC cache lacks volume. Candidate opportunity counts repeat across paired exit settings, not unique market events.'};
}

// Private research export: only explicitly whitelisted OHLC and coverage, no desk/session metadata.
function stockCachePack(symbol,feed,weeks,records){
 if(!['SPY','QQQ','IWM','NVDA','AAPL','TSLA'].includes(symbol)||!['iex','sip'].includes(feed)||!Array.isArray(weeks)||![4,13,26,52].includes(weeks.length)||records.length!==weeks.length)throw Error('Invalid cache export request.');
 const expected=stockHistoryWeeks(weeks.at(-1),weeks.length);if(expected.some((w,i)=>w!==weeks[i]))throw Error('Noncontiguous cache weeks.');
 const clean=records.map((r,i)=>{stockHistoryValidate(r,symbol,feed,weeks[i]);if(r.cached!==true)throw Error('Cache export requires every week cached.');return {historyVersion:1,source:'alpaca',adjustment:'raw',symbol,feed,week:weeks[i],cached:true,bars:r.bars.map(({time,o,h,l,c})=>({time,o,h,l,c})),coverage:r.coverage.map(({date,count,complete})=>({date,count,complete}))}});
 const count=clean.reduce((a,r)=>a+r.bars.length,0),sessions=clean.reduce((a,r)=>a+r.coverage.filter(x=>x.complete).length,0),expectedSessions=clean.reduce((a,r)=>a+r.coverage.length,0);
 const actual=stockReplaySessions(clean.flatMap(x=>x.bars));if(actual.sessions.length!==sessions)throw Error('Cache coverage disagrees with opening windows.');
 return {exportVersion:1,source:'alpaca-cache',symbol,feed,openingMinutes:120,adjustment:'raw',requestedWeeks:weeks.slice(),barCount:count,completeSessions:sessions,expectedSessions,records:clean};
}

// End pure stock regime replay.
// Private history resume state: only the exact selection is persisted; no auth or bars.
const stockHistoryResumeKey='traderprep:stock-history-resume:v1';
function stockHistorySelection(x){
 if(!x||!['SPY','QQQ','IWM','NVDA','AAPL','TSLA'].includes(x.symbol)||!['iex','sip'].includes(x.feed)||![false,true,2,3].includes(x.mode))throw Error('Invalid saved historical range.');
 const weeks=stockHistoryWeeks(x.end,x.count);
 return {symbol:x.symbol,feed:x.feed,end:x.end,count:weeks.length,mode:x.mode};
}
async function stockHistoryRunWeeks(state,request,wait,report){
 for(;state.next<state.weeks.length;){
  await wait();
  const week=state.weeks[state.next];report(state.next,week,state.cached);
  const r=stockHistoryValidate(await request(week),state.symbol,state.feed,week);
  if(state.mode&&!r.cached)throw Error('Cache-only contract was not satisfied. Discovery stopped.');
  state.bars.push(...r.bars);state.coverage.push(...r.coverage);if(r.cached)state.cached++;if(state.mode===3)state.records.push(r);
  state.next++;
 }
 await wait();
}
function initStockReplay(){
 let result=null,discoveryResult=null,cachePack=null,historyBusy=false,historyStop=false,researchAuth='',generatedCode='',generatedUntil=0,runState=null; const historyAuth=()=>researchAuth||(connected?token:'');const render=r=>{result=r;$('stockReplayExport').disabled=false;$('stockReplayStatus').textContent=(r.source==='synthetic'?'SYNTHETIC — mechanics only. ':r.source==='alpaca'?'ALPACA · '+r.feed.toUpperCase()+' historical opening bars. ':'Imported data — provenance not independently verified. ')+r.symbol+' · '+r.sessions+' complete sessions · '+r.excluded+' excluded · '+r.first+' to '+r.last+' · no promotion';const tbody=$('stockReplayTable').querySelector('tbody');tbody.replaceChildren();for(const x of r.results){const tr=document.createElement('tr');for(const v of [{reserve:'No trade',selector5:'5-min selector',selector1:'1-min selector',abstain1:'1-min + abstention'}[x.policy],x.segment+' · '+x.sessions,x.base.trades,x.stress.trades,money(x.base.net),money(x.stress.net),money(x.stress.drawdown)]){const td=document.createElement('td');td.textContent=v;tr.append(td)}tbody.append(tr)}};
 const fail=e=>{$('stockReplayStatus').textContent=e.message;$('stockReplayExport').disabled=true;$('stockReplayTable').querySelector('tbody').replaceChildren();result=null};
 $('stockReplayRun').onclick=async()=>{try{const f=$('stockReplayFile').files[0],symbol=$('stockReplaySymbol').value.trim().toUpperCase();if(!f||f.size>20000000)throw Error('Choose a CSV file under 20 MB.');if(!/^[A-Z][A-Z0-9.]{0,9}$/.test(symbol))throw Error('Enter a valid symbol.');render(stockReplayRun(stockReplayCSV(await f.text()),'user-import',symbol))}catch(e){fail(e)}};
 $('stockReplayDemo').onclick=()=>{try{render(stockReplayRun(stockReplayDemo(),'synthetic','DEMO'))}catch(e){fail(e)}};
 const histStatus=$('stockHistoryStatus'),today=new Date(),mid=Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),today.getUTCDate()),monday=mid-((today.getUTCDay()+6)%7)*86400000;
 $('stockHistoryEnd').value=new Date(monday-7*86400000).toISOString().slice(0,10);
 const cacheStatus=$('stockCacheStatus'),researchStatus=$('stockResearchStatus');
 function savedRange(){try{return stockHistorySelection(JSON.parse(localStorage.getItem(stockHistoryResumeKey)))}catch{return null}}
 function saveRange(x){try{if(x)localStorage.setItem(stockHistoryResumeKey,JSON.stringify(x));else localStorage.removeItem(stockHistoryResumeKey)}catch{}}
 const resumable=()=>runState?.selection||savedRange();
 function histControls(busy){historyBusy=busy;for(const id of ['stockHistoryRun','stockHistoryDiscovery','stockHistoryDiagnostic','stockHistoryCacheExport','stockHistorySymbol','stockHistoryFeed','stockHistoryWeeks','stockHistoryEnd','stockReplayRun','stockReplayDemo','stockResearchConnect','stockResearchClear','stockResearchMint'])$(id).disabled=busy;$('stockHistoryCancel').disabled=!busy;$('stockHistoryResume').disabled=busy||!resumable()}
 $('stockHistoryCancel').onclick=()=>{historyStop=true;histStatus.textContent='Stopping after current week. Completed weeks remain cached.'};
 const cacheButtons=()=>{for(const id of ['stockCacheDownload','stockCacheCopy'])$(id).disabled=!cachePack||historyBusy||!historyAuth()};
 $('stockCacheDownload').onclick=()=>{if(cachePack&&historyAuth()&&!historyBusy)downloadStudyJSON(cachePack,'TraderPrep-'+cachePack.symbol+'-'+cachePack.feed+'-opening-cache.json')};
 $('stockCacheCopy').onclick=async()=>{if(!cachePack||!historyAuth()||historyBusy)return;try{await navigator.clipboard.writeText(JSON.stringify(cachePack));cacheStatus.textContent='Copied complete private research JSON to clipboard.'}catch(e){cacheStatus.textContent='Clipboard unavailable. Use Download cache JSON.'}};
 $('stockResearchMint').onclick=async()=>{if(historyBusy||!connected||!token){researchStatus.textContent='Connect with your full desk passcode before generating a code.';return}if(!confirm('Generate a 24-hour research-only code? It permits stock historical downloads and cache reads within existing limits. It cannot access accounts, orders, futures or AI.'))return;
  try{const auth=token,r=await api('stockHistoryResearchAccess',{confirm:true},auth);if(token!==auth)return;if(r.researchAccessVersion!==1||r.scope!=='stock-history-only'||typeof r.code!=='string'||!Number.isFinite(r.expiresAt))throw Error('Research access unavailable.');generatedCode=r.code;generatedUntil=r.expiresAt;$('stockResearchCopy').disabled=false;researchStatus.textContent='Research code generated; expires '+stamp(r.expiresAt)+'. Copy and share privately.'}catch(e){researchStatus.textContent=e.message}};
 $('stockResearchCopy').onclick=async()=>{if(!generatedCode||Date.now()>=generatedUntil){$('stockResearchCopy').disabled=true;researchStatus.textContent='Research code expired. Generate another.';return}try{await navigator.clipboard.writeText(generatedCode);researchStatus.textContent='Research code copied. Expires '+stamp(generatedUntil)+'.'}catch{researchStatus.textContent='Clipboard unavailable; copy the generated code using the research input.';$('stockResearchInput').value=generatedCode;$('stockResearchInput').type='text';$('stockResearchInput').select()}};
 $('stockResearchConnect').onclick=async()=>{if(historyBusy)return;const code=$('stockResearchInput').value.trim();$('stockResearchInput').value='';$('stockResearchInput').type='password';if(!code.startsWith('research-v1.')){researchStatus.textContent='Enter a generated research-only code.';return}
  try{const r=await api('stockHistoryAccessCheck',{},code);if(r.researchAccessVersion!==1||r.scope!=='stock-history-only')throw Error('Research code required.');researchAuth=code;runState=null;cachePack=null;researchStatus.textContent='Research only connected until '+stamp(r.expiresAt)+'. No trading access.';cacheButtons();histControls(false)}catch(e){researchStatus.textContent=e.message}};
 $('stockResearchClear').onclick=()=>{if(historyBusy)return;researchAuth='';generatedCode='';generatedUntil=0;runState=null;cachePack=null;$('stockResearchInput').value='';$('stockResearchInput').type='password';$('stockResearchCopy').disabled=true;researchStatus.textContent='Research access cleared from this page.';cacheButtons();histControls(false)};
 $('stockHistoryResume').onclick=()=>{const saved=resumable();if(!saved)return;$('stockHistorySymbol').value=saved.symbol;$('stockHistoryFeed').value=saved.feed;$('stockHistoryWeeks').value=saved.count;$('stockHistoryEnd').value=saved.end;historyRun(saved.mode,true)};
 const discoveryStatus=$('stockDiscoveryStatus'),gateStatus=$('stockGateStatus'),gateTable=$('stockGateTable').querySelector('tbody');
 function renderDiscovery(r){gateTable.replaceChildren();gateStatus.textContent=r.version===2?'Paired training comparison; gate rejection counts repeat across exit settings.':'V1 strict discovery; paired diagnostic not run.';if(r.gates)for(const g of r.gates){const tr=document.createElement('tr');for(const v of [g.gate,g.eligible+'/'+g.candidates,(g.rejectionRate*100).toFixed(1)+'%',g.best?.stress.trades??0,g.best?money(g.best.base.net):'—',g.best?money(g.best.stress.net):'—',g.best?.config.id??'No trades']){const td=document.createElement('td');td.textContent=v;tr.append(td)}gateTable.append(tr)}discoveryResult=r;$('stockDiscoveryExport').disabled=false;const t=$('stockDiscoveryTable').querySelector('tbody');t.replaceChildren();const add=(label,segment,basic,stress)=>{const tr=document.createElement('tr');for(const v of [label,segment,stress.trades,money(basic.net),money(stress.net),money(stress.drawdown)]){const td=document.createElement('td');td.textContent=v;tr.append(td)}t.append(tr)};const split=r.split;discoveryStatus.textContent=r.candidates+' frozen candidates · '+r.eligible+' passed training · '+split.training+'/'+split.validation+'/'+split.reserved+' sessions · '+(r.selected?'Frozen '+r.selected.config.id+' · validation '+(r.later.passed?'passed':'failed')+' · '+(r.holdout?(r.holdout.passed?'reserved passed':'reserved failed'):'reserved untouched'):'No candidate selected; validation and reserved segments untouched')+' · no promotion';add('No trade','Training',{net:0},{trades:0,net:0,drawdown:0});for(const c of r.scored.filter(x=>x.stress.trades>0).slice(0,8))add(c.config.id,'Training',c.base,c.stress);if(r.selected){add(r.selected.config.id,'Frozen training',r.selected.base,r.selected.stress);add(r.selected.config.id,'Validation',r.later.base,r.later.stress);if(r.holdout)add(r.selected.config.id,'Reserved',r.holdout.base,r.holdout.stress)}}
 const historyRun=async(discovery=false,resume=false)=>{
  if(historyBusy)return;
  try{
   const auth=historyAuth();if(!auth)throw Error('Connect with a desk passcode or research-only code first.');
   const selection=stockHistorySelection({symbol:$('stockHistorySymbol').value,feed:$('stockHistoryFeed').value,end:$('stockHistoryEnd').value,count:Number($('stockHistoryWeeks').value),mode:discovery}),{symbol,feed}=selection,weeks=stockHistoryWeeks(selection.end,selection.count);
   if(!confirm((resume?'Resume ':discovery===3?'Private cache export: read existing ':discovery?'Cache-only discovery: read existing ':'Retrieve ')+weeks.length+' completed weeks of '+symbol+' '+feed.toUpperCase()+' historical opening bars? Read-only market data; no broker orders, AI calls or subscription purchase.'))return;
   if(!resume||!runState||runState.auth!==auth||JSON.stringify(runState.selection)!==JSON.stringify(selection))runState={selection,auth,symbol,feed,weeks,mode:discovery,next:0,bars:[],coverage:[],cached:0,records:[]};
   const state=runState;saveRange(selection);
   historyStop=false;histControls(true);cachePack=null;cacheButtons();cacheStatus.textContent=discovery===3?'Reading cache only…':'No local cache export prepared.';if(discovery&&discovery!==3){gateTable.replaceChildren();gateStatus.textContent='Waiting for cached data.';discoveryResult=null;$('stockDiscoveryExport').disabled=true;$('stockDiscoveryTable').querySelector('tbody').replaceChildren();discoveryStatus.textContent='Waiting for complete cached sample.'}result=null;$('stockReplayExport').disabled=true;$('stockReplayTable').querySelector('tbody').replaceChildren();$('stockReplayStatus').textContent='Historical replay awaiting complete download.';
   const check=()=>{if(historyStop||historyAuth()!==auth||currentPage!=='lab'||labKind!=='stocks')throw Error('Paused. '+state.next+'/'+weeks.length+' weeks completed. Resume to continue. Completed weeks remain cached; no partial replay.');};
   const wait=async()=>{check();while(document.hidden){histStatus.textContent='Paused in background · '+state.next+'/'+weeks.length+' weeks complete. Return to this tab to continue.';await new Promise(resolve=>setTimeout(resolve,750));check()}};
   await stockHistoryRunWeeks(state,week=>api(discovery?'stockHistoryCacheWeek':'stockHistoryWeek',{historyVersion:1,confirm:true,symbol,feed,week},auth),wait,(i,week,cached)=>{histStatus.textContent='Fetching '+(i+1)+' / '+weeks.length+' · '+week+' · '+cached+' cached';});
   const {bars,coverage,cached,records}=state;
   const expected=coverage.length,complete=coverage.filter(x=>x.complete).length,missing=expected-complete;
   histStatus.textContent=expected+' calendar sessions · '+complete+' complete · '+missing+' incomplete or absent · '+bars.length+' bars · '+cached+' cached weeks.';
   if(discovery===3){cachePack=stockCachePack(symbol,feed,weeks,records);cacheStatus.textContent='Ready: '+cachePack.barCount+' bars, '+cachePack.completeSessions+' complete sessions, '+cachePack.requestedWeeks.length+' cached weeks. Export privately for offline research.';runState=null;saveRange(null);return}
   if(complete<2)throw Error('Insufficient complete windows. Try a wider range or the explicit historical SIP feed. '+histStatus.textContent);
   if(discovery){discoveryStatus.textContent='Evaluating frozen training grid locally…';await new Promise(resolve=>setTimeout(resolve,0));const d=(discovery===2?stockDiagnosticRun:stockDiscoveryRun)(bars,'alpaca-cache',symbol,feed);if(d.sessions!==complete)throw Error('Discovery coverage disagrees with exchange calendar.');renderDiscovery({...d,coverage,requestedWeeks:weeks,cachedWeeks:cached});$('stockReplayStatus').textContent='Cache-only discovery complete; see research table below.';runState=null;saveRange(null);return}
   const r=stockReplayRun(bars,'alpaca',symbol);if(r.sessions!==complete)throw Error('Replay coverage disagrees with exchange calendar.');
   render({...r,feed,coverage,expectedSessions:expected,excluded:missing,requestedWeeks:weeks,cachedWeeks:cached,adjustment:'raw',openingMinutes:120});runState=null;saveRange(null);
  }catch(e){histStatus.textContent=e.message+(runState?' · '+runState.next+'/'+runState.weeks.length+' weeks completed; use Resume.':'');if(discovery===3)cacheStatus.textContent=e.message;else if(discovery)discoveryStatus.textContent=e.message;}finally{histControls(false);cacheButtons()}
 };
 $('stockHistoryRun').onclick=()=>historyRun(false);$('stockHistoryDiscovery').onclick=()=>historyRun(true);$('stockHistoryDiagnostic').onclick=()=>historyRun(2);$('stockHistoryCacheExport').onclick=()=>historyRun(3);$('stockDiscoveryExport').onclick=()=>{if(discoveryResult)downloadStudyJSON(discoveryResult,'TraderPrep-Stock-Discovery.json')};
 $('stockReplayExport').onclick=()=>{if(result)downloadStudyJSON(result,'TraderPrep-Stock-Regime-Replay.json')};histControls(false);
}

try{initStockReplay()}catch(e){console.error(e)}

change(true);
for(const [i,b] of Array.from($('modes').children).entries())b.setAttribute('aria-pressed',i===mode);
window.addEventListener('message',e=>{if(!embedded||e.source!==parent||e.origin!==hostOrigin)return;if(e.data?.type==='traderprep:page'&&Object.hasOwn(pages,e.data.page)){last=0;showPage(e.data.page)}else if(e.data?.type==='traderprep:market'){clearTicket();labSeq++;jSeq++;returnToLab=false;returnToJournal=false}});
if(embedded)parent.postMessage({type:'traderprep:ready'},hostOrigin);
else {showPage('autopilot');window.addEventListener('beforeunload',e=>{if(needsSupervision()){e.preventDefault();e.returnValue=''}})}

let mesAIReport=null;
$('mesAIRefresh').onclick=async()=>{
 const btn=$('mesAIRefresh'),status=$('mesAIStatus'),results=$('mesAIResults');
 btn.disabled=true;mesAIReport=null;$('mesAIExport').disabled=true;results.replaceChildren();
 try{
  const d=await api('futuresAIComparisonStatus');
  if(!d||typeof d.status!=='string'||!Array.isArray(d.sessions))throw Error('Unexpected comparison response.');
  mesAIReport=d;$('mesAIExport').disabled=false;
  const complete=d.sessions.filter(s=>Array.isArray(s.result));
  const decisions=d.sessions.reduce((sum,s)=>sum+(s.decisions?.length||0),0);
  status.textContent=d.status.replaceAll('_',' ')+' · '+complete.length+'/'+d.sessions.length+' sessions complete · '+decisions+' model decisions · $'+(Number(d.cost)||0).toFixed(4)+' recorded AI cost · $'+((Number(d.reservedCents)||0)/100).toFixed(2)+' reserved'+(d.reason?' · '+d.reason:'');
  const totals=new Map();
  for(const s of complete)for(const a of s.result){
   const base=a.scenarios.find(x=>x.slipTicks===1),stress=a.scenarios.find(x=>x.slipTicks===2);
   if(!base||!stress)continue;
   const v=totals.get(a.arm)||{net:0,stress:0,trades:0,wins:0};v.net+=base.net;v.stress+=stress.net;v.trades+=base.trades;v.wins+=base.wins;totals.set(a.arm,v);
  }
  for(const [name,v] of totals)item(results,name,'$'+v.net.toFixed(2),'Stress $'+v.stress.toFixed(2)+' · '+v.trades+' trades · '+v.wins+' wins');
  if(complete.length)item(results,'Scope','Historical simulation','Only completed sessions; AI cost reported separately. Not evidence of a live edge.');
 }catch(error){status.textContent=error.message}finally{btn.disabled=false}
};
$('mesAIExport').onclick=()=>{if(mesAIReport)downloadStudyJSON(mesAIReport,'TraderPrep-MES-AI-comparison.json')};

$('mesAIRun').onclick=async()=>{
 const btn=$('mesAIRun'),status=$('mesAIStatus');btn.disabled=true;
 try{status.textContent='Requesting one-time cloud research launch…';const d=await api('futuresAIComparisonAdvance');status.textContent='Cloud launch: '+d.status;await $('mesAIRefresh').onclick()}
 catch(error){status.textContent=error.message}finally{btn.disabled=false}
};

let mesLunaReport=null;
$('mesLunaRefresh').onclick=async()=>{
 const btn=$('mesLunaRefresh'),status=$('mesLunaStatus'),results=$('mesLunaResults');
 btn.disabled=true;mesLunaReport=null;$('mesLunaExport').disabled=true;results.replaceChildren();
 try{
  const d=await api('futuresMESLunaStatus');
  if(!d||typeof d.status!=='string'||!Array.isArray(d.sessions))throw Error('Unexpected comparison response.');
  mesLunaReport=d;$('mesLunaExport').disabled=false;
  const complete=d.sessions.filter(s=>Array.isArray(s.result));
  const decisions=d.sessions.reduce((sum,s)=>sum+(s.decisions?.length||0),0);
  status.textContent=d.status.replaceAll('_',' ')+' · '+complete.length+'/'+d.sessions.length+' sessions complete · '+decisions+' model decisions · $'+(Number(d.cost)||0).toFixed(4)+' recorded AI cost · $'+((Number(d.reservedCents)||0)/100).toFixed(2)+' reserved'+(d.reason?' · '+d.reason:'');
  const totals=new Map();
  for(const s of complete)for(const a of s.result){
   const base=a.scenarios.find(x=>x.slipTicks===1),stress=a.scenarios.find(x=>x.slipTicks===2);
   if(!base||!stress)continue;
   const v=totals.get(a.arm)||{net:0,stress:0,trades:0,wins:0};v.net+=base.net;v.stress+=stress.net;v.trades+=base.trades;v.wins+=base.wins;totals.set(a.arm,v);
  }
  for(const [name,v] of totals)item(results,name,'$'+v.net.toFixed(2),'Stress $'+v.stress.toFixed(2)+' · '+v.trades+' trades · '+v.wins+' wins');
  if(complete.length)item(results,'Scope','Historical simulation','Only completed sessions; AI cost reported separately. Not evidence of a live edge.');
 }catch(error){status.textContent=error.message}finally{btn.disabled=false}
};
$('mesLunaExport').onclick=()=>{if(mesLunaReport)downloadStudyJSON(mesLunaReport,'TraderPrep-MES-Luna-comparison.json')};

$('mesLunaRun').onclick=async()=>{
 const btn=$('mesLunaRun'),status=$('mesLunaStatus');btn.disabled=true;
 try{status.textContent='Requesting one-time Luna research launch…';const d=await api('futuresMESLunaAdvance');status.textContent='Cloud launch: '+d.status;await $('mesLunaRefresh').onclick()}
 catch(error){status.textContent=error.message}finally{btn.disabled=false}
};

let mesScoreReport=null;
$('mesScoreRefresh').onclick=async()=>{
 const btn=$('mesScoreRefresh'),status=$('mesScoreStatus'),results=$('mesScoreResults');
 btn.disabled=true;mesScoreReport=null;$('mesScoreExport').disabled=true;results.replaceChildren();
 try{
  const d=await api('futuresMESScoreStatus');
  if(!d||typeof d.status!=='string'||!Array.isArray(d.sessions))throw Error('Unexpected comparison response.');
  mesScoreReport=d;$('mesScoreExport').disabled=false;
  renderLunaFailures(results,d);
  const complete=d.sessions.filter(s=>Array.isArray(s.result));
  const decisions=d.sessions.reduce((sum,s)=>sum+(s.decisions?.length||0),0);
  status.textContent=d.status.replaceAll('_',' ')+' · '+complete.length+'/'+d.sessions.length+' sessions complete · '+decisions+' model decisions · $'+(Number(d.cost)||0).toFixed(4)+' recorded AI cost · $'+((Number(d.reservedCents)||0)/100).toFixed(2)+' reserved'+(d.reason?' · '+d.reason:'');
  const totals=new Map();
  for(const s of complete)for(const a of s.result){
   const base=a.scenarios.find(x=>x.slipTicks===1),stress=a.scenarios.find(x=>x.slipTicks===2);
   if(!base||!stress)continue;
   const v=totals.get(a.arm)||{net:0,stress:0,trades:0,wins:0};v.net+=base.net;v.stress+=stress.net;v.trades+=base.trades;v.wins+=base.wins;totals.set(a.arm,v);
  }
  for(const [name,v] of totals)item(results,name,'$'+v.net.toFixed(2),'Stress $'+v.stress.toFixed(2)+' · '+v.trades+' trades · '+v.wins+' wins');
  if(complete.length){const observations=complete.flatMap(s=>s.observations||[]);item(results,'Counterfactuals',String(observations.length),'Independent opportunities, not additive P/L. Full scores and rejected outcomes in export.');item(results,'Scope','Historical discovery only','Primary threshold 65 with a 10-point lead; 55/75 diagnostic. No promotion.');}
 }catch(error){status.textContent=error.message}finally{btn.disabled=false}
};
$('mesScoreExport').onclick=()=>{if(mesScoreReport)downloadStudyJSON(mesScoreReport,'TraderPrep-MES-Luna-scoring.json')};

$('mesScoreRun').onclick=async()=>{
 const btn=$('mesScoreRun'),status=$('mesScoreStatus');btn.disabled=true;
 try{status.textContent='Requesting one-time score research launch…';const d=await api('futuresMESScoreAdvance');status.textContent='Cloud launch: '+d.status;await $('mesScoreRefresh').onclick()}
 catch(error){status.textContent=error.message}finally{btn.disabled=false}
};

let mesScoreRepeatReport=null;
// Explains saved request failures. Works with older journals that hold only a failure stage.
function renderLunaFailures(target,d){
 const attempts=Array.isArray(d.attempts)?d.attempts:[],rows=[];let done=0;
 const rules={incomplete_response:'Response was cut off or incomplete',unexpected_output:'Unexpected response layout',invalid_json:'Response was not valid JSON',wrong_fields:'Response had the wrong fields',score_out_of_range:'Score outside 0–100',reason_too_long:'Explanation was over 500 characters',empty_reason:'Explanation was empty'};
 const http=n=>n===429?'Rate limit or quota (HTTP 429)':n===401||n===403?'API key or access refused (HTTP '+n+')':n>=500?'AI provider error (HTTP '+n+')':'AI request refused (HTTP '+(n??'unknown')+')';
 for(const a of attempts){
  if(a.status==='complete'){done++;continue}
  if(a.status!=='failed_or_uncertain')continue;
  const why=a.failureStage==='transport'?(a.errorName==='TimeoutError'?'Request timed out':'Timeout or network failure'):a.failureStage==='http'?http(a.httpStatus):a.failureStage==='response_json'?'Response could not be read':a.failureStage==='usage_validation'?'Usage or cost could not be verified':a.failureStage==='interrupted'?'Worker restarted during the request':a.failureStage==='score_validation'?(rules[a.rejection]||'Response failed validation'):'Cause not recorded';
  const notes=[];if(a.incompleteReason)notes.push(a.incompleteReason==='max_output_tokens'?'hit the output token limit':'provider reason: '+a.incompleteReason);
  if(Number.isFinite(a.elapsedMs))notes.push((a.elapsedMs/1000).toFixed(1)+' s');
  if(Number.isFinite(a.usage?.output))notes.push(a.usage.output+' output tokens');
  notes.push(a.reservedCents+'¢ reservation kept');
  rows.push(['Failed request · decision '+(done+1),why,notes.join(' · ')]);
 }
 for(const r of rows.slice(-10).reverse())item(target,...r);
 if(rows.length>10)item(target,'Earlier failures',String(rows.length-10),'See the export for all attempts.');
}
$('mesScoreRepeatRefresh').onclick=async()=>{
 const btn=$('mesScoreRepeatRefresh'),status=$('mesScoreRepeatStatus'),results=$('mesScoreRepeatResults');
 btn.disabled=true;mesScoreRepeatReport=null;$('mesScoreRepeatExport').disabled=true;results.replaceChildren();
 try{
  const d=await api('futuresMESScoreRepeatStatus');
  if(!d||typeof d.status!=='string'||!Array.isArray(d.sessions))throw Error('Unexpected comparison response.');
  mesScoreRepeatReport=d;$('mesScoreRepeatExport').disabled=false;
  renderLunaFailures(results,d);
  const complete=d.sessions.filter(s=>Array.isArray(s.result));
  const decisions=d.sessions.reduce((sum,s)=>sum+(s.decisions?.length||0),0);
  status.textContent=d.status.replaceAll('_',' ')+' · '+complete.length+'/'+d.sessions.length+' sessions complete · '+decisions+' model decisions · $'+(Number(d.cost)||0).toFixed(4)+' recorded AI cost · $'+((Number(d.reservedCents)||0)/100).toFixed(2)+' reserved'+(d.reason?' · '+d.reason:'');
  const totals=new Map();
  for(const s of complete)for(const a of s.result){
   const base=a.scenarios.find(x=>x.slipTicks===1),stress=a.scenarios.find(x=>x.slipTicks===2);
   if(!base||!stress)continue;
   const v=totals.get(a.arm)||{net:0,stress:0,trades:0,wins:0};v.net+=base.net;v.stress+=stress.net;v.trades+=base.trades;v.wins+=base.wins;totals.set(a.arm,v);
  }
  for(const [name,v] of totals)item(results,name,'$'+v.net.toFixed(2),'Stress $'+v.stress.toFixed(2)+' · '+v.trades+' trades · '+v.wins+' wins');
  if(complete.length){const observations=complete.flatMap(s=>s.observations||[]);item(results,'Counterfactuals',String(observations.length),'Independent opportunities, not additive P/L. Full scores and rejected outcomes in export.');item(results,'Scope','Historical discovery only','Primary threshold 65 with a 10-point lead; 55/75 diagnostic. No promotion.');}
 }catch(error){status.textContent=error.message}finally{btn.disabled=false}
};
$('mesScoreRepeatExport').onclick=()=>{if(mesScoreRepeatReport)downloadStudyJSON(mesScoreRepeatReport,'TraderPrep-MES-Luna-scoring-repeat.json')};

$('mesScoreRepeatRun').onclick=async()=>{
 const btn=$('mesScoreRepeatRun'),status=$('mesScoreRepeatStatus');btn.disabled=true;
 try{status.textContent='Queueing the separate Luna repeat…';const d=await api('futuresMESScoreRepeatAdvance');status.textContent='Cloud launch: '+d.status;await $('mesScoreRepeatRefresh').onclick()}
 catch(error){status.textContent=error.message}finally{btn.disabled=false}
};
