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
    topTitle: undefined, offset: [0, 0], scale: 1, appliedScale: null,
    replayByMS: false, replayModeSource: null, pageTitle: uniqueTitle(),
    _ka: null, _nativeQueue: Promise.resolve(), _cells: new Map(), _slotIds: new Set(), _slotSeq: 0,
    _queued: 0,
  };

  // Vendor floating windows are matched to the browser by title. Set the unique title
  // before loading imosPlayer so separate tabs cannot bind to the same native window.
  document.title = S.pageTitle;

  // 悬浮播放器要求: 接收 imosplayer 的 postMessage 拿 title/offset/scale(用于挖孔定位)
  // offset 是"浏览器内容区左上角在屏幕上的位置", scale 是页面 CSS 缩放;
  // 原生窗按 DOM 锚点 * scale + offset 换算屏幕坐标, 这两个值错了画面就会整体偏出格子。
  let sawMessage = false;
  const messageWaiters = [];
  window.addEventListener("message", (e) => {
    if (e && e.data && e.data.type === "imosplayer") {
      S.topTitle = e.data.title; S.offset = [e.data.left, e.data.top]; S.scale = e.data.scale;
      sawMessage = true;
      while (messageWaiters.length) messageWaiters.shift()();
      // init 之后 scale 再变(浏览器缩放/换到不同 DPI 的显示器)必须重新告诉播放器,
      // 否则它继续按旧比例换算, 画面尺寸和格子对不上。cssScale 是幂等的。
      if (S.ready && S.scale !== S.appliedScale) {
        S.appliedScale = S.scale;
        try { window.imosPlayer.cssScale(S.scale); } catch (err) {}
      }
    }
  });

  // init 前等一下这条消息。默认值 offset=[0,0] scale=1 只有"窗口正好贴在屏幕左上角且无缩放"
  // 时才碰巧正确, 拿它去 init 会让原生窗整体偏移一个浏览器边框+标题栏的距离。
  // 有上限地等: 万一该消息本来就要等 init 之后才发, 也只是白等这一小会儿, 不会卡死。
  function waitForPlacement(ms) {
    if (sawMessage) return Promise.resolve(true);
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); resolve(sawMessage); };
      const timer = setTimeout(done, ms);
      messageWaiters.push(done);
    });
  }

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
      // 脚本刚 load 完就 init 的话, 定位用的 imosplayer 消息可能还没到, offset 会是 [0,0]。
      // 厂商 demo 是人手点按钮才 init, 天然等过了, 我们是自动流程, 必须显式等。
      await waitForPlacement(800);
      const topTitle = String(S.topTitle || "");
      const r = await window.imosPlayer.init({
        ip: S.ip, token: S.token,
        title: topTitle.includes(S.pageTitle) ? topTitle : S.pageTitle,
        offset: S.offset,
      });
      if (r && r.ErrCode !== 0) throw new Error("imosPlayer.init 失败: " + (r.ErrMsg || r.ErrCode));
      S.appliedScale = S.scale;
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

  /* 这台电脑的身份。**回放槽位配额按客户端算, 不按服务端全局算** ——
     画面由每台访问者自己的电脑解码、自己直连平台取流, serve_live 只记账。
     2026-09-06 修的 bug: 主机开满 4 路后, 同事从局域网打开同一个系统,
     第一路就被"请关闭其他回放页面"拦掉, 而他一路都没开。
     存 localStorage: 同一台电脑的多个标签页共享同一份配额(解码资源本来就共享),
     换台电脑就是另一个 id。取不到存储(隐私模式)就每次新生成, 退化成"按标签页算"。 */
  const CLIENT_KEY = "vms.replayClientId";
  S.clientId = (() => {
    try {
      let id = localStorage.getItem(CLIENT_KEY);
      if (!id) { id = "c-" + randomToken() + randomToken(); localStorage.setItem(CLIENT_KEY, id); }
      return id;
    } catch (e) {
      return "c-" + randomToken() + randomToken();
    }
  })();

  async function slotRequest(path, body) {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, client: S.clientId }),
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
    const payload = JSON.stringify({ slots: active, client: S.clientId });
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
    S._queued += 1;
    const run = S._nativeQueue.then(work, work);
    S._nativeQueue = run.catch(() => {});
    run.then(() => { S._queued -= 1; }, () => { S._queued -= 1; });
    return run;
  }

  /** 只给"真正开始执行"的那一段计时的超时器。见 S.createCell 的注释。 */
  function withTimeout(promise, ms, message) {
    if (!ms) return promise;
    let timer = null;
    const guard = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    });
    return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
  }

  // 在 domEl 里建一个回放窗格, 返回 iframeId。voidClass 每格必须唯一(否则后建的黑屏)。
  //
  // ★ 超时必须在这里做, 不能由调用方在外面套 Promise.race。
  //   原生窗只能**串行**建(queueNative 是一条队列), 16/24 分屏时最后一格
  //   要排几十秒的队。外面计时的话, 计的是"排队 + 建窗"的总时长, 于是分屏一大,
  //   后面的格子会成片地假超时 —— 明明轮到它时一切正常。
  //   这里的计时从**轮到自己执行**才开始, 与分屏数无关。
  S.createCell = function (domEl, voidClass, opts) {
    const timeoutMs = (opts && opts.timeoutMs) || 0;
    return queueNative(() => withTimeout(
      createCellNow(domEl, voidClass), timeoutMs, "启动超时：原生播放器未响应",
    ));
  };

  function createCellNow(domEl, voidClass) {
    return (async () => {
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
    })();
  }

  /** 队列里还排着多少个待建的窗格 —— 前端用它显示"排队中 n/24"。 */
  S.pendingCells = function () { return S._queued; };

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
