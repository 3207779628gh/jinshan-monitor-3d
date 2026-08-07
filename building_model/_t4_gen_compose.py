# -*- coding: utf-8 -*-
"""泛化 compose: full(全要素细黑) + 外墙轮廓环加粗 + footprint外白化. 用法: python _t4_gen_compose.py <FL> [ringErode=8] [wallDil=1]"""
import sys, io, numpy as np
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
from PIL import Image
from scipy import ndimage
import _t4_cfg as CFG
B = CFG.B
FL = sys.argv[1].upper()
RE = int(sys.argv[2]) if len(sys.argv) > 2 else 8
WD = int(sys.argv[3]) if len(sys.argv) > 3 else 1
FULL = f"{B}\\zip\\_t4_{FL.lower()}_full.png"
WALL = f"{B}\\zip\\_t4_{FL.lower()}_wallmask.png"
OUT = f"{B}\\zip\\T4_{FL}_base.png"
full = np.array(Image.open(FULL).convert('L'))
wall = np.array(Image.open(WALL).convert('L'))
m0 = wall < 200
mf = full < 200
# footprint 用全要素图(线最密, 最易桥接闭合外环) + OR大核 -> 实心楼板/回字形中庭都能封
CL = int(sys.argv[4]) if len(sys.argv) > 4 else 120
hor = np.ones((1, CL), bool); ver = np.ones((CL, 1), bool)
closed = ndimage.binary_closing(mf, structure=hor) | ndimage.binary_closing(mf, structure=ver) | mf
foot = ndimage.binary_fill_holes(closed)
lab, n = ndimage.label(foot)
if n > 0:
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1)); foot = (lab == (np.argmax(sizes) + 1))
ring = foot ^ ndimage.binary_erosion(foot, iterations=RE)
mwall = ndimage.binary_dilation(m0, iterations=WD) if WD else m0
out = np.full_like(full, 255)
out[mf] = 0
out[mwall] = 0
out[ring] = 0
keep = ndimage.binary_dilation(foot, iterations=35)
out[~keep] = 255
Image.fromarray(out, 'L').save(OUT)
print(f"[{FL}] 底图: footprint {100*foot.sum()/foot.size:.0f}% | 外墙环px {int(ring.sum())} | 全要素px {int(mf.sum())} -> {OUT}")
