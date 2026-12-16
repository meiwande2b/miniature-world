'use strict';
// Lightweight bridge for articulated Three.js miniatures. The renderer uses
// Y-up, the cloth solver Z-up. Save the moving body first, then solve sheets
// on a fixed clock. FX passes may ask for the same time in any order.
const Miniature4=((R,F)=>{
 const {vec,sub,scale,unit,cross,project,mix,carryBend,perp,clamp}=R;
 const sim=v=>[v.x,-v.z,v.y],up=[0,0,1];
 const plus=(o,x,y,z,a,b,c)=>vec(vec(vec(o,x,a),y,b),z,c);
 const sample=(p,m,x,y,z)=>{
  const a=m.elements;
  return [p[0]+a[0]*x+a[4]*y+a[8]*z,p[1]-a[2]*x-a[6]*y-a[10]*z,p[2]+a[1]*x+a[5]*y+a[9]*z]
 };
 const origin=o=>{const e=o.matrixWorld.elements;return [e[12],-e[14],e[13]]};
 const frame=o=>({o:origin(o),m:o.matrixWorld.clone()});
 const point=(f,x=0,y=0,z=0)=>sample(f.o,f.m,x,y,z);
 function record(actor,pose,{start=0,duration,fps=60}){
  if(!Number.isFinite(start)||!(duration>0&&duration<=600)||!Number.isInteger(fps)||fps<12||fps>240)throw Error('小人采样时间无效');
  const length=Math.ceil(duration*fps)+1,rows=[],history=[];
  for(let i=0;i<length;i++){
   pose(actor,start+Math.min(duration,i/fps));
   actor.root.updateWorldMatrix(true,true);
   const row=capture(actor);
   // Minimal-twist transport avoids spinning a tube through 180 degrees
   // when the local +Y bone approaches the hang-down direction.
   let counter=0;
   for(const p of row.parts)for(const [a,b,k]of [['shoulder','elbow','arm'],['hip','knee','leg']]){
    const axis=unit(sub(p[b],p[a]),[0,0,-1]),old=history[counter];
    const side=old?carryBend(old.axis,axis,old.side):unit(project(sub(point(row.torso,1,0,0),row.torso.o),axis),perp(axis));
    history[counter++]=p[k]={axis,side,forward:unit(cross(axis,side))}
   }
   rows.push(row)
  }
  pose(actor,start);
  return {rows,start,fps,length,duration}
 }
 // These volumes are independent of the decorative/wardrobe layer. They
 // drive both the articulated underbody and the moving contact field.
 function volumes(row,large=false){
  const out=[],torso=row.torso,head=row.head;
  const add=(a,b,r)=>out.push(...a,...b,r);
  if(large){
   add(point(torso,0,.1,.08),point(torso,0,1.92,.08),1.02);
   add(point(torso,-.95,2,0),point(torso,.95,2,0),.94);
   add(point(head,0,-.26,0),point(head,0,.29,0),.78);
   add(point(torso,0,.32,.44),point(torso,0,1.08,.42),.75)
  }else{
   add(point(torso,0,-.044,0),point(torso,0,.305,0),.176);
   add(point(torso,-.137,.392,0),point(torso,.137,.392,0),.154);
   add(point(head,0,-.088,0),point(head,0,.058,0),.161);
   add(point(torso,0,.45,0),point(head,0,-.077,0),.094)
  }
  for(const p of row.parts){
   add(p.hip,p.knee,large?.479:.078);
   add(p.knee,p.ankle,large?.354:.069);
   add(p.ankle,point(p.foot,0,-.016,large?.59:.144),large?.319:.078);
   add(p.shoulder,p.elbow,large?.437:.068);
   add(p.elbow,p.wrist,large?.429:.058);
   add(point(p.hand,0,large?-.21:-.037,0),point(p.hand,0,large?.11:.034,0),large?.436:.071)
  }
  return Float32Array.from(out)
 }
 function capture(actor){
  const row={pelvis:frame(actor.root),torso:frame(actor.core),head:frame(actor.head),parts:[]};
  for(const p of actor.parts){
   const side={hip:origin(p.leg),knee:origin(p.calf),shoulder:origin(p.arm),elbow:origin(p.fore),
    foot:frame(p.foot),hand:frame(p.hand),s:p.s};
   side.ankle=side.foot.o;side.wrist=side.hand.o;
   row.parts.push(side)
  }
  return row
 }
 function lowest(actor){
  const c=volumes(capture(actor),actor.boss);
  let low=Infinity;
  for(let i=0;i<c.length;i+=7)low=Math.min(low,Math.min(c[i+2],c[i+5])-c[i+6]);
  return low
 }
 function geometry(nx,ny,loop,build){
  const total=nx*ny,uv=new Float32Array(2*total),pin=new Float32Array(total),mask=new Uint32Array(total);
  const faces=[],tri=[];
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
   const index=j*nx+i,u=i/(nx-(loop?0:1)),v=j/(ny-1);
   uv[2*index]=u;uv[2*index+1]=1-v;
   const [weight,ignore=0]=build(u,v,i,j,index);
   pin[index]=weight;mask[index]=ignore;
   if(j+1===ny||!loop&&i+1===nx)continue;
   const k=j*nx+(i+1)%nx;
   faces.push(index,k,k+nx,index+nx);
   tri.push(index,k,k+nx,index,k+nx,index+nx)
  }
  return {uv,faces:Uint16Array.from(faces),indices:Uint16Array.from(tri),mobility:pin,ignore:mask}
 }
 function bodyTrack(track,large){
  const colliders=track.rows.map(row=>volumes(row,large));
  return {...track,colliders,large}
 }
 // A cloak hangs over a jacket, armour and a skirt, whereas the sleeves
 // need their own clearance against the body *inside* that outfit. Add
 // garment-local volumes to the outer panel only. Input uses the actor's
 // local Y-up coordinates. Never change an existing skin track in place.
 function outerTrack(track,pads=[]){
  if(!pads.length)return track;
  for(const p of pads){
   if(!['torso','head','pelvis'].includes(p.frame)||!R.finite3(p.a)||
      (p.b!=null&&!R.finite3(p.b))||!Number.isFinite(p.radius)||p.radius<=0)
    throw Error('衣物支撑区域无效')
  }
  const colliders=track.rows.map((row,i)=>{
   const src=track.colliders[i],out=new Float32Array(src.length+pads.length*7);
   out.set(src);
   for(let j=0;j<pads.length;j++){
    const p=pads[j],T=row[p.frame],k=src.length+7*j;
    out.set(point(T,...p.a),k);out.set(point(T,...(p.b||p.a)),k+3);
    out[k+6]=p.radius
   }
   return out
  });
  return {...track,colliders}
 }
 // A kinematic seam cannot be projected along with the free vertices. Fit
 // the entire seam on the body *before* sewing it: one translation per row
 // of the motion track preserves all distances between the clasps. Work
 // forward and backward in time so loose skin does not pop the belt on/off.
 function support(track,anchors,{gap,floor=.046}){
  const count=anchors.length,D=Array.from({length:count},()=>new Float64Array(3));
  const body=track.colliders;
  let worst=0,peak=0,residual=0;
  function projectSeam(f,iter){
   const C=body[f],P=anchors[f],d=D[f];
   let error=0;
   for(let z=0;z<iter;z++){
    let dx=0,dy=0,dz=0;
    error=0;
    for(let k=0;k<P.length;k+=3){
     const x=P[k]+d[0],y=P[k+1]+d[1],h=P[k+2]+d[2];
     if(h<floor+gap-error){error=floor+gap-h;dx=0;dy=0;dz=error}
     for(let j=0;j<C.length;j+=7){
      const a=C[j],b=C[j+1],c=C[j+2],r=C[j+6]+gap;
      const i=C[j+3]-a,l=C[j+4]-b,s=C[j+5]-c;
      let u=x-a,v=y-b,w=h-c;
      const t=clamp((i*u+l*v+s*w)/Math.max(1.e-10,i*i+l*l+s*s));
      u-=t*i;v-=t*l;w-=t*s;
      const l2=u*u+v*v+w*w;
      if(l2>=r*r)continue;
      const len=Math.sqrt(l2);
      if(r-len<=error)continue;
      error=r-len;
      const amount=error/Math.max(1.e-8,len);
      dx=u*amount;dy=v*amount;dz=len<1.e-8?error:w*amount
     }
    }
    if(!z)worst=Math.max(worst,error);
    if(error<1.e-6)break;
    d[0]+=dx;d[1]+=dy;d[2]+=dz
   }
   return error
  }
  for(let i=0;i<count;i++){
   if(i)for(let k=0;k<3;k++)D[i][k]=D[i-1][k]*.89;
   projectSeam(i,16)
  }
  for(let loop=0;loop<18;loop++)for(let n=0;n<count;n++){
   const i=loop%2?n:count-1-n,prev=D[Math.max(i-1,0)],next=D[Math.min(i+1,count-1)];
   for(let k=0;k<3;k++)D[i][k]=.48*(prev[k]+next[k]);
   projectSeam(i,5)
  }
  for(let i=0;i<count;i++){
   residual=Math.max(residual,projectSeam(i,30));
   peak=Math.max(peak,Math.hypot(...D[i]))
  }
  return {offsets:D,worst,peak,residual}
 }
 function make(track,shape,guide,settings){
  const {rows,colliders,start,duration,fps,length}=track;
  const positions=new Float32Array(shape.mobility.length*3);
  const sample=i=>{
   guide(rows[i],positions,i);
   return {points:positions,root:rows[i].pelvis.o,capsules:colliders[i]}
  };
  const rest=sample(0).points.slice();
  const cloth=F.panel({...shape,...settings,rest,sample,length,fps});
  return {...cloth,shape,rest,start,duration}
 }
 function banner(track,{preset='linen',wind=[.45,.9,0],nx=15,ny=21,cut}={}){
  const big=track.large;
  const shape=geometry(nx,ny,false,(u,v)=>[v===0?0:.34+.66*Math.sqrt(v)]);
  function guide(r,out,f){
   const rows=f==null?1:ny;
   for(let j=0;j<rows;j++)for(let i=0;i<nx;i++){
    const u=i/(nx-1),v=j/(ny-1),w=2*u-1;
    const fold=Math.cos(10*Math.PI*u+.45*v)*(.009+.022*v);
    const p=cut?point(big?r.pelvis:r.torso,...cut(w,v,fold)):big?point(r.pelvis,w*(.31+.134*v),.122-1.18*v,1.32+v*.32+fold*2):
     point(r.torso,w*(.242+.226*v),.54-1.095*v+.035*w*w*v,-.238-.324*v+.024*w*w-fold);
    out.set(f==null?p:vec(p,seam.offsets[f]),(j*nx+i)*3)
   }
  }
  const seam=support(track,track.rows.map(row=>{const p=new Float32Array(3*nx);guide(row,p);return p}),{gap:big?.055:.022});
  const cfg=F.material(preset);
  const material={...cfg,tether:big?11:cfg.tether*.31,wind,stretch:.00015,shear:.0018,bend:cfg.bend*.10};
  const tethers=Uint16Array.from({length:nx*ny},(_,i)=>i%nx);
  const sheet=make(track,shape,guide,{scale:big?2.4:1,material,thickness:big?.027:.013,floor:.046,
   slack:big?.92:1.05,quality:3,tethers});
  return {...sheet,seam}
 }
 function sleeve(track,side,part,{preset='cotton',nx=12,ny=9}={}){
  const {large}=track,leg=part==='leg';
  const radii=leg?large?[.69,.541]:[.124,.097]:large?[.71,.526]:[.118,.091];
  const active=4+6*side+(leg?0:3);
  const shape=geometry(nx,ny,true,(_,v)=>[!v||v===1?0:.49+.35*Math.sin(Math.PI*v),~(1<<active)]);
  function guide(row,out){
   const p=row.parts[side],axis=p[part],a=leg?p.hip:p.shoulder,b=leg?p.knee:p.elbow;
   for(let j=0;j<ny;j++){
    const v=j/(ny-1),x=mix(a,b,-.032+1.084*v);
    const rad=(radii[0]*(1-v)+radii[1]*v)*(1+.026*Math.sin(11*v));
    for(let i=0;i<nx;i++){
     const angle=2*Math.PI*i/nx,w=.976+.024*Math.cos(5*angle+v);
     out.set(plus(x,axis.side,axis.forward,up,rad*w*Math.cos(angle),rad*w*Math.sin(angle),0),(j*nx+i)*3)
    }
   }
  }
  return make(track,shape,guide,{scale:large?2.7:1,material:preset,thickness:large?.025:.005,slack:large?.102:.046})
 }
 function clothMesh(T,scene,sim,material){
  const geo=new T.BufferGeometry();
  geo.setAttribute('uv',new T.BufferAttribute(sim.shape.uv,2));
  geo.setIndex(new T.BufferAttribute(sim.shape.indices,1));
  const pos=new T.BufferAttribute(new Float32Array(sim.rest.length),3).setUsage(T.DynamicDrawUsage);
  geo.setAttribute('position',pos);
  const ob=new T.Mesh(geo,material);ob.castShadow=ob.receiveShadow=true;
  ob.userData.mw4Layer='fabric';ob.frustumCulled=false;scene.add(ob);
  const data=new Float32Array(sim.rest.length);
  const item={ob,sim,seek(t){
   // The material selector swaps the live solver. Do not retain the
   // original solver here or the UI changes while the mesh stays identical.
   const active=item.sim;
   active.positions((t-active.start)*active.fps,data);
   for(let i=0;i<data.length;i+=3){
    pos.array[i]=data[i];pos.array[i+1]=data[i+2];pos.array[i+2]=-data[i+1]
   }
   pos.needsUpdate=true;geo.computeVertexNormals()
  },dispose(){ob.removeFromParent();geo.dispose()}};
  return item
 }
 function underbody(T,scene,track,mat){
  const group=new T.Group(),geometry=new T.SphereGeometry(1,16,12),shaft=new T.CylinderGeometry(1,1,1,16);
  group.userData.mw4Layer='body';scene.add(group);
  const V=(x,y,z)=>new T.Vector3(x,y,z),row=track.colliders[0],items=[];
  const add=geo=>{const m=new T.Mesh(geo,mat);m.castShadow=m.receiveShadow=true;group.add(m);return m};
  for(let j=0;j<row.length;j+=7)items.push([add(geometry),add(geometry),add(shaft)]);
  const v=V(),a=V(),b=V(),Y=V(0,1,0);
  function seek(t){
   const f=clamp((t-track.start)*track.fps,0,track.length-1),i=Math.floor(f),u=f-i;
   const c=track.colliders[i],d=track.colliders[Math.min(track.length-1,i+1)];
   const x=j=>c[j]+(d[j]-c[j])*u;
   for(let n=0;n<items.length;n++){
    const k=7*n,[left,right,m]=items[n],r=x(k+6);
    a.set(x(k),x(k+2),-x(k+1));b.set(x(k+3),x(k+5),-x(k+4));
    left.position.copy(a);right.position.copy(b);left.scale.setScalar(r);right.scale.setScalar(r);
    v.subVectors(b,a);const len=v.length();
    m.visible=len>1e-6;
    if(m.visible){m.position.lerpVectors(a,b,.5);m.scale.set(r,len,r);m.quaternion.setFromUnitVectors(Y,v.normalize())}
   }
  }
  return {group,seek,dispose(){group.removeFromParent();geometry.dispose();shaft.dispose()}}
 }
 // The captured rig, collision primitives and garments have separate
 // lifetimes. Swapping material or inspecting a layer never re-solves bones.
 function equip(T,scene,actor,track,{body,sheet,arm,trouser,diagnostic,preset='linen',wind,pads=[],cut,lining=body,outerMaterial}){
  const outer=outerTrack(track,pads);
  const bodyRig=underbody(T,scene,track,body),pieces=[];
  const extra=outerMaterial&&outer!==track?underbody(T,scene,{
   ...outer,colliders:outer.colliders.map((v,i)=>v.subarray(track.colliders[i].length))
  },outerMaterial):null;
  if(extra){extra.group.userData.mw4Layer='outer';extra.group.visible=false}
  const add=(sim,material)=>{const item=clothMesh(T,scene,sim,material);pieces.push(item);return item};
  const loose=add(banner(outer,{preset,wind,cut}),sheet);
  const library=new Map([[preset,loose.sim]]);
  for(let side=0;side<2;side++){
   if(arm)add(sleeve(track,side,'arm'),arm);
   if(trouser)add(sleeve(track,side,'leg'),trouser)
  }
  let mode='all',stamp=track.start;
  const belt=new T.Vector3(),inv=new T.Quaternion();
  const materials=pieces.map(p=>p.ob.material);
  function seek(t){
   stamp=t;
   bodyRig.seek(t);
   if(extra?.group.visible)extra.seek(t);
   if(track.large&&actor.waist){
    const s=loose.sim.seam.offsets;
    const f=clamp((t-track.start)*track.fps,0,track.length-1),i=Math.floor(f);
    const d=mix(s[i],s[Math.min(i+1,s.length-1)],f-i);
    actor.root.getWorldQuaternion(inv);
    actor.waist.position.copy(belt.set(d[0],d[2],-d[1]).applyQuaternion(inv.invert()));
    actor.waist.updateWorldMatrix(true,true)
   }
   if(mode!=='body')for(const piece of pieces)piece.seek(t)
  }
  function show(view){
   if(!['all','body','cloth','contact'].includes(view))throw Error('小人图层无效');
   mode=view;actor.root.visible=view==='all';
   bodyRig.group.visible=view!=='cloth';
   for(const o of bodyRig.group.children)o.material=view==='all'?lining:body;
   if(extra)extra.group.visible=view==='contact';
   for(const [j,piece] of pieces.entries()){
    piece.ob.visible=view!=='body';
    piece.ob.material=view==='contact'&&diagnostic?diagnostic:materials[j]
   }
   seek(stamp)
  }
  function change(value){
   if(!library.has(value))library.set(value,banner(outer,{preset:value,wind,cut}));
   loose.sim=library.get(value);seek(stamp)
  }
  function dispose(){
   for(const piece of pieces)piece.dispose();
   extra?.dispose();bodyRig.dispose();library.clear()
  }
  return {bodyRig,pieces,loose,extra,outer,seek,show,change,dispose}
 }
 return {capture,record,volumes,lowest,support,bodyTrack,outerTrack,banner,sleeve,clothMesh,underbody,equip}
})(typeof module!=='undefined'&&module.exports?require('./rig.js'):Rig4,typeof module!=='undefined'&&module.exports?require('./fabric.js'):Fabric4);
if(typeof module!=='undefined'&&module.exports)module.exports=Miniature4;
