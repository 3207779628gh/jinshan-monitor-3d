# -*- coding: utf-8 -*-
import ezdxf, sys, io
from collections import defaultdict, Counter
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
P=r"C:\Users\32077\Desktop\一号楼文件包\03-T1-1F-P-01~T1-1F-P-10 K-T1楼 一层平面图.dxf"
doc=ezdxf.readfile(P); msp=doc.modelspace()
print("布局:", list(doc.layout_names()))

# 1. 模型空间各"建筑拷贝"(按墙X聚类) + 每个拷贝附近的房间名数
KW=['机房','办公','会议','卫生间','走道','楼梯','弱电','强电','配电','茶水','库房','值班','培训','面试','候梯','蓄电','交换','清洁','打印','文印','活动','医疗','备用','党建','前室','空调','新风','排烟','水暖','无障碍','资料','等候','车间']
def gt(e):
    if e.dxftype()=='MTEXT':
        try:return e.plain_text()
        except:return e.text
    return e.dxf.text
def isroom(t):
    t=t.strip()
    return 1<len(t)<13 and any(k in t for k in KW)
# 墙X聚类
wallx=Counter()
for e in msp.query('LINE LWPOLYLINE'):
    L=e.dxf.layer
    if 'S-S.WALL' in L or '墙（' in L:
        try:
            x=e.dxf.start.x if e.dxftype()=='LINE' else e.get_points()[0][0]
            wallx[round(x,-5)]+=1
        except: pass
print("\n模型空间 墙体X聚类(=各拷贝):", dict(wallx.most_common(8)))
# 模型空间房间名按X聚类
rmx=defaultdict(list)
for e in msp.query('TEXT MTEXT'):
    t=gt(e).replace('\n','').strip()
    if isroom(t):
        try: x,y=float(e.dxf.insert[0]),float(e.dxf.insert[1])
        except: continue
        rmx[round(x,-5)].append(t)
print("\n模型空间 房间名按X聚类(看哪份拷贝自带房间名):")
for xk in sorted(rmx):
    if len(rmx[xk])>=3: print(f"  X≈{xk:.0f}: {len(rmx[xk])}个  {rmx[xk][:8]}")
totms=sum(len(v) for v in rmx.values())
# 图纸空间房间名
psn=0
for ln in doc.layout_names():
    if ln=='Model':continue
    for e in doc.layout(ln).query('TEXT MTEXT'):
        if isroom(gt(e).replace('\n','').strip()): psn+=1
print(f"\n模型空间房间名总计:{totms}  图纸空间(PLAN)房间名:{psn}")

# 2. 试渲染 PLAN 布局
print("\n试渲染 PLAN 布局...")
try:
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
    from ezdxf.addons.drawing import RenderContext, Frontend
    from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
    import ezdxf.addons.drawing.config as cfg
    plan=doc.layout('PLAN')
    fig=plt.figure(figsize=(28,20),dpi=70); ax=fig.add_axes([0,0,1,1])
    ctx=RenderContext(doc); be=MatplotlibBackend(ax)
    Frontend(ctx,be).draw_layout(plan, finalize=True)
    ax.axis('off')
    fig.savefig(r"C:\监控管理max-shell\building_model\plan_render_test.png", dpi=70, facecolor='white')
    print("PLAN渲染完成 -> plan_render_test.png  (看墙+房间名出没出来)")
except Exception as ex:
    import traceback; print("PLAN渲染失败:", ex); traceback.print_exc()
