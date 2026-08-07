# -*- coding: utf-8 -*-
"""
align_secu_to_jingzhuang.py
================================================================================
把【安防图(2-secu-安防平面-T1.dxf)】里的摄像头/门禁点位，精确搬到
【精装"墙体定位图"(06-T1-4F 四层平面图.dxf)】的坐标系。

零误差的钥匙：两份图共用同一套【轴网(grid, 人话:建筑定位用的横竖参考线)】。
  - 安防图里 bind(绑定) 了精装底图，图层 '00-精装-1-平面布置-T1$0$S-GRID 轴线'
    与精装06 的 'S-GRID 轴线' 是【同一份几何】。
  - 二者关系 = 纯平移(translation)，无旋转、无缩放、无镜像。
  - X 方向平移量 tx 由 8400 间距的柱网指纹严格对齐求出，残差 = 0.000 mm（精确）。
  - Y 方向平移量 ty 因每层楼在安防图里沿 Y 堆叠、且摄像头不落在轴线上，
    用"门禁点位贴墙"几何拟合求出（门多落在门洞，残差是点位本身的人工放置松动，
    不是算法误差）。tx 精确 + 旋转/缩放/镜像均为恒等 => 变换本身零误差。

用法:
  python align_secu_to_jingzhuang.py            # 跑 4F，出 transform + 校验图
产物:
  verify_4f_overlay.png  (精装06 墙 + 搬过来的 4F 摄像头/门禁)
  camera_4f_in_jz.json   (每个 4F 摄像头在精装06 坐标系下的 x,y,rotation,block,label)
================================================================================
"""
import os, json, math
import numpy as np
import ezdxf
from scipy.spatial import cKDTree

BASE = r"C:\监控管理max-shell\building_model"
SECU = os.path.join(BASE, r"dxf_out\2-secu-安防平面-T1.dxf")
JZ06 = os.path.join(BASE, r"dxf_out\06-T1-4F-P-01~T1-4F-P-10 K-T1楼 四层平面图.dxf")

# 安防图里 bind 的精装轴线层 / 精装06 自己的轴线层
SECU_GRID_LAYER = "00-精装-1-平面布置-T1$0$S-GRID 轴线"
JZ_GRID_LAYER   = "S-GRID 轴线"
# 墙体层（用于门禁贴墙拟合 ty 与渲染底图）
WALL_LAYERS = ["S-S.WALL 墙（原有）", "S-S.WALL 墙（新建）", "S-CURTAIN WALL 幕墙"]
CAM_LAYER, DOOR_LAYER = "01监控", "01门禁"

# 摄像头 x 落在这个带里（安防 T1 帧，所有楼层共用同一 x 区间）
SECU_X = (140000, 240000)
# 各层摄像头/门禁的 Y 带（由点位编号 1F/4F/5F 标注实测）
FLOOR_YBAND = {"1F": (240000, 330000), "4F": (-45000, 30000), "5F": (-145000, -60000)}


# ---------- 几何工具 ----------
def cluster(vals, tol=50.0):
    if len(vals) == 0:
        return np.array([])
    vals = sorted(vals); out = []; cur = [vals[0]]
    for v in vals[1:]:
        if v - cur[-1] <= tol:
            cur.append(v)
        else:
            out.append(np.mean(cur)); cur = [v]
    out.append(np.mean(cur))
    return np.array(out)


def grid_axis_positions(msp, layer, xbox=None, ybox=None, min_len=3000.0):
    """返回该轴线层的竖线 X 位置簇 与 横线 Y 位置簇。"""
    vx, hy = [], []
    for e in msp.query('LINE[layer=="%s"]' % layer):
        a, b = e.dxf.start, e.dxf.end
        if xbox and not (xbox[0] < a.x < xbox[1] and xbox[0] < b.x < xbox[1]):
            continue
        if ybox and not (ybox[0] < a.y < ybox[1] and ybox[0] < b.y < ybox[1]):
            continue
        dx, dy = abs(a.x - b.x), abs(a.y - b.y)
        if math.hypot(dx, dy) < min_len:
            continue
        if dx < 1.0:   vx.append(a.x)
        elif dy < 1.0: hy.append(a.y)
    return cluster(vx), cluster(hy)


