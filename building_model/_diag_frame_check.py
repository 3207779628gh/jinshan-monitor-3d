# -*- coding: utf-8 -*-
"""诊断: 把 frame 四周外扩 PAD 毫米重渲, 看取景框外是否还有楼层内容(=被裁)"""
import sys, io, json, math
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection
from matplotlib.patches import Rectangle

BASE = r"C:\监控管理max-shell\building_model"
FL = sys.argv[1]; PAD = float(sys.argv[2]) if len(sys.argv)>2 else 8000
MAXDIAG, MINDIAG = 22000, 2000
fr = json.load(open(BASE + r"\p1_frames.json", encoding='utf-8'))[FL]
X0,Y0,W,H = fr['X0'],fr['Y0'],fr['W'],fr['H']

def load(path, drop=False):
    doc=ezdxf.readfile(path); segs=[]
    for e in doc.modelspace().query('LINE'):
        s,t=e.dxf.start,e.dxf.end
        if drop:
            dx,dy=abs(t.x-s.x),abs(t.y-s.y)
            if math.hypot(dx,dy)>MAXDIAG and min(dx,dy)>MINDIAG: continue
        segs.append([(s.x,s.y),(t.x,t.y)])
    return segs
full=load(BASE+rf"\_p1restyle_{FL}_full.dxf",drop=True)
wall=load(BASE+rf"\_p1restyle_{FL}_walls.dxf")

# 统计: 完全落在 frame 外、但落在外扩框内的线段数 = 被裁掉的内容
def inb(p,b): return b[0]<=p[0]<=b[2] and b[1]<=p[1]<=b[3]
FB=(X0,Y0,X0+W,Y0+H)
EB=(X0-PAD,Y0-PAD,X0+W+PAD,Y0+H+PAD)
out_in_pad=sum(1 for s in full if (not inb(s[0],FB) and not inb(s[1],FB)) and (inb(s[0],EB) or inb(s[1],EB)))
print(f"[{FL}] full={len(full)}  取景框外/外扩{PAD/1000:.0f}m内 的线段 = {out_in_pad}  <- 这些就是被裁掉的")

x0,y0,x1,y1 = EB
WPX=2400; HPX=round(WPX*(y1-y0)/(x1-x0))
fig=plt.figure(figsize=(WPX/300,HPX/300),dpi=300)
ax=fig.add_axes([0,0,1,1]); ax.set_xlim(x0,x1); ax.set_ylim(y0,y1); ax.axis('off')
ax.add_collection(LineCollection(full,colors='black',linewidths=0.30))
ax.add_collection(LineCollection(wall,colors='black',linewidths=0.30))
ax.add_patch(Rectangle((X0,Y0),W,H,fill=False,ec='red',lw=1.2,zorder=9))
o=BASE+rf"\zip\_diag_{FL}_framecheck.png"
fig.savefig(o,dpi=300,facecolor='white'); plt.close(fig)
print(f"saved {o}  (红框=当前取景框, 红框外的黑线=被裁掉的部分)")
