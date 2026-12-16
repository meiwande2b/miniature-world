'use strict';
// Deformed-mesh QA. Transform feedback supplies the same XYZ data used by
// the native renderer. Keep topology sorted in the rest pose and refit box
// bounds in the posed mesh for every sample. No proxy counts as a triangle hit.
const MeshCheck4=(()=>{
 const cache=new WeakMap(),stride=6,block=10;
 const interleave=n=>{
  n&=1023;n=(n|(n<<16))&0x30000ff;n=(n|(n<<8))&0x300f00f;
  n=(n|(n<<4))&0x30c30c3;return (n|(n<<2))&0x9249249
 };
 function bounds(ids,xyz){
  let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(let j of ids)for(let k=0;k<3;k++){
   let x=xyz[3*j+k];lo[k]=Math.min(x,lo[k]);hi[k]=Math.max(x,hi[k])
  }
  return {lo,inv:lo.map((x,i)=>1023/Math.max(.001,hi[i]-x))}
 }
 function makeTree(ids,pos){
  const count=ids.length/3,order=new Uint32Array(count),key=new Uint32Array(count);
  const b=bounds(ids,pos);
  for(let i=0;i<count;i++){
   const p=ids[i*3]*3,q=ids[i*3+1]*3,r=ids[i*3+2]*3;
   let code=0;
   for(let k=0;k<3;k++)code|=interleave(Math.max(0,Math.min(1023,((pos[p+k]+pos[q+k]+pos[r+k])/3-b.lo[k])*b.inv[k])))<<k;
   order[i]=i;key[i]=code
  }
  order.sort((i,j)=>key[i]-key[j]);
  const tri=new Uint32Array(ids.length);
  for(let i=0;i<count;i++)for(let k=0;k<3;k++)tri[i*3+k]=ids[order[i]*3+k]*stride;
  return tri
 }
 function topology(buf){
  if(cache.has(buf))return cache.get(buf);
  const {meta:m,array}=Dynamics.unpack(buf);
  const pos=array(m.p),J=array(m.joints,Uint8Array),idx=array(m.index,Uint32Array),names=m.rig.names;
  // A left and right limb can overlap without either touching the
  // face or the partner. Split once, without duplicating triangles.
  const groups={face:[],armL:[],armR:[],legL:[],legR:[],body:[]};
  const key=names.map(k=>{
   if(/^(head|neck_|eye_|tail_)/.test(k))return 'face';
   const side=/_l($|_)/.test(k)?'L':'R';
   if(/^(hand_|lowerarm_|index_|middle_|ring_|pinky_|thumb_)/.test(k))return 'arm'+side;
   if(/^(calf_|foot_|ball_)/.test(k))return 'leg'+side;
   return 'body'
  });
  for(let j=0;j<idx.length;j+=3)groups[key[J[4*idx[j]]]].push(idx[j],idx[j+1],idx[j+2]);
  const group=Object.entries(groups).filter(([,t])=>t.length).map(([part,t])=>({part,tri:makeTree(t,pos)}));
  const result={group,J,names,vertices:m.vertices};cache.set(buf,result);
  return result
 }
 function allocate(tri){
  let n=1;
  while(n*block*3<tri.length)n*=2;
  return {n,tri,box:new Float32Array(n*2*stride)}
 }
 function refit({n,tri,box},x){
  for(let i=0;i<n;i++){
   let l=Infinity,b=l,z=l,r=-l,t=-l,h=-l;
   const end=Math.min(tri.length,(i+1)*block*3);
   for(let j=i*block*3;j<end;j++){
    const p=tri[j],a=x[p],c=x[p+1],d=x[p+2];
    l=Math.min(l,a);b=Math.min(b,c);z=Math.min(z,d);
    r=Math.max(r,a);t=Math.max(t,c);h=Math.max(h,d)
   }
   const k=(n+i)*6;
   box[k]=l;box[k+1]=b;box[k+2]=z;box[k+3]=r;box[k+4]=t;box[k+5]=h
  }
  for(let i=n-1;i>0;i--){
   let k=i*6,j=k*2;
   for(let a=0;a<3;a++){
    box[k+a]=Math.min(box[j+a],box[j+6+a]);box[k+a+3]=Math.max(box[j+3+a],box[j+9+a])
   }
  }
  if(!Number.isFinite(box[6]+box[7]+box[8]+box[9]+box[10]+box[11]))throw Error('蒙皮读回包含非有限数值')
 }
 function cut(x,p,q,y,a,b,c){
  const dx=x[q]-x[p],dy=x[q+1]-x[p+1],dz=x[q+2]-x[p+2];
  const mx=y[b]-y[a],my=y[b+1]-y[a+1],mz=y[b+2]-y[a+2];
  const nx=y[c]-y[a],ny=y[c+1]-y[a+1],nz=y[c+2]-y[a+2];
  const ux=dy*nz-dz*ny,uy=dz*nx-dx*nz,uz=dx*ny-dy*nx;
  const det=mx*ux+my*uy+mz*uz;
  if(Math.abs(det)<1.e-14)return false;
  const sx=x[p]-y[a],sy=x[p+1]-y[a+1],sz=x[p+2]-y[a+2];
  const u=(sx*ux+sy*uy+sz*uz)/det;
  if(u<0||u>1)return false;
  const vx=sy*mz-sz*my,vy=sz*mx-sx*mz,vz=sx*my-sy*mx;
  const v=(dx*vx+dy*vy+dz*vz)/det;
  if(v<0||u+v>1)return false;
  const t=(nx*vx+ny*vy+nz*vz)/det;
  return t>0&&t<1
 }
 function cross(x,a,b,c,y,d,e,f){
  for(let k=0;k<3;k++){
   const aa=x[a+k],bb=x[b+k],cc=x[c+k],dd=y[d+k],ee=y[e+k],ff=y[f+k];
   if(Math.min(aa,bb,cc)>Math.max(dd,ee,ff)||Math.min(dd,ee,ff)>Math.max(aa,bb,cc))return false
  }
  return cut(x,a,b,y,d,e,f)||cut(x,b,c,y,d,e,f)||cut(x,c,a,y,d,e,f)||
    cut(y,d,e,x,a,b,c)||cut(y,e,f,x,a,b,c)||cut(y,f,d,x,a,b,c)
 }
 function pairs(A,a,B,b){
  let count=0,first=null;
  const {tri:p,box:aa,n:na}=a,{tri:q,box:bb,n:nb}=b,x=A.v,y=B.v;
  function visit(i,j){
   const s=i*6,t=j*6;
   if(aa[s]>bb[t+3]||aa[s+1]>bb[t+4]||aa[s+2]>bb[t+5]||bb[t]>aa[s+3]||bb[t+1]>aa[s+4]||bb[t+2]>aa[s+5])return;
   if(i<na&&(j>=nb||na*j>=nb*i)){visit(i*2,j);visit(i*2+1,j);return}
   if(j<nb){visit(i,j*2);visit(i,j*2+1);return}
   const left=block*3*(i-na),hi=Math.min(p.length,left+block*3),right=block*3*(j-nb),end=Math.min(q.length,right+block*3);
   for(let l=left;l<hi;l+=3)for(let r=right;r<end;r+=3)if(cross(x,p[l],p[l+1],p[l+2],y,q[r],q[r+1],q[r+2])){
    if(!count)first=[A.tag(p[l]),B.tag(q[r])];
    count++
   }
  }
  visit(1,1);
  return count?{count,first}:null
 }
 async function prepare(stage){
  const list=[];
  for(const a of stage.actors){
   const buf=await stage.meshBuffers.get(a.model),data=topology(buf);
   const v=new Float32Array(data.vertices*6);
   list.push({id:a.person.id+(a.partner?'-pair':''),v,actor:a,tag:k=>data.names[data.J[(k/6)*4]],
    parts:Object.fromEntries(data.group.map(({part,tri})=>[part,allocate(tri)]))})
  }
  return list
 }
 // Test the final skinned vertices against the same half-space that was
 // presented to the drive. This catches render-time edits and subframe drift.
 function planes(a,f,out){
  const frames=a.actor.motion4?.frames;
  if(!frames||typeof Surface4==='undefined')return;
  const i=Math.floor(f),u=f-i,here=frames[i]?.contacts;
  if(!here)return;
  const data=Surface4.store.get(a.actor.body.rig);
  for(const [key,c]of Object.entries(here)){
   if(c.kind!=='surface'||!c.skin)continue;
   const ids=data?.sides[key.at(-1)]?.hand;
   if(!ids?.length)continue;
   const next=frames[i+1]?.contacts?.[key];
   const other=next?.kind==='surface'&&next.id===c.id?next:c;
   const n=Rig4.unit(Rig4.mix(c.normal,other.normal,u)),o=Rig4.mix(c.surfacePoint,other.surfacePoint,u);
   let gap=Infinity,which=-1;
   for(const id of ids){
    const j=6*id,v=(a.v[j]-o[0])*n[0]+(a.v[j+1]-o[1])*n[1]+(a.v[j+2]-o[2])*n[2];
    if(v<gap){gap=v;which=id}
   }
   if(!Number.isFinite(gap))throw Error('接触面顶点无效 '+key);
   const name=a.id+'/'+key;
   const item=out[name]??={samples:0,contact:0,vertices:ids.length,maxPenetration:0,maxContactGap:0,over:0};
   item.samples++;
   if(gap< -item.maxPenetration){item.maxPenetration=-gap;item.worst=f;item.vertex=which}
   if(c.active&&(u===0||other.active)){
    item.contact++;
    if(gap>item.maxContactGap){item.maxContactGap=gap;item.separation=f}
   }
   if(gap<-.001)item.over++
  }
 }
 function at(stage,list,f,wall=null){
  stage.seek(f);
  const overlaps=[];
  for(let a of list){
   DirectBody3.vertices(a.actor.body,stage.world,a.v);
   if(wall)planes(a,f,wall);
   for(let t of Object.values(a.parts))refit(t,a.v)
  }
  const inspect=(a,b,k,j)=>{
   const left=a.parts[k],right=b.parts[j];if(!left||!right)return;
   const hit=pairs(a,left,b,right);
   if(hit)overlaps.push({a:a.id,b:b.id,parts:[k,j],...hit})
  };
  for(let [i,a]of list.entries()){
   for(const arm of ['armL','armR']){
    inspect(a,a,'face',arm);
    inspect(a,a,arm,'legL');inspect(a,a,arm,'legR')
   }
   inspect(a,a,'armL','armR');inspect(a,a,'legL','legR');
   for(let b of list.slice(i+1))for(let k of Object.keys(a.parts))for(let j of Object.keys(b.parts))inspect(a,b,k,j)
  }
  return overlaps
 }
 async function scan(stage,{from=0,to=stage.doc.frames-1,rate=1,progress=null,restore=from}={}){
  if(!Number.isFinite(from)||!Number.isFinite(to)||from<0||to>=stage.doc.frames||to<from||![1,2,4].includes(rate))throw Error('无效的检查范围或帧率');
  const list=await prepare(stage),total=Math.floor((to-from)*rate)+1;
  const result={timeBase:'source',first:0,from,to,rate,samples:0,affected:0,pairs:0,peak:0,worst:null,
    scope:'All actor pairs. Within an actor: opposite forearms/hands, opposite lower legs/feet, forearms/hands vs head/neck/hair and vs lower legs/feet. Transverse triangle intersections.',ranges:[]};
  let last=null;
  const wall=Object.create(null);
  try{
   for(let j=0;j<total;j++){
    const f=from+j/rate,hits=at(stage,list,f,wall);
    result.samples++;
    if(hits.length){
     const count=hits.reduce((n,v)=>n+v.count,0);
     result.affected++;result.pairs+=count;
     if(count>result.peak){result.peak=count;result.worst=f}
     if(!last){last={start:f,end:f,frame:f,peak:0};result.ranges.push(last)}
     last.end=f;
     if(count>last.peak)Object.assign(last,{frame:f,peak:count,hits})
    }else last=null;
    if(progress&&(j%5===0||j===total-1)){
     if(progress(j+1,total)===false){result.cancelled=true;break}
     await new Promise(done=>setTimeout(done,0))
    }
   }
  }finally{if(stage.doc)stage.seek(restore)}
  if(Object.keys(wall).length)result.planes=wall;
  return result
 }
 // Optional, more expensive cloth check. Distinguish intersections with
 // visible skin from intersections that a render mask happens to hide.
 const shellCache=new WeakMap();
 const actorKey=a=>a.person.id+(a.partner?'#partner':'');
 async function garment(stage,f){
  const results=[];
  stage.seek(f);
  for(const a of stage.actors){
   const buf=await stage.meshBuffers.get(a.model),{meta:m,array}=Dynamics.unpack(buf);
   if(!m.anatomy||!m.layers)continue;
   let tree=shellCache.get(buf);
   if(!tree){
    const xyz=array(m.p),faces=array(m.index,Uint32Array);
    const part=role=>{
     const p=m.layers.find(v=>v.role===role);
     return faces.subarray(p.first,p.first+p.indices)
    };
    const shell=array(m.anatomy.index,Uint32Array);
    tree=[part('fabric'),part('skin'),shell,part('shoes')].map(index=>allocate(makeTree(index,xyz)));
    shellCache.set(buf,tree)
   }
   const v=DirectBody3.vertices(a.body,stage.world),joints=array(m.joints,Uint8Array);
   const entity={v,tag:i=>m.rig.names[joints[(i/6)*4]]};
   for(const entry of tree)refit(entry,v);
   const hits=(left,right)=>pairs(entity,tree[left],entity,tree[right])||{count:0,first:null};
   results.push({id:actorKey(a),name:a.person.name+(a.partner?' · 同伴':''),frame:f,exposed:hits(0,1),allSkin:hits(0,2),shoes:hits(0,3),
    samples:a.body.wardrobe?.measure(v)??null})
  }
  return results
 }
 async function garments(stage,{from=0,to=stage.doc.frames-1,rate=1,progress=null,restore=from}={}){
  if(!Number.isFinite(from)||!Number.isFinite(to)||from<0||to>=stage.doc.frames||to<from||![1,2,4].includes(rate))throw Error('无效的衣物检查区间');
  const doc=stage.doc,total=Math.floor((to-from)*rate)+1;
  const result={timeBase:'source',first:0,from,to,rate,samples:0,affected:0,underlying:0,shoes:0,
   unsupported:[],ranges:[],scope:'Transverse triangle intersections. Exposed skin and shoes are reported separately from covered body geometry. Not a visibility test.'};
  const active=new Map();
  try{
   for(let j=0;j<total;j++){
    if(doc!==stage.doc){result.cancelled=true;break}
    const f=from+j/rate,rows=await garment(stage,f);
    if(!j)result.unsupported=stage.actors.filter(a=>!rows.some(r=>r.id===actorKey(a))).map(actorKey);
    if(!rows.length)break;
    result.samples++;
    if(rows.some(r=>r.exposed.count||r.shoes.count))result.affected++;
    if(rows.some(r=>r.allSkin.count>r.exposed.count))result.underlying++;
    if(rows.some(r=>r.shoes.count))result.shoes++;
    for(const r of rows)for(const key of ['exposed','shoes','covered']){
     const k=r.id+'|'+key,count=key==='covered'?r.allSkin.count-r.exposed.count:r[key].count;
     if(count<=0){active.delete(k);continue}
     if(!active.has(k)){
      const range={id:r.id,name:r.name,kind:key,start:f,end:f,frame:f,peak:0};
      result.ranges.push(range);active.set(k,range)
     }
     const range=active.get(k);range.end=f;
     if(count>range.peak){
      range.frame=f;range.peak=count;
      if(key!=='covered')range.first=r[key].first
     }
    }
    if(progress&&(j%2===0||j===total-1)){
     if(progress(j+1,total)===false){result.cancelled=true;break}
     await new Promise(done=>setTimeout(done,0))
    }
   }
  }finally{if(stage.doc===doc)stage.seek(restore)}
  result.ranges.sort((a,b)=>(a.kind==='covered')-(b.kind==='covered')||a.start-b.start);
  return result
 }
 return {scan,prepare,at,garment,garments}
})();

