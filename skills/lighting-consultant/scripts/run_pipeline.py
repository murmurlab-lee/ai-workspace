# -*- coding: utf-8 -*-
"""确认标注 JSON → 灯具落位 → Radiance 计算 → 三图输出（条件图仅内部）。

用法：
    python3 run_pipeline.py <项目目录> [--annotation 灯光标注_xx.json] [--night 夜景.png]

像素 → 模型坐标按安装方式分别处理（ mount ）：
  ceiling 嵌装/筒灯/轨道/吸顶：射线 ∩ 天花面 z=层高（允许落在边界外：公区灯真实存在）
  pendant 吊灯：射线 ∩ z=悬挂高度（标注点 z 字段，默认层高-1.2）；
          反投影失败或严重出界时吸附灯洞圆柱/平面质心圆柱（近地平线像素会发散，见 references/pitfalls.md）
  strip   灯带：seg_id 起终点分别按标注 z（默认层高）反投影，展开自由三维线阵列并向下发光；
          不吸附家具、不限制平面范围、不按柜体限高；旧单点也按标注位置直接落位
  wall    壁灯：反投影 z（默认1.8m）后吸附到最近墙体边
  floor   台灯/落地灯：默认不参与照度计算（点上加 "calc":true 可强制计入）
独立 area_sources 多边形为 L12 面光源：天花按 z 水平面、墙面按 wall_edge 竖直面反投影；
支持总功率/W㎡，三角化后保持单位面积辐射亮度一致，单面发光且按一个多边形一组统计。
编号按导入顺序每类型重排（L1-01…），保证分析图标签唯一。
"""
import json
import sys
from pathlib import Path

import numpy as np
from matplotlib.path import Path as MplPath

sys.path.insert(0, str(Path(__file__).parent))

from camera_fit import write_homography  # noqa: E402
from lighting_core import figures, radiance_calc  # noqa: E402
from lighting_core.common import polygon_issue, triangulate_2d  # noqa: E402
from project_config import build  # noqa: E402


def infer_mount(p):
    if p.get("mount"):
        return p["mount"]
    if p.get("seg") or p.get("plane") == "展柜":
        return "strip"
    if p.get("plane") == "墙面":
        return "wall"
    if p.get("plane") == "地面":
        return "floor"
    return "pendant" if ("吊" in p.get("type", "") and "灯带" not in p.get("type", "")) else "ceiling"


def emit_meta(p, scale=1.0):
    """图像约束的发光形态；不改变 Radiance 的等效光源与功率。"""
    shape = "line" if p.get("seg") else ("ring" if p.get("emit_shape") == "ring" else "point")
    meta = {"emit_shape": shape}
    if shape == "line" and p.get("seg_id"):
        meta["seg_id"] = p["seg_id"]
    if shape == "ring":
        rx = float(p.get("ring_rx", p.get("ring_r", 48)))
        ry = float(p.get("ring_ry", p.get("ring_r", rx)))
        meta.update(ring_rx=max(2.0, rx*scale), ring_ry=max(2.0, ry*scale))
    return meta


def _strip_endpoint(cfg, p, u, v):
    """灯带端点按标注射线交实际安装高度面；不吸附家具、不限制平面范围。"""
    z = float(p.get("z", cfg.HEIGHT_M))
    xy = cfg.unproject_to_plane(u, v, z)
    if xy is None:
        return None
    return np.array([xy[0], xy[1], z], float)


