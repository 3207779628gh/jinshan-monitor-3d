# -*- coding: utf-8 -*-
"""一层监控可视化后台: 服务平面图 + 点击点位按国标码取RTSP并喂给go2rtc"""
import requests, hashlib, base64, threading, time, sys, io, subprocess, os, socket, re, secrets
from urllib.parse import quote, urlsplit
import json
# 嵌入式 Python(交付包里的 runtime\python)带 ._pth 时按隔离模式跑, 不会自动把脚本
# 所在目录加进 sys.path, 于是 vms_credentials 导不进来。显式加一次, 各种跑法都成立。
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from flask import Flask, request, jsonify, send_from_directory, Response, redirect, session
from requests.adapters import HTTPAdapter
from vms_credentials import get_viid_credentials
import auth
import password_transport

# 面试副本固定在本机运行，账号库与自行配置的视频平台独立。
INTERVIEW_MODE = auth.INTERVIEW_MODE
IP = os.environ.get('VMS_VIID_HOST', '').strip()
BASE = f'http://{IP}:8088' if IP else ''
G = 'http://127.0.0.1:1984'
SHARE = not INTERVIEW_MODE and os.environ.get('VMS_SHARE') == '1'
BIND_HOST = '0.0.0.0' if SHARE else '127.0.0.1'
PORT = int(os.environ.get('VMS_PORT') or (18092 if INTERVIEW_MODE else 8092))
LOCAL_SDK_IP = '127.0.0.1'
LOCAL_SDK_PORT = str(PORT)
SOURCE_IP = os.environ.get('VMS_SOURCE_IP', '').strip()

HERE=os.path.dirname(os.path.abspath(__file__))
ZIPDIR=os.path.join(HERE,'zip')
WEBDIR=os.path.join(HERE,'web')      # 登录页 / 用户管理页 / 插件下载页
# 客户端要装的东西放这儿(宇视 WEBPlayer 原生播放插件)。
#   ★ 为什么系统要自带这个: 回放画面**不是服务器推过来的**, 是**观看者本机**的
#     原生播放器解码的(网页通过 ws://127.0.0.1:14611 指挥它)。没装插件的机器
#     打开看板会报 `[55030]: 解码错误`, 而错误信息里没有任何"你缺插件"的字样,
#     只能靠翻控制台看 WebSocket 连 127.0.0.1 失败才查得出来。
#     (2026-09-07 用户的同事就卡在这里。)
#   目录不存在或是空的都不影响启动, 下载页会如实说"暂无文件"。
DOWNLOADS_DIR=os.path.join(HERE,'downloads')
GO2RTC=os.path.join(HERE,'go2rtc','go2rtc.exe')
# origin:"*" 是实时画面不再用 iframe 的前提：页面在 8092，取流的 WebSocket 在 1984,
# go2rtc 默认按 Origin 头拒绝跨源握手(403)。以前每路套一个 1984 自己的 stream.html
# 才绕开了这一条，代价是 9 路 = 9 个 document。两个监听都只绑 127.0.0.1，放开无外部暴露。
GO2CFG_INLINE=('{"api":{"listen":"0.0.0.0:1984","origin":"*"},"webrtc":{"listen":":1985"}}'
               if SHARE else
               '{"api":{"listen":"127.0.0.1:1984","origin":"*"},"webrtc":{"listen":":1985"}}')
GO2LOG=os.path.join(HERE,'go2rtc','go2rtc-runtime.log')

app=Flask(__name__)
# 登录会话。密钥存 config/secret.key（不入库），重启不掉线。
if INTERVIEW_MODE:
    auth.ensure_interview_admin()
app.secret_key=auth.secret_key()
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE='Lax',
    PERMANENT_SESSION_LIFETIME=60*60*12,   # 12 小时，够一个整班
)
sess=requests.Session(); sess.trust_env=False
go2_sess=requests.Session(); go2_sess.trust_env=False
state={'token':None,'checked_at':0.0}; auth_lock=threading.Lock()
# 平台 token 复检间隔(秒)。见 ensure_token 的注释。
TOKEN_RECHECK_SEC=float(os.environ.get('VMS_TOKEN_RECHECK_SEC','120') or 120)
live_lock=threading.Lock(); camera_locks_lock=threading.Lock(); replay_lock=threading.Lock()
go2_lock=threading.Lock(); go2_process=None; go2_generation=0
camera_locks={}; live_streams={}; live_pending=set()
# 宇视 /VIID/live/start 的 StreamType。1=主码流 2=辅码流(子码流)。
DEFAULT_STREAM_TYPE=2
LIVE_WARM_TTL=45
LIVE_KEEP_LIMIT=9
LIVE_MAX_STREAMS=9
live_starting=set()
# 回放并发槽位上限。**这是本机的自我保护阀, 不是平台或 imosPlayer 的硬限制** ——
# 原值 4 是当年只做 4 分屏时定的保守值, 没有任何实测说明"第 5 路会失败"。
# 2026-09-06 用户要求看板支持 16 / 24 路, 因此放到 24, 并允许用环境变量再调:
#     set VMS_REPLAY_MAX_SLOTS=8 && python serve_live.py
# ⚠ 放宽的只是**我们这一侧的计数闸门**。真正的天花板有三个, 都要实测才知道:
#   ① imosPlayer 能同时开几个原生悬浮窗(每个是独立解码器, 吃 CPU/显存);
#   ② 平台/流媒体侧的并发会话配额;
#   ③ 本机带宽 —— 24 路主码流是几十 Mbps 起。
# 所以看板放开到 24 之后, 起不来的那几格会正常报错落到格子上, 不会连累已经在播的。
REPLAY_MAX_SLOTS=max(1, int(os.environ.get('VMS_REPLAY_MAX_SLOTS','24') or 24))
REPLAY_SLOT_TTL=90
replay_slots={}
def hdr(): return {'Authorization':state['token'],'Content-Type':'application/json'}

class SourceAddressAdapter(HTTPAdapter):
    def init_poolmanager(self, connections, maxsize, block=False, **pool_kwargs):
        pool_kwargs['source_address']=(SOURCE_IP, 0)
        return super().init_poolmanager(connections, maxsize, block=block, **pool_kwargs)

proxy_sess=requests.Session(); proxy_sess.trust_env=False
# SOURCE_IP 为空 = 不绑定, 交给系统选路。绑一个不存在的地址会让每个请求都
# WinError 10049, 所以宁可不绑, 不能绑错。
if SOURCE_IP:
    sess.mount('http://', SourceAddressAdapter(pool_connections=16, pool_maxsize=32))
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
        state['checked_at']=time.monotonic()   # 刚登的当然是活的
        if tok:
            # 向平台申请本会话可用的播放器资源数。原来写死 16, 看板只做 4 分屏时够用;
            # 2026-09-06 看板放开到 24 路后必须跟着涨, 否则前面几路能播、后面的
            # 在平台侧就没有播放器可分了(表现是"格子转圈然后失败", 查不到本机原因)。
            # 平台若不接受这个数, 这里本来就是 try/except 吞掉的, 不会影响登录。
            try: sess.post(f'{BASE}/VIID/live/player/build',
                           json={'Num':max(16, REPLAY_MAX_SLOTS, LIVE_MAX_STREAMS)},
                           headers=hdr(), timeout=10)
            except: pass
        print('[login]', 'OK' if tok else 'FAIL', flush=True); return tok
    except Exception as e:
        print('[login] err', e, flush=True); return None

def token_alive(token):
    """向平台确认这个 token 还认不认。认→True, 明确不认→False, 说不准→None。

    ★ 网络异常返回 None 而不是 False: 平台够不着的时候重登也一样登不上,
      把它当"token 死了"会在每次网络抖动时白跑一轮登录, 而且会把本来还
      好好的 token 换成 None。分不清"它死了"和"我看不见它"是两回事。
    """
    if not token: return False
    try:
        r=sess.post(f'{BASE}/VIID/hadesadapter/user/keepalive',
                    headers={'Content-Type':'application/json; charset=utf8','Authorization':token},
                    timeout=8)
    except Exception:
        return None
    if r.status_code in (401,403): return False
    if r.status_code>=500: return None
    try: return r.json().get('ErrCode',0)==0
    except Exception: return r.ok

def keepalive():
    while True:
        time.sleep(30)
        # ★ 这里原来是 `try: post(...) except: pass` —— **发出去就算完, 从不看结果、
        #   失败也不重登**。于是平台重启一次 / 网络抖一下 / token 在别处被顶掉,
        #   state['token'] 就永久停在那个死字符串上, `/api/viid_token` 继续把它
        #   发给浏览器。回放是浏览器**拿着它直连平台**取流的, serve_live 根本
        #   收不到失败反馈, 所以**只有重启服务才能恢复**。
        #   用户 2026-09-07 报的"回放有时候放不出来"就是这个形态。
        try:
            token=state['token']
            if not token: continue
            alive=token_alive(token)
            if alive is False:
                with auth_lock:
                    if state['token']==token:   # 期间没人换过, 才轮到我们重登
                        print('[login] token 已失效, 重新登录', flush=True)
                        login()
            if alive is not None: state['checked_at']=time.monotonic()
        except Exception as e:
            print('[keepalive] err', e, flush=True)

def ensure_token(verify=False):
    """拿平台 token。

    `verify=True` 时**先确认它还活着**才交出去 —— 给 `/api/viid_token` 用。
    理由: 回放走 imosPlayer 原生窗, 浏览器拿到 token 后**直连平台**,
    serve_live 不在链路上, 发错了不会有任何回音。实时那条路(`live/start`)
    因为请求经过服务端, ErrCode != 0 时能重登重试; 回放没有这个机会,
    只能在发出去之前先验一次。

    `TOKEN_RECHECK_SEC` 内验过就不再验: SDK 每页只 init 一次,
    这个调用本来就稀疏, 但连点几路时不该每路都打一次平台。
    """
    with auth_lock:
        if not state['token']:
            login(); state['checked_at']=time.monotonic()
            return state['token']
        if verify and time.monotonic()-state.get('checked_at',0.0)>TOKEN_RECHECK_SEC:
            alive=token_alive(state['token'])
            if alive is False:
                print('[login] 发 token 前复检失败, 重新登录', flush=True)
                login()
            if alive is not None: state['checked_at']=time.monotonic()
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

