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
        base_order = {"id": "os-1", "rg": "RG1", "statusOS": "ABERTA", "autorizadoTecnico": True}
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

        # Merge-safe: stale snapshot omitting os-2 must preserve os-2 without crashing or deleting
        order_2 = {"id": "os-2", "rg": "RG2", "situacaoAtual": "EM ABERTO", "autorizadoTecnico": True}
        eff_orders, _, _ = security_helpers.authorize_and_prepare_oficina_state(
            role="TECNICO",
            permissions=["view_oficina", "edit_os"],
            prev_orders=[base_order, order_2],
            next_orders=[{**base_order, "situacaoAtual": "EM ANÁLISE"}],
            prev_parts=["P1"],
            next_parts=["P1"],
            prev_config=base_cfg,
            next_config=base_cfg,
        )
        self.assertEqual(len(eff_orders), 2)
        self.assertTrue(any(o["id"] == "os-2" for o in eff_orders))

        # Explicit allow_replace_all=True with delete_os removes omitted orders
        rep_orders, _, _ = security_helpers.authorize_and_prepare_oficina_state(
            role="ADMINISTRADOR",
            permissions=["delete_os", "edit_os"],
            prev_orders=[base_order, order_2],
            next_orders=[base_order],
            prev_parts=["P1"],
            next_parts=["P1"],
            prev_config=base_cfg,
            next_config=base_cfg,
            allow_replace_all=True,
        )
        self.assertEqual(len(rep_orders), 1)
        self.assertEqual(rep_orders[0]["id"], "os-1")

        # Concluding via situacaoAtual without conclude_os permission must fail
        with self.assertRaises(PermissionError):
            security_helpers.authorize_and_prepare_oficina_state(
                role="TECNICO",
                permissions=["view_oficina", "edit_os"],
                prev_orders=[base_order],
                next_orders=[{**base_order, "situacaoAtual": "CONCLUÍDO"}],
                prev_parts=["P1"],
                next_parts=["P1"],
                prev_config=base_cfg,
                next_config=base_cfg,
            )

        # Authorization & lock checks for technician
        self.assertTrue(security_helpers.is_order_locked_for_technician_state({"id": "unauth", "situacaoAtual": "PENDENTE"}))
        self.assertFalse(security_helpers.is_order_locked_for_technician_state({"id": "auth-1", "tecnicoResponsavel": "Carlos"}))
        self.assertTrue(security_helpers.is_order_locked_for_technician_state({"id": "blk-1", "autorizadoTecnico": True, "bloqueado": True, "bloqueadoMotivo": "Aguardando cliente"}))
        sanitized = security_helpers.sanitize_technician_order_mutation(
            {"id": "t-1", "autorizadoTecnico": True},
            {"id": "t-1", "parecerTecnico": "TROCA DE PEÇA", "autorizadoTecnico": False, "bloqueado": True},
            "Carlos",
            "17/12/2026 10:00",
        )
        self.assertTrue(sanitized["autorizadoTecnico"])
        self.assertEqual(sanitized["trocaPecaAprovacaoStatus"], "AGUARDANDO_ADM")
        self.assertTrue(security_helpers.is_order_locked_for_technician_state(sanitized))

        # Duplicate detection: open RG even without OS number must conflict
        conflict = security_helpers.find_backend_order_duplicate_conflict(
            [
                {"id": "open-1", "rg": "RG-550", "osOrcamento": "", "situacaoAtual": "PENDENTE"},
                {"id": "done-1", "rg": "RG-600", "osOrcamento": "OS-600", "concluidoManual": True},
            ],
            {"id": "new-1", "rg": "RG550", "osOrcamento": "", "situacaoAtual": "PENDENTE"},
        )
        self.assertIsNotNone(conflict)
        self.assertEqual(conflict["code"], "DUPLICATE_OPEN_RG")
        self.assertIsNone(
            security_helpers.find_backend_order_duplicate_conflict(
                [{"id": "done-1", "rg": "RG-600", "osOrcamento": "OS-600", "concluidoManual": True}],
                {"id": "new-2", "rg": "RG600", "osOrcamento": "OS-601", "situacaoAtual": "PENDENTE"},
            )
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
