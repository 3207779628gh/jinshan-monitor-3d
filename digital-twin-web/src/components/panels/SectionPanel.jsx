import { AxisSelector, LabeledSlider, PresetButton, SectionLabel } from "./widgets";
import { BUILDINGS } from "../../data/buildings";
import { useTwinStore } from "../../store/useTwinStore";

const SECTION_AXES = [
  {
    id: "x",
    label: "东西 X",
    range: [-190, 190],
  },
  {
    id: "z",
    label: "南北 Z",
    range: [-170, 170],
  },
  {
    id: "y",
    label: "水平 Y",
    range: [0, 110],
  },
];

const SECTION_PRESETS = [
  {
    label: "复位",
    patch: {
      enabled: false,
      explode: 0,
      focusFloor: null,
      position: 0,
    },
  },
  {
    label: "东西对半",
    patch: {
      enabled: true,
      axis: "x",
      position: 0,
      explode: 0,
    },
  },
  {
    label: "南北对半",
    patch: {
      enabled: true,
      axis: "z",
      position: 0,
      explode: 0,
    },
  },
  {
    label: "拦腰剖开",
    patch: {
      enabled: true,
      axis: "y",
      position: 34,
      explode: 0,
    },
  },
  {
    label: "竖向拆解",
    patch: {
      enabled: false,
      explode: 0.85,
      focusFloor: null,
    },
  },
];

export function SectionPanel() {
  const section = useTwinStore((state) => state.section);

  const setSection = useTwinStore((state) => state.setSection);

  const selectedBuildingId = useTwinStore((state) => state.selectedBuildingId);

  const building = BUILDINGS.find((item) => item.id === selectedBuildingId);

  const axisConfig = SECTION_AXES.find((option) => option.id === section.axis) ?? SECTION_AXES[0];

  const drillFloors = building?.drillFloors ?? [];
  return (
    <>
      <SectionLabel
        en="SECTION"
        title="剖切面"
        action={
          <button
            type="button"
            role="switch"
            aria-checked={section.enabled}
            className={`dt-preset${section.enabled ? " is-active" : ""}`}
            onClick={() =>
              setSection({
                enabled: !section.enabled,
              })
            }
          >
            {section.enabled ? "剖切中" : "已关闭"}
          </button>
        }
      />
      <AxisSelector
        axes={SECTION_AXES.map((option) => ({
          id: option.id,
          label: option.label,
        }))}
        value={section.axis}
        onChange={(nextAxis) =>
          setSection({
            axis: nextAxis,
            position: 0,
            enabled: true,
          })
        }
      />
      <LabeledSlider
        name="剖切位置"
        icon="cut_24"
        display={`${section.position.toFixed(0)} m`}
        min={axisConfig.range[0]}
        max={axisConfig.range[1]}
        value={section.position}
        text={`${section.position.toFixed(0)} 米`}
        disabled={!section.enabled}
        onChange={(nextPosition) =>
          setSection({
            position: nextPosition,
          })
        }
      />
      <SectionLabel en="EXPLODE" title="楼层爆炸" />
      <LabeledSlider
        name="爆炸强度"
        icon="cube_24"
        display={`${(section.explode * 100).toFixed(0)}%`}
        min={0}
        max={1}
        value={section.explode}
        text={`${(section.explode * 100).toFixed(0)}%`}
        onChange={(nextExplode) =>
          setSection({
            explode: nextExplode,
          })
        }
      />
      <p className="dt-slider-hint">沿楼层轴拉开各层体量，用于观察竖向功能分区</p>
      <SectionLabel en="FOCUS" title="楼层聚焦" />
      {building ? (
        drillFloors.length === 0 ? (
          <p className="dt-slider-hint">
            {building.name}
            {" 为低层体量，无楼层下钻数据"}
          </p>
        ) : (
          <>
            <p className="dt-current">
              当前楼栋：<b>{building.name}</b>
            </p>
            <div className="dt-presets">
              <PresetButton
                text="全部"
                active={section.focusFloor === null}
                onClick={() =>
                  setSection({
                    focusFloor: null,
                  })
                }
              />
              {drillFloors.map((floor) => (
                <PresetButton
                  key={floor}
                  text={`${floor}F`}
                  active={section.focusFloor === floor}
                  onClick={() =>
                    setSection({
                      focusFloor: floor,
                    })
                  }
                >
                  {floor}
                </PresetButton>
              ))}
            </div>
          </>
        )
      ) : (
        <p className="dt-slider-hint">
          先在 3D 中点选一栋楼，或从列表里飞入一栋，再选择要隔离的楼层
        </p>
      )}
      <SectionLabel en="PRESETS" title="剖切预设" />
      <div className="dt-presets">
        {SECTION_PRESETS.map((preset) => (
          <PresetButton
            key={preset.label}
            text={preset.label}
            onClick={() => setSection(preset.patch)}
          >
            {preset.label}
          </PresetButton>
        ))}
      </div>
    </>
  );
}
