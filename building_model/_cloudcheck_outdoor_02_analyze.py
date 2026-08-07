# -*- coding: utf-8 -*-
"""
云线批注审计 · 室外 · 第2步: 坐标自校验 + 云内核查 + 全区型号比对 (只读诊断)
"""
import sys, io, json, re, math, statistics
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

RAW = r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-7\building_model\_cloudcheck_outdoor_raw.json'
CAMS = r'C:\监控管理max-shell\building_model\zip\outdoor_cam_symbols.json'
META = r'C:\监控管理max-shell\building_model\zip\outdoor_meta.json'

raw = json.load(open(RAW, encoding='utf-8'))
D = json.load(open(CAMS, encoding='utf-8'))
meta = json.load(open(META, encoding='utf-8'))
X0, Y1, W, H = meta['X0'], meta['Y1'], meta['W'], meta['H']
YTOP = Y1 + H  # 369342000
cams = D['cameras']

# ---------- 1. 世界→局部 自校验 ----------
# 名义变换: xw = xl + X0 ; yw = YTOP - yl
numtexts = [t for t in raw['texts'] if t['layer'] == '01监控']
bylabel = {}
for t in numtexts:
    key = t['t'].strip()
    bylabel.setdefault(key, []).append(t)

pairs = []
for c in cams:
    lab = c['label']
    if lab in bylabel and len(bylabel[lab]) == 1:
        t = bylabel[lab][0]
        xw = c['x'] + X0; yw = YTOP - c['y']
        dx = t['x'] - xw; dy = t['y'] - yw
        pairs.append((lab, dx, dy, math.hypot(dx, dy)))
print('自校验: 可配对 label %d / %d' % (len(pairs), len(cams)))
dists = sorted(p[3] for p in pairs)
print('  label→同名编号文字 距离: 中位=%.0fmm  P90=%.0fmm  最大=%.0fmm' % (
    statistics.median(dists), dists[int(len(dists)*0.9)], max(dists)))
print('  (viewer 点位取的是相机符号位置, 编号文字在符号旁, 数百~4千mm 属正常)')

# 用相机符号 INSERT 验: viewer 点应与某符号几乎重合
CAM_BLOCKS = {'枪型摄像机', '人脸识别球形摄像机', '快速球型摄像机', '$equip$00002966', '$equip$00002965'}
syms = [s for s in raw['cam_inserts'] if s['blk'] in CAM_BLOCKS]
print('真相机符号数:', len(syms))
sym_res = []
for c in cams:
    xw = c['x'] + X0; yw = YTOP - c['y']
    best = min(syms, key=lambda s: (s['x']-xw)**2 + (s['y']-yw)**2)
    dd = math.hypot(best['x']-xw, best['y']-yw)
    sym_res.append((c, best, dd))
sd = sorted(r[2] for r in sym_res)
print('  viewer点→最近符号 距离: 中位=%.0fmm  P90=%.0fmm  最大=%.0fmm' % (
    statistics.median(sd), sd[int(len(sd)*0.9)], max(sd)))

# ---------- 2. 型号映射 + 全区比对 ----------
BLK2TYPE = {
    '枪型摄像机':        ('bullet', '枪机(图例:枪型摄像机×87)'),
    '人脸识别球形摄像机':  ('face-dome', '球形人脸识别(图例:球形人脸识别摄像机×3? 块实例×4)'),
    '快速球型摄像机':      ('ptz', '快速球机'),
    '$equip$00002966':   ('GF?', '待查块定义($equip$00002966, EQUIP-安防层×5, 疑=全球摄像机)'),
    '$equip$00002965':   ('CY?', '待查块定义($equip$00002965, 01监控层×1, 疑=彩色摄像机)'),
}
# 一对一贪心指派: viewer cam <-> 符号
edges = []
for i, c in enumerate(cams):
    xw = c['x'] + X0; yw = YTOP - c['y']
    for j, s in enumerate(syms):
        dd = math.hypot(s['x']-xw, s['y']-yw)
        if dd < 8000: edges.append((dd, i, j))
edges.sort()
ci_used = set(); sj_used = set(); assign = {}
for dd, i, j in edges:
    if i in ci_used or j in sj_used: continue
    ci_used.add(i); sj_used.add(j); assign[i] = (j, dd)

