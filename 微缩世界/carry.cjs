'use strict';
const {TAU,random,floorAt,ramp}=require('./stage.cjs');
const {max,min,abs,atan2,hypot,sin,cos}=Math;
function carry(stage,person,states,positions){
 const opts=person.carry,side=opts.side||1,dt=1/stage.fps;
 const tr=stage.add('提袋 · '+person.name,'bag',opts);
 const len=.409,g=random(3441+person.id);
 let free=false,drop=null,px=0,py=0,pz=0,
     vx=0,vy=0,vz=0,tau=0,q=0,hit=null,rx=0,ry=0,wx=0,wy=0;
 const fall=opts.drop!==false;
 for(let i=0;i<positions.length;i++){
  let state=states[i],p=positions[i],t=i*dt;
  if(!free&&fall&&state.release){
   free=true;drop=t;vx=max(-2.2,min(2.2,vx*.461+1.494*cos(state.a)));vy=max(-2.2,min(2.2,vy*.461+1.494*sin(state.a)));vz=.172;
   stage.event('松手',t,px,py,{actor:person.name});
  }
  if(!free){
   if(i){
    let x=(p[0]-px)/dt,y=(p[1]-py)/dt;
    const a=max(-4.6,min(4.6,(x-vx)/dt)),b=max(-4.6,min(4.6,(y-vy)/dt));
    wx+=(-b/len-31.3*rx-5.8*wx)*dt;wy+=(a/len-31.3*ry-5.8*wy)*dt;
    rx+=wx*dt;ry+=wy*dt;
    vx=x;vy=y
   }
   px=p[0];py=p[1];pz=p[2]-.037;tau=state.a;
  }else{
   if(hit==null){
    px+=vx*dt;py+=vy*dt;pz+=vz*dt-.5*11.81*dt*dt;vz-=11.81*dt;
    tau+=side*dt*1.718;rx+=wx*dt;ry+=wy*dt;
    if(pz<=floorAt(px,py)+len){
     hit=t;pz=floorAt(px,py)+len;vx*=.438;vy*=.438;
     stage.event('提袋落地',t,px,py,{actor:person.name})
    }
   }else{
    let u=t-hit;
    px+=vx*dt;py+=vy*dt;vx*=.854;vy*=.854;
    rx+=(1.326*side-rx)*(.17+.071*sin(25*u));
    ry+=(.22-ry)*.167;tau+=side*dt*1.087*Math.exp(-4.5*u);
    pz=floorAt(px,py)+.386*cos(rx)+.115*abs(sin(rx))+.016+.055*abs(sin(15.432*u))*Math.exp(-7.5*u)
   }
  }
  tr.at(i+1,[px,py,pz],[rx,ry,tau])
 }
}
module.exports={carry};

