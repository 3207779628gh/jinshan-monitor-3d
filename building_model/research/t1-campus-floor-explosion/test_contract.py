from pathlib import Path
import re


ROOT = Path(__file__).resolve().parent
APP = (ROOT / "app.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
DOC = (ROOT / "direction-approved.md").read_text(encoding="utf-8")


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


for floor_id in ("F1", "F4", "F5"):
    require(
        re.search(
            rf'id:\s*"{floor_id}"[\s\S]*?availability:\s*"ready"[\s\S]*?target:',
            APP,
        )
        is not None,
        f"{floor_id} 必须是可进入且有真实目标的楼层",
    )

for floor_id in ("F2_PENDING", "F3_PENDING"):
    require(
        re.search(
            rf'id:\s*"{floor_id}"[\s\S]*?availability:\s*"pending"[\s\S]*?statusText:\s*"敬请期待"',
            APP,
        )
        is not None,
        f"{floor_id} 必须是敬请期待占位",
    )

require(APP.count('availability: "ready"') == 3, "只能有 1F、4F、5F 三个可用楼层")
require(APP.count('availability: "pending"') == 2, "必须有 2F、3F 两个待建设楼层")
require("compact: { gap: 18, duration: 280" in APP, "缺少紧凑动效合同")
require("showcase: { gap: 34, duration: 500" in APP, "缺少展演动效合同")
require("is-hidden" in APP and "enteringFloorId" in APP, "缺少进入前隐去其他楼层的状态")
require('id="back-building"' in HTML, "缺少返回1号楼楼层总览按钮")
require('id="back-campus"' in HTML, "缺少返回园区按钮")
require("理解一致，可以执行" in DOC, "缺少用户批准记录")
require("BUILDINGS.filter((building) => building.id !== \"B1\")" in APP, "其他楼栋应保留独立渲染")

require(
    (ROOT.parent / "t1-multifloor-authority-rebuild" / "viewer" / "index.html").is_file(),
    "缺少 1F/5F 权威 3D 查看器",
)
require(
    (ROOT.parent / "t1-multifloor-authority-rebuild" / "output" / "T1_1F_scene.json").is_file(),
    "缺少 1F 权威场景",
)
require(
    (ROOT.parent / "t1-multifloor-authority-rebuild" / "output" / "T1_5F_scene.json").is_file(),
    "缺少 5F 权威场景",
)
require(
    (ROOT.parent / "4f-authority-rebuild" / "viewer" / "index.html").is_file(),
    "缺少 4F 权威 3D 查看器",
)

print("PASS: 1号楼五层炸开交互合同全部满足")
