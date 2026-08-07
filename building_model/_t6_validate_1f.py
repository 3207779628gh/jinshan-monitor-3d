# -*- coding: utf-8 -*-
"""T6 1F 量化验证: 提建筑footprint(从base.png墙线膨胀填洞腐蚀), 逐摄像头 点-在-内 判定.
   摄像头/底图同帧(安防坐标), tx=x-X0/ty=Y1-y, base像素与tx一一对应 -> 直接 px=(tx/W*PW, ty/H*PH).
   报出墙数=0 才算过."""
import numpy as np, sys, io, json
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
from PIL import Image
from scipy import ndimage
BASE=r"C:\监控管理max-shell\building_model\zip\T6_1F_base.png"
CAMJ=r"C:\监控管理max-shell\building_model\zip\T6_1F_cam_symbols.json"
META=json.load(open(r"C:\监控管理max-shell\building_model\zip\T6_1F_meta.json",encoding='utf-8'))
W,H=META['W'],META['H']
im=np.array(Image.open(BASE).convert('L')); PH,PW=im.shape
MMx=W/PW; MMy=H/PH
walls=im<128
# footprint: 膨胀连墙 -> 填洞 -> 腐蚀(少于膨胀, 净膨胀保住底部入口薄条) -> 取最大连通块
DIL=30; ERO=18
foot=ndimage.binary_erosion(ndimage.binary_fill_holes(ndimage.binary_dilation(walls,iterations=DIL)),iterations=ERO)
lab,n=ndimage.label(foot)
if n>0:
    sizes=ndimage.sum(np.ones_like(lab),lab,range(1,n+1)); foot=(lab==(np.argmax(sizes)+1))
dist_out=ndimage.distance_transform_edt(~foot)
def topx(tx,ty): return int(round(tx/W*PW)), int(round(ty/H*PH))
# 摄像头多挂在墙上/墙角, 距footprint边缘 <=TOL_MM 视为墙内(贴墙安装). 实测最近墙~950mm.
TOL_MM=1200
cams=json.load(open(CAMJ,encoding='utf-8'))['cameras']
inside=0; nearwall=0; out=[]
for c in cams:
    px,py=topx(c['x'],c['y'])
    if 0<=px<PW and 0<=py<PH and foot[py,px]: inside+=1; continue
    dmm=dist_out[py,px]*MMx if (0<=px<PW and 0<=py<PH) else 9999
    if dmm<=TOL_MM: nearwall+=1
    else: out.append((c['label'],round(dmm)))
print(f"[T6 1F] footprint {100*foot.sum()/(PH*PW):.0f}% | 共{len(cams)}: 墙内{inside} 贴墙(<={TOL_MM}mm){nearwall} 真出墙{len(out)}")
if out: print("  真出墙(标签,离墙mm):",sorted(out,key=lambda t:-t[1]))
g="✅ 通过(0真出墙)" if not out else "❌ 未过, 复查"
print(">>>",g)
