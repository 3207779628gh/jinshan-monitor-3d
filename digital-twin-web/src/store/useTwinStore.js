import { create } from "zustand";

const DEFAULT_LAYERS = {
  buildings: true,
  labels: true,
  gates: true,
  chargers: true,
  trafficFlow: true,
  cameras: true,
  alarms: true,
  lamps: true,
  surroundings: true,
};

/** Main twin UI store: time, panels, selection, camera, layers, section. */
export const useTwinStore = create((set) => ({
  hour: 9.5,
  playing: false,
  speed: 1,
  drawerOpen: true,
  activeTab: "traffic",
  panelSection: "overview",
  selectedBuildingId: null,
  hoveredId: null,
  quality: "high",
  autoRotate: false,
  cruise: false,
  cruiseSpeed: 0,
  viewPreset: "overview",
  viewNonce: 0,
  focusNonce: 0,

  layers: {
    ...DEFAULT_LAYERS,
  },

  section: {
    enabled: false,
    axis: "x",
    position: 0,
    explode: 0,
    focusFloor: null,
  },

  eventCursor: 0,
  scenarioStep: 0,

  setHour: (value) =>
    set({
      hour: Math.max(0, Math.min(24, value)),
    }),

  tickHour: (delta) =>
    set((state) => ({
      hour: (state.hour + delta + 24) % 24,
    })),

  setPlaying: (value) =>
    set({
      playing: value,
    }),

  setSpeed: (value) =>
    set({
      speed: value,
    }),

  toggleDrawer: () =>
    set((state) => ({
      drawerOpen: !state.drawerOpen,
    })),

  setDrawerOpen: (value) =>
    set({
      drawerOpen: value,
    }),

  setActiveTab: (tab) =>
    set({
      activeTab: tab,
    }),

  setPanelSection: (section) =>
    set((state) =>
      state.panelSection === section
        ? {
            drawerOpen: !state.drawerOpen,
          }
        : {
            panelSection: section,
            drawerOpen: true,
            activeTab:
              section === "traffic" || section === "energy" || section === "security"
                ? section
                : state.activeTab,
          },
    ),

  selectBuilding: (buildingId) =>
    set((state) => ({
      selectedBuildingId: buildingId,

      section: {
        ...state.section,
        focusFloor: null,
      },
    })),

  setHovered: (id) =>
    set({
      hoveredId: id,
    }),

  setQuality: (value) =>
    set({
      quality: value,
    }),

  setAutoRotate: (value) =>
    set({
      autoRotate: value,
    }),

  setCruise: (value) =>
    set({
      cruise: value,
    }),

  setCruiseSpeed: (value) =>
    set({
      cruiseSpeed: value,
    }),

  applyViewPreset: (preset) =>
    set((state) => ({
      viewPreset: preset,
      viewNonce: state.viewNonce + 1,
      cruise: false,
    })),

  focusBuilding: (buildingId) =>
    set((state) => ({
      selectedBuildingId: buildingId,
      focusNonce: state.focusNonce + 1,

      section: {
        ...state.section,
        focusFloor: null,
      },
    })),

  toggleLayer: (layerKey) =>
    set((state) => ({
      layers: {
        ...state.layers,
        [layerKey]: !state.layers[layerKey],
      },
    })),

  resetLayers: () =>
    set({
      layers: {
        ...DEFAULT_LAYERS,
      },
    }),

  setSection: (patch) =>
    set((state) => ({
      section: {
        ...state.section,
        ...patch,
      },
    })),

  setEventCursor: (value) =>
    set({
      eventCursor: value,
    }),

  setScenarioStep: (value) =>
    set({
      scenarioStep: value,
    }),
}));
