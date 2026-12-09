import * as React from "react";
import { buildingStatesWithOverrides, needsAttention } from "../sim/simulation";
import { useAiOpsStore } from "./aiopsStore";

/** Building runtime states at `hour`, with AI-ops overrides applied. */
export function useBuildingStates(hour) {
  const overrides = useAiOpsStore((state) => state.overrides);
  return React.useMemo(() => buildingStatesWithOverrides(hour, overrides), [hour, overrides]);
}

/** Buildings that still need AI handling at `hour`. */
export function useActionableBuildings(hour) {
  return useBuildingStates(hour).filter(needsAttention);
}

export function useAiOpsRecords() {
  return useAiOpsStore((state) => state.records);
}

export function useAiOpsBatch() {
  return useAiOpsStore((state) => state.batch);
}

export function useAiOpsSession(buildingId) {
  return useAiOpsStore((state) => (buildingId ? state.sessions[buildingId] : undefined));
}

/** Whether a building still has unresolved issues at `hour`. */
export function useBuildingNeedsAction(buildingId, hour) {
  const buildingStates = useBuildingStates(hour);
  return buildingId
    ? buildingStates.some(
        (buildingState) => buildingState.id === buildingId && needsAttention(buildingState),
      )
    : false;
}
