# -*- coding: utf-8 -*-
"""云线批注审计 T3(9号楼食堂) — 第2步: 深入分析
A) 松弛云线补扫(开放多段线/SPLINE 也算, 抓漏);
B) $equip$ 未知块解剖(块内实体+块内文字);
C) 楼层分带(按 meta 帧) + 世界→局部换算自校验(labeled 相机 vs 同名编号文字);
D) 每朵云: 云内/云旁相机符号+编号文字+批注文字;
E) 全楼型号比对: DXF 块名型号 vs viewer json type。
只读诊断。
"""
import sys, io, json, math, re
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
from ezdxf.math import Matrix44
from collections import Counter, defaultdict

DXF = r'C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T3.dxf'
ZIP = r'C:\监控管理max-shell\building_model\zip'
RAW = r'C:\监控管理max-shell\building_model\_cloudcheck_T3_raw.json'
OUT = r'C:\监控管理max-shell\building_model\_cloudcheck_T3_analysis.json'

raw = json.load(open(RAW, encoding='utf-8'))

print('读 DXF ...', flush=True)
doc = ezdxf.readfile(DXF)
msp = doc.modelspace()

SENT = 1e18
def ok(x, y): return abs(x) < SENT and abs(y) < SENT

# ---------- A. 松弛云线补扫 ----------
loose = []
def poly_pts(e):
    if e.dxftype() == 'LWPOLYLINE':
        pts = list(e.get_points('xyb'))
        return bool(e.closed), [(p[0], p[1]) for p in pts], [p[2] for p in pts]
    vs = list(e.vertices)
    return bool(e.is_closed), [(v.dxf.location.x, v.dxf.location.y) for v in vs], [v.dxf.bulge for v in vs]

def walk2(layout, m, depth=0, inblk=''):
    if depth > 8: return
    for e in layout:
        t = e.dxftype()
        if t == 'INSERT':
            try: em = e.matrix44()
            except Exception: continue
            blk = doc.blocks.get(e.dxf.name)
            if blk is not None: walk2(blk, m @ em, depth + 1, e.dxf.name)
        elif t in ('LWPOLYLINE', 'POLYLINE'):
            try: closed, xy, bulges = poly_pts(e)
            except Exception: continue
            if len(xy) < 6: continue
            nb = sum(1 for b in bulges if abs(b) > 0.05)
            if nb < 0.6 * len(xy): continue
            w = []
            bad = False
            for x, y in xy:
                v = m.transform((x, y, 0))
                if not ok(v.x, v.y): bad = True; break
                w.append((v.x, v.y))
            if bad: continue
            xs = [p[0] for p in w]; ys = [p[1] for p in w]
            dx, dy = max(xs)-min(xs), max(ys)-min(ys)
            if dx < 400 or dy < 400: continue   # 过滤小符号弧线
            loose.append({'layer': e.dxf.layer, 'closed': closed, 'nseg': len(xy), 'nbulge': nb,
                          'blk': inblk, 'bbox': [min(xs), min(ys), max(xs), max(ys)],
                          'pts': w})
        elif t == 'SPLINE':
            try:
                cps = [(p[0], p[1]) for p in e.control_points]
            except Exception: continue
            if len(cps) < 8: continue
            w = []
            bad = False
            for x, y in cps:
                v = m.transform((x, y, 0))
                if not ok(v.x, v.y): bad = True; break
                w.append((v.x, v.y))
            if bad: continue
            xs = [p[0] for p in w]; ys = [p[1] for p in w]
            dx, dy = max(xs)-min(xs), max(ys)-min(ys)
            if dx < 400 or dy < 400: continue
            loose.append({'layer': e.dxf.layer, 'closed': bool(e.closed), 'nseg': len(cps),
                          'nbulge': -1, 'blk': inblk, 'spline': True,
                          'bbox': [min(xs), min(ys), max(xs), max(ys)], 'pts': w})

