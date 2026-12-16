'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const F=require('./fabric.js'),W=require('./wardrobe.js');

function actor(path){
 const data=fs.readFileSync(path),bytes=data.readUInt32LE(0),m=JSON.parse(data.subarray(4,4+bytes));
 const array=([a,n],T=Float32Array)=>new T(data.buffer,data.byteOffset+bytes+4+a,n);
 const entry=W.map(m,array),g=F.grid(m,array,entry);
 const visible=W.map({...m,anatomy:null},array);
 assert.ok(entry.stats.covered>0&&entry.stats.attached>visible.stats.attached);
 assert.ok(m.anatomy.index[1]>m.layers.find(s=>s.role==='skin').indices);
 assert.equal(F.grid({...m,anatomy:null},array,entry),null);
 assert.equal(F.grid({...m,linear:true},array,entry),null);
 assert.throws(()=>F.material('not-a-fabric'));assert.throws(()=>F.material({drag:NaN}));
 assert.throws(()=>F.material({wind:[0,0,Infinity]}));
 for(let i=0;i<g.gain.length;i+=4)assert.equal(g.gain[i]+g.gain[i+1]+g.gain[i+2]+g.gain[i+3],16);
 const {names}=m.rig,bones=8*names.length,fps=30,length=74,dim=m.morphs.length;
 const q=new Int16Array(length*bones),root=new Float32Array(3*length),shapes=new Uint8Array(length*dim);
 for(let f=0;f<length;f++){
  for(let j=0;j<bones;j+=8)q[bones*f+j+3]=32767;
  root[3*f]=f<8?0:f>=23?.48:.24*(1-Math.cos(Math.PI*(f-8)/15));
 }
 const clip={fps,length,solved:{q,root,shapes,span:1}};
 assert.equal(F.create(g,clip,'bound'),null);
 const a=F.create(g,clip,'linen'),b=F.create(g,clip,'denim'),c=F.create(g,clip,'linen');
 const out=()=>new Float32Array(g.base.vertices*6);
 const left=out(),right=out(),reverse=out(),mixed=out();
 const measure=(x,y)=>{
  let sum=0;for(let i=0;i<x.length;i+=6)for(let j=i;j<i+3;j++)sum+=(x[j]-y[j])**2;
  return Math.sqrt(sum/g.base.vertices)*1000
 };
 const report={controls:g.n,constraints:g.network.type.length,full:entry.stats.attached,visibleOnly:visible.stats.attached};
 a.write(15,left);b.write(15,right);report.materialDeltaMm=measure(left,right);
 assert.ok(report.materialDeltaMm>.6&&report.materialDeltaMm<40,report.materialDeltaMm);
 c.write(length-1,reverse);c.write(15,reverse);assert.deepEqual(reverse,left);
 assert.equal(a.stats().baked,16);
 a.write(16,right);a.write(15.25,mixed);
 for(let i=0;i<mixed.length;i++)assert.ok(Math.abs(mixed[i]-(.75*left[i]+.25*right[i]))<1.e-5);
 a.write(23,left);a.write(24,right);report.afterStopMm=measure(left,right);
 a.write(length-2,left);a.write(length-1,right);report.settledMm=measure(left,right);
 assert.ok(report.afterStopMm>.04&&report.settledMm<.1);
 assert.ok(a.sample(10).contacts>0 && a.sample(10).shell.contacts>0);
 assert.ok(a.sample(10).shell.heels>0);
 assert.ok(a.sample(10).shell.probes>3000);
 assert.ok(a.stats().bytes>9*g.n*length);
 assert.ok(left.every(Number.isFinite));
 return report
}
if(require.main===module)console.log(JSON.stringify(actor(process.argv[2])));
module.exports=actor;
