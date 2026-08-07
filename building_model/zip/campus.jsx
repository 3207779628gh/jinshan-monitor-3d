/* ============================================================
   CampusView — 园区总览 · 等轴测透视线稿体块
   6栋楼: 按真实宽高比+楼层数堆叠
   布局(图二): 上排 8/9/1, 下排 5/3/2
   ============================================================ */

function iso(p, cx, cy, z) {
  const sx = (p[0] - p[1]) * 0.866;
  const sy = (p[0] + p[1]) * 0.5;
  return [cx + sx, cy + sy - z];
}

/* 单栋楼体块 */
function CampusBlock({ bld, pos, scale, selected, hovered, onSelect, onHover, onEnterFloor }) {
  const [expanded, setExpanded] = React.useState(false);
  const fp = bld.footprint;
  const n = fp.length;
  const floorH = 0.18 * scale;
  const totalH = bld.floors * floorH;
  const cx = pos[0], cy = pos[1];

  const topPts = fp.map(([x, y]) => iso([x * scale, y * scale], cx, cy, totalH));
  const botPts = fp.map(([x, y]) => iso([x * scale, y * scale], cx, cy, 0));

  const sideFaces = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    sideFaces.push([botPts[i], botPts[j], topPts[j], topPts[i]]);
  }

  const floorLines = [];
  for (let fl = 1; fl < bld.floors; fl++) {
    const z = fl * floorH;
    const pts = fp.map(([x, y]) => iso([x * scale, y * scale], cx, cy, z));
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      floorLines.push([pts[i], pts[j]]);
    }
  }

  const f2 = (p) => p[0].toFixed(1) + "," + p[1].toFixed(1);
  const topPath = topPts.map((p, i) => (i ? "L" : "M") + f2(p)).join(" ") + " Z";

  const isActive = selected || hovered;
  const op = (hovered && !selected) ? 0.45 : (selected ? 1 : 0.7);

  const mid = fp.reduce((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]);
  const midIso = iso([mid[0] * scale / n, mid[1] * scale / n], cx, cy, totalH + 0.3);

  const flList = bld._floors || [];

  function handleClick(e) {
    e.stopPropagation();
    if (expanded) {
      setExpanded(false);
    } else {
      setExpanded(true);
      onSelect(bld);
    }
  }

  return (
    <g className="campus-block" style={{ cursor: "pointer", transition: "opacity 0.25s" }}
       opacity={op}
       onClick={handleClick}
       onMouseEnter={() => onHover(bld)}
       onMouseLeave={() => onHover(null)}>
      {/* 侧面 */}
      {sideFaces.map((face, i) => (
        <polygon key={"s" + i} points={face.map(f2).join(" ")}
                 fill={isActive ? "#e8edf3" : "#f5f7fa"}
                 stroke={isActive ? "#5a7a9a" : "#bcc8d6"} strokeWidth="0.6" />
      ))}
      {/* 楼层线 */}
      {floorLines.map(([a, b], i) => (
        <line key={"fl" + i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]}
              stroke={isActive ? "#90aac0" : "#d4dce6"} strokeWidth="0.25"
              strokeDasharray={isActive ? "1.5,0.8" : "1,1"} />
      ))}
      {/* 顶面 */}
      <path d={topPath} fill={isActive ? "#dce8f4" : "#eef3f8"}
            stroke={isActive ? "#3d6a99" : "#8aa4be"} strokeWidth="0.8" />

      {/* 楼栋名标签 */}
      <g transform={"translate(" + (midIso[0] - 38) + "," + (midIso[1] - 10) + ")"}>
        <rect width="76" height="20" rx="4" fill="white"
              stroke={isActive ? "#3d6a99" : "#bcc8d6"} strokeWidth="0.5"
              filter="url(#label-shadow)" />
        <text x="38" y="14" textAnchor="middle"
              style={{ font: "600 10px var(--sans)", fill: isActive ? "#185FA5" : "#5a7a9a" }}>
          {bld.name} · {bld.floors}F
        </text>
      </g>

      {/* 展开楼层标签 */}
      {(expanded || selected) && flList.map((fl) => {
        const z = (fl.num - 0.5) * floorH;
        const pt = iso([mid[0] * scale / n, mid[1] * scale / n], cx, cy, z);
        return (
          <g key={fl.id} transform={"translate(" + (pt[0] - 22) + "," + (pt[1] - 7) + ")"}
             onClick={(e) => { e.stopPropagation(); if (onEnterFloor) onEnterFloor(fl); }}
             style={{ cursor: "pointer" }}>
            <rect width="44" height="14" rx="3" fill="white"
                  stroke="#3d6a99" strokeWidth="0.4" />
            <text x="22" y="10" textAnchor="middle"
                  style={{ font: "500 7.5px var(--sans)", fill: "#185FA5" }}>
              {fl.num}F
            </text>
          </g>
        );
      })}
    </g>
  );
}

