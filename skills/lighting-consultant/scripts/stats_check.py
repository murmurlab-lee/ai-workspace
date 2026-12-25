# -*- coding: utf-8 -*-
"""计算后自检 + 标准对照 + 灯具表生成。

用法：python3 stats_check.py <项目目录>
输入：项目目录内 work/E_ab2.npy、work/stats.json、resolved/fixtures_resolved.json、
      project.json、plan_model.json、灯光标注_*.json
输出：out/灯具表_<项目>_<视角>.md（灯具表+照度摘要+标准对照+免责声明），终端打印自检清单。
"""
import json
import sys
from pathlib import Path

import numpy as np
from matplotlib.path import Path as MplPath

ASSETS = Path(__file__).parent.parent/"assets"


def furniture_mask(cfg_poly_pts, furniture, shape):
    gx, gy = cfg_poly_pts
    pts = np.column_stack([gx.ravel(), gy.ravel()])
    m = np.zeros(len(pts), bool)
    for f in furniture.values():
        if f.get("h", 1) < 0.2:
            continue
        if "corners" in f:
            q = f["corners"]
        elif "box" in f:
            (x0, y0), (x1, y1) = f["box"]
            q = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        else:
            cx, cy = f["c"]
            q = [(cx+f["r"]*np.cos(a), cy+f["r"]*np.sin(a))
                 for a in np.linspace(0, 2*np.pi, 24, endpoint=False)]
        m |= MplPath(q).contains_points(pts)
    return m.reshape(shape)


