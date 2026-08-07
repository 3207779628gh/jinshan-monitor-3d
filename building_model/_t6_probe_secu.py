# -*- coding: utf-8 -*-
"""探查 T6_secu.dxf: 找摄像头层 01监控(INSERT) + 编号层 01监控点编号(TEXT).
   按 Y 分带统计, 确认 1F 带 (brief: Y[30000,60000] X[130000,200000])."""
import ezdxf, sys, io
from collections import defaultdict
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SRC=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_secu.dxf"
print("读取 79MB 安防 DXF (~40s)...")
doc=ezdxf.readfile(SRC); msp=doc.modelspace()
# 找含 '监控'/'摄'/'点编号' 的层
print("=== 含 监控/摄/点编号/门禁 的层 ===")
for lay in doc.layers:
    nm=lay.dxf.name
    if any(k in nm for k in ['监控','摄','点编号','门禁','视频','BQ','枪']):
        print(f"  '{nm}'")
# 摄像头 INSERT (层 01监控) 的 Y 分带
print("\n=== 01监控 层 INSERT 的 Y 分布(分带找各楼层) ===")
cam_ys=[]; cam_pts=[]
for ins in msp.query('INSERT'):
    if ins.dxf.layer!='01监控': continue
    p=ins.dxf.insert; cam_ys.append(p[1]); cam_pts.append((p[0],p[1],ins.dxf.name))
print(f"01监控 INSERT 总数 {len(cam_ys)}")
if cam_ys:
    ys=sorted(cam_ys)
    # 按 50000 分带
    band=defaultdict(int)
    for y in cam_ys: band[int(y//30000)]+=1
    for b in sorted(band): print(f"  Y[{b*30000},{(b+1)*30000}): {band[b]} 个")
# 编号层 TEXT 的 Y 分带 + 样例
print("\n=== 01监控点编号 层 TEXT 样例(各带) ===")
labs=[]
for e in msp.query('TEXT MTEXT'):
    if e.dxf.layer!='01监控点编号': continue
    txt=((e.dxf.text if e.dxftype()=='TEXT' else e.text) or '').strip()
    if not txt: continue
    ip=e.dxf.insert; labs.append((ip[0],ip[1],txt))
print(f"01监控点编号 TEXT 总数 {len(labs)}")
band2=defaultdict(list)
for x,y,t in labs: band2[int(y//30000)].append(t)
for b in sorted(band2): print(f"  Y[{b*30000},{(b+1)*30000}): {len(band2[b])}条 样例{band2[b][:8]}")
