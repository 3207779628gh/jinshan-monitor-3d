# -*- coding: utf-8 -*-
"""精确量 T6_secu 1F 带(Y[30000,60000]) 的摄像头 INSERT + 编号 TEXT bbox/坐标.
   找出'每带7个'的固定假点(legend). 列出 1F 全部摄像头位置+block名 + 最近编号."""
import ezdxf, sys, io
from collections import Counter
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SRC=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_secu.dxf"
doc=ezdxf.readfile(SRC); msp=doc.modelspace()
Y0,Y1=30000,60000
cams=[]
for ins in msp.query('INSERT'):
    if ins.dxf.layer!='01监控': continue
    p=ins.dxf.insert
    if not(Y0<=p[1]<=Y1): continue
    cams.append((p[0],p[1],ins.dxf.name,getattr(ins.dxf,'rotation',0)))
print(f"1F带 摄像头 {len(cams)}")
print("  block名分布:",dict(Counter(c[2] for c in cams)))
xs=[c[0] for c in cams]; ys=[c[1] for c in cams]
print(f"  X[{min(xs):.0f},{max(xs):.0f}] Y[{min(ys):.0f},{max(ys):.0f}]")
# 看是否有固定X的"假点"(legend), 列出按X排序
print("  按X排序坐标:")
for x,y,nm,rot in sorted(cams): print(f"    ({x:.0f},{y:.0f}) {nm} rot{rot:.0f}")
# 编号
labs=[]
for e in msp.query('TEXT MTEXT'):
    if e.dxf.layer!='01监控点编号': continue
    p=e.dxf.insert
    if not(Y0<=p[1]<=Y1): continue
    txt=((e.dxf.text if e.dxftype()=='TEXT' else e.text) or '').strip()
    labs.append((p[0],p[1],txt))
print(f"\n1F带 编号 {len(labs)}:")
for x,y,t in sorted(labs): print(f"    ({x:.0f},{y:.0f}) {t}")
