import * as React from "react";
import { Vector3 } from "three";
import { AiOpsPanel } from "../aiops/AiOpsPanel";
import { projectToScreen } from "./projectToScreen";
import { Icon } from "../ui/Icon";
import { BUILDINGS } from "../../data/buildings";
import { formatZhInt } from "../../lib/format";
import { useBuildingStates } from "../../store/aiOpsHooks";
import { useTwinStore } from "../../store/useTwinStore";

/** Info card anchored above the selected building. */
export function BuildingInfoCard({ engineRef }) {
  const selectedId = useTwinStore((state) => state.selectedBuildingId);

  const hour = useTwinStore((state) => state.hour);

  const selectBuilding = useTwinStore((state) => state.selectBuilding);

  const setPanelSection = useTwinStore((state) => state.setPanelSection);

  const setSection = useTwinStore((state) => state.setSection);

  const cardRef = React.useRef(null);

  const building = BUILDINGS.find((item) => item.id === selectedId);

  const buildingStates = useBuildingStates(hour);

  const buildingState = building
    ? buildingStates.find((item) => item.id === building.id)
    : undefined;

  React.useEffect(() => {
    if (!building) {
      return;
    }
    const projected = new Vector3();
    let rafId = 0;
    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const engine = engineRef.current;
      const card = cardRef.current;
      if (!engine || !card) {
        return;
      }
      const screen = projectToScreen(
        engine,
        building.center[0],
        building.height + 16,
        building.center[1],
        projected,
      );
      if (!screen) {
        card.style.opacity = "0";
        return;
      }

      const { offsetWidth, offsetHeight } = card;

      const viewWidth = engine.renderer.domElement.clientWidth;
      const viewHeight = engine.renderer.domElement.clientHeight;
      const cardX = Math.min(Math.max(screen.x + 18, 8), viewWidth - offsetWidth - 8);
      const cardY = Math.min(
        Math.max(screen.y - offsetHeight - 12, 8),
        viewHeight - offsetHeight - 8,
      );
      card.style.transform = `translate3d(${cardX}px, ${cardY}px, 0)`;
      card.style.opacity = "1";
    };
    tick();

    return () => cancelAnimationFrame(rafId);
  }, [building, engineRef]);

  if (!building) {
    return null;
  }

  const drillFloors = building.drillFloors ?? [];

  const metrics = [
    ["在楼人数", formatZhInt(buildingState?.people ?? 0), "人"],
    ["实时功率", formatZhInt(buildingState?.powerKw ?? 0), "kW"],
    ["楼内温度", (buildingState?.temp ?? 0).toFixed(1), "°C"],
    ["今日能耗", formatZhInt(buildingState?.energyKwh ?? 0), "kWh"],
  ];

  return (
    <div
      ref={cardRef}
      className="dt-oc"
      style={{
        left: 0,
        top: 0,
        opacity: 0,
        willChange: "transform, opacity",
      }}
      role="dialog"
      aria-label={`${building.name} 信息卡`}
    >
      <div className="dt-oc-head">
        <Icon name="building_24" />
        <span className="dt-oc-title-box">
          <span className="dt-oc-title">{building.name}</span>
          <span className="dt-oc-sub">{building.subtitle}</span>
        </span>
        <button
          type="button"
          onClick={() => selectBuilding(null)}
          aria-label="关闭信息卡"
          className="dt-oc-close"
        >
          {<Icon name="close_shape" />}
        </button>
      </div>
      <div className="dt-oc-tags">
        {building.businesses.slice(0, 4).map((tag) => (
          <span key={tag} className="dt-chip">
            {tag}
          </span>
        ))}
      </div>
      <dl className="dt-oc-dl">
        {metrics.map(([label, value, unit]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {value}
              <span>{unit}</span>
            </dd>
          </div>
        ))}
      </dl>
      <AiOpsPanel buildingId={building.id} hour={hour} />
      <div className="dt-oc-foot">
        <span>
          {building.floorCount}
          {" 层 · 高 "}
          {building.height}m
        </span>
        <span>{<Icon name="shield_24" />}</span>
      </div>
      <div className="dt-oc-actions">
        <button
          type="button"
          onClick={() => {
            setPanelSection("section");

            if (drillFloors.length > 0) {
              setSection({
                enabled: false,
                explode: 0.6,
                focusFloor: null,
              });
            }
          }}
          className="kd-button kd-button-primary kd-button-sm"
        >
          {
            <span className="kd-button-children">
              {drillFloors.length > 0 ? "楼层下钻" : "查看详情"}
            </span>
          }
        </button>
        <button
          type="button"
          onClick={() => setPanelSection("energy")}
          className="kd-button kd-button-light kd-button-sm"
        >
          {<span className="kd-button-children">能耗</span>}
        </button>
      </div>
    </div>
  );
}
