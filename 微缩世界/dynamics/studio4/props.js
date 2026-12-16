'use strict';
// Rigid accessories share the native scene, geometry export and camera shadows.
// Every position below is expressed in metres, including the 13 mm switch travel.
const Props4=((R,P)=>{
 const {O,I,X,Y,Z,vec,scale,sub,lerp,step,rotate,blend,mix,axis,mul,euler,sign,D}=R;
 const {Geometry,Rigid}=Dynamics;
 const {ring,ellipsoid}=Props3;
 const navy=0x192935,deep=0x12242c,ink=0x0e1a22,sea=0x176c6c,lake=0x559e99,
       brass=0xd3984f,amber=0xffb449,ivory=0xf0e5cd,metal=0x92a9ae,red=0xe65432,cyan=0x63ded3;
 const pose=(p,q=I)=>[...p,...q];
 const xform=(v,p,q=I)=>pose(vec(v.slice(0,3),rotate(v.slice(3),p)),mul(v.slice(3),q));
 const tween=(a,b,t)=>pose(mix(a,b,t),blend(a.slice(3),b.slice(3),t));
 // A bevelled extrusion with quarter-circle corner arcs, independent of the
 // object's thickness. Chamfers remain geometric in macro shots.
 function slab(g,p,size,r,c,k=4,bev=.0015,Q=I,N=7){
  let [w,h,z]=scale(size,.5);r=Math.min(r,w-.0001,h-.0001);
  const a=Math.min(bev,.8*r,z*.79),w0=w-r,h0=h-r;
  const edge=(shrink,d)=>{
   const rows=[];
   for(let j=0;j<4;j++)for(let i=0;i<=N;i++){
    const t=(j+i/N)*Math.PI*.5,dx=j===0||j===3?w0:-w0,dy=j<2?h0:-h0;
    rows.push(vec(p,rotate(Q,[dx+(r-shrink)*Math.cos(t),dy+(r-shrink)*Math.sin(t),d])))
   }
   return rows
  };
  const faces=[edge(a,-z),edge(0,-z+a),edge(0,z-a),edge(a,z)];
  g.face(faces[0].slice().reverse(),c,k);g.face(faces[3],c,k);
  for(let j=0;j<3;j++){
   let b=faces[j],d=faces[j+1];
   for(let i=0;i<b.length;i++){
    let l=(i+1)%b.length;
    g.face([b[i],b[l],d[l],d[i]],c,k)
   }
  }
 }
 // Small moulded seven-segment legends with a recessed ground.
 function glyph(g,digit,xy,z,size,color,kind){
  let [x,y]=xy;
  const a=size*.77,b=size*.58,d=size*.238;
  const mask={'2':[0,1,3,4,6],P:[0,1,2,3,4],1:[1,5],0:[0,1,2,4,5,6]}[digit];
  for(let i of mask){
   const [u,v,a0,b0]=[[0,b,a*1.08,d],[a*.5,b*.5,d,b],[-a*.5,b*.5,d,b],[0,0,a,d],[-a*.5,-b*.5,d,b],[a*.5,-b*.5,d,b],[0,-b,a*1.08,d]][i];
   g.box([x+u,y+v,z],[a0,b0,.00095],color,kind,.00013)
  }
 }
 function makeButton(builder,human){
  const {g,node}=builder,aux=human.motion4,tools=aux.tools;
  const s=tools[0][0].size,c=tools[0][0].pose,height=tools[0][0].height;
  const F=f=>tools[f][0].press;
  const ref=work=>p=>xform(c,scale(work(p),s));
  const floor=height/s;
  node('按键座',()=>c);
  let i=g.verts.length;
  const z=-.088,h=floor+z;
  slab(g,[0,0,-floor+.019],[.364,.396,.038],.057,navy,3,.006);
  slab(g,[0,0,-floor+.04],[.306,.322,.018],.035,metal,3,.003);
  slab(g,[0,0,z-h*.5],[.221,.241,h-.03],.046,navy,3,.004);
  for(let a of [-1,1]){
   g.box([.109,a*.064,z-h*.5],[.011,.009,h-.098],brass,3,.001);
   g.box([.008,a*.121,z-h*.5],[.039,.004,h-.072],sea,4,.001);
   for(let j=0;j<9;j++)g.box([.038,a*.122,z-.155-.013*j],[.032,.005,.005],ink,3,.001)
  }
  slab(g,[0,0,-.13],[.278,.316,.051],.046,sea,4,.005);
  slab(g,[0,0,-.106],[.289,.33,.009],.048,brass,3,.003);
  slab(g,[0,0,-.082],[.315,.365,.044],.045,ivory,4,.006);
  slab(g,[0,0,-.059],[.297,.345,.005],.042,deep,3,.001);
  // Recess, graduated ring, fasteners, lock collar and a flexible gasket.
  for(const [a,b,h,c,k] of [[.097,-.053,.009,ink,4],[.093,-.047,.009,metal,3],[.089,-.042,.007,navy,4],[.079,-.036,.011,brass,3],[.074,-.029,.009,ink,4],[.068,-.027,.01,deep,3]])ring(g,[0,0,b],a,a,h,c,k,64);
  for(let t=0;t<36;t++){
   let a=t*D*10,r=.0832;
   ring(g,[Math.cos(a)*r,Math.sin(a)*r,-.037],.0013,.0013,.003,t%3?metal:amber,t%3?3:5,9)
  }
  for(let a of [-1,1])for(let b of [-1,1]){
   ring(g,[.122*a,.146*b,-.055],.008,.008,.005,metal,3,16);
   g.box([.122*a,.146*b,-.0522],[.009,.0016,.001],navy,3)
  }
  for(let j=0;j<4;j++){
   const x=.115,y=.082-j*.011;
   g.box([x,y,-.055],[.019,.004,.002],j<3?metal:amber,j<3?4:5)
  }
  for(let j=0;j<7;j++)g.box([.112,.084-j*.018,-.089],[.081,.008,.006],deep,3,.001);
  scaleAll(g,i,s);
  node('2P · 键帽',f=>xform(c,[0,0,-.013*s*F(f)]));
  i=g.verts.length;
  ring(g,[0,0,-.026],.058,.058,.027,ink,4,64);
  ring(g,[0,0,-.0131],.064,.064,.0142,red,4,64,.061,.061);
  ring(g,[0,0,-.006],.061,.061,.0084,0xff6a38,4,64,.055,.055);
  ring(g,[0,0,-.002],.055,.055,.0031,0xfe6b42,4,64);
  glyph(g,'2',[-.017,0],-.0001,.0268,ivory,4);glyph(g,'P',[.016,0],-.0001,.0268,ivory,4);
  scaleAll(g,i,s);
  node('接通指示',f=>xform(c,[0,0,(-.046+.009*F(f))*s]));
  ring(g,[0,0,0],.088*s,.088*s,.0036*s,0xffb057,5,64)
 }
 function scaleAll(g,start,factor){
  for(let k=start;k<g.verts.length;k+=13){
   g.verts[k]*=factor;g.verts[k+1]*=factor;g.verts[k+2]*=factor
  }
 }

 function makePad({node,g},human){
  const tools=human.motion4.tools,k=tools[0][0].size;
  const base=f=>tools[f][0].pose;
  node('掌机 · 机身',base);
  let j=g.verts.length;
  // The back face, visible from a portrait camera.
  const Q=axis(Y,-Math.PI/2);
  slab(g,[0,0,0],[.094,.244,.022],.018,deep,4,.0022,Q);
  slab(g,[.006,0,0],[.095,.243,.012],.018,ivory,4,.0024,Q);
  slab(g,[.0105,0,0],[.086,.122,.006],.01,sea,4,.0013,Q);
  for(let a of [-1,1]){
   slab(g,[.007,a*.112,-.005],[.101,.039,.038],.018,navy,4,.004,Q);
   slab(g,[.015,a*.113,-.008],[.092,.034,.042],.016,a<0?red:sea,4,.004,Q);
   slab(g,[.008,a*.097,.046],[.009,.036,.018],.004,brass,3,.001,Q);
   for(let i=0;i<10;i++)g.box([.0358,a*.113,-.041+i*.006],[.0016,.016,.0011],a<0?0xd43c26:0x114849,4,.0004);
   for(let i=0;i<11;i++)g.box([.013,a*(.015+.0034*i),-.028],[.0026,.00145,.009],ink,3,.0004);
   for(let i=0;i<3;i++)g.ball([.013,a*.055,(i-1)*.034],.00193,metal,3,12,7)
  }
  // Raised twin-tab emblem.
  for(let j=0;j<2;j++){
   slab(g,[.0146,(j-.5)*.014,.004+(j-.5)*.005],[.026,.009,.0029],.004,j?amber:ivory,4,.0007,Q);
   g.ball([.016,(j-.5)*.014,.004+(j-.5)*.005+(j?.006:-.006)],.00233,deep,4,12,7)
  }
  g.box([.016,0,.024],[.0033,.044,.0012],lake,4,.00026);
  // Screen faces the actor. The graphics are geometry and receive reflections.
  slab(g,[-.0116,0,0],[.079,.139,.0033],.009,ink,4,.0007,Q);
  slab(g,[-.013,0,0],[.066,.123,.002],.004,0x102d37,4,.0005,Q);
  for(let i=0;i<14;i++){
   const h=(3.3+2.79*Math.sin(.77*i)+.4*Math.sin(i*.77+1))*.00228;
   g.box([-.014,-.05+.0076*i,-.021+h*.5],[.0007,.004,h],i<5?cyan:lake,5,.0001)
  }
  for(let j=0;j<2;j++){
   const p=[-.0145,-.029+j*.059,.011];
   slab(g,p,[.012,.047,.0007],.003,j?red:sea,5,.00013,Q);
   for(let i=0;i<3;i++)g.box([-.0153,p[1]+(i-1)*.009,.011],[.0007,.005,.0021],ivory,5)
  }
  g.box([-.0142,0,.025],[.0008,.087,.001],cyan,5);
  g.box([-.0145,.045,.025],[.0008,.015,.0033],amber,5);
  for(let a of [-1,1]){
   for(let i=0;i<4;i++){
    const u=i*Math.PI*.5;
    g.ball([-.011,a*.083+.0078*Math.cos(u),-.023+.0078*Math.sin(u)],.00393,[amber,navy,metal,sea][i],4,15,10)
   }
   slab(g,[-.0118,a*.082,.007],[.03,.03,.006],.014,ink,3,.001,Q);
   g.box([.001,a*.079,.048],[.008,.019,.0035],navy,3,.0007);
   g.box([.001,a*.079,.0498],[.0035,.009,.001],a<0?red:cyan,5)
  }
  scaleAll(g,j,k);
  for(let a of [-1,1]){
   node(a<0?'掌机 · 确认键':'掌机 · 摇杆',f=>xform(base(f),scale([-.017+(a<0?tools[f][0].tap*.0023:0),a*.082,.007],k)));
   j=g.verts.length;
   slab(g,O,[.022,.022,.008],.0108,navy,3,.001,Q);
   slab(g,[-.0034,0,0],[.018,.018,.003],.0088,a<0?red:lake,4,.0005,Q);
   scaleAll(g,j,k)
  }
 }
 function physics(spec,list){
  for(const a of list){
   if(a.partner||a.person.performance?.mode!=='rail')continue;
   const c=P.context(a.body.rig,a.person,30),cfg=c.spec;
   const at=(cfg.start||0)/30+(cfg.breakAt??1.64)/(cfg.rate||1);
   const q=P.railState(c,0),seam=q.x0+q.at*q.speed;
   const rotateV=v=>rotate(c.y,v);
   const id='rail4.'+a.person.id;
   const solid={shape:'box',decorated:true,friction:.69,restitution:.086,rotation:c.y,round:.003,material:'resin'};
   spec.statics.push({...solid,id:id+'.ramp',size:[6.46,.49,.088],position:c.local([seam-.611-3.23,0,q.z-.044])});
   spec.props.push({...solid,id,mass:16.8,size:[1.212,.49,.088],position:c.local([seam,0,q.z-.044]),activate:at,
    velocity:rotateV([.061,.52,-1.41]),omega:rotateV([.45,.72,-.668]),linearDamping:.039,angularDamping:.365});
   for(let j=0;j<12;j++){
    const dir=j%2?1:-1;
    spec.props.push({...solid,id:id+'.tab'+j,mass:.029,size:[.043,.026,.022],activate:at+.01*(j%3),
     position:c.local([seam-.568+(j%6)*.201,dir*.262,q.z-.037]),restitution:.276,
     velocity:rotateV([.329*Math.sin(j*4.66),dir*(.637+.111*(j%5)),.214+.184*(j%5)]),
     omega:rotateV([11*Math.cos(j*2.44),13*dir,4.252+j]),angularDamping:.714})
   }
  }
 }
 function makeRail({g,node,stage},human){
  const c=human.motion4.context,{local,y,u}=c;
  const q=P.railState(c,0),seam=q.x0+q.at*q.speed;
  const rail='rail4.'+u.id;
  const path=id=>{
   const item=stage.data.scene.props.find(o=>o.id===id);
   if(!item)throw Error('导轨缺少刚体 '+id);
   return f=>Dynamics.sample(item.keys,f/30,[...item.position,...item.rotation])
  };
  const middle=path(rail);
  function frame(name,x,z,l,dynamic=false){
   const rest=local([x,0,z]);
   const fn=f=>dynamic?xform(middle(f),[0,0,.044]):pose(rest,y);
   node(name,fn);
   slab(g,[0,0,-.047],[l,.49,.082],.028,navy,4,.007);
   for(let a of [-1,1]){
    slab(g,[0,a*.122,-.014],[l-.003,.173,.028],.018,metal,3,.003);
    g.box([0,a*.122,-.004],[l-.045,.11,.008],deep,3,.0021);
    g.box([0,a*.237,-.018],[l-.012,.012,.019],dynamic?amber:lake,5,.0014);
    g.box([0,a*.247,-.051],[l-.04,.009,.032],sea,4,.0011);
    for(let i=0;i<6;i++){
     const x=(i-2.5)*l/6;
     g.box([x,a*.208,-.009],[.025,.041,.005],brass,3,.0008)
    }
   }
   g.box([0,0,-.015],[l-.023,.018,.009],dynamic?amber:tealLight,5,.001)
  }
  const tealLight=0x38adba;
  const edge=seam-.611,low=seam+q.speed*q.flight-.369;
  for(let i=0;i<6;i++){
   const x=edge-(i+.5)*1.08;
   frame('高位导轨 '+(i+1),x,q.z,1.076);
   g.box([0,0,-q.z*.53],[.195,.342,q.z*.934],sea,4,.018);
   g.box([0,0,-q.z+.031],[.498,.512,.062],deep,3,.011);
   for(let a of [-1,1]){
    g.box([0,a*.172,-q.z*.584],[.117,.012,.226],brass,3,.003);
    for(let j=0;j<5;j++)g.box([0,a*.18,-q.z*.584+(j-2)*.028],[.067,.008,.013],ink,3,.002)
   }
  }
  frame('可脱落中段',seam,q.z,1.213,true);
  for(let i=0;i<6;i++)frame('低位导轨 '+(i+1),low+(i+.5)*1.08,.004,1.075);
  for(let j=0;j<12;j++){
   node('卡扣 '+(j+1),path(rail+'.tab'+j));
   g.box([0,0,0],[.043,.026,.022],j%3?brass:ink,3,.004)
  }
 }

 // Optional witness geometry for planar hand constraints. Its local z=0
 // is the physical plane. No animated keys move the hand or the support.
 function contactPlate({g,node},a,s,tr){
  const {point,normal}=tr.surface;
  const actor=(tr.space||'actor')==='actor',yaw=axis(Z,(a.person.yaw||0)*D);
  const n=R.unit(actor?rotate(yaw,normal):normal),anchor=actor?vec(a.person.position,rotate(yaw,point)):point;
  const height=anchor[2]-a.person.position[2];
  const basis=R.match(Z,n,Y,Math.abs(n[2])<.98?Z:Y);
  const fixed=pose(anchor,basis);
  node('接触面 '+s,()=>fixed);
  if(Math.abs(n[2])<.001&&height>.38){
   slab(g,[0,-height+.024,-.174],[.48,.048,.442],.012,deep,3,.003);
   slab(g,[0,-height*.5,-.166],[.158,height,.12],.016,navy,3,.003);
   for(let k of [-1,1])slab(g,[.074*k,-height*.5,-.152],[.017,height-.16,.035],.004,brass,3,.002)
  }
  slab(g,[0,0,-.093],[.397,.538,.087],.038,navy,3,.004);
  slab(g,[0,0,-.047],[.383,.524,.012],.034,brass,3,.002);
  slab(g,[0,0,-.021],[.37,.51,.042],.033,sea,4,.008);
  for(const k of [-1,1])for(const j of [-1,1])ring(g,[.173*k,.235*j,-.044],.008,.008,.013,ivory,3,12)
 }
 function attach(stage){
  const g=new Geometry(),moves=[],w=stage.world;
  function node(label,get){
   const id=g.object(get(0));moves.push({id,label,get});return id
  }
  const builder={g,node,stage};
  Workshop4.make(builder,stage);
  if(stage.doc.parkedPad&&stage.doc.environment&&stage.doc.studioSet==='workshop'){
   const pad={size:.844,tap:0,pose:pose([1.902,2.294,.933],euler(1.325,Math.PI*.5))};
   makePad(builder,{motion4:{tools:Array(stage.doc.frames).fill([pad])}})
  }
  for(const a of stage.actors){
   if(!a.motion4)continue;
   const kind=a.person.performance.mode;
   for(const [s,tr]of Object.entries(a.person.performance.targets||{})){
    if(tr.surface?.plate)contactPlate(builder,a,s,tr)
   }
   if(kind==='button')makeButton(builder,a);
   if(kind==='console')makePad(builder,a);
   if(kind==='rail')makeRail(builder,a)
  }
  stage.performanceSet=null;
  if(!g.ids.length)return;
  const mesh=new Rigid(w.g,g);w.meshes.push(mesh);
  stage.performanceSet={geo:g,mesh,moves}
 }
 function at(m,f){
  const i=Math.floor(f);
  return f-i<1e-7?m.get(i):tween(m.get(i),m.get(i+1),f-i)
 }
 function seek(stage,f){
  const set=stage.performanceSet;
  if(!set)return;
  const overrides=Object.create(null);
  for(const m of set.moves)overrides[m.id]=at(m,f);
  if(set.mesh.seek(f/30,overrides))stage.world.invalid=true
 }
 return {attach,seek,at,slab,physics}
})(Rig4,Perform4);

