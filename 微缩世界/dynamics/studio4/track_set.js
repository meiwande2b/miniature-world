'use strict';
// A metre-marked training straight. All stripes are stationary world geometry.
const TrackSet4=(()=>{
 function make(g){
  g.object([0,0,0,1,0,0,0]);
  const box=(x,y,z,w,d,h,c,k=11,b=0)=>g.box([x,y,z],[w,d,h],c,k,b);
  const cream=0xffefcf,ink=0x16363d;
  box(0,0,-.024,120,18,.048,0xad4635);
  for(let j=-4;j<=4;j++){
   let y=j*1.22;
   box(0,y,.0006,120,1.215,.001,j%2?0xaf493b:0xb64e3f);
   box(0,y+.61,.0013,120,.043,.001,cream);
   for(let x=-33;x<=33;x++){
    box(x,y-.534,.0015,.029,x%5?.084:.187,.001,x%5?cream:0xffc658);
    if(x%10===0)box(x,y,.0015,.042,1.21,.001,cream);
   }
  }
  box(0,5.78,.008,120,.51,.066,0x243737);
  box(0,6.1,1.92,120,.2,4.1,ink);
  for(let j=-15;j<=15;j++){
   const x=j*3.2;
   box(x,5.9,.63,3.18,.14,1.21,j%3===0?0x28525a:0x245059);
   box(x,5.797,.24,3.18,.028,.078,0xeab16b);
   for(let k=0;k<4;k++){
    const a=x-1.2+.8*k;
    box(a,5.88,2.57,.764,.09,2.44,[0x63959c,0x67999e,0x548593,0x68939a][(j+17+k)%4],3);
    box(a,5.82,2.52,.753,.017,.064,0x93b9b5);
   }
   box(x+1.6,5.78,2.08,.084,.28,4.2,0x102e36);
   if(j%4===0){
    for(let k=0;k<3;k++)box(x+.5*k,5.42,.44,.39,.65,.083,0xdda567);
    for(let k of [0,1])box(x+k,5.42,.22,.083,.56,.41,ink);
   }
  }
  for(const z of [.09,1.29,3.82])box(0,5.77,z,120,.23,.081,0x152f36);
  box(0,5.6,1.34,120,.06,.024,0xfecc83);
 }
 return {make}
})();
