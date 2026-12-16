'use strict';
// Lingnan practice hall. The screen, terrace, recessed floor lines,
// layered ridges and all the debris are real geometry in the same stage.
const Pavilion4=((R)=>{
 const {O,I,X,Y,Z,D,axis,mul,rotate,euler,len,sub,scale,vec,mix,clamp,unit,step,weight}=R;
 const {PI,sin,cos,abs,sqrt,max,min}=Math,tau=PI*2;
 const {ring,ellipsoid}=Props3;
 const wood=0x502820,ink=0x241e20,cool=0x18383c,dark=0x14191b,oxide=0x883924,red=0xb83821,
       copper=0x986034,gold=0xc58d49,bronze=0x765331,linen=0xe4bc7d,glow=0xffa853,night=0x193740,clay=0x625247;
 const rgb=k=>[(k>>16)/255,((k>>8)&255)/255,(k&255)/255];
 const tint=(a,b,t)=>mix(rgb(a),rgb(b),t);
 const yaw=t=>axis(Z,t*D),pose=(p,q=I)=>[...p,...q],upright=axis(X,PI/2);
 function make({g,node},stage){
  let seed=79139;
  const rand=()=>{seed=Math.imul(1664525,seed)+1013904223|0;return (seed>>>0)/4294967296};
  const at=(p,q=I)=>g.object(pose(p,q)),box=(p,d,c,k=4,b=0)=>g.box(p,d,c,k,b);
  const poly=(a,c,k=4)=>g.face(a,c,k);
  const post=(p,r,h,c,k=4,n=18)=>ring(g,p,r,r,h,c,k,n);
  const ray=(a,b,w,c,k=4)=>{
   const start=g.verts.length;
   box(O,[w,w,len(sub(b,a))],c,k);
   const p=mix(a,b,.5),q=R.swing(Z,sub(b,a));
   for(let j=start;j<g.verts.length;j+=13){
    const v=vec(p,rotate(q,g.verts.slice(j,j+3))),n=rotate(q,g.verts.slice(j+3,j+6));
    for(let i=0;i<3;i++){g.verts[j+i]=v[i];g.verts[j+3+i]=n[i]}
   }
  };
  function arc(p,r,z,depth,c,k=3,n=80,lo=0,hi=tau){
   let o=g.verts.length/13;
   for(let j=0;j<=n;j++){
    const a=lo+(hi-lo)*j/n,cs=cos(a),sn=sin(a);
    for(let v of [r-depth,r])g.vertex([p[0]+cs*v,p[1]+sn*v,p[2]+z],Z,c,k,[v*a,v]);
    if(j>0){const h=o+j*2;g.ids.push(h-2,h-1,h,h,h-1,h+1)}
   }
  }
  // The physical contact plane is Z=0. No camera-attached floor grid.
  at(O);
  let stripe=2.52;
  const rule=stage.doc.linePlan;
  if(rule){
   const p=Score4.plan(rule),q=p.seq.at(-1);
   if(q.kind==='settle'){
    const z=q.who?1:-1;
    stripe=clamp(p.origin+(q.b.x+z*q.b.g*.5-z*.298)*cos(p.angle*D),-6,6)
   }
  }
  for(let j=-26;j<20;j++){
   const y=j*.243;
   let x=-9.5-rand()*2,parity=0;
   while(x<9){
    const w=1.89+Math.floor(rand()*4)*.553;
    const t=.27+.43*rand()+.07*sin(j*2.211);
    const grain=tint(0x2d2020,0x825033,t);
    box([x+.5*w,y,-.013],[w-.0021,.2408,.029],grain,4,.00127);
    for(let q=0;q<3;q++){
     const yy=y+(rand()-.5)*.214,mid=x+(.21+rand()*.58)*w,dx=(.12+rand()*.32)*w;
     const dy=.0008+.0021*rand();
     poly([[mid-dx*.51,yy,.00162],[mid,yy-dy,.00162],[mid+dx*.49,yy+.0022,.00162],[mid,yy+dy,.00162]],tint(0x3b211b,0x915638,rand()*.42),7)
    }
    if(abs(y)<2.43)for(let k of [-1,1])post([x+.033,y+k*.077,.00163],.005,.00026,bronze,3,8);
    x+=w;parity++
   }
  }
  at([.03,.185,0]);
  for(const [r,b,c]of [[1.91,.018,gold],[1.86,.007,bronze],[1.826,.006,gold],[.74,.009,copper],[.685,.022,bronze],[.28,.007,copper]])arc(O,r,.00241,b,c,3,140);
  for(let i=0;i<32;i++){
   const q=i*tau/32;
   arc(O,1.894,.00298,.026,i%4?bronze:linen,3,3,q-.013,q+.013);
   if(i%4===0){
    for(let j=0;j<3;j++){
     const r=1.618+j*.063,a=.058;
     if((i/4>>j)&1)arc(O,r,.00213,.025,copper,3,7,q-a,q+a);
     else for(let k of [-1,1])arc(O,r,.00213,.025,copper,3,4,q+(k<0?-a:.009),q+(k<0?-.009:a))
    }
   }
  }
  at(O);
  for(const x of [stripe,stripe>0?-2.74:2.74]){
   const main=x===stripe;
   for(const [dx,w,col]of [[0,.071,main?0xc04d27:0xa4865e],[-.059,.008,linen],[.059,.008,linen]]){
    box([x+dx,.18,.00255],[w,7.66,.0015],col,main?6:4)
   }
   for(let j=-6;j<7;j++)box([x+(main?.104:-.104),j*.45,.00256],[.056,.021,.0013],gold,3)
  }
  // Beyond the opening: a warm horizon, the sun and rows of blue hills.
  at(O);
  const sky=(z,t)=>[0xffd697,0xffce8d,0xecad73,0x9cb4ae,0x749aab][t];
  const ys=20,zs=[-.5,.7,2.2,3.5,6.3,10];
  for(let j=0;j<5;j++){
   const v=g.verts.length/13;
   for(let i=0;i<2;i++)for(let h of [0,1]){
    g.vertex([h?34:-34,ys,zs[j+i]],[0,-1,0],sky(0,min(j+i,4)),5)
   }
   g.ids.push(v,v+1,v+2,v+1,v+3,v+2)
  }
  at([-1.735,18,3.653],upright);
  ring(g,O,.682,.682,.033,0xffdb8e,10,84);
  at(O);
  for(let l=0;l<6;l++){
   const y=16.2-l*1.65,near=1-l/5;
   const c1=[0xad856b,0x907669,0x5a7273,0x455e63,0x234246,0x1b383b][l];
   const k=5;
   for(let j=-112;j<=112;j++){
    const x=j*.17;
    const ridge=(u)=>.379+near*.846+(.221+near*.38)*cos(u*1.17+l*1.677)+max(0,cos(l*9.13+u*.87))**2*(.576+near*.954)
       +.181*sin(u*3.46+l*.719)+.073*cos(8.27*u-l)+.054*sin(u*15+l)+.042*sin(u*27.2-l);
    const v=g.verts.length/13;
    for(const u of [x,x+.17008]){
     const top=ridge(u);
     g.vertex([u,y,-.23],[0,-1,0],tint(c1,0xe6c795,.21+near*.22),k);
     g.vertex([u,y,top],[0,-1,0],c1,k)
    }
    g.ids.push(v,v+2,v+1,v+1,v+2,v+3)
   }
  }
  // Narrow silhouettes of roofs on the other bank.
  function rooftop(x,y,z,w,c,top=false){
   // Layered tiles taper toward a raised ridge. Eaves overlap the
   // columns, with a lit gallery in the gap below each cornice.
   const eave=(a,d)=>[x+a*w*.5,y,z+w*(.067+.030*a*a+.055*a**8+d)];
   const body=scale(rgb(c),.736);
   box([x,y+.054,z*.5+w*.038],[w*.54,.134,z+w*.075],body,5);
   for(let a of [-1,1]){
    box([x+a*w*.283,y-.022,z*.58],[.027,.029,z*.88+.11],c,5);
    for(let i=0;i<5;i++){
     const u=x+a*(.082+i*.042)*w;
     box([u,y-.02,z-.033],[w*.024,.036,w*.056],tint(0xcf8656,0x664c47,i*.195),5)
    }
    box([x+a*w*.205,y-.027,z+w*.041],[w*.27,.089,.024],0x443530,5)
   }
   for(let i=0;i<34;i++){
    const a=i/17-1,b=(i+1)/17-1;
    const r=max(abs(a),abs(b)),roof=(k)=>[x+k*w*.255,y+.092,z+w*(.202+.014*k*k)];
    poly([eave(a,-.019),eave(b,-.019),eave(b,0),eave(a,0)],0x283236,5);
    poly([eave(a,0),eave(b,0),roof(b),roof(a)],tint(c,0x405557,.23*(i%2)),5);
    if(i%2===0)ray(eave(a,.001),roof(a),.012,c,5)
   }
   box([x,y+.021,z+w*.212],[w*.575,.055,.029],c,5);
   for(let sign of [-1,1]){
    ray([x+sign*w*.236,y,z+w*.201],[x+sign*w*.31,y,z+w*.244],.034,c,5);
    ray(eave(sign,-.009),vec(eave(sign,0),[sign*.064,0,.061]),.028,c,5)
   }
   if(top)post([x,y,z+.349*w],.013,.327*w,c,5,8)
  }
  rooftop(2.96,8.075,.669,2.29,0x364f52);
  rooftop(-3.872,7.91,.696,2.867,0x31454a);
  for(let j=0;j<4;j++)rooftop(-2.582,9.13,.676+j*.308,1.856-.224*j,0x41585b,j===3);
  // Geometric bamboo on both sides of the opening.
  function bamboo(x,y,h,d,shade){
   const pt=t=>[x+d*t*t+.05*sin(t*6),y+t*.036,h*t];
   for(let j=0;j<8;j++){
    const t=j/8,end=(j+1)/8;
    ray(pt(t),pt(end),.036-.022*t,shade);
    if(j>1){
     const side=(j%2?1:-1),a=pt(t),b=vec(a,[side*(.273+rand()*.542),-.102,rand()*.23+.184]);
     ray(a,b,.009,shade);
     for(let k=0;k<13;k++){
      const stem=mix(a,b,.186+.86*rand()),s=rand()>.38?1:-1;
      const tip=vec(stem,[side*s*(.07+.24*rand()),-.13*rand(),.15-rand()*.47]);
      const p=mix(stem,tip,.46);p[2]+=.032;
      const b0=vec(p,[.013,.024,.011]),b1=vec(p,[-.013,-.017,-.011]);
      poly([stem,b1,tip,b0],shade,6);poly([b0,tip,b1,stem],shade,6)
     }
    }
   }
  }
  for(let side of [-1,1])for(let j=0;j<8;j++)bamboo(side*(1.79+rand()*2.4),5.54+rand(),2.28+rand()*2.61,-side*(.217+rand()*.7),j%2?0x183f36:0x284840);

  // The large circular opening is a real cutout in a panelled wall.
  const cx=.12,cz=1.997,portal=3.48,rr=1.882;
  at([cx,portal,cz],upright);
  for(let j=0;j<128;j++){
   const a=tau*j/128,b=tau*(j+1)/128;
   const inside=t=>[cos(t)*rr,sin(t)*rr,0];
   const outside=t=>scale([cos(t),sin(t),0],2.14/max(abs(cos(t)),abs(sin(t))));
   poly([inside(a),outside(a),outside(b),inside(b)],cool,6);
   poly([[...inside(a).slice(0,2),-.32],inside(a),inside(b),[...inside(b).slice(0,2),-.32]],wood,7)
  }
  for(let [r,z,dr,c,k]of [[1.902,.009,.083,wood,7],[1.832,.014,.014,gold,3],[1.946,.019,.055,ink,4],[1.94,.021,.012,gold,3],[1.984,.012,.012,bronze,3],[2.099,.016,.066,oxide,7],[2.114,.019,.019,bronze,3]])arc(O,r,z,dr,c,k,128);
  for(let j=0;j<48;j++)arc(O,2.036,.019,.021,j%3?bronze:gold,3,4,tau*j/48-.015,tau*j/48+.015);
  at(O);
  for(let i=-5;i<=5;i++){
   const x=cx+i*1.053,mid=abs(i)<=2;
   if(!mid){
    box([x,portal+.452,2.04],[1.095,.16,4.08],cool,6);
    for(let j=0;j<6;j++){
     const col=[0x99724e,0xd5985b,0xd99254,0xe9b373,0x8f8971,0x4d7173][j];
     box([x,portal+.361,1.232+j*.387],[1.042,.08,.388],col,5)
    }
    for(let j=-3;j<=3;j++)box([x+j*.148,portal+.14,2.25],[.022,.09,2.55],wood,7);
    for(const z of [1.049,1.126,1.39,1.468,2.34,2.418,3.127,3.215,3.451])
     box([x,portal+.086,z],[1.057,.07,.025],ink,4);
    for(let j of [-1,1]){
     box([x+j*.501,portal,1.957],[.101,.28,3.921],wood,7,.004);
     box([x+j*.229,portal+.04,1.949],[.052,.056,.994],wood,4)
    }
    for(let j=0;j<3;j++)box([x,portal,.292+j*.294],[1.021,.232,.285],j%2?cool:0x203639,7,.008);
    box([x,portal-.06,1.041],[1.091,.347,.11],wood,7,.007)
   }
  }
  // Rails, wall plates, heavy red cedar posts, bronze foot rings.
  for(let j=-5;j<=5;j++){
   const x=cx+j*.73;
   box([x,4.38,.332],[.052,.085,.664],wood,7,.002);
   for(let h of [.058,.542])box([x,4.32,h],[.087,.108,.077],gold,3);
   if(j<5)for(let t0 of [.199,.339])box([x+.368,4.38,t0],[.704,.04,.027],wood,4)
  }
  for(let z of [.091,.49,.636])box([cx,4.38,z],[12.41,.092,z<.5?.082:.116],wood,7,.007);
  box([0,3.359,3.72],[18,.65,.323],wood,7,.011);
  box([0,3.03,3.614],[18,.067,.036],gold,3,.003);
  function pillar(x,y,r){
   at([x,y,0]);
   post([0,0,2.036],r,4.072,0x702721,4,32);
   for(let [z,k,h,col]of [[.063,1.43,.124,ink],[.152,1.386,.063,clay],[.211,1.28,.056,copper],[.298,1.18,.142,dark],[.401,1.095,.041,copper],[.478,1.03,.023,gold],[3.012,1.09,.024,gold],[3.238,1.17,.118,dark],[3.504,1.44,.32,wood]])
    post([0,0,z],r*k,h,col,col===ink?4:3,28);
   for(let k of [-1,1]){
    ray([0,0,2.77],[k*.78,0,3.622],.132,wood,7);
    ray([0,-.076,2.805],[k*.68,-.076,3.551],.025,gold,3)
   }
  }
  for(let s of [-1,1]){
   for(let x of [2.212,4.239,6.347,8.45])pillar(cx+s*x,3.223,.166);
   for(let y of [-3.3,-.45,1.85]){
    pillar(s*6.86,y,.181);at([s*7.21,y,0],yaw(-s*90));
    box([0,0,2.11],[3.716,.12,4.22],0x1a3336,6);
    for(let j=-4;j<=4;j++){
     box([j*.28,-.082,2.19],[.254,.144,2.27],0x86543c,5);
     box([j*.28,-.175,2.19],[.023,.075,2.337],wood,7)
    }
    for(let z of [1.12,1.348,1.44,1.887,2.445,2.89,3.271])box([0,-.155,z],[3.17,.115,.057],wood,7)
   }
  }
  // Four warm hanging silk lanterns. The pendant and tassel swing as a unit.
  function lantern(x,y,z,w,key){
   at([x,y,z]);post([0,0,.682],.009,1.356,bronze,3,8);
   const theta=f=>sin(.061*f+.62*key)*.044+.009*cos(.129*f-key);
   node('绢灯',f=>pose([x,y,z],euler(.16*key,theta(f),theta(f*.631))));
   const center=[0,0,-.41];
   ellipsoid(g,center,[w,w,.335],key%2?0xff872b:0xffb354,5,18,32);
   for(let j=0;j<16;j++)for(let k=-3;k<3;k++){
    const ta=j*PI/8,p=t=>vec(center,[cos(ta)*cos(t*.39)*(w+.002),sin(ta)*cos(t*.39)*(w+.002),.336*sin(t*.39)]);
    ray(p(k),p(k+1),.008,0xda5b24)
   }
   for(const s of [-1,1]){
    post([0,0,-.41+s*.303],w*.489,.074,wood,4,18);
    for(let t of [.267,.294,.328])post([0,0,-.41+s*t],w*(t===.267?.628:.504),.016,gold,3)
   }
   post([0,0,-.041],.012,.082,bronze,3,8);
   post([0,0,-.867],.011,.248,red,6,8);
   for(let i=0;i<7;i++)ray([0,0,-.864],[.034*sin(i*2),.028*cos(i*2),-1.028+rand()*.041],.008,oxide,6)
  }
  for(let side of [-1,1])for(let j=0;j<3;j++){
   const x=cx+side*(1.706+j*1.879);
   lantern(x,2.693-.22*j,2.91-.147*(j%2),.226,2*j+(side>0?1:0));
   at([x+.677*side,2.923,0]);
   // Low step behind the practice line and carved stone lanterns.
   box([0,0,.069],[1.176,.788,.138],0x283438,4,.014);
   box([0,0,.164],[1.089,.722,.058],0x615148,7,.005);
   for(let [z,r,h,col]of [[.227,.228,.07,ink],[.339,.121,.165,cool],[.427,.181,.048,bronze],[.542,.125,.213,0xff9936],[.668,.211,.059,ink],[.736,.118,.075,bronze]]){
    post([0,0,z],r,h,col,col===0xff9936?5:4,8)
   }
   for(let k=0;k<8;k++)post([.13*cos(k*PI/4),.13*sin(k*PI/4),.548],.014,.218,dark,4,6)
  }
  at(O);
  leaves(g,node,stage,rand);
  at(O)
 }

 function leaves(g,node,stage,rand){
  // Low-inertia objects keep the same launch point across a cut. The
  // impulses come from an actual support change, not the edit markers.
  const palette=[0xcc6931,0xad862f,0xf09732,0xbf4b27,0xd5a139,0x95462a];
  const color=()=>palette[Math.floor(rand()*palette.length)];
  function draw(size,c){
   const a=[-.56*size,0,0],b=[.42*size,0,.048*size];
   for(const s of [-1,1]){
    const t=[size*.1,.31*size*s,.098*size],u=[-.23*size,.217*size*s,.026*size];
    g.face([a,b,t,u],c,6);g.face([u,t,b,a],c,6)
   }
  }
  for(let i=0;i<91;i++){
   const x=rand()*9-4.5,y=(rand()>.48?1:-1)*(.92+2.1*rand());
   g.object(pose([x,y,.004],axis(Z,tau*rand())));
   draw(.023+.064*rand(),color())
  }
  for(let i=0;i<24;i++){
   const x=rand()*10.9-5.9,y=rand()*2.83+.68,spin=rand()*tau;
   const initial=.6+rand()*6.1,speed=.28+rand()*.367,drift=.156+rand()*.374;
   const end=initial/speed;
   node('落叶',f=>{
    const t=clamp(f/30,0,end),z=max(.006,initial-t*speed),w=step(0,.21,z);
    return pose([x+t*drift+sin(4*t+spin)*.131,y+.182*cos(2*t+spin),z],euler(t*1.7+spin,w*cos(8*t+spin),w*sin(3.6*t+spin)))
   });
   draw(.026+rand()*.041,color())
  }
  for(let a of stage.actors){
   for(let e of a.clip.events){
    if(e.type!=='footstep'||!e.position||!e.stance4)continue;
    const at=e.frame/30,[x,y]=e.position,speed=clamp(e.strength,.17,1.26);
    for(let j=0;j<(speed>.54?5:2);j++){
     const turn=tau*rand(),v=.34+.82*rand(),d=.139+.09*rand(),tw=rand()*9-3;
     const duration=.287+.202*rand(),lift=.061+.187*rand()*speed;
     const phase=rand()*.034,dx=cos(turn),dy=sin(turn);
     node('踏步卷叶',f=>{
      const t=clamp((f/30-at+.016-phase)/duration,0,1);
      const amp=4*t*(1-t),travel=d+v*duration*(2*t-t*t);
      return pose([x+dx*travel,y+dy*travel,.005+lift*amp],euler(turn+tw*t,amp*cos(3*t),amp*(2*t-1)*2))
     });
     draw(.019+rand()*.028,color())
    }
   }
  }
 }
 function lights(stage,f){
  const level=stage.doc.bayLight??1;
  const light=(position,c,power,d,r)=>({position,color:c,power:power*level,range:d,radius:r});
  return [light([-.69,2.87,2.245],0xffc27b,8.9,5.4,.892),
   light([2.06,-1.75,2.29],0xd3eafb,4.65,5.1,.919),light([-2.058,-.938,2.844],0xffdae1,4.42,4.6,.675),
   light([1.826,2.337,2.16],0xff9349,5.41,3.94,.51),light([-1.586,2.314,2.391],0xffa456,4.18,3.614,.509),
   light([.1,-2.982,1.67],0xffeed8,3.871,6.32,.94)]
 }
 return {make,lights}
})(Rig4);

