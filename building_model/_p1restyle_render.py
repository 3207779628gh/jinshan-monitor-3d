# -*- coding: utf-8 -*-
"""
P1 restyle 通用渲染(参数化楼层): python _p1restyle_render.py FL [WPX] [THIN] [BOLD]
帧从 p1_frames.json[FL] 读(权威渲染窗口,与既有 cam/room 一致)。统一 WPX=4000 宽 → 各层外墙视觉粗细一致。
"""
import sys, io, time, json, math
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection

BASE = r"C:\监控管理max-shell\building_model"
FL = sys.argv[1]
WPX = int(sys.argv[2]) if len(sys.argv) > 2 else 4000
THIN = float(sys.argv[3]) if len(sys.argv) > 3 else 0.30
# 用户 2026-07-03: 禁止外墙加粗。墙线与家具线同粗(BOLD 默认=THIN), 外墙靠真实最外圈闭合线体现(见 T4_3F_base.png)。
BOLD = float(sys.argv[4]) if len(sys.argv) > 4 else THIN
DPI = 400
MAXDIAG, MINDIAG = 22000, 2000

fr = json.load(open(BASE + r"\p1_frames.json", encoding='utf-8'))[FL]
X0, Y0, W, H = fr['X0'], fr['Y0'], fr['W'], fr['H']
HPX = round(WPX * H / W)

def load_segs(path, drop_long_diag=False):
    doc = ezdxf.readfile(path); segs = []; dropped = 0
    for e in doc.modelspace().query('LINE'):
        s = e.dxf.start; t = e.dxf.end
        if drop_long_diag:
            dx = abs(t.x - s.x); dy = abs(t.y - s.y)
            if math.hypot(dx, dy) > MAXDIAG and min(dx, dy) > MINDIAG:
                dropped += 1; continue
        segs.append([(s.x, s.y), (t.x, t.y)])
    if drop_long_diag and dropped: print(f"  dropped {dropped} long-diagonal strays")
    return segs

t0 = time.time()
full = load_segs(BASE + rf"\_p1restyle_{FL}_full.dxf", drop_long_diag=True)
wall = load_segs(BASE + rf"\_p1restyle_{FL}_walls.dxf")
print(f"[{FL}] full={len(full)} wall={len(wall)}  frame X0={X0} Y0={Y0} W={W} H={H}  ({time.time()-t0:.0f}s)")

fig = plt.figure(figsize=(WPX / DPI, HPX / DPI), dpi=DPI)
ax = fig.add_axes([0, 0, 1, 1]); ax.set_xlim(X0, X0 + W); ax.set_ylim(Y0, Y0 + H); ax.axis('off')
ax.add_collection(LineCollection(full, colors='black', linewidths=THIN))
ax.add_collection(LineCollection(wall, colors='black', linewidths=BOLD))
out = BASE + rf"\zip\_p1restyle_{FL}_base.png"
fig.savefig(out, dpi=DPI, facecolor='white'); plt.close(fig)
print(f"[{FL}] saved {out}  {WPX}x{HPX}  thin={THIN} bold={BOLD}  total {time.time()-t0:.0f}s")
