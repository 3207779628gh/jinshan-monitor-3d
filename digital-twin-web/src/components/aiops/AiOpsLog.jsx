import { HintText, SectionLabel } from "../panels/widgets";
import { Icon } from "../ui/Icon";
import { useAiOpsRecords } from "../../store/aiOpsHooks";
import { useAiOpsStore } from "../../store/aiopsStore";

const formatClockTime = (timestamp) => {
  const date = new Date(timestamp);

  const pad = (num) => String(num).padStart(2, "0");

  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

export function AiOpsLog() {
  const records = useAiOpsRecords();

  const reset = useAiOpsStore((state) => state.reset);

  const totalSavedMin = records.reduce((sum, record) => sum + record.savedMin, 0);

  return (
    <>
      <SectionLabel
        en="AI OPS LOG"
        title={`AI 处置记录 · ${records.length}`}
        action={
          records.length > 0 ? (
            <button
              type="button"
              className="kd-button kd-button-light kd-button-xs"
              onClick={reset}
              title="清空处置记录并还原为初始演示数据"
            >
              {
                <span className="kd-button-children">
                  <Icon name="arrow_right_s" className="dt-inline-icon" />
                  重置
                </span>
              }
            </button>
          ) : undefined
        }
      />
      {records.length === 0 ? (
        <HintText text="暂无处置记录 · 点击 3D 中的告警楼栋，或用顶部「AI 一键处置」批量处理" />
      ) : (
        <>
          <div className="dt-aiops-records">
            {records.map((record) => (
              <div key={record.id} className="dt-aiops-record">
                <div className="dt-aiops-record-head">
                  <span className="dt-aiops-record-name">
                    {record.buildingName.split(" · ")[0]}
                    {" · "}
                    {record.planName}
                  </span>
                  <span className="dt-aiops-record-time">{formatClockTime(record.ts)}</span>
                </div>
                <span className="dt-aiops-record-line">
                  {"告警 "}
                  {record.before.alarms}→{record.after.alarms}
                  {" 条 · 温度 "}
                  {record.before.temp.toFixed(1)}→{record.after.temp.toFixed(1)}
                  {"°C · CO₂ "}
                  {record.before.co2}→{record.after.co2}ppm · 功率 {record.before.powerKw}→
                  {record.after.powerKw}kW
                </span>
                <span className="dt-aiops-record-line">{record.actionTitles.join(" · ")}</span>
                <span className="dt-aiops-record-save">
                  {record.kindLabel}
                  {" · 较人工基线省时约 "}
                  {record.savedMin}
                  {" 分钟"}
                </span>
              </div>
            ))}
          </div>
          <p className="dt-kpi-note">
            {"已处置 "}
            {records.length}
            {" 处 · 累计省时约 "}
            {totalSavedMin}
            {" 分钟 · 处置结果已回写规则库，3D 场景与各面板同步更新"}
          </p>
        </>
      )}
    </>
  );
}