def platform_live_start(code, stream_type=DEFAULT_STREAM_TYPE):
    token=ensure_token()
    if not token: return None, {'ErrMsg':'平台登录失败'}
    body={'CameraCode':code,'StreamType':stream_type}
    try:
        j=sess.post(f'{BASE}/VIID/live/start', json=body, headers=hdr(), timeout=15).json()
    except Exception as e:
        return None, {'ErrMsg':str(e)}
    if j.get('ErrCode')!=0:
        with auth_lock:
            if state['token']==token: login()
        try:
            j=sess.post(f'{BASE}/VIID/live/start', json=body, headers=hdr(), timeout=15).json()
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

CAMPUS_ENTRY='/research/campus-layered-overview/prototype-ui/'

# ══════════════════════════════════════════════════════════════════
# 登录与权限（2026-09-06）
# ------------------------------------------------------------------
# 用户: 「做一个登录页面, 由管理员给下面看监控的人分配权限…权限体现为
#        有没有看某个楼栋监控楼层的权利」。
#
# 三道闸门, 缺一不可(说明见 auth.py 模块头):
#   ① before_request  : 没登录 → 页面转 /login, 接口 401
#   ② 静态产物        : 楼层场景 JSON 按楼层 key 授权, 无权 403
#   ③ /api/play       : 国标码先翻成楼层 key, 无权 403
# 前端隐藏按钮只是体验, 挡不住任何人 —— 判权一律在这一侧做。
# ══════════════════════════════════════════════════════════════════

# 不需要登录就能访问的路径。**白名单必须写死、且只放这几条**:
# 登录页自身、登录接口、会话查询、favicon。其余一律要登录, 包括所有静态资源
# 和平台代理 —— 宁可多要一次登录, 不能漏一条数据出口。
PUBLIC_PATHS={'/login', '/api/auth/login', '/api/auth/session', '/api/auth/login-key',
              '/login/forge.min.js', '/login/local-password.js', '/favicon.ico'}

def wants_html():
    return 'text/html' in (request.headers.get('Accept') or '')

@app.before_request
def guard():
    path=request.path
    if INTERVIEW_MODE:
        local_hosts = {'127.0.0.1', '::1', 'localhost'}
        if request.remote_addr not in local_hosts or urlsplit(request.host_url).hostname not in local_hosts:
            return jsonify(error='面试版仅支持本机浏览器访问'), 403
    if request.method=='OPTIONS' or path in PUBLIC_PATHS:
        return None
    user=auth.current_user()
    if user:
        if user.get('must_change_password') and path not in {'/api/auth/password','/api/auth/logout'}:
            if path.startswith('/api/') or not wants_html():
                return jsonify(error='请先设置新密码', code='password_change_required'), 403
            return redirect('/login?next=' + quote(request.full_path.rstrip('?'), safe=''))
        if INTERVIEW_MODE and path.startswith(('/api/play', '/api/replay/', '/api/live/',
                                               '/api/viid_token', '/api/camera-probe', '/vdapi/',
                                               '/VIID/', '/static/imosPlayer.min.js')):
            if path == '/api/live/status':
                return jsonify(mode='interview', streams=[], pending=[], go2rtc={'up': False})
            return jsonify(error='面试演示使用示例点位，未连接视频平台', code='offline_demo'), 503
        return None
    if path.startswith('/api/') or not wants_html():
        return jsonify(error='未登录', code='unauthenticated'), 401
    nxt=request.full_path.rstrip('?')
    return redirect('/login?next=' + quote(nxt, safe=''))

@app.route('/login')
def login_page():
    return send_from_directory(WEBDIR,'login.html')

@app.get('/login/forge.min.js')
def login_forge():
    return send_from_directory(os.path.join(ZIPDIR, 'sdkdemo', 'common'), 'forge.min.js')


@app.get('/login/local-password.js')
def local_password_script():
    return send_from_directory(WEBDIR, 'local-password.js')


@app.get('/api/auth/login-key')
def local_password_key():
    response = jsonify(public_key=password_transport.public_key_pem())
    response.cache_control.no_store = True
    return response


@app.route('/admin')
def admin_page():
    if not auth.is_admin():
        return redirect(CAMPUS_ENTRY)
    return send_from_directory(WEBDIR,'admin.html')

@app.route('/api/auth/session')
def auth_session():
    """当前会话。**未登录也返回 200**(在白名单里) —— 登录页要靠它判断
    "是不是已经登录了, 直接跳进系统"。"""
    user=auth.current_user()
    if not user:
        return jsonify(authenticated=False, auth_mode='local', interview=INTERVIEW_MODE)
    return jsonify(authenticated=True, interview=INTERVIEW_MODE, username=user['username'],
                   display=user.get('display') or user['username'],
                   role=user.get('role'),
                   must_change_password=bool(user.get('must_change_password')),
                   scopes=sorted(auth.user_scope_keys(user)),
                   # 前端据此决定露不露「添加相机点位」那块 UI。
                   # ⚠ 这只是体验：真正的闸门在 /api/camera-catalog 和保存那一侧，
                   #   前端隐藏按钮从来挡不住任何人。
                   perms={'add_camera': auth.can_add_camera(user)})

@app.errorhandler(password_transport.InvalidPasswordForm)
def invalid_password_form(error):
    return jsonify(error='密码表单无效，请刷新页面后重新输入'), 400


@app.post('/api/auth/login')
@auth.serialized_account_update
def auth_login():
    ip = request.remote_addr or ''
    wait = password_transport.retry_after(ip)
    if wait:
        return jsonify(error=f'尝试次数过多，请 {wait} 秒后再试'), 429, {'Retry-After': str(wait)}
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return jsonify(error='请求格式错误'), 400
    username = str(body.get('username') or '').strip()
    password = password_transport.read_password(body, 'password')
    db = auth.load_users(force=True)
    user = next((row for row in db['users'] if row.get('username') == username), None)
    if not user or user.get('disabled') or not auth.verify_password(password, user.get('salt'), user.get('hash')):
        password_transport.record_failure(ip)
        return jsonify(error='账号或密码不正确'), 401
    if not auth.is_admin(user) and not auth.user_scope_keys(user):
        session.clear()
        return jsonify(error='请联系管理员分配楼层权限', code='no_scope'), 403
    password_transport.clear_failures(ip)
    user['last_login'] = time.strftime('%Y-%m-%d %H:%M:%S')
    auth.save_users(db)
    session.clear()
    session.permanent = True
    session['username'] = user['username']
    session['local_version'] = user['salt']
    return jsonify(ok=True, username=user['username'], role=user['role'],
                   must_change_password=bool(user.get('must_change_password')))


@app.route('/api/auth/logout', methods=['POST'])
def auth_logout():
    session.clear()
    return jsonify(ok=True)

@app.route('/api/auth/password', methods=['POST'])
@auth.serialized_account_update
@auth.login_required
def auth_change_password():
    """改自己的密码。管理员重置别人的密码走 /api/admin/users/<name>。"""
    body=request.get_json(silent=True) or {}
    me=auth.current_user()
    current=password_transport.read_password(body, 'current')
    nxt=password_transport.read_password(body, 'password')
    if not auth.verify_password(current, me.get('salt'), me.get('hash')):
        return jsonify(error='当前密码不对'), 400
    if current == nxt:
        return jsonify(error='新密码须与当前密码不同'), 400
    problem=auth.password_problem(nxt)
    if problem: return jsonify(error=problem), 400
    salt,digest=auth.hash_password(nxt)
    db=auth.load_users(force=True)
    for row in db.get('users', []):
        if row.get('username')==me['username']:
            row.update(salt=salt, hash=digest, must_change_password=False,
                       updated_at=time.strftime('%Y-%m-%d %H:%M:%S'))
    auth.save_users(db)
    session['local_version']=salt      # 换了密码 = 换了版本, 顺手把自己这条会话续上
    return jsonify(ok=True)

# ── 管理员: 用户与权限 ────────────────────────────────────────────
@app.route('/api/admin/scopes')
@auth.admin_required
def admin_scopes():
    """可分配的权限点目录(楼栋 → 楼层 / 地下 / 室外)，管理页的勾选矩阵按它渲染。"""
    catalog,_,_=auth.build_scope_catalog()
    return jsonify(catalog)

def _public_user(row):
    profile = row.get('sso') or {}
    return {
        'username': row.get('username'),
        'display': row.get('display') or row.get('username'),
        'role': row.get('role'),
        'disabled': bool(row.get('disabled')),
        'must_change_password': bool(row.get('must_change_password')),
        'employee_id': profile.get('employee_id') or '',
        'email': profile.get('email') or '',
        'department': profile.get('department') or '',
        'scopes': (row.get('scopes') or {}).get('floors') or [],
        # 可单独授予的能力。管理员恒为全开且不落库 —— 和 scopes 一样的处理，
        # 以后新增能力时管理员自动就有，不用回头补勾。
        'perms': ({name: True for name in auth.GRANTABLE_PERMS}
                  if row.get('role') == 'admin' else auth.normalize_perms(row.get('perms'))),
        'created_at': row.get('created_at'),
        'updated_at': row.get('updated_at'),
        'last_login': row.get('last_login'),
    }

@app.route('/api/admin/users')
@auth.admin_required
def admin_users():
    db=auth.load_users(force=True)
    return jsonify(users=[_public_user(u) for u in db.get('users', [])])

