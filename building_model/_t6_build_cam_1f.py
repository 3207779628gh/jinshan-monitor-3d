# -*- coding: utf-8 -*-
"""T6 1F 摄像头清单 -> FLOOR_GEOM 格式 zip\T6_1F_cam_symbols.json.
   坐标: 安防 INSERT 原始坐标(已与底图同帧) -> tx(meta帧): tx=x-X0, ty=Y1-y. 零配准.
   桥: 安防编号 01F-BQ-XX -> 归一 1F-BQ-XX -> 台账8# 弱电编号 -> 国标/IP; 平台json补状态."""
import ezdxf, sys, io, re, json
import openpyxl
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SECU=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_secu.dxf"
XLSX=r"C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx"
APIJ=r"C:\监控管理max-shell\building_model\_全园区相机.json"
META=json.load(open(r'C:\监控管理max-shell\building_model\zip\T6_1F_meta.json',encoding='utf-8'))
X0,Y1=META['X0'],META['Y1']; W,H=META['W'],META['H']
Y_LO,Y_HI=30000,60000   # 1F 带
def to_tx(x,y): return round(x-X0,1), round(Y1-y,1)
def norm(s):  # 归一编号: 去前导零/空格/大写
    s=str(s).strip().upper().replace(' ','')
    s=re.sub(r'^0+(\d)','\\1',s)        # 01F->1F (整体不动, 仅楼层段)
    s=re.sub(r'(^|[^0-9])0+(\d+F)','\\1\\2',s)
    return s
def floornorm(lbl):  # 01F-BQ-03 -> 1F-BQ-03
    m=re.match(r'^0*(\d+F)[-_]?([A-Z]+)[-_]?0*(\d+)',str(lbl).strip().upper())
    if not m: return str(lbl).strip().upper()
    return f"{m.group(1)}-{m.group(2)}-{int(m.group(3)):02d}"

# 1) 台账 8#
wb=openpyxl.load_workbook(XLSX,data_only=True,read_only=True); ws=wb['8#']
rows=list(ws.iter_rows(values_only=True)); hdr=[str(c).strip() if c else '' for c in rows[1]]
def ci(*kw):
    for j,h in enumerate(hdr):
        if any(k in h for k in kw): return j
    return -1
jPos,jIP,jGB,jRD=ci('位置标签'),ci('IP'),ci('国标'),ci('弱电','施工点位')
rd2rec={}
for r in rows[2:]:
    if jRD>=len(r) or not r[jRD]: continue
    key=floornorm(r[jRD])
    rd2rec[key]=dict(gb=str(r[jGB]).strip() if r[jGB] else '', ip=str(r[jIP]).strip() if jIP>=0 and r[jIP] else '',
                     pos=str(r[jPos]).strip() if jPos>=0 and r[jPos] else '')
# 2) 平台 json: 国标->状态/名; 也建 ResName(8#1F-BQ-..)->状态 兜底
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

# 3) 安防 1F 摄像头 INSERT + 最近编号
doc=ezdxf.readfile(SECU); msp=doc.modelspace()
cams=[]
for ins in msp.query('INSERT'):
    if ins.dxf.layer!='01监控': continue
    p=ins.dxf.insert
    if not(Y_LO<=p[1]<=Y_HI): continue
    cams.append(dict(x=float(p[0]),y=float(p[1]),rot=float(getattr(ins.dxf,'rotation',0)),block=ins.dxf.name))
# 编号 TEXT
labs=[]
for e in msp.query('TEXT MTEXT'):
    if e.dxf.layer!='01监控点编号': continue
    p=e.dxf.insert
    if not(Y_LO<=p[1]<=Y_HI): continue
    txt=((e.dxf.text if e.dxftype()=='TEXT' else e.text) or '').strip()
    if not re.match(r'^0*\d+F[-_]',txt.upper()): continue   # 只要形如 01F-BQ-03 的编号
    labs.append([float(p[0]),float(p[1]),txt,False])  # [x,y,txt,used]
# 一对一就近指派: 收集所有(cam,lab)对按距离升序, 贪心匹配(每个label只用一次)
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
# 编号清洗: 安防图里个别点位楼层前缀打错(如 02F-BQ-10 实为 1F-BQ-10),
# 凡形如 0?F-XX-YY 的, 一律归一到 1F-XX-YY(本带只可能是1F); 安防独有且台账无的(如BQ-27)保留原样标unknown
def to1f(lab):
    if not lab: return ''
    m=re.match(r'^0*\d+F[-_]?([A-Z]+)[-_]?0*(\d+)',str(lab).strip().upper())
    if not m: return floornorm(lab)
    return f"1F-{m.group(1)}-{int(m.group(2)):02d}"
# 组装
out=[]; full=0
for i,c in enumerate(cams,1):
    lab,dist=cam_lab.get(i-1,(None,9999))
    key=to1f(lab) if lab else ''
    rec=rd2rec.get(key)
    gb=rec['gb'] if rec else ''; ip=rec['ip'] if rec else ''; place=rec['pos'] if rec else (key or '')
    api=gb2api.get(gb) if gb else None
    room=room_of(api['name']) if api else ''
    on=online(api['status']) if api else None
    if api: full+=1
    state='online' if on else ('offline' if on is False else ('unknown' if gb else 'unknown'))
    tx,ty=to_tx(c['x'],c['y'])
    out.append(dict(n=i,x=tx,y=ty,rot=round(c['rot'],1),dir=round(c['rot'],1),
                    state=state,status=state,place=place or room or (key or ''),gb=gb,label=key or (lab or ''),
                    ip=ip,type='dome',reserved=False,d="",matchdist=round(dist,0)))
meta=dict(floor='1F',tower='T6',building='8#',count=len(out),full=full,
          online=sum(1 for c in out if c['state']=='online'),
          offline=sum(1 for c in out if c['state']=='offline'),
          withgb=sum(1 for c in out if c['gb']),
          frame=dict(X0=X0,Y1=Y1,W=W,H=H))
json.dump(dict(meta=meta,cameras=out),open(r'C:\监控管理max-shell\building_model\zip\T6_1F_cam_symbols.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(f"摄像头 {len(out)} | 桥到国标 {meta['withgb']} | 平台命中 {full} | 在线 {meta['online']} 离线 {meta['offline']}")
print("最大编号匹配距离:",max(c['matchdist'] for c in out),"mm (应较小, 编号贴符号)")
print("\n样例:")
for c in out[:30]:
    print(f"  #{c['n']:2d} {c['label']:10s} tx({c['x']:.0f},{c['y']:.0f}) gb{c['gb'][-6:] if c['gb'] else '------':>6s} {c['state']:8s} d{c['matchdist']:.0f}")
no=[c['label'] for c in out if not c['gb']]
print(f"\n没桥到国标码 {len(no)}:", no)
