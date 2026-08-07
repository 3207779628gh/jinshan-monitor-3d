/* ============================================================
   三栏 VMS 监控墙 — 落地 可视化监控系统.dc.html
   左: 真实设备树(T1 楼 5F/4F/1F)  中: 真实矢量平面 + 真摄像头点位
   右: 多分屏视频墙(真 go2rtc WebRTC) + 底部回放时间轴(诚实占位)
   交互: 单击平面点位=接入选中格 · 双击=单画面 · 选格=点视频格
   依赖: geom.js(真几何) + data.jsx(FLOORS/getFloorCameras/floorStats/FLOOR_GEOM)
   ============================================================ */

/* ---------- 跨层摄像头索引 ---------- */
const ALL_CAMS = [];
FLOORS.forEach((f) => getFloorCameras(f).forEach((c) => ALL_CAMS.push(c)));
const CAM_BY_ID = {};
ALL_CAMS.forEach((c) => { CAM_BY_ID[c.id] = c; });
function findCam(id) { return id ? (CAM_BY_ID[id] || null) : null; }
function camStream(c) { return c && c.gb ? ("cam_" + c.gb) : ""; }

/* ---------- 工具 ---------- */
const pad2 = (n) => String(n).padStart(2, "0");
function fmtSec(sec) { sec = Math.max(0, Math.min(86399, Math.floor(sec))); return `${pad2(Math.floor(sec / 3600))}:${pad2(Math.floor((sec % 3600) / 60))}:${pad2(sec % 60)}`; }
function useClock() {
  const [now, setNow] = React.useState(new Date());
  React.useEffect(() => { const iv = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(iv); }, []);
  return now;
}
function statusZh(s) { return s === "online" ? "在线" : s === "alarm" ? "报警" : s === "uninstalled" ? "图纸未装" : "离线"; }
const TYPE_ZH = { dome: "半球", bullet: "枪机", fixed: "枪机", fisheye: "鱼眼", fy: "鱼眼", ptz: "快球", "speed-dome": "快球", face: "人脸识别", "face-bullet": "枪型人脸识别", qj: "人脸识别", eagle: "鹰眼", elevator: "电梯半球", "anti-smoke": "防油烟", reserved: "预留" };
function typeZh(t) { return TYPE_ZH[t] || t || ""; }

/* ---------- 真实时视频(go2rtc WebRTC) ---------- */
const LIVE_START_CONCURRENCY = 4;
const LIVE_PAGE_LIMIT = 9;
const liveStartQueue = [];
let liveStartActive = 0;

function drainLiveStartQueue() {
  while (liveStartActive < LIVE_START_CONCURRENCY && liveStartQueue.length) {
    const job = liveStartQueue.shift();
    liveStartActive += 1;
    Promise.resolve().then(job.run).then(job.resolve, job.reject).finally(() => {
      liveStartActive -= 1;
      drainLiveStartQueue();
    });
  }
}

function queueLiveStart(run) {
  return new Promise((resolve, reject) => {
    liveStartQueue.push({ run, resolve, reject });
    drainLiveStartQueue();
  });
}

function releaseLiveStreams(codes) {
  if (!codes.length) return;
  fetch("/api/live/release", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ codes }),
    keepalive: true,
  }).catch(() => {});
}

function getLiveCodes(cells) {
  return [...new Set(cells.map((id) => findCam(id)).filter((c) => c && c.gb).map((c) => c.gb))];
}

async function requestLiveStream(code, signal) {
  const r = await fetch("/api/play?code=" + encodeURIComponent(code), { signal });
  const j = await r.json();
  if (!r.ok || !j.stream) throw new Error(j.error || "平台取流失败");
  return j;
}

function LiveFeed({ cam }) {
  const [feed, setFeed] = React.useState({ stream: null, generation: null, revision: 0 });
  const [err, setErr] = React.useState(null);
  React.useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    setFeed({ stream: null, generation: null, revision: 0 }); setErr(null);
    if (!cam.gb) { setErr("该点位无国标编码 · 不可取流"); return; }
    queueLiveStart(() => requestLiveStream(cam.gb, controller.signal))
      .then((j) => { if (alive) setFeed({ stream: j.stream, generation: j.generation || 0, revision: 0 }); })
      .catch((e) => { if (alive && e.name !== "AbortError") setErr(e.message || "实时取流失败"); });
    return () => { alive = false; controller.abort(); };
  }, [cam.gb]);

  // go2rtc 重启后旧 iframe 不会自行恢复；检测到进程代次变化时只重载一次。
  React.useEffect(() => {
    if (!cam.gb) return;
    let alive = true; let recovering = false;
    const controller = new AbortController();
    const check = async () => {
      // 首路仍在队列中时不能再补发；只恢复已经显示、但 go2rtc 代次改变的画面。
      if (recovering || !feed.stream) return;
      try {
        const status = await fetch("/api/live/status", { cache: "no-store" }).then((r) => r.json());
        const generation = status.go2rtc && status.go2rtc.up ? status.go2rtc.generation : null;
        if (generation === null || feed.generation === generation) return;
        recovering = true;
        const j = await queueLiveStart(() => requestLiveStream(cam.gb, controller.signal));
        if (alive) {
          setFeed((prev) => ({ stream: j.stream, generation: j.generation || generation || 0, revision: prev.revision + 1 }));
          setErr(null);
        }
      } catch (e) {
        if (alive && e.name !== "AbortError") setErr(e.message || "实时取流失败");
      } finally { recovering = false; }
    };
    const iv = setInterval(check, 5000);
    return () => { alive = false; controller.abort(); clearInterval(iv); };
  }, [cam.gb, feed.stream, feed.generation]);

  if (err) return <div className="lf-msg">{err}</div>;
  if (!feed.stream) return <div className="lf-msg"><span className="lf-spin" />实时取流中…</div>;
  return <iframe key={feed.stream + ":" + feed.revision} className="lf-frame" title="live" src={"http://127.0.0.1:1984/stream.html?src=" + encodeURIComponent(feed.stream) + "&mode=webrtc,mse"} allow="autoplay;fullscreen" allowFullScreen />;
}

