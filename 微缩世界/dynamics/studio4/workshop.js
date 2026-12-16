'use strict';
// Reusable studio set. The floor, two facade walls, practical lamps and clock
// are indexed geometry. All use the same coordinates in the ray and GL paths.
const Workshop4=((R)=>{
 const {O,I,X,Y,Z,D,axis,euler,rotate,sub,vec,mix,scale,len,mul}=R;
 const green=0x245451,deep=0x112e34,marine=0x183942,steel=0x597579,
       ink=0x12252c,nickel=0x8c9a95,brass=0xb9854b,wood=0x9a5733,red=0xcc552d,
       mint=0x83b5a5,milk=0xd6c399,warm=0xffc373,white=0xffe5b7,cool=0xafdae1;
 const sideways=axis(X,Math.PI/2),face=axis(Y,-Math.PI/2);
 const {ring}=Props3;
 const pose=(p,q=I)=>[...p,...q];
 const plus=(x,y,z,u=0)=>[x+u,y,z];
 function make({g,node},stage){
  if(stage.doc.environment&&stage.doc.scenery==='studio'&&stage.doc.studioSet==='track')return TrackSet4.make(g);
  if(stage.doc.environment&&stage.doc.scenery==='studio'&&stage.doc.studioSet==='pavilion')return Pavilion4.make({g,node},stage);
  if(!stage.doc.environment||stage.doc.scenery!=='studio'||stage.doc.studioSet!=='workshop')return;
  const box=(p,d,c,k=4,b=.004)=>g.box(p,d,c,k,b);
  const slab=(p,d,r,c,k=4,b=.004,q=I)=>Props4.slab(g,p,d,r,c,k,b,q);
  const orb=(p,r,c,k=3)=>g.ball(p,r,c,k,14,9);
  const yaw=t=>axis(Z,t*D);
  const at=(p,q=I)=>g.object([...p,...q]);
  const ray=(a,b,w,c,k=4)=>{
   const top=g.verts.length;
   box(O,[w,w,len(sub(b,a))],c,k,w*.22);
   const mid=mix(a,b,.5),rot=R.swing(Z,sub(b,a));
   for(let j=top;j<g.verts.length;j+=13){
    let v=vec(mid,rotate(rot,g.verts.slice(j,j+3))),n=rotate(rot,g.verts.slice(j+3,j+6));
    for(let i=0;i<3;i++){g.verts[j+i]=v[i];g.verts[j+3+i]=n[i]}
   }
  };
  // A row of service bays. Window reveals, the deep steel sill, conduit
  // supports, and a clerestory broken up into panes provide parallax.
  function bay(width,height,seed){
   const w=width*.5,z1=1.018,z2=height-.42,h=z2-z1;
   box([0,.185,.49],[width,.305,.98],green,6,.008);
   for(let q of [[.057,.112,ink],[.179,.022,brass],[.898,.027,mint],[.94,.089,marine],[.998,.018,milk]]){
    box([0,-.012,q[0]],[width,.119,q[1]],q[2],3,.004)
   }
   for(let i=0;i<5;i++){
    const x=(i-2)*width*.197;
    box([x,.013,.529],[width*.179,.057,.603],i===2?0x214b4b:0x1a4244,6);
    for(let side of [-1,1])orb([x+side*width*.067,-.02,.766],.013,brass)
   }
   const light=seed%3!==1;
   box([0,.674,z1+h*.5],[width,.08,h+.08],light?0xb0c9c7:0x5d8488,0);
   for(let j=0;j<3;j++){
    const z=z1+h*(j+.5)/3;
    for(let i=0;i<5;i++){
     const x=(i-2)*width/5;
     const tone=[0x325967,0x66949b,0x8fa6a2,0x5f8c8d,0x366572];
     const sun=(j===2&&seed%2===0)||(j===1&&(seed+i)%4===0);
     box([x,.551,z],[width/5-.019,.048,h/3-.024],sun?(light?0xffc67c:0xc0cfc2):tone[(i+2*seed+j)%5],sun?5:4,.006)
    }
   }
   // Silhouettes beyond frosted lights.
   for(let i=0;i<12;i++){
    const x=(i-5.5)*width/12,H=.227+.25*(1+Math.cos(i*7.129+seed*.94));
    box([x,.417,z1+H*.5],[width/12-.008,.112,H],i%3?0x2a4c50:0x3b5859,0,0);
    if(i%3===0)for(let j=0;j<3;j++)box([x,.357,z1+.063+j*.097],[.067,.014,.024],j===2?warm:steel,j===2?5:3,0)
   }
   for(let a of [-1,1]){
    box([a*w,.009,height*.5],[.172,.347,height],deep,3,.012);
    box([a*w,-.162,height*.5],[.127,.096,height],steel,3,.007);
    box([a*w,-.207,height*.5],[.026,.013,height],brass,3,.002);
    for(const z of [.326,.814,2.608,height-.286])box([a*w,-.218,z],[.139,.041,.068],marine,3,.006)
   }
   for(let i=0;i<6;i++){
    const x=(i-2.5)*width/5;
    box([x,.093,z1+h*.5],[.036,.178,h],navyTint(seed),3,.004)
   }
   for(let j=0;j<4;j++)box([0,.052,z1+h*j/3],[width,.136,j===1?.062:.049],deep,3,.005);
   box([0,.003,height-.172],[width,.31,.384],deep,4,.007);
   box([0,-.182,z1],[width,.479,.083],wood,7,.011);
   box([0,-.202,z1-.054],[width,.382,.035],brass,3,.005);
   for(const z of [height-.033,height-.343])box([0,-.194,z],[width,.108,.052],metalTint(seed),3);
   for(let i=-1;i<2;i++){
    box([i*width*.244,-.17,height-.183],[width*.226,.038,.082],ink,3);
    box([i*width*.244,-.201,height-.183],[width*.192,.036,.033],i===0&&seed%3===0?warm:green,i===0&&seed%3===0?5:4)
   }
   if(seed%2===0)ray([-w+.104,.235,z1+.027],[w-.104,.235,z2-.041],.049,green,3)
  }
  const navyTint=i=>i%2?marine:deep,metalTint=i=>i%2?steel:nickel;
  function station(){
   // Embossed bay number on a slightly recessed enamel service door.
   box([0,.16,1.967],[2.878,.36,3.934],0x173d43,6,.007);
   slab([0,-.041,1.483],[2.265,2.836,.071],.134,deep,3,.011,sideways);
   slab([0,-.083,1.496],[2.184,2.716,.054],.103,steel,3,.009,sideways);
   slab([0,-.119,1.496],[2.103,2.622,.04],.089,green,4,.003,sideways);
   for(const a of [-1,1]){
    for(let i=0;i<13;i++)orb([a*1.081,-.114,.267+i*.204],.015,brass);
    for(let i=0;i<5;i++)box([a*.745,-.154,.372+i*.058],[.298,.037,.021],ink,3);
    box([a*1.159,-.192,2.716],[.085,.149,.49],ink,3);
    box([a*1.159,-.271,2.716],[.061,.04,.369],warm,5);
    box([a*1.24,-.062,1.904],[.064,.085,3.612],brass,3,.009);
    for(const z of [.223,1.427,3.155])box([a*1.24,-.119,z],[.159,.053,.102],marine,3)
   }
   const first=g.verts.length,z=1.817;
   for(const [x,h,w,d]of [[-.362,.342,.286,.088],[-.362,-.342,.286,.088],[-.543,0,.099,.614],[-.179,0,.099,.614],[.418,0,.099,.775],[.332,-.069,.48,.093]]){
    box([x,-.161,z+h],[w,.051,d],milk,4,.006)
   }
   ray([.107,-.161,z-.058],[.329,-.161,z+.358],.087,milk);
   for(let i=first;i<g.verts.length;i+=13){g.verts[i]=g.verts[i]*.769-.228;g.verts[i+2]=z+(g.verts[i+2]-z)*.769}
   for(let i=0;i<13;i++)box([-.563+i*.095,-.153,1.114],[.059,.027,.053],i<5?red:ink,4);
   box([0,-.169,2.396],[1.672,.056,.031],brass,3);
   box([0,-.179,3.15],[1.784,.349,.163],deep,3,.013);
   box([0,-.308,3.084],[1.592,.1,.056],white,5,.004)
  }

  function cabinet(x,y,w,orange,rot){
   at([x,y,0],yaw(rot));
   const tone=orange?0xb1492f:0x21414b;
   box([0,0,.458],[w,.625,.836],tone,4,.023);
   box([0,-.327,.465],[w-.086,.045,.71],ink,3,.007);
   for(let i=0;i<5;i++){
    const h=.191+.141*i;
    box([0,-.342,h],[w-.111,.064,.129],tone,4,.013);
    box([0,-.378,h+.028],[w-.176,.017,.023],metalTint(i),3,.001);
    box([-.285*w,-.38,h-.022],[.124,.016,.037],milk,6,.001);
    box([.319*w,-.388,h-.016],[.033,.012,.029],amberTint(i),4)
   }
   box([0,0,.868],[w+.04,.683,.067],wood,7,.011);
   for(let i=0;i<4;i++){
    const h=.154+.04*(i%2);
    ring(g,[-w*.37+i*.113,0,.906+h*.5],.049,.049,h,[green,ink,red,brass][i],3,22);
    ring(g,[-w*.37+i*.113,0,.91+h],.048,.048,.021,nickel,3,22)
   }
   box([w*.278,0,.961],[.289,.257,.12],deep,3,.012);
   box([w*.278,0,1.032],[.29,.261,.046],0xe99b3f,4,.009);
   box([w*.278,-.13,.971],[.125,.01,.024],milk,4)
  }
  const amberTint=i=>i%2?red:brass;
  const wide=2.88,z=4.32;
  for(let j=-1;j<=3;j++){
   at([j*wide+.644,3.46,0]);
   if(j===-1)station();else bay(wide,z,2+j)
  }
  for(let j=-2;j<=1;j++){
   at([-3.62,j*wide-.758,0],yaw(90));
   bay(wide,z,4+j)
  }
  // Return wall far beyond the right-hand work bench. It stays
  // outside oblique camera tracks but closes the set in reverse angles.
  if(stage.doc.bayLight)for(let j=-1;j<=1;j++){
   at([5.24,j*wide-.798,0],yaw(-90));bay(wide,z,8+j)
  }
  for(let j=-1;j<=3;j++){
   at([j*wide+.644,3.23,0]);
   for(const h of [3.774,3.923]){
    ray([-wide*.5,0,h],[wide*.5,0,h],.074,h>3.8?steel:red,3);
    for(let i=-1;i<=1;i++)box([i*.99,-.016,h],[.071,.143,.147],ink,3)
   }
  }
  cabinet(1.926,2.469,1.692,false,0);cabinet(-2.806,-1.486,1.533,true,90);
  // Foreground-safe floor stencil. Keep the actual contact surface at Z=0.
  at(O);
  for(const y of [-1.2,1.23]){
   box([1.321,y,.001],[8.309,.028,.0013],0xac9152,6,0);
   box([1.321,y+.061,.001],[8.309,.008,.0013],steel,6,0);
   for(let i=-9;i<=19;i++)box([i*.283,y+.051,.001],[i%4?.026:.054,.046,.0015],i%4?steel:milk,6,0)
  }
  for(let x=-3;x<=6;x++){
   box([x,2.934,4.06],[.073,.661,.126],ink,3);
   box([x,2.431,3.786],[.012,.012,.518],steel,3);
   ring(g,[x,2.431,3.509],.193,.193,.139,deep,3,22,.068,.068);
   ring(g,[x,2.431,3.443],.163,.163,.021,warm,5,22)
  }
  at([.089,3.061,2.317],sideways);
  for(const [i,d,h,c,k] of [[.011,.401,.126,ink,3],[.074,.389,.029,brass,3],[.086,.358,.023,0xe0d2ac,6]]){
   ring(g,[0,0,i],d,d,h,c,k,64)
  }
  for(let i=0;i<60;i++){
   const angle=Math.PI*i/30,t=i%5?.011:.032;
   const p=[.307*Math.cos(angle),.307*Math.sin(angle),.101];
   ray(p,vec(p,[Math.cos(angle),Math.sin(angle),0],-t),i%5?.005:.014,ink,4)
  }
  for(const [label,d,t0,speed,color,h]of [['时',.152,-1.924,.000145,ink,.021],['分',.227,.836,.001746,marine,.014],['秒',.287,-2.428,.10472,red,.006]]){
   node('工坊钟 · '+label,f=>pose([.089,3.061,2.317],mul(sideways,axis(Z,t0-speed*(f/30+(stage.doc.clockOffset??0))))));
   box([0,d*.39,.114+h*.5],[h,d*1.2,h],color,4,.001)
  }
  at([.089,2.925,2.317]);orb(O,.024,brass);
  at(O)
 }
 const light=(position,color,power,range,radius)=>({position,color,power,range,radius});
 function lights(stage,f){
  const d=stage.doc;
  if(d.environment&&d.scenery==='studio'&&d.studioSet==='pavilion')return Pavilion4.lights(stage,f);
  if(!d.environment||d.scenery!=='studio'||d.studioSet!=='workshop')return [];
  const items=[light([-.83,1.38,2.636],0xffbc81,1.9,4,.525),
   light([1.81,-1.45,2.198],0xa2dfed,1.46,4.5,.473),light([-2.74,1.02,2.27],0xffb555,2.86,3,.36)];
  const power=d.bayLight??0;
  if(power>0){
   // Soft cross light in the empty side of the workshop plus a pool of
   // light from the high windows. All emitter sizes remain in metres.
   items[0].power+=5.6*power;
   items[1].power+=2.4*power;
   items.push(light([-.61,-1.292,2.276],0xffe2b6,3.16*power,3.4,.684),
       light([1.412,1.138,2.53],0xffaf58,4.99*power,3.62,.347))
  }
  for(let a of stage.actors){
   const prop=a.motion4?.tools[Math.floor(f)]?.[0];
   if(!prop)continue;
   const p=prop.pose.slice(0,3);
   if(prop.type==='pad')items.push(light(vec(p,[-.055,0,.062]),0x7be4ef,.031,.58,.076));
   if(prop.type==='button'&&prop.press>.015)items.push(light(vec(p,Z,.068),0xff7136,.049*prop.press,.52,.068))
  }
  return items
 }
 return {make,lights}
})(Rig4);

