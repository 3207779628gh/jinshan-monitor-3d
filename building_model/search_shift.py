# -*- coding: utf-8 -*-
import numpy as np, sys, io
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
from PIL import Image
s=np.array(Image.open('secu_4f_box.png').convert('L'))
j=np.array(Image.open('jz_4f_match.png').convert('L'))
h=min(s.shape[0],j.shape[0]); w=min(s.shape[1],j.shape[1])
sd=(s[:h,:w]<128); jd=(j[:h,:w]<128)
MMX=80000.0/w; MMY=82000.0/h
best=(-1,0,0)
R=70   # ±70px ≈ ±1120mm
for sy in range(-R,R+1,2):
    for sx in range(-R,R+1,2):
        # 把jd平移(sy,sx)后与sd求重合
        a0=max(0,sy); a1=h+min(0,sy); b0=max(0,sx); b1=w+min(0,sx)
        ja=jd[max(0,-sy):h-max(0,sy), max(0,-sx):w-max(0,sx)]
        sa=sd[a0:a1, b0:b1]
        ov=int((sa&ja).sum())
        if ov>best[0]: best=(ov,sx,sy)
ov,sx,sy=best
print(f"最优位移(精装相对安防图): sx={sx}px sy={sy}px  重合={ov} (agent处=25909)")
print(f"模型残差: ΔX={sx*MMX:.0f}mm  ΔY={-sy*MMY:.0f}mm")
# 对应: 摄像头(精装坐标)应再平移 (ΔX, ΔY)? 验证为准
print(f"\n摄像头精装坐标修正量 = (ΔX={sx*MMX:.0f}, ΔY={-sy*MMY:.0f}) mm")
