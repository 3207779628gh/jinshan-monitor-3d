import { SectionLabel, SwitchRow } from "./widgets";
import { useTwinStore } from "../../store/useTwinStore";

const LAYER_OPTIONS = [
  {
    id: "buildings",
    label: "建筑体量",
    icon: "building_24",
  },
  {
    id: "labels",
    label: "楼栋标签",
    icon: "target_24",
  },
  {
    id: "gates",
    label: "门禁闸机",
    icon: "people_double_24",
  },
  {
    id: "cameras",
    label: "视频点位",
    icon: "camera_24",
  },
  {
    id: "alarms",
    label: "告警脉冲",
    icon: "shield_24",
  },
  {
    id: "chargers",
    label: "充电桩",
    icon: "flash_file_24",
  },
  {
    id: "trafficFlow",
    label: "道路车流",
    icon: "car",
  },
  {
    id: "lamps",
    label: "路灯照明",
    icon: "bulb_24",
  },
  {
    id: "surroundings",
    label: "周边路网",
    icon: "locate",
  },
];

export function LayersPanel() {
  const layers = useTwinStore((state) => state.layers);

  const toggleLayer = useTwinStore((state) => state.toggleLayer);

  const resetLayers = useTwinStore((state) => state.resetLayers);

  const enabledCount = LAYER_OPTIONS.filter((layer) => layers[layer.id]).length;

  const allEnabled = enabledCount === LAYER_OPTIONS.length;
  return (
    <>
      <SectionLabel
        en="LAYERS"
        title={`场景图层 ${enabledCount}/${LAYER_OPTIONS.length}`}
        action={
          <button
            type="button"
            className="kd-button kd-button-light kd-button-xs"
            onClick={resetLayers}
            disabled={allEnabled}
          >
            全部开启
          </button>
        }
      />
      <div className="dt-rows">
        {LAYER_OPTIONS.map((layer) => (
          <SwitchRow
            key={layer.id}
            icon={layer.icon}
            primary={layer.label}
            on={layers[layer.id]}
            onToggle={() => toggleLayer(layer.id)}
          >
            {layer.id}
          </SwitchRow>
        ))}
      </div>
    </>
  );
}
