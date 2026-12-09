import * as React from "react";
import { Vector3 } from "three";
import { projectToScreen } from "./projectToScreen";
import { BUILDINGS } from "../../data/buildings";
import { formatZhInt } from "../../lib/format";
import { useBuildingStates } from "../../store/aiOpsHooks";
import { useTwinStore } from "../../store/useTwinStore";

const normalizeStatus = (status) =>
  status === "alarm"
    ? "alarm"
    : status === "warning"
      ? "warning"
      : status === "offline"
        ? "offline"
        : "online";

/** Floating building labels that follow the 3D scene each frame. */
export function BuildingLabels({ engineRef }) {
  const showLabels = useTwinStore((state) => state.layers.labels);

  const selectedId = useTwinStore((state) => state.selectedBuildingId);

  const hour = useTwinStore((state) => state.hour);

  const focusBuilding = useTwinStore((state) => state.focusBuilding);

  const containerRef = React.useRef(null);
  const labelRefs = React.useRef([]);
  const buildingStates = useBuildingStates(hour);

  React.useEffect(() => {
    if (!showLabels || !containerRef.current) {
      return;
    }
    const projected = new Vector3();
    const cameraPos = new Vector3();
    let rafId = 0;
    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const engine = engineRef.current;
      if (!engine) {
        return;
      }
      engine.camera.getWorldPosition(cameraPos);
      const viewWidth = engine.renderer.domElement.clientWidth;
      const viewHeight = engine.renderer.domElement.clientHeight;
      BUILDINGS.forEach((building, i) => {
        const el = labelRefs.current[i];
        if (!el) {
          return;
        }
        const anchorY = building.height + (building.height > 60 ? 14 : 9);
        const screen = projectToScreen(
          engine,
          building.center[0],
          anchorY,
          building.center[1],
          projected,
        );
        if (!screen) {
          el.style.opacity = "0";
          el.style.pointerEvents = "none";
          return;
        }

        const distance = cameraPos.distanceTo(
          projected.clone().set(building.center[0], building.height * 0.5, building.center[1]),
        );

        const fade = Math.max(0, Math.min(1, (distance - 180) / 480));
        const scale = 1 - fade * 0.28;
        const opacity = 1 - fade * 0.45;
        const offscreen =
          screen.x < -60 ||
          screen.x > viewWidth + 60 ||
          screen.y < -30 ||
          screen.y > viewHeight + 30;

        el.style.transform = `translate3d(${screen.x}px, ${
          screen.y
        }px, 0) translate(-50%, -100%) scale(${scale.toFixed(3)})`;

        el.style.opacity = offscreen ? "0" : opacity.toFixed(2);
        el.style.pointerEvents = offscreen ? "none" : "auto";
        el.style.zIndex = String(1000 /* 1e3 */ - Math.round(distance));
      });
    };
    tick();

    return () => cancelAnimationFrame(rafId);
  }, [showLabels, engineRef]);

  return showLabels ? (
    <div ref={containerRef} className="dt-labels">
      {BUILDINGS.map((building, i) => {
        const buildingState = buildingStates.find((item) => item.id === building.id);

        const isActive = selectedId === building.id;
        return (
          <button
            key={building.id}
            ref={(el) => {
              labelRefs.current[i] = el;
            }}
            type="button"
            onClick={() => focusBuilding(building.id)}
            className={`dt-bl${isActive ? " is-active" : ""}`}
            style={{
              left: 0,
              top: 0,
              opacity: 0,
              willChange: "transform, opacity",
            }}
          >
            <span className="dt-bl-name">
              {building.name.split(" · ")[0]}
              <span
                className={`dt-dot dt-dot--${normalizeStatus(buildingState?.status ?? "online")}`}
              />
            </span>
            <span className="dt-bl-metrics">
              <span>
                {formatZhInt(buildingState?.people ?? 0)}
                {" 人"}
              </span>
              <span>{formatZhInt(buildingState?.powerKw ?? 0)}kW</span>
            </span>
          </button>
        );
      })}
    </div>
  ) : null;
}
