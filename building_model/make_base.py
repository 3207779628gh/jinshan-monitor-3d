# -*- coding: utf-8 -*-
"""关掉家具+标注层, 出纯几何底图DXF(墙/柱/门/楼梯/玻璃/轴网), 供QCAD渲底图
   用法: py make_base.py <src_clean.dxf> <dst_base.dxf>   (不传=4F默认)"""
import ezdxf,sys,io
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SRC=sys.argv[1] if len(sys.argv)>1 else r'dxf_out\T1_4F_clean.dxf'
DST=sys.argv[2] if len(sys.argv)>2 else r'dxf_out\T1_4F_base.dxf'
doc=ezdxf.readfile(SRC)
off=[]
for lay in doc.layers:
    n=lay.dxf.name
    if any(k in n for k in ['FURN','家具','F-DOOR','活动','洁具','卫浴','绿','植','TOILET',
            '标高','编号','尺寸','DIM','ELEVATION','ELEV','立面','说明','材料','LEO','防火卷帘','给排水','索引']):
        lay.off(); off.append(n)
doc.saveas(DST)
print("关层",len(off),"->",DST)
ann=[n for n in off if any(k in n for k in ['标高','编号','尺寸','DIM','说明','LEO','立面'])]
print("其中标注层:",ann)
