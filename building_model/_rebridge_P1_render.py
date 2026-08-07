# -*- coding: utf-8 -*-
"""渲染 P1 各纠正簇: 红=图纸编号文字, 蓝=相机符号位置, 灰虚=修复前绑定, 绿实=修复后绑定."""
import os, io, sys, json, math
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
matplotlib.rcParams['font.sans-serif'] = ['Microsoft YaHei', 'SimHei']
matplotlib.rcParams['axes.unicode_minus'] = False

BASE = r"C:\监控管理max-shell\building_model"
OUT = BASE + r"\_cloudverify\P1_rebridge"
os.makedirs(OUT, exist_ok=True)
frames = json.load(open(BASE + r"\_p1fix_frames.json", encoding='utf-8'))
nums = json.load(open(BASE + r"\p1build_nums_raw.json", encoding='utf-8'))
res = json.load(open(BASE + r"\_rebridge_P1_result.json", encoding='utf-8'))
FILES = {'1F': '_p1fix3_1F', '2F': '_p1fix3_2F', '3F': '_p1fix3_3F',
         '4F': '_p1fix_4F', '5F': '_p1fix_5F'}


def wp(FL, c):
    f = frames[FL]; return (f['X0'] + c['x'], (f['Y0'] + f['H']) - c['y'])


for FL in ['1F', '2F', '3F']:
    changes = res[FL]['changes']  # [n, cur, opt, dd]
    if not changes: continue
    d = json.load(open(f"{BASE}\\zip\\{FILES[FL]}_cam_symbols.json", encoding='utf-8'))
    byn = {c['n']: c for c in d['cameras']}
    npos = {n['num']: (n['x'], n['y']) for n in nums[FL]}
    # 涉及的label与符号
    labs = set()
    syms = []
    for n, cur, opt, dd in changes:
        labs.add(cur); labs.add(opt)
        syms.append(byn[n])
    xs = [wp(FL, s)[0] for s in syms] + [npos[l][0] for l in labs]
    ys = [wp(FL, s)[1] for s in syms] + [npos[l][1] for l in labs]
    pad = 3000
    fig, ax = plt.subplots(figsize=(11, 9))
    # 文字(红)
    for l in labs:
        px, py = npos[l]
        ax.plot(px, py, 'rs', ms=9)
        ax.annotate(l, (px, py), color='red', fontsize=11, weight='bold',
                    xytext=(6, 6), textcoords='offset points')
    # 符号(蓝) + 前后绑定
    for n, cur, opt, dd in changes:
        c = byn[n]; sx, sy = wp(FL, c)
        ax.plot(sx, sy, 'o', color='blue', ms=11, mfc='none', mew=2)
        ax.annotate(f"符号n{n}", (sx, sy), color='blue', fontsize=10,
                    xytext=(6, -14), textcoords='offset points')
        # before: cur label
        bx, by = npos[cur]
        ax.annotate("", xy=(bx, by), xytext=(sx, sy),
                    arrowprops=dict(arrowstyle='->', color='gray', ls='--', lw=1.6))
        # after: opt label
        ax_, ay = npos[opt]
        ax.annotate("", xy=(ax_, ay), xytext=(sx, sy),
                    arrowprops=dict(arrowstyle='->', color='green', lw=2.4))
        ax.plot(ax_, ay, '*', color='green', ms=16)
    ax.set_xlim(min(xs)-pad, max(xs)+pad)
    ax.set_ylim(min(ys)-pad, max(ys)+pad)
    ax.set_aspect('equal')
    ax.set_title(f"P1 {FL} 交叉纠正  (红方=图纸编号文字, 蓝圈=相机符号, 灰虚=修复前绑定, 绿实=修复后)")
    ax.grid(True, ls=':', alpha=0.4)
    fig.tight_layout()
    p = f"{OUT}\\P1_{FL}_rebridge.png"
    fig.savefig(p, dpi=110); plt.close(fig)
    print("saved", p)
print("DONE")
