# -*- coding: utf-8 -*-
"""从 base3(白名单16层) 再精炼: 只保留真正的墙/幕墙/门窗/楼梯/电梯层, 关掉装饰完成面/家具/灯具/
   天花/标注/门号文字 等, 出纯墙底图 DXF -> 供 QCAD 渲干净黑墙底图.
   保留: A-WALL / AR_WALL 建筑墙 / FF_WALL-B 新建墙 / AR_CURTAIN WALL 幕墙 / AR_WINDOW / EVTR /
         FF_STAIRS / AR_STAIRS / FF_WALL-A 半高墙 / FF_WALL-GLASS 玻璃隔断 / Wall拆除墙 / FF_DOOR 门(洞口)
   关掉(纯文字/装饰): FF_DOOR 门号 / FF_DOOR CASE 门套 / FC_FL 窗台 / FF_WALL-D 拆除墙."""
import ezdxf, sys, io
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SRC=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_3-13F_base3.dxf"
DST=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_3-13F_basewall.dxf"
KEEP=['A-WALL','AR_WALL','建筑墙','FF_WALL-B','新建墙','AR_CURTAIN','幕墙','AR_WINDOW','原建筑窗',
      'EVTR','FF_STAIRS','AR_STAIRS','楼梯','FF_WALL-A','半高墙','FF_WALL-GLASS','玻璃隔断','Wall','拆除']
doc=ezdxf.readfile(SRC)
on=0; off=0
for lay in doc.layers:
    n=lay.dxf.name
    if any(k in n for k in KEEP):
        lay.on(); on+=1
    else:
        lay.off(); off+=1
doc.saveas(DST)
print(f"保留墙类层 {on}, 关 {off} -> {DST}")
print("保留层:", [l.dxf.name for l in doc.layers if not l.is_off()])
