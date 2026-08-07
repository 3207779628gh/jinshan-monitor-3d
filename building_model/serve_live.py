# -*- coding: utf-8 -*-
"""一层监控可视化后台: 服务平面图 + 点击点位按国标码取RTSP并喂给go2rtc"""
import requests, hashlib, base64, threading, time, sys, io, subprocess, os, socket
from flask import Flask, request, jsonify, send_from_directory, Response
from requests.adapters import HTTPAdapter
from vms_credentials import get_viid_credentials

IP=os.environ.get('VMS_VIID_HOST','10.209.39.201')
BASE=f'http://{IP}:8088'
G='http://127.0.0.1:1984'
SOURCE_IP='10.210.128.26'
LOCAL_SDK_IP='127.0.0.1'; LOCAL_SDK_PORT='8090'
HERE=os.path.dirname(os.path.abspath(__file__))
ZIPDIR=os.path.join(HERE,'zip')
GO2RTC=os.path.join(HERE,'go2rtc','go2rtc.exe')
GO2CFG_INLINE='{"api":{"listen":":1984"},"webrtc":{"listen":":1985"}}'
GO2LOG=os.path.join(HERE,'go2rtc','go2rtc-runtime.log')

app=Flask(__name__)
sess=requests.Session(); sess.trust_env=False
go2_sess=requests.Session(); go2_sess.trust_env=False
state={'token':None}; auth_lock=threading.Lock()
live_lock=threading.Lock(); camera_locks_lock=threading.Lock(); replay_lock=threading.Lock()
go2_lock=threading.Lock(); go2_process=None; go2_generation=0
camera_locks={}; live_streams={}; live_pending=set()
LIVE_WARM_TTL=45
LIVE_KEEP_LIMIT=9
LIVE_MAX_STREAMS=9
live_starting=set()
REPLAY_MAX_SLOTS=4
REPLAY_SLOT_TTL=90
replay_slots={}
def hdr(): return {'Authorization':state['token'],'Content-Type':'application/json'}

class SourceAddressAdapter(HTTPAdapter):
    def init_poolmanager(self, connections, maxsize, block=False, **pool_kwargs):
        pool_kwargs['source_address']=(SOURCE_IP, 0)
        return super().init_poolmanager(connections, maxsize, block=block, **pool_kwargs)

sess.mount('http://', SourceAddressAdapter(pool_connections=16, pool_maxsize=32))
proxy_sess=requests.Session(); proxy_sess.trust_env=False
proxy_sess.mount('http://', SourceAddressAdapter())
PROXY_METHODS=['GET','POST','PUT','DELETE','PATCH','OPTIONS','HEAD']
REQUEST_HEADERS={'authorization','content-type','accept','accept-language','cache-control',
                 'if-modified-since','if-none-match','range'}
RESPONSE_HEADERS={'content-type','cache-control','expires','etag','last-modified','accept-ranges',
                  'content-range','location','cross-origin-embedder-policy',
                  'cross-origin-resource-policy'}

def proxy_remote(port, path):
    url=f'http://{IP}:{port}/{path.lstrip("/")}'
    headers={k:v for k,v in request.headers.items() if k.lower() in REQUEST_HEADERS}
    headers['Accept-Encoding']='identity'
    body=None if request.method in ('GET','HEAD') else request.get_data()
    try:
        upstream=proxy_sess.request(
            request.method, url, params=list(request.args.items(multi=True)), data=body,
            headers=headers, timeout=(5, 35), allow_redirects=False)
    except requests.RequestException as e:
        print(f'[sdk-proxy] {request.method} {url} err {e}', flush=True)
        return jsonify(error='SDK代理请求失败', detail=str(e)), 502
    # 平台对回放 cfg 的 PUT 返回成功却不保存 ByMS，SDK 每次播放前 GET 又会退回直连存储机。
    # 本机代理只纠正读回值，让回放稳定走 MS；不修改平台或 MS 配置。
    if (port == 8093 and request.method == 'GET'
            and path.strip('/') == 'vdapi/player/replay/cfg' and upstream.ok):
        try:
            replay_cfg=upstream.json()
        except ValueError:
            replay_cfg=None
        if isinstance(replay_cfg, dict) and replay_cfg.get('ErrCode') == 0:
            replay_cfg.update(IsUDP=False, ByMS=True, ProxyForcedByMS=True)
            return jsonify(replay_cfg)
    out_headers={k:v for k,v in upstream.headers.items() if k.lower() in RESPONSE_HEADERS}
    return Response(upstream.content, status=upstream.status_code, headers=out_headers)

