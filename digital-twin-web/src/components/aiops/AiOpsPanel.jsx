import * as React from "react";
import { Icon } from "../ui/Icon";
import { COMFORT_LIMITS } from "../../sim/aiops";
import { useAiOpsSession, useBuildingStates } from "../../store/aiOpsHooks";
import { useAiOpsStore } from "../../store/aiopsStore";

const SIGNAL_VERDICT_CLASS = {
  异常: "is-bad",
  关注: "is-warn",
  正常: "",
};

/** AI 决策 · 处置建议 card: diagnosis, candidate plans, execution progress. */
export function AiOpsPanel({ buildingId, hour, className = "" }) {
  const buildingState = useBuildingStates(hour).find((item) => item.id === buildingId);

  const session = useAiOpsSession(buildingId);

  const resetNonce = useAiOpsStore((state) => state.resetNonce);

  const analyze = useAiOpsStore((state) => state.analyze);

  const executePlan = useAiOpsStore((state) => state.executePlan);

  const selectPlan = useAiOpsStore((state) => state.selectPlan);

  const [expanded, setExpanded] = React.useState(false);
  const lastAnalyzeKeyRef = React.useRef("");
  const phase = session?.phase;

  React.useEffect(() => {
    if (!buildingState) {
      return;
    }
    const analyzeKey = `${buildingId}@${hour}@${resetNonce}`;

    if (lastAnalyzeKeyRef.current !== analyzeKey) {
      lastAnalyzeKeyRef.current = analyzeKey;
      !(phase === "executing" || phase === "done") && analyze(buildingId, hour);
    }
  }, [buildingState, buildingId, hour, resetNonce, phase, analyze]);

  if (!buildingState) {
    return null;
  }

  if (!session || session.phase === "none") {
    return (
      <section className={`dt-aiops is-card ${className}`} aria-label="AI 决策 · 处置建议">
        <div className="dt-aiops-head">
          <Icon name="flash_file_24" className="dt-inline-icon dt-icon-accent" />
          <span className="dt-aiops-title">AI 决策 · 处置建议</span>
          <span className="dt-aiops-tag is-mode">规则引擎</span>
        </div>
        <p className="dt-aiops-summary">
          AI 值守中：该楼栋告警已闭环、温湿度与 CO₂ 均在舒适区间，无需处置。
        </p>
      </section>
    );
  }

  const { diag, effect } = session;

  const activePlan = diag?.candidates.find(
    (candidate) => candidate.id === (session.planId ?? diag.recommendedId),
  );

  const reasoning = diag?.reasoning ?? [];
  const visibleReasoning = reasoning.slice(0, session.reasoningShown);
  const isExecuting = session.phase === "executing";
  const isDone = session.phase === "done";
  const isAnalyzing = session.phase === "analyzing";

  const signals = diag
    ? [...diag.signals]
        .sort((first, second) => +(second.verdict !== "正常") - +(first.verdict !== "正常"))
        .slice(0, expanded ? diag.signals.length : 3)
    : [];

  return (
    <section className={`dt-aiops is-card ${className}`} aria-label="AI 决策 · 处置建议">
      <div className="dt-aiops-head">
        <Icon name="flash_file_24" className="dt-inline-icon dt-icon-accent" />
        <span className="dt-aiops-title">AI 决策 · 处置建议</span>
        <span className="dt-aiops-tag is-mode">规则引擎</span>
        {diag && (
          <span className={`dt-aiops-tag${diag.mode === "preventive" ? " is-preventive" : ""}`}>
            {diag.mode === "preventive" ? "预防性建议" : `处置性 · ${diag.severity}风险`}
          </span>
        )}
        {diag && (
          <span className="dt-aiops-tag">
            {"置信 "}
            {Math.round(diag.confidence * 100)}%
          </span>
        )}
      </div>
      {isAnalyzing ? (
        <>
          <p className="dt-aiops-summary">
            AI 研判中：采集信号 → 特征归因 → 影响面评估 → 方案生成…
          </p>
          <ul className="dt-aiops-reason">
            {visibleReasoning.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </>
      ) : diag && activePlan ? (
        <>
          <p className="dt-aiops-summary">
            {isDone && effect
              ? `已完成「${activePlan.name}」：告警 ${effect.alarmsFrom}→${
                  effect.alarmsTo
                } 条，温度 ${effect.tempFrom.toFixed(1)}→${effect.tempTo.toFixed(1)}°C。`
              : diag.summary}
          </p>
          <div className="dt-aiops-block">
            <span className="dt-aiops-cap">信号溯源 · 实测 / 阈值</span>
            {signals.map((signal) => (
              <div key={signal.label} className="dt-aiops-sig">
                <span className="dt-aiops-sig-k">{signal.label}</span>
                <span className={`dt-aiops-sig-v ${SIGNAL_VERDICT_CLASS[signal.verdict]}`}>
                  {signal.value}
                </span>
                <span className="dt-aiops-sig-t">{signal.threshold}</span>
              </div>
            ))}
          </div>
          {expanded && (
            <div className="dt-aiops-block">
              <span className="dt-aiops-cap">归因结论 · 置信度</span>
              {diag.causes.map((cause) => (
                <div key={cause.label}>
                  <div className="dt-aiops-sig">
                    <span className="dt-aiops-sig-k">{cause.label}</span>
                    <span className="dt-aiops-sig-v">{Math.round(cause.confidence * 100)}%</span>
                  </div>
                  <div className={`dt-aiops-bar${cause.confidence >= 0.85 ? "" : " is-warn"}`}>
                    {
                      <i
                        style={{
                          width: `${Math.round(cause.confidence * 100)}%`,
                        }}
                      />
                    }
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="dt-aiops-block">
            <span className="dt-aiops-cap">
              候选方案 · AI 加权评分（{expanded ? diag.candidates.length : 1}/
              {diag.candidates.length}）
            </span>
            {(expanded ? diag.candidates : [activePlan]).map((plan) => {
              const isSelected = plan.id === activePlan.id;
              return (
                <div key={plan.id} className={`dt-aiops-plan${plan.recommended ? " is-rec" : ""}`}>
                  <button
                    type="button"
                    className="dt-aiops-plan-pick"
                    aria-pressed={isSelected}
                    disabled={isExecuting || isDone}
                    onClick={() => selectPlan(buildingId, plan.id)}
                  >
                    <span className="dt-aiops-plan-name">
                      {plan.recommended && (
                        <Icon name="target_24" className="dt-inline-icon dt-icon-accent" />
                      )}
                      {plan.name}
                    </span>
                    <span className="dt-aiops-score">
                      {plan.score}
                      {" 分"}
                    </span>
                  </button>
                  <span className="dt-aiops-plan-line">
                    {plan.tagline}
                    {" · 预计 "}
                    {plan.etaMin}
                    {" 分钟 · 风险 "}
                    {plan.risk}
                  </span>
                  {(expanded || isSelected) &&
                    plan.actions.map((action) => (
                      <span key={action.id} className="dt-aiops-act">
                        {action.title}
                      </span>
                    ))}
                  {expanded && isSelected && (
                    <span className="dt-aiops-plan-line">推荐理由：{plan.reason}</span>
                  )}
                </div>
              );
            })}
          </div>
          {expanded && (
            <div className="dt-aiops-block">
              <span className="dt-aiops-cap">AI 推理链</span>
              <ul className="dt-aiops-reason">
                {reasoning.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          {isExecuting && (
            <div className="dt-aiops-block">
              <span className="dt-aiops-cap">
                {"AI 编排执行中 · "}
                {session.stepIndex}/{session.steps.length}
              </span>
              <div className="dt-aiops-steps">
                {session.steps.map((step, i) => (
                  <span
                    key={step.id}
                    className={`dt-aiops-step${
                      i < session.stepIndex ? " is-done" : ""
                    }${i === session.activeIndex ? " is-active" : ""}`}
                  >
                    <span className="dt-aiops-step-dot" />
                    {step.label}
                  </span>
                ))}
              </div>
              {session.notes.map((note, i) => (
                <p key={i} className="dt-aiops-note">
                  {note}
                </p>
              ))}
            </div>
          )}
          {isDone && effect && (
            <div className="dt-aiops-block">
              <span className="dt-aiops-cap">处置前后对比</span>
              <dl className="dt-aiops-delta">
                <div className="dt-aiops-delta-row">
                  <dt>未闭环告警</dt>
                  <dd>
                    {effect.alarmsFrom}
                    {" → "}
                    <b>{effect.alarmsTo}</b>
                    {" 条"}
                  </dd>
                </div>
                <div className="dt-aiops-delta-row">
                  <dt>楼内温度</dt>
                  <dd>
                    {effect.tempFrom.toFixed(1)}
                    {" → "}
                    <b>{effect.tempTo.toFixed(1)}</b>
                    {" °C"}
                  </dd>
                </div>
                <div className="dt-aiops-delta-row">
                  <dt>CO₂ 浓度</dt>
                  <dd>
                    {effect.co2From}
                    {" → "}
                    <b>{effect.co2To}</b>
                    {" ppm"}
                  </dd>
                </div>
                <div className="dt-aiops-delta-row">
                  <dt>实时功率</dt>
                  <dd>
                    {effect.powerFrom}
                    {" → "}
                    <b>{effect.powerTo}</b>
                    {" kW"}
                  </dd>
                </div>
              </dl>
              {session.notes.length > 0 && (
                <p className="dt-aiops-note">{session.notes[session.notes.length - 1]}</p>
              )}
            </div>
          )}
          {!isExecuting && !isDone && (
            <button
              type="button"
              className="dt-aiops-run"
              onClick={() => void executePlan(buildingId, hour, 1)}
            >
              <Icon name="flash_file_24" className="dt-inline-icon" />
              一键执行处置（{activePlan.name}
              {" · 预计 "}
              {activePlan.etaMin}
              {" 分钟）"}
            </button>
          )}
          <span className="dt-aiops-plan-line">
            收敛目标：告警 0 条 · 温度 ≤{COMFORT_LIMITS.temp}°C · CO₂ ≤{COMFORT_LIMITS.co2}ppm
          </span>
          <button
            type="button"
            className="dt-aiops-toggle"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? "收起完整诊断" : "展开完整诊断（信号 / 根因 / 全部候选 / 推理链）"}
          </button>
        </>
      ) : null}
    </section>
  );
}
