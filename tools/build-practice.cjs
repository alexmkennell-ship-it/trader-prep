// Build a browser-only bundle of the frozen, pure V77.2 replay modules.
// Usage: node tools/build-practice.cjs ../v774-back/cloud-autopilot
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const input=process.argv[2];if(!input)throw Error('Pass the verified backend cloud-autopilot directory.');
const files=['director-rules','director-v2-rules','futures-rules','futures-replay'];
const parts=files.map((name,i)=>{
 const original=fs.readFileSync(path.join(input,name+'.mjs'),'utf8'),exports=[];
 let s=original.replace(/^import\s+\{([^}]+)\}\s+from\s+['"]\.\/([^'"]+)\.mjs['"];?$/gm,(_,bindings,dep)=>{
  const n=files.indexOf(dep);if(n<0||n>=i)throw Error('Unexpected dependency '+dep);
  return 'const {'+bindings.replace(/\bas\b/g,':')+'}=m'+n+';';
 }).replace(/^export\s+\{([^}]+)\};?$/gm,(_,list)=>{exports.push(...list.split(',').map(x=>x.trim()));return ''})
 .replace(/^export\s+(const|function)\s+([A-Za-z_$][\w$]*)/gm,(_,kind,id)=>{exports.push(id);return kind+' '+id});
 if(name==='director-rules')exports.push('periods');
 if(/^\s*(import|export)\s/m.test(s))throw Error('Unexpected module syntax '+name);
 return '// '+name+'.mjs SHA256 '+crypto.createHash('sha256').update(original).digest('hex')+'\nconst m'+i+'=(()=>{\n'+s+'\nreturn {'+exports.join(',')+'};\n})();';
});
const core=fs.readFileSync('practice/core.js','utf8').replace(/return Object.freeze\(\{revision,scenarios,grammar,createInput,experiment\}\);\s*$/,'');
const adaptive=fs.readFileSync('practice/adaptive.js','utf8');
const regime=fs.readFileSync('practice/regime.js','utf8');
const diagnostic=fs.readFileSync('practice/diagnostic.js','utf8');
const hypotheses=fs.readFileSync('practice/hypothesis-lab.js','utf8');
fs.writeFileSync('practice/engine.js','// Generated from production replay sources; do not edit by hand.\nconst TraderPrepPractice=(()=>{\n'+parts.join('\n')+'\n'+core+'\n'+adaptive+'\n'+regime+'\n'+diagnostic+'\n'+hypotheses+'\nreturn Object.freeze({revision,scenarios,grammar,createInput,experiment,adaptiveExperiment,adaptiveSchedule,detectRegime,adaptiveRevision,regimeExperiment,regimeObservation,regimeSchedule,regimeRoute,regimeSeeds,regimeRevision,diagnosticExperiment,diagnosticRevision,diagnosticFreeze,diagnosticRoute,diagnosticControlInput,diagnosticControlRoute,diagnosticFilter,diagnosticSampleSignals,hypothesisExperiment,hypothesisRevision,hypothesisSeeds,hypothesisSchedules,hypothesisFilter,hypothesisGate,frozenHypotheses});\n})();\n');
