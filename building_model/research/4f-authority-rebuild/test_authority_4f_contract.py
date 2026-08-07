from __future__ import annotations

import hashlib
import json
import math
import unittest
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parent
SCENE_PATH = ROOT / "output" / "authority_4f_scene.json"


def point_in_polygon(x: float, y: float, polygon: list[tuple[float, float]]) -> bool:
    inside = False
    previous = len(polygon) - 1
    for current, (x1, y1) in enumerate(polygon):
        x0, y0 = polygon[previous]
        intersects = ((y1 > y) != (y0 > y)) and (
            x < (x0 - x1) * (y - y1) / ((y0 - y1) or 1e-12) + x1
        )
        if intersects:
            inside = not inside
        previous = current
    return inside


def parallel_duplicate_pairs(walls: list[dict[str, object]]) -> int:
    axis_walls = []
    for wall in walls:
        if wall.get("outer"):
            continue
        x1, y1 = float(wall["x1_mm"]), float(wall["y1_mm"])
        x2, y2 = float(wall["x2_mm"]), float(wall["y2_mm"])
        if abs(y2 - y1) <= 4.0:
            axis_walls.append(("H", (y1 + y2) / 2.0, min(x1, x2), max(x1, x2)))
        elif abs(x2 - x1) <= 4.0:
            axis_walls.append(("V", (x1 + x2) / 2.0, min(y1, y2), max(y1, y2)))
    duplicates = 0
    for index, first in enumerate(axis_walls):
        for second in axis_walls[index + 1 :]:
            if first[0] != second[0]:
                continue
            separation = abs(first[1] - second[1])
            if not 70.0 <= separation <= 400.0:
                continue
            overlap = max(0.0, min(first[3], second[3]) - max(first[2], second[2]))
            minimum = min(first[3] - first[2], second[3] - second[2])
            if minimum > 0.0 and overlap / minimum >= 0.72:
                duplicates += 1
    return duplicates


def wall_length_mm(wall: dict[str, object]) -> float:
    return math.hypot(
        float(wall["x2_mm"]) - float(wall["x1_mm"]),
        float(wall["y2_mm"]) - float(wall["y1_mm"]),
    )


