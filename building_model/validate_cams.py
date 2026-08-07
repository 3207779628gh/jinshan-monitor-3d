# -*- coding: utf-8 -*-
"""通用: 提建筑footprint, 逐摄像头点-在-内判定(质量门)
   用法: py validate_cams.py <floor> <wall_img> <jX0> <jY0> <W> <H>"""
import numpy as np, sys, io, json
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
from PIL import Image
from scipy import ndimage
FL=sys.argv[1]; IMG=sys.argv[2]; jX0,jY0,W,H=map(float,sys.argv[3:7])
ws=json.load(open(f'wall_shift_{FL}.json')); TX,TY=ws['tx'],ws['ty']
im=np.array(Image.open(IMG).convert('L')); PH,PW=im.shape
walls=im<128
foot=ndimage.binary_erosion(ndimage.binary_fill_holes(ndimage.binary_dilation(walls,iterations=22)),iterations=22)
lab,n=ndimage.label(foot)
if n>0:
    sizes=ndimage.sum(np.ones_like(lab),lab,range(1,n+1)); foot=(lab==(np.argmax(sizes)+1))
dist_out=ndimage.distance_transform_edt(~foot); MM=W/PW
def topx(mx,my): return int(round((mx-jX0)/W*PW)), int(round(PH-(my-jY0)/H*PH))
raw=json.load(open(f'raw_cam_{FL}.json',encoding='utf-8'))
out_real=[]; out_resv=[]; inside=0
for c in raw:
    mx=c['x']+TX; my=c['y']+TY; px,py=topx(mx,my); resv=(c['block']=='预留摄像头')
    if 0<=px<PW and 0<=py<PH and foot[py,px]: inside+=1
    else:
        dmm=dist_out[py,px]*MM if (0<=px<PW and 0<=py<PH) else 9999
        (out_resv if resv else out_real).append((c.get('label'),round(dmm)))
print(f"[{FL}] footprint {100*foot.sum()/(PH*PW):.0f}% | 共{len(raw)}: 墙内{inside} 真实出墙{len(out_real)} 预留出墙{len(out_resv)}")
if out_real: print("  真实出墙(标签,离墙mm):",sorted(out_real,key=lambda t:-t[1]))
if out_resv: print("  预留出墙:",sorted(out_resv,key=lambda t:-t[1]))
g = "✅ 通过(真实0出墙)" if not out_real else ("⚠️ 真实出墙但都<500mm贴墙=可接受" if all(d<500 for _,d in out_real) else "❌ 未通过, 配准要复查")
print(">>>",g)
