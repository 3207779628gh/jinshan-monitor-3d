# -*- coding: utf-8 -*-
"""把摄像头(精装06模型坐标)叠到 QCAD 渲的墙体定位图PNG上, 验证落位
   模型坐标 --墙体定位图视口matrix--> 图纸paper坐标 --渲染window--> 像素"""
import ezdxf,sys,io,json
from ezdxf.math import Vec3
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.image as mpimg
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)

DXF=r"dxf_out\T1_4F_clean.dxf"
PNG=r"C:\监控管理max-shell\building_model\T1-4F_墙体定位图_clean.png"
CAMJSON=r"C:\监控管理max-shell\building_model\camera_4f_in_jz.json"
# QCAD 渲染参数(和出图命令一致)
WX,WY,WW,WH = 13540.0,-790.0,940.0,1030.0   # -window X,Y,W,H (paper)
PXW,PXH = 4000,4380                           # -x,-y 像素

doc=ezdxf.readfile(DXF)
psp=doc.layout('布局1') if '布局1' in doc.layout_names() else doc.paperspace()
# 找"墙体定位图"那个视口: 纸面中心≈(13994,-315)
best=None;bd=1e18
for v in psp.query('VIEWPORT'):
    try:
        c=v.dxf.center; d=abs(c.x-13994)+abs(c.y-(-315))
        if d<bd: bd=d;best=v
    except: pass
print("选中视口 id=",best.dxf.id,"纸框中心=",(round(best.dxf.center.x),round(best.dxf.center.y)),"尺寸=",round(best.dxf.width),round(best.dxf.height))
M=best.get_transformation_matrix()   # 模型 -> 纸面
def m2paper(x,y):
    p=M.transform(Vec3(x,y,0)); return p.x,p.y
def paper2px(px,py):
    ix=(px-WX)/WW*PXW
    iy=PXH-(py-WY)/WH*PXH   # 图像Y向下
    return ix,iy

cams=json.load(open(CAMJSON,encoding='utf-8'))
clist = cams['cameras'] if isinstance(cams,dict) and 'cameras' in cams else cams
print("摄像头数:",len(clist), "样例:",clist[0] if clist else None)

img=mpimg.imread(PNG)
fig=plt.figure(figsize=(PXW/300,PXH/300),dpi=300); ax=fig.add_axes([0,0,1,1])
ax.imshow(img)
n=0
for c in clist:
    x=c.get('x'); y=c.get('y')
    if x is None: continue
    px,py=m2paper(x,y); ix,iy=paper2px(px,py)
    if 0<=ix<=PXW and 0<=iy<=PXH:
        ax.plot(ix,iy,'o',color='red',ms=5,mec='white',mew=0.6); n+=1
ax.set_xlim(0,PXW); ax.set_ylim(PXH,0); ax.axis('off')
out=r"C:\chat_code\code_1\overlay_cam_on_render.png"
fig.savefig(out,dpi=300); print(f"落入画面摄像头:{n}/{len(clist)} -> {out}")
