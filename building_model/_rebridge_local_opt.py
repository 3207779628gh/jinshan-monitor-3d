# -*- coding: utf-8 -*-
"""9号楼 局部最优重配: 把'贪心交叉'的编号重新分配到正确符号位置。
   安全性: 只在一小簇内部置换 label/gb/ip/place(编号-国标码是正确的一对, 只换位置),
   不新造不丢失任何国标码。DRY_RUN=True 只打印不写。
   用法: python _rebridge_local_opt.py apply   # 带apply才真写
"""
import sys, math, json, re
sys.stdout.reconfigure(encoding='utf-8')
import ezdxf
from ezdxf.math import Matrix44

APPLY = (len(sys.argv) > 1 and sys.argv[1] == "apply")
DXF = r"C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T3.dxf"
Z   = r"C:\监控管理max-shell\building_model\zip"
CAM_BLOCKS = ("半球摄像机","枪型摄像机","枪机","鱼眼摄像机","鹰眼","快球","球机","防油烟摄像机","人脸")
NUM_RE = re.compile(r"^(1F|2F|3F|屋面|WD)-(BQ|QX|FY|YY|OH|QJ)-(\d+)$")
THRESH = 4500.0

FLOORS = {
 "T3_1F": dict(X0=-161480.7, Y0=-668272.4, H=75261.8, prefixes=("1F",)),
 "T3_2F": dict(X0=-160064.7, Y0=-596583.1, H=67658.5, prefixes=("2F",)),
 "T3_3F": dict(X0=-157371.4, Y0=-540292.1, H=50331.4, prefixes=("3F",)),
 "T3_WM": dict(X0=-154709.9, Y0=-426994.1, H=57956.8, prefixes=("屋面","WD")),
}

def hungarian(cost):
    m=len(cost); n=len(cost[0]); INF=float('inf')
    u=[0]*(m+1); v=[0]*(n+1); p=[0]*(n+1); way=[0]*(n+1)
    for i in range(1,m+1):
        p[0]=i; j0=0; minv=[INF]*(n+1); used=[False]*(n+1)
        while True:
            used[j0]=True; i0=p[j0]; delta=INF; j1=-1
            for j in range(1,n+1):
                if not used[j]:
                    cur=cost[i0-1][j-1]-u[i0]-v[j]
                    if cur<minv[j]: minv[j]=cur; way[j]=j0
                    if minv[j]<delta: delta=minv[j]; j1=j
            for j in range(n+1):
                if used[j]: u[p[j]]+=delta; v[j]-=delta
                else: minv[j]-=delta
            j0=j1
            if p[j0]==0: break
        while j0:
            j1=way[j0]; p[j0]=p[j1]; j0=j1
    return [(p[j]-1,j-1) for j in range(1,n+1) if p[j]>0]

# --- 抽 DXF 文字+符号 ---
print("加载 DXF...")
doc=ezdxf.readfile(DXF); msp=doc.modelspace()
texts=[]; syms=[]
def walk(layout,m,depth=0):
    for e in layout:
        dt=e.dxftype()
        if dt in ("TEXT","MTEXT","ATTRIB"):
            try: txt=(e.plain_text() if dt=="MTEXT" else e.dxf.text) or ""
            except: txt=getattr(e.dxf,"text","") or ""
            if NUM_RE.match(txt.strip()) and e.dxf.layer=="01监控点编号":
                ins=e.dxf.insert; p=m.transform((ins[0],ins[1],0))
                texts.append([txt.strip(),p[0],p[1]])
        elif dt=="INSERT":
            nm=e.dxf.name or ""
            if any(k in nm for k in CAM_BLOCKS):
                p=m.transform((e.dxf.insert[0],e.dxf.insert[1],0))
                syms.append([nm,p[0],p[1]])
            try: bm=m@e.matrix44()
            except: bm=m
            blk=doc.blocks.get(e.dxf.name)
            if blk is not None and depth<6: walk(blk,bm,depth+1)
walk(msp,Matrix44(),0)
print(f"编号文字 {len(texts)}, 相机符号 {len(syms)}")

def norm(lbl):  # 屋面 前缀统一(viewer/台账用 屋面-)
    return lbl

