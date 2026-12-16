"""Standalone 3D editor, exchange format and publishing bridge for Miniature World."""
from pathlib import Path
import argparse, json
from contextvars import ContextVar
generation=ContextVar('studio_generation',default=3)
major=generation.get
def command():return 'studio4' if major()==4 else 'studio'
def title():return f'微缩世界 {major()}.0'
from ..cache import atomic, canonical, ENGINE
from ..studio import WEB,worker,sounds,engine,RAPIER
from ..library import build_library,avatar_library
HERE=Path(__file__).resolve().parent
# Keep legacy scripts, projects and UI labels on their own format generation.
VERSION='3.0'
def inline(data):
    return canonical(data).decode('utf8').replace('<','\\u003c').replace('\u2028','\\u2028').replace('\u2029','\\u2029')
def read(p):
    return Path(p).read_text('utf8')
def read_variants(path):
    """Optional, self-contained scene cards. Never load file paths from a card."""
    if not path:return []
    import base64
    items=json.loads(Path(path).read_text('utf-8-sig'))
    if not isinstance(items,list):raise ValueError('场景组应为列表')
    for item in items:
        doc=item.get('doc') if isinstance(item,dict) else None
        if (not isinstance(doc,dict) or doc.get('format')!='MiniatureStudio'
                or doc.get('version') not in (3,4) or not isinstance(doc.get('name'),str)
                or not isinstance(doc.get('units'),list) or not all(isinstance(u,dict) for u in doc['units'])
                or not isinstance(doc.get('frames'),int) or not isinstance(item.get('brief',''),str)):
            raise ValueError('场景组包含无效工程')
        if item.get('cover'):
            raw=base64.b64decode(item['cover'],validate=True)
            if raw[:4]!=b'RIFF' or raw[8:12]!=b'WEBP':raise ValueError('场景缩略图应为 WebP')
    return items

def bundle(dest,cache,project=None,avatars=(),*,full=True,variants=()):
    cache=Path(cache);out=Path(dest)
    assets=build_library(cache)
    if major()==4:
        from .. import studio4
        studio4.extend(assets,cache,project,full=full)
    for file in avatars:
        if Path(file).suffix.lower()=='.glb':
            from .desktop import asset
            file=asset(cache,file)
        source=avatar_library(cache,file);extra=source['actors'][0]
        if any(a['id']==extra['id'] for a in assets['actors']):continue
        extra['external']=True;extra['source_hash']=source['avatar_key']
        assets['actors'].append(extra)
    if variants:
        ids={a['id'] for a in assets['actors']}
        missing={str(u.get('model')) for item in variants for u in item['doc']['units']
                 if u.get('kind')=='human' and u.get('model') not in ids}
        if missing:raise ValueError('场景组缺少角色包 '+', '.join(sorted(missing)))
        assets['variations']=variants
    import gzip,base64
    for action in assets['actions']:
        who=assets['actors'][0]
        blob=who['team']['primary'] if action['id']=='team' else who['clips'][action['id']]
        raw=gzip.decompress(base64.b64decode(blob))
        info=json.loads(raw[4:4+int.from_bytes(raw[:4],'little')])
        action['count']=info['frames']
    if major()==3:assets['v']=VERSION
    assets['thumbs']={f.stem:base64.b64encode(f.read_bytes()).decode('ascii') for f in sorted((HERE/'thumbnails').glob('*.webp'))}
    if major()==4:
        assets['thumbs'].update({f.stem:base64.b64encode(f.read_bytes()).decode('ascii') for f in (studio4.HERE/'thumbnails').glob('*.webp')})
    scripts=engine()+'\n'+'\n'.join(read(WEB/x) for x in ['environment3.js','performer3.js','cinema3.js'] if (WEB/x).is_file())
    if major()==4:scripts=read(studio4.HERE/'wardrobe.js')+'\n'+scripts
    scripts=scripts.replace('</script','<\\/script')
    app='\n'.join(read(HERE/(f+'.js')) for f in ('terrain','project','motion','transition','framing','props','effects','stage','sound','media','bake','direct_body','direct','icons','lightmeter','proof'))
    credits=read(HERE.parent/'studio'/'index.html').split('<h3>素材与许可</h3>')[1].split('</article>')[0]
    credits=credits.replace('@@LICENSE@@',read(RAPIER/'LICENSE'))
    credits=credits.replace('<details>','<p>另用 rubberduck 的 <a href="https://opengameart.org/content/40-cc0-water-splash-slime-sfx" target="_blank" rel="noreferrer">CC0 水声录音</a>。衣料、鞋底与石材摩擦的 CC0 音效由 Iochi Glaucus、GboxMikeFozzy、Vrymaa 提供，经过裁剪、混合和变速。</p><details>',1)
    credits=credits.replace('<details>','<p>Rapier 3D 随离线物理线程打包，移除了源映射地址。外部资产保留各自的使用授权。</p><details>',1)
    page=read(HERE/'index.html').replace('@@STYLE@@',read(HERE/'style.css')).replace('@@CREDITS@@',credits)
    if major()==4:
        page=page.replace('<h3>素材与许可</h3>','<h3>素材与许可</h3><p>拍掌声由 Roberto 录制，来自 <a href="https://github.com/freepats/world-percussion" target="_blank" rel="noreferrer">FreePats World Percussion</a>，CC0。转向范例在本地用 <a href="https://github.com/NVlabs/motionbricks" target="_blank" rel="noreferrer">NVIDIA MotionBricks</a> 和自制姿势生成。离线页面不含推理模型。</p>')
        page,more=studio4.application(page,cache)
        app+='\n'+more
    app+='\n'+read(HERE/'editor.js')
    from ..webpack import compressed
    from io import BytesIO
    import wave
    foley=sounds()
    audio=ENGINE/'assets'/'acoustics'
    if major()==4:
        for location,pat in [(studio4.HERE/'audio','clap4_*.wav'),(studio4.HERE/'audio','stage4_*.wav'),(audio,'footstep_concrete_*.wav')]:
            for p in sorted(location.glob(pat)):foley[p.stem]=compressed(p.read_bytes())
    for pat in ('sole*','bfh1_wood_hit*','bfh1_wood_falling*','splash2_0','stone_slide_a','footstep_wood_*','impactMetal_medium_*','impactPlank_medium_*','loop_water_03'):
        for p in sorted(audio.glob(pat+'.wav')):foley[p.stem]=compressed(p.read_bytes())
    with wave.open(str(audio/'cloth.wav'),'rb')as wav:
        for i,sec in enumerate((3.52,7.1,12.16,15.72,20.21,23.57)):
            wavebytes=BytesIO();wav.setpos(round(sec*48000))
            with wave.open(wavebytes,'wb')as destwav:
                destwav.setparams((1,2,48000,0,'NONE','PCM'))
                destwav.writeframes(wav.readframes(14400))
            foley['fold_'+str(i)]=compressed(wavebytes.getvalue())
    data='const LIB='+inline(assets)+';const WORKER_CODE='+inline(worker())+';const FOLEY='+inline(foley)+';const INITIAL='+inline(project)+';'

    page=page.replace('@@RUNTIME@@',scripts).replace('@@APP@@',app).replace('@@DATA@@',data)
    atomic(out,page.encode('utf8'));return out
def main(argv):
    ap=argparse.ArgumentParser(prog='shoot.py '+command(),description=title()+' 交互编辑器')
    sub=ap.add_subparsers(dest='task',required=True)
    build=sub.add_parser('build',help='生成离线编辑器或带工程的独立页面')
    build.add_argument('--out',type=Path,required=True)
    build.add_argument('--cache',type=Path)
    build.add_argument('--project',type=Path)
    build.add_argument('--avatar',type=Path,action='append',default=[])
    version=VERSION
    if major()==4:
        from ..studio4 import VERSION as version
        build.add_argument('--variants',type=Path,help='附带可切换的场景组 JSON')
        ap.add_argument('--hero',action='store_true',help='内置角色使用特写网格')
        sub.add_parser('bind',help='生成带绑定和蒙皮的自定义人形')
        sub.add_parser('reel',help='使用同一帧率组合工程，保留每段拟音与帧缓存')
        sub.add_parser('act',help='按时长、先手和偏好自动编排双人动作，也可逐段写中文或 JSON')
        sub.add_parser('import-motion',help='从 BVH 或内嵌动画 GLB 转换动作')
        sub.add_parser('inbetween',help='用本地 MotionBricks 生成动作衔接')
        sub.add_parser('audit',help='逐帧检查动作和接触，输出 JSON')
    ap.add_argument('--version',action='version',version=version)
    for cmd_name,help in [('preview','导出实时预演和静帧'),('bake','编辑器工程烘焙为可编辑 Blender 工程'),('render','计时导出 MP4'),('dxr','从 Blender 导出 DXR 预览静帧'),('test','运行兼容与回归检查')]:
        sub.add_parser(cmd_name,help=help)
    sub.add_parser('desktop',help='本机工作室，带 GLB 导入和原生出片功能')
    if argv and argv[0]=='desktop':
        from .desktop import launch
        return launch(argv[1:])
    sub.add_parser('avatar',help='直接从人形 GLB 创建角色包')
    if argv and argv[0]=='avatar':
        from ..glb3 import main as avatar_main
        return avatar_main(argv[1:])
    if argv and argv[0] in ('render','bake','preview','dxr','test'):
        from .publish import run
        return run(argv)
    a=ap.parse_args(argv)
    if a.out.suffix.lower()!='.html':ap.error('输出以 .html 结尾')
    project=json.loads(a.project.read_text('utf-8-sig'))if a.project else None
    print(bundle(a.out,a.cache or a.out.parent/'.studio-cache',project,a.avatar,
                 variants=read_variants(getattr(a,'variants',None))))

