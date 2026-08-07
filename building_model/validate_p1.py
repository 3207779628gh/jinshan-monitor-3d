# -*- coding: utf-8 -*-
"""量化校验P1各层摄像头是否落在建筑footprint内(配方validate_cams步骤)."""
import json,sys,io
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
import numpy as np
from PIL import Image
from scipy import ndimage
def footprint(png):
    im=np.array(Image.open(png).convert('L'))
    wall=im<128  # 黑墙线
    d=ndimage.binary_dilation(wall,iterations=8)      # 粗连墙
    f=ndimage.binary_fill_holes(d)                    # 填内部
    e=ndimage.binary_erosion(f,iterations=6)          # 收回
    lab,n=ndimage.label(e)
    if n==0: return e
    sizes=ndimage.sum(np.ones_like(lab),lab,range(1,n+1))
    big=np.argmax(sizes)+1
    return lab==big
frames=json.load(open('p1_frames.json',encoding='utf-8'))
for FL in ['1F','2F','3F','4F','5F']:
    fr=frames[FL]; W,H=fr['W'],fr['H']
    fp=footprint(f'zip/T1-P1_{FL}_base.png'); PH,PW=fp.shape
    cams=json.load(open(f'zip/T1-P1_{FL}_cam_symbols.json',encoding='utf-8'))['cameras']
    out=0; tot=len(cams)
    for c in cams:
        px=int(c['x']/W*PW); py=int(c['y']/H*PH)
        if 0<=px<PW and 0<=py<PH:
            if not fp[py,px]: out+=1
        else: out+=1
    print(f"{FL}: {tot}摄像头, 出墙{out} ({100*out//max(tot,1)}%)  footprint像素{int(fp.sum())}")
