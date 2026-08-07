# -*- coding: utf-8 -*-
"""
T6 restyle 1F 渲染: matplotlib 把抽出的 LINE 段渲成底图 PNG。
- 安防帧 X0=129500 Y0=31500 W=73000 H=31000, 像素 4000x1699 (aspect 严格匹配 -> 世界坐标线性映射, 点位零漂移)
- full 全要素细线(THIN), walls 外墙+核心筒+楼梯稍醒目(BOLD, 真墙线加粗不合成)
- 白底纯黑线, 对齐金标准 style_T4_1F 观感
用法: python _t6restyle_1f_render.py [WPX] [THIN] [BOLD]
"""
import sys, io, time
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection

X0, Y0, W, H = 129500.0, 31500.0, 73000.0, 31000.0
WPX = int(sys.argv[1]) if len(sys.argv) > 1 else 4000
THIN = float(sys.argv[2]) if len(sys.argv) > 2 else 0.32
BOLD = float(sys.argv[3]) if len(sys.argv) > 3 else 0.6
HPX = round(WPX * H / W)
DPI = 400
BASE = r"C:\监控管理max-shell\building_model"

def load_segs(path):
    doc = ezdxf.readfile(path); msp = doc.modelspace()
    return [[(e.dxf.start.x, e.dxf.start.y), (e.dxf.end.x, e.dxf.end.y)] for e in msp.query('LINE')]

# 清理安防 BASE 层混入的"外墙主体之外"杂线(顶部室外台阶/挑檐嵌套矩形 + 底部散水/图框引线)。
# 外墙主体 world Y≈[34000,56000]; 顶部无点位区 y>YTOP、底部 y<YBOT 的整段线=杂线, 删除。
# 只清 wall(secubaseonly), 不动 full(家具/门/装饰面)。外墙顶/底边界线仍保留(其一端在主体内)。
YTOP = float(sys.argv[4]) if len(sys.argv) > 4 else 57500.0   # 主体外墙顶≈56000, 超此=戳出杂线
YBOT = float(sys.argv[5]) if len(sys.argv) > 5 else 32900.0   # 主体外墙底≈34000, 低此=散水杂线
XLO, XHI = X0 - 2000, X0 + W + 2000                           # 外墙实体在界内, 延伸出画面的引线删掉
def clean_wall(segs):
    out = []; drop = 0
    for a, b in segs:
        if max(a[1], b[1]) > YTOP or min(a[1], b[1]) < YBOT:
            drop += 1; continue
        if max(a[0], b[0]) > XHI or min(a[0], b[0]) < XLO:
            drop += 1; continue
        out.append([a, b])
    print(f"  clean_wall: dropped {drop} 外部杂线 (YTOP={YTOP} YBOT={YBOT} X[{XLO:.0f},{XHI:.0f}])")
    return out

t0 = time.time()
full = load_segs(BASE + r"\_t6restyle_1F_full.dxf")
wall = clean_wall(load_segs(BASE + r"\_t6restyle_1F_walls.dxf"))
print(f"full segs={len(full)}  wall segs={len(wall)}  ({time.time()-t0:.0f}s)")

# 复刻金标准 T4-3F 配方: 全要素细线 + 墙dilate(+WD, 仍细双线) + 外墙环(RE)。BOLD 参数弃用(墙不再单独加粗)。
import numpy as np
from PIL import Image
from scipy import ndimage
WD, RE = 1, 8
def render_gray(segs, lw):
    fig = plt.figure(figsize=(WPX / DPI, HPX / DPI), dpi=DPI)
    ax = fig.add_axes([0, 0, 1, 1]); ax.set_xlim(X0, X0 + W); ax.set_ylim(Y0, Y0 + H); ax.axis('off')
    ax.add_collection(LineCollection(segs, colors='black', linewidths=lw, antialiaseds=True))
    buf = io.BytesIO(); fig.savefig(buf, dpi=DPI, facecolor='white', format='png'); plt.close(fig); buf.seek(0)
    return np.array(Image.open(buf).convert('L'))
fullm = render_gray(full, THIN) < 128
wallm = render_gray(wall, THIN) < 128
mwall = ndimage.binary_dilation(wallm, iterations=WD)
# 1F 大堂开口大, footprint 闭合尺度要够(否则左半圈不住); 且 1F 安防BASE干净, 不做"外白化"(会误删左半楼层)
CL = 320; hor = np.ones((1, CL), bool); ver = np.ones((CL, 1), bool)
foot = ndimage.binary_fill_holes(ndimage.binary_closing(fullm, structure=hor) | ndimage.binary_closing(fullm, structure=ver) | fullm)
lab, n = ndimage.label(foot)
if n > 0:
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1)); foot = (lab == (np.argmax(sizes) + 1))
ring = foot ^ ndimage.binary_erosion(foot, iterations=RE)
outimg = np.full(fullm.shape, 255, np.uint8)
outimg[fullm] = 0; outimg[mwall] = 0; outimg[ring] = 0
# (不做 footprint 外白化: 1F 大堂 footprint 易漏左半 -> 白化会误删有效楼层)
out = BASE + r"\zip\_t6restyle_1F_base.png"
Image.fromarray(outimg, 'L').save(out)
print(f"saved {out}  {WPX}x{HPX}  thin={THIN} WD={WD} RE={RE}  total {time.time()-t0:.0f}s")
