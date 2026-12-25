# -*- coding: utf-8 -*-
"""AI 工作台照明 Worker 的薄适配层；业务计算仍复用原 Skill 脚本。"""
import argparse
import importlib
import json
import os
import shutil
import sys
from pathlib import Path

from PIL import Image


def write_json(path, value):
    Path(path).write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def doctor():
    required = ["numpy", "cv2", "matplotlib", "fitz", "shapely", "PIL", "pyradiance"]
    missing = []
    for name in required:
        try:
            importlib.import_module(name)
        except Exception as exc:
            missing.append(f"{name}: {exc}")
    if missing:
        raise RuntimeError("照明 Python 环境不完整：" + "；".join(missing))
    print(json.dumps({"ok": True, "python": sys.version.split()[0]}, ensure_ascii=False))


def prepare(job_path):
    from parse_plan import extract_red_dash_poly, finalize_plan_model

    job = read_json(job_path)
    out = Path(job["workDir"]).resolve()
    out.mkdir(parents=True, exist_ok=True)
    daylight = Path(job["daylightPath"]).resolve()
    plan = Path(job["planPath"]).resolve()
    if not daylight.is_file() or not plan.is_file():
        raise RuntimeError("任务输入文件不存在。")
    with Image.open(daylight) as source:
        base = source.convert("RGB")
        base.save(out / "base.png")
        width = min(2048, base.width)
        height = max(1, round(base.height * width / base.width))
        base.resize((width, height), Image.Resampling.LANCZOS).save(out / "base_2048.png")

    plan_source = out / "plan_source.png"
    auto_plan = False
    if plan.suffix.lower() == ".pdf":
        import fitz
        document = fitz.open(plan)
        if not len(document):
            raise RuntimeError("平面 PDF 没有页面。")
        pixmap = document[0].get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
        pixmap.save(plan_source)
        try:
            poly_pt = extract_red_dash_poly(str(plan))
            xy, scale, area = finalize_plan_model(poly_pt, float(job["areaM2"]))
            write_json(out / "plan_model.json", {
                "poly": xy.tolist(), "scale_m_per_pt": scale, "area_net_m2": area,
                "furniture": {}, "interior_walls": [],
            })
            auto_plan = True
        except Exception as exc:
            print(f"[plan] 自动边界未提取，交由视觉模型描绘：{exc}", flush=True)
    else:
        with Image.open(plan) as source:
            source.convert("RGB").save(plan_source)

    write_json(out / "project.json", {
        "name": job["project"], "space_type": job.get("spaceType", "商店"),
        "area_m2": job["areaM2"], "cct": job["cct"], "height_m": job["heightM"],
        "view_tag": "视角1",
    })
    write_json(out / "prepare-result.json", {
        "autoPlan": auto_plan, "daylight": "base.png", "planSource": "plan_source.png",
    })
    print(json.dumps({"ok": True, "autoPlan": auto_plan}, ensure_ascii=False), flush=True)


def render_plan(job_path):
    from parse_plan import render_plan_base
    job = read_json(job_path)
    render_plan_base(job["workDir"])


def fit_camera(job_path):
    from camera_fit import cam_to_json, fit_intrinsics, cam_from_json
    job = read_json(job_path)
    work = Path(job["workDir"])
    path = work / "灯光标注_视角1.json"
    annotation = read_json(path)
    correspondences = annotation.get("correspondences") or []
    if correspondences:
        camera = annotation["camera"]
        pairs = [(tuple(item["plan"]), tuple(item["px"])) for item in correspondences]
        fitted, rms = fit_intrinsics(
            pairs, camera["cx"], camera["cy"], camera["yaw_deg"],
            img_w=annotation["width"], cz0=camera["cz"], pitch0=camera["pitch_deg"],
            f0=camera["f"], v0p=camera["v0p"],
        )
        if not (rms == rms):  # NaN
            raise RuntimeError("相机精拟合失败，请返回标注台检查对应点。")
        if rms > 5:
            raise RuntimeError(f"相机对应点 RMS={rms:.2f}px，超过 5px，请返回标注台复查。")
        annotation["camera"] = cam_to_json(fitted)
        write_json(path, annotation)
        write_json(work / "camera-fit-result.json", {"rms": rms})
    write_json(work / "camera.json", annotation["camera"])
    print(json.dumps({"ok": True, "fitted": bool(correspondences)}, ensure_ascii=False), flush=True)


def resize_night(job_path):
    job = read_json(job_path)
    work = Path(job["workDir"])
    with Image.open(work / "base_2048.png") as day, Image.open(work / "night_source.png") as source:
        target = day.size
        night = source.convert("RGB")
        if abs(night.width / night.height - target[0] / target[1]) > 0.02:
            raise RuntimeError("夜景 API 返回图的宽高比与日景不一致，已停止，未拉伸或伪造结果。")
        night.resize(target, Image.Resampling.LANCZOS).save(work / "night_2048.png")
    print(json.dumps({"ok": True, "width": target[0], "height": target[1]}, ensure_ascii=False), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["doctor", "prepare", "render_plan", "fit_camera", "resize_night"])
    parser.add_argument("--job", help="任务级 JSON 配置")
    args = parser.parse_args()
    if args.command == "doctor":
        doctor()
        return
    if not args.job:
        parser.error("此命令需要 --job")
    {"prepare": prepare, "render_plan": render_plan, "fit_camera": fit_camera, "resize_night": resize_night}[args.command](args.job)


if __name__ == "__main__":
    main()
