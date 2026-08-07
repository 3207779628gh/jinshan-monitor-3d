# -*- coding: utf-8 -*-
"""室外总平面 局部最优(匈牙利)重配: 纠正'贪心交叉'绑反的编号。
安全: 只在<=THRESH连通簇内做合法双射置换 label/gb/ip/place(编号-国标码是正确一对,只换位置);
不新造/不丢失国标码, 不改 type(型号随物理符号, 已正确)。
数据来源: 复用 _cloudcheck_outdoor_raw.json (已递归展开INSERT套变换矩阵扫过110MB DXF)。
坐标: wx = X0 + local_x ; wy = YTOP - local_y ; YTOP = Y1 + H  (与 analyze 脚本一致, 自校验通过)
用法: python _rebridge_outdoor.py [apply]
"""
import sys, io, json, math, re
from collections import Counter, defaultdict
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

APPLY = (len(sys.argv) > 1 and sys.argv[1] == "apply")
BASE = r"C:\监控管理max-shell\building_model"
RAW  = BASE + r"\_cloudcheck_outdoor_raw.json"
CAMP = BASE + r"\zip\outdoor_cam_symbols.json"
METAP= BASE + r"\zip\outdoor_meta.json"
THRESH = 4500.0
STACK  = 100.0
CAMSYMDIST = 1800.0   # 相机离最近符号阈值(室外 median 0, max 2284; 取1800滤掉未落符号台)
NUM_RE = re.compile(r'^室外[-—–]\w{2}[-—–]\d+')
# 真相机符号块(与 _cloudcheck_outdoor_02_analyze.py 同一集合)
CAM_BLOCKS = {'枪型摄像机','人脸识别球形摄像机','快速球型摄像机','$equip$00002966','$equip$00002965'}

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

raw=json.load(open(RAW,encoding='utf-8'))
meta=json.load(open(METAP,encoding='utf-8'))
D=json.load(open(CAMP,encoding='utf-8'))
X0,Y1,W,H=meta['X0'],meta['Y1'],meta['W'],meta['H']; YTOP=Y1+H

# 文字(世界坐标) label,x,y  —— 去重后每 label 一个(自校验已确认无重复)
txts=[]; seen=set()
for t in raw['texts']:
    if t['layer']!='01监控': continue
    s=t['t'].strip()
    if not NUM_RE.match(s): continue
    if s in seen: continue
    seen.add(s); txts.append([s,t['x'],t['y']])
# 符号(世界坐标)
syms=[[s['blk'],s['x'],s['y']] for s in raw['cam_inserts'] if s['blk'] in CAM_BLOCKS]
print('编号文字 %d, 相机符号 %d, viewer相机 %d'%(len(txts),len(syms),len(D['cameras'])),flush=True)

# ---- 组件内局部最优: text -> sym ----
def local_opt(txts,symbs):
    adj=defaultdict(list)
    for i,(_,tx,ty) in enumerate(txts):
        for j,(_,sx,sy) in enumerate(symbs):
            if math.hypot(tx-sx,ty-sy)<=THRESH:
                adj[('t',i)].append(('s',j)); adj[('s',j)].append(('t',i))
    seen=set(); res={}
    for node in list(adj):
        if node in seen: continue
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

assign=local_opt(txts,syms)      # text_idx -> sym_idx
sym2lbl={sj:txts[ti][0] for ti,sj in assign.items()}

cams=D['cameras']
lbl2id={}
for c in cams:
    if c.get('label'):
        lbl2id[c['label']]=dict(gb=c.get('gb',''),ip=c.get('ip',''),place=c.get('place',''),type=c.get('type'))

def stacked(c):
    for o in cams:
        if o is c: continue
        if math.hypot(o['x']-c['x'],o['y']-c['y'])<STACK: return True
    return False

cam_target={}; skipped_stack=0; skipped_far=0
for c in cams:
    if stacked(c): skipped_stack+=1; continue
    wx=X0+c['x']; wy=YTOP-c['y']
    best=None; bd=1e18
    for sj,(_,sx,sy) in enumerate(syms):
        dd=math.hypot(wx-sx,wy-sy)
        if dd<bd: bd=dd; best=sj
    if best is None or bd>CAMSYMDIST: skipped_far+=1; continue
    correct=sym2lbl.get(best)
    if correct and c.get('label') and correct in lbl2id:
        cam_target[id(c)]=(c['label'],correct,round(bd))

# 双射校验: 目标label集合有重复 => 非干净置换, 整体不改(报人工)
tgt=[v[1] for v in cam_target.values() if v[0]!=v[1]]
dupt=[k for k,n in Counter(tgt).items() if n>1]
skipped_nonbij=0
if dupt:
    bad=set(dupt)
    removed={k:v for k,v in cam_target.items() if v[1] in bad or v[0] in bad}
    skipped_nonbij=len(removed)
    print('   非双射(目标label重复)跳过:',dupt,flush=True)
    cam_target={k:v for k,v in cam_target.items() if v[1] not in bad and v[0] not in bad}

changes=[(v[0],v[1],v[2]) for v in cam_target.values() if v[0]!=v[1]]
changes.sort()
print('\n=== 贪心交叉检出 %d 台 (当前label -> 正确label, 离符号dist) ==='%len(changes),flush=True)
for old,new,dd in changes: print('   %-12s -> %-12s (%dmm)'%(old,new,dd),flush=True)
print('\nstacked跳过 %d, 离符号过远跳过 %d, 非双射跳过 %d'%(skipped_stack,skipped_far,skipped_nonbij),flush=True)

json.dump(dict(changes=[[o,n,d] for o,n,d in changes],
               X0=X0,YTOP=YTOP,txts=txts,syms=syms,
               cams=[dict(label=c['label'],x=c['x'],y=c['y'],type=c.get('type')) for c in cams]),
          open(BASE+r'\_rebridge_outdoor_dryrun.json','w',encoding='utf-8'),ensure_ascii=False)

if APPLY and changes:
    import shutil,os
    if not os.path.exists(CAMP+'.bak_rebridge'): shutil.copy(CAMP,CAMP+'.bak_rebridge')
    for c in cams:
        v=cam_target.get(id(c))
        if v and v[0]!=v[1]:
            idd=lbl2id[v[1]]
            c['label']=v[1]; c['gb']=idd['gb']; c['ip']=idd['ip']; c['place']=idd['place']
    json.dump(D,open(CAMP,'w',encoding='utf-8'),ensure_ascii=False,indent=1)
    gbs=[c['gb'] for c in cams if c.get('gb')]; lbs=[c['label'] for c in cams if c.get('label')]
    dg=[k for k,n in Counter(gbs).items() if n>1]; dl=[k for k,n in Counter(lbs).items() if n>1]
    print('\n应用后校验: 重复gb=%s 重复label=%s'%(dg or '无',dl or '无'),flush=True)
    if dg or dl:
        shutil.copy(CAMP+'.bak_rebridge',CAMP)
        print('   !! 出现重复, 已从 .bak_rebridge 还原, 未改动',flush=True)
    else:
        print('   已写回', CAMP, flush=True)
else:
    print('\n(DRY-RUN, 未改; 加 apply 才写)',flush=True)
