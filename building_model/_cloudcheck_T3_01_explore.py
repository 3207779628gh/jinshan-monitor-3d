# -*- coding: utf-8 -*-
"""云线批注审计 T3(9号楼食堂) — 第1步: 全图勘察
1) 图层清单+实体计数; 2) 云线候选(闭合多段线且多数段带bulge, 递归展开INSERT);
3) 批注关键词文字(递归 TEXT/MTEXT/ATTRIB); 4) 编号文字楼层Y分带; 5) 相机符号块名清单。
只读诊断, 不改任何 zip 数据。
"""
import sys, io, json, math, re
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
from ezdxf.math import Matrix44

DXF = r'C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T3.dxf'
OUT = r'C:\监控管理max-shell\building_model\_cloudcheck_T3_raw.json'

KEYWORDS = ['新增', '现场实际', '实际是', '实际为', '变更', '取消', '移位', '改为', '半球', '枪型', '枪机', '注:', '注：']

print('读 DXF ...', flush=True)
doc = ezdxf.readfile(DXF)
msp = doc.modelspace()

# ---------- 1. 图层清单 ----------
from collections import Counter, defaultdict
layer_cnt = Counter()
for e in msp:
    layer_cnt[e.dxf.layer] += 1
print('\n== modelspace 顶层图层实体计数 ==')
for lay, n in layer_cnt.most_common():
    print('  %-40s %d' % (lay, n))

# ---------- 2/3/5. 递归 walk ----------
SENT = 1e18
def ok(x, y):
    return abs(x) < SENT and abs(y) < SENT

clouds = []        # 云线候选
texts = []         # 所有文字(供批注关键词/编号文字用)
cam_inserts = []   # 01监控 层 INSERT (相机符号)
all_ins_layers = Counter()

def strip_mtext(s):
    s = re.sub(r'\\[A-Za-z][^;]*;', '', s)
    s = re.sub(r'[{}]', '', s)
    s = s.replace('\\P', ' ')
    return s.strip()

def poly_info(e, m):
    """返回 (closed, nseg, nbulge, pts_world)"""
    try:
        if e.dxftype() == 'LWPOLYLINE':
            pts = list(e.get_points('xyb'))  # x,y,bulge
            closed = bool(e.closed)
            xy = [(p[0], p[1]) for p in pts]
            bulges = [p[2] for p in pts]
        elif e.dxftype() == 'POLYLINE':
            vs = list(e.vertices)
            closed = bool(e.is_closed)
            xy = [(v.dxf.location.x, v.dxf.location.y) for v in vs]
            bulges = [v.dxf.bulge for v in vs]
        else:
            return None
    except Exception:
        return None
    if len(xy) < 4:
        return None
    w = []
    for x, y in xy:
        v = m.transform((x, y, 0))
        if not ok(v.x, v.y):
            return None
        w.append((v.x, v.y))
    nb = sum(1 for b in bulges if abs(b) > 0.05)
    return closed, len(xy), nb, w

