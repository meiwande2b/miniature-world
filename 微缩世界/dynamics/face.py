"""Expression targets and iris palettes shared by Blender and the WebGL2 studio."""
import numpy as np

# sRGB pigment, light is mixed separately. The lens and sclera keep their own values.
IRISES={'brown':('深棕',0x684936),'amber':('琥珀',0xb17a41),'grey':('灰蓝',0x66818e),
        'jade':('松绿',0x58836a),'blue':('水蓝',0x35ade2),'ruby':('朱红',0xd74741)}
PRESETS={
 'relaxed':('放松',dict(lips=.144)),
 'warm':('微笑',dict(smile=.563,squint=.162,brow=.089,jaw=.054)),
 'startled':('惊讶',dict(wide=.73,brow=.527,part=.31,jaw=.256,nostril=.24)),
 'resolve':('凝神',dict(focus=.683,squint=.284,lips=.31,nostril=.266)),
 'worry':('担心',dict(worried=.722,brow=.08,frown=.327,part=.249,jaw=.052)),
 'effort':('用力',dict(focus=.468,strain=.563,nostril=.439,sneer=.189,squint=.347,jaw=.058)),
 'wink':('眨眼',dict(wink_r=.964,brow=.242,smile=.462,squint=.046)),
}
MORPHS=('wink_l','wink_r','squint','wide','smile','brow','focus','worried','jaw','lips','strain','part','purse','nostril','sneer','frown')
def blend(take,preset,amount=1.):
    """Mix a named face over a take without muting muscle, garment or breath controls."""
    if preset=='source':return take
    if preset not in PRESETS:raise ValueError('unknown facial preset')
    values=PRESETS[preset][1]
    w=np.broadcast_to(np.asarray(amount,float),(len(take),))
    if not np.all((w>=0.)&(w<=1.)):raise ValueError('facial weight outside 0–1')
    for key in MORPHS:
        target=values.get(key,0.)
        if key in ('wide','squint','wink_r','wink_l'):target=target*(1.-take.channels.get('blink',0.))
        take.channels[key]=np.asarray(take.channels.get(key,0.)*(1.-w)+target*w,dtype='f')
    return take
def options():
    return dict(presets=PRESETS,morphs=MORPHS,irises={k:[title,[(rgb>>s&255)/255. for s in (16,8,0)]]for k,(title,rgb)in IRISES.items()})

