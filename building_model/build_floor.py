# -*- coding: utf-8 -*-
"""参数化楼层平面流水线: 给(楼层id, 干净DXF) -> 自动定位建筑拷贝区 ->
   抽 墙体分层/外轮廓/视口房间名 -> 同 1F 格式 JSON + 校验渲染.
   用法: py build_floor.py F4 _dwg_out/T1_4F.dxf
"""
import ezdxf, sys, io, json, math
from collections import defaultdict, Counter
from ezdxf.math import Vec3
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.collections import LineCollection
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
for fp in [r"C:\Windows\Fonts\msyh.ttc"]:
    try: font_manager.fontManager.addfont(fp); plt.rcParams['font.sans-serif']=[font_manager.FontProperties(fname=fp).get_name()]; break
    except: pass
plt.rcParams['axes.unicode_minus']=False

FID=sys.argv[1] if len(sys.argv)>1 else "F1"
DXF=sys.argv[2] if len(sys.argv)>2 else r"_dwg_out\T1_1F.dxf"
ZTAG="T1_"+FID.replace("F","")+"F"   # F1->T1_1F
Z=r"C:\监控管理max-shell\building_model\zip"
doc=ezdxf.readfile(DXF); msp=doc.modelspace()

# ---------- 1) 选 PLAN 布局 + 找主视口中心(建筑拷贝中心) ----------
plan=None
for ln in doc.layout_names():
    if ln=="Model": continue
    psp=doc.layout(ln)
    if len(list(psp.query('VIEWPORT')))>=3: plan=psp; PLANNAME=ln; break
if plan is None:
    # 退而求其次: 非Model且视口最多
    cand=[(ln,len(list(doc.layout(ln).query('VIEWPORT')))) for ln in doc.layout_names() if ln!="Model"]
    PLANNAME=max(cand,key=lambda x:x[1])[0]; plan=doc.layout(PLANNAME)
vps=[v for v in plan.query('VIEWPORT')]
centers=[]
for v in vps:
    try:
        vh=float(v.dxf.view_height)
        if vh<30000: continue                      # 跳过小详图视口
        c=Vec3(v.dxf.view_center_point)+Vec3(v.dxf.view_target_point)
        centers.append((round(c.x,-3),round(c.y,-3)))
    except: pass
Cx,Cy=Counter(centers).most_common(1)[0][0]
print(f"[{FID}] 布局={PLANNAME} 视口{len(vps)}个 建筑拷贝中心≈({Cx:.0f},{Cy:.0f})")

# ---------- 2) 定区域: 房间名bbox粗定 -> shapely建筑主体envelope精定 ----------
from shapely.geometry import LineString
from shapely.ops import unary_union
def _gt(e):
    if e.dxftype()=='MTEXT':
        try:return e.plain_text()
        except:return e.text
    return e.dxf.text
# (a) 模型空间房间名 -> 粗范围
rnx=[];rny=[]
for e in msp.query('TEXT MTEXT'):
    if '房间名' not in e.dxf.layer and '区域文字' not in e.dxf.layer: continue
    try: x,y=float(e.dxf.insert[0]),float(e.dxf.insert[1])
    except: continue
    if abs(x-Cx)<80000 and abs(y-Cy)<70000: rnx.append(x);rny.append(y)
if len(rnx)>=10:
    cX0,cX1,cY0,cY1=min(rnx)-9000,max(rnx)+9000,min(rny)-9000,max(rny)+9000
else:  # 1F: 房间名在纸空间, 退回中心±半窗
    cX0,cX1,cY0,cY1=Cx-72000,Cx+72000,Cy-56000,Cy+56000
def is_shell(L):
    U=L.upper()
    if '幕墙' in L and '连接' not in L: return True
    if 'S-S.WALL' in U or '墙（' in L or '墙(' in L or 'COLUMN' in U or '构造柱' in L: return True
    if 'FIN' in U or '装饰完成面' in L: return True
    if 'WIN' in U or '玻璃' in L: return True
    if 'DOOR' in U or '门' in L: return True
    if 'STAIR' in U or '楼梯' in L or '电梯' in L: return True
    return False
def _segl(e):
    t=e.dxftype()
    if t=='LINE': return [((e.dxf.start.x,e.dxf.start.y),(e.dxf.end.x,e.dxf.end.y))]
    if t=='LWPOLYLINE':
        ps=[(p[0],p[1]) for p in e.get_points()]; o=[(ps[i],ps[i+1]) for i in range(len(ps)-1)]
        if e.closed and len(ps)>2: o.append((ps[-1],ps[0]))
        return o
    return []
