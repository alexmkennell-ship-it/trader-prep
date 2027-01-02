// V79.2: isolated read-only MES monitor. No desk token, arbitrary action, or provider call.
const path='/research-monitor';
const statusPath=path+'/status';
const encoder=new TextEncoder();
// Same-origin form POSTs must retain their Origin; no-referrer can turn it into null.
const headers={'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"};
const actions=Object.freeze({campaign:'futuresMESCampaignStatus',repeat:'futuresMESScoreRepeatStatus',score:'futuresMESScoreStatus',luna:'futuresMESLunaStatus',comparison:'futuresAIComparisonStatus'});
const tokenPattern=/^[A-Za-z0-9_-]{43,128}$/;
const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const html=(body,status=200)=>new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TraderPrep Research Monitor</title><style>body{font:16px system-ui,sans-serif;max-width:850px;margin:32px auto;padding:0 18px;color:#172334;background:#f6f8fb}main{background:white;border:1px solid #d9e0e9;border-radius:12px;padding:24px}h1{font-size:24px}label,input,button{display:block}input,button{font:inherit;padding:12px;margin:10px 0;max-width:100%;box-sizing:border-box}input{width:100%}button{background:#174d81;color:white;border:0;border-radius:6px;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:8px;border-bottom:1px solid #ddd}code{overflow-wrap:anywhere}</style><main><h1>TraderPrep Research Monitor</h1>'+body+'</main></html>',{status,headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
const json=(data,status=200)=>Response.json(data,{status,headers});
const login=(error='',status=200)=>html((error?'<p role="alert">'+esc(error)+'</p>':'')+'<p>Read-only cached MES research. This login cannot start studies, change budgets, or trade.</p><form method="post" action="/research-monitor"><label for="monitor-passcode">Research monitor passcode</label><input id="monitor-passcode" type="password" name="passcode" autocomplete="current-password" required maxlength="128"><button type="submit">View research journals</button></form>',status);
function validSecret(env){
 const token=env.RESEARCH_MONITOR_TOKEN;
 return typeof token==='string'&&tokenPattern.test(token)&&![env.PAPER_DESK_TOKEN,env.OPENAI_API_KEY,env.ALPACA_PAPER_KEY,env.ALPACA_PAPER_SECRET,env.DATABENTO_API_KEY].includes(token);
}
async function matches(candidate,expected){
 if(typeof candidate!=='string'||!tokenPattern.test(candidate))return false;
 // Verify an HMAC instead of comparing user-controlled strings in JS.
 const key=await crypto.subtle.importKey('raw',encoder.encode('traderprep:research-monitor:v1'),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
 const signature=await crypto.subtle.sign('HMAC',key,encoder.encode(expected));
 return crypto.subtle.verify('HMAC',key,signature,encoder.encode(candidate));
}
async function readJournals(env,objectName){
 const stub=env.AUTOPILOT.getByName(objectName);
 const journals=await Promise.all(Object.entries(actions).map(async([name,action])=>{
  const r=await stub.fetch('https://internal/desk',{method:'POST',body:JSON.stringify({action})});
  if(!r.ok)throw Error('Research journal unavailable');
  const journal=await r.json();
  if(!journal||typeof journal!=='object'||Array.isArray(journal)||journal.error)throw Error('Research journal unavailable');
  return [name,journal];
 }));
 return {version:1,scope:'mes-research-read-only',observedAt:new Date().toISOString(),journals:Object.fromEntries(journals)};
}
function report(data){
 const rows=Object.entries(data.journals).map(([name,j])=>{
  const sessions=Array.isArray(j.sessions)?j.sessions:[];
  const decisions=sessions.reduce((n,s)=>n+(Array.isArray(s.decisions)?s.decisions.length:(s.accepted??0)),0);
  const completed=sessions.filter(s=>Array.isArray(s.result)).length;
  return '<tr><td>'+esc(name)+'</td><td>'+esc(j.status??'unknown')+'</td><td>'+esc(decisions)+'</td><td>'+esc(completed)+'/'+esc(sessions.length)+'</td><td>'+esc(j.cost??0)+'</td><td>'+esc(j.reservedCents??0)+'</td></tr>';
 }).join('');
 const campaign=data.journals.campaign;
 const campaignRows=(campaign.aggregate||[]).map(a=>'<tr><td>'+esc(a.arm)+'</td><td>'+esc(a.slipTicks)+'</td><td>'+esc(a.net.toFixed(2))+'</td><td>'+esc(a.trades)+'</td><td>'+esc(a.worstSessionDrawdown.toFixed(2))+'</td></tr>').join('');
 const campaignHtml='<h2>30-session Luna campaign</h2><p>'+esc(campaign.status??'unknown')+' · '+esc(campaign.accepted??0)+'/540 accepted · $'+esc(campaign.cost??0)+' verified AI cost · '+esc(campaign.reason??'')+'</p>'+(campaignRows?'<table><thead><tr><th>Strategy</th><th>Slip ticks</th><th>Net $</th><th>Trades</th><th>Worst session DD $</th></tr></thead><tbody>'+campaignRows+'</tbody></table>':'<p>No completed sessions yet.</p>');
 const repeat=data.journals.repeat, sessions=Array.isArray(repeat.sessions)?repeat.sessions:[], attempts=Array.isArray(repeat.attempts)?repeat.attempts:[];
 const primary=[1,2].map(slipTicks=>{
  const items=sessions.flatMap(s=>Array.isArray(s.result)?s.result:[]).filter(a=>a.arm==='Score 65 (primary)').flatMap(a=>a.scenarios||[]).filter(a=>a.slipTicks===slipTicks);
  const total=key=>items.reduce((n,a)=>n+(Number.isFinite(a[key])?a[key]:0),0);
  return '<tr><td>'+slipTicks+'</td><td>'+total('net').toFixed(2)+'</td><td>'+total('trades')+'</td><td>'+total('wins')+'</td><td>'+total('fees').toFixed(2)+'</td></tr>';
 }).join('');
 const failures=attempts.filter(a=>a.failureStage||a.status==='failed'||a.status==='reserved').map(a=>'<li>Checkpoint '+esc(a.i??'unknown')+' · '+esc(a.status??'unknown')+' · '+esc(a.failureStage??'unresolved reservation')+' '+esc(a.httpStatus??'')+' '+esc(a.rejection??'')+'</li>').join('');
 return html('<p>Read-only snapshot at '+esc(data.observedAt)+'. No paid requests or changes were made.</p><h2>Latest MES Luna scoring repeat</h2><p>Status: '+esc(repeat.status??'unknown')+' · '+esc(attempts.length)+' attempts · '+esc(attempts.filter(a=>a.status==='complete').length)+' accepted · '+esc(repeat.reason??'')+'</p><p>Simulated results from fully completed sessions only:</p><table><thead><tr><th>Slippage (ticks)</th><th>Net P/L ($)</th><th>Trades</th><th>Wins</th><th>Fees ($)</th></tr></thead><tbody>'+primary+'</tbody></table><h3>Attempt diagnostics</h3>'+(failures?'<ul>'+failures+'</ul>':'<p>No recorded failures or unresolved reservations.</p>')+campaignHtml+'<h2>Research studies</h2><table><thead><tr><th>Study</th><th>Status</th><th>Decisions</th><th>Sessions</th><th>AI cost ($)</th><th>Reserved (¢)</th></tr></thead><tbody>'+rows+'</tbody></table><h2>Saved research data</h2><p>Complete journals, including attempts, failures, scores and simulated trade results.</p><details><summary>Journal JSON</summary><pre>'+esc(JSON.stringify(data,null,2))+'</pre></details><p><a href="/research-monitor">Return to login</a></p>');
}
export async function researchMonitor(req,env,objectName){
 const url=new URL(req.url);
 if(url.pathname!==path&&url.pathname!==statusPath)return null;
 const api=url.pathname===statusPath;
 if(url.search)return json({error:'Query parameters are not accepted.'},400);
 if(!api&&req.method==='GET')return login();
 if(req.method!==(api?'GET':'POST'))return json({error:'Method not allowed.'},405);
 const origin=req.headers.get('Origin');
 if((!api&&origin!==url.origin)||(api&&origin&&origin!==url.origin))return json({error:'Cross-origin access denied.'},403);
 if(!validSecret(env))return api?json({error:'Research monitor not configured.'},503):login('Research monitor not configured.',503);
 let candidate;
 if(api){const auth=req.headers.get('Authorization')||'';candidate=auth.startsWith('Bearer ')?auth.slice(7):'';}
 else{
  if(!(req.headers.get('Content-Type')||'').startsWith('application/x-www-form-urlencoded'))return login('Invalid request.',400);
  const reader=req.body?.getReader();if(!reader)return login('Invalid request.',400);
  let body='';const decoder=new TextDecoder();
  try{while(true){const {done,value}=await reader.read();if(done)break;body+=decoder.decode(value,{stream:true});if(body.length>256){await reader.cancel();return login('Invalid request.',400);}}body+=decoder.decode();}catch{return login('Invalid request.',400)}
  const params=new URLSearchParams(body);
  if([...params.keys()].length!==1||!params.has('passcode'))return login('Invalid request.',400);
  candidate=params.get('passcode');
 }
 if(!await matches(candidate,env.RESEARCH_MONITOR_TOKEN))return api?json({error:'Invalid research monitor credential.'},401):login('Invalid research monitor passcode.',401);
 try{const snapshot=await readJournals(env,objectName);return api?json(snapshot):report(snapshot);}
 catch{return api?json({error:'Research journals temporarily unavailable.'},503):login('Research journals temporarily unavailable.',503)}
}

