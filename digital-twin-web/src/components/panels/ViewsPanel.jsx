import { PresetButton, SectionLabel, SwitchRow, TechList } from "./widgets";
import { Icon } from "../ui/Icon";
import { VIEW_PRESETS } from "../../data/viewPresets";
import { useTwinStore } from "../../store/useTwinStore";
import { LOW_FPS_THRESHOLD } from "../../three/engine/TwinEngine";

const QUALITY_OPTIONS = [
  {
    id: "high",
    label: "高",
    hint: "Bloom + MSAA + 阴影",
  },
  {
    id: "medium",
    label: "中",
    hint: "Bloom + MSAA，降 DPR",
  },
  {
    id: "low",
    label: "低",
    hint: "关后处理，最省 GPU",
  },
];

const CRUISE_SPEED_LABELS = ["慢", "中", "快"];

const TECH_HIGHLIGHTS = [
  {
    name: "程序化建筑",
    desc: "12 栋楼全部由参数生成，无外部模型文件",
  },
  {
    name: "楼层可寻址",
    desc: "顶点属性注入楼层号，全楼合并后仍可逐层爆炸",
  },
  {
    name: "实例化合批",
    desc: "路灯/树木/车位用 InstancedMesh，DC 压到 200 内",
  },
  {
    name: "GPU 剖切",
    desc: "clippingPlanes 实时剖切，不重建几何体",
  },
  {
    name: "昼夜着色器",
    desc: "天空/海面/幕墙自发光随时刻插值，PMREM 环境反射",
  },
];

export function ViewsPanel({ compact = false }) {
  const viewPreset = useTwinStore((state) => state.viewPreset);

  const applyViewPreset = useTwinStore((state) => state.applyViewPreset);

  const autoRotate = useTwinStore((state) => state.autoRotate);

  const setAutoRotate = useTwinStore((state) => state.setAutoRotate);

  const cruise = useTwinStore((state) => state.cruise);

  const setCruise = useTwinStore((state) => state.setCruise);

  const cruiseSpeed = useTwinStore((state) => state.cruiseSpeed);

  const setCruiseSpeed = useTwinStore((state) => state.setCruiseSpeed);

  const quality = useTwinStore((state) => state.quality);

  const setQuality = useTwinStore((state) => state.setQuality);

  return (
    <>
      <SectionLabel en="VIEW PRESET" title="预设视角" />
      <div className={`dt-presets${compact ? "" : " dt-presets--grid"}`}>
        {VIEW_PRESETS.map((preset) => (
          <PresetButton
            key={preset.id}
            text={preset.label}
            active={viewPreset === preset.id}
            onClick={() => applyViewPreset(preset.id)}
          >
            {preset.id}
          </PresetButton>
        ))}
      </div>
      <p className="dt-slider-hint">点击后相机 1.2s 缓动到位；拖拽可随时打断</p>
      <SectionLabel en="MOTION" title="镜头运动" />
      <div className="dt-rows">
        <SwitchRow
          icon="refresh"
          primary="自动环绕"
          secondary="相机绕园区中心匀速旋转"
          on={autoRotate}
          onToggle={() => setAutoRotate(!autoRotate)}
        />
        <SwitchRow
          icon="play"
          primary="演示巡航"
          secondary="自动环绕 + 时间轴自动推进，适合投屏"
          on={cruise}
          onToggle={() => {
            const nextCruise = !cruise;
            setCruise(nextCruise);

            if (nextCruise) {
              useTwinStore.getState().setPlaying(true);
            }
          }}
        />
      </div>
      <div className="dt-label">
        <span className="dt-label-zh">镜头速度</span>
        <span className="dt-label-en">巡航 / 环绕转动快慢</span>
      </div>
      <div className="dt-preset-bar">
        {CRUISE_SPEED_LABELS.map((speedLabel, speedIndex) => (
          <PresetButton
            key={speedLabel}
            text={speedLabel}
            active={cruiseSpeed === speedIndex}
            onClick={() => setCruiseSpeed(speedIndex)}
          >
            {speedLabel}
          </PresetButton>
        ))}
      </div>
      <SectionLabel en="QUALITY" title="画质档位" />
      <div className="dt-preset-bar">
        {QUALITY_OPTIONS.map((option) => (
          <PresetButton
            key={option.id}
            text={option.label}
            active={quality === option.id}
            title={option.hint}
            onClick={() => setQuality(option.id)}
          >
            {option.id}
          </PresetButton>
        ))}
      </div>
      <p className="dt-slider-hint">
        <Icon name="info" className="dt-inline-icon" />
        {" 连续 2.5 秒低于"} {LOW_FPS_THRESHOLD}
        {" FPS 会自动降一档"}
      </p>
      <SectionLabel en="TECH HIGHLIGHT" title="技术亮点" />
      <TechList items={TECH_HIGHLIGHTS} />
    </>
  );
}
