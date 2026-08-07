# -*- coding: utf-8 -*-
"""在总平底图 T6_3-13F.dxf 下簇 Y[-95000,-75000] 内, 递归炸开所有实体(含块),
   分图层统计 bbox, 定位完整外墙(幕墙/建筑墙)真实四至, 给 QCAD 窗口."""
import ezdxf, sys, io
from collections import defaultdict
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SRC=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_3-13F.dxf"
YLO,YHI=-95000,-75000   # 下簇
doc=ezdxf.readfile(SRC); msp=doc.modelspace()
lb=defaultdict(lambda:[1e18,1e18,-1e18,-1e18,0])  # layer -> [minx,miny,maxx,maxy,count]
allb=[1e18,1e18,-1e18,-1e18]
def acc(lay,x,y):
    if not(YLO-3000<=y<=YHI+3000): return
    b=lb[lay]; b[0]=min(b[0],x);b[1]=min(b[1],y);b[2]=max(b[2],x);b[3]=max(b[3],y);b[4]+=1
    allb[0]=min(allb[0],x);allb[1]=min(allb[1],y);allb[2]=max(allb[2],x);allb[3]=max(allb[3],y)
def walk(e, depth=0):
    t=e.dxftype()
    if t=='LINE':
        a=e.dxf.start;b=e.dxf.end; acc(e.dxf.layer,a.x,a.y); acc(e.dxf.layer,b.x,b.y)
    elif t=='LWPOLYLINE':
        for p in e.get_points(): acc(e.dxf.layer,p[0],p[1])
    elif t in ('POLYLINE',):
        for v in e.vertices: acc(e.dxf.layer,v.dxf.location.x,v.dxf.location.y)
    elif t=='INSERT' and depth<4:
        try:
            for ve in e.virtual_entities(): walk(ve,depth+1)
        except Exception: pass
n=0
for e in msp:
    walk(e); n+=1
print("entities walked(top):",n)
print("=== 下簇内各图层 bbox (count>=5, 按 X 跨度排序) ===")
rows=[(lay,b) for lay,b in lb.items() if b[4]>=5]
rows.sort(key=lambda r:-(r[1][2]-r[1][0]))
for lay,b in rows[:30]:
    print(f"  X[{b[0]:>8.0f},{b[2]:>8.0f}] dx={b[2]-b[0]:>7.0f}  Y[{b[1]:>8.0f},{b[3]:>8.0f}] dy={b[3]-b[1]:>6.0f}  n={b[4]:>5}  {lay}")
print("=== 下簇全图层合并 bbox ===")
print(f"  X[{allb[0]:.0f},{allb[2]:.0f}] Y[{allb[1]:.0f},{allb[3]:.0f}]  W={allb[2]-allb[0]:.0f} H={allb[3]-allb[1]:.0f}")
