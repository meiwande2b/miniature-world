"""Two independent practice outfits. Build from Studio 4's actor meshes on demand."""
from pathlib import Path
import json,hashlib
import numpy as np
from ..human import generate, HumanBase
from ..cache import sources,atomic,canonical
from ..clearance import profile
from ..library import avatar_library
from .binding import from_human

CAST={
 'chalk':('沈青',dict(style='runner',height=1.795,muscle=.588,definition=.59,shoulders=1.055,
             arm_ratio=1.053,head=.993,shape='diamond',maturity=.205,jawline=.32,cheekbones=.35,hair='short01',shoes='shoes04')),
 'lacquer':('梁骁',dict(style='winter',height=1.824,muscle=.66,definition=.619,shoulders=1.086,
             arm_ratio=1.028,head=1.003,shape='square',maturity=.62,jawline=.53,cheekbones=.38,hair='short02',shoes='shoes05'))
}
# Use separate identifiers so an old film can still be re-opened, and a
# generic editor need not carry a second pair of multi-megabyte meshes.
PRACTICE={k+'_step':k for k in CAST}
for key,base in PRACTICE.items():
    CAST[key]=(CAST[base][0]+' · 练功装',dict(CAST[base][1]))

# Keep the older cast readable. Both new roles inherit the same prototype
# and limb reference dimensions. Fittings are replaceable after casting.
STUDIO=HumanBase.studio()
FITTED={}
for key,role in [('chalk_base4','chalk'),('lacquer_base4','lacquer')]:
    label,original=CAST[role]
    actor_base=STUDIO.derive(**{k:v for k,v in original.items() if k not in ('style','outfit','shoes','hair')})
    wardrobe=dict(outfit='male_casualsuit06',shoes='shoes05',hair=original['hair'])
    FITTED[key]=(actor_base,wardrobe)
    CAST[key]=(label+' · 对练短衫',vars(actor_base.derive(**wardrobe).body).copy())
def islands(part):
    a=np.full(len(part.xyz),-1,'i');neighbors=[[]for _ in a]
    for v in part.faces:
        for j in v:neighbors[j].extend(v)
    k=0
    for i in range(len(a)):
        if a[i]>=0:continue
        a[i]=k;q=[i]
        while q:
            for n in neighbors[q.pop()]:
                if a[n]<0:a[n]=k;q.append(n)
        k+=1
    return a

