# -*- coding: utf-8 -*-
"""云线批注审计 T4 · step2: 递归全量提取(套变换矩阵)
产物: _cloudcheck_T4_raw.json
  - clouds: 闭合多段线且 bulge 段占比>=60% 且段数>=6 (revision cloud 特征)
  - texts:  全部 TEXT/MTEXT/ATTRIB (递归)
  - caminserts: 摄像机相关块 INSERT 世界坐标
"""
import sys, io, json, math, collections
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
from ezdxf.math import Matrix44

DXF = r'C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T4.dxf'
OUT = r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-4\building_model\_cloudcheck_T4_raw.json'

doc = ezdxf.readfile(DXF)

CAMBLK_KEYS = ('摄像', '半球', '球型', '球形', '枪', '预留摄像头')

texts = []      # {layer,text,x,y,h,path}
clouds = []     # {layer,color,n_seg,bulge_frac,bbox,cx,cy,closed,path,etype}
caminserts = [] # {block,layer,x,y,rot,path}
polystats = collections.Counter()

def tpt(m, x, y):
    v = m.transform((x, y, 0))
    return v.x, v.y

def sane(x, y):
    return abs(x) < 1e12 and abs(y) < 1e12

def handle_poly(e, m, path):
    t = e.dxftype()
    pts = []
    bulges = []
    closed = False
    if t == 'LWPOLYLINE':
        closed = bool(e.closed)
        for p in e.get_points():   # x,y,sw,ew,bulge
            pts.append((p[0], p[1]))
            bulges.append(p[4])
    elif t == 'POLYLINE':
        if not e.is_2d_polyline:
            return
        closed = bool(e.is_closed)
        for v in e.vertices:
            pts.append((v.dxf.location.x, v.dxf.location.y))
            bulges.append(v.dxf.bulge)
    else:
        return
    n = len(pts)
    if n < 3:
        return
    nb = sum(1 for b in bulges if abs(b) > 0.05)
    frac = nb / n
    w = [tpt(m, x, y) for x, y in pts]
    w = [(x, y) for x, y in w if sane(x, y)]
    if not w:
        return
    xs = [p[0] for p in w]; ys = [p[1] for p in w]
    rec_layer = e.dxf.layer
    polystats[(rec_layer, closed, round(frac, 1))] += 1
    # revision cloud 判据: 闭合 + 段数>=6 + 大多数段带 bulge; 或 图层名点名(CLOUD/修改/MODI)
    layer_hit = any(k in rec_layer.upper() for k in ('CLOUD', 'MODI', '修改', '云线', '批注'))
    is_cloud = (closed and n >= 6 and frac >= 0.6) or (layer_hit and closed and frac >= 0.3)
    if is_cloud or layer_hit:
        try:
            col = e.dxf.color
        except Exception:
            col = None
        clouds.append(dict(layer=rec_layer, etype=t, color=col, n_seg=n,
                           bulge_frac=round(frac, 3), closed=closed,
                           bbox=[min(xs), min(ys), max(xs), max(ys)],
                           cx=(min(xs)+max(xs))/2, cy=(min(ys)+max(ys))/2,
                           w_mm=max(xs)-min(xs), h_mm=max(ys)-min(ys),
                           path=path, flagged_by='geom' if is_cloud else 'layer'))

def grab_text(e, m, path):
    t = e.dxftype()
    try:
        if t == 'TEXT' or t == 'ATTRIB':
            s = e.dxf.text
            p = e.dxf.insert
            h = e.dxf.height
        else:  # MTEXT
            s = e.text
            p = e.dxf.insert
            h = e.dxf.char_height
        s = (s or '').strip()
        if not s:
            return
        x, y = tpt(m, p.x, p.y)
        if not sane(x, y):
            return
        texts.append(dict(layer=e.dxf.layer, text=s, x=round(x, 1), y=round(y, 1),
                          h=round(float(h or 0), 1), path=path, etype=t))
    except Exception:
        pass

def walk(layout, m, depth=0, path='msp'):
    if depth > 8:
        return
    for e in layout:
        t = e.dxftype()
        if t == 'INSERT':
            name = e.dxf.name
            try:
                em = e.matrix44()
            except Exception:
                continue
            if any(k in name for k in CAMBLK_KEYS):
                v = m.transform((e.dxf.insert.x, e.dxf.insert.y, 0))
                # 用块内基点经完整矩阵换算更稳: matrix44 变换原点
                vv = (m @ em).transform((0, 0, 0))
                if sane(vv.x, vv.y):
                    caminserts.append(dict(block=name, layer=e.dxf.layer,
                                           x=round(vv.x, 1), y=round(vv.y, 1),
                                           rot=round(e.dxf.rotation, 1), path=path))
            # ATTRIB 附着在 INSERT 上
            for a in e.attribs:
                grab_text(a, m, path)
            blk = doc.blocks.get(name)
            if blk is not None:
                walk(blk, m @ em, depth + 1, path + '/' + name)
        elif t in ('TEXT', 'MTEXT'):
            grab_text(e, m, path)
        elif t in ('LWPOLYLINE', 'POLYLINE'):
            handle_poly(e, m, path)

walk(doc.modelspace(), Matrix44())

print('texts=%d clouds=%d caminserts=%d' % (len(texts), len(clouds), len(caminserts)))
print('\n== 云线候选 ==')
for c in clouds:
    print(' layer=%-14s %-10s nseg=%3d bulge=%.2f closed=%s size=%.0fx%.0fmm c=(%.0f,%.0f) path=%s by=%s' % (
        c['layer'], c['etype'], c['n_seg'], c['bulge_frac'], c['closed'],
        c['w_mm'], c['h_mm'], c['cx'], c['cy'], c['path'][:60], c['flagged_by']))

print('\n== 摄像机块统计 ==')
cnt = collections.Counter(c['block'] for c in caminserts)
for k, v in cnt.most_common():
    print('  %-30s %d' % (k, v))

json.dump(dict(texts=texts, clouds=clouds, caminserts=caminserts),
          open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('\nsaved ->', OUT)
