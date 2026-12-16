"""CPU-only regression for the optional joint layer. No browser or renderer."""
import unittest
import numpy as np
from . import adapt,articulate
from .__main__ import deck
from ..contact import inspect
from ..human import generate,Body
from ..library import create_action
from ..math3 import transpose


def local(take,rig,bone):
    return transpose(take.rotation(rig.parents[bone]))@take.rotation(bone)


def angle(rotations):
    return np.degrees(np.arccos(np.clip((np.trace(rotations,axis1=-2,axis2=-1)-1)*.5,-1,1)))


def peak(take,rig,bone):
    q=local(take,rig,bone)
    return float(angle(q[1:]@transpose(q[:-1])).max())


class Articulation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.actor=generate(Body(style='track',height=1.626,arm_ratio=1.025,shoulders=.966))
        cls.rig=cls.actor.rig

    def action(self,name):
        return create_action(self.actor,name)[0]

    def check(self,take):
        before=take.transforms.copy()
        result=articulate(take,self.rig)
        self.assertTrue(np.array_equal(take.transforms,before))
        self.assertFalse(np.shares_memory(result.transforms,take.transforms))
        self.assertEqual(len(result),len(take))
        self.assertLess(inspect(result,self.rig)['length_error_mm'],.35)
        for j,k in enumerate(take.names):
            if k=='Root' or k.startswith(('thigh_','calf_','foot_','ball_')):
                np.testing.assert_array_equal(result.transforms[:,j],before[:,j])
        for k,mask in take.contacts.items():np.testing.assert_array_equal(result.contacts[k],mask)
        for k,channel in take.channels.items():
            if not k.startswith(('flex_','lift_','bend_')):
                np.testing.assert_array_equal(result.channels[k],channel)
        return result

    def test_spine_and_wrist(self):
        crouch=self.action('crouch')
        result=self.check(crouch)
        self.assertLess(peak(result,self.rig,'hand_l'),peak(crouch,self.rig,'hand_l')*.65)
        before=angle(local(crouch,self.rig,'spine_01')).max()
        after=angle(local(result,self.rig,'spine_01')).max()
        self.assertLess(after,before)
        self.assertLess(result.info['articulation']['chestShift'],.03)

    def test_turn_and_fingers(self):
        turn=self.action('turn')
        result=self.check(turn)
        for s in ('l','r'):
            fingers=[angle(local(result,self.rig,k+'_02_'+s)) for k in ('index','middle','ring','pinky')]
            self.assertGreater(np.std(fingers,axis=0).mean(),1.)
            self.assertGreater(np.ptp(fingers[1]),1.)
            self.assertLess(peak(result,self.rig,'hand_'+s),peak(turn,self.rig,'hand_'+s))

    def test_approach_to_hand_contact(self):
        source=adapt(self.action('walk'),self.rig,deck())
        result=self.check(source)
        holds=[e for e in source.events if e['type']=='brace']
        self.assertEqual(len(holds),2)
        for e in holds:
            s=e['side'];count=result.info['articulation']['locked'][s]
            self.assertGreater(count,8)
            section=slice(e['frame'],e['frame']+count)
            for name in ('hand','thumb_02','middle_03'):
                j=self.rig.index[name+'_'+s]
                np.testing.assert_array_equal(result.transforms[section,j],source.transforms[section,j])
            self.assertLess(peak(result,self.rig,'lowerarm_'+s),peak(source,self.rig,'lowerarm_'+s))
            k='flex_'+s
            self.assertLess(abs(np.diff(result.channels[k])).max(),abs(np.diff(source.channels[k])).max())

    def test_locked_and_disabled(self):
        for name,gain in [('carry',1.),('walk',0.)]:
            source=self.action(name)
            result=articulate(source,self.rig,strength=gain)
            np.testing.assert_array_equal(source.transforms,result.transforms)
            for k,v in source.channels.items():np.testing.assert_array_equal(v,result.channels[k])

