const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const source=fs.readFileSync('paper.js','utf8');
const pure=source.slice(source.indexOf('// V77.4 research intelligence:'),source.indexOf('// End pure intelligence calculations.'));
const analyze=Function('auditSum',pure+';return intelligenceAnalyze')((a,k)=>a.reduce((s,r)=>s+r[k],0));
const cfg='compressionBreak:20:0.1:1.5:2:long:all:any:any:';
const trade=(pnl,side,entryTime,mfe)=>({pnl,side,entryTime,mfe,fees:2,slippage:2.5,date:entryTime.slice(0,10)});
const c=(id,stage,round,scenario,reference,trades)=>({candidate:{id,reference},segment:{stage,round},scenario,trades});
const t1=trade(20,'long','2026-03-02T14:30:00Z',23),t2=trade(-10,'long','2026-07-09T14:30:00Z',25),t3=trade(30,'short','2026-07-09T15:00:00Z',31);
const choices=[c(cfg+'bracket','training',1,'base',false,[t1,t2]),c(cfg+'trail','training',2,'base',false,[t3]),c('other','training',2,'base',false,[]),c('reference','training',1,'base',true,[t3]),c(cfg+'bracket','holdout',null,'base',false,[t3]),c(cfg+'bracket','holdout',null,'stress',false,[t2])];
test('analytic stage and cost scenarios never mix references or independent later data',()=>{
 const a=analyze(choices,'training','base',4.5);
 assert.equal(a.candidates.length,3);assert.equal(a.positive,2);assert.equal(a.total.n,3);assert.equal(a.total.net,40);assert.equal(a.total.gross,53.5);assert.equal(a.total.adjusted,26.5);assert.equal(a.dates,2);assert.equal(a.rounds.length,2);
 assert.equal(a.total.favorable20,1);assert.equal(a.total.favorable30,0);assert.equal(a.total.losses,1);
 assert.equal(analyze(choices,'holdout','stress').total.net,-10);assert.equal(analyze(choices,'holdout','base').total.net,30);assert.equal(analyze(choices,'validation','base').candidates.length,0);
});
test('time buckets handle Central DST and exact exit matching; zero-trade cells do not show false zero averages',()=>{
 const a=analyze(choices,'training','base');
 assert.deepEqual(a.times.map(t=>[t.key,t.n,t.net]),[['08:30',1,20],['09:30',1,-10],['10:00',1,30]]);
 assert.equal(a.matchedExits.length,1);assert.equal(a.matchedExits[0].rows.length,2);assert.equal(a.matchedExits[0].rows[0].mode,'trail');
 assert.equal(a.families.find(f=>f.family==='other').cells[0].avg,null);
 assert.throws(()=>analyze(choices,'training','all'));assert.throws(()=>analyze(choices,'training','base',-1));
});
test('analytics navigation is separate from research selection and registration requires explicit confirmation',()=>{
 const html=fs.readFileSync('paper.html','utf8');for(const id of ['futuresResultsTab','futuresTradeTab','researchIntelOutput','freshPlanRegister'])assert.ok(html.includes('id="'+id+'"'));
 assert.doesNotMatch(pure,/\bapi\(|fetch\(|localStorage|sessionStorage/);
 const plan=source.slice(source.indexOf('let freshPlan=null'),source.indexOf('function utcField('));
 assert.ok(plan.indexOf('if(!confirm(')<plan.indexOf("api('futuresResearchPlanRegister'"));
 assert.match(plan,/researchPlanVersion:2/);assert.match(plan,/ctx.seq===researchAuditSeq/);
});
test('forward controls require explicit activation and cancellation; no implicit start or interim result rendering',()=>{
 const html=fs.readFileSync('paper.html','utf8');
 for(const id of ['freshForwardActivate','freshForwardRefresh','freshForwardCancel','freshForwardDetails'])assert.ok(html.includes('id="'+id+'"'));
 const f=source.slice(source.indexOf('// V77.5:'),source.indexOf('function utcField('));
 assert.match(f,/if\(j.status!=='completed'\)return;/);
 assert.match(f,/ctx===freshPlanContext&&ctx.seq===researchAuditSeq/);
 assert.match(f,/confirm\('Activate the immutable/);
 assert.match(f,/confirm\('Cancel permanently/);
});