/* ---------- 真回放(imosPlayer 悬浮播放器, 仅 Windows+Chrome+WEBPlayer) ---------- */
const PB = {}; // idx -> {id, gb, owner}  在播回放窗格注册表, 供顶部控制条统一驱动
let pbOwnerSeq = 0;
function dayRange(dateStr) { const [y, m, d] = dateStr.split("-").map(Number); return [new Date(y, m - 1, d, 0, 0, 0), new Date(y, m - 1, d, 23, 59, 59)]; }
function secOfDay(t) { const d = new Date(t); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); }
function PlaybackCell({ idx, cam, dateStr }) {
  const ref = React.useRef(null);
  const [msg, setMsg] = React.useState("回放取流中…");
  React.useEffect(() => {
    setMsg("回放取流中…");
    if (!window.PlaybackSDK) { setMsg("回放 SDK 未加载(playback_sdk.js)"); return; }
    if (!cam.gb) { setMsg("该点位无国标编码 · 不可回放"); return; }
    let alive = true; let cellId = null;
    const owner = "pb-" + idx + "-" + (++pbOwnerSeq);
    (async () => {
      try {
        const id = await PlaybackSDK.createCell(ref.current, "pbcell_" + idx);
        if (!alive) { PlaybackSDK.destroyCell(id); return; }
        cellId = id; PB[idx] = { id, gb: cam.gb, owner };
        const [s, e] = dayRange(dateStr);
        const r = await PlaybackSDK.playRecord(id, cam.gb, s, e);
        if (!alive) return;
        setMsg(r && r.ErrCode === 0 ? "" : "回放失败 " + ((r && r.ErrCode !== undefined && r.ErrCode !== null) ? r.ErrCode : "") + ((r && r.ErrMsg) ? " " + r.ErrMsg : "") + (r && r.ErrCode === 55030 ? " · 回放链路超时（已请求经MS取流）" : ""));
      } catch (e2) { if (alive) setMsg("回放异常: " + ((e2 && e2.message) || e2)); }
    })();
    return () => {
      alive = false;
      if (PB[idx] && PB[idx].owner === owner) delete PB[idx];
      if (cellId) PlaybackSDK.destroyCell(cellId);
    };
  }, [cam.gb, dateStr, idx]);
  return (<React.Fragment>
    <div ref={ref} style={{ position: "absolute", inset: 0 }} />
    {msg && <div className="lf-msg" style={{ pointerEvents: "none" }}>{msg}</div>}
  </React.Fragment>);
}
function pbApplyAll(fn) { Object.keys(PB).forEach((k) => { try { fn(PB[k]); } catch (e) {} }); }

/* ============================================================
   左栏: 设备树(真实 T1 楼三层)
   ============================================================ */
