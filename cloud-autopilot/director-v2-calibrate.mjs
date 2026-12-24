// Offline calibration on synthetic markets. No network, storage or cached data.
// Uses the $43.25 MNQ ceiling; at the $18.50 default MNQ sits out.
// Whole campaigns:  node director-v2-calibrate.mjs <market> <MES|MNQ> <seeds> [sessions] [first seed]
// Benchmarks alone: node director-v2-calibrate.mjs fixed:<market> <MES|MNQ> <seeds> [sessions] [first seed]
//   scores fixed rules chosen in advance, so there is no selection effect. On a
//   market without skill each test should flag about its nominal rate.
import {runMarket,markets,marketSession} from './director-v2-synthetic.mjs';
import {signalStream,benchmarkSession,scoreBenchmark,newBenchmark} from './futures-director-v2.mjs';
import {evaluation} from './director-v2-stats.mjs';
const [mode,product='MES',seeds='20',sessions,first='1000']=process.argv.slice(2),fixed=mode?.startsWith('fixed:'),name=fixed?mode.slice(6):mode;
if(!Object.hasOwn(markets,name??''))throw Error('Markets: '+Object.keys(markets).join(', '));
if(fixed){
 const rule=x=>({family:'channelBreak',lookback:20,threshold:.1,stop:1,ratio:2,direction:'both',period:'all',regime:'any',volume:'any',exit:'bracket',...x});
 const rules={'channel long early':rule({direction:'long',period:'early'}),'channel both trail':rule({exit:'trail'}),'opening both early':rule({family:'openingBreak',period:'early',exit:'time'}),'reclaim long':rule({family:'meanReclaim',direction:'long'}),'sweep both late':rule({family:'failedSweep',period:'late',ratio:3}),'pullback short':rule({family:'trendPullback',direction:'short',exit:'breakEven'})};
 const n=Number(sessions??49);
 for(const [label,h] of Object.entries(rules)){
  const c={benchmark:0,direction:0,both:0};
  for(let q=0;q<Number(seeds);q++){
   const inputs=Array.from({length:n},(_,i)=>marketSession(name,product,Number(first)+q,i,n)),b=newBenchmark();
   b.streams=inputs.map(x=>signalStream(x,h));for(const x of inputs)benchmarkSession(b,x,h,43.25,name+q);scoreBenchmark(b);
   const x=b.p<=evaluation.benchmarkP,y=b.direction.t>=evaluation.oosT;if(x)c.benchmark++;if(y)c.direction++;if(x&&y)c.both++;
  }
  console.log(JSON.stringify({fixed:name,product,rule:label,sessions:n,runs:Number(seeds),flagged:c}));
 }
 process.exit(0);
}
const outcomes={};let selected=0,spent=0;
for(let i=0;i<Number(seeds);i++){
 const {product:p}=await runMarket(name,{product,sessions:Number(sessions??121),seed:Number(first)+i});
 outcomes[p.phase]=(outcomes[p.phase]??0)+1;if(p.selected)selected++;if(p.validation.sessions)spent++;
}
console.log(JSON.stringify({market:name,product,sessions:Number(sessions??121),campaigns:Number(seeds),accepted:outcomes['historical-candidate']??0,laterDatesSpent:spent,outcomes}));
