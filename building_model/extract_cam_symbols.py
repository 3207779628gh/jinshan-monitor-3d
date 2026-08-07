# -*- coding: utf-8 -*-
import ezdxf, sys, io, math, json
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
SECU=r"C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T1.dxf"
CAMJ=r"C:\监控管理max-shell\building_model\zip\T1_1F_cameras.json"
OUT=r"C:\监控管理max-shell\building_model\zip\T1_1F_cam_symbols.json"
X0,X1,Y0,Y1=137000,239000,242000,314000
def tx(x,y): return (round(x-X0,1), round(Y1-y,1))
def inb(x,y): return X0<=x<=X1 and Y0<=y<=Y1
doc=ezdxf.readfile(SECU); msp=doc.modelspace()
def seglines(e):
    t=e.dxftype()
    try:
        if t=='LINE': return [((e.dxf.start.x,e.dxf.start.y),(e.dxf.end.x,e.dxf.end.y))]
        if t=='LWPOLYLINE':
            ps=[(p[0],p[1]) for p in e.get_points()]; out=[(ps[i],ps[i+1]) for i in range(len(ps)-1)]
            if e.closed and len(ps)>2: out.append((ps[-1],ps[0]))
            return out
        if t in ('ARC','CIRCLE'):
            c=e.dxf.center;r=e.dxf.radius
            a0=getattr(e.dxf,'start_angle',0);a1=getattr(e.dxf,'end_angle',360)
            if a1<=a0:a1+=360
            n=max(8,int((a1-a0)/12));P=[(c.x+r*math.cos(math.radians(a0+(a1-a0)*i/n)),c.y+r*math.sin(math.radians(a0+(a1-a0)*i/n))) for i in range(n+1)]
            return [(P[i],P[i+1]) for i in range(len(P)-1)]
    except: return []
    return []
# 安防图摄像头符号
syms=[]
for ins in msp.query('INSERT'):
    nm=ins.dxf.name
    if not('摄' in nm or '球' in nm or '预留' in nm): continue
    p=ins.dxf.insert; mx,my=float(p[0]),float(p[1])
    if not inb(mx,my): continue
    segs=[]
    try:
        for ve in ins.virtual_entities(): segs+=seglines(ve)
    except: pass
    d=''.join(f"M{tx(*a)[0]} {tx(*a)[1]}L{tx(*b)[0]} {tx(*b)[1]}" for a,b in segs)
    cx,cy=tx(mx,my)
    syms.append(dict(mx=mx,my=my,cx=cx,cy=cy,d=d,nseg=len(segs)))
# 用 cameras.json 的数据(gb/state/room/label) 按最近点贴上
cams=json.load(open(CAMJ,encoding='utf-8'))['cameras']
def near(mx,my):
    best=None;bd=1e18
    for c in cams:
        dd=(c['x']-mx)**2+(c['y']-my)**2
        if dd<bd: bd=dd;best=c
    return best,bd**0.5
out=[]
for s in syms:
    c,dist=near(s['mx'],s['my'])
    room=c.get('room',''); online=c.get('online')
    if not c.get('label'): state='todo'
    elif room=='未安装': state='uninstalled'
    elif online: state='online'
    else: state='offline'
    out.append(dict(d=s['d'], cx=s['cx'], cy=s['cy'], nseg=s['nseg'],
        gb=c.get('gb',''), bq=c.get('bq',''), ip=c.get('ip',''), room=room,
        label=c.get('label',''), rot=c.get('rot',0), state=state, matchdist=round(dist,0)))
json.dump(out, open(OUT,'w',encoding='utf-8'), ensure_ascii=False, separators=(',',':'))
from collections import Counter
print('摄像头符号', len(out), '| 状态', dict(Counter(o['state'] for o in out)))
print('匹配距离最大:', max(o['matchdist'] for o in out), '(应≈0,说明符号与数据同源)')
print('平均每个符号线段数:', round(sum(o['nseg'] for o in out)/len(out),1))
