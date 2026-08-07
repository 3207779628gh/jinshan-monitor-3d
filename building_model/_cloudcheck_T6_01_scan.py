# -*- coding: utf-8 -*-
"""云线批注审计 T6(8号楼) 第一步: 全图递归扫描.
   输入: C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T6.dxf (79MB, 世界坐标)
   输出: _cloudcheck_T6_scan.json (scratchpad, 体积大不进git)
     - layers: 全部图层名
     - texts: 递归展开 INSERT(套变换矩阵)后的 TEXT/MTEXT/ATTRIB (层名关键/文字关键词/编号形)
     - cam_inserts: 递归收的 INSERT, 层=01监控 或块名含 摄像/半球/枪 (世界坐标+块名+rot+depth)
     - clouds: 云线候选 = 闭合多段线且 bulge 段占比>=0.5 且顶点>=6 (递归, 套矩阵, 记bbox/层/色)
     - pl_layer_tally: 多段线按层统计(带bulge比例)供人工复核
"""
import ezdxf, sys, io, json, re, time
from ezdxf.math import Matrix44
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)

SRC = r"C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T6.dxf"
OUT = r"C:\Users\32077\AppData\Local\Temp\claude\C------max-shell\c3eb2b75-201f-4c54-b5fd-0431732ce154\scratchpad\_cloudcheck_T6_scan.json"

KW = ['新增','现场实际','实际是','实际为','变更','取消','移位','改为','半球','枪型','枪机','注:','注：','云台','球机','增加','更正','修改']
NUM_RE = re.compile(r'^0*\d+\s*F\s*[-_]', re.I)

t0 = time.time()
print('reading', SRC, '...')
doc = ezdxf.readfile(SRC)
print('read done %.1fs' % (time.time()-t0))

layers = [l.dxf.name for l in doc.layers]

texts = []          # kept texts
text_tally = {}     # layer -> count (all texts)
cam_inserts = []
insert_tally = {}   # (layer, name) -> count
clouds = []
pl_tally = {}       # layer -> [n_polys, n_cloudlike]

CAMBLK_RE = re.compile(r'摄像|半球|枪|球机|监控', re.I)

def plain(e, t):
    try:
        if t == 'TEXT':
            return (e.dxf.text or '').strip()
        if t == 'MTEXT':
            return (e.plain_text() or '').strip()
        if t == 'ATTRIB':
            return (e.dxf.text or '').strip()
    except Exception:
        return ''
    return ''

def keep_text(layer, s):
    if not s:
        return False
    if NUM_RE.match(s):
        return True
    for k in KW:
        if k in s:
            return True
    L = layer.upper()
    if ('云' in layer) or ('REV' in L) or ('批注' in layer) or ('修改' in layer) or (L == 'VA'):
        return True
    return False

def poly_info(e, m):
    """return (closed, pts_world, bulge_frac, nvert) or None"""
    t = e.dxftype()
    if t == 'LWPOLYLINE':
        pts = list(e.get_points('xyb'))
        n = len(pts)
        if n < 3:
            return None
        closed = bool(e.closed)
        nb = sum(1 for p in pts if abs(p[2]) > 1e-6)
        w = [m.transform((p[0], p[1], 0)) for p in pts]
        return closed, [(v.x, v.y) for v in w], nb / n, n
    if t == 'POLYLINE':
        try:
            if e.is_2d_polyline or e.is_3d_polyline:
                vs = list(e.vertices)
                n = len(vs)
                if n < 3:
                    return None
                nb = sum(1 for v in vs if abs(v.dxf.bulge) > 1e-6)
                closed = bool(e.is_closed)
                w = [m.transform((v.dxf.location.x, v.dxf.location.y, 0)) for v in vs]
                return closed, [(v.x, v.y) for v in w], nb / n, n
        except Exception:
            return None
    return None

MAXD = 8
n_ent = 0

