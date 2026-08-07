# -*- coding: utf-8 -*-
"""裁剪P1单塔层底图到塔楼区域(摄像头bbox+边距),裁掉塔外杂线,同步平移cam/room tx."""
import json,sys,io
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
from PIL import Image
FL=sys.argv[1]; M=float(sys.argv[2]) if len(sys.argv)>2 else 4000
fr=json.load(open('p1_frames.json',encoding='utf-8'))[FL]; W,H=fr['W'],fr['H']
camobj=json.load(open(f'zip/T1-P1_{FL}_cam_symbols.json',encoding='utf-8')); cams=camobj['cameras']
rooms=json.load(open(f'zip/T1-P1_{FL}_rooms.json',encoding='utf-8'))
xs=[c['x'] for c in cams]; ys=[c['y'] for c in cams]
x0=max(0,min(xs)-M); x1=min(W,max(xs)+M); y0=max(0,min(ys)-M); y1=min(H,max(ys)+M)
nW=x1-x0; nH=y1-y0
im=Image.open(f'zip/T1-P1_{FL}_base.png').convert('RGB'); PW,PH=im.size
px0,px1=int(x0/W*PW),int(x1/W*PW); py0,py1=int(y0/H*PH),int(y1/H*PH)
im.crop((px0,py0,px1,py1)).save(f'zip/T1-P1_{FL}_base.png')
for c in cams: c['x']-=x0; c['y']-=y0
camobj['meta']={'W':round(nW,1),'H':round(nH,1)}
json.dump(camobj,open(f'zip/T1-P1_{FL}_cam_symbols.json','w',encoding='utf-8'),ensure_ascii=False)
nr=[{'n':r['n'],'x':r['x']-x0,'y':r['y']-y0} for r in rooms if 0<=r['x']-x0<=nW and 0<=r['y']-y0<=nH]
json.dump(nr,open(f'zip/T1-P1_{FL}_rooms.json','w',encoding='utf-8'),ensure_ascii=False)
# 更新frames
fr['X0']+=x0; fr['Y0']=fr['Y0']+(H-y1); fr['W']=round(nW,1); fr['H']=round(nH,1)
allfr=json.load(open('p1_frames.json',encoding='utf-8')); allfr[FL]=fr
json.dump(allfr,open('p1_frames.json','w',encoding='utf-8'),ensure_ascii=False,indent=2)
print(f'{FL}: 裁到 W={round(nW)} H={round(nH)} (原120000x{round(H)}) 房间{len(nr)} 摄像头{len(cams)}')
