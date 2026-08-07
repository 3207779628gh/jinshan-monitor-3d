# -*- coding: utf-8 -*-
"""合成 T4 1F 底图(style_T1_5F 全要素黑白工程图风):
   full(全要素细黑线, 保留家具/门/楼梯/洁具全细节) + 外墙轮廓环单独加粗(醒目闭合)
   —— 只加粗"外墙环",不动内部(避免核心筒密集墙糊成黑块).
   用法: python _t4_1f_compose.py [ring_erode=8] [wall_dilate=1]"""
import sys, io, numpy as np
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
from PIL import Image
from scipy import ndimage
B = r"C:\监控管理max-shell\building_model"
FULL = B + r"\zip\_t4_1f_full.png"
WALL = B + r"\zip\_t4_1f_wallmask.png"
OUT = B + r"\zip\T4_1F_base.png"
RE = int(sys.argv[1]) if len(sys.argv) > 1 else 8     # 外墙环厚(px, erode 迭代)
WD = int(sys.argv[2]) if len(sys.argv) > 2 else 1     # 内墙轻微加粗(px)

full = np.array(Image.open(FULL).convert('L'))
wall = np.array(Image.open(WALL).convert('L'))
m0 = wall < 200
mf = full < 200

# 外墙轮廓环: 用全要素图(外墙线更连续) -> 大核桥闭合断口 -> 填洞成实心 footprint -> 最大连通块.
# (footprint 只用于提取"外墙环"这一条带; 内部渲染仍来自 full, 不受闭合影响)
CL = 60
hor = np.ones((1, CL), bool); ver = np.ones((CL, 1), bool)
closed = ndimage.binary_closing(mf, structure=hor) & ndimage.binary_closing(mf, structure=ver)
closed = closed | mf
foot = ndimage.binary_fill_holes(closed)
lab, n = ndimage.label(foot)
if n > 0:
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
    foot = (lab == (np.argmax(sizes) + 1))
# 环 = footprint 边界带(内缩 RE), 沿真实外墙轮廓, 粗实闭合
ring = foot ^ ndimage.binary_erosion(foot, iterations=RE)
# 内墙轻微加粗(dilate 小, 不桥接 -> 不糊核心)
mwall = ndimage.binary_dilation(m0, iterations=WD) if WD else m0

out = np.full_like(full, 255)
out[full < 200] = 0     # 全要素细黑线(家具/门/楼梯/洁具全保留)
out[mwall] = 0          # 内墙略加粗, 读作墙
out[ring] = 0           # 外墙轮廓环: 醒目粗实闭合
# footprint 外白化: 裁掉建筑轮廓外的四角详图索引菱形/游离标记(保留外墙+35px余量)
keep = ndimage.binary_dilation(foot, iterations=35)
out[~keep] = 255
Image.fromarray(out, 'L').save(OUT)
print(f"底图合成: footprint {100*foot.sum()/foot.size:.0f}% | 外墙环px {int(ring.sum())} | 全要素px {int((full<200).sum())} | ringErode{RE} wallDil{WD} -> {OUT}")
