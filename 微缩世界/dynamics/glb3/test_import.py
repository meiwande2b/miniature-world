"""Run with python -m unittest dynamics.glb3.test_import. No Blender or existing artwork."""
import io,json,struct,tempfile,unittest
from pathlib import Path
import numpy as np
from PIL import Image
from ..avatar import Avatar
from ..cache import canonical
from ..library import create_action
from ..webpack import indexed
from . import convert
from .fixture import fixture


def array(model,entry,dtype,stride=1):
    start,size=model.meta[entry] if isinstance(entry,str) else entry
    head=4+int.from_bytes(model.mesh[:4],'little')
    return np.frombuffer(model.mesh,dtype,offset=head+start,count=size).reshape(-1,stride)


class DirectGLB(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp=tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.folder=Path(cls.tmp.name)
        cls.file=cls.folder/'mannequin.glb'
        cls.human=fixture(cls.file)
        cls.raw=cls.file.read_bytes()
        cls.end=20+int.from_bytes(cls.raw[12:16],'little')

    def variant(self,edit):
        data=json.loads(self.raw[20:self.end])
        edit(data)
        text=canonical(data);text+=b' '*((-len(text))%4)
        tail=self.raw[self.end:]
        file=self.folder/'variant.glb'
        file.write_bytes(struct.pack('<4sIII4s',b'glTF',2,20+len(text)+len(tail),len(text),b'JSON')+text+tail)
        return file

    def test_rest_mesh_skin_and_face(self):
        out=self.folder/'actor.bin'
        convert(self.file,out)
        model=Avatar.open(out)
        layers=[indexed(mesh,False) for mesh in self.human.parts]
        original=self.human.rig
        def join(k):return np.concatenate([a[k] for a in layers])
        center=(original.head['thigh_l']+original.head['thigh_r'])*.5
        center[2]=join('p')[:,2].min()
        self.assertEqual(set(model.rig.names),set(original.names))
        for k in model.rig.names:
            np.testing.assert_allclose(model.rig.head[k],original.head[k]-center,atol=2e-6)
        np.testing.assert_allclose(array(model,'p','<f4',3),join('p')-center,atol=2e-6)
        np.testing.assert_allclose(array(model,'uv','<f4',2),join('uv'),atol=1e-6)
        np.testing.assert_allclose(array(model,'n','<i2',3)/32767,join('n'),atol=.00002)
        ids=array(model,'joints','u1',4);weights=array(model,'weights','u1',4)
        self.assertTrue(np.all(weights.sum(axis=1)==255))
        cast=np.array([model.rig.index[k] for k in original.names])
        a=np.zeros((len(ids),len(cast)),'i');b=a.copy();v=np.arange(len(ids))[:,None]
        np.add.at(a,(v,ids),weights);np.add.at(b,(v,cast[join('joints')]),join('weights'))
        np.testing.assert_array_equal(a,b)
        self.assertTrue({'smile','jaw','blink'}<=set(model.meta['animated']))
        self.assertEqual(len(array(model,'delta','<f2',4)),len(join('delta')))
        hair=array(model,model.meta['materials'][3]['image'],'u1').tobytes()
        with Image.open(io.BytesIO(hair)) as im:self.assertEqual(im.convert('RGBA').getextrema()[3],(0,255))
        for action in ('portrait','haul'):
            take,_,_=create_action(model,action)
            self.assertTrue(np.isfinite(take.transforms).all())

    def test_minimal_semantics_and_posed_nodes(self):
        def change(doc):
            for n in doc['nodes']:
                name=n['name']
                if name=='mixamorig:Hips':n['name']='Waist'
                elif name=='mixamorig:LeftForeArm':n['translation']=[.8,.4,.7]
                elif name.startswith('mixamorig:') and not any(k in name for k in ('Head','Arm','Hand','Leg','Foot')):
                    n['name']='aux_'+name.split(':')[1]
                elif not name.startswith('mixamorig:') and name!='Root':n['name']='aux_'+name
            for mesh in doc['meshes']:
                for part in mesh['primitives']:
                    part.pop('material');part.pop('targets',None)
                    part['attributes'].pop('NORMAL')
        modified=self.variant(change)
        out=self.folder/'minimal.bin'
        with self.assertRaisesRegex(ValueError,'pelvis'):convert(modified,out)
        self.assertFalse(out.exists())
        model=convert(modified,out,scale=1.1,mapping={'pelvis':'Waist'})
        self.assertEqual(len(model.rig.names),23)
        self.assertEqual(len(model.meta['materials']),1)
        self.assertAlmostEqual(model.rig.arm,self.human.rig.arm*1.1,places=5)
        self.assertEqual(model.meta['animated'],[])
        take,_,_=create_action(model,'walk')
        self.assertTrue(np.isfinite(take.transforms).all())

    def test_reject_invalid_input_before_replacing_output(self):
        out=self.folder/'existing.bin';out.write_bytes(b'unmodified')
        cases=[
            (lambda d:d['images'][0].update(uri='../unrelated.png'),'URI'),
            (lambda d:d['buffers'][0].update(uri='https://invalid.example/a.bin'),'URI'),
            (lambda d:d['bufferViews'][0].update(byteOffset=len(self.raw)),'bufferView'),
            (lambda d:d['accessors'][0].update(byteOffset=len(self.raw)),'bufferView'),
            (lambda d:d['nodes'][0]['children'].append(0),'循环'),
            (lambda d:d.update(extensionsRequired=['KHR_draco_mesh_compression']),'Draco|draco'),
        ]
        for edit,expect in cases:
            with self.subTest(case=expect),self.assertRaisesRegex(ValueError,expect):
                convert(self.variant(edit),out)
            self.assertEqual(out.read_bytes(),b'unmodified')
