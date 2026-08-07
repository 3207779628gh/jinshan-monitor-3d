# -*- coding: utf-8 -*-
"""T4 1F 量化验证: footprint(全要素图闭合->填洞->最大连通块) 逐摄像头 点-在-内. 真出墙=0 才过."""
import numpy as np, sys, io, json
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
from PIL import Image
from scipy import ndimage
B = r"C:\监控管理max-shell\building_model"
FULL = B + r"\zip\_t4_1f_full.png"
CAMJ = B + r"\zip\T4_1F_cam_symbols.json"
META = json.load(open(B + r"\zip\T4_1F_meta.json", encoding='utf-8'))
W, H = META['W'], META['H']
im = np.array(Image.open(FULL).convert('L')); PH, PW = im.shape
MM = W / PW
mf = im < 200
CL = 60
hor = np.ones((1, CL), bool); ver = np.ones((CL, 1), bool)
closed = (ndimage.binary_closing(mf, structure=hor) & ndimage.binary_closing(mf, structure=ver)) | mf
foot = ndimage.binary_fill_holes(closed)
lab, n = ndimage.label(foot)
if n > 0:
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1)); foot = (lab == (np.argmax(sizes) + 1))
dist_out = ndimage.distance_transform_edt(~foot)
def topx(tx, ty): return int(round(tx / W * PW)), int(round(ty / H * PH))
cams = json.load(open(CAMJ, encoding='utf-8'))['cameras']
inside = 0; out = []
for c in cams:
    px, py = topx(c['x'], c['y'])
    if 0 <= px < PW and 0 <= py < PH and foot[py, px]:
        inside += 1
    else:
        dmm = dist_out[py, px] * MM if (0 <= px < PW and 0 <= py < PH) else 9999
        out.append((c['label'], round(dmm)))
print(f"[T4 1F] footprint {100*foot.sum()/(PH*PW):.0f}% | 共{len(cams)}: 墙内{inside} 出墙{len(out)}")
if out:
    print("  出墙(标签,离footprint边mm):", sorted(out, key=lambda t: -t[1]))
allnear = all(d < 1200 for _, d in out)
g = "✅ 通过(0出墙)" if not out else ("⚠️ 出墙但都<1200mm贴墙(可接受)" if allnear else "❌ 未通过, 配准复查")
print(">>>", g)
