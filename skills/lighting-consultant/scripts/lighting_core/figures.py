# -*- coding: utf-8 -*-
"""出图：照度计算图（平面热力+图例）+ 灯具分析图（夜景底图）+ 条件图（日景底图）。

用法：
    from lighting import figures, scene2_config as cfg
    figures.render_illuminance(cfg)
    figures.render_analysis(cfg, points)   # points: [(code, x, y, proposed), ...] 图像像素坐标
    figures.render_condition_map(cfg, points)
"""
import os

import cv2
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.colors import Normalize
from matplotlib.cm import ScalarMappable
from PIL import Image

from .common import (boundary_mask, boundary_path, dashed_path, font_bold,
                     font_reg, load_boundary, load_boundary_spec, put_text_halo,
                     strip_segments)

# 等照度线规格：(阈值 lux, BGR 颜色, 线宽)
CONTOUR_SPECS = [(500, (0, 255, 255), 5), (1000, (0, 230, 120), 5), (2000, (255, 255, 255), 4)]
VMIN, VMAX = 60, 3000
MARKER_COLOR = (255, 80, 20)  # RGB 橙

# ---- 条件图（AI 夜景重生成引导图）----
WARM_LIGHT = np.array([255, 214, 170], np.float32)   # 3000K 暖白
GLOW_SPEC = {"L2": dict(r=16, gain=1.15), "L3": dict(r=10, gain=1.0),
             "L1": dict(r=5, gain=0.35), "L12": dict(r=0, gain=0.45)}