def login():
    try:
        user, password=get_viid_credentials()
        r=sess.post(f'{BASE}/VIID/login/v2', timeout=10).json(); ac=r.get('AccessCode')
        if not ac: return None
        sig=hashlib.md5((base64.b64encode(user.encode()).decode()+ac+hashlib.md5(password.encode()).hexdigest()).encode()).hexdigest()
        tok=sess.post(f'{BASE}/VIID/login/v2', json={'UserName':user,'AccessCode':ac,'LoginSignature':sig}, timeout=10).json().get('AccessToken')
        state['token']=tok
        if tok:
            try: sess.post(f'{BASE}/VIID/live/player/build', json={'Num':16}, headers=hdr(), timeout=10)
            except: pass
        print('[login]', 'OK' if tok else 'FAIL', flush=True); return tok
    except Exception as e:
        print('[login] err', e, flush=True); return None

def keepalive():
    while True:
        time.sleep(30)
        try:
            if state['token']: sess.post(f'{BASE}/VIID/hadesadapter/user/keepalive', headers=hdr(), timeout=8)
        except: pass

def ensure_token():
    with auth_lock:
        if not state['token']: login()
        return state['token']

def camera_lock(code):
    with camera_locks_lock:
        return camera_locks.setdefault(code, threading.Lock())

def warmer_alive(entry):
    thread=entry.get('thread') if entry else None
    return bool(thread and thread.is_alive() and not entry['stop'].is_set())

def warm_live_stream(code, entry):
    """Keep go2rtc's lazy producer connected without decoding the video."""
    started=time.monotonic()
    warm_sess=requests.Session(); warm_sess.trust_env=False
    try:
        with warm_sess.get(f'{G}/api/stream.mp4', params={'src':entry['stream']},
                           stream=True, timeout=(5,30)) as r:
            r.raise_for_status()
            for chunk in r.iter_content(chunk_size=65536):
                if entry['stop'].is_set(): break
                if chunk and entry.get('ready_at') is None:
                    ready_at=time.monotonic()
                    entry['ready_at']=ready_at
                    current=False
                    with live_lock:
                        if live_streams.get(code) is entry:
                            current=True
                    if current:
                        print(f'[live-warm] {code} ready {int((ready_at-started)*1000)}ms', flush=True)
    except Exception as e:
        if not entry['stop'].is_set():
            entry['error']=str(e)
            print(f'[live-warm] {code} ended: {e}', flush=True)
    finally:
        warm_sess.close()

def launch_warmer(code, name, rtsp, touched=None):
    entry={
        'stream':name, 'rtsp':rtsp, 'touched':touched or time.monotonic(),
        'created_at':time.monotonic(), 'ready_at':None, 'error':None,
        'stop':threading.Event(),
    }
    thread=threading.Thread(target=warm_live_stream, args=(code,entry), daemon=True,
                            name=f'live-warm-{code[-6:]}')
    entry['thread']=thread
    with live_lock: live_streams[code]=entry
    thread.start()
    return entry

def go2rtc_info(name):
    try:
        r=go2_sess.get(f'{G}/api/streams', params={'src':name}, timeout=3)
        return r.json() if r.ok else None
    except Exception:
        return None

def platform_live_start(code):
    token=ensure_token()
    if not token: return None, {'ErrMsg':'平台登录失败'}
    try:
        j=sess.post(f'{BASE}/VIID/live/start', json={'CameraCode':code,'StreamType':2},
                    headers=hdr(), timeout=15).json()
    except Exception as e:
        return None, {'ErrMsg':str(e)}
    if j.get('ErrCode')!=0:
        with auth_lock:
            if state['token']==token: login()
        try:
            j=sess.post(f'{BASE}/VIID/live/start', json={'CameraCode':code,'StreamType':2},
                        headers=hdr(), timeout=15).json()
        except Exception as e:
            return None, {'ErrMsg':str(e)}
    return (j.get('Result') or {}).get('RtspURL'), j

