"""Regression tests for backend data fixes (OBB import, file names, image lookup,
filtered deletes, class-name matching, Blind Trust, classification export).

Definitions are loaded from source with ``ast`` because ``import visiofirm``
pulls in torch and opens the real users.db.
"""
import ast
from contextlib import closing
import importlib.util
import json
import logging
import math
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import types
import unittest

ROOT = Path(__file__).resolve().parents[1]


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


review = load_module("review_status", "visiofirm/review_status.py")
file_utils = load_module("file_utils", "visiofirm/utils/file_utils.py")


def definitions(path, names, namespace, class_name=None):
    """Exec selected top-level functions (or methods of one class) into namespace."""
    tree = ast.parse((ROOT / path).read_text(encoding="utf-8"))
    if class_name:
        node = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == class_name)
        node.body = [n for n in node.body if isinstance(n, ast.FunctionDef) and n.name in names]
        nodes = [node]
    else:
        nodes = [n for n in tree.body
                 if isinstance(n, (ast.FunctionDef, ast.Assign)) and
                 (getattr(n, "name", None) in names or
                  any(getattr(t, "id", None) in names for t in getattr(n, "targets", [])))]
    exec(compile(ast.Module(body=nodes, type_ignores=[]), str(path), "exec"), namespace)
    return namespace


def project_namespace():
    ns = dict(json=json, sqlite3=sqlite3, closing=closing, os=os, math=math,
              logger=logging.getLogger("test"), ANNOTATED_SQL=review.ANNOTATED_SQL,
              initialize_review_status=review.initialize_review_status)
    definitions("visiofirm/models/project.py", {"obb_corners_to_box", "_delete_for_image_ids"}, ns)
    definitions("visiofirm/models/project.py",
                {"__init__", "_initialize_db", "get_setup_type", "find_image_by_name",
                 "delete_annotations", "delete_preannotations"}, ns, "Project")
    return ns


def export_obb(bbox, rotation, img_w, img_h):
    """Same corner maths as generate_yolo_export for OBB."""
    x, y, w, h = bbox
    cx, cy = x + w / 2, y + h / 2
    a = math.radians(rotation)
    pts = []
    for px, py in [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)]:
        pts += [(px * math.cos(a) - py * math.sin(a) + cx) / img_w,
                (px * math.sin(a) + py * math.cos(a) + cy) / img_h]
    return pts


class ObbImportTests(unittest.TestCase):
    def test_round_trip_keeps_size_and_angle(self):
        convert = project_namespace()["obb_corners_to_box"]
        original = ([200.0, 150.0, 100.0, 20.0], 30.0)
        corners = export_obb(*original, 800, 600)
        bbox, rotation = convert(corners, 800, 600)
        for got, want in zip(bbox, original[0]):
            self.assertAlmostEqual(got, want, places=6)
        self.assertAlmostEqual(rotation, 30.0, places=6)
        # Re-export gives the same corners, so repeated import/export is stable.
        for got, want in zip(export_obb(bbox, rotation, 800, 600), corners):
            self.assertAlmostEqual(got, want, places=9)


class SafeFilenameTests(unittest.TestCase):
    def test_keeps_cyrillic_letters(self):
        self.assertEqual(file_utils.safe_filename("фото.jpg"), "фото.jpg")
        self.assertEqual(file_utils.safe_filename("фото 2.jpg"), "фото_2.jpg")

    def test_matches_werkzeug_for_ascii(self):
        from werkzeug.utils import secure_filename
        for name in ["My cool pic.JPG", "../../etc/passwd", "a..b.png", "con.txt", "x$y(1).jpg", ".hidden"]:
            self.assertEqual(file_utils.safe_filename(name), secure_filename(name), name)

    def test_never_returns_a_directory_component(self):
        for name in ["../x.png", "..\\x.png", "/abs/x.png", "C:\\a\\..\\x.png"]:
            result = file_utils.safe_filename(name)
            self.assertNotIn("/", result)
            self.assertNotIn("\\", result)
            self.assertFalse(result.startswith("."), result)
        self.assertEqual(file_utils.safe_filename("..", fallback=False), "")
        self.assertTrue(file_utils.safe_filename("...").startswith("file_"))


class ProjectDbTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)
        self.ns = project_namespace()
        self.project = self.ns["Project"]("demo", "", "Bounding Box", str(self.dir))
        self.sql("INSERT INTO Images(image_id, absolute_path, width, height) VALUES (1, ?, 10, 10)",
                 (str(self.dir / "images" / "1.jpg"),))
        self.sql("INSERT INTO Images(image_id, absolute_path, width, height) VALUES (2, ?, 10, 10)",
                 (str(self.dir / "images" / "img_1.jpg"),))
        for image_id in (1, 2):
            self.sql("INSERT INTO Annotations(image_id, type, class_name, x, y, width, height) "
                     "VALUES (?, 'rect', 'object', 1, 1, 2, 2)", (image_id,))
            self.sql("INSERT INTO Preannotations(image_id, type, class_name, x, y, width, height, confidence) "
                     "VALUES (?, 'rect', 'object', 1, 1, 2, 2, 0.9)", (image_id,))

    def sql(self, query, args=()):
        with closing(sqlite3.connect(self.project.db_path)) as conn, conn:
            return conn.execute(query, args).fetchall()

    def test_find_image_by_name_is_exact(self):
        self.assertEqual(self.project.find_image_by_name("1.jpg")[0], 1)
        self.assertEqual(self.project.find_image_by_name("IMG_1.JPG")[0], 2)
        self.assertEqual(self.project.find_image_by_name("_1.jpg"), (None, None))

    def test_delete_annotations_for_one_image(self):
        result = self.project.delete_annotations(image_path=str(self.dir / "images" / "1.jpg"))
        self.assertEqual(result["annotations_deleted"], 1)
        self.assertEqual(self.sql("SELECT image_id FROM Annotations"), [(2,)])

    def test_video_filter_without_frames_deletes_nothing(self):
        self.sql("CREATE TABLE IF NOT EXISTS Frames (frame_id INTEGER PRIMARY KEY, video_id INTEGER, "
                 "image_id INTEGER, frame_number INTEGER, subsampled INTEGER, timestamp REAL)")
        self.assertEqual(self.project.delete_annotations(video_id=99)["annotations_deleted"], 0)
        self.assertEqual(self.project.delete_preannotations(video_id=99), 0)
        self.assertEqual(len(self.sql("SELECT * FROM Annotations")), 2)
        self.assertEqual(len(self.sql("SELECT * FROM Preannotations")), 2)


class ClassNameMatchingTests(unittest.TestCase):
    def test_prompt_words_are_stripped_only_as_leading_words(self):
        ns = definitions("visiofirm/utils/VFPreAnnotator.py", {"_PROMPT_WORDS", "_strip_prompt_words"}, {})
        strip = ns["_strip_prompt_words"]
        self.assertEqual(strip("sea lion"), "sea lion")
        self.assertEqual(strip("a photo of a Sea Lion"), "sea lion")
        self.assertEqual(strip("banana"), "banana")


class BlindTrustTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)
        project = project_namespace()["Project"]("demo", "", "Bounding Box", str(self.dir))
        self.db = project.db_path
        # blindtrust.py imports visiofirm.review_status; serve it without importing the package.
        package = types.ModuleType("visiofirm")
        package.__path__ = []
        sys.modules.setdefault("visiofirm", package)
        sys.modules["visiofirm.review_status"] = review
        self.addCleanup(sys.modules.pop, "visiofirm.review_status", None)
        self.blindtrust = load_module("blindtrust", "visiofirm/blindtrust.py")
        self.project = types.SimpleNamespace(name="demo", db_path=self.db)
        for image_id in (1, 2):
            self.sql("INSERT INTO Images(image_id, absolute_path, width, height) VALUES (?, ?, 10, 10)",
                     (image_id, f"/x/{image_id}.jpg"))
            self.sql("INSERT INTO Preannotations(image_id, type, class_name, x, y, width, height, confidence) "
                     "VALUES (?, 'rect', 'object', 1, 1, 2, 2, 0.9)", (image_id,))
        # Image 2 already has a human annotation and is marked unreviewed.
        self.sql("INSERT INTO Annotations(image_id, user_id, type, class_name, x, y, width, height) "
                 "VALUES (2, 7, 'rect', 'human', 3, 3, 4, 4)")
        self.sql("INSERT INTO UnreviewedImages(image_id) VALUES (2)")

    def sql(self, query, args=()):
        with closing(sqlite3.connect(self.db)) as conn, conn:
            return conn.execute(query, args).fetchall()

    def test_fills_only_unlabelled_images_and_keeps_human_work(self):
        result = self.blindtrust.VFBlindTrust(self.project, 0.5, user_id=3).run()
        self.assertEqual(result["processed"], 1)
        self.assertEqual(self.sql("SELECT image_id, user_id, class_name FROM Annotations ORDER BY image_id"),
                         [(1, 3, "object"), (2, 7, "human")])
        self.assertEqual(self.sql("SELECT image_id FROM Preannotations"), [(2,)])
        self.assertEqual(self.sql("SELECT image_id, user_id FROM ReviewedImages"), [(1, 3)])
        self.assertEqual(self.sql("SELECT image_id FROM UnreviewedImages"), [(2,)])


if __name__ == "__main__":
    unittest.main()
