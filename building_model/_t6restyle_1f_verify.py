# -*- coding: utf-8 -*-
"""
T6 restyle 1F 校验:
  1) footprint 出墙量化 (新 base vs 旧 base)
  2) 叠既有 cam(28) + 旁置 rooms(25) 到新 base -> _t6restyle_1F_check.png
坐标零改动: cam/room 的 x/y 都是 tx 帧 (0..W, 0..H), px=x/W*PW, py=y/H*PH。
房间名按 design-system §7: 纯黑 #000000 常规字重 + 细白描边。
用法: python _t6restyle_1f_verify.py [DIL]
"""
import sys, io, json
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import numpy as np
from PIL import Image
from scipy import ndimage
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.patheffects as pe
plt.rcParams['font.sans-serif'] = ['Microsoft YaHei']
plt.rcParams['axes.unicode_minus'] = False

BASE = r"C:\监控管理max-shell\building_model"
W, H = 73000.0, 31000.0
DIL = int(sys.argv[1]) if len(sys.argv) > 1 else 50
NEW = BASE + r"\zip\_t6restyle_1F_base.png"
OLD = BASE + r"\zip\T6_1F_base.png"
WALLPNG = BASE + r"\zip\_t6restyle_1F_wallmask.png"   # 纯墙图供 footprint (由 render 另出, 若无则退回 base)
cams = json.load(open(BASE + r"\zip\T6_1F_cam_symbols.json", encoding='utf-8'))['cameras']
try:
    rooms = json.load(open(BASE + r"\zip\_t6restyle_1F_rooms.json", encoding='utf-8'))
except Exception:
    rooms = []
STATE_COL = {'online': '#22c55e', 'offline': '#9ca3af', 'reserved': '#f59e0b', 'unknown': '#6b7280'}

def footprint(png, dil):
    im = np.array(Image.open(png).convert('L'))
    wall = im < 128
    d = ndimage.binary_dilation(wall, iterations=dil)
    f = ndimage.binary_fill_holes(d)
    e = ndimage.binary_erosion(f, iterations=max(1, dil - 4))
    lab, n = ndimage.label(e)
    if n == 0: return e
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
    return lab == (np.argmax(sizes) + 1)

def count_out(png, dil):
    fp = footprint(png, dil); PH, PW = fp.shape
    out = 0; bad = []
    for c in cams:
        px = int(c['x'] / W * PW); py = int(c['y'] / H * PH)
        inside = 0 <= px < PW and 0 <= py < PH and fp[py, px]
        if not inside:
            out += 1; bad.append((c['n'], c.get('place', ''), c['x'], c['y']))
    return out, len(cams), int(fp.sum()), bad

import os
src_fp = WALLPNG if os.path.exists(WALLPNG) else NEW
print(f"=== footprint 出墙量化 (DIL={DIL}, footprint源={os.path.basename(src_fp)}) ===")
out, tot, fpx, bad = count_out(src_fp, DIL)
print(f"新 restyle : {tot}摄像头  出墙={out} ({100*out//tot}%)  footprint像素={fpx}")
for b in bad[:30]: print(f"    出墙 n={b[0]} {b[1]} tx=({b[2]},{b[3]})")
try:
    o2, t2, f2, _ = count_out(OLD, DIL)
    print(f"旧 base    : {t2}摄像头  出墙={o2} ({100*o2//t2}%)  footprint像素={f2}")
except Exception as ex:
    print("旧 base 量化跳过:", ex)

# ---- check 叠图 ----
im = Image.open(NEW).convert('RGB'); PW, PH = im.size
fig = plt.figure(figsize=(PW / 300, PH / 300), dpi=300)
ax = fig.add_axes([0, 0, 1, 1]); ax.imshow(im); ax.axis('off')
for c in cams:
    px = c['x'] / W * PW; py = c['y'] / H * PH
    ax.plot(px, py, 'o', ms=5, mfc=STATE_COL.get(c.get('state'), '#6b7280'),
            mec='black', mew=0.4, zorder=5)
for r in rooms:
    px = r['x'] / W * PW; py = r['y'] / H * PH
    ax.text(px, py, r['n'], fontsize=4.2, color='#000000', ha='center', va='center', zorder=6,
            path_effects=[pe.withStroke(linewidth=1.0, foreground='white')])
outp = BASE + r"\zip\_t6restyle_1F_check.png"
fig.savefig(outp, dpi=300, facecolor='white'); plt.close(fig)
print(f"\nsaved check -> {outp}")
