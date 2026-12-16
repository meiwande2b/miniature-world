'use strict';
const fs=require('node:fs'),S=require('./score.js');
function run(req){
 if(req.op==='list')return S.catalog();
 if(req.op==='report')return require('./rehearse.cjs').analyze(req.base,req.rigs);
 const doc=S.apply(req.base||structuredClone(require('./motions/cast.json')),req.request,{camera:!req.keepCamera});
 if(req.title)doc.name=req.title;
 else if(doc.direction&&!req.base)doc.name='双人过招 · '+doc.direction.style;
 if(req.op==='plan')return require('./rehearse.cjs').outline(doc);
 if(req.film)return require('./coverage.js').film(doc,req.film);
 return doc
}
try{
 const req=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''));
 process.stdout.write(JSON.stringify(run(req)))
}catch(e){
 process.stderr.write('Error: '+e.message+'\n');process.exitCode=2
}

