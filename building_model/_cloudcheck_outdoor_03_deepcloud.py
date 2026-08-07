# -*- coding: utf-8 -*-
"""
云线批注审计 · 室外 · 第3步: 放宽云线检测 + 块定义查验 (只读)
  A) 放宽: 任何 LWPOLYLINE/POLYLINE, nb>=4 且 bulge占比>=0.4, 不限闭合/大小
  B) 闭合 SPLINE (安防/监控/智能化/批注 相关层)
  C) 同层同半径密集 ARC 簇 (云线被炸开成弧的情形)
  D) 图层 01安防监控线 实体清单
  E) 块定义内容: $equip$00002965/66/2991/2428, 人脸识别球形/快速球型/枪型摄像机
"""
import sys, io, json, math, collections
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
import ezdxf
from ezdxf.math import Matrix44

DXF = r'C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-室外.dxf'
OUT = r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-7\building_model\_cloudcheck_outdoor_deep.json'

print('loading...', flush=True)
doc = ezdxf.readfile(DXF)
print('loaded', flush=True)

relaxed = []   # 放宽云候选
splines = []
arcs_sec = []  # 安防相关层的 ARC
sec_layer_inv = collections.Counter()

SEC_RE = ('安防', '监控', '智能化', '批注', '云', 'REV')
def secish(layer):
    return any(k in layer for k in SEC_RE)

def poly_relaxed(pts, closed, layer, aci, m, depth, et):
    n = len(pts)
    if n < 5: return
    nb = sum(1 for p in pts if abs(p[2]) > 0.1)
    if nb < 4 or nb < 0.4*n: return
    xs=[];ys=[]
    for p in pts:
        v = m.transform((p[0],p[1],0)); xs.append(v.x); ys.append(v.y)
    relaxed.append(dict(layer=layer, aci=aci, n=n, nb=nb, closed=bool(closed), et=et, d=depth,
                        bbox=[round(min(xs),1),round(min(ys),1),round(max(xs),1),round(max(ys),1)]))

def walk(layout, m, depth=0, seconly=False):
    if depth > 8: return
    for e in layout:
        t = e.dxftype()
        try:
            ly = e.dxf.layer
            if depth == 0 and ly == '01安防监控线':
                sec_layer_inv[t] += 1
            if t == 'INSERT':
                blk = doc.blocks.get(e.dxf.name)
                if blk is not None:
                    walk(blk, e.matrix44() @ m, depth+1)
            elif t == 'LWPOLYLINE':
                poly_relaxed(e.get_points('xyb'), e.closed, ly, int(e.dxf.color), m, depth, t)
            elif t == 'POLYLINE' and e.is_2d_polyline:
                pts=[(v.dxf.location.x,v.dxf.location.y,v.dxf.bulge) for v in e.vertices]
                poly_relaxed(pts, e.is_closed, ly, int(e.dxf.color), m, depth, t)
            elif t == 'SPLINE' and e.closed and secish(ly):
                try:
                    cps=[m.transform((p[0],p[1],0)) for p in e.control_points]
                    xs=[p.x for p in cps]; ys=[p.y for p in cps]
                    splines.append(dict(layer=ly,d=depth,bbox=[round(min(xs),1),round(min(ys),1),round(max(xs),1),round(max(ys),1)]))
                except Exception: pass
            elif t == 'ARC' and secish(ly):
                c = m.transform((e.dxf.center.x, e.dxf.center.y, 0))
                arcs_sec.append(dict(layer=ly, x=round(c.x,1), y=round(c.y,1),
                                     r=round(float(e.dxf.radius),1), d=depth))
        except Exception:
            pass

walk(doc.modelspace(), Matrix44())
print('relaxed poly candidates=%d  closed splines(sec layers)=%d  sec arcs=%d' % (
    len(relaxed), len(splines), len(arcs_sec)), flush=True)
print('01安防监控线 modelspace 实体:', dict(sec_layer_inv), flush=True)

# ---- ARC 簇: 同层, 网格 20m, >=8 条相近半径弧 = 疑似被炸开的云线 ----
grid = collections.defaultdict(list)
for a in arcs_sec:
    grid[(a['layer'], int(a['x']//20000), int(a['y']//20000))].append(a)
arc_clusters = []
for k, v in grid.items():
    if len(v) >= 8:
        rs = sorted(x['r'] for x in v)
        med = rs[len(rs)//2]
        close = [x for x in v if 0.5*med <= x['r'] <= 2*med]
        if len(close) >= 8:
            xs=[x['x'] for x in close]; ys=[x['y'] for x in close]
            arc_clusters.append(dict(layer=k[0], count=len(close), r_med=med,
                                     bbox=[min(xs),min(ys),max(xs),max(ys)]))
print('ARC 簇(疑似炸开云线):', len(arc_clusters), flush=True)
for c in arc_clusters: print('  ', c)

# ---- 块定义查验 ----
blocks_report = {}
for bn in ['$equip$00002965','$equip$00002966','$equip$00002991','$equip$00002428',
           '人脸识别球形摄像机','快速球型摄像机','枪型摄像机']:
    blk = doc.blocks.get(bn)
    if blk is None:
        blocks_report[bn] = 'MISSING'; continue
    inv = collections.Counter(); txts=[]; ext=[None,None,None,None]
    for e in blk:
        inv[e.dxftype()] += 1
        if e.dxftype() in ('TEXT','MTEXT','ATTDEF'):
            try:
                s = e.dxf.text if e.dxftype()!='MTEXT' else e.plain_text()
                txts.append(s.strip())
            except Exception: pass
        try:
            if e.dxftype()=='CIRCLE':
                txts.append('CIRCLE r=%.0f'%e.dxf.radius)
        except Exception: pass
    blocks_report[bn] = dict(entities=dict(inv), texts=txts[:10])
    print(bn, '->', blocks_report[bn], flush=True)

json.dump(dict(relaxed=relaxed, splines=splines, arc_clusters=arc_clusters,
               sec_inv=dict(sec_layer_inv), blocks=blocks_report),
          open(OUT,'w',encoding='utf-8'), ensure_ascii=False)
print('saved ->', OUT)
