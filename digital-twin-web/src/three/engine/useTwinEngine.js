import * as React from "react";
import { BUILDINGS } from "../../data/buildings";
import { VIEW_PRESETS } from "../../data/viewPresets";
import { buildingStatesWithOverrides } from "../../sim/simulation";
import { useAiOpsStore } from "../../store/aiopsStore";
import { useArtworkStore } from "../../store/useArtworkStore";
import { useTwinStore } from "../../store/useTwinStore";
import { TwinEngine } from "./TwinEngine";

const EMPTY_RENDER_STATS = {
  fps: 0,
  quality: "high",
  drawCalls: 0,
  triangles: 0,
};

/** Building id -> status map for a given hour (with AI-ops overrides). */
function getBuildingStatusMap(hour) {
  const statuses = {};
  for (const building of buildingStatesWithOverrides(hour, useAiOpsStore.getState().overrides)) {
    statuses[building.id] = building.status;
  }
  return statuses;
}

/** Ids of buildings in alarm state at a given hour. */
function getAlarmBuildingIds(hour) {
  return Object.entries(getBuildingStatusMap(hour))
    .filter(([, status]) => status === "alarm")
    .map(([id]) => id);
}

/** Hook: create the engine in a container and sync it with the zustand stores. */
export function useTwinEngine(containerRef) {
  const engineRef = React.useRef(null);
  const [ready, setReady] = React.useState(false);
  const [stats, setStats] = React.useState(EMPTY_RENDER_STATS);
  const [hover, setHover] = React.useState(null);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const initial = useTwinStore.getState();
    let lastHoverId = null;
    const engine = new TwinEngine({
      container: container,
      onStats: (nextStats) => {
        setStats(nextStats);

        if (nextStats.quality !== useTwinStore.getState().quality) {
          useTwinStore.getState().setQuality(nextStats.quality);
        }
      },
      onPick: (hit) => {
        if (hit && hit.id === "artwork") {
          useArtworkStore.getState().expand();
          return;
        }

        if (hit && hit.kind === "building") {
          useTwinStore.getState().selectBuilding(hit.id);
        } else if (!hit) {
          useTwinStore.getState().selectBuilding(null);
        }

        useArtworkStore.getState().collapse();
      },
      onHover: (hit) => {
        const hoverId = hit?.id ?? null;
        useTwinStore.getState().setHovered(hoverId);

        if (hit && hoverId === lastHoverId) {
          setHover({
            id: hit.id,
            x: hit.screen.x,
            y: hit.screen.y,
          });
          return;
        }

        lastHoverId = hoverId;

        setHover(
          hit
            ? {
                id: hit.id,
                x: hit.screen.x,
                y: hit.screen.y,
              }
            : null,
        );
      },
    });
    engineRef.current = engine;
    engine.setQuality(initial.quality, false);
    engine.setHour(initial.hour);
    engine.setAutoRotate(initial.autoRotate || initial.cruise);
    engine.setCruiseSpeed(initial.cruiseSpeed);
    for (const layer of Object.keys(initial.layers)) {
      engine.setLayerVisible(layer, initial.layers[layer]);
    }
    engine.setAlarmBuildings(getAlarmBuildingIds(initial.hour));
    engine.setBuildingStatuses(getBuildingStatusMap(initial.hour));

    if (initial.selectedBuildingId) {
      engine.selectBuilding(initial.selectedBuildingId);
    }

    const section = initial.section;
    engine.setSection(section.enabled ? section.axis : null, section.position);
    engine.setExplode(section.explode);
    engine.setFocusFloor(section.focusFloor);
    engine.start();
    setReady(true);

    const unsubscribeTwin = useTwinStore.subscribe((state, prevState) => {
      if (state.hour !== prevState.hour) {
        engine.setHour(state.hour);
        engine.setAlarmBuildings(getAlarmBuildingIds(state.hour));
        engine.setBuildingStatuses(getBuildingStatusMap(state.hour));
      }

      if (state.quality !== prevState.quality) {
        engine.setQuality(state.quality);
      }

      if (state.autoRotate !== prevState.autoRotate || state.cruise !== prevState.cruise) {
        engine.setAutoRotate(state.autoRotate || state.cruise);
      }

      if (state.cruiseSpeed !== prevState.cruiseSpeed) {
        engine.setCruiseSpeed(state.cruiseSpeed);
      }

      if (state.selectedBuildingId !== prevState.selectedBuildingId) {
        engine.selectBuilding(state.selectedBuildingId);
      }

      if (state.layers !== prevState.layers) {
        for (const layer of Object.keys(state.layers)) {
          if (state.layers[layer] !== prevState.layers[layer]) {
            engine.setLayerVisible(layer, state.layers[layer]);
          }
        }
      }

      if (state.section !== prevState.section) {
        const nextSection = state.section;
        const prevSection = prevState.section;

        if (
          nextSection.enabled !== prevSection.enabled ||
          nextSection.axis !== prevSection.axis ||
          nextSection.position !== prevSection.position
        ) {
          engine.setSection(nextSection.enabled ? nextSection.axis : null, nextSection.position);
        }

        if (nextSection.explode !== prevSection.explode) {
          engine.setExplode(nextSection.explode);
        }

        if (nextSection.focusFloor !== prevSection.focusFloor) {
          engine.setFocusFloor(nextSection.focusFloor);
        }
      }
      if (state.viewNonce !== prevState.viewNonce) {
        const preset = VIEW_PRESETS.find((item) => item.id === state.viewPreset);

        if (preset) {
          engine.applyViewPreset(preset);
        }
      }
      if (state.focusNonce !== prevState.focusNonce && state.selectedBuildingId) {
        const building = BUILDINGS.find((item) => item.id === state.selectedBuildingId);

        if (building) {
          engine.flyToBuilding(building);
        }
      }
    });

    const unsubscribeAiOps = useAiOpsStore.subscribe((state, prevState) => {
      if (state.overrides !== prevState.overrides) {
        const hour = useTwinStore.getState().hour;
        engine.setAlarmBuildings(getAlarmBuildingIds(hour));
        engine.setBuildingStatuses(getBuildingStatusMap(hour));
      }

      if (state.pulse && state.pulse !== prevState.pulse) {
        engine.pulseBuilding(state.pulse.buildingId);
      }
    });

    return () => {
      unsubscribeTwin();
      unsubscribeAiOps();
      engine.dispose();
      engineRef.current = null;
      setReady(false);
    };
  }, [containerRef]);

  return {
    engine: engineRef,
    ready: ready,
    stats: stats,
    hover: hover,
  };
}
