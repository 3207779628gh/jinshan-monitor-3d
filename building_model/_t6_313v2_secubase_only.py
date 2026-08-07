# -*- coding: utf-8 -*-
"""从 313 slim 取 BASE 层(核心筒墙)单独出 DXF, 供 align_wall 渲安防墙图(无摄像头噪声)."""
import ezdxf, sys, io
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SLIM=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_secu_313_slim.dxf"
DST=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_secu_313_baseonly.dxf"
doc=ezdxf.readfile(SLIM); msp=doc.modelspace()
out=ezdxf.new(); om=out.modelspace(); n=0
for e in msp.query('LINE'):
    if e.dxf.layer!='BASE': continue
    om.add_line((e.dxf.start.x,e.dxf.start.y),(e.dxf.end.x,e.dxf.end.y),dxfattribs={'layer':'WALL'}); n+=1
out.saveas(DST); print("BASE墙线",n,"->",DST)
