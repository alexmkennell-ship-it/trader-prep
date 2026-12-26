// Generate the reviewed, offline research snapshot in paper.html. No provider requests.
const fs=require('node:fs');
const snapshot=JSON.parse(fs.readFileSync('research/intelligence-data.json','utf8'));
const encode=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const marker='<!-- intelligence-data:start -->\n<template id="researchSnapshot">'+encode(JSON.stringify(snapshot))+'</template>\n<!-- intelligence-data:end -->';
const path='paper.html',html=fs.readFileSync(path,'utf8');
if(!html.includes('<!-- intelligence-data:start -->'))throw Error('Missing intelligence data marker');
fs.writeFileSync(path,html.replace(/<!-- intelligence-data:start -->[\s\S]*?<!-- intelligence-data:end -->/,()=>marker));
