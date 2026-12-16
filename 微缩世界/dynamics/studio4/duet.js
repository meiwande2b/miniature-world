'use strict';
// An original two-performer screen rehearsal. A beat belongs to an actor,
// not to the camera. All times are on the editable 30 Hz source timeline.
// Body rows are frame, forward, side, lowering, pelvis turn, chest turn,
// forward inclination, side inclination and activation of the hands.
// Changing lead side mirrors both the floor paths and shoulder timing.
const Duet4=((R,A,F)=>{
 const {O,X,Y,Z,I,D,scale,vec,sub,unit,mul,axis,rotate,dot,mix,len,lerp,sign,sides,step,weight,euler,blend,clamp}=R;
 const bell=(f,t,w)=>Math.exp(-(((f-t)/w)**2));
 const angle=(a,b,c)=>euler(a*D,b*D,c*D);
 const cue=(f,a,b,c,d)=>weight(f,a,b,c,d);
 const score=[
  {
   // Give the other performer time to recognise the invitation before
   // the first change of direction. Carry the spine through the turn.
   body:[
    [0, -.012, .015,.022,  1,  5,  1,  2,0],
    [9,  .004,-.014,.034,  5,  8,  4, -2,.06],
    [17,-.028,-.045,.071, 13, 19,  6,  3,.46],
    [25, .054, .015,.093, 21, 25,  9, -4,.98],
    [31, .062, .008,.073, 17, 19,  7, -1,.91],
    [35, .009,-.032,.125,  7, -3,  5,  4,.96],
    [39, .161, .024,.113, 21, 23, 14, -4,1],
    [42, .254, .057,.114, 33, 42, 21, -6,1],
    [45, .247, .053,.129, 35, 45, 20, -5,1],
    [50, .128, .009,.085, 17, 20,  7,  2,1],
    [55, .083,-.033,.109, 10, 14,  4,  7,1],
    [59, .064,-.076,.247, -1,  5, 22, 13,1],
    [63, .033,-.116,.341,-17,-11, 38, 18,.88],
    [67, .064,-.102,.288,-12,-21, 32,  9,.87],
    [73, .121,-.057,.138,  3, 16, 14, -7,1],
    [77, .105,-.028,.103, 11, 24,  8, -6,1],
    [82, .211, .012,.115, -9, -8, 14,  2,1],
    [85, .256, .023,.119,-23,-39, 16,  8,1],
    [89, .223, .028,.126,-25,-42, 16,  7,1],
    [96, .099,-.008,.087, -1,  9,  6,  1,1],
    [103,.072,-.029,.122,  3, -2,  9, -1,.97],
    [108,.108, .004,.112, 17, 10, 12, -5,1],
    [115,.204, .043,.098, 24, 29, 11, -2,1],
    [119,.179, .031,.126, 21, 31, 14, -3,1],
    [124,.079,-.025,.113,  6, 10,  2,  4,1],
    [130,-.029,-.042,.128, 10,  2, -2,  7,.96],
    [138,-.086,-.036,.103, 17, 24,  8,  2,.87],
    [146,-.082,-.031,.079, 16, 17,  6, -1,.85],
    [155,-.056,-.017,.042, 10,  9, -1, -2,.51],
    [163,-.021, .027,.061,  1,  5,  6,  1,.23],
    [174, .014, .017,.022,  3,  1,  2,  3,.03],
    [186, .012,-.007,.026, -3, -2,  4,  1,0]
   ],
   // Floor row = arrival, forward, lateral, orientation, duration of
   // next swing, clearance, heel lift. One support stays put at a time.
   front:[[0,.085,.139,7,8,.064,.14],[24,.296,.179,11,7,.055,.21],[41,.493,.186,7,8,.077,.21],[57,.311,.166,14,7,.065,.23],[82,.442,.153,3,8,.052,.16],[138,.178,.168,12,10,.073,.19],[171,.107,.144,5]],
   rear:[[0,-.098,-.145,-15,6,.042,.14],[32,-.181,-.172,-32,6,.043,.14],[49,-.096,-.157,-24,7,.049,.15],[67,-.196,-.253,-57,7,.062,.25],[75,-.074,-.135,-20,8,.072,.27],[98,-.202,-.17,-44,7,.069,.19],[112,-.112,-.151,-25,8,.07,.18],[130,-.311,-.207,-43,9,.055,.24],[160,-.121,-.158,-17]],
   leadMoves:[[31,35,41,44,52,'arc'],[54,59,63,66,73,'cover'],[78,81,85,90,96,'yield'],[102,108,115,118,130,'touch']],
   offMoves:[[32,37,41,46,52,'guard'],[54,59,63,66,72,'cover'],[74,78,84,87,97,'line'],[105,111,116,123,135,'guard']],
   blinks:[7,57.2,119,155],breath:[37,68,88,123,163]
  },
  {
   body:[
    [0, .004,-.018,.026,  2, -5,  4,  2,.02],
    [12,.018, .018,.028,  0, -1,  7, -2,.04],
    [19,.003, .009,.052,  7,  8,  4, -1,.17],
    [26,-.051,-.048,.086,17, 21,  4,  6,.74],
    [32,-.029,-.022,.079,19, 27,  9,  1,.93],
    [37,-.012,-.012,.084,16, 22, 10,  1,1],
    [42,-.066,-.074,.095, 4,  7, -9,  7,1],
    [46,-.115,-.082,.112,-5, -7,-13, 12,1],
    [51,-.087,-.039,.124,-1,-13, -2,  6,1],
    [55,-.008,-.012,.149, 7, -5, 11,  3,1],
    [60, .218, .017,.127,32, 33, 16, -3,1],
    [63, .281, .025,.118,40, 53, 15, -4,1],
    [67, .283, .023,.154,39, 61, 24, -2,.97],
    [72, .222, .045,.172,29, 47, 21,  4,.89],
    [78, .095, .034,.096,11, 20,  7,  4,1],
    [81, .045, .051,.105,20, 25, -1, -7,1],
    [85,-.016, .114,.142,28, 39, -7,-12,1],
    [90,-.062, .135,.163,33, 48,  5,-18,.93],
    [95,-.069, .076,.112,16, 24, 11, -7,.89],
    [100,-.017,.033,.099, 8, 10,  8, -2,.97],
    [106,.019,-.013,.134,-2, -6,  5,  3,1],
    [110,.089, .019,.116, 9,  4,  9,  0,1],
    [115,.166, .036,.095,21, 31, 10, -2,1],
    [119,.148, .043,.128,22, 33, 14, -4,1],
    [125,.006, .001,.097,10, 12, -6,  2,.96],
    [133,-.098,-.032,.139,4, -5, -7,  6,.98],
    [139,-.112,-.038,.103,8, 14,  5,  1,.91],
    [148,-.093,-.017,.061,7, 11,  3, -2,.72],
    [156,-.069,-.032,.063,8,  1, 12, -3,.25],
    [167,-.036,.012,.037, 4,  5, -2,  1,.03],
    [176,-.014,.019,.045, 3, -4,  6, -2,.01],
    [186,-.017,.024,.027, 6,  1,  4,  1,0]
   ],
   front:[[0,.103,.126,5,6,.053,.21],[32,.197,.159,7,10,.083,.16],[60,.481,.157,14,8,.064,.22],[80,.244,.218,21,8,.047,.15],[112,.344,.186,4,8,.061,.14],[138,.141,.151,9]],
   rear:[[0,-.088,-.114,-13,7,.05,.18],[25,-.218,-.144,-26,6,.042,.11],[45,-.321,-.163,-32,10,.102,.26],[70,-.032,-.105,-9,9,.073,.28],[89,-.247,-.098,-28,7,.068,.21],[102,-.102,-.112,-32,8,.058,.26],[130,-.318,-.164,-31,10,.06,.23],[164,-.158,-.146,-20]],
   leadMoves:[[35,39,43,46,52,'yield'],[51,55,61,65,75,'across'],[80,83,87,92,98,'guard'],[103,107,115,118,131,'touch']],
   offMoves:[[36,39,44,46,53,'cover'],[52,57,61,66,76,'yield'],[80,84,88,92,101,'cover'],[103,108,115,120,135,'guard']],
   blinks:[14,41.3,85.7,119.8,153],breath:[46,69,93,128,156]
  }
 ];


 const repeated=(f,keys,w)=>keys.reduce((z,j)=>z+bell(f,j,w),0);
 const gain=x=>clamp(x,0,1.24);
 const supported=['arc','across','line','yield','cover','guard','touch'];
 function validate(x){
  if(!x||!['leadMoves','offMoves','front','rear','body','breath','blinks'].every(k=>Array.isArray(x[k])&&x[k].length<=256))throw Error('双人表演缺少动作通道');
  for(const k of ['body','front','rear']){
   let last=-1;
   if(x[k].length<1)throw Error('站位或重心通道为空');
   for(const row of x[k]){
    if(!Array.isArray(row)||(k==='body'?row.length!==9:row.length<4||row.length>7)||!row.every(v=>Number.isFinite(v)&&Math.abs(v)<2000)||row[0]<=last||Math.max(Math.abs(row[1]),Math.abs(row[2]))>12)
     throw Error('身体或脚步关键帧无效');
    last=row[0]
   }
  }
  for(const k of ['leadMoves','offMoves'])for(const row of x[k])
   if(!Array.isArray(row)||row.length!==6||!supported.includes(row[5])||!row.slice(0,5).every((v,i)=>Number.isFinite(v)&&v>=0&&(!i||v>=row[i-1])))throw Error('双人动作时间或类型错误');
  if(![...x.blinks,...x.breath].every(Number.isFinite))throw Error('表演时间无效');
  return x
 }
 const baseline=[0,42,63,85,115,151,185];
 const intervals=[23,11,11,17,18,16];
 function rhythm(timing){
  if(!timing)return t=>t;
  if(!Array.isArray(timing)||timing.length!==baseline.length||timing[0]!==0||timing.at(-1)!==185||
     timing.some((n,i)=>!Number.isInteger(n)||(i>0&&n-timing[i-1]<intervals[i-1])))
    throw Error('动作节拍须按顺序排列，给换脚和接触留下时间');
  if(timing.every((t,i)=>t===baseline[i]))return t=>t;
  // Increasing Hermite curves keep the timing continuous between beats.
  // Warp the whole score once, including both soles and the gaze lead.
  const sample=A.trajectory(timing.map((f,i)=>[f,baseline[i]]));
  return t=>t<=0||t>=185?t:sample(t)[0]
 }
 // A recorded 30 Hz hand-off can land on the next tick just as
 // the other foot leaves. Retiming exposes the fraction in between.
 // Delay only the later lift-off. Preserve every arrival, the raw score,
 // and intentional flights containing at least one sampled airborne pose.
 function groundedSteps(src){
  const moves=[];
  for(const key of ['front','rear']){
   const rows=src[key];
   for(let i=0;i<rows.length-1;i++){
    const duration=rows[i][4]||0,end=rows[i+1][0];
    if(duration>0)moves.push({key,i,start:Math.max(rows[i][0],end-duration),end})
   }
  }
  moves.sort((a,b)=>a.start-b.start||a.end-b.end);
  let out=src;
  for(let i=1;i<moves.length;i++){
   const a=moves[i-1],b=moves[i];
   if(a.key===b.key||a.end<=b.start||a.end>Math.floor(b.start)+1||b.end-a.end<2)continue;
   if(out===src)out={...src,front:src.front.map(k=>k.slice()),rear:src.rear.map(k=>k.slice())};
   out[b.key][b.i][4]=b.end-a.end;
   b.start=a.end
  }
  return out
 }
 function select(spec){
  const src=spec.sequence||score[spec.lead===false?1:0];
  if((spec.rate??1)===1&&!spec.timing?.some((n,i)=>n!==baseline[i]))return src;
  return groundedSteps(src)
 }
 function pose(c,d){
  const {spec,r,H,y}=c;
  const a=sign(spec.side||'r'),lead=spec.lead!==false;
  const src=c.stepScore??=select(spec),drive=c.drive??=A.trajectory(src.body);
  const tempo=c.rhythm??=rhythm(spec.timing);
  const f=tempo(d.t*30),b=Math.sin((f+(lead?2:11))*.163);
  const [x,across,h,hips,torso,lean,roll,active]=drive(f);
  const effort=gain(spec.body??1);
  const anticipation=drive(f+1.65),delay=drive(f-.91);
  const height=Math.max(.008,h*lerp(.72,1,effort));
  const weightArm=step(8,28,f)*step(175,142,f);
  const feetScale=clamp((c.dim.thigh_l+c.dim.calf_l)/.88,.82,1.18);
  const at=c.local([x*feetScale,a*across*feetScale,0]);
  const p=d.p=R.bindPose(r,at,y);
  p.pelvis.p=vec(p.pelvis.p,Z,-height*feetScale);
  const facing=(turn,pitch,tilt)=>mul(y,angle(-a*turn*effort,pitch*effort,a*tilt*effort));
  const twist=lerp(hips,anticipation[3],.31);
  p.pelvis.R=facing(twist,lean*.26,roll*.27);
  for(let [k,w] of [['spine_01',.31],['spine_02',.66],['spine_03',1]]){
   const phase=drive(f-.78*w);
   p[k].R=facing(lerp(twist,phase[4],w),lerp(lean*.26,phase[5]+.87*b,w),lerp(roll*.27,phase[6],w))
  }
  const focus=active*.32+weightArm*.26,exhale=repeated(f,src.breath,4.26);
  const hands=step(27,34,f)*step(153,140,f);
  const nod=lead?bell(f,11,4.7)*8+bell(f,162,4)*7:bell(f,17,4)*6+bell(f,156,4)*8;
  p.head.R=facing(.21*torso+5*(1-active),lean*.32+3.79*hands+nod,roll*.33+2.7*b*(1-hands));
  p.neck_01.R=blend(p.spine_03.R,p.head.R,.54);
  for(const k of r.names)if(k.startsWith('eye_')||k.startsWith('tail_'))p[k].R=p.head.R;
  d.steps={};d.active=active;d.phase=f;d.origin=at;d.lead=lead;d.score=src;
  for(let s of sides){
   const sg=sign(s),front=sg===a;
   const q=d.steps[s]=F.stepPath(front?src.front:src.rear,f);
   q.xy=[q.xy[0]*feetScale,a*q.xy[1]*feetScale,0];q.z*=feetScale;q.yaw*=a;
   const drift=(front?1:-1)*.12*(delay[4]-torso);
   const extra=(front?1:-1)*.09*torso;
   const clav=p['clavicle_'+s].R=mul(p.spine_03.R,angle(-sg*(4*active+drift+extra),0,sg*(3.6*active+exhale*.61+.51*b)));
   for(const k of ['upperarm_','lowerarm_','hand_'])p[k+s].R=clav
  }
  R.fk(r,p);
  const relief=step(lead?149:141,lead?170:160,f);
  Object.assign(d.shapes,{smile:.095*(1-hands)+.58*relief,focus,
   blink:repeated(f,src.blinks,1.11),strain:.287*exhale,breath:.4+.21*b+.33*exhale,brow:.125+.18*relief,
   squint:.31*focus+.19*relief,part:.096+.231*exhale-.062*relief,jaw:.013+.056*exhale+.004*relief,
   wide:.47*bell(f,lead?56:39,3),worried:.18*bell(f,lead?58:41,3)})
 }
 function arm(c,d,s,cmd,marker,contact,orientPalm){
  const {p,score:play,phase:f}=d,{spec,r,y,H}=c;
  const front=s===spec.side,a=sign(s),u=p['upperarm_'+s].p,reach=c.arm[s];
  const drive=step(.026,.87,d.active);
  let delta=front?[.55,-.15,.049]:[.423,-.14,.165];
  delta=vec(delta,[.022,.017,.044],Math.sin(.274*f+(front?1:2)));
  let elbow=front?[.127,.123,-.46]:[.071,.099,-.49],curl=1.027,extend=0;
  let gather=front?0:1,duck=0;
  const list=front?play.leadMoves:play.offMoves;
  const e=gain(spec.energy??1);
  let hit=0,openTime=0,releaseArc=0;
  for(const [from,load,beat,release,end,style]of list){
   if(f<from||f>end)continue;
   const anticipate=cue(f,from,load,load,beat),push=cue(f,load,beat,release,end);
   const peak=lerp(.26,1,e)*push;
   const through=step(beat-1.45,release+2,f);
   let h=null,el=null;
   switch(style){
    case 'arc':
     delta=mix(delta,[.285,.068,-.105],anticipate);
     h=[.966,-.084-.091*through,.093];el=[.38,.259,-.25];extend=.93*peak;break;
    case 'line':
     delta=mix(delta,[.301,.021,-.061],anticipate);
     h=[.918,-.04,.288-.135*through];el=[.339,.194,-.34];extend=.78*peak;break;
    case 'across':
     releaseArc=cue(f,beat+3,release+3,release+6,end);
     delta=mix(delta,[.278,.206,.067],anticipate);
     h=[.793,.351+.105*through,.441-.06*through];el=[.291,.383,-.12];extend=.9*peak;break;
    case 'yield':h=[.332,.138,.11];el=[.059,.224,-.35];break;
    case 'cover':h=[.424,.016,.094];el=[.193,.199,-.34];duck=push;break;
    case 'guard':h=[.419,.009,.105];el=[.182,.107,-.41];break;
    case 'touch':
     hit=push;openTime=cue(f,load-1,beat-3,release+4,end);
     delta=mix(delta,[.287,.11,-.126],anticipate);h=[.711,-.057,.039];el=[.284,.123,-.428];break;
   }
   if(style==='line')gather*=1-step(from,load,f)*step(end,release,f);
   delta=mix(delta,h,clamp(peak));elbow=mix(elbow,el,clamp(push));
   if(style==='arc'||style==='across'||style==='line')curl=lerp(1.02,1.09,push);
   if(style==='cover')curl=lerp(1.02,.85,push)
  }
  const aim=v=>vec(u,rotate(y,[v[0]*reach,v[1]*a*reach,v[2]*reach]));
  // The rear shoulder can be well behind the face. Use an offset
  // from the head for the waiting hand, and a clear path for both palms.
  const head=p.head.p;
  let to=aim(delta);
  const guard=vec(head,rotate(y,[.207*H,a*(.135+.015*Math.sin(f*.23))*H,(-.161+.027*Math.sin(f*.22))*H]));
  const cover=vec(head,rotate(y,[.198*H,a*.166*H,-.215*H]));
  to=mix(mix(to,guard,gather),cover,duck);
  cmd.target=mix(cmd.target,to,drive);
  const t=rotate(R.inv(y),sub(cmd.target,head));
  const depth=step(-.39,-.13,t[2]/H)*step(.301,.112,Math.abs(t[1]/H));
  cmd.target=vec(cmd.target,rotate(y,X),Math.max(0,.186*H-t[0])*depth);
  // During the recovery keep the two hands in different depth lanes.
  // The second performer completes the arc before bringing it back in.
  if(releaseArc)cmd.target=vec(cmd.target,rotate(y,[-.037,.143*a,.028]),H*releaseArc);
  if(front&&duck)cmd.target=vec(cmd.target,rotate(y,[-.064,0,-.045]),H*duck*step(64,69,f));
  cmd.pole=mix(cmd.pole,aim(elbow),drive);
  cmd.curl=lerp(cmd.curl,curl,drive);
  cmd.spread=lerp(.047,.016,drive);cmd.twist=.71;cmd.transport=true;
  cmd.thumb=[.51*drive,.48*drive,.38*drive];cmd.soft=.052;cmd.follow=.56+.44*extend;
  cmd.trackHand=drive;cmd.extension=extend;
  if((hit>0||openTime>0)&&marker){
   const {goal,normal,offset}=marker;
   const palmCenter=vec(goal,normal,-offset),rot=orientPalm(r,s,normal);
   const target=sub(palmCenter,rotate(rot,contact(r,s)));
   const open=openTime;
   cmd.target=vec(mix(cmd.target,target,hit),normal,-.286*hit*(1-hit));
   cmd.R=blend(cmd.R,rot,open);cmd.palmR=rot;cmd.touch=open;
   cmd.curl=lerp(cmd.curl,.033,open);cmd.spread=lerp(cmd.spread,.121,open);
   cmd.thumb=[-.127,.061,.046];
   if(hit>=.99999){
    cmd.pin={desired:palmCenter,which:'palm',type:'reach'};
    d.meet={s,normal,goal,offset}
   }
  }
 }
 function wrist(c,d,s,cmd){
  if(!cmd.trackHand||cmd.custom||cmd.pin)return;
  const p=d.p,k='hand_'+s,a=sign(s),hand=p[k],arm=p['lowerarm_'+s];
  // The wrist follows the forearm until the palm has to open for contact.
  const forward=unit(sub(hand.p,arm.p)),body=rotate(p.spine_03.R,[.085,-a,-.26-.38*cmd.extension]);
  let q=R.handFrame(c.r,s,forward,body);
  const handRoll=c.palmRotation??={},previous=handRoll[s];
  // A palm normal parallel to the moving forearm has no defined roll.
  // Transport the last orientation and damp only the angle about the arm.
  if(previous){
   const current=rotate(previous,R.compile(c.r).hands[s].forward);
   const along=mul(R.swing(current,forward),previous);
   const diff=mul(q,R.inv(along));
   const a=2*Math.atan2(dot(forward,diff.slice(1)),diff[0]);
   q=mul(axis(forward,clamp(.51*F.wrap(a),-.291,.291)),along)
  }
  handRoll[s]=q;
  let dest=blend(cmd.R,q,cmd.trackHand);
  if(cmd.touch)dest=blend(dest,cmd.palmR,cmd.touch);
  R.orient(c.r,p,k,dest)
 }
 return {score,pose,select,arm,wrist,validate,baseline,intervals,rhythm}
})(typeof Rig4!=='undefined'?Rig4:require('./rig.js'),typeof Inspect4!=='undefined'?Inspect4:require('./inspect.js'),typeof Footwork4!=='undefined'?Footwork4:require('./footwork.js'));
if(typeof module!=='undefined'&&module.exports)module.exports=Duet4;

