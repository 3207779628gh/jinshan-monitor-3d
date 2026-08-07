# -*- coding: utf-8 -*-
"""精确渲图: 以每个"提议改动"cam的世界坐标为中心, 放大4000mm, 画
   红^=编号文字 蓝x=符号 绿o=cam当前绑定; 并标出 old->new。人眼确认真伪。
   数据来自 _rebridge_T1_detail.json (含每层 A / texts / syms / changes)。
"""
import sys, re, json, os
sys.stdout.reconfigure(encoding='utf-8')
import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

Z = r"C:\监控管理max-shell\building_model\zip"
OUT = r"C:\监控管理max-shell\building_model\_cloudverify\T1_rebridge"
os.makedirs(OUT, exist_ok=True)
detail = json.load(open(r"C:\监控管理max-shell\building_model\_rebridge_T1_detail.json", encoding='utf-8'))
getxy_map = {"T1_1F": lambda c: (c.get("cx"), c.get("cy")),
             "T1_4F": lambda c: (c.get("x"), c.get("y")),
             "T1_5F": lambda c: (c.get("x"), c.get("y"))}


def app(A, lx, ly):
    A = np.array(A); v = np.array([lx, ly, 1]) @ A; return v[0], v[1]


def asc(s): return re.sub(r'[^\x00-\x7f]', '', s)


for flid, dd in detail.items():
    A = dd["A"]; ft = dd["texts"]; fs = dd["syms"]; changes = dd["changes"]
    d = json.load(open(f"{Z}\\{flid}_cam_symbols.json", encoding='utf-8'))
    cams = d["cameras"] if isinstance(d, dict) else d
    getxy = getxy_map[flid]
    camw = []
    for c in cams:
        lx, ly = getxy(c)
        if lx is None: continue
        wx, wy = app(A, lx, ly)
        camw.append((c.get("label", ""), wx, wy))
    for ci, ch in enumerate(changes):
        cx, cy = ch["cam_wx"], ch["cam_wy"]; R = 4000
        fig, ax = plt.subplots(figsize=(8, 8))
        for t, tx, ty in ft:
            if abs(tx-cx) < R and abs(ty-cy) < R:
                ax.plot(tx, ty, 'r^', ms=11)
                ax.annotate(asc(t).split('-', 1)[-1], (tx, ty), color='red', fontsize=10,
                            xytext=(4, 6), textcoords='offset points', weight='bold')
        for sx, sy in fs:
            if abs(sx-cx) < R and abs(sy-cy) < R:
                ax.plot(sx, sy, 'bx', ms=13, mew=2)
        for lbl, wx, wy in camw:
            if abs(wx-cx) < R and abs(wy-cy) < R:
                ax.plot(wx, wy, 'go', ms=7, alpha=0.6)
                ax.annotate(asc(lbl).split('-', 1)[-1], (wx, wy), color='green', fontsize=9,
                            xytext=(4, -13), textcoords='offset points')
        # highlight this change
        ax.plot(cx, cy, 'ms', ms=14, mfc='none', mew=2)
        newt = [t for t in ft if t[0] == ch["new"]]
        if newt:
            ax.annotate("", xy=(newt[0][1], newt[0][2]), xytext=(cx, cy),
                        arrowprops=dict(arrowstyle="->", color='magenta', lw=2))
        ax.set_title(f"{flid}  PROPOSED {asc(ch['old'])} -> {asc(ch['new'])}\n"
                     f"magenta box=this cam(current={asc(ch['old'])}), arrow->new text")
        ax.set_aspect('equal'); ax.grid(True, alpha=0.3)
        ax.set_xlim(cx-R, cx+R); ax.set_ylim(cy-R, cy+R)
        fp = f"{OUT}\\zoom_{flid}_{ci}_{asc(ch['old']).replace('/','')}.png"
        fig.savefig(fp, dpi=115, bbox_inches='tight'); plt.close(fig)
        print("saved", fp, "| old", ch["old"], "-> new", ch["new"])
