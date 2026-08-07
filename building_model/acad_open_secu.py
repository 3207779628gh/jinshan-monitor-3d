# -*- coding: utf-8 -*-
import win32com.client as w, pythoncom, time, sys, io
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
def R(fn,*a):
    last=None
    for _ in range(80):
        try: return fn(*a)
        except pythoncom.com_error as e:
            last=e
            if e.hresult in (-2147418111,-2147417846,-2147418107,-2147352567):
                time.sleep(0.4); continue
            raise
    raise last
acad=w.GetActiveObject("AutoCAD.Application")
print("连上AutoCAD", acad.Version)
b=R(acad.Documents.Add)
for v,val in [("PROXYNOTICE",0),("FILEDIA",0),("FONTALT","complex.shx"),("XLOADCTL",2)]:
    try: R(b.SetVariable,v,val); 
    except Exception as e: print("setvar",v,"fail",e)
print("已关代理弹窗等, 打开安防图...")
d=R(acad.Documents.Open, r"C:\监控管理max-shell\building_model\_dwg_in\secu_T1.dwg")
time.sleep(4)
print("打开:", R(getattr,d,"Name"))
lns=[]
for lay in R(getattr,d,"Layouts"): lns.append(lay.Name)
print("布局:", lns)
print("模型空间实体数:", R(getattr, R(getattr,d,"ModelSpace"),"Count"))