/* 园区总览主组件 */
function CampusView({ onEnterFloor }) {
  const [selected, setSelected] = React.useState(null);
  const [hovered, setHovered] = React.useState(null);
  const campus = window.CAMPUS;

  if (!campus) return <div style={{ padding: 40, color: "#999" }}>加载中…</div>;

  const buildings = campus.buildings.map(b => {
    const floList = b.floors_list_ref && window[b.floors_list_ref] ? window[b.floors_list_ref] : [];
    return { ...b, _floors: floList };
  });

  const layout = {
    "B8": [-175, -80],
    "B9": [0, -65],
    "B1": [175, -50],
    "B5": [-155, 85],
    "B3": [0, 75],
    "B2": [155, 90],
  };

  const focus = hovered || selected;
  const focusFloors = focus ? focus._floors : [];
  const focusStats = focusFloors.reduce((a, f) => {
    const s = typeof floorStats === "function" ? floorStats(f) : { total: 0, online: 0, alarm: 0, offline: 0 };
    return { total: a.total + s.total, online: a.online + s.online, alarm: a.alarm + s.alarm, offline: a.offline + s.offline };
  }, { total: 0, online: 0, alarm: 0, offline: 0 });

  return (
    <div className="campus-wrap">
      <div className="campus-stage" onMouseLeave={() => setHovered(null)}>
        <svg viewBox="-380 -200 760 430" style={{ width: "100%", height: "100%", display: "block" }}>
          <defs>
            <filter id="label-shadow" x="-10%" y="-10%" width="120%" height="130%">
              <feDropShadow dx="0" dy="1" stdDeviation="1.5" floodOpacity="0.08" />
            </filter>
          </defs>
          {/* 地面网格 */}
          {[0, 50, 100, 150, 200].map(y => (
            <line key={"gl" + y} x1="-380" y1={y} x2="380" y2={y}
                  stroke="#e8ecf0" strokeWidth="0.25" strokeDasharray="5,5" />
          ))}
          {buildings.map((bld) => {
            const p = layout[bld.id] || [0, 0];
            return <CampusBlock key={bld.id} bld={bld} pos={p}
              selected={selected && selected.id === bld.id}
              hovered={hovered && hovered.id === bld.id}
              onSelect={setSelected} onHover={setHovered}
              onEnterFloor={onEnterFloor} />;
          })}
        </svg>
        <div className="campus-hint">
          <span style={{ fontSize: 14 }}>🏢</span> 悬停查看楼栋 · 点击展开楼层 · 点击楼层进入监控
        </div>
      </div>

      {/* 右侧信息面板 */}
      <aside className="campus-aside">
        <div className="ca-head">
          <div className="ca-eyebrow">金山软件园</div>
          <h2>武汉 · 11号地块</h2>
          <p>智能化监控可视化系统</p>
        </div>
        <div className="ca-grid">
          <div className="ca-stat"><div className="v">{buildings.length}</div><div className="k">栋建筑</div></div>
          <div className="ca-stat"><div className="v">{buildings.reduce((a, b) => a + b.floors, 0)}</div><div className="k">总楼层</div></div>
          <div className="ca-stat"><div className="v">{buildings.reduce((a, b) => a + b.cam_total, 0)}</div><div className="k">监控点位</div></div>
        </div>

        {focus && (
          <React.Fragment>
            <div className="ca-sec-t">{focus.name} · {focus.use}</div>
            <div className="ca-grid ca-grid-sm">
              <div className="ca-stat"><div className="v">{focus.floors}</div><div className="k">楼层</div></div>
              <div className="ca-stat"><div className="v">{focusStats.total}</div><div className="k">点位</div></div>
              <div className="ca-stat online"><div className="v">{focusStats.online}</div><div className="k">在线</div></div>
            </div>
            {focusFloors.length > 0 && (
              <div className="ca-floors">
                {focusFloors.map((f) => {
                  const s = typeof floorStats === "function" ? floorStats(f) : { total: 0, online: 0 };
                  return (
                    <div key={f.id} className="ca-floor"
                         onClick={() => { if (onEnterFloor) onEnterFloor(f); }}>
                      <span className="ca-floor-num">{f.num}F</span>
                      <div>
                        <div className="ca-floor-name">{f.name.split("·")[1] ? f.name.split("·")[1].trim() : f.name}</div>
                        <div className="ca-floor-meta">{s.total}路 · 在线{s.online}</div>
                      </div>
                      <span className="ca-floor-arrow">›</span>
                    </div>
                  );
                })}
              </div>
            )}
          </React.Fragment>
        )}

        <div className="ca-sec-t" style={{ marginTop: 12 }}>楼栋列表</div>
        <div className="ca-list">
          {buildings.map((bld) => (
            <div key={bld.id}
                 className={"ca-row" + (selected && selected.id === bld.id ? " on" : "")}
                 onMouseEnter={() => setHovered(bld)}
                 onMouseLeave={() => setHovered(null)}
                 onClick={() => setSelected(bld)}>
              <span className="ca-chip">{bld.name}</span>
              <div>
                <div className="ca-name">{bld.use}</div>
                <div className="ca-meta">{bld.floors}层 · {bld.cam_total}路</div>
              </div>
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}

window.CampusView = CampusView;