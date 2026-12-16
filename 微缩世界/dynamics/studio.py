"""Build a single local WebGL2 lab file. No HTTP server, telemetry, or remote assets."""
from __future__ import annotations
import json
from pathlib import Path
from .cache import HERE,ENGINE,atomic
from .library import build_library,avatar_library
from .webpack import compressed
WEB=ENGINE.parent/'WebGL2'
UI=HERE/'studio'
RAPIER=ENGINE/'node_modules/@dimforge/rapier3d-compat'
def worker():
    js=["'use strict';\nconst modules=Object.create(null);","function require(k){if(!(k in modules))throw Error('Missing module '+k);return modules[k]}"]
    for name,path in [
        ('@dimforge/rapier3d-compat',RAPIER/'dist/rapier.cjs'),
        ('../physics.cjs',ENGINE/'physics.cjs'),
        ('./volume.cjs',HERE/'volume.cjs'),('./structure.cjs',HERE/'structure.cjs'),('./shore.cjs',HERE/'shore.cjs'),('./terrain.cjs',HERE/'terrain.cjs'),('./powder.cjs',HERE/'powder.cjs'),
        *((f'./environment3/{n}.cjs',HERE/'environment3'/(n+'.cjs'))for n in ('supports','hydro','textile')),
        ('./impact.cjs',HERE/'impact.cjs')]:
        src=path.read_text('utf8').partition('//# sourceMappingURL=')[0]
        js.append('{ const module={exports:{}}; (function(module,exports,require){\n'+src+'\n})(module,module.exports,require); modules['+json.dumps(name)+']=module.exports;}')
    js.extend(["const enginePhysics=modules['./impact.cjs'];",(WEB/'dynamics-worker.js').read_text('utf8')])
    return compressed(('\n'.join(js)).encode('utf8'))
def sounds():
    home=ENGINE/'assets/acoustics'
    paths=[]
    for pat,n in [('boot_*',8),('impactSoft_heavy*',3),('bfh1_rock_falling*',4),('bfh1_rock_breaking*',3),
                  ('bfh1_wood_breaking*',2),('bfh1_glass_hit*',2),('shards',1),('splash1_0',1),('splash_0*',4),('impactWood_light*',2),('stone_bit*',4),('stone_heavy',1)]:
        paths.extend(sorted(home.glob(pat+'.wav'))[:n])
    return {p.stem:compressed(p.read_bytes())for p in paths}
def engine():
    shape="const DynamicsShore=(()=>{const module={exports:{}};"+(HERE/'shore.cjs').read_text('utf8')+"\nreturn module.exports.shore})();\n"
    return shape+'\n'.join((WEB/x).read_text('utf8') for x in ['engine.js','miniature.js','actor-stream.js','dynamics-shaders.js','dynamics.js','camera-track.js','pose-layer.js','arm-track.js','body-response.js','textiles3.js','shot-clock.js','event-audio.js','dynamics-film.js'])
def build(destination,cache,*,template=None,short=False,avatar=None,**kwargs):
    library=avatar_library(cache,avatar) if avatar else build_library(cache,actors=['crew']if short else None,actions=['brake','carry']if short else None,**kwargs)
    content=template if template is not None else (UI/'index.html').read_text('utf8')
    for key,value in {'RUNTIME':engine(),'LIBRARY':json.dumps(library,separators=(',',':'),ensure_ascii=False).replace('<','\\u003c'),
                      'WORKER':worker(),'FOLEY':json.dumps(sounds(),separators=(',',':')),'LICENSE':(RAPIER/'LICENSE').read_text('utf8')}.items():
        content=content.replace('@@'+key+'@@',value)
    if template is None:
        content=content.replace('@@STYLE@@',(UI/'style.css').read_text('utf8')).replace('@@APP@@',(UI/'pose-editor.js').read_text('utf8')+'\n'+(UI/'app.js').read_text('utf8'))
    atomic(destination,content.encode('utf8'));return Path(destination)
