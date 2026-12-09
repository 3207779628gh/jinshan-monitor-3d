import * as React from "react";
import { AiOpsLog } from "../aiops/AiOpsLog";
import { ArtworkDrawer } from "./ArtworkDrawer";
import { EventStream } from "./EventStream";
import { LayersPanel } from "./LayersPanel";
import { EnergyPanel, SecurityPanel, TrafficPanel } from "./OpsPanels";
import { OverviewKpis } from "./OverviewKpis";
import { SectionPanel } from "./SectionPanel";
import { TimelinePanel } from "./TimelinePanel";
import { ViewsPanel } from "./ViewsPanel";
import { Icon } from "../ui/Icon";
import {
  CONFIDENCE_LABEL,
  COORDINATE_DISCLAIMER,
  PARK_MODEL_INFO,
  countConfidenceFields,
} from "../../data/parkModel";
import { parkKpisAt } from "../../sim/simulation";
import { useTwinStore } from "../../store/useTwinStore";

const DATA_TABS = [
  {
    id: "traffic",
    label: "通行",
  },
  {
    id: "energy",
    label: "能耗",
  },
  {
    id: "security",
    label: "安防",
  },
];

const PANEL_SECTION_TITLES = {
  overview: "园区总览",
  traffic: "通行分析",
  energy: "能耗管理",
  security: "安防态势",
  layers: "场景图层",
  section: "楼层剖切",
  views: "视角与画质",
};

const PANEL_SECTION_EN_TITLES = {
  overview: "OVERVIEW",
  traffic: "TRANSIT",
  energy: "ENERGY",
  security: "SECURITY",
  layers: "LAYERS",
  section: "SECTION",
  views: "CAMERA",
};

export function DataDrawer() {
  const drawerOpen = useTwinStore((state) => state.drawerOpen);

  const panelSection = useTwinStore((state) => state.panelSection);

  const activeTab = useTwinStore((state) => state.activeTab);

  const setActiveTab = useTwinStore((state) => state.setActiveTab);

  const toggleDrawer = useTwinStore((state) => state.toggleDrawer);

  const setDrawerOpen = useTwinStore((state) => state.setDrawerOpen);

  const hour = useTwinStore((state) => state.hour);

  const [eventsExpanded, setEventsExpanded] = React.useState(false);
  React.useEffect(() => {
    const onKeyDown = (event) => {
      const target = event.target;

      const isTyping =
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);

      if (event.key === "[" && !isTyping) {
        event.preventDefault();
        toggleDrawer();
      } else if (event.key === "Escape" && !isTyping) {
        setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleDrawer, setDrawerOpen]);
  const isDataSection = ["overview", "traffic", "energy", "security"].includes(panelSection);
  const kpis = parkKpisAt(hour);
  return (
    <aside
      aria-label="孪生数据面板"
      aria-hidden={!drawerOpen}
      className={`dt-drawer${drawerOpen ? "" : " is-collapsed"}`}
    >
      <ArtworkDrawer />
      <div className="dt-drawer-head">
        {
          <div className="dt-drawer-head-main">
            <p className="dt-drawer-en">{PANEL_SECTION_EN_TITLES[panelSection]}</p>
            <h2 className="dt-drawer-title">{PANEL_SECTION_TITLES[panelSection]}</h2>
          </div>
        }
      </div>
      <div className="dt-drawer-body kd-scrollbar dt-scroll" tabIndex={0} aria-label="面板内容">
        {
          <div className="dt-drawer-stack">
            {isDataSection && (
              <>
                <OverviewKpis />
                <TimelinePanel />
                {panelSection !== "overview" && (
                  <>
                    <div className="dt-tabs" role="tablist" aria-label="数据分类">
                      {DATA_TABS.map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={activeTab === tab.id}
                          className="dt-tab"
                          onClick={() => setActiveTab(tab.id)}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                    {activeTab === "traffic" && <TrafficPanel />}
                    {activeTab === "energy" && <EnergyPanel />}
                    {activeTab === "security" && <SecurityPanel />}
                  </>
                )}
                {panelSection === "overview" && (
                  <>
                    <section aria-label="快捷概览">
                      <div className="dt-label">
                        {<span className="dt-label-en">QUICK LOOK</span>}
                      </div>
                      <div className="dt-quick">
                        <div className="dt-quick-row">
                          <span className="dt-quick-label">门禁闸机</span>
                          <span className="dt-quick-value">6 组在线</span>
                        </div>
                        <div className="dt-quick-row">
                          <span className="dt-quick-label">视频球机</span>
                          <span className="dt-quick-value">14 路在线</span>
                        </div>
                        <div className="dt-quick-row">
                          <span className="dt-quick-label">充电桩</span>
                          <span className="dt-quick-value">
                            {kpis.chargerInUse}/{kpis.chargerTotal}
                          </span>
                        </div>
                        <div className="kd-progress dt-progress">
                          {
                            <div className="kd-progress-bar">
                              {
                                <div className="kd-progress-bar__outer">
                                  {
                                    <div
                                      className="kd-progress-bar__inner"
                                      style={{
                                        width: `${Math.round(
                                          (kpis.chargerInUse / kpis.chargerTotal) * 100,
                                        )}%`,
                                      }}
                                    />
                                  }
                                </div>
                              }
                            </div>
                          }
                        </div>
                        <div className="dt-quick-row">
                          <span className="dt-quick-label">路灯</span>
                          <span className="dt-quick-value">自动按时刻调光</span>
                        </div>
                      </div>
                      <p className="dt-guide dt-guide--gap">
                        <Icon name="bulb" className="dt-inline-icon dt-icon-muted" />
                        {"左侧图标栏可切换到 "}
                        <span className="dt-guide-accent">通行</span>
                        {" /"} <span className="dt-guide-accent">能耗</span>
                        {" /"} <span className="dt-guide-accent">安防</span>
                        {" 明细，或打开"} <span className="dt-guide-accent">图层</span>、{" "}
                        <span className="dt-guide-accent">剖切</span>、{" "}
                        <span className="dt-guide-accent">视角</span>
                        {" 控制。 直接点击 3D 场景中的楼栋可查看信息卡。"}
                      </p>
                    </section>
                    <section aria-label="AI 处置记录">{<AiOpsLog />}</section>
                    <section aria-label="模型来源">
                      <div className="dt-label">
                        {<span className="dt-label-en">MODEL SOURCE</span>}
                      </div>
                      <div className="dt-source">
                        <div className="dt-quick-row">
                          <span className="dt-quick-label">模型交接包</span>
                          <span className="dt-quick-value">
                            {PARK_MODEL_INFO.version.split("（")[0]}
                          </span>
                        </div>
                        <div className="dt-quick-row">
                          <span className="dt-quick-label">坐标可信度</span>
                          <span className="dt-quick-value">
                            {"C 级 · "}
                            {CONFIDENCE_LABEL}（{countConfidenceFields().estimatedFields}
                            {" 项待复核）"}
                          </span>
                        </div>
                      </div>
                      <p className="dt-note-box">
                        <Icon name="info" className="dt-inline-icon dt-icon-muted" />
                        {COORDINATE_DISCLAIMER}
                      </p>
                    </section>
                  </>
                )}
              </>
            )}
            {panelSection === "layers" && <LayersPanel />}
            {panelSection === "section" && <SectionPanel />}
            {panelSection === "views" && <ViewsPanel />}
          </div>
        }
      </div>
      <EventStream
        expanded={eventsExpanded}
        onToggleExpand={() => setEventsExpanded((prev) => !prev)}
      />
    </aside>
  );
}
