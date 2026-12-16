'use strict';
// Shared metre-scale set dressing. Every part is genuine 3D geometry, including
// the raised signs, curved cable runs, sheet metal seams and pier fasteners.
const Props3=(()=>{
 const {add,sub,scale,unit,turn,mix,yaw,length,rad,clamp}=Studio3;
 const pi=Math.PI,amber=0xe69c40,white=0xefe7d0,iron=0x344552,ink=0x212d35,cream=0xdad5bd,
   steel=0x6c8187,salt=0xaabcb8,teal=0x236168,copper=0xbd6341;
 function ring(g,p,x,y,z,c,k=3,n=24,rx=x,ry=y){
  const loop=(i,r,s,h)=>[p[0]+r*Math.cos(i*2*pi/n),p[1]+s*Math.sin(i*2*pi/n),p[2]+h];
  const lo=[],hi=[];
  for(let i=0;i<n;i++){
   lo.push(loop(i,x,y,-z*.5));hi.push(loop(i,rx,ry,z*.5))
  }
  g.face(lo.slice().reverse(),c,k);g.face(hi,c,k);
  let u=g.verts.length/13;
  for(let i=0;i<=n;i++){
   const t=2*pi*i/n,m=unit([Math.cos(t)/x,Math.sin(t)/y,((x-rx)/x+(y-ry)/y)*.5/z]);
   g.vertex(lo[i%n],m,c,k,[x*t,0]);g.vertex(hi[i%n],m,c,k,[x*t,z]);
   let a=u+2*i;if(i)g.ids.push(a-2,a,a-1,a-1,a,a+1)
  }
 }
 function ellipsoid(g,p,d,c,k,lat=12,rows=28,base=-pi/2,tilt=0){
  let first=g.verts.length/13;
  for(let j=0;j<=lat;j++)for(let i=0;i<=rows;i++){
   const a=base+(pi/2-base)*j/lat,b=i*2*pi/rows;
   const n=[Math.cos(a)*Math.cos(b),Math.cos(a)*Math.sin(b),Math.sin(a)];
   let xyz=add(p,n.map((x,l)=>x*d[l]));xyz[2]+=tilt*n[0]*d[0];
   g.vertex(xyz,unit(n.map((x,l)=>x/d[l])),c,k,[i/rows,j/lat]);
   if(i&&j){
    let u=first+j*(rows+1)+i;g.ids.push(u-rows-2,u-rows-1,u,u-rows-2,u,u-1)
   }
  }
 }
 function hat(geo,rig,kind,color){
  const h=rig.height/1.812,c=kind==='cap'?color:color||amber;
  const at=rig.head.eye_l?rig.head.eye_l[2]-rig.head.head[2]:.045*h;
  const z=at+.044*h;
  const brim=kind==='cap';
  const cap=[-.01*h,0,z];
  ellipsoid(geo,cap,[.124*h,.105*h,.12*h],c,brim?9:4,12,36,-.08);
  ring(geo,[-.008*h,0,z-.002*h],.127*h,.109*h,.014*h,brim?ink:c,4,36);
  if(brim){
   ellipsoid(geo,[.114*h,0,z-.012*h],[.077*h,.096*h,.006*h],c,9,6,32,-pi/2,-.118)
  }else{
   ellipsoid(geo,[.008*h,0,z-.008*h],[.161*h,.121*h,.007*h],c,4,6,32,-pi/2,-.047);
   for(let a of [-1,0,1]){
    const p=i=>[(-.115+.21*i/13)*h,.045*h*a,z+(.009+Math.sqrt(Math.max(.0002,.12**2-(-.106+.21*i/13)**2-(.049*a)**2)))*h];
    for(let j=1;j<=13;j++)geo.rod(p(j-1),p(j),h*.007,c,7)
   }
   for(let s of [-1,1]){
    geo.box([0,s*.105*h,z+.012*h],[.084*h,.003,.013*h],white,4);
    for(let j=0;j<3;j++)geo.box([(-.04+j*.015)*h,s*.100*h,z+.04*h],[.008,.004,.006],iron,6)
   }
  }
 }
 function marks(g,x,y,z,w,front=1,count=7){
  const step=w/count,a=step*.56;
  for(let i=0;i<count;i++){
   const u=x-w/2+step*(i+.08);
   const pos=(a,b)=>[a,y+front*.0011,z+b];
   g.face([pos(u,-.058),pos(u+a,-.058),pos(u+a+.064,.058),pos(u+.064,.058)],ink,6)
  }
 }
 function barrel(g,p,d,color){
  const [x,y,z]=d;
  const at=f=>add(p,[0,0,z*f]);
  ring(g,p,x*.49,y*.49,z*.971,color,4,28);
  for(let f of [-.486,-.215,.215,.486])ring(g,at(f),x*.51,y*.51,z*.027,Math.abs(f)>.4?iron:color,3);
  ring(g,add(at(.493),[.122*x,-.243*y,0]),.027,.027,.014,salt,3,10);
  for(let s of [-1,1]){
   const r=(i,h)=>add(p,[x*.493*Math.sin(i),s*y*.493*Math.cos(i),h*z]);
   for(let i=-3;i<3;i++)g.face([r(i*.15,-.119),r((i+1)*.15,-.119),r((i+1)*.15,.12),r(i*.15,.12)],white,6);
   for(let i=0;i<3;i++)g.face([r(-.23,-.072+i*.054),r(.25-i*.064,-.072+i*.054),r(.25-i*.064,-.057+i*.054),r(-.23,-.057+i*.054)],ink)
  }
 }
 function lamp(g,d,color){
  const h=d[2],b=-h/2,w=d[0],t=d[1];
  g.box([0,0,b+.046],[.245,.24,.092],iron,3,.01);
  ring(g,[0,0,-.062],.049,.049,h-.23,ink,3,12,.034,.034);
  ring(g,[0,0,b+.29],.069,.069,.41,amber,4,12);
  g.box([0,0,h/2-.107],[w,t,.175],iron,3,.022);
  g.box([0,-t*.501,h/2-.111],[w*.88,.007,.127],color,10,.003);
  g.box([0,-t*.23,h/2-.202],[w*.67,t*.47,.018],color,10);
  for(let j=-2;j<=2;j++)g.box([j*.168*w,-t*.516,h/2-.111],[.008,.007,.132],ink,3);
  g.box([0,-.016,h/2-.019],[w*1.04,t+.065,.019],steel,3,.004)
 }
 function shelf(g,d,c){
  let [w,h,z]=d;
  for(let i of [-1,1])for(let j of [-1,1])g.box([i*(w/2-.035),j*(h/2-.035),0],[.07,.07,z],c,3,.004);
  for(let i=0;i<3;i++){
   let h0=-z*.455+i*z*.328;
   g.box([0,0,h0],[w,h,.06],amber,4,.004);
   for(let k=0;k<3;k++){
    const x=w*(k-1)*.316,q=k===i;
    g.box([x,0,h0+.154],[w*.26,h*.78,.224],q?0xb9814b:0x437780,4,.006);
    g.box([x,0,h0+.28],[w*.274,h*.812,.036],iron,4,.006);
    g.box([x,-h*.396,h0+.172],[w*.114,.014,.075],white,6);
    if((k+i)%3===1)g.box([x,.03,h0+.392],[w*.207,h*.59,.169],0x997351,7,.008)
   }
  }
 }
 function prop(g,u){
  const d=u.size,c=u.color,[w,h,z]=d,s=w*.5,r=h*.5,t=z*.5;
  switch(u.kind){
   case 'ball':ellipsoid(g,[0,0,0],[s,r,t],c,4,20,40);break;
   case 'crate':g.crate(d,c);break;
   case 'keg':barrel(g,[0,0,0],d,c);break;
   case 'lamp':lamp(g,d,c);break;
   case 'rack':shelf(g,d,c);break;
   case 'post':
    g.box([0,0,-t+.025],[w,h,.05],ink,3,.01);
    ring(g,[0,0,0],s*.68,r*.68,z*.92,c,4);
    ring(g,[0,0,t-.036],s,r,.066,iron);
    ring(g,[0,0,-t*.04],s*.687,r*.687,.05,white);break;
   case 'barrier':
    for(let sign of [-1,1]){
     g.box([sign*s*.83,0,-t+.044],[.156,h,.086],ink,11,.012);
     g.box([sign*s*.83,0,0],[.05,.065,z-.025],white,4,.004);
     g.box([sign*s*.83,0,t-.038],[.066,.075,.075],c,4,.006)
    }
    for(let k of [-.17,.63]){
     g.box([0,0,k*t],[w,.044,.124],c,4,.009);marks(g,0,-.022,k*t,w,-1,Math.max(4,Math.round(w/.206)))
    }break;
   case 'flag':
    g.box([-s,0,-t+.035],[.23,.23,.07],iron,3,.008);
    ring(g,[-s,0,0],.023,.023,z,steel,3,12);
    g.ball([-s,0,t],.037,amber,4,12,7);break;
   case 'light':g.ball([0,0,0],.039,c,10,12,8);break;
   default:g.box([0,0,0],d,c,u.material??4,.009)
  }
 }
 function numeral(g,p,value,w,h,c,kind=4){
  // Raised seven-segment lettering. Segments face the negative Y side.
  const on=['abcdef','bc','abdeg','abcdg','bcfg','acdfg','acdefg','abc','abcdefg','abcdfg'];
  const a=w*.45,b=h*.466,r=w*.18;
  const bars={a:[0,b,w,r],b:[a,.5*b,r,b],c:[a,-.5*b,r,b],d:[0,-b,w,r],e:[-a,-.5*b,r,b],f:[-a,.5*b,r,b],g:[0,0,w,r]};
  for(let k of on[value]){let [x,z,dx,dz]=bars[k];g.box(add(p,[x,0,z]),[dx,.016,dz],c,kind)}
 }
 function warehouse(g,x,y,z,width,tint,index){
  let h=3.93+.55*(index%3),a=x-width*.5;
  const box=(xx,yy,zz,w,d,l,c,k=4,b=0)=>g.box([x+xx,y+yy,z+zz],[w,d,l],c,k,b);
  box(0,1.67,h*.5,width,3.34,h,tint);
  box(0,1.67,h+.053,width+.27,3.71,.108,iron,3);
  box(0,.061,.203,width+.01,.19,.426,0x838381,0);
  for(let j=0;j<width*6;j++)box(-width*.5+(j+.5)/6,-.012,h*.5+.174,.026,.036,h-.4,tint);
  for(let j of [-1,1]){
   box(j*(width*.5-.067),-.069,h*.5,.123,.18,h,iron,3);
   box(j*(width*.5-.067),-.181,.54,.124,.055,1.08,amber);
   for(let k=0;k<3;k++)box(j*(width*.5-.067),-.211,.21+k*.31,.124,.015,.132,ink);
   box(j*width*.298,.51,h+.27,.62,.83,.376,steel,3,.018);
   for(let k=0;k<4;k++)box(j*width*.298,.09,h+.183+.056*k,.53,.015,.021,ink)
  }
  const shift=-width*.129,dw=Math.min(3.8,width*.527);
  box(shift,-.046,1.44,dw+.31,.14,2.9,iron);
  box(shift,-.123,1.387,dw,.04,2.762,0x395159,3);
  for(let k=1;k<=23;k++)box(shift,-.156,k*.117,dw,.038,.016,steel,3);
  box(shift,-.383,2.947,dw+.52,1.02,.098,teal,4,.01);
  box(shift,-.909,2.94,dw+.5,.035,.05,amber,4);
  for(let k of [-.28,.28]){
   box(shift+k*dw,-.48,2.89,.69,.065,.024,0xffcf78,5);
   box(shift+k*dw,-.193,1.83,.62,.052,.35,ink);
   box(shift+k*dw,-.224,1.83,.547,.011,.287,0x779593,3);
   box(shift+k*dw,-.231,1.83,.023,.01,.287,iron)
  }
  const tx=width*.321;
  box(tx,-.058,1.919,width*.213,.106,1.186,index%2?0xb65135:teal);
  numeral(g,[x+tx-.219,y-.126,z+1.944],0,.317,.57,white);
  numeral(g,[x+tx+.219,y-.126,z+1.944],(index+3)%10,.317,.57,white);
  box(tx,-.124,1.532,.856,.013,.038,white);
  for(let k=0;k<6;k++){
   let xx=(k-2.5)*width*.142;
   box(xx,-.079,h-.47,width*.132,.104,.517,iron);
   box(xx,-.145,h-.47,width*.122,.034,.437,(k+index)%5===0?0xf1be75:0x779fa2,(k+index)%5===0?5:3);
   box(xx,-.179,h-.47,width*.118,.023,.027,ink);
   box(xx,-.177,h-.47,.021,.021,.431,iron)
  }
  box(0,-.153,h-.816,width+.057,.13,.07,white);
  for(let i=0;i<2;i++){
   let xx=tx+.65+i*.115;
   g.rod([x+xx,y-.135,z],[x+xx,y-.135,z+h-.83],.037,i?amber:0x536671,8)
  }
 }
 function cable(g,a,b,sag,radius,c,steps=18){
  const pt=i=>{let v=i/steps,p=mix(a,b,v);p[2]-=4*sag*v*(1-v);return p};
  for(let j=0;j<steps;j++)g.rod(pt(j),pt(j+1),radius,c,6)
 }
 function rail(g,x0,x1,y,z,orange=false){
  let n=Math.ceil((x1-x0)/1.16);
  for(let j=0;j<=n;j++){
   let x=x0+j/n*(x1-x0);
   g.box([x,y,z+.38],[.047,.05,.76],orange?amber:steel,3);
   g.box([x,y,z+.047],[.131,.086,.094],iron,3,.005)
  }
  for(let h of [.42,.75])g.rod([x0,y,z+h],[x1,y,z+h],h>.6?.033:.019,h>.6?amber:salt,9)
 }
 function gantry(g,x,y,z,h){
  for(let s of [-1,1]){
   const b=[x+1.23*s,y,z],t=[x+.37*s,y,z+h];
   g.rod(b,t,.139,amber,8);g.rod([x+1.23*s,y+.87,z],t,.13,copper,8)
  }
  g.box([x,y,z+h],[1.75,1.27,.32],amber,4);
  g.box([x,y,z+h+.52],[1.13,.86,.96],copper,4);
  g.box([x,y-.44,z+h+.58],[.96,.05,.48],ink,3);
  for(let a of [-.29,.29]){
   g.rod([x-2.45,y,z+h+1.48+a],[x+5.12,y,z+h+2.51+a],.062,amber,8)
  }
  for(let j=0;j<18;j++){
   let k=j/18,v=(j+1)/18,s=j%2?-.29:.29;
   g.rod([x-2.45+7.57*k,y,z+h+1.48+1.03*k+s],[x-2.45+7.57*v,y,z+h+1.48+1.03*v-s],.036,amber,6)
  }
  g.box([x-1.77,y,z+h+1],[1.23,.97,.881],iron);
  for(let s of [-1,1])g.rod([x+3.11+.054*s,y,z+h+2],[x+3.11+.09*s,y,z+1.87],.013,ink,5);
  g.box([x+3.11,y,z+1.85],[.39,.175,.28],amber,4,.018)
 }

 function setDress(doc){
  const g=new Dynamics.Geometry(),pier=doc.preset==='pier',apron=doc.scenery==='yard';
  if(doc.scenery==='studio'||!doc.environment)return null;
  const z=pier?-doc.stage.drop:doc.preset==='soil'?-.35:0;
  const line=(x,y,Z,w,d,c)=>g.box([x,y,Z+.001],[w,d,.002],c,6);
  let seed=73421;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for(let i=-3;i<=4;i++){
   const x=7.42*i+1.1;
   warehouse(g,x,8.8+(.12*i*i),z,7.32,[0x9f5544,0x4f7475,0x628087,0x777d7c][(i+4)%4],i+3);
   if(i>=-2&&i<=2){
    const y=6.43+rand()*.76;
    const cx=x+2.;
    g.box([cx,y,z+.08],[2.13,1.09,.16],0x8e684c,7);
    for(let n=0;n<4;n++){
     const d=[.79,.41,n%3?.352:.282],loc=[cx+(n%2-.5)*.87,y+(Math.floor(n/2)-.5)*.5,z+.16+d[2]*.5];
     g.box(loc,d,n%3?0x367a7f:0xb98a5f,4,.009);
     g.box(add(loc,[0,0,d[2]*.51]),[d[0]+.025,d[1]+.024,.041],iron,6,.003)
    }
    for(let b=0;b<2;b++)barrel(g,[x-2.23+.58*b,y+.68,z+.396],[.51,.51,.792],b%2?0x3c6e75:0xb55739)
   }
  }
  if(!apron){
   for(let j=-2;j<=2;j++)gantry(g,12.6*j-2.,15.+4*rand(),z,5.7+rand()*3.2);
   for(let j=0;j<42;j++){
    const h=4+rand()*14;
    g.box([-60+j*2.9,25+rand()*9,z+h*.5],[1.6+rand()*3,2+.4*rand(),h],j%2?0x66838c:0x526974,6)
   }
   for(let k=0;k<3;k++){
    const x=-8.16-k*3.4;
    const d=[2.9,2.9,5.66];ring(g,[x,4.76,z+2.79],1.42,1.42,5.66,salt,3,28);
    ring(g,[x,4.76,z+5.8],1.43,1.43,.42,teal,4,32,.54,.54);
    for(let s=1;s<6;s++)ring(g,[x,4.76,z+s*.87],1.435,1.435,.053,steel,3,30)
   }
  }
  for(let x=-18;x<=18;x+=9){
   const p=[x+1,6.3,z+4.47];
   g.rod([x+1,6.3,z],p,.066,iron,10);
   g.box(p,[.085,1.,.116],iron,3);
   for(let h of [-.375,.38]){
     let start=add(p,[0,h,0]);cable(g,start,add(start,[9,0,0]),.62+h*.16,.012,ink)
   }
   g.box(add(p,[0,-.548,-.045]),[.57,.296,.115],ink,3,.015);
   g.box(add(p,[0,-.584,-.112]),[.49,.216,.023],0xffce81,5)
  }
  for(let y of [3.4,5.74]){
   line(3,y,z,42.,.046,0xcfa358);
   for(let i=-10;i<13;i++)line(2*i,y+.116,z,.94,.051,cream)
  }
  for(let x=-7;x<17;x+=2.22){
   line(x,-3.8,z,.013,11.86,0x464d4c);line(x-.025,-3.8,z,.009,11.86,0x959d97)
  }
  if(pier){
   const cx=doc.stage.x,L=doc.stage.length;
   for(let sign of [-1,1]){
    const end=cx+sign*L/2,xx=end+sign*2.55;
    for(let s of [-1,1]){
     const yy=.05+s*.79;
     line(xx,yy,0,5.07,.044,0xe6b458);line(xx,yy+s*.054,0,5.07,.009,0xe6b458);
     for(let i=0;i<16;i++){
      const x=end+sign*(.17+i*.315);
      g.box([x,.05+s*.919,.005],[.081,.04,.011],i%3?iron:0xffb747,i%3?3:5);
      if(i%3===0)line(x,.05,0,.012,1.496,0x525b5b)
     }
     g.box([xx,.05+s*.989,-.073],[5.08,.029,.132],iron,3);
     g.box([xx,.05+s*1.005,-.036],[5.02,.014,.02],amber,4)
    }
    rail(g,xx-2.54,xx+2.54,.968,.001,true);
    for(let i=0;i<5;i++){
     const x=end+sign*(.47+1.018*i);
     g.box([x,-.946,-.192],[.221,.075,.19],steel,3,.009);
     g.box([x,-.987,-.192],[.113,.01,.112],0xdfaa42,4);
     ring(g,[x,-.814,.006],.037,.037,.01,iron,3,10)
    }
    const yy=-.934;
    for(let k=0;k<6;k++){
     let x=xx+(k-2.5)*.81;
     g.rod([x,yy,-.143],[x+.64,yy,-.143],.017,amber,6)
    }
   }
   for(let s of [-1,1])g.box([cx,.05+s*.962,-.172],[L,.06,.101],steel,3,.006);
   for(let i=-2;i<6;i++){
    let x=i*1.73+.19;
    g.box([x,-3.44,z+.037],[1.702,.46,.074],0x456369,4);
    for(let j=0;j<6;j++)line(x-.72+.284*j,-3.44,z+.076,.046,.409,iron);
    if(i%2===0){
     g.box([x,-3.66,z+.326],[.145,.154,.65],0x48636b,4);
     g.box([x,-3.66,z+.575],[.15,.16,.097],0xffbf58,5)
    }
   }
   const y=3.32;
   for(let i=0;i<2;i++)g.rod([-6,y,z+.09+i*.135],[11,y,z+.09+i*.135],.056,i?0xb2683b:steel,9);
   for(let i=-6;i<11;i++)g.box([i,y,z+.15],[.064,.21,.3],iron,3)
  }else if(doc.preset==='soil'){
   // Rim mounted measuring strips in decimetres, including the half-metre marks.
   g.box([3.8,-1.849,-.183],[10.8,.095,.335],iron,3,.006);
   for(let sign of [-1,1]){
    let y=1.846*sign;
    g.box([3.8,y,.003],[10.8,.092,.006],sign===1?teal:0xe9b455,4);
    for(let i=0;i<=106;i++){
     const x=-1.5+i*.1,L=i%10===0?.078:i%5?.027:.057;
     g.box([x,y+sign*(L/2-.043),.007],[i%5?.0095:.018,L,.003],sign===1?white:ink,6);
     if(i%10===0)g.box([x,-1.897,-.151],[.024,.006,.287],cream,6)
    }
   }
   for(let i=0;i<=9;i++){
    const x=-1.23+1.07*i;
    g.box([x,1.993,-.22],[.252,.255,.24],steel,3,.005);
    g.rod([x,1.993,-.112],[x,1.993,.602],.027,iron,9);
    for(let j=0;j<5;j++)g.box([x,1.966,.08+j*.1],[.054,.012,.042],j%2?cream:amber,6);
    ring(g,[x,1.993,.59],.038,.038,.033,amber,4,9)
   }
   rail(g,-1.44,9.01,2.78,z);
   g.box([3.8,-2.19,-.306],[10.96,.47,.09],0x415465,4,.01)
  }else{
   for(let s of [-1,1]){
    const y=2.74*s;
    line(1.3,y,.001,22,.039,0xebc35d);
    for(let j=0;j<22;j++){
     const x=(j-8)*.72;
     line(x,y-.076*s,.001,.38,.046,0xc7cbbd)
    }
   }
   if(!['duo','route','ice','relay'].includes(doc.preset)){
    for(let sign of [-1,1]){
     line(3.7*sign,0,.001,.046,5.38,0xe8ba62);
     rail(g,-4.56,5.71,4.8,z)
    }
   }
  }
  // Mid-distance yard. Wide negative space behind the action keeps the silhouette legible.
  for(let j=0;j<7;j++){
   const x=-4.5+j*2.43;
   if(j%3!==1||apron){
    const y=5.46;
    g.box([x,y,z+.077],[1.73,.73,.154],0x72573d,7);
    for(let k=0;k<4;k++){
     let p=[x+(k%2-.5)*.774,y,z+.371+Math.floor(k/2)*.424];
     g.box(p,[.732,.58,.409],k%2?0x2b797d:0xc38f52,4,.01);
     g.box(add(p,[0,-.291,.03]),[.265,.009,.118],white,6);
     g.box(add(p,[0,-.297,.042]),[.152,.002,.026],iron,6)
    }
   }
  }
  return g
 }
 function pose(o,f){
  const keys=o.keys;
  let p=o.position,ang=o.yaw;
  if(keys?.length){
   let k=keys.findIndex(a=>a.frame>=f),b=keys[k]||keys.at(-1),a=k>0?keys[k-1]:b;
   const u=a===b?0:Studio3.ease((f-a.frame)/(b.frame-a.frame||1));
   p=mix(a.position,b.position,u);
   const delta=(b.yaw-a.yaw)*rad;ang=a.yaw+u*Math.atan2(Math.sin(delta),Math.cos(delta))/rad
  }
  return {position:p.slice(),yaw:ang}
 }
 function transform(o,f){
  const v=pose(o,f);return [...v.position,...yaw(v.yaw)]
 }
 function materialize(g){return g&&g.ids.length?g:null}
 function objects(doc){
  const g=new Dynamics.Geometry(),ids={};
  for(let o of doc.units){
   if(!o.visible||['human','vfx','wall'].includes(o.kind)||o.mode==='dynamic'||o.kind==='platform')continue;
   const index=g.object(transform(o,0));ids[o.id]=index;prop(g,o)
  }
  return {geo:materialize(g),ids}
 }
 function helmet(human){
  const geo=new Dynamics.Geometry(),id=geo.object([0,0,0,1,0,0,0]);
  hat(geo,human.body.rig,human.person.hat,human.person.accent);
  return {id,geo}
 }
 function headPose(body){
  const i=body.ids.head*8,q=body.duals;
  return [...body.point('head'),q[i+3],q[i],q[i+1],q[i+2]]
 }
 function light(o,f){
  const pose=transform(o,f);
  return {position:add(pose,turn(pose.slice(3),o.kind==='lamp'?[0,-.217,o.size[2]*.5-.173]:[0,0,0])),
          power:o.brightness,radius:o.kind==='lamp'?.21:.105,color:o.color,range:o.range}
 }
 return {setDress,objects,helmet,headPose,pose,transform,light,hat,prop,ellipsoid,ring,rail}
})();

