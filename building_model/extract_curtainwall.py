# -*- coding: utf-8 -*-
import ezdxf, sys, io, json
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
P=r"C:\监控管理max-shell\building_model\dxf_out\T1_1F_arch.dxf"
X0,X1,Y0,Y1=137000,239000,242000,314000
doc=ezdxf.readfile(P); msp=doc.modelspace()
def tx(x,y): return (round(x-X0,1), round(Y1-y,1))
def inb(x,y): return X0-3000<=x<=X1+3000 and Y0-3000<=y<=Y1+3000
def seglines(e):
    t=e.dxftype()
    if t=='LINE': return [((e.dxf.start.x,e.dxf.start.y),(e.dxf.end.x,e.dxf.end.y))]
    if t=='LWPOLYLINE':
        ps=[(p[0],p[1]) for p in e.get_points()]; out=[(ps[i],ps[i+1]) for i in range(len(ps)-1)]
        if e.closed and len(ps)>2: out.append((ps[-1],ps[0]))
        return out
    return []
segs=[]
from collections import Counter
laycnt=Counter()
for e in msp.query('LINE LWPOLYLINE'):
    L=e.dxf.layer
    if '幕墙' not in L or '连接' in L: continue
    for a,b in seglines(e):
        if inb(*a) or inb(*b):
            segs.append((tx(*a),tx(*b))); laycnt[L]+=1
print('幕墙图层命中:', dict(laycnt))
d=''.join(f'M{a[0]} {a[1]}L{b[0]} {b[1]}' for a,b in segs)
json.dump({'outline':d,'n':len(segs)}, open(r'C:\监控管理max-shell\building_model\zip\T1_1F_outline.json','w'))
print('幕墙轮廓线段', len(segs), '路径字节', len(d))
