"""Studio 3.0 display samples, kept separately from the original physical take."""
import base64
from dataclasses import replace
import numpy as np
from dynamics.math3 import matrix


class Presentation:
    """Combine the original breakpoints and exact in-between poses on one key grid."""
    def __init__(self,clock,packet):
        if packet.get('version')!=1:
            raise ValueError('unsupported studio presentation packet')
        idx=np.asarray(packet['indices'])
        if (idx.ndim!=1 or not len(idx) or idx.dtype.kind not in 'iu'
                or idx[0]<0 or idx[-1]>=clock.frames or np.any(np.diff(idx)<=0)):
            raise ValueError('invalid display frame indices')
        supplied=np.zeros(clock.frames,bool)
        supplied[idx]=True
        fractional=np.abs(clock.samples-np.rint(clock.samples))
        if np.any(fractional[~supplied]>1.01e-7) or np.any(fractional[supplied]<.99e-7):
            raise ValueError('studio presentation clock mismatch')
        self.n=clock.n
        self.count=len(idx)
        # Blender 4.5 merges F-curve keys <.01 frames apart on update,
        # keeping the last value. Protect the display key on both sides,
        # including a float32 margin for the longest studio time line.
        near=np.rint(clock.edit).astype(int)
        gap=np.abs(clock.edit-near)
        close=gap<.0125
        keep=~(supplied[near] & close)
        original=np.where(close & ~supplied[near],near,clock.edit)
        times=np.concatenate((original,idx))
        order=np.argsort(times)
        self.order=order[np.r_[keep,np.ones(self.count,bool)][order]]
        self.times=(1+times[self.order]).astype('f')
        if np.any(np.diff(self.times)<=0):
            raise ValueError('non-increasing studio key times')

    def merge(self,source,extra):
        a=np.asarray(source)
        b=np.asarray(extra)
        if (a.shape[:1]!=(self.n,) or b.shape!=(self.count,*a.shape[1:])
                or not np.isfinite(b).all()):
            raise ValueError('invalid studio presentation track')
        return np.concatenate((a,b),axis=0)[self.order]

    def take(self,tk,spec):
        extra=spec['presentation']
        def read(key,*shape):
            raw=base64.b64decode(extra[key],validate=True)
            return np.frombuffer(raw,'<f4').reshape(self.count,*shape)
        rows=read('pose',len(tk.names),7)
        q=rows[...,3:]
        if np.max(np.abs(np.linalg.norm(q,axis=-1)-1))>.0004:
            raise ValueError('invalid presentation joint quaternion')
        matrices=np.concatenate((matrix(q),rows[...,:3,None]),axis=-1)
        weights=read('weights',len(spec['morphs']))
        channels={k:self.merge(tk.channels[k],values) for k,values in zip(spec['morphs'],weights.T)}
        # Only the temporary Blender action uses these samples. The saved take,
        # its contacts and events all stay in original physical time.
        return replace(tk,transforms=self.merge(tk.transforms,matrices),
                       channels=channels,contacts={},events=[])

    def retime(self,*owners):
        """Move dense editable keys without resampling local FK or interpolating twice."""
        for owner in owners:
            anim=owner.animation_data
            if not anim or not anim.action:continue
            for fc in anim.action.fcurves:
                keys=fc.keyframe_points
                if len(keys)<=1:continue
                if len(keys)!=len(self.times):
                    raise ValueError('unexpected key count on '+owner.name+' '+fc.data_path)
                xy=np.empty((len(keys),2),'f')
                keys.foreach_get('co',xy.ravel())
                xy[:,0]=self.times
                keys.foreach_set('co',xy.ravel())
                fc.update()