def walk(layout, m, depth=0, inblk=''):
    if depth > 8:
        return
    for e in layout:
        t = e.dxftype()
        if t == 'INSERT':
            all_ins_layers[e.dxf.layer] += 1
            if e.dxf.layer == '01监控':
                try:
                    em = e.matrix44()
                    v = (m @ em).transform((0, 0, 0))
                    if ok(v.x, v.y):
                        cam_inserts.append({'blk': e.dxf.name, 'x': v.x, 'y': v.y,
                                            'rot': e.dxf.rotation, 'depth': depth})
                except Exception:
                    pass
            try:
                em = e.matrix44()
            except Exception:
                continue
            blk = doc.blocks.get(e.dxf.name)
            if blk is not None:
                walk(blk, m @ em, depth + 1, e.dxf.name)
            for a in e.attribs:
                try:
                    s = a.dxf.text.strip()
                    if not s:
                        continue
                    p = a.dxf.insert
                    v = m.transform((p.x, p.y, 0))
                    if ok(v.x, v.y):
                        texts.append({'kind': 'ATTRIB', 'layer': a.dxf.layer, 's': s,
                                      'x': v.x, 'y': v.y, 'blk': inblk})
                except Exception:
                    pass
        elif t in ('TEXT', 'MTEXT'):
            try:
                s = e.dxf.text if t == 'TEXT' else e.text
                s = strip_mtext(s) if t == 'MTEXT' else s.strip()
                if not s:
                    continue
                p = e.dxf.insert
                v = m.transform((p.x, p.y, 0))
                if ok(v.x, v.y):
                    texts.append({'kind': t, 'layer': e.dxf.layer, 's': s,
                                  'x': v.x, 'y': v.y, 'blk': inblk})
            except Exception:
                pass
        elif t in ('LWPOLYLINE', 'POLYLINE'):
            info = poly_info(e, m)
            if info is None:
                continue
            closed, nseg, nb, w = info
            lay = e.dxf.layer
            layhit = any(k in lay.upper() for k in ('REV', 'VA', 'CLOUD')) or \
                     any(k in lay for k in ('云', '批注', '修改', '变更'))
            if (closed and nseg >= 6 and nb >= 0.7 * nseg) or (layhit and closed and nb >= 3):
                xs = [p[0] for p in w]; ys = [p[1] for p in w]
                try:
                    color = e.dxf.color
                except Exception:
                    color = None
                clouds.append({'layer': lay, 'nseg': nseg, 'nbulge': nb,
                               'color': color, 'blk': inblk, 'depth': depth,
                               'bbox': [min(xs), min(ys), max(xs), max(ys)],
                               'pts': w})

walk(msp, Matrix44())

print('\n== INSERT 图层计数(前25) ==')
for lay, n in all_ins_layers.most_common(25):
    print('  %-40s %d' % (lay, n))

print('\n== 01监控 层相机符号块名计数 ==')
blk_cnt = Counter(c['blk'] for c in cam_inserts)
for b, n in blk_cnt.most_common():
    print('  %-40s %d' % (b, n))

print('\n== 云线候选: %d 朵 ==' % len(clouds))
lay_c = Counter((c['layer'], c['color']) for c in clouds)
for (lay, col), n in lay_c.most_common(30):
    print('  layer=%-30s color=%-5s x%d' % (lay, col, n))
for c in clouds[:60]:
    bb = c['bbox']
    print('  [%s] seg=%d bulge=%d color=%s blk=%s bbox=(%.0f,%.0f)-(%.0f,%.0f) size=%.0fx%.0f' % (
        c['layer'], c['nseg'], c['nbulge'], c['color'], c['blk'] or '-',
        bb[0], bb[1], bb[2], bb[3], bb[2]-bb[0], bb[3]-bb[1]))

print('\n== 批注关键词命中 ==')
hits = []
for t in texts:
    if any(k in t['s'] for k in KEYWORDS):
        hits.append(t)
for t in hits:
    print('  [%s/%s] (%.0f,%.0f) %s' % (t['layer'], t['kind'], t['x'], t['y'], t['s'][:120]))
print('  共 %d 条' % len(hits))

print('\n== 编号文字 楼层前缀 Y 分布 ==')
num_texts = []
pat = re.compile(r'^(1F|2F|3F|屋面|WM|RF)[--]')
for t in texts:
    if pat.match(t['s']):
        num_texts.append(t)
band = defaultdict(list)
for t in num_texts:
    band[pat.match(t['s']).group(1)].append(t['y'])
for pf, ys in sorted(band.items()):
    ys.sort()
    print('  %-4s n=%d  y[%.0f .. %.0f]  median=%.0f' % (pf, len(ys), ys[0], ys[-1], ys[len(ys)//2]))
laycnt2 = Counter(t['layer'] for t in num_texts)
print('  编号文字所在图层:', dict(laycnt2))

json.dump({'clouds': clouds,
           'keyword_hits': hits,
           'num_texts': num_texts,
           'cam_inserts': cam_inserts,
           'text_count': len(texts)},
          open(OUT, 'w', encoding='utf-8'), ensure_ascii=False)
print('\nraw 已写', OUT, ' texts总数=', len(texts))
