# -*- coding: utf-8 -*-
"""泛化建卡: 安防摄像头 -> 配准精装帧 -> 桥台账2# -> FLOOR_GEOM zip\\T4_<FL>_cam_symbols.json.
   有编号(cfg.numbered=True): 最近邻指派编号 -> 施工点位编号 桥国标.
   无编号(numbered=False): 位置匹配草稿 -> 台账该层行按编号序 配 摄像头按空间序, 标 draft=True 待人工核.
   用法: python _t4_gen_cam.py <FL>"""
import sys, io, re, json, logging
import openpyxl
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import _t4_cfg as CFG
B = CFG.B
FL = sys.argv[1].upper(); fl = FL.lower()
c = CFG.FL[FL]
XLSX = r"C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx"
APIJ = B + r"\_全园区相机.json"
META = json.load(open(f"{B}\\zip\\T4_{FL}_meta.json", encoding='utf-8'))
X0, Y1, W, H = META['X0'], META['Y1'], META['W'], META['H']
WS = json.load(open(f"{B}\\wall_shift_T4_{FL}.json", encoding='utf-8'))
TX, TY = WS['tx'], WS['ty']
SD = json.load(open(f"{B}\\_t4_secu_{fl}_cams.json", encoding='utf-8'))
cams, labs = SD['cams'], SD['labs']
TZFL = c['tz']; NUM = c['numbered']

def to_tx(x, y):
    return round(x + TX - X0, 1), round(Y1 - (y + TY), 1)

def norm(lbl):
    m = re.match(r'^\s*0*(\d+)F[-_]?([A-Za-z]+)[-_]?0*(\d+)', str(lbl).strip().upper())
    return f"{int(m.group(1))}F-{m.group(2)}-{int(m.group(3)):02d}" if m else str(lbl).strip().upper()

# 台账 2#
wb = openpyxl.load_workbook(XLSX, data_only=True, read_only=True); ws = wb['2#']
rows = list(ws.iter_rows(values_only=True)); hdr = [str(x).strip() if x else '' for x in rows[1]]
def ci(*kw):
    for j, h in enumerate(hdr):
        if any(k in h for k in kw): return j
    return -1
jPos, jIP, jGB, jRD = ci('位置标签'), ci('IP'), ci('国标'), ci('施工点位', '弱电')
rd2rec = {}; floor_rows = []
for r in rows[2:]:
    if not r or jRD >= len(r) or not r[jRD]: continue
    key = norm(r[jRD])
    rec = dict(gb=str(r[jGB]).strip() if r[jGB] else '', ip=str(r[jIP]).strip() if jIP >= 0 and r[jIP] else '',
               pos=str(r[jPos]).strip() if jPos >= 0 and r[jPos] else '', rd=key)
    rd2rec[key] = rec
    if key.startswith(f"{TZFL}-") or key.startswith(f"{int(TZFL[:-1])}F-" if TZFL[:-1].isdigit() else '\0'):
        floor_rows.append(rec)

# 平台状态
gb2api = {}
raw = json.load(open(APIJ, encoding='utf-8'))
arr = raw if isinstance(raw, list) else (raw.get('data') or raw.get('list') or [])
def pick(d, *ks):
    for k in ks:
        for kk in d:
            if kk.lower() == k.lower(): return d[kk]
    return ''
for d in arr:
    if not isinstance(d, dict): continue
    gb = str(pick(d, 'ResCode', 'gbId', 'code', '国标编码') or '').strip()
    if gb: gb2api[gb] = dict(name=str(pick(d, 'ResName', 'name') or '').strip(), status=pick(d, 'ResStatus', 'status'))
def online(st): return str(st).strip() in ('1', '在线', 'online', 'ONLINE', 'true', 'True')
def room_of(nm):
    m = re.search(r'[（(]\s*(.*?)\s*[)）]', nm); return m.group(1) if m else ''

out = []
if NUM:
    # 最近邻编号指派
    pairs = sorted((((l['x']-cc['x'])**2+(l['y']-cc['y'])**2)**0.5, i, li)
                   for i, cc in enumerate(cams) for li, l in enumerate(labs))
    cam_lab = {}; taken = set()
    for d, i, li in pairs:
        if i in cam_lab or li in taken: continue
        cam_lab[i] = (norm(labs[li]['t']), d); taken.add(li)
    for i, cc in enumerate(cams):
        lab, dist = cam_lab.get(i, ('', 9999))
        rec = rd2rec.get(lab)
        gb = rec['gb'] if rec else ''; ip = rec['ip'] if rec else ''; place = rec['pos'] if rec else (lab or '')
        api = gb2api.get(gb) if gb else None
        on = online(api['status']) if api else None
        state = 'online' if on else ('offline' if on is False else 'unknown')
        tx, ty = to_tx(cc['x'], cc['y'])
        out.append(dict(n=i+1, x=tx, y=ty, rot=round(cc['rot'], 1), dir=round(cc['rot'], 1), state=state, status=state,
                        place=place or (lab or ''), gb=gb, label=lab, ip=ip, type='dome', reserved=(state != 'online'),
                        d="", matchdist=round(dist, 0), draft=False))
else:
    # 位置匹配草稿: 摄像头按空间序(y,x) 配 台账该层行按编号序
    cs = sorted(enumerate(cams), key=lambda t: (t[1]['y'], t[1]['x']))
    fr = sorted(floor_rows, key=lambda r: r['rd'])
    for k, (i, cc) in enumerate(cs):
        rec = fr[k] if k < len(fr) else None
        gb = rec['gb'] if rec else ''; ip = rec['ip'] if rec else ''; place = rec['pos'] if rec else ''
        api = gb2api.get(gb) if gb else None
        on = online(api['status']) if api else None
        state = 'online' if on else ('offline' if on is False else 'unknown')
        tx, ty = to_tx(cc['x'], cc['y'])
        out.append(dict(n=i+1, x=tx, y=ty, rot=round(cc['rot'], 1), dir=round(cc['rot'], 1), state=state, status=state,
                        place=(place + ' (位置待核)') if place else '(草稿待核)', gb=gb, label=rec['rd'] if rec else '',
                        ip=ip, type='dome', reserved=(state != 'online'), d="", matchdist=0, draft=True))

meta = dict(floor=FL, tower='T4', building='2#', count=len(out),
            numbered=NUM, draft=(not NUM),
            note=('有编号桥接' if NUM else '无编号→位置匹配草稿, 身份待人工核对'),
            online=sum(1 for x in out if x['state'] == 'online'), offline=sum(1 for x in out if x['state'] == 'offline'),
            withgb=sum(1 for x in out if x['gb']), full=sum(1 for x in out if x['gb'] and gb2api.get(x['gb'])),
            align=dict(tx=round(TX, 1), ty=round(TY, 1)), frame=dict(X0=X0, Y1=Y1, W=W, H=H))
json.dump(dict(meta=meta, cameras=out), open(f"{B}\\zip\\T4_{FL}_cam_symbols.json", 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(f"[{FL}] 摄像头{len(out)} 桥国标{meta['withgb']} 在线{meta['online']} 离线{meta['offline']} {'(草稿)' if not NUM else ''}")
no = [x['label'] for x in out if not x['gb']]
if no: print('  没桥到国标:', no)
if NUM: print('  最大编号匹配距:', max(x['matchdist'] for x in out), 'mm')
