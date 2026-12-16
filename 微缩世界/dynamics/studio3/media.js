'use strict';
// ISO BMFF for an AVC track plus optional stereo AAC. All intervals are in
// exact integer media timescales, including the audio edit for encoder priming.
const Media3=(()=>{
 const bytes=(...a)=>new Uint8Array(a),s16=x=>bytes(x>>>8,x),s32=x=>bytes(x>>>24,x>>>16,x>>>8,x);
 const tag=v=>new TextEncoder().encode(v),zero=n=>new Uint8Array(n);
 const join=(...blocks)=>{
  let a=new Uint8Array(blocks.reduce((n,v)=>n+v.byteLength,0)),i=0;
  for(let b of blocks){a.set(b,i);i+=b.byteLength}return a
 };
 const box=(kind,...v)=>join(s32(8+v.reduce((t,b)=>t+b.byteLength,0)),tag(kind),...v);
 const full=(name,flags,...v)=>box(name,s32(flags),...v);
 const matrix=join(s32(65536),zero(12),s32(65536),zero(12),s32(0x40000000));
 function descriptor(k,...blocks){
  const v=join(...blocks);if(v.length>=128)throw Error('音频配置超出范围');
  return join(bytes(k,v.length),v)
 }
 function entry(q){
  if(q.kind==='vide'){
   return box('avc1',zero(6),s16(1),zero(16),s16(q.width),s16(q.height),s32(72<<16),s32(72<<16),
    zero(4),s16(1),zero(32),s16(24),s16(65535),box('avcC',q.config),box('colr',tag('nclx'),s16(1),s16(1),s16(1),bytes(0)))
  }
  const es=descriptor(3,s16(2),bytes(0),descriptor(4,bytes(64,21,0,16,0),s32(192000),s32(192000),descriptor(5,q.config)),descriptor(6,bytes(2)));
  return box('mp4a',zero(6),s16(1),zero(8),s16(2),s16(16),zero(4),s32(48000*65536),full('esds',0,es))
 }
 function makeTrack(q,id,movTicks){
  const vid=q.kind==='vide',n=q.samples.length;
  const header=full('tkhd',7,zero(8),s32(id),zero(4),s32(movTicks),zero(12),s16(vid?0:256),zero(2),matrix,s32((q.width||0)*65536),s32((q.height||0)*65536));
  const edit=box('edts',full('elst',0,s32(1),s32(movTicks),s32(q.skip||0),s16(1),s16(0)));
  const times=full('mdhd',0,zero(8),s32(q.scale),s32(n*q.step),s16(0x55c4),s16(0));
  const handler=full('hdlr',0,zero(4),tag(q.kind),zero(12),tag(vid?'Miniature AVC':'Miniature Stereo'),bytes(0));
  const meta=vid?full('vmhd',1,zero(8)):full('smhd',0,zero(4));
  const refs=box('dinf',full('dref',0,s32(1),full('url ',1)));
  const table=box('stbl',full('stsd',0,s32(1),entry(q)),
    full('stts',0,s32(1),s32(n),s32(q.step)),
    vid?full('stss',0,s32(q.keys.length),...q.keys.map(s32)):zero(0),
    full('stsc',0,s32(1),s32(1),s32(n),s32(1)),
    full('stsz',0,zero(4),s32(n),...q.samples.map(b=>s32(b.length))),
    full('stco',0,s32(1),s32(q.offset||0)));
  return box('trak',header,edit,box('mdia',times,handler,box('minf',meta,refs,table)))
 }
 function mux(video,sound){
  const tracks=sound?[video,sound]:[video],duration=video.samples.length*48000*video.step/video.scale;
  const ftyp=box('ftyp',tag('isom'),s32(512),tag('isomiso2avc1mp41'));
  const moov=()=>box('moov',full('mvhd',0,zero(8),s32(48000),s32(duration),s32(65536),s16(256),zero(10),matrix,zero(24),s32(tracks.length+1)),
    ...tracks.map((t,i)=>makeTrack(t,i+1,duration)));
  let length=8,start=ftyp.length+moov().length;
  for(const t of tracks){
   t.offset=start+length;
   length+=t.samples.reduce((s,k)=>s+k.length,0)
  }
  if(length>=2**32-start)throw Error('单段超过 4 GB，请缩短镜头后再导出');
  return new Blob([ftyp,moov(),s32(length),tag('mdat'),...tracks.flatMap(x=>x.samples)],{type:'video/mp4'})
 }
 function track(kind,scale,step){return {kind,scale,step,config:null,samples:[],keys:[],timestamps:[]}}
 function codec(track){
  return {
   output(chunk,meta){
    if(meta?.decoderConfig?.description)track.config=new Uint8Array(meta.decoderConfig.description).slice();
    const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);
    if(chunk.type==='key')track.keys.push(track.samples.length+1);
    track.samples.push(data);track.timestamps.push(chunk.timestamp)
   },
   error(e){track.error=e}
  }
 }
 function assert(q){
  if(q.error)throw q.error;
  if(!q.samples.length||!q.config?.length)throw Error('编码器没有返回可用的格式信息')
 }

 async function priming(track,channel){
  // Measure this encoder's delay instead of assuming a fixed AAC priming
  // length. Browser/OS backends may insert a frame or trim it internally.
  if(!globalThis.AudioDecoder)return 1024;
  let pos=0,peak=0;
  const target=Math.min(channel.length,48000*4);
  for(let k=0;k<target;k++)if(Math.abs(channel[k])>peak){pos=k;peak=Math.abs(channel[k])}
  if(peak<.0001)return Math.max(0,Math.round(-track.timestamps[0]*.048));
  const out=new Float32Array(target+8192);
  let begin=0,failure=null,decoder;
  try{
   decoder=new AudioDecoder({error:e=>failure=e,output:p=>{
    try{
     const len=Math.min(out.length-begin,p.numberOfFrames);
     if(len>0)p.copyTo(out.subarray(begin,begin+len),{planeIndex:0,frameCount:len,format:'f32-planar'});
     begin+=p.numberOfFrames
    }finally{p.close()}
   }});
   decoder.configure({codec:'mp4a.40.2',sampleRate:48000,numberOfChannels:2,description:track.config});
   for(let [i,chunk] of track.samples.entries()){
    if(i*1024>target+8192)break;
    decoder.decode(new EncodedAudioChunk({data:chunk,timestamp:Math.round(i*1024e6/48000),type:'key'}))
   }
   await decoder.flush();if(failure)throw failure;
   const left=Math.max(0,pos-560),right=Math.min(channel.length,pos+1150);
   let best=-1,shift=0;
   for(let d=0;d<=4096;d++){
    let dot=0,power=1e-11;
    for(let k=left;k<right;k+=3){const x=out[k+d];dot+=x*channel[k];power+=x*x}
    let r=dot/Math.sqrt(power);if(r>best){shift=d;best=r}
   }
   return shift
  }catch(e){return 1024}
  finally{if(decoder&&decoder.state!=='closed')decoder.close()}
 }
 async function aac(audio,requested=null){
  const {L,R}=requested?await audio.fit(requested):await audio.mix(),q=track('soun',48000,1024);
  const spec={codec:'mp4a.40.2',numberOfChannels:2,sampleRate:48000,bitrate:192000};
  if(!globalThis.AudioEncoder||!(await AudioEncoder.isConfigSupported(spec)).supported)throw Error('浏览器未提供 AAC 编码，可导出画面和混音 WAV');
  const encoder=new AudioEncoder(codec(q));encoder.configure(spec);
  try{
   const buffer=new Float32Array(2048);
   for(let start=0;start<L.length+4096;start+=1024){
    buffer.fill(0);buffer.set(L.subarray(start,start+1024),0);buffer.set(R.subarray(start,start+1024),1024);
    const data=new AudioData({format:'f32-planar',data:buffer,numberOfFrames:1024,numberOfChannels:2,sampleRate:48000,timestamp:Math.round(start/48000*1e6)});
    encoder.encode(data);data.close();
    if(encoder.encodeQueueSize>110)await new Promise(r=>setTimeout(r,2));
    if(q.error)throw q.error
   }
   await encoder.flush();assert(q)
  }finally{if(encoder.state!=='closed')encoder.close()}
  q.skip=await priming(q,L);q.samples=q.samples.slice(0,Math.ceil((L.length+q.skip)/1024));
  if(q.samples.length*1024<q.skip+L.length)throw Error('音轨编码长度不足');
  return q
 }
 function frames(stage,fps=30){
  if(![24,30,48,60].includes(fps))throw Error('仅支持 24、30、48 和 60 fps');
  return Math.round(stage.clock.frames*fps/30)
 }
 async function encode({stage,audio,width,samples,shutter,fps=30,report=()=>{},task={}}){
  const height=width*9/16,n=frames(stage,fps);
  if(!globalThis.VideoEncoder)throw Error('未检测到 WebCodecs，建议桌面 Chrome 或 Edge');
  if(!Number.isInteger(width)||width<160||width>3840||width%32||!Number.isInteger(n)||n<=0||n>28800)
   throw Error('尺寸或长度不符合编码条件');
  const spec={codec:width<=1920?'avc1.42002a':'avc1.420034',width,height,framerate:fps,
      bitrate:Math.round(Math.min(66e6,Math.max(7e6,width*height*10*Math.sqrt(fps/30)))),latencyMode:'realtime',avc:{format:'avc'}};
  if(!(await VideoEncoder.isConfigSupported(spec)).supported)throw Error('系统不支持当前尺寸的 H.264，请降低尺寸');
  const v=track('vide',90000,90000/fps);v.width=width;v.height=height;
  const a=audio?await aac(audio,n*48000/fps):null;
  const encoder=new VideoEncoder(codec(v));encoder.configure(spec);
  const stamp=i=>Math.round(i*1e6/fps);
  try{
   for(let i=0;i<n;i++){
    if(task.cancel)return null;
    let waited=0;
    while(encoder.encodeQueueSize>4){
     if(++waited>2500)throw Error('显卡编码超时');
     if(v.error)throw v.error;
     await new Promise(r=>setTimeout(r,4))
    }
    const canvas=stage.capture(i,width,height,samples,shutter,fps);
    if(i%30===0&&stage.world.g.getError())throw Error('显存不足或着色器异常');
    const frame=new VideoFrame(canvas,{timestamp:stamp(i),duration:stamp(i+1)-stamp(i),alpha:'discard'});
    encoder.encode(frame,{keyFrame:i%(fps*2)===0});frame.close();
    report(i+1);
    if(i%3===0)await new Promise(r=>setTimeout(r,1))
   }
   await encoder.flush();assert(v);
   if(v.samples.length!==n||v.timestamps.some((x,i)=>Math.abs(x-stamp(i))>2))throw Error('编码器漏帧或帧顺序异常，保留工程后可用命令行出片')
  }finally{if(encoder.state!=='closed')encoder.close()}
  task.stats={frames:n,fps,priming:a?.skip||0,width,height};
  return mux(v,a)
 }
 return {encode,aac,priming,frames}
})();