@app.route('/api/admin/users', methods=['POST'])
@auth.serialized_account_update
@auth.admin_required
def admin_create_user():
    body=request.get_json(silent=True)
    if not isinstance(body, dict):
        return jsonify(error='请求格式错误'), 400
    username=str(body.get('username') or '').strip()
    if not auth.valid_username(username):
        return jsonify(error='用户名只能是 2~32 位字母/数字/._-'), 400
    if auth.find_user(username):
        return jsonify(error='该用户名已存在'), 409
    password=password_transport.read_password(body, 'password')
    problem=auth.password_problem(password)
    if problem: return jsonify(error=problem), 400
    role='admin' if body.get('role')=='admin' else 'viewer'
    valid=set(auth.all_scope_keys())
    scopes=[str(k) for k in (body.get('scopes') or []) if str(k) in valid]
    salt,digest=auth.hash_password(password)
    now=time.strftime('%Y-%m-%d %H:%M:%S')
    db=auth.load_users(force=True)
    db.setdefault('users', []).append({
        'username': username, 'display': str(body.get('display') or username)[:40],
        'role': role, 'salt': salt, 'hash': digest,
        'must_change_password': bool(body.get('must_change_password', True)),
        'disabled': False, 'scopes': {'floors': scopes},
        'perms': auth.normalize_perms(body.get('perms')),
        'created_at': now, 'updated_at': now, 'last_login': None,
    })
    auth.save_users(db)
    print('[auth] 新建用户 %s role=%s 权限点=%d' % (username, role, len(scopes)), flush=True)
    return jsonify(ok=True, user=_public_user(auth.find_user(username)))

@app.route('/api/admin/users/<username>', methods=['PATCH'])
@auth.serialized_account_update
@auth.admin_required
def admin_update_user(username):
    body=request.get_json(silent=True)
    if not isinstance(body, dict):
        return jsonify(error='请求格式错误'), 400
    db=auth.load_users(force=True)
    row=next((u for u in db.get('users', []) if u.get('username')==username), None)
    if not row: return jsonify(error='用户不存在'), 404
    me=auth.current_user()
    admins=[u for u in db.get('users', []) if auth.can_administer(u)]
    # ★ 不许把最后一个管理员降级/停用: 那会让整个系统再也没人能分配权限,
    #   只能去手改 users.json。
    demoting=(row.get('role')=='admin'
              and (body.get('role')=='viewer' or body.get('disabled') is True))
    if demoting and auth.can_administer(row) and len(admins)<=1:
        return jsonify(error='这是最后一个管理员，不能降级或停用'), 400
    if 'username' in body and str(body['username']).strip()!=username:
        newname=str(body['username']).strip()
        if not auth.valid_username(newname):
            return jsonify(error='用户名只能是 2~32 位字母/数字/._-'), 400
        if auth.find_user(newname):
            return jsonify(error='该用户名已存在'), 409
        if username==me.get('username'):
            return jsonify(error='不能改自己的用户名（会把自己踢下线）'), 400
        row['username']=newname
        row.pop('sso', None)
        row['last_login']=None
        print('[auth] 权限记录改名 %s → %s（%d 个权限点跟着走）'
              % (username, newname, len((row.get('scopes') or {}).get('floors') or [])), flush=True)
        username=newname

    if 'display' in body: row['display']=str(body.get('display') or username)[:40]
    if 'role' in body: row['role']='admin' if body['role']=='admin' else 'viewer'
    if 'disabled' in body:
        if row.get('username')==me.get('username') and body['disabled']:
            return jsonify(error='不能停用自己'), 400
        row['disabled']=bool(body['disabled'])
    if 'scopes' in body:
        valid=set(auth.all_scope_keys())
        row['scopes']={'floors': [str(k) for k in (body.get('scopes') or []) if str(k) in valid]}
    if 'perms' in body:
        row['perms']=auth.normalize_perms(body.get('perms'))
    if 'password' in body or 'password_enc' in body:
        password=password_transport.read_password(body, 'password')
        problem=auth.password_problem(password)
        if problem: return jsonify(error=problem), 400
        salt,digest=auth.hash_password(password)
        row.update(salt=salt, hash=digest, must_change_password=True)
    row['updated_at']=time.strftime('%Y-%m-%d %H:%M:%S')
    auth.save_users(db)
    return jsonify(ok=True, user=_public_user(row))

@app.route('/api/admin/users/<username>', methods=['DELETE'])
@auth.serialized_account_update
@auth.admin_required
def admin_delete_user(username):
    me=auth.current_user()
    if username==me.get('username'):
        return jsonify(error='不能删除自己'), 400
    db=auth.load_users(force=True)
    rows=db.get('users', [])
    row=next((u for u in rows if u.get('username')==username), None)
    if not row: return jsonify(error='用户不存在'), 404
    admins=[u for u in rows if u.get('role')=='admin' and not u.get('disabled')]
    if auth.can_administer(row) and len(admins)<=1:
        return jsonify(error='这是最后一个管理员，不能删除'), 400
    db['users']=[u for u in rows if u.get('username')!=username]
    auth.save_users(db)
    print('[auth] 删除用户 %s' % username, flush=True)
    return jsonify(ok=True)


@app.route('/')
def idx():
    # 唯一日常入口 = 园区分层 3D。旧的楼层 viewer 仍可直接访问 /viewer.html。
    return redirect(CAMPUS_ENTRY)

# 兼容旧 dev-server(8092) 的根路径写法，避免书签失效。
@app.route('/campus-layered-overview/<path:fn>')
def campus_alias(fn):
    return redirect(f'/research/campus-layered-overview/{fn}')

# 园区分层 3D 原型必须与本服务同源：imosPlayer SDK 回调用的是绝对地址
# (LOCAL_SDK_IP:LOCAL_SDK_PORT)，页面若跑在别的端口，/vdapi/ 回放配置会被 CORS 拦掉。
# 目录结构镜像 dev-server(8092)：research 根挂在 /research/ 下，这样原型页里
# 形如 ../../_vendor/three.module.js 的相对引用两边一致。
RESEARCH_DIR=os.path.join(HERE,'research')

def guarded_scene_response(root, fn):
    """闸门②：静态文件里凡是**楼层场景产物**的，按楼层权限放行。

    为什么不能只靠前端不去请求它：产物路径就写在 campus_scene 里，
    知道路径的人 curl 一下就拿到整层的相机国标码和坐标。这里按磁盘路径反查
    楼层 key（auth.key_for_path），不在目录里的普通静态资源照常放行。

    `campus_scene.json` 是所有楼层的目录，必须**按权限裁剪后**再回，
    否则无权的人照样能从里面读到别层的产物路径和室外点位。
    """
    path=os.path.normpath(os.path.join(root, fn))
    if not path.startswith(os.path.normpath(root)):
        return jsonify(error='非法路径'), 400        # 目录穿越
    user=auth.current_user()

    if os.path.normcase(path)==os.path.normcase(os.path.normpath(auth.CAMPUS_SCENE)):
        try:
            with open(path, encoding='utf-8') as fh:
                scene=json.load(fh)
        except (OSError, ValueError) as exc:
            return jsonify(error='场景数据读取失败', detail=str(exc)), 500
        return jsonify(auth.filter_campus_scene(scene, user))

    key=auth.key_for_path(path)
    if key and not auth.can_view(user, key):
        print('[auth] 拒绝 %s 访问 %s (%s)' % (user.get('username'), fn, key), flush=True)
        return jsonify(error='没有查看该楼层的权限', code='forbidden', scope=key), 403
    return None

@app.route('/research/<path:fn>')
def research_files(fn):
    target=os.path.join(RESEARCH_DIR, fn)
    if os.path.isdir(target):
        return send_from_directory(target,'index.html')
    denied=guarded_scene_response(RESEARCH_DIR, fn)
    if denied is not None:
        return denied
    return send_from_directory(RESEARCH_DIR, fn)

# ── 人工修正（墙线/房间名）的读写 ────────────────────────────────────
# 定位: **非破坏性覆盖**。产物 JSON 一个字节都不改, 修正单独存一份,
# 页面加载时叠上去。理由:
#   · 产物是脚本生成的(CLAUDE.md 反复强调"真相在构建期输入"), 直接改产物
#     下次重跑就没了, 而且改完 qa_gate/qa_regression 的基线全部对不上;
#   · 修正是人工判断, 必须能单独审计、单独撤销、单独看"人改了哪些";
#   · 与既有 review_overrides.json 的设计意图一致(标准 SOP §"导出非破坏审查覆盖")。
# 目录挂在 research/ 下, 于是 GET 走上面的静态路由就能读, 这里只管写。
EDITS_DIR=os.path.join(RESEARCH_DIR,'_edits')
# scope = 产物身份。地上 = 产物文件名去掉 _plan_scene.json(T4_1F / T6_3F-13F),
# 地下 = D_B2/D_B3/D_B4。只允许字母数字和 _ - , 挡掉 ../ 之类的路径穿越。
_SCOPE_OK=__import__('re').compile(r'^[A-Za-z0-9_\-]{1,64}$')

def _scope_path(scope):
    if not _SCOPE_OK.match(scope or ''):
        return None
    return os.path.join(EDITS_DIR, scope+'.json')

# 保留多少份历史。2026-09-01 差点出事: 用户手描的 818 条墙, 单个 .bak 槽位被
# 后续几次写入反复覆盖, 最后靠一份**恰好还在**的临时备份才捞回来。
# 人工修正是不可复现的劳动(一条条描出来的), 不能只留一份退路。
EDITS_KEEP_HISTORY = 20

def _archive_edits(path, tag):
    """写入/删除前把当前版本存进 _history/，带时间戳，不覆盖旧的。"""
    if not os.path.exists(path):
        return None
    import shutil as _shutil, datetime as _dt
    hist = os.path.join(EDITS_DIR, '_history')
    os.makedirs(hist, exist_ok=True)
    scope = os.path.splitext(os.path.basename(path))[0]
    stamp = _dt.datetime.now().strftime('%Y%m%d-%H%M%S')
    dst = os.path.join(hist, f'{scope}.{stamp}.{tag}.json')
    _shutil.copy2(path, dst)
    # 只留最近 N 份, 别把目录撑爆
    olds = sorted(f for f in os.listdir(hist) if f.startswith(scope+'.'))
    for name in olds[:-EDITS_KEEP_HISTORY]:
        try: os.remove(os.path.join(hist, name))
        except OSError: pass
    return dst

