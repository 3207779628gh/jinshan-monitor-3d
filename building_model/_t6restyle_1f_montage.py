# -*- coding: utf-8 -*-
"""T6 restyle 1F 三联对比: 旧线上纯墙 | 新全要素+房名+点(全线细线) | 金标准 style_T4_3F"""
import sys, io
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
from PIL import Image, ImageDraw, ImageFont
BASE = r"C:\监控管理max-shell\building_model"
OLD = BASE + r"\zip\_t6_1f_base_OLD_backup.png"   # 线上旧底图快照(纯墙·无房名)
NEW = BASE + r"\zip\_t6restyle_1F_check.png"
GOLD = r"C:\监控管理max-shell\building_model\standards\visual\style_T4_3F.png"  # 新金标准(纯细线全要素·外墙不加粗)
OUT = BASE + r"\zip\_t6restyle_1F_compare.png"
TH, GAP, PADTOP = 1200, 40, 70
titles = ["旧 T6-1F base (线上·纯墙·无房名)", "新 (全要素·全线细线·外墙不加粗·25房名·28点位)", "金标准 style_T4_3F"]
def load_h(p, th):
    im = Image.open(p).convert('RGB'); return im.resize((round(im.width * th / im.height), th), Image.LANCZOS)
ims = [load_h(p, TH) for p in (OLD, NEW, GOLD)]
Wt = sum(i.width for i in ims) + GAP * (len(ims) + 1); Ht = TH + PADTOP + GAP
canvas = Image.new('RGB', (Wt, Ht), 'white')
try: font = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 30)
except Exception: font = ImageFont.load_default()
d = ImageDraw.Draw(canvas); x = GAP
for im, t in zip(ims, titles):
    canvas.paste(im, (x, PADTOP)); d.text((x, 24), t, fill='black', font=font)
    d.rectangle([x-1, PADTOP-1, x+im.width, PADTOP+TH], outline='#cccccc'); x += im.width + GAP
canvas.save(OUT); print("saved", OUT, canvas.size)
