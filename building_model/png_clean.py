# -*- coding: utf-8 -*-
"""渲染图->纯白底纯黑实线: 阈值黑 + 水平/垂直方向长核闭运算(桥接虚线断口) + 加粗.
   用法: png_clean.py <in.png> <out.png> [bridge=120] [dilate=1]"""
import sys,io,numpy as np
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
from PIL import Image
from scipy import ndimage
IN=sys.argv[1]; OUT=sys.argv[2]
K=int(sys.argv[3]) if len(sys.argv)>3 else 120
DIL=int(sys.argv[4]) if len(sys.argv)>4 else 1
a=np.array(Image.open(IN).convert('L'))
m=a<200
hor=np.ones((1,K),bool); ver=np.ones((K,1),bool)
mh=ndimage.binary_closing(m,structure=hor)   # 桥接水平断口
mv=ndimage.binary_closing(m,structure=ver)   # 桥接垂直断口
m=mh|mv
if DIL: m=ndimage.binary_dilation(m,iterations=DIL)
out=np.where(m,0,255).astype(np.uint8)
Image.fromarray(out,'L').save(OUT)
print(f"墙像素 {int(m.sum())} | 桥接{K}+粗{DIL} -> {OUT}")
