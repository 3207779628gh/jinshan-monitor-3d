import sys, win32com.client as w
try:
    acad = w.GetActiveObject("AutoCAD.Application"); print("已连上运行中的AutoCAD")
except Exception:
    print("没有运行中的实例, 尝试启动...")
    acad = w.Dispatch("AutoCAD.Application"); acad.Visible = True; print("已启动AutoCAD")
print("版本:", acad.Version)
print("打开文档数:", acad.Documents.Count)
try: print("当前文档:", acad.ActiveDocument.Name)
except Exception as e: print("无活动文档:", e)