walk2(msp, Matrix44())
print('\n== A. 松弛补扫(含开放/SPLINE, 尺寸>400mm): %d 条 ==' % len(loose))
for c in loose:
    bb = c['bbox']
    print('  [%s]%s closed=%s seg=%d bulge=%s blk=%s bbox=(%.0f,%.0f)-(%.0f,%.0f) %.0fx%.0f' % (
        c['layer'], ' SPLINE' if c.get('spline') else '', c['closed'], c['nseg'], c['nbulge'],
        c['blk'] or '-', bb[0], bb[1], bb[2], bb[3], bb[2]-bb[0], bb[3]-bb[1]))

# ---------- B. $equip$ 块解剖 ----------
print('\n== B. 相机块解剖 ==')
for bn in ['$equip$00002965', '$equip$00002731', '预留摄像头', '快速球型摄像机', '半球摄像机', '防油烟摄像机', '人脸识别球形摄像机', '电梯摄像机']:
    blk = doc.blocks.get(bn)
    if blk is None:
        print('  块 %s 不存在' % bn); continue
    tc = Counter()
    inner_txt = []
    inner_blk = []
    for e in blk:
        tc[e.dxftype()] += 1
        if e.dxftype() in ('TEXT', 'MTEXT'):
            s = e.dxf.text if e.dxftype() == 'TEXT' else e.text
            inner_txt.append(s.strip()[:40])
        if e.dxftype() == 'INSERT':
            inner_blk.append(e.dxf.name)
        if e.dxftype() == 'ATTDEF':
            try: inner_txt.append('ATTDEF:' + e.dxf.text.strip()[:40])
            except Exception: pass
    print('  块 %-22s 实体=%s 内文字=%s 内嵌块=%s' % (bn, dict(tc), inner_txt[:5], Counter(inner_blk).most_common(3)))

# ---------- C. 楼层分带 + 自校验 ----------
FLOORS = ['T3_1F', 'T3_2F', 'T3_3F', 'T3_WM']
meta = {}; cams = {}
for fl in FLOORS:
    meta[fl] = json.load(open(ZIP + '\\%s_meta.json' % fl, encoding='utf-8'))
    cams[fl] = json.load(open(ZIP + '\\%s_cam_symbols.json' % fl, encoding='utf-8'))['cameras']

def which_floor(x, y):
    hits = []
    for fl in FLOORS:
        m = meta[fl]
        if m['X0'] <= x <= m['X1'] and m['Y0'] <= y <= m['Y1']:
            hits.append(fl)
    return hits

def to_local(fl, x, y):
    m = meta[fl]
    return x - m['X0'], m['Y1'] - y

def to_world(fl, tx, ty):
    m = meta[fl]
    return tx + m['X0'], m['Y1'] - ty

# 帧重叠检查
print('\n== C. 楼层帧(世界坐标) ==')
for fl in FLOORS:
    m = meta[fl]
    print('  %s x[%.0f..%.0f] y[%.0f..%.0f]' % (fl, m['X0'], m['X1'], m['Y0'], m['Y1']))

# 编号文字(仅01监控点编号层)
num_texts = [t for t in raw['num_texts'] if t['layer'] == '01监控点编号']
pat = re.compile(r'^(1F|2F|3F|屋面)[--]')
PFX = {'T3_1F': '1F', 'T3_2F': '2F', 'T3_3F': '3F', 'T3_WM': '屋面'}

