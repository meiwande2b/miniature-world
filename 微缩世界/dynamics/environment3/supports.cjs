'use strict';
// A directed graph of *external* bearings. Ordinary anchors stay world-fixed.
// Each bearing transfers panel weight (including carried storeys) to material
// points in a separate panel. Contact loss is measured in the actual Rapier
// pose. Only the released islands receive new rigid bodies.
class Bearings{
 constructor(stage,{V,number,vector,centre}){
  this.stage=stage;this.V=V;this.centre=centre;
  const {add,turn,len,sub}=V;
  this.nodes=new Map(stage.panels.map(s=>[s.conf.id,{s,seats:[],rank:-1,load:0,peak:0}]));
  this.loads=(stage.config.loads||[]).map(q=>{
   const node=this.nodes.get(q.panel);
   if(!node)throw Error('Unknown loaded panel '+q.panel);
   const position=vector(q.position??node.s.conf.center,'load point');
   const second=number(q.second,'load start'),duration=number(q.duration??.25,'load duration',0,180);
   const mass=number(q.mass,'apparent mass',0,1e6),edge=number(q.ramp??Math.min(.03,duration/2),'load ramp',0,duration/2);
   return {node,mass,position,second,duration,edge,started:false,
           contact:q.source==='footstep'?{source:'footstep',side:q.side,actor:q.actor}:null}
  });
  this.stats={seats:0,failed:0,slipped:0,overloaded:0,peakRatio:0};
  for(let node of this.nodes.values()){
   const {s}=node,c=s.conf;
   if(!c.bearings)continue;
   const sides=new Set();
   if(!Array.isArray(c.bearings)||!c.bearings.length)throw Error('Empty bearing list on '+c.id);
   for(let spec of c.bearings){
    const parent=this.nodes.get(spec.on);
    if(!parent||parent===node)throw Error('Invalid bearing target '+spec.on);
    if(!c.anchors.includes(spec.side)||sides.has(spec.side))throw Error('Each bearing requires its own anchored side');
    sides.add(spec.side);
    const edges=[];
    for(let i=0;i<s.bonds.length;i++){
     const b=s.bonds[i];
     if(b.j!==null||b.side!==spec.side)continue;
     const xy=b.center??[(b.a[0]+b.b[0])/2,(b.a[1]+b.b[1])/2,0];
     const point=add(c.center,turn(s.rotation,xy));
     const other=parent.s,origin=other.conf.center;
     let cell,dist=Infinity;
     for(let k of other.cells){
      const d=len(sub(point,add(origin,turn(other.rotation,k.center))));
      if(d<dist){cell=k;dist=d}
     }
     const anchor=turn(V.inv(other.rotation),sub(point,origin));
     edges.push({b,i,point,anchor,cell,area:b.area??b.span*c.depth,gap:0});
    }
    if(!edges.length)throw Error('Missing bearing edges on '+c.id);
    const seat={
     parent,side:spec.side,edges,
     capacity:number(spec.capacity??1e6,'bearing capacity',.001,1e8),
     travel:number(spec.travel??.018,'bearing slack',.0001,2),
     yieldTime:number(spec.yieldTime??.045,'bearing compliance time',.001,30),
     area:edges.reduce((a,e)=>a+e.area,0),
     live:[],damage:0,maxLoad:0,failed:null,peakRatio:0
    };
    node.seats.push(seat);this.stats.seats++;
   }
   if(sides.size!==c.anchors.length)throw Error('Map every anchored side of a supported panel');
  }
  const rank=node=>{
   if(node.rank===-2)throw Error('Cyclic support graph');
   if(node.rank<0){
    node.rank=-2;
    node.rank=1+Math.max(-1,...node.seats.map(s=>rank(s.parent)))
   }
   return node.rank
  };
  for(let node of this.nodes.values())rank(node);
  this.order=[...this.nodes.values()].sort((a,b)=>b.rank-a.rank)
 }
 tick(){
  const stage=this.stage,{sub,len}=this.V;
  const hot=new Map();
  for(let node of this.order){
   let mass=0;
   for(let cell of node.s.cells)if(cell.holder.fixed)mass+=cell.mass;
   node.load=mass;node.staticMass=mass;
  }
  for(let q of this.loads){
   const t=stage.clock-q.second;
   if(t<0||t>q.duration||!q.node.staticMass||!q.mass)continue;
   const k=q.edge>0?Math.min(1,t/q.edge,(q.duration-t)/q.edge):1;
   q.node.load+=q.mass*k;
   if(!q.started){
    q.started=true;
    stage.event('load',q.position,{id:q.node.s.conf.id,mass:q.mass,normal:[0,0,-1],strength:Math.min(2,q.mass/95),...q.contact})
   }
  }
  for(let node of this.order){
   const {s}=node;
   if(!node.staticMass)continue;
   node.peak=Math.max(node.peak,node.load);
   let usable=0;
   for(let seat of node.seats){
    seat.live.length=0;seat.active=0;
    for(let e of seat.edges){
     if(e.b.broken!==null)continue;
     if(!e.cell.holder.fixed){
      const where=this.centre(e.cell.holder,e.anchor);
      e.gap=len(sub(where,e.point));
      if(e.gap>seat.travel){this.fail(node,seat,[e],'separation',hot);continue}
     }
     seat.live.push(e);seat.active+=e.area
    }
    if(seat.live.length)usable++;
   }
   if(!usable)continue;
   for(let seat of node.seats){
    if(!seat.live.length)continue;
    const load=node.load/usable;
    const ratio=load*seat.area/(seat.capacity*seat.active);
    seat.maxLoad=Math.max(seat.maxLoad,load);
    seat.peakRatio=Math.max(seat.peakRatio,ratio);
    this.stats.peakRatio=Math.max(this.stats.peakRatio,ratio);
    // Cumulative overload. A transient under the capacity does no damage.
    if(ratio>1)seat.damage=Math.min(1,seat.damage+(ratio-1)*stage.dt/seat.yieldTime);
    if(seat.damage>=1)this.fail(node,seat,seat.live,'overload',hot);
    else seat.parent.load+=load
   }
  }
  for(let [node,change]of hot){
   const s=node.s;
   const {point,damage}=change;
   stage.event('crack',point,{id:s.conf.id,material:s.conf.material,normal:[0,0,-1],impulse:0,
                              damage,broken:damage.length,strength:.14*Math.sqrt(damage.length)});
   if(!s.main.retired&&s.main.fixed)stage.detach(s.main,point,[0,0,-1],0,null)
  }
 }
 fail(node,seat,edges,reason,hot){
  const stage=this.stage;
  let processed=hot.get(node);
  if(!processed)hot.set(node,processed={point:edges[0].point,damage:[]});
  for(let e of edges){
   e.b.broken=stage.clock;e.b.damage=1;processed.damage.push([e.i,1])
  }
  if(seat.failed!==null||seat.edges.some(e=>e.b.broken===null))return;
  seat.failed=stage.clock;seat.reason=reason;
  const point=seat.edges[Math.floor(seat.edges.length/2)].point;
  stage.event('supportLost',point,{id:node.s.conf.id,other:seat.parent.s.conf.id,material:node.s.conf.material,
      side:seat.side,normal:[0,0,-1],strength:.38,reason,load:seat.maxLoad,rank:node.rank});
  this.stats[reason==='separation'?'slipped':'overloaded']++;
  this.stats.failed++
 }
 result(){
  return {...this.stats,panels:this.order.map(({s,seats,rank,peak})=>({id:s.conf.id,rank,peak,seats:seats.map(a=>({
   on:a.parent.s.conf.id,side:a.side,peak:a.maxLoad,peakRatio:a.peakRatio,failed:a.failed,reason:a.reason,
   lost:a.edges.filter(e=>e.b.broken!==null).length,total:a.edges.length
  }))}))}
 }
}
module.exports={Bearings};

