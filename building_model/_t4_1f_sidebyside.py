# -*- coding: utf-8 -*-
"""并排对比: 金标准 style_T1_5F.jpeg  vs  T4 2号楼 1F 本次打样底图. -> _t4_1f_vs_style.png"""
import sys, io
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
from PIL import Image, ImageDraw, ImageFont
BR = r"C:\监控管理max-shell"
B = BR + r"\building_model"
style = Image.open(BR + r"\style_T1_5F.jpeg").convert('RGB')
t4 = Image.open(B + r"\zip\T4_1F_base.png").convert('RGB')
Ht = 1500
def fit(im):
    w, h = im.size; nw = int(w * Ht / h); return im.resize((nw, Ht))
s2 = fit(style); t2 = fit(t4)
gap, top = 60, 90
W = s2.width + t2.width + gap * 3
H = Ht + top + 40
canvas = Image.new('RGB', (W, H), (245, 246, 248))
canvas.paste(s2, (gap, top)); canvas.paste(t2, (gap * 2 + s2.width, top))
dr = ImageDraw.Draw(canvas)
try: f = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 34)
except Exception: f = ImageFont.load_default()
dr.text((gap, 30), "金标准 · style_T1_5F(T1精装全要素风)", fill=(20, 30, 50), font=f)
dr.text((gap * 2 + s2.width, 30), "T4 · 2号楼 1F 本次打样(全要素+外墙醒目环)", fill=(20, 80, 40), font=f)
# 分隔竖线
dr.line([(gap * 2 + s2.width - gap // 2, top), (gap * 2 + s2.width - gap // 2, top + Ht)], fill=(200, 205, 210), width=2)
canvas.save(B + r"\_t4_1f_vs_style.png")
print("并排对比 _t4_1f_vs_style.png", canvas.size)
