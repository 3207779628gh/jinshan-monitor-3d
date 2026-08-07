# -*- coding: utf-8 -*-
"""用视口逆矩阵 全自动 生成房间名(模型tx坐标), 并与现有JSON比对偏差验证坐标系一致"""
import ezdxf, sys, io, json, math
from ezdxf.math import Vec3
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
P=r"C:\监控管理max-shell\building_model\_dwg_out\T1_1F.dxf"
X0,X1,Y0,Y1=137000,239000,242000,314000
def tx(x,y): return (x-X0, Y1-y)

doc=ezdxf.readfile(P); psp=doc.paperspace('PLAN')
vps={v.dxf.id:v for v in psp.query('VIEWPORT')}
KW=['机房','办公','会议','卫生间','走道','楼梯','弱电','强电','配电','茶水','库房','值班','培训','面试','候梯','蓄电','交换','清洁','打印','文印','活动','医疗','备用','党建','前室','空调','新风','排烟','水暖','无障碍','资料','等候','车间','大厅','门厅','井','间','室','区','廊','梯','厅']
NOTE=['需','预留','此处','成品','微模块','洞口','钢结构','加固','防水','盲道','接地','楼上','显示','投影','详','见']
def gt(e):
    if e.dxftype()=='MTEXT':
        try:return e.plain_text()
        except:return e.text
    return e.dxf.text
def isroom(t):
    t=t.strip(); return 1<len(t)<14 and any(k in t for k in KW) and not any(n in t for n in NOTE)

allrooms=[]
for e in psp.query('TEXT MTEXT'):
    t=gt(e).replace('\n','').strip()
    if isroom(t):
        try: allrooms.append((t, float(e.dxf.insert[0]), float(e.dxf.insert[1])))
        except: pass

BX0,BX1,BY0,BY1=137000,239000,242000,314000
MAIN=[3,5,6,7,8,9,10,11,12]
got=[]   # (name, model_x, model_y)
for vid in MAIN:
    v=vps[vid]
    cx,cy=float(v.dxf.center.x),float(v.dxf.center.y); w=float(v.dxf.width);h=float(v.dxf.height)
    fx0,fx1,fy0,fy1=cx-w/2,cx+w/2,cy-h/2,cy+h/2
    M=v.get_transformation_matrix()
    if M is None: continue
    try: M.inverse()
    except: continue
    for t,px,py in allrooms:
        if fx0<=px<=fx1 and fy0<=py<=fy1:
            p=M.transform(Vec3(px,py,0))
            if BX0<=p.x<=BX1 and BY0<=p.y<=BY1:
                got.append((t,p.x,p.y))
print(f"各版面汇总房间名(去重前): {len(got)}")

# 去重: 同名 且 位置接近(<2500mm) 视为同一房间, 只留一个
got.sort(key=lambda r:(r[0],r[1],r[2]))
uniq=[]
for t,x,y in got:
    dup=False
    for ut,ux,uy in uniq:
        if ut==t and math.hypot(ux-x,uy-y)<2500: dup=True;break
    if not dup: uniq.append((t,x,y))
print(f"去重后唯一房间名: {len(uniq)}")

# 与现有JSON比对(现有是 tx 坐标)
try:
    cur=json.load(open(r"C:\监控管理max-shell\building_model\zip\T1_1F_rooms.json",encoding='utf-8'))
    curmap={}
    for r in cur: curmap.setdefault(r['n'],[]).append((r['x'],r['y']))
    diffs=[]
    for t,x,y in uniq:
        tX,tY=tx(x,y)
        if t in curmap:
            best=min(math.hypot(cx-tX,cy-tY) for cx,cy in curmap[t])
            diffs.append(best)
    if diffs:
        diffs.sort()
        import statistics
        print(f"\n与现有JSON同名点偏差(mm): 中位{statistics.median(diffs):.0f} 平均{sum(diffs)/len(diffs):.0f} 最大{max(diffs):.0f}  (n={len(diffs)})")
        print("  -> 偏差小=两法一致, 视口法可信且精确; 偏差大=坐标系不同需对齐")
except Exception as ex:
    print("比对失败:",ex)

# 写出视口法结果(tx坐标)
out=[{'n':t,'x':round(tx(x,y)[0],1),'y':round(tx(x,y)[1],1)} for t,x,y in uniq]
json.dump(out, open(r"C:\监控管理max-shell\building_model\zip\T1_1F_rooms_vp.json",'w',encoding='utf-8'), ensure_ascii=False, separators=(',',':'))
print(f"\n已写出 zip\\T1_1F_rooms_vp.json ({len(out)}个, 模型tx坐标, 视口法零标定)")
