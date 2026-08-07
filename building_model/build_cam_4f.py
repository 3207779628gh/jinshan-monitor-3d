# -*- coding: utf-8 -*-
"""4F摄像头清单: raw_cam_4f(位置/朝向/标签) + 台账(国标/IP) + API(房间/状态) -> FLOOR_GEOM格式"""
import sys, io, re, json
import openpyxl
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
XLSX=r"C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx"
APIJ=r"C:\监控管理max-shell\building_model\_全园区相机.json"
# 变换: 安防raw -> 精装model -> tx(meta帧)
TX,TY=-132016.0,68272.0   # 墙锚定修正(原-135392,68192被密集家具带偏3.4m)
X0M,Y1M=12411.566,100751.796
def to_tx(rx,ry):
    mx,my=rx+TX, ry+TY
    return round(mx-X0M,1), round(Y1M-my,1)
# 台账 弱电号->rec
wb=openpyxl.load_workbook(XLSX,data_only=True,read_only=True); ws=wb["1#"]
rows=list(ws.iter_rows(values_only=True)); hdr=[str(c).strip() if c else '' for c in rows[1]]
def ci(keys):
    for j,h in enumerate(hdr):
        if any(k in h for k in keys): return j
    return -1
iPos,iGB,iRD,iIP=ci(['位置标签']),ci(['国标']),ci(['弱电']),ci(['IP'])
rd2rec={}
for r in rows[2:]:
    if iRD<0 or iRD>=len(r) or not r[iRD]: continue
    rd=str(r[iRD]).strip()
    rd2rec[rd]=dict(gb=str(r[iGB]).strip() if r[iGB] else '', pos=str(r[iPos]).strip() if iPos>=0 and r[iPos] else '',
                    ip=str(r[iIP]).strip() if iIP>=0 and r[iIP] else '')
# API 国标->状态/房间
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
def online(st):
    return str(st).strip() in ('1','在线','online','ONLINE','true','True')
def room_of(nm):
    m=re.search(r'[（(]\s*(.*?)\s*[)）]',nm); return m.group(1) if m else nm
# 组装
cams=json.load(open('raw_cam_4f.json',encoding='utf-8'))
out=[]; full=0
for i,c in enumerate(cams,1):
    lbl=c.get('label') or ''
    resv=(c['block']=='预留摄像头')
    tx,ty=to_tx(c['x'],c['y'])
    rec=rd2rec.get(lbl)
    gb=rec['gb'] if rec else ''
    ip=rec['ip'] if rec else ''
    place=rec['pos'] if rec else ''
    api=gb2api.get(gb) if gb else None
    room=room_of(api['name']) if api else ''
    on=online(api['status']) if api else None
    if api and not resv: full+=1
    state='online' if on else ('offline' if on is False else ('reserved' if resv else 'unknown'))
    out.append(dict(n=i, x=tx, y=ty, rot=round(c['rot'],1), dir=round(c['rot'],1),
                    state=state, status=state, place=place or room, gb=gb, label=lbl, ip=ip,
                    type=('reserved' if resv else 'dome'), reserved=resv, d=""))
meta=dict(floor='4F',tower='T1',count=len(out),full=full,
          online=sum(1 for c in out if c['state']=='online'),
          offline=sum(1 for c in out if c['state']=='offline'),
          reserved=sum(1 for c in out if c['reserved']))
json.dump(dict(meta=meta,cameras=out),open(r'zip\T1_4F_cam_symbols.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print("摄像头",len(out),"| 桥到国标码",sum(1 for c in out if c['gb']),"| 在线",meta['online'],"离线",meta['offline'],"预留",meta['reserved'])
print("样例:")
for c in out[:6]:
    print(f"  {c['label']:10s} tx({c['x']:.0f},{c['y']:.0f}) gb…{c['gb'][-6:] if c['gb'] else '无':>6s} {c['state']:8s} {c['place'][:18]}")
no=[c['label'] for c in out if not c['gb'] and not c['reserved']]
print(f"\n真实但没桥到国标码 {len(no)}:", no[:20])
