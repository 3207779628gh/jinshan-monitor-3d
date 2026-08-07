# -*- coding: utf-8 -*-
"""按'图纸框归属'把房间名分配给对应视口, 各自用本视口逆矩阵换算到模型坐标"""
import ezdxf, sys, io
from ezdxf.math import Vec3
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
P=r"C:\监控管理max-shell\building_model\_dwg_out\T1_1F.dxf"
doc=ezdxf.readfile(P)
psp=doc.paperspace('PLAN')
vps={v.dxf.id:v for v in psp.query('VIEWPORT')}

KW=['机房','办公','会议','卫生间','走道','楼梯','弱电','强电','配电','茶水','库房','值班','培训','面试','候梯','蓄电','交换','清洁','打印','文印','活动','医疗','备用','党建','前室','空调','新风','排烟','水暖','无障碍','资料','等候','车间','大厅','门厅','井','间','室','区','廊','梯']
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
print(f"图纸空间房间名: {len(rooms)}")

BX0,BX1,BY0,BY1=137000,239000,242000,314000  # 我渲染那份拷贝
# 主版面视口(都看 X≈200k 那份)
MAIN=[3,5,6,7,8,9,10,11,12]
for vid in MAIN:
    v=vps[vid]
    cx,cy=float(v.dxf.center.x),float(v.dxf.center.y); w=float(v.dxf.width);h=float(v.dxf.height)
    fx0,fx1,fy0,fy1=cx-w/2,cx+w/2,cy-h/2,cy+h/2
    M=v.get_transformation_matrix()
    if M is None: print(f"  id={vid} 矩阵None"); continue
    try: M.inverse()
    except: print(f"  id={vid} 奇异"); continue
    inframe=[(t,px,py) for t,px,py in rooms if fx0<=px<=fx1 and fy0<=py<=fy1]
    inbldg=0; sx=[];sy=[];samp=[]
    for t,px,py in inframe:
        p=M.transform(Vec3(px,py,0))
        if BX0<=p.x<=BX1 and BY0<=p.y<=BY1:
            inbldg+=1; sx.append(p.x);sy.append(p.y)
            if len(samp)<4: samp.append((t,round(p.x),round(p.y)))
    spread=f"X[{min(sx):.0f},{max(sx):.0f}] Y[{min(sy):.0f},{max(sy):.0f}]" if sx else "-"
    print(f"  id={vid} 纸框X[{fx0:.0f},{fx1:.0f}] 框内名={len(inframe)} 落楼内={inbldg} 铺展={spread} 样例={samp}")
