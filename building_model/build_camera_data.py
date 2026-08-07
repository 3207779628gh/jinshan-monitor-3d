# -*- coding: utf-8 -*-
"""合成 T1 一层完整摄像头清单: 安防图(位置/朝向/弱电号) + 台账(国标码/BQ/IP) + API(房间/状态)"""
import sys, io, re, json, math, os
import openpyxl, ezdxf
from collections import Counter
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

XLSX = r"C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx"
SECU = r"C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T1.dxf"
APIJ = r"C:\监控管理max-shell\building_model\_全园区相机.json"
OUT  = r"C:\监控管理max-shell\building_model\zip\T1_1F_cameras.json"
X0,X1,Y0,Y1 = 137000,239000,242000,314000

# ---- 台账: 弱电编号 -> rec ----
wb = openpyxl.load_workbook(XLSX, data_only=True, read_only=True); ws = wb["1#"]
rows = list(ws.iter_rows(values_only=True)); hdr=[str(c).strip() if c else '' for c in rows[1]]
def ci(keys):
    for j,h in enumerate(hdr):
        if any(k in h for k in keys): return j
    return -1
iPos,iGB,iRD,iIP,iSN = ci(['位置标签']),ci(['国标']),ci(['弱电']),ci(['IP']),ci(['序列','SN'])
rd2rec={}
for r in rows[2:]:
    if iRD>=len(r) or not r[iRD]: continue
    rd=str(r[iRD]).strip()
    rd2rec[rd]=dict(gb=str(r[iGB]).strip() if r[iGB] else '', pos=str(r[iPos]).strip() if r[iPos] else '',
                    ip=str(r[iIP]).strip() if iIP>=0 and r[iIP] else '', sn=str(r[iSN]).strip() if iSN>=0 and r[iSN] else '')

# ---- API: 国标 -> (房间, 状态) ----
gb2api={}
raw=json.load(open(APIJ,encoding='utf-8'))
arr=raw if isinstance(raw,list) else (raw.get('data') or raw.get('list') or [])
def pick(d,*ks):
    for k in ks:
        for kk in d:
            if kk.lower()==k.lower(): return d[kk]
    return ''
for d in arr:
    if not isinstance(d,dict): continue
    gb=str(pick(d,'ResCode','gbId','code','国标编码') or '').strip()
    nm=str(pick(d,'ResName','name','名称') or '').strip()
    st=pick(d,'ResStatus','status','在线状态')
    if gb: gb2api[gb]=dict(name=nm, status=st)

def room_of(name):
    m=re.search(r'[（(]\s*(.*?)\s*[)）]', name)
    return m.group(1) if m else ''

# ---- 安防图: 摄像头 + JK标签 ----
doc=ezdxf.readfile(SECU); msp=doc.modelspace()
def gt(e):
    if e.dxftype()=='MTEXT':
        try: return e.plain_text()
        except: return e.text
    return e.dxf.text
jk=[]
for e in msp.query('TEXT MTEXT'):
    t=gt(e).replace('\n','').strip()
    if not re.search(r'JK\d+', t): continue
    try: p=e.dxf.insert; x,y=float(p[0]),float(p[1])
    except:
        try: p=e.dxf.align_point; x,y=float(p[0]),float(p[1])
        except: continue
    if X0-2000<=x<=X1+2000 and Y0-2000<=y<=Y1+2000:  # 用建筑区域框标签, 天然只含1层
        jk.append((t,x,y))
print(f"[匹配池] 1F区域JK标签 {len(jk)} 个")

def floor_ok(room):
    m=re.search(r'(\d+)\s*层', room)
    return (m is None) or (m.group(1)=='1')
cams=[]
for ins in msp.query('INSERT'):
    nm=ins.dxf.name
    if not ('摄' in nm or '球' in nm or '预留' in nm): continue
    p=ins.dxf.insert; x,y=float(p[0]),float(p[1])
    if not (X0<=x<=X1 and Y0<=y<=Y1): continue
    rot=float(getattr(ins.dxf,'rotation',0) or 0)%360
    cams.append(dict(x=round(x,1),y=round(y,1),rot=round(rot,1),block=nm,reserved=('预留' in nm)))

