'use strict';
// The worker is built with the same Rapier and local modules used for offline physics.
// Wet surface transport uses the same metre-space forcing convention as water.py.
function waveField(scene,pool){
 const [w,h]=pool.size,dx=.047;
 const nx=Math.ceil(w/dx)+1,ny=Math.ceil(h/dx)+1,n=nx*ny;
 const fps=scene.fps,frames=Math.round(scene.duration*fps)+1;
 const count=nx*ny*frames*2;
 if(count>28e6)throw Error('缩小水域或缩短时长后再试');
 const packed=new Float32Array(count),height=new Float32Array(n),speed=new Float32Array(n),foam=new Float32Array(n);
 const dx1=w/(nx-1),dy1=h/(ny-1);
 const dry=pool.shore==='irregular'?new Float32Array(n):null;
 if(dry)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)dry[j*nx+i]=enginePhysics.shore(pool,pool.center[0]+i*dx1-w*.5,pool.center[1]+j*dy1-h*.5);
 const wave=pool.depth?9.81*pool.depth:1.64;
 const steps=Math.max(1,Math.ceil(Math.sqrt(wave)*Math.hypot(1/dx1,1/dy1)/fps/.75));
 const dt=1/(fps*steps),cx=wave*dt/(dx1*dx1),cy=wave*dt/(dy1*dy1);
 const impulse=(p,radius,amount)=>{
  const x=(p[0]-pool.center[0]+.5*w)/dx1,y=(p[1]-pool.center[1]+.5*h)/dy1;
  const r=Math.max(.076,radius*.84)/dx,d=Math.ceil(r*2.61);
  for(let j=Math.max(0,Math.round(y)-d);j<=Math.min(ny-1,Math.round(y)+d);j++)for(let i=Math.max(0,Math.round(x)-d);i<=Math.min(nx-1,Math.round(x)+d);i++){
    let q=((i-x)**2+(j-y)**2)/(r*r),k=j*nx+i,a=amount*Math.exp(-q);
    if(dry)a*=dry[k];
    speed[k]+=(q-1)*a*1.28;
    foam[k]=Math.min(1.,foam[k]+a*.71)
  }
 };
 const splashes=[];
 for(const e of scene.events)if(e.type==='splash'&&e.pool===pool.id){
  splashes.push(e);
  enginePhysics.shore.drips(pool,e,q=>splashes.push({second:q.second,position:[q.x,q.y],radius:q.radius,strength:q.strength}))
 }
 splashes.sort((a,b)=>a.second-b.second);
 const wakes=scene.props.map(item=>{
  let r=item.radius??Math.min(...item.size)*.5;
  return {r,keys:item.keys,last:null}
 });
 let f=0;
 for(let it=0;it<frames;it++){
  const t=it/fps;
  while(f<splashes.length&&splashes[f].second<=t){
    const e=splashes[f++];impulse(e.position,e.radius,e.strength)
  }
  for(let a of wakes){
    const q=enginePhysics.poseAt(a.keys,t);
    if(a.last&&Math.abs(q[2]-pool.level)<a.r&&Math.abs(q[0]-pool.center[0])<.5*w&&Math.abs(q[1]-pool.center[1])<.5*h){
     let v=fps*Math.hypot(a.last[0]-q[0],a.last[1]-q[1]);
     if(v>.11)impulse(q,.42*a.r,Math.min(.33,v*.081)*30/fps)
    }
    a.last=q
  }
  for(let sub=0;sub<steps;sub++){
   for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
     const k=j*nx+i,c=height[k];
     if(dry&&!dry[k])continue;
     const x0=i?k-1:k,x1=i+1<nx?k+1:k,y0=j?k-nx:k,y1=j+1<ny?k+nx:k;
     const u=dry?(height[x0]-c)*Math.min(dry[x0],dry[k])+(height[x1]-c)*Math.min(dry[x1],dry[k]):height[x0]+height[x1]-2*c;
     const v=dry?(height[y0]-c)*Math.min(dry[y0],dry[k])+(height[y1]-c)*Math.min(dry[y1],dry[k]):height[y0]+height[y1]-2*c;
     speed[k]=speed[k]*(1.-1.4*dt)+cx*u+cy*v
   }
   for(let i=0;i<n;i++)height[i]=Math.max(-.132,Math.min(.132,height[i]+speed[i]*dt))
  }
  for(let i=0;i<n;i++){
   let k=(it*n+i)*2;
   packed[k]=dry?Math.min(.016,Math.max(-.009,height[i]))*dry[i]:height[i];foam[i]=Math.min(1.,foam[i]*Math.exp(-1.74/fps)+Math.max(0,Math.abs(speed[i])-.32)*dt);
   packed[k+1]=foam[i]
  }
 }
 return {pool,nx,ny,dx:dx1,dy:dy1,frames,packed}
}
self.onmessage=async e=>{
 const {token,config}=e.data;
 try{
  const start=performance.now();
  const scene=await enginePhysics.bake(config);
  const fields=scene.water.map(p=>scene.fields?.find(f=>f.pool.id===p.id)??waveField(scene,p));
  const cloths=scene.cloths??[];
  delete scene.fields;delete scene.cloths;
  self.postMessage({token,scene,fields,cloths,elapsed:performance.now()-start},[...fields,...cloths].map(x=>x.packed.buffer))
 }catch(err){self.postMessage({token,error:String(err.message||err)})}
}

