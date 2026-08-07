# -*- coding: utf-8 -*-
"""
T6 收尾 通用建底: 从总平底图 T6_NF.dxf 提全要素(墙+家具+洁具+楼梯+门+完成面) -> matplotlib 细线渲进已有 meta 帧。
- 复用 1F restyle 的递归炸块+拍平成线; 白名单加回 FF_FUR*/FF_SAN/FF_FINISH/FF_DOOR/FF_STAIRS。
- 渲进各层现成 meta 帧 (X0,Y0,W,H) -> 摄像头/房名零漂移(它们已锚在该帧)。总平多份plan堆叠靠帧BOX裁掉。
- 全线同粗细线 THIN(默认0.32), 白底黑线; 不 dilate 不填充(只取描边线, 天然细线全要素观感)。
用法: python _t6_finish_makebase.py <2F|3-13F|14F|15F> [THIN] [WPX]
输出: zip/_t6_finish_<floor>_base.png  (打样, 满意后 copy 覆盖 T6_<floor>_base.png)
"""
import sys, io, time, math, json
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
from ezdxf.math import Matrix44
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection

BASE = r"C:\监控管理max-shell\building_model"
FLOORS = {
    "2F":    dict(dxf=r"_dwg_t6_out\T6_2F.dxf",     X0=6800.0,  Y0=-90900.0, W=48700.0, H=18800.0),
    "3-13F": dict(dxf=r"_dwg_t6_out\T6_3-13F.dxf",  X0=8500.0,  Y0=-94500.0, W=51000.0, H=20000.0),
    "14F":   dict(dxf=r"_dwg_t6_out\T6_14F.dxf",    X0=78500.0, Y0=-94000.0, W=50000.0, H=19500.0),
    "15F":   dict(dxf=r"_dwg_t6_out\T6_15F.dxf",    X0=79000.0, Y0=-94000.0, W=49000.0, H=19200.0),
}
FL = sys.argv[1]
THIN = float(sys.argv[2]) if len(sys.argv) > 2 else 0.32
WPX = int(sys.argv[3]) if len(sys.argv) > 3 else 4000
cfg = FLOORS[FL]
X0, Y0, W, H = cfg["X0"], cfg["Y0"], cfg["W"], cfg["H"]
SRC = BASE + "\\" + cfg["dxf"]
HPX = round(WPX * H / W); DPI = 400
# 帧 BOX + 边距(裁掉堆叠的另一份plan; 用适中边距, Y方向别吃到上簇)
MX, MY = 0.06 * W, 0.10 * H
BOX = (X0 - MX, Y0 - MY, X0 + W + MX, Y0 + H + MY)

# 全要素白名单; 墙类子集(供统计). 家具关键词(确认捕到家具)
KEEP_FULL = ['AR_WALL','建筑墙','FF_WALL-B','新建墙','FF_WALL-A','半高墙','FF_WALL-GLASS','玻璃隔断',
             'AR_CURTAIN','幕墙','AR_WINDOW','原建筑窗','EVTR','FF_STAIRS','AR_STAIRS','楼梯',
             'FF_DOOR','FF_FUR','活动家具','固定','FF_SAN','洁具','FF_FINISH','装饰完成面','Wall','拆除']
WALL_KW = ['AR_WALL','建筑墙','FF_WALL-B','新建墙','AR_CURTAIN','幕墙','AR_WINDOW','EVTR','FF_STAIRS','AR_STAIRS','楼梯']
FUR_KW  = ['FF_FUR','活动家具','FF_SAN','洁具','FF_FINISH','装饰完成面','固定']
DROP    = ['门号','门套','DOOR CASE','标注','DIM','填充']   # 关掉纯文字/填充/标注
def keep(ly):
    if any(d in ly for d in DROP): return None
    if not any(k in ly for k in KEEP_FULL): return None
    return 'wall' if any(k in ly for k in WALL_KW) else ('fur' if any(k in ly for k in FUR_KW) else 'other')

GEOM = ('LINE','LWPOLYLINE','ARC','CIRCLE','POLYLINE','ELLIPSE','SPLINE')
def inb(x,y): return BOX[0]<=x<=BOX[2] and BOX[1]<=y<=BOX[3]
def xf(m,x,y): v=m.transform((x,y,0)); return (v.x,v.y)

full=[]; wall=[]; nfur=0
def seg(a,b,cat):
    global nfur
    if inb(*a) or inb(*b):
        full.append([a,b])
        if cat=='wall': wall.append([a,b])
        if cat=='fur': nfur+=1
def emit(e,m,cat):
    t=e.dxftype()
    try:
        if t=='LINE': seg(xf(m,e.dxf.start.x,e.dxf.start.y),xf(m,e.dxf.end.x,e.dxf.end.y),cat)
        elif t=='LWPOLYLINE':
            ps=[xf(m,p[0],p[1]) for p in e.get_points()]
            if e.closed and len(ps)>2: ps=ps+[ps[0]]
            for i in range(len(ps)-1): seg(ps[i],ps[i+1],cat)
        elif t=='POLYLINE':
            ps=[xf(m,v.dxf.location.x,v.dxf.location.y) for v in e.vertices]
            for i in range(len(ps)-1): seg(ps[i],ps[i+1],cat)
        elif t in ('ARC','CIRCLE'):
            c=e.dxf.center; r=e.dxf.radius
            if t=='ARC':
                a0=e.dxf.start_angle; a1=e.dxf.end_angle
                if a1<=a0: a1+=360
            else: a0,a1=0,360
            steps=max(8,int((a1-a0)/12))
            P=[xf(m,c.x+r*math.cos(math.radians(a0+(a1-a0)*i/steps)),
                  c.y+r*math.sin(math.radians(a0+(a1-a0)*i/steps))) for i in range(steps+1)]
            for i in range(steps): seg(P[i],P[i+1],cat)
        elif t=='ELLIPSE':
            pts=[xf(m,p.x,p.y) for p in e.flattening(0.05)]
            for i in range(len(pts)-1): seg(pts[i],pts[i+1],cat)
        elif t=='SPLINE':
            pts=[xf(m,p[0],p[1]) for p in e.flattening(50)]
            for i in range(len(pts)-1): seg(pts[i],pts[i+1],cat)
    except Exception: pass

