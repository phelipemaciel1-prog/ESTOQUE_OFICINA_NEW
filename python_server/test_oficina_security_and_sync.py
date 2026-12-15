import json
import os
import shutil
import unittest
from pathlib import Path

from auth import ROLE_DEFAULT_PERMISSIONS, hash_password, resolve_permissions, verify_password

ROOT = Path(__file__).resolve().parent.parent / ".test-python-security-sync"


class OficinaSecurityAndPermissionsStaticTests(unittest.TestCase):
    def test_consulta_has_no_write_permissions(self):
        consulta = set(ROLE_DEFAULT_PERMISSIONS["CONSULTA"])
        forbidden_write = {
            "edit_os",
            "create_os",
            "delete_os",
            "edit_stock",
            "create_stock",
            "create_parts",
            "manage_parts",
            "create_audit",
            "edit_audit",
            "manage_settings",
        }
        self.assertTrue(consulta.isdisjoint(forbidden_write))

    def test_tecnico_has_edit_os_and_not_admin_perms(self):
        tecnico = set(resolve_permissions("TECNICO", None))
        self.assertIn("edit_os", tecnico)
        self.assertIn("view_oficina", tecnico)
        self.assertNotIn("manage_settings", tecnico)
        self.assertNotIn("manage_users", tecnico)


class OficinaSecurityAndSyncApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            import httpx  # noqa: F401
            from fastapi.testclient import TestClient  # noqa: F401
        except Exception as exc:
            raise unittest.SkipTest(f"FastAPI TestClient/httpx indisponível neste ambiente: {exc}")

        cls.previous_root = os.environ.get("TEC_DATA_DIR")
        shutil.rmtree(ROOT, ignore_errors=True)
        os.environ["TEC_DATA_DIR"] = str(ROOT)

        import importlib
        import database
        import main

        importlib.reload(database)
        database.init_db()
        cls.database = database
        cls.main = main
        from fastapi.testclient import TestClient

        cls.client = TestClient(main.app)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(ROOT, ignore_errors=True)
        if cls.previous_root is None:
            os.environ.pop("TEC_DATA_DIR", None)
        else:
            os.environ["TEC_DATA_DIR"] = cls.previous_root

    def _create_user_and_login(self, username: str, password: str, role: str):
        conn = self.database.get_connection()
        now = "2026-12-15T10:00:00+00:00"
        conn.execute(
            """
            INSERT OR REPLACE INTO users (username, full_name, password_hash, role, permissions_json, is_active, created_at, updated_at)
            VALUES (?, ?, ?, ?, NULL, 1, ?, ?)
            """,
            (username, f"Teste {role}", hash_password(password), role, now, now),
        )
        conn.commit()
        conn.close()
        res = self.client.post("/api/auth/login", json={"username": username, "password": password})
        self.assertEqual(res.status_code, 200, res.text)
        data = res.json()
        return data["token"], data["user"]

    def test_admin_default_password_flag_and_global_home_layout(self):
        admin_res = self.client.post("/api/auth/login", json={"username": "admin", "password": "tec1234"})
        self.assertEqual(admin_res.status_code, 200, admin_res.text)
        admin_body = admin_res.json()
        self.assertTrue(admin_body["user"]["usingDefaultPassword"])
        admin_headers = {
            "Authorization": f"Bearer {admin_body['token']}",
            "X-Requested-With": "XMLHttpRequest",
        }

        me_res = self.client.get("/api/auth/me", headers=admin_headers)
        self.assertEqual(me_res.status_code, 200)
        self.assertTrue(me_res.json()["user"]["usingDefaultPassword"])

        # Save global default Home layout as Admin
        put_def = self.client.put(
            "/api/preferences/home-layout/default",
            headers=admin_headers,
            json={"order": ["oficina", "estoque", "rotas"]},
        )
        self.assertEqual(put_def.status_code, 200, put_def.text)
        self.assertEqual(put_def.json()["order"], ["oficina", "estoque", "rotas"])

        # New user with no personal preference inherits global default
        new_token, _ = self._create_user_and_login("operador_layout", "senha123", "OPERADOR")
        layout_res = self.client.get(
            "/api/preferences/home-layout",
            headers={"Authorization": f"Bearer {new_token}"},
        )
        self.assertEqual(layout_res.status_code, 200)
        self.assertEqual(layout_res.json()["order"], ["oficina", "estoque", "rotas"])
        self.assertTrue(layout_res.json()["isDefault"])

        # Audit backup returns consistent filename, directory, and path
        bkp_res = self.client.post("/api/audit/backup", headers=admin_headers)
        self.assertEqual(bkp_res.status_code, 201, bkp_res.text)
        bkp = bkp_res.json()
        self.assertTrue(bkp.get("filename"))
        self.assertTrue(bkp.get("directory"))
        self.assertEqual(bkp.get("directory"), bkp.get("path"))

    def test_consulta_cannot_mutate_oficina_alerts_parts_or_audit(self):
        consulta_token, _ = self._create_user_and_login("consulta_sec", "senha123", "CONSULTA")
        headers = {
            "Authorization": f"Bearer {consulta_token}",
            "X-Requested-With": "XMLHttpRequest",
        }

        r1 = self.client.post(
            "/api/oficina/technician-update",
            headers=headers,
            json={"orderId": "os-x", "rg": "RG-1", "patch": {"parecerTecnico": "EM ANÁLISE"}},
        )
        self.assertEqual(r1.status_code, 403)

        r2 = self.client.post("/api/oficina/orders/os-x/tech-finish", headers=headers, json={})
        self.assertEqual(r2.status_code, 403)

        r3 = self.client.post(
            "/api/oficina/parts/requests",
            headers=headers,
            json={"part_name": "GAXETA", "quantity": 1},
        )
        self.assertEqual(r3.status_code, 403)

        r4 = self.client.post("/api/alerts/technician-read", headers=headers, json={"all": True})
        self.assertEqual(r4.status_code, 403)

        r5 = self.client.post(
            "/api/audit/records",
            headers=headers,
            json={"visitDate": "2026-12-15", "pdvName": "PDV Bloqueado"},
        )
        self.assertEqual(r5.status_code, 403)

    def test_technician_parecer_em_analise_and_empty_rejection_and_mirror_sync(self):
        tech_token, _ = self._create_user_and_login("tecnico_sync", "senha123", "TECNICO")
        headers = {
            "Authorization": f"Bearer {tech_token}",
            "X-Requested-With": "XMLHttpRequest",
        }

        # Seed an open order in oficina_state (legacy state) to verify migration + mirror sync
        conn = self.database.get_connection()
        seed_order = {
            "id": "os-prio-001",
            "rg": "99887766",
            "osOrcamento": "554433",
            "cdd": "CDD GAMA",
            "marca": "BRAHMA",
            "modelo": "VN50R",
            "parecerTecnico": "",
            "situacaoAtual": "PENDENTE",
            "statusOS": "PENDENTE",
            "prioridade": "URGENTE",
            "prioridadeTecnico": True,
            "prioridadeTecnicoSelo": "URGENTE",
            "prioridadeTecnicoNome": "Teste TECNICO",
            "concluidoManual": False,
        }
        conn.execute(
            """
            INSERT INTO oficina_state (key, value_json, updated_at)
            VALUES ('orders', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
            """,
            (json.dumps([seed_order]), "2026-12-15T10:00:00+00:00"),
        )
        conn.commit()
        conn.close()

        # Empty parecer MUST be rejected with 400
        bad_save = self.client.post(
            "/api/oficina/technician-update",
            headers=headers,
            json={"orderId": "os-prio-001", "rg": "99887766", "patch": {"parecerTecnico": "   "}},
        )
        self.assertEqual(bad_save.status_code, 400)

        # "EM ANÁLISE" MUST be accepted and persisted in BOTH workshop_orders and oficina_state
        ok_save = self.client.post(
            "/api/oficina/technician-update",
            headers=headers,
            json={
                "orderId": "os-prio-001",
                "rg": "99887766",
                "patch": {"parecerTecnico": "EM ANÁLISE", "observacoes": "Em avaliação técnica"},
            },
        )
        self.assertEqual(ok_save.status_code, 200, ok_save.text)
        self.assertEqual(ok_save.json()["order"]["parecerTecnico"], "EM ANÁLISE")

        conn = self.database.get_connection()
        wo_row = conn.execute("SELECT data_json FROM workshop_orders WHERE id = ?", ("os-prio-001",)).fetchone()
        self.assertIsNotNone(wo_row)
        self.assertEqual(json.loads(wo_row["data_json"])["parecerTecnico"], "EM ANÁLISE")
        conn.close()

        # Subsequent tech-finish with "EM ANÁLISE" succeeds and moves to AGUARDANDO CONFERÊNCIA
        fin_res = self.client.post(
            "/api/oficina/orders/os-prio-001/tech-finish",
            headers=headers,
            json={"obs": "Diagnóstico inicial concluído"},
        )
        self.assertEqual(fin_res.status_code, 200, fin_res.text)
        self.assertEqual(fin_res.json()["order"]["situacaoAtual"], "AGUARDANDO CONFERÊNCIA")


if __name__ == "__main__":
    unittest.main()
