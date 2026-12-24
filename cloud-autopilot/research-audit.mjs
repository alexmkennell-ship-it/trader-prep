// Read-only view of the already-committed V77.2 research journal.
// Never imports a simulator, market cache, provider, or campaign mutation.
export const researchAuditAction='futuresResearchAudit';
const key='futuresDirector:v2', pageSize=20, products=['MES','MNQ'];
const need=(ok,message)=>{if(!ok)throw Error(message)};
const stats=m=>({sessions:m?.sessions??0,trades:m?.trades??0,pnl:m?.pnl??0,fees:m?.fees??0,slippage:m?.autopsy?.slippage??0});
function segments(p){
 const out=[];
 for(let r=0;r<3;r++){
  const candidates=[...p.entries.filter(e=>e.round===r).map(e=>({id:e.id,reference:false,...stats(e.stats)})),...(r===0?p.baselines.map(e=>({id:e.id,reference:true,...stats(e.stats)})):[])];
  if(candidates.some(x=>x.sessions))out.push({key:String(r),stage:'training',round:r+1,candidates});
 }
 for(const stage of ['validation','holdout'])if(p.selected&&p[stage]?.sessions){
  out.push({key:stage,stage,round:null,candidates:[{id:p.selected,reference:false,...stats(p[stage]),stress:stats(p[stage+'Stress'])}]});
 }
 return out;
}
const tradeFields=['side','entryTime','exitBar','entryPrice','exitPrice','stopTicks','targetTicks','pnl','fees','reason','mae','mfe'];
function auditResult(r,scenario){
 const trades=r.tradeAudit;
 need(Array.isArray(trades)&&trades.length===r.trades,'Saved trade detail is incomplete; no reconstruction performed.');
 need(trades.every(t=>tradeFields.every(k=>Object.hasOwn(t,k))&&['long','short'].includes(t.side)&&['entryTime','exitBar'].every(k=>typeof t[k]==='string'&&Number.isFinite(Date.parse(t[k])))&&typeof t.reason==='string'&&['entryPrice','exitPrice','stopTicks','targetTicks','pnl','fees','mae','mfe'].every(k=>Number.isFinite(t[k]))),'Saved trade fields are incomplete or invalid.');
 need(Number.isFinite(r.pnl)&&Number.isFinite(r.fees)&&Number.isFinite(r.autopsy?.slippage)&&r.autopsy.slippage>=0,'Saved cost totals are incomplete.');
 const sum=k=>trades.reduce((s,t)=>s+t[k],0);
 need(Math.abs(sum('pnl')-r.pnl)<.000001&&Math.abs(sum('fees')-r.fees)<.000001,'Saved trade totals do not reconcile.');
 return {scenario,pnl:r.pnl,fees:r.fees,slippage:r.autopsy.slippage,trades:trades.map(t=>Object.fromEntries(tradeFields.map(k=>[k,t[k]])))};
}
export async function researchAudit(storage,body){
 const j=await storage.get(key),base={researchAuditVersion:1,coverage:'V77.2 saved candidate and reference replays only; older training summaries and random benchmark variants are not individual trade records.'};
 if(!j)return {...base,campaign:null,markets:[]};
 const campaign={id:j.id,status:j.status,version:'77.2'},available=['completed','cancelled'].includes(j.status);
 const markets=products.map(product=>({product,segments:available?segments(j.jobs[product]):[]}));
 if(body.segment===undefined)return {...base,campaign,available,markets};
 need(available,'Trade journal is available after the campaign completes or is cancelled.');
 need(body.id===j.id&&products.includes(body.product),'Choose the current saved campaign and market.');
 const segment=markets.find(x=>x.product===body.product).segments.find(x=>x.key===body.segment);
 need(segment,'No saved results for that segment.');
 const plan=(await storage.get(key+':'+j.id+':plans'))?.[body.product];
 need(Array.isArray(plan)&&plan.length<=500,'Saved campaign plan is unavailable.');
 const indexes=plan.map((row,i)=>({row,i})).filter(x=>x.row.phase===segment.stage);
 const offset=body.offset??0;
 need(Number.isInteger(offset)&&offset>=0&&offset<indexes.length&&offset%pageSize===0,'Invalid journal page.');
 const rows=[],missing=[],excluded=[];
 for(const {row,i} of indexes.slice(offset,offset+pageSize)){
  const record=await storage.get(key+':'+j.id+':'+body.product+':'+segment.key+':'+i);
  // A cancelled campaign may have unexecuted windows. Never fill in those rows.
  if(!record){missing.push(i);continue}
  need(record.date===row.date&&record.phase===row.phase&&Array.isArray(record.results),'Saved journal record does not match the frozen plan.');
  if(record.excluded){need(!record.results.length,'Excluded window contains results.');excluded.push(row.date);continue}
  need(record.results.length===segment.candidates.length&&new Set(record.results.map(r=>r.id)).size===record.results.length,'Saved candidate records are incomplete.');
  for(const r of record.results){
   const candidate=segment.candidates.find(x=>x.id===r.id);
   need(candidate,'Unexpected saved candidate.');
   const common={date:record.date,index:i,id:r.id,reference:candidate.reference};
   rows.push({...common,...auditResult(r,'base')});
   if(segment.stage!=='training'){need(r.stress,'Saved stress record is missing.');rows.push({...common,...auditResult(r.stress,'stress')})}
  }
 }
 return {...base,campaign,product:body.product,segment:segment.key,stage:segment.stage,round:segment.round,offset,nextOffset:offset+pageSize<indexes.length?offset+pageSize:null,rows,missing,excluded};
}
