# -*- coding: utf-8 -*-
"""相机模型：平面(米) ↔ 效果图(像素) 投影/反投影 + 内参拟合 + 单应生成。

相机约定（与标注台 JS 完全一致，改一边必须同步另一边）：
  CAM = (cx, cy, cz, yaw_rad, pitch_rad, f, v0p)
  - (cx,cy,cz)：平面模型坐标系中的相机位置（米），cz=相机离地高度
  - yaw：0=朝 +y 方向，正值向 +x 偏转；pitch：正值=抬头
  - f：焦距（像素）；主点 = (W/2, v0p)，W=图像宽
  世界地平线在图像中的位置 v ≈ v0p + f·tan(pitch)；
  该线以上的像素射线抬头，无法与下方水平面（天花除外）相交。

标注台"打相机"流程：用户在平面上给定 (cx,cy,yaw)，滑块粗调 f/pitch/cz/v0p；
若有 ≥3 对对应点（平面点 ↔ 图像像素），用 fit_intrinsics 精拟合 f/pitch/cz。
"""
import json
import sys
from pathlib import Path

import numpy as np


def project_plan(P, cam, img_w=2048):
    """空间点 (...,3) → 图像像素 (u,v) 与深度 z。"""
    cx, cy, cz, th, ph, f, v0p = cam
    P = np.atleast_2d(np.asarray(P, float))
    d = P - np.array([cx, cy, cz])
    fw = np.array([np.sin(th)*np.cos(ph), np.cos(th)*np.cos(ph), np.sin(ph)])
    rt = np.array([np.cos(th), -np.sin(th), 0.0])
    up = np.array([-np.sin(th)*np.sin(ph), -np.cos(th)*np.sin(ph), np.cos(ph)])
    z = d @ fw
    z = np.where(np.abs(z) < 1e-9, 1e-9, z)
    u = img_w/2 + f*(d @ rt)/z
    v = v0p - f*(d @ up)/z
    return np.stack([u, v], 1), z


def pixel_ray(u, v, cam, img_w=2048):
    """像素 → (origin, unit_dir)。"""
    cx, cy, cz, th, ph, f, v0p = cam
    fw = np.array([np.sin(th)*np.cos(ph), np.cos(th)*np.cos(ph), np.sin(ph)])
    rt = np.array([np.cos(th), -np.sin(th), 0.0])
    up = np.array([-np.sin(th)*np.sin(ph), -np.cos(th)*np.sin(ph), np.cos(ph)])
    d = fw + ((u-img_w/2)/f)*rt - ((v-v0p)/f)*up
    return np.array([cx, cy, cz]), d/np.linalg.norm(d)


def unproject_to_plane(u, v, z, cam, img_w=2048):
    """像素 → 与水平面 z 的交点 (x,y)。射线背离平面时返回 None。

    注意：接近世界地平线的像素数值会发散（交点飞到几十米外），
    调用方必须做合理性检查（如交点距平面边界过远则走吸附兜底）。
    """
    o, d = pixel_ray(u, v, cam, img_w)
    if abs(d[2]) < 1e-9:
        return None
    t = (z - o[2])/d[2]
    if t < 0:
        return None
    P = o + t*d
    return float(P[0]), float(P[1])


def fit_intrinsics(correspondences, cx, cy, yaw_deg, img_w=2048,
                   cz0=1.6, pitch0=8.0, f0=1100.0, v0p=None):
    """对应点精拟合 (cz, pitch, f)；cx/cy/yaw 由用户在平面上给定，固定。

    correspondences: [((X,Y,Z)米, (u,v)像素), ...] ≥3 对，Z 常为 0（地面特征）。
    返回 (cam, rms_px)。scipy 不可用或拟合失败时返回初始值并打印警告。
    """
    v0p = img_w*0.18 if v0p is None else v0p  # 经验初值：主点偏上（室内仰视构图常见）
    P = np.array([c[0] for c in correspondences], float)
    UV = np.array([c[1] for c in correspondences], float)
    th0 = np.radians(yaw_deg)

    def residual(p):
        cam = (cx, cy, p[0], th0, np.radians(p[1]), p[2], v0p)
        uv, z = project_plan(P, cam, img_w)
        bad = z <= 0.05
        r = (uv - UV).ravel()
        if bad.any():  # 点跑到相机背后：重罚
            r = r + bad.repeat(2)*1e4
        return r

    try:
        from scipy.optimize import least_squares
        sol = least_squares(residual, [cz0, pitch0, f0],
                            bounds=([0.5, -35, 200], [3.5, 45, 6000]))
        cam = (cx, cy, float(sol.x[0]), th0, float(np.radians(sol.x[1])), float(sol.x[2]), v0p)
        rms = float(np.sqrt(np.mean(residual(sol.x)**2)))
        return cam, rms
    except Exception as e:
        print(f"[warn] 拟合失败({e})，使用初始内参")
        return (cx, cy, cz0, th0, np.radians(pitch0), f0, v0p), float("nan")