def resolve_area_sources(cfg):
    """把闭合图像多边形恢复为单面均匀发光的三维面，并按面积计算总功率。"""
    areas, points, skipped = [], [], []
    counters = {}
    for src in cfg.ANN.get("area_sources", []):
        raw_code = str(src.get("code", "L12"))
        prefix = raw_code.split("-")[0] or "L12"
        try:
            image_nodes = np.asarray(src.get("nodes", []), float)*cfg.IMG_SCALE
            issue = polygon_issue(image_nodes, min_area=1e-6)
            if issue:
                raise ValueError(issue)
            surface = src.get("surface", "wall" if src.get("plane") == "墙面" else "ceiling")
            if surface not in ("ceiling", "wall"):
                raise ValueError(f"未知面光源安装面 {surface}")

            world = []
            if surface == "ceiling":
                z = float(src.get("z", cfg.HEIGHT_M))
                if not 0.01 < z <= cfg.HEIGHT_M+0.01:
                    raise ValueError(f"软膜安装高度 z={z:.2f}m 超出空间范围")
                normal = np.array([0.0, 0.0, -1.0])
                for u, v in image_nodes:
                    xy = cfg.unproject_to_plane(float(u), float(v), z)
                    if xy is None:
                        raise ValueError("有顶点射线无法交安装高度面，请调整 z 或相机")
                    world.append([xy[0], xy[1], z])
            else:
                edge = src.get("wall_edge", None)
                if isinstance(edge, bool) or not isinstance(edge, (int, float)):
                    raise ValueError("墙面屏幕必须在平面图上选择墙线")
                edge = int(edge)
                if not 0 <= edge < len(cfg.POLY):
                    raise ValueError(f"墙线索引 {edge} 无效")
                a = np.asarray(cfg.POLY[edge], float)
                b = np.asarray(cfg.POLY[(edge+1) % len(cfg.POLY)], float)
                tangent = b-a
                wall_len = float(np.linalg.norm(tangent))
                if wall_len < 1e-6:
                    raise ValueError("所选墙线长度为零")
                tangent /= wall_len
                normal2 = np.array([-tangent[1], tangent[0]])
                ctr = cfg.POLY.mean(axis=0)
                if np.dot(ctr-a, normal2) < 0:
                    normal2 = -normal2
                normal = np.array([normal2[0], normal2[1], 0.0])
                for u, v in image_nodes:
                    o, d = cfg.pixel_ray(float(u), float(v))
                    den = float(d @ normal)
                    if abs(den) < 1e-9:
                        raise ValueError("有顶点射线与所选墙面平行")
                    t = float(np.dot(a-o[:2], normal2)/den)
                    if t <= 0:
                        raise ValueError("有顶点射线无法从前方交所选墙面")
                    P = o+t*d
                    along = float((P[:2]-a) @ tangent)
                    if along < -0.03 or along > wall_len+0.03:
                        raise ValueError("多边形超出所选墙线，可能存在跨墙或墙线选择错误")
                    if P[2] < -0.02 or P[2] > cfg.HEIGHT_M+0.02:
                        raise ValueError("屏幕顶点超出墙面高度范围")
                    world.append(P.tolist())
                requested_z = src.get("center_z", None)
                if requested_z is not None and requested_z != "":
                    target = float(requested_z)
                    shift = target-float(np.mean(world, axis=0)[2])
                    world = (np.asarray(world)+np.array([0, 0, shift])).tolist()
                    zz = np.asarray(world)[:, 2]
                    if zz.min() < -0.02 or zz.max() > cfg.HEIGHT_M+0.02:
                        raise ValueError("按中心高度移动后屏幕超出墙面范围")

            world = np.asarray(world, float)
            if not np.isfinite(world).all():
                raise ValueError("反投影结果包含非有限数值")
            if float(np.max(np.abs((world-world[0]) @ normal))) > 1e-5:
                raise ValueError("所有顶点必须位于同一平面")

            # 建立面内二维坐标，复用简单多边形检查与耳切法三角化。
            ref = np.array([1.0, 0, 0]) if abs(normal[0]) < 0.9 else np.array([0.0, 1.0, 0])
            ex = ref-normal*float(ref @ normal)
            ex /= np.linalg.norm(ex)
            ey = np.cross(normal, ex)
            coords2 = np.column_stack([world @ ex, world @ ey])
            issue = polygon_issue(coords2, min_area=1e-6)
            if issue:
                raise ValueError(issue)
            tri_ids = triangulate_2d(coords2)
            triangles = []
            area_m2 = 0.0
            for ids in tri_ids:
                tri = world[list(ids)].copy()
                cr = np.cross(tri[1]-tri[0], tri[2]-tri[0])
                if float(cr @ normal) < 0:
                    tri = tri[[0, 2, 1]]
                    cr = np.cross(tri[1]-tri[0], tri[2]-tri[0])
                area_m2 += float(np.linalg.norm(cr)/2)
                triangles.append(tri.tolist())
            if area_m2 < 1e-6:
                raise ValueError("三维发光面面积过小")

            power_mode = src.get("power_mode", "total")
            if power_mode == "density":
                density = float(src.get("watt_per_m2", 100))
                if density <= 0:
                    raise ValueError("功率密度必须大于 0")
                watt = density*area_m2
            elif power_mode == "total":
                watt = float(src.get("watt", 30))
                if watt <= 0:
                    raise ValueError("总功率必须大于 0")
                density = watt/area_m2
            else:
                raise ValueError(f"未知功率模式 {power_mode}")

            # 发光面沿法向微偏移，避免与墙/天花重叠遮挡；标称安装位置仍保留在标注 JSON。
            offset = 0.0
            if surface == "wall":
                offset = 0.04
                world = world+normal*offset
                triangles = (np.asarray(triangles)+normal*offset).tolist()
            elif float(world[:, 2].mean()) >= cfg.HEIGHT_M-0.01:
                offset = 0.06
                world[:, 2] = cfg.HEIGHT_M-offset
                triangles = (np.asarray(triangles)-np.array([0, 0, offset])).tolist()

            counters[prefix] = counters.get(prefix, 0)+1
            code = f"{prefix}-{counters[prefix]:02d}"
            # 使用三角面面积加权质心；凹多边形的顶点算术平均可能落在面外，误影响界内归组。
            tri_arr = np.asarray(triangles, float)
            tri_weights = np.linalg.norm(np.cross(tri_arr[:, 1]-tri_arr[:, 0],
                                                  tri_arr[:, 2]-tri_arr[:, 0]), axis=1)/2
            center_world = (tri_arr.mean(axis=1)*tri_weights[:, None]).sum(axis=0)/tri_weights.sum()
            area = dict(code=code, type="面光源", surface=surface, nodes=world.tolist(),
                        triangles=triangles, normal=normal.tolist(), area_m2=float(area_m2),
                        watt=float(watt), watt_per_m2=float(density), power_mode=power_mode,
                        cct=float(src.get("cct", cfg.CCT)), proposed=bool(src.get("proposed", False)),
                        wall_edge=src.get("wall_edge"), center_z=float(center_world[2]),
                        center_world=center_world.tolist(), offset_m=float(offset),
                        image_nodes=image_nodes.tolist())
            areas.append(area)
            center_img = image_nodes.mean(axis=0)
            meta = dict(emit_shape="area", area_nodes=image_nodes.tolist(),
                        area_m2=float(area_m2), watt=float(watt), watt_per_m2=float(density))
            points.append((code, float(center_img[0]), float(center_img[1]),
                           bool(src.get("proposed", False)), meta))
            print(f"[area] {code} → {surface}，{len(world)} 顶点 / {len(triangles)} 三角面，"
                  f"面积 {area_m2:.3f}㎡，{watt:.2f}W（{density:.1f}W/㎡），单面均匀发光")
        except (TypeError, ValueError, KeyError) as exc:
            raise ValueError(f"面光源 {raw_code} 无法落位：{exc}；请修正标注后重新计算") from exc
    return areas, points, skipped


