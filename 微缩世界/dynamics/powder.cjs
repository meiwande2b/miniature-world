'use strict';
// Exposed faces emit loose powder only when their two material points diverge.
// Compute once in physics time. Rewinding or moving a camera cannot change the plume.
const {V,rng}=require('./structure.cjs');
const {add,sub,turn,len,scale}=V;
const center=(a,b)=>scale(add(a,b),.5);
function powder(panels,poseAt,fps,duration,pools=[]){
 const output=[];
 for(let panel of panels){
  const solid=panel.layout==='solid';
  const gain=panel.powder??(solid?1:0);
  if(!gain||!Number.isFinite(gain)||gain<=0||!(panel.dust>0))continue;
  const rand=rng(panel.seed+10127);
  const clouds=new Map();
  const at=(cell,p,t)=>{
   if(cell.release===null||t<=cell.release||!cell.keys.length)return add(panel.center,turn(panel.rotation,p));
   const row=poseAt(cell.keys,t);
   return add(row,turn(row.slice(3),sub(p,cell.center)))
  };
  for(let joint of panel.bonds){
   if(joint.j===null||joint.broken===null)continue;
   const a=panel.cells[joint.i],b=panel.cells[joint.j];
   const release=Math.min(a.release??Infinity,b.release??Infinity);
   if(!Number.isFinite(release))continue;
   const begin=Math.max(release,joint.broken);
   const pos=solid?joint.center:[(joint.a[0]+joint.b[0])*.5,(joint.a[1]+joint.b[1])*.5,(rand()>.5?.497:-.497)*panel.depth];
   const area=solid?joint.area:joint.span*panel.depth;
   if(area<1.e-5)continue;
   let t=begin,open=0,p,q;
   let p0=at(a,pos,t),q0=at(b,pos,t);
   // A damaged pair may move as a rigid island for a while before actually parting.
   const end=Math.min(duration,begin+1.24);
   let step=Math.max(1/60,1/fps);
   for(let k=1;k<=34&&t+step<end;k++){
    t+=step;
    p=at(a,pos,t);q=at(b,pos,t);
    open=len(sub(p,q));
    if(open>.0062)break;
    if(k>8)step=.053
   }
   if(open<=.0062)continue;
   const where=center(p,q);
   if(pools.some(v=>where[2]<v.level&&Math.abs(where[0]-v.center[0])<v.size[0]*.5&&Math.abs(where[1]-v.center[1])<v.size[1]*.5))continue;
   let age=Math.max(.012,t-begin);
   let velocity=scale(sub(where,center(p0,q0)),1/age);
   let score=Math.min(3,Math.sqrt(open/age))*(area**.71);
   const key=[Math.floor(t/.119),...where.map(v=>Math.round(v/.224))].join('/');
   if(!clouds.has(key))clouds.set(key,{area:0,score:0,position:[0,0,0],velocity:[0,0,0],second:t});
   const item=clouds.get(key);
   item.score+=score;item.area+=area;item.second=Math.min(t,item.second);
   item.position=add(item.position,scale(where,score));
   item.velocity=add(item.velocity,scale(velocity,score))
  }
  const limited=[];
  for(let c of [...clouds.values()].sort((a,b)=>b.score-a.score)){
   if(c.score<.009||limited.length>=36)continue;
   if(limited.filter(x=>Math.abs(x.second-c.second)<.22).length>=12)continue;
   const spot=scale(c.position,1/c.score);
   if(limited.some(x=>Math.abs(x.second-c.second)<.16&&len(sub(spot,x.position))<.169))continue;
   let v=scale(c.velocity,1/c.score);
   v=scale(v,Math.min(.526,1.386/Math.max(.01,len(v))));
   v[0]+=(rand()-.21)*.353;v[1]+=(rand()-.55)*.438;v[2]=Math.max(.107,v[2]+.164+rand()*.233);
   const weight=Math.min(1.51,Math.sqrt(c.score/.185));
   limited.push({position:spot,second:Math.max(0,c.second-.011),velocity:v,area:c.area,
     material:panel.material,id:panel.id,life:.593+.526*weight+.38*rand(),seed:Math.floor(1e7*rand()),
     radius:.154+Math.min(.32,Math.sqrt(c.area)*.714)+rand()*.095,
     density:Math.min(2.4,panel.dust*gain*weight*(.613+rand()*.437))})
  }
  output.push(...limited)
 }
 return output.sort((a,b)=>a.second-b.second)
}
module.exports={powder};