# ---- 贪心 1:1 配标签 ----
pairs=[]
for ci_,c in enumerate(cams):
    for li_,(t,lx,ly) in enumerate(jk):
        d=math.hypot(lx-c['x'],ly-c['y']); pairs.append((d,ci_,li_))
pairs.sort()
usedC=set(); usedL=set()
for d,ci_,li_ in pairs:
    if ci_ in usedC or li_ in usedL: continue
    cams[ci_]['label']=jk[li_][0]; cams[ci_]['_ld']=round(d,0); usedC.add(ci_); usedL.add(li_)

# ---- 串联 台账 + API ----
def online(st):
    s=str(st).strip(); return s in ('1','在线','online','ONLINE','true','True')
FAR=4000  # 配到的标签>4m, 多半是预留点没有就近标签
full=0
for c in cams:
    lbl=c.get('label','')
    c['far']=bool(c.get('_ld',0)>FAR)
    rec=rd2rec.get(lbl) if not c['far'] else None
    if rec:
        c['gb']=rec['gb']; c['bq']=rec['pos']; c['ip']=rec['ip']; c['sn']=rec['sn']
        api=gb2api.get(rec['gb'])
        room = (room_of(api['name']) or api['name']) if api else ''
        if api and floor_ok(room):
            c['room']=room; c['apiname']=api['name']
            c['online']=online(api['status']); full+=1
        else:
            if api and not floor_ok(room): c['label']=''; c['gb']=''  # 跨层错配, 拒掉
            c['room']=''; c['online']=None
    else:
        if c['far']: c['label']=''   # 太远的标签不可信, 清掉
        c['gb']=c['bq']=c['ip']=''; c['room']=''; c['online']=None
    c.pop('_ld',None)

# ---- 输出 ----
os.makedirs(os.path.dirname(OUT), exist_ok=True)
meta=dict(floor='1F', tower='T1', bbox=[X0,Y0,X1,Y1], count=len(cams), full=full,
          online=sum(1 for c in cams if c.get('online')), offline=sum(1 for c in cams if c.get('online') is False))
json.dump(dict(meta=meta, cameras=cams), open(OUT,'w',encoding='utf-8'), ensure_ascii=False, indent=1)

print(f"摄像头 {len(cams)} | 串到台账+API {full} | 在线 {meta['online']} 离线 {meta['offline']}")
# 诊断: 没串通的逐个看
nolabel=[c for c in cams if not c.get('label')]
no台账=[c for c in cams if c.get('label') and not c.get('gb')]
noapi=[c for c in cams if c.get('gb') and not c.get('room')]
print(f"\n诊断: 没配到标签 {len(nolabel)} | 配到标签但台账无 {len(no台账)} | 台账有但API无 {len(noapi)}")
print("  预留(reserved)摄像头总数:", sum(1 for c in cams if c.get('reserved')))
print("  未串通的明细(前24):")
for c in cams:
    if c.get('room'): continue
    why = '无标签' if not c.get('label') else ('台账无此弱电号' if not c.get('gb') else 'API无此国标码')
    print(f"     {c.get('label','-'):10s} @({c['x']:.0f},{c['y']:.0f}) {'预留' if c.get('reserved') else '在用'} 朝{c['rot']:.0f}° → {why}")
print("朝向分布:", dict(Counter(round(c['rot']) for c in cams).most_common()))
print("\n房间分布 TOP15:")
for rm,n in Counter(c.get('room','?') for c in cams).most_common(15):
    print(f"   {n:3d}  {rm}")
print(f"\n已写出: {OUT}")
print("\n样例5条:")
for c in cams[:5]:
    print(f"   {c['label']} @({c['x']:.0f},{c['y']:.0f}) 朝{c['rot']:.0f}° | 国标…{c['gb'][-6:]} | {c['bq']} | {c.get('room','')} | {'在线' if c.get('online') else '离线/未知'} | {c['ip']}")
