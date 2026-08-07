# -*- coding: utf-8 -*-
"""T4 安防平面 DXF 侦察: 图层清单/总bbox/楼层簇分布/点位编号规律/底图墙线/块名统计/中文文本采样.
   单次读取, 全部分析一趟做完. 产出: stdout 报告 + _t4_probe_secu_result.json
   运行: PYTHONIOENCODING=utf-8 python _t4_probe_secu.py
"""
import ezdxf, sys, io, re, json, time
from collections import defaultdict, Counter

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)

SRC = r"C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T4.dxf"
OUT_JSON = r"C:\监控管理max-shell\building_model\_t4_probe_secu_result.json"

t0 = time.time()
print(f"读取 {SRC} ...")
doc = ezdxf.readfile(SRC)
msp = doc.modelspace()
print(f"读取完成 {time.time()-t0:.1f}s, DXF版本 {doc.dxfversion}")

# ---------- 单趟遍历 modelspace ----------
layer_type_cnt = defaultdict(Counter)      # layer -> {dxftype: n}
gxmin = gymin = float('inf'); gxmax = gymax = float('-inf')

cam_pts = []          # 01监控 INSERT: (x, y, blockname)
label_txts = []       # 编号层 TEXT: (x, y, text, layer)
cjk_txts = []         # 含中文 TEXT: (x, y, text, layer)
lin_by_layer = defaultdict(list)   # layer -> [(midx, midy, nseg, x0,x1,y0,y1)] 线类实体
ins_by_layer = defaultdict(list)   # layer -> [(x,y,blockname)] 全部 INSERT(备用)

def upd_bbox(x, y):
    global gxmin, gymin, gxmax, gymax
    if x < gxmin: gxmin = x
    if x > gxmax: gxmax = x
    if y < gymin: gymin = y
    if y > gymax: gymax = y

def is_cjk(s):
    return any('一' <= ch <= '鿿' for ch in s)

n_ent = 0
for e in msp:
    n_ent += 1
    lay = e.dxf.layer
    et = e.dxftype()
    layer_type_cnt[lay][et] += 1
    try:
        if et == 'LINE':
            s = e.dxf.start; en = e.dxf.end
            upd_bbox(s.x, s.y); upd_bbox(en.x, en.y)
            lin_by_layer[lay].append(((s.x+en.x)/2, (s.y+en.y)/2, 1,
                                      min(s.x,en.x), max(s.x,en.x), min(s.y,en.y), max(s.y,en.y)))
        elif et == 'LWPOLYLINE':
            pts = [(p[0], p[1]) for p in e.get_points()]
            if pts:
                xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
                x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
                upd_bbox(x0, y0); upd_bbox(x1, y1)
                nseg = len(pts) - 1 + (1 if e.closed else 0)
                lin_by_layer[lay].append(((x0+x1)/2, (y0+y1)/2, max(nseg,1), x0, x1, y0, y1))
        elif et == 'POLYLINE':
            pts = [(v.dxf.location.x, v.dxf.location.y) for v in e.vertices]
            if pts:
                xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
                x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
                upd_bbox(x0, y0); upd_bbox(x1, y1)
                lin_by_layer[lay].append(((x0+x1)/2, (y0+y1)/2, max(len(pts)-1,1), x0, x1, y0, y1))
        elif et in ('CIRCLE', 'ARC'):
            c = e.dxf.center; upd_bbox(c.x, c.y)
            lin_by_layer[lay].append((c.x, c.y, 1, c.x, c.x, c.y, c.y))
        elif et == 'INSERT':
            p = e.dxf.insert
            upd_bbox(p.x, p.y)
            ins_by_layer[lay].append((p.x, p.y, e.dxf.name))
            if lay == '01监控':
                cam_pts.append((p.x, p.y, e.dxf.name))
        elif et in ('TEXT', 'MTEXT'):
            p = e.dxf.insert
            if et == 'TEXT':
                txt = (e.dxf.text or '').strip()
            else:
                try: txt = (e.plain_text() or '').strip()
                except Exception: txt = (e.text or '').strip()
            if txt:
                upd_bbox(p.x, p.y)
                if '编号' in lay or lay == '01监控点编号':
                    label_txts.append((p.x, p.y, txt, lay))
                if is_cjk(txt):
                    cjk_txts.append((p.x, p.y, txt, lay))
    except Exception:
        pass

