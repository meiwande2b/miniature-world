'use strict';
// Reusable floor support for articulated rigid pieces (Three.js Y-up).
// No hard-coded joints. Each mesh is registered once. For arbitrary meshes we
// take the actual vertices, for a complete sphere the analytic support of its
// transformed ellipsoid. No camera dependence or silhouette-pixel tests.
const Support4=(()=>{
 function register(root,{skip=()=>false}={}){
  const parts=[];
  function visit(o){
   if(skip(o))return;
   if(o.isMesh){
    const g=o.geometry,p=g.getAttribute('position'),s=g.parameters;
    if(o.isSkinnedMesh||o.isInstancedMesh||g.morphAttributes.position?.length)throw Error('活动表面请提供变形后的碰撞点');
    if(!p||p.itemSize!==3)throw Error('几何体缺少三维位置');
    let vertices;
    const r=g.type==='SphereGeometry'&&s.phiLength>=2*Math.PI-1e-7&&s.thetaLength>=Math.PI-1e-7?s.radius:0;
    if(!r){
     const count=p.count,used=new Set(),tmp=[];
     for(let i=0;i<count;i++){
      const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
      if(!Number.isFinite(x+y+z))throw Error('碰撞体坐标无效');
      const key=x+'/'+y+'/'+z;
      if(used.has(key))continue;
      used.add(key);tmp.push(x,y,z)
     }
     vertices=Float64Array.from(tmp)
    }
    parts.push({o,r,vertices})
   }
   for(const c of o.children)visit(c)
  }
  visit(root);
  if(!parts.length)throw Error('支撑检查至少需要一个实体');
  // Distance along a unit plane normal. Matrices must have been refreshed
  // by the caller once per pose, not once per mesh query.
  function min(nx=0,ny=1,nz=0){
   let lo=Infinity;
   for(const {o,r,vertices:v} of parts){
    const e=o.matrixWorld.elements;
    const a=e[0]*nx+e[1]*ny+e[2]*nz,b=e[4]*nx+e[5]*ny+e[6]*nz,c=e[8]*nx+e[9]*ny+e[10]*nz;
    const t=e[12]*nx+e[13]*ny+e[14]*nz;
    if(r){lo=Math.min(lo,t-r*Math.sqrt(a*a+b*b+c*c));continue}
    for(let j=0;j<v.length;j+=3){
     const d=t+a*v[j]+b*v[j+1]+c*v[j+2];
     if(d<lo)lo=d
    }
   }
   if(!Number.isFinite(lo))throw Error('非有限支撑高度');
   return lo
  }
  return {count:parts.length,min}
 }
 // Find an attitude that requires the smallest possible upward shift about
 // the chosen pivot. A prone character can settle on several support points
 // instead of balancing on a single shoulder. Do this on the rest pose once.
 function settle(probe,center=0,radius=.65){
  if(!(typeof probe==='function'&&Number.isFinite(center)&&Number.isFinite(radius)&&radius>=0))throw Error('支撑角度无效');
  let best=Infinity,theta=center;
  function test(x){
   const d=probe(x);
   if(!Number.isFinite(d))throw Error('支撑代价无效');
   if(d<best){best=d;theta=x}
  }
  test(center);
  const step=radius/24;
  for(let i=1;i<=24;i++){test(center-i*step);test(center+i*step)}
  let width=step;
  for(let i=0;i<15;i++){
   width*=.5;
   const t=theta;
   if(t-width>=center-radius)test(t-width);
   if(t+width<=center+radius)test(t+width)
  }
  return {angle:theta,cost:best}
 }
 // Minimum-displacement track subject to a non-penetration lower bound
 // at *every* sampled time. Projected forward/backward coordinate updates
 // minimise displacement + speed and curvature regularisation. The runtime
 // also evaluates the bound at fractional frames near high-speed contacts.
 function track(required,{start=0,duration,hz=120,window=.034}={}){
  if(typeof required!=='function'||!Number.isFinite(start)||!(duration>=0&&duration<=600)||
    !Number.isFinite(hz)||hz<1||hz>480||!Number.isFinite(window)||window<0||window>.5)throw Error('无效的地面支撑时间');
  const n=Math.max(0,Math.ceil(duration*hz-1e-9)),rate=n?n/duration:hz;
  const lower=new Float64Array(n+1),values=new Float64Array(n+1);
  let peak=0;
  for(let i=0;i<=n;i++){
   const d=required(start+i/rate);
   if(!Number.isFinite(d))throw Error('地面支撑需要有限位移');
   lower[i]=values[i]=Math.max(d,0);peak=Math.max(peak,d)
  }
  const speed=(window*rate*.8)**2,accel=(window*rate*.48)**4;
  const m=Math.min(280,Math.ceil(10+5*(window*rate)**2));
  for(let pass=0;pass<m;pass++){
   let delta=0;
   for(let k=0;k<=n;k++){
    const i=pass%2?k:n-k;
    let a=1,b=0;
    if(i){a+=speed;b+=speed*values[i-1]}
    if(i<n){a+=speed;b+=speed*values[i+1]}
    if(i>1){a+=accel;b+=accel*(2*values[i-1]-values[i-2])}
    if(i<n-1){a+=accel;b+=accel*(2*values[i+1]-values[i+2])}
    if(i&&i<n){a+=4*accel;b+=2*accel*(values[i-1]+values[i+1])}
    const next=Math.max(lower[i],b/a);
    delta=Math.max(delta,Math.abs(next-values[i]));values[i]=next
   }
   if(delta<1.e-7)break
  }
  function at(t,floor=0){
   if(!Number.isFinite(t+floor))throw Error('无效的地面支撑采样');
   const x=Math.max(0,Math.min(n,(t-start)*rate)),i=Math.floor(x);
   return Math.max(floor,values[i]+(values[Math.min(i+1,n)]-values[i])*(x-i))
  }
  return Object.freeze({at,start,duration,hz:rate,peak})
 }
 // A long attached object is not a supporting leg. If it sinks below the
 // plane, rotate the attachment about its socket, never stretch the arm
 // or push the body into the air. The carried object has a local +Y axis.
 function attachment(T,socket,object){
  const model=register(object);
  const world=new T.Quaternion(),parent=new T.Quaternion(),swing=new T.Quaternion();
  const a=new T.Vector3(),b=new T.Vector3(),local=new T.Quaternion();
  return function fit(floor=0,clearance=.018){
   const initial=model.min();
   if(initial>=floor+clearance)return true;
   socket.getWorldQuaternion(world);socket.parent.getWorldQuaternion(parent);parent.invert();
   local.copy(socket.quaternion);
   a.set(0,1,0).applyQuaternion(world);
   b.set(a.x,0,a.z);
   if(b.lengthSq()<1e-12)b.set(0,0,1).applyQuaternion(world).setY(0);
   swing.setFromUnitVectors(a,b.normalize());
   const q=new T.Quaternion();
   function test(u){
    socket.quaternion.copy(q.identity().slerp(swing,u)).multiply(world).premultiply(parent);
    socket.updateWorldMatrix(false,true);
    return model.min()
   }
   const best=test(1);
   if(best<floor+clearance){
    if(best<initial){socket.quaternion.copy(local);socket.updateWorldMatrix(false,true)}
    return best>=floor||initial>=floor
   }
   let l=0,r=1;
   const x=Math.max(0,Math.min(1,(floor+clearance-initial)/(2*clearance)));
   const target=initial+clearance*x*x+Math.max(0,floor-clearance-initial);
   for(let i=0;i<14;i++){
    const mid=.5*(l+r);
    if(test(mid)<target)l=mid;else r=mid
   }
   test(r);
   return true
  }
 }
 return {register,settle,track,attachment}
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Support4;
