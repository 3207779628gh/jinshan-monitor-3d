/* ============================================================
   imosPlayer 回放管理器 — 封装宇视跨浏览器SDK(悬浮原生播放器)
   仅 Windows + Chrome + WEBPlayer 插件有效;实况仍走 go2rtc(不经这里)。
   用法: await PlaybackSDK.init();
        const id = await PlaybackSDK.createCell(domEl, 'pbcell_0');
        PlaybackSDK.playRecord(id, camera国标码, startDate, endDate);
   token 来源: /api/viid_token(serve_live 复用已登录会话, 凭据留服务端)
   ============================================================ */
(function () {
  function randomToken() {
    const r = () => (((1 + Math.random()) * 0x10000) | 0).toString(16).slice(1);
    return r() + r() + "-" + r() + "-" + r();
  }

  function uniqueTitle() {
    const nbsp = String.fromCharCode(160); const pad = new Array(40).fill(nbsp).join("");
    return (document.title || "VMS") + pad + randomToken();
  }

  const S = {
    ready: false, initing: null, ip: null, token: null, linkPort: "8093", viidPort: "8088",
    topTitle: undefined, offset: [0, 0], scale: 1,
    replayByMS: false, replayModeSource: null, pageTitle: uniqueTitle(),
    _ka: null, _nativeQueue: Promise.resolve(), _cells: new Map(), _slotIds: new Set(), _slotSeq: 0,
  };

  // Vendor floating windows are matched to the browser by title. Set the unique title
  // before loading imosPlayer so separate tabs cannot bind to the same native window.
  document.title = S.pageTitle;

  // 悬浮播放器要求: 接收 imosplayer 的 postMessage 拿 title/offset/scale(用于挖孔定位)
  window.addEventListener("message", (e) => {
    if (e && e.data && e.data.type === "imosplayer") {
      S.topTitle = e.data.title; S.offset = [e.data.left, e.data.top]; S.scale = e.data.scale;
    }
  });

  function loadScript(src) {
    return new Promise((res, rej) => {
      const sc = document.createElement("script"); sc.src = src;
      sc.onload = () => res(); sc.onerror = () => rej(new Error("加载播放器库失败: " + src));
      document.body.appendChild(sc);
    });
  }

  // 初始化(单例): 拿token → 动态加载 imosPlayer.min.js → setLinkPort → init → keepalive
  S.init = function () {
    if (S.ready) return Promise.resolve(true);
    if (S.initing) return S.initing;
    S.initing = (async () => {
      const j = await fetch("/api/viid_token").then((r) => r.json());
      if (!j || !j.token) throw new Error("拿 VIID token 失败: " + ((j && j.error) || ""));
      S.ip = j.ip; S.token = j.token; S.linkPort = j.linkPort || "8093"; S.viidPort = j.viidPort || "8088";
      // 必须从 VM 动态加载(不能本地静态引, 否则第三方运维成本上升)
      await loadScript(`http://${S.ip}:${S.linkPort}/static/imosPlayer.min.js`);
      if (!window.imosPlayer) throw new Error("imosPlayer 未加载");
      window.imosPlayer.setLinkPort(S.linkPort); // 必须在 init 之前
      const topTitle = String(S.topTitle || "");
      const r = await window.imosPlayer.init({
        ip: S.ip, token: S.token,
        title: topTitle.includes(S.pageTitle) ? topTitle : S.pageTitle,
        offset: S.offset,
      });
      if (r && r.ErrCode !== 0) throw new Error("imosPlayer.init 失败: " + (r.ErrMsg || r.ErrCode));
      try { window.imosPlayer.cssScale(S.scale); } catch (e) {}
      const replayMode = await window.imosPlayer.setReplayNetLinkMode("tcp", true);
      if (!replayMode || replayMode.ErrCode !== 0) {
        const detail = replayMode && [replayMode.ErrCode, replayMode.ErrMsg]
          .filter((v) => v !== undefined && v !== null && v !== "").join(" ");
        throw new Error("设置回放经 MS 取流失败" + (detail ? ": " + detail : ""));
      }
      const effectiveReplayMode = await fetch(
        `http://${S.ip}:${S.linkPort}/vdapi/player/replay/cfg`,
        { headers: { Authorization: S.token }, cache: "no-store" },
      ).then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error("读取回放链路配置失败: HTTP " + response.status);
        return body;
      });
      if (!effectiveReplayMode || effectiveReplayMode.ErrCode !== 0
          || effectiveReplayMode.ByMS !== true || effectiveReplayMode.IsUDP !== false) {
        throw new Error("回放链路配置未生效，已停止创建播放器");
      }
      S.replayByMS = true;
      S.replayModeSource = effectiveReplayMode.ProxyForcedByMS ? "local-proxy" : "platform";
      S._ka = setInterval(() => {
        fetch(`http://${S.ip}:${S.viidPort}/VIID/hadesadapter/user/keepalive`, {
          method: "POST", headers: { "Content-Type": "application/json; charset=utf8", Authorization: S.token },
        }).catch(() => {});
        touchSlots();
      }, 30000);
      S.ready = true; return true;
    })().catch((error) => { S.initing = null; throw error; });
    return S.initing;
  };

  async function slotRequest(path, body) {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
    });
    let payload = {};
    try { payload = await response.json(); } catch (e) {}
    if (!response.ok) throw new Error(payload.error || ("回放资源申请失败: HTTP " + response.status));
    return payload;
  }

  async function acquireSlot(slot) {
    await slotRequest("/api/replay/slots/acquire", { slot: slot });
    S._slotIds.add(slot);
  }

  function touchSlots() {
    const slots = Array.from(S._slotIds);
    if (!slots.length) return;
    slotRequest("/api/replay/slots/touch", { slots: slots }).catch(() => {});
  }

  function releaseSlots(slots, useBeacon) {
    const active = [...new Set((slots || []).filter((slot) => S._slotIds.has(slot)))];
    if (!active.length) return;
    active.forEach((slot) => S._slotIds.delete(slot));
    const payload = JSON.stringify({ slots: active });
    if (useBeacon && navigator.sendBeacon) {
      try {
        const blob = new Blob([payload], { type: "application/json" });
        if (navigator.sendBeacon("/api/replay/slots/release", blob)) return;
      } catch (e) {}
    }
    fetch("/api/replay/slots/release", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: payload, keepalive: true,
    }).catch(() => {});
  }

  function queueNative(work) {
    const run = S._nativeQueue.then(work, work);
    S._nativeQueue = run.catch(() => {});
    return run;
  }

  // 在 domEl 里建一个回放窗格, 返回 iframeId。voidClass 每格必须唯一(否则后建的黑屏)。
  S.createCell = function (domEl, voidClass) {
    return queueNative(async () => {
      await S.init();
      if (!domEl || !domEl.isConnected) throw new Error("回放窗格已释放");
      const slot = "replay-" + randomToken() + "-" + (++S._slotSeq);
      await acquireSlot(slot);
      let videoDom = null;
      try {
        videoDom = await window.imosPlayer.createPanelWindow();
        videoDom.style.width = "100%"; videoDom.style.height = "100%";
        domEl.appendChild(videoDom);
        const panelClass = voidClass + "_" + slot.replace(/[^a-zA-Z0-9_-]/g, "_");
        await window.imosPlayer.setVoidClassName(videoDom, { className: panelClass });
        // Each native decoder must bind to its own DOM node, never a global last node.
        await window.imosPlayer.setViewDomByClassName({ className: panelClass, doms: [videoDom] });
        S._cells.set(videoDom.id, { dom: videoDom, slot: slot });
        return videoDom.id;
      } catch (e) {
        if (videoDom) videoDom.remove();
        releaseSlots([slot], false);
        throw new Error("播放器窗格绑定失败: " + ((e && e.message) || e));
      }
    });
  };

  // 播放回放。start/end 为 Date 对象。jumpTime 可选(从某时刻起播=拖动定位)。
  S.playRecord = function (iframeId, camera, start, end, jumpTime) {
    return queueNative(() => window.imosPlayer.playRecord(iframeId, {
      camera: camera, title: camera, start: start, end: end,
      searchType: { indistincQuery: 1, domainLevel: 1, type: 3 },
      jumpTime: jumpTime,
    }));
  };
  async function destroyCellNow(iframeId) {
    const entry = S._cells.get(iframeId);
    if (!entry) return;
    try { await window.imosPlayer.playStop(iframeId); } catch (e) {}
    // Let the native floating window consume the stop command before its anchor disappears.
    await new Promise((resolve) => setTimeout(resolve, 30));
    if (entry.dom && entry.dom.remove) entry.dom.remove();
    S._cells.delete(iframeId);
    releaseSlots([entry.slot], false);
  }

  S.destroyCell = function (iframeId) {
    return queueNative(() => destroyCellNow(iframeId));
  };

  S.destroyAll = function () {
    return queueNative(async () => {
      const ids = Array.from(S._cells.keys());
      for (const iframeId of ids) await destroyCellNow(iframeId);
      releaseSlots(Array.from(S._slotIds), false);
    });
  };
  // 检索录像段(供时间轴画真实有录像区间)。返回 Promise。
  S.searchRecord = function (camera, start, end) {
    return window.imosPlayer.searchRecord({
      camera: camera, start: start, end: end,
      searchType: { indistincQuery: 1, domainLevel: 1, type: 3 },
    });
  };
  S.setSpeed = function (iframeId, speed) { return window.imosPlayer.recordSpeed(iframeId, { speed: speed }); };
  S.togglePlay = function (iframeId) { return window.imosPlayer.switchPlayStatus(iframeId, { canPlay: undefined }); };
  S.onProgress = function (iframeId, cb) { return window.imosPlayer.setReplayProcessCb(iframeId, { callback: cb }); };
  S.stop = function (iframeId) { try { return S.destroyCell(iframeId); } catch (e) {} };

  window.addEventListener("pagehide", () => {
    try { S.destroyAll(); } catch (e) {}
    releaseSlots(Array.from(S._slotIds), true);
  });

  window.PlaybackSDK = S;
})();