def prepare_live(code):
    started=time.monotonic()
    if not ensure_go2rtc():
        raise RuntimeError('本机 go2rtc 未启动，请查看 '+GO2LOG)
    with camera_lock(code):
        now=time.monotonic()
        with live_lock:
            entry=live_streams.get(code)
            if entry: entry['touched']=now
        if warmer_alive(entry):
            return {'stream':entry['stream'], 'rtsp':entry['rtsp'], 'reused':True,
                    'setupMs':int((time.monotonic()-started)*1000),
                    'generation':go2_generation}

        name='cam_'+code
        # If a browser still consumes this source, only restore the lightweight warmer.
        if entry:
            info=go2rtc_info(name)
            if info and info.get('consumers'):
                entry['stop'].set()
                entry=launch_warmer(code, name, entry['rtsp'], now)
                return {'stream':name, 'rtsp':entry['rtsp'], 'reused':True,
                        'setupMs':int((time.monotonic()-started)*1000),
                        'generation':go2_generation}
            entry['stop'].set()

        reserve_new=entry is None
        if reserve_new:
            with live_lock:
                if len(live_streams)+len(live_starting)>=LIVE_MAX_STREAMS:
                    raise RuntimeError(f'实时取流上限为 {LIVE_MAX_STREAMS} 路，请先移除不看的通道')
                live_starting.add(code)
        try:
            rtsp, detail=platform_live_start(code)
            if not rtsp:
                raise RuntimeError('平台未返回流地址: '+str(detail))

            # 宇视 RTSP 带无效音频占位，只复制视频；MP4 温流只维持连接，不解码。
            src=f'ffmpeg:{rtsp}#video=copy'
            try:
                go2_sess.delete(f'{G}/api/streams', params={'src':name}, timeout=6)
            except Exception:
                pass
            r=go2_sess.put(f'{G}/api/streams', params={'name':name,'src':src}, timeout=8)
            if not r.ok:
                # go2rtc 1.9.14 registers this source in memory, then may return 400 while
                # trying to serialize the URL fragment (#video=copy) into its YAML file.
                info=go2rtc_info(name)
                producers=(info or {}).get('producers') or []
                registered=any(p.get('url')==src for p in producers if isinstance(p, dict))
                if not registered:
                    detail=(r.text or '').strip()
                    raise RuntimeError(f'go2rtc 注册失败 HTTP {r.status_code}: {detail}')
                print(f'[go2rtc] {name} registered in memory despite HTTP {r.status_code}', flush=True)
            entry=launch_warmer(code, name, rtsp, now)
            print(f'[play] {code} -> {name} setup {int((time.monotonic()-started)*1000)}ms', flush=True)
            return {'stream':name, 'rtsp':rtsp, 'reused':False,
                    'setupMs':int((time.monotonic()-started)*1000),
                    'generation':go2_generation}
        finally:
            if reserve_new:
                with live_lock: live_starting.discard(code)

def schedule_live(code):
    now=time.monotonic()
    with live_lock:
        entry=live_streams.get(code)
        if entry: entry['touched']=now
        if warmer_alive(entry) or code in live_pending: return
        live_pending.add(code)
    def worker():
        try:
            prepare_live(code)
        except Exception as e:
            print(f'[live-keep] {code} failed: {e}', flush=True)
        finally:
            with live_lock: live_pending.discard(code)
    threading.Thread(target=worker, daemon=True, name=f'live-keep-{code[-6:]}').start()

def release_live(code, stale_before, touch_when_busy=True):
    with camera_lock(code):
        with live_lock:
            entry=live_streams.get(code)
            if not entry or entry['touched']>stale_before: return
        info=go2rtc_info(entry['stream'])
        # warmer 本身占一个 consumer；大于一个表示仍有浏览器在看，不能释放。
        if info and len(info.get('consumers') or [])>1:
            if touch_when_busy:
                with live_lock:
                    if live_streams.get(code) is entry: entry['touched']=time.monotonic()
            return False
        with live_lock:
            if live_streams.get(code) is not entry: return
            live_streams.pop(code, None)
        entry['stop'].set()
        try: go2_sess.delete(f'{G}/api/streams', params={'src':entry['stream']}, timeout=5)
        except Exception: pass
        print(f'[live-warm] {code} released', flush=True)
        return True

def release_live_soon(code, marker):
    for delay in (0.25, 0.75, 1.5):
        time.sleep(delay)
        if release_live(code, marker, touch_when_busy=False): return
        with live_lock:
            entry=live_streams.get(code)
            if not entry or entry['touched']>marker: return

def live_reaper():
    while True:
        time.sleep(5)
        stale_before=time.monotonic()-LIVE_WARM_TTL
        with live_lock:
            stale=[code for code,entry in live_streams.items()
                   if entry['touched']<=stale_before]
        for code in stale: release_live(code, stale_before)

def port_up(p):
    s=socket.socket(); s.settimeout(1)
    try: s.connect(('127.0.0.1',p)); return True
    except: return False
    finally: s.close()

