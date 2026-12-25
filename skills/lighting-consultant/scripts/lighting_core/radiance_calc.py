# -*- coding: utf-8 -*-
"""Radiance 照度计算（带内容哈希缓存）。

输入不变 → 直接复用 E_ab*.npy / stats.json，秒级返回；
输入变化（或 force=True）→ 重建 IES/场景/octree 并重跑 rtrace。

用法：
    from lighting import radiance_calc, scene2_config as cfg
    stats = radiance_calc.compute(cfg)                    # 默认仅 ab=2
    stats = radiance_calc.compute(cfg, abs_list=(0, 2), force=True)
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

import numpy as np

try:
    import pyradiance as pr  # noqa: E402 导入即设置 RAYPATH（rayinit.cal/source.cal 所在）
except ImportError:  # pyradiance 未入系统环境时，查找候选库目录（pip --target 安装位置）
    for _cand in (os.environ.get("PYRADIANCE_LIB", ""),):
        if _cand and os.path.isdir(_cand):
            sys.path.insert(0, _cand)
    import pyradiance as pr  # noqa: E402

# 二进制目录由工作台注入；缺省使用系统临时目录，不写死任何沙箱路径。
BIN = os.environ.get("ATELIER_RADIANCE_BIN", os.path.join(tempfile.gettempdir(), "atelier-radiance-bin"))


def _executable(name):
    return os.path.join(BIN, name + (".exe" if os.name == "nt" else ""))


def _setup_bin():
    if not os.path.exists(_executable("oconv")):
        shutil.copytree(str(pr.BINPATH), BIN, dirs_exist_ok=True)
    # Radiance 的 Windows 二进制不能可靠读取含中文的 RAYPATH。
    # 将函数文件复制到与工作台可执行文件相同的纯英文临时目录，避免工作区路径影响计算。
    lib = os.path.join(os.path.dirname(str(pr.BINPATH)), "lib")
    for fn in os.listdir(lib):
        if fn.endswith(".cal"):
            shutil.copy2(os.path.join(lib, fn), os.path.join(BIN, fn))
    for fn in os.listdir(BIN):
        os.chmod(f"{BIN}/{fn}", 0o755)
    os.environ["PATH"] = BIN + os.pathsep + os.environ.get("PATH", "")
    os.environ["RAYPATH"] = "." + os.pathsep + BIN


# ---------- IES ----------
def _write_ies(path, beam_deg, lumens, lm_per_w):
    k = np.log(2)/np.radians(beam_deg/2)**2
    th = np.linspace(0, np.pi/2, 1000)
    I0 = lumens/(2*np.pi*np.trapezoid(np.exp(-k*th**2)*np.sin(th), th))
    vangs = np.array([0,1,2,3,4,5,7.5,10,12.5,15,17.5,20,25,30,35,40,45,50,55,60,65,70,75,80,85,90])
    cd = np.round(I0*np.exp(-k*np.radians(vangs)**2), 1)
    with open(path, "w") as f:
        f.write("IESNA:LM-63-2002\n[TEST] synthetic gaussian\n[MANUFAC] pipeline\n")
        f.write(f"TILT=NONE\n1 {lumens} 1 {len(vangs)} 1 1 2 1 1 1\n1.0 1.0 {lumens/lm_per_w:.1f}\n")
        f.write(" ".join(f"{a:g}" for a in vangs)+"\n0.0\n")
        f.write(" ".join(f"{c:g}" for c in cd)+"\n")


# ---------- 房间几何 ----------
_MATS = """void plastic floor_mat
0
0
5 0.30 0.28 0.25 0 0

void plastic wall_mat
0
0
5 0.55 0.53 0.50 0 0

void plastic ceil_mat
0
0
5 0.70 0.68 0.65 0 0

void plastic counter_mat
0
0
5 0.45 0.43 0.40 0 0

void plastic glass_mat
0
0
5 0.05 0.05 0.06 0 0

void plastic slat_mat
0
0
5 0.40 0.32 0.22 0 0

void plastic void_mat
0
0
5 0.03 0.03 0.03 0 0

