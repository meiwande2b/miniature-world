'use strict';
// Z-up height grids with irreversible dents. Change the actual Rapier collider, retaining
// a small per-hit patch for replay in the renderer and the motion solver.
const {number,vector}=require('./structure.cjs');
class Ground {
 constructor(input){
  this.conf={id:'terrain',center:[0,0],size:[6,5],base:0,depth:.42,spacing:.065,
             material:'earth',resistance:9,compliance:.00089,friction:.795,
             restitution:.085,rim:.224,maxRadius:1.18,...input};
  const c=this.conf;
  vector(c.center,'terrain center',2);vector(c.size,'terrain size',2).forEach(x=>number(x,'terrain size',.05));
  for(let attr of ['depth','spacing','compliance','maxRadius'])number(c[attr],attr,.00001);
  number(c.rim,'rim',0,.7);number(c.resistance,'resistance',0);number(c.base,'base',-1e4,1e4);
  const [w,h]=c.size;
  const nx=this.nx=Math.max(5,Math.ceil(w/c.spacing)+1);
  const ny=this.ny=Math.max(5,Math.ceil(h/c.spacing)+1);
  if(nx*ny>300000)throw Error('terrain grid is too dense');
  this.x0=c.center[0]-w*.5;this.y0=c.center[1]-h*.5;
  this.dx=w/(nx-1);this.dy=h/(ny-1);
  const p=this.vertices=new Float32Array(3*nx*ny);
  const t=this.indices=new Uint32Array(6*(nx-1)*(ny-1));
  if(c.heights&&c.heights.length!==nx*ny)throw Error('terrain heights have the wrong size');
  let k=0;
  for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
   let i=y*nx+x;
   p[3*i]=this.x0+x*this.dx;p[3*i+1]=this.y0+y*this.dy;
   p[3*i+2]=number(c.heights?c.heights[i]:c.base,'height',c.base-c.depth,c.base+32);
   if(x<nx-1&&y<ny-1){
    t[k++]=i;t[k++]=i+1;t[k++]=i+nx+1;t[k++]=i;t[k++]=i+nx+1;t[k++]=i+nx;
   }
  }
  this.pending=false;this.stamps=[];
  // Timed sole impressions or other precomputed displacements. Replay against the
  // same live collider as rigid impacts, in original grid coordinates.
  this.presses=[...(c.presses||[])].sort((a,b)=>a.second-b.second);
  delete c.presses;this.cursor=0;
  if(this.presses.length&&((c.nx&&nx!==c.nx)||(c.ny&&ny!==c.ny)))throw Error('terrain patch dimensions changed');
  for(const p of this.presses){
   number(p.second,'surface time',0);vector(p.position,'imprint centre');
   if(!Array.isArray(p.edits)||p.edits.length%2||p.edits.length>nx*ny*2)throw Error('invalid surface edits');
   const seen=new Set();
   for(let k=0;k<p.edits.length;k+=2){
    let i=p.edits[k];
    if(!Number.isInteger(i)||i<0||i>=nx*ny||seen.has(i))throw Error('invalid or repeated terrain index');
    seen.add(i);number(p.edits[k+1],'imprint delta',-c.depth-32,32)
   }
  }
 }
 advance(second){
  while(this.cursor<this.presses.length&&this.presses[this.cursor].second<=second+1e-7){
   const source=this.presses[this.cursor++],edits=[];
   for(let j=0;j<source.edits.length;j+=2){
    const i=source.edits[j],k=3*i+2;
    const change=Math.max(this.conf.base-this.conf.depth-this.vertices[k],source.edits[j+1]);
    this.vertices[k]+=change;
    edits.push(i,change)
   }
   this.stamps.push({...source,second,edits});this.pending=true
  }
 }
 hit(where,impulse,second,size,force=false){
  const c=this.conf;
  let effective=Math.max(0,impulse-c.resistance);
  if(!effective)return;
  let radius=Math.min(c.maxRadius,Math.max(c.spacing*2.6,size*.944+.013*Math.sqrt(effective)));
  let amplitude=Math.min(c.depth,(Math.sqrt(effective/132)+.55)*effective*c.compliance);
  if(amplitude<.0017)return;
  // Suppress rapid repeated contacts at the same site. A resting load must not drill holes.
  if(!force)for(let i=this.stamps.length-1;i>=0;i--){
   let e=this.stamps[i];if(second-e.second>.167)break;
   if(Math.hypot(e.position[0]-where[0],e.position[1]-where[1])<.61*radius)return
  }
  const mx=(where[0]-this.x0)/this.dx,my=(where[1]-this.y0)/this.dy;
  let x0=Math.max(1,Math.floor(mx-1.58*radius/this.dx)),x1=Math.min(this.nx-2,Math.ceil(mx+1.58*radius/this.dx));
  let y0=Math.max(1,Math.floor(my-1.58*radius/this.dy)),y1=Math.min(this.ny-2,Math.ceil(my+1.58*radius/this.dy));
  const edits=[],ridges=[];
  let volume=0,rim=0,peak=0;
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
   let d=Math.hypot((mx-x)*this.dx,(my-y)*this.dy)/radius;
   let i=y*this.nx+x,k=i*3+2;
   if(d<1){
    let drop=Math.min(Math.max(0,this.vertices[k]-c.base+c.depth),amplitude*(1-d*d)**2);
    if(drop>.00003){edits.push(i,-drop);volume+=drop;peak=Math.max(peak,drop);this.vertices[k]-=drop}
   }else if(d<1.49){
    let shape=Math.sin((d-1)*Math.PI/.49)**2;
    ridges.push(i,shape);rim+=shape
   }
  }
  if(!edits.length)return;
  for(let i=0;i<ridges.length;i+=2){
   let id=ridges[i],h=Math.min(volume*c.rim*ridges[i+1]/Math.max(1,rim),.16*amplitude);
   if(h<.00002)continue;
   edits.push(id,h);this.vertices[id*3+2]+=h
  }
  this.pending=true;
  const stamp={second,position:where,radius,depth:peak,volume:volume*this.dx*this.dy,edits};
  this.stamps.push(stamp);return stamp
 }
 update(r,collider){
  if(!this.pending)return;
  collider.setShape(new r.TriMesh(this.vertices,this.indices,r.TriMeshFlags.FIX_INTERNAL_EDGES));
  this.pending=false
 }
 data(){return {...this.conf,nx:this.nx,ny:this.ny,stamps:this.stamps}}
}
module.exports={Ground};

