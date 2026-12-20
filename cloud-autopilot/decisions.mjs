import {isLuna,is4oMini} from './ai-model.mjs';
// Private SQLite ledger, scoped to the authenticated paper account.
const eastern=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
const day=ms=>{
 const parts=Object.fromEntries(eastern.formatToParts(ms).map(x=>[x.type,x.value]));
 return [parts.year,parts.month,parts.day].join('-');
};
const minute=60000;
export function init(db){
 db.exec('CREATE TABLE IF NOT EXISTS decisions (id TEXT PRIMARY KEY, account TEXT, dt TEXT, at REAL, due REAL, pending INTEGER, fillday TEXT, pnl REAL, data TEXT)');
 for(const k of ['dt','fillday','due','pending'])db.exec('CREATE INDEX IF NOT EXISTS decisions_'+k+' ON decisions(account,'+k+')');
}
export function usage(result,model){
 const u=result?.usage, input=u?.input_tokens,output=u?.output_tokens,cached=u?.input_tokens_details?.cached_tokens??0;
 model=result?.model||model;
 if(![input,output,cached].every(n=>Number.isSafeInteger(n)&&n>=0)||cached>input)return {model,cost:null};
 // Standard short-context text rates, USD per million tokens. No paid tools or tier override.
 if(isLuna(model)){
  const written=u?.input_tokens_details?.cache_write_tokens??0;
  if(!Number.isSafeInteger(written)||written<0||written>input-cached||input>272000)return {model,input,output,cached,cost:null};
  const cost=((input-cached-written)*.10+cached*.01+written*.125+output*.50)/1e6;
  return {model,input,output,cached,written,cost};
 }
 const cost=is4oMini(model)?((input-cached)*.15+cached*.075+output*.60)/1e6:null;
 return {model,input,output,cached,cost};
}
export function record(db,snap,symbol,idea,source,budget){
 const id=crypto.randomUUID(),at=Date.now(), target=Math.ceil(at/minute)*minute+30*minute;
 const ai=source.startsWith('AI');
 const data={id,at,symbol,source,bid:snap.q.bp,ask:snap.q.ap,held:Number(snap.p?.qty||0),
  basis:Number(snap.p?.avg_entry_price)||null,budget,side:idea.side,reason:idea.reason,
  proposed:idea.proposed,originalReason:idea.originalReason,strategyInput:idea.strategyInput,promptVersion:idea.promptVersion,promptMeta:idea.promptMeta,relatedDecision:idea.relatedDecision,usage:ai?idea.usage||{cost:null}:null,
  target:target<=snap.close&&source!=='Manual'?target:null};
 db.exec('INSERT INTO decisions(id,account,dt,at,due,pending,data) VALUES(?,?,?,?,?,0,?)',id,snap.a.id,day(at),at,data.target?target+minute:null,JSON.stringify(data));
 return id;
}
function get(db,id,account){
 const r=[...db.exec('SELECT data FROM decisions WHERE id=? AND account=?',id,account)][0];
 return r?JSON.parse(r.data):null;
}
export function saveDip(db,g){
 if(!g?.dip)return;
 for(const ref of [g.buyRef,g.stopRef,g.exitRef,...(g.closedSells||[]).map(o=>o.ref)]){
  if(!ref?.startsWith('tpd-'))continue;
  const d=get(db,ref.slice(4),g.account);
  if(!d||d.symbol!==g.symbol||JSON.stringify(d.dip)===JSON.stringify(g.dip))continue;
  d.dip=g.dip;
  db.exec('UPDATE decisions SET data=? WHERE id=? AND account=?',JSON.stringify(d),d.id,g.account);
 }
}
export function attempt(db,t,p){
 const d=get(db,t.id,t.account);if(!d)return;
 d.orderType=t.orderType||'limit';d.stopPrice=t.stopPrice;d.qty=t.qty;d.limit=t.limit;d.status='Unconfirmed';d.executionQuote=t.executionQuote||null;d.basis=Number(p?.avg_entry_price)||d.basis;
 db.exec('UPDATE decisions SET data=?,pending=1 WHERE id=?',JSON.stringify(d),t.id);
}
export function reconcile(db,account,o){
 if(!o.client_order_id?.startsWith('tpd-'))return;
 const d=get(db,o.client_order_id.slice(4),account);
 if(!d||!d.qty||d.symbol!==o.symbol||d.side!==o.side||d.final)return;
 const filled=Number(o.filled_qty||0),avg=Number(o.filled_avg_price);
 if(filled>(d.qty+1e-8)||filled<(d.filled||0)||filled<0||!Number.isFinite(filled))return;
 d.status=o.status;d.orderId=o.id;
 d.final=['filled','canceled','expired','rejected'].includes(o.status);
 if(filled>0&&avg>0){
  d.filled=filled;d.avg=avg;d.fillTime=Date.parse(o.filled_at||o.updated_at)||Date.now();
  if(o.side==='sell'&&d.basis>0)d.pnl=(avg-d.basis)*filled;
  if(d.orderType==='stop'&&Number.isFinite(d.stopPrice)&&d.stopPrice>0)d.stopFillDifference=(d.stopPrice-avg)*filled;
  const q=d.executionQuote;
  if(q&&[q.bid,q.ask].every(Number.isFinite)&&q.bid>0&&q.ask>=q.bid){
   const mid=(q.bid+q.ask)/2,touch=o.side==='buy'?q.ask:q.bid,sign=o.side==='buy'?1:-1;
   d.executionCosts={filledQty:filled,quoteAt:q.at,indicative:!!q.indicative,halfSpread:(q.ask-q.bid)*filled/2,fillVsQuotedTouch:sign*(avg-touch)*filled,fillVsMid:sign*(avg-mid)*filled};
  }
 }else if(filled>0||o.status==='filled')d.final=false;
 db.exec('UPDATE decisions SET data=?,pending=?,fillday=?,pnl=? WHERE id=?',JSON.stringify(d),d.final?0:1,d.fillTime?day(d.fillTime):null,d.pnl??null,d.id);
}
// Bounded read-only catch-up. Never submit, cancel, or retry an order here.
export async function sync(db,account,read,now=Date.now()){
 for(const r of db.exec('SELECT data FROM decisions WHERE account=? AND pending=1 ORDER BY at DESC LIMIT 4',account).toArray()){
  const d=JSON.parse(r.data);
  try{
   const o=await read(d.orderId?'/v2/orders/'+encodeURIComponent(d.orderId):'/v2/orders:by_client_order_id?client_order_id=tpd-'+d.id);
   reconcile(db,account,o);
  }catch{console.warn('Journal order check deferred')}
 }
 const batch=db.exec('SELECT data FROM decisions WHERE account=? AND due<=? ORDER BY due LIMIT 100',account,now).toArray().map(r=>JSON.parse(r.data));
 if(!batch.length)return;
 const first=batch[0],group=batch.filter(d=>d.symbol===first.symbol&&d.target-first.target<720*minute);
 const start=new Date(first.target-minute).toISOString(),end=new Date(group.at(-1).target-1).toISOString();
 const result=await read('/v2/stocks/'+first.symbol+'/bars?'+new URLSearchParams({start,end,timeframe:'1Min',feed:'iex',limit:'1000',adjustment:'raw'}));
 if(!Array.isArray(result.bars))return;
 const prices=new Map(result.bars.map(b=>[Date.parse(b.t)+minute,b.c]));
 for(const item of group){
  const d=get(db,item.id,account),mark=prices.get(d.target);
  if(mark>0&&Number.isFinite(mark)){
   d.mark=mark;
   // One share at the observed quote vs sitting out or exiting immediately.
   d.delta=d.held>0?d.bid-mark:mark-d.ask;
  }else if(now-d.target<15*minute)continue;
  else d.noBar=true;
  db.exec('UPDATE decisions SET data=?,due=NULL WHERE id=?',JSON.stringify(d),d.id);
 }
}
export function period(date,kind){
 const x=new Date(date+'T00:00:00Z'),iso=d=>d.toISOString().slice(0,10);
 if(!Number.isFinite(+x)||iso(x)!==date||!['day','week','month'].includes(kind))throw Error('Bad period');
 if(kind==='week')x.setUTCDate(x.getUTCDate()-(x.getUTCDay()+6)%7);
 if(kind==='month')x.setUTCDate(1);
 const start=iso(x);
 if(kind==='month')x.setUTCMonth(x.getUTCMonth()+1);else x.setUTCDate(x.getUTCDate()+(kind==='week'?7:1));
 return [start,iso(x)];
}
export function report(db,account,body){
 const [start,end]=period(body.date||day(Date.now()),body.kind||'day');
 const args=[account,start,end],where=' FROM decisions WHERE account=? AND dt>=? AND dt<?';
 const summary=db.exec(`SELECT count(*) n,
  max(json_extract(data,'$.dip.worst')) worstDip,
  max(json_extract(data,'$.dip.drawdown')) maxDrawdown,
  sum(json_extract(data,'$.side')='hold') holds,
  sum(json_extract(data,'$.side')='buy') buys,
  sum(json_extract(data,'$.side')='sell') sells,
  sum(json_extract(data,'$.side')='error') errors,
  sum(pending) pending,
  sum(json_extract(data,'$.usage.input')) inputs,
  sum(json_extract(data,'$.usage.output')) outputs,
  sum(json_extract(data,'$.usage.cost')) cost,
  sum(json_extract(data,'$.usage') IS NOT NULL AND json_extract(data,'$.usage.cost') IS NULL) unknown,
  sum(json_extract(data,'$.side')='hold' AND json_extract(data,'$.delta')>0) better,
  sum(json_extract(data,'$.side')='hold' AND json_extract(data,'$.delta') IS NOT NULL) measured`+where,...args).one();
 const groups=db.exec(`SELECT json_extract(data,'$.source') source,count(*) fills,count(pnl) exits,sum(pnl) net,sum(pnl>0) wins,
  sum(json_extract(data,'$.side')='sell' AND pnl IS NULL) missing
  FROM decisions WHERE account=? AND fillday>=? AND fillday<? GROUP BY source`,...args).toArray();
 const page=Number.isInteger(body.page)&&body.page>=0?Math.min(body.page,Math.max(0,Math.ceil(summary.n/30)-1)):0;
 const rows=db.exec('SELECT data'+where+' ORDER BY at DESC,id DESC LIMIT 30 OFFSET ?',...args,page*30).toArray().map(r=>JSON.parse(r.data));
 return {start,end,summary,groups,page,rows};
}
