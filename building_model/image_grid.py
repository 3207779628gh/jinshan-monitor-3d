# -*- coding: utf-8 -*-
"""从安防4F渲染图检测轴网像素位置->模型坐标; 与精装06轴网配准求tx,ty"""
import sys,io,numpy as np
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
from PIL import Image
# 安防4F box 渲染窗口(模型坐标)与像素
WX0,WY0,WW,WH = 146000.0,-49000.0,80000.0,82000.0   # X0,Y0,W,H
img=np.array(Image.open(r'secu_4f_box.png').convert('L'))
PH,PW=img.shape
print(f"图 {PW}x{PH}")
dark=(img<128).astype(np.float32)
def px2mx(px): return WX0 + px/PW*WW
def py2my(py): return WY0 + (PH-py)/PH*WH   # 图y向下, 模型y向上
# 列/行投影
col=dark.sum(0); row=dark.sum(1)
def peaks(prof, mind, thr_ratio=0.45):
    thr=prof.max()*thr_ratio; out=[]
    i=0;n=len(prof)
    while i<n:
        if prof[i]>=thr:
            j=i
            while j<n and prof[j]>=thr: j+=1
            seg=range(i,j); c=max(seg,key=lambda k:prof[k]); out.append(c); i=j
        else: i+=1
    # 合并近邻
    merged=[]
    for c in out:
        if merged and c-merged[-1]<mind: 
            if prof[c]>prof[merged[-1]]: merged[-1]=c
        else: merged.append(c)
    return merged
vx_px=peaks(col, mind=120)   # 竖线
hy_px=peaks(row, mind=120)   # 横线
vx_m=sorted(px2mx(p) for p in vx_px)
hy_m=sorted(py2my(p) for p in hy_px)
print("安防竖线模型X:",[round(x) for x in vx_m])
print("安防横线模型Y:",[round(y) for y in hy_m])
# 精装轴网(ezdxf已提)
JV=[20848,29248,37648,46048,54448,62848,71248,79648,88048]
JH=[68069,51145,66770,45970,28120,36520,53320,65920,73270,82720]
def vote(secu, jz):
    from collections import defaultdict
    d=defaultdict(int)
    for s in secu:
        for j in jz: d[round((j-s)/10)*10]+=1
    best=max(d,key=lambda k:d[k])
    # 细化:峰附近inlier均值
    num=0;cnt=0
    for s in secu:
        for j in jz:
            if abs((j-s)-best)<150: num+=(j-s);cnt+=1
    return (num/cnt if cnt else best), cnt
tx,nx=vote(vx_m,JV); ty,ny=vote(hy_m,JH)
print(f"\n>>> tx={tx:.1f} (竖线inlier{nx})  ty={ty:.1f} (横线inlier{ny})")
print(f"    精装 = 安防 + ({tx:.0f},{ty:.0f}); agent旧值(-135680,68352)")
# debug:在图上标检测到的线
im2=Image.open(r'secu_4f_box.png').convert('RGB'); a=np.array(im2)
for p in vx_px: a[:,max(0,p-1):p+2]=[255,0,0]
for p in hy_px: a[max(0,p-1):p+2,:]=[0,120,255]
Image.fromarray(a).save(r'secu_4f_grid_dbg.png')
print("debug-> secu_4f_grid_dbg.png")
