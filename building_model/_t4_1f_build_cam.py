# -*- coding: utf-8 -*-
"""T4 1F 摄像头 -> FLOOR_GEOM (zip\\T4_1F_cam_symbols.json), 坐标=精装底图帧.
   链路: 安防 01监控 INSERT -> 平移配准(wall_shift_T4_1F.json: 精装=安防+(tx,ty)) -> 精装 meta 帧 tx坐标
        -> 编号(01监控点编号)最近邻一对一指派 -> 桥台账2#(施工点位编号->国标/IP) -> 平台json补状态"""
import ezdxf, sys, io, re, json, logging
import openpyxl
logging.disable(logging.WARNING)
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
B = r"C:\监控管理max-shell\building_model"
XLSX = r"C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx"
APIJ = B + r"\_全园区相机.json"
META = json.load(open(B + r'\zip\T4_1F_meta.json', encoding='utf-8'))
X0, Y1, W, H = META['X0'], META['Y1'], META['W'], META['H']
WS = json.load(open(B + r'\wall_shift_T4_1F.json', encoding='utf-8'))   # 精装=安防+(tx,ty)
TX, TY = WS['tx'], WS['ty']
SECU = json.load(open(B + r'\_t4_secu_1f_cams.json', encoding='utf-8'))
cams, labs = SECU['cams'], SECU['labs']

def to_tx(x, y):
    wx, wy = x + TX, y + TY            # 安防 -> 精装世界
    return round(wx - X0, 1), round(Y1 - wy, 1)

def norm(lbl):
    m = re.match(r'^\s*0*(\d+)F[-_]?([A-Za-z]+)[-_]?0*(\d+)', str(lbl).strip().upper())
    if not m:
        return str(lbl).strip().upper()
    return f"{int(m.group(1))}F-{m.group(2)}-{int(m.group(3)):02d}"

# ---- 台账 2# ----
wb = openpyxl.load_workbook(XLSX, data_only=True, read_only=True)
ws = wb['2#']
rows = list(ws.iter_rows(values_only=True))
hdr = [str(c).strip() if c else '' for c in rows[1]]
def ci(*kw):
    for j, h in enumerate(hdr):
        if any(k in h for k in kw):
            return j
    return -1
jPos, jIP, jGB, jRD = ci('位置标签'), ci('IP'), ci('国标'), ci('施工点位', '弱电')
rd2rec = {}
for r in rows[2:]:
    if not r or jRD >= len(r) or not r[jRD]:
        continue
    key = norm(r[jRD])
    rec = dict(gb=str(r[jGB]).strip() if r[jGB] else '',
               ip=str(r[jIP]).strip() if jIP >= 0 and r[jIP] else '',
               pos=str(r[jPos]).strip() if jPos >= 0 and r[jPos] else '')
    rd2rec[key] = rec
    if rec['pos']:
        pk = norm(re.sub(r'^\d+#', '', rec['pos']))
        rd2rec.setdefault(pk, rec)

# ---- 平台状态 ----
gb2api = {}
raw = json.load(open(APIJ, encoding='utf-8'))
arr = raw if isinstance(raw, list) else (raw.get('data') or raw.get('list') or [])
def pick(d, *ks):
    for k in ks:
        for kk in d:
            if kk.lower() == k.lower():
                return d[kk]
    return ''
for d in arr:
    if not isinstance(d, dict):
        continue
    gb = str(pick(d, 'ResCode', 'gbId', 'code', '国标编码') or '').strip()
    if gb:
        gb2api[gb] = dict(name=str(pick(d, 'ResName', 'name') or '').strip(),
                          status=pick(d, 'ResStatus', 'status'))
def online(st):
    return str(st).strip() in ('1', '在线', 'online', 'ONLINE', 'true', 'True')
def room_of(nm):
    m = re.search(r'[（(]\s*(.*?)\s*[)）]', nm)
    return m.group(1) if m else ''

# ---- 编号最近邻一对一指派 ----
pairs = []
for ci_, c in enumerate(cams):
    for li, l in enumerate(labs):
        d = ((l['x'] - c['x']) ** 2 + (l['y'] - c['y']) ** 2) ** 0.5
        pairs.append((d, ci_, li))
pairs.sort()
cam_lab = {}; taken = set()
for d, ci_, li in pairs:
    if ci_ in cam_lab or li in taken:
        continue
    cam_lab[ci_] = (norm(labs[li]['t']), d); taken.add(li)

out = []; full = 0
for i, c in enumerate(cams):
    lab, dist = cam_lab.get(i, ('', 9999))
    rec = rd2rec.get(lab)
    gb = rec['gb'] if rec else ''
    ip = rec['ip'] if rec else ''
    place = rec['pos'] if rec else (lab or '')
    api = gb2api.get(gb) if gb else None
    room = room_of(api['name']) if api else ''
    on = online(api['status']) if api else None
    if api:
        full += 1
    state = 'online' if on else ('offline' if on is False else 'unknown')
    tx, ty = to_tx(c['x'], c['y'])
    out.append(dict(n=i + 1, x=tx, y=ty, rot=round(c['rot'], 1), dir=round(c['rot'], 1),
                    state=state, status=state, place=place or room or (lab or ''),
                    gb=gb, label=lab, ip=ip, type='dome', reserved=(state != 'online'),
                    d="", matchdist=round(dist, 0)))
meta = dict(floor='1F', tower='T4', building='2#', count=len(out), full=full,
            note='底图=精装T4_1F全要素; 摄像头经align_wall配准到精装帧; 桥台账2#(施工点位编号)',
            online=sum(1 for c in out if c['state'] == 'online'),
            offline=sum(1 for c in out if c['state'] == 'offline'),
            withgb=sum(1 for c in out if c['gb']),
            align=dict(tx=round(TX, 1), ty=round(TY, 1), overlap=WS.get('overlap'), overlap0=WS.get('overlap0')),
            frame=dict(X0=X0, Y1=Y1, W=W, H=H))
json.dump(dict(meta=meta, cameras=out),
          open(B + r'\zip\T4_1F_cam_symbols.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(f"摄像头 {len(out)} | 桥国标 {meta['withgb']} | 平台命中 {full} | 在线 {meta['online']} 离线 {meta['offline']}")
print("最大编号匹配距:", max(c['matchdist'] for c in out), "mm")
for c in out:
    print(f"  #{c['n']:2d} {c['label']:10s} tx({c['x']:.0f},{c['y']:.0f}) gb…{c['gb'][-6:] if c['gb'] else '------':>6s} {c['state']:8s} d{c['matchdist']:.0f}")
no = [c['label'] for c in out if not c['gb']]
print(f"\n没桥到国标 {len(no)}:", no)
