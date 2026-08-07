# -*- coding: utf-8 -*-
"""
T1 新底图(1F/4F/5F) vs 金标准 T4-3F 同比例墙线对比图: 各自按 mm/px 归一化裁同物理尺寸的墙区,
放大到同像素密度并排, 证明细线程度一致(不是原生像素尺度乱看)。
"""
import json, os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
GOLD = r"C:\监控管理max-shell\building_model\standards\visual\style_T4_3F.png"
GOLD_META = json.load(open(r"C:\监控管理max-shell\building_model\zip\T4_3F_meta.json"))
GOLD_MMPP = GOLD_META['W'] / Image.open(GOLD).size[0]

FLOORS = {
    "1F": dict(img=HERE + r"\zip\_t1restyle_1F_base.png", W=102000.0),
    "4F": dict(img=HERE + r"\zip\_t1restyle_4F_base.png", W=84028.0),
    "5F": dict(img=HERE + r"\zip\_t1restyle_5F_base.png", W=81339.0),
}

CROP_MM = 6000  # 裁 6m x 6m 的物理窗口做对比(墙线粗细一眼可辨)
UP = 6  # 放大倍数, 让线宽差异更明显

def crop_at_mm_center(path, mmpp, cx_frac, cy_frac, crop_mm, up):
    im = Image.open(path).convert('L')
    w, h = im.size
    crop_px = int(crop_mm / mmpp)
    cx, cy = int(w * cx_frac), int(h * cy_frac)
    x0, y0 = max(0, cx - crop_px // 2), max(0, cy - crop_px // 2)
    x1, y1 = min(w, x0 + crop_px), min(h, y0 + crop_px)
    c = im.crop((x0, y0, x1, y1))
    return c.resize((c.width * up, c.height * up), Image.NEAREST).convert('RGB')

# 金标准: 用同样的"墙线密度最高窗口"逻辑选取有代表性的密集墙区
import numpy as np
from scipy import ndimage
_gim = Image.open(GOLD).convert('L')
_ga = np.array(_gim)
_gblack = _ga < 128
_gcrop_px = int(CROP_MM / GOLD_MMPP)
_gdensity = ndimage.uniform_filter(_gblack.astype(np.float32), size=max(8, _gcrop_px // 6))
_gpy, _gpx = np.unravel_index(np.argmax(_gdensity), _gdensity.shape)
gold_crop = crop_at_mm_center(GOLD, GOLD_MMPP, _gpx / _ga.shape[1], _gpy / _ga.shape[0], CROP_MM, UP)

panels = [("金标准 T4-3F", gold_crop)]
for fl, cfg in FLOORS.items():
    im = Image.open(cfg['img'])
    mmpp = cfg['W'] / im.size[0]
    # 找墙线密度最高的窗口(而非全部黑像素中位数, 避免落在空区/走廊/家具稀疏处)
    import numpy as np
    from scipy import ndimage
    a = np.array(im.convert('L'))
    black = a < 128
    crop_px = int(CROP_MM / mmpp)
    # 下采样统计密度, 找一个 crop_px 窗口内黑像素最多的位置
    density = ndimage.uniform_filter(black.astype(np.float32), size=max(8, crop_px // 6))
    py, px = np.unravel_index(np.argmax(density), density.shape)
    cx_frac, cy_frac = px / a.shape[1], py / a.shape[0]
    crop = crop_at_mm_center(cfg['img'], mmpp, cx_frac, cy_frac, CROP_MM, UP)
    panels.append((f"T1-{fl} 新底图(mm/px={mmpp:.2f})", crop))

GAP, PADTOP = 30, 60
TH = max(p[1].height for p in panels)
def lh(im):
    return im.resize((round(im.width * TH / im.height), TH), Image.LANCZOS)
ims = [(t, lh(im)) for t, im in panels]
Wt = sum(im.width for _, im in ims) + GAP * (len(ims) + 1)
Ht = TH + PADTOP + GAP
cv = Image.new('RGB', (Wt, Ht), 'white')
try:
    font = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 26)
except Exception:
    font = ImageFont.load_default()
d = ImageDraw.Draw(cv)
x = GAP
for t, im in ims:
    cv.paste(im, (x, PADTOP))
    d.text((x, 20), t, fill='black', font=font)
    d.rectangle([x - 1, PADTOP - 1, x + im.width, PADTOP + TH], outline='#999999')
    x += im.width + GAP
out = HERE + r"\building_model\检验图\T1\T1_墙线归一化对比_vs金标准.png" if False else HERE + r"\检验图\T1\T1_墙线归一化对比_vs金标准.png"
cv.save(out)
print("saved ->", out, cv.size)
