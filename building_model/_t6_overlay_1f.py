# -*- coding: utf-8 -*-
"""叠加校验图: base.png + 摄像头(按state上色, design_tokens) + 房间名(微软雅黑) + footprint边界.
   输出 _t6_1f_check.png 供肉眼确认: 外墙闭合/摄像头墙内/房间名落房内."""
import numpy as np, sys, io, json
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage
B=r"C:\监控管理max-shell\building_model"
META=json.load(open(B+r"\zip\T6_1F_meta.json",encoding='utf-8')); W,H=META['W'],META['H']
TOK=json.load(open(B+r"\design_tokens.json",encoding='utf-8'))
SC=TOK['camera']['state_color']
im=Image.open(B+r"\zip\T6_1F_base.png").convert('RGB'); PW,PH=im.size
dr=ImageDraw.Draw(im)
def topx(tx,ty): return tx/W*PW, ty/H*PH
# footprint 边界(蓝细线)
arr=np.array(im.convert('L')); walls=arr<128
foot=ndimage.binary_erosion(ndimage.binary_fill_holes(ndimage.binary_dilation(walls,iterations=22)),iterations=22)
lab,n=ndimage.label(foot)
if n>0:
    sizes=ndimage.sum(np.ones_like(lab),lab,range(1,n+1)); foot=(lab==(np.argmax(sizes)+1))
edge=foot^ndimage.binary_erosion(foot,iterations=2)
ys,xs=np.where(edge)
for x,y in zip(xs[::3],ys[::3]): im.putpixel((int(x),int(y)),(120,170,255))
# 房间名(已在安防帧, 微软雅黑)
try: rooms=json.load(open(B+r"\zip\T6_1F_rooms.json",encoding='utf-8'))
except: rooms=[]
try: rfont=ImageFont.truetype(TOK['room_label']['font_static'],26)
except: rfont=ImageFont.load_default()
rcol=tuple(int(TOK['room_label']['fill'][i:i+2],16) for i in (1,3,5))
for r in rooms:
    x,y=topx(r['x'],r['y'])
    dr.text((x,y),r['n'],fill=rcol,font=rfont,anchor='mm',
            stroke_width=3,stroke_fill=(255,255,255))
# 摄像头
cams=json.load(open(B+r"\zip\T6_1F_cam_symbols.json",encoding='utf-8'))['cameras']
try: font=ImageFont.truetype(TOK['room_label']['font_static'],20)
except: font=ImageFont.load_default()
for c in cams:
    x,y=topx(c['x'],c['y']); col=SC.get(c['state'],SC['unknown'])
    rgb=tuple(int(col[i:i+2],16) for i in (1,3,5))
    r=9
    dr.ellipse([x-r,y-r,x+r,y+r],fill=rgb,outline=(255,255,255),width=2)
    dr.text((x+11,y-9),c['label'].replace('1F-',''),fill=rgb,font=font)
im.save(B+r"\_t6_1f_check.png")
print("校验图 _t6_1f_check.png", im.size, "| 摄像头",len(cams),"房间名",len(rooms))
