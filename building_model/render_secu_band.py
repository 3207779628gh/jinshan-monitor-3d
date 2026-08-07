# -*- coding: utf-8 -*-
import ezdxf,sys,io,math
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
print("读安防DXF...")
doc=ezdxf.readfile(r'dxf_out\2-secu-安防平面-T1.dxf'); msp=doc.modelspace()
# 4F摄像头band(由transform反推): X[148-232k] Y[-48k,32k], 取宽点
X0,X1,Y0,Y1=143000,238000,-55000,40000
def inb(x,y): return X0<=x<=X1 and Y0<=y<=Y1
def col(L):
    U=L.upper()
    if 'GRID' in U or '轴' in L: return '#e8772e'   # 轴网 橙
    if 'WALL' in U or '墙' in L or '幕' in L: return '#1a6fd0'  # 墙 蓝
    return '#d0d4da'  # 其它 浅灰
segs={'#e8772e':[],'#1a6fd0':[],'#d0d4da':[]}
for e in msp.query('LINE LWPOLYLINE'):
    try:
        if e.dxftype()=='LINE': pts=[(e.dxf.start.x,e.dxf.start.y),(e.dxf.end.x,e.dxf.end.y)]
        else: pts=[(p[0],p[1]) for p in e.get_points()]
    except: continue
    if not any(inb(*p) for p in pts): continue
    c=col(e.dxf.layer)
    for i in range(len(pts)-1): segs[c].append((pts[i],pts[i+1]))
camx=[];camy=[]
for ins in msp.query('INSERT'):
    if ins.dxf.layer!='01监控': continue
    try:
        x,y=ins.dxf.insert.x,ins.dxf.insert.y
        if inb(x,y): camx.append(x);camy.append(y)
    except: pass
print("轴网段",len(segs['#e8772e']),"墙段",len(segs['#1a6fd0']),"其它段",len(segs['#d0d4da']),"摄像头",len(camx))
fig=plt.figure(figsize=(22,20),dpi=80); ax=fig.add_axes([0,0,1,1]); ax.set_aspect('equal')
for c,lw in [('#d0d4da',0.4),('#e8772e',1.0),('#1a6fd0',0.8)]:
    if segs[c]: ax.add_collection(LineCollection(segs[c],colors=c,linewidths=lw))
ax.plot(camx,camy,'o',color='red',ms=4,mec='k',mew=0.3)
ax.set_xlim(X0,X1); ax.set_ylim(Y0,Y1); ax.set_aspect('equal'); ax.axis('off')
fig.savefig(r"C:\chat_code\code_1\secu_4f_band.png",dpi=80,facecolor='white',bbox_inches='tight')
print("-> C:\chat_code\code_1\secu_4f_band.png")
