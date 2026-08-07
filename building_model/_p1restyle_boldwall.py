# -*- coding: utf-8 -*-
"""
塔楼层(2F/4F/5F)外墙加粗:这些层外墙混在 01底图 层无法按层分离。做法=从渲染出的
【真实墙线】算建筑 footprint(dilate 真实黑线→填洞→取最大连通块),把其【外轮廓描粗】。
这是对真实墙线的加粗+闭合(CLAUDE.md 认可的 png_clean dilate 手法),非 concave_hull 合成假墙。
就地覆盖 zip/_p1restyle_{FL}_base.png。 用法: python _p1restyle_boldwall.py FL [THICK]
"""
import sys, io, json
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
import numpy as np
from PIL import Image
from scipy import ndimage

# ⛔⛔⛔ 已永久禁用 (用户 2026-07-03 明确指令) ⛔⛔⛔
# 错误: 本脚本对底图外墙做加粗后处理, 描的是 footprint 连通块轮廓,
#       会把内墙/内部空腔边界一并描粗, 且 99% 情况根本不该加粗。
# 正确: 底图纯均匀细线渲染, 外墙靠"渲染出的真实最外圈闭合线"体现(见 T4_3F_base.png)。
# 保留本文件仅作错误存档, 禁止再调用。
print("⛔ boldwall 已永久禁用: 禁止对底图外墙做任何加粗后处理。见文件头注释。")
import sys as _sys; _sys.exit(2)

BASE = r"C:\监控管理max-shell\building_model"
FL = sys.argv[1]
THICK = int(sys.argv[2]) if len(sys.argv) > 2 else 11   # 外墙环总粗(px)
fr = json.load(open(BASE + r"\p1_frames.json", encoding='utf-8'))[FL]
W, H = fr['W'], fr['H']
path = BASE + rf"\zip\_p1restyle_{FL}_base.png"

g = np.array(Image.open(path).convert('L')); PH, PW = g.shape
scale = 30.0 * PW / W
# di=桥接膨胀迭代(桥外墙缺口), 先 dilate 后同量 erode 收回 → 外墙位置不变, 加大只增强桥接
di = int(sys.argv[3]) if len(sys.argv) > 3 else max(2, round(8 * scale))
wall = g < 128
# footprint: 膨胀真实墙线→填洞→最大连通块
d = ndimage.binary_dilation(wall, iterations=di)
f = ndimage.binary_fill_holes(d)
lab, n = ndimage.label(f)
if n == 0:
    print(f"[{FL}] no footprint, skip"); sys.exit(0)
sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
foot_full = lab == (np.argmax(sizes) + 1)
# 收回 di 使边界回到真实外墙位置
foot = ndimage.binary_erosion(foot_full, iterations=di)
if foot.sum() == 0:
    foot = foot_full
# 外墙环 = 以真实外墙为中心的粗环(闭合)
t = max(2, THICK // 2)
ring = ndimage.binary_dilation(foot, iterations=t) & ~ndimage.binary_erosion(foot, iterations=t)

out = np.array(Image.open(path).convert('RGB'))
out[ring] = [0, 0, 0]
Image.fromarray(out).save(path)
print(f"[{FL}] 外墙描粗完成 THICK={THICK} ring像素={int(ring.sum())} footprint像素={int(foot.sum())} -> {path}")
