// Offline diagnostic research only. No network, broker, secrets, or deployment.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ui=fs.readFileSync(path.join(__dirname,'../paper.js'),'utf8');
const pure=ui.slice(ui.indexOf('// V78.1 stock regime replay:'),ui.indexOf('// End pure stock regime replay.'));
const {stockCachePack,stockReplaySessions,stockDiagnosticRun}=Function(pure+';return {stockCachePack,stockReplaySessions,stockDiagnosticRun}')();
function validatePack(data){
 if(data?.exportVersion!==1||data.source!=='alpaca-cache'||data.adjustment!=='raw'||data.openingMinutes!==120||!Array.isArray(data.records)||!Array.isArray(data.requestedWeeks))throw Error('Not a supported private stock cache export.');
 const clean=stockCachePack(data.symbol,data.feed,data.requestedWeeks,data.records);
 for(const k of ['barCount','completeSessions','expectedSessions'])if(clean[k]!==data[k])throw Error('Manifest count mismatch: '+k);
 return clean;
}
function eventSignal(rows,w,setup,cutoff=rows.length){
 const hi=Math.max(...rows.slice(0,w).map(b=>b.h)),lo=Math.min(...rows.slice(0,w).map(b=>b.l));let broke=false;
 for(let i=w;i<cutoff-1;i++){const b=rows[i],prev=rows[i-1];if(setup==='breakout'&&prev.c<=hi&&b.c>hi)return i+1;if(setup==='retest'&&broke&&b.l<=hi&&b.c>hi)return i+1;if(setup==='sweep-reclaim'&&b.l<lo&&b.c>lo)return i+1;if(b.c>hi)broke=true}return null;
}
function outcome(rows,entry,hold,bps=5){const end=entry+hold-1;if(entry<0||end>=rows.length)return null;const p=rows[entry].o,c=bps/10000,exit=rows[end].c,qty=50/(p*(1+c));return {net:qty*exit*(1-c)-50,gross:50*(exit/p-1),mfe:50*(Math.max(...rows.slice(entry,end+1).map(b=>b.h))/p-1),mae:50*(Math.min(...rows.slice(entry,end+1).map(b=>b.l))/p-1)};}
function eventStudy(sessions){
 const days=sessions.slice(0,Math.floor(sessions.length*.5));if(days.length<20)throw Error('Need at least 40 complete cached sessions.');const out=[];
 for(const w of [5,10,15,30])for(const setup of ['breakout','retest','sweep-reclaim'])for(const hold of [15,30,60]){
  const fills=[],groups=[0,0,0];for(let i=0;i<days.length;i++){let entry=eventSignal(days[i].rows,w,setup,120-hold+1);if(entry===null)continue;const stress=outcome(days[i].rows,entry,hold,5),base=outcome(days[i].rows,entry,hold,2);if(!stress)continue;
   // Other training sessions, identical minute and hold: diagnostic drift reference, never an executable rule.
   const control=days.reduce((a,d,j)=>a+(j===i?0:outcome(d.rows,entry,hold,5).net),0)/(days.length-1);groups[Math.min(2,Math.floor(i*3/days.length))]+=stress.net;fills.push({date:days[i].date,entry,hold,base:base.net,...stress,control});}
  const sum=k=>fills.reduce((a,x)=>a+x[k],0),n=fills.length;out.push({id:[setup,w,hold].join('/'),setup,window:w,hold,trades:n,base:sum('base'),stress:sum('net'),gross:sum('gross'),control:sum('control'),excess:sum('net')-sum('control'),meanMFE:n?sum('mfe')/n:null,meanMAE:n?sum('mae')/n:null,positive:fills.filter(x=>x.net>0).length,groups,fills});
 }
 return {scope:'Training-only event study; no promotion, no later windows evaluated. Time-matched drift reference uses other training days, not executable or independent.',training:days.length,untested:sessions.length-days.length,first:days[0].date,last:days.at(-1).date,configurations:out.length,results:out};
}
function run(data,hash){const clean=validatePack(data),bars=clean.records.flatMap(r=>r.bars),{sessions}=stockReplaySessions(bars);return {version:1,source:'private-cache',sha256:hash,symbol:clean.symbol,feed:clean.feed,barCount:clean.barCount,completeSessions:sessions.length,openingMinutes:120,volume:false,reusedSample:true,productionPromotion:false,v2:stockDiagnosticRun(bars,'alpaca-cache',clean.symbol,clean.feed),eventStudy:eventStudy(sessions)};}
if(require.main===module){const [input,output]=process.argv.slice(2);if(!input||!output||path.resolve(input)===path.resolve(output))throw Error('Usage: node tools/stock-local.cjs PRIVATE_CACHE.json PRIVATE_RESULTS.json');const raw=fs.readFileSync(input);if(raw.length>20_000_000)throw Error('Cache exceeds 20 MB.');const result=run(JSON.parse(raw.toString('utf8')),crypto.createHash('sha256').update(raw).digest('hex'));fs.writeFileSync(output,JSON.stringify(result,null,2),{flag:'wx',mode:0o600});console.log(JSON.stringify({symbol:result.symbol,completeSessions:result.completeSessions,barCount:result.barCount,sourceHash:result.sha256,v2Eligible:result.v2.eligible,eventCandidates:result.eventStudy.configurations,training:result.eventStudy.training,reserved:result.eventStudy.untested},null,2));}
module.exports={validatePack,eventSignal,outcome,eventStudy,run};
