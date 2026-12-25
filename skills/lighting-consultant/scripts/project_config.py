# -*- coding: utf-8 -*-
"""项目目录 → 计算配置 cfg（lighting_core 各模块的统一输入）。

项目目录结构（项目库根目录由调用方指定，不依赖固定绝对路径）：
  <项目>/
    project.json      必填：name/space_type/area_m2/cct/height_m(层高)
                      可选：sensor_z(默认0.9)/zones/zone_excludes/vert_sensors/vert_dir
    plan_model.json   必填：poly(米制轮廓) / furniture；可选 interior_walls /
                      ceil_void / feature_walls / glass_edges
    camera.json       标注台①确认的相机（或相机库中本视角的相机）
    灯光标注_*.json   标注台③导出的完整标注（camera+boundary+points+可选 area_sources）
    base_2048.png     日景底图（内部统一 2048 宽，长宽比同原图）
    night_2048.png    AI 夜景底图（同尺寸）
"""
import json
from pathlib import Path
from types import SimpleNamespace

import numpy as np

from camera_fit import cam_from_json, project_plan, unproject_to_plane, pixel_ray

INTERNAL_W = 2048  # 内部计算统一图像宽度


def _wall_segments(poly, H, glass_edges=(), edge_mats=None, max_len=0.25):
    """轮廓边细分并赋材质：默认实墙；glass_edges（边序号列表）为玻璃；
    edge_mats（dict 边序号→材质名）可逐边指定任意材质（wall_mat/glass_mat/slat_mat）。"""
    edge_mats = edge_mats or {}
    segs = []
    n = len(poly)
    for i in range(n):
        p0 = np.asarray(poly[i], float)
        p1 = np.asarray(poly[(i+1) % n], float)
        mat = edge_mats.get(str(i), edge_mats.get(i,
                "glass_mat" if i in glass_edges else "wall_mat"))
        k = max(1, int(np.ceil(np.linalg.norm(p1-p0)/max_len)))
        pts = [tuple(p0 + (p1-p0)*j/k) for j in range(k+1)]
        if segs and segs[-1][0] == mat:
            segs[-1] = (mat, segs[-1][1] + pts[1:])
        else:
            segs.append((mat, pts))
    if len(segs) > 1 and segs[0][0] == segs[-1][0]:
        segs[0] = (segs[0][0], segs[-1][1] + segs[0][1][1:])
        segs.pop()
    return segs


