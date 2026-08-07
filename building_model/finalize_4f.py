# -*- coding: utf-8 -*-
import ezdxf,sys,io,json
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
DX,DY=300.0,-120.0   # 图像配准校正量
# 1) 生成精确摄像头
cams=json.load(open('camera_4f_in_jz.json',encoding='utf-8'))
clist=cams['cameras'] if isinstance(cams,dict) and 'cameras' in cams else cams
for c in clist:
    if c.get('x') is not None: c['x']+=DX; c['y']+=DY
json.dump(clist,open('camera_4f_exact.json','w',encoding='utf-8'),ensure_ascii=False)
print(f"精确摄像头 {len(clist)} -> camera_4f_exact.json (校正 +{DX:.0f},{DY:.0f})")
# 2) 注入精装模型: 房间名+精确摄像头(小)
doc=ezdxf.readfile(r'dxf_out\T1_4F_clean.dxf'); msp=doc.modelspace()
m=json.load(open(r'zip\T1_4F_meta.json',encoding='utf-8')); X0,Y1=m['X0'],m['Y1']
if 'ROOMNAME' not in doc.layers: doc.layers.add('ROOMNAME',color=5)
for r in json.load(open(r'zip\T1_4F_rooms.json',encoding='utf-8')):
    msp.add_text(r['n'],height=900,dxfattribs={'layer':'ROOMNAME','style':'Standard'}).set_placement((r['x']+X0,Y1-r['y']))
if 'CAM' not in doc.layers: doc.layers.add('CAM',color=1)
n=0
for c in clist:
    if c.get('x') is None: continue
    msp.add_circle((c['x'],c['y']),radius=500,dxfattribs={'layer':'CAM'})
    msp.add_circle((c['x'],c['y']),radius=180,dxfattribs={'layer':'CAM'})
    n+=1
doc.saveas(r'dxf_out\T1_4F_final.dxf')
print(f"注入房间名85+精确摄像头{n} -> dxf_out\T1_4F_final.dxf")
