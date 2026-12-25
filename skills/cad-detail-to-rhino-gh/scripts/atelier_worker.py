#!/usr/bin/env python3
"""Thin Team Worker around the original CAD-detail-to-Rhino/GH skill.

The first production adapter intentionally supports the repository's verified
parametric manhole template. Uploaded drawings are rasterized for reference;
they are not represented as automatically understood geometry.
"""

import argparse
import json
import math
import re
import shutil
import subprocess
import sys
from pathlib import Path

import fitz
import numpy as np
from PIL import Image

SCRIPT_DIR = Path(__file__).resolve().parent
SKILL_ROOT = SCRIPT_DIR.parent
sys.path.insert(0, str(SCRIPT_DIR))
sys.path.insert(0, str(SCRIPT_DIR / "compile_check"))

from check_intersections import check as check_intersections
from ghx_gen import build as build_ghx, check_body, check_spec
from pdf_to_png import enhance
from rhino3dm_helpers import add_to_layer, box, new_file, r3, write_dual
from wrap_build import wrap

LAYERS = [
    ("frame", "01 Stainless frame", (207, 216, 226)),
    ("tray", "02 Stainless tray", (151, 205, 229)),
    ("plate", "03 Galvanized plate", (174, 181, 191)),
    ("mesh", "04 Steel mesh", (255, 196, 87)),
    ("mortar", "05 Mortar", (147, 143, 135)),
    ("paving", "06 Paving", (255, 145, 77)),
    ("ribs", "07 Stiffeners", (255, 109, 51)),
    ("pads", "08 Rubber pads", (74, 79, 88)),
    ("holes", "09 Opening recess", (255, 218, 140)),
    ("ring", "10 Concrete ring", (105, 123, 139)),
]
COLLISION_LABELS = {
    "frame": "外框", "tray": "托盘", "plate": "底板", "mesh": "钢网",
    "mortar": "砂浆", "paving": "铺装", "ribs": "加强肋", "pads": "橡胶垫块",
    "holes": "开启孔", "ring": "井圈",
}
WHITELIST = [("钢网", "砂浆"), ("加强肋", "加强肋"), ("开启孔", "铺装")]


def read_json(path):
    with Path(path).open("r", encoding="utf-8") as handle:
        return json.load(handle)


def write_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2)


def safe_name(value):
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(value)).strip().lstrip(".")
    return cleaned[:80] or "隐形铺装井盖"


def fresh_dir(path):
    path = Path(path)
    if path.exists():
        shutil.rmtree(path)
    path.mkdir(parents=True, exist_ok=True)
    return path


def load_job(path):
    job = read_json(path)
    work_dir = Path(job["workDir"]).resolve()
    if not work_dir.is_dir():
        raise ValueError("任务工作目录不存在。")
    return job, work_dir


def spec_values(spec):
    sliders = spec.get("sliders")
    if not isinstance(sliders, list) or not sliders:
        raise ValueError("参数规格缺少滑块。")
    values = {}
    for slider in sliders:
        var = slider.get("var")
        value = slider.get("value")
        minimum = slider.get("min")
        maximum = slider.get("max")
        if not isinstance(var, str) or not isinstance(value, (int, float)) or isinstance(value, bool):
            raise ValueError("滑块参数格式无效。")
        if not math.isfinite(value) or value < minimum or value > maximum:
            raise ValueError("参数 %s 超出允许范围。" % slider.get("nick", var))
        if slider.get("digits", 0) == 0 and not float(value).is_integer():
            raise ValueError("参数 %s 必须是整数。" % slider.get("nick", var))
        values[var] = float(value)
    return values


