"""Final colour transform, timed speaker accents and 709 video encoding. All inputs and outputs are local."""
from pathlib import Path
import subprocess,os,math
import numpy as np
def look(dest,name='清晨',size=33,amount=.804):
 # AgX display RGB to photographed miniature. Roll off peak, open dark passage detail,
 # and cool only the dark neutral values. LUT is evaluated once, after resolving DOF.
 b,g,r=np.meshgrid(*([np.linspace(0.,1.,size)]*3),indexing='ij')
 col=np.stack((r,g,b),axis=-1).reshape(-1,3)
 Y=col@np.array([.2126,.7152,.0722])[:,None]
 def smooth(x):t=np.clip(x,0,1);return t*t*(3-2*t)
 y2=np.interp(Y,[0,.052,.153,.304,.461,.651,.821,.964,1.],[.012,.061,.179,.345,.493,.678,.836,.955,.984])
 mixed=col+(y2-Y)*(.882+.092*(1-col))
 chroma=(col-Y)
 mixed+=chroma*(.043-.125*smooth((Y-.592)/.295))
 mixed+=(1.-smooth((Y-.066)/.41))*np.array([-.009,.008,.014])
 mixed+=smooth((Y-.507)/.471)*np.array([.012,.004,-.009])
 mixed+=np.clip(col[:,0:1]-col[:,2:3],0,1.)*np.array([.004,.007,-.001])
 out=np.clip(col+(mixed-col)*amount,0.,1.)
 p=Path(dest);p.parent.mkdir(parents=True,exist_ok=True)
 with p.open('w',encoding='ascii') as f:
  f.write('TITLE "Dawn market"\nLUT_3D_SIZE '+str(size)+'\nDOMAIN_MIN 0.0 0.0 0.0\nDOMAIN_MAX 1.0 1.0 1.0\n')
  np.savetxt(f,out,fmt='%.7f')
def pipeline(lut,w=2560,still=False,sharp=.26,accents=None):
 # Keep high precision through matrix conversion.
 filt=f"scale={w}:-2:flags=spline+accurate_rnd+full_chroma_int,format=gbrp16le,lut3d=file='{lut}':interp=tetrahedral"
 if still:return filt+',format=rgb24'
 filt+=',zscale=matrixin=gbr:matrix=709:rangein=full:range=limited:dither=error_diffusion,format=yuv444p10le'
 if sharp:filt+=f',unsharp=5:5:{sharp}:3:3:0'
 if accents:
  if not Path(accents).is_file():raise FileNotFoundError(accents)
  filename=Path(accents).resolve().as_posix().replace(':',r'\:').replace("'",r"\'")
  filt+=f",ass=filename='{filename}'"
 return filt+',zscale=dither=error_diffusion,format=yuv420p,setsar=1'
def preview(source,dest,w=1536):
 look('dawn.cube')
 subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-i',str(source),'-filter_complex',pipeline('dawn.cube',w,still=True),'-frames:v','1',str(dest)],check=True)
def encode(frames,audio,dest,width=2560,fps=30,count=300,crf=15,sharp=.26,accents=None):
 dest=Path(dest).resolve();dest.parent.mkdir(exist_ok=True,parents=True)
 file=dest.with_name(dest.stem+'.render.mp4')
 look('dawn.cube')
 args=['ffmpeg','-nostdin','-y','-v','error','-xerror','-framerate',str(fps),'-start_number','1','-i',str(Path(frames)/'f%04d.png')]
 if audio:args+=['-i',str(audio)]
 args+=['-filter_complex',pipeline('dawn.cube',width,sharp=sharp,accents=accents)+'[view]','-map','[view]']
 if audio:args+=['-map','1:a:0']
 args+=['-t',f'{count/fps:.9f}','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv',
        '-c:v','libx264','-threads','6','-preset','slow','-crf',str(crf),'-profile:v','high','-g','60','-bf','3','-pix_fmt','yuv420p']
 if audio:args+=['-c:a','aac','-ar','48000','-b:a','256k']
 else:args+=['-an']
 args+=['-movflags','+faststart',str(file)]
 subprocess.run(args,check=True)
 length=int(subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=nb_frames','-of','default=nw=1:nk=1',str(file)]))
 if length!=count:raise RuntimeError('unexpected frame count '+str(length))
 file.replace(dest)

