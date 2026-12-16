const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const build = require('../tools/embed-paper.cjs');
test('Paper workspace includes the current HTML, styles, script and CSP hash',()=>{
 const html=fs.readFileSync('index.html','utf8');
 assert.ok(html.includes('frame.srcdoc=')&&html.includes('href="#paper"'));
 assert.ok(build(html)===html,'Run node tools/embed-paper.cjs');
});
