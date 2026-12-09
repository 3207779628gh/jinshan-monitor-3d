import { Icon } from "../ui/Icon";
import { useActionableBuildings, useAiOpsBatch, useAiOpsSession } from "../../store/aiOpsHooks";
import { useAiOpsStore } from "../../store/aiopsStore";

export function AiOpsQuickButton({ buildingId, hour, label = "AI 处置" }) {
  const session = useAiOpsSession(buildingId);

  const isOverridden = useAiOpsStore((state) => !!state.overrides[buildingId]);

  const executeOne = useAiOpsStore((state) => state.executeOne);

  const phase = session?.phase;
  const inProgress = phase === "executing" || phase === "analyzing";
  const isDone = isOverridden || phase === "done";
  return (
    <button
      type="button"
      className={`dt-aiops-mini${inProgress ? " is-progress" : ""}${isDone ? " is-done" : ""}`}
      disabled={inProgress || isDone}
      onClick={() => void executeOne(buildingId, hour)}
      aria-label={`${label} ${buildingId}`}
    >
      <Icon name="flash_file_24" className="dt-inline-icon" />
      {inProgress
        ? `处置中 ${session?.stepIndex ?? 0}/${session?.steps.length ?? 0}`
        : isDone
          ? "已处置"
          : label}
    </button>
  );
}

/** Top-bar "AI 一键处置" batch button. */
export function AiOpsBatchButton({ hour }) {
  const batch = useAiOpsBatch();
  const actionableBuildings = useActionableBuildings(hour);

  const executeAll = useAiOpsStore((state) => state.executeAll);

  const count = batch.running ? batch.total : actionableBuildings.length;
  const allDone = !batch.running && count === 0;
  return (
    <button
      type="button"
      className={`dt-aiops-batch${allDone ? " is-done" : ""}`}
      disabled={batch.running || allDone}
      onClick={() => void executeAll(hour)}
      aria-label={`AI 一键处置 ${count} 栋`}
      title={
        allDone ? "当前无告警楼栋，全部处置完成" : `一键处置 ${count} 栋告警 / 预警楼栋（串行编排）`
      }
    >
      <Icon name="flash_file_24" className="dt-inline-icon" />
      {batch.running
        ? `AI 批量处置中 ${batch.done}/${batch.total}`
        : allDone
          ? "全部处置完成"
          : `AI 一键处置 ${count}`}
    </button>
  );
}
