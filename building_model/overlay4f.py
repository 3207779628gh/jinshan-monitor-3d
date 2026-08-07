# -*- coding: utf-8 -*-
"""4F静态校验图: 底图+房间名+摄像头, 全部颜色/尺寸读自 design_tokens.json(单一真相源)."""
import numpy as np, sys, io, json
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
from PIL import Image, ImageDraw, ImageFont
TOK=json.load(open('design_tokens.json',encoding='utf-8'))
def hx(h): h=h.lstrip('#'); return tuple(int(h[i:i+2],16) for i in (0,2,4))
RL=TOK['room_label']; CAM=TOK['camera']; SC=CAM['state_color']
im=Image.open('zip/T1-4F_base.png').convert('RGB'); PW,PH=im.size
W,H=84028.0,80530.0; mm2px=PW/W
d=ImageDraw.Draw(im)
def tp(x,y): return x/W*PW, y/H*PH
font=ImageFont.truetype(RL['font_static'], max(12,round(RL['font_size_mm']*mm2px)), index=0)
rfill=hx(RL['fill']); halo=hx(RL['halo']); hw=max(1,round(RL['halo_width_mm']*mm2px*0.3))
for r in json.load(open('zip/T1_4F_rooms.json',encoding='utf-8')):
    px,py=tp(r['x'],r['y']); t=r['n']; w=d.textlength(t,font=font)
    d.text((px-w/2,py-font.size*0.55),t,fill=rfill,font=font,stroke_width=hw,stroke_fill=halo)
rad=max(8,round(CAM['radius_mm']*mm2px)); core=max(3,round(CAM['core_radius_mm']*mm2px))
cams=json.load(open('zip/T1_4F_cam_symbols.json',encoding='utf-8'))['cameras']
for c in cams:
    px,py=tp(c['x'],c['y']); col=hx(SC.get(c['state'],SC['unknown']))
    d.ellipse([px-rad,py-rad,px+rad,py+rad],outline=col,width=max(3,round(CAM['ring_width_mm']*mm2px)),fill=halo)
    d.ellipse([px-core,py-core,px+core,py+core],fill=col)
im.save('T1-4F_B_verify.png'); print("房间名+摄像头(规范色) -> T1-4F_B_verify.png")
im.thumbnail((1500,1500)); im.save('T1-4F_B_small.png')