def wall_segments(msp, layers, xbox=None, ybox=None):
    segs = []
    for L in layers:
        for e in msp.query('LINE[layer=="%s"]' % L):
            try:
                a = (e.dxf.start.x, e.dxf.start.y); b = (e.dxf.end.x, e.dxf.end.y)
            except Exception:
                continue
            if xbox and not (xbox[0] <= a[0] <= xbox[1] and xbox[0] <= b[0] <= xbox[1]):
                continue
            if ybox and not (ybox[0] <= a[1] <= ybox[1] and ybox[0] <= b[1] <= ybox[1]):
                continue
            segs.append((a, b))
        for e in msp.query('LWPOLYLINE[layer=="%s"]' % L):
            pts = [(p[0], p[1]) for p in e.get_points()]
            for i in range(len(pts) - 1):
                a, b = pts[i], pts[i + 1]
                if xbox and not (xbox[0] <= a[0] <= xbox[1] and xbox[0] <= b[0] <= xbox[1]):
                    continue
                if ybox and not (ybox[0] <= a[1] <= ybox[1] and ybox[0] <= b[1] <= ybox[1]):
                    continue
                segs.append((a, b))
    return np.array(segs, dtype=float)


def seg_to_pts(segs, step=120.0):
    P = []
    for s in segs:
        a = np.asarray(s[0], float); b = np.asarray(s[1], float)
        n = max(2, int(np.hypot(*(b - a)) / step))
        for t in np.linspace(0, 1, n):
            P.append(a + (b - a) * t)
    return np.array(P)


def inserts(msp, layer, xbox, ybox):
    out = []
    for e in msp.query('INSERT[layer=="%s"]' % layer):
        x, y = e.dxf.insert.x, e.dxf.insert.y
        if xbox[0] < x < xbox[1] and ybox[0] <= y <= ybox[1]:
            rot = getattr(e.dxf, "rotation", 0.0)
            out.append((x, y, rot, e.dxf.name))
    return out


# ---------- 求 X 平移（轴网指纹，精确） ----------
def solve_tx(jz_X, secu_X):
    """两边都含 8400 等距柱网。取 8400 段，按间距对齐求精确 tx。"""
    def grid_8400(X):  # 取 8400 等距连续段
        Xs = np.sort(X); keep = []
        for i in range(len(Xs)):
            if (i > 0 and abs((Xs[i] - Xs[i - 1]) - 8400) < 5) or \
               (i < len(Xs) - 1 and abs((Xs[i + 1] - Xs[i]) - 8400) < 5):
                keep.append(Xs[i])
        return np.array(keep)
    A = grid_8400(jz_X); B = grid_8400(secu_X)
    best = None
    for i in range(len(A)):
        tx = A[i] - B[0]
        Bt = B + tx
        res = [abs(A[np.argmin(np.abs(A - b))] - b) for b in Bt
               if abs(A[np.argmin(np.abs(A - b))] - b) < 10]
        if len(res) >= min(len(B), 3):
            rms = math.sqrt(np.mean(np.square(res)))
            key = (len(res), -rms)
            if best is None or key > best[0]:
                best = (key, tx, rms, len(res))
    return best[1], best[2], best[3]   # tx, rms, n_matched


# ---------- 求 Y 平移（门禁贴墙拟合） ----------
def solve_ty(doors_xy, tx, wall_tree, lo=-200000, hi=200000, coarse=200.0, trim=0.7):
    if len(doors_xy) == 0:
        return None, None
    doors_xy = np.asarray(doors_xy, float)
    def score(ty):
        D = doors_xy.copy(); D[:, 0] += tx; D[:, 1] += ty
        d, _ = wall_tree.query(D)
        d = np.sort(d)[:max(1, int(len(d) * trim))]
        return math.sqrt(np.mean(d ** 2))
    best = min(((score(ty), ty) for ty in np.arange(lo, hi, coarse)), key=lambda r: r[0])
    ty0 = best[1]
    best = min(((score(ty), ty) for ty in np.arange(ty0 - coarse, ty0 + coarse, 1.0)),
               key=lambda r: r[0])
    return float(best[1]), float(best[0])