def derive_geometry(spec):
    """Python equivalent of assets/manhole_body.cs; all dimensions are millimetres."""
    p = spec_values(spec)
    opening = p["opening"]
    td = p["trayDepth"]
    gap = p["gap"]
    lip = p["lip"]
    ft = p["frameT"]
    wt = p["wallT"]
    plt = p["plateT"]
    rn = int(round(p["ribCount"]))
    rt = p["ribT"]
    rh = p["ribH"]
    ring_t = p["ringT"]
    ring_d = p["ringD"]
    pt = p["pavingT"]
    if rn < 1:
        raise ValueError("肋网格数量必须大于零。")

    oh = opening / 2.0
    x_web_out = oh + 20
    x_band_in = x_web_out - ft
    x_ledge_in = x_band_in - 16
    x_rim_out = x_band_in - gap
    x_wall_out = x_rim_out - 26
    x_pav_in = x_wall_out - wt
    x_lip_out = x_band_in + lip
    x_frame_out = x_web_out + ring_t
    x_surr_out = x_lip_out + 600
    if min(x_ledge_in, x_wall_out, x_pav_in) <= 35:
        raise ValueError("当前尺寸组合导致托盘或开启孔空间无效，请调整参数。")

    z_lip_b = -ft
    z_ledge_b = -ft - 8
    z_web_b = -(pt + 25)
    z_flg_b = z_web_b - ft
    z_ring_b = z_flg_b - ring_d
    z_pad_t = z_ledge_b
    z_pad_b = z_pad_t - 8
    z_rim_t = z_pad_b
    z_rim_b = z_rim_t - 10
    z_plate_t = -(td - plt)
    z_plate_b = -td
    z_rib_b = z_plate_b - rh
    z_mesh = (z_plate_t - pt) / 2.0
    if z_plate_t >= -pt or z_mesh - 1 <= z_plate_t or z_mesh + 1 >= -pt:
        raise ValueError("托盘深度不足以容纳铺装、砂浆、钢网与底板。")

    groups = {key: [] for key, _, _ in LAYERS}

    def add(group, x0, y0, z0, x1, y1, z1):
        bounds = (x0, y0, z0, x1, y1, z1)
        if not all(math.isfinite(v) for v in bounds) or not (x0 < x1 and y0 < y1 and z0 < z1):
            raise ValueError("构件 %s 出现无效几何坐标。" % group)
        groups[group].append(bounds)

    def square_ring(group, inner, outer, z0, z1):
        add(group, -outer, inner, z0, outer, outer, z1)
        add(group, -outer, -outer, z0, outer, -inner, z1)
        add(group, inner, -inner, z0, outer, inner, z1)
        add(group, -outer, -inner, z0, -inner, inner, z1)

    # Z-shaped stainless frame: four strips for each of its four sections.
    square_ring("frame", x_band_in, x_lip_out, z_lip_b, 0)
    square_ring("frame", x_ledge_in, x_band_in, z_ledge_b, -ft)
    square_ring("frame", x_band_in, x_web_out, z_web_b, -ft)
    square_ring("frame", x_web_out, x_frame_out, z_flg_b, z_web_b)
    square_ring("tray", x_wall_out, x_rim_out, z_rim_b, z_rim_t)
    square_ring("tray", x_pav_in, x_wall_out, z_plate_t, -4)
    add("plate", -x_wall_out, -x_wall_out, z_plate_b, x_wall_out, x_wall_out, z_plate_t)
    add("mesh", -x_pav_in, -x_pav_in, z_mesh - 1, x_pav_in, x_pav_in, z_mesh + 1)
    add("mortar", -x_pav_in, -x_pav_in, z_plate_t, x_pav_in, x_pav_in, -pt)
    add("paving", -x_pav_in, -x_pav_in, -pt, x_pav_in, x_pav_in, 0)

    for index in range(rn):
        position = -x_wall_out + (index + 0.5) * (2 * x_wall_out / rn)
        add("ribs", -x_wall_out, position - rt / 2, z_rib_b, x_wall_out, position + rt / 2, z_plate_b)
        add("ribs", position - rt / 2, -x_wall_out, z_rib_b, position + rt / 2, x_wall_out, z_plate_b)

    pa = x_wall_out * 0.54
    pb = x_rim_out - 6
    for px, py in [(-pa, pb), (pa, pb), (-pa, -pb), (pa, -pb), (pb, 0), (-pb, 0)]:
        add("pads", px - 12, py - 12, z_pad_b, px + 12, py + 12, z_pad_t)
    hc = x_pav_in - 35
    for px, py in [(hc, hc), (hc, -hc), (-hc, hc), (-hc, -hc)]:
        add("holes", px - 25, py - 7, -6, px + 25, py + 7, -1)

    square_ring("ring", x_web_out, x_frame_out, z_ring_b, z_flg_b)
    square_ring("paving", x_lip_out, x_surr_out, -pt, 0)
    square_ring("mortar", x_lip_out, x_surr_out, z_web_b, -pt)
    return groups


