# -*- coding: utf-8 -*-
"""cloudcheck P1 step6: 第二遍扫描 —
   1) 布局空间(paper space)全部文字/云线/INSERT (竣工批注常在布局空间)
   2) 放宽云线判据: 任意多段线 n>=5 且 bulge占比>=0.5 且 尺寸>300mm (不要求闭合)
   3) SPLINE 实体(有些云线用样条画) bbox 记录
   4) modelspace 同样按放宽判据重扫
"""
import sys, io, json, time
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
from ezdxf.math import Matrix44

SRC = r'C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-P1.dxf'
OUT = r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-5\building_model\_cloudcheck_P1_raw2.json'

t0 = time.time()
print('loading DXF ...')
doc = ezdxf.readfile(SRC)
print('loaded %.0fs' % (time.time() - t0))

res = {'layouts': [], 'ps_texts': [], 'ps_clouds': [], 'ps_inserts': [],
       'ms_clouds_wide': [], 'splines': []}

def poly_info(e, t):
    if t == 'LWPOLYLINE':
        pts = [(p[0], p[1], p[4]) for p in e.get_points('xyseb')]
        closed = bool(e.closed)
    else:
        if not e.is_2d_polyline:
            return None
        pts = [(v.dxf.location.x, v.dxf.location.y, v.dxf.get('bulge', 0)) for v in e.vertices]
        closed = bool(e.is_closed)
    n = len(pts)
    if n < 5:
        return None
    nb = sum(1 for p in pts if abs(p[2]) > 1e-6)
    return pts, closed, n, nb / n

def clouds_from(layout, m, sink, depth=0):
    if depth > 8:
        return
    for e in layout:
        t = e.dxftype()
        try:
            if t in ('LWPOLYLINE', 'POLYLINE'):
                info = poly_info(e, t)
                if not info:
                    continue
                pts, closed, n, frac = info
                if frac < 0.5:
                    continue
                w = [m.transform((p[0], p[1], 0)) for p in pts]
                xs = [v.x for v in w]; ys = [v.y for v in w]
                if max(xs) - min(xs) < 300 and max(ys) - min(ys) < 300:
                    continue
                sink.append({'layer': e.dxf.layer, 'color': int(e.dxf.color),
                             'n': n, 'bulge_frac': round(frac, 2), 'closed': closed,
                             'bbox': [round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)]})
            elif t == 'SPLINE' and depth == 0:
                try:
                    cp = e.control_points
                    xs = [p[0] for p in cp]; ys = [p[1] for p in cp]
                    if xs and (max(xs) - min(xs) > 300 or max(ys) - min(ys) > 300):
                        res['splines'].append({'layer': e.dxf.layer, 'color': int(e.dxf.color),
                                               'n': len(cp), 'closed': bool(e.closed),
                                               'bbox': [round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)]})
                except Exception:
                    pass
            elif t == 'INSERT':
                try:
                    em = e.matrix44()
                except Exception:
                    continue
                blk = doc.blocks.get(e.dxf.name)
                if blk is not None:
                    clouds_from(blk, m @ em, sink, depth + 1)
        except Exception:
            pass

def texts_from(layout, m, sink, insink, depth=0):
    if depth > 8:
        return
    for e in layout:
        t = e.dxftype()
        try:
            if t == 'INSERT':
                insink.append({'block': e.dxf.name, 'layer': e.dxf.layer})
                try:
                    for a in e.attribs:
                        p = a.dxf.insert
                        v = m.transform((p.x, p.y, 0))
                        s = (a.dxf.text or '').strip()
                        if s:
                            sink.append([a.dxf.layer, s[:200], round(v.x, 1), round(v.y, 1), 'ATTRIB@' + e.dxf.name])
                except Exception:
                    pass
                try:
                    em = e.matrix44()
                except Exception:
                    continue
                blk = doc.blocks.get(e.dxf.name)
                if blk is not None:
                    texts_from(blk, m @ em, sink, insink, depth + 1)
            elif t == 'TEXT':
                s = (e.dxf.text or '').strip()
                if s:
                    p = e.dxf.insert
                    v = m.transform((p.x, p.y, 0))
                    sink.append([e.dxf.layer, s[:200], round(v.x, 1), round(v.y, 1), 'TEXT'])
            elif t == 'MTEXT':
                try:
                    s = e.plain_text()
                except Exception:
                    s = e.text
                s = (s or '').strip()
                if s:
                    p = e.dxf.insert
                    v = m.transform((p.x, p.y, 0))
                    sink.append([e.dxf.layer, s[:400], round(v.x, 1), round(v.y, 1), 'MTEXT'])
            elif t in ('MULTILEADER', 'MLEADER'):
                s = ''
                try:
                    s = e.get_mtext_content()
                except Exception:
                    pass
                if s:
                    sink.append([e.dxf.layer, s[:400], 0, 0, 'MLEADER'])
        except Exception:
            pass

# ---- paper space layouts ----
for name in doc.layout_names_in_taborder():
    if name == 'Model':
        continue
    lay = doc.layout(name)
    n_ent = len(lay)
    res['layouts'].append({'name': name, 'entities': n_ent})
    print('layout %s: %d entities' % (name, n_ent))
    tsink = []
    isink = []
    csink = []
    texts_from(lay, Matrix44(), tsink, isink)
    clouds_from(lay, Matrix44(), csink)
    for row in tsink:
        row.insert(0, name)
    res['ps_texts'] += tsink
    res['ps_clouds'] += [dict(c, layout=name) for c in csink]
    res['ps_inserts'] += [dict(i, layout=name) for i in isink]

print('paper space: texts=%d clouds=%d inserts=%d' % (
    len(res['ps_texts']), len(res['ps_clouds']), len(res['ps_inserts'])))

# ---- modelspace 放宽判据重扫 ----
t1 = time.time()
clouds_from(doc.modelspace(), Matrix44(), res['ms_clouds_wide'])
print('ms wide clouds=%d splines=%d  %.0fs' % (len(res['ms_clouds_wide']), len(res['splines']), time.time() - t1))

json.dump(res, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False)
print('saved', OUT, 'total %.0fs' % (time.time() - t0))