print(f"modelspace 实体总数 {n_ent}, 遍历完成 {time.time()-t0:.1f}s")

# ---------- 1. 图层清单 ----------
print("\n" + "="*70)
print("1. 图层清单 (modelspace 实体数, 按数量降序; 括号内为类型细分)")
print("="*70)
table_layers = {l.dxf.name for l in doc.layers}
all_layers = table_layers | set(layer_type_cnt.keys())
rows = []
for lay in all_layers:
    tot = sum(layer_type_cnt[lay].values()) if lay in layer_type_cnt else 0
    rows.append((tot, lay))
rows.sort(reverse=True)
for tot, lay in rows:
    if tot == 0:
        continue
    detail = ', '.join(f"{k}:{v}" for k, v in layer_type_cnt[lay].most_common(5))
    print(f"  {lay:<40} {tot:>7}  ({detail})")
zero = sorted(lay for tot, lay in rows if tot == 0)
print(f"  [表中有但 msp 无实体的层 {len(zero)} 个]: {zero[:20]}{'...' if len(zero)>20 else ''}")

# ---------- 2. 总 bbox ----------
print("\n" + "="*70)
print("2. 模型空间总范围")
print("="*70)
print(f"  实测 bbox: X [{gxmin:.0f}, {gxmax:.0f}] 宽 {gxmax-gxmin:.0f}")
print(f"             Y [{gymin:.0f}, {gymax:.0f}] 高 {gymax-gymin:.0f}")
try:
    print(f"  header $EXTMIN={doc.header.get('$EXTMIN')}, $EXTMAX={doc.header.get('$EXTMAX')}")
except Exception:
    pass

