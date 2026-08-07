# -*- coding: utf-8 -*-
"""
T1 收尾通用验收(照抄 _t6_finish_verify.py 套路, 适配 T1 坐标系):
(1) footprint 出墙量化  (2) 叠 cam+rooms 校验图(房名黑)  (3) 旧|新|金标准T4-3F 三联对比。
T1 的 rooms/cam_symbols 坐标已是"frame 内、y 从顶向下(图像convention)"的直存值(0..W,0..H),
直接 x/W*PW, y/H*PH 映射, 不需要再翻转(已用 build_cam.py: ty=Y1M-my 存好)。
用法: python _t1restyle_verify.py <1F|4F|5F> [DIL]
输出: zip/_t1restyle_<FL>_check.png , zip/_t1restyle_<FL>_compare.png
"""
import sys, io, json, os
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.patheffects as pe
plt.rcParams['font.sans-serif'] = ['Microsoft YaHei']; plt.rcParams['axes.unicode_minus'] = False

MAIN = r"C:\监控管理max-shell\building_model"   # 只读源(cam/rooms/meta/gold 都在这)
HERE = os.path.dirname(os.path.abspath(__file__))  # 本 worktree, 产物写这里

FL = sys.argv[1].upper()
DIL = int(sys.argv[2]) if len(sys.argv) > 2 else 22

NEW = HERE + rf"\zip\_t1restyle_{FL}_base.png"
GOLD = r"C:\监控管理max-shell\building_model\standards\visual\style_T4_3F.png"
# 旧底图(若存在,用于三联对比的"旧"一栏; 没有就退回用新图自身占位说明"无旧图")
OLD_CANDIDATES = [MAIN + rf"\zip\T1_{FL}_base.png", MAIN + rf"\zip\T1_{FL}_base_OLD_backup.png"]
OLD = next((p for p in OLD_CANDIDATES if os.path.exists(p)), NEW)

meta = json.load(open(MAIN + rf"\zip\T1_{FL}_meta.json", encoding='utf-8')) if FL != "1F" else None
if FL == "1F":
    # 1F 无 meta.json(SVG 时代遗留), 用 makebase 脚本里钉死的窗口
    W, H = 102000.0, 72000.0
else:
    W, H = meta['W'], meta['H']

cam_raw = json.load(open(MAIN + rf"\zip\T1_{FL}_cam_symbols.json", encoding='utf-8'))
cam_list = cam_raw['cameras'] if isinstance(cam_raw, dict) else cam_raw
# 1F 是旧格式(cx/cy + svg path d), 4F/5F 是新格式(x/y); 统一成 x/y 供下游使用
cams = []
for c in cam_list:
    cx = c.get('x', c.get('cx')); cy = c.get('y', c.get('cy'))
    cams.append({**c, 'x': cx, 'y': cy})
try:
    rooms = json.load(open(MAIN + rf"\zip\T1_{FL}_rooms.json", encoding='utf-8'))
except Exception:
    rooms = []
STATE_COL = {'online': '#22c55e', 'offline': '#9ca3af', 'reserved': '#f59e0b', 'unknown': '#6b7280'}

def footprint(png, dil):
    im = np.array(Image.open(png).convert('L')); wall = im < 128
    d = ndimage.binary_dilation(wall, iterations=dil); f = ndimage.binary_fill_holes(d)
    e = ndimage.binary_erosion(f, iterations=max(1, dil - 4))
    lab, n = ndimage.label(e)
    if n == 0: return e
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
    return lab == (np.argmax(sizes) + 1)

fp = footprint(NEW, DIL); PH, PW = fp.shape
MM = W / PW
dist_out = ndimage.distance_transform_edt(~fp)
out = 0; bad = []
for c in cams:
    px = int(c['x'] / W * PW); py = int(c['y'] / H * PH)
    ins = 0 <= px < PW and 0 <= py < PH and fp[py, px]
    if not ins:
        out += 1
        d = dist_out[py, px] * MM if (0 <= px < PW and 0 <= py < PH) else 999999
        bad.append((c.get('label'), c.get('place', ''), c['x'], c['y'], round(d)))
print(f"=== [T1-{FL}] footprint 出墙量化 (DIL={DIL}) ===")
print(f"  {len(cams)}摄像头  出墙={out} ({100*out//max(1,len(cams))}%)  footprint%={100*fp.sum()/fp.size:.0f}")
for b in sorted(bad, key=lambda t: -t[4])[:15]:
    print(f"    出墙 label={b[0]} {b[1]} tx=({b[2]},{b[3]}) 离墙{b[4]}mm")

# ---- check 叠图 ----
im = Image.open(NEW).convert('RGB'); PWc, PHc = im.size
fig = plt.figure(figsize=(PWc/300, PHc/300), dpi=300); ax = fig.add_axes([0, 0, 1, 1]); ax.imshow(im); ax.axis('off')
for c in cams:
    ax.plot(c['x']/W*PWc, c['y']/H*PHc, 'o', ms=5, mfc=STATE_COL.get(c.get('state'), '#6b7280'), mec='black', mew=0.4, zorder=5)
for r in rooms:
    ax.text(r['x']/W*PWc, r['y']/H*PHc, r['n'], fontsize=4.2, color='#000000', ha='center', va='center',
            zorder=6, path_effects=[pe.withStroke(linewidth=1.0, foreground='white')])
chk = HERE + rf"\zip\_t1restyle_{FL}_check.png"
fig.savefig(chk, dpi=300, facecolor='white'); plt.close(fig)
print(f"  saved check -> {chk}")

# ---- 三联对比 ----
TH, GAP, PADTOP = 1200, 40, 70
titles = [f"旧 T1-{FL} base", f"新 (全要素·细线·{len(rooms)}房名·{len(cams)}点位)", "金标准 style_T4_3F"]
def lh(p):
    x = Image.open(p).convert('RGB'); return x.resize((round(x.width*TH/x.height), TH), Image.LANCZOS)
ims = [lh(OLD), lh(chk), lh(GOLD)]
Wt = sum(i.width for i in ims) + GAP*(len(ims)+1); Ht = TH + PADTOP + GAP
cv = Image.new('RGB', (Wt, Ht), 'white')
try: font = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 30)
except Exception: font = ImageFont.load_default()
d = ImageDraw.Draw(cv); x = GAP
for im2, t in zip(ims, titles):
    cv.paste(im2, (x, PADTOP)); d.text((x, 24), t, fill='black', font=font)
    d.rectangle([x-1, PADTOP-1, x+im2.width, PADTOP+TH], outline='#cccccc'); x += im2.width + GAP
cmp = HERE + rf"\zip\_t1restyle_{FL}_compare.png"
cv.save(cmp); print(f"  saved compare -> {cmp}  {cv.size}")