def build(project_dir, annotation_path=None, night_img=None):
    """返回 cfg(SimpleNamespace)。annotation_path 缺省取目录下唯一的 灯光标注_*.json。"""
    pd = Path(project_dir)
    proj = json.load(open(pd/"project.json"))
    pm = json.load(open(pd/"plan_model.json"))
    if annotation_path:
        ann_path = Path(annotation_path)
    else:  # 优先非 _fitted 原始标注；多份时取最新修改
        cands = sorted(pd.glob("灯光标注_*.json"), key=lambda p: p.stat().st_mtime)
        orig = [p for p in cands if not p.stem.endswith("_fitted")]
        ann_path = (orig or cands)[-1]
    ann = json.load(open(ann_path))

    poly = np.asarray(pm["poly"], float)
    H = float(proj["height_m"])
    room = dict(X=float(poly[:, 0].max()), Y=float(poly[:, 1].max()), H=H)
    img_scale = INTERNAL_W / float(ann.get("width", INTERNAL_W))
    cam = cam_from_json(ann) if "camera" in ann else cam_from_json(json.load(open(pd/"camera.json")))

    furniture = pm.get("furniture", {})

    def room_boxes():
        out = []
        for index, (_label, f) in enumerate(furniture.items()):
            h = f.get("h", 1.0)
            if h < 0.05:
                continue  # 地毯等平面元素不参与几何
            mat = f.get("mat", "counter_mat")
            # Provider 的家具名称只用于展示；Radiance 内部 ID 始终由服务端生成。
            name = f"furniture_{index}"
            if "box" in f:
                (x0, y0), (x1, y1) = f["box"]
                out.append((name, mat, min(x0, x1), max(x0, x1), min(y0, y1), max(y0, y1), 0, h))
            elif "corners" in f:
                xs = [p[0] for p in f["corners"]]
                ys = [p[1] for p in f["corners"]]
                out.append((name, mat, min(xs), max(xs), min(ys), max(ys), 0, h))
            else:
                cx, cy = f["c"]
                r = f["r"]
                out.append((name, mat, cx-r, cx+r, cy-r, cy+r, 0, h))
        return out

    furn_plots = []
    for name, f in furniture.items():
        if "corners" in f:
            furn_plots.append([tuple(p) for p in f["corners"]])
        elif "box" in f:
            (x0, y0), (x1, y1) = f["box"]
            furn_plots.append([(x0, y0), (x1, y0), (x1, y1), (x0, y1)])
        else:
            cx, cy = f["c"]
            furn_plots.append([(cx+f["r"]*np.cos(a), cy+f["r"]*np.sin(a))
                               for a in np.linspace(0, 2*np.pi, 24, endpoint=False)])

    out_dir = pd/"out"
    out_dir.mkdir(exist_ok=True)
    tag = proj.get("view_tag", "视角1")
    cfg = SimpleNamespace(
        PROJECT_NAME=proj["name"], PROJECT_DIR=pd, ANN=ann, ANN_PATH=ann_path,
        IMG_SCALE=img_scale, INTERNAL_W=INTERNAL_W,
        WORK=pd/"work", HOMO=pd/"homo", OUT=out_dir,
        OUT_ILLUM=out_dir/f"照度计算图_{proj['name']}_{tag}.png",
        OUT_ANALYSIS=out_dir/f"灯具分析图_{proj['name']}_{tag}.png",
        OUT_COND=out_dir/f"条件图_{proj['name']}_{tag}_内部.png",
        DAY_IMG=pd/"base_2048.png",
        NIGHT_IMG=Path(night_img) if night_img else pd/"night_2048.png",
        BOUNDARY_JSON=ann_path, BOUNDARY_SCALE=img_scale,
        POLY=poly, ROOM=room,
        WALL_SEGMENTS=_wall_segments(poly, H, pm.get("glass_edges", []), pm.get("edge_mats")),
        CEIL_VOID=pm.get("ceil_void"),
        INTERIOR_WALLS=pm.get("interior_walls", []),
        FEATURE_WALLS=pm.get("feature_walls", []),
        room_boxes=room_boxes, FURN_PLOTS=furn_plots,
        FURN_WALLS=[[(w[0], w[1]), (w[2], w[3])] for w in pm.get("interior_walls", [])],
        GRID_STEP=0.08, SENSOR_Z=float(proj.get("sensor_z", 0.9)),
        LM_PER_W=90, SOURCE_RADIANCE=100.0,
        RTRACE_PARAMS=["-ad", "1024", "-as", "512", "-aa", "0.2"],
        ZONES=proj.get("zones", {}), ZONE_EXCLUDES=proj.get("zone_excludes", {}),
        VERT_SENSORS=proj.get("vert_sensors", []), VERT_DIR=proj.get("vert_dir", (0, -1, 0)),
        SPACE_TYPE=proj.get("space_type", "商店"), CCT=proj.get("cct", 3000),
        AREA_M2=proj.get("area_m2"), HEIGHT_M=H,
        CAM=cam,
        project_plan=lambda P: project_plan(P, cam, INTERNAL_W),
        unproject_to_plane=lambda u, v, z: unproject_to_plane(u, v, z, cam, INTERNAL_W),
        pixel_ray=lambda u, v: pixel_ray(u, v, cam, INTERNAL_W),
        FIXTURE_TYPES={},  # 由 run_pipeline 按标注点位参数生成
    )
    return cfg