def recurse(doc,blk,m,depth=0):
    if depth>9: return
    for e in blk:
        if e.dxftype()=='INSERT':
            try: em=e.matrix44()
            except Exception: continue
            sub=doc.blocks.get(e.dxf.name) if e.dxf.name in doc.blocks else None
            if sub is not None: recurse(doc,sub,m@em,depth+1)
        elif e.dxftype() in GEOM:
            cat=keep(e.dxf.layer)
            if cat: emit(e,m,cat)

t0=time.time()
print(f"[{FL}] loading {cfg['dxf']} ...", flush=True)
doc=ezdxf.readfile(SRC); msp=doc.modelspace()
print(f"  loaded {time.time()-t0:.0f}s, recursing...", flush=True)
recurse(doc,msp,Matrix44())
# 14F/15F 外墙层名是 WALL/CURT(短名, 与 2F/3-13F 的 AR_WALL/幕墙 不同), 主图白名单漏掉 -> 并入前人抽好的
# outeronly 外墙(同世界坐标, 真实闭合幕墙轮廓, 非 concave_hull/morphology 合成)。仅当该层有此文件时生效。
import os
outer_p = BASE + rf"\_dwg_t6_out\T6_{FL}_outeronly.dxf"
n_outer = 0
if os.path.exists(outer_p):
    od = ezdxf.readfile(outer_p)
    for e in od.modelspace().query('LINE'):
        a = (e.dxf.start.x, e.dxf.start.y); b = (e.dxf.end.x, e.dxf.end.y)
        if inb(*a) or inb(*b):
            full.append([a, b]); wall.append([a, b]); n_outer += 1
    print(f"  + outeronly 外墙并入 {n_outer} 段 (T6_{FL}_outeronly.dxf)")
print(f"  full segs={len(full)}  wall segs={len(wall)}  furniture segs={nfur}  ({time.time()-t0:.0f}s)")

# ★ 复刻金标准 T4-3F 生产配方(_t4_gen_compose.py): 全要素细线 + 墙dilate(+WD,保持细双线) + 外墙环(RE)。
# 不做 poché 填实(那会把墙搞胖, 方向错)。在金标准同分辨率(≈9.5mm/px)渲, 线才同样精细。
import numpy as np
from PIL import Image
from scipy import ndimage
import io as _io
WD = int(sys.argv[4]) if len(sys.argv) > 4 else 1    # 墙线加粗 dilate px(金标准=1, 仅微加重, 仍细双线)
RE = int(sys.argv[5]) if len(sys.argv) > 5 else 8    # 外墙环厚 px(金标准=8@9.5mm/px); 0=不加环

def render_gray(segs, lw):
    fig = plt.figure(figsize=(WPX/DPI, HPX/DPI), dpi=DPI)
    ax = fig.add_axes([0, 0, 1, 1]); ax.set_xlim(X0, X0 + W); ax.set_ylim(Y0, Y0 + H); ax.axis('off')
    ax.add_collection(LineCollection(segs, colors='black', linewidths=lw, antialiaseds=True))
    buf = _io.BytesIO(); fig.savefig(buf, dpi=DPI, facecolor='white', format='png'); plt.close(fig); buf.seek(0)
    return np.array(Image.open(buf).convert('L'))

fullm = render_gray(full, THIN) < 128
wallm = render_gray(wall, THIN) < 128
mwall = ndimage.binary_dilation(wallm, iterations=WD) if WD > 0 else wallm
# footprint(全要素图闭合取最大连通块) -> 外墙环
CL = 120; hor = np.ones((1, CL), bool); ver = np.ones((CL, 1), bool)
foot = ndimage.binary_fill_holes(ndimage.binary_closing(fullm, structure=hor) | ndimage.binary_closing(fullm, structure=ver) | fullm)
lab, n = ndimage.label(foot)
if n > 0:
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1)); foot = (lab == (np.argmax(sizes) + 1))
ring = (foot ^ ndimage.binary_erosion(foot, iterations=RE)) if RE > 0 else np.zeros_like(foot)
outimg = np.full(fullm.shape, 255, np.uint8)
outimg[fullm] = 0; outimg[mwall] = 0; outimg[ring] = 0
outimg[~ndimage.binary_dilation(foot, iterations=30)] = 255   # footprint 外白化(去详图碎线)
out = BASE + rf"\zip\_t6_finish_{FL}_base.png"
Image.fromarray(outimg, 'L').save(out)
print(f"saved {out}  {WPX}x{HPX}  thin={THIN} WD={WD} RE={RE}  ring_px={int(ring.sum())}  total {time.time()-t0:.0f}s")