def _snap_cylinder(cfg, u, v, r_max=1.3):
    """射线与竖直圆柱最近点吸附（吊灯兜底）：圆心=灯洞中心，无灯洞取平面质心。"""
    o, d = cfg.pixel_ray(u, v)
    C = np.array(cfg.CEIL_VOID["center"]) if cfg.CEIL_VOID else cfg.POLY.mean(axis=0)
    oh, dh = o[:2]-C, d[:2]
    t = -float(oh@dh)/float(dh@dh)
    if t <= 0:
        t = 1.0
    P = o + t*d
    if np.linalg.norm(P[:2]-C) > r_max:
        a = float(dh@dh)
        b = 2*float(oh@dh)
        c = float(oh@oh)-r_max**2
        disc = b*b-4*a*c
        if disc > 0:
            t1 = (-b-np.sqrt(disc))/(2*a)
            if t1 > 0:
                P = o + t1*d
    P[2] = min(max(P[2], 0.5), cfg.HEIGHT_M)
    return P


def _snap_wall(cfg, x, y):
    """把点吸附到最近墙体边（内收 0.05m）。"""
    best, bd = None, 1e18
    ctr = cfg.POLY.mean(axis=0)
    n = len(cfg.POLY)
    for i in range(n):
        a = cfg.POLY[i]
        b = cfg.POLY[(i+1) % n]
        ab = b-a
        t = np.clip(np.dot([x-a[0], y-a[1]], ab)/max(np.dot(ab, ab), 1e-12), 0, 1)
        q = a+t*ab
        dd = np.hypot(x-q[0], y-q[1])
        if dd < bd:
            best, bd = q, dd
    d = ctr-best
    d = d/max(np.linalg.norm(d), 1e-9)
    return float(best[0]+0.05*d[0]), float(best[1]+0.05*d[1])


