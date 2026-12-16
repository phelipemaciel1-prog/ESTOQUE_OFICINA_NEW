import os
import tempfile
import unittest
from pathlib import Path

from desktop_shell import DesktopApi
from native_drag import (
    is_native_drag_supported,
    normalize_drag_file_paths,
    start_native_file_drag,
)


class TestDesktopNativeDrag(unittest.TestCase):
    def test_normalize_drag_file_paths_filters_missing_and_other_dirs(self):
        with tempfile.TemporaryDirectory() as d1, tempfile.TemporaryDirectory() as d2:
            f1 = Path(d1) / "foto1.jpg"
            f2 = Path(d1) / "foto2.jpg"
            f3 = Path(d2) / "outra.jpg"
            f1.write_bytes(b"img1")
            f2.write_bytes(b"img2")
            f3.write_bytes(b"img3")

            normalized = normalize_drag_file_paths([
                f1,
                f1,  # duplicada
                Path(d1) / "nao_existe.jpg",
                f2,
                f3,  # outra pasta -> ignorada
            ])
            self.assertEqual(len(normalized), 2)
            self.assertEqual([p.name for p in normalized], ["foto1.jpg", "foto2.jpg"])

    def test_desktop_api_capabilities_and_safe_validation(self):
        calls = []

        def _fake_prepare(order_id, slot, rg, os_label, alt_ids):
            calls.append((order_id, slot, rg, os_label, alt_ids))
            return []

        api = DesktopApi(port=3000, prepare_files_fn=_fake_prepare)
        caps = api.get_capabilities()
        self.assertTrue(caps["isDesktopApp"])
        self.assertEqual(caps["port"], 3000)
        self.assertEqual(caps["nativeFileDrag"], is_native_drag_supported())

        empty_res = api.start_attachment_drag("", "EQUIP")
        self.assertFalse(empty_res["ok"])
        self.assertEqual(calls, [])

        missing_res = api.start_attachment_drag("OS-123", "EQUIP", "14200100", "OS-123", ["OLD-1"])
        self.assertFalse(missing_res["ok"])
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0], ("OS-123", "EQUIP", "14200100", "OS-123", ["OLD-1"]))

    def test_non_windows_native_drag_fails_gracefully(self):
        if os.name == "nt":
            self.skipTest("Teste específico para ambientes não-Windows")
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "foto.jpg"
            f.write_bytes(b"abc")
            res = start_native_file_drag([f])
            self.assertFalse(res["ok"])
            self.assertFalse(res["supported"])


if __name__ == "__main__":
    unittest.main()
