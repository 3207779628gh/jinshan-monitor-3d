# -*- coding: utf-8 -*-
"""实测: 用视口 get_transformation_matrix().inverse() 把图纸空间房间名搬到模型坐标, 看是否落在墙体区"""
import ezdxf, sys, io
from ezdxf.math import Vec3
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
P=r"C:\Users\32077\Desktop\一号楼文件包\03-T1-1F-P-01~T1-1F-P-10 K-T1楼 一层平面图.dxf"
doc=ezdxf.readfile(P)
psp=doc.paperspace('PLAN')
vps=[v for v in psp.query('VIEWPORT')]

# 打印每个视口的 view_center + view_target (真正模型中心=两者相加)
print("=== 视口 模型中心 = view_center + view_target ===")
for v in vps:
    vc=Vec3(v.dxf.view_center_point); vt=Vec3(v.dxf.view_target_point)
    s=vc+vt
    print(f"  id={v.dxf.id} center+target=({s.x:.0f},{s.y:.0f}) vt=({vt.x:.0f},{vt.y:.0f}) vc=({vc.x:.0f},{vc.y:.0f})")

# 房间名关键词
KW=['机房','办公','会议','卫生间','走道','楼梯','弱电','强电','配电','茶水','库房','值班','培训','面试','候梯','蓄电','交换','清洁','打印','文印','活动','医疗','备用','党建','前室','空调','新风','排烟','水暖','无障碍','资料','等候','车间','大厅','门厅']
def gt(e):
    if e.dxftype()=='MTEXT':
        try:return e.plain_text()
        except:return e.text
    return e.dxf.text
def isroom(t):
    t=t.strip(); return 1<len(t)<14 and any(k in t for k in KW)

rooms=[]
for e in psp.query('TEXT MTEXT'):
    t=gt(e).replace('\n','').strip()
    if isroom(t):
        try: rooms.append((t, float(e.dxf.insert[0]), float(e.dxf.insert[1])))
        except: pass
print(f"\n图纸空间房间名: {len(rooms)} 个, 前5:", [r[0] for r in rooms[:5]])
if rooms:
    pxs=[r[1] for r in rooms]; pys=[r[2] for r in rooms]
    print(f"房间名 纸面范围 X[{min(pxs):.0f},{max(pxs):.0f}] Y[{min(pys):.0f},{max(pys):.0f}]")

# 我渲染那份拷贝 bbox: X[137k,239k] Y[242k,314k]
BX0,BX1,WY0,WY1=137000,239000,242000,314000
print("\n=== 各视口: 房间名经逆矩阵后落在'我渲染拷贝'[X137-239k,Y242-314k]的数量 ===")
for v in vps:
    M=v.get_transformation_matrix()
    if M is None: print(f"  id={v.dxf.id} 矩阵为None(退化视口),跳过"); continue
    try:
        M.inverse()  # 原地求逆 -> 现在 M 是 paper->model
    except ZeroDivisionError:
        print(f"  id={v.dxf.id} 矩阵奇异,跳过"); continue
    m=M
    cnt=0; sample=[]
    for t,px,py in rooms:
        p=m.transform(Vec3(px,py,0))
        if BX0<=p.x<=BX1 and WY0<=p.y<=WY1: cnt+=1
        if len(sample)<3: sample.append((t,round(p.x),round(p.y)))
    print(f"  id={v.dxf.id} 落我拷贝:{cnt}/{len(rooms)}  样例:{sample}")