# (b) 区域 = 房间名bbox + 外墙余量(房间名才可靠铺满整层; 散落详图块无房间名被排除)
if len(rnx)>=10:
    M=7000
    X0,X1,Y0,Y1=min(rnx)-M,max(rnx)+M,min(rny)-M,max(rny)+M
else:   # 1F: 房间名在纸空间, 用中心附近墙体bbox
    sx=[];sy=[]
    for e in msp.query('LINE LWPOLYLINE'):
        if not is_shell(e.dxf.layer): continue
        for a,b in _segl(e):
            for x,y in (a,b):
                if abs(x-Cx)<72000 and abs(y-Cy)<56000: sx.append(x);sy.append(y)
    X0,X1,Y0,Y1=min(sx)-1500,max(sx)+1500,min(sy)-1500,max(sy)+1500
W,H=round(X1-X0),round(Y1-Y0)
print(f"[{FID}] 建筑区 X[{X0:.0f},{X1:.0f}] Y[{Y0:.0f},{Y1:.0f}]  画布 {W}x{H}")
def tx(x,y): return (round(x-X0,1), round(Y1-y,1))
def inbox(x,y): return X0-1500<=x<=X1+1500 and Y0-1500<=y<=Y1+1500

# ---------- 3) 墙体分层抽取(同 1F grp 规则) ----------
HIDE=['RC-','EM-','PIPE-','F-LIGHT','PLANT','FF-','应急','EQUIP','烟感','喷淋','天花',
      'AXIS','DIM','标注','尺寸','轴线','TEXT','文字','NOTE','索引','图框','BORD','LEO','TEL',
      'FLOOR COVERING','地材','FLOOR DRAIN','FC-SOLID','地材填充','CENTER','定位中线','幕墙']
def grp(L):
    if any(h in L for h in HIDE): return None
    U=L.upper()
    if '服务器' in L or '机柜' in L: return 'cabinet'
    if 'S-S.WALL' in U or '墙（' in L or '墙(' in L: return 'wall'
    if 'COLUMN' in U or '构造柱' in L or ('柱' in L and '填充' not in L): return 'wall'
    if 'FIN' in U or '装饰完成面' in L: return 'partition'
    if 'WIN' in U or '玻璃' in L: return 'glass'
    if 'DOOR' in U or '门' in L: return 'door'
    if 'STAIR' in U or '楼梯' in L or '电梯' in L or 'STEP' in U or '地台' in L: return 'stair'
    if 'FURN' in U or '家具' in L or 'SAN' in U or '洁具' in L: return 'furn'
    return None
segs=defaultdict(list)
def addseg(g,a,b):
    if inbox(*a) or inbox(*b): segs[g].append((a,b))
def arcpts(cx,cy,r,a0,a1):
    if a1<=a0: a1+=360
    n=max(5,int((a1-a0)/18)); return [(cx+r*math.cos(math.radians(a0+(a1-a0)*i/n)),cy+r*math.sin(math.radians(a0+(a1-a0)*i/n))) for i in range(n+1)]
def emit(e,g):
    t=e.dxftype()
    try:
        if t=='LINE': addseg(g,(e.dxf.start.x,e.dxf.start.y),(e.dxf.end.x,e.dxf.end.y))
        elif t=='LWPOLYLINE':
            pts=[(p[0],p[1]) for p in e.get_points()]
            for i in range(len(pts)-1): addseg(g,pts[i],pts[i+1])
            if e.closed and len(pts)>2: addseg(g,pts[-1],pts[0])
        elif t=='POLYLINE':
            pts=[(v.dxf.location.x,v.dxf.location.y) for v in e.vertices]
            for i in range(len(pts)-1): addseg(g,pts[i],pts[i+1])
        elif t=='ARC':
            p=arcpts(e.dxf.center.x,e.dxf.center.y,e.dxf.radius,e.dxf.start_angle,e.dxf.end_angle)
            for i in range(len(p)-1): addseg(g,p[i],p[i+1])
        elif t=='CIRCLE':
            p=arcpts(e.dxf.center.x,e.dxf.center.y,e.dxf.radius,0,360)
            for i in range(len(p)-1): addseg(g,p[i],p[i+1])
    except: pass
for e in msp.query('LINE LWPOLYLINE POLYLINE ARC CIRCLE'):
    g=grp(e.dxf.layer)
    if g: emit(e,g)
