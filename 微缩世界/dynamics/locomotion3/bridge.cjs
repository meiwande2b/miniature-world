'use strict';
// Run exactly the solver and clip reader used by the editor. Only trusted files
// in this installation are loaded as code. A job consists of JSON + packed data.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function library(){
 const folder=path.resolve(__dirname,'../../../WebGL2');
 const files=['dynamics.js','pose-layer.js','arm-track.js','environment3.js','performer3.js'];
 const js=files.map(name=>fs.readFileSync(path.join(folder,name),'utf8')).join('\n');
 return vm.runInNewContext(js+'\n;({Dynamics,PoseRows,Environment3,Performer3})',{TextDecoder})
}
function decode(packed,lib){
 return new lib.Dynamics.Clip(packed.buffer.slice(packed.byteOffset,packed.byteOffset+packed.byteLength))
}
function solve(args,packed){
 const lib=library(),input=decode(packed,lib),rig=args.rig;
 const opts={...args.options,morphs:args.morphs};
 if(args.replay)opts.surface=(x,y,t)=>lib.Environment3.surface(args.replay,x,y,t);
 const {clip,stats}=args.articulation?lib.Performer3.articulate(input,rig,opts):lib.Performer3.solve(input,rig,opts);
 const cols=rig.names.length*7;
 const data=new Float64Array(cols*clip.length);
 const src=new lib.PoseRows(input,rig),result=new lib.PoseRows(clip,rig);
 // The optional upper-body pass needs a per-joint mask so the Python
 // source retains exact foot and palm transforms, down to the last bit.
 const changed=new Uint8Array(clip.length*(args.articulation?rig.names.length:1));
 for(let f=0;f<clip.length;f++){
  let read=result.read(f),old=src.read(f);
  for(let j=0;j<rig.names.length;j++){
   const key=rig.names[j],{R,p}=read(key),idx=f*cols+j*7;
   data.set(p,idx);data.set(R,idx+3);
   const bit=args.articulation?f*rig.names.length+j:f;
   if(!changed[bit]){
     const a=old(key);
     if(p.some((x,k)=>Math.abs(x-a.p[k])>1e-6)||R.some((x,k)=>Math.abs(x-a.R[k])>1e-6))changed[bit]=1
   }
  }
 }
 const meta=Buffer.from(JSON.stringify({events:clip.events,stats,support:clip.info.support}),'utf8');
 const header=Buffer.alloc(4);header.writeUInt32LE(meta.length);
 return Buffer.concat([header,meta,Buffer.from(data.buffer),Buffer.from(changed),Buffer.from(clip.solved.shapes.map(x=>Math.round(x)))])
}
module.exports={library,decode,solve};
if(require.main===module){
 try{
  const buf=fs.readFileSync(0),n=buf.readUInt32LE(0);
  const args=JSON.parse(buf.subarray(4,4+n).toString('utf8'));
  process.stdout.write(solve(args,buf.subarray(4+n)))
 }catch(e){console.error(e.message);process.exitCode=1}
}
