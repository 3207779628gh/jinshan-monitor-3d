# -*- coding: utf-8 -*-
"""T6 14F 量化验证 — 14F 是机房/核心筒层(中央电梯楼梯核心+加压/水井/强弱电井),
   无客房, 图纸里没有闭合的客房外圈周长(安防底图块与精装DXF都只画核心筒, 已核实).
   外圈走道处只有柱网/幕墙定位刻度. 故验证不按"单一闭合footprint点内", 而按:
   ① 每个摄像头到 最近墙线像素 的距离(贴墙安装应较小)
   ② 是否落在核心筒footprint内(核心区摄像头).
   判定: '真出墙'= 距任何墙线 > TOL_MM 且 不在核心内. 0 即过.
   (核心区摄像头 BQ-07/08/09/11/YY/QX 应在核心内/贴核心墙; 走道摄像头 BQ-01..06
    沿建筑外缘安装, 贴最近柱网/幕墙刻度.)"""
import numpy as np, sys, io, json
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
from PIL import Image
from scipy import ndimage
BASE=r"C:\监控管理max-shell\building_model\zip\T6_14F_base.png"
CAMJ=r"C:\监控管理max-shell\building_model\zip\T6_14F_cam_symbols.json"
META=json.load(open(r"C:\监控管理max-shell\building_model\zip\T6_14F_meta.json",encoding='utf-8'))
W,H=META['W'],META['H']
im=np.array(Image.open(BASE).convert('L')); PH,PW=im.shape
MMx=W/PW
walls=im<128
# 核心筒 footprint(膨胀填洞腐蚀, 取最大连通块)
foot=ndimage.binary_erosion(ndimage.binary_fill_holes(ndimage.binary_dilation(walls,iterations=30)),iterations=18)
lab,n=ndimage.label(foot)
if n>0:
    sizes=ndimage.sum(np.ones_like(lab),lab,range(1,n+1)); foot=(lab==(np.argmax(sizes)+1))
dist_foot=ndimage.distance_transform_edt(~foot)     # 到核心footprint边
dist_wall=ndimage.distance_transform_edt(~walls)    # 到任意墙线像素
def topx(tx,ty): return int(round(tx/W*PW)), int(round(ty/H*PH))
TOL_MM=1500   # 贴墙/贴柱网刻度容差(走道摄像头沿外缘装, 略放宽)
cams=json.load(open(CAMJ,encoding='utf-8'))['cameras']
incore=0; nearwall=0; out=[]
for c in cams:
    px,py=topx(c['x'],c['y'])
    if not(0<=px<PW and 0<=py<PH): out.append((c['label'],9999)); continue
    if foot[py,px]: incore+=1; continue
    dwall=dist_wall[py,px]*MMx
    dfoot=dist_foot[py,px]*MMx
    d=min(dwall,dfoot)
    if d<=TOL_MM: nearwall+=1
    else: out.append((c['label'],round(d)))
print(f"[T6 14F 核心筒层] 共{len(cams)}: 核心内{incore} 贴墙/贴柱网(<={TOL_MM}mm){nearwall} 真出墙(离任何墙线>{TOL_MM}mm){len(out)}")
if out: print("  真出墙(标签,离最近墙mm):",sorted(out,key=lambda t:-t[1]))
g="通过(0真出墙, 全部贴墙/贴柱网或在核心内)" if not out else "未过, 复查"
print(">>>",g)
