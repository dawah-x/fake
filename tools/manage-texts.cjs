#!/usr/bin/env node
/* Expand the shipped gzip article buckets for the upstream Node tools, or pack
   edited buckets back for the static browser. Does not delete any files. */
'use strict';
const fs=require('fs'),path=require('path'),zlib=require('zlib');
const dir=path.join(__dirname,'..','texts');
const command=process.argv[2];
if(!['expand','pack'].includes(command)){
 console.error('Usage: node tools/manage-texts.cjs expand|pack');process.exit(1);
}
const rx=command==='expand'?/^[0-9a-f]{3}\.json\.gz$/:/^[0-9a-f]{3}\.json$/;
let count=0;
for(const name of fs.readdirSync(dir).filter(n=>rx.test(n))){
 const src=path.join(dir,name),out=command==='expand'?src.slice(0,-3):src+'.gz';
 const data=fs.readFileSync(src);
 fs.writeFileSync(out,command==='expand'?zlib.gunzipSync(data):zlib.gzipSync(data,{level:9,mtime:0}));
 count++;
}
console.log(`${command}: ${count} article buckets`);