# ── 出厂基线：客户点"撤销全部"该回到哪 ──────────────────────────────
# 用户 2026-09-13:「点击撤销全部还原的版本甚至不是我点最开始点进去这个楼层的
# 样子, 要把咱们的版本作为最初版本, 供他们使用」。
#
# 原来"撤销全部"走的是 DELETE 整份 `_edits/<scope>.json`, 语义是**清零到机器
# 产物**: 我们交付前一条条描的墙、改的房间名、校准过的点位, 全部一起没了。
# 客户想要的"还原"是"回到我拿到手时的样子", 不是"回到机器刚跑完的样子"。
#
# 所以给每个 scope 存一份**基线副本**在 `_edits/_baseline/<scope>.json`:
#   · 第一次读这层修正时自动落一份(那时文件里就是我们交付的那一版);
#   · 客户第一次保存前也补落一份(防止这层从没被读过就先被改了);
#   · 撤销全部 = 用基线覆盖当前, 而不是删文件。
# 基线本身**只在管理员显式重设时才变**(POST .../baseline), 客户怎么改都动不了它。
def _baseline_dir():
    return os.path.join(EDITS_DIR, '_baseline')

def _baseline_path(scope):
    if not _SCOPE_OK.match(scope or ''):
        return None
    return os.path.join(_baseline_dir(), scope+'.json')

def _ensure_baseline(scope):
    """没有基线就把当前这一版存成基线。已有基线**绝不覆盖** —— 覆盖了就等于
    把客户的改动认成出厂状态, 那"撤销全部"就再也回不去我们交付的那一版了。"""
    src = _scope_path(scope)
    dst = _baseline_path(scope)
    if not src or not dst or not os.path.exists(src) or os.path.exists(dst):
        return None
    import shutil as _shutil
    os.makedirs(_baseline_dir(), exist_ok=True)
    _shutil.copy2(src, dst)
    return dst

def _baseline_info(scope):
    """基线的概况, 给历史面板显示"最初版本"那一行。"""
    import json as _json
    path = _baseline_path(scope)
    if not path or not os.path.exists(path):
        return None
    info = {'exists': True, 'size': os.path.getsize(path)}
    try:
        d = _json.load(open(path, encoding='utf-8'))
        w = d.get('walls') or {}
        l = d.get('labels') or {}
        c = d.get('cameras') or {}
        info.update({
            'updated_at': d.get('updated_at'),
            'note': d.get('note') or '',
            'walls_added': len(w.get('added') or []),
            'walls_removed': len(w.get('removed') or []),
            'walls_moved': len(w.get('moved') or {}),
            'labels_added': len(l.get('added') or []),
            'labels_removed': len(l.get('removed') or []),
            'labels_edited': len(l.get('edited') or {}),
            'camera_moved': len(c.get('moved') or {}),
            'marks_added': len((d.get('marks') or {}).get('added') or []),
        })
    except Exception as e:
        info['error'] = str(e)
    return info

@app.route('/api/edits/<scope>/baseline', methods=['GET','POST'])
def edits_baseline(scope):
    """GET 看基线概况; POST 把**当前版本**定为新的出厂基线(仅管理员)。

    重设基线是"我们又交付了一版"的意思, 不是日常操作 —— 客户点撤销全部
    以后就回到这一版, 定错了他们再也退不回上一次交付。所以卡在管理员。"""
    if not _scope_path(scope):
        return jsonify(error=f'非法 scope: {scope!r}'), 400
    if request.method == 'GET':
        return jsonify(scope=scope, baseline=_baseline_info(scope))
    if not auth.is_admin():
        return jsonify(error='只有管理员能重设出厂基线'), 403
    src = _scope_path(scope)
    if not os.path.exists(src):
        return jsonify(error=f'{scope} 还没有任何人工修正, 没有可定为基线的内容'), 404
    import shutil as _shutil, datetime as _dt
    os.makedirs(_baseline_dir(), exist_ok=True)
    dst = _baseline_path(scope)
    # 旧基线也留一份历史: 交付版本本身也可能定错。
    if os.path.exists(dst):
        _archive_edits(dst, 'baseline-replaced')
    _shutil.copy2(src, dst)
    return jsonify(ok=True, scope=scope, baseline=_baseline_info(scope),
                   at=_dt.datetime.now().isoformat(timespec='seconds'))

@app.route('/api/edits/<scope>/revert', methods=['POST'])
def edits_revert(scope):
    """撤销全部 = 还原到出厂基线。当前版本先归档, 所以点错了仍然回得来。

    没有基线时才退回旧语义(删文件) —— 那种层本来就没有我们交付的内容。"""
    import shutil as _shutil, json as _json, datetime as _dt
    path = _scope_path(scope)
    if not path:
        return jsonify(error=f'非法 scope: {scope!r}'), 400
    base = _baseline_path(scope)
    archived = _archive_edits(path, 'revert') if os.path.exists(path) else None
    if not base or not os.path.exists(base):
        if os.path.exists(path):
            _shutil.copy2(path, path+'.bak')
            os.remove(path)
        ok, detail = _rebuild_edited_mass(scope)
        return jsonify(ok=True, scope=scope, restored='empty', history=archived,
                       mass={'ok': ok, 'detail': detail})
    data = _json.load(open(base, encoding='utf-8'))
    data['schema'] = 'manual-edits/v1'
    data['scope'] = scope
    data['restored_from'] = 'baseline'
    data['updated_at'] = _dt.datetime.now().isoformat(timespec='seconds')
    os.makedirs(EDITS_DIR, exist_ok=True)
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        _json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)
    # 墙体块必须跟着回退, 否则 3D 里还留着客户后来画的那些墙。
    ok, detail = _rebuild_edited_mass(scope)
    return jsonify(ok=True, scope=scope, restored='baseline', history=archived,
                   baseline=_baseline_info(scope), updated_at=data['updated_at'],
                   mass={'ok': ok, 'detail': detail})

@app.route('/api/edits')
def edits_index():
    """有哪些层被人工改过、各改了多少条。页面用它显示"这层有修正"的角标。"""
    import json as _json
    out={}
    if os.path.isdir(EDITS_DIR):
        for name in sorted(os.listdir(EDITS_DIR)):
            if not name.endswith('.json') or name.startswith('_'): continue
            try:
                d=_json.load(open(os.path.join(EDITS_DIR,name),encoding='utf-8'))
            except Exception as e:
                out[name[:-5]]={'error':str(e)}; continue
            w=d.get('walls') or {}; l=d.get('labels') or {}
            out[name[:-5]]={
                'updated_at': d.get('updated_at'),
                # 这一层的墙以谁为准。核查页靠它显示"页面报的覆盖率是不是当前在渲染的那一份"。
                'wall_source': d.get('wall_source') or 'auto',
                'walls_added': len(w.get('added') or []),
                'walls_removed': len(w.get('removed') or []),
                'walls_moved': len(w.get('moved') or {}),
                'labels_added': len(l.get('added') or []),
                'labels_removed': len(l.get('removed') or []),
                'labels_edited': len(l.get('edited') or {}),
            }
    return jsonify(scopes=out, dir=EDITS_DIR)

# ── 人工改完墙之后，自动重算 3D 墙体块 ──────────────────────────────
# 平面场景产物里墙有**两份**表达：`walls[]` 是线段（相机绑定、核查页编辑、
# 人工修正都对着它），`wall_mass[]` 是构建期合成的多边形，**3D 挤出的是后者**。
# 人工修正只改得到前者，所以不重算的话"画了墙、存了、3D 一点不变"
# （用户 2026-09-02 报的就是这个）。
#
# 重算写到 `_edits/_derived/<scope>_mass.json`，**产物一个字节不改**
# （T1 三层是金标准，qa 基线钉在机器产物上，改产物 = 三套基线作废）。
# 放在保存之后自动跑，是因为"记得手动跑脚本"这种约定迟早会漏。
def _rebuild_edited_mass(scope):
    """返回 (ok, 说明)。跑不动不算保存失败 —— 修正本身已经落盘了。"""
    import subprocess, sys as _sys
    script = os.path.join(RESEARCH_DIR, 'rebuild_edited_mass.py')
    if not os.path.exists(script):
        return False, '缺 rebuild_edited_mass.py'
    try:
        r = subprocess.run(
            [_sys.executable, script, '--scope', scope],
            cwd=RESEARCH_DIR, capture_output=True, text=True,
            encoding='utf-8', errors='replace', timeout=120)
    except Exception as e:
        return False, f'重算墙体块失败: {e}'
    tail = (r.stdout or '').strip().splitlines()[-3:]
    return r.returncode == 0, ' / '.join(tail) or (r.stderr or '')[-200:]


# ── 版本控制：列出历史 / 还原到某一版 ────────────────────────────────
# 用户 2026-09-01：「给这个系统内引入版本控制，因为这个系统是给客户使用的,
# 要让它可以还原到原来的版本」。
# 历史本来就在攒（每次写入/删除前 _archive_edits 存一份带时间戳的），
# 只是没有出口。这里补两个接口，让人在界面上就能看见和回退。
# tag 不能只认小写字母: 已有一份人工存的 `D_B2.20260901-004922.user-manual-818walls.json`
# (那 818 条手描墙差点丢掉的那次), 认不出来就等于在界面上把它藏了。
_HIST_RE = __import__('re').compile(
    r'^(?P<scope>[A-Za-z0-9_]+)\.(?P<stamp>\d{8}-\d{6})\.(?P<tag>[A-Za-z0-9_\-]+)\.json$')

def _history_dir():
    return os.path.join(EDITS_DIR, '_history')