def ensure_go2rtc():
    global go2_process, go2_generation
    if port_up(1984): return True
    with go2_lock:
        if port_up(1984): return True
        if not os.path.exists(GO2RTC):
            print('[go2rtc] 可执行文件不存在: '+GO2RTC, flush=True)
            return False
        try:
            if os.path.exists(GO2LOG) and os.path.getsize(GO2LOG)>2*1024*1024:
                old=GO2LOG+'.1'
                if os.path.exists(old): os.remove(old)
                os.replace(GO2LOG,old)
            log=open(GO2LOG,'ab',buffering=0)
            flags=getattr(subprocess,'CREATE_NO_WINDOW',0) if os.name=='nt' else 0
            child_env=os.environ.copy()
            child_env['PATH']=os.path.dirname(GO2RTC)+os.pathsep+child_env.get('PATH','')
            try:
                go2_process=subprocess.Popen(
                    [GO2RTC,'-config',GO2CFG_INLINE], cwd=os.path.dirname(GO2RTC),
                    stdout=log, stderr=subprocess.STDOUT, creationflags=flags,
                    env=child_env)
            finally:
                log.close()
        except Exception as e:
            print(f'[go2rtc] 启动异常: {e}', flush=True)
            return False
        for _ in range(10):
            time.sleep(1)
            if port_up(1984):
                go2_generation+=1
                print(f'[go2rtc] 启动成功 pid={go2_process.pid}', flush=True)
                return True
            if go2_process.poll() is not None:
                print(f'[go2rtc] 提前退出 code={go2_process.returncode} log={GO2LOG}', flush=True)
                break
        print('[go2rtc] 未能启动，日志: '+GO2LOG, flush=True)
        return False

def go2rtc_watchdog():
    while True:
        time.sleep(5)
        if port_up(1984): continue
        print('[go2rtc] 1984 失联，开始本机自愈', flush=True)
        if not ensure_go2rtc(): continue
        with live_lock:
            codes=list(live_streams)
            for entry in live_streams.values(): entry['stop'].set()
        for code in codes: schedule_live(code)

@app.route('/')
def idx(): return send_from_directory(ZIPDIR,'viewer.html')
@app.route('/<path:fn>')
def files(fn): return send_from_directory(ZIPDIR, fn)

@app.route('/api/viid_token')
def viid_token():
    # 给浏览器 imosPlayer SDK 用: 复用 serve_live 已登录会话的 token(凭据不出服务端)
    ensure_token()
    if not state['token']: return jsonify(error='平台登录失败')
    # Chrome 可能被本机虚拟网卡劫持到错误路由，SDK 全部经本机源地址绑定代理访问平台。
    return jsonify(ip=LOCAL_SDK_IP, token=state['token'],
                   linkPort=LOCAL_SDK_PORT, viidPort=LOCAL_SDK_PORT)

@app.route('/static/imosPlayer.min.js', methods=['GET','HEAD'])
def sdk_script():
    return proxy_remote(8093, 'static/imosPlayer.min.js')

@app.route('/vdapi/<path:fn>', methods=PROXY_METHODS)
def vdapi_proxy(fn):
    return proxy_remote(8093, f'vdapi/{fn}')

@app.route('/VIID/<path:fn>', methods=PROXY_METHODS)
def viid_proxy(fn):
    return proxy_remote(8088, f'VIID/{fn}')

@app.route('/api/play')
def play():
    code=request.args.get('code','').strip()
    if not code: return jsonify(error='缺国标码')
    try:
        return jsonify(prepare_live(code))
    except RuntimeError as e:
        status=429 if str(e).startswith('实时取流上限') else 502
        return jsonify(error='实时取流准备失败', detail=str(e)), status
    except Exception as e:
        return jsonify(error='实时取流准备失败', detail=str(e)), 502

@app.route('/api/live/keep', methods=['POST'])
def live_keep():
    body=request.get_json(silent=True) or {}
    raw=body.get('codes') or []
    if not isinstance(raw, list): raw=[]
    codes=[]
    for code in raw:
        code=str(code).strip()
        if code and code not in codes: codes.append(code)
        if len(codes)>=LIVE_KEEP_LIMIT: break
    for code in codes: schedule_live(code)
    return jsonify(kept=len(codes))

