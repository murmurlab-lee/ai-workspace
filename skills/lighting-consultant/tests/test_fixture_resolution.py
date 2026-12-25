# -*- coding: utf-8 -*-
import sys
import unittest
from pathlib import Path
from types import ModuleType, SimpleNamespace

import numpy as np

# These resolver unit tests do not invoke rendering/Radiance; stub their heavy optional imports.
scripts_dir = Path(__file__).resolve().parents[1] / "scripts"
lighting_core = ModuleType("lighting_core")
lighting_core.__path__ = [str(scripts_dir / "lighting_core")]
lighting_core.figures = ModuleType("lighting_core.figures")
lighting_core.radiance_calc = ModuleType("lighting_core.radiance_calc")
lighting_core.common = ModuleType("lighting_core.common")
lighting_core.common.polygon_issue = lambda nodes, min_area: None if len(nodes) >= 3 else "顶点不足"
lighting_core.common.triangulate_2d = lambda nodes: [(0, index, index + 1) for index in range(1, len(nodes) - 1)]
sys.modules["lighting_core"] = lighting_core
sys.modules["lighting_core.figures"] = lighting_core.figures
sys.modules["lighting_core.radiance_calc"] = lighting_core.radiance_calc
sys.modules["lighting_core.common"] = lighting_core.common
sys.path.insert(0, str(scripts_dir))
from run_pipeline import resolve_area_sources, resolve_fixtures  # noqa: E402


def point(code="L1", **overrides):
    value = dict(code=code, type="嵌装射灯", mount="ceiling", x=10, y=10, watt=7, beam=24, cct=3000)
    value.update(overrides)
    return value


def config(points=None, areas=None, unproject=None):
    return SimpleNamespace(
        ANN={"points": points or [], "area_sources": areas or []},
        IMG_SCALE=1.0,
        HEIGHT_M=2.7,
        CCT=3000,
        POLY=np.asarray([[0, 0], [4, 0], [4, 4], [0, 4]], float),
        FIXTURE_TYPES={},
        CEIL_VOID=None,
        unproject_to_plane=unproject or (lambda u, v, z: (1.0, 1.0)),
        pixel_ray=lambda u, v: (np.asarray([2.0, -2.0, 1.6]), np.asarray([0.0, 1.0, 0.0])),
    )


class FixtureResolutionTest(unittest.TestCase):
    def test_area_source_projection_failure_aborts(self):
        cfg = config(areas=[dict(code="L12", nodes=[[0, 0], [10, 0], [0, 10]], surface="ceiling", watt=30)], unproject=lambda u, v, z: None)
        with self.assertRaisesRegex(ValueError, "L12.*无法落位"):
            resolve_area_sources(cfg)

    def test_ceiling_projection_failure_aborts(self):
        cfg = config(points=[point()], unproject=lambda u, v, z: None)
        with self.assertRaisesRegex(ValueError, "L1.*无法落位"):
            resolve_fixtures(cfg)

    def test_wall_projection_failure_aborts_instead_of_snapping_room_center(self):
        cfg = config(points=[point(code="L4", type="壁灯", mount="wall")], unproject=lambda u, v, z: None)
        with self.assertRaisesRegex(ValueError, "L4.*无法落位"):
            resolve_fixtures(cfg)

    def test_strip_requires_exactly_one_start_and_one_end(self):
        cfg = config(points=[point(code="L3", type="灯带", mount="strip", seg=True, seg_id="S1", seg_role="start")])
        with self.assertRaisesRegex(ValueError, "S1.*一个起点和一个终点"):
            resolve_fixtures(cfg)

    def test_strip_endpoint_projection_failure_aborts(self):
        points = [
            point(code="L3", type="灯带", mount="strip", seg=True, seg_id="S1", seg_role="start"),
            point(code="L3", type="灯带", mount="strip", seg=True, seg_id="S1", seg_role="end", x=30),
        ]
        cfg = config(points=points, unproject=lambda u, v, z: None)
        with self.assertRaisesRegex(ValueError, "L3.*无法落位"):
            resolve_fixtures(cfg)

    def test_movable_floor_fixture_is_explicitly_excluded_not_an_error(self):
        cfg = config(points=[point(code="L9", type="落地灯", mount="floor")])
        fixtures, points = resolve_fixtures(cfg)
        self.assertEqual(fixtures, [])
        self.assertEqual(points, [])


if __name__ == "__main__":
    unittest.main()