def _history_entries(scope):
    """某个 scope 的历史版本，新的在前。"""
    import json as _json
    hist = _history_dir()
    out = []
    if not os.path.isdir(hist):
        return out
    for name in sorted(os.listdir(hist), reverse=True):
        m = _HIST_RE.match(name)
        if not m or m.group('scope') != scope:
            continue
        path = os.path.join(hist, name)
        item = {
            'version': name,
            # 20260901-193045 → 2026-09-01 19:30:45，前端直接显示，不用再解析
            'saved_at': '{}-{}-{} {}:{}:{}'.format(
                m.group('stamp')[0:4], m.group('stamp')[4:6], m.group('stamp')[6:8],
                m.group('stamp')[9:11], m.group('stamp')[11:13], m.group('stamp')[13:15]),
            # overwrite = 这一版是被后来的保存覆盖掉的; delete = 被整层撤销掉的
            'tag': m.group('tag'),
            'size': os.path.getsize(path),
        }
        try:
            d = _json.load(open(path, encoding='utf-8'))
            w = d.get('walls') or {}
            l = d.get('labels') or {}
            c = d.get('cameras') or {}
            item.update({
                'updated_at': d.get('updated_at'),
                # 人写的备注：历史列表光有时间戳和条数，认不出哪一版是要的那版
                'note': (d.get('note') or ''),
                'wall_source': d.get('wall_source') or 'auto',
                'walls_added': len(w.get('added') or []),
                'walls_removed': len(w.get('removed') or []),
                'walls_moved': len(w.get('moved') or {}),
                'labels_added': len(l.get('added') or []),
                'labels_removed': len(l.get('removed') or []),
                'labels_edited': len(l.get('edited') or {}),
                'camera_moved': len(c.get('moved') or {}),
                })
        except Exception as e:
            item['error'] = str(e)
        out.append(item)
    return out

@app.route('/api/edits/<scope>/history')
def edits_history(scope):
    if not _scope_path(scope):
        return jsonify(error=f'非法 scope: {scope!r}'), 400
    path = _scope_path(scope)
    current = None
    if os.path.exists(path):
        import json as _json
        try:
            d = _json.load(open(path, encoding='utf-8'))
            current = {'updated_at': d.get('updated_at'), 'size': os.path.getsize(path)}
        except Exception as e:
            current = {'error': str(e)}
    return jsonify(scope=scope, current=current, baseline=_baseline_info(scope),
                   versions=_history_entries(scope), keep=EDITS_KEEP_HISTORY)

@app.route('/api/edits/<scope>/history/<version>', methods=['DELETE'])
def edits_history_delete(scope, version):
    """删掉某一份历史版本（2026-09-20 用户要求：历史版本这里要有删除按键）。

    ⚠ **删的是备份本身，删完没有第二份。** 这个目录就是 2026-09-15 那次
      「31 条手画墙被静默写空」唯一的救命稻草 —— 当时是从 `_history/` 的
      20 份里捞回来的。所以这里守三条：

        ① 只认 `_HIST_RE` 匹配、且 scope 对得上的文件名 —— 不给任意路径删除的口子
        ② **删不到当前版本和出厂基线**：它们不在 `_history/` 里，这条路径够不着
        ③ 服务端留一行日志，写清是谁删的、删了哪一份

      前端还会再弹一次确认。两道确认不算多：还原点错了能再还原回来，
      删错了是真没了。
    """
    if not _scope_path(scope):
        return jsonify(error=f'非法 scope: {scope!r}'), 400
    m = _HIST_RE.match(version)
    if not m or m.group('scope') != scope:
        return jsonify(error=f'非法版本名: {version!r}'), 400
    path = os.path.join(_history_dir(), version)
    # normpath + 前缀校验: 挡住 `..%2f` 这类穿越。_HIST_RE 已经很严,
    # 但这一层不依赖上一层的严谨程度 —— 文件删除不留后悔药。
    if not os.path.normpath(path).startswith(os.path.normpath(_history_dir()) + os.sep):
        return jsonify(error='非法路径'), 400
    if not os.path.exists(path):
        return jsonify(error=f'找不到版本 {version}'), 404
    try:
        os.remove(path)
    except OSError as exc:
        return jsonify(error=f'删除失败: {exc}'), 500
    user = (auth.current_user() or {}).get('username', '?')
    print('[edits] %s 删除历史版本 %s' % (user, version), flush=True)
    return jsonify(ok=True, scope=scope, deleted=version,
                   versions=_history_entries(scope))

@app.route('/api/edits/<scope>/restore', methods=['POST'])
def edits_restore(scope):
    """还原到某一份历史。**当前版本会先被归档**，所以还原本身也是可回退的。"""
    import shutil as _shutil, json as _json, datetime as _dt
    path = _scope_path(scope)
    if not path:
        return jsonify(error=f'非法 scope: {scope!r}'), 400
    body = request.get_json(silent=True) or {}
    version = body.get('version') or ''
    m = _HIST_RE.match(version)
    if not m or m.group('scope') != scope:
        return jsonify(error=f'非法版本名: {version!r}'), 400
    src = os.path.join(_history_dir(), version)
    if not os.path.exists(src):
        return jsonify(error=f'找不到版本 {version}'), 404
    # ★ 先把"现在这一版"归档，否则还原就成了单向操作，点错了回不去。
    archived = _archive_edits(path, 'restore') if os.path.exists(path) else None
    os.makedirs(EDITS_DIR, exist_ok=True)
    data = _json.load(open(src, encoding='utf-8'))
    data['schema'] = 'manual-edits/v1'
    data['scope'] = scope
    data['restored_from'] = version
    data['updated_at'] = _dt.datetime.now().isoformat(timespec='seconds')
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        _json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)
    ok, detail = _rebuild_edited_mass(scope)
    return jsonify(ok=True, scope=scope, restored_from=version,
                   archived_current=archived, updated_at=data['updated_at'],
                   mass={'ok': ok, 'detail': detail})

# ---------- 人工修正的"掉量闸门" ----------
#
# 2026-09-15 出过一次事故：8号楼屋顶 `T6_WD` 的 **31 条手画墙 + 42 条删墙记录**
# 被一次保存整份写空（`"walls":{"added":[],"removed":[],"moved":{}}`，桶还在、
# 内容没了），全程 200、没有任何报错，是靠 `_history/` 留的 20 份历史捞回来的。
#
# CLAUDE.md 写着「人工修正是不可复现的劳动（一条条描出来的）」。2026-09-01
# 地下 B2 的 818 条墙也差点这么没掉。**非破坏性覆盖的前提是"覆盖的是对的东西"**，
# 而静默清零比报错糟得多 —— 报错至少有人看得见。
#
# 所以这里加一道：**某个桶的条目数掉了一半以上就拒绝写**，把事故变成一次 409。
#
# ★ 按**桶**判，不按总量判。按总量的话，"加了 50 个房间名、丢了 31 条墙"
#   总数还是涨的，闸门根本不会响 —— 而那正是这次事故的形状。
SHRINK_MIN_ROWS = 3       # 少于这么多条的桶不管：正常编辑本来就会把 1~2 条删光
SHRINK_RATIO = 0.5        # 掉到一半以下算异常

def _edits_volume(data):
    """数一份修正里有多少"人工劳动"，逐桶统计。"""
    w = (data or {}).get('walls') or {}
    l = (data or {}).get('labels') or {}
    c = (data or {}).get('cameras') or {}
    m = (data or {}).get('marks') or {}
    def n(x): return len(x or [])
    def k(x): return len(x or {})
    return {
        '手画墙': n(w.get('added')),     '删墙记录': n(w.get('removed')),
        '墙挪位': k(w.get('moved')),
        '房间名新增': n(l.get('added')), '房间名删除': n(l.get('removed')),
        '房间名改动': k(l.get('edited')),
        '新增点位': n(c.get('added')),   '点位校准': k(c.get('moved')),
        '标记区': n(m.get('added')),
    }

def _shrink_report(old, new):
    """返回 [(桶名, 旧, 新), ...]，只列掉得过狠的。旧文件不存在时返回 []。"""
    if not old:
        return []
    a, b = _edits_volume(old), _edits_volume(new)
    hits = []
    for name, before in a.items():
        after = b.get(name, 0)
        if before >= SHRINK_MIN_ROWS and after < before * SHRINK_RATIO:
            hits.append((name, before, after))
    return hits