def linen(dest,light,short=False):
    # UV bands: front, back, trousers, undershirt. All dimensions in rest space.
    from PIL import Image
    W=1536
    rng=np.random.default_rng(7318)
    x=np.linspace(-.664,.664,W,dtype='f')[None,:]
    a=np.arange(W)[:,None];sec=a//(W//4)
    z=((W//4-1-a%(W//4))/(W//4-1)*1.8).astype('f')
    def c(k):return np.asarray(k,dtype='f')
    tint=c([226,219,193]if light else[122,32,27])
    edge=c([44,51,48]if light else[42,29,26])
    trim=c([192,134,52]if light else[202,133,63])
    under=c([158,149,116]if light else[29,37,41])
    trousers=c([46,60,66]if light else[33,35,44])
    out=np.broadcast_to(tint,(W,W,3)).copy()
    def dye(mask,tone):
        np.copyto(out,tone,where=(mask&np.ones((W,W),bool))[:,:,None])
    def bar(k,w):return abs(z-k)<w
    ax=np.abs(x)
    dye(sec==3,under);dye(sec==2,trousers)
    dye((sec==2)&(z<.177),edge)
    dye((sec==2)&(bar(.166,.0045)|bar(.146,.002)),trim*.84)
    dye((sec<2)&(z<1.045),edge)
    dye((sec<2)&(bar(1.029,.0046)|bar(.957,.0036)),trim)
    dye((sec<2)&(z>1.49),edge)
    dye((sec<2)&bar(1.484,.0038),trim*.9)
    dye((sec<2)&(z>1.065)&(z<1.392)&(ax>.298 if light or short else ax>.483),edge)
    dye((sec<2)&(z>1.094)&(z<1.355)&(abs(ax-(.300 if light or short else .486))<.005),trim)
    if light:
        dye((sec==0)&(z>1.04)&(ax<.008),tint*.71)
        for i in range(5):
            y=z-(1.118+i*.079)
            knot=(abs(y)<.0051)&(ax<.046)
            knot|=((ax-.049)**2+(y*1.2)**2)<.0108**2
            dye((sec==0)&knot,edge)
            dye((sec==0)&(x**2+y**2<.0105**2),trim*.85)
    else:
        dye((sec==0)&(ax<.011+.221*(z-1.07))&(z>=1.06),edge)
        dye((sec==0)&(abs(ax-(.008+.221*(z-1.07)))<.0039)&(z>=1.06),trim)
    # Woven yarn, wash and seam shadows, authored directly as a new material.
    out*= (1+rng.normal(0,.029,(W,W))+.020*np.cos(171*z+np.sin(20*x)*2)+.013*np.sin(1342*x)+.011*np.cos(466*z))[:,:,None]
    Image.fromarray(np.clip(out,0,255).astype('uint8')).save(dest)
def training_cut(model,groups):
    """Fit the training uniform to the selected actor before computing its envelope."""
    fabric,shoes=model.parts[:2]
    h=model.rig.head
    scale=model.rig.height/1.8
    boot_groups=islands(shoes)
    def ramp(a,b,v):
        t=np.clip((v-a)/(b-a),0,1)
        return t*t*(3-2*t)
    for side,sign in [('l',1),('r',-1)]:
        ankle=h['foot_'+side]
        calf=h['calf_'+side]-ankle
        cuff=(groups==1)&(sign*fabric.xyz[:,1]>0)
        height=(fabric.xyz[:,2]-ankle[2])/scale
        # Finish above the tongue. The hem follows the shin as the shoe
        # pivots on the ball, never the laces. Keep the original fabric grid.
        ease=ramp(.262,.006,height)*cuff
        fabric.xyz+=ease[:,None]*(.070-height[cuff].min())*scale*(calf/calf[2])
        ease=ramp(.201,.108,(fabric.xyz[:,2]-ankle[2])/scale)*cuff
        fabric.weights*=1-ease[:,None]
        fabric.weights[:,model.rig.index['calf_'+side]]+=ease
        # The visible knit sock has its own surface between shoe and cuff.
        sock=(boot_groups>=2)&(sign*shoes.xyz[:,1]>0)
        offset=shoes.xyz[sock]-ankle
        z=offset[:,2:3]/scale
        offset-=calf*offset[:,2:3]/calf[2]
        length=np.maximum(.0001,np.linalg.norm(offset,axis=1,keepdims=True))
        # Taper the concealed knit inside the cuff. A full thickness
        # cylinder continuing up the moving calf catches the inner seam.
        target=(.032-.014*ramp(.032,.078,z))*scale
        shoes.xyz[sock]+=offset*(target/length-1)*ramp(.004,.029,z)
        # Keep the inside crease clear of a folded forearm. The front
        # portion of the existing sleeve needs a little ease, not length.
        arm=h['upperarm_'+side];axis=h['lowerarm_'+side]-arm
        offset=fabric.xyz-arm
        u=(offset@axis)/(axis@axis)
        normal=offset-u[:,None]*axis
        length=np.linalg.norm(normal,axis=1)/scale
        sleeve=ramp(.115,.43,u)*ramp(.088,.069,length)*(groups==0)
        front=ramp(.003,.042,normal[:,0]/scale)
        fabric.xyz+=normal*(sleeve*(.064+.092*front))[:,None]

def tailor(model,light,root,short=False):
    part=model.parts[0];scale=model.rig.height/1.8
    groups=islands(part);suit=(0 if light or short else 1);trouser=(1 if light or short else 3)
    h=model.rig.head
    x,y,z=(part.xyz/scale).T
    # Ease the trousers above the knees and below the hip. Keep the ankles fitted.
    side=np.sign(y);ux=np.interp(z,[.085,.5,.97],[.012,.025,-.01])
    uy=side*np.interp(z,[.085,.5,.97],[.194,.153,.108])
    zone=np.clip(np.minimum((z-(.215 if short else .135))*14,(.951-z)*9),0,1)*(groups==trouser)
    ripple=np.sin(49*z+.56*np.sin(87*z)+18*x+8*y)*.028+np.cos(93*z+24*y)*.018
    part.xyz[:,0]+=scale*(x-ux)*zone*(.208+ripple)
    part.xyz[:,1]+=scale*(y-uy)*zone*(.142+ripple)*np.clip((abs(y)-.035)*17,0,1)
    top=(groups==suit)&(np.abs(y)<.201)&(z<1.093)
    part.xyz[top,0]*=1.031;part.xyz[top,1]*=1.024
    if short:training_cut(model,groups)
    # Split front and back islands to avoid reflecting the toggles onto the back.
    x,y,z=(part.xyz/scale).T;faces=np.asarray(part.faces)
    v=faces.ravel()
    faceGroup=groups[faces[:,0]]
    band=np.where(faceGroup==suit,np.where(x[faces].mean(1)>.032,0,1),np.where(faceGroup==trouser,2,3))
    part.uv=np.column_stack([.5+y[v]/1.328,1-(np.repeat(band,faces.shape[1])+(1-z[v]/1.8))*.25])
    part.diffuse=root/'weave.png';linen(part.diffuse,light,short)
    model.rig.envelope=profile(model)
    if short:
        # Cross-body clearance is evaluated in chest space. Measure the
        # side panel independently of the opening at the end of the sleeve.
        for side in ['l','r']:
            seam=model.rig.envelope.get('axilla_'+side)
            if seam:model.rig.envelope['sleeve_'+side]=seam[1]+.70*seam[0]
    return model

def practice(model,light):
    """Tailor only the independent fabric and sock islands, never the body."""
    suit,shoes=model.parts[:2]
    h=model.rig.head;H=model.rig.height/1.8
    group=islands(suit);shoe_id=islands(shoes)
    def ease(a,b,t):
        x=np.clip((t-a)/(b-a),0.,1.)
        return x*x*(3.-2.*x)
    # Finish the trouser just above the collar. The sock continues into
    # the leg. Use the moving shin's centreline rather than the world axis.
    for side,polarity in [('l',1),('r',-1)]:
        foot=h['foot_'+side];shin=h['calf_'+side]-foot
        z=suit.xyz[:,2]
        lower=(group==(1 if light else 3))&(polarity*suit.xyz[:,1]>0)
        taper=ease(.32,.10,(z-foot[2])/H)*lower
        bottom=np.min(z[lower])
        suit.xyz+=taper[:,None]*shin*(foot[2]+.048*H-bottom)/shin[2]
        cuff=suit.xyz-foot
        cuff-=shin*cuff[:,2:3]/shin[2]
        suit.xyz+=cuff*(.082*taper[:,None])
        # The default shoe fit tucks socks into full-length trousers.
        # Rebuild a rounded exposed ankle, tapering only inside this cuff.
        sock=(shoe_id>=2)&(shoes.xyz[:,1]*polarity>0)
        delta=shoes.xyz[sock]-foot
        height=delta[:,2:3]/H
        delta-=shin*delta[:,2:3]/shin[2]
        radius=np.maximum(np.linalg.norm(delta,axis=1,keepdims=True),.001)
        target=H*(.035-.016*ease(.046,.096,height))
        shoes.xyz[sock]+=delta*(target/radius-1.)*ease(.002,.031,height)
        if not light:continue
        # Add ease around the short sleeve seam in arm-local coordinates.
        shoulder=h['upperarm_'+side];axis=h['lowerarm_'+side]-shoulder
        d=suit.xyz-shoulder;t=(d@axis)/(axis@axis)
        radial=d-t[:,None]*axis
        dist=np.linalg.norm(radial,axis=1)
        sleeve=ease(.045,.33,t)*ease(.097,.075,dist/H)*(group==0)
        suit.xyz+=radial*(sleeve*.288)[:,None]
    model.rig.envelope=profile(model)
    return model

def model_for(name,root):
    if name in FITTED:
        base,wardrobe=FITTED[name]
        return tailor(base.build(**wardrobe),name=='chalk_base4',root,short=True)
    params=CAST[name][1];light=PRACTICE.get(name,name)=='chalk'
    if name not in PRACTICE:return tailor(generate(params),light,root)
    return practice(tailor(HumanBase(params).build(),light,root),light)

def actor(name,cache,level=2):
    label,params=CAST[name]
    key=sources(dict(name=name,params=params,quality=level),[Path(__file__),Path(__file__).with_name('binding.py'),
          Path(__file__).with_name('atelier.py'),*(Path(__file__).parents[1]/s for s in ['human.py','fitting.py','webpack.py','detail.py','clearance.py'])])
    root=Path(cache)/'costume4'/key;root.mkdir(exist_ok=True,parents=True)
    target=root/(name+'.bin')
    if not target.is_file():
        model=model_for(name,root)
        a=from_human(model,name=label,detail=level,resolution=1536 if level==2 else 1024)
        a.save(target)
    return target
def add(assets,cache,ids,level=2):
    for key in CAST:
        if key not in ids:continue
        doc=avatar_library(cache,actor(key,cache,level))
        a=doc['actors'][0];a.update(id=key,external=True,source_hash=doc['avatar_key'],detail4=level)
        assets['actors'].append(a)

