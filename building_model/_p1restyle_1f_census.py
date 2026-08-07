# -*- coding: utf-8 -*-
"""
P1 restyle 1F 图层普查:递归炸开安防 DXF 的 `P1一层底图` 块,把落在 1F 帧(bigbox)内的
所有几何按【图层名】分桶统计 (段数 + bbox),并统计递归到的 INSERT 块名 top。
目的:据此定"精装全要素"白名单(保留 墙/门窗/家具/楼梯/洁具/柱,丢 尺寸/文字/中心线/云线/标注)。
只读,不改任何坐标数据。单线程(537MB 大文件别并发)。
"""
import sys, io, time, math
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
from ezdxf.math import Matrix44
from collections import defaultdict, Counter

SRC = r"C:\监控管理max-shell\building_model\dxf_p1_out\2-secu-安防平面-P1.dxf"
BASE_BLOCK = 'P1一层底图'
# 1F 帧
FR = (708000, 75703, 120000, 129267)
def bigbox(fr):
    x0, y0, w, h = fr
    return (x0 - w, y0 - h, x0 + 2*w, y0 + 2*h)  # ±100% 余量
BOX = bigbox(FR)
# 严格帧(判定几何是否真落在最终窗口内)
FRAMEBOX = (FR[0], FR[1], FR[0]+FR[2], FR[1]+FR[3])

GEOM = ('LINE', 'LWPOLYLINE', 'ARC', 'CIRCLE', 'POLYLINE', 'ELLIPSE', 'SPLINE', 'HATCH', 'SOLID', '3DFACE')

def inb(x, y, box):
    return box[0] <= x <= box[2] and box[1] <= y <= box[3]

class LayerAcc:
    __slots__ = ('n', 'nin', 'mnx', 'mny', 'mxx', 'mxy', 'types')
    def __init__(self):
        self.n = 0; self.nin = 0
        self.mnx = self.mny = 1e18; self.mxx = self.mxy = -1e18
        self.types = Counter()
    def track(self, x, y):
        if x < self.mnx: self.mnx = x
        if y < self.mny: self.mny = y
        if x > self.mxx: self.mxx = x
        if y > self.mxy: self.mxy = y

layers = defaultdict(LayerAcc)
blocks_seen = Counter()

def xf(m, x, y):
    v = m.transform((x, y, 0)); return (v.x, v.y)

def rep_point(e, m):
    """取实体一个代表点(世界坐标),用于判定是否落在帧内 + 记 bbox。"""
    t = e.dxftype()
    try:
        if t == 'LINE':
            return xf(m, e.dxf.start.x, e.dxf.start.y)
        if t == 'LWPOLYLINE':
            p = e.get_points()[0]; return xf(m, p[0], p[1])
        if t == 'POLYLINE':
            v = e.vertices[0]; return xf(m, v.dxf.location.x, v.dxf.location.y)
        if t in ('ARC', 'CIRCLE', 'ELLIPSE'):
            c = e.dxf.center; return xf(m, c.x, c.y)
        if t == 'SPLINE':
            cp = list(e.control_points)[0]; return xf(m, cp[0], cp[1])
        if t in ('SOLID', '3DFACE'):
            return xf(m, e.dxf.vtx0.x, e.dxf.vtx0.y)
        if t == 'HATCH':
            # 取第一个路径顶点近似
            try:
                path = e.paths[0]
                for v in path.vertices:
                    return xf(m, v[0], v[1])
            except Exception:
                return None
    except Exception:
        return None
    return None

def recurse(doc, blk, m, depth=0):
    if depth > 9: return
    for e in blk:
        t = e.dxftype()
        if t == 'INSERT':
            nm = e.dxf.name
            blocks_seen[nm] += 1
            try:
                em = e.matrix44()
            except Exception:
                continue
            try:
                sub = doc.blocks.get(nm)
            except Exception:
                sub = None
            if sub is not None:
                recurse(doc, sub, m @ em, depth + 1)
        elif t in GEOM:
            ly = e.dxf.layer
            a = layers[ly]
            a.n += 1
            a.types[t] += 1
            p = rep_point(e, m)
            if p is not None:
                a.track(p[0], p[1])
                if inb(p[0], p[1], FRAMEBOX):
                    a.nin += 1

def main():
    t0 = time.time()
    print(f"loading {SRC} (537MB)...")
    doc = ezdxf.readfile(SRC)
    print(f"loaded {time.time()-t0:.0f}s")
    msp = doc.modelspace()
    ins = None
    for e in msp:
        if e.dxftype() == 'INSERT' and e.dxf.name == BASE_BLOCK:
            ins = e; break
    if ins is None:
        print(f"base block {BASE_BLOCK} NOT FOUND. Top-level INSERT names:")
        names = Counter(e.dxf.name for e in msp if e.dxftype() == 'INSERT')
        for nm, c in names.most_common(40):
            print(f"  {c:5d}  {nm}")
        return
    rootm = ins.matrix44()
    rootblk = doc.blocks.get(BASE_BLOCK)
    print(f"recursing block {BASE_BLOCK}...")
    recurse(doc, rootblk, rootm)
    print(f"recurse done {time.time()-t0:.0f}s\n")

    print("=== LAYERS (sorted by n_in_frame desc) ===")
    rows = sorted(layers.items(), key=lambda kv: -kv[1].nin)
    for ly, a in rows:
        if a.n == 0: continue
        bbox = f"X[{a.mnx:.0f},{a.mxx:.0f}] Y[{a.mny:.0f},{a.mxy:.0f}]" if a.mxx > -1e17 else "(no bbox)"
        tp = ','.join(f"{k}:{v}" for k, v in a.types.most_common(4))
        print(f"  in={a.nin:6d} tot={a.n:7d}  {ly!r:42s} {tp:28s} {bbox}")

    print(f"\n=== recursed INSERT block names top30 ===")
    for nm, c in blocks_seen.most_common(30):
        print(f"  {c:6d}  {nm}")
    print(f"\ntotal {time.time()-t0:.0f}s")

main()