def collision_boxes(groups):
    boxes = []
    for group, items in groups.items():
        label = COLLISION_LABELS[group]
        for index, bounds in enumerate(items, 1):
            boxes.append(("%s_%02d" % (label, index), bounds))
    return boxes


def render_axonometric(groups, output_path, opening):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from mpl_toolkits.mplot3d.art3d import Poly3DCollection

    figure = plt.figure(figsize=(12, 9), dpi=140, facecolor="#0b0d10")
    axis = figure.add_subplot(111, projection="3d", facecolor="#0b0d10")
    alphas = {"mortar": 0.12, "paving": 0.2, "ring": 0.32, "mesh": 0.5}
    all_points = []
    for key, label, color in LAYERS:
        rgb = tuple(channel / 255 for channel in color)
        for bounds in groups[key]:
            x0, y0, z0, x1, y1, z1 = bounds
            vertices = [
                (x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
                (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1),
            ]
            faces = [[vertices[i] for i in face] for face in [
                (0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4),
                (2, 3, 7, 6), (1, 2, 6, 5), (0, 3, 7, 4),
            ]]
            collection = Poly3DCollection(
                faces, facecolors=rgb + (alphas.get(key, 0.88),),
                edgecolors=tuple(min(1, channel + 0.12) for channel in rgb) + (0.5,), linewidths=0.25,
            )
            axis.add_collection3d(collection)
            all_points.extend(vertices)
    points = np.array(all_points)
    lower = points.min(axis=0)
    upper = points.max(axis=0)
    center = (lower + upper) / 2
    radius = max(upper - lower) * 0.54
    axis.set_xlim(center[0] - radius, center[0] + radius)
    axis.set_ylim(center[1] - radius, center[1] + radius)
    axis.set_zlim(center[2] - radius, center[2] + radius)
    axis.set_box_aspect((1, 1, 0.72))
    axis.view_init(elev=-27, azim=-48)
    axis.set_axis_off()
    figure.text(0.055, 0.93, "PARAMETRIC MANHOLE", color="#f2f2ef", fontsize=19, family="sans-serif")
    figure.text(0.057, 0.895, "OPENING %g MM  /  RHINO 7 + GRASSHOPPER" % opening, color="#ff914d", fontsize=10)
    figure.text(0.057, 0.065, "TRANSPARENT LAYERS REVEAL THE ASSEMBLY  /  UNITS: MM", color="#9aa3ad", fontsize=8)
    figure.subplots_adjust(left=0.01, right=0.99, top=0.91, bottom=0.08)
    figure.savefig(output_path, facecolor=figure.get_facecolor(), bbox_inches="tight", pad_inches=0.18)
    plt.close(figure)


def prepare(job):
    work_dir = Path(job["workDir"]).resolve()
    drawing = Path(job["drawingPath"]).resolve()
    if not drawing.is_file() or drawing.suffix.lower() != ".pdf":
        raise ValueError("当前真实适配链路要求上传 PDF 节点图。")
    reference = fresh_dir(work_dir / "reference")
    document = fitz.open(drawing)
    try:
        if not len(document):
            raise ValueError("PDF 没有可处理的页面。")
        if len(document) > 20:
            raise ValueError("节点参照 PDF 最多支持 20 页。")
        page_files = []
        for index, page in enumerate(document):
            pixmap = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
            raw_path = reference / ("page-%d-raw.png" % (index + 1))
            output_path = reference / ("page-%d.png" % (index + 1))
            pixmap.save(raw_path)
            enhance(str(raw_path), str(output_path))
            raw_path.unlink()
            page_files.append(output_path.name)
    finally:
        document.close()

    spec = read_json(SKILL_ROOT / "assets" / "ghx_spec_example.json")
    node_name = safe_name(job.get("nodeName", "隐形铺装井盖"))
    note = str(job.get("note", "")).strip()
    spec["doc_name"] = node_name + "_参数化.ghx"
    spec["description"] = "工作台真实适配：%s。尺寸由成员在参数确认阶段核对；上传 PDF 仅作图面参照，未声明自动读图。%s" % (node_name, (" 补充说明：" + note) if note else "")
    spec["script_body_file"] = "manhole_body.cs"
    shutil.copy2(SKILL_ROOT / "assets" / "manhole_body.cs", work_dir / "manhole_body.cs")
    write_json(work_dir / "parameter-spec.json", spec)
    result = {
        "referencePageCount": len(page_files),
        "referencePages": page_files,
        "spec": spec,
        "template": "manhole-cover-v1",
        "recognition": "reference-only",
    }
    write_json(work_dir / "prepare-result.json", result)
    print(json.dumps({"pages": len(page_files), "sliders": len(spec["sliders"])}, ensure_ascii=False))


def confirmed_spec(work_dir):
    spec = read_json(Path(work_dir) / "confirmed-spec.json")
    if spec.get("confirmed") is not True:
        raise ValueError("参数规格尚未确认。")
    spec = dict(spec)
    spec.pop("confirmed", None)
    spec["script_body_file"] = "manhole_body.cs"
    problems = check_spec(spec) + check_body((Path(work_dir) / "manhole_body.cs").read_text(encoding="utf-8"))
    if problems:
        raise ValueError("；".join(problems))
    write_json(Path(work_dir) / "model-spec.json", spec)
    return spec


def model(job):
    work_dir = Path(job["workDir"]).resolve()
    spec = confirmed_spec(work_dir)
    groups = derive_geometry(spec)
    collisions = check_intersections(collision_boxes(groups), WHITELIST)
    if collisions:
        raise ValueError("发现 %d 处非白名单构件相交：%s" % (len(collisions), collisions[:12]))
    file3dm, layer_indices = new_file([(label, color) for _, label, color in LAYERS])
    for key, _, _ in LAYERS:
        breps = [box(*bounds) for bounds in groups[key]]
        add_to_layer(file3dm, breps, layer_indices[dict((k, label) for k, label, _ in LAYERS)[key]], key)
    node_name = safe_name(job.get("nodeName", "隐形铺装井盖"))
    model_base = work_dir / (node_name + ".3dm")
    rhino8, rhino7 = write_dual(file3dm, str(model_base))
    reopened = r3.File3dm.Read(rhino7)
    if reopened is None:
        raise RuntimeError("Rhino 7 文件写出后无法由 rhino3dm 重新读取。")
    object_count = sum(1 for _ in reopened.Objects)
    expected_count = sum(len(items) for items in groups.values())
    if object_count != expected_count:
        raise RuntimeError("Rhino 文件对象数校验失败：%d / %d。" % (object_count, expected_count))
    preview = work_dir / (node_name + "_轴测.png")
    render_axonometric(groups, preview, spec_values(spec)["opening"])
    result = {
        "rhino7": str(rhino7), "rhino8WorkingCopy": str(rhino8), "preview": str(preview),
        "objectCount": object_count, "layerCount": len(LAYERS), "unexpectedCollisions": [],
        "collisionWhitelist": WHITELIST, "rhino3dmReadback": True,
    }
    write_json(work_dir / "model-result.json", result)
    write_json(work_dir / "collision-report.json", {"boxes": len(collision_boxes(groups)), "unexpected": collisions, "whitelist": WHITELIST})
    print(json.dumps({"objects": object_count, "layers": len(LAYERS), "unexpectedCollisions": 0}, ensure_ascii=False))


def validate(job):
    work_dir = Path(job["workDir"]).resolve()
    spec = read_json(work_dir / "model-spec.json")
    body = (work_dir / "manhole_body.cs").read_text(encoding="utf-8")
    node_name = safe_name(job.get("nodeName", "隐形铺装井盖"))
    ghx_path = work_dir / (node_name + "_参数化.ghx")
    object_count = build_ghx(spec, body, str(ghx_path), include_script=True)
    build_ghx(spec, body, str(work_dir / "internal-sliders-only.ghx"), include_script=False)
    validation = subprocess.run(
        [sys.executable, str(SCRIPT_DIR / "validate_ghx.py"), str(ghx_path)],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    if validation.returncode != 0:
        raise RuntimeError("GHX 五重结构校验失败：\n" + validation.stdout + validation.stderr)
    full_source = wrap(spec, body)
    (work_dir / "internal-full-source.cs").write_text(full_source, encoding="utf-8")
    dotnet = shutil.which("dotnet")
    compile_result = {"status": "skipped", "reason": "未安装 dotnet SDK；未执行模拟 GH 编译。", "executable": None}
    if dotnet:
        compilation = subprocess.run(
            [sys.executable, str(SCRIPT_DIR / "compile_check" / "wrap_build.py"), str(work_dir / "model-spec.json")],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
        if compilation.returncode != 0:
            raise RuntimeError("GH 模拟编译失败：\n" + compilation.stdout + compilation.stderr)
        compile_result = {"status": "passed", "reason": "dotnet 模拟 GH 包装编译通过。", "executable": dotnet}
    result = {
        "ghx": str(ghx_path), "ghxObjectCount": object_count,
        "structuralChecks": "5/5 passed", "structuralLog": validation.stdout,
        "compileCheck": compile_result, "rhinoGrasshopperOpenCheck": "not-run",
    }
    write_json(work_dir / "validation-result.json", result)
    print(json.dumps({"ghxObjects": object_count, "structuralChecks": "5/5", "compile": compile_result["status"]}, ensure_ascii=False))


def deliver(job):
    work_dir = Path(job["workDir"]).resolve()
    model_result = read_json(work_dir / "model-result.json")
    validation = read_json(work_dir / "validation-result.json")
    node_name = safe_name(job.get("nodeName", "隐形铺装井盖"))
    deliverables = fresh_dir(work_dir / "deliverables")
    sources = {
        "model": (Path(model_result["rhino7"]), node_name + "_Rhino7.3dm"),
        "parametric": (Path(validation["ghx"]), node_name + "_参数化.ghx"),
        "axonometric": (Path(model_result["preview"]), node_name + "_轴测.png"),
    }
    files = {}
    for key, (source, file_name) in sources.items():
        if not source.is_file() or source.stat().st_size <= 0:
            raise RuntimeError("真实成果缺失：%s" % source.name)
        target = deliverables / file_name
        shutil.copy2(source, target)
        files[key] = {"fileName": file_name, "size": target.stat().st_size}
    if len(list(deliverables.iterdir())) != 3:
        raise RuntimeError("交付目录必须恰好包含三项成果。")
    result = {
        "files": files, "objectCount": model_result["objectCount"], "layerCount": model_result["layerCount"],
        "unexpectedCollisions": 0, "structuralChecks": validation["structuralChecks"],
        "compileCheck": validation["compileCheck"], "rhinoGrasshopperOpenCheck": "not-run",
        "atlasStorage": "project-local", "ossUpload": "not-invoked",
    }
    write_json(work_dir / "deliver-result.json", result)
    print(json.dumps({"deliverables": 3, "ossUpload": False}, ensure_ascii=False))


def doctor():
    import matplotlib
    result = {
        "python": sys.version.split()[0], "fitz": fitz.VersionBind,
        "rhino3dm": getattr(r3, "__version__", "installed"), "numpy": np.__version__,
        "pillow": Image.__version__, "matplotlib": matplotlib.__version__,
        "dotnet": shutil.which("dotnet"),
    }
    print(json.dumps(result, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["doctor", "prepare", "model", "validate", "deliver"])
    parser.add_argument("--job")
    args = parser.parse_args()
    if args.command == "doctor":
        doctor()
        return
    if not args.job:
        parser.error("除 doctor 外必须提供 --job")
    job, _ = load_job(args.job)
    {"prepare": prepare, "model": model, "validate": validate, "deliver": deliver}[args.command](job)


if __name__ == "__main__":
    main()
