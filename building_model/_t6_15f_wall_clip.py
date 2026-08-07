# -*- coding: utf-8 -*-
"""15F 最终底图: 递归炸 T6栋15F底图 抽墙类(幕墙/建筑墙/新建墙), 裁到15F带 -> base DXF + meta.
   只保留线段两端都落在带内的(去掉别处楼层混入的幕墙)。"""
import ezdxf, sys, io, json
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SRC=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_secu.dxf"
DST=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_15F_base.dxf"
# 15F 带 (摄像头X[155107,199280] Y[343980,351752]; 幕墙稍外扩)
CX0,CX1,CY0,CY1=150000,205000,332000,356000
def inb(x,y): return CX0<=x<=CX1 and CY0<=y<=CY1
WALLKEY=['AR_WALL','建筑墙','FF_WALL','新建墙','幕','CURTAIN','WINDOW','原建筑窗']
def iswall(lay): return any(k in lay for k in WALLKEY)
doc=ezdxf.readfile(SRC); msp=doc.modelspace()
out=ezdxf.new(); om=out.modelspace()
segs=[]
def recurse(ins, depth=0):
    try:
        for ve in ins.virtual_entities():
            t=ve.dxftype()
            if t=='INSERT': recurse(ve, depth+1); continue
            lay=ve.dxf.layer
            if not iswall(lay): continue
            if t=='LINE':
                a=(ve.dxf.start.x,ve.dxf.start.y); b=(ve.dxf.end.x,ve.dxf.end.y)
                if inb(*a) and inb(*b): segs.append((a,b))
            elif t=='LWPOLYLINE':
                ps=[(p[0],p[1]) for p in ve.get_points()]
                cl=ve.closed; rng=range(len(ps)) if cl else range(len(ps)-1)
                for i in rng:
                    a=ps[i]; b=ps[(i+1)%len(ps)]
                    if inb(*a) and inb(*b): segs.append((a,b))
    except Exception as ex: print("err",depth,ex)
for ins in msp.query('INSERT'):
    if ins.dxf.layer!='01底图': continue
    if '15F底图' not in ins.dxf.name: continue
    recurse(ins)
mnx=mny=1e18;mxx=mxy=-1e18
for a,b in segs:
    om.add_line(a,b,dxfattribs={'layer':'WALL'})
    for x,y in (a,b): mnx=min(mnx,x);mny=min(mny,y);mxx=max(mxx,x);mxy=max(mxy,y)
out.saveas(DST)
M=800
X0=round(mnx-M,1);X1=round(mxx+M,1);Y0=round(mny-M,1);Y1=round(mxy+M,1)
W=round(X1-X0,1);H=round(Y1-Y0,1)
meta=dict(W=W,H=H,X0=X0,X1=X1,Y0=Y0,Y1=Y1)
json.dump(meta,open(r'C:\监控管理max-shell\building_model\zip\T6_15F_meta.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(f"裁剪后墙类 {len(segs)} 段 bbox X[{mnx:.0f},{mxx:.0f}] Y[{mny:.0f},{mxy:.0f}]")
print("meta:",meta,"宽高比",round(W/H,3))
PX=4000; PY=round(4000*H/W)
print(f'QCAD: -window="{X0:.0f},{Y0:.0f},{W:.0f},{H:.0f}" -x {PX} -y {PY}')
