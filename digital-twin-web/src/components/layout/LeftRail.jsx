import { useNavigate } from "react-router";
import { Icon } from "../ui/Icon";
import { parkKpisAt } from "../../sim/simulation";
import { useTwinStore } from "../../store/useTwinStore";

const RAIL_SECTIONS = [
  {
    id: "overview",
    en: "OVERVIEW",
    zh: "园区总览",
    icon: "home_24",
  },
  {
    id: "traffic",
    en: "TRANSIT",
    zh: "通行分析",
    icon: "people_double_24",
  },
  {
    id: "energy",
    en: "ENERGY",
    zh: "能耗管理",
    icon: "flash_file_24",
  },
  {
    id: "security",
    en: "SECURITY",
    zh: "安防态势",
    icon: "shield_24",
  },
  {
    id: "layers",
    en: "LAYERS",
    zh: "场景图层",
    icon: "stack",
  },
  {
    id: "section",
    en: "SECTION",
    zh: "楼层剖切",
    icon: "cut_24",
  },
  {
    id: "views",
    en: "CAMERA",
    zh: "视角与画质",
    icon: "camera_24",
  },
];

export function LeftRail() {
  const panelSection = useTwinStore((state) => state.panelSection);

  const drawerOpen = useTwinStore((state) => state.drawerOpen);

  const setPanelSection = useTwinStore((state) => state.setPanelSection);

  const toggleDrawer = useTwinStore((state) => state.toggleDrawer);

  const hour = useTwinStore((state) => state.hour);

  const alarmCount = parkKpisAt(hour).alarmsActive;
  const navigate = useNavigate();
  return (
    <nav className="dt-rail" aria-label="孪生视图分区">
      <div className="dt-rail-brand" aria-hidden="true">
        {<span className="dt-rail-brand-mark" />}
      </div>
      {RAIL_SECTIONS.map((item) => {
        const isActive = panelSection === item.id && drawerOpen;
        const badgeCount = item.id === "security" ? alarmCount : 0;
        return (
          <button
            key={item.id}
            type="button"
            className={`dt-rail-item${isActive ? " is-active" : ""}`}
            data-dt-section={item.id}
            data-dt-en={item.en}
            data-dt-zh={item.zh}
            onClick={() => setPanelSection(item.id)}
            aria-label={badgeCount > 0 ? `${item.zh}，${badgeCount} 条告警` : item.zh}
            aria-pressed={isActive}
            title={item.zh}
          >
            <Icon name={item.icon} className="dt-rail-icon" />
            {badgeCount > 0 && (
              <span className="kd-badge dt-rail-badge">
                {<span className="kd-badge-content">{badgeCount > 9 ? "9+" : badgeCount}</span>}
              </span>
            )}
          </button>
        );
      })}
      <div className="dt-rail-sep">{<div className="kd-divider-horizontal" />}</div>
      <button
        type="button"
        onClick={() => navigate("/intro")}
        className="dt-rail-item"
        aria-label="系统介绍"
        title="系统介绍"
      >
        {<Icon name="info" className="dt-rail-icon" />}
      </button>
      <button
        type="button"
        onClick={toggleDrawer}
        aria-label={drawerOpen ? "收起面板" : "展开面板"}
        aria-expanded={drawerOpen}
        title={drawerOpen ? "收起面板 ( [ )" : "展开面板 ( [ )"}
        className={`kd-button kd-button-light kd-button-icon kd-button-m dt-rail-toggle${
          drawerOpen ? "" : " is-collapsed"
        }`}
      >
        {<Icon name="arrow_right_s" className="dt-rail-icon" />}
      </button>
    </nav>
  );
}
