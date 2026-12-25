# -*- coding: utf-8 -*-
"""出图/几何共用工具：平滑曲线、虚线、边界加载、中文字体。"""
import json
import os
import cv2
import numpy as np
from matplotlib.font_manager import FontProperties

FONT_REG = os.environ.get("ATELIER_CJK_FONT", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc")
FONT_BOLD = os.environ.get("ATELIER_CJK_FONT_BOLD", "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc")
font_reg = FontProperties(fname=FONT_REG) if os.path.isfile(FONT_REG) else FontProperties(family=["Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "sans-serif"])
font_bold = FontProperties(fname=FONT_BOLD) if os.path.isfile(FONT_BOLD) else FontProperties(family=["Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "sans-serif"], weight="bold")


def load_boundary_spec(json_path, scale):
    """加载店铺边界及连接方式；旧 JSON 无 smooth 字段时按直线处理。"""
    d = json.load(open(json_path))
    boundary = d["boundary"]
    nodes = [(int(round(x*scale)), int(round(y*scale))) for x, y in boundary["nodes"]]
    return nodes, bool(boundary.get("smooth", False))


def load_boundary(json_path, scale):
    """兼容旧调用：仅返回图像像素节点。"""
    return load_boundary_spec(json_path, scale)[0]


def boundary_path(boundary, smooth=False, samples_per_seg=24):
    """出图与标注台共用同一边界语义：默认直线，显式 smooth 才用样条。"""
    pts = np.asarray(boundary, float)
    return catmull_closed(pts, samples_per_seg) if smooth and len(pts) >= 3 else pts


def polygon_area_2d(points):
    """简单多边形有向面积的两倍。"""
    p = np.asarray(points, float)
    return float(np.sum(p[:, 0]*np.roll(p[:, 1], -1)-np.roll(p[:, 0], -1)*p[:, 1]))


def polygon_issue(points, min_area=1e-8):
    """返回简单多边形的几何错误；无错误返回 None。禁止自交、重复点和零面积。"""
    p = np.asarray(points, float)
    if p.ndim != 2 or p.shape[0] < 3 or p.shape[1] != 2:
        return "至少需要 3 个二维顶点"
    if not np.isfinite(p).all():
        return "顶点包含非有限数值"
    if np.linalg.norm(np.roll(p, -1, axis=0)-p, axis=1).min() < 1e-9:
        return "存在重复顶点"

    def orient(a, b, c):
        return float(np.cross(b-a, c-a))

    def intersects(a, b, c, d):
        eps = 1e-10
        o1, o2, o3, o4 = orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b)
        if ((o1 > eps and o2 < -eps) or (o1 < -eps and o2 > eps)) and \
           ((o3 > eps and o4 < -eps) or (o3 < -eps and o4 > eps)):
            return True
        def on_seg(q, a_, b_):
            return abs(orient(a_, b_, q)) <= eps and \
                np.dot(q-a_, q-b_) <= eps
        return ((abs(o1) <= eps and on_seg(c, a, b)) or
                (abs(o2) <= eps and on_seg(d, a, b)) or
                (abs(o3) <= eps and on_seg(a, c, d)) or
                (abs(o4) <= eps and on_seg(b, c, d)))

    n = len(p)
    for i in range(n):
        a, b = p[i], p[(i+1) % n]
        for j in range(i+1, n):
            if j == i or j == (i+1) % n or i == (j+1) % n:
                continue
            c, d = p[j], p[(j+1) % n]
            if intersects(a, b, c, d):
                return "多边形存在自交或重叠边"
    if abs(polygon_area_2d(p)) < min_area:
        return "多边形面积过小"
    return None


def triangulate_2d(points):
    """耳切法三角化简单多边形，返回原顶点索引三元组；支持凹多边形。"""
    p = np.asarray(points, float)
    issue = polygon_issue(p)
    if issue:
        raise ValueError(issue)
    # 去掉边中间的共线点，避免耳切法退化；不改变多边形外形。
    keep = list(range(len(p)))
    changed = True
    while changed and len(keep) > 3:
        changed = False
        for k in range(len(keep)):
            ia, ib, ic = keep[k-1], keep[k], keep[(k+1) % len(keep)]
            a, b, c = p[ia], p[ib], p[ic]
            if abs(float(np.cross(b-a, c-b))) < 1e-10 and np.dot(a-b, c-b) >= -1e-10:
                keep.pop(k)
                changed = True
                break
    signed = polygon_area_2d(p[keep])
    if signed < 0:
        keep = keep[::-1]
    triangles = []
    guard = 0
    while len(keep) > 3:
        ear_found = False
        for k in range(len(keep)):
            ia, ib, ic = keep[k-1], keep[k], keep[(k+1) % len(keep)]
            a, b, c = p[ia], p[ib], p[ic]
            if float(np.cross(b-a, c-b)) <= 1e-12:
                continue
            inside = False
            for idx in keep:
                if idx in (ia, ib, ic):
                    continue
                q = p[idx]
                cr = [float(np.cross(b-a, q-a)), float(np.cross(c-b, q-b)),
                      float(np.cross(a-c, q-c))]
                if min(cr) >= -1e-10:
                    inside = True
                    break
            if inside:
                continue
            triangles.append((ia, ib, ic))
            keep.pop(k)
            ear_found = True
            break
        if not ear_found:
            raise ValueError("多边形三角化失败，请检查顶点顺序和几何有效性")
        guard += 1
        if guard > len(p)*len(p):
            raise ValueError("多边形三角化迭代异常")
    triangles.append(tuple(keep))
    return triangles


def strip_segments(points, scale=1.0):
    """读取新版灯带起终点；无 seg_id 的旧标注不擅自配对。"""
    groups = {}
    for p in points:
        if p.get("seg") and p.get("seg_id"):
            groups.setdefault(p["seg_id"], []).append(p)
    out = []
    for group in groups.values():
        a = next((p for p in group if p.get("seg_role") == "start"), None)
        b = next((p for p in group if p.get("seg_role") == "end"), None)
        if a and b:
            out.append((np.array([a["x"]*scale, a["y"]*scale]),
                        np.array([b["x"]*scale, b["y"]*scale])))
    return out


def catmull_closed(pts, samples_per_seg=24):
    """闭合 Catmull-Rom 样条，用于平滑边界。"""
    pts = np.array(pts, float)
    n = len(pts)
    P = lambda i: pts[i % n]
    out = []
    for i in range(n):
        p0, p1, p2, p3 = P(i-1), P(i), P(i+1), P(i+2)
        for j in range(samples_per_seg):
            t = j/samples_per_seg
            t2, t3 = t*t, t*t*t
            out.append(0.5*((2*p1) + (-p0+p2)*t + (2*p0-5*p1+4*p2-p3)*t2 + (-p0+3*p1-3*p2+p3)*t3))
    return np.array(out)


def dashed_path(img, pts, color, thickness=7, dash=26, gap=16, closed=True):
    """沿弧长画虚线（闭合/开口折线），原地修改 img。"""
    pts = np.array(pts, float)
    nxt = np.vstack([pts[1:], pts[:1]]) if closed else np.vstack([pts[1:], pts[-1:]])
    seg_lengths = np.linalg.norm(nxt-pts, axis=1)
    starts = np.concatenate([[0], np.cumsum(seg_lengths)[:-1]])
    total = np.sum(seg_lengths)
    d = 0
    while d < total:
        e = min(d+dash, total)
        for i, L in enumerate(seg_lengths):
            s0, s1 = starts[i], starts[i]+L
            a, b = max(d, s0), min(e, s1)
            if a < b and L > 0:
                pA = pts[i]+(nxt[i]-pts[i])*((a-s0)/L)
                pB = pts[i]+(nxt[i]-pts[i])*((b-s0)/L)
                cv2.line(img, tuple(np.round(pA).astype(int)), tuple(np.round(pB).astype(int)),
                         color, thickness, cv2.LINE_AA)
        d = e+gap
    return img


def put_text_halo(img, text, org, scale=0.6, color=(255, 255, 255), thickness=1):
    """白字黑边（cv2），保证夜景底图上可读。"""
    cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, (0, 0, 0), thickness+3, cv2.LINE_AA)
    cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, color, thickness, cv2.LINE_AA)


def boundary_mask(shape_hw, boundary):
    """边界内掩膜 float32 [0,1]。"""
    h, w = shape_hw
    m = np.zeros((h, w), np.uint8)
    cv2.fillPoly(m, [np.array(boundary, np.int32)], 255)
    return m.astype(np.float32)/255
