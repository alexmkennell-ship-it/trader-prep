import test from 'node:test';
import assert from 'node:assert/strict';
import {runMarket} from './director-v2-synthetic.mjs';
// Whole campaigns, start to verdict, on markets whose right answer is known.
// Seeds are fixed, so these are regression checks. Error rates over many seeds
// come from director-v2-calibrate.mjs and are recorded in V772_REVIEW.md.
const never=p=>{assert.notEqual(p.phase,'historical-candidate');return p};
for(const product of ['MES','MNQ'])test(product+': finds a known profitable breakout and confirms it on later data',async()=>{
 const {report,product:p}=await runMarket('profitable',{product,seed:1});
 assert.equal(report.job.status,'completed');assert.equal(p.phase,'historical-candidate',JSON.stringify(p.rejections??p.result));
 assert.ok(p.walkForward.pnl>0);assert.ok(p.benchmark.p<=.05&&p.result.benchmarkP<=.05&&p.result.t>=2&&p.result.direction.t>=2);assert.equal(p.holdout.overshoots,0);
 assert.equal(report.ledger.find(x=>x.product===product).evaluations.length,1);
});
for(const product of ['MES','MNQ'])test(product+': rejects random prices and an edge too small to pay costs',async()=>{
 for(const market of ['random','costKilled'])for(const seed of [1,2])never((await runMarket(market,{product,seed})).product);
});
test('an edge that disappears is caught by the untouched later windows',async()=>{
 const {product:p}=await runMarket('decayed',{seed:1});assert.equal(p.phase,'holdout-rejected');assert.ok(p.selected);
});
test('profit from a one-way market is not mistaken for entry skill',async()=>{
 // Seed 2062 is the false acceptance ChatGPT found in the previous patch.
 for(const [market,seed] of [['drift',1],['drift',2062],['downtrend',1],['reversal',1],['changingVolDrift',1]]){const {product:p}=await runMarket(market,{seed});never(p)}
});
test('a real edge survives a background trend',async()=>{
 const {product:p}=await runMarket('profitableDrift',{seed:3});assert.equal(p.phase,'historical-candidate',JSON.stringify(p.rejections??p.result));assert.ok(p.result.direction.excess>0);
});
