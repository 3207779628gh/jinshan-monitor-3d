# -*- coding: utf-8 -*-
"""
Build T1-P1 (监控楼栋 5#) cam symbol JSON, 1F..5F.
Bridge: P1 安防模型坐标摄像头(无编号) -> 5# 台账(弱电编号/国标码/IP/位置) by
floor + spatial-order vs ledger-serial-order. state from platform ResStatus.
Output format strictly mirrors zip/T1_4F_cam_symbols.json.
"""
import json, re, sys, openpyxl
from collections import Counter

sys.stdout.reconfigure(encoding='utf-8')

BASE = r'C:\监控管理max-shell\building_model'
RAW = BASE + r'\p1_raw.json'
PLAT = BASE + r'\_全园区相机.json'
XLSX = r'C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx'
OUTDIR = BASE + r'\zip'

# ---- fixed frames per floor (model -> tx) ----
X0 = 708000.0
W = 120000.0
FRAMES = {
    '1F': dict(Y0=75703.0,  H=129267.0, band=(77703, 202970)),
    '2F': dict(Y0=-103118.0, H=91892.0, band=(-101118, -13226)),
    '3F': dict(Y0=-240714.0, H=43284.0, band=(-238714, -199430)),
    '4F': dict(Y0=-433430.0, H=43486.0, band=(-431430, -391944)),
    '5F': dict(Y0=-500623.0, H=43479.0, band=(-498623, -459144)),
}
TOWER_SPLIT = 768000.0   # X < split = left tower, >= split = right tower
ROW_BUCKET = 4000.0      # model units; group cams into rows for reading order

TYPE_MAP = {
    '半球形摄像机': 'dome',
    '快速球型摄像机': 'ptz',
    '彩色摄像机': 'fixed',
    '': 'dome',
}

# ---------- load inputs ----------
raw = json.load(open(RAW, encoding='utf-8'))
cams_all = raw['cams']

plat = json.load(open(PLAT, encoding='utf-8'))
gb2status = {str(c['ResCode']): c['ResStatus'] for c in plat}
gb2name = {str(c['ResCode']): c.get('ResName', '') for c in plat}

wb = openpyxl.load_workbook(XLSX, read_only=True, data_only=True)
ws = wb['5#']
ledger = []
for r in ws.iter_rows(min_row=3, values_only=True):
    place, sn, ip, mask, gw, gb, asset, weak, mac = r[:9]
    if place is None and weak is None and gb is None:
        continue
    ledger.append(dict(
        place=str(place).strip() if place else '',
        ip=str(ip).strip() if ip else '',
        gb=str(gb).strip() if gb else '',
        weak=str(weak).strip() if weak else '',
    ))


def floor_of_weak(w):
    m = re.match(r'^(\d+)F', w)
    return (m.group(1) + 'F') if m else None


def weak_sort_key(w):
    """Sort ledger rows: tower marker then numeric serial.
    1F-1JK7 -> tower '1', serial 7 ; 3FA-JK12 -> tower 'A', serial 12."""
    m = re.match(r'^\d+F([A-Z0-9]?)-?(\d?)JK(\d+)', w)
    if not m:
        return ('Z', 9999)
    tower_letter = m.group(1)   # A for upper floors
    tower_digit = m.group(2)    # 1/2/3 for 1F/2F
    tower = tower_letter or tower_digit or '0'
    serial = int(m.group(3))
    return (tower, serial)


def tx(fl, x, y):
    f = FRAMES[fl]
    return (x - X0, (f['Y0'] + f['H']) - y)


def state_from(gb):
    """1=online, 2=offline/未装(reserved)."""
    st = gb2status.get(gb)
    if st == 1:
        return 'online', 'dome', False
    if st == 2:
        # platform marks 2 = offline / not installed -> treat as reserved/offline
        return 'reserved', 'reserved', True
    return 'offline', 'dome', False


report = {}
for fl, f in FRAMES.items():
    lo, hi = f['band']
    sub = [c for c in cams_all if lo <= c['y'] <= hi]

    # spatial order: tower (left first), then row top->bottom, then col left->right
    def spatial_key(c):
        tower = 0 if c['x'] < TOWER_SPLIT else 1
        row = -round(c['y'] / ROW_BUCKET)     # higher Y (top) first
        return (tower, row, c['x'])
    sub_sorted = sorted(sub, key=spatial_key)

    # ledger rows for this floor, in serial order
    lrows = [x for x in ledger if floor_of_weak(x['weak']) == fl]
    lrows.sort(key=lambda x: weak_sort_key(x['weak']))

    n_cam = len(sub_sorted)
    n_led = len(lrows)
    paired = min(n_cam, n_led)

    cameras = []
    online_cnt = 0
    for i, c in enumerate(sub_sorted):
        txx, txy = tx(fl, c['x'], c['y'])
        cam = dict(n=i + 1,
                   x=round(txx, 1), y=round(txy, 1),
                   rot=0.0, dir=0.0)
        if i < n_led:
            L = lrows[i]
            gb = L['gb']
            state, typ, reserved = state_from(gb)
            if state == 'online':
                online_cnt += 1
            cam.update(state=state, status=state,
                       place=L['place'], gb=gb,
                       label=L['weak'], ip=L['ip'],
                       type=typ, reserved=reserved, d="")
        else:
            # surplus camera with no ledger row -> unknown
            cam.update(state='unknown', status='unknown', place='', gb='',
                       label='', ip='', type=TYPE_MAP.get(c.get('type', ''), 'dome'),
                       reserved=False, d="")
        cameras.append(cam)

    offline_cnt = sum(1 for c in cameras if c['state'] == 'offline')
    reserved_cnt = sum(1 for c in cameras if c['state'] == 'reserved')
    full_cnt = sum(1 for c in cameras if c['gb'])

    meta = dict(floor=fl, tower='T1-P1', building='5#', count=n_cam,
                full=full_cnt, online=online_cnt, offline=offline_cnt,
                reserved=reserved_cnt, ledger_rows=n_led, paired=paired,
                bridge='approximate (no point numbers; floor+spatial-order vs ledger-serial-order)')

    out = dict(meta=meta, cameras=cameras)
    outpath = OUTDIR + rf'\T1-P1_{fl}_cam_symbols.json'
    json.dump(out, open(outpath, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    report[fl] = dict(cam=n_cam, led=n_led, paired=paired, online=online_cnt,
                      offline=offline_cnt, reserved=reserved_cnt, path=outpath)

print('=== T1-P1 5# cam symbols built ===')
for fl, r in report.items():
    diff = r['cam'] - r['led']
    print(f"{fl}: cams={r['cam']:3d}  ledger={r['led']:3d}  paired={r['paired']:3d}  "
          f"diff={diff:+d}  online={r['online']:3d}  offline={r['offline']:2d}  "
          f"reserved={r['reserved']:2d}")
    print(f"     -> {r['path']}")