@app.route('/api/edits/<scope>', methods=['GET','POST','DELETE'])
def edits_scope(scope):
    import json as _json, shutil as _shutil, datetime as _dt
    path=_scope_path(scope)
    if not path:
        return jsonify(error=f'非法 scope: {scope!r}'), 400
    if request.method=='GET':
        if not os.path.exists(path): return jsonify({})
        # 进这一层就把"现在这一版"钉成出厂基线(只钉第一次, 见 _ensure_baseline)。
        # 读的时候钉, 是因为客户必然先进层才改得动 —— 这一刻文件里还是我们交付的样子。
        _ensure_baseline(scope)
        try:
            return jsonify(_json.load(open(path,encoding='utf-8')))
        except Exception as e:
            return jsonify(error=f'{scope} 读取失败: {e}'), 500
    if request.method=='DELETE':
        # 撤销整层修正。先归档再删 —— 删掉的是人工一条条描出来的东西,
        # **必须留时间戳历史**, 单个 .bak 会被后续写入覆盖掉(2026-09-01 差点因此丢掉 818 条墙)。
        archived=None
        if os.path.exists(path):
            archived=_archive_edits(path, 'delete')
            _shutil.copy2(path, path+'.bak')
            os.remove(path)
        return jsonify(ok=True, deleted=scope, backup=path+'.bak', history=archived)
    body=request.get_json(silent=True)
    if not isinstance(body, dict):
        return jsonify(error='请求体必须是 JSON 对象'), 400
    # 盘上那一版：掉量闸门和"加相机要权限"都要拿它当基准。
    prev=None
    if os.path.exists(path):
        try:
            prev=_json.load(open(path,encoding='utf-8'))
        except Exception:
            prev=None

    # ① 闸门：添加相机点位要单独的权限（用户 2026-09-15）。
    #    **判"有没有新增"，不判"有没有这个桶"** —— 否则一个没权限的人打开
    #    有人工点位的层、改个房间名再保存，会被误拦。
    prev_cam={str((r or {}).get('gb') or (r or {}).get('id') or '')
              for r in (((prev or {}).get('cameras') or {}).get('added') or [])}
    new_cam=[r for r in (((body.get('cameras') or {}).get('added')) or [])
             if str((r or {}).get('gb') or (r or {}).get('id') or '') not in prev_cam]
    if new_cam and not auth.can_add_camera():
        me=auth.current_user() or {}
        print('[auth] 拒绝 %s 往 %s 添加相机点位（无 add_camera 权限）'
              % (me.get('username'), scope), flush=True)
        return jsonify(error='你没有「添加相机点位」的权限，请联系管理员开通',
                       code='forbidden', need='add_camera'), 403

    # ② 闸门：内容大幅减少要显式确认（见 _shrink_report 上面那段事故记录）。
    shrink=_shrink_report(prev, body)
    if shrink and not body.get('confirm_shrink'):
        detail='；'.join(f'{name} {before} → {after}' for name,before,after in shrink)
        print('[edits] 拦下一次可能的误删 %s：%s' % (scope, detail), flush=True)
        return jsonify(
            error='这次保存会让已有的人工修正大幅减少，已拦下',
            code='shrink_guard', scope=scope, detail=detail,
            shrink=[{'bucket':n,'before':b,'after':a} for n,b,a in shrink],
            hint='确认要这么改就带 confirm_shrink:true 再存；'
                 '否则先用「历史版本」看一眼盘上那一版是什么'), 409

    body['schema']='manual-edits/v1'
    body['scope']=scope
    body['updated_at']=_dt.datetime.now().isoformat(timespec='seconds')
    body.pop('confirm_shrink', None)   # 这是一次性的请求参数，不该落进修正文件
    # 备注（2026-09-07）：让"还原到哪一版"这件事可判断。
    # 原来历史列表只有时间戳和各类改动条数，客户面对十几行
    # 「09-03 01:41 · 墙+22 名改3」根本认不出哪一版是要的那版。
    note=str(body.get('note') or '').strip()[:80]
    if note: body['note']=note
    else: body.pop('note', None)
    os.makedirs(EDITS_DIR, exist_ok=True)
    # 覆盖前留退路: .bak 是"上一版"的快捷方式, _history/ 是带时间戳的多份历史。
    # 只有 .bak 的话, 连续几次写入就把真正想要的那一版冲掉了。
    if os.path.exists(path):
        # 兜底: 这层若从没被读过就直接被写(接口直调、或读接口那次没落成),
        # 保存前的这一版仍然是我们交付的那一版, 正好拿来当基线。
        _ensure_baseline(scope)
        _archive_edits(path, 'overwrite')
        _shutil.copy2(path, path+'.bak')
    tmp=path+'.tmp'
    # ★ sort_keys=True：**落盘的键序必须是确定的**（2026-09-15）。
    #   实测踩到：同一层保存两次，墙对象的键序会从"核查页落库时的插入序"
    #   （id/bucket/kind/x1/y1/x2/y2/thickness/height）变成字母序，内容一个字节没变，
    #   `git diff` 却是 317 行。而 `_edits/*.json` 恰恰是最需要 `git log -p`
    #   看得清的文件 —— 地下 B2 有 818 条手描墙、9号楼 3F 有 274 条，
    #   真实改动会被键序噪音整个淹掉。
    #   源头在前端哪一步没查出来（JS 里没有显式 sort，Python 侧也没有），
    #   但**写入侧统一之后源头是什么就不重要了** —— 这是唯一一个所有写入
    #   都必经的收口点。代价是每个文件下次被保存时会排一次序，之后永远稳定。
    with open(tmp,'w',encoding='utf-8') as f:
        _json.dump(body, f, ensure_ascii=False, indent=1, sort_keys=True)
    os.replace(tmp, path)
    # 改了墙就顺手重算 3D 墙体块（见 _rebuild_edited_mass 的注释）。
    # 只改房间名的保存不触发：脚本自己会判断并跳过，但省一次进程启动。
    mass = None
    w = body.get('walls') or {}
    if (w.get('added') or w.get('removed') or w.get('moved')):
        ok, detail = _rebuild_edited_mass(scope)
        mass = {'ok': ok, 'detail': detail}
    # ★ 管理员保存 = **在更新交付版**（用户 2026-09-13：「当前版本就应该等于
    #   最初版本，我们现在做的一切都是只是在更新最初版本而已」）。
    #
    #   原来基线是"钉一次、永不覆盖"，那是按**已经交付、客户在改**的前提做的；
    #   现在还在交付前，我们每存一次就是把交付版往前推一版，两者不该分叉。
    #
    #   按角色分，两边的诉求同时满足：
    #     管理员存 → 当前版本和最初版本一起走（我们在做交付版）
    #     普通用户存 → 只动当前版本，最初版本纹丝不动（客户改不掉交付版，
    #                  随时能用「还原到最初版本」退回来）
    baseline_synced = False
    if auth.is_admin():
        os.makedirs(_baseline_dir(), exist_ok=True)
        _shutil.copy2(path, _baseline_path(scope))
        baseline_synced = True
    return jsonify(ok=True, scope=scope, path=path,
                   updated_at=body['updated_at'], mass=mass,
                   baseline_synced=baseline_synced)

# ---------- 客户端插件下载 ----------

# 允许下载的后缀。**白名单，不是黑名单** —— 这个目录将来可能被人随手丢东西进去，
# 只放行安装包，别让它变成任意文件外发通道。
DOWNLOAD_EXTS={'.msi','.exe','.zip','.7z'}

def _download_entries():
    """列出可下载的安装包。目录不存在就返回空，不报错。"""
    rows=[]
    if not os.path.isdir(DOWNLOADS_DIR): return rows
    for name in sorted(os.listdir(DOWNLOADS_DIR)):
        path=os.path.join(DOWNLOADS_DIR,name)
        if not os.path.isfile(path): continue
        if os.path.splitext(name)[1].lower() not in DOWNLOAD_EXTS: continue
        rows.append({'name':name,'size':os.path.getsize(path),
                     'mtime':int(os.path.getmtime(path))})
    return rows

@app.route('/downloads')
@app.route('/downloads/')
@auth.login_required
def downloads_page():
    return send_from_directory(WEBDIR,'downloads.html')

@app.route('/api/downloads')
@auth.login_required
def downloads_list():
    return jsonify(files=_download_entries())

@app.route('/downloads/<path:fn>')
@auth.login_required
def downloads_file(fn):
    # ★ 只按**文件名**取，丢掉任何目录成分：`fn` 来自 URL，带 `../` 就能读到
    #   仓库里别的文件。send_from_directory 自己也会拦，但别指望下游兜底。
    name=os.path.basename(fn)
    if os.path.splitext(name)[1].lower() not in DOWNLOAD_EXTS:
        return jsonify(error='不是可下载的文件类型'), 404
    if not os.path.isfile(os.path.join(DOWNLOADS_DIR,name)):
        return jsonify(error='文件不存在'), 404
    return send_from_directory(DOWNLOADS_DIR,name,as_attachment=True)

# playback_sdk.js 在 zip 根下；用固定前缀暴露一份，让原型页在 8090/8092 都能引到。
@app.route('/monitor-assets/<path:fn>')
def monitor_assets(fn):
    return send_from_directory(ZIPDIR, fn)

@app.route('/<path:fn>')
def files(fn): return send_from_directory(ZIPDIR, fn)

