import base64
import os
import shutil
import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from audit_store import create_backup, get_config, list_records, move_directory, save_config, save_record
from auth import ALL_PERMISSIONS, ROLE_DEFAULT_PERMISSIONS, auditor_may_access_path, may_join_sync, resolve_permissions


ROOT = Path(__file__).resolve().parent.parent / ".test-python-audit-data"


class AuditStorageTests(unittest.TestCase):
    def setUp(self):
        self.previous_root = os.environ.get("TEC_DATA_DIR")
        os.environ["TEC_DATA_DIR"] = str(ROOT)
        shutil.rmtree(ROOT, ignore_errors=True)

    def tearDown(self):
        shutil.rmtree(ROOT, ignore_errors=True)
        if self.previous_root is None:
            os.environ.pop("TEC_DATA_DIR", None)
        else:
            os.environ["TEC_DATA_DIR"] = self.previous_root

    def test_records_filters_and_photo_storage_are_independent(self):
        self.assertEqual(get_config()["companyName"], "AUDITORIA REFRIMAXX (CAMPO)")
        self.assertEqual(get_config()["labels"]["dataSection"], "DADOS")
        self.assertEqual(get_config()["labels"]["ticketNumber"], "Chamado")
        self.assertEqual(get_config()["labels"]["observations"], "Observações")
        save_config({"labels": {"dataSection": "INFORMAÇÕES"}})
        save_config({"companyName": "AUDITORIA PERSONALIZADA"})
        updated_config = get_config()
        self.assertEqual(updated_config["companyName"], "AUDITORIA PERSONALIZADA")
        self.assertEqual(updated_config["labels"]["dataSection"], "INFORMAÇÕES")
        self.assertEqual(updated_config["labels"]["checklistNameColumn"], "VERIFICAÇÃO")
        record_id = save_record({
            "visitDate": "2026-12-01",
            "pdvName": "PDV Central",
            "answers": {"customerSatisfied": True, "auditorReport": "Equipamento em boas condições."},
            "attachments": [
                {
                    "name": "facade:loja.jpg", "type": "image/jpeg",
                    "data": base64.b64encode(b"\xff\xd8\xff\xe0\x00\x10").decode("ascii"),
                },
                {
                    "name": "laudo-auditoria-2026-12-01.pdf", "type": "application/pdf",
                    "data": base64.b64encode(b"%PDF-1.4 test").decode("ascii"),
                },
            ],
        }, "Auditor")
        rows = list_records({"from": "2026-12-01", "to": "", "pdv": "Central"})
        self.assertEqual(rows[0]["id"], record_id)
        self.assertTrue(rows[0]["answers"]["customerSatisfied"])
        self.assertEqual(rows[0]["answers"]["auditorReport"], "Equipamento em boas condições.")
        self.assertEqual(rows[0]["attachments"][1]["mime_type"], "application/pdf")
        self.assertEqual(rows[0]["attachments"][0]["filename"], "facade:loja.jpg")
        self.assertEqual(list_records({"from": "", "to": "", "pdv": "missing"}), [])
        self.assertFalse((ROOT / "banco_de_dados" / "tec_estoque.db").exists())
        backup = ROOT / "auditoria_campo_refrimaxx" / "backups" / create_backup()
        self.assertTrue(backup.is_file())

    def test_directory_change_copies_data_without_removing_origin(self):
        record_id = save_record({"visitDate": "2026-12-02", "pdvName": "PDV Norte"}, "Auditor")
        target = ROOT / "outside-audit"
        move_directory(str(target))
        self.assertTrue((ROOT / "auditoria_campo_refrimaxx" / "audit.db").exists())
        self.assertEqual(list_records({"from": "", "to": "", "pdv": "Norte"})[0]["id"], record_id)


class AuditAuthorizationTests(unittest.TestCase):
    def test_auditor_role_defaults_to_audit_only_and_restricts_legacy_paths(self):
        self.assertEqual(
            ROLE_DEFAULT_PERMISSIONS["AUDITOR"],
            ["view_audit", "create_audit", "edit_audit", "report_audit"],
        )
        self.assertTrue(auditor_may_access_path("/api/audit/records"))
        self.assertTrue(auditor_may_access_path("/api/auth/me"))
        self.assertFalse(auditor_may_access_path("/api/equipments"))
        self.assertFalse(auditor_may_access_path("/api/audit-logs"))
        self.assertTrue(may_join_sync("AUDITOR"))
        self.assertTrue(may_join_sync("SUPERVISOR"))

    def test_admin_permission_overrides_and_supervisor_defaults(self):
        self.assertIn("view_audit", ALL_PERMISSIONS)
        self.assertIn("conclude_os", ALL_PERMISSIONS)
        self.assertIn("return_os_to_tech", ALL_PERMISSIONS)
        self.assertIn("view_audit", ROLE_DEFAULT_PERMISSIONS["SUPERVISOR"])
        self.assertIn("view_oficina", ROLE_DEFAULT_PERMISSIONS["SUPERVISOR"])
        self.assertIn("conclude_os", ROLE_DEFAULT_PERMISSIONS["SUPERVISOR"])
        self.assertNotIn("manage_users", ROLE_DEFAULT_PERMISSIONS["SUPERVISOR"])
        self.assertNotIn("manage_backups", ROLE_DEFAULT_PERMISSIONS["SUPERVISOR"])
        # Profiles are initial defaults; explicit Admin choices take precedence
        self.assertEqual(resolve_permissions("OPERADOR", '["view_audit"]'), ["view_audit"])
        self.assertEqual(
            resolve_permissions("AUDITOR", '["view_stock","view_audit"]'),
            ["view_stock", "view_audit"],
        )
        self.assertEqual(
            resolve_permissions("AUDITOR", None),
            ["view_audit", "create_audit", "edit_audit", "report_audit"],
        )
        supervisor_defaults = resolve_permissions("SUPERVISOR", None)
        self.assertIn("view_audit", supervisor_defaults)
        self.assertIn("view_oficina", supervisor_defaults)
        self.assertNotIn("manage_users", supervisor_defaults)
        self.assertEqual(resolve_permissions("SUPERVISOR", '["view_stock"]'), ["view_stock"])


if __name__ == "__main__":
    unittest.main()
