# -*- coding: utf-8 -*-
"""
T6 收尾 通用验收: 对 _t6_finish_<FL>_base.png 做 (1)footprint 出墙量化 (2)叠 cam+rooms 校验图 (3)旧|新|金标准T4-3F 三联。
坐标零改: cam/rooms 用各层现成 zip/T6_<FL>_{cam_symbols,rooms}.json (tx帧 0..W,0..H)。
用法: python _t6_finish_verify.py <2F|3-13F|14F|15F> [DIL]
输出: zip/_t6_finish_<FL>_check.png , zip/_t6_finish_<FL>_compare.png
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

BASE = r"C:\监控管理max-shell\building_model"
FLOORS = {"2F":(48700.0,18800.0),"3-13F":(51000.0,20000.0),"14F":(50000.0,19500.0),"15F":(49000.0,19200.0)}
FL = sys.argv[1]; DIL = int(sys.argv[2]) if len(sys.argv) > 2 else 50
W, H = FLOORS[FL]
NEW = BASE + rf"\zip\_t6_finish_{FL}_base.png"
OLDB = BASE + rf"\zip\_t6_{FL}_base_OLD_backup.png"
OLD = OLDB if os.path.exists(OLDB) else BASE + rf"\zip\T6_{FL}_base.png"
GOLD = r"C:\监控管理max-shell\building_model\standards\visual\style_T4_3F.png"
cams = json.load(open(BASE + rf"\zip\T6_{FL}_cam_symbols.json", encoding='utf-8'))
cams = cams['cameras'] if isinstance(cams, dict) else cams
try: rooms = json.load(open(BASE + rf"\zip\T6_{FL}_rooms.json", encoding='utf-8'))
except Exception: rooms = []
STATE_COL = {'online':'#22c55e','offline':'#9ca3af','reserved':'#f59e0b','unknown':'#6b7280'}

def footprint(png, dil):
    im = np.array(Image.open(png).convert('L')); wall = im < 128
    d = ndimage.binary_dilation(wall, iterations=dil); f = ndimage.binary_fill_holes(d)
    e = ndimage.binary_erosion(f, iterations=max(1, dil - 4))
    lab, n = ndimage.label(e)
    if n == 0: return e
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
    return lab == (np.argmax(sizes) + 1)

fp = footprint(NEW, DIL); PH, PW = fp.shape
out=0; bad=[]
for c in cams:
    px=int(c['x']/W*PW); py=int(c['y']/H*PH)
    ins = 0<=px<PW and 0<=py<PH and fp[py,px]
    if not ins: out+=1; bad.append((c['n'],c.get('place',''),c['x'],c['y']))
print(f"=== [{FL}] footprint 出墙量化 (DIL={DIL}) ===")
print(f"  {len(cams)}摄像头  出墙={out} ({100*out//max(1,len(cams))}%)  footprint像素={int(fp.sum())}")
for b in bad[:30]: print(f"    出墙 n={b[0]} {b[1]} tx=({b[2]},{b[3]})")

# ---- check 叠图 ----
im = Image.open(NEW).convert('RGB'); PWc,PHc = im.size
fig = plt.figure(figsize=(PWc/300,PHc/300),dpi=300); ax=fig.add_axes([0,0,1,1]); ax.imshow(im); ax.axis('off')
for c in cams:
    ax.plot(c['x']/W*PWc, c['y']/H*PHc,'o',ms=5,mfc=STATE_COL.get(c.get('state'),'#6b7280'),mec='black',mew=0.4,zorder=5)
for r in rooms:
    ax.text(r['x']/W*PWc, r['y']/H*PHc, r['n'], fontsize=4.2, color='#000000', ha='center', va='center',
            zorder=6, path_effects=[pe.withStroke(linewidth=1.0, foreground='white')])
chk = BASE + rf"\zip\_t6_finish_{FL}_check.png"
fig.savefig(chk,dpi=300,facecolor='white'); plt.close(fig)
print(f"  saved check -> {chk}")

# ---- 三联对比 ----
TH,GAP,PADTOP = 1200,40,70
titles=[f"旧 T6-{FL} base (线上·纯墙加粗·无家具)", f"新 (全要素·全线细线·外墙不加粗·{len(rooms)}房名·{len(cams)}点位)", "金标准 style_T4_3F"]
def lh(p):
    x=Image.open(p).convert('RGB'); return x.resize((round(x.width*TH/x.height),TH),Image.LANCZOS)
ims=[lh(OLD),lh(chk),lh(GOLD)]
Wt=sum(i.width for i in ims)+GAP*(len(ims)+1); Ht=TH+PADTOP+GAP
cv=Image.new('RGB',(Wt,Ht),'white')
try: font=ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc",30)
except Exception: font=ImageFont.load_default()
d=ImageDraw.Draw(cv); x=GAP
for im2,t in zip(ims,titles):
    cv.paste(im2,(x,PADTOP)); d.text((x,24),t,fill='black',font=font)
    d.rectangle([x-1,PADTOP-1,x+im2.width,PADTOP+TH],outline='#cccccc'); x+=im2.width+GAP
cmp=BASE+rf"\zip\_t6_finish_{FL}_compare.png"
cv.save(cmp); print(f"  saved compare -> {cmp}  {cv.size}")
