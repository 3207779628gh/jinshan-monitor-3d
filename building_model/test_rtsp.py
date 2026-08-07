# -*- coding: utf-8 -*-
import requests, hashlib, base64, json, sys, io, subprocess, shutil
from vms_credentials import get_viid_credentials
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
IP='10.209.39.201'; USER, PWD=get_viid_credentials(); BASE=f'http://{IP}:8088'
s=requests.Session(); s.trust_env=False

r=s.post(f'{BASE}/VIID/login/v2', timeout=10).json()
ac=r['AccessCode']
sig=hashlib.md5((base64.b64encode(USER.encode()).decode()+ac+hashlib.md5(PWD.encode()).hexdigest()).encode()).hexdigest()
r=s.post(f'{BASE}/VIID/login/v2', json={'UserName':USER,'AccessCode':ac,'LoginSignature':sig}, timeout=10).json()
token=r.get('AccessToken')
print('登录:', 'OK' if token else 'FAIL')
H={'Authorization':token,'Content-Type':'application/json'}

rb=s.post(f'{BASE}/VIID/live/player/build', json={'Num':4}, headers=H, timeout=10)
print('注册通道 /VIID/live/player/build:', rb.json())

cams=json.load(open(r'C:\监控管理max-shell\building_model\zip\T1_1F_cameras.json',encoding='utf-8'))['cameras']
onl=[c for c in cams if c.get('online') and c.get('gb')]
print(f'在线可测摄像头 {len(onl)} 个, 取首个: {onl[0]["gb"]} ({onl[0].get("room")})')
code=onl[0]['gb']
rtsp_url=None
for st in [1,2]:
    rr=s.post(f'{BASE}/VIID/live/start', json={'CameraCode':code,'StreamType':st}, headers=H, timeout=15)
    j=rr.json()
    print(f'\n/VIID/live/start StreamType={st}: ErrCode={j.get("ErrCode")} ErrMsg={j.get("ErrMsg")}')
    res=j.get('Result') or {}
    u=res.get('RtspURL') or res.get('RtspUrl') or res.get('rtspURL')
    print('  Result:', json.dumps(res,ensure_ascii=False)[:500])
    if u and not rtsp_url: rtsp_url=u

print('\n==== 拿到的 RTSP URL ====')
print(rtsp_url or '没拿到')

# 验证 RTSP 是否真能读到流
if rtsp_url:
    ff=shutil.which('ffprobe') or shutil.which('ffmpeg')
    print('\nffprobe/ffmpeg:', ff or '本机未找到(先不验证流, URL拿到即证明通路)')
    if shutil.which('ffprobe'):
        try:
            out=subprocess.run(['ffprobe','-v','error','-rtsp_transport','tcp','-show_streams','-select_streams','v','-of','json',rtsp_url],
                               capture_output=True,text=True,timeout=20)
            print('ffprobe视频流:', out.stdout[:400] or out.stderr[:300])
        except Exception as e: print('ffprobe异常:', e)
