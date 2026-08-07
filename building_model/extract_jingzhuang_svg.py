# -*- coding: utf-8 -*-
import ezdxf, sys, io, json, math
from collections import defaultdict
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
P=r"C:\监控管理max-shell\building_model\dxf_out\T1_1F_arch.dxf"
X0,X1,Y0,Y1=137000,239000,242000,314000
doc=ezdxf.readfile(P); msp=doc.modelspace()
def inbox(x,y): return X0-2000<=x<=X1+2000 and Y0-2000<=y<=Y1+2000

HIDE=['RC-','EM-','PIPE-','F-LIGHT','PLANT','FF-','幕墙','应急','EQUIP','烟感','喷淋','天花',
      'AXIS','DIM','标注','尺寸','轴线','TEXT','文字','NOTE','索引','图框','BORD','LEO','TEL',
      'FLOOR COVERING','地材','FLOOR DRAIN','FC-SOLID','地材填充','CENTER','定位中线','幕墙']
def grp(L):
    if any(h in L for h in HIDE): return None
    U=L.upper()
    if '服务器' in L or '机柜' in L: return 'cabinet'
    if 'S-S.WALL' in U or '墙（' in L or '墙(' in L: return 'wall'
    if 'COLUMN' in U or '构造柱' in L or ('柱' in L and '填充' not in L): return 'wall'
    if 'FIN' in U or '装饰完成面' in L: return 'partition'
    if 'WIN' in U or '玻璃' in L: return 'glass'
    if 'DOOR' in U or '门' in L: return 'door'
    if 'STAIR' in U or '楼梯' in L or '电梯' in L or 'STEP' in U or '地台' in L: return 'stair'
    if 'FURN' in U or '家具' in L or 'SAN' in U or '洁具' in L: return 'furn'
    return None

segs=defaultdict(list)
def addseg(g,a,b):
    if inbox(*a) or inbox(*b): segs[g].append((a,b))
def arcpts(cx,cy,r,a0,a1):
    if a1<=a0: a1+=360
    n=max(5,int((a1-a0)/18)); return [(cx+r*math.cos(math.radians(a0+(a1-a0)*i/n)),cy+r*math.sin(math.radians(a0+(a1-a0)*i/n))) for i in range(n+1)]
def emit(e,g):
    t=e.dxftype()
    try:
        if t=='LINE': addseg(g,(e.dxf.start.x,e.dxf.start.y),(e.dxf.end.x,e.dxf.end.y))
        elif t=='LWPOLYLINE':
            pts=[(p[0],p[1]) for p in e.get_points()]
            for i in range(len(pts)-1): addseg(g,pts[i],pts[i+1])
            if e.closed and len(pts)>2: addseg(g,pts[-1],pts[0])
        elif t=='POLYLINE':
            pts=[(v.dxf.location.x,v.dxf.location.y) for v in e.vertices]
            for i in range(len(pts)-1): addseg(g,pts[i],pts[i+1])
        elif t=='ARC':
            p=arcpts(e.dxf.center.x,e.dxf.center.y,e.dxf.radius,e.dxf.start_angle,e.dxf.end_angle)
            for i in range(len(p)-1): addseg(g,p[i],p[i+1])
        elif t=='CIRCLE':
            p=arcpts(e.dxf.center.x,e.dxf.center.y,e.dxf.radius,0,360)
            for i in range(len(p)-1): addseg(g,p[i],p[i+1])
    except: pass

for e in msp.query('LINE LWPOLYLINE POLYLINE ARC CIRCLE'):
    g=grp(e.dxf.layer)
    if g: emit(e,g)
ins_n=0
for ins in msp.query('INSERT'):
    g=grp(ins.dxf.layer)
    if g not in ('furn','door','stair','cabinet'): continue
    try:
        if not inbox(ins.dxf.insert.x,ins.dxf.insert.y): continue
    except: continue
    try:
        for ve in ins.virtual_entities():
            gg=grp(ve.dxf.layer) or g
            emit(gg,ve) if False else emit(ve,g)
        ins_n+=1
    except: pass
print('各组线段数:', {k:len(v) for k,v in segs.items()}, '| 炸开furn/door块', ins_n)

# 预览(我的干净配色)
STYLE={'wall':('#2b313c',1.6),'partition':('#7a828f',0.7),'glass':('#5b9bd5',0.9),
       'door':('#9aa3b0',0.6),'stair':('#8a93a0',0.8),'furn':('#c2c8d0',0.5),'cabinet':('#e8772e',1.2)}
fig,ax=plt.subplots(figsize=(28,20),dpi=80)
for g in ['furn','partition','door','stair','glass','wall','cabinet']:
    if g in segs:
        col,w=STYLE[g]
        ax.add_collection(LineCollection(segs[g],colors=col,linewidths=w))
ax.set_xlim(X0,X1); ax.set_ylim(Y0,Y1); ax.set_aspect('equal'); ax.axis('off')
fig.savefig(r"C:\监控管理max-shell\building_model\jingzhuang_clean.png", facecolor='white', bbox_inches='tight', pad_inches=0.1)
print('预览: jingzhuang_clean.png')

# 输出SVG路径(tx翻Y)
def tx(x,y): return (round(x-X0,1), round(Y1-y,1))
def pathd(lst):
    return ''.join(f"M{tx(*a)[0]} {tx(*a)[1]}L{tx(*b)[0]} {tx(*b)[1]}" for a,b in lst)
out={k:pathd(v) for k,v in segs.items()}
json.dump(out, open(r"C:\监控管理max-shell\building_model\zip\T1_1F_jingzhuang.json",'w'), separators=(',',':'))
print('SVG路径已写: zip/T1_1F_jingzhuang.json  各组路径长度:', {k:len(v) for k,v in out.items()})
