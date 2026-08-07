from __future__ import annotations

import json
from pathlib import Path


ROOT = Path(__file__).resolve().parent
CALIBRATION_PATH = (
    ROOT.parents[1] / "standards" / "T1" / "4F" / "wall_layer_calibration.v2.json"
)


def main() -> None:
    failures: list[str] = []
    if not CALIBRATION_PATH.exists():
        raise SystemExit(f"FAIL: missing calibration file: {CALIBRATION_PATH}")

    data = json.loads(CALIBRATION_PATH.read_text(encoding="utf-8"))
    layers = {item["layer"]: item for item in data.get("layers", [])}

    if data.get("status") != "calibrated_pending_combined_view":
        failures.append("calibration must remain pending until the combined view passes")
    if data.get("authority", {}).get("discoveryPattern") != "*WALL*":
        failures.append("wall discovery must use the literal *WALL* wildcard")

    isolation = data.get("sourceIsolation", {})
    if isolation.get("basePointMm") != [0, 0, 0]:
        failures.append("WBLOCK base point must remain 0,0,0")
    if isolation.get("insertUnits") != "millimeters":
        failures.append("WBLOCK insert units must remain millimeters")
    if isolation.get("retainSourceObjects") is not True:
        failures.append("WBLOCK must retain source objects")

    curtain = layers.get("S-CURTAIN WALL 幕墙", {})
    if curtain.get("geometryRole") != "outer_envelope_source":
        failures.append("curtain wall layer must be the calibrated outer-envelope source")
    if curtain.get("detailPolicy") != "simplify_to_single_clean_h_envelope":
        failures.append("curtain wall must be simplified instead of extruded detail-by-detail")
    if curtain.get("activation") != "required_for_outer_envelope":
        failures.append("outer curtain-wall envelope cannot remain disabled")

    for layer_name in ("S-S.WALL 墙（原有）", "S-S.WALL 墙（新建）"):
        layer = layers.get(layer_name, {})
        if layer.get("geometryRole") != "interior_wall_face_source":
            failures.append(f"{layer_name} must be an internal wall-face source")
        if layer.get("activation") != "required_candidate":
            failures.append(f"{layer_name} must be included in the combined candidate view")

    legacy = layers.get("WALL", {})
    if legacy.get("activation") != "disabled_pending_gap_evidence":
        failures.append("generic WALL fragments must stay disabled without gap evidence")

    expected_set = {
        "S-CURTAIN WALL 幕墙",
        "S-S.WALL 墙（原有）",
        "S-S.WALL 墙（新建）",
    }
    if set(data.get("provisionalCandidateSet", [])) != expected_set:
        failures.append("provisional candidate set does not match the visual calibration")
    if "WALL" not in data.get("excludedFromProvisionalSet", []):
        failures.append("generic WALL must be excluded from the provisional set")

    pending = data.get("nextAcceptance", {})
    if pending.get("manifestSwitchAllowed") is not False:
        failures.append("manifest switch must remain blocked before combined and 3D acceptance")
    if pending.get("newSemanticMappingPending") is not True:
        failures.append("new semantic mapping must remain explicitly pending")

    if failures:
        print("FAIL: wall-layer calibration contract")
        for failure in failures:
            print(f"- {failure}")
        raise SystemExit(1)

    print("PASS: wall-layer calibration contract")
    print("- curtain wall is the calibrated H-shaped outer-envelope source")
    print("- original and new S-S.WALL layers form the internal-wall candidate set")
    print("- generic WALL remains disabled until a real gap proves it is needed")
    print("- manifest switch remains blocked pending combined-view and 3D acceptance")


if __name__ == "__main__":
    main()
