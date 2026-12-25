# -*- coding: utf-8 -*-
"""平面图解析：PDF 红色虚线边界提取 + 比例尺标定 + 标注台底图渲染。

用法：
  python3 parse_plan.py <平面.pdf> --area 30 --out <项目目录>   # 提取边界+定比例+出底图
  python3 parse_plan.py <平面.pdf> --area 30 --scale 0.008232 --out <项目目录>  # 手动指定比例(米/pt)
  python3 parse_plan.py render <项目目录>                        # plan_model 更新后重出底图

比例尺规则（与用户约定）：图上能读到尺寸标注时优先用尺寸定比例（--scale），
面积输入做校验；读不到尺寸时用面积反推 s=sqrt(area_m2/轮廓面积pt²)。
输出：plan_model.json（poly 米制轮廓，furniture 由 agent 看图补全）、
      plan_base.png（标注台底图）、plan_geo.json（底图 px↔米 映射，标注台打相机用）。
注意：本脚本只提取红色虚线边界；家具、隔断、圆弧墙等由 agent 读图后写入 plan_model.json
（家具格式：box[[x0,y0],[x1,y1]] / corners[[x,y]...] / c[x,y]+r，均带 h 高度米）。
"""
import json
import os
import sys
from pathlib import Path

import numpy as np


def extract_red_dash_poly(pdf_path, simplify_tol=4.0):
    """红色填充短划线 → 质心最近邻排序 → shapely 简化 → (N,2) pt 坐标。"""
    import fitz
    from shapely.geometry import Polygon
    doc = fitz.open(pdf_path)
    cents = []
    for page in doc:
        for d in page.get_drawings():
            fc = d.get("fill")
            if not fc:
                continue
            r, g, b = fc[:3]
            if r > 0.7 and g < 0.45 and b < 0.45:
                rect = d["rect"]
                if rect.width < 60 and rect.height < 60:  # 短划线小段，排除大块红填充
                    cents.append([(rect.x0+rect.x1)/2, (rect.y0+rect.y1)/2])
    if len(cents) < 8:
        raise RuntimeError(f"红色虚线提取失败（仅 {len(cents)} 段）：请人工读图描绘 poly")
    pts = np.array(cents)
    # 最近邻排序（从最左下点起）
    start = int(np.argmin(pts[:, 0]+pts[:, 1]))
    order = [start]
    used = {start}
    for _ in range(len(pts)-1):
        last = pts[order[-1]]
        d = np.linalg.norm(pts-last, axis=1)
        d[list(used)] = np.inf
        nxt = int(np.argmin(d))
        order.append(nxt)
        used.add(nxt)
    poly = Polygon(pts[order]).simplify(simplify_tol)
    xy = np.array(poly.exterior.coords[:-1])
    return xy


def finalize_plan_model(poly_pt, area_m2, scale=None):
    """pt 轮廓 → 米制、原点移到左下、逆时针；面积校验。"""
    s = scale or float(np.sqrt(area_m2/abs(_signed_area(poly_pt))))
    xy = poly_pt*s
    xy[:, 1] = -xy[:, 1]           # PDF y 向下 → 模型 y 向上
    xy -= xy.min(axis=0)
    if _signed_area(xy) < 0:
        xy = xy[::-1]
    area = abs(_signed_area(xy))
    return xy, s, area


def _signed_area(xy):
    x, y = xy[:, 0], xy[:, 1]
    return 0.5*float(np.sum(x*np.roll(y, -1)-np.roll(x, -1)*y))


