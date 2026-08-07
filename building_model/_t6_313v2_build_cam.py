# -*- coding: utf-8 -*-
"""T6 3-13F 摄像头 -> FLOOR_GEOM (zip\T6_3-13F_cam_symbols.json), 坐标=总平底图帧.
   ★与旧 _t6_313_build_cam.py 的唯一区别: 底图改用【总平底图】(完整外墙), 安防↔总平不同帧,
     故先 align_wall 求平移 (wall_shift_T6_313.json: 总平=安防+(tx,ty)), 再换算到总平 meta 帧 tx坐标.
   桥接(国标/IP/状态)沿用旧逻辑: 安防编号 3F~13F-BQ-XX -> 取3F代表 -> 台账8# 弱电编号 -> 国标/IP; 平台json补状态."""
import ezdxf, sys, io, re, json
import openpyxl
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
B=r"C:\监控管理max-shell\building_model"
SECU=B+r"\_dwg_t6_out\T6_secu.dxf"
XLSX=r"C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx"
APIJ=B+r"\_全园区相机.json"
META=json.load(open(B+r'\zip\T6_3-13F_meta.json',encoding='utf-8'))
X0,Y1,W,H=META['X0'],META['Y1'],META['W'],META['H']
WS=json.load(open(B+r'\wall_shift_T6_313.json',encoding='utf-8'))   # 总平=安防+(tx,ty)
TX,TY=WS['tx'],WS['ty']
Y_LO,Y_HI=210000,240000   # 安防 3-13F 带
REP='3F'
def to_tx(x,y):
    # 安防原始坐标 -> 总平底图世界坐标(+平移) -> 总平 meta 帧 tx坐标
    wx,wy=x+TX, y+TY
    return round(wx-X0,1), round(Y1-wy,1)
def norm(s):
    s=str(s).strip().upper().replace(' ',''); s=re.sub(r'^0+(\d)','\\1',s)
    s=re.sub(r'(^|[^0-9])0+(\d+F)','\\1\\2',s); return s
def floornorm(lbl):
    m=re.match(r'^0*(\d+F)[-_]?([A-Z]+)[-_]?0*(\d+)',str(lbl).strip().upper())
    if not m: return str(lbl).strip().upper()
    return f"{m.group(1)}-{m.group(2)}-{int(m.group(3)):02d}"
# 台账 8#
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
    key=floornorm(r[jRD]); pos=str(r[jPos]).strip() if jPos>=0 and r[jPos] else ''
    rec=dict(gb=str(r[jGB]).strip() if r[jGB] else '', ip=str(r[jIP]).strip() if jIP>=0 and r[jIP] else '', pos=pos)
    rd2rec[key]=rec
    if pos:
        pk=floornorm(re.sub(r'^\d+#','',pos))
        if pk and pk not in rd2rec: rd2rec[pk]=rec
# 平台状态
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
    if gb: gb2api[gb]=dict(name=nm,status=st)
def online(st): return str(st).strip() in ('1','在线','online','ONLINE','true','True')
def room_of(nm):
    m=re.search(r'[（(]\s*(.*?)\s*[)）]',nm); return m.group(1) if m else ''
# 安防摄像头 + 编号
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
    if not re.search(r'\d+F[-~～]*\d*F?[-_]?[A-Z]+[-_]?\d+',txt.upper()): continue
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
def to_rep(lab):
    if not lab: return ''
    u=str(lab).strip().upper().replace(' ','')
    m=re.search(r'([A-Z]{2})[-_]?0*(\d+)\s*$',u)
    if not m: return ''
    return f"{REP}-{m.group(1)}-{int(m.group(2)):02d}"
out=[]; full=0
for i,c in enumerate(cams,1):
    lab,dist=cam_lab.get(i-1,(None,9999))
    key=to_rep(lab) if lab else ''
    rec=rd2rec.get(key)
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
meta=dict(floor='3-13F',floor_rep=REP,tower='T6',building='8#',count=len(out),full=full,
          standard_floor=True,note='标准层一图代表3~13层; 数据取3F代表; 底图=总平底图(完整外墙); 摄像头经align_wall配准到总平帧',
          online=sum(1 for c in out if c['state']=='online'),
          offline=sum(1 for c in out if c['state']=='offline'),
          withgb=sum(1 for c in out if c['gb']),
          align=dict(tx=round(TX,1),ty=round(TY,1),overlap=WS.get('overlap'),overlap0=WS.get('overlap0')),
          frame=dict(X0=X0,Y1=Y1,W=W,H=H))
json.dump(dict(meta=meta,cameras=out),open(B+r'\zip\T6_3-13F_cam_symbols.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(f"摄像头 {len(out)} | 桥到国标 {meta['withgb']} | 平台命中 {full} | 在线 {meta['online']} 离线 {meta['offline']}")
print(f"align平移(总平=安防+): tx={TX:.1f} ty={TY:.1f}")
print("最大编号匹配距离:",max(c['matchdist'] for c in out),"mm")
for c in out:
    print(f"  #{c['n']:2d} {c['label']:10s} tx({c['x']:.0f},{c['y']:.0f}) gb{c['gb'][-6:] if c['gb'] else '------':>6s} {c['state']:8s} d{c['matchdist']:.0f}")
no=[c['label'] for c in out if not c['gb']]
print(f"\n没桥到国标码 {len(no)}:", no)