def main():
    pd = Path(sys.argv[1])
    proj = json.load(open(pd/"project.json"))
    pm = json.load(open(pd/"plan_model.json"))
    res = json.load(open(pd/"resolved"/"fixtures_resolved.json"))
    areas = res.get("areas", [])
    stats = json.load(open(pd/"work"/"stats.json"))
    standards = json.load(open(ASSETS/"standards.json"))
    presets = {p["code"]: p for p in json.load(open(ASSETS/"fixture_presets.json"))["presets"]}
    # 与 project_config 同一选择规则，避免计算用新标注、灯具表却读到旧文件。
    cands = sorted(pd.glob("灯光标注_*.json"), key=lambda p: p.stat().st_mtime)
    orig = [p for p in cands if not p.stem.endswith("_fitted")]
    ann = json.load(open((orig or cands)[-1]))
    type_names = {}
    for p in ann["points"]:
        prefix = p["code"].split("-")[0]
        type_names.setdefault(prefix, "灯带" if prefix == "L3" else p.get("type", ""))
    for a in ann.get("area_sources", []):
        prefix = a.get("code", "L12").split("-")[0]
        type_names.setdefault(prefix, "面光源")

    E = np.load(pd/"work"/"E_ab2.npy")
    gx = np.load(pd/"work"/"gx.npy")
    gy = np.load(pd/"work"/"gy.npy")
    inside = np.load(pd/"work"/"inside.npy")
    uf = furniture_mask((gx, gy), pm.get("furniture", {}), E.shape)
    circ = inside & ~uf
    e_circ = E[circ]

    # ---------- 自检清单 ----------
    print("===== 自检 =====")
    area_net = pm.get("area_net_m2") or abs(0.5*np.sum(
        np.array(pm["poly"])[:, 0]*np.roll(np.array(pm["poly"])[:, 1], -1)
        - np.roll(np.array(pm["poly"])[:, 0], -1)*np.array(pm["poly"])[:, 1]))
    print(f"① 面积：净 {area_net:.1f} ㎡ / 输入 {proj.get('area_m2')} ㎡（口径差异已在表内声明）")
    group_count = sum(float(f[5]) if len(f) > 5 else 1.0 for f in res["fixtures"])+len(areas)
    print(f"② 灯具落位 {group_count:g} 组（发光节点 {len(res['fixtures'])} 个 + 面光源 {len(areas)} 组），"
          f"分析图标签 {len(res['points'])} 个（组数与标签应一致）")
    poly_path = MplPath(np.asarray(pm["poly"]))
    def area_is_inside(a):
        c = a.get("center_world") or np.asarray(a["nodes"], float).mean(axis=0).tolist()
        return bool(poly_path.contains_point((c[0], c[1])))
    areas_in = [a for a in areas if area_is_inside(a)]
    total_w = sum(res["fixture_types"][f[0]]["watt"]*(float(f[5]) if len(f) > 5 else 1.0)
                  for f in res["fixtures"] if poly_path.contains_point((f[1], f[2]))) \
              + sum(float(a["watt"]) for a in areas_in)  # 面光源按质心归组，界内整组计入 LPD
    lpd = total_w/area_net
    print(f"③ 总功率 {total_w} W，LPD = {lpd:.1f} W/㎡")
    p5 = float(np.percentile(e_circ, 5))
    print(f"④ 通行区 P5 = {p5:.1f} lx（疏散底线 3.0 lx，应远超）")

    # ---------- 灯具表 ----------
    tag = proj.get("view_tag", "视角1")
    groups = {}
    for f in res["fixtures"]:
        prefix = f[0].rstrip("bcdefghij")
        sc = float(f[5]) if len(f) > 5 else 1.0
        g = groups.setdefault(prefix, dict(n=0.0, n_in=0.0, watt=res["fixture_types"][f[0]]["watt"],
                                           beam=res["fixture_types"][f[0]]["beam"]))
        g["n"] += sc
        g["n_in"] += sc*int(poly_path.contains_point((f[1], f[2])))

    lines = [f"# 灯具表\n",
             f"**项目：** {proj['name']}（{proj.get('space_type', '商店')} · "
             f"输入面积 {proj.get('area_m2')}㎡ / 净面积 {area_net:.1f}㎡ · "
             f"{proj.get('cct', 3000)}K · 层高 {proj.get('height_m')}m）",
             f"**视角：** {tag}（按网页标注台确认结果复算）\n",
             "| 编号 | 名称 | 功率 | 数量（界内/总） | 总功率 | 参考（雷士型号） | 备注 |",
             "| --- | --- | --- | --- | --- | --- | --- |"]
    for prefix, g in groups.items():
        pr = presets.get(prefix, {})
        w = g["watt"]
        note = f"{proj.get('cct', 3000)}K，{g['beam']}°"
        if g["n"] > g["n_in"]:
            note += "；边界外为公区灯具，仅参与光场不计价"
        lines.append(f"| {prefix} | {type_names.get(prefix, pr.get('type', ''))} | {w} W/组 | "
                     f"{g['n_in']:g} / {g['n']:g} 组 | {w*g['n_in']:g} W | {pr.get('nvc_ref', '—')} | {note} |")
    for prefix in sorted({str(a.get("code", "L12")).split("-")[0] for a in areas}):
        aa = [a for a in areas if str(a.get("code", "L12")).split("-")[0] == prefix]
        aa_in = [a for a in aa if area_is_inside(a)]
        pr = presets.get(prefix, {})
        note = "均匀单面发光；面积、功率密度和方向见面光源明细"
        if len(aa) > len(aa_in):
            note += "；界外组仅参与光场，按质心归组不计界内功率"
        lines.append(f"| {prefix} | {type_names.get(prefix, pr.get('type', '面光源'))} | 按明细 | "
                     f"{len(aa_in)} / {len(aa)} 组 | {sum(float(a['watt']) for a in aa_in):g} W | "
                     f"{pr.get('nvc_ref', '—')} | {note} |")
    lines.append(f"|  |  |  | **界内总功率** | **{total_w:g} W** |  |  |")
    if areas:
        lines += ["\n## 面光源明细\n",
                  "| 编号 | 安装类型 | 实际面积 | 功率密度 | 总功率 | 色温 | 发光方向 |",
                  "| --- | --- | --- | --- | --- | --- | --- |"]
        for a in areas:
            surface = "墙面屏幕" if a.get("surface") == "wall" else "天花软膜"
            normal = a.get("normal", [0, 0, -1])
            direction = "向下" if a.get("surface") != "wall" else \
                f"朝室内（法向 {normal[0]:.2f}, {normal[1]:.2f}, 0）"
            lines.append(f"| {a['code']} | {surface} | {a['area_m2']:.3f} ㎡ | "
                         f"{a['watt_per_m2']:.1f} W/㎡ | {a['watt']:.2f} W | "
                         f"{a.get('cct', proj.get('cct', 3000)):g}K | {direction} |")
        lines.append("\n*面光源按一个闭合多边形一组统计，内部三角面仅为计算细分，不重复计数量或功率。*")

    lines += ["\n**备注：**",
              "1. 灯具数量和功率为图像识别 + 标注确认后的方案级等效值，最终以现场复核为准。",
              "2. “参考”列为雷士对应系列的选型建议，非原设计指定品牌。",
              "3. 灯带实际长度、驱动功率和调光方式需由现场测量确认。",
              "4. 需为灯具配符合要求的电器（LED 配驱动/变压器），由承包方提供。",
              "5. 面光源按均匀朗伯发光近似；屏幕动态内容、软膜透光率和实际驱动功率需在深化阶段复核。\n",
              f"## 照度计算摘要（Radiance，ab=2，计算面 z={proj.get('sensor_z', 0.9)}m）\n",
              "| 分区 | 平均照度 | 最大照度 |", "| --- | --- | --- |"]
    for name, v in stats["abs"]["2"].items():
        if isinstance(v, dict) and "avg" in v:
            if name == "对比度":
                lines.append(f"| 展品区/环境区对比度 | {v['avg']:.2f}:1 | — |")
            else:
                lines.append(f"| {name} | {v['avg']:.0f} lx | {v.get('max', 0):.0f} lx |")
    lines += [f"| 通行区（剔家具遮挡） | 均值 {e_circ.mean():.0f} lx / 中位 "
              f"{np.percentile(e_circ, 50):.0f} lx | P5={p5:.0f} lx |",
              "\n*注：个别最大值为传感器贴近光源的工程尖峰，非人视位置实际照度，评价以平均值为准。*\n",
              "## 标准对照\n", "| 对标项 | 标准值 | 本方案计算值 | 判定 |", "| --- | --- | --- | --- |"]
    sp = standards["spaces"].get(proj.get("space_type", "商店"), standards["spaces"]["商店"])
    for row in sp["rows"][:3]:
        judge = "达到" if e_circ.mean() >= row["lx"] else "低于（重点照明方案需按设计意图说明）"
        lines.append(f"| {row['name']} | {row['lx']} lx @{row['plane']} | "
                     f"通行区均值 {e_circ.mean():.0f} lx / 中位 {np.percentile(e_circ, 50):.0f} lx | {judge} |")
    lines.append(f"| 疏散照明安全底线 | 人员密集场所 ≥3.0 lx（{standards['egress']['source']}） | "
                 f"通行区 P5={p5:.1f} lx | {'✓ 远超' if p5 >= 3 else '✗ 需复核'} |")
    for lname, limit in sp.get("lpd_limit", {}).items():
        lines.append(f"| LPD（{lname}） | ≤{limit} W/㎡ | {lpd:.1f} W/㎡ | "
                     f"{'✓' if lpd <= limit else '✗ 超限'} |")
    lines += ["", f"**免责声明：** {standards['disclaimer']}"]
    out = pd/"out"/f"灯具表_{proj['name']}_{tag}.md"
    out.parent.mkdir(exist_ok=True)
    out.write_text("\n".join(lines), encoding="utf-8")
    print(f"\n[done] {out}")


if __name__ == "__main__":
    main()
