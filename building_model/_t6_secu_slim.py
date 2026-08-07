# -*- coding: utf-8 -*-
"""从 79MB T6_secu 抽出 1F 带 几何到 slim DXF (快渲):
   - T6栋01层底图 block 的墙线(virtual_entities 炸开, 落在1F带的)
   - 01监控 摄像头符号(virtual_entities)
   - 01门禁 门(锚点)
   存 _dwg_t6_out\T6_secu_1f_slim.dxf"""
import ezdxf, sys, io
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SRC=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_secu.dxf"
DST=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_secu_1f_slim.dxf"
BX0,BX1,BY0,BY1=120000,210000,25000,65000
def inb(x,y): return BX0<=x<=BX1 and BY0<=y<=BY1
doc=ezdxf.readfile(SRC); msp=doc.modelspace()
out=ezdxf.new(); om=out.modelspace()
def addseg(a,b,lay):
    om.add_line(a,b,dxfattribs={'layer':lay})
nw=nc=nd=0
# 1) 底图 block 墙线: 找 1F底图 INSERT, 炸开
for ins in msp.query('INSERT'):
    if ins.dxf.layer!='01底图': continue
    if '01层底图' not in ins.dxf.name and '01F底图' not in ins.dxf.name: continue
    try:
        for ve in ins.virtual_entities():
            t=ve.dxftype()
            if t=='LINE':
                a=(ve.dxf.start.x,ve.dxf.start.y); b=(ve.dxf.end.x,ve.dxf.end.y)
                if inb(*a) or inb(*b): addseg(a,b,'BASE'); nw+=1
            elif t=='LWPOLYLINE':
                ps=[(p[0],p[1]) for p in ve.get_points()]
                for i in range(len(ps)-1):
                    if inb(*ps[i]) or inb(*ps[i+1]): addseg(ps[i],ps[i+1],'BASE'); nw+=1
    except Exception as ex: pass
# 2) 摄像头符号
for ins in msp.query('INSERT'):
    if ins.dxf.layer!='01监控': continue
    p=ins.dxf.insert
    if not inb(p[0],p[1]): continue
    try:
        for ve in ins.virtual_entities():
            t=ve.dxftype()
            if t=='LINE': addseg((ve.dxf.start.x,ve.dxf.start.y),(ve.dxf.end.x,ve.dxf.end.y),'CAM'); nc+=1
            elif t=='LWPOLYLINE':
                ps=[(p2[0],p2[1]) for p2 in ve.get_points()]
                for i in range(len(ps)-1): addseg(ps[i],ps[i+1],'CAM'); nc+=1
            elif t in ('CIRCLE','ARC'):
                import math
                c=ve.dxf.center; r=ve.dxf.radius
                a0=getattr(ve.dxf,'start_angle',0); a1=getattr(ve.dxf,'end_angle',360)
                if a1<=a0: a1+=360
                n=12
                P=[(c.x+r*math.cos(math.radians(a0+(a1-a0)*i/n)),c.y+r*math.sin(math.radians(a0+(a1-a0)*i/n))) for i in range(n+1)]
                for i in range(n): addseg(P[i],P[i+1],'CAM'); nc+=1
    except: pass
# 3) 门禁(锚)
for e in msp.query('LINE LWPOLYLINE'):
    if e.dxf.layer!='01门禁': continue
    if e.dxftype()=='LINE':
        a=(e.dxf.start.x,e.dxf.start.y);b=(e.dxf.end.x,e.dxf.end.y)
        if inb(*a): addseg(a,b,'DOOR'); nd+=1
    else:
        ps=[(p[0],p[1]) for p in e.get_points()]
        for i in range(len(ps)-1):
            if inb(*ps[i]): addseg(ps[i],ps[i+1],'DOOR'); nd+=1
out.saveas(DST)
print(f"底图墙线{nw} 摄像头线{nc} 门禁线{nd} -> {DST}")