@app.route('/api/viid_token')
def viid_token():
    # 给浏览器 imosPlayer SDK 用: 复用 serve_live 已登录会话的 token(凭据不出服务端)
    # ★ verify=True: 这个 token 发出去之后就脱离服务端了(浏览器直连平台取流),
    #   发一个死的出去表现为"回放转圈然后失败", 而且服务端毫不知情。见 ensure_token。
    ensure_token(verify=True)
    if not state['token']: return jsonify(error='平台登录失败')
    # Chrome 可能被本机虚拟网卡劫持到错误路由，SDK 全部经本机源地址绑定代理访问平台。
    # ★ 共享模式下不能回 127.0.0.1: 同事的浏览器拿到后会去连**他们自己的** localhost，
    #   连不上 imosPlayer.min.js，回放直接失败。回显浏览器实际访问用的主机名
    #   SDK 拼出的地址(加载脚本、init、vdapi 回调)全部回到这台机器的代理上。
    sdk_host = (request.host.split(':')[0] if SHARE else LOCAL_SDK_IP)
    return jsonify(ip=sdk_host, token=state['token'],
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

# ---------- 相机名录：人工往 3D 里加点位时的"能加哪些" ----------
#
# 用户 2026-09-15：「让用户输入一些关于相机的一些信息之后就可以将这个监控点位
# 添加到咱们的 3d 场景中」。"输入信息"不能是让人手敲 20 位国标码 ——
# 所以这里把业主监控表 + 平台台账合成的名录（build_camera_catalog.py 的产物）
# 开出来给前端搜：搜"茶水间"、搜"1#4F-BQ-16"、搜国标码都行。
#
# ★ 三条边界，都在服务端定，前端只是显示：
#   ① **按权限过滤**。普通用户只搜得到自己有权楼层的相机 —— 否则他可以把任意
#      一台相机加进自己有权的层，然后就看得见了，等于绕过 /api/play 的判权。
#      没有楼层归属的那 54 台（平台有、业主表里没有的电梯轿厢相机等）只有
#      管理员能加。
#   ② **`in_scene` 现算**，不信名录里那个字段：名录是构建期产物，人加完一台
#      之后它就过期了。用当前的 gb_index 判，加过的立刻从候选里消失。
#   ③ **IP / SN / MAC 只给管理员**。普通用户看监控不需要这些内网信息。
CAMERA_CATALOG_PATH=os.path.join(HERE,'research','campus-layered-overview','data','camera_catalog.json')
_catalog_cache={'mtime':0,'data':None}

def _load_camera_catalog():
    """读名录，按 mtime 缓存。文件不存在返回 None（调用方回 503 并说清怎么生成）。"""
    try:
        mtime=os.path.getmtime(CAMERA_CATALOG_PATH)
    except OSError:
        return None
    if _catalog_cache['data'] is not None and _catalog_cache['mtime']==mtime:
        return _catalog_cache['data']
    try:
        with open(CAMERA_CATALOG_PATH,encoding='utf-8') as fh:
            data=json.load(fh)
    except (OSError, ValueError) as e:
        print('[catalog] 读取失败: %s' % e, flush=True)
        return None
    _catalog_cache.update(mtime=mtime, data=data)
    return data

@app.route('/api/camera-catalog')
@auth.login_required
def camera_catalog():
    data=_load_camera_catalog()
    if not data:
        return jsonify(error='相机名录还没生成',
                       detail='跑一次 research/campus-layered-overview/build_camera_catalog.py'), 503
    me=auth.current_user()
    # 名录是"能加哪些相机"的清单，没有添加权限的人根本不该拿到它
    # （用户 2026-09-15：只让管理员有添加相机点位的权利）。
    # 前端据此整块隐藏 fe-add 面板 —— 但**真正的闸门在保存那一侧**，见 edits_scope。
    if not auth.can_add_camera(me):
        return jsonify(error='你没有「添加相机点位」的权限',
                       code='forbidden', need='add_camera'), 403
    admin=auth.is_admin(me)
    allowed=auth.user_scope_keys(me)
    _, gb_index, _ = auth.build_scope_catalog()

    # 前端（floor-edit.js）手上只有人工修正 scope（`T1_4F`），campus_scene 的
    # floor 对象里没有楼栋 id，拼不出权限 key。所以支持它直接把 edit_scope 传来，
    # 这边翻译成 `B1:F4`。翻不出来就当没给楼层（只能走 mode=all 搜全部）。
    edit_scope=(request.args.get('edit_scope') or '').strip()
    scope=(request.args.get('scope') or '').strip()
    if edit_scope and not scope:
        scope=auth.key_for_edit_scope(edit_scope) or ''
    mode=(request.args.get('mode') or 'floor').strip()
    q=(request.args.get('q') or '').strip().lower()
    try:
        limit=max(1, min(300, int(request.args.get('limit') or 60)))
    except ValueError:
        limit=60

    rows=data.get('cameras') or []
    eligible=[]
    for c in rows:
        home=c.get('scope')
        # 边界①：普通用户只碰得到自己有权的层；无归属的留给管理员。
        if not admin:
            if not home or home not in allowed:
                continue
        if mode!='all':
            # 本层候选 = 属于这一层的 +（管理员才有的）没有楼层归属的。
            if scope:
                if home!=scope and not (admin and not home):
                    continue
        eligible.append(c)

    matched=[]
    for c in eligible:
        if q:
            hay=' '.join(str(c.get(k) or '') for k in ('gb','place','name','weak')).lower()
            if q not in hay:
                continue
        matched.append(c)

    def public(c):
        gb=c.get('gb') or ''
        in_scene=gb in gb_index                      # 边界②：现算
        out={
            'gb': gb,
            'place': c.get('place') or '',
            'name': c.get('name') or '',
            'scope': c.get('scope'),
            'building_name': c.get('building_name'),
            'floor_label': c.get('floor_label'),
            'online': bool(c.get('online')),
            'on_platform': bool(c.get('on_platform')),
            'in_scene': in_scene,
            # 能不能加：平台里有（否则播不出来）且还没在场景里。
            'addable': bool(c.get('on_platform')) and not in_scene,
        }
        if admin:                                     # 边界③
            out.update(ip=c.get('ip') or '', sn=c.get('sn') or '', mac=c.get('mac') or '')
        return out

    shown=[public(c) for c in matched[:limit]]
    return jsonify(
        scope=scope or None, edit_scope=edit_scope or None,
        scope_resolved=bool(scope), mode=mode, query=q or None,
        total=len(rows), eligible=len(eligible), matched=len(matched),
        returned=len(shown),
        addable_in_scope=sum(1 for c in shown if c['addable']),
        generated_at=data.get('generated_at'),
        stats=(data.get('stats') if admin else None),
        cameras=shown,
    )

@app.route('/api/camera-probe')
@auth.login_required
def camera_probe():
    """核验一个**手动输入**的国标码：它是谁、在不在场景里、能不能出画面。

    用户 2026-09-15：「还是没有实现只需要国标码等手动输入的信息来达成添加相机」。
    名录（camera_catalog.json）是**构建期产物**，平台上新装的相机它不知道；
    所以必须留一条不依赖名录的路。

    三层，越往下越准也越慢：
      ① 格式：20 位数字。GB/T 28181 的统一编号就是这个长度，错长度直接挡掉。
      ② 名录 + 场景索引：这台是谁、是不是已经在 3D 里了（离线查，毫秒级）。
      ③ `verify=1` 时**真去平台要一次流**：这是唯一能回答"点了会不会有画面"的
         办法 —— 平台对不存在的码会明确回「摄像机不存在」。要完就立刻 stop，
         不占着通道。
    """
    me=auth.current_user()
    if not auth.can_add_camera(me):
        return jsonify(error='你没有「添加相机点位」的权限', code='forbidden',
                       need='add_camera'), 403
    code=(request.args.get('code') or '').strip()
    if not re.fullmatch(r'\d{20}', code):
        return jsonify(ok=False, code_valid=False,
                       reason='国标码是 20 位数字（GB/T 28181 统一编号）'), 200

    out={'ok': True, 'gb': code, 'code_valid': True,
         'in_catalog': False, 'in_scene': False, 'on_platform': None,
         'online': None, 'name': '', 'place': '', 'scope': None, 'verified': False}

    data=_load_camera_catalog()
    if data:
        hit=next((c for c in (data.get('cameras') or []) if c.get('gb')==code), None)
        if hit:
            out.update(in_catalog=True, name=hit.get('name') or '',
                       place=hit.get('place') or '', scope=hit.get('scope'),
                       on_platform=bool(hit.get('on_platform')),
                       online=bool(hit.get('online')))
    _, gb_index, _ = auth.build_scope_catalog()
    if code in gb_index:
        out.update(in_scene=True, scene_scope=gb_index[code])

    if request.args.get('verify')=='1':
        # ★ 真实校验：跟平台要一次流。这是唯一能回答"点了会不会有画面"的办法，
        #   名录只能回答"我这份快照里有没有它"。
        rtsp, detail = platform_live_start(code)
        out['verified']=True
        out['playable']=bool(rtsp)
        if rtsp:
            out['on_platform']=True
            # 立刻还回去，别占着平台的通道 —— 这只是一次核验，不是要看画面。
            try:
                res=(detail or {}).get('Result') or {}
                sess.post(f'{BASE}/VIID/live/stop',
                          json={'CameraCode':code,'SessionID':res.get('SessionID','')},
                          headers=hdr(), timeout=8)
            except Exception:
                pass
        else:
            out['on_platform']=False
            out['verify_error']=str((detail or {}).get('ErrMsg') or detail or '')[:120]
    return jsonify(out)

@app.route('/api/play')
@auth.login_required
def play():
    code=request.args.get('code','').strip()
    if not code: return jsonify(error='缺国标码')
    # 闸门③：国标码 → 楼层 key → 有没有权。**认不出归属的码一律拒绝**（admin 除外）——
    # 权限系统的默认必须是拒绝，"不知道这台在哪层所以放行"等于没有权限。
    # 全库 1769 个国标码都在索引里，认不出通常意味着数据换代了，该去重建索引。
    me=auth.current_user()
    if not auth.is_admin(me):
        key=auth.key_for_gb(code)
        if not key:
            print('[auth] 国标码 %s 不在任何楼层索引里，拒绝 %s' % (code, me.get('username')), flush=True)
            return jsonify(error='该点位不在你的授权范围内', code='forbidden'), 403
        if not auth.can_view(me, key):
            print('[auth] 拒绝 %s 取流 %s (%s)' % (me.get('username'), code, key), flush=True)
            return jsonify(error='没有查看该点位的权限', code='forbidden', scope=key), 403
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
    # 一次最多认这么多槽位标识。必须 >= REPLAY_MAX_SLOTS, 否则 24 路时 touch
    # 会被截断, 后面的槽位收不到续期, 90 秒 TTL 一到就被当成残留清掉。
    for value in raw[:max(64, REPLAY_MAX_SLOTS * 2)]:
        slot=str(value or '').strip()
        if not slot or len(slot)>160 or slot in seen: continue
        seen.add(slot); slots.append(slot)
    return slots

def prune_replay_slots(now):
    stale=[slot for slot,entry in replay_slots.items()
           if now-entry['touched']>REPLAY_SLOT_TTL]
    for slot in stale: replay_slots.pop(slot, None)

def normalize_client_id(raw):
    """回放槽位的归属客户端。

    ★ 2026-09-06 修的就是这个：**槽位配额必须按客户端算, 不能全局算**。
      回放画面是 imosPlayer 的原生悬浮窗, 由**每台访问者自己的电脑**解码,
      流也是那台电脑直连平台/MS 的 —— serve_live 只发 token 和记账, 不过视频。
      所以这里的上限是"一台电脑能同时开几个原生窗", 属于**每个客户端各自的**预算。
      原来按全局算, 于是: 本机开满 4 路后, 同事从 http://<本机IP>:8092 打开,
      第一路就被拦, 提示"请关闭其他回放页面" —— 而他一个都没开。
      （用户 2026-09-06 实报: "在其他人的电脑访问这个系统, 就会出不来监控画面,
        上面显示让我清掉其他路的监控"。）
    """
    cid=str(raw or '').strip()
    if not cid or len(cid)>120:
        # 老页面不带 client 字段: 按来源 IP 归堆。同一台电脑的多个标签页共享配额,
        # 这是对的 —— 解码资源本来就是那台电脑共享的。
        return 'ip:'+str(request.remote_addr or 'unknown')
    return cid

def client_slot_count(cid):
    return sum(1 for e in replay_slots.values() if e.get('client')==cid)

@app.route('/api/replay/slots/acquire', methods=['POST'])
def replay_slot_acquire():
    body=request.get_json(silent=True) or {}
    slots=normalize_replay_slots([body.get('slot')])
    if not slots: return jsonify(error='缺少有效的回放窗格标识'), 400
    slot=slots[0]; now=time.monotonic()
    cid=normalize_client_id(body.get('client'))
    with replay_lock:
        prune_replay_slots(now)
        entry=replay_slots.get(slot)
        if entry:
            entry['touched']=now; entry['client']=cid
            return jsonify(slot=slot, used=client_slot_count(cid),
                           limit=REPLAY_MAX_SLOTS, total=len(replay_slots))
        mine=client_slot_count(cid)
        if mine>=REPLAY_MAX_SLOTS:
            return jsonify(
                error=f'这台电脑的画面已达到 {REPLAY_MAX_SLOTS} 路上限，'
                      f'请先关掉不看的通道或其他标签页',
                used=mine, limit=REPLAY_MAX_SLOTS, total=len(replay_slots)), 429
        replay_slots[slot]={'touched':now, 'client':cid}
        return jsonify(slot=slot, used=client_slot_count(cid),
                       limit=REPLAY_MAX_SLOTS, total=len(replay_slots))

@app.route('/api/replay/slots/touch', methods=['POST'])
def replay_slot_touch():
    body=request.get_json(silent=True) or {}
    slots=normalize_replay_slots(body.get('slots') or [])
    cid=normalize_client_id(body.get('client'))
    now=time.monotonic(); touched=0
    with replay_lock:
        prune_replay_slots(now)
        for slot in slots:
            entry=replay_slots.get(slot)
            if not entry: continue
            entry['touched']=now; entry['client']=cid; touched+=1
        used=client_slot_count(cid); total=len(replay_slots)
    return jsonify(touched=touched, used=used, limit=REPLAY_MAX_SLOTS, total=total)

@app.route('/api/replay/slots/release', methods=['POST'])
def replay_slot_release():
    body=request.get_json(silent=True) or {}
    slots=normalize_replay_slots(body.get('slots') or [])
    cid=normalize_client_id(body.get('client'))
    released=0; now=time.monotonic()
    with replay_lock:
        prune_replay_slots(now)
        for slot in slots:
            if replay_slots.pop(slot, None) is not None: released+=1
        used=client_slot_count(cid); total=len(replay_slots)
    return jsonify(released=released, used=used, limit=REPLAY_MAX_SLOTS, total=total)

@app.route('/api/replay/slots/status')
def replay_slot_status():
    # ★ 要列出**是谁**占着，不能只报个数字。
    #   回放上限是 4 路 = 全部预算，一个忘关的标签页就能把它占死；
    #   而 SDK 的 keepalive 每 30 秒 touch 一次，TTL 90 秒**永远等不到过期**。
    #   实测踩过：用户看到四格全是"已达到 4 路上限，请关闭其他回放页面后重试"，
    #   但页面上一个在播的都没有 —— 占位的是另一个还开着的标签页，
    #   而当时的接口只回 used=4，**看不出是谁、也没法清**。
    now=time.monotonic()
    cid=normalize_client_id(request.args.get('client'))
    with replay_lock:
        prune_replay_slots(now)
        ordered=sorted(replay_slots.items(), key=lambda kv: kv[1]['touched'])
        # 只列**自己这台电脑**的槽位: 前端拿它判断"是不是我自己另一个标签页占着"。
        # 别人电脑占了多少只给个总数, 既够排障, 也不让 A 去清 B 的。
        rows=[{'slot':slot, 'idleSec':round(now-entry['touched'],1)}
              for slot,entry in ordered if entry.get('client')==cid]
        total=len(replay_slots)
    return jsonify(used=len(rows), limit=REPLAY_MAX_SLOTS, ttlSec=REPLAY_SLOT_TTL,
                   slots=rows, total=total, clients=len({e.get('client')
                                                         for e in replay_slots.values()}))

@app.route('/api/replay/slots/reset', methods=['POST'])
def replay_slot_reset():
    """强制清空回放槽位。**默认只清调用方自己那台电脑的。**

    加它是因为残留槽位没有别的出路——占位的页面如果已经关了但浏览器还没触发
    pagehide，或者页面崩了没来得及 release，槽位就会被卡住（SDK 每 30s 续期、
    TTL 90s，活着的页面永远等不到过期），用户只能重启整个服务，连带掐断
    正在看的实时流。

    ★ 2026-09-06 改成按客户端清。原来一把清空全部，写着"单机单用户、只监听
      127.0.0.1 所以不存在清掉别人"——那个前提在 VMS_SHARE=1 局域网共享下
      **不成立**：一个同事点一下"清理残留"，会把其他人正在看的槽位一起抹掉。
      要清全部得显式传 all=1（排障用）。
    """
    body=request.get_json(silent=True) or {}
    cid=normalize_client_id(body.get('client'))
    clear_all=str(body.get('all') or request.args.get('all') or '')=='1'
    with replay_lock:
        if clear_all:
            freed=len(replay_slots); replay_slots.clear()
        else:
            victims=[k for k,v in replay_slots.items() if v.get('client')==cid]
            for k in victims: replay_slots.pop(k, None)
            freed=len(victims)
        total=len(replay_slots)
    print(f'[replay] 清空 {freed} 个回放槽位 (client={"ALL" if clear_all else cid}), '
          f'剩余 {total}', flush=True)
    return jsonify(freed=freed, used=0, limit=REPLAY_MAX_SLOTS, total=total)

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

def platform_ok(port, path, timeout=6):
    """必须拿到真实 HTTP 响应才算通。不能用 socket.connect 判断: Clash 一类的 TUN
    代理会伪造 TCP 握手, 任何端口都"连得上", 但没有任何数据回来 —— 2026-07 / 08
    两次把这个误判成"服务器坏了", 见 docs/规则-实时与回放.md §0。"""
    try:
        r=proxy_sess.request('POST' if path.endswith('login/v2') else 'GET',
                             f'http://{IP}:{port}/{path}', timeout=timeout)
        return True, f'HTTP {r.status_code}'
    except Exception as e:
        return False, f'{type(e).__name__}'

def preflight():
    """启动自检。目的是把"页面打得开但没画面"这类故障在启动时就说清楚,
    而不是让使用者对着一个转不出画面的 3D 页面猜。"""
    ok=True
    print('=== 启动自检 ===', flush=True)

    for name,path in (('go2rtc.exe',GO2RTC), ('ffmpeg.exe',os.path.join(HERE,'go2rtc','ffmpeg.exe'))):
        if os.path.exists(path):
            print(f'  [OK]   {name}', flush=True)
        else:
            ok=False
            print(f'  [缺失] {name} 不存在: {path}\n'
                  f'         -> 实时画面无法工作。这两个文件不在 git 里, 需要单独拷贝。', flush=True)

    if SOURCE_IP:
        s=socket.socket()
        try:
            s.bind((SOURCE_IP,0)); print(f'  [OK]   出口网卡 强制绑定 {SOURCE_IP}', flush=True)
        except Exception as e:
            ok=False
            print(f'  [错误] VMS_SOURCE_IP={SOURCE_IP} 无法绑定: {e}\n'
                  f'         -> 本机没有这个地址。取消该环境变量即可交给系统选路。', flush=True)
        finally:
            s.close()
    else:
        print('  [OK]   出口网卡 由系统选路(未绑定)', flush=True)

    for port,path,what in ((8088,'VIID/login/v2','VIID 接口'), (8093,'static/imosPlayer.min.js','回放 vdapi')):
        good,detail=platform_ok(port,path)
        if good:
            print(f'  [OK]   平台 {IP}:{port} ({what}) {detail}', flush=True)
        else:
            ok=False
            print(f'  [不通] 平台 {IP}:{port} ({what}) -> {detail}\n'
                  f'         这台机器访问不到监控平台, 实时和回放都不会有画面。查:\n'
                  f'         1) 本机是否接在能路由到 {IP} 的网段上(问网络管理员);\n'
                  f'         2) 有没有装 Clash/V2Ray 一类代理 —— 开全局模式会把内网流量\n'
                  f'            送去外网节点, 必须切回规则模式或直接退出代理。', flush=True)

    try:
        user,_=get_viid_credentials()
        # 只回显首字符, 账号密码不进日志(docs/项目实施与验收手册.md)
        print(f'  [OK]   平台账号 已读到({user[:1]}***, 共{len(user)}位)', flush=True)
    except Exception as e:
        ok=False
        print(f'  [缺失] 读不到平台账号: {e}\n'
              f'         -> 设置环境变量 VMS_VIID_USERNAME 和 VMS_VIID_PASSWORD 后重启。', flush=True)

    for port in (PORT,1984):
        if port_up(port):
            print(f'  [占用] 端口 {port} 已被占用 —— 可能已有一个本程序在跑,\n'
                  f'         或被其他软件占着。先关掉再启动, 否则会看到旧页面。', flush=True)

    print('=== 自检' + ('通过' if ok else '发现问题(见上)') + ' ===\n', flush=True)
    return ok

if __name__ == '__main__':
    import argparse
    import shutil
    import webbrowser
    from werkzeug.serving import make_server

    parser = argparse.ArgumentParser(description='启动园区监控浏览器版')
    parser.add_argument('--open-browser', action='store_true', help='启动后打开本机登录页')
    options = parser.parse_args()
    if not INTERVIEW_MODE:
        if not IP:
            parser.error('请先配置自己的 VMS_VIID_HOST')
        preflight()
        ensure_go2rtc()
        login()
        for worker in (keepalive, live_reaper, go2rtc_watchdog):
            threading.Thread(target=worker, daemon=True).start()
    url = f'http://127.0.0.1:{PORT}/'
    def open_page():
        chrome = shutil.which('google-chrome') or shutil.which('chromium')
        if os.name == 'nt':
            for key in ('ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'):
                exe = os.path.join(os.environ.get(key, ''), 'Google', 'Chrome', 'Application', 'chrome.exe')
                if os.path.isfile(exe):
                    chrome = exe
                    break
        if chrome:
            subprocess.Popen([chrome, url])
        else:
            webbrowser.open(url)

    # 第二次双击只打开同一面试服务，不把其他占用此端口的程序当作面试版。
    if INTERVIEW_MODE and options.open_browser:
        try:
            with requests.Session() as local:
                local.trust_env = False
                response = local.get(url + 'api/auth/session', timeout=1, allow_redirects=False)
                running = response.status_code == 200 and response.json().get('interview') is True
        except (requests.RequestException, ValueError):
            running = False
        if running:
            open_page()
            sys.exit(0)
    server = make_server(BIND_HOST, PORT, app, threaded=True)
    print(f'园区监控已就绪，请在浏览器打开 {url}', flush=True)
    if options.open_browser:
        open_page()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