# ---------- 3. 01监控 INSERT 分布直方图 + 聚簇 ----------
print("\n" + "="*70)
print(f"3. 01监控 层 INSERT 分布 (总数 {len(cam_pts)})")
print("="*70)
BIN = 5000
yh = Counter(int(p[1] // BIN) for p in cam_pts)
xh = Counter(int(p[0] // BIN) for p in cam_pts)
print("  -- Y 直方图 (bin 5000mm, 只列非零) --")
for b in sorted(yh):
    print(f"    Y[{b*BIN:>9.0f},{(b+1)*BIN:>9.0f}): {yh[b]:>4} {'#'*min(yh[b],60)}")
print("  -- X 直方图 (bin 5000mm, 只列非零) --")
for b in sorted(xh):
    print(f"    X[{b*BIN:>9.0f},{(b+1)*BIN:>9.0f}): {xh[b]:>4} {'#'*min(xh[b],60)}")

def cluster_1d(vals, gap):
    vals = sorted(vals)
    if not vals: return []
    out = []; start = prev = vals[0]
    for v in vals[1:]:
        if v - prev > gap:
            out.append((start, prev)); start = v
        prev = v
    out.append((start, prev))
    return out

# 先按 Y 分带(gap 15000), 带内再按 X 分簇(gap 30000)
Y_GAP, X_GAP = 15000, 30000
clusters = []
for y0, y1 in cluster_1d([p[1] for p in cam_pts], Y_GAP):
    band = [p for p in cam_pts if y0 <= p[1] <= y1]
    for x0, x1 in cluster_1d([p[0] for p in band], X_GAP):
        sub = [p for p in band if x0 <= p[0] <= x1]
        clusters.append({
            'bbox': (min(p[0] for p in sub), max(p[0] for p in sub),
                     min(p[1] for p in sub), max(p[1] for p in sub)),
            'n_cam': len(sub),
            'blocks': Counter(p[2] for p in sub),
        })
clusters.sort(key=lambda c: (-c['bbox'][2], c['bbox'][0]))  # Y 降序, X 升序
for i, c in enumerate(clusters):
    x0, x1, y0, y1 = c['bbox']
    c['id'] = f"C{i+1}"
    print(f"  簇 {c['id']}: X[{x0:.0f},{x1:.0f}] Y[{y0:.0f},{y1:.0f}]  摄像头 {c['n_cam']} 台")

def assign_cluster(x, y, margin=12000, cap=60000):
    best = None; bestd = None
    for c in clusters:
        x0, x1, y0, y1 = c['bbox']
        if x0-margin <= x <= x1+margin and y0-margin <= y <= y1+margin:
            return c['id']
        cx, cy = (x0+x1)/2, (y0+y1)/2
        d = ((x-cx)**2 + (y-cy)**2) ** 0.5
        if bestd is None or d < bestd:
            bestd = d; best = c['id']
    return best if (bestd is not None and bestd < cap) else None

# ---------- 4. 点位编号规律 ----------
print("\n" + "="*70)
print(f"4. 编号层 TEXT (共 {len(label_txts)} 条, 层: {Counter(t[3] for t in label_txts)})")
print("="*70)
by_cluster = defaultdict(list)
n_unassigned = 0
for x, y, txt, lay in label_txts:
    cid = assign_cluster(x, y)
    if cid is None:
        n_unassigned += 1; cid = '未落簇'
    by_cluster[cid].append(txt)

def prefix_of(t):
    p = re.sub(r'\d+$', '', t).rstrip('-_ ')
    return p if p else t

prefix_by_cluster = {}
for cid in sorted(by_cluster, key=lambda c: (c == '未落簇', c)):
    txts = by_cluster[cid]
    pc = Counter(prefix_of(t) for t in txts)
    prefix_by_cluster[cid] = dict(pc)
    print(f"  {cid} ({len(txts)}条): 前缀 {dict(pc.most_common(8))}")
    print(f"      样例: {txts[:10]}")
if n_unassigned:
    print(f"  [未落入任何簇的编号 {n_unassigned} 条]")

# ---------- 5. 底图/墙线类图层 ----------
print("\n" + "="*70)
print("5. 底图/墙线类图层 (名字含 base/底图/墙/WALL/CURTAIN/幕墙/轴/AXIS/柱/COLUMN/窗/DOTE/DIM)")
print("="*70)
pat = re.compile(r'(?i)(base|底图|墙|wall|curtain|幕墙|轴|axis|柱|column|窗|window|door|门(?!禁)|dote)')
base_layers = [lay for lay in layer_type_cnt if pat.search(lay)]
base_stats = {}
for lay in sorted(base_layers, key=lambda l: -sum(layer_type_cnt[l].values())):
    tot = sum(layer_type_cnt[lay].values())
    segs = lin_by_layer.get(lay, [])
    nseg_tot = sum(s[2] for s in segs)
    percl = defaultdict(lambda: [0, 0, [float('inf'), float('-inf'), float('inf'), float('-inf')]])
    for mx, my, nseg, x0, x1, y0, y1 in segs:
        cid = assign_cluster(mx, my) or '未落簇'
        rec = percl[cid]; rec[0] += 1; rec[1] += nseg
        bb = rec[2]
        bb[0] = min(bb[0], x0); bb[1] = max(bb[1], x1); bb[2] = min(bb[2], y0); bb[3] = max(bb[3], y1)
    print(f"  层 '{lay}': 实体 {tot}, 线类实体 {len(segs)}, 总段数 {nseg_tot}")
    base_stats[lay] = {}
    for cid in sorted(percl, key=lambda c: (c == '未落簇', c)):
        n_e, n_s, bb = percl[cid]
        print(f"      {cid}: 实体{n_e} 段数{n_s} bbox X[{bb[0]:.0f},{bb[1]:.0f}] Y[{bb[2]:.0f},{bb[3]:.0f}]")
        base_stats[lay][cid] = {'entities': n_e, 'segments': n_s, 'bbox': [round(v) for v in bb]}

# ---------- 6. 块名统计 ----------
print("\n" + "="*70)
print("6. 01监控 层 INSERT 块名 top10 (全局 + 每簇)")
print("="*70)
blk_all = Counter(p[2] for p in cam_pts)
for name, n in blk_all.most_common(10):
    print(f"  {name:<30} {n}")
for c in clusters:
    print(f"  {c['id']}: {dict(c['blocks'].most_common(6))}")

# ---------- 7. 中文 TEXT 采样 ----------
print("\n" + "="*70)
print(f"7. 中文 TEXT (共 {len(cjk_txts)} 条) 采样")
print("="*70)
KEY = ['展厅', '健身', '客房', '洗衣', '马道', '大堂', '餐厅', '厨房', '游泳', '会议',
       '酒店', '屋面', '夹层', '机房', '电梯', '前厅', '宴会', '走道', '走廊', '库']
seen = set(); samples = []
for x, y, txt, lay in cjk_txts:
    if any(k in txt for k in KEY) and txt not in seen:
        seen.add(txt); samples.append((x, y, txt, lay))
for x, y, txt, lay in cjk_txts:
    if len(samples) >= 40: break
    if txt not in seen and len(txt) >= 2:
        seen.add(txt); samples.append((x, y, txt, lay))
for x, y, txt, lay in samples[:40]:
    cid = assign_cluster(x, y) or '未落簇'
    print(f"  [{cid}] ({x:.0f},{y:.0f}) 层'{lay}': {txt[:40]}")
# 中文文本按层统计
print("  -- 中文文本按层统计 top10 --")
for lay, n in Counter(t[3] for t in cjk_txts).most_common(10):
    print(f"    {lay}: {n}")

# ---------- 8. msp 全部 INSERT 块名统计 ----------
print("\n" + "="*70)
print("8. msp 全部 INSERT 块名统计 (全部图层)")
print("="*70)
all_ins = [(x, y, bn, lay) for lay, lst in ins_by_layer.items() for (x, y, bn) in lst]
blk_cnt_all = Counter(bn for _, _, bn, _ in all_ins)
for bn, n in blk_cnt_all.most_common(25):
    lays = Counter(l for _, _, b, l in all_ins if b == bn)
    print(f"  {bn:<34} {n:>4}  层:{dict(lays.most_common(2))}")
# arch/plan/底图 类块的插入点
print("  -- arch/plan/底图/T4 类块 INSERT 插入点 --")
archpat = re.compile(r'(?i)(arch|plan|底图|base|t4|00-)')
for x, y, bn, lay in all_ins:
    if archpat.search(bn):
        print(f"    块'{bn}' @ ({x:.0f},{y:.0f}) 层'{lay}' -> 簇 {assign_cluster(x,y)}")

# ---------- 9. blocks 表: 大块内部结构 (找建筑底图墙线) ----------
print("\n" + "="*70)
print("9. 块定义内部结构 (实体>300 或名字匹配 arch/plan/T4/底图)")
print("="*70)
for blk in doc.blocks:
    bn = blk.name
    if bn.lower().startswith(('*paper', '*model')):
        continue
    ents = list(blk)
    if len(ents) < 300 and not archpat.search(bn):
        continue
    lay_cnt = Counter(e.dxf.layer for e in ents)
    typ_cnt = Counter(e.dxftype() for e in ents)
    # 粗略 bbox: LINE/LWPOLYLINE/INSERT/TEXT 点
    bx0 = by0 = float('inf'); bx1 = by1 = float('-inf')
    nested = Counter()
    for e in ents:
        try:
            et = e.dxftype()
            if et == 'LINE':
                for p in (e.dxf.start, e.dxf.end):
                    bx0 = min(bx0, p.x); bx1 = max(bx1, p.x); by0 = min(by0, p.y); by1 = max(by1, p.y)
            elif et == 'LWPOLYLINE':
                for px, py, *_ in e.get_points():
                    bx0 = min(bx0, px); bx1 = max(bx1, px); by0 = min(by0, py); by1 = max(by1, py)
            elif et in ('INSERT', 'TEXT', 'MTEXT'):
                p = e.dxf.insert
                bx0 = min(bx0, p.x); bx1 = max(bx1, p.x); by0 = min(by0, p.y); by1 = max(by1, p.y)
                if et == 'INSERT':
                    nested[e.dxf.name] += 1
        except Exception:
            pass
    bbs = f"X[{bx0:.0f},{bx1:.0f}] Y[{by0:.0f},{by1:.0f}]" if bx0 < bx1 else "(无坐标)"
    print(f"  块 '{bn}': {len(ents)} 实体, 类型{dict(typ_cnt.most_common(4))}")
    print(f"      bbox {bbs}")
    wall_lays = [(l, n) for l, n in lay_cnt.most_common() if re.search(r'(?i)(wall|墙|curtain|幕墙|column|柱|axis|轴|window|窗|door|门)', l)]
    print(f"      层top6: {dict(lay_cnt.most_common(6))}")
    if wall_lays:
        print(f"      墙/柱/轴类层: {wall_lays[:8]}")
    if nested:
        print(f"      嵌套块 top5: {dict(nested.most_common(5))}")

# ---------- 10. '马道' 全局搜索 ----------
print("\n" + "="*70)
print("10. '马道'/'顶层'/'屋面' 关键词全局搜索 (msp + 全部块定义)")
print("="*70)
def texts_of(container, where):
    for e in container:
        et = e.dxftype()
        if et in ('TEXT', 'MTEXT'):
            try:
                t = (e.dxf.text if et == 'TEXT' else e.plain_text()).strip()
            except Exception:
                continue
            if any(k in t for k in ('马道', '顶层', 'MD-', 'MD0')):
                p = e.dxf.insert
                print(f"    [{where}] ({p.x:.0f},{p.y:.0f}) 层'{e.dxf.layer}': {t[:50]}")
texts_of(msp, 'msp')
for blk in doc.blocks:
    if not blk.name.lower().startswith('*'):
        texts_of(blk, f"块:{blk.name}")

# ---------- 11. 细节核对: 图例列 / x* 标注 / 各层监控编号明细 / 孤点 ----------
print("\n" + "="*70)
print("11. 细节核对")
print("="*70)
legend = [p for p in cam_pts if p[0] > 1925000]
print(f"  X>1925000 图例列摄像头 {len(legend)} 个, Y 分布: {sorted(set(round(p[1]/1000) for p in legend))} (k)")
print(f"  孤点(C5): {[p for p in cam_pts if p[0] < 1700000]}")
# x* 文本在哪层
xs = [(x, y, t, lay) for x, y, t, lay in label_txts if re.fullmatch(r'x\d+', t)]
print(f"  'x数字' 标注 {len(xs)} 条, 层: {Counter(t[3] for t in xs)}, 样例: {[(t[2], assign_cluster(t[0],t[1])) for t in xs[:12]]}")
# 01监控点编号 按簇明细(只监控层)
cam_labels = [(x, y, t) for x, y, t, lay in label_txts if lay == '01监控点编号']
print(f"  01监控点编号 共 {len(cam_labels)} 条, 按簇:")
bc = defaultdict(list)
for x, y, t in cam_labels:
    bc[assign_cluster(x, y) or '未落簇'].append(t)
for cid in sorted(bc):
    print(f"    {cid}: {len(bc[cid])}条  {sorted(bc[cid])[:40]}")

# ---------- 12. 底图块变换后落点: 墙线层实际渲染范围 + 房间名 ----------
print("\n" + "="*70)
print("12. 底图块 INSERT 变换后实际落点 (墙线层 robust bbox + 房间名采样)")
print("="*70)
from ezdxf.math import Vec3
WALLPAT = re.compile(r'(?i)(AR-墙体|AR-新增墙体|AR-幕墙|CURTWALL|WALL|AR-窗线|墙身窗户|COLUMN|AR-柱体)')
BASE_BLKS = ['01底图', 'T4栋2F底图', 'T4栋夹层底图', 'T4栋3F底图', 'T4栋4F层底图', 'T4栋屋面底图']

def pctl(vals, q):
    vals = sorted(vals); n = len(vals)
    return vals[min(n-1, max(0, int(q*n)))]

for ins_ent in msp.query('INSERT'):
    bn = ins_ent.dxf.name
    if bn not in BASE_BLKS:
        continue
    m = ins_ent.matrix44()
    p = ins_ent.dxf.insert
    print(f"  块'{bn}' 插入@({p.x:.0f},{p.y:.0f}) scale=({ins_ent.dxf.xscale:.3g},{ins_ent.dxf.yscale:.3g}) rot={ins_ent.dxf.rotation:.1f}")
    blk = doc.blocks[bn]
    wall_pts = []; nseg = 0
    room_txts = []
    for e in blk:
        et = e.dxftype(); lay = e.dxf.layer
        try:
            if WALLPAT.search(lay):
                if et == 'LINE':
                    a = m.transform(e.dxf.start); b = m.transform(e.dxf.end)
                    wall_pts.append(((a.x+b.x)/2, (a.y+b.y)/2)); nseg += 1
                elif et == 'LWPOLYLINE':
                    pts = [m.transform(Vec3(q[0], q[1], 0)) for q in e.get_points()]
                    if pts:
                        wall_pts.append((sum(q.x for q in pts)/len(pts), sum(q.y for q in pts)/len(pts)))
                        nseg += len(pts) - 1 + (1 if e.closed else 0)
                elif et == 'ARC':
                    c = m.transform(e.dxf.center); wall_pts.append((c.x, c.y)); nseg += 1
            if et in ('TEXT', 'MTEXT') and re.search(r'(房间名|文字标注|G-ANNO|TEXT-Q|\$TEXT)', lay):
                t = (e.dxf.text if et == 'TEXT' else e.plain_text()).strip()
                if t and is_cjk(t):
                    tp = m.transform(e.dxf.insert)
                    room_txts.append((tp.x, tp.y, t))
        except Exception:
            pass
    if wall_pts:
        xs = [q[0] for q in wall_pts]; ys = [q[1] for q in wall_pts]
        rx0, rx1 = pctl(xs, 0.02), pctl(xs, 0.98)
        ry0, ry1 = pctl(ys, 0.02), pctl(ys, 0.98)
        # 主簇: 判定墙点多数落进哪个摄像头簇
        cc = Counter(assign_cluster(q[0], q[1], margin=20000) or '外' for q in wall_pts)
        print(f"      墙类实体 {len(wall_pts)} 段数~{nseg}")
        print(f"      墙点 2-98% bbox: X[{rx0:.0f},{rx1:.0f}] Y[{ry0:.0f},{ry1:.0f}]")
        print(f"      全量 bbox: X[{min(xs):.0f},{max(xs):.0f}] Y[{min(ys):.0f},{max(ys):.0f}]")
        print(f"      墙点落簇: {dict(cc.most_common(4))}")
    else:
        print("      (无墙类线)")
    if room_txts:
        cc2 = Counter(assign_cluster(x, y, margin=20000) or '外' for x, y, _ in room_txts)
        print(f"      房间名/标注文本 {len(room_txts)} 条, 落簇 {dict(cc2.most_common(3))}, 样例: {[t for _,_,t in room_txts[:12]]}")

# ---------- 存 JSON ----------
result = {
    'file': SRC,
    'n_entities': n_ent,
    'bbox': [round(gxmin), round(gxmax), round(gymin), round(gymax)],
    'layers': {lay: dict(layer_type_cnt[lay]) for lay in layer_type_cnt},
    'clusters': [{'id': c['id'], 'bbox': [round(v) for v in c['bbox']],
                  'n_cam': c['n_cam'], 'blocks': dict(c['blocks'])} for c in clusters],
    'label_prefix_by_cluster': prefix_by_cluster,
    'base_layer_stats': base_stats,
    'cam_block_top10': dict(blk_all.most_common(10)),
}
with open(OUT_JSON, 'w', encoding='utf-8') as f:
    json.dump(result, f, ensure_ascii=False, indent=1)
print(f"\nJSON 已写 {OUT_JSON}  总耗时 {time.time()-t0:.1f}s")