def cam_from_json(d):
    """标注台导出的 camera dict → CAM 元组（角度自动转弧度）。"""
    c = d["camera"]
    return (float(c["cx"]), float(c["cy"]), float(c["cz"]),
            np.radians(float(c["yaw_deg"])), np.radians(float(c["pitch_deg"])),
            float(c["f"]), float(c["v0p"]))


def cam_to_json(cam):
    cx, cy, cz, th, ph, f, v0p = cam
    return dict(cx=cx, cy=cy, cz=cz, yaw_deg=float(np.degrees(th)),
                pitch_deg=float(np.degrees(ph)), f=f, v0p=v0p)


def write_homography(cam, room, img_w, out_path, sensor_z=0.9):
    """由相机参数生成 z=sensor_z 平面 → 图像的精确单应（H_room2img.npy）。"""
    import cv2
    corners = [(0, 0), (room["X"], 0), (room["X"], room["Y"]), (0, room["Y"])]
    src = np.array(corners, np.float32)
    dst = np.array([project_plan([(X, Y, sensor_z)], cam, img_w)[0][0] for X, Y in corners],
                    np.float32)
    H_mat = cv2.getPerspectiveTransform(src, dst)
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    np.save(str(out_path), H_mat)
    return H_mat


def _selftest():
    """用已知相机生成对应点 → 拟合 → 验证恢复精度。"""
    cam_true = (3.262, -4.217, 2.023, np.radians(-9.11), np.radians(12.65), 1099.0, 204.6)
    P = [(1.0, 1.0, 0), (3.5, 0.5, 0), (2.0, 4.0, 0), (0.5, 3.0, 1.0), (4.0, 4.5, 0)]
    uv, _ = project_plan(P, cam_true)
    corr = list(zip(P, uv))
    cam, rms = fit_intrinsics(corr, 3.262, -4.217, -9.11, v0p=204.6)
    print(f"[selftest] rms={rms:.4f}px  cz={cam[2]:.3f}(真值2.023) "
          f"pitch={np.degrees(cam[4]):.2f}(真值12.65) f={cam[5]:.1f}(真值1099)")
    assert rms < 1.0, "拟合精度不达标"
    xy = unproject_to_plane(float(uv[0][0]), float(uv[0][1]), 0, cam_true)
    assert abs(xy[0]-1.0) < 1e-6 and abs(xy[1]-1.0) < 1e-6, "反投影往返不一致"
    print("[selftest] OK")


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        _selftest()
    elif len(sys.argv) >= 2:  # 用标注 JSON（含 camera 与可选 correspondences）精拟合
        d = json.load(open(sys.argv[1]))
        c = d["camera"]
        if d.get("correspondences"):
            corr = [(tuple(p["plan"]), tuple(p["px"])) for p in d["correspondences"]]
            cam, rms = fit_intrinsics(corr, c["cx"], c["cy"], c["yaw_deg"],
                                      img_w=d.get("width", 2048), v0p=c.get("v0p"))
            print(f"[fit] rms={rms:.2f}px")
            d["camera"] = cam_to_json(cam)
            out = sys.argv[1].replace(".json", "_fitted.json")
            json.dump(d, open(out, "w"), ensure_ascii=False, indent=2)
            print(out)
        else:
            print("JSON 无 correspondences，跳过拟合（网格叠加确认的相机可直接使用）")
