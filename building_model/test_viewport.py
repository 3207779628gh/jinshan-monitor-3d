# -*- coding: utf-8 -*-
"""验证: 用 PLAN 布局视口的自带变换矩阵, 把图纸空间房间名精确换算回模型坐标(零标定)"""
import ezdxf, sys, io, math
from ezdxf.math import Vec3
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
P=r"C:\监控管理max-shell\building_model\dxf_out\T1_1F_arch.dxf"
doc=ezdxf.readfile(P)
print("ezdxf:", ezdxf.__version__, " layouts:", list(doc.layout_names()))
psp=doc.paperspace('PLAN')
vps=[v for v in psp.query('VIEWPORT')]
print("VIEWPORT 数:", len(vps))

# 建筑区 (我方墙体所在 模型坐标)
X0,X1,Y0,Y1=137000,239000,242000,314000
cxB,cyB=(X0+X1)/2,(Y0+Y1)/2
print(f"建筑区模型中心 约 ({cxB:.0f},{cyB:.0f})\n")

# 列出每个视口: 它对准的模型中心 / 出图比例 / 在图纸上的框
print("=== 所有视口 ===")
for v in vps:
    try:
        vc=Vec3(v.dxf.view_center_point); vh=v.dxf.view_height
        c=Vec3(v.dxf.center); w=v.dxf.width; h=v.dxf.height
        scale = (h/vh) if vh else 0
        twist=getattr(v.dxf,'view_twist_angle',0)
        inB = (X0<=vc.x<=X1 and Y0<=vc.y<=Y1)
        print(f"  id={v.dxf.id} 模型中心=({vc.x:.0f},{vc.y:.0f}){'  <== 在建筑区' if inB else ''} "
              f"view_h={vh:.0f} 图纸框中心=({c.x:.1f},{c.y:.1f}) {w:.1f}x{h:.1f} 比例={scale:.5f} twist={twist}")
    except Exception as e:
        print("  vp err:", e)
