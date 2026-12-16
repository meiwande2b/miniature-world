"""Offline Mandarin voice bank. Run in the local render_tools/runtime/python312 environment.
Accept a JSON array of {name, text, sid, speed} and render one mono WAV per line.
"""
import argparse, json, os, sys, wave
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]/'work/render_tools/mini_voice'
def synth(lines,output,tools=ROOT):
 output=Path(output).resolve()
 tools=Path(tools).resolve()
 sys.path.insert(0,str(tools/'deps'))
 import numpy as np
 import sherpa_onnx as tts
 original=Path.cwd()
 output.mkdir(parents=True,exist_ok=True)
 try:
  # Use relative names inside the model, even if the Windows project path is non-ASCII.
  os.chdir(tools/'kokoro-int8-multi-lang-v1_1')
  model=tts.OfflineTtsKokoroModelConfig(model='model.int8.onnx',voices='voices.bin',tokens='tokens.txt',
    lexicon='lexicon-us-en.txt,lexicon-zh.txt')
  session=tts.OfflineTtsConfig(model=tts.OfflineTtsModelConfig(kokoro=model,num_threads=2))
  if not session.validate():raise RuntimeError('Check mini_voice model files')
  api=tts.OfflineTts(session)
  for line in lines:
   label=line['name'];speaker=int(line['sid']);rate=float(line.get('speed',1))
   if not label or Path(label).name!=label or not 0<=speaker<103 or not .55<=rate<=2:raise ValueError(line)
   a=api.generate(text=line['text'],sid=speaker,speed=rate)
   v=np.asarray(a.samples,dtype=np.float32)
   if v.size<128 or not np.isfinite(v).all() or not np.max(abs(v))>1e-4: raise ValueError('Empty syllable '+label)
   v*=.83/np.max(abs(v))
   with wave.open(str(output/(label+'.wav')),'wb') as fp:
    fp.setparams((1,2,a.sample_rate,0,'NONE',''))
    fp.writeframes((32767*v).astype('<i2').tobytes())
   print(label, line['text'],speaker,round(len(v)/a.sample_rate,3),flush=True)
 finally:os.chdir(original)

if __name__=='__main__':
 p=argparse.ArgumentParser()
 p.add_argument('lines',type=Path)
 p.add_argument('output',type=Path)
 p.add_argument('--runtime',type=Path,default=ROOT)
 args=p.parse_args()
 synth(json.loads(args.lines.read_text('utf-8-sig')),args.output,args.runtime)

