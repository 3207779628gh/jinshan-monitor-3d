import { toast } from "sonner";
import { create } from "zustand";
import {
  MANUAL_BASELINE_MIN,
  applyOverride,
  buildExecutionSteps,
  buildReviewSummary,
  describeAdaptiveCheck,
  diagnoseBuilding,
  predictPlanEffect,
} from "../sim/aiops";
import { avgBuildingPowerAt, buildingStatesAt, needsAttention } from "../sim/simulation";

let aiopsRunToken = 0;

const delay = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** AI-ops store: diagnosis sessions, overrides, records, batch run. */
export const useAiOpsStore = create((set, get) => {
  async function runAnalysis(buildingId, hour, speed, runToken) {
    const building = buildingStatesAt(hour).find((item) => item.id === buildingId);
    if (!building) {
      return;
    }
    const diag = diagnoseBuilding(building, avgBuildingPowerAt(hour));
    if (!diag) {
      set((state) => ({
        sessions: {
          ...state.sessions,
          [buildingId]: {
            buildingId: buildingId,
            phase: "none",
            reasoningShown: 0,
            steps: [],
            stepIndex: 0,
            activeIndex: -1,
            notes: [],
            startedAt: Date.now(),
          },
        },
      }));
      return;
    }
    set((state) => ({
      sessions: {
        ...state.sessions,
        [buildingId]: {
          buildingId: buildingId,
          phase: "analyzing",
          diag: diag,
          planId: diag.recommendedId,
          reasoningShown: 0,
          steps: [],
          stepIndex: 0,
          activeIndex: -1,
          notes: [],
          startedAt: Date.now(),
        },
      },
    }));
    for (let shown = 1; shown <= diag.reasoning.length; shown++) {
      await delay(240 * speed);

      if (runToken !== aiopsRunToken) {
        return;
      }

      set((state) => {
        const session = state.sessions[buildingId];
        return session
          ? {
              sessions: {
                ...state.sessions,
                [buildingId]: {
                  ...session,
                  reasoningShown: shown,
                },
              },
            }
          : state;
      });
    }
    await delay(180);

    if (runToken === aiopsRunToken) {
      set((state) => {
        const session = state.sessions[buildingId];
        return session
          ? {
              sessions: {
                ...state.sessions,
                [buildingId]: {
                  ...session,
                  phase: "ready",
                },
              },
            }
          : state;
      });
    }
  }
  async function runExecution(buildingId, hour, speed, runToken, unusedArg) {
    const session = get().sessions[buildingId];
    const diag = session?.diag;
    if (!diag) {
      return;
    }
    const building = buildingStatesAt(hour).find((item) => item.id === buildingId);
    if (!building) {
      return;
    }

    const plan =
      diag.candidates.find(
        (candidate) => candidate.id === (session.planId ?? diag.recommendedId),
      ) ??
      diag.candidates.find((candidate) => candidate.recommended) ??
      diag.candidates[0];

    const steps = buildExecutionSteps(plan);
    const effect = predictPlanEffect(building, plan);
    set((state) => ({
      sessions: {
        ...state.sessions,
        [buildingId]: {
          ...state.sessions[buildingId],
          phase: "executing",
          planId: plan.id,
          steps: steps,
          stepIndex: 0,
          activeIndex: 0,
          notes: [],
          startedAt: Date.now(),
        },
      },
    }));
    for (let stepIdx = 0; stepIdx < steps.length; stepIdx++) {
      await delay(Math.max(560, Math.round(steps[stepIdx].ms * speed)));

      if (runToken !== aiopsRunToken) {
        return;
      }

      const note =
        steps[stepIdx].kind === "verify" && steps[stepIdx].id === "adaptive"
          ? describeAdaptiveCheck(plan, effect)
          : undefined;
      set((state) => {
        const session = state.sessions[buildingId];
        return session
          ? {
              sessions: {
                ...state.sessions,
                [buildingId]: {
                  ...session,
                  stepIndex: stepIdx + 1,
                  activeIndex: stepIdx + 1 < steps.length ? stepIdx + 1 : -1,
                  notes: note ? [...session.notes, note] : session.notes,
                },
              },
            }
          : state;
      });
    }
    await delay(520);

    if (runToken !== aiopsRunToken) {
      return;
    }

    const override = {
      buildingId: buildingId,
      status: effect.statusTo,
      alarms: effect.alarmsTo,
      powerKwDelta: effect.powerTo - building.powerKw,
      tempDelta: Math.round((effect.tempTo - building.temp) * 10) / 10,
      co2Delta: effect.co2To - building.co2,
      appliedAt: Date.now(),
    };

    const recordId = `rec-${buildingId}-${Date.now()}`;
    const durationMs = plan.etaMin * 60 * 1000; /* 1e3 */
    const savedMin = Math.max(0, MANUAL_BASELINE_MIN - plan.etaMin);

    const record = {
      id: recordId,
      ts: Date.now(),
      buildingId: buildingId,
      buildingName: building.name,
      mode: diag.mode,
      kind: diag.kind,
      kindLabel: diag.kindLabel,
      planName: plan.name,
      actionTitles: plan.actions.map((state) => state.title),
      before: {
        status: building.status,
        alarms: building.alarms,
        powerKw: building.powerKw,
        temp: building.temp,
        co2: building.co2,
      },
      after: {
        status: effect.statusTo,
        alarms: effect.alarmsTo,
        powerKw: effect.powerTo,
        temp: effect.tempTo,
        co2: effect.co2To,
      },
      durationMs: durationMs,
      adaptNotes: [
        ...(get().sessions[buildingId]?.notes ?? []),
        buildReviewSummary(effect, plan, savedMin),
      ],
      savedMin: savedMin,
      review: buildReviewSummary(effect, plan, savedMin),
      status: "success",
    };

    set((action) => ({
      overrides: {
        ...action.overrides,
        [buildingId]: override,
      },

      records: [record, ...action.records],

      pulse: {
        buildingId: buildingId,
        nonce: (action.pulse?.nonce ?? 0) + 1,
      },

      sessions: {
        ...action.sessions,
        [buildingId]: {
          ...action.sessions[buildingId],
          phase: "done",
          effect: effect,
          recordId: recordId,
        },
      },
    }));

    toast.success(`AI 处置完成 · ${building.name.split(" · ")[0]}`, {
      description: `告警 ${effect.alarmsFrom}→${
        effect.alarmsTo
      } 条 · 温度 ${effect.tempFrom.toFixed(1)}→${effect.tempTo.toFixed(
        1,
      )}°C · 省时约 ${savedMin} 分钟`,
    });
  }
  return {
    overrides: {},
    sessions: {},
    records: [],
    batch: {
      running: false,
      total: 0,
      done: 0,
      currentId: null,
    },
    resetNonce: 0,
    pulse: null,
    selectPlan: (buildingId, planId) =>
      set((state) => {
        const session = state.sessions[buildingId];
        return session
          ? {
              sessions: {
                ...state.sessions,
                [buildingId]: {
                  ...session,
                  planId: planId,
                },
              },
            }
          : state;
      }),
    analyze: async (buildingId, hour, speed = 1) => {
      await runAnalysis(buildingId, hour, speed, aiopsRunToken);
    },
    executePlan: async (buildingId, hour, speed = 1) => {
      await runExecution(buildingId, hour, speed, aiopsRunToken);
    },
    executeOne: async (buildingId, hour) => {
      const runToken = aiopsRunToken;
      await runAnalysis(buildingId, hour, 0.5, runToken);

      if (runToken === aiopsRunToken) {
        await runExecution(buildingId, hour, 0.45, runToken);
      }
    },
    executeAll: async (hour) => {
      const runToken = aiopsRunToken;

      const targets = buildingStatesAt(hour)
        .map((building) => applyOverride(building, get().overrides[building.id]))
        .filter(needsAttention);

      if (targets.length !== 0) {
        set({
          batch: {
            running: true,
            total: targets.length,
            done: 0,
            currentId: targets[0].id,
          },
        });
        for (let i = 0; i < targets.length; i++) {
          if (runToken !== aiopsRunToken) {
            return;
          }
          const buildingId = targets[i].id;

          set((state) => ({
            batch: {
              ...state.batch,
              currentId: buildingId,
            },
          }));

          await runAnalysis(buildingId, hour, 0.4, runToken);

          if (
            runToken !== aiopsRunToken ||
            (await runExecution(buildingId, hour, 0.4, runToken), runToken !== aiopsRunToken)
          ) {
            return;
          }

          set((state) => ({
            batch: {
              ...state.batch,
              done: i + 1,
            },
          }));
        }

        if (runToken === aiopsRunToken) {
          set((state) => ({
            batch: {
              ...state.batch,
              running: false,
              currentId: null,
            },
          }));

          toast.success(`批量处置完成 · 共 ${targets.length} 栋`, {
            description: "告警与预警楼栋已全部闭环，处置记录可在「园区总览」查看",
          });
        }
      }
    },
    reset: () => {
      aiopsRunToken += 1;

      set((state) => ({
        overrides: {},
        sessions: {},
        records: [],

        batch: {
          running: false,
          total: 0,
          done: 0,
          currentId: null,
        },

        resetNonce: state.resetNonce + 1,
        pulse: null,
      }));
    },
  };
});
