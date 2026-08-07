# -*- coding: utf-8 -*-
"""T6 15F 摄像头清单 -> FLOOR_GEOM 格式 zip\T6_15F_cam_symbols.json.
   坐标: 安防 INSERT 原始坐标(与底图同帧) -> tx=x-X0, ty=Y1-y. 零配准.
   桥: 安防编号 15F-BQ-XX -> 台账8# (弱电编号 或 位置标签去8#) -> 国标/IP; 平台json补状态.
   注: 台账 15F 把 BQ-09/10/11 的弱电编号写成 QX-01/02/03, 但位置标签=8#15F-BQ-09/10/11,
       故桥接键同时含 弱电编号 与 位置标签(去8#前缀)。"""
import ezdxf, sys, io, re, json
import openpyxl
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SECU=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_secu.dxf"
XLSX=r"C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx"
APIJ=r"C:\监控管理max-shell\building_model\_全园区相机.json"
META=json.load(open(r'C:\监控管理max-shell\building_model\zip\T6_15F_meta.json',encoding='utf-8'))
X0,Y1=META['X0'],META['Y1']; W,H=META['W'],META['H']
Y_LO,Y_HI=330000,360000   # 15F 带
FLOOR='15F'
def to_tx(x,y): return round(x-X0,1), round(Y1-y,1)
def norm(s):
    s=str(s).strip().upper().replace(' ','')
    s=re.sub(r'^0+(\d)','\\1',s)
    s=re.sub(r'(^|[^0-9])0+(\d+F)','\\1\\2',s)
    return s
def floornorm(lbl):  # 015F-BQ-03 / 8#15F-BQ-03 -> 15F-BQ-03
    s=str(lbl).strip().upper().replace('8#','')
    m=re.match(r'^0*(\d+F)[-_]?([A-Z]+)[-_]?0*(\d+)',s)
    if not m: return s
    return f"{m.group(1)}-{m.group(2)}-{int(m.group(3)):02d}"

# 1) 台账 8#: 键 = 弱电编号 + 位置标签(去8#), 都归一
wb=openpyxl.load_workbook(XLSX,data_only=True,read_only=True); ws=wb['8#']
rows=list(ws.iter_rows(values_only=True)); hdr=[str(c).strip() if c else '' for c in rows[1]]
def ci(*kw):
    for j,h in enumerate(hdr):
        if any(k in h for k in kw): return j
    return -1
jPos,jIP,jGB,jRD=ci('位置标签'),ci('IP'),ci('国标'),ci('弱电','施工点位')
# 两套键: by弱电编号(rd2rec) 与 by位置标签去8#(pos2rec). 15F台账 BQ-09/10/11(位置) 的弱电写成 QX-01/02/03,
# 安防图同时用 BQ-09/11 与 QX-01 三个不同物理点位, 须用位置标签为主键避免国标码串号。
rd2rec={}; pos2rec={}
for r in rows[2:]:
    gb=str(r[jGB]).strip() if jGB>=0 and jGB<len(r) and r[jGB] else ''
    ip=str(r[jIP]).strip() if jIP>=0 and jIP<len(r) and r[jIP] else ''
    pos=str(r[jPos]).strip() if jPos>=0 and jPos<len(r) and r[jPos] else ''
    rec=dict(gb=gb,ip=ip,pos=pos)
    rd=r[jRD] if jRD>=0 and jRD<len(r) else None
    if rd:
        k=floornorm(rd)
        if '15F' in k and k not in rd2rec: rd2rec[k]=rec
    if pos:
        k=floornorm(pos)
        if '15F' in k and k not in pos2rec: pos2rec[k]=rec
# 2) 平台 json
gb2api={}; name2api={}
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
    if gb: gb2api[gb]=dict(name=nm,status=st)
    if nm: name2api[norm(nm)]=dict(gb=gb,status=st)
def online(st): return str(st).strip() in ('1','在线','online','ONLINE','true','True')
def room_of(nm):
    m=re.search(r'[（(]\s*(.*?)\s*[)）]',nm); return m.group(1) if m else ''

# 3) 安防 15F 摄像头 INSERT + 编号
doc=ezdxf.readfile(SECU); msp=doc.modelspace()
cams=[]
for ins in msp.query('INSERT'):
    if ins.dxf.layer!='01监控': continue
    p=ins.dxf.insert
    if not(Y_LO<=p[1]<=Y_HI): continue
    cams.append(dict(x=float(p[0]),y=float(p[1]),rot=float(getattr(ins.dxf,'rotation',0)),block=ins.dxf.name))
labs=[]
for e in msp.query('TEXT MTEXT'):
    if e.dxf.layer!='01监控点编号': continue
    p=e.dxf.insert
    if not(Y_LO<=p[1]<=Y_HI): continue
    txt=((e.dxf.text if e.dxftype()=='TEXT' else e.text) or '').strip()
    if not re.match(r'^0*\d+F[-_]',txt.upper()): continue
    labs.append([float(p[0]),float(p[1]),txt,False])