class Authority4FContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.scene = json.loads(SCENE_PATH.read_text(encoding="utf-8"))

    def test_only_original_authority_dwgs_are_declared(self) -> None:
        self.assertEqual(self.scene["schema"], "authority-4f-scene/v3")
        sources = self.scene["authority_sources"]
        self.assertEqual(set(sources), {"architecture", "security"})
        self.assertTrue(sources["architecture"]["path"].endswith("K-T1楼 四层平面图.dwg"))
        self.assertTrue(sources["security"]["path"].endswith("2-secu-安防平面-T1.dwg"))
        for source in sources.values():
            if source["sha256_status"] == "verified":
                self.assertRegex(source["sha256"], r"^[0-9a-f]{64}$")
                try:
                    current_bytes = Path(source["path"]).read_bytes()
                except OSError:
                    current_bytes = None
                if current_bytes is not None:
                    self.assertEqual(
                        hashlib.sha256(current_bytes).hexdigest(),
                        source["sha256"],
                    )
            else:
                self.assertEqual(source["sha256_status"], "deferred_exclusive_lock")
                self.assertIsNone(source["sha256"])
        self.assertEqual(sources["security"]["sha256_status"], "verified")
        self.assertFalse(self.scene["prohibited_inputs"]["used"])

    def test_fresh_extract_hashes_and_complete_markers_match(self) -> None:
        extracts = self.scene["fresh_extracts"]
        self.assertEqual(
            set(extracts),
            {
                "architecture_metadata",
                "security_metadata",
                "architecture_wall_geometry",
            },
        )
        for extract in extracts.values():
            raw_bytes = Path(extract["path"]).read_bytes()
            self.assertEqual(
                hashlib.sha256(raw_bytes).hexdigest(),
                extract["sha256"],
            )
            self.assertTrue(
                raw_bytes.rstrip().endswith(extract["complete_marker"].encode("ascii")),
            )

    def test_h_envelope_is_simple_and_orthogonal(self) -> None:
        points = self.scene["footprint"]["points"]
        self.assertEqual(len(points), 12)
        for index, point in enumerate(points):
            following = points[(index + 1) % len(points)]
            dx = following["x_mm"] - point["x_mm"]
            dy = following["y_mm"] - point["y_mm"]
            self.assertTrue(abs(dx) < 1e-9 or abs(dy) < 1e-9)
            self.assertGreater(math.hypot(dx, dy), 10_000)

    def test_full_wall_dimensions(self) -> None:
        dimensions = self.scene["dimensions"]
        self.assertEqual(dimensions["wall_height_m"], 2.8)
        self.assertEqual(dimensions["wall_thickness_m"], 0.20)
        self.assertEqual(
            sum(bool(wall.get("outer", False)) for wall in self.scene["walls"]),
            12,
        )
        self.assertGreater(
            sum(not bool(wall.get("outer", False)) for wall in self.scene["walls"]),
            0,
        )

    def test_wall_axes_are_stable_unique_and_cross_layer_deduplicated(self) -> None:
        walls = self.scene["walls"]
        self.assertEqual(len({wall["id"] for wall in walls}), len(walls))
        self.assertTrue(
            all(wall["runtime_geometry"] == "single_vertical_plane" for wall in walls)
        )
        self.assertEqual(parallel_duplicate_pairs(walls), 0)
        simplification = self.scene["metrics"]["wall_simplification"]
        self.assertGreater(
            simplification["parallel_duplicate_pairs_before_global"], 0
        )
        self.assertEqual(
            simplification["parallel_duplicate_pairs_after_global"], 0
        )
        topology = simplification["topology"]
        self.assertGreater(topology["closed_polyline_end_caps_removed"], 0)
        self.assertEqual(topology["short_dangling_spurs_after"], 0)
        self.assertFalse(
            any(
                not bool(wall.get("outer", False))
                and 260.0 <= wall_length_mm(wall) <= 450.0
                and wall.get("topology_role") == "wall_face_end_cap"
                for wall in walls
            )
        )

    def test_verified_doors_are_traceable_closed_and_bound_to_real_wall_axes(self) -> None:
        doors = self.scene["doors"]
        walls_by_id = {wall["id"]: wall for wall in self.scene["walls"]}
        self.assertGreater(len(doors), 0)
        self.assertEqual(len({door["id"] for door in doors}), len(doors))
        self.assertTrue(all(door["wall_id"] in walls_by_id for door in doors))
        self.assertTrue(all(0.65 <= door["width_m"] <= 1.8 for door in doors))
        self.assertTrue(all(door["height_m"] == 2.1 for door in doors))
        self.assertTrue(all(door["source_handles"] for door in doors))
        self.assertTrue(
            all(
                door["display_status"] == "cad_verified"
                and door["review_required"] is False
                and door["state"] == "closed"
                and door["orientation_match"] is True
                and door["host_wall_anchor_distance_mm"] <= 250.0
                and door["wall_cut"] is True
                for door in doors
            )
        )
        for door in doors:
            wall = walls_by_id[door["wall_id"]]
            horizontal = abs(wall["y2_mm"] - wall["y1_mm"]) <= 4.0
            if horizontal:
                self.assertLessEqual(abs(door["y1_mm"] - wall["y1_mm"]), 4.0)
                self.assertLessEqual(abs(door["y2_mm"] - wall["y1_mm"]), 4.0)
                self.assertGreaterEqual(
                    min(door["x1_mm"], door["x2_mm"]),
                    min(wall["x1_mm"], wall["x2_mm"]) - 1e-6,
                )
                self.assertLessEqual(
                    max(door["x1_mm"], door["x2_mm"]),
                    max(wall["x1_mm"], wall["x2_mm"]) + 1e-6,
                )
            else:
                self.assertLessEqual(abs(door["x1_mm"] - wall["x1_mm"]), 4.0)
                self.assertLessEqual(abs(door["x2_mm"] - wall["x1_mm"]), 4.0)
                self.assertGreaterEqual(
                    min(door["y1_mm"], door["y2_mm"]),
                    min(wall["y1_mm"], wall["y2_mm"]) - 1e-6,
                )
                self.assertLessEqual(
                    max(door["y1_mm"], door["y2_mm"]),
                    max(wall["y1_mm"], wall["y2_mm"]) + 1e-6,
                )
        extraction = self.scene["metrics"]["door_extraction"]
        self.assertEqual(extraction["verified_doors"], len(doors))
        self.assertFalse(extraction["manual_coordinate_calibration"])

    def test_review_door_candidates_are_red_markers_and_never_cut_walls(self) -> None:
        review = self.scene["door_review_candidates"]
        self.assertGreater(len(review), 0)
        self.assertTrue(
            all(
                candidate["display_status"] == "review_required"
                and candidate["wall_cut"] is False
                and "wall_id" not in candidate
                and candidate["source_handles"]
                for candidate in review
            )
        )

    def test_door_provenance_is_explicit_and_not_overstated(self) -> None:
        html_source = (ROOT / "viewer" / "index.html").read_text(encoding="utf-8")
        self.assertIn("CAD 已验门", html_source)
        for door in self.scene["doors"]:
            cad_source = door["cad_source"]
            self.assertTrue(cad_source["handles"])
            self.assertTrue(cad_source["block_names"])
            self.assertEqual(
                len(cad_source["raw_entities"]),
                int(door["source_candidate_count"]),
            )
            for entity in cad_source["raw_entities"]:
                self.assertRegex(entity["handle"], r"^[0-9A-F]+$")
                self.assertEqual(len(entity["bbox_mm"]), 4)
                self.assertEqual(len(entity["insert_mm"]), 2)
            self.assertIn(
                door["position_method"],
                {
                    "cad_nested_door_geometry_bound_to_wall_axis",
                    "cad_visible_block_rotation_bound_to_wall_axis",
                },
            )
            self.assertEqual(
                door["height_source"],
                "display_standard_2.10m_not_present_in_2d_cad",
            )
            self.assertEqual(door["display_status"], "cad_verified")

    def test_camera_identity_and_position_contract(self) -> None:
        cameras = self.scene["cameras"]
        self.assertEqual(len(cameras), 73)
        self.assertEqual(len({camera["id"] for camera in cameras}), 73)
        self.assertTrue(all(camera["id"].startswith("4F-") for camera in cameras))
        self.assertTrue(all(camera["gb"] == "" for camera in cameras))
        self.assertTrue(all(camera["state"] == "unknown" for camera in cameras))
        self.assertTrue(all(camera["draft"] is True for camera in cameras))
        polygon = [
            (point["x_mm"], point["y_mm"])
            for point in self.scene["footprint"]["points"]
        ]
        self.assertTrue(
            all(point_in_polygon(camera["x_mm"], camera["y_mm"], polygon) for camera in cameras)
        )

    def test_alignment_and_matching_are_bounded(self) -> None:
        self.assertLess(self.scene["alignment"]["max_anchor_residual_mm"], 0.001)
        matching = self.scene["metrics"]["camera_matching"]
        self.assertEqual(matching["method"], "hungarian_global_minimum_bijection")
        self.assertLess(matching["max_label_offset_mm"], 2_500)

    def test_excluded_annotations_did_not_leak_into_labels(self) -> None:
        forbidden = ("井", "交换机房", "茶水柜", "装饰画", "橱窗", "自助售卖")
        labels = self.scene["labels"]
        self.assertEqual(len(labels), 50)
        self.assertEqual(
            len({label["source_handle"] for label in labels}),
            len(labels),
        )
        self.assertEqual(
            Counter(label["source_layer"] for label in labels),
            Counter({"W-TEXT 房间名": 45, "W-区域文字": 5}),
        )
        self.assertFalse(
            any(
                term in label["text"]
                for term in forbidden
                for label in labels
            )
        )

    def test_viewer_uses_single_planes_and_non_destructive_review_overrides(self) -> None:
        app_source = (ROOT / "viewer" / "app.js").read_text(encoding="utf-8")
        html_source = (ROOT / "viewer" / "index.html").read_text(encoding="utf-8")
        self.assertIn('new THREE.PlaneGeometry(1, 1)', app_source)
        self.assertNotIn("new THREE.BoxGeometry(1, 1, 1)", app_source)
        self.assertNotIn("new THREE.InstancedMesh", app_source)
        self.assertIn("WALL_REVIEW_HIT_WIDTH_M = 0.72", app_source)
        self.assertIn("reviewHitTarget = true", app_source)
        self.assertIn("new THREE.CircleGeometry(0.62, 18)", app_source)
        self.assertIn('name = `${cameraData.id}-click-hit`', app_source)
        self.assertIn("authority-4f-wall-overrides/v1", app_source)
        self.assertIn("localStorage.setItem", app_source)
        self.assertIn("undoWallAction", app_source)
        self.assertIn("restoreAllWalls", app_source)
        self.assertIn('id="wall-edit-toggle"', html_source)
        self.assertIn('data-toggle="doors"', html_source)
        self.assertIn("createDoorReviewCandidates", app_source)
        self.assertIn("door-review-candidates-no-wall-cut", app_source)
        self.assertIn('door.state === "closed"', app_source)

    def test_viewer_has_direct_wall_delete_and_explicit_pan_modes(self) -> None:
        app_source = (ROOT / "viewer" / "app.js").read_text(encoding="utf-8")
        html_source = (ROOT / "viewer" / "index.html").read_text(encoding="utf-8")
        self.assertIn('id="quick-delete-walls"', html_source)
        self.assertIn('id="pan-mode-toggle"', html_source)
        self.assertIn("quickDeleteWalls", app_source)
        self.assertIn("THREE.MOUSE.PAN", app_source)
        self.assertIn("THREE.TOUCH.PAN", app_source)
        self.assertIn("if (next && wallEditMode) setWallEditMode(false)", app_source)
        self.assertIn("if (active && panMode) setPanMode(false)", app_source)
        self.assertIn("if (panMode) return", app_source)
        self.assertIn("if (quickDeleteWalls) excludeSelectedWall()", app_source)
        self.assertIn("if (event.key === \"Escape\")", app_source)


if __name__ == "__main__":
    unittest.main(verbosity=2)