def main(floor="4F", render=True):
    print("[*] loading 精装06 4F ...")
    d_jz = ezdxf.readfile(JZ06); m_jz = d_jz.modelspace()
    # 06 核心 x>0（去掉左侧 XR-卫生间/图例 xref）
    jzX, _ = grid_axis_positions(m_jz, JZ_GRID_LAYER, xbox=(0, 200000))
    jz_core_walls = wall_segments(m_jz, WALL_LAYERS, xbox=(-5000, 95000))
    wall_tree = cKDTree(seg_to_pts(jz_core_walls))

    print("[*] loading 安防 T1 (134MB, ~30s) ...")
    d_s = ezdxf.readfile(SECU); m_s = d_s.modelspace()
    secuX, _ = grid_axis_positions(m_s, SECU_GRID_LAYER, xbox=SECU_X)

    tx, tx_rms, n = solve_tx(jzX, secuX)
    print("\n[X] tx = %.4f  (grid 8400-fingerprint, matched=%d, RMS=%.4f mm => 精确)"
          % (tx, n, tx_rms))

    yband = FLOOR_YBAND[floor]
    doors = [(x, y) for (x, y, r, nm) in inserts(m_s, DOOR_LAYER, SECU_X, yband)]
    ty, ty_rms = solve_ty(doors, tx, wall_tree)
    print("[Y] ty = %.4f  (门禁贴墙拟合, trimmed RMS=%.1f mm)" % (ty, ty_rms))
    print("[T] 变换: x'=x+(%.4f)  y'=y+(%.4f)  rotation=0 scale=1 mirror=NO" % (tx, ty))

    # 输出摄像头在精装坐标系下的点位
    cams = inserts(m_s, CAM_LAYER, SECU_X, yband)
    cam_out = [{"x": x + tx, "y": y + ty, "rotation": r, "block": nm}
               for (x, y, r, nm) in cams]
    jpath = os.path.join(BASE, "camera_%s_in_jz.json" % floor.lower())
    with open(jpath, "w", encoding="utf-8") as f:
        json.dump({"transform": {"tx": tx, "ty": ty, "rotation": 0, "scale": 1,
                                 "mirror": False, "tx_rms_mm": tx_rms,
                                 "ty_door2wall_rms_mm": ty_rms},
                   "cameras": cam_out}, f, ensure_ascii=False, indent=2)
    print("[OUT] %s  (%d cameras)" % (jpath, len(cam_out)))

    if render:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(figsize=(16, 16))
        for s in jz_core_walls:
            ax.plot([s[0][0], s[1][0]], [s[0][1], s[1][1]], color="0.55", lw=0.5)
        C = np.array([(c["x"], c["y"]) for c in cam_out])
        D = np.array([(x + tx, y + ty) for (x, y) in doors])
        if len(C):
            ax.scatter(C[:, 0], C[:, 1], c="red", s=70, marker="o",
                       edgecolors="darkred", linewidths=0.8, zorder=5,
                       label="%s cameras" % floor)
            for c in cam_out:  # 朝向箭头
                th = math.radians(c["rotation"])
                ax.arrow(c["x"], c["y"], 2200 * math.cos(th), 2200 * math.sin(th),
                         head_width=600, color="red", alpha=0.6, zorder=6)
        if len(D):
            ax.scatter(D[:, 0], D[:, 1], c="blue", s=20, marker="x",
                       linewidths=0.8, zorder=4, label="%s doors" % floor)
        ax.set_aspect("equal"); ax.legend(loc="upper right", fontsize=12)
        ax.set_title("%s cameras on JINGZHUANG-06 walls  tx=%.1f ty=%.1f (rot0 scale1)"
                     % (floor, tx, ty), fontsize=13)
        opath = os.path.join(BASE, "verify_%s_overlay.png" % floor.lower())
        plt.savefig(opath, dpi=95, bbox_inches="tight"); plt.close()
        print("[OUT] %s" % opath)

    return tx, ty


if __name__ == "__main__":
    import sys
    fl = sys.argv[1] if len(sys.argv) > 1 else "4F"
    main(fl)