print('\n== 换算自校验(labeled相机 局部坐标 vs 同名编号文字世界坐标换算) ==')
selfcheck = {}
for fl in FLOORS:
    pf = PFX[fl]
    nt = {}
    for t in num_texts:
        if t['s'].startswith(pf + '-'):
            nt.setdefault(t['s'], []).append((t['x'], t['y']))
    ds = []
    for c in cams[fl]:
        lab = c.get('label') or ''
        if not lab or lab not in nt: continue
        wx, wy = to_world(fl, c['x'], c['y'])
        d = min(math.dist((wx, wy), p) for p in nt[lab])
        ds.append(d)
    ds.sort()
    if ds:
        selfcheck[fl] = {'n': len(ds), 'median': ds[len(ds)//2], 'max': ds[-1]}
        print('  %s: 可比对 %d 台, 相机(换算世界)到同名编号文字 中位=%.0fmm 最大=%.0fmm  %s' % (
            fl, len(ds), ds[len(ds)//2], ds[-1], 'PASS(<2000)' if ds[len(ds)//2] < 2000 else 'FAIL'))
    else:
        selfcheck[fl] = {'n': 0}
        print('  %s: 无 labeled 相机可比对(3F全灰属预期)' % fl)

# ---------- D. 云线内容物 ----------
# 用严格云(raw) + 松弛补扫里 raw 没有的
def bbkey(c): return tuple(round(v) for v in c['bbox'])
strict_keys = {bbkey(c) for c in raw['clouds']}
all_clouds = [dict(c, strict=True) for c in raw['clouds']]
for c in loose:
    if bbkey(c) not in strict_keys:
        all_clouds.append(dict(c, strict=False))

# 过滤: 块内小云(DHWZA1 尺寸150mm)不算修订云
clouds = [c for c in all_clouds if (c['bbox'][2]-c['bbox'][0]) > 400 and (c['bbox'][3]-c['bbox'][1]) > 400]
print('\n== D. 云线内容物(%d朵, 已滤<400mm块内小圈) ==' % len(clouds))

cam_ins = raw['cam_inserts']
ann_keys = ['新增', '现场实际', '实际是', '实际为', '变更', '取消', '移位', '改为', '注:', '注：', '预留']
kw_hits = raw['keyword_hits']

def near_bbox(bb, x, y, pad):
    return bb[0]-pad <= x <= bb[2]+pad and bb[1]-pad <= y <= bb[3]+pad

cloud_report = []
for i, c in enumerate(clouds):
    bb = c['bbox']
    fls = which_floor((bb[0]+bb[2])/2, (bb[1]+bb[3])/2)
    ins_in = [ci for ci in cam_ins if near_bbox(bb, ci['x'], ci['y'], 300)]
    nums_in = [t for t in num_texts if near_bbox(bb, t['x'], t['y'], 2000)]
    anns = [t for t in kw_hits if near_bbox(bb, t['x'], t['y'], 4000)
            and any(k in t['s'] for k in ('新增', '实际', '取消', '变更', '移位', '改为'))]
    cloud_report.append({'i': i, 'layer': c['layer'], 'bbox': bb, 'floors': fls,
                         'strict': c.get('strict', False),
                         'cams_in': ins_in, 'nums_near': nums_in, 'anns_near': anns})
    print('\n  云#%d [%s] bbox=(%.0f,%.0f)-(%.0f,%.0f) %.0fx%.0f 帧=%s %s' % (
        i, c['layer'], bb[0], bb[1], bb[2], bb[3], bb[2]-bb[0], bb[3]-bb[1], fls,
        '' if c.get('strict') else '(松弛补扫)'))
    for ci in ins_in:
        print('    内含相机块: %s @(%.0f,%.0f) rot=%.0f' % (ci['blk'], ci['x'], ci['y'], ci['rot']))
    for t in nums_in:
        print('    旁编号文字(±2000): %s @(%.0f,%.0f)' % (t['s'], t['x'], t['y']))
    for t in anns:
        print('    旁批注(±4000): %s @(%.0f,%.0f)' % (t['s'], t['x'], t['y']))

# ---------- E. 全楼型号比对 ----------
# DXF 相机符号 -> 楼层 -> 局部坐标 -> 匹配 viewer 最近相机
print('\n\n== E. 全楼型号比对 ==')
BLK2TYPE = {
    '半球摄像机': 'dome',
    '防油烟摄像机': 'anti-smoke',
    '人脸识别球形摄像机': 'face',
    '电梯摄像机': 'elevator',
    '快速球型摄像机': 'speed-dome',
    '预留摄像头': 'reserved',
    '$equip$00002965': '?2965',
    '$equip$00002731': '?2731',
}
match_rows = []
for fl in FLOORS:
    m = meta[fl]
    dxf_in_frame = []
    for ci in cam_ins:
        if m['X0'] <= ci['x'] <= m['X1'] and m['Y0'] <= ci['y'] <= m['Y1']:
            dxf_in_frame.append(ci)
    # viewer 相机世界坐标
    vc = []
    for c in cams[fl]:
        wx, wy = to_world(fl, c['x'], c['y'])
        vc.append((wx, wy, c))
    # 贪心一对一(距离升序)
    pairs = []
    for di, ci in enumerate(dxf_in_frame):
        for vi, (wx, wy, c) in enumerate(vc):
            d = math.dist((ci['x'], ci['y']), (wx, wy))
            if d < 3000:
                pairs.append((d, di, vi))
    pairs.sort()
    usedD, usedV = set(), set()
    assign = {}
    for d, di, vi in pairs:
        if di in usedD or vi in usedV: continue
        usedD.add(di); usedV.add(vi); assign[vi] = (di, d)
    print('\n  -- %s: DXF帧内符号=%d, viewer=%d, 匹配=%d --' % (
        fl, len(dxf_in_frame), len(cams[fl]), len(assign)))
    unmatched_dxf = [dxf_in_frame[i] for i in range(len(dxf_in_frame)) if i not in usedD]
    unmatched_v = [vc[i][2] for i in range(len(vc)) if i not in usedV]
    for vi, (di, d) in sorted(assign.items()):
        c = vc[vi][2]; ci = dxf_in_frame[di]
        bt = BLK2TYPE.get(ci['blk'], ci['blk'])
        vt = c.get('type')
        mismatch = (bt != vt) and not (bt == 'reserved')
        row = {'floor': fl, 'n': c['n'], 'label': c.get('label', ''), 'gb': c.get('gb', ''),
               'x': c['x'], 'y': c['y'], 'blk': ci['blk'], 'blk_type': bt, 'viewer_type': vt,
               'dist': round(d), 'match': not mismatch}
        match_rows.append(row)
        if mismatch:
            print('    型号不符: n=%-3s %-12s viewer=%-11s 图纸块=%s(%s) d=%.0fmm @(%.1f,%.1f)' % (
                c['n'], c.get('label') or '(无label)', vt, ci['blk'], bt, d, c['x'], c['y']))
    for ci in unmatched_dxf:
        fls2 = which_floor(ci['x'], ci['y'])
        # 局部坐标
        tx, ty = to_local(fl, ci['x'], ci['y'])
        nn = sorted(num_texts, key=lambda t: math.dist((t['x'], t['y']), (ci['x'], ci['y'])))[:1]
        nns = '%s@%.0fmm' % (nn[0]['s'], math.dist((nn[0]['x'], nn[0]['y']), (ci['x'], ci['y']))) if nn else '-'
        print('    DXF有viewer无: %s @世界(%.0f,%.0f) 局部(%.0f,%.0f) 最近编号=%s' % (
            ci['blk'], ci['x'], ci['y'], tx, ty, nns))
        match_rows.append({'floor': fl, 'n': None, 'label': '', 'gb': '',
                           'x': round(tx, 1), 'y': round(ty, 1), 'blk': ci['blk'],
                           'blk_type': BLK2TYPE.get(ci['blk'], ci['blk']),
                           'viewer_type': None, 'dist': None, 'match': False,
                           'note': 'DXF有符号但viewer无点位', 'nearest_num': nns})
    for c in unmatched_v:
        print('    viewer有DXF无(可能剔除图例后错位/或符号不在01监控层): n=%s label=%s type=%s @(%.1f,%.1f)' % (
            c['n'], c.get('label') or '(无)', c.get('type'), c['x'], c['y']))
        match_rows.append({'floor': fl, 'n': c['n'], 'label': c.get('label', ''), 'gb': c.get('gb', ''),
                           'x': c['x'], 'y': c['y'], 'blk': None, 'blk_type': None,
                           'viewer_type': c.get('type'), 'dist': None, 'match': False,
                           'note': 'viewer有点位但DXF帧内无匹配符号'})

json.dump({'loose_clouds': loose, 'cloud_report': cloud_report,
           'selfcheck': selfcheck, 'match_rows': match_rows},
          open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, default=str)
print('\nanalysis 已写', OUT)