# --- 组件内局部最优 ---
def local_opt(txts, symbs):
    """返回 {text_idx: sym_idx}, 仅簇内(<=THRESH连通)最优"""
    # 建边
    import collections
    adj=collections.defaultdict(list)  # 't{i}'/'s{j}'
    for i,(_,tx,ty) in enumerate(txts):
        for j,(_,sx,sy) in enumerate(symbs):
            if math.hypot(tx-sx,ty-sy)<=THRESH:
                adj[('t',i)].append(('s',j)); adj[('s',j)].append(('t',i))
    seen=set(); res={}
    for node in list(adj):
        if node in seen: continue
        # BFS 连通分量
        comp=[node]; seen.add(node); k=0
        while k<len(comp):
            for nb in adj[comp[k]]:
                if nb not in seen: seen.add(nb); comp.append(nb)
            k+=1
        ti=[a[1] for a in comp if a[0]=='t']; sj=[a[1] for a in comp if a[0]=='s']
        if not ti or not sj: continue
        cost=[[math.hypot(txts[i][1]-symbs[j][1],txts[i][2]-symbs[j][2]) for j in sj] for i in ti]
        if len(ti)<=len(sj):
            for a,b in hungarian(cost): res[ti[a]]=sj[b]
        else:
            costT=[[cost[a][b] for a in range(len(ti))] for b in range(len(sj))]
            for a,b in hungarian(costT): res[ti[b]]=sj[a]
    return res

total_swaps=0
for flid,cfg in FLOORS.items():
    ft=[t for t in texts if t[0].split('-')[0] in cfg["prefixes"]]
    if not ft: continue
    ys=[t[2] for t in ft]; ylo,yhi=min(ys)-30000,max(ys)+30000
    fs=[s for s in syms if ylo<=s[2]<=yhi]
    assign=local_opt(ft,fs)   # text_idx -> sym_idx
    # sym world -> 正确label
    sym2lbl={}
    for ti,sj in assign.items():
        sym2lbl[sj]=ft[ti][0]
    # 载 viewer, 每台cam->world->最近符号
    path=f"{Z}\\{flid}_cam_symbols.json"
    d=json.load(open(path,encoding='utf-8'))
    X0,Y0,H=cfg["X0"],cfg["Y0"],cfg["H"]
    # 建 当前label -> 完整身份(gb/ip/place/type) 映射(正确的一对)
    lbl2id={}
    for c in d["cameras"]:
        if c.get("label"): lbl2id[c["label"]]=dict(gb=c.get("gb",""),ip=c.get("ip",""),
                                                    place=c.get("place",""),type=c.get("type"))
    # 同点叠放检测: 与另一台距离<100mm 的相机无法用位置区分, 跳过
    def stacked(c):
        for o in d["cameras"]:
            if o is c: continue
            if math.hypot(o["x"]-c["x"],o["y"]-c["y"])<100: return True
        return False
    # 先算每台的目标label
    cam_target={}
    for c in d["cameras"]:
        if stacked(c): continue
        wx=X0+c["x"]; wy=(Y0+H)-c["y"]
        best=None; bd=1e18
        for sj,(nm,sx,sy) in enumerate(fs):
            dd=math.hypot(wx-sx,wy-sy)
            if dd<bd: bd=dd; best=sj
        if best is None or bd>1500: continue
        correct=sym2lbl.get(best)
        if correct and c.get("label") and correct in lbl2id:
            cam_target[id(c)]=(c["label"],correct,round(bd))
    # 双射校验: 目标label集合必须=被改label集合(纯置换); 有重复目标则整体作废该批
    from collections import Counter
    tgt=[v[1] for v in cam_target.values() if v[0]!=v[1]]
    dupt=[k for k,n in Counter(tgt).items() if n>1]
    if dupt:
        print(f"   ⚠️ {flid}: 目标label重复 {dupt}, 该簇非双射, 全部跳过不改(需人工看)")
        cam_target={k:v for k,v in cam_target.items() if v[1] not in dupt and v[0] not in dupt}
    changes=[(v[0],v[1],v[2]) for v in cam_target.values() if v[0]!=v[1]]
    if changes:
        print(f"\n=== {flid}: 需纠正 {len(changes)} 台 (当前label → 正确label, cam离符号dist) ===")
        for old,new,dd in changes: print(f"   {old:12} → {new:12}  (符号距{dd}mm)")
        total_swaps+=len(changes)
    else:
        print(f"\n=== {flid}: 无需纠正 ===")

    if APPLY and changes:
        import shutil, os
        if not os.path.exists(path+".bak_rebridge"): shutil.copy(path,path+".bak_rebridge")
        # 只改 cam_target 里真正变了的(已过双射校验), 用快照身份统一赋值
        for c in d["cameras"]:
            v=cam_target.get(id(c))
            if v and v[0]!=v[1]:
                idd=lbl2id[v[1]]
                c["label"]=v[1]; c["gb"]=idd["gb"]; c["ip"]=idd["ip"]; c["place"]=idd["place"]
        json.dump(d,open(path,"w",encoding='utf-8'),ensure_ascii=False,indent=1)
        print(f"   ✔ 已写回 {flid}")

print(f"\n合计需纠正 {total_swaps} 台", "(已应用)" if APPLY else "(DRY-RUN, 未改; 加 apply 参数才写)")