pairs=[]
for ci_,c in enumerate(cams):
    for li,(lx,ly,t,_u) in enumerate(labs):
        d=((lx-c['x'])**2+(ly-c['y'])**2)**0.5
        pairs.append((d,ci_,li))
pairs.sort()
cam_lab={}; lab_taken=set()
for d,ci_,li in pairs:
    if ci_ in cam_lab or li in lab_taken: continue
    cam_lab[ci_]=(labs[li][2],d); lab_taken.add(li)
def tofloor(lab):  # 任意 0?F-XX-YY -> 15F-XX-YY
    if not lab: return ''
    m=re.match(r'^0*\d+F[-_]?([A-Z]+)[-_]?0*(\d+)',str(lab).strip().upper())
    if not m: return floornorm(lab)
    return f"{FLOOR}-{m.group(1)}-{int(m.group(2)):02d}"

# 解析每个摄像头 -> 台账行(国标码唯一, 不串号):
#  优先按 位置标签(pos2rec) 命中, 再按 弱电编号(rd2rec); 已用过的国标码不再二次指派。
#  QX 系: 安防 QX-01 的弱电键命中行 = 位置 BQ-09 行(已被安防 BQ-09 用位置标签占走),
#  故其落到剩余未占用的 QX 系国标(位置 BQ-10 / 弱电 QX-02), 实现 3 安防QX/BQ点 ↔ 3 台账QX行 一一对应。
QX_POOL=['15F-QX-01','15F-QX-02','15F-QX-03']  # 弱电键, 国标 028213/214/215
used_gb=set()
def resolve(key):
    if not key: return None
    # a) 位置标签命中(BQ-01..08 直命中; BQ-09/11 命中QX行的位置标签)
    rec=pos2rec.get(key)
    if rec and rec['gb'] and rec['gb'] not in used_gb:
        used_gb.add(rec['gb']); return rec
    # b) 弱电编号命中(YY-01/02; QX-01 等)
    rec=rd2rec.get(key)
    if rec and rec['gb'] and rec['gb'] not in used_gb:
        used_gb.add(rec['gb']); return rec
    # c) QX 系兜底: 取剩余未用的 QX 国标
    if key.startswith('15F-QX'):
        for qk in QX_POOL:
            r2=rd2rec.get(qk)
            if r2 and r2['gb'] and r2['gb'] not in used_gb:
                used_gb.add(r2['gb']); return r2
    return None

# 先按"明确的位置标签直命中"排序处理(BQ-01..08,YY 先占, QX/BQ-09/11 后处理), 保证池子留给 QX
order=sorted(range(len(cams)), key=lambda i:(0 if (cam_lab.get(i,(None,))[0] and 'QX' not in str(cam_lab.get(i)[0]).upper()) else 1))
cam_rec={}
for i in order:
    lab=cam_lab.get(i,(None,9999))[0]
    cam_rec[i]=resolve(tofloor(lab) if lab else '')

out=[]; full=0
for i,c in enumerate(cams,1):
    lab,dist=cam_lab.get(i-1,(None,9999))
    key=tofloor(lab) if lab else ''
    rec=cam_rec.get(i-1)
    gb=rec['gb'] if rec else ''; ip=rec['ip'] if rec else ''; place=rec['pos'] if rec else (key or '')
    api=gb2api.get(gb) if gb else None
    room=room_of(api['name']) if api else ''
    on=online(api['status']) if api else None
    if api: full+=1
    state='online' if on else ('offline' if on is False else 'unknown')
    tx,ty=to_tx(c['x'],c['y'])
    out.append(dict(n=i,x=tx,y=ty,rot=round(c['rot'],1),dir=round(c['rot'],1),
                    state=state,status=state,place=place or room or (key or ''),gb=gb,label=key or (lab or ''),
                    ip=ip,type='dome',reserved=False,d="",matchdist=round(dist,0)))
meta=dict(floor=FLOOR,tower='T6',building='8#',count=len(out),full=full,
          online=sum(1 for c in out if c['state']=='online'),
          offline=sum(1 for c in out if c['state']=='offline'),
          withgb=sum(1 for c in out if c['gb']),
          frame=dict(X0=X0,Y1=Y1,W=W,H=H))
json.dump(dict(meta=meta,cameras=out),open(r'C:\监控管理max-shell\building_model\zip\T6_15F_cam_symbols.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(f"摄像头 {len(out)} | 桥到国标 {meta['withgb']} | 平台命中 {full} | 在线 {meta['online']} 离线 {meta['offline']}")
print("最大编号匹配距离:",max(c['matchdist'] for c in out) if out else 0,"mm")
print("\n样例:")
for c in out:
    print(f"  #{c['n']:2d} {c['label']:12s} tx({c['x']:.0f},{c['y']:.0f}) gb{c['gb'][-6:] if c['gb'] else '------':>6s} {c['state']:8s} d{c['matchdist']:.0f}")
no=[c['label'] for c in out if not c['gb']]
print(f"\n没桥到国标码 {len(no)}:", no)
