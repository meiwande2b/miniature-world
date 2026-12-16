"""Stream validation: decode all frames, inspect subject regions, compare decoded PCM to a known source.

A motion flag points to a time to watch. It does not decide whether a hold is intentional.
"""
from __future__ import annotations
import argparse,json,subprocess,tempfile,wave
from fractions import Fraction
from pathlib import Path
import numpy as np
from .cache import atomic,canonical

def probe(path):
    streams=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries',
        'stream=codec_type,codec_name,width,height,avg_frame_rate,nb_frames,start_time,duration,channels,sample_rate',
        '-of','json',str(path)]))['streams']
    video=next(a for a in streams if a['codec_type']=='video')
    audio=next((a for a in streams if a['codec_type']=='audio'),None)
    frames=subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_frames',
        '-show_entries','frame=best_effort_timestamp_time','-of','json',str(path)])
    pts=np.array([float(f['best_effort_timestamp_time'])for f in json.loads(frames)['frames']])
    if not len(pts):raise ValueError('没有可读画面')
    return video,audio,pts

def best_lag(x,ref):
    """Return offset in samples and normalized correlation, or None for a silent reference."""
    x=x.astype(float);ref=ref.astype(float)
    pad=(len(x)-len(ref))//2
    ref-=ref.mean();power=float(ref@ref)
    if power<len(ref)*16:return None
    size=1<<(len(x)+len(ref)-2).bit_length()
    trace=np.fft.irfft(np.fft.rfft(x,size)*np.fft.rfft(ref[::-1],size),size)
    sums=np.cumsum(np.r_[0.,x*x]);N=len(ref)
    dc=np.cumsum(np.r_[0.,x])
    weights=sums[N:]-sums[:-N]-(dc[N:]-dc[:-N])**2/N
    corr=trace[N-1:len(x)]/np.sqrt(np.maximum(1.,weights*power))
    i=int(np.argmax(corr))
    return i-pad,float(corr[i])

