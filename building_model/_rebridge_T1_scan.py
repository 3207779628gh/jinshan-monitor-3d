# -*- coding: utf-8 -*-
import sys, re, collections
sys.stdout.reconfigure(encoding='utf-8')
import ezdxf
from ezdxf.math import Matrix44
DXF=r"C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T1.dxf"
doc=ezdxf.readfile(DXF); msp=doc.modelspace()
layer_txt=collections.Counter()
samples=collections.defaultdict(list)
blocknames=collections.Counter()
jk_texts=[]
JK_RE=re.compile(r'\dF?-?\d?JK\d+')
def walk(layout,m,depth=0):
    for e in layout:
        dt=e.dxftype()
        if dt in ("TEXT","MTEXT","ATTRIB"):
            try: txt=(e.plain_text() if dt=="MTEXT" else e.dxf.text) or ""
            except: txt=getattr(e.dxf,"text","") or ""
            txt=txt.strip()
            if not txt: continue
            lay=e.dxf.layer
            layer_txt[lay]+=1
            if len(samples[lay])<8: samples[lay].append(txt)
            if JK_RE.search(txt):
                ins=e.dxf.insert; p=m.transform((ins[0],ins[1],0))
                jk_texts.append((txt,lay,round(p[0],1),round(p[1],1)))
        elif dt=="INSERT":
            nm=e.dxf.name or ""
            blocknames[nm]+=1
            try: bm=m@e.matrix44()
            except: bm=m
            blk=doc.blocks.get(e.dxf.name)
            if blk is not None and depth<8: walk(blk,bm,depth+1)
walk(msp,Matrix44(),0)
print("=== TEXT layers (count) ===")
for lay,c in layer_txt.most_common(30):
    print(f"{c:5} {lay}  | e.g. {samples[lay][:5]}")
print("\n=== JK-like texts:",len(jk_texts))
for t in jk_texts[:40]: print(t)
print("\n=== block names containing 机/摄/球/眼/JK/相机 ===")
for nm,c in blocknames.most_common():
    if any(k in nm for k in ('机','摄','球','眼','相机','JK','监控','半','枪','鱼')):
        print(f"{c:4} {nm}")