def resolve_fixtures(cfg):
    ann = cfg.ANN
    poly_path = MplPath(np.asarray(cfg.POLY))
    fixtures, points, skipped = [], [], []
    counters = {}
    type_keys = {}

    # 同一前缀下若光束角/功率不一致，自动拆子类型（L1, L1b…）
    combos = {}
    for p in ann["points"]:
        prefix = p["code"].split("-")[0]
        combos.setdefault(prefix, set()).add((p.get("beam", 24), p.get("watt", 7)))
    for prefix, cs in combos.items():
        for i, (bm, wt) in enumerate(sorted(cs)):
            key = prefix if i == 0 else f"{prefix}{chr(97+i)}"
            type_keys[(prefix, bm, wt)] = key
            cfg.FIXTURE_TYPES[key] = dict(beam=bm, watt=wt, z=cfg.HEIGHT_M,
                                          proposed=False, desc=prefix)

    # 新版灯带显式起终点：一段灯带展开为多个发光节点，总功率仍为一组。
    strip_groups = {}
    for p in ann["points"]:
        if p.get("seg") and p.get("seg_id"):
            strip_groups.setdefault(p["seg_id"], []).append(p)
    pair_by_start, paired_end_ids = {}, set()
    for seg_id, group in strip_groups.items():
        starts = [p for p in group if p.get("seg_role") == "start"]
        ends = [p for p in group if p.get("seg_role") == "end"]
        if len(group) != 2 or len(starts) != 1 or len(ends) != 1:
            raise ValueError(f"灯带段 {seg_id} 必须恰好包含一个起点和一个终点；请修正标注后重新计算")
        a, b = starts[0], ends[0]
        pair_by_start[id(a)] = b
        paired_end_ids.add(id(b))

    for p in ann["points"]:
        if id(p) in paired_end_ids:
            continue
        prefix = p["code"].split("-")[0]
        u, v = p["x"]*cfg.IMG_SCALE, p["y"]*cfg.IMG_SCALE
        mount = infer_mount(p)
        if mount == "floor" and not p.get("calc"): 
            skipped.append((p["code"], "可移动灯具默认不计"))
            continue
        tkey = type_keys[(prefix, p.get("beam", 24), p.get("watt", 7))]
        if id(p) in pair_by_start:
            q = pair_by_start[id(p)]
            qu, qv = q["x"]*cfg.IMG_SCALE, q["y"]*cfg.IMG_SCALE
            a = _strip_endpoint(cfg, p, u, v)
            b = _strip_endpoint(cfg, q, qu, qv)
            if a is None or b is None:
                raise ValueError(f"灯具 {p['code']}（灯带段 {p['seg_id']}）无法落位：端点射线无法交安装高度面，请调整点 z 或相机")
            length = float(np.linalg.norm(b-a))
            n = max(1, int(np.ceil(length/0.25)))
            counters[prefix] = counters.get(prefix, 0) + 1
            code = f"{prefix}-{counters[prefix]:02d}"
            if length < 0.02:
                mid = (a+b)/2
                fixtures.append((tkey, *mid, (0, 0, -1), 1.0))
            else:
                for j in range(n):
                    c = a+(b-a)*(j+0.5)/n
                    fixtures.append((tkey, *c, (0, 0, -1), 1.0/n))
            mu, mv = (u+qu)/2, (v+qv)/2
            points.append((code, mu, mv, bool(p.get("proposed") or q.get("proposed")),
                           emit_meta(p, cfg.IMG_SCALE)))
            print(f"[strip] {code} → 自由线段 {length:.2f}m，z={a[2]:.2f}/{b[2]:.2f}m，"
                  f"{n} 节点向下发光并分摊功率")
            continue
        if mount == "ceiling":
            z = float(p.get("z", cfg.HEIGHT_M))
            xy = cfg.unproject_to_plane(u, v, z)
            if xy is None:
                raise ValueError(f"灯具 {p['code']} 无法落位：射线下沉无法交天花面，请调整标注或相机")
            fx = (tkey, xy[0], xy[1], z, None)
        elif mount == "pendant":
            z = float(p.get("z", cfg.HEIGHT_M-1.2))
            raw = cfg.unproject_to_plane(u, v, z)
            if raw is not None and poly_path.contains_point(raw):
                fx = (tkey, raw[0], raw[1], z, None)
            else:
                P = _snap_cylinder(cfg, u, v)
                fx = (tkey, float(P[0]), float(P[1]), float(P[2]), None)
                print(f"[snap] {p['code']} → 圆柱吸附 ({P[0]:.2f},{P[1]:.2f},{P[2]:.2f})")
        elif mount == "strip":
            a = _strip_endpoint(cfg, p, u, v)
            if a is None:
                raise ValueError(f"灯具 {p['code']} 无法落位：灯带点射线无法交安装高度面，请调整点 z 或相机")
            fx = (tkey, *a, (0, 0, -1))
            print(f"[strip] {p['code']} → 旧单点按标注位置落位，z={a[2]:.2f}m，向下发光")
        elif mount == "wall":
            z = float(p.get("z", 1.8))
            raw = cfg.unproject_to_plane(u, v, z)
            if raw is None:
                raise ValueError(f"灯具 {p['code']} 无法落位：壁灯射线无法交安装高度面，请调整点 z 或相机")
            x, y = _snap_wall(cfg, *raw)
            fx = (tkey, x, y, z, None)
        else:
            raise ValueError(f"灯具 {p['code']} 无法落位：未知 mount {mount}")
        counters[prefix] = counters.get(prefix, 0) + 1
        code = f"{prefix}-{counters[prefix]:02d}"
        fixtures.append(fx)
        points.append((code, u, v, bool(p.get("proposed", False)),
                       emit_meta(p, cfg.IMG_SCALE)))

    print(f"\n[json] 计入 {sum(counters.values())} 组 / {len(fixtures)} 个发光节点: " +
          ", ".join(f"{t}×{n}" for t, n in counters.items()))
    for code, why in skipped:
        print(f"[exclude] {code}: {why}（明确不参与照度计算，不属于落位失败）")
    return fixtures, points