@app.route('/api/live/release', methods=['POST'])
def live_release():
    body=request.get_json(silent=True) or {}
    raw=body.get('codes') or []
    if not isinstance(raw, list): raw=[]
    marker=time.monotonic(); queued=0; seen=set()
    for raw_code in raw:
        code=str(raw_code).strip()
        if not code or code in seen: continue
        seen.add(code)
        with live_lock:
            entry=live_streams.get(code)
            if not entry: continue
            entry['touched']=marker
        queued+=1
        threading.Thread(target=release_live_soon, args=(code, marker), daemon=True,
                         name=f'live-release-{code[-6:]}').start()
    return jsonify(releasing=queued)

def normalize_replay_slots(raw):
    if not isinstance(raw, list): return []
    slots=[]; seen=set()
    for value in raw[:32]:
        slot=str(value or '').strip()
        if not slot or len(slot)>160 or slot in seen: continue
        seen.add(slot); slots.append(slot)
    return slots

def prune_replay_slots(now):
    stale=[slot for slot,entry in replay_slots.items()
           if now-entry['touched']>REPLAY_SLOT_TTL]
    for slot in stale: replay_slots.pop(slot, None)

@app.route('/api/replay/slots/acquire', methods=['POST'])
def replay_slot_acquire():
    body=request.get_json(silent=True) or {}
    slots=normalize_replay_slots([body.get('slot')])
    if not slots: return jsonify(error='缺少有效的回放窗格标识'), 400
    slot=slots[0]; now=time.monotonic()
    with replay_lock:
        prune_replay_slots(now)
        entry=replay_slots.get(slot)
        if entry:
            entry['touched']=now
            return jsonify(slot=slot, used=len(replay_slots), limit=REPLAY_MAX_SLOTS)
        if len(replay_slots)>=REPLAY_MAX_SLOTS:
            return jsonify(
                error=f'本机回放已达到 {REPLAY_MAX_SLOTS} 路上限，请关闭其他回放页面后重试',
                used=len(replay_slots), limit=REPLAY_MAX_SLOTS), 429
        replay_slots[slot]={'touched':now}
        return jsonify(slot=slot, used=len(replay_slots), limit=REPLAY_MAX_SLOTS)

@app.route('/api/replay/slots/touch', methods=['POST'])
def replay_slot_touch():
    body=request.get_json(silent=True) or {}
    slots=normalize_replay_slots(body.get('slots') or [])
    now=time.monotonic(); touched=0
    with replay_lock:
        prune_replay_slots(now)
        for slot in slots:
            entry=replay_slots.get(slot)
            if not entry: continue
            entry['touched']=now; touched+=1
        used=len(replay_slots)
    return jsonify(touched=touched, used=used, limit=REPLAY_MAX_SLOTS)

@app.route('/api/replay/slots/release', methods=['POST'])
def replay_slot_release():
    body=request.get_json(silent=True) or {}
    slots=normalize_replay_slots(body.get('slots') or [])
    released=0; now=time.monotonic()
    with replay_lock:
        prune_replay_slots(now)
        for slot in slots:
            if replay_slots.pop(slot, None) is not None: released+=1
        used=len(replay_slots)
    return jsonify(released=released, used=used, limit=REPLAY_MAX_SLOTS)

@app.route('/api/replay/slots/status')
def replay_slot_status():
    now=time.monotonic()
    with replay_lock:
        prune_replay_slots(now); used=len(replay_slots)
    return jsonify(used=used, limit=REPLAY_MAX_SLOTS, ttlSec=REPLAY_SLOT_TTL)

@app.route('/api/live/status')
def live_status():
    now=time.monotonic()
    with live_lock:
        rows=[{
            'code':code, 'stream':entry['stream'],
            'alive':warmer_alive(entry), 'ready':entry.get('ready_at') is not None,
            'readyMs':(int((entry['ready_at']-entry['created_at'])*1000)
                       if entry.get('ready_at') else None),
            'idleSec':round(now-entry['touched'],1), 'error':entry.get('error'),
        } for code,entry in live_streams.items()]
        pending=sorted(live_pending)
    return jsonify(streams=rows, pending=pending, ttlSec=LIVE_WARM_TTL,
                   go2rtc={'up':port_up(1984), 'generation':go2_generation})

if __name__=='__main__':
    sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
    ensure_go2rtc(); login()
    threading.Thread(target=keepalive,daemon=True).start()
    threading.Thread(target=live_reaper,daemon=True).start()
    threading.Thread(target=go2rtc_watchdog,daemon=True).start()
    print('[serve_live] 打开 http://127.0.0.1:8090', flush=True)
    app.run(host='127.0.0.1', port=8090, threaded=True)
