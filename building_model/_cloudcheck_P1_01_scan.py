# -*- coding: utf-8 -*-
"""cloudcheck P1 step1: 单次加载 563MB 安防DXF, 递归展开INSERT(套变换矩阵), 一次性抽取:
   - 全部 TEXT/MTEXT/ATTRIB/MULTILEADER 文字(世界坐标)
   - 云线候选: 闭合多段线且绝大多数段带bulge (任意图层/颜色/深度)
   - 相机符号 INSERT(图层含'监控' 或 块名含 相机关键词)
   - 图层表(名称/颜色) + 每图层实体类型统计
   输出: _cloudcheck_P1_raw.json (供后续快速分析, 不再重读DXF)
   只读诊断, 不改任何 zip\\ 文件。
"""
import sys, io, json, time, re
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
from ezdxf.math import Matrix44

SRC = r'C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-P1.dxf'
OUT = r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-5\building_model\_cloudcheck_P1_raw.json'

t0 = time.time()
print('loading DXF ... (563MB, 请耐心等待几分钟)')
doc = ezdxf.readfile(SRC)
print('loaded in %.0fs' % (time.time() - t0))

# ---- 图层表 ----
layers = {}
for ly in doc.layers:
    try:
        layers[ly.dxf.name] = {'color': int(ly.dxf.color)}
    except Exception:
        pass

texts = []        # [layer, text, x, y, h, src]
clouds = []       # cloud candidate polylines
cam_inserts = []  # camera symbol inserts
layer_type_count = {}  # layer -> {dxftype: count}  (仅modelspace顶层统计+块内加权略, 只统计顶层)
block_name_count = {}  # blockname -> count (相机图层)

CAM_LAYER_PAT = re.compile(r'监控|CAMERA|CCTV', re.I)
CLOUD_LAYER_PAT = re.compile(r'云|REV|批注|VA|修改|CLOUD', re.I)

def add_text(layer, s, x, y, h, src):
    s = (s or '').strip()
    if not s:
        return
    texts.append([layer, s[:200], round(x, 1), round(y, 1), round(h, 1) if h else 0, src])

def poly_points_lw(e):
    # LWPOLYLINE: [(x,y,bulge)]
    return [(p[0], p[1], p[4]) for p in e.get_points('xyseb')]

def poly_points_2d(e):
    pts = []
    for v in e.vertices:
        loc = v.dxf.location
        pts.append((loc.x, loc.y, v.dxf.get('bulge', 0)))
    return pts

def handle_poly(e, m, t):
    try:
        if t == 'LWPOLYLINE':
            pts = poly_points_lw(e)
            closed = bool(e.closed)
        else:
            if not e.is_2d_polyline:
                return
            pts = poly_points_2d(e)
            closed = bool(e.is_closed)
        n = len(pts)
        if n < 6:
            return
        nb = sum(1 for p in pts if abs(p[2]) > 1e-6)
        frac = nb / n
        layer = e.dxf.layer
        if not (closed and frac >= 0.7) and not (CLOUD_LAYER_PAT.search(layer) and frac >= 0.5):
            return
        w = [m.transform((p[0], p[1], 0)) for p in pts]
        xs = [v.x for v in w]; ys = [v.y for v in w]
        col = int(e.dxf.color)
        tc = e.dxf.get('true_color', None)
        clouds.append({
            'layer': layer, 'color': col, 'true_color': tc,
            'n': n, 'bulge_frac': round(frac, 2), 'closed': closed,
            'bbox': [round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)],
        })
    except Exception:
        pass

def walk(layout, m, depth=0):
    if depth > 8:
        return
    for e in layout:
        t = e.dxftype()
        try:
            if t == 'INSERT':
                name = e.dxf.name
                layer = e.dxf.layer
                if CAM_LAYER_PAT.search(layer) or CAM_LAYER_PAT.search(name):
                    try:
                        p = e.dxf.insert
                        v = m.transform((p.x, p.y, 0))
                        cam_inserts.append({
                            'block': name, 'layer': layer,
                            'x': round(v.x, 1), 'y': round(v.y, 1),
                            'rot': round(e.dxf.rotation, 1), 'depth': depth,
                        })
                        block_name_count[name] = block_name_count.get(name, 0) + 1
                    except Exception:
                        pass
                # ATTRIB 属于 INSERT 所在空间坐标
                try:
                    for a in e.attribs:
                        p = a.dxf.insert
                        v = m.transform((p.x, p.y, 0))
                        add_text(a.dxf.layer, a.dxf.text, v.x, v.y, a.dxf.get('height', 0), 'ATTRIB@' + name)
                except Exception:
                    pass
                try:
                    em = e.matrix44()
                except Exception:
                    continue
                blk = doc.blocks.get(name)
                if blk is not None:
                    walk(blk, m @ em, depth + 1)
            elif t == 'TEXT':
                p = e.dxf.insert
                v = m.transform((p.x, p.y, 0))
                add_text(e.dxf.layer, e.dxf.text, v.x, v.y, e.dxf.get('height', 0), 'TEXT')
            elif t == 'MTEXT':
                p = e.dxf.insert
                v = m.transform((p.x, p.y, 0))
                try:
                    s = e.plain_text()
                except Exception:
                    s = e.text
                add_text(e.dxf.layer, s, v.x, v.y, e.dxf.get('char_height', 0), 'MTEXT')
            elif t in ('MULTILEADER', 'MLEADER'):
                s = ''
                try:
                    s = e.get_mtext_content()
                except Exception:
                    try:
                        s = e.context.mtext.default_content
                    except Exception:
                        s = ''
                if s:
                    x = y = 0.0
                    try:
                        bp = e.context.base_point
                        v = m.transform((bp.x, bp.y, 0))
                        x, y = v.x, v.y
                    except Exception:
                        pass
                    add_text(e.dxf.layer, s, x, y, 0, 'MLEADER')
            elif t in ('LWPOLYLINE', 'POLYLINE'):
                handle_poly(e, m, t)
        except Exception:
            pass

def count_types(layout):
    for e in layout:
        try:
            ly = e.dxf.layer
            t = e.dxftype()
            d = layer_type_count.setdefault(ly, {})
            d[t] = d.get(t, 0) + 1
        except Exception:
            pass

t1 = time.time()
msp = doc.modelspace()
count_types(msp)
print('modelspace top-level type count done %.0fs' % (time.time() - t1))

t1 = time.time()
walk(msp, Matrix44())
print('walk done %.0fs  texts=%d clouds=%d cam_inserts=%d' % (
    time.time() - t1, len(texts), len(clouds), len(cam_inserts)))

json.dump({
    'layers': layers,
    'layer_type_count': layer_type_count,
    'block_name_count': block_name_count,
    'texts': texts,
    'clouds': clouds,
    'cam_inserts': cam_inserts,
}, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False)
print('saved', OUT)
print('total %.0fs' % (time.time() - t0))