def render_condition_map(cfg, points=None, mapping="sqrt", self_glow=True,
                         dim=0.18, gain=1.05, out_path=None, E=None):
    """条件图：日景调暗打底 + E场光斑（已确认用 sqrt 映射）+ 可选灯具自发光标记。

    points: [(code, x, y, proposed), ...] 图像像素坐标，self_glow=True 时必须提供。
    """
    work = str(cfg.WORK)
    E = np.load(f"{work}/E_ab2.npy") if E is None else E
    E = np.where(np.isfinite(E), E, 0.0)           # 轮廓外 NaN → 0
    if os.path.exists(f"{work}/inside.npy"):
        _in = np.load(f"{work}/inside.npy").astype(np.float32)
    else:
        _in = np.ones_like(E, np.float32)
    day = np.array(Image.open(cfg.DAY_IMG).convert("RGB")).astype(np.float32)
    H_img, W_img = day.shape[:2]
    bmask = boundary_mask((H_img, W_img), load_boundary(cfg.BOUNDARY_JSON, cfg.BOUNDARY_SCALE))

    H_room2img = np.load(cfg.HOMO / "H_room2img.npy")
    sh = 200
    hw, hh = int(cfg.ROOM["X"]*sh), int(cfg.ROOM["Y"]*sh)
    E_hi = cv2.GaussianBlur(cv2.resize(np.clip(E, 0, None), (hw, hh), interpolation=cv2.INTER_CUBIC),
                            (25, 25), 0)
    E_hi *= cv2.GaussianBlur(cv2.resize(_in, (hw, hh), interpolation=cv2.INTER_NEAREST), (25, 25), 0)
    M = H_room2img @ np.array([[1/sh, 0, 0], [0, 1/sh, 0], [0, 0, 1.0]], float)
    E_img = cv2.warpPerspective(E_hi, M, (W_img, H_img), flags=cv2.INTER_LINEAR,
                                borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    E_img = np.maximum(E_img, 0)*bmask

    n = np.clip((E_img-VMIN)/(VMAX-VMIN), 0, 1)
    val = {"linear": n, "sqrt": np.sqrt(n), "log": np.log10(1+99*n)/2}[mapping]
    img = day*dim + cv2.GaussianBlur(val, (0, 0), 6)[..., None]*WARM_LIGHT*gain

    if self_glow and points:
        glow = np.zeros((H_img, W_img), np.float32)
        core = np.zeros((H_img, W_img), np.float32)
        seg_groups = {}
        for p in cfg.ANN.get("points", []):
            if p.get("seg") and p.get("seg_id"):
                seg_groups.setdefault(p["seg_id"], []).append(p)
        paired_ids = {sid for sid, g in seg_groups.items()
                      if any(p.get("seg_role") == "start" for p in g)
                      and any(p.get("seg_role") == "end" for p in g)}
        for pt in points:
            code, x, y = pt[:3]
            meta = pt[4] if len(pt) > 4 and isinstance(pt[4], dict) else {}
            shape = meta.get("emit_shape", "point")
            if shape == "line" and meta.get("seg_id") in paired_ids:
                continue  # 完整灯带由下方起终点线段绘制，旧单点仍按点兼容
            t = code.split("-")[0]
            spec = GLOW_SPEC.get(t, dict(r=7, gain=1.0))
            watt = float(meta.get("watt", cfg.FIXTURE_TYPES.get(t, {}).get("watt", 6)))
            intensity = float(np.sqrt(watt/15.0)*spec["gain"])
            center = (int(round(x)), int(round(y)))
            if shape == "area":
                nodes = np.round(np.asarray(meta.get("area_nodes", []), float)).astype(np.int32)
                if len(nodes) >= 3:
                    cv2.fillPoly(glow, [nodes], intensity, cv2.LINE_AA)
                    cv2.fillPoly(core, [nodes], intensity*0.75, cv2.LINE_AA)
                continue
            if shape == "ring":
                rx = max(2, int(round(meta.get("ring_rx", 48*cfg.IMG_SCALE))))
                ry = max(2, int(round(meta.get("ring_ry", 48*cfg.IMG_SCALE))))
                cv2.ellipse(glow, center, (rx, ry), 0, 0, 360, intensity, 7, cv2.LINE_AA)
                cv2.ellipse(core, center, (rx, ry), 0, 0, 360, intensity, 2, cv2.LINE_AA)
            else:
                cv2.circle(glow, center, spec["r"], intensity, -1, cv2.LINE_AA)
        # 灯带是条形约束：使用标注起终点，不再只在段中点画一个光点。
        for a, b in strip_segments(cfg.ANN.get("points", []), cfg.IMG_SCALE):
            pa, pb = tuple(np.round(a).astype(int)), tuple(np.round(b).astype(int))
            cv2.line(glow, pa, pb, 1.0, 9, cv2.LINE_AA)
            cv2.line(core, pa, pb, 0.65, 2, cv2.LINE_AA)
        img = (img + cv2.GaussianBlur(glow, (0, 0), 7)[..., None]*WARM_LIGHT
               + core[..., None]*WARM_LIGHT*0.45)

    out = np.clip(img, 0, 255).astype(np.uint8)
    out_path = out_path or str(cfg.OUT_COND)  # 条件图仅内部使用（AI 生图引导），不交付
    Image.fromarray(out).save(out_path)
    print(out_path, os.path.getsize(out_path))
    return out_path


def _smooth_fields(E, room_x, room_y, inside=None):
    """高分辨率上采样 + 高斯平滑 → (热力 RGBA, 平滑照度场, 两个分辨率)。
    E 中 NaN = 轮廓外：参与平滑前填 0，并用 inside 遮罩衰减 alpha，避免轮廓外伪彩。"""
    valid = np.isfinite(E)
    Ec = np.clip(np.where(valid, E, 0.0), 0, VMAX)
    sh, sc = 200, 400
    hw, hh = int(room_x*sh), int(room_y*sh)
    cw, ch = int(room_x*sc), int(room_y*sc)
    cmap = plt.get_cmap("plasma")
    E_heat = cv2.GaussianBlur(cv2.resize(Ec, (hw, hh), interpolation=cv2.INTER_CUBIC), (25, 25), 0)
    En = np.clip((E_heat-VMIN)/(VMAX-VMIN), 0, 1)
    rgba = (cmap(En)*255).astype(np.uint8)
    rgba[..., 3] = (np.clip(En*1.42, 0, 0.70)*255).astype(np.uint8)
    if inside is not None:
        m = cv2.GaussianBlur(cv2.resize(inside.astype(np.float32), (hw, hh),
                                        interpolation=cv2.INTER_NEAREST), (25, 25), 0)
        rgba[..., 3] = (rgba[..., 3].astype(np.float32)*np.clip(m, 0, 1)).astype(np.uint8)
        mc = cv2.resize(inside.astype(np.float32), (cw, ch), interpolation=cv2.INTER_NEAREST) > 0.5
    else:
        mc = np.ones((ch, cw), bool)
    E_cont = cv2.GaussianBlur(cv2.resize(Ec, (cw, ch), interpolation=cv2.INTER_CUBIC), (51, 51), 0)
    E_cont = np.where(mc, E_cont, np.nan)
    return rgba, E_cont, (sh, sc), (cw, ch)


def _smooth_contour_canvas(E_cont, cw, ch):
    """阈值→形态学平滑→轮廓提取→抗锯齿绘制（消除锯齿的关键路径）。"""
    canvas = np.zeros((ch, cw, 4), np.uint8)
    for thr, col, lw in CONTOUR_SPECS:
        mask = (E_cont >= thr).astype(np.uint8)*255
        mask = cv2.GaussianBlur(mask, (15, 15), 0)
        _, mask = cv2.threshold(mask, 127, 255, cv2.THRESH_BINARY)
        cnts, _ = cv2.findContours(mask, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
        keep = [cv2.approxPolyDP(c, 1.2, True) for c in cnts if cv2.arcLength(c, True) > 90]
        cv2.drawContours(canvas, keep, -1, (*col, 255), lw, lineType=cv2.LINE_AA)
    return canvas


def render_illuminance(cfg, out_path=None, E=None):
    """照度计算图（竖版）：上平面热力图 / 下图例，单栏竖排。
    夜景叠加仍在后台完成（warp/融合照算，供内部核对），但不进交付图。"""
    work = str(cfg.WORK)
    E = np.load(f"{work}/E_ab2.npy") if E is None else E
    inside = np.load(f"{work}/inside.npy") if os.path.exists(f"{work}/inside.npy") else None
    H_room2img = np.load(cfg.HOMO / "H_room2img.npy")
    night = np.array(Image.open(cfg.NIGHT_IMG).convert("RGB"))
    H_img, W_img = night.shape[:2]
    boundary, boundary_smooth = load_boundary_spec(cfg.BOUNDARY_JSON, cfg.BOUNDARY_SCALE)

    rgba, E_cont, (_, sc), (cw, ch) = _smooth_fields(E, cfg.ROOM["X"], cfg.ROOM["Y"], inside)
    M_heat = H_room2img @ np.array([[1/200, 0, 0], [0, 1/200, 0], [0, 0, 1.0]], float)
    warp_heat = cv2.warpPerspective(rgba, M_heat, (W_img, H_img),
                                    flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    canvas = _smooth_contour_canvas(E_cont, cw, ch)
    M_cont = H_room2img @ np.array([[1/sc, 0, 0], [0, 1/sc, 0], [0, 0, 1.0]], float)
    warp_cont = cv2.warpPerspective(canvas, M_cont, (W_img, H_img),
                                    flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    warp_cont = cv2.GaussianBlur(warp_cont, (3, 3), 0)

    # —— 后台叠加（不显示）：照度场 × 夜景底图融合，供内部核对投影对位 ——
    bmask = boundary_mask((H_img, W_img), boundary)[..., None]
    ov = night.astype(np.float32)*0.82
    a = (warp_heat[..., 3:4].astype(np.float32)/255)*bmask
    ov = ov*(1-a) + warp_heat[..., :3].astype(np.float32)*a
    ca = (warp_cont[..., 3:4].astype(np.float32)/255)*bmask
    ov = ov*(1-ca) + warp_cont[..., :3].astype(np.float32)*ca
    ov = np.clip(ov, 0, 255).astype(np.uint8)
    ov = dashed_path(ov, boundary_path(boundary, boundary_smooth, 24), (255, 255, 255), 3, 18, 12, True)

    cmap = plt.get_cmap("plasma")
    # 竖版单栏：两段高度按内容真实长宽比推算，避免拉伸变形
    W_in = 20.0
    usable = W_in*0.94                       # left=0.03, right=0.97
    h_plan = usable*(cfg.ROOM["X"]+0.3)/(cfg.ROOM["Y"]+0.3)   # 俯视波段已转 90°：宽=Y 高=X
    h_leg  = 3.0
    top_m, bot_m, gap = 0.62, 0.35, 0.95
    H_in = h_plan + h_leg + gap + top_m + bot_m
    fig = plt.figure(figsize=(W_in, H_in), dpi=100, facecolor="black")
    gs = fig.add_gridspec(2, 1, left=0.03, right=0.97,
                          top=1 - top_m/H_in, bottom=bot_m/H_in,
                          height_ratios=[h_plan, h_leg],
                          hspace=gap/((h_plan + h_leg)/2))
    axp = fig.add_subplot(gs[0, 0], facecolor="black")
    Xmax, Ymax = cfg.ROOM["X"], cfg.ROOM["Y"]
    cmap.set_bad((0, 0, 0, 0))                     # 轮廓外（NaN）透明 → 黑底
    # 显示旋转 90°：(x,y)→(Ymax−y, x)，北向在左、东墙在上，与 22.pdf 平面朝向一致
    E_disp = E_cont.T[:, ::-1]
    axp.imshow(E_disp, extent=[0, Ymax, 0, Xmax], origin="lower",
               cmap=cmap, norm=Normalize(VMIN, VMAX), aspect="equal", interpolation="bilinear")
    for (thr, col, _), c, lw in zip(CONTOUR_SPECS,
                                    [(0, 1, 1), (0, 0.9, 0.45), "white"], [1.4, 1.5, 1.4]):
        axp.contour(np.linspace(0, Ymax, ch), np.linspace(0, Xmax, cw),
                    np.nan_to_num(E_disp), levels=[thr], colors=[c], linewidths=lw)
    rot = lambda P: np.column_stack([Ymax - np.asarray(P, float)[:, 1],
                                     np.asarray(P, float)[:, 0]])
    poly_d = rot(cfg.POLY)                         # 铺位线轮廓（22.pdf 红虚线）
    axp.plot(np.r_[poly_d[:, 0], poly_d[0, 0]], np.r_[poly_d[:, 1], poly_d[0, 1]],
             color="white", lw=1.3, alpha=.9)
    for fp in getattr(cfg, "FURN_PLOTS", []):      # 展台/家具精确轮廓（虚线）
        fd = rot(np.asarray(fp, float))
        fd = np.vstack([fd, fd[0]])
        axp.plot(fd[:, 0], fd[:, 1], color=(0.72, 0.88, 1.0), lw=0.8, ls=(0, (4, 3)), alpha=.8)
    for wl in getattr(cfg, "FURN_WALLS", []):      # 内部隔断（实线）
        wd = rot(np.asarray(wl, float))
        axp.plot(wd[:, 0], wd[:, 1], color="white", lw=1.0, alpha=.8)
    axp.set_title(f"① 平面照度分布（俯视 · 计算面 z={cfg.SENSOR_Z}m · 空间边界轮廓 · 与平面同向）",
                  color="white", fontsize=19, fontproperties=font_bold, loc="left", pad=12)
    axp.set_xlim(-0.15, Ymax+0.15); axp.set_ylim(-0.15, Xmax+0.15)
    axp.axis("off")

    axl = fig.add_subplot(gs[1, 0], facecolor="black")
    axl.axis("off")
    axl.set_title("② 图例", color="white", fontsize=18, fontproperties=font_bold, loc="left", pad=4)
    for (thr, col, _), yy in zip(CONTOUR_SPECS, [0.86, 0.70, 0.54]):
        axl.plot([0.03, 0.10], [yy, yy], color=tuple(np.array(col)/255), lw=3, transform=axl.transAxes)
        axl.text(0.115, yy, f"{thr} lux 等照度线", color="white", fontsize=13,
                 fontproperties=font_reg, va="center", transform=axl.transAxes)
    axl.plot([0.03, 0.10], [0.40, 0.40], color="white", lw=2.2, ls=(0, (5, 4)), transform=axl.transAxes)
    axl.text(0.115, 0.40, "空间边界（店铺线/户内轮廓）", color="white", fontsize=13,
             fontproperties=font_reg, va="center", transform=axl.transAxes)
    axl.plot([0.03, 0.10], [0.26, 0.26], color=(0.72, 0.88, 1.0), lw=1.6, ls=(0, (4, 3)),
             transform=axl.transAxes)
    axl.text(0.115, 0.26, "展台/家具轮廓（按平面图）", color="white", fontsize=13,
             fontproperties=font_reg, va="center", transform=axl.transAxes)
    axl.text(0.03, 0.08, "白实线=入口内部隔断；统计分区框已隐藏", color=(1.0, .62, .25),
             fontsize=11.5, fontproperties=font_reg, transform=axl.transAxes)
    cax = axl.inset_axes([0.52, 0.42, 0.42, 0.16])
    cb = matplotlib.colorbar.Colorbar(cax, ScalarMappable(norm=Normalize(VMIN, VMAX), cmap=cmap),
                                      orientation="horizontal")
    cb.set_ticks([60, 500, 1000, 1500, 2000, 2500, 3000])
    cb.set_ticklabels(["0", "500", "1000", "1500", "2000", "2500", "3000+"])
    cb.ax.xaxis.set_tick_params(color="white", labelcolor="white", labelsize=11)
    cb.outline.set_edgecolor((.4, .4, .4))
    axl.text(0.52, 0.72, "照度色标（lux）", color="white", fontsize=13,
             fontproperties=font_bold, transform=axl.transAxes)
    axl.text(0.52, 0.24, "伪彩仅显示 ≥60 lux 区域", color=(.7, .7, .7), fontsize=11.5,
             fontproperties=font_reg, transform=axl.transAxes)

    out_path = out_path or str(cfg.OUT_ILLUM)
    fig.savefig(out_path, facecolor="black", dpi=100)
    plt.close(fig)
    Image.open(out_path).convert("RGB").save(out_path)
    print(out_path, os.path.getsize(out_path))
    return out_path


def render_analysis(cfg, points, out_path=None, dim=0.88):
    """灯具分析图：夜景底图 + 白色虚线边界 + 橙色标记（实心=已识别，空心=建议增补）。

    points: [(code, x, y, proposed), ...] 图像像素坐标（仅边界内灯具）。
    """
    night = np.array(Image.open(cfg.NIGHT_IMG).convert("RGB"))
    img = np.clip(night.astype(np.float32)*dim, 0, 255).astype(np.uint8)
    img = cv2.cvtColor(img, cv2.COLOR_RGB2BGR)
    boundary, boundary_smooth = load_boundary_spec(cfg.BOUNDARY_JSON, cfg.BOUNDARY_SCALE)
    img = dashed_path(img, boundary_path(boundary, boundary_smooth, 24),
                      (255, 255, 255), 5, 30, 20, True)
    for a, b in strip_segments(cfg.ANN.get("points", []), cfg.IMG_SCALE):
        img = dashed_path(img, np.vstack([a, b]), MARKER_COLOR[::-1], 3, 18, 12, False)

    for i, pt in enumerate(points):
        code, x, y, proposed = pt[:4]
        meta = pt[4] if len(pt) > 4 and isinstance(pt[4], dict) else {}
        x, y = int(round(x)), int(round(y))
        shape = meta.get("emit_shape", "point")
        if shape == "area":
            nodes = np.round(np.asarray(meta.get("area_nodes", []), float)).astype(np.int32)
            if len(nodes) >= 3:
                overlay = img.copy()
                cv2.fillPoly(overlay, [nodes], MARKER_COLOR[::-1], cv2.LINE_AA)
                img = cv2.addWeighted(overlay, 0.28 if not proposed else 0.16, img, 0.72 if not proposed else 0.84, 0)
                if proposed:
                    img = dashed_path(img, nodes, MARKER_COLOR[::-1], 3, 18, 12, True)
                else:
                    cv2.polylines(img, [nodes], True, MARKER_COLOR[::-1], 3, cv2.LINE_AA)
        elif shape == "ring":
            rx = max(2, int(round(meta.get("ring_rx", 48*cfg.IMG_SCALE))))
            ry = max(2, int(round(meta.get("ring_ry", 48*cfg.IMG_SCALE))))
            cv2.ellipse(img, (x, y), (rx, ry), 0, 0, 360,
                        MARKER_COLOR[::-1], 3, cv2.LINE_AA)
        if shape != "area":
            if proposed:
                cv2.circle(img, (x, y), 8, MARKER_COLOR[::-1], 2, cv2.LINE_AA)      # 空心
            else:
                cv2.circle(img, (x, y), 6, MARKER_COLOR[::-1], -1, cv2.LINE_AA)     # 实心
        # 标签：上方左右交替，避免互相遮挡；细引导线连接
        side = -1 if i % 2 == 0 else 1
        lx, ly = x + side*34, y - 22
        cv2.line(img, (x, y), (lx, ly+6), (255, 255, 255), 1, cv2.LINE_AA)
        put_text_halo(img, code, (lx-14, ly), scale=0.52, color=(255, 255, 255), thickness=1)

    put_text_halo(img, "FILLED = identified    HOLLOW = proposed", (24, img.shape[0]-24),
                  scale=0.55, color=(255, 255, 255), thickness=1)
    img = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    out_path = out_path or str(cfg.OUT_ANALYSIS)
    Image.fromarray(img).save(out_path)
    print(out_path, os.path.getsize(out_path))
    return out_path
