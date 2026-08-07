# -*- coding: utf-8 -*-
"""P1 从零重建 · 相机桥接: 相机(01监控命名块) --最近--> 编号(01信息点编号) --精确匹配-->
台账5#(弱电编号col8) 取 国标/IP/位置标签 --> _全园区相机.json 按国标查在线状态.
世界->帧内局部坐标. 出 zip\T1-P1_{FL}_cam_symbols.json(viewer格式). 全程精确键, 非空间近似."""
import sys, io, json, math
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
import openpyxl
BASE = r"C:\监控管理max-shell\building_model"
XLSX = r"C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx"
frames = json.load(open(BASE + r"\p1build_frames.json", encoding='utf-8'))
cams_raw = json.load(open(BASE + r"\p1build_cams_raw.json", encoding='utf-8'))
nums_raw = json.load(open(BASE + r"\p1build_nums_raw.json", encoding='utf-8'))

# 台账: 弱电编号 -> {place,gb,ip}
wb = openpyxl.load_workbook(XLSX, read_only=True, data_only=True); ws = wb['5#']
num2led = {}
for r in ws.iter_rows(min_row=3, values_only=True):
    if r[7]:
        num2led[str(r[7]).strip()] = {'place': str(r[0] or ''), 'gb': str(r[5] or ''), 'ip': str(r[2] or '')}
# 平台状态: 国标 -> ResStatus
gb2stat = {}
for e in json.load(open(BASE + r"\_全园区相机.json", encoding='utf-8')):
    gb2stat[str(e['ResCode'])] = str(e.get('ResStatus'))

DIST = 4500  # 相机<->最近编号 距离上限(mm)
summary = []
for FL in ['1F', '2F', '3F', '4F', '5F']:
    f = frames[FL]; X0, Y0, W, H = f['X0'], f['Y0'], f['W'], f['H']; Y1 = Y0 + H
    cams = cams_raw.get(FL, []); nums = nums_raw.get(FL, [])
    # 相机<->编号 距离升序 贪心一对一
    pairs = []
    for ci, c in enumerate(cams):
        for ni, nm in enumerate(nums):
            dd = math.hypot(c['x'] - nm['x'], c['y'] - nm['y'])
            if dd <= DIST: pairs.append((dd, ci, ni))
    pairs.sort()
    camnum = {}; usedn = set()
    for dd, ci, ni in pairs:
        if ci in camnum or ni in usedn: continue
        camnum[ci] = ni; usedn.add(ni)
    out = []; on = off = res = unk = 0; dropped = 0
    for ci, c in enumerate(cams):
        num = nums[camnum[ci]]['num'].strip() if ci in camnum else ''
        # 无编号 = 桥不到台账(图例样例符号/杂散), 既放不出视频也不该占点位 -> 丢弃
        if not num:
            dropped += 1; continue
        led = num2led.get(num, {})
        gb = led.get('gb', ''); place = led.get('place', ''); ip = led.get('ip', '')
        typ = c['type']
        if typ == 'reserved':
            state = status = 'reserved'; reserved = True; res += 1; vtype = 'reserved'
        else:
            st = gb2stat.get(gb)
            reserved = False; vtype = typ if typ in ('dome', 'ptz', 'bullet', 'fisheye') else 'dome'
            if st == '1': state = status = 'online'; on += 1
            elif st is not None: state = status = 'offline'; off += 1
            else: state = status = 'unknown'; unk += 1
        out.append({'n': len(out) + 1, 'x': round(c['x'] - X0, 1), 'y': round(Y1 - c['y'], 1),
                    'rot': 0.0, 'dir': 0.0, 'state': state, 'status': status, 'place': place,
                    'gb': gb, 'label': num, 'ip': ip, 'type': vtype, 'reserved': reserved, 'd': ''})
    bridged = sum(1 for o in out if o['gb'])
    meta = {'floor': FL, 'tower': 'T1-P1', 'building': '5#', 'count': len(out), 'full': len(out),
            'online': on, 'offline': off, 'reserved': res, 'unknown': unk, 'bridged_gb': bridged,
            'bridge': 'exact (01信息点编号 <-> 台账弱电编号)'}
    json.dump({'meta': meta, 'cameras': out}, open(BASE + rf"\zip\p1build_{FL}_cam_symbols.json", 'w', encoding='utf-8'), ensure_ascii=False)
    summary.append((FL, len(out), on, off, res, unk, bridged))
    print(f"{FL}: {len(out)}相机  在线{on} 离线{off} 预留{res} 未知{unk}  桥到国标{bridged}  (丢弃无编号图例/杂散{dropped})")
print("\n汇总:", summary)
