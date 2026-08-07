# -*- coding: utf-8 -*-
import numpy as np, sys, io
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
from PIL import Image
s=np.array(Image.open('secu_4f_box.png').convert('L'))   # 安防
j=np.array(Image.open('jz_4f_match.png').convert('L'))   # 精装
h=min(s.shape[0],j.shape[0]); w=min(s.shape[1],j.shape[1])
s=s[:h,:w]; j=j[:h,:w]
out=np.full((h,w,3),255,np.uint8)
sd=s<128; jd=j<128
out[sd]=[255,60,60]      # 安防=红
out[jd]=[60,60,255]      # 精装=蓝
out[sd&jd]=[140,0,140]   # 重合=紫
Image.fromarray(out).save('blend_4f.png')
print("安防暗像素",int(sd.sum()),"精装暗像素",int(jd.sum()),"重合",int((sd&jd).sum()))
print("-> blend_4f.png")
