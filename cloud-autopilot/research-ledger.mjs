// Permanent, append-only record of every hypothesis tested per market. Nothing
// in the app deletes these keys: campaigns, cancellation and cache purges leave
// them alone. Functions return the writes so callers commit them atomically
// with campaign state.
const INDEX='researchLedger:v1',CHUNK=INDEX+':';
const err=(ok,m)=>{if(!ok)throw Error(m)};
export async function ledgerIndex(storage){return await storage.get(INDEX)??{version:1,chunks:[],evaluations:[]}}
export function registerTrials(index,{key,campaign,version,product,from,to,rows}){
 const ids=rows.map(r=>r.id),existing=index.chunks.find(c=>c.key===key);
 err(new Set(ids).size===ids.length,'Duplicate trial in ledger chunk.');
 if(existing){err(existing.trials===rows.length&&existing.campaign===campaign,'The experiment ledger is append-only.');return {}}
 index.chunks.push({key,campaign,version,product,trials:rows.length,from,to,at:Date.now()});
 return {[INDEX]:index,[CHUNK+key]:{key,campaign,version,product,from,to,rows}};
}
// Outcomes may be filled in once; registered hypotheses cannot change.
export async function completeTrials(storage,key,outcomes){
 const c=await storage.get(CHUNK+key);err(c,'Missing experiment ledger record.');
 for(const row of c.rows){const o=outcomes.find(x=>x.id===row.id);err(o,'Missing outcome for a registered trial.');if(!row.outcome)row.outcome=o.outcome}
 return {[CHUNK+key]:c};
}
export function registerEvaluation(index,{campaign,version,product,id,from,to}){
 if(!index.evaluations.some(x=>x.campaign===campaign&&x.product===product))index.evaluations.push({campaign,version,product,id,from,to,at:Date.now()});
 return {[INDEX]:index};
}
export const trialCount=(index,product)=>index.chunks.filter(c=>c.product===product).reduce((s,c)=>s+c.trials,0);
export const evaluationUsed=(index,product,from,to)=>index.evaluations.some(x=>x.product===product&&x.from<=to&&x.to>=from);
export function ledgerSummary(index,products){
 return products.map(product=>({product,trials:trialCount(index,product),campaigns:Object.values(index.chunks.filter(c=>c.product===product).reduce((a,c)=>((a[c.campaign]??={version:c.version,trials:0,from:c.from,to:c.to}).trials+=c.trials,a),{})),evaluations:index.evaluations.filter(x=>x.product===product)}));
}
