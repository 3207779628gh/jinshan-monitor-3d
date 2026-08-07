# -*- coding: utf-8 -*-
"""T6 1F 最终底图 = 安防底图块(T6栋01层底图)的墙线, 它含完整闭合外墙且与摄像头同帧(零配准).
   从 slim DXF 取 BASE 层 -> 写 base-only DXF + 定 meta 帧 (安防模型坐标) -> zip\T6_1F_meta.json"""
import ezdxf, sys, io, json
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SLIM=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_secu_1f_slim.dxf"
DST=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_1F_base.dxf"
doc=ezdxf.readfile(SLIM); msp=doc.modelspace()
out=ezdxf.new(); om=out.modelspace()
mnx=mny=1e18;mxx=mxy=-1e18;n=0
for e in msp.query('LINE'):
    if e.dxf.layer!='BASE': continue
    a=e.dxf.start; b=e.dxf.end
    om.add_line((a.x,a.y),(b.x,b.y),dxfattribs={'layer':'WALL'})
    for p in (a,b): mnx=min(mnx,p.x);mny=min(mny,p.y);mxx=max(mxx,p.x);mxy=max(mxy,p.y);n+=1
out.saveas(DST)
M=800
X0=round(mnx-M,1);X1=round(mxx+M,1);Y0=round(mny-M,1);Y1=round(mxy+M,1)
W=round(X1-X0,1);H=round(Y1-Y0,1)
meta=dict(W=W,H=H,X0=X0,X1=X1,Y0=Y0,Y1=Y1)
json.dump(meta,open(r'C:\监控管理max-shell\building_model\zip\T6_1F_meta.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(f"base墙线{n//2}段 bbox X[{mnx:.0f},{mxx:.0f}] Y[{mny:.0f},{mxy:.0f}]")
print("meta:",meta,"宽高比",round(W/H,3))
PX=4000; PY=round(4000*H/W)
print(f'QCAD: -window="{X0:.0f},{Y0:.0f},{W:.0f},{H:.0f}" -x {PX} -y {PY}')