for ins in msp.query('INSERT'):
    g=grp(ins.dxf.layer)
    if g not in ('furn','door','stair','cabinet'): continue
    try:
        if not inbox(ins.dxf.insert.x,ins.dxf.insert.y): continue
        for ve in ins.virtual_entities(): emit(ve,g)
    except: pass
def pathd(lst): return ''.join(f"M{tx(*a)[0]} {tx(*a)[1]}L{tx(*b)[0]} {tx(*b)[1]}" for a,b in lst)
jz={k:pathd(v) for k,v in segs.items()}
json.dump(jz, open(f"{Z}\\{ZTAG}_jingzhuang.json",'w'), separators=(',',':'))
print(f"[{FID}] 墙体分层:", {k:len(v) for k,v in segs.items()})

# ---------- 4) 外墙轮廓: concave_hull 凹包(点吸附100mm网格去重防三角剖分崩; morphology兜底) ----------
import shapely
from shapely.geometry import MultiPoint, Point
from shapely.prepared import prep
od=""; n_out=0; HULL=None
pts=set()
for g in ('wall','partition','glass','stair','door'):
    for a,b in segs.get(g,[]):
        pts.add((round(a[0]/100)*100.0, round(a[1]/100)*100.0))
        pts.add((round(b[0]/100)*100.0, round(b[1]/100)*100.0))
h=None
if len(pts)>=20:
    try:
        h=shapely.concave_hull(MultiPoint(list(pts)), ratio=0.15, allow_holes=False)
    except Exception as ex:
        print(f"[{FID}] concave_hull失败({ex}), 改用morphology兜底")
        h=None
    if h is None or h.geom_type!='Polygon' or h.area<1e7:   # 兜底: 闭合运算
        ln=[LineString([a,b]) for g in ('wall','partition','glass','door','stair') for a,b in segs.get(g,[]) if a!=b]
        if ln:
            m=unary_union(ln).buffer(1800,join_style=2,mitre_limit=2.0).buffer(-1500,join_style=2,mitre_limit=2.0)
            ps=list(m.geoms) if m.geom_type=='MultiPolygon' else [m]
            ps=[p for p in ps if p.area>1e7]
            if ps: h=max(ps,key=lambda g:g.area)
if h is not None and h.geom_type=='Polygon' and h.area>1e7:
    HULL=h.simplify(900)
    cs=list(HULL.exterior.coords)
    od='M'+'L'.join(f'{tx(x,y)[0]} {tx(x,y)[1]}' for x,y in cs)+'Z'; n_out=len(cs)
json.dump({'outline':od,'n':n_out}, open(f"{Z}\\{ZTAG}_outline.json",'w'))
print(f"[{FID}] 外墙轮廓 顶点:", n_out, "(必须>0)")

# ---------- 4.5) 用凹包裁掉建筑外的散落详图块/斜杂线, 重写墙体 ----------
CLIP=None
if HULL is not None:
    CLIP=prep(HULL.buffer(2500))
    for g in list(segs.keys()):
        segs[g]=[(a,b) for a,b in segs[g] if CLIP.contains(Point((a[0]+b[0])/2,(a[1]+b[1])/2))]
    json.dump({k:pathd(v) for k,v in segs.items()}, open(f"{Z}\\{ZTAG}_jingzhuang.json",'w'), separators=(',',':'))
    print(f"[{FID}] 裁剪后墙体:", {k:len(v) for k,v in segs.items()})

# ---------- 5) 房间名: 模型空间"房间名"图层优先(4F/5F), 否则视口逆矩阵(1F纸空间) ----------
import re
KW=['机房','办公','会议','卫生间','走道','楼梯','弱电','强电','配电','茶水','库房','值班','培训','面试','候梯','蓄电','交换','清洁','打印','文印','活动','医疗','备用','党建','前室','空调','新风','排烟','水暖','无障碍','资料','等候','车间','大厅','门厅','领导','休闲','休息','水吧','收纳','橱窗','井','间','室','区','廊','梯','厅']
NOTE=['需','预留','此处','成品','微模块','洞口','钢结构','加固','防水','盲道','接地','楼上','显示','投影','详','见','简装','区域文字','图层']
def gt(e):
    if e.dxftype()=='MTEXT':
        try:return e.plain_text()
        except:return e.text
    return e.dxf.text
def isroom(t):
    t=t.strip()
    if re.match(r'^[A-Za-z]{2}',t): return False        # 门窗编码 FM/FH...
    return 1<len(t)<14 and any(k in t for k in KW) and not any(n in t for n in NOTE)

