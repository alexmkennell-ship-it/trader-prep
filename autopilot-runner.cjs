"use strict";
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),crypto=require("node:crypto");
const PAPER="https://paper-api.alpaca.markets",DATA="https://data.alpaca.markets",AI="https://api.openai.com";
const finite=n=>typeof n==="number"&&Number.isFinite(n);
function fresh(q,now=Date.now()){const age=now-Date.parse(q?.t);return finite(q?.bp)&&finite(q?.ap)&&q.bp>0&&q.ap>q.bp&&age>=0&&age<=30000}
function features(samples,quote,oi){
 const volume=samples.reduce((a,s)=>a+s.size,0),buy=samples.reduce((a,s)=>a+(s.side==="buy"?s.size:0),0),known=samples.reduce((a,s)=>a+(s.side!=="unknown"?s.size:0),0);
 return {sampledVolume:volume,buyShare:volume?buy/volume:0,classifiedShare:volume?known/volume:0,openInterest:oi,spread:(quote.ap-quote.bp)/quote.ap,samples:samples.length};
}
function qualifies(f){return f.samples>=5&&f.openInterest>0&&f.sampledVolume/f.openInterest>=0.1&&f.buyShare>=0.7&&f.classifiedShare>=0.8&&f.spread<=0.15}
function classify(t,q){const age=Date.parse(t?.t)-Date.parse(q?.t);if(!fresh(q,Date.parse(t?.t))||age<=0||!finite(t?.p))return "unknown";return t.p>=q.ap?"buy":t.p<=q.bp?"sell":"unknown"}
function orderIntent({positions,orders,quote,account,contract,grade,signal,minutesLeft,budget=250,entriesToday=0,now=Date.now()}){
 if(!fresh(quote,now)||account.trading_blocked!==false||!Array.isArray(positions)||!Array.isArray(orders)||orders.length||positions.length>1)return null;
 if(positions.length){const p=positions[0],qty=Number(p.qty),entry=Number(p.avg_entry_price);if(p.symbol!==contract.symbol||p.side!=="long"||qty!==1||!(entry>0))return null;const ret=quote.bp/entry-1;return ret<=-0.2||ret>=0.4||minutesLeft<=30?{side:"sell",qty:1,limit_price:quote.bp,position_intent:"sell_to_close"}:null}
 if(contract.tradable!==true||contract.status!=="active"||Number(contract.size)!==100||Date.parse(contract.expiration_date+"T00:00:00Z")-now<7*86400000||minutesLeft<=60||entriesToday>=3||!signal||!Number.isInteger(grade)||grade<80||quote.ap*100+1.3>budget||Number(account.buying_power)<quote.ap*100+1.3)return null;
 return {side:"buy",qty:1,limit_price:quote.ap,position_intent:"buy_to_open"};
}
function parseGrade(json){const output=json.output?.flatMap(o=>o.content||[]).find(c=>c.type==="output_text");if(json.status!=="completed"||!output)throw Error("AI response incomplete");const g=JSON.parse(output.text);if(!Number.isInteger(g.grade)||g.grade<0||g.grade>100||typeof g.reason!=="string")throw Error("Invalid AI grade");return g}
function config(env){const symbol=env.OPTION_SYMBOL||"",feed=env.OPTION_FEED||"indicative",execute=env.PAPER_EXECUTE==="YES";
 if(!/^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(symbol))throw Error("Set OPTION_SYMBOL to an exact standard OCC contract symbol");
 if(!["indicative","opra"].includes(feed)||execute&&feed!=="opra")throw Error("Paper order submission requires OPRA");
 if(!env.ALPACA_PAPER_KEY||!env.ALPACA_PAPER_SECRET||!env.OPENAI_API_KEY)throw Error("Missing local API credentials");
 if(execute&&!env.ALPACA_PAPER_ACCOUNT_ID)throw Error("Set dedicated ALPACA_PAPER_ACCOUNT_ID before execution");
 return {symbol,feed,execute,key:env.ALPACA_PAPER_KEY,secret:env.ALPACA_PAPER_SECRET,ai:env.OPENAI_API_KEY,model:env.OPENAI_MODEL||"gpt-4o-mini",accountId:env.ALPACA_PAPER_ACCOUNT_ID};
}
async function main(){
 const c=config(process.env),dir=path.join(os.homedir(),".traderprep-autopilot");fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const lock=path.join(dir,"runner.lock");const fd=fs.openSync(lock,"wx",0o600);fs.writeFileSync(fd,String(process.pid));
 const unlock=()=>{try{fs.closeSync(fd);fs.unlinkSync(lock)}catch{}};process.on("exit",unlock);process.on("SIGINT",()=>process.exit(0));process.on("SIGTERM",()=>process.exit(0));
 const logFile=path.join(dir,"forward.jsonl"),stateFile=path.join(dir,"state.json");
 const log=(event,data={})=>{const record={at:new Date().toISOString(),symbol:c.symbol,feed:c.feed,event,...data};fs.appendFileSync(logFile,JSON.stringify(record)+"\n",{mode:0o600});console.log(record.at,event)};
 let state=fs.existsSync(stateFile)?JSON.parse(fs.readFileSync(stateFile,"utf8")):{symbol:c.symbol,day:"",entries:0,previous:null,samples:[],seen:[]};
 if(state.symbol!==c.symbol)throw Error("Archive state.json and review any open positions before changing contract");
 const save=()=>{const tmp=stateFile+".tmp";fs.writeFileSync(tmp,JSON.stringify(state),{mode:0o600});fs.renameSync(tmp,stateFile)};
 async function request(base,route,{method="GET",body}={}){
 const headers=base===AI?{Authorization:"Bearer "+c.ai}:{"APCA-API-KEY-ID":c.key,"APCA-API-SECRET-KEY":c.secret};
 const r=await fetch(base+route,{method,headers:{...headers,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000),redirect:"error"});
 if(!r.ok)throw Error(new URL(base).hostname+" HTTP "+r.status);return r.json();
 }
 async function grade(f){return parseGrade(await request(AI,"/v1/responses",{method:"POST",body:{model:c.model,store:false,max_output_tokens:250,input:[{role:"system",content:"Score the quality of the supplied sampled options-flow signal, not probability of profit. Treat unknowns conservatively. No external information or trade instructions. Return a 0–100 integer and short rationale."},{role:"user",content:JSON.stringify(f)}],text:{format:{type:"json_schema",name:"signal_grade",strict:true,schema:{type:"object",properties:{grade:{type:"integer"},reason:{type:"string"}},required:["grade","reason"],additionalProperties:false}}}}}))}
 async function tick(){
 const clock=await request(PAPER,"/v2/clock");if(!clock.is_open){log("market_closed");return}
 const now=Date.now(),minutesLeft=(Date.parse(clock.next_close)-now)/60000;if(!Number.isFinite(minutesLeft)||minutesLeft<=0)throw Error("Invalid market clock");
 const day=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
 if(state.day!==day){state.day=day;state.entries=0;state.samples=[];state.seen=[];state.previous=null;state.lastGradeAt=0;save()}
 const contract=await request(PAPER,"/v2/options/contracts/"+encodeURIComponent(c.symbol));
 const data=await request(DATA,"/v1beta1/options/snapshots?symbols="+encodeURIComponent(c.symbol)+"&feed="+c.feed);
 if(data.next_page_token)throw Error("Incomplete snapshot response");
 const snap=data.snapshots?.[c.symbol],q=snap?.latestQuote,t=snap?.latestTrade;if(!q||!t)throw Error("No option snapshot");
 const identity=JSON.stringify([t.t,t.p,t.s,t.x,t.c]),tradeAge=now-Date.parse(t.t);
 state.samples=state.samples.filter(s=>now-s.observed<=300000);
 if(!state.seen.includes(identity)&&Number.isFinite(tradeAge)&&tradeAge>=0&&tradeAge<=300000&&Number.isInteger(t.s)&&t.s>0){
 state.samples.push({size:t.s,side:classify(t,state.previous),observed:Date.parse(t.t)});state.seen.push(identity);state.seen=state.seen.slice(-1000)
 }
 state.previous=q;save();
 const oi=Number(contract.open_interest)||0;
 const f=features(state.samples,q,oi),signal=c.feed==="opra"&&fresh(q)&&qualifies(f);let g=null;
 if(signal&&now-(state.lastGradeAt||0)>=60000){state.lastGradeAt=now;save();try{g=await grade({...f,feed:c.feed,openInterestDate:contract.open_interest_date});}catch(e){log("grade_error",{message:e.message})}}
 log("observation",{quote:q,features:f,ruleSignal:signal,grade:g,model:c.model,source:"sampled snapshots; not complete OPRA flow",executionEnabled:c.execute});
 if(!c.execute)return;
 const account=await request(PAPER,"/v2/account");if(account.id!==c.accountId)throw Error("Paper account mismatch");
 const positions=await request(PAPER,"/v2/positions"),orders=await request(PAPER,"/v2/orders?status=open&limit=500");
 log("paper_account",{equity:account.equity,cash:account.cash,positions:positions.map(p=>({symbol:p.symbol,qty:p.qty,avgEntry:p.avg_entry_price,unrealizedPnl:p.unrealized_pl})),orders:orders.map(o=>({id:o.id,status:o.status,side:o.side,filledQty:o.filled_qty}))});
 if(positions.some(p=>p.symbol!==c.symbol)||orders.some(o=>o.symbol!==c.symbol))throw Error("Dedicated paper account has unrelated exposure");
 const latest=await request(DATA,"/v1beta1/options/quotes/latest?symbols="+encodeURIComponent(c.symbol)+"&feed=opra");
 const quote=latest.quotes?.[c.symbol];
 const intent=orderIntent({positions,orders,quote,account,contract,grade:g?.grade,signal:signal&&Date.now()-now<=45000,minutesLeft:(Date.parse(clock.next_close)-Date.now())/60000,budget:250,entriesToday:state.entries});
 if(!intent)return;
 const client_order_id="tp-"+crypto.createHash("sha256").update(c.symbol+":"+day+":"+state.entries+":"+intent.side+":"+quote.t).digest("hex").slice(0,32);
 // Persist intent before network call. Never automatically retry an uncertain submission.
 state.pending={client_order_id,intent};if(intent.side==="buy")state.entries++;save();
 log("paper_intent",{client_order_id,intent});
 const result=await request(PAPER,"/v2/orders",{method:"POST",body:{symbol:c.symbol,type:"limit",time_in_force:"day",client_order_id,...intent,limit_price:String(intent.limit_price)}});
 log("paper_order",{id:result.id,client_order_id,status:result.status});state.pending=null;save();
 }
 if(process.argv.includes("--check")){
 const account=await request(PAPER,"/v2/account");if(c.accountId&&account.id!==c.accountId)throw Error("Paper account mismatch");
 const contract=await request(PAPER,"/v2/options/contracts/"+encodeURIComponent(c.symbol));
 const market=await request(DATA,"/v1beta1/options/snapshots?symbols="+encodeURIComponent(c.symbol)+"&feed="+c.feed);
 if(!market.snapshots?.[c.symbol]?.latestQuote)throw Error("Market data check did not return a quote");
 const g=await grade({sampledVolume:0,buyShare:0,classifiedShare:0,openInterest:0,spread:0.1,samples:0,source:"synthetic connectivity check only"});
 log("connectivity_check",{paperAccount:"authenticated",contract:contract.symbol,marketData:"quote received; freshness not verified",ai:"structured output received",syntheticGrade:g});return;
 }
 log("runner_started",{executionEnabled:c.execute,model:c.model});
 do{if(state.pending){log("manual_reconcile_required",{client_order_id:state.pending.client_order_id});break}try{await tick()}catch(e){log("error",{message:e.message});if(state.pending)break}if(process.argv.includes("--once"))break;await new Promise(r=>setTimeout(r,10000))}while(true)
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={fresh,features,qualifies,classify,orderIntent,parseGrade,config};
