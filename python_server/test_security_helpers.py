import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import audit_store
import auth
import security_helpers


class TestSecurityHelpers(unittest.TestCase):
    def test_settings_allowlist_never_leaks_tunnel_secrets(self):
        rows = [
            {"key": "company", "value_json": '{"name":"REFRIMAXX"}'},
            {"key": "backup_config", "value_json": '{"auto":true}'},
            {"key": "remote_tunnel_config", "value_json": '{"tunnelToken":"SECRET"}'},
            {"key": "https_config", "value_json": '{"privateKeyPem":"KEY"}'},
        ]
        op_settings = security_helpers.filter_allowed_settings_for_user(rows, "OPERADOR", ["view_stock"])
        self.assertIn("company", op_settings)
        self.assertNotIn("backup_config", op_settings)
        self.assertNotIn("remote_tunnel_config", op_settings)
        self.assertNotIn("https_config", op_settings)

        admin_settings = security_helpers.filter_allowed_settings_for_user(rows, "ADMINISTRADOR", [])
        self.assertIn("backup_config", admin_settings)
        self.assertNotIn("remote_tunnel_config", admin_settings)
        self.assertNotIn("https_config", admin_settings)

    def test_upload_validation_and_serving_meta(self):
        valid_png = bytes([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00])
        fmt, ext, mime = security_helpers.inspect_and_validate_upload(
            valid_png, "foto.png", "image/png", security_helpers.OFICINA_UPLOAD_FORMATS
        )
        self.assertEqual(fmt, "png")
        self.assertEqual(ext, ".png")
        self.assertEqual(mime, "image/png")

        with self.assertRaises(ValueError):
            security_helpers.inspect_and_validate_upload(
                b"<svg><script>alert(1)</script></svg>",
                "x.svg",
                "image/svg+xml",
                security_helpers.OFICINA_UPLOAD_FORMATS,
            )

        with self.assertRaises(ValueError):
            security_helpers.inspect_and_validate_upload(
                b"<html><script>alert(1)</script></html>",
                "fake.jpg",
                "image/jpeg",
                security_helpers.OFICINA_UPLOAD_FORMATS,
            )

        with self.assertRaises(ValueError):
            security_helpers.inspect_and_validate_upload(
                b'<?xml version="1.0"?><?xml-stylesheet href="x"?><nfe/>',
                "bad.xml",
                "application/xml",
                security_helpers.STOCK_UPLOAD_FORMATS,
            )

        ct, force_attach = security_helpers.get_safe_serving_meta("text/xml", "nota.xml")
        self.assertEqual(ct, "application/xml")
        self.assertTrue(force_attach)

    def test_oficina_rbac(self):
        base_order = {"id": "os-1", "rg": "RG1", "statusOS": "ABERTA"}
        base_cfg = {"slaDays": 5, "partsStock": {"P1": {"qty": 1}}}

        with self.assertRaises(PermissionError):
            security_helpers.authorize_and_prepare_oficina_state(
                role="TECNICO",
                permissions=["view_oficina", "edit_os"],
                prev_orders=[base_order],
                next_orders=[{**base_order, "statusOS": "CONCLUIDA", "concluidoManual": True}],
                prev_parts=["P1"],
                next_parts=["P1"],
                prev_config=base_cfg,
                next_config=base_cfg,
            )

        with self.assertRaises(PermissionError):
            security_helpers.authorize_and_prepare_oficina_state(
                role="TECNICO",
                permissions=["view_oficina", "edit_os"],
                prev_orders=[base_order],
                next_orders=[base_order],
                prev_parts=["P1"],
                next_parts=["P1", "P2"],
                prev_config=base_cfg,
                next_config=base_cfg,
            )

    def test_windows_bat_sanitization(self):
        with self.assertRaises(ValueError):
            security_helpers.assert_safe_windows_batch_path("C:\\TEC&calc.exe", "appDir")
        self.assertEqual(security_helpers.sanitize_update_filename("../../bad&file.zip"), "bad_file.zip")

    def test_audit_attachment_path_traversal_blocked(self):
        base_dir = Path("/tmp/tec_audit_attachments_check")
        with self.assertRaises(ValueError):
            audit_store._resolve_audit_attachment_path(base_dir, "../../etc/passwd")
        with self.assertRaises(ValueError):
            audit_store._resolve_audit_attachment_path(base_dir, "/etc/passwd")

    def test_default_password_detection(self):
        h = auth.hash_password("tec1234")
        self.assertTrue(auth.is_user_using_default_password("admin", h, 0))
        self.assertTrue(auth.is_known_factory_password("sup1234"))
        self.assertFalse(auth.is_known_factory_password("MinhaSenhaForte#2026"))


if __name__ == "__main__":
    unittest.main()
