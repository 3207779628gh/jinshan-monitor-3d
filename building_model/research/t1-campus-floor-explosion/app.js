(() => {
  "use strict";

  const T1_FLOORS = [
    {
      id: "F5",
      num: 5,
      name: "5F · 行政中心",
      availability: "ready",
      source: "权威 CAD 3D",
      target: "../t1-multifloor-authority-rebuild/viewer/?floor=5F",
    },
    {
      id: "F4",
      num: 4,
      name: "4F · 研发中心",
      availability: "ready",
      source: "权威 CAD 3D",
      target: "../4f-authority-rebuild/viewer/?variant=B",
    },
    {
      id: "F3_PENDING",
      num: 3,
      name: "3F",
      availability: "pending",
      statusText: "敬请期待",
    },
    {
      id: "F2_PENDING",
      num: 2,
      name: "2F",
      availability: "pending",
      statusText: "敬请期待",
    },
    {
      id: "F1",
      num: 1,
      name: "1F · 大堂 / 接待",
      availability: "ready",
      source: "权威 CAD 3D",
      target: "../t1-multifloor-authority-rebuild/viewer/?floor=1F",
    },
  ];

  const BUILDINGS = [
    { id: "B8", name: "8号楼", use: "公寓酒店", floors: 15, x: 205, y: 210, w: 150, d: 78 },
    { id: "B9", name: "9号楼", use: "食堂", floors: 4, x: 470, y: 190, w: 92, d: 78 },
    { id: "B1", name: "1号楼", use: "办公", floors: 5, x: 770, y: 245, w: 150, d: 96 },
    { id: "B5", name: "5号楼", use: "办公", floors: 5, x: 205, y: 455, w: 112, d: 84 },
    { id: "B3", name: "3号楼", use: "规划", floors: 4, x: 475, y: 438, w: 105, d: 82 },
    { id: "B2", name: "2号楼", use: "酒店", floors: 6, x: 770, y: 470, w: 120, d: 85 },
  ];

  const H_POINTS = [
    [-.72, -.5], [.72, -.5], [.72, -.2], [.24, -.2],
    [.24, .2], [.72, .2], [.72, .5], [-.72, .5],
    [-.72, .2], [-.24, .2], [-.24, -.2], [-.72, -.2],
  ];
  const PENDING_POINTS = [[-.72, -.5], [.72, -.5], [.72, .5], [-.72, .5]];
  const SVG_NS = "http://www.w3.org/2000/svg";
  const motionContracts = {
    compact: { gap: 18, duration: 280, label: "紧凑" },
    showcase: { gap: 34, duration: 500, label: "展演" },
  };

  const svg = document.querySelector("#campus-svg");
  const floorList = document.querySelector("#floor-list");
  const detail = document.querySelector("#floor-detail");
  const detailTitle = document.querySelector("#detail-title");
  const floorFrame = document.querySelector("#floor-frame");
  const toast = document.querySelector("#toast");
  const topTitle = document.querySelector("#focus-title");
  const topSubtitle = document.querySelector("#focus-subtitle");

  let motionMode = loadMotionMode();
  let t1Expanded = false;
  let resumeT1 = false;
  let hoveredFloorId = null;
  let enteringFloorId = null;
  let transitionTimer = null;
  let toastTimer = null;

  function loadMotionMode() {
    try {
      const saved = localStorage.getItem("t1-explosion-motion");
      return motionContracts[saved] ? saved : "compact";
    } catch (_) {
      return "compact";
    }
  }

  function saveMotionMode(mode) {
    motionMode = motionContracts[mode] ? mode : "compact";
    try {
      localStorage.setItem("t1-explosion-motion", motionMode);
    } catch (_) {}
    document.documentElement.style.setProperty(
      "--motion-duration",
      `${motionContracts[motionMode].duration}ms`,
    );
    document.querySelectorAll("[data-motion]").forEach((button) => {
      button.classList.toggle("active", button.dataset.motion === motionMode);
    });
    renderCampus();
  }

  function el(name, attrs = {}) {
    const node = document.createElementNS(SVG_NS, name);
    Object.entries(attrs).forEach(([key, value]) => {
      if (key === "className") node.setAttribute("class", value);
      else node.setAttribute(key, String(value));
    });
    return node;
  }

  function projectPoint([nx, ny], building, z = 0) {
    const x = nx * building.w;
    const y = ny * building.d;
    return [
      building.x + (x - y) * .74,
      building.y + (x + y) * .36 - z,
    ];
  }

  function pointsAttr(points) {
    return points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  }

  function sideFaces(points, thickness = 8) {
    return points.map((point, index) => {
      const next = points[(index + 1) % points.length];
      return [point, next, [next[0], next[1] + thickness], [point[0], point[1] + thickness]];
    });
  }

  function drawGround() {
    const group = el("g", { "aria-hidden": "true" });
    for (let y = 130; y <= 600; y += 48) {
      group.appendChild(el("line", {
        x1: 32,
        y1: y,
        x2: 960,
        y2: y,
        className: "ground-line",
      }));
    }
    for (let x = 80; x <= 960; x += 80) {
      group.appendChild(el("line", {
        x1: x,
        y1: 115,
        x2: x - 180,
        y2: 610,
        className: "ground-line",
      }));
    }
    svg.appendChild(group);
  }

  function drawGenericBuilding(building) {
    const group = el("g", {
      className: "generic-building",
      "data-building": building.id,
      tabindex: "0",
      role: "button",
      "aria-label": `${building.name}，${building.floors}层`,
    });
    const fp = [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]];
    const visibleFloors = Math.min(building.floors, 7);
    const floorStep = building.floors > 7 ? 6 : 9;
    const topZ = visibleFloors * floorStep;
    const bottom = fp.map((point) => projectPoint(point, building, 0));
    const top = fp.map((point) => projectPoint(point, building, topZ));
    bottom.forEach((point, index) => {
      const next = bottom[(index + 1) % bottom.length];
      const face = [point, next, top[(index + 1) % top.length], top[index]];
      group.appendChild(el("polygon", {
        points: pointsAttr(face),
        className: "building-side",
      }));
    });
    for (let index = 1; index < visibleFloors; index += 1) {
      const z = index * floorStep;
      const linePoints = fp.map((point) => projectPoint(point, building, z));
      group.appendChild(el("polyline", {
        points: pointsAttr([...linePoints, linePoints[0]]),
        fill: "none",
        className: "building-floor-line",
      }));
    }
    group.appendChild(el("polygon", {
      points: pointsAttr(top),
      className: "building-top",
    }));

    const label = el("g", {
      className: "building-label",
      transform: `translate(${building.x - 42},${building.y - topZ - 42})`,
    });
    label.appendChild(el("rect", { width: 84, height: 26, rx: 7 }));
    const text = el("text", { x: 42, y: 17, "text-anchor": "middle" });
    text.textContent = `${building.name} · ${building.floors}F`;
    label.appendChild(text);
    group.appendChild(label);
    group.addEventListener("mouseenter", () => showBuildingInfo(building));
    group.addEventListener("focus", () => showBuildingInfo(building));
    group.addEventListener("mouseleave", showT1Info);
    svg.appendChild(group);
  }

  function floorShapePoints(floor, building, z) {
    const footprint = floor.availability === "ready" ? H_POINTS : PENDING_POINTS;
    return footprint.map((point) => projectPoint(point, building, z));
  }

  function drawT1Floor(floor, index, building) {
    const config = motionContracts[motionMode];
    const baseZ = index * 9;
    const lift = t1Expanded ? index * config.gap : 0;
    const points = floorShapePoints(floor, building, baseZ);
    const group = el("g", {
      className: [
        "t1-floor",
        floor.availability === "pending" ? "pending" : "",
        floor.id === hoveredFloorId ? "is-hovered" : "",
        enteringFloorId && floor.id !== enteringFloorId ? "is-hidden" : "",
        floor.id === enteringFloorId ? "is-target" : "",
      ].filter(Boolean).join(" "),
      "data-floor-id": floor.id,
      "data-availability": floor.availability,
      role: "button",
      tabindex: "0",
      "aria-label": `${floor.name}，${floor.availability === "ready" ? "可进入" : floor.statusText}`,
      style: `transform: translateY(${-lift}px)`,
    });

    sideFaces(points, 7).forEach((face) => {
      group.appendChild(el("polygon", {
        points: pointsAttr(face),
        className: "floor-side",
      }));
    });
    group.appendChild(el("polygon", {
      points: pointsAttr(points),
      className: "floor-top",
    }));

    const anchor = projectPoint([.73, 0], building, baseZ);
    const badge = el("g", {
      className: `floor-badge${floor.availability === "pending" ? " pending-badge" : ""}`,
      transform: `translate(${anchor[0] + 8},${anchor[1] - 14})`,
    });
    badge.appendChild(el("rect", { width: 88, height: 28, rx: 7 }));
    const number = el("text", { x: 10, y: 18, className: "num" });
    number.textContent = `${floor.num}F`;
    badge.appendChild(number);
    const status = el("text", { x: 38, y: 18, className: "state" });
    status.textContent = floor.availability === "ready" ? "可进入" : "敬请期待";
    badge.appendChild(status);
    group.appendChild(badge);

    const hoverOn = () => {
      hoveredFloorId = floor.id;
      updateFloorHighlights();
      updateInfoForFloor(floor);
    };
    const hoverOff = () => {
      hoveredFloorId = null;
      updateFloorHighlights();
      showT1Info();
    };
    const activate = () => requestEnterFloor(floor);
    group.addEventListener("mouseenter", hoverOn);
    group.addEventListener("mouseleave", hoverOff);
    group.addEventListener("focus", hoverOn);
    group.addEventListener("blur", hoverOff);
    group.addEventListener("click", activate);
    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      }
    });
    return group;
  }

  function drawT1Building() {
    const building = BUILDINGS.find((item) => item.id === "B1");
    const group = el("g", {
      id: "t1-building",
      className: t1Expanded ? "is-expanded" : "",
      "data-motion-mode": motionMode,
      "data-expanded": String(t1Expanded),
    });
    group.appendChild(el("rect", {
      x: 620,
      y: t1Expanded ? 44 : 112,
      width: 350,
      height: t1Expanded ? 360 : 250,
      className: "t1-hit-area",
    }));

    const ordered = T1_FLOORS.slice().sort((a, b) => a.num - b.num);
    ordered.forEach((floor, index) => {
      group.appendChild(drawT1Floor(floor, index, building));
    });

    const label = el("g", {
      className: "building-label",
      transform: `translate(${building.x - 50},${building.y - 98 - (t1Expanded ? 74 : 0)})`,
    });
    label.appendChild(el("rect", { width: 100, height: 28, rx: 7 }));
    const text = el("text", { x: 50, y: 18, "text-anchor": "middle" });
    text.textContent = t1Expanded ? "1号楼 · 选择楼层" : "1号楼 · 5F";
    label.appendChild(text);
    group.appendChild(label);

    group.addEventListener("pointerenter", () => {
      if (!t1Expanded && !enteringFloorId) {
        t1Expanded = true;
        renderCampus();
        showT1Info();
      }
    });
    group.addEventListener("pointerleave", () => {
      if (!resumeT1 && !enteringFloorId) {
        t1Expanded = false;
        hoveredFloorId = null;
        renderCampus();
      }
    });
    svg.appendChild(group);
  }

  function renderCampus() {
    svg.replaceChildren();
    drawGround();
    BUILDINGS.filter((building) => building.id !== "B1").forEach(drawGenericBuilding);
    drawT1Building();
    updateFloorHighlights();
  }

  function renderFloorList() {
    floorList.replaceChildren();
    T1_FLOORS.forEach((floor) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `floor-row${floor.availability === "pending" ? " pending" : ""}`;
      button.dataset.floorId = floor.id;
      button.dataset.availability = floor.availability;
      button.innerHTML = `
        <span class="floor-num">${floor.num}F</span>
        <span>
          <strong>${floor.name.includes("·") ? floor.name.split("·")[1].trim() : "楼层"}</strong>
          <small>${floor.availability === "ready" ? "权威 CAD 3D" : "敬请期待"}</small>
        </span>
        <span class="arrow">${floor.availability === "ready" ? "›" : "暂未开放"}</span>
      `;
      button.addEventListener("mouseenter", () => {
        hoveredFloorId = floor.id;
        updateFloorHighlights();
        updateInfoForFloor(floor);
      });
      button.addEventListener("mouseleave", () => {
        hoveredFloorId = null;
        updateFloorHighlights();
        showT1Info();
      });
      button.addEventListener("click", () => requestEnterFloor(floor));
      floorList.appendChild(button);
    });
  }

  function updateFloorHighlights() {
    document.querySelectorAll(".t1-floor").forEach((node) => {
      node.classList.toggle("is-hovered", node.dataset.floorId === hoveredFloorId);
      node.classList.toggle(
        "is-hidden",
        Boolean(enteringFloorId) && node.dataset.floorId !== enteringFloorId,
      );
      node.classList.toggle("is-target", node.dataset.floorId === enteringFloorId);
    });
    document.querySelectorAll(".floor-row").forEach((node) => {
      node.classList.toggle("active", node.dataset.floorId === hoveredFloorId);
    });
  }

  function showBuildingInfo(building) {
    topTitle.textContent = building.name;
    topSubtitle.textContent = `${building.use} · ${building.floors}层`;
  }

  function showT1Info() {
    topTitle.textContent = "1号楼";
    topSubtitle.textContent = "办公 · 5层楼层栈";
  }

  function updateInfoForFloor(floor) {
    topTitle.textContent = `1号楼 · ${floor.num}F`;
    topSubtitle.textContent = floor.availability === "ready"
      ? floor.name
      : `${floor.num}F · 敬请期待`;
  }

  function requestEnterFloor(floor) {
    if (floor.availability !== "ready") {
      showToast(`${floor.num}F 尚未接入：敬请期待`);
      return;
    }
    if (enteringFloorId) return;
    t1Expanded = true;
    resumeT1 = true;
    enteringFloorId = floor.id;
    hoveredFloorId = floor.id;
    updateFloorHighlights();
    const duration = motionContracts[motionMode].duration;
    clearTimeout(transitionTimer);
    transitionTimer = window.setTimeout(() => {
      showFloorDetail(floor, true);
      enteringFloorId = null;
      updateFloorHighlights();
    }, duration);
  }

  function showFloorDetail(floor, pushHistory) {
    detailTitle.textContent = floor.name;
    floorFrame.src = floor.target;
    detail.hidden = false;
    detail.removeAttribute("aria-hidden");
    if (pushHistory) {
      const url = new URL(window.location.href);
      url.searchParams.set("floor", floor.id);
      url.searchParams.set("motion", motionMode);
      history.pushState({ floorId: floor.id }, "", url);
    }
  }

  function closeFloorDetail(destination, updateHistory = true) {
    detail.hidden = true;
    detail.setAttribute("aria-hidden", "true");
    floorFrame.src = "about:blank";
    enteringFloorId = null;
    hoveredFloorId = null;
    if (destination === "building") {
      resumeT1 = true;
      t1Expanded = true;
      showT1Info();
    } else {
      resumeT1 = false;
      t1Expanded = false;
      showT1Info();
    }
    renderCampus();
    if (updateHistory) {
      const url = new URL(window.location.href);
      url.searchParams.delete("floor");
      url.searchParams.set("motion", motionMode);
      history.replaceState({ floorId: null }, "", url);
    }
  }

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("show"), 1800);
  }

  document.querySelectorAll("[data-motion]").forEach((button) => {
    button.addEventListener("click", () => saveMotionMode(button.dataset.motion));
  });
  document.querySelector("#back-building").addEventListener("click", () => {
    closeFloorDetail("building");
  });
  document.querySelector("#back-campus").addEventListener("click", () => {
    closeFloorDetail("campus");
  });
  window.addEventListener("popstate", () => {
    const floorId = new URLSearchParams(window.location.search).get("floor");
    const floor = T1_FLOORS.find((item) => item.id === floorId && item.availability === "ready");
    if (floor) showFloorDetail(floor, false);
    else closeFloorDetail("campus", false);
  });

  renderFloorList();
  saveMotionMode(new URLSearchParams(window.location.search).get("motion") || motionMode);
  const requestedFloor = new URLSearchParams(window.location.search).get("floor");
  const requested = T1_FLOORS.find(
    (floor) => floor.id === requestedFloor && floor.availability === "ready",
  );
  if (requested) {
    resumeT1 = true;
    t1Expanded = true;
    renderCampus();
    showFloorDetail(requested, false);
  }

  window.__T1_EXPLOSION_CONTRACT__ = {
    floors: T1_FLOORS.map(({ id, num, availability, statusText }) => ({
      id,
      num,
      availability,
      statusText: statusText || null,
    })),
    motionContracts,
  };
})();
