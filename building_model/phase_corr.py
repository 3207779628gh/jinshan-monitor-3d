# -*- coding: utf-8 -*-
import numpy as np, sys, io
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
from PIL import Image
s=np.array(Image.open('secu_4f_box.png').convert('L')).astype(float)
j=np.array(Image.open('jz_4f_match.png').convert('L')).astype(float)
h=min(s.shape[0],j.shape[0]); w=min(s.shape[1],j.shape[1])
s=255-s[:h,:w]; j=255-j[:h,:w]   # 反相: 线条=高
# Hann窗减边缘效应
wy=np.hanning(h)[:,None]; wx=np.hanning(w)[None,:]
s*=wy*wx; j*=wy*wx
S=np.fft.fft2(s); J=np.fft.fft2(j)
R=S*np.conj(J); R/=np.abs(R)+1e-6
r=np.fft.ifft2(R).real
pk=np.unravel_index(np.argmax(r),r.shape)
dy,dx=pk
if dy>h//2: dy-=h
if dx>w//2: dx-=w
sharp=r.max()/ (r.mean()+1e-9)
MMX=80000.0/w; MMY=82000.0/h   # mm/px
print(f"残差像素位移 dx={dx} dy={dy}  峰锐度={sharp:.0f}")
print(f"对应模型残差: ΔX={dx*MMX:.0f}mm  ΔY={-dy*MMY:.0f}mm  (图y向下)")
# jz图要再平移(dx,dy)像素才与安防重合 -> jz窗口要改: 窗口X0 += dx*MMX, Y0 -= -dy*MMY? 验证为准
print(f"\n建议: 把精装渲染窗口 X0,Y0 各调整, 重渲验证")
print(f"  当前jz窗口 X0=10320 Y0=19352")
print(f"  试 X0={10320 + dx*MMX:.0f}  Y0={19352 - dy*MMY:.0f}")
