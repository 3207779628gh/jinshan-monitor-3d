# -*- coding: utf-8 -*-
import ezdxf,sys,io,json
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
doc=ezdxf.readfile(r'dxf_out\T1_4F_clean.dxf'); msp=doc.modelspace()
# 4F meta (un-tx 用)
m=json.load(open(r'zip\T1_4F_meta.json',encoding='utf-8')); X0,Y1=m['X0'],m['Y1']
# ① 房间名: T1_4F_rooms.json 是tx坐标, 反算回模型坐标注入
if 'ROOMNAME' not in doc.layers: doc.layers.add('ROOMNAME', color=5)  # 蓝
rooms=json.load(open(r'zip\T1_4F_rooms.json',encoding='utf-8'))
for r in rooms:
    mx=r['x']+X0; my=Y1-r['y']
    msp.add_text(r['n'], height=900, dxfattribs={'layer':'ROOMNAME','style':'Standard'}).set_placement((mx,my))
print("注入房间名",len(rooms))
# ② 摄像头: 改小(半径500/200)
if 'CAM' not in doc.layers: doc.layers.add('CAM', color=1)  # 红
cams=json.load(open(r'camera_4f_in_jz.json',encoding='utf-8'))
clist=cams['cameras'] if isinstance(cams,dict) and 'cameras' in cams else cams
n=0
for c in clist:
    x=c.get('x'); y=c.get('y')
    if x is None: continue
    msp.add_circle((x,y), radius=550, dxfattribs={'layer':'CAM'})
    msp.add_circle((x,y), radius=200, dxfattribs={'layer':'CAM'})
    n+=1
print("注入摄像头",n,"(半径550, 改小)")
doc.saveas(r'dxf_out\T1_4F_cam.dxf')
print("已存 dxf_out\T1_4F_cam.dxf")
