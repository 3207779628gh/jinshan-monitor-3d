# -*- coding: utf-8 -*-
"""关掉墙体定位图里的杂线图层(轴网/尺寸/天花/地材/中线等), 存干净DXF, 供QCAD渲染"""
import ezdxf,sys,io
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SRC=sys.argv[1] if len(sys.argv)>1 else r"dxf_out\06-T1-4F-P-01~T1-4F-P-10 K-T1楼 四层平面图.dxf"
DST=sys.argv[2] if len(sys.argv)>2 else r"dxf_out\T1_4F_clean.dxf"
doc=ezdxf.readfile(SRC)
# 关掉(杂线): 轴网/中线/尺寸标注/天花/地材/灯具/挡烟/上空/索引/标高/拆除/防水/造型细线/图框
HIDE=['轴线','轴网','S-GRID','AXIS','中线','CENTER LINE','定位中线','DIM','标注','尺寸',
      '天花','CEILING','RC-','地材','FLOOR COVERING','FC-','灯具','LIGHT','挡烟','SMOKE',
      '上空','索引','标高','拆除','DISMANTLE','防水','散水','造型细线','D-造型','图框','BORD',
      'DEFPOINTS','VIEWPORT','视口','PUB','防火卷帘','货梯标注']
# 保留(即使含HIDE关键词也强制开): 墙/幕墙/柱/门/玻璃/楼梯/家具/房间名/外包线
KEEP=['S-S.WALL','墙（','墙(','幕墙','CURTAIN','COLUMN','构造柱','WIN','玻璃','DOOR','门',
      'STAIR','楼梯','电梯','栏杆','HANDRIL','FIN','装饰完成面','FURN','家具','房间名','W-TEXT',
      '区域文字','外包线','STEPS','地台']
off=[];keep=[]
for lay in doc.layers:
    name=lay.dxf.name
    hide = any(h in name for h in HIDE) and not any(k in name for k in KEEP)
    if hide: lay.off(); off.append(name)
    else: keep.append(name)
doc.saveas(DST)
print(f"关闭{len(off)}层, 保留{len(keep)}层")
print("关闭例:", off[:20])
print("保留例:", [k for k in keep if any(w in k for w in ['墙','幕','柱','门','房间','家具'])][:15])
print("已存:",DST)
