# -*- coding: utf-8 -*-
"""IES (LM-63) 文件解析：提取总流明、峰值光强、光束角、输入功率。"""
import numpy as np


def parse_ies(path):
    """返回 dict(lumens, imax_cd, beam_deg, watt, n_vangs)。解析失败返回 None。"""
    try:
        p = parse_ies_full(path)
        prof = p["cd"].mean(axis=0)                 # 平均水平对称
        imax = float(prof.max())
        above = p["vangs"][prof >= imax/2]
        beam = float(2*above.max()) if len(above) else None  # 50% Imax 全角
        return dict(lumens=p["lumens"], imax_cd=imax, beam_deg=beam,
                    watt=p["watt"], n_vangs=len(p["vangs"]))
    except Exception:
        return None


def parse_ies_full(path):
    """完整解析：返回 dict(lumens, watt, vangs(np.array), cd(np.array n_h×n_v))。"""
    lines = [l.strip() for l in open(path, encoding="utf-8", errors="ignore")]
    i = next(k for k, l in enumerate(lines) if l.upper().startswith("TILT"))
    if lines[i].split("=")[1].strip().upper() == "INCLUDE":
        i += 5
    i += 1
    head = lines[i].split()
    lumens = float(head[1]); n_v, n_h = int(head[3]), int(head[4])
    watt = float(lines[i+1].split()[2])
    nums = []
    j = i + 2
    while len(nums) < n_v + n_h + n_v*n_h and j < len(lines):
        nums += [float(x) for x in lines[j].split()]
        j += 1
    vangs = np.array(nums[:n_v])
    cd = np.array(nums[n_v+n_h: n_v+n_h+n_v*n_h]).reshape(n_h, n_v)
    return dict(lumens=lumens, watt=watt, vangs=vangs, cd=cd)


def ies_to_flatcorr_dat(ies_path, dat_path):
    """真实 IES → flatcorr 一维 dat（dat = cd/179，与 ies2rad 对合成 IES 的约定一致，
    保证 R=100 标定值全链路通用）。非对称配光对水平面取平均（灯下直照场景足够）。
    返回 (Imax_cd, beam_deg)。"""
    p = parse_ies_full(ies_path)
    prof = p["cd"].mean(axis=0)          # 水平面平均 → 轴对称
    vangs, vals = p["vangs"], prof/179.0
    n = len(vangs)
    with open(dat_path, "w") as f:
        f.write(f"1\n0 0 {n-1}\n")
        f.write("\t".join(f"{a:g}" for a in vangs) + "\n\n")
        f.write("\t".join(f"{v:.6g}" for v in vals) + "\n")
    imax = float(prof.max())
    above = vangs[prof >= imax/2]
    return imax, float(2*above.max()) if len(above) else None


if __name__ == "__main__":
    import sys, json
    print(json.dumps(parse_ies(sys.argv[1]), ensure_ascii=False))