"""


def _poly(name, mat, verts):
    # Radiance 会把行首 ! 当作 shell 命令；所有内部标识与数值都必须先过边界。
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*", str(name)):
        raise ValueError("Radiance 几何 ID 无效")
    if mat not in {"floor_mat", "wall_mat", "ceil_mat", "counter_mat", "glass_mat", "slat_mat", "void_mat"} and not re.fullmatch(r"area\d+_m", str(mat)):
        raise ValueError("Radiance 材质 ID 无效")
    values = np.asarray(verts, float)
    if values.ndim != 2 or values.shape[1] != 3 or not np.isfinite(values).all():
        raise ValueError("Radiance 几何顶点无效")
    s = f"{mat} polygon {name}\n0\n0\n{len(values)*3}\n"
    return s + "\n".join(f" {v[0]} {v[1]} {v[2]}" for v in values) + "\n\n"


def _box(name, mat, x0, x1, y0, y1, z0, z1):
    return (
        _poly(name+"_t", mat, [(x0,y0,z1),(x1,y0,z1),(x1,y1,z1),(x0,y1,z1)]) +
        _poly(name+"_s", mat, [(x0,y0,z0),(x0,y1,z0),(x0,y1,z1),(x0,y0,z1)]) +
        _poly(name+"_n", mat, [(x1,y0,z0),(x1,y0,z1),(x1,y1,z1),(x1,y1,z0)]) +
        _poly(name+"_w", mat, [(x0,y0,z0),(x0,y0,z1),(x1,y0,z1),(x1,y0,z0)]) +
        _poly(name+"_e", mat, [(x0,y1,z0),(x1,y1,z0),(x1,y1,z1),(x0,y1,z1)])
    )


def _build_room_rad(cfg):
    """真实多边形轮廓房间：地板/天花=轮廓多边形，墙体=分段列表（玻璃/实墙/格栅）。

    轮廓 poly 为逆时针（俯视）；地板法线 +z，天花法线 -z（顶点反序），
    墙面四边形顶点序 (p0,z0)→(p0,H)→(p1,H)→(p1,z0) 使法线朝室内。
    """
    H = cfg.ROOM["H"]
    poly = np.asarray(cfg.POLY, float)
    room = _poly("floor", "floor_mat", [(x, y, 0) for x, y in poly])
    room += _poly("ceiling", "ceil_mat", [(x, y, H) for x, y in poly[::-1]])
    for si, (mat, pts) in enumerate(cfg.WALL_SEGMENTS):
        for i in range(len(pts)-1):
            (x0, y0), (x1, y1) = pts[i], pts[i+1]
            room += _poly(f"wall{si}_{i}", mat,
                          [(x0, y0, 0), (x0, y0, H), (x1, y1, H), (x1, y1, 0)])
    # 天花圆洞（可选）：洞口处深色圆盘（暗腔近似，吃掉上射光），法线朝下
    cv = getattr(cfg, "CEIL_VOID", None)
    if cv:
        ccx, ccy, cr = cv["center"][0], cv["center"][1], cv["r"]
        ring = [(ccx+cr*np.cos(a), ccy+cr*np.sin(a), H-0.02)
                for a in np.linspace(0, 2*np.pi, 48, endpoint=False)]
        room += _poly("ceiling_void", "void_mat", ring[::-1])
    for name, mat, *b in cfg.room_boxes():
        room += _box(name, mat, *b)
    # 内部隔断（入口门斗/斜向背板等，单面片双向遮挡）
    for wi, (x0, y0, x1, y1, hh) in enumerate(getattr(cfg, "INTERIOR_WALLS", [])):
        room += _poly(f"iwall{wi}", "wall_mat",
                      [(x0, y0, 0), (x0, y0, hh), (x1, y1, hh), (x1, y1, 0)])
    # 特色立墙（可选，如 logo 墙）：[(p0, p1, thick, h), ...]
    for fi, w in enumerate(getattr(cfg, "FEATURE_WALLS", [])):
        p0, p1 = np.array(w["p0"]), np.array(w["p1"])
        d = (p1-p0)/np.linalg.norm(p1-p0)
        n = np.array([-d[1], d[0]])*(w["thick"]/2)
        c = [p0+n, p1+n, p1-n, p0-n]
        h = w["h"]
        room += _poly(f"fw{fi}_f", "wall_mat", [(c[0][0],c[0][1],0),(c[1][0],c[1][1],0),(c[1][0],c[1][1],h),(c[0][0],c[0][1],h)])
        room += _poly(f"fw{fi}_b", "wall_mat", [(c[2][0],c[2][1],0),(c[3][0],c[3][1],0),(c[3][0],c[3][1],h),(c[2][0],c[2][1],h)])
        room += _poly(f"fw{fi}_t", "wall_mat", [(c[0][0],c[0][1],h),(c[1][0],c[1][1],h),(c[2][0],c[2][1],h),(c[3][0],c[3][1],h)])
    return _MATS + room


# ---------- 场景装配 ----------
def _build_scene_rad(cfg, work, fixtures, areas=None):
    types = cfg.FIXTURE_TYPES
    out = [open(f"{work}/room.rad").read()]
    for t in types:
        if not re.fullmatch(r"L(?:[1-9]|1[01])(?:[a-z])?", str(t)):
            raise ValueError("灯具内部类型 ID 无效")
        out.append(f"void brightdata {t}_dist\n4 flatcorr {t}.dat source.cal src_theta\n0\n1 1\n\n")
    R = float(cfg.SOURCE_RADIANCE)   # 全链路统一：合成/真实 IES 的 dat 均为 cd/179 约定
    for i, fx in enumerate(fixtures):
        t, x, y, z, dv = fx[:5]
        _sc = float(fx[5]) if len(fx) > 5 else 1.0     # 线阵列展开点：功率比例
        Rs = R*_sc
        s = 0.05  # 0.01㎡ 面光源口径
        out.append(f"{t}_dist light f{i}_m\n0\n0\n3 {Rs:.4f} {Rs:.4f} {Rs:.4f}\n\n")
        c = np.array([x, y, z], float)
        d = np.array(dv if dv is not None else (0, 0, -1), float)
        d /= np.linalg.norm(d)
        # 暗腔圆盘位于 H-0.02；天花灯发光面仍在 H 时会被其完全遮挡。
        # 灯具落位仍保留 H，仅把实际发光口移到天花/暗腔下方 0.06m。
        if d[2] < 0 and c[2] >= cfg.ROOM["H"]-0.01:
            c[2] = cfg.ROOM["H"]-0.06
        a = np.array([1.0, 0, 0]) if abs(d[0]) < 0.9 else np.array([0.0, 1, 0])
        u = np.cross(d, a); u /= np.linalg.norm(u)
        v = np.cross(u, d); v /= np.linalg.norm(v)
        pts = [c-s*u-s*v, c-s*u+s*v, c+s*u+s*v, c+s*u-s*v]
        e1, e2 = pts[1]-pts[0], pts[2]-pts[1]
        if np.cross(e1, e2) @ d < 0:
            pts = pts[::-1]  # 法线必须沿瞄准方向
        out.append(f"f{i}_m polygon f{i}_d\n0\n0\n12\n"
                   + "\n".join(f" {p_[0]:.3f} {p_[1]:.3f} {p_[2]:.3f}" for p_ in pts) + "\n\n")
    # 面光源：同一多边形使用恒定辐射亮度；三角化只细分几何，不复制功率。
    # 对单面朗伯发光体，光通量 lm = 179·π·L·A，因此 L 按整个面的总面积一次求定。
    for i, area in enumerate(areas or []):
        A = float(area["area_m2"])
        if A <= 0:
            raise ValueError(f"{area.get('code', i)} 发光面积必须大于 0")
        L = float(area["watt"])*cfg.LM_PER_W/(179.0*np.pi*A)
        out.append(f"void light area{i}_m\n0\n0\n3 {L:.8f} {L:.8f} {L:.8f}\n\n")
        triangles = area.get("triangles", [])
        if not triangles:
            raise ValueError(f"{area.get('code', i)} 缺少有效三角化结果")
        normal = np.asarray(area["normal"], float)
        for j, tri in enumerate(triangles):
            tri = np.asarray(tri, float)
            if float(np.cross(tri[1]-tri[0], tri[2]-tri[0]) @ normal) < 0:
                tri = tri[[0, 2, 1]]
            out.append(_poly(f"area{i}_{j}", f"area{i}_m", tri))
    scene = "".join(out)
    if any(line.lstrip().startswith("!") for line in scene.splitlines()):
        raise ValueError("Radiance 场景禁止内联命令")
    return scene


# ---------- rtrace ----------
def _run_rtrace(cfg, work, ab, sensors):
    r = subprocess.run(
        [_executable("rtrace"), "-I", "-h", "-w", "-ab", str(ab), *cfg.RTRACE_PARAMS, f"{work}/scene.oct"],
        input=sensors, capture_output=True, text=True, timeout=1800, cwd=work)
    r.check_returncode()
    vals = np.array([list(map(float, l.split())) for l in r.stdout.strip().split("\n")])
    return vals.mean(axis=1)*179


def _zone_stats(cfg, E, gx, gy):
    valid = ~np.isnan(E)                       # 轮廓内传感器
    mask_all = np.zeros_like(E, bool)
    out = {}
    for name, (x0, x1, y0, y1) in cfg.ZONES.items():
        m = valid & (gx >= x0) & (gx <= x1) & (gy >= y0) & (gy <= y1)
        for bx0, bx1, by0, by1 in getattr(cfg, "ZONE_EXCLUDES", {}).get(name, []):
            m &= ~((gx >= bx0-0.05) & (gx <= bx1+0.05) & (gy >= by0-0.05) & (gy <= by1+0.05))
        mask_all |= m
        out[name] = dict(avg=float(np.nanmean(E[m])), max=float(np.nanmax(E[m])))
    env = valid & ~mask_all
    if env.any():
        out["环境区"] = dict(avg=float(np.nanmean(E[env])), max=float(np.nanmax(E[env])))
    if mask_all.any() and env.any():
        out["对比度"] = dict(avg=float(np.nanmean(E[mask_all])/np.nanmean(E[env])), max=0.0)
    return out


def _ies_digest(cfg, t, v):
    """类型使用品牌库真实 IES 时，返回其内容哈希（保证换文件即触发重算）。"""
    real = v.get("ies")
    lib = getattr(cfg, "FIXTURE_LIBRARY", None)
    if not real or not lib:
        return None
    p = os.path.join(str(lib), real)
    if not os.path.exists(p):
        return None
    return hashlib.sha256(open(p, "rb").read()).hexdigest()[:12]


def _config_hash(cfg, fixtures, abs_list, areas=None):
    payload = dict(
        room=cfg.ROOM, step=cfg.GRID_STEP, z=cfg.SENSOR_Z, lm=cfg.LM_PER_W,
        rad=cfg.SOURCE_RADIANCE, rp=cfg.RTRACE_PARAMS, ceiling_emitter_drop=0.06,
        poly=np.round(np.asarray(cfg.POLY), 4).tolist(),
        walls=[(m, [(round(a, 4), round(b, 4)) for a, b in pts])
               for m, pts in cfg.WALL_SEGMENTS],
        void=getattr(cfg, "CEIL_VOID", None),
        types={t: (v["beam"], v["watt"], v.get("ies"), _ies_digest(cfg, t, v))
               for t, v in cfg.FIXTURE_TYPES.items()},
        boxes=[tuple(b) for b in cfg.room_boxes()], fwalls=getattr(cfg, "FEATURE_WALLS", []),
        iwalls=getattr(cfg, "INTERIOR_WALLS", []), vdir=getattr(cfg, "VERT_DIR", (0, -1, 0)),
        fixtures=[(f[0], round(f[1], 4), round(f[2], 4), round(f[3], 4),
                   None if f[4] is None else [round(float(v), 4) for v in f[4]],
                   round(float(f[5]), 4) if len(f) > 5 else 1.0) for f in fixtures],
        areas=[dict(code=a.get("code"), watt=round(float(a["watt"]), 5),
                    area=round(float(a["area_m2"]), 6),
                    normal=[round(float(v), 5) for v in a["normal"]],
                    nodes=np.round(np.asarray(a["nodes"]), 5).tolist(),
                    triangles=np.round(np.asarray(a["triangles"]), 5).tolist())
               for a in (areas or [])],
        zones=cfg.ZONES, zexcl=getattr(cfg, "ZONE_EXCLUDES", {}),
        vsens=getattr(cfg, "VERT_SENSORS", []), abs=list(abs_list),
    )
    return hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()[:16]


def compute(cfg, abs_list=(2,), force=False, fixtures=None, areas=None):
    """计算照度。返回 stats dict；输入未变且产物齐全时直接读缓存。"""
    work = str(cfg.WORK)
    os.makedirs(work, exist_ok=True)
    fixtures = list(fixtures) if fixtures is not None else list(cfg.FIXTURES)
    areas = list(areas) if areas is not None else list(getattr(cfg, "AREAS", []))
    key = _config_hash(cfg, fixtures, abs_list, areas)
    key_file = f"{work}/config_hash.txt"
    e_files = {ab: f"{work}/E_ab{ab}.npy" for ab in abs_list}
    cached = (not force and os.path.exists(key_file) and open(key_file).read().strip() == key
              and all(os.path.exists(p) for p in e_files.values())
              and os.path.exists(f"{work}/stats.json"))
    if cached:
        print(f"[cache] 输入未变（{key}），跳过 rtrace，直接读取已有结果")
        stats = json.load(open(f"{work}/stats.json"))
        _print_stats(stats)
        return stats

    _setup_bin()
    # 1. 配光数据：类型定义带 ies 键时，把品牌库真实 IES 转成 flatcorr dat
    #    （dat=cd/179，与合成链路和 R=100 标定完全同构）；否则合成 IES + ies2rad
    from .ies_util import ies_to_flatcorr_dat
    lib = getattr(cfg, "FIXTURE_LIBRARY", None)
    real_ies = {}
    for t, v in cfg.FIXTURE_TYPES.items():
        if not re.fullmatch(r"L(?:[1-9]|1[01])(?:[a-z])?", str(t)):
            raise ValueError("灯具内部类型 ID 无效")
        real = v.get("ies")
        rp = os.path.join(str(lib), real) if (real and lib) else None
        if rp and os.path.exists(rp):
            shutil.copy(rp, f"{work}/{t}.ies")   # 留档溯源
            ies_to_flatcorr_dat(rp, f"{work}/{t}.dat")
            real_ies[t] = real
        else:
            _write_ies(f"{work}/{t}.ies", v["beam"], v["watt"]*cfg.LM_PER_W, cfg.LM_PER_W)
            subprocess.run([_executable("ies2rad"), "-o", f"{work}/{t}", f"{work}/{t}.ies"],
                           check=True, capture_output=True)
    if real_ies:
        print(f"[ies] 使用品牌库真实配光: {real_ies}")
    # 2. 房间 + 场景 + octree
    open(f"{work}/room.rad", "w").write(_build_room_rad(cfg))
    open(f"{work}/scene.rad", "w").write(_build_scene_rad(cfg, work, fixtures, areas))
    with open(f"{work}/scene.oct", "wb") as fo:
        subprocess.run([_executable("oconv"), "-f", f"{work}/scene.rad"],
                       cwd=work, stdout=fo, stderr=subprocess.PIPE, check=True)
    # 3. 传感器网格（仅真实轮廓内部；轮廓外填 NaN）
    from matplotlib.path import Path as _MplPath
    gx, gy = np.meshgrid(np.arange(0.1, cfg.ROOM["X"], cfg.GRID_STEP),
                         np.arange(0.1, cfg.ROOM["Y"], cfg.GRID_STEP))
    inside = _MplPath(np.asarray(cfg.POLY)).contains_points(
        np.column_stack([gx.ravel(), gy.ravel()])).reshape(gx.shape)
    pts_in = np.column_stack([gx[inside], gy[inside]])
    plan_sens = "\n".join(f"{x:.3f} {y:.3f} {cfg.SENSOR_Z} 0 0 1" for x, y in pts_in)
    _vd = getattr(cfg, "VERT_DIR", (0, -1, 0))
    vert_sens = "\n".join(f"{x} {y} {z} {_vd[0]} {_vd[1]} {_vd[2]}"
                          for x, y, z in getattr(cfg, "VERT_SENSORS", []))
    np.save(f"{work}/gx.npy", gx)
    np.save(f"{work}/gy.npy", gy)
    np.save(f"{work}/inside.npy", inside)
    # 4. 逐 ab 计算 + 统计落盘
    stats = {"config_hash": key, "abs": {}, "fixture_counts": {}}
    for fx in fixtures:
        t = fx[0]
        sc = float(fx[5]) if len(fx) > 5 else 1.0
        stats["fixture_counts"][t] = stats["fixture_counts"].get(t, 0) + sc
    for area in areas:
        t = str(area.get("code", "L12")).split("-")[0]
        stats["fixture_counts"][t] = stats["fixture_counts"].get(t, 0) + 1.0
    for ab in abs_list:
        Ei = _run_rtrace(cfg, work, ab, plan_sens)
        E = np.full(gx.shape, np.nan)
        E[inside] = Ei
        np.save(e_files[ab], E)
        zs = _zone_stats(cfg, E, gx, gy)
        if vert_sens.strip():
            Ev = _run_rtrace(cfg, work, ab, vert_sens)
            zs["立面(垂直)"] = dict(avg=float(Ev.mean()), max=float(Ev.max()),
                                    points=[float(v) for v in Ev])
        stats["abs"][str(ab)] = zs
        print(f"--- ab={ab} ---")
        _print_stats(stats, only_ab=str(ab))
    json.dump(stats, open(f"{work}/stats.json", "w"), ensure_ascii=False, indent=2)
    open(key_file, "w").write(key)
    print(f"[done] 结果写入 {work}（hash {key}）")
    return stats


def _print_stats(stats, only_ab=None):
    for ab, zs in stats.get("abs", {}).items():
        if only_ab and ab != only_ab:
            continue
        for k, v in zs.items():
            if isinstance(v, dict) and "avg" in v:
                if k == "对比度":
                    print(f"  [ab={ab}] {k}: {v['avg']:.2f}:1")
                else:
                    print(f"  [ab={ab}] {k}: avg {v['avg']:.0f} max {v.get('max', 0):.0f}")


if __name__ == "__main__":
    # 入口统一走 run_pipeline.py（项目目录驱动）；此模块不单独执行
    print("请使用 scripts/run_pipeline.py <项目目录> 运行完整管线")
