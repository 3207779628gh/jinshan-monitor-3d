# -*- coding: utf-8 -*-
"""T6 3-13F 量化验证(总平底图版, 有完整闭合外墙): 提建筑footprint多边形(墙膨胀->填洞->腐蚀->最大连通块),
   逐摄像头 点-在-footprint-内 判定. 真出墙=0 才算过. (与 validate_cams.py 同法, 适配 cam_symbols 格式)"""
import numpy as np, sys, io, json
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
from PIL import Image
from scipy import ndimage
B=r"C:\监控管理max-shell\building_model"
BASE=B+r"\zip\T6_3-13F_base.png"
CAMJ=B+r"\zip\T6_3-13F_cam_symbols.json"
META=json.load(open(B+r"\zip\T6_3-13F_meta.json",encoding='utf-8'))
W,H=META['W'],META['H']
im=np.array(Image.open(BASE).convert('L')); PH,PW=im.shape
MM=W/PW
walls=im<128
# footprint: 膨胀连外墙缝 -> 填洞 -> 腐蚀回原, 取最大连通块
DIL=20
foot=ndimage.binary_erosion(ndimage.binary_fill_holes(ndimage.binary_dilation(walls,iterations=DIL)),iterations=DIL)
lab,n=ndimage.label(foot)
if n>0:
    sizes=ndimage.sum(np.ones_like(lab),lab,range(1,n+1)); foot=(lab==(np.argmax(sizes)+1))
dist_out=ndimage.distance_transform_edt(~foot)
def topx(tx,ty): return int(round(tx/W*PW)), int(round(ty/H*PH))
cams=json.load(open(CAMJ,encoding='utf-8'))['cameras']
inside=0; out=[]
for c in cams:
    px,py=topx(c['x'],c['y'])
    if 0<=px<PW and 0<=py<PH and foot[py,px]: inside+=1
    else:
        dmm=dist_out[py,px]*MM if (0<=px<PW and 0<=py<PH) else 9999
        out.append((c['label'],round(dmm)))
print(f"[T6 3-13F 总平底图] footprint {100*foot.sum()/(PH*PW):.0f}% | 共{len(cams)}: 墙内{inside} 出墙{len(out)}")
if out: print("  出墙(标签,离footprint边mm):",sorted(out,key=lambda t:-t[1]))
allnear=all(d<1200 for _,d in out)
g="✅ 通过(0出墙, 全部落在完整外墙footprint内)" if not out else ("⚠️ 出墙但都<1200mm贴墙(摄像头贴外墙安装可接受)" if allnear else "❌ 未通过, 配准复查")
print(">>>",g)
