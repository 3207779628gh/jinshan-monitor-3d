# -*- coding: utf-8 -*-
"""P1 从零重建 · 房名构建: 读 p1build_rooms_raw.json + p1build_frames.json,
过滤真房名(≥2中文, 去数字/标高/标题/图例/技术注), 世界->帧内局部坐标, 去重, 出 zip\T1-P1_{FL}_rooms.json(viewer格式)."""
import sys, io, json
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
BASE = r"C:\监控管理max-shell\building_model"
raw = json.load(open(BASE + r"\p1build_rooms_raw.json", encoding='utf-8'))
fr = json.load(open(BASE + r"\p1build_frames.json", encoding='utf-8'))

BLACK = ['综合安防', '平面图', '示意图', '防火分区', '位置', '图例', '说明', '版权', '设计',
         '联系', '电话', '电邮', '武汉金山', '金山集团', '项目', '竣工', '标高', '梁下', '敷设',
         '槽盒', '桥架', '机柜', '预留洞', '配电', '金属', '布线', '光纤', '通信', '信号线',
         '电缆', '规格', '图纸', '比例', '转下', '贴地', '弱电智能', '总部']

def zh(t): return sum(1 for c in t if '一' <= c <= '鿿')

def is_room(t):
    t = t.strip()
    if zh(t) < 2: return False
    if any(b in t for b in BLACK): return False
    # 去掉明显是尺寸/编号混合(含 mm/m² 等)
    if 'mm' in t.lower() or '㎡' in t: return False
    return True

for FL in ['1F', '2F', '3F', '4F', '5F']:
    f = fr[FL]; X0, Y0, W, H = f['X0'], f['Y0'], f['W'], f['H']; Y1 = Y0 + H
    out = []; seen = set()
    for d in raw.get(FL, []):
        n = d['n'].strip()
        if not is_room(n): continue
        lx = d['x'] - X0; ly = Y1 - d['y']
        if not (-W * 0.03 <= lx <= W * 1.03 and -H * 0.03 <= ly <= H * 1.03): continue
        key = (n, round(lx / 400), round(ly / 400))
        if key in seen: continue
        seen.add(key)
        out.append({'n': n, 'x': round(lx, 1), 'y': round(ly, 1)})
    json.dump(out, open(BASE + rf"\zip\p1build_{FL}_rooms.json", 'w', encoding='utf-8'), ensure_ascii=False)
    print(f"{FL}: {len(out)} 房名 -> zip\\p1build_{FL}_rooms.json  样例: {[o['n'] for o in out[:8]]}")
