import { ENTRANCES, ROAD_LABELS } from "./parkLayout";
import { SURROUNDING_ROADS, WATER_LABEL } from "./surroundings";

export const PARK_ANNOTATIONS = [
  ...ROAD_LABELS.map((label) => ({
    id: `road-${label.id}`,
    text: label.text,
    kind: "road",
    x: label.at[0],
    z: label.at[1],
    y: 2.5,
    dirTo: [label.at[0] + label.dir[0] * 24, label.at[1] + label.dir[1] * 24],
  })),
  ...ENTRANCES.filter((poi) => poi.kind !== "building").map((poi) => ({
    id: poi.id,
    text: poi.name,
    kind: poi.kind,
    x: poi.center[0],
    z: poi.center[1],
    y: poi.kind === "gate" ? 10 : 5,
  })),
];

export const SURROUNDING_ANNOTATIONS = [
  {
    id: "water-qianwan",
    text: WATER_LABEL.text,
    kind: "water",
    x: WATER_LABEL.at[0],
    z: WATER_LABEL.at[1],
    y: 1.2,
  },
  ...SURROUNDING_ROADS.flatMap((road) => {
    if (!road.name || !road.label) {
      return [];
    }
    const { at, dir } = road.label;
    return [
      {
        id: `surrounding-road-${road.id}`,
        text: road.name,
        kind: "road",
        x: at[0],
        z: at[1],
        y: 2.5,
        dirTo: [at[0] + dir[0] * 24, at[1] + dir[1] * 24],
      },
    ];
  }),
];
