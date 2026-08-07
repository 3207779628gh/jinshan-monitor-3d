# -*- coding: utf-8 -*-
"""探查总平底图 T6_3-13F.dxf: 模型空间墙段 Y 直方图 + 图层统计, 隔离单份完整楼层簇."""
import ezdxf, sys, io
from collections import Counter, defaultdict
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SRC=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_3-13F.dxf"
print("reading", SRC)
doc=ezdxf.readfile(SRC); msp=doc.modelspace()
# Y 直方图 (bin 5000) over LINE/LWPOLYLINE midpoints
ybin=Counter(); xs=[]; ys=[]
laycount=Counter()
def addpt(x,y,lay):
    ybin[int(y//5000)*5000]+=1; laycount[lay]+=1
n=0
for e in msp:
    t=e.dxftype(); lay=e.dxf.layer
    if t=='LINE':
        a=e.dxf.start;b=e.dxf.end; addpt((a.x+b.x)/2,(a.y+b.y)/2,lay); n+=1
    elif t=='LWPOLYLINE':
        pts=list(e.get_points());
        if pts:
            mx=sum(p[0] for p in pts)/len(pts); my=sum(p[1] for p in pts)/len(pts); addpt(mx,my,lay); n+=1
print("total LINE/LWPOLY:",n)
print("=== Y histogram (bin 5000) ===")
for k in sorted(ybin):
    print(f"  Y[{k:>8},{k+5000:>8}] : {ybin[k]}")
print("=== top 30 layers by count ===")
for lay,c in laycount.most_common(30):
    print(f"  {c:>6}  {lay}")