function Tree({ activeId, onPick }) {
  const blds = (typeof BUILDINGS !== "undefined" && BUILDINGS) || [{ block: BUILDING.block, floors: FLOORS }];
  return (
    <aside className="col-tree">
      <div className="tree-sec">组织 / 楼层</div>
      <div className="tree-list">
        {blds.map((b) => (
          <div className="tree-bld" key={b.block}>
            <div className="tree-bld-row">
              <span style={{ fontSize: 11, color: "var(--faint)" }}>▾</span>
              <span className="tree-bld-ic">栋</span>
              {b.block}
            </div>
            {b.floors.map((f) => {
              const st = floorStats(f);
              const active = f.id === activeId;
              const dot = st.online > 0 ? "var(--green)" : "var(--gray)";
              return (
                <div key={f.id} className={"tree-floor" + (active ? " active" : "")} onClick={() => onPick(f)}>
                  <span className="tf-l"><span className="dot" style={{ width: 5, height: 5, background: dot }} />{f.name}</span>
                  <span className="tf-count">{st.online}/{st.total}</span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div className="tree-foot">绿点 = 在线可点击<br />灰点 = 离线 / 无信号</div>
    </aside>
  );
}

/* ============================================================
   中栏: 真实矢量平面 + 真摄像头点位(滚轮缩放/拖拽; 单击接入/双击单画面)
   坐标为模型 mm, 沿用 floor.jsx 的 PlanViewReal 渲染管线
   ============================================================ */
// ★视觉令牌单一真相源: 来自 design_tokens.json, 经 build_viewer_geom 注入 geom.js 成 window.DTOK
const DTOK = (typeof window !== "undefined" && window.DTOK) || {};
const _CAM = DTOK.camera || {}, _SC = _CAM.state_color || {}, _RL = DTOK.room_label || {};
const CAMCOL = { online: _SC.online || "#16a34a", offline: _SC.offline || "#dc2626", reserved: _SC.reserved || "#9aa0ab", unknown: _SC.unknown || "#b8860b", alarm: _SC.alarm || "#e0453f", uninstalled: "#6b7280", todo: "#9aa0ab" };
const CAMR = _CAM.radius_mm || 330, CAMRH = Math.round((_CAM.radius_mm || 330) * (_CAM.hover_scale || 1.5)), CAMRING = _CAM.ring_width_mm || 80;
function PlanWall({ floor, cams, assignedMap, onAssign, onAssignSingle }) {
  const geom = window.FLOOR_GEOM[floor.id];
  const W = geom.W, H = geom.H;
  const svgRef = React.useRef(null), sceneRef = React.useRef(null);
  const stRef = React.useRef({ s: 1, tx: 0, ty: 0, fitS: 1 });
  const [tip, setTip] = React.useState(null);

  React.useEffect(() => {
    const svg = svgRef.current, scene = sceneRef.current; if (!svg || !scene) return;
    const st = stRef.current;
    const apply = () => scene.setAttribute("transform", `translate(${st.tx} ${st.ty}) scale(${st.s})`);
    const fit = () => { const r = svg.getBoundingClientRect(); const sc = Math.min(r.width / W, r.height / H) * 0.92;
      st.fitS = sc; st.s = sc; st.tx = (r.width - W * sc) / 2; st.ty = (r.height - H * sc) / 2; apply(); };
    const onWheel = (e) => { e.preventDefault(); const r = svg.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top;
      const k = e.deltaY < 0 ? 1.15 : 1 / 1.15; const ns = Math.max(st.fitS * 0.6, Math.min(st.fitS * 80, st.s * k));
      st.tx = mx - (mx - st.tx) * ns / st.s; st.ty = my - (my - st.ty) * ns / st.s; st.s = ns; apply(); };
    let dr = false, px, py, moved = false;
    const onDown = (e) => { if (e.target.closest(".cam")) return; dr = true; moved = false; px = e.clientX; py = e.clientY; svg.style.cursor = "grabbing"; };
    const onMove = (e) => { if (!dr) return; if (Math.abs(e.clientX - px) + Math.abs(e.clientY - py) > 2) moved = true; st.tx += e.clientX - px; st.ty += e.clientY - py; px = e.clientX; py = e.clientY; apply(); };
    const onUp = () => { dr = false; svg.style.cursor = "grab"; };
    fit();
    svg.addEventListener("wheel", onWheel, { passive: false }); svg.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove); window.addEventListener("mouseup", onUp); window.addEventListener("resize", fit);
    return () => { svg.removeEventListener("wheel", onWheel); svg.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); window.removeEventListener("resize", fit); };
  }, [floor.id]);

  return (
    <div className="plan-canvas">
      <svg ref={svgRef} className="plan-svg">
        <g ref={sceneRef}>
          <g dangerouslySetInnerHTML={{ __html: geom.base }} />
          <g>{geom.rooms.map((rm, i) => (
            <text key={i} x={rm.x} y={rm.y} style={{ fontSize: _RL.font_size_mm || 320, fill: _RL.fill || "#34435c", textAnchor: "start", paintOrder: "stroke", stroke: _RL.halo || "#fff", strokeWidth: _RL.halo_width_mm || 90, strokeLinejoin: "round", fontWeight: _RL.weight || 600, pointerEvents: "none" }}>{rm.n}</text>
          ))}</g>
          <g>{cams.map((c) => {
            const cellIdx = assignedMap[c.id];
            const assigned = cellIdx != null;
            const reserved = c.reserved;
            const col = reserved ? CAMCOL.reserved : (CAMCOL[c.state] || (c.status === "online" ? CAMCOL.online : CAMCOL.offline));
            const hot = tip && tip.n === c.n;
            return (
              <g key={c.n} className="cam" style={{ cursor: "pointer" }}
                 onMouseEnter={() => setTip(c)} onMouseLeave={() => setTip(null)}
                 onClick={(e) => { e.stopPropagation(); onAssign(c); }}
                 onDoubleClick={(e) => { e.stopPropagation(); onAssignSingle(c); }}>
                <path d={c.d} fill="none" stroke={col} strokeWidth={hot ? 110 : 60} strokeLinecap="round" strokeLinejoin="round" />
                {reserved && <circle cx={c.x} cy={c.y} r={hot ? CAMRH + 100 : CAMR + 70} fill="none" stroke={CAMCOL.reserved} strokeWidth={55} strokeDasharray={_CAM.reserved_dash_mm || "130 95"} />}
                <circle cx={c.x} cy={c.y} r={hot ? CAMRH : CAMR} fill={col} stroke={assigned ? "#2f6bdd" : "#fff"} strokeWidth={assigned ? 150 : CAMRING} />
                {assigned && (
                  <g pointerEvents="none">
                    <circle cx={c.x + 520} cy={c.y - 520} r={360} fill="#2f6bdd" stroke="#fff" strokeWidth={70} />
                    <text x={c.x + 520} y={c.y - 400} textAnchor="middle" style={{ fontSize: 420, fill: "#fff", fontWeight: 700 }}>{cellIdx + 1}</text>
                    <text x={c.x} y={c.y + 950} textAnchor="middle" style={{ fontSize: 300, fill: "#2f6bdd", fontWeight: 600, paintOrder: "stroke", stroke: "#fff", strokeWidth: 80, strokeLinejoin: "round" }}>{c.label || (c.place || "").split("·")[0]}</text>
                  </g>
                )}
                <circle cx={c.x} cy={c.y} r={1100} fill="transparent" />
              </g>
            );
          })}</g>
        </g>
      </svg>
      {tip && (
        <div className="plan-tip">
          <div><b>{tip.label || tip.place || "未编号"}</b> <span style={{ opacity: .6 }}>· {typeZh(tip.type)} · {statusZh(tip.state === "uninstalled" ? "uninstalled" : tip.status)}{tip.reserved ? " · 预留" : ""}</span></div>
          <div className="pt-id">台账 {tip.place || "—"} · {tip.gb || "无国标码"}</div>
          <div className="pt-id" style={{ color: "#9fb4e6" }}>单击接入选中格 · 双击单画面</div>
        </div>
      )}
    </div>
  );
}

/* ============================================================
   右栏视频格
   ============================================================ */
function Cell({ idx, cam, selected, mode, clock, dateStr, currentSec, onSelect, onRemove, onFocus }) {
  if (!cam) {
    return (
      <div className={"cell" + (selected ? " sel" : "")} onClick={onSelect}>
        <div className="cell-empty">
          <div className="ce-badge">{idx + 1}</div>
          <div className="ce-hint">{selected ? "← 点击平面图点位接入" : "点击选中此格"}</div>
        </div>
      </div>
    );
  }
  const offline = cam.status !== "online";
  const live = cam.status === "online" && cam.gb;
  // 实时: 真画面 + REC红; 回放: 诚实——无真实回放流, 仍显示实时画面 + "回放未接通"标注
  let recLabel, recOn, ts;
  if (mode === "live") { recLabel = live ? "● 实时" : "离线"; recOn = live; ts = `${dateStr} ${clock}`; }
  else { recLabel = cam.gb ? "● 回放" : "无国标"; recOn = !!cam.gb; ts = `${dateStr} ${fmtSec(currentSec)}`; }
  return (
    <div className={"cell has" + (selected ? " sel" : "")} onClick={onSelect} onDoubleClick={(e) => { e.stopPropagation(); onFocus(); }}>
      {mode === "playback"
        ? (cam.gb ? <PlaybackCell idx={idx} cam={cam} dateStr={dateStr} /> : <div className="cell-offline"><div className="co-ic">⃠</div><div style={{ fontSize: 12 }}>无国标编码 · 不可回放</div></div>)
        : (offline
            ? <div className="cell-offline"><div className="co-ic">⃠</div><div style={{ fontSize: 12 }}>无信号 · 设备离线</div></div>
            : <LiveFeed cam={cam} />)}
      <div className="cell-ov">
        <div className="cell-ov-top" onClick={onSelect}>
          <span className="cell-code">{cam.gb || cam.id}</span>
          <span className={"cell-rec " + (recOn ? "on" : "off")}>{recLabel}</span>
          <span className="cell-ts">{ts}</span>
        </div>
        <div>
          <div className="cell-name">{cam.label || cam.place}{cam.label && cam.place ? " · 台账 " + cam.place : ""}</div>
          <div className="cell-stream">流: {live ? camStream(cam) + " · WebRTC" : "—"}</div>
        </div>
      </div>
      <div className="cell-remove" title="移除" onClick={(e) => { e.stopPropagation(); onRemove(); }}>✕</div>
      <div className="cell-badge">{idx + 1}</div>
    </div>
  );
}

/* ============================================================
   底部回放面板(诚实占位: 真实时已接通, 真回放待宇视补丁)
   ============================================================ */
function PlaybackPanel({ mode, channels, dateStr, currentSec, playing, speed, segs,
  onModePlayback, onPrevDay, onNextDay, onDateChange, onJump, onTogglePlay, onStop, onSpeed, onSeekFrac }) {
  const trackRef = React.useRef(null);
  const drag = React.useRef(false);
  React.useEffect(() => {
    const seek = (clientX) => { const el = trackRef.current; if (!el) return; const r = el.getBoundingClientRect();
      onSeekFrac(Math.max(0, Math.min(1, (clientX - r.left) / r.width))); };
    const mv = (e) => { if (drag.current) seek(e.clientX); };
    const up = () => { drag.current = false; };
    const el = trackRef.current;
    const down = (e) => { drag.current = true; seek(e.clientX); };
    if (el) el.addEventListener("mousedown", down);
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
    return () => { if (el) el.removeEventListener("mousedown", down); window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); };
  }, []);
  const rulerMarks = Array.from({ length: 13 }, (_, i) => ({ label: `${pad2(i * 2)}:00`, left: (i * 2 / 24) * 100 }));
  const playheadLeft = `calc(96px + (100% - 96px) * ${currentSec / 86400})`;
  const speedOptions = [0.5, 1, 2, 4, 8, 16];

  return (
    <div className="pb-panel">
      {mode === "live" && (
        <div className="pb-live-mask">
          <span className="dot" style={{ background: "var(--green)" }} />
          实时预览中 — 切换到「录像回放」查看时间轴
          <button onClick={onModePlayback}>进入回放</button>
        </div>
      )}

      <div className="pb-row">
        <div className="pb-datebox">
          <button className="step-btn" onClick={onPrevDay}>‹</button>
          <input type="date" className="pb-date-input" value={dateStr} onChange={onDateChange} />
          <button className="step-btn" onClick={onNextDay}>›</button>
        </div>
        <div className="ctrl-grp">
          <button className="ctrl-btn" title="后退10秒" onClick={() => onJump(-10)}>⟲10s</button>
          <button className="play-btn" onClick={onTogglePlay}>{playing ? "⏸" : "▶"}</button>
          <button className="ctrl-btn" title="停止" onClick={onStop}>■</button>
          <button className="ctrl-btn" title="前进10秒" onClick={() => onJump(10)}>10s⟳</button>
        </div>
        <div className="pb-time">{fmtSec(currentSec)}</div>
        <div className="pb-speed">
          <span className="ps-label">倍速</span>
          <select value={String(speed)} onChange={onSpeed}>
            {speedOptions.map((v) => <option key={v} value={String(v)}>{v}×</option>)}
          </select>
          <span className="ps-sync">多通道同步</span>
        </div>
      </div>

      <div className="pb-timeline">
        <div className="tl-ruler">
          {rulerMarks.map((m, i) => <span key={i} className="tl-mark" style={{ left: m.left + "%" }}>{m.label}</span>)}
        </div>
        <div className="tl-area">
          <div className="tl-hit" ref={trackRef} />
          {channels.length > 0 ? channels.map((ch) => {
            const sg = (segs && segs[ch.gb]) || [];
            return (
              <div key={ch.badge} className="tl-chrow">
                <div className="tl-chname"><span className="tl-chbadge">{ch.badge}</span><span className="nm">{ch.name}</span></div>
                <div className="tl-chtrack">{/* 真录像段(searchRecord) */}
                  {sg.map((g, i) => <span key={i} style={{ position: "absolute", top: 0, bottom: 0, left: (g.s / 864) + "%", width: Math.max(0.2, (g.e - g.s) / 864) + "%", background: "var(--green)" }} />)}
                </div>
              </div>
            );
          }) : null}
          {channels.length === 0 && <div className="tl-note">右侧分屏暂无通道 — 单击平面图点位接入后显示通道</div>}
          <div className="tl-playhead" style={{ left: playheadLeft }}><div className="ph-knob" /></div>
        </div>
        <div className="tl-legend">
          <span className="ll">
            <span className="lg"><span className="bar" style={{ background: "var(--green)" }} />有录像</span>
            <span className="lg"><span className="bar" style={{ background: "#d7dce2" }} />无录像</span>
          </span>
          <span style={{ fontFamily: "var(--mono)" }}>{dateStr} · 拖动红色游标定位 · 全天 00:00 – 24:00</span>
        </div>
      </div>
    </div>
  );
}

/* ============================================================
   App — 三栏状态机
   ============================================================ */
function initialCells(floor, split) {
  const onl = getFloorCameras(floor).filter((c) => c.status === "online" && c.gb);
  const cells = Array(split).fill(null);
  for (let i = 0; i < Math.min(split, onl.length); i++) cells[i] = onl[i].id;
  return cells;
}

function App() {
  const now = useClock();
  const [route, setRoute] = React.useState("campus");       // campus | vms
  const [activeId, setActiveId] = React.useState(FLOORS[0].id);
  const [mode, setMode] = React.useState("live");           // live | playback
  const [split, setSplit] = React.useState(4);
  const [cells, setCells] = React.useState(() => initialCells(FLOORS[0], 4));
  const [selected, setSelected] = React.useState(0);
  const [dateStr, setDateStr] = React.useState(() => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; });
  const [currentSec, setCurrentSec] = React.useState(() => { const d = new Date(); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); });
  const [playing, setPlaying] = React.useState(false);
  const [speed, setSpeed] = React.useState(1);
  const [toast, setToast] = React.useState("");
  const [modeTransitioning, setModeTransitioning] = React.useState(false);
  const toastTimer = React.useRef(null);
  const wrapRef = React.useRef(null);
  const priorLiveCodes = React.useRef([]);

  function enterFloor(floor) {
    setActiveId(floor.id);
    setRoute("vms");
    setCells(initialCells(floor, split));
    setSelected(0);
  }

  function backToCampus() {
    setRoute("campus");
  }

  const floor = FLOORS.find((f) => f.id === activeId);
  const cams = getFloorCameras(floor);
  const totalCount = ALL_CAMS.length;
  const onlineCount = ALL_CAMS.filter((c) => c.status === "online").length;

  // 已分配通道持续保温；回放模式下实时生产者不被销毁，切回实时无需再等宇视出包。
  React.useEffect(() => {
    const codes = getLiveCodes(cells);
    const keep = () => fetch("/api/live/keep", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codes }),
      keepalive: true,
    }).catch(() => {});
    keep();
    const iv = setInterval(keep, 15000);
    return () => clearInterval(iv);
  }, [cells.join(",")]);

  // 槽位删除或缩屏后立即回收不再展示的流，避免 16 格反复操作时旧温流叠加。
  React.useEffect(() => {
    const next = getLiveCodes(cells);
    const removed = priorLiveCodes.current.filter((code) => !next.includes(code));
    releaseLiveStreams(removed);
    priorLiveCodes.current = next;
  }, [cells.join(",")]);

  React.useEffect(() => {
    const releaseOnLeave = () => releaseLiveStreams(priorLiveCodes.current);
    window.addEventListener("pagehide", releaseOnLeave);
    return () => {
      window.removeEventListener("pagehide", releaseOnLeave);
      releaseOnLeave();
    };
  }, []);

  // 回放播放推进
  React.useEffect(() => {
    if (mode !== "playback" || !playing) return;
    const iv = setInterval(() => setCurrentSec((t) => { const nx = t + speed; return nx >= 86400 ? 0 : nx; }), 1000);
    return () => clearInterval(iv);
  }, [mode, playing, speed]);

  const showToast = (m) => { setToast(m); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(""), 1800); };

  // ---------- 回放: 检索真录像段(时间轴绿条) + 顶部控制条统一驱动所有回放窗格 ----------
  const [segs, setSegs] = React.useState({}); // gb -> [{s,e}] 秒
  React.useEffect(() => {
    if (mode !== "playback" || !window.PlaybackSDK) { setSegs({}); return; }
    let alive = true;
    (async () => {
      try { await PlaybackSDK.init(); } catch (e) { return; }
      const [s, e] = dayRange(dateStr); const out = {};
      for (const id of cells) {
        if (!id) continue; const c = findCam(id); if (!c || !c.gb || out[c.gb] !== undefined) continue;
        try { const r = await PlaybackSDK.searchRecord(c.gb, s, e); const recs = (r && (r.Records || r.RecordList)) || [];
          out[c.gb] = recs.map((x) => ({ s: secOfDay(x.beginTime || x.BeginTime || x.startTime), e: secOfDay(x.endTime || x.EndTime || x.stopTime) }));
        } catch (e2) { out[c.gb] = []; }
      }
      if (alive) setSegs(out);
    })();
    return () => { alive = false; };
  }, [mode, dateStr, cells.join(",")]);

  const pbSeek = (sec) => {
    sec = Math.max(0, Math.min(86399, Math.round(sec))); setCurrentSec(sec);
    const [s, e] = dayRange(dateStr); const [y, m, d] = dateStr.split("-").map(Number); const jt = new Date(y, m - 1, d, 0, 0, 0); jt.setSeconds(sec);
    pbApplyAll(({ id, gb }) => PlaybackSDK.playRecord(id, gb, s, e, jt)); setPlaying(true);
  };
  const pbTogglePlay = () => { setPlaying((p) => !p); pbApplyAll(({ id }) => PlaybackSDK.togglePlay(id)); };
  const pbStop = () => { setPlaying(false); pbApplyAll(({ id }) => PlaybackSDK.togglePlay(id)); };
  const pbSpeed = (ev) => { const sp = parseFloat(ev.target.value); setSpeed(sp); pbApplyAll(({ id }) => PlaybackSDK.setSpeed(id, sp)); };

  const assignedMap = {}; cells.forEach((id, i) => { if (id) assignedMap[id] = i; });

  const assign = (cam) => setCells((cs) => {
    const c = [...cs];
    let t = (selected != null && selected < c.length) ? selected : c.findIndex((x) => !x);
    if (t < 0) t = 0;
    c[t] = cam.id;
    let nxt = c.findIndex((x, idx) => idx > t && !x); if (nxt < 0) nxt = c.findIndex((x) => !x); if (nxt < 0) nxt = (t + 1) % c.length;
    setSelected(nxt);
    return c;
  });
  const assignSingle = (cam) => { if (modeTransitioning) return; setSplit(1); setCells([cam.id]); setSelected(0); };
  const removeCellState = (i) => setCells((cs) => { const c = [...cs]; c[i] = null; setSelected(i); return c; });
  const removeCell = (i) => {
    const entry = mode === "playback" ? PB[i] : null;
    if (!entry || !window.PlaybackSDK) { removeCellState(i); return; }
    delete PB[i]; setModeTransitioning(true);
    PlaybackSDK.destroyCell(entry.id).catch(() => {}).finally(() => {
      removeCellState(i); setModeTransitioning(false);
    });
  };
  const changeSplit = (n) => {
    if (modeTransitioning) return;
    if (mode === "live" && n > LIVE_PAGE_LIMIT) { showToast("实时预览最多同时 9 路，请使用 1、4 或 9 分屏"); return; }
    if (mode === "playback" && n > 4) { showToast("回放最多同时 4 路，请使用 1 或 4 分屏"); return; }
    setSplit(n);
    setCells((cs) => { const c = Array(n).fill(null); for (let i = 0; i < Math.min(n, cs.length); i++) c[i] = cs[i]; return c; });
    setSelected((s) => Math.min(s, n - 1));
  };
  const clearAllState = () => { setCells(Array(split).fill(null)); setSelected(0); showToast("已清空所有通道"); };
  const clearAll = () => {
    if (mode !== "playback" || !window.PlaybackSDK) { clearAllState(); return; }
    setModeTransitioning(true); setPlaying(false);
    Object.keys(PB).forEach((key) => delete PB[key]);
    PlaybackSDK.destroyAll().catch(() => {}).finally(() => {
      clearAllState(); setModeTransitioning(false);
    });
  };
  const enterPlayback = () => {
    if (modeTransitioning || mode === "playback") return;
    if (split > 4) {
      setSplit(4);
      setCells((cs) => cs.slice(0, 4));
      setSelected((s) => Math.min(s, 3));
      showToast("回放最多同时 4 路，已切为 4 分屏");
    }
    setMode("playback");
    setPlaying(false);
  };
  const enterLive = () => {
    if (modeTransitioning || mode === "live") return;
    setModeTransitioning(true); setPlaying(false);
    Object.keys(PB).forEach((key) => delete PB[key]);
    const closing = window.PlaybackSDK ? PlaybackSDK.destroyAll() : Promise.resolve();
    closing.catch(() => {}).finally(() => {
      setMode("live"); setModeTransitioning(false);
    });
  };

  const pickFloor = (f) => setActiveId(f.id);

  const snapshot = () => {
    const cam = findCam(cells[selected]) || findCam(cells.find(Boolean));
    if (cam && cam.status === "online" && cam.gb) {
      const a = document.createElement("a");
      a.href = "http://127.0.0.1:1984/api/frame.jpeg?src=" + encodeURIComponent(camStream(cam));
      a.download = cam.id + "_" + Date.now() + ".jpg"; a.click();
      showToast("已抓拍 " + (cam.label || cam.place) + " 当前画面 · 正在下载");
    } else showToast("选中格离线或无国标码 · 无法抓图");
  };
  const fullscreen = () => { const el = wrapRef.current; if (!el) return; if (document.fullscreenElement) document.exitFullscreen(); else el.requestFullscreen && el.requestFullscreen(); };

  const sq = Math.sqrt(split);
  const gridStyle = { gridTemplateColumns: `repeat(${sq},1fr)`, gridTemplateRows: `repeat(${sq},1fr)` };
  const clockStr = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  const wk = ["日", "一", "二", "三", "四", "五", "六"][now.getDay()];
  const dateToday = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} 周${wk}`;
  const filledCount = cells.filter(Boolean).length;
  const channels = cells.map((id, i) => ({ id, i })).filter((x) => x.id).map(({ id, i }) => { const c = findCam(id); return { badge: i + 1, name: c ? (c.label || c.place) : "", gb: c ? c.gb : null }; });

  const splitDots = (n) => { const s = Math.sqrt(n); return { gridTemplateColumns: `repeat(${s},1fr)`, gridTemplateRows: `repeat(${s},1fr)` }; };

  if (route === "campus") return <CampusView onEnterFloor={enterFloor} />;

  return (
    <div className="vms" ref={wrapRef}>
      {/* HEADER */}
      <header className="vms-header">
        <div className="brand">
          <button className="tool-btn" onClick={backToCampus} title="返回园区总览" style={{ marginRight: 8 }}>🏢 园区</button>
          <div className="brand-logo">监</div>
          <div className="brand-title">可视化监控系统</div>
          <div className="brand-sub">Visual Surveillance Platform</div>
        </div>
        <div className="mode-seg">
          <button className={mode === "live" ? "on" : ""} disabled={modeTransitioning} onClick={enterLive}>● 实时预览</button>
          <button className={mode === "playback" ? "on" : ""} disabled={modeTransitioning} onClick={enterPlayback}>⏱ 录像回放</button>
        </div>
        <div className="hdr-right">
          <div className="hdr-online"><span className="dot" style={{ background: "var(--green)" }} />在线 <b>{onlineCount}</b> / {totalCount} 路</div>
          <div className="hdr-clock">{clockStr}</div>
          <div className="hdr-date">{dateToday}</div>
        </div>
      </header>

      {/* BODY */}
      <div className="vms-body">
        <Tree activeId={activeId} onPick={pickFloor} />

        {/* COL 2 plan */}
        <section className="col-plan">
          <div className="plan-head">
            <span className="pt">{(floor.block || BUILDING.block)} · {floor.name} 平面图</span>
            <span className="ptag">{isReal(floor.id) ? "真实矢量平面" : "示意平面"}</span>
          </div>
          <div className="plan-body">
            {isReal(floor.id)
              ? <PlanWall floor={floor} cams={cams} assignedMap={assignedMap} onAssign={assign} onAssignSingle={assignSingle} />
              : <div className="plan-canvas" style={{ display: "flex", alignItems: "center", justifyContent: "center", color: "var(--faint)", fontSize: 13 }}>该层暂无矢量平面数据</div>}
            <div className="plan-legend">
              <span className="lg"><span className="dot" style={{ width: 9, height: 9, background: "var(--green)" }} />在线</span>
              <span className="lg"><span className="dot" style={{ width: 9, height: 9, background: "var(--gray)" }} />离线 / 预留</span>
              <span style={{ marginLeft: "auto" }}>单击 = 接入选中格 · 双击 = 单画面</span>
            </div>
          </div>
        </section>

        {/* COL 3 video wall */}
        <section className="col-wall">
          <div className="wall-toolbar">
            <span className="tb-label">分屏</span>
            {[1, 4, 9, 16].map((n) => { const s = Math.sqrt(n); const on = split === n;
              return (
                <button key={n} className={"split-btn" + (on ? " on" : "")} title={n + "分屏"} onClick={() => changeSplit(n)}>
                  <span className="split-ico" style={splitDots(n)}>{Array(n).fill(0).map((_, i) => <span key={i} />)}</span>
                  <span style={{ fontSize: 11 }}>{n}</span>
                </button>
              );
            })}
            <div className="tb-div" />
            <button className="tool-btn" onClick={snapshot}>📷 抓图</button>
            <button className="tool-btn" onClick={() => showToast(mode === "playback" ? "录像下载需回放打通(等宇视补丁) · 暂未接入" : "实时模式下不可导出录像 · 请切到回放")}>⬇ 下载录像</button>
            <button className="tool-btn" onClick={clearAll}>✕ 清空</button>
            <div className="wall-meta">已选格 <b>#{(selected ?? 0) + 1}</b> · 通道 {filledCount}/{split}</div>
            <button className="tool-btn" onClick={fullscreen}>⛶ 全屏</button>
          </div>

          <div className="wall-grid-wrap">
            <div className="wall-grid" style={gridStyle}>
              {cells.map((id, i) => (
                <Cell key={i} idx={i} cam={findCam(id)} selected={i === selected} mode={mode}
                  clock={clockStr} dateStr={dateStr} currentSec={currentSec}
                  onSelect={() => setSelected(i)} onRemove={() => removeCell(i)} onFocus={() => { if (id) assignSingle(findCam(id)); }} />
              ))}
            </div>
          </div>

          <PlaybackPanel mode={mode} channels={channels} dateStr={dateStr} currentSec={currentSec} playing={playing} speed={speed}
            onModePlayback={enterPlayback}
            onPrevDay={() => { const [y, m, d] = dateStr.split("-").map(Number); const dt = new Date(y, m - 1, d - 1); setDateStr(`${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`); }}
            onNextDay={() => { const [y, m, d] = dateStr.split("-").map(Number); const dt = new Date(y, m - 1, d + 1); setDateStr(`${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`); }}
            onDateChange={(e) => setDateStr(e.target.value)}
            onJump={(d) => pbSeek(currentSec + d)}
            onTogglePlay={pbTogglePlay} onStop={pbStop}
            onSpeed={pbSpeed}
            onSeekFrac={(f) => pbSeek(f * 86400)} segs={segs} />
        </section>
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
