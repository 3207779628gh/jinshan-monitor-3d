import * as React from "react";
import { AiOpsBatchButton } from "../components/aiops/AiOpsButtons";
import { BuildingInfoCard } from "../components/hud/BuildingInfoCard";
import { BuildingLabels } from "../components/hud/BuildingLabels";
import { Compass } from "../components/hud/Compass";
import { MapAnnotations } from "../components/hud/MapAnnotations";
import { LeftRail } from "../components/layout/LeftRail";
import { SystemSwitcher } from "../components/layout/SystemSwitcher";
import { DataDrawer } from "../components/panels/DataDrawer";
import { BUILDINGS } from "../data/buildings";
import { VIEW_PRESETS } from "../data/viewPresets";
import { parkKpisAt } from "../sim/simulation";
import { useTwinStore } from "../store/useTwinStore";
import { createParkOutlineShape } from "../three/builders/paving";
import { useTwinEngine } from "../three/engine/useTwinEngine";

const QUALITY_LABELS = {
  high: "高",
  medium: "中",
  low: "低",
};

export function TwinPage() {
  const containerRef = React.useRef(null);
  const { engine, ready, stats, hover } = useTwinEngine(containerRef);

  const hour = useTwinStore((state) => state.hour);

  const layers = useTwinStore((state) => state.layers);

  const viewPreset = useTwinStore((state) => state.viewPreset);

  const applyViewPreset = useTwinStore((state) => state.applyViewPreset);

  const setDrawerOpen = useTwinStore((state) => state.setDrawerOpen);

  const cruise = useTwinStore((state) => state.cruise);

  const kpis = parkKpisAt(hour);

  const hoveredBuilding = BUILDINGS.find((building) => building.id === hover?.id);

  React.useEffect(() => {
    if (window.innerWidth < 1280) {
      setDrawerOpen(false);
    }
  }, [setDrawerOpen]);

  return (
    <main className="dt-stage">
      <LeftRail />
      <div className="dt-viewport">
        <div ref={containerRef} className="absolute inset-0" aria-hidden />
        <div
          className="pointer-events-none absolute inset-y-0 left-0 z-10 w-[480px]"
          style={{
            background: "linear-gradient(90deg, var(--bg-scrim) 0%, transparent 100%)",
          }}
          aria-hidden
        />
        <BuildingLabels engineRef={engine} />
        <MapAnnotations engineRef={engine} />
        {hover && hoveredBuilding && (
          <div
            className="pointer-events-none absolute z-[1100] rounded-sm px-2 py-1 text-[11px] text-[var(--fg-primary)]"
            style={{
              left: hover.x + 14,
              top: hover.y + 14,
              backgroundColor: "rgba(10,16,28,0.92)",
              border: "1px solid var(--border-strong)",
            }}
            role="tooltip"
          >
            {hoveredBuilding.name}
          </div>
        )}
        <BuildingInfoCard engineRef={engine} />
        <header className="dt-brand">
          <p className="dt-brand-eyebrow">DIGITAL TWIN · ZHUHAI KINGSOFT SOFTWARE PARK</p>
          <div className="flex items-start justify-between gap-3">
            <createParkOutlineShape className="dt-brand-title">
              珠海金山软件园数字孪生交互系统
            </createParkOutlineShape>
            <SystemSwitcher />
          </div>
          <p className="dt-brand-sub">12 栋建筑 · 9.68 万㎡占地 · 21.35 万㎡建面</p>
          <div className="dt-brand-kpis">
            <span className="dt-kpi">
              <span className="dt-kpi-num">{kpis.occupancy.toLocaleString("zh-CN")}</span>
              人在园
            </span>
            <span className="kd-divider-vertical" />
            <span className="dt-kpi">
              <span className="dt-kpi-num">{kpis.powerKw.toLocaleString("zh-CN")}</span>
              kW
            </span>
            {kpis.alarmsActive > 0 && (
              <>
                <span className="kd-divider-vertical" />
                <span className="dt-kpi dt-kpi--alarm">
                  <span className="dt-dot" />
                  <span className="dt-kpi-num">{kpis.alarmsActive}</span>告警
                </span>
              </>
            )}
          </div>
        </header>
        <div className="dt-views">
          {
            <div className="dt-views-row">
              <AiOpsBatchButton hour={hour} />
              <div
                className="kd-segmented-controller kd-segmented-controller--round"
                data-deselectable="false"
                role="group"
                aria-label="相机视角预设"
              >
                {VIEW_PRESETS.map((preset) => {
                  const isActive = viewPreset === preset.id;
                  return (
                    <span key={preset.id} className="kd-segmented-item">
                      {
                        <button
                          type="button"
                          className={`kd-button kd-button-light kd-button-sm${
                            isActive ? " kd-button-highlight is-active" : ""
                          }`}
                          data-dt-view={preset.id}
                          aria-pressed={isActive}
                          onClick={() => applyViewPreset(preset.id)}
                        >
                          {preset.label}
                        </button>
                      }
                    </span>
                  );
                })}
              </div>
            </div>
          }
        </div>
        <section className="dt-status" aria-label="场景运行状态">
          <div className="dt-status-card">
            <span
              className="dt-status-ok"
              style={
                ready
                  ? undefined
                  : {
                      color: "var(--kd-color-text-warning)",
                    }
              }
            >
              {ready ? "场景就绪" : "场景加载中"}
            </span>
            <span className="kd-divider-vertical" />
            <span>
              <span className="dt-status-key">T</span>
              <span className="dt-status-value"> {hour.toFixed(2)}</span>h
            </span>
            <span className="kd-divider-vertical" />
            <span>
              图层{" "}
              <span className="dt-status-value">
                {Object.values(layers).filter(Boolean).length}/{Object.keys(layers).length}
              </span>
            </span>
            {cruise && (
              <>
                <span className="kd-divider-vertical" />
                <span className="dt-status-accent">巡航中</span>
              </>
            )}
          </div>
          <p className="dt-status-hint">
            拖拽旋转 · 滚轮缩放 · 点击楼栋查看详情 · 点击《洞见》雕塑展开详情 · 按 [ 收起面板
          </p>
        </section>
        <section className="dt-instruments" aria-label="视角与性能仪表">
          <Compass engineRef={engine} />
          <div className="dt-perf">
            <span className="dt-perf-key">FPS</span>
            <span
              className={`dt-perf-val${stats.fps >= 45 ? " dt-perf-val--accent" : ""}`}
              style={
                stats.fps < 25
                  ? {
                      color: "var(--kd-color-text-warning)",
                    }
                  : undefined
              }
            >
              {stats.fps}
            </span>
            <span className="kd-divider-vertical" />
            <span className="dt-perf-key">DC</span>
            <span className="dt-perf-val">{stats.drawCalls}</span>
            <span className="kd-divider-vertical" />
            <span className="dt-perf-key">三角面</span>
            <span className="dt-perf-val">
              {(stats.triangles / 1000) /* 1e3 */
                .toFixed(0)}
              k
            </span>
            <span className="kd-divider-vertical" />
            <span className="dt-perf-key">画质</span>
            <span className="dt-perf-val">{QUALITY_LABELS[stats.quality]}</span>
          </div>
        </section>
      </div>
      <DataDrawer />
    </main>
  );
}