def render_plan_base(project_dir, px_per_m=150, margin=70):
    """按 plan_model.json 渲染标注台底图 + plan_geo.json（px↔米映射）。"""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.font_manager import FontProperties
    pd = Path(project_dir)
    pm = json.load(open(pd/"plan_model.json"))
    poly = np.asarray(pm["poly"], float)
    W = poly[:, 0].max()+0.3
    H = poly[:, 1].max()+0.3
    font_path = os.environ.get("ATELIER_CJK_FONT", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc")
    font = FontProperties(fname=font_path) if os.path.isfile(font_path) else FontProperties(family=["Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "sans-serif"])
    fig, ax = plt.subplots(figsize=((W*px_per_m+2*margin)/100, (H*px_per_m+2*margin)/100), dpi=100)
    ax.set_facecolor("#f7f5f1")
    fig.patch.set_facecolor("#f7f5f1")
    for gx in np.arange(0, W+0.5, 0.5):
        ax.plot([gx, gx], [0, H], color="#e2ddd4", lw=0.5, zorder=0)
    for gy in np.arange(0, H+0.5, 0.5):
        ax.plot([0, W], [gy, gy], color="#e2ddd4", lw=0.5, zorder=0)
    ax.plot(np.r_[poly[:, 0], poly[0, 0]], np.r_[poly[:, 1], poly[0, 1]],
            color="#b0342c", lw=2.0, ls=(0, (6, 3)))
    for name, f in pm.get("furniture", {}).items():
        if "corners" in f:
            q = np.array(f["corners"])
        elif "box" in f:
            (x0, y0), (x1, y1) = f["box"]
            q = np.array([(x0, y0), (x1, y0), (x1, y1), (x0, y1)])
        else:
            cx, cy = f["c"]
            q = np.array([(cx+f["r"]*np.cos(a), cy+f["r"]*np.sin(a))
                          for a in np.linspace(0, 2*np.pi, 24, endpoint=False)])
        q = np.vstack([q, q[0]])
        ax.plot(q[:, 0], q[:, 1], color="#4a4640", lw=1.2)
        ax.text(q[:, 0].mean(), q[:, 1].mean(), name, fontsize=7, color="#6a645c",
                ha="center", fontproperties=font)
    for x0, y0, x1, y1, _h in pm.get("interior_walls", []):
        ax.plot([x0, x1], [y0, y1], color="#2a2622", lw=2.5)
    # 坐标轴范围必须严格 [0,W]×[0,H]：plan_geo.json 的 px↔米映射
    # （px=margin+x*px_per_m）依赖此约定，加任何 padding 都会破坏打相机精度
    ax.set_xlim(0, W)
    ax.set_ylim(0, H)
    ax.set_aspect("equal")
    ax.axis("off")
    fig.subplots_adjust(left=margin/(W*px_per_m+2*margin), right=1-margin/(W*px_per_m+2*margin),
                        top=1-margin/(H*px_per_m+2*margin), bottom=margin/(H*px_per_m+2*margin))
    out = pd/"plan_base.png"
    fig.savefig(out, dpi=100)
    plt.close(fig)
    # px ↔ 米 映射：px_x = margin + x*px_per_m；px_y = H_img - margin - y*px_per_m
    from PIL import Image
    iw, ih = Image.open(out).size
    geo = dict(px_per_m=px_per_m, margin=margin, img_w=iw, img_h=ih,
               world_w=W, world_h=H)
    json.dump(geo, open(pd/"plan_geo.json", "w"), ensure_ascii=False, indent=2)
    print(f"[plan] {out} ({iw}×{ih}) + plan_geo.json")
    return out


def main():
    if sys.argv[1] == "render":
        render_plan_base(sys.argv[2])
        return
    pdf = sys.argv[1]
    area = None
    scale = None
    out = None
    args = sys.argv[2:]
    if "--area" in args:
        area = float(args[args.index("--area")+1])
    if "--scale" in args:
        scale = float(args[args.index("--scale")+1])
    if "--out" in args:
        out = args[args.index("--out")+1]
    if not area and not scale:
        raise SystemExit("必须提供 --area（面积反推）或 --scale（尺寸标注定比例）")
    poly_pt = extract_red_dash_poly(pdf)
    xy, s, area_calc = finalize_plan_model(poly_pt, area or 0, scale)
    print(f"[scale] {s:.6f} m/pt；轮廓净面积 {area_calc:.2f} ㎡"
          + (f"（输入面积 {area} ㎡，注意租赁/套内口径差异）" if area else ""))
    pd = Path(out)
    pd.mkdir(parents=True, exist_ok=True)
    json.dump(dict(poly=[list(map(float, p)) for p in xy],
                   scale_m_per_pt=s, area_net_m2=area_calc,
                   furniture={}, interior_walls=[]),
              open(pd/"plan_model.json", "w"), ensure_ascii=False, indent=2)
    print(f"[plan] {pd/'plan_model.json'}（furniture/interior_walls 待 agent 读图补全）")
    render_plan_base(pd)


if __name__ == "__main__":
    main()