def walk(layout, m, depth=0, in_block=''):
    global n_ent
    for e in layout:
        n_ent += 1
        t = e.dxftype()
        if t == 'INSERT':
            layer = e.dxf.layer
            name = e.dxf.name or ''
            key = (layer, name)
            insert_tally[key] = insert_tally.get(key, 0) + 1
            p = m.transform((e.dxf.insert.x, e.dxf.insert.y, 0))
            if layer == '01监控' or CAMBLK_RE.search(name):
                cam_inserts.append(dict(name=name, layer=layer,
                                        x=round(p.x, 1), y=round(p.y, 1),
                                        rot=round(float(getattr(e.dxf, 'rotation', 0.0)), 1),
                                        depth=depth, parent=in_block))
            for a in e.attribs:
                s = plain(a, 'ATTRIB')
                lay = a.dxf.layer
                text_tally[lay] = text_tally.get(lay, 0) + 1
                if keep_text(lay, s):
                    ap = m.transform((a.dxf.insert.x, a.dxf.insert.y, 0))
                    texts.append(dict(t='ATTRIB', layer=lay, txt=s[:200],
                                      x=round(ap.x, 1), y=round(ap.y, 1), depth=depth))
            if depth < MAXD:
                try:
                    em = e.matrix44()
                except Exception:
                    continue
                blk = doc.blocks.get(name)
                if blk is not None:
                    walk(blk, m @ em, depth + 1, name)
        elif t in ('TEXT', 'MTEXT'):
            s = plain(e, t)
            lay = e.dxf.layer
            text_tally[lay] = text_tally.get(lay, 0) + 1
            if keep_text(lay, s):
                p = m.transform((e.dxf.insert.x, e.dxf.insert.y, 0))
                try:
                    h = float(getattr(e.dxf, 'char_height' if t == 'MTEXT' else 'height', 0) or 0)
                except Exception:
                    h = 0
                texts.append(dict(t=t, layer=lay, txt=s[:300],
                                  x=round(p.x, 1), y=round(p.y, 1), depth=depth, h=round(h, 1)))
        elif t in ('LWPOLYLINE', 'POLYLINE'):
            lay = e.dxf.layer
            r = poly_info(e, m)
            if r is None:
                continue
            closed, pw, bf, n = r
            st = pl_tally.setdefault(lay, [0, 0])
            st[0] += 1
            cloudlike = closed and bf >= 0.5 and n >= 6
            L = lay.upper()
            layerhint = ('云' in lay) or ('REV' in L) or ('批注' in lay) or ('修改' in lay)
            if cloudlike or (layerhint and closed and n >= 6 and bf >= 0.3):
                st[1] += 1
                xs = [p[0] for p in pw]; ys = [p[1] for p in pw]
                c = e.dxf.color
                tc = getattr(e.dxf, 'true_color', None)
                clouds.append(dict(layer=lay, color=c, true_color=tc,
                                   nvert=n, bulge_frac=round(bf, 2), depth=depth, parent=in_block,
                                   bbox=[round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)]))

t1 = time.time()
walk(doc.modelspace(), Matrix44())
print('walk done %.1fs entities=%d' % (time.time()-t1, n_ent))
print('layers=%d kept_texts=%d cam_inserts=%d cloud_candidates=%d' % (len(layers), len(texts), len(cam_inserts), len(clouds)))

out = dict(
    layers=layers,
    text_tally={k: v for k, v in sorted(text_tally.items(), key=lambda kv: -kv[1])},
    texts=texts,
    cam_inserts=cam_inserts,
    insert_tally=[[k[0], k[1], v] for k, v in sorted(insert_tally.items(), key=lambda kv: -kv[1])[:400]],
    clouds=clouds,
    pl_layer_tally={k: v for k, v in sorted(pl_tally.items(), key=lambda kv: -kv[1][0])},
)
json.dump(out, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False)
print('saved', OUT)
