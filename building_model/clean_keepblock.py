# -*- coding: utf-8 -*-
"""从原始安防关顶层杂线层(不炸楼层底图块),保证建筑与摄像头同帧."""
import ezdxf,sys,io
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
print("载入原始安防117MB...")
doc=ezdxf.readfile('dxf_p1_out/2-secu-安防平面-P1.dxf'); msp=doc.modelspace()
off=0
for lay in doc.layers:
    n=lay.dxf.name
    # 关:摄像头/门禁/轴网/坐标/标注/文字/景观 顶层杂线层; 但绝不关 0/01底图(建筑在里面)
    if n in('0','01底图'): continue
    if any(k in n for k in ['监控','门禁','轴线','AXIS','GRID','坐标轴','GL-建筑','DIM','尺寸','标高','编号',
            'E_Caption','信息点','巡更','景观','PUB_TEXT','WINDOW_TEXT','TEXT-Q','墙身索引','tray','电池']):
        lay.off(); off+=1
dele=0
for e in list(msp):
    if e.dxftype() in('DIMENSION','TEXT','MTEXT','HATCH','LEADER','MULTILEADER'):
        msp.delete_entity(e); dele+=1
doc.saveas('dxf_p1_out/secu_p1_keepblock.dxf')
print(f"关层{off} 删顶层实体{dele} -> secu_p1_keepblock.dxf")
