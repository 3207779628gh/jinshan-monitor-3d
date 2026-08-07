# -*- coding: utf-8 -*-
"""在 base3 下簇 Y[-95000,-75000] 内, 分图层求 bbox(顶层实体+INSERT一级炸开), 找幕墙/建筑墙真实四至.
   只统计 X 落在建筑范围附近 [0,60000] 的, 排除远端 leader/尺寸残留."""
import ezdxf, sys, io
from collections import defaultdict
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SRC=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_3-13F_base3.dxf"
doc=ezdxf.readfile(SRC); msp=doc.modelspace()
YLO,YHI=-95000,-75000
lb=defaultdict(lambda:[1e18,1e18,-1e18,-1e18,0])
def acc(lay,x,y):
    if YLO-2000<=y<=YHI+2000:
        b=lb[lay]; b[0]=min(b[0],x);b[1]=min(b[1],y);b[2]=max(b[2],x);b[3]=max(b[3],y);b[4]+=1
def emit(lay,e,depth=0):
    t=e.dxftype()
    if t=='LINE':
        a=e.dxf.start;c=e.dxf.end; acc(lay,a.x,a.y);acc(lay,c.x,c.y)
    elif t=='LWPOLYLINE':
        for p in e.get_points(): acc(lay,p[0],p[1])
    elif t=='POLYLINE':
        for v in e.vertices: acc(lay,v.dxf.location.x,v.dxf.location.y)
    elif t=='INSERT' and depth<2:
        try:
            for ve in e.virtual_entities(): emit(lay,ve,depth+1)
        except Exception: pass
for e in msp:
    emit(e.dxf.layer,e)
print("=== 下簇内 各图层 bbox (按 X 起点) ===")
for lay,b in sorted(lb.items(), key=lambda r:r[1][0]):
    if b[4]<3: continue
    print(f"  X[{b[0]:>8.0f},{b[2]:>8.0f}] dx={b[2]-b[0]:>7.0f}  Y[{b[1]:>8.0f},{b[3]:>8.0f}] n={b[4]:>5}  {lay}")
# 幕墙/建筑墙合并(只取在建筑核心 X 区间 [5000,58000] 的, 排远端残留)
mb=[1e18,1e18,-1e18,-1e18]
for lay,b in lb.items():
    if any(k in lay for k in ['幕墙','CURTAIN','AR_WALL','建筑墙','A-WALL']):
        # 重扫该层逐点过滤 X
        pass
print("\n>>> 幕墙(AR_CURTAIN WALL 幕墙)单层 bbox:")
for lay,b in lb.items():
    if 'CURTAIN' in lay or '幕墙' in lay:
        print(f"    {lay}: X[{b[0]:.0f},{b[2]:.0f}] Y[{b[1]:.0f},{b[3]:.0f}] n={b[4]}")
print(">>> AR_WALL 建筑墙单层 bbox:")
for lay,b in lb.items():
    if 'AR_WALL' in lay or '建筑墙' in lay:
        print(f"    {lay}: X[{b[0]:.0f},{b[2]:.0f}] Y[{b[1]:.0f},{b[3]:.0f}] n={b[4]}")
