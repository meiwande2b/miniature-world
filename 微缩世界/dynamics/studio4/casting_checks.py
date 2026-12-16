"""Run with python -B -m dynamics.studio4.casting_checks. No GUI or renderer."""
from __future__ import annotations
import json
from pathlib import Path
import subprocess
import tempfile
import numpy as np
from ..human import Body, HumanBase, generate
from .atelier import recipe
from .examples.casting import lineup


def lengths(actor):
    r = actor.rig.head
    def length(x, y):
        return np.linalg.norm(r[x+'_r']-r[y+'_r'])
    return np.array([length('upperarm', 'lowerarm')+length('lowerarm', 'hand'),
                     length('thigh', 'calf')+length('calf', 'foot'),
                     length('hand', 'middle_01'), length('foot', 'ball')])


def check_geometry():
    base = HumanBase()
    original = base.build()
    rest = lengths(original)
    for j, name in enumerate(('arm_ratio', 'leg_ratio', 'hand_ratio', 'foot_ratio')):
        for scale in (.84, 1.16):
            variant = base.build(**{name: scale})
            ratio = lengths(variant) / rest
            # The shoe scales in the sagittal direction, not vertically.
            if j == 3:
                assert (ratio[j]-1) * (scale-1) > 0 and abs(ratio[j]-scale) < .08, ratio
            else:
                assert abs(ratio[j]-scale) < 2e-5, (name, ratio)
            np.testing.assert_allclose(np.delete(ratio, j), 1, atol=2e-5)
            assert variant.layers['skin'].faces == original.layers['skin'].faces
    legacy = Body(arm_ratio=.93875, leg_ratio=1.03, iris='jade', eye_light=.12,
                  secondary=False, complexion=.87)
    assert recipe(json.loads(json.dumps(vars(legacy)))) == legacy
    actor = generate(legacy)
    clone = actor.variant(hair='short02')
    np.testing.assert_allclose(lengths(actor), lengths(clone), atol=1e-8)
    assert clone.body.reference_arm == legacy.arm_ratio
    assert clone.body.reference_leg == legacy.leg_ratio
    assert clone.body.eye_light == .12 and clone.body.iris == 'jade'
    for layer in ('skin', 'fabric', 'shoes'):
        a, b = actor.layers[layer], clone.layers[layer]
        for field in ('xyz', 'uv', 'weights'):
            assert not np.shares_memory(getattr(a,field), getattr(b,field))
        assert a.faces is not b.faces and a.faces == b.faces
    for bad in ({'arm_ratio':False}, {'secondary':1}, {'iris':['jade']},
                {'reference_arm':.96}, {'hand_ratio':None}, {'eye_light':float('nan')}):
        try:
            recipe(bad)
        except ValueError:
            continue
        raise AssertionError(bad)


def check_training():
    """A change of apparel may shift floor height but cannot recast a performer."""
    from .costume import STUDIO, FITTED, model_for
    assert STUDIO.body == next(lineup())[1].body
    with tempfile.TemporaryDirectory(prefix='mw4-training-') as folder:
        for name, (role, wardrobe) in FITTED.items():
            assert role.body.reference_arm == STUDIO.body.reference_arm
            assert role.body.reference_leg == STUDIO.body.reference_leg
            rest = role.build()
            fitted = model_for(name, Path(folder))
            assert fitted.body == recipe({**vars(role.body), **wardrobe})
            assert fitted.parts[0].label == wardrobe['outfit']
            assert fitted.parts[1].label == wardrobe['shoes']
            assert fitted.parts[3].label == wardrobe['hair']
            assert not np.shares_memory(fitted.layers['skin'].xyz, fitted.layers['fabric'].xyz)
            for model in (rest, fitted):
                assert model.layers['skin'].faces == rest.layers['skin'].faces
                np.testing.assert_allclose(model.layers['skin'].xyz - model.rig.head['pelvis'],
                    rest.layers['skin'].xyz - rest.rig.head['pelvis'], rtol=0, atol=1.e-6)
            for k, size in rest.rig.lengths.items():
                if not k.startswith('tail'):
                    assert abs(fitted.rig.lengths[k] - size) < 1.e-6, (name, k)
            np.testing.assert_allclose(fitted.layers['fabric'].weights.sum(axis=1), 1., atol=1.e-5)


def run():
    check_geometry()
    check_training()
    with tempfile.TemporaryDirectory(prefix='mw4-casting-') as work:
        paths = []
        for i, (_, base) in enumerate(lineup()):
            person = base.build()
            rig = person.rig.as_dict()
            for s in ('l', 'r'):
                rim = rig['envelope']['calf_'+s+'_rim']
                assert len(rim) == 9 and min(rim) > 0 and np.isfinite(rim).all()
            path = Path(work) / f'{i}.json'
            path.write_text(json.dumps(rig,allow_nan=False),encoding='utf-8')
            paths.append(path)
        subprocess.run(['node',Path(__file__).with_suffix('.cjs'),*paths],check=True)


if __name__ == '__main__':
    run()