def main():
    pd = Path(sys.argv[1])
    ann = None
    night = None
    args = sys.argv[2:]
    if "--annotation" in args:
        ann = args[args.index("--annotation")+1]
    if "--night" in args:
        night = args[args.index("--night")+1]
    cfg = build(pd, annotation_path=ann, night_img=night)

    fixtures, points = resolve_fixtures(cfg)
    areas, area_points, area_skipped = resolve_area_sources(cfg)
    points.extend(area_points)
    write_homography(cfg.CAM, cfg.ROOM, cfg.INTERNAL_W, cfg.HOMO/"H_room2img.npy", cfg.SENSOR_Z)
    stats = radiance_calc.compute(cfg, abs_list=(2,), force=True, fixtures=fixtures, areas=areas)

    (cfg.PROJECT_DIR/"resolved").mkdir(exist_ok=True)
    json.dump(dict(fixtures=[list(f) for f in fixtures], points=points, areas=areas,
                   area_skipped=area_skipped, fixture_types=cfg.FIXTURE_TYPES),
              open(cfg.PROJECT_DIR/"resolved"/"fixtures_resolved.json", "w"),
              ensure_ascii=False, indent=2, default=float)

    figures.render_illuminance(cfg)
    figures.render_analysis(cfg, points)
    figures.render_condition_map(cfg, points, mapping="sqrt", self_glow=True)  # 内部用，不交付
    print("\n[done] 照度计算图 / 灯具分析图 已输出；条件图（内部）用于 AI 夜景生图参考")
    return stats


if __name__ == "__main__":
    main()