def dedup(lst):
    lst=sorted(lst,key=lambda r:(r[0],r[1],r[2])); u=[]
    for t,x,y in lst:
        if not any(ut==t and math.hypot(ux-x,uy-y)<2500 for ut,ux,uy in u): u.append((t,x,y))
    return u

# (a) 模型空间 房间名/区域文字 图层
ms=[]
for e in msp.query('TEXT MTEXT'):
    if '房间名' not in e.dxf.layer and '区域文字' not in e.dxf.layer: continue
    t=gt(e).replace('\n','').strip()
    if not isroom(t): continue
    try: x,y=float(e.dxf.insert[0]),float(e.dxf.insert[1])
    except: continue
    if X0<=x<=X1 and Y0<=y<=Y1: ms.append((t,x,y))
if len(ms)>=10:
    uniq=dedup(ms); src="模型空间房间名层"
else:
    # (b) 视口逆矩阵(纸空间)
    allrooms=[]
    for e in plan.query('TEXT MTEXT'):
        t=gt(e).replace('\n','').strip()
        if isroom(t):
            try: allrooms.append((t,float(e.dxf.insert[0]),float(e.dxf.insert[1])))
            except: pass
    got=[]
    for v in vps:
        try:
            vh=float(v.dxf.view_height)
            if vh<30000: continue
            cc=Vec3(v.dxf.view_center_point)+Vec3(v.dxf.view_target_point)
            if abs(cc.x-Cx)>3000 or abs(cc.y-Cy)>3000: continue
            cx,cy=float(v.dxf.center.x),float(v.dxf.center.y); w=float(v.dxf.width);h=float(v.dxf.height)
            fx0,fx1,fy0,fy1=cx-w/2,cx+w/2,cy-h/2,cy+h/2
            M2=v.get_transformation_matrix()
            if M2 is None: continue
            M2.inverse()
        except: continue
        for t,px,py in allrooms:
            if fx0<=px<=fx1 and fy0<=py<=fy1:
                p=M2.transform(Vec3(px,py,0))
                if X0<=p.x<=X1 and Y0<=p.y<=Y1: got.append((t,p.x,p.y))
    uniq=dedup(got); src="视口逆矩阵(纸空间)"
if CLIP is not None:
    uniq=[(t,x,y) for t,x,y in uniq if CLIP.contains(Point(x,y))]
rooms=[{'n':t,'x':round(tx(x,y)[0],1),'y':round(tx(x,y)[1],1)} for t,x,y in uniq]
json.dump(rooms, open(f"{Z}\\{ZTAG}_rooms.json",'w',encoding='utf-8'), ensure_ascii=False, separators=(',',':'))
print(f"[{FID}] 房间名(去重后): {len(rooms)}  来源={src}")
# 写区域meta(摄像头提取要用同一坐标frame: tx=x-X0, Y1-y)
json.dump({'W':W,'H':H,'X0':X0,'X1':X1,'Y0':Y0,'Y1':Y1,'dxf':DXF}, open(f"{Z}\\{ZTAG}_meta.json",'w'))

# ---------- 6) 校验渲染(墙体+房间名) ----------
STYLE={'wall':('#2b313c',1.6),'partition':('#7a828f',0.7),'glass':('#5b9bd5',0.9),
       'door':('#9aa3b0',0.6),'stair':('#8a93a0',0.8),'furn':('#c2c8d0',0.5),'cabinet':('#e8772e',1.2)}
fig=plt.figure(figsize=(26,18),dpi=80); ax=fig.add_axes([0,0,1,1]); ax.set_aspect('equal')
for g in ['furn','partition','door','stair','glass','wall','cabinet']:
    if segs.get(g):
        col,w=STYLE[g]; ax.add_collection(LineCollection([( (a[0]-X0,Y1-a[1]),(b[0]-X0,Y1-b[1]) ) for a,b in segs[g]],colors=col,linewidths=w))
for r in rooms: ax.text(r['x'],r['y'],r['n'],fontsize=4.5,color='blue',ha='left',va='bottom')
ax.set_xlim(0,W); ax.set_ylim(0,H); ax.invert_yaxis(); ax.axis('off')
out=fr"C:\chat_code\code_1\verify_{FID}.png"
fig.savefig(out,dpi=80,facecolor='white',bbox_inches='tight'); print(f"[{FID}] 校验图: {out}")
print(f"[{FID}] === 完成. W={W} H={H} ===")
