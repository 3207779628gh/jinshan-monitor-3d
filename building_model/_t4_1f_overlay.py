# -*- coding: utf-8 -*-
"""T4 1F 校验图: base(全要素+外墙环) + 摄像头(design_tokens上色) + 房间名(微软雅黑) + footprint蓝边.
   肉眼三连: 外墙完整闭合 / 房间名落房内 / 摄像头墙内. -> _t4_1f_check.png"""
import numpy as np, sys, io, json
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage
B = r"C:\监控管理max-shell\building_model"
META = json.load(open(B + r"\zip\T4_1F_meta.json", encoding='utf-8')); W, H = META['W'], META['H']
TOK = json.load(open(B + r"\design_tokens.json", encoding='utf-8'))
SC = TOK['camera']['state_color']
base = Image.open(B + r"\zip\T4_1F_base.png").convert('RGB'); PW, PH = base.size
# footprint 蓝边(用全要素图)
full = np.array(Image.open(B + r"\zip\_t4_1f_full.png").convert('L')); mf = full < 200
CL = 60
hor = np.ones((1, CL), bool); ver = np.ones((CL, 1), bool)
closed = (ndimage.binary_closing(mf, structure=hor) & ndimage.binary_closing(mf, structure=ver)) | mf
foot = ndimage.binary_fill_holes(closed)
lab, n = ndimage.label(foot)
if n > 0:
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1)); foot = (lab == (np.argmax(sizes) + 1))
edge = foot ^ ndimage.binary_erosion(foot, iterations=2)
ov = np.array(base); ov[edge] = [40, 120, 255]; base = Image.fromarray(ov)
dr = ImageDraw.Draw(base)
def topx(tx, ty): return tx / W * PW, ty / H * PH
# 房间名
rooms = json.load(open(B + r"\zip\T4_1F_rooms.json", encoding='utf-8'))
try: rfont = ImageFont.truetype(TOK['room_label']['font_static'], 26)
except Exception: rfont = ImageFont.load_default()
rcol = tuple(int(TOK['room_label']['fill'][i:i + 2], 16) for i in (1, 3, 5))
for r in rooms:
    x, y = topx(r['x'], r['y'])
    dr.text((x, y), r['n'], fill=rcol, font=rfont, anchor='mm', stroke_width=3, stroke_fill=(255, 255, 255))
# 摄像头
cams = json.load(open(B + r"\zip\T4_1F_cam_symbols.json", encoding='utf-8'))['cameras']
try: cfont = ImageFont.truetype(TOK['room_label']['font_static'], 20)
except Exception: cfont = ImageFont.load_default()
for c in cams:
    x, y = topx(c['x'], c['y']); col = SC.get(c['state'], SC['unknown'])
    rgb = tuple(int(col[i:i + 2], 16) for i in (1, 3, 5)); rr = 13
    dr.ellipse([x - rr, y - rr, x + rr, y + rr], fill=rgb, outline=(255, 255, 255), width=3)
    dr.text((x + 15, y - 11), c['label'].replace('1F-', ''), fill=rgb, font=cfont, stroke_width=2, stroke_fill=(255, 255, 255))
base.save(B + r"\_t4_1f_check.png")
base.resize((PW // 2, PH // 2)).save(B + r"\_t4_1f_check_small.png")
print("校验图 _t4_1f_check.png", base.size, "| 摄像头", len(cams), "房间名", len(rooms), "footprint", f"{100*foot.sum()/(PH*PW):.0f}%")
