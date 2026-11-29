'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const code=fs.readFileSync('app.js','utf8');
const from=code.indexOf('async function fetchTextBucket('),to=code.indexOf('\nconst SUGGEST=',from);
assert(from>=0&&to>from);
let calls=[];
const ctx={Response,DecompressionStream,fetch:async path=>{calls.push(path);return new Response(fs.readFileSync(path))}};
vm.runInNewContext(code.slice(from,to)+'\nglobalThis.load=fetchTextBucket;',ctx);
(async()=>{
 const data=await ctx.load('000');assert(data['034d218703d000'].h);assert.deepEqual(calls,['texts/000.json.gz']);
 console.log('compressed articles: browser-compatible gzip decoding and relative paths pass');
})().catch(error=>{console.error(error);process.exitCode=1});
