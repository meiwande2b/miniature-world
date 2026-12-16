// Column-major affine math, mesh construction and a two-pass WebGL 2 cel renderer.
'use strict';
const E = (() => {
  const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    rad = Math.PI / 180;
  const sub = (a, b) => a.map((v, i) => v - b[i]),
    dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0),
    cross = (a, b) => [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ],
    unit = (a) => {
      let l = Math.hypot(...a) || 1;
      return a.map((v) => v / l);
    };
  function mul(a, b) {
    let c = Array(16);
    for (let j = 0; j < 4; j++)
      for (let i = 0; i < 4; i++)
        c[j * 4 + i] =
          a[i] * b[j * 4] +
          a[i + 4] * b[j * 4 + 1] +
          a[i + 8] * b[j * 4 + 2] +
          a[i + 12] * b[j * 4 + 3];
    return c;
  }
  function transform(p, r, s) {
    const a = r.map((t) => t * rad),
      [x, y, z] = a.map(Math.sin),
      [X, Y, Z] = a.map(Math.cos);
    return [
      Y * Z * s[0],
      Y * z * s[0],
      -y * s[0],
      0,
      (x * y * Z - X * z) * s[1],
      (x * y * z + X * Z) * s[1],
      x * Y * s[1],
      0,
      (X * y * Z + x * z) * s[2],
      (X * y * z - x * Z) * s[2],
      X * Y * s[2],
      0,
      ...p,
      1,
    ];
  }
  function look(eye, at) {
    const z = unit(sub(eye, at)),
      x = unit(cross(Math.abs(z[1]) > .9999 ? [0, 0, 1] : [0, 1, 0], z)),
      y = cross(z, x);
    return [
      x[0],
      y[0],
      z[0],
      0,
      x[1],
      y[1],
      z[1],
      0,
      x[2],
      y[2],
      z[2],
      0,
      -dot(x, eye),
      -dot(y, eye),
      -dot(z, eye),
      1,
    ];
  }
  function projection(aspect, height, persp) {
    let near = 0.04,
      far = 100;
    if (persp) {
      let f = 1 / Math.tan((height * rad) / 2);
      return [
        f / aspect,
        0,
        0,
        0,
        0,
        f,
        0,
        0,
        0,
        0,
        (far + near) / (near - far),
        -1,
        0,
        0,
        (2 * far * near) / (near - far),
        0,
      ];
    }
    return [
      2 / height / aspect,
      0,
      0,
      0,
      0,
      2 / height,
      0,
      0,
      0,
      0,
      -2 / (far - near),
      0,
      0,
      0,
      -(far + near) / (far - near),
      1,
    ];
  }
  const tri = (a, b, c) => cross(sub(b, a), sub(c, a));
  function ear(points) {
    // Ear clipping in the face's dominant projection also accepts concave drawn profiles.
    let normal = [0, 0, 0];
    for (let i = 1; i + 1 < points.length; i++) {
      let n = tri(points[0], points[i], points[i + 1]);
      normal = normal.map((v, k) => v + n[k]);
    }
    const axis = normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs))),
      uv = points.map((p) => [p[(axis + 1) % 3], p[(axis + 2) % 3]]),
      idx = uv.map((_, i) => i),
      ans = [];
    const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
      sign = normal[axis] < 0 ? -1 : 1;
    while (idx.length > 3) {
      let cut = false;
      for (let q = 0; q < idx.length; q++) {
        let a = idx[(q + idx.length - 1) % idx.length],
          b = idx[q],
          c = idx[(q + 1) % idx.length];
        if (sign * turn(uv[a], uv[b], uv[c]) < 1e-12) continue;
        if (
          idx.some(
            (i) =>
              i !== a &&
              i !== b &&
              i !== c &&
              sign * turn(uv[a], uv[b], uv[i]) > 1e-10 &&
              sign * turn(uv[b], uv[c], uv[i]) > 1e-10 &&
              sign * turn(uv[c], uv[a], uv[i]) > 1e-10,
          )
        )
          continue;
        ans.push([a, b, c]);
        idx.splice(q, 1);
        cut = true;
        break;
      }
      if (!cut) {
        for (let i = 1; i + 1 < idx.length; i++) ans.push([idx[0], idx[i], idx[i + 1]]);
        return ans;
      }
    }
    ans.push(idx);
    return ans;
  }
  function geom(vertices, faces) {
    let out = [];
    for (const f of faces) {
      const points = f.map((i) => vertices[i]);
      for (const ix of f.length === 3 ? [[0, 1, 2]] : ear(points)) {
        let [a, b, c] = ix.map((i) => points[i]),
          n = unit(tri(a, b, c));
        for (let p of [a, b, c]) out.push(...p, ...n);
      }
    }
    return out;
  }
  function shell(a, b) {
    let n = a.length;
    const mesh = geom(a.concat(b), [
      a.map((_, i) => i).reverse(),
      b.map((_, i) => i + n),
      ...a.map((_, i) => [i, (i + 1) % n, ((i + 1) % n) + n, i + n]),
    ]);
    mesh.profile = { a, b };
    return mesh;
  }
  function loft(rings, sides = 12) {
    let v = [],
      f = [];
    for (const [y, x, z, w, d] of rings)
      for (let i = 0; i < sides; i++) {
        let a = ((i + 0.5) * 2 * Math.PI) / sides;
        v.push([x + w * Math.sin(a), y, z + d * Math.cos(a)]);
      }
    for (let j = 1; j < rings.length; j++)
      for (let i = 0; i < sides; i++) {
        let a = (j - 1) * sides + i,
          b = (j - 1) * sides + ((i + 1) % sides);
        f.push([a, b, b + sides, a + sides]);
      }
    f.push(
      Array.from({ length: sides }, (_, i) => sides - 1 - i),
      Array.from({ length: sides }, (_, i) => v.length - sides + i),
    );
    return geom(v, f);
  }
  function panel(points, depth) {
    const a = points.map(([x, y]) => [x, y, -depth / 2]),
      b = points.map(([x, y]) => [x, y, depth / 2]);
    return shell(a, b);
  }
  function box(w, h, d) {
    return panel(
      [
        [-w / 2, -h / 2],
        [w / 2, -h / 2],
        [w / 2, h / 2],
        [-w / 2, h / 2],
      ],
      d,
    );
  }
  const color = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  class Rig {
    constructor() {
      this.nodes = [];this.structureVersion=0;
      this.ids = new Map();
      this.geos = new Map();
    }
    add(id, parent, p = [0, 0, 0], geo = null, col = '#ffffff', name = id) {
      if (this.ids.has(id)) throw Error('Duplicate ' + id);
      const node = {
        id,
        parent,
        p,
        r: [0, 0, 0],
        s: [1, 1, 1],
        col,
        name,
        geo,
        world: I(),
        hidden: false,
      };
      this.ids.set(id, node);
      this.nodes.push(node);this.structureVersion++;
      return node;
    }
    remove(id) {
      this.nodes = this.nodes.filter((n) => n.id !== id);
      this.ids.delete(id);this.structureVersion++;
    }
    eval() {
      for (let n of this.nodes) {
        const old=n.lastTransform;
        if(!old || n.p.some((v,i)=>v!==old[i]) || n.r.some((v,i)=>v!==old[i+3]) || n.s.some((v,i)=>v!==old[i+6])){
          n.localMatrix=transform(n.p,n.r,n.s);n.lastTransform=[...n.p,...n.r,...n.s];
        }
        let m=n.localMatrix;
        n.world = n.parent ? mul(this.ids.get(n.parent).world, m) : m;
      }
    }
  }
  class RigidBatchList {
    constructor(variant=()=>0, releaseGeometry=()=>{}){
      this.variant=variant;this.releaseGeometry=releaseGeometry;
    }
  // A batch is an opt-in set of rigid siblings. Per-node animation or edits fall back to individual draws.
  buildBatches(rig){
    if(this.byMember)for(const b of new Set(this.byMember.values()))this.releaseGeometry(b.node.geo);
    const groups=new Map();
    for(const n of rig.nodes){
      if(!n.batchRigid||!n.geo||n.geo.dynamic||n.print||!n.parent)continue;
      const key=JSON.stringify([n.parent,n.mat,n.col,this.variant(n),n.noCast,n.stock]);
      if(!groups.has(key))groups.set(key,[]);groups.get(key).push(n);
    }
    this.byMember=new Map();
    for(const nodes of groups.values()){
      if(nodes.length<2)continue;
      const positions=[],uv=[],sources=[];
      for(const n of nodes){
        const m=transform(n.p,n.r,n.s);sources.push({node:n,geo:n.geo,key:[...n.p,...n.r,...n.s],col:n.col,mat:n.mat,parent:n.parent,variantKey:this.variant(n)});
        const a=[m[0],m[1],m[2]],b=[m[4],m[5],m[6]],c=[m[8],m[9],m[10]];
        const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
        const ca=cross(b,c),cb=cross(c,a),cc=cross(a,b),sign=Math.sign(a[0]*ca[0]+a[1]*ca[1]+a[2]*ca[2])||1;
        for(let i=0;i<n.geo.length;i+=6){
          const x=n.geo[i],y=n.geo[i+1],z=n.geo[i+2],nx=n.geo[i+3],ny=n.geo[i+4],nz=n.geo[i+5];
          for(let k=0;k<3;k++)positions.push(m[12+k]+a[k]*x+b[k]*y+c[k]*z);
          const normal=ca.map((v,k)=>v*nx+cb[k]*ny+cc[k]*nz),l=Math.hypot(...normal)||1;
          positions.push(...normal.map(v=>sign*v/l));
        }
        if(n.geo.vanes)for(const v of n.geo.vanes)uv.push(v);
      }
      const geometry=new Float32Array(positions);
      if(uv.length===positions.length/3)geometry.vanes=new Float32Array(uv);
      const batch={node:{...nodes[0],geo:geometry},sources,leader:nodes[0]};
      for(const n of nodes)this.byMember.set(n,batch);
    }
    this.batchedRig=rig;this.batchRevision=rig.structureVersion;
  }
  drawableNodes(rig){
    if(this.batchedRig!==rig||this.batchRevision!==rig.structureVersion)this.buildBatches(rig);
    const drawn=[],processed=new Set();
    const visible=n=>n.geo&&!n.hidden&&(rig.time??0)>=(n.visibleFrom??-Infinity);
    for(const n of rig.nodes){
      const b=this.byMember.get(n);
      if(!b){if(visible(n))drawn.push(n);continue;}
      if(processed.has(b))continue;processed.add(b);
      if(!b.sources.some(s=>visible(s.node)))continue;
      const valid=b.sources.every(({node,geo,key,col,mat,parent,variantKey})=>visible(node)&&node.batchRigid&&node.geo===geo&&node.col===col&&node.mat===mat&&node.parent===parent&&this.variant(node)===variantKey&&node.noCast===b.node.noCast&&node.p.every((v,i)=>v===key[i])&&node.r.every((v,i)=>v===key[i+3])&&node.s.every((v,i)=>v===key[i+6]));
      if(valid){b.node.world=rig.ids.get(b.node.parent).world;drawn.push(b.node);}
      else for(const {node} of b.sources)if(visible(node))drawn.push(node);
    }
    return drawn;
  }

  }
  class Track {
    constructor(keys = []) {
      this.keys = keys;
    }
    value(t) {
      if (!this.keys.length) return null;
      let k = this.keys;
      if (t <= k[0][0]) return [...k[0][1]];
      for (let i = 1; i < k.length; i++)
        if (t <= k[i][0]) {
          let a = k[i - 1],
            b = k[i],
            u = (t - a[0]) / (b[0] - a[0]);
          u = u * u * (3 - 2 * u);
          return a[1].map((x, j) => x + (b[1][j] - x) * u);
        }
      return [...k.at(-1)[1]];
    }
    set(t, v) {
      t = Math.round(t * 30) / 30;
      this.keys = this.keys.filter((k) => Math.abs(k[0] - t) > 0.01);
      this.keys.push([t, [...v]]);
      this.keys.sort((a, b) => a[0] - b[0]);
    }
  }
  function program(g, v, f) {
    let p = g.createProgram();
    for (const [type, src] of [
      [g.VERTEX_SHADER, v],
      [g.FRAGMENT_SHADER, f],
    ]) {
      let s = g.createShader(type);
      g.shaderSource(s, '#version 300 es\n' + src);
      g.compileShader(s);
      if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw Error(g.getShaderInfoLog(s));
      g.attachShader(p, s);
      g.deleteShader(s);
    }
    g.linkProgram(p);
    if (!g.getProgramParameter(p, g.LINK_STATUS)) throw Error(g.getProgramInfoLog(p));
    return p;
  }
  // Reuse a vertex only when every float sent to the shader has the same bits.
  // Keep triangle order, hard normals, UV seams, and the original precision.
  function compactTriangles(vertices, uv) {
    const count = vertices.length / 6;
    if (count < 96 || !Number.isInteger(count) || (uv && uv.length !== count * 2)) return null;
    const words = new Uint32Array(vertices.buffer, vertices.byteOffset, vertices.length);
    const marks = uv && new Uint32Array(uv.buffer, uv.byteOffset, uv.length);
    let capacity = 1;
    while (capacity < 2 * count) capacity *= 2;
    const bins = new Uint32Array(capacity), mask = capacity - 1;
    const source = new Uint32Array(count), indices = new Uint32Array(count);
    let unique = 0;
    function equal(a, b) {
      for (let k = 0; k < 6; k++) if (words[6*a+k] !== words[6*b+k]) return false;
      return !marks || (marks[a*2] === marks[b*2] && marks[a*2+1] === marks[b*2+1]);
    }
    for (let i = 0; i < count; i++) {
      let h = 2166136261;
      for (let k = 0; k < 6; k++) h = Math.imul(h ^ words[6*i+k], 16777619);
      if (marks) h = Math.imul(h ^ marks[i*2], 16777619) ^ marks[i*2+1];
      let slot = (h ^ (h >>> 16)) & mask;
      while (bins[slot] && !equal(source[bins[slot]-1], i)) slot = (slot + 1) & mask;
      if (!bins[slot]) {
        source[unique] = i;
        bins[slot] = ++unique;
      }
      indices[i] = bins[slot]-1;
    }
    const short = unique < 65536;
    const stride = uv ? 32 : 24;
    if (unique*stride + count*(short ? 2 : 4) >= count*stride) return null;
    const data = new Float32Array(unique*6), vane = uv && new Float32Array(unique*2);
    for (let i=0; i<unique; i++) {
      const j = source[i];
      for (let k=0; k<6; k++) data[6*i+k] = vertices[6*j+k];
      if (uv) { vane[i*2] = uv[j*2]; vane[i*2+1] = uv[j*2+1]; }
    }
    return {data, uv:vane, indices:short ? new Uint16Array(indices) : indices};
  }

  class Renderer {
    constructor(canvas) {
      const g = (this.g = canvas.getContext('webgl2', {
        antialias: true,
        alpha: false,
        preserveDrawingBuffer: true,
      }));
      if (!g) throw Error('需要 WebGL 2');
      this.canvas = canvas;
      this.cache = new Map();
      this.meshCache = new Map();
      this.body = program(
        g,
        `precision highp float;layout(location=0)in vec3 a;layout(location=1)in vec3 n;uniform mat4 m,vp;out vec3 N;void main(){N=transpose(inverse(mat3(m)))*n;gl_Position=vp*m*vec4(a,1.);}`,
        `precision highp float;in vec3 N;uniform vec3 tint;layout(location=0)out vec4 c;layout(location=1)out vec4 normal;void main(){vec3 n=normalize(N)*(gl_FrontFacing?1.:-1.);float light=dot(n,normalize(vec3(-.45,.8,.78)));float band=mix(.76,.93,smoothstep(-.18,-.12,light))+ .11*smoothstep(.49,.56,light);c=vec4(tint*band,1.);normal=vec4(n*.5+.5,1.);}`,
      );
      this.screen = program(
        g,
        `out vec2 uv;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,0.,1.);}`,
        `precision highp float;in vec2 uv;out vec4 c;uniform sampler2D image,normals,depth;uniform vec2 texel;uniform float nearD,farD,isOrtho;float z(vec2 p){float d=texture(depth,p).r;return mix(nearD*farD/(farD-d*(farD-nearD)),nearD+d*(farD-nearD),isOrtho);}void main(){vec3 base=texture(image,uv).rgb;float mid=z(uv),e=0.;vec3 n=texture(normals,uv).rgb;for(int i=0;i<4;i++){vec2 delta=vec2(i==0?1.:i==1?-1.:0.,i==2?1.:i==3?-1.:0.)*texel;if(texture(normals,uv).a<.1&&texture(normals,uv+delta).a<.1)continue;float q=z(uv+delta);float d=abs(q-mid);e=max(e,smoothstep(.028,.15,d)*.82);if(mid<75.&&q<75.)e=max(e,smoothstep(.36,.80,length(n-texture(normals,uv+delta).rgb))*.46);}c=vec4(mix(base,vec3(.061,.058,.089),.07*e),1.);}`,
      );
      this.u = {};
      for (const [p, ks] of [
        [this.body, ['m', 'vp', 'tint']],
        [this.screen, ['image', 'normals', 'depth', 'texel', 'isOrtho', 'nearD', 'farD']],
      ])
        for (let k of ks) this.u[k] = g.getUniformLocation(p, k);
      this.fb = g.createFramebuffer();
      this.emptyVAO = g.createVertexArray();
      this.textures = [];
      this.w = 0;
      this.h = 0;
    }
    resize(w, h) {
      const g = this.g;
      if (this.w === w && this.h === h) return;
      this.w = this.canvas.width = w;
      this.h = this.canvas.height = h;
      g.bindFramebuffer(g.FRAMEBUFFER, this.fb);
      for (const t of this.textures) g.deleteTexture(t);
      this.textures = [];
      for (let i = 0; i < 3; i++) {
        const t = g.createTexture();
        g.bindTexture(g.TEXTURE_2D, t);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
        g.texImage2D(
          g.TEXTURE_2D,
          0,
          i === 2 ? g.DEPTH_COMPONENT24 : g.RGBA8,
          w,
          h,
          0,
          i === 2 ? g.DEPTH_COMPONENT : g.RGBA,
          i === 2 ? g.UNSIGNED_INT : g.UNSIGNED_BYTE,
          null,
        );
        g.framebufferTexture2D(
          g.FRAMEBUFFER,
          i === 2 ? g.DEPTH_ATTACHMENT : g.COLOR_ATTACHMENT0 + i,
          g.TEXTURE_2D,
          t,
          0,
        );
        this.textures.push(t);
      }
      g.drawBuffers([g.COLOR_ATTACHMENT0, g.COLOR_ATTACHMENT1]);
      if (g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE)
        throw Error('画布初始化失败');
      this.prepareCoverage(w,h);
    }

    // Render the offscreen G-buffer with real coverage samples, then resolve it for postprocessing.
    prepareCoverage(w,h) {
      const g=this.g;
      if(this.multisampleBuffers)for(const r of this.multisampleBuffers)g.deleteRenderbuffer(r);
      if(this.multisampleFB)g.deleteFramebuffer(this.multisampleFB);
      this.multisampleFB=null;this.multisampleBuffers=[];
      const preferred=this.coverageSamples ?? (w*h>2560*1440?2:4);
      if(preferred<2){this.actualSamples=1;return;}
      const color=g.getInternalformatParameter(g.RENDERBUFFER,g.RGBA8,g.SAMPLES);
      const depth=g.getInternalformatParameter(g.RENDERBUFFER,g.DEPTH_COMPONENT24,g.SAMPLES);
      this.actualSamples=Math.max(1,...Array.from(color).filter(n=>n<=preferred&&depth.includes(n)));
      if(this.actualSamples===1)return;
      this.multisampleFB=g.createFramebuffer();g.bindFramebuffer(g.FRAMEBUFFER,this.multisampleFB);
      for(const [fmt,attachment] of [[g.RGBA8,g.COLOR_ATTACHMENT0],[g.RGBA8,g.COLOR_ATTACHMENT1],[g.DEPTH_COMPONENT24,g.DEPTH_ATTACHMENT]]){
        const rb=g.createRenderbuffer();this.multisampleBuffers.push(rb);g.bindRenderbuffer(g.RENDERBUFFER,rb);
        g.renderbufferStorageMultisample(g.RENDERBUFFER,this.actualSamples,fmt,w,h);
        g.framebufferRenderbuffer(g.FRAMEBUFFER,attachment,g.RENDERBUFFER,rb);
      }
      g.drawBuffers([g.COLOR_ATTACHMENT0,g.COLOR_ATTACHMENT1]);
      if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE){
        this.actualSamples=1;g.deleteFramebuffer(this.multisampleFB);this.multisampleFB=null;
        for(const rb of this.multisampleBuffers)g.deleteRenderbuffer(rb);this.multisampleBuffers=[];
      }
      g.bindFramebuffer(g.FRAMEBUFFER,this.fb);
    }
    resolveCoverage(){
      if(!this.multisampleFB)return;
      const g=this.g;
      g.bindFramebuffer(g.READ_FRAMEBUFFER,this.multisampleFB);
      g.bindFramebuffer(g.DRAW_FRAMEBUFFER,this.fb);
      for(let i=0;i<2;i++){
        g.readBuffer(g.COLOR_ATTACHMENT0+i);
        g.drawBuffers(i===0?[g.COLOR_ATTACHMENT0]:[g.NONE,g.COLOR_ATTACHMENT1]);
        const mask=g.COLOR_BUFFER_BIT|(i===0?g.DEPTH_BUFFER_BIT:0);
        g.blitFramebuffer(0,0,this.w,this.h,0,0,this.w,this.h,mask,g.NEAREST);
      }
      g.drawBuffers([g.COLOR_ATTACHMENT0,g.COLOR_ATTACHMENT1]);
    }

    meshEntry(mesh) {
      const g=this.g;
      let entry=this.meshCache.get(mesh);
      if (entry) {
        if (mesh.dynamic && entry.revision !== mesh.revision) {
          g.bindBuffer(g.ARRAY_BUFFER,entry.buffer);
          g.bufferSubData(g.ARRAY_BUFFER,0,mesh instanceof Float32Array ? mesh : new Float32Array(mesh));
          entry.revision=mesh.revision;
        }
        return entry;
      }
      const data=mesh instanceof Float32Array ? mesh : new Float32Array(mesh);
      const uv=mesh.vanes && (mesh.vanes instanceof Float32Array ? mesh.vanes : new Float32Array(mesh.vanes));
      const packed=!mesh.dynamic && compactTriangles(data,uv);
      entry={vao:g.createVertexArray(),buffer:g.createBuffer(),count:data.length/6,revision:mesh.revision};
      g.bindVertexArray(entry.vao);
      g.bindBuffer(g.ARRAY_BUFFER,entry.buffer);
      g.bufferData(g.ARRAY_BUFFER,packed ? packed.data : data,mesh.dynamic ? g.DYNAMIC_DRAW : g.STATIC_DRAW);
      for(let i=0;i<2;i++){
        g.enableVertexAttribArray(i);
        g.vertexAttribPointer(i,3,g.FLOAT,false,24,i*12);
      }
      if(uv){
        entry.uv=g.createBuffer();g.bindBuffer(g.ARRAY_BUFFER,entry.uv);
        g.bufferData(g.ARRAY_BUFFER,packed ? packed.uv : uv,g.STATIC_DRAW);
        g.enableVertexAttribArray(2);g.vertexAttribPointer(2,2,g.FLOAT,false,0,0);
      }
      if(packed){
        entry.index=g.createBuffer();
        g.bindBuffer(g.ELEMENT_ARRAY_BUFFER,entry.index);
        g.bufferData(g.ELEMENT_ARRAY_BUFFER,packed.indices,g.STATIC_DRAW);
        entry.indexType=packed.indices instanceof Uint16Array ? g.UNSIGNED_SHORT : g.UNSIGNED_INT;
      }
      this.meshCache.set(mesh,entry);
      return entry;
    }
    drawMesh(mesh) {
      const g=this.g, entry=this.meshEntry(mesh);
      g.bindVertexArray(entry.vao);
      if(entry.index)g.drawElements(g.TRIANGLES,entry.count,entry.indexType,0);
      else g.drawArrays(g.TRIANGLES,0,entry.count);
    }
    release(geo) {
      const entry=this.meshCache.get(geo);
      if(entry){
        this.g.deleteVertexArray(entry.vao);
        for(const buffer of [entry.buffer,entry.uv,entry.index])if(buffer)this.g.deleteBuffer(buffer);
        this.meshCache.delete(geo);
      }
      let item = this.cache.get(geo);
      if (item) {
        this.g.deleteVertexArray(item[0]);
        this.g.deleteBuffer(item[1]);if(item[4])this.g.deleteBuffer(item[4]);
        this.cache.delete(geo);
      }
    }
    draw(rig, cam, bg = '#e6e1d6') {
      const g = this.g;
      rig.eval();
      g.viewport(0, 0, this.w, this.h);
      g.bindFramebuffer(g.FRAMEBUFFER, this.multisampleFB || this.fb);
      g.enable(g.DEPTH_TEST);
      g.clearBufferfv(g.COLOR, 0, new Float32Array([...color(bg), 1]));
      g.clearBufferfv(g.COLOR, 1, new Float32Array([0.5, 0.5, 0.5, 1]));
      g.clear(g.DEPTH_BUFFER_BIT);
      g.useProgram(this.body);
      g.uniformMatrix4fv(
        this.u.vp,
        false,
        mul(projection(this.w / this.h, cam.span, !cam.ortho), look(cam.eye, cam.at)),
      );
      for (const n of rig.nodes) {
        if (!n.geo || n.hidden) continue;
        g.uniformMatrix4fv(this.u.m, false, n.world);
        g.uniform3fv(this.u.tint, color(n.col));
        this.drawMesh(n.geo);
      }
      this.resolveCoverage();g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.disable(g.DEPTH_TEST);
      g.bindVertexArray(this.emptyVAO);
      g.useProgram(this.screen);
      for (let i = 0; i < 3; i++) {
        g.activeTexture(g.TEXTURE0 + i);
        g.bindTexture(g.TEXTURE_2D, this.textures[i]);
        g.uniform1i(this.u[['image', 'normals', 'depth'][i]], i);
      }
      g.uniform2f(this.u.texel, 1.12 / this.w, 1.12 / this.h);
      g.uniform1f(this.u.nearD, 0.04);
      g.uniform1f(this.u.farD, 100);
      g.uniform1f(this.u.isOrtho, +!!cam.ortho);
      g.drawArrays(g.TRIANGLES, 0, 3);
    }
  }
  return {
    I,
    mul,
    look,
    projection,
    transform,
    geom,
    shell,
    loft,
    box,
    panel,
    Renderer,
    Rig,
    Track,
    RigidBatchList,
  };
})();
// Offline shot evaluators share the exact same graph and transform conventions.
if (typeof module !== 'undefined' && module.exports) module.exports = E;