print()
print('== 逐台: viewer type vs 图纸符号 ==')
mism = []
for i, c in enumerate(cams):
    if i not in assign:
        mism.append(dict(n=c['n'], label=c['label'], issue='8000mm内无符号可配'))
        print('  %s n=%d: 附近无相机符号!' % (c['label'], c['n']))
        continue
    j, dd = assign[i]
    s = syms[j]
    dwg_type, basis = BLK2TYPE[s['blk']]
    ok = (dwg_type == c['type']) or (dwg_type == 'face-dome' and c['type'] == 'face')
    if not ok:
        mism.append(dict(n=c['n'], label=c['label'], viewer_type=c['type'],
                         blk=s['blk'], dwg_type=dwg_type, dist=round(dd), basis=basis,
                         x=c['x'], y=c['y']))
print('type 不一致(或存疑): %d 台' % len(mism))
for m in mism: print('  ', m)

# 没被 viewer 用掉的符号(94 viewer vs 98 符号)
unused = [s for j, s in enumerate(syms) if j not in sj_used]
print()
print('== 未被 viewer 占用的符号 %d 个 ==' % len(unused))
for s in unused:
    # 找它最近的 01监控 编号文字
    best = min(numtexts, key=lambda t: (t['x']-s['x'])**2 + (t['y']-s['y'])**2)
    dd = math.hypot(best['x']-s['x'], best['y']-s['y'])
    print('  %-22s @(%.0f,%.0f) 最近编号=%s (%.0fmm)' % (s['blk'], s['x'], s['y'], best['t'], dd))

# ---------- 3. 云线内容核查 ----------
print()
print('== 云线内容 ==')
for ci, cl in enumerate(raw['clouds']):
    x0, y0, x1, y1 = cl['bbox']
    if cl['layer'] != '01安防监控线': continue  # 真云线
    pad = 2000
    inside_txt = [t for t in raw['texts'] if x0-pad <= t['x'] <= x1+pad and y0-pad <= t['y'] <= y1+pad]
    inside_sym = [s for s in raw['cam_inserts'] if x0-pad <= s['x'] <= x1+pad and y0-pad <= s['y'] <= y1+pad]
    inside_cam = [c for c in cams if x0-pad <= c['x']+X0 <= x1+pad and y0-pad <= YTOP-c['y'] <= y1+pad]
    print('云 #%d layer=%s aci=%s bbox=[%.0f,%.0f - %.0f,%.0f] (%.1fm x %.1fm)' % (
        ci, cl['layer'], cl['aci'], x0, y0, x1, y1, (x1-x0)/1000, (y1-y0)/1000))
    print('  云内文字:', [(t['t'], t['layer']) for t in inside_txt])
    print('  云内符号:', [(s['blk'], s['layer'], s['x'], s['y'], s['rot']) for s in inside_sym])
    print('  云内viewer相机:', [(c['n'], c['label'], c['type']) for c in inside_cam])

# ---------- 4. "新立/新增" 批注 与 周边 ----------
print()
print('== 新立室外监控杆 / 室外新立杆 批注周边(半径10m) ==')
anns = [t for t in raw['texts'] if t['layer'] == '智能化文字批注' and ('新立' in t['t'] or '新增' in t['t'])]
for a in anns:
    near_sym = [(s['blk'], round(math.hypot(s['x']-a['x'], s['y']-a['y']))) for s in syms
                if math.hypot(s['x']-a['x'], s['y']-a['y']) < 10000]
    near_num = [(t['t'], round(math.hypot(t['x']-a['x'], t['y']-a['y']))) for t in numtexts
                if math.hypot(t['x']-a['x'], t['y']-a['y']) < 10000]
    near_cam = [(c['label'], round(math.hypot(c['x']+X0-a['x'], YTOP-c['y']-a['y']))) for c in cams
                if math.hypot(c['x']+X0-a['x'], YTOP-c['y']-a['y']) < 10000]
    print('「%s」@(%.0f,%.0f)' % (a['t'], a['x'], a['y']))
    print('   符号:', near_sym, ' 编号:', near_num, ' viewer:', near_cam)

# ---------- 5. 台账7台未定位 的图上线索 ----------
print()
print('== 台账缺的7台(QX-11..15/58, QJ-04): 图上有无同名文字 ==')
for lab in ['室外-QX-11','室外-QX-12','室外-QX-13','室外-QX-14','室外-QX-15','室外-QX-58','室外-QJ-04']:
    hit = bylabel.get(lab, [])
    print('  %s: %s' % (lab, [(t['x'], t['y']) for t in hit] if hit else '图上无此编号文字'))

json.dump(dict(pairs_median=statistics.median(dists), sym_median=statistics.median(sd),
               mismatches=mism), open(r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-7\building_model\_cloudcheck_outdoor_02_out.json','w',encoding='utf-8'), ensure_ascii=False)
print()
print('done')
