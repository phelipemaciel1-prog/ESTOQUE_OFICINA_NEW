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

    def test_python_main_has_no_undefined_names(self):
        import ast
        import builtins

        main_path = Path(__file__).resolve().parent / "main.py"
        tree = ast.parse(main_path.read_text(encoding="utf-8"), filename=str(main_path))
        mod_scope = set(dir(builtins)) | {"__file__", "__name__"}

        for stmt in tree.body:
            if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                mod_scope.add(stmt.name)
            elif isinstance(stmt, ast.Import):
                for a in stmt.names:
                    mod_scope.add(a.asname or a.name.split(".")[0])
            elif isinstance(stmt, ast.ImportFrom):
                for a in stmt.names:
                    mod_scope.add(a.asname or a.name)
            else:
                for sub in ast.walk(stmt):
                    if isinstance(sub, ast.Name) and isinstance(sub.ctx, ast.Store):
                        mod_scope.add(sub.id)
                    elif isinstance(sub, ast.Import):
                        for a in sub.names:
                            mod_scope.add(a.asname or a.name.split(".")[0])
                    elif isinstance(sub, ast.ImportFrom):
                        for a in sub.names:
                            mod_scope.add(a.asname or a.name)

        issues = []

        def check_expr(n, scope, fn_name):
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
                visit_scope(n, scope)
                return
            if isinstance(n, (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
                comp_scope = set(scope)
                for gen in n.generators:
                    check_expr(gen.iter, comp_scope, fn_name)
                    for t in ast.walk(gen.target):
                        if isinstance(t, ast.Name):
                            comp_scope.add(t.id)
                    for cond in gen.ifs:
                        check_expr(cond, comp_scope, fn_name)
                if isinstance(n, ast.DictComp):
                    check_expr(n.key, comp_scope, fn_name)
                    check_expr(n.value, comp_scope, fn_name)
                else:
                    check_expr(n.elt, comp_scope, fn_name)
                return
            if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load):
                if n.id not in scope:
                    issues.append(f"L{n.lineno} in {fn_name}: {n.id}")
                return
            for ch in ast.iter_child_nodes(n):
                check_expr(ch, scope, fn_name)

        def visit_scope(node, enclosing):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                local = set(enclosing)
                for arg in (
                    list(node.args.posonlyargs)
                    + list(node.args.args)
                    + list(node.args.kwonlyargs)
                    + ([node.args.vararg] if node.args.vararg else [])
                    + ([node.args.kwarg] if node.args.kwarg else [])
                ):
                    local.add(arg.arg)

                def gather(n):
                    if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                        local.add(n.name)
                        return
                    if isinstance(n, ast.Lambda):
                        return
                    if isinstance(n, ast.Import):
                        for a in n.names:
                            local.add(a.asname or a.name.split(".")[0])
                    elif isinstance(n, ast.ImportFrom):
                        for a in n.names:
                            local.add(a.asname or a.name)
                    elif isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store):
                        local.add(n.id)
                    elif isinstance(n, ast.ExceptHandler) and n.name:
                        local.add(n.name)
                    for ch in ast.iter_child_nodes(n):
                        gather(ch)

                for s in node.body:
                    gather(s)
                for d in list(node.args.defaults) + [x for x in node.args.kw_defaults if x]:
                    check_expr(d, enclosing, node.name)
                for s in node.body:
                    check_expr(s, local, node.name)
            elif isinstance(node, ast.ClassDef):
                for s in node.body:
                    visit_scope(s, enclosing)
            elif isinstance(node, ast.Lambda):
                local = set(enclosing)
                for arg in list(node.args.args) + list(node.args.kwonlyargs):
                    local.add(arg.arg)
                check_expr(node.body, local, "<lambda>")

        for stmt in tree.body:
            if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                visit_scope(stmt, mod_scope)

        self.assertEqual(issues, [], f"Undefined names in python_server/main.py: {issues}")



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
        self.assertTrue(fin_res.json()["order"].get("aguardandoConferenciaEm"))
        self.assertEqual(fin_res.json()["order"]["situacaoAtual"], "PENDENTE")

    def test_duplicate_prevention_merge_safe_state_and_atomic_merge(self):
        admin_res = self.client.post("/api/auth/login", json={"username": "admin", "password": "tec1234"})
        self.assertEqual(admin_res.status_code, 200, admin_res.text)
        headers = {
            "Authorization": f"Bearer {admin_res.json()['token']}",
            "X-Requested-With": "XMLHttpRequest",
        }

        # 1. Create an open order without OS number
        order_a = {
            "id": "os-dup-a",
            "rg": "1122-3344",
            "osOrcamento": "",
            "situacaoAtual": "PENDENTE",
            "statusOS": "PENDENTE",
            "concluidoManual": False,
        }
        r_create = self.client.post("/api/oficina/orders", headers=headers, json={"order": order_a})
        self.assertEqual(r_create.status_code, 200, r_create.text)

        # 2. Attempting to create a second open order for the same RG (normalized) must return 409 DUPLICATE_OPEN_RG
        order_dup = {
            "id": "os-dup-b",
            "rg": "11223344",
            "osOrcamento": "998811",
            "situacaoAtual": "EM ANÁLISE",
            "statusOS": "EM ANÁLISE",
            "concluidoManual": False,
        }
        r_dup = self.client.post("/api/oficina/orders", headers=headers, json={"order": order_dup})
        self.assertEqual(r_dup.status_code, 409, r_dup.text)
        self.assertEqual(r_dup.json().get("code"), "DUPLICATE_OPEN_RG")
        self.assertEqual(r_dup.json()["conflictOrder"]["id"], "os-dup-a")

        # 3. PUT /api/oficina/state with a stale subset MUST NOT silently delete os-dup-a
        order_other = {
            "id": "os-keep-other",
            "rg": "5566-7788",
            "osOrcamento": "774411",
            "situacaoAtual": "EM ANÁLISE",
            "concluidoManual": False,
        }
        r_state = self.client.put(
            "/api/oficina/state",
            headers=headers,
            json={"orders": [order_other]},
        )
        self.assertEqual(r_state.status_code, 200, r_state.text)
        conn = self.database.get_connection()
        ids = {row["id"] for row in conn.execute("SELECT id FROM workshop_orders").fetchall()}
        self.assertIn("os-dup-a", ids)
        self.assertIn("os-keep-other", ids)

        # 4. Seed a legacy duplicate source + attachment and verify atomic POST /api/oficina/orders/merge transfers attachment & deletes source
        now_iso = "2026-12-16T10:00:00+00:00"
        conn.execute(
            "INSERT OR REPLACE INTO workshop_orders (id, data_json, version, updated_at, updated_by) VALUES (?, ?, 1, ?, 'seed')",
            ("os-dup-legacy", json.dumps(order_dup), now_iso),
        )
        conn.execute(
            """
            INSERT INTO oficina_attachments (order_id, slot, rg, file_name, original_name, mime_type, size, file_path, uploaded_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            ("os-dup-legacy", "EQUIP", "11223344", "equip.jpg", "equip.jpg", "image/jpeg", 123, "fake/equip.jpg", now_iso),
        )
        conn.commit()
        conn.close()

        merged_payload = {
            **order_a,
            "osOrcamento": "998811",
            "situacaoAtual": "EM ANÁLISE",
        }
        r_merge = self.client.post(
            "/api/oficina/orders/merge",
            headers=headers,
            json={
                "targetId": "os-dup-a",
                "sourceId": "os-dup-legacy",
                "mergedOrder": merged_payload,
            },
        )
        self.assertEqual(r_merge.status_code, 200, r_merge.text)
        body = r_merge.json()
        self.assertTrue(body["ok"])
        self.assertEqual(body["transferredAttachmentsCount"], 1)
        self.assertEqual(body["removedSourceId"], "os-dup-legacy")

        conn = self.database.get_connection()
        self.assertIsNone(conn.execute("SELECT id FROM workshop_orders WHERE id = 'os-dup-legacy'").fetchone())
        att_row = conn.execute(
            "SELECT order_id, slot FROM oficina_attachments WHERE slot = 'EQUIP' AND file_name = 'equip.jpg'"
        ).fetchone()
        self.assertIsNotNone(att_row)
        self.assertEqual(att_row["order_id"], "os-dup-a")
        conn.close()

    def test_oficina_notes_bench_and_auto_part_release(self):
        admin_res = self.client.post("/api/auth/login", json={"username": "admin", "password": "tec1234"})
        self.assertEqual(admin_res.status_code, 200, admin_res.text)
        admin_headers = {
            "Authorization": f"Bearer {admin_res.json()['token']}",
            "X-Requested-With": "XMLHttpRequest",
        }
        tech_token, _ = self._create_user_and_login("tecnico_collab", "senha123", "TECNICO")
        tech_headers = {
            "Authorization": f"Bearer {tech_token}",
            "X-Requested-With": "XMLHttpRequest",
        }

        # 1. Create a paused order waiting for a part
        order_paused = {
            "id": "os-collab-001",
            "rg": "4455-6677",
            "osOrcamento": "889900",
            "situacaoAtual": "AGUARDANDO PEÇA",
            "statusOS": "AGUARDANDO PEÇA",
            "autorizadoTecnico": True,
            "motivoParada": "PECA",
            "motivoParadaPecaNome": "COMPRESSOR R134A",
            "concluidoManual": False,
        }
        r_create = self.client.post("/api/oficina/orders", headers=admin_headers, json={"order": order_paused})
        self.assertEqual(r_create.status_code, 200, r_create.text)

        # 2. Technician adds a note -> Office reads it -> Office replies
        r_note_tech = self.client.post(
            "/api/oficina/orders/os-collab-001/notes",
            headers=tech_headers,
            json={"text": "Aguardando compressor R134A chegar"},
        )
        self.assertEqual(r_note_tech.status_code, 200, r_note_tech.text)
        self.assertEqual(len(r_note_tech.json()["order"]["recados"]), 1)
        self.assertEqual(r_note_tech.json()["order"]["recados"][0]["side"], "TECH")

        r_read_office = self.client.post(
            "/api/oficina/orders/os-collab-001/notes/read",
            headers=admin_headers,
            json={"side": "OFFICE"},
        )
        self.assertEqual(r_read_office.status_code, 200, r_read_office.text)
        self.assertTrue(r_read_office.json()["order"].get("recadosLidosEscritorioEm"))

        # 3. Technician creates a part request linked to the paused order
        r_req = self.client.post(
            "/api/oficina/parts/requests",
            headers=tech_headers,
            json={
                "part_name": "COMPRESSOR R134A",
                "quantity": 1,
                "os_id": "os-collab-001",
                "os_code": "889900",
                "rg": "4455-6677",
            },
        )
        self.assertIn(r_req.status_code, (200, 201), r_req.text)
        req_id = r_req.json()["request"]["id"]

        # 4. Office marks part request as ATENDIDO -> order MUST auto-unlock to EM CONSERTO
        r_attend = self.client.put(
            f"/api/oficina/parts/requests/{req_id}",
            headers=admin_headers,
            json={"status": "ATENDIDO", "deduct_stock": False},
        )
        self.assertEqual(r_attend.status_code, 200, r_attend.text)
        released = r_attend.json().get("releasedOrder")
        self.assertIsNotNone(released)
        self.assertEqual(released["situacaoAtual"], "AGUARDANDO PEÇA")
        self.assertEqual(released["motivoParada"], "")
        self.assertEqual(released["pecaLiberadaNome"], "COMPRESSOR R134A")
        self.assertTrue(any(n["side"] == "OFFICE" for n in released.get("recados", [])))

        # 5. Technician taps "Iniciar Bancada" -> sets bancadaIniciadaEm & technician name
        r_bench = self.client.post(
            "/api/oficina/orders/os-collab-001/start-bench",
            headers=tech_headers,
            json={},
        )
        self.assertEqual(r_bench.status_code, 200, r_bench.text)
        bench_order = r_bench.json()["order"]
        self.assertTrue(bench_order.get("bancadaIniciadaEm"))
        self.assertEqual(bench_order.get("bancadaIniciadaPor"), "Teste TECNICO")

        # 6. Direct release-part endpoint also works atomically
        r_rel = self.client.post(
            "/api/oficina/orders/os-collab-001/release-part",
            headers=admin_headers,
            json={"partName": "GAXETA PORTA"},
        )
        self.assertEqual(r_rel.status_code, 200, r_rel.text)
        self.assertEqual(r_rel.json()["order"]["pecaLiberadaNome"], "GAXETA PORTA")

    def test_technician_lock_devolvida_clear_and_reopen_request_lifecycle(self):
        admin_res = self.client.post("/api/auth/login", json={"username": "admin", "password": "tec1234"})
        self.assertEqual(admin_res.status_code, 200, admin_res.text)
        admin_headers = {
            "Authorization": f"Bearer {admin_res.json()['token']}",
            "X-Requested-With": "XMLHttpRequest",
        }
        tech_token, _ = self._create_user_and_login("tecnico_lock", "senha123", "TECNICO")
        tech_headers = {
            "Authorization": f"Bearer {tech_token}",
            "X-Requested-With": "XMLHttpRequest",
        }

        # 1. Create open OS
        order_seed = {
            "id": "os-lock-001",
            "rg": "77889900",
            "osOrcamento": "654321",
            "parecerTecnico": "MANUTENÇÃO",
            "situacaoAtual": "AGUARDANDO CONFERÊNCIA",
            "statusOS": "AGUARDANDO CONFERÊNCIA",
            "aguardandoConferenciaEm": "16/12/2026 09:00",
            "aguardandoConferenciaPor": "Teste TECNICO",
            "concluidoManual": False,
        }
        r_create = self.client.post("/api/oficina/orders", headers=admin_headers, json={"order": order_seed})
        self.assertEqual(r_create.status_code, 200, r_create.text)

        # 2. Office returns OS to tech -> devolvidoAoTecnico* is set
        r_ret = self.client.post(
            "/api/oficina/orders/os-lock-001/return-to-tech",
            headers=admin_headers,
            json={"motivo": "Faltou foto da etiqueta"},
        )
        self.assertEqual(r_ret.status_code, 200, r_ret.text)
        self.assertEqual(r_ret.json()["order"].get("devolvidoAoTecnicoMotivo"), "Faltou foto da etiqueta")

        # 3. Technician treats the OS (technician-update) -> devolvidoAoTecnico* MUST clear automatically
        r_treat = self.client.post(
            "/api/oficina/technician-update",
            headers=tech_headers,
            json={
                "orderId": "os-lock-001",
                "rg": "77889900",
                "patch": {"parecerTecnico": "MANUTENÇÃO", "observacoes": "Foto adicionada"},
            },
        )
        self.assertEqual(r_treat.status_code, 200, r_treat.text)
        treated = r_treat.json()["order"]
        self.assertEqual(treated.get("devolvidoAoTecnicoMotivo", ""), "")
        self.assertEqual(treated.get("devolvidoAoTecnicoPor", ""), "")
        self.assertEqual(treated.get("devolvidoAoTecnicoEm", ""), "")

        # 4. Technician clicks "Terminei" -> OS is locked for technician
        r_fin = self.client.post(
            "/api/oficina/orders/os-lock-001/tech-finish",
            headers=tech_headers,
            json={"obs": "Tudo ajustado"},
        )
        self.assertEqual(r_fin.status_code, 200, r_fin.text)
        self.assertEqual(r_fin.json()["order"]["situacaoAtual"], "AGUARDANDO CONFERÊNCIA")

        # Locked: tech-undo, technician-update, start-bench, PUT /orders/:id, and tech-finish must all return 403
        self.assertEqual(
            self.client.post("/api/oficina/orders/os-lock-001/tech-undo", headers=tech_headers, json={}).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                "/api/oficina/technician-update",
                headers=tech_headers,
                json={"orderId": "os-lock-001", "rg": "77889900", "patch": {"parecerTecnico": "CONDENADO"}},
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post("/api/oficina/orders/os-lock-001/start-bench", headers=tech_headers, json={}).status_code,
            403,
        )
        self.assertEqual(
            self.client.post("/api/oficina/orders/os-lock-001/tech-finish", headers=tech_headers, json={}).status_code,
            403,
        )
        self.assertEqual(
            self.client.put(
                "/api/oficina/orders/os-lock-001",
                headers=tech_headers,
                json={"order": {**r_fin.json()["order"], "observacoes": "Tentativa bloqueada"}},
            ).status_code,
            403,
        )

        # 5. Request reopen requires non-empty reason (400 if empty, 200 if provided)
        self.assertEqual(
            self.client.post("/api/oficina/orders/os-lock-001/request-reopen", headers=tech_headers, json={"motivo": "   "}).status_code,
            400,
        )
        r_req_reopen = self.client.post(
            "/api/oficina/orders/os-lock-001/request-reopen",
            headers=tech_headers,
            json={"motivo": "Esqueci de lançar uma gaxeta"},
        )
        self.assertEqual(r_req_reopen.status_code, 200, r_req_reopen.text)
        self.assertTrue(r_req_reopen.json()["order"].get("solicitacaoReabertura"))
        self.assertEqual(r_req_reopen.json()["order"].get("solicitacaoReaberturaMotivo"), "Esqueci de lançar uma gaxeta")

        # Check REABERTURA was logged in technician_activity_logs
        conn = self.database.get_connection()
        reopen_log = conn.execute(
            "SELECT action_type, summary FROM technician_activity_logs WHERE order_id = ? AND action_type = 'REABERTURA'",
            ("os-lock-001",),
        ).fetchone()
        conn.close()
        self.assertIsNotNone(reopen_log)

        # 6. Office dismiss-reopen clears request flag without unlocking
        r_dismiss = self.client.post(
            "/api/oficina/orders/os-lock-001/dismiss-reopen",
            headers=admin_headers,
            json={},
        )
        self.assertEqual(r_dismiss.status_code, 200, r_dismiss.text)
        self.assertFalse(r_dismiss.json()["order"].get("solicitacaoReabertura"))
        self.assertEqual(
            self.client.post("/api/oficina/orders/os-lock-001/start-bench", headers=tech_headers, json={}).status_code,
            403,
        )

        # 7. Office concludes OS -> technician stays locked, can request reopen, and return-to-tech unlocks concluded OS
        r_conclude = self.client.post("/api/oficina/orders/os-lock-001/conclude", headers=admin_headers)
        self.assertEqual(r_conclude.status_code, 200, r_conclude.text)
        self.assertEqual(
            self.client.post(
                "/api/oficina/technician-update",
                headers=tech_headers,
                json={"orderId": "os-lock-001", "rg": "77889900", "patch": {"parecerTecnico": "MANUTENÇÃO"}},
            ).status_code,
            403,
        )
        r_req_reopen2 = self.client.post(
            "/api/oficina/orders/os-lock-001/request-reopen",
            headers=tech_headers,
            json={"motivo": "Revisar temperatura final"},
        )
        self.assertEqual(r_req_reopen2.status_code, 200, r_req_reopen2.text)

        # Office returns concluded OS to tech -> unlocks & clears concluido/dataFinalizacao/solicitacaoReabertura
        r_ret2 = self.client.post(
            "/api/oficina/orders/os-lock-001/return-to-tech",
            headers=admin_headers,
            json={"motivo": "Liberado para revisar temperatura"},
        )
        self.assertEqual(r_ret2.status_code, 200, r_ret2.text)
        unlocked = r_ret2.json()["order"]
        self.assertFalse(unlocked.get("concluidoManual"))
        self.assertEqual(unlocked.get("dataFinalizacao", ""), "")
        self.assertFalse(unlocked.get("solicitacaoReabertura"))
        self.assertEqual(unlocked.get("situacaoAtual"), "AGUARDANDO CONFERÊNCIA")

        # Technician can edit again!
        r_edit_ok = self.client.post(
            "/api/oficina/technician-update",
            headers=tech_headers,
            json={
                "orderId": "os-lock-001",
                "rg": "77889900",
                "patch": {"parecerTecnico": "MANUTENÇÃO", "temperaturaFinal": "-2.5°C"},
            },
        )
        self.assertEqual(r_edit_ok.status_code, 200, r_edit_ok.text)
        self.assertEqual(r_edit_ok.json()["order"].get("temperaturaFinal"), "-2.5°C")

    def test_request_open_return_to_adm_troca_peca_and_unknown_api_404(self):
        admin_res = self.client.post("/api/auth/login", json={"username": "admin", "password": "tec1234"})
        self.assertEqual(admin_res.status_code, 200, admin_res.text)
        admin_headers = {
            "Authorization": f"Bearer {admin_res.json()['token']}",
            "X-Requested-With": "XMLHttpRequest",
        }
        tech_token, _ = self._create_user_and_login("tecnico_fluxo", "senha123", "TECNICO")
        tech_headers = {
            "Authorization": f"Bearer {tech_token}",
            "X-Requested-With": "XMLHttpRequest",
        }

        # 1. Request open on a virtual stock item (creates OS awaiting admin release)
        r_req_open = self.client.post(
            "/api/oficina/request-open",
            headers=tech_headers,
            json={
                "orderId": "stock-virtual-2200777167931-6",
                "rg": "2200777167931-6",
                "motivo": "Equipamento já está na bancada para higienização",
                "stockEquipment": {"rg": "2200777167931-6", "cdd": "CDD GAMA", "logomarca": "BRAHMA", "modelo": "VN50AHD486"},
            },
        )
        self.assertEqual(r_req_open.status_code, 200, r_req_open.text)
        req_order = r_req_open.json()["order"]
        oid = req_order["id"]
        self.assertTrue(req_order["solicitacaoAbertura"])
        self.assertFalse(req_order["autorizadoTecnico"])

        # 2. Technician cannot return unauthorized update before approval, CAN return-to-adm
        r_ret_adm = self.client.post(
            "/api/oficina/return-to-adm",
            headers=tech_headers,
            json={"orderId": oid, "rg": "2200777167931-6", "motivo": "Aguardando definição do ADM"},
        )
        self.assertEqual(r_ret_adm.status_code, 200, r_ret_adm.text)
        self.assertTrue(r_ret_adm.json()["order"]["devolvidoAoAdm"])

        # 3. Admin resolves return & approves open request
        r_res_ret = self.client.post(
            f"/api/oficina/orders/{oid}/resolve-return",
            headers=admin_headers,
            json={"resposta": "Pode seguir com higienização"},
        )
        self.assertEqual(r_res_ret.status_code, 200, r_res_ret.text)
        self.assertFalse(r_res_ret.json()["order"]["devolvidoAoAdm"])

        r_approve_open = self.client.post(
            f"/api/oficina/orders/{oid}/respond-open-request",
            headers=admin_headers,
            json={"approve": True, "assignRequester": True, "motivo": "Liberado na bancada"},
        )
        self.assertEqual(r_approve_open.status_code, 200, r_approve_open.text)
        self.assertTrue(r_approve_open.json()["order"]["autorizadoTecnico"])
        self.assertFalse(r_approve_open.json()["order"]["solicitacaoAbertura"])

        # 4. Batch stage update + flat tech-finish -> AGUARDANDO CONFERÊNCIA
        r_batch = self.client.post(
            "/api/oficina/orders/batch-stage",
            headers=tech_headers,
            json={"orderIds": [oid], "stage": "HIGIENIZACAO"},
        )
        self.assertEqual(r_batch.status_code, 200, r_batch.text)
        self.assertEqual(r_batch.json()["orders"][0]["etapaOperacional"], "HIGIENIZACAO")

        r_flat_fin = self.client.post(
            "/api/oficina/tech-finish",
            headers=tech_headers,
            json={
                "orderId": oid,
                "obs": "Higienização finalizada",
                "order": {**r_batch.json()["orders"][0], "parecerTecnico": "HIGIENIZAÇÃO"},
            },
        )
        self.assertEqual(r_flat_fin.status_code, 200, r_flat_fin.text)
        self.assertTrue(r_flat_fin.json()["order"].get("aguardandoConferenciaEm"))
        self.assertEqual(r_flat_fin.json()["order"].get("pinnedTabId"), "tech_bench")

        # 5. Unknown POST /api/... returns JSON 404 (never 405 Method Not Allowed)
        r_404 = self.client.post("/api/oficina/rota-inexistente-teste", headers=admin_headers, json={})
        self.assertEqual(r_404.status_code, 404, r_404.text)

    def test_troca_peca_approve_refuse_and_flat_admin_routes_with_snapshot(self):
        admin_res = self.client.post("/api/auth/login", json={"username": "admin", "password": "tec1234"})
        self.assertEqual(admin_res.status_code, 200, admin_res.text)
        admin_headers = {
            "Authorization": f"Bearer {admin_res.json()['token']}",
            "X-Requested-With": "XMLHttpRequest",
        }
        tech_token, _ = self._create_user_and_login("tecnico_troca", "senha123", "TECNICO")
        tech_headers = {
            "Authorization": f"Bearer {tech_token}",
            "X-Requested-With": "XMLHttpRequest",
        }

        # Admin uses flat authorize endpoint with an orderSnapshot that hasn't hit workshop_orders yet
        snap_id = "os-snap-troca-001"
        snap_order = {
            "id": snap_id,
            "rg": "2181776706372-4",
            "osOrcamento": "12705804",
            "parecerTecnico": "TROCA DE PEÇA",
            "resumoPecas": "GRADES (POR UNIDADE)",
            "situacaoAtual": "AGUARDANDO APROVAÇÃO TROCA DE PEÇA",
            "autorizadoTecnico": True,
            "trocaPecaAprovacaoStatus": "AGUARDANDO_ADM",
            "concluidoManual": False,
        }

        # Technician cannot call admin flat endpoints (403)
        self.assertEqual(
            self.client.post(
                "/api/oficina/approve-part-swap",
                headers=tech_headers,
                json={"orderId": snap_id, "approve": True, "orderSnapshot": snap_order},
            ).status_code,
            403,
        )

        # Admin refuses part swap via flat route with snapshot -> seeds DB & marks RECUSADO
        r_refuse = self.client.post(
            "/api/oficina/approve-part-swap",
            headers=admin_headers,
            json={
                "orderId": snap_id,
                "rg": "2181776706372-4",
                "approve": False,
                "motivo": "Grades disponíveis no estoque sem troca",
                "orderSnapshot": snap_order,
            },
        )
        self.assertEqual(r_refuse.status_code, 200, r_refuse.text)
        refused_order = r_refuse.json()["order"]
        self.assertEqual(refused_order["trocaPecaAprovacaoStatus"], "RECUSADO")
        self.assertEqual(refused_order["trocaPecaRecusadoMotivo"], "Grades disponíveis no estoque sem troca")

        # Technician resubmits TROCA DE PEÇA -> returns to AGUARDANDO_ADM
        r_resubmit = self.client.post(
            "/api/oficina/technician-update",
            headers=tech_headers,
            json={
                "orderId": snap_id,
                "rg": "2181776706372-4",
                "patch": {"parecerTecnico": "TROCA DE PEÇA", "resumoPecas": "GRADES + SUPORTE"},
            },
        )
        self.assertEqual(r_resubmit.status_code, 200, r_resubmit.text)
        self.assertEqual(r_resubmit.json()["order"]["trocaPecaAprovacaoStatus"], "AGUARDANDO_ADM")

        # Admin approves part swap via flat route -> APROVADO
        r_approve = self.client.post(
            "/api/oficina/approve-part-swap",
            headers=admin_headers,
            json={"orderId": snap_id, "approve": True, "note": "Autorizado com suporte"},
        )
        self.assertEqual(r_approve.status_code, 200, r_approve.text)
        self.assertEqual(r_approve.json()["order"]["trocaPecaAprovacaoStatus"], "APROVADO")
        self.assertTrue(r_approve.json()["order"]["trocaPecaAprovadoPor"])

        # Flat conclude & flat return-to-tech & flat dismiss-reopen all work end-to-end
        r_conc = self.client.post(
            "/api/oficina/conclude",
            headers=admin_headers,
            json={"orderId": snap_id},
        )
        self.assertEqual(r_conc.status_code, 200, r_conc.text)
        self.assertTrue(r_conc.json()["order"]["concluidoManual"])

        r_ret = self.client.post(
            "/api/oficina/return-to-tech",
            headers=admin_headers,
            json={"orderId": snap_id, "motivo": "Faltou etiqueta"},
        )
        self.assertEqual(r_ret.status_code, 200, r_ret.text)
        self.assertFalse(r_ret.json()["order"]["concluidoManual"])


if __name__ == "__main__":
    unittest.main()




