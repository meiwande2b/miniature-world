'use strict';
// Character motion in world metres. Every input is a goal, never an independently
// keyed elbow or knee. Persistent states are local to one ordered evaluation.
const Perform4=((R,A,F,B,T,C,Spacing)=>{
 const {I,X,Y,Z,O,D,vec,sub,mix,scale,lerp,clamp,unit,dot,cross,dist,len,sign,sides,step,weight,mul,rotate,axis,euler,inv,blend,handFrame,orient,limb,swivel,spin,point,end,compile,fingers,fingerTip,bindPose,center,fk}=R;
 const labels={stride:'田径 · 直道跑',duet:'错步 · 双人排练',flow:'人体轨迹 · 走停转向',salute:'敬礼',console:'双手握持',button:'食指按键',meet:'邀请与回应',rail:'滑行与失重',keys:'目标关键帧',landmark:'轨迹重定向',source:'保留原动作'};
 labels.stance='站姿 · 自由目标';
 const roles=['stride','salute','console','button','meet','rail','landmark','flow','duet','stance'];
 const frameAt=(u,f,fps=30)=>((f-(u.performance?.start||0))/fps)*(u.performance?.rate||1);
 const ease=(a,b,t)=>step(a,b,t);
 const pulse=(t,c,w)=>Math.exp(-((t-c)**2)/(w*w));
 const blend3=(a,b,c,u,v)=>mix(mix(a,b,u),c,v);
 const arc=(start,mid,finish,t)=>mix(mix(start,mid,t),mix(mid,finish,t),t);
 const v3=(a,x=1)=>scale(a,x);
 const angles=(a,b,c)=>euler(a*D,b*D,c*D);
 const lsum=(r,s)=>{let d=compile(r).dim;return d['upperarm_'+s]+d['lowerarm_'+s]};
 const palm=(r,s)=>scale(sub(r.head['middle_01_'+s]||r.tail['hand_'+s],r.head['hand_'+s]),.63);
 function contact(r,p,s,which='wrist'){
  const h='hand_'+s;
  if(which==='palm')return point(p,h,palm(r,s));
  if(which==='wrist')return p[h].p;
  return fingerTip(r,p,s,which)
 }
 const yawOf=u=>axis(Z,(u.yaw||0)*D);
 const profile=u=>u.performance||{mode:'source'};
 function context(r,u,fps){
  const spec=profile(u),y=yawOf(u),{scale:H,dim}=compile(r);
  const local=(v=O)=>vec(u.position,rotate(y,v));
  const ctx={r,u,y,local,H,spec,fps,dim,previous:{},goalTrack:{},hair:[],fore:{},pad:{},arm:{}};
  if(spec.continuity!==false)ctx.motion=R.motionState();
  for(let s of sides){
   ctx.arm[s]=lsum(r,s);
   ctx.pad[s]=-(r.soles?.[s]?.length?Math.min(...r.soles[s].map(v=>v[2])):-r.head['foot_'+s][2]);
   const raw=spec.targets?.[s];
   const tr=raw?.basis?(typeof Casting4!=='undefined'?Casting4:require('./casting.js')).fit(raw,r,s):raw;
   if(tr?.keys?.length){
    ctx.goalTrack[s]={...tr,at:A.trajectory(tr.keys.map(k=>[k.frame,...k.position,...(k.pole||[0,sign(s)*.42,.97]),k.weight??1,k.curl??.1,k.spread??.025]))}
    if(tr.hold||tr.surface){
     if(!ctx.motion||spec.mode==='stride')throw Error('该模式未启用受力目标');
     R.compliance().check(tr);
     if(tr.hold)ctx.goalTrack[s].forceAt=A.trajectory(tr.keys.map(k=>[k.frame,...(k.force||tr.hold.force||O)]))
    }
   }
  }
  if(spec.gaze?.keys?.length)ctx.gaze=A.trajectory(spec.gaze.keys.map(k=>[k.frame,...k.position,k.weight??1]));
  if(spec.mode==='landmark')ctx.input=A.landmarkSource(spec.source||(typeof SALUTE4==='undefined'?null:SALUTE4));
  if(spec.mode==='stance')ctx.stance=R.compliance().stance(ctx,F);
  return ctx
 }
 // A rail is a moving support until the seam fails. The pelvis retains
 // horizontal speed and falls under gravity. Foot plants resume on the lower deck.
 function railState(c,t){
  const {spec,H}=c;
  const at=spec.breakAt??1.64,z=spec.drop??.69,speed=spec.speed??1.72;
  const d=t-at,v0=.14,gravity=9.81,flight=(v0+Math.sqrt(v0*v0+2*gravity*z))/gravity;
  const after=d-flight;
  const impact=after>=0,air=d>=0&&!impact;
  const x0=-speed*at*.51;
  const braking=.66;
  const rec=spec.exit&&spec.exit!=='legacy'?F.recovery(after,flight*gravity-v0,speed,spec.exit):null;
  const x=x0+speed*Math.min(t,at+flight)+(rec?rec.distance:after>0?speed*braking*(1-Math.exp(-after/braking)):0);
  const phase=4.61*(t-Math.max(0,after)+(rec?rec.distance/speed:Math.max(0,after)))+.42;
  const side=.014*H*Math.sin(phase);
  const high=d<0?z:Math.max(0,z+v0*d-.5*gravity*d*d);
  const bend=.103+.021*Math.sin(phase-.42)+.095*weight(d,-.22,-.02,.025,.19)
        -.057*weight(d,.05,.17,flight-.09,flight+.018)+(rec?rec.offset-(rec.follow?.003:.064)*rec.settle:
         .23*pulse(after,.127,.119)*step(-.055,.07,after)-.064*step(.18,.98,after));
  return {at,z,speed,flight,after,impact,air,d,x,side,high,bend,top:d<0?z:0,x0,braking,phase,rec}
 }
 function performance(c,f,source,sequence=null){
  const {spec,u,y,H,r}=c,t=frameAt(u,f,c.fps),kind=spec.mode;
  const native=kind==='source'||kind==='keys';
  const data={t,f,kind,native,feet:{},targets:[],checks:[],shapes:{},events:[],props:[],arms:{},context:c};
  if(kind==='stride'){
   (typeof Stride4!=='undefined'?Stride4:require('./stride.js')).pose(c,data,sequence);
   return data
  }
  if(kind==='duet'){if(spec.routine)C.compose(c,data);else T.pose(c,data);return data}
  if(kind==='flow'){
   B.compose(c,data,spec.source||(typeof BODY4!=='undefined'?BODY4:null));
   return data
  }
  if(native){
   data.p=source||bindPose(r,u.position,y);
   data.twist=0;
   return data
  }
  const strength=spec.body??1;
  const side=sign(spec.side||'r'),breath=Math.sin(t*3.44-.34),phase=Math.sin(t*2.1);
  let shift=.005*phase,advance=.004*breath,px=0,py=0,h=.015,ground=0;
  let hips=1.5,flex=0,tilt=-1.4,chest=-2,lean=1,sway=1.2,headYaw=3,headPitch=1,headRoll=-1;
  let blink=pulse(t,.283,.045)+pulse(t,2.31,.047),smile=.072,focus=.2;
  if(kind==='salute'||kind==='landmark'){
   const pre=weight(t,.04,.32,.32,.61),v=weight(t,.27,.971,1.72,2.395);
   const settle=pulse(t,.995,.096),back=weight(t,1.69,2.125,2.17,2.64);
   data.lift=v;data.pre=pre;data.returning=back;
   shift+=side*(.022*pre-.02*v+.011*back);advance+=.013*pre-.009*v;
   hips=side*(-2.2+4.4*v);flex=1.9*pre;tilt=side*(1.78-1.6*v);
   chest=side*(3.3-9.6*v-3.2*pre+2.7*back);lean=2.8+2.1*pre-4.4*v-.55*settle;
   sway=side*(-1.3+3.1*v-.67*settle);h+=.014*pre-.007*v+.005*back;
   headYaw=-side*(11-13*step(.11,.62,t)+2.7*step(1.21,1.65,t)+8*step(1.88,2.56,t));
   headPitch=3.5-5*step(.26,.8,t)+2.7*pulse(t,1.44,.158)+2*step(1.91,2.37,t);
   headRoll=-side*(1.7-3*step(.3,.86,t)+1.5*back);
   smile=.065+.23*step(.82,1.36,t)+.09*step(1.77,2.55,t);focus=.35-.24*step(.51,1.53,t)
  }else if(kind==='console'){
   const up=weight(t,1.045,1.65,2.37,2.93),lift=weight(t,.34,.82,.93,1.68);
   const release=spec.release===false?0:weight(t,1.205,1.88,2.16,2.79);
   Object.assign(data,{up,lift,release});
   advance+=.014*(1-up);shift-=.024*up;
   hips=3.1;chest=-5.2+9*up;lean=7.7-7.1*up;sway=1.7-3.5*up;
   headPitch=23.2-24.2*up+1.1*lift;headYaw=-3+12*up;headRoll=1.3+3.8*up;
   blink=pulse(t,1.163,.047)+pulse(t,2.53,.046);smile=.11+.36*step(1.39,1.95,t);focus=.48-.41*up
  }else if(kind==='button'){
   const reach=weight(t,.29,1.07,1.65,2.48),press=weight(t,1.15,1.34,1.55,1.758);
   Object.assign(data,{reach,press});
   advance+=.05*reach;shift+=side*.02*reach;h+=.038*reach;
   hips=side*(3-7*reach);chest=side*(2-14*reach);lean=3.6+9*reach+2.34*press;
   sway=side*(-2.34*reach);headYaw=side*(8+9*reach);headPitch=9+14*weight(t,.04,.51,1.6,2.25);
   blink=pulse(t,.21,.042)+pulse(t,1.995,.052);smile=.073+.34*step(1.46,2.26,t)

  }else if(kind==='meet'){
   const lead=spec.lead!==false,reach=weight(t,lead?.176:.651,lead?.975:4/3,1.452,lead?2.433:2.287);
   const touch=weight(t,1.301,1.43,1.451,1.744);
   data.reach=reach;data.touch=touch;data.lead=lead;
   const notice=step(lead?.02:.34,lead?.48:.79,t);
   const recoil=pulse(t,lead?1.556:1.498,.129);
   advance+=(.047+(c.stageReach||0))*reach-.014*recoil;shift+=side*(.019*reach-.004*touch);
   h+=.012*weight(t,lead?.08:.481,lead?.292:.71,lead?.348:.829,lead?.638:1.122)-.008*reach+.012*recoil;
   hips=side*(3.2-9*reach);tilt=side*(1.3-3.42*reach);
   chest=side*(4-18*reach+2.9*recoil);lean=1.7+(lead?5.7:7.2)*reach-2.2*recoil;
   headYaw=-side*(11*(1-notice)+3*reach);headPitch=2+7*weight(t,.42,.95,1.15,1.57);
   blink=pulse(t,lead?.16:.52,.044)+pulse(t,2.28,.05);
   focus=.16*(1-notice);smile=.14+.6*step(lead?.22:.58,1.59,t);
   data.shapes.squint=.136*smile;data.shapes.jaw=.075+.153*pulse(t,1.71,.433);
   data.shapes.part=.162+.31*step(.377,1.451,t)
  }else if(kind==='rail'){
   const q=data.rail=railState(c,t),{d,after}=q;
   const bank=Math.sin(q.phase),alarm=weight(d,.02,.24,.42,.92);
   const bounce=q.rec?q.rec.load:weight(after,-.042,.136,.14,.565);
   px=q.x;py=q.side;ground=q.high;
   advance=-.038-.031*bank-.066*bounce;shift=.058*bank-.024*alarm;h=q.bend;
   hips=8+6*bank-19*alarm;flex=3.4+8.6*bounce;tilt=3.6*bank;
   chest=-9-8*bank+23*alarm;lean=14+4*bank-25*alarm+29*bounce-(q.rec&&!q.rec.follow?10*q.rec.settle:0);sway=9*bank-4.1*alarm;
   headYaw=-4+7*bank;headPitch=7+17*weight(d,-.3,-.04,.45,.91)+5*bounce;headRoll=2*bank;
   blink=pulse(t,.41,.043)+pulse(after,.07,.043);smile=.103*(1-alarm);focus=.29+.41*bounce;
   Object.assign(data.shapes,{wide:.78*alarm,jaw:.182*alarm,part:.58*alarm,worried:.41*alarm,strain:.43*bounce});
   Object.assign(data,{bank,alarm,bounce})
  }
  const at=c.local([px,py,ground]),p=data.p=bindPose(r,at,y);
  data.origin=at;
  const world=(a,b,d)=>mul(y,angles(a*strength,b*strength,d*strength));
  p.pelvis.p=vec(p.pelvis.p,rotate(y,[advance*H*strength,shift*H*strength,-h*H]));
  p.pelvis.R=world(hips,flex,tilt);
  for(const [k,w] of [['spine_01',.32],['spine_02',.69],['spine_03',1]]){
   p[k].R=world(lerp(hips,chest,w),lerp(flex,lean-.68*breath,w),lerp(tilt,sway,w))
  }
  for(let s of sides){
   const lead=s===(spec.side||'r');
   const drive=(data.lift||data.reach||0)*(lead?1:-.26);
   const root=p.spine_03.R;
   p['clavicle_'+s].R=mul(root,angles(-sign(s)*3.8*drive,.58*breath,sign(s)*(1.56*drive+.44*breath)));
   for(const k of ['upperarm_','lowerarm_','hand_'])p[k+s].R=p['clavicle_'+s].R
  }
  p.head.R=world(headYaw,headPitch,headRoll);
  p.neck_01.R=blend(p.spine_03.R,p.head.R,.52);
  for(const name of r.names)if(name.startsWith('eye_')||name.startsWith('tail_'))p[name].R=p.head.R;
  fk(r,p);
  if(c.stance)c.stance(data);
  Object.assign(data.shapes,{blink:clamp(blink),smile,focus,breath:.52+.344*breath,brow:.115+.267*smile});
  return data
 }
 function legs(c,d){
  const {p,feet,rail:q,kind,t}=d,{r,y,local,H,previous,spec}=c;
  if(d.directed)return C.legs(c,d);
  if(d.steps)return F.fit(c,d);
  const poses={},heel=kind==='button'?.09:kind==='meet'?.075:.033;
  let correction=0;
  for(const s of sides){
   const a=sign(s),side=spec.side||'r',front=side===s?1:-1,ground=q?.high||0;
   const boot='foot_'+s,knee='calf_'+s;
   const sep=Math.abs(r.head['thigh_'+s][1])+.039*H;
   let x=r.head[boot][0]+heel*front*H,y0=sep*a,z=ground+c.pad[s];
   let turn=a*6.25, pitch=0;
   if(q){
    x+=q.x+front*.191*H;y0=a*.123*H;
    turn=3.3*a;
    const tuck=weight(q.d,.03,.224,q.flight-.115,q.flight+.003);
    if(q.air){
     x+=front*.063*tuck*H;
     z+=(front===1?.113:.058)*tuck*H;pitch=(front===1?-8:12)*tuck
    }else{
     const xpin=local([0,y0,q.top]);
     feet[s]={mode:'rail',point:xpin,tangent:rotate(y,X),halfWidth:0,z:c.u.position[2]+q.top}
    }
   }else feet[s]={name:'ground',z:c.u.position[2]};
   const target=local([x,y0,z]),A=p['thigh_'+s].p,L=(c.dim['thigh_'+s]+c.dim[knee])*.99943;
   const vertical=Math.sqrt(Math.max(.01,L*L-(target[0]-A[0])**2-(target[1]-A[1])**2));
   correction=Math.max(correction,A[2]-target[2]-vertical);
   poses[s]={target,pole:vec(A,rotate(y,[.53,a*.065,-.31])),R:mul(y,angles(turn,pitch,0))}
  }
  if(correction>0)R.shift(r,p,'pelvis',[0,0,-correction]);
  for(const s of sides){
   const ball='ball_'+s,q=poses[s];
   const fit=previous['leg_'+s]=limb(r,p,s,q,previous['leg_'+s],true);
   p[ball].R=q.R;fk(r,p,'foot_'+s);
   d.shapes['bend_'+s]=clamp((fit.angle-6)/94);
   d.shapes['hem_'+s]=clamp((fit.angle-12)/84)
  }
 }
 function eyePoint(c,d){
  const {p}=d;
  return p.eye_r&&p.eye_l?mix(p.eye_r.p,p.eye_l.p,.5):point(p,'head',[.073*c.H,0,.047*c.H])
 }
 function look(c,d,target,weight=1,lock=false){
  if(weight<=0)return;
  const {p}=d,{r,y}=c;
  const v=rotate(inv(y),sub(target,eyePoint(c,d)));
  const yaw=Math.atan2(v[1],v[0])/D,pitch=-Math.atan2(v[2],Math.hypot(v[0],v[1]))/D;
  const after=mul(y,angles(clamp(yaw*.78,-68,68),clamp(pitch*.69,-32,44),0));
  const head=blend(p.head.R,after,weight*.786);
  orient(r,p,'neck_01',blend(p.neck_01.R,head,weight*.26));
  orient(r,p,'head',head);
  let err=0;
  for(const s of sides){
   const eye=p['eye_'+s];if(!eye)continue;
   const dir=unit(sub(target,eye.p)),v=rotate(inv(head),dir),limit=24*D;
   const gaze=mul(head,euler(clamp(Math.atan2(v[1],v[0]),-limit,limit),clamp(-Math.asin(clamp(v[2],-1,1)),-limit,limit),0));
   eye.R=blend(head,gaze,weight);
   err=Math.max(err,Math.acos(R.unitDot(dir,rotate(eye.R,X)))/D)
  }
  if(lock&&weight>.99&&p.eye_l)d.checks.push(['gaze','head',err])
 }
 function idle(c,d,s){
  const {r,y,H,arm}=c,{p,t}=d,a=sign(s),swing=.013*Math.sin(3.06*t+a)*H;
  const U=p['upperarm_'+s].p,body=p.spine_03.R;
  return {target:vec(U,rotate(y,[.061*H+swing,.092*H*a,-.906*arm[s]])),
    pole:vec(U,rotate(body,[-.185*H,a*.143*H,-.37*H])),R:mul(y,handFrame(r,s,[.16,a*.034,-.98],[.03,-a,.018])),
    curl:.24+.047*Math.sin(t*2.39+a),spread:.052}
 }

 // Move the wrist by the exact length of the final finger chain in its
 // current articulation. This also works for a hand with a different palm size.
 function tipOffset(c,d,s,cmd,which){
  if(which==='wrist')return O;
  const {r}=c,{p}=d,h='hand_'+s;
  if(which==='palm')return rotate(cmd.R,palm(r,s));
  const scratch=Object.create(null);
  for(const k of compile(r).tree[h])scratch[k]={p:p[k].p.slice(),R:p[k].R.slice()};
  orient(r,scratch,h,cmd.R);fingers(r,scratch,s,cmd);
  return sub(contact(r,scratch,s,which),scratch[h].p)
 }
 function salute(c,d,s,cmd){
  const {r,y,H,arm}=c,{p,t,pre,lift,returning}=d,a=sign(s);
  const U=p['upperarm_'+s].p,head=p.head.R,eye=p['eye_'+s];
  const target=eye?vec(eye.p,rotate(head,[.014*H,.038*a*H,.026*H])):point(p,'head',[.085*H,.071*a*H,.066*H]);
  const R1=mul(head,handFrame(r,s,[-.251,-a*.955,.348],[-.087,-a*.077,-1]));
  const fix={R:R1,curl:.012,thumb:[.302,.37,.185],spread:.004};
  const goal=sub(target,tipOffset(c,d,s,fix,'index'));
  const pivot=vec(U,rotate(y,[.397*H,.217*a*H,-.28*arm[s]]));
  const x=vec(cmd.target,rotate(y,[-.03*pre*H,a*.022*pre*H,.047*pre*H]));
  cmd.target=arc(x,vec(pivot,rotate(y,[returning*.028,.057*returning*a,-.045*returning])),goal,lift);
  const hint=vec(U,rotate(y,[.061*H,a*.537*H,.011*H]));
  cmd.pole=mix(cmd.pole,hint,weight(t,.224,.815,1.851,2.493));
  cmd.R=blend(cmd.R,R1,step(.04,.864,lift));
  cmd.curl=lerp(cmd.curl,fix.curl,step(.019,.81,lift));cmd.spread=lerp(cmd.spread,.004,lift);
  cmd.thumb=[lerp(.186,.302,lift),.37,.185];
  if(lift>.99999)cmd.pin={desired:target,which:'index',type:'salute'}
 }
 function device(c,d){
  const {r,y,H,local}=c,{p,t,up,release,lift}=d;
  const k=H*.44+len(palm(r,'r'))/.073*.56,base=p.spine_02.p,arm=Math.min(c.arm.l,c.arm.r);
  // Local X exits the back of the screen, Y follows its width and Z its height.
  const origin=vec(base,rotate(y,[.681*arm,.025*release*k,.092*H+.043*lift*H-.044*up*H]));
  const R=mul(y,angles(1.5-6*release,19-6*up+3*lift,2-7*release+1.1*Math.sin(t*3)));
  const width=.244*k;
  const tap=weight(t,.359,.49,.562,.662)+weight(t,.748,.824,.91,1.072);
  d.device={origin,R,width,tap,k};
  d.props.push({type:'pad',pose:[...origin,...R],size:k,tap});
  return d.device
 }
 function consoleGrip(c,d,s,cmd){
  const {r,H,y}=c,{p,t,release}=d;
  const a=sign(s),U=p['upperarm_'+s].p,{origin,R,width,k,tap}=d.device;
  const grip=vec(origin,rotate(R,[.001,a*(width*.5+.0185*k),-.019*k]));
  const close=1-(s==='r'?release:0);
  const facing=mul(R,handFrame(r,s,[.91,-a*.138,.387],[-.18,-a*.98,-.063]));
  const hand={R:facing,curl:.895,spread:.031};
  const wrist=sub(grip,tipOffset(c,d,s,hand,'palm'));
  const rest=vec(wrist,rotate(y,[-.04*k,.16*a*k,-.1*k]));
  const wave=c.spec.greet&&s==='r'?weight(t,1.36,1.78,2.15,2.55):0;
  const sweep=Math.sin((t-1.67)*15)*wave;
  const away=vec(U,rotate(y,[(.31-.028*wave)*k,(.118*a+.038*sweep)*k,(.015+.069*wave)*k]));
  cmd.target=arc(wrist,rest,away,1-close);
  const hint=vec(U,rotate(y,[-.185*H,a*.165*H,-.52*H]));
  cmd.pole=mix(hint,vec(U,rotate(y,[-.047*H,a*.35*H,-.36*H])),1-close);
  cmd.R=blend(facing,mul(y,handFrame(r,s,[.34-.119*wave,-a*(.55-.383*wave)+.23*sweep,.79],[1,-a*.29,-.12])),1-close);
  cmd.curl=lerp(.148-.094*wave,hand.curl,close);cmd.index=lerp(.034,.708,close);cmd.spread=lerp(.145,.031,close);
  cmd.thumb=[lerp(.15,.583+(s==='r'?.176*tap:0),close),.229+(s==='r'?.51*tap:0),.212];
  cmd.thumbGoal={target:vec(origin,rotate(R,[(-.029+(s==='r'?tap*.007:0))*k,a*.082*k,.007*k])),
   pole:vec(origin,rotate(R,[-.132*k,a*.119*k,.047*k])),weight:step(.18,.973,close)};
  if(close>.99999)cmd.pin={desired:grip,which:'palm',type:'grip'}
 }
 function button(c,d,s,cmd){
  const {r,H,y,local,spec}=c,{p,t,reach,press}=d,a=sign(s);
  const U=p['upperarm_'+s].p;
  const high=r.head.pelvis[2]+.082*H;
  const pos=local(spec.position||[c.arm[s]*.87,.201*a*H,high]);
  const surface=vec(pos,Z,-.013*H*press-.00029*H);
  const goal=surface.slice();
  d.button={pos,goal};
  d.props.push({type:'button',pose:[...pos,...y],size:H,height:pos[2]-c.u.position[2],press});
  const flex=.891-.068*press;
  const fix={R:mul(y,handFrame(r,s,[.79,.038*a,-.627],[-.594,-.163*a,-.776])),
     spread:.044,curl:flex,index:[.021,.117,.064],thumb:[.31,.26,.38]};
  const gap=typeof Surface4==='undefined'?.002*H:Surface4.pad(c,s,fix,Z,'index');
  goal[2]+=gap+.00019;
  const desired=sub(goal,tipOffset(c,d,s,fix,'index'));
  const from=vec(U,rotate(y,[.207*H,.081*a*H,-.325*H]));
  const aim=vec(desired,rotate(y,[-.053*H,.027*a*H,.177*H]));
  const base=mix(cmd.target,from,weight(t,.05,.541,2.043,2.572));
  cmd.target=arc(base,aim,desired,reach);
  cmd.pole=vec(U,rotate(y,[.007*H,.211*a*H,-.47*H]));
  const ready=weight(t,.195,.79,1.824,2.43);
  cmd.R=blend(cmd.R,fix.R,ready);cmd.curl=lerp(cmd.curl,flex,ready);
  cmd.index=fix.index.map(v=>lerp(.217,v,ready));cmd.thumb=fix.thumb;cmd.spread=.044;
  if(reach>.99999)cmd.pin={desired:goal,which:'index',type:'tap'}
 }

 // Score candidate hands in the plane transverse to the line between
 // people. Body orientation controls reach. Camera direction only breaks ties.
 function stagePair(list,camera=null){
  const lookup=new Map(list.map(c=>[c.u.id,c]));
  for(const a of list){
   if(!['duet','meet'].includes(a.spec.mode)||a.spec.lead===false)continue;
   const b=lookup.get(a.spec.partner);
   if(!b||b.spec.mode!==a.spec.mode||b.spec.partner!==a.u.id)continue;
   if(a.spec.routine&&b.spec.routine)C.anticipate(a,b);
   const dir=sub(b.u.position,a.u.position);dir[2]=0;
   const T=unit(dir),lateral=cross(Z,T);
   const near=camera?[Math.cos(camera.yaw),Math.sin(camera.yaw),0]:[0,-1,0];
   const shoulder=(c,s)=>c.local(c.r.head['upperarm_'+s]);
   const options=c=>c.spec.autoHands?sides:[c.spec.side||'r'];
   let best=null;
   for(const i of options(a))for(const j of options(b)){
    const A=shoulder(a,i),B=shoulder(b,j),offset=dot(sub(A,B),lateral);
    const range=Math.max(0,dot(sub(B,A),T)-a.arm[i]-b.arm[j]-.143*(a.H+b.H));
    const cameraSide=dot(sub(mix(A,B,.5),mix(a.u.position,b.u.position,.5)),near);
    const cost=offset*offset+range*range*2.8-.08*cameraSide;
    if(!best||cost<best.cost)best={cost,i,j}
   }
   // On a marginal reach let the body follow while the feet remain planted.
   const excess=len(dir)-1.172*(a.arm[best.i]+b.arm[best.j]);
   a.stageReach=b.stageReach=clamp(excess*.34,0,.042);
   a.spec={...a.spec,side:best.i};b.spec={...b.spec,side:best.j}
  }
 }
 function meetPoint(c,d,b,other){
  const {spec}=c,side=spec.side||'r',op=b.spec.side||'r';
  const first=d.shoulders[side],second=other.shoulders[op];
  const dir=sub(b.u.position,c.u.position);dir[2]=0;
  const normal=unit(dir,rotate(c.y,X)),offset=(c.meetGap??=(typeof Surface4==='undefined'?.025*c.H:Surface4.meet(c,b)));
  const ra=c.arm[side],rb=b.arm[op];
  // Start at eye height. A large stature difference is limited by the
  // shorter participant, then divide the remaining horizontal reach.
  const z=d.kind==='duet'?Math.min((first[2]+second[2])*.5+.126,first[2]+ra*.585,second[2]+rb*.585):Math.min((d.eyes[2]+other.eyes[2])*.5+.013,first[2]+ra*.634,second[2]+rb*.634);
  const budget=(a,height,hand)=>Math.sqrt(Math.max(a*a*.19,Math.pow(.882*a,2)-(z-height-hand)**2));
  const x1=budget(ra,first[2],len(palm(c.r,side))),x2=budget(rb,second[2],len(palm(b.r,op)));
  let goal=mix(first,second,x1/(x1+x2));goal[2]=z;
  const anchor=spec.position||b.spec.position;
  if(anchor)goal=anchor.slice();
  const k=c.spec.lead===false?other:d;
  const follow=d.kind==='duet'?.014*step(114,119,k.phase)*(c.spec.lead===false?-1:1):-.021*weight(k.t,1.294,1.467,1.493,1.685)*(c.spec.lead===false?-1:1);
  goal=vec(goal,normal,follow);
  return {goal,normal,offset}
 }
 function meet(c,d,s,cmd,b,other){
  if(!b)return;
  const {goal,normal,offset}=meetPoint(c,d,b,other);
  const {y,r,H}=c,{p,reach,t,touch}=d;
  cmd.seam=!cmd.custom;
  const a=sign(s),U=p['upperarm_'+s].p;
  const rise=weight(t,d.lead?.192:.615,d.lead?.913:1.245,1.593,d.lead?2.394:2.27);
  const surface=typeof Surface4!=='undefined'?Surface4:null;
  const up=unit(vec(Z,cross(normal,Z),-a*.075));
  const hand={R:surface?surface.orientation(r,s,normal):handFrame(r,s,up,normal)};
  const palmCenter=vec(goal,normal,-offset);
  const desired=sub(palmCenter,tipOffset(c,d,s,hand,'palm'));
  const through=vec(U,rotate(y,[.245*H,.069*a*H,.067*H]));
  cmd.target=arc(cmd.target,through,desired,reach);
  const hint=vec(vec(vec(U,normal,.261*H),rotate(y,Y),a*.068*H),Z,-.326*H);
  cmd.pole=mix(cmd.pole,hint,step(0,.91,rise));
  cmd.R=blend(cmd.R,hand.R,rise);cmd.curl=lerp(cmd.curl,.033,rise);cmd.spread=lerp(.048,.121,rise);
  cmd.thumb=[-.127,.061,.046];
  if(d.reach>=.99999){
   cmd.pin={desired:palmCenter,which:'palm',type:'reach'};
   d.meet={s,normal,goal,offset}
  }
 }
 function balance(c,d,s,cmd){
  const {y,r,H}=c,{p,t,bank,alarm,bounce,rail}=d;
  const a=sign(s),U=p['upperarm_'+s].p;
  const flail=weight(rail.d,s==='r'?.04:.082,.28,.46,.88),v=rail.rec?(rail.rec.follow?.29:.98)*rail.rec.settle:step(.095,.82,rail.after);
  const x=a*(.189-.067*bank)+.109-.127*alarm+.089*bounce;
  const dir=unit([x,a*(.38-.137*flail),-.16+a*.089*bank+.456*flail-.23*bounce]);
  cmd.target=mix(vec(U,rotate(y,scale(dir,c.arm[s]*(.927+.032*flail)))),cmd.target,v*.85);
  cmd.pole=vec(U,rotate(y,[-.29*H,a*.451*H,-.41*H]));
  cmd.R=blend(mul(y,handFrame(r,s,vec(dir,Z,.142),[.35,-a*.2,-1])),cmd.R,v*.81);
  cmd.spread=.083+.103*flail;cmd.curl=.152-.124*flail+.051*bounce
 }
 function fromInput(c,d,s,cmd){
  const {input,y,r}=c;
  const src=input.at(input.start+Math.max(0,d.t)*input.fps);
  const root=d.p['upperarm_'+s].p;
  cmd.target=vec(root,rotate(y,sub(src.h,src.u)));
  cmd.pole=vec(root,rotate(y,sub(src.e,src.u)));
  cmd.R=blend(cmd.R,mul(y,handFrame(r,s,[-.34,.887,.319],[.082,.11,-1])),d.lift)
 }
 function space(c,d,tr,s){
  const {p,load}=d;
  if(tr.space==='world')return {origin:O,R:I};
  if(tr.space==='head')return {origin:p.head.p,R:p.head.R};
  if(tr.space==='chest')return {origin:p.spine_03.p,R:p.spine_03.R};
  if(tr.space==='load'){
   if(!load)throw Error('当前动作没有搬运道具');
   return {origin:load.slice(0,3),R:load.slice(3)}
  }
  if(tr.space==='motion')return {origin:p['hand_'+s].p,R:p.spine_03.R};
  return {origin:c.u.position,R:c.y}
 }
 // A contact frame specifies the orientation AT the support. Away from
 // it, keep the palm along the moving forearm. Solve the offset again as
 // the wrist turns, so changing hand length does not move the palm target.
 function approachHand(c,d,s,fix,target,pole,tr,rotation,origin){
  if(!tr.surface||tr.surface.fixedWrist||!tr.forward||tr.which!=='palm')return;
  const {r,H,dim}=c;
  const normal=unit(rotate(rotation,tr.surface.normal));
  const anchor=vec(origin,rotate(rotation,tr.surface.point));
  const away=dot(sub(target,anchor),normal)-(tr.surface.radius||0);
  const free=step(.033*H,.216*H,away);
  if(free<=0)return;
  const contact=fix.R,hand=R.compile(r).hands[s],F=rotate(contact,hand.forward);
  const shoulder=d.p['upperarm_'+s].p;
  for(let pass=0;pass<4;pass++){
   const wrist=sub(target,rotate(fix.R,palm(r,s)));
   const q=R.hinge(shoulder,wrist,pole,dim['upperarm_'+s],dim['lowerarm_'+s],[3,153],null,[0,0,-1]);
   const axis=unit(sub(q.tip,q.mid),F);
   const arc=R.swing(F,axis),aligned=mul(arc,contact);
   fix.R=blend(contact,aligned,.90*free)
  }
 }
 function keyGoal(c,d,s,cmd){
  const tr=c.goalTrack[s];if(!tr)return;
  const {p,f}=d,{u,r,y}=c,at=tr.at(f);
  const {origin,R:rotation}=space(c,d,tr,s);
  const local=x=>vec(origin,rotate(rotation,x));
  const target=local(at.slice(0,3)),pole=tr.keys[0].pole?local(at.slice(3,6)):cmd.pole;
  const w=clamp(at[6]);if(w<=0)return;
  const fix={...cmd,R:tr.forward?mul(rotation,handFrame(r,s,tr.forward,tr.inward)):cmd.R,
   curl:at[7],spread:at[8],...tr.fingers};
  const which=tr.which||'wrist';
  approachHand(c,d,s,fix,target,pole,tr,rotation,origin);
  const desired=sub(target,tipOffset(c,d,s,fix,which));
  const displacement=mix(cmd.target,desired,w),R=blend(cmd.R,fix.R,w);
  const prior=cmd.pole;
  if(w===1)Object.assign(cmd,fix);
  cmd.target=displacement;cmd.R=R;cmd.pole=mix(prior,pole,w);
  cmd.curl=lerp(cmd.curl??.18,at[7],w);cmd.spread=lerp(cmd.spread??.034,at[8],w);
  cmd.pin=w>.9999?{which,desired:target,type:tr.contact||'reach'}:null;
  if(tr.free||tr.surface||tr.hold)cmd.pin=null;
  if(tr.soft!=null)cmd.soft=tr.soft;
  if(tr.surface||tr.hold){
   const offset=tipOffset(c,d,s,cmd,which);
   if(tr.surface){
    const normal=unit(rotate(rotation,tr.surface.normal)),anchor=local(tr.surface.point);
    const skin=tr.surface.skin!==false&&typeof Surface4!=='undefined'&&!cmd.keepFingers?
     Surface4.support(r,s,Surface4.pose(r,s,cmd.R,cmd),normal):null;
    cmd.surface={...tr.surface,point:sub(anchor,skin?.offset||offset),normal,anchor,skin:!!skin}
   }
   if(tr.hold&&w>.9999)cmd.hold={...tr.hold,point:sub(local(tr.hold.point),offset),force:rotate(rotation,tr.forceAt(f))};
   cmd.contactAt=which
  }
  cmd.custom=true;cmd.layerWeight=w;cmd.twist=d.native?w:1;
  cmd.keepFingers=tr.preserve===true
 }
 // Limit sudden elbow-plane spin around the current upper-arm to wrist
 // axis. All rotations use the same rigid twist. The wrist, palm and fingers
 // retain their input world poses, including a constrained handle.
 function stabilize(c,d,s){
  const {r,previous}=c,{p}=d,[a,b,h]=R.chain(s);
  const start=p[a].p,line=sub(p[h].p,start),n=unit(line),arm=sub(p[b].p,start);
  const bend=R.project(arm,n),state='plane_'+s,prev=previous[state];
  if(len(bend)<.0013||len(line)<.012){previous[state]=null;return}
  let out=unit(bend);
  if(prev){
   const parallel=unit(R.project(rotate(R.swing(prev.n,n),prev.bend),n),out);
   const theta=Math.atan2(dot(n,cross(parallel,out)),dot(parallel,out));
   const limit=(c.spec.elbowLimit??28)*D;
   if(Math.abs(theta)>limit){
    const q=axis(n,Math.sign(theta)*limit-theta);
    for(const k of [a,b,a+'_twist',b+'_twist']){
     if(!p[k])continue;
     p[k]={p:vec(start,rotate(q,sub(p[k].p,start))),R:mul(q,p[k].R)}
    }
    out=rotate(q,out);d.stabilized=(d.stabilized||0)+1
   }
  }
  previous[state]={n,bend:out}
 }
 function gesture(c,d,s,cmd){
  const q=c.spec.gesture;
  if(!q||s!==q.side)return;
  const time=(d.f-q.at)*(q.rate??1)/c.fps;
  const wave=q.kind==='wave';
  const blendIn=wave?weight(time,.03,.665,1.445,2.137):weight(time,.04,.48,2.125,2.67);
  if(blendIn<.00001)return;
  const goal={...cmd,curl:.174,spread:.046};
  const pose={p:d.p,pre:weight(time,.04,.32,.32,.61),lift:weight(time,.27,.971,1.72,2.395),
    returning:weight(time,1.69,2.125,2.17,2.64),t:time};
  const forward=rotate(d.p.spine_03.R,X);
  const yaw=axis(Z,Math.atan2(forward[1],forward[0]));
  if(wave){
   const a=sign(s),center=d.p['upperarm_'+s].p,L=c.arm[s];
   const k=weight(time,.37,.635,1.43,1.77);
   const sweep=Math.sin(11.21*(time-.603))*k;
   const trail=Math.sin(11.21*(time-.665))*k;
   const arc=weight(time,.042,.426,.441,.774)+.72*weight(time,1.379,1.69,1.759,2.114);
   const to=v=>vec(center,rotate(yaw,scale(v,L)));
   goal.target=to([.468+.186*arc,a*(.39+.126*sweep),.317-.54*arc-.044*trail]);
   goal.pole=to([.115,a*(.602+.037*trail),-.488]);
   const shape=handFrame(c.r,s,[.09,a*(.138+.326*trail),1],[1,-a*.183,-.052]);
   goal.R=mul(yaw,shape);
   goal.curl=.057+.072*arc;goal.spread=.129;goal.thumb=[-.047,.089,.137];
   goal.transport=true;goal.soft=.029
  }else salute({...c,y:yaw},pose,s,goal);
  goal.pole=mix(cmd.pole,goal.pole,blendIn);
  goal.R=blend(cmd.R,goal.R,blendIn);goal.target=mix(cmd.target,goal.target,blendIn);
  if(d.kind==='flow'){
   goal.curl=lerp(cmd.curl??.2,goal.curl,blendIn);
   goal.spread=lerp(cmd.spread??.045,goal.spread,blendIn);
   if(goal.thumb)goal.thumb=goal.thumb.map(v=>lerp(.174,v,blendIn));
   goal.follow=lerp(cmd.follow??.075,1,blendIn)
  }
  Object.assign(cmd,goal,{layerWeight:blendIn,custom:true,overlay:true,twist:lerp(d.kind==='flow'?.77:0,1,blendIn)})
 }
 function arms(c,d,friends={}){
  const {p,t,kind,native}=d,{r,y,spec,previous}=c;
  const other=friends[spec.partner],b=other?.context;
  const keySide=c.input?.side||spec.side||'r';
  if(kind==='console')device(c,d);
  if(d.directed)C.eyes(c,d,other,look);
  else if(kind==='duet'&&other){
   const t=d.phase,seen=.597+.314*weight(t,6,19,138,153);
   const gaze=mix(other.eyes,meetPoint(c,d,b,other).goal,weight(t,99,110,113,121)*.64);
   look(c,d,gaze,seen)
  }
  if(kind==='meet'&&other){
   const gaze=mix(other.eyes,meetPoint(c,d,b,other).goal,weight(t,.65,1.027,1.245,1.525));
   look(c,d,gaze,weight(t,d.lead?.08:.328,d.lead?.35:.738,2.342,2.821),true)
  }
  if(kind==='console')look(c,d,d.device.origin,1-d.up);
  if(c.gaze){
   const target=c.gaze(d.f),frame=space(c,d,spec.gaze);
   look(c,d,vec(frame.origin,rotate(frame.R,target.slice(0,3))),target[3],true)
  }
  for(const s of sides){
   const h='hand_'+s,e='lowerarm_'+s,a=sign(s);
   if(native&&spec.stabilize)stabilize(c,d,s);
   if(native&&!c.goalTrack[s]&&spec.gesture?.side!==s)continue;
   const cmd=native?{R:p[h].R,target:p[h].p,pole:p[e].p}:idle(c,d,s);
   const relaxed=native?null:cmd.target;
   if(kind==='flow')B.arm(c,d,s,cmd);
   if(d.directed)C.arm(c,d,s,cmd,other);
   else if(kind==='duet')T.arm(c,d,s,cmd,other&&s===keySide?meetPoint(c,d,b,other):null,palm,
    (r,side,n)=>typeof Surface4!=='undefined'?Surface4.orientation(r,side,n):R.handFrame(r,side,Z,n));
   if(kind==='console')consoleGrip(c,d,s,cmd);
   if(kind==='rail')balance(c,d,s,cmd);
   if(s===keySide){
    if(kind==='salute')salute(c,d,s,cmd);
    if(kind==='landmark')fromInput(c,d,s,cmd);
    if(kind==='button')button(c,d,s,cmd);
    if(kind==='meet')meet(c,d,s,cmd,b,other)
   }
   if(native||kind==='flow')gesture(c,d,s,cmd);
   keyGoal(c,d,s,cmd);
   if(native&&!cmd.custom)continue;
   if(spec.offset&&s===keySide){
    const w=d.lift??d.reach??1;
    cmd.target=vec(cmd.target,rotate(y,spec.offset),w)
   }
   cmd.balanceWrist=d.meet?.s===s&&!!cmd.pin&&!cmd.custom;
   cmd.clearance=!native&&kind!=='landmark';
   cmd.relaxed=cmd.target===relaxed&&!cmd.pin&&!cmd.custom&&!d.directed;
   swivel(r,p,s,cmd.target,(spec.shoulder??1)*(native?cmd.layerWeight:cmd.custom&&!cmd.overlay?1:(cmd.follow??1)));
   const fit=previous[h]=limb(r,p,s,cmd,previous[h]);
   if(kind==='duet')T.wrist(c,d,s,cmd);
   if(!cmd.keepFingers){
    const source=native&&cmd.layerWeight<1?Object.fromEntries(compile(r).tree[h].map(k=>[k,p[k].R])):null;
    fingers(r,p,s,cmd);
    if(source){
     for(const k of Object.keys(source))p[k].R=blend(source[k],p[k].R,cmd.layerWeight);
     fk(r,p,h)
    }
   }
   if(cmd.thumbGoal&&!cmd.custom){
    const v=cmd.thumbGoal,thumb=R.digitGoal(r,p,s,'thumb',v.target,v.pole,v.weight,38);
    if(thumb&&v.weight>.99999)d.targets.push({...thumb,type:'tap'})
   }
   d.targets.push(fit);
   if(fit.contact){
    const v=fit.contact,record=(d.contacts??={});
    record[h]=v;
    if(v.kind==='surface'){
     const mark=vec(cmd.surface.anchor,v.normal,cmd.surface.radius||0);
     const where=cmd.surface.skin?Surface4.support(r,s,p,v.normal).point:contact(r,p,s,cmd.contactAt);
     v.surfacePoint=mark;v.actual=where;v.skin=cmd.surface.skin;
     v.gap=dot(sub(where,mark),v.normal);
     d.checks.push(['wall',h,Math.max(0,-v.gap)])
    }else if(v.active){
     d.targets.push({type:'grip',part:h,desired:cmd.hold.point,actual:fit.tip})
    }
   }
   if(cmd.pin){
    const q=cmd.pin;
    d.targets.push({type:q.type,part:q.which+'_'+s,desired:q.desired,actual:contact(r,p,s,q.which)})
   }
   d.arms[s]={angle:fit.angle,miss:fit.miss,goal:cmd.target,elbow:fit.mid,pole:cmd.pole,wrist:fit.tip,cmd,
    pressure:fit.pressure,tension:fit.tension,adjusted:fit.adjusted,unreachable:fit.unreachable};
   d.shapes['flex_'+s]=clamp(fit.angle/128);
   const dz=fit.mid[2]-p['upperarm_'+s].p[2];
   d.shapes['lift_'+s]=step(-.24,.122,dz)
  }
  if(kind==='button')look(c,d,d.button.goal,weight(t,.106,.64,1.541,2.13));
  if(d.support)look(c,d,c.local(d.support.actorPoint),.39+.35*d.support.brace);
  if(d.meet){
   const m=d.meet;
   const axis=unit(sub(p['hand_'+m.s].p,p['lowerarm_'+m.s].p));
   const plane=rotate(p['hand_'+m.s].R,compile(r).hands[m.s].radial);
   d.checks.push(['wrist','hand_'+m.s,Math.asin(clamp(Math.abs(dot(axis,plane))))/D]);
   m.actual=vec(contact(r,p,m.s,'palm'),m.normal,m.offset)
  }
 }

 // Damped, fixed-step strand. A capsule around the back of the neck
 // and two shoulder segments prevents the ponytail from crossing the torso.
 function hair(c,d){
  const {r,H,hair:history,spec,fps}=c,{p}=d;
  if(!p.tail_1||spec.hair===false)return;
  let n=0,cosine=Math.cos(39*D),prev=p.head.R;
  for(let i=1;i<=4;i++){
   const k='tail_'+i;if(!p[k])break;
   const base=p[k].p,rest=sub(r.tail[k],r.head[k]),L=len(rest);
   const target=rotate(blend(p.head.R,prev,.46),rest);
   // A strand carried at constant speed should not acquire an impulse
   // every time a key is sampled. Integrate relative displacement, including
   // the acceleration of the attachment point, wind drag and gravity.
   const state=history[i]??={v:target,vel:O,base,travel:null};
   const travel=scale(sub(base,state.base),fps);
   const accel=state.travel?scale(sub(travel,state.travel),fps):O;
   const limited=scale(accel,Math.min(1,32/Math.max(.0001,len(accel))));
   const pull=vec(vec(scale(limited,-.24),travel,-1.18),Z,-2.36);
   const substeps=5,dt=1/(fps*substeps);
   for(let m=0;m<substeps;m++){
    const before=state.v;
    const force=vec(scale(sub(target,before),i===1?307:212),pull);
    state.vel=scale(vec(state.vel,force,dt),Math.exp(-16.7*dt));
    const speed=len(state.vel);
    if(speed>1.02)state.vel=scale(state.vel,1.02/speed);
    let next=vec(base,vec(before,state.vel,dt));
    const a=unit(target),direction=unit(sub(next,base),a);
    if(dot(direction,a)<cosine)next=vec(base,unit(vec(scale(a,cosine),unit(R.project(direction,a)),Math.sin(39*D))),L);
    for(const [u,v,radius] of [['spine_02','neck_01',.128],['neck_01','head',.094],['clavicle_r','upperarm_r',.078],['clavicle_l','upperarm_l',.078]]){
     const start=p[u].p,line=sub(p[v].p,start);
     const on=vec(start,line,clamp(dot(sub(next,start),line)/Math.max(1e-6,dot(line,line))));
     const diff=sub(next,on);
     if(len(diff)<radius*H){next=vec(on,unit(diff,rotate(p.head.R,[-1,0,0])),radius*H);n++}
    }
    const result=unit(sub(next,base),a);
    state.v=scale(result,L);
    state.vel=R.project(scale(sub(state.v,before),1/dt),result)
   }
   state.base=base;state.travel=travel;
   const q=mul(R.swing(rotate(p.head.R,rest),state.v),p.head.R);
   orient(r,p,k,q);prev=q;
   if(i>1)d.hairLag=dist(vec(base,state.v),point(p,'head',sub(r.tail[k],r.head.head)))
  }
  d.hairHits=n
 }
 function run(contexts,f,get=null){
  const sessions=[];
  try{
   const frames=contexts.map(c=>{
    const seq=c.motion?.begin(f/c.fps,{plan:c.motionPlan,record:c.observeMotion});
    if(seq)sessions.push(seq);
    const d=performance(c,f,get?.(c,f),seq);
    if(seq&&d.kind!=='stride')seq.bind(d.p);
    if(seq&&(c.response||c.goalTrack.l?.surface||c.goalTrack.r?.surface||c.goalTrack.l?.hold||c.goalTrack.r?.hold)){
     R.compliance().balance(c,d,seq)
    }
    return d
   });
   solveFrames(frames,f);
   while(sessions.length)sessions.pop().commit();
   return frames
  }finally{
   for(const seq of sessions)seq.cancel()
  }
 }
 function solveFrames(frames,f){
  const map=Object.create(null);
  for(const d of frames){
   const c=d.context;
   if(!d.native&&d.kind!=='stride')legs(c,d);
   else if(c.load)d.load=c.load(f);
   d.shoulders={l:d.p.upperarm_l.p.slice(),r:d.p.upperarm_r.p.slice()};
   d.eyes=eyePoint(d.context,d);
   map[d.context.u.id]=d
  }
  for(const d of frames)if(d.kind!=='stride')arms(d.context,d,map);
  if(frames.some(d=>d.directed))Spacing.solve(frames,f);
  for(const d of frames){
   const c=d.context;
   const peer=map[c.spec.partner];
   if(d.meet&&peer?.meet)d.targets.push({type:'meet',part:'hand_'+d.meet.s,desired:peer.meet.actual,actual:d.meet.actual});
   hair(c,d)
  }
 }
 return {context,stagePair,run,performance,space,arms,legs,hair,eyePoint,contact,labels,roles,frameAt,railState,palm,lsum}
})(typeof Rig4!=='undefined'?Rig4:require('./rig.js'),typeof Inspect4!=='undefined'?Inspect4:require('./inspect.js'),
 typeof Footwork4!=='undefined'?Footwork4:require('./footwork.js'),typeof Flow4!=='undefined'?Flow4:require('./flow.js'),
 typeof Duet4!=='undefined'?Duet4:require('./duet.js'),typeof Choreo4!=='undefined'?Choreo4:require('./choreography.js'),typeof Spacing4!=='undefined'?Spacing4:require('./spacing.js'));
if(typeof module!=='undefined'&&module.exports)module.exports=Perform4;