def soundtrack(path,stream,mix,seconds):
    channels=int(stream['channels']);sample_rate=48000
    out={'channels':channels,'sample_rate':int(stream['sample_rate'])}
    with tempfile.TemporaryDirectory(prefix='mini-audio-') as folder:
        tmp=Path(folder)/'decode.pcm'
        subprocess.run(['ffmpeg','-nostdin','-xerror','-v','error','-i',str(path),'-map','0:a:0','-vn',
                     '-ac',str(channels),'-ar',str(sample_rate),'-f','s16le',str(tmp)],check=True)
        if not tmp.stat().st_size:raise ValueError('空音轨')
        x=np.memmap(tmp,mode='r',dtype='<i2').reshape(-1,channels)
        try:
            out.update(decoded_samples_48k=len(x),peak=max(abs(int(x.min())),int(x.max()))/32768)
            if not mix:return out
            cues=Path(mix).with_suffix('.cues.json')
            points=set(np.arange(.25,seconds-.176,.5).round(6).tolist())
            if cues.is_file():
                for e in json.loads(cues.read_bytes()):
                    if e.get('event')in ('footstep','grasp','lift','release','impact','crack','detach','splash','drip','settle'):
                        points.add(round(float(e['start'] if 'start' in e else e['second']),4))
            if not points and seconds>.02:points.add(seconds/2)
            result=[]
            with wave.open(str(mix),'rb')as source:
                if source.getsampwidth()!=2 or source.getframerate()!=sample_rate or source.getnchannels()!=channels:
                    raise ValueError('请用与成片声道数一致的 48 kHz、16 位 PCM 源文件')
                out['reference_samples_48k']=source.getnframes()
                n=min(len(x),source.getnframes())
                half=min(6000,n//4);pad=min(2400,n//6)
                for t in sorted(points):
                    c=round(t*sample_rate)
                    if c<half+pad or c+half+pad>n:continue
                    source.setpos(c-half)
                    ref=np.frombuffer(source.readframes(2*half),dtype='<i2').reshape(-1,channels)
                    values=[best_lag(x[c-half-pad:c+half+pad,k],ref[:,k])for k in range(channels)]
                    if all(v is not None for v in values):result.append(dict(time=t,offset_samples=[v[0]for v in values],
                            correlation=[round(v[1],6) for v in values]))
            out['comparisons']=len(result)
            if result:
                out['max_abs_ms']=max(abs(k)for s in result for k in s['offset_samples'])/48
                out['min_correlation']=min(min(s['correlation'])for s in result)
                out['samples']=result
            return out
        finally:del x

def intervals(mask,fps,min_frames=1,offset=0):
    k=np.flatnonzero(np.diff(np.r_[0,np.asarray(mask,int),0]))
    return [[round((int(a)+offset)/fps,4),round((int(b)+offset)/fps,4)] for a,b in k.reshape(-1,2)if b-a>=min_frames]

def analyze(path,*,mix=None,region=(0.,0.,1.,1.),hold=.3,expected=None):
    video,audio,pts=probe(path);n=len(pts);fps=float(Fraction(video['avg_frame_rate']))
    if not np.isfinite(fps) or fps<.01:raise ValueError('无效帧率')
    duration=n/fps
    left,top,right,bottom=region
    if not (0<=left<right<=1 and 0<=top<bottom<=1 and hold>0):raise ValueError('请使用 0 至 1 的选区坐标和正时长')
    w=320;h=round(w*video['height']/video['width'])
    roi=np.s_[int(top*h):int(np.ceil(bottom*h)),int(left*w):int(np.ceil(right*w))]
    args=['ffmpeg','-v','error','-xerror','-nostdin','-i',str(path),'-map','0:v:0','-an',
          '-vf',f'scale={w}:{h}:flags=area,format=gray','-fps_mode','passthrough','-f','rawvideo','pipe:1']
    delta=[];levels=[];previous=None;dup=[]
    with subprocess.Popen(args,stdout=subprocess.PIPE)as process:
        while True:
            frame=process.stdout.read(w*h)
            if not frame:break
            if len(frame)!=w*h:raise ValueError('解码帧不完整')
            im=np.frombuffer(frame,'u1').reshape(h,w)
            levels.append(float(im.mean()))
            if previous is not None:
                delta.append(float(np.mean(np.abs(im[roi].astype(np.int16)-previous[roi]))))
                dup.append(np.array_equal(im,previous))
            previous=im
        if process.wait()!=0 or len(levels)!=n:raise ValueError('解码帧数与时间戳数量不一致')
    pts_error=float(np.max(abs(pts-np.arange(n)/fps)))
    errors=[]
    if pts_error>.001:errors.append('时间戳偏离恒定帧率')
    if expected is not None and n!=expected:errors.append('实际帧数和工程不一致')
    if video.get('nb_frames','').isdigit()and n!=int(video['nb_frames']):errors.append('容器帧数与解码不一致')
    data=dict(file=str(path),video=video,frames=n,seconds=round(duration,6),max_pts_error_ms=pts_error*1e3,
        region=region,black_candidates=intervals(np.asarray(levels)<4.,fps),identical=intervals(dup,fps,offset=1),
        low_motion=intervals(np.asarray(delta)<.125,fps,max(1,int(np.ceil(hold*fps))),offset=1))
    if audio:
        a=data['audio']=soundtrack(path,audio,mix,duration)
        if 'duration'in audio and (abs(float(audio.get('start_time',0)))>.002 or abs(float(audio['duration'])-duration)>.002):
            errors.append('音轨边界不符')
        if abs(a['decoded_samples_48k']-48000*duration)>1024.5:errors.append('音轨样本数不符')
        if mix and abs(a['reference_samples_48k']-48000*duration)>48000/fps+1:errors.append('源混音时长不符')
        if a.get('max_abs_ms',0.)>2. or a.get('min_correlation',1.)<.8:errors.append('需核对音频同步')
    elif mix:errors.append('缺少音轨')
    data['errors']=errors
    return data

def main(argv):
    p=argparse.ArgumentParser(prog='shoot.py review',description='完整解码，核查时间戳、黑帧和低运动区间，按选配的混音对齐 PCM')
    p.add_argument('file',type=Path)
    p.add_argument('--mix',type=Path,help='源混音，48 kHz、16 位 PCM WAV')
    p.add_argument('--frames',type=int,help='预期帧数')
    p.add_argument('--region',nargs=4,type=float,metavar=('左','上','右','下'),default=(0.,0.,1.,1.))
    p.add_argument('--hold',type=float,default=.30,help='低运动候选最短秒数')
    p.add_argument('--out',type=Path,help='可选 JSON 详情')
    a=p.parse_args(argv)
    data=analyze(a.file,mix=a.mix,region=a.region,hold=a.hold,expected=a.frames)
    if a.out:
        if a.out.suffix.lower()!='.json':p.error('检查详情应保存为 JSON')
        atomic(a.out,canonical(data))
    print(a.file.name,data['frames'],'帧',data['seconds'],'秒。最大时间戳偏差',round(data['max_pts_error_ms'],5),'ms')
    for k,label in [('black_candidates','近黑画面'),('identical','缩图重复'),('low_motion','选区低运动')]:
        print(label,len(data[k]),'段',data[k][:4] or '')
    audio=data.get('audio')
    if audio:
        print('音轨',audio['channels'],'声道。峰值',round(audio['peak'],4))
        if audio.get('comparisons'):print('混音对齐',audio['comparisons'],'处。最大偏移',round(audio['max_abs_ms'],3),'ms')
        elif a.mix:print('没有足够的非静音参考片段，未判断同步。')
    else:print('无声片段')
    if data['errors']:raise SystemExit(' / '.join(data['errors']))
    print('完成技术检查，画面候选区间和声音仍需看片核对。')

