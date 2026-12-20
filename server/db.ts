import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { hashPassword } from './auth.ts';
import { createSyncSnapshotBackup } from './backup.ts';
import { ensureTecDirectories, writeSystemLog } from './paths.ts';

export const APP_VERSION = '3.1.0';
export const CURRENT_SCHEMA_VERSION = 3;

export interface LogSmartSeedRecord {
  STA: string;
  CDD: string;
  'Data Estoque': string;
  HU: string;
  Contrato: string;
  RG: string;
  NF: string;
  OS: string;
  Equipamento: string;
  'Descrição': string;
  Endereco: string;
  Quantidade: number;
  Reservado: number;
  Saldo: number;
  Status: string;
  'Condição': string;
  'Data Fabricação': string;
  Logomarca: string;
  Etiqueta: string;
  Patrimonio: string;
  Voltagem: string;
  Legenda: string;
  'Cliente Nacional': string;
  Canal: string;
  Conectividade: string;
}

export const DEFAULT_USER_COLUMNS = ['cdd', 'rg', 'logomarca', 'modelo', 'etiqueta', 'status', 'condicao', 'data_estoque'];

export const ALL_EQUIPMENT_COLUMNS = [
  { key: 'cdd', label: 'CDD', logSmartKey: 'CDD' },
  { key: 'rg', label: 'RG', logSmartKey: 'RG' },
  { key: 'logomarca', label: 'Logomarca', logSmartKey: 'Logomarca' },
  { key: 'modelo', label: 'Modelo', logSmartKey: 'Equipamento' },
  { key: 'etiqueta', label: 'Etiqueta', logSmartKey: 'Etiqueta' },
  { key: 'status', label: 'Status', logSmartKey: 'Status' },
  { key: 'condicao', label: 'Condição', logSmartKey: 'Condição' },
  { key: 'data_estoque', label: 'Data Entrada Estoque', logSmartKey: 'Data Estoque' },
  { key: 'descricao', label: 'Descrição', logSmartKey: 'Descrição' },
  { key: 'endereco', label: 'Endereço', logSmartKey: 'Endereco' },
  { key: 'rua', label: 'Rua', logSmartKey: 'Rua' },
  { key: 'patrimonio', label: 'Patrimônio', logSmartKey: 'Patrimonio' },
  { key: 'voltagem', label: 'Voltagem', logSmartKey: 'Voltagem' },
  { key: 'nf', label: 'NF Log Smart', logSmartKey: 'NF' },
  { key: 'os', label: 'OS', logSmartKey: 'OS' },
  { key: 'hu', label: 'HU', logSmartKey: 'HU' },
  { key: 'contrato', label: 'Contrato', logSmartKey: 'Contrato' },
  { key: 'sta', label: 'STA', logSmartKey: 'STA' },
  { key: 'data_fabricacao', label: 'Data Fabricação', logSmartKey: 'Data Fabricação' },
  { key: 'quantidade', label: 'Quantidade', logSmartKey: 'Quantidade' },
  { key: 'reservado', label: 'Reservado', logSmartKey: 'Reservado' },
  { key: 'saldo', label: 'Saldo', logSmartKey: 'Saldo' },
  { key: 'legenda', label: 'Legenda', logSmartKey: 'Legenda' },
  { key: 'cliente_nacional', label: 'Cliente Nacional', logSmartKey: 'Cliente Nacional' },
  { key: 'canal', label: 'Canal', logSmartKey: 'Canal' },
  { key: 'conectividade', label: 'Conectividade', logSmartKey: 'Conectividade' },
];

let dbInstance: Database.Database | null = null;

export function getDbPath(customRoot?: string): string {
  const paths = ensureTecDirectories(customRoot);
  return path.join(paths.banco_de_dados, 'tec_estoque.db');
}

export function normalizePtSql(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function getDb(): Database.Database {
  if (!dbInstance) {
    const dbPath = getDbPath();
    const hadExistingDb = fs.existsSync(dbPath) && fs.statSync(dbPath).size > 4096;
    dbInstance = new Database(dbPath);
    dbInstance.pragma('journal_mode = WAL');
    dbInstance.pragma('foreign_keys = ON');
    dbInstance.function('NORM_PT', { deterministic: true }, normalizePtSql);
    initializeSchema(dbInstance, hadExistingDb);
    seedInitialDatabase(dbInstance);
  }
  return dbInstance;
}

export function reopenDb(): Database.Database {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors
    }
    dbInstance = null;
  }
  return getDb();
}

export function recordAuditLog(
  db: Database.Database,
  opts: {
    module: 'ESTOQUE' | 'LABASQUE_ESTOQUE' | 'OFICINA' | 'INVENTARIO' | 'IMPORTACAO' | 'FISCAL' | 'ROTAS' | 'MURAL' | 'ADMIN_DIARIAS' | 'SISTEMA' | 'USUARIOS';
    action: string;
    entityRg?: string;
    entityId?: string | number;
    summary: string;
    details?: unknown;
    userId?: number | null;
    userName: string;
  }
): void {
  try {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO audit_logs (module, action, entity_rg, entity_id, summary, details_json, user_id, user_name, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      opts.module,
      opts.action,
      String(opts.entityRg || ''),
      opts.entityId !== undefined && opts.entityId !== null ? String(opts.entityId) : '',
      opts.summary,
      JSON.stringify(opts.details || {}),
      opts.userId ?? null,
      opts.userName || 'Sistema',
      now
    );
  } catch {
    // Non-blocking audit write
  }
}

export function initializeSchema(db: Database.Database, hadExistingDb = false): void {
  // Check existing schema version BEFORE running migrations on an existing DB
  if (hadExistingDb) {
    try {
      const hasSettings = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='app_settings'")
        .get();
      let storedSchemaVersion = 0;
      if (hasSettings) {
        const verRow = db.prepare("SELECT value_json FROM app_settings WHERE key = 'schema_version'").get() as
          | { value_json: string }
          | undefined;
        if (verRow) {
          storedSchemaVersion = Number(JSON.parse(verRow.value_json)) || 0;
        }
      }
      if (storedSchemaVersion < CURRENT_SCHEMA_VERSION) {
        createSyncSnapshotBackup(
          db,
          'Sistema (Pré-Migração)',
          `Backup automático pré-migração v${storedSchemaVersion} -> v${CURRENT_SCHEMA_VERSION}`
        );
      }
    } catch (err) {
      writeSystemLog('WARN', 'Aviso ao criar backup pré-migração', { error: String(err) });
    }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'OPERADOR',
      permissions_json TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS equipments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rg TEXT NOT NULL UNIQUE,
      cdd TEXT NOT NULL DEFAULT '',
      logomarca TEXT NOT NULL DEFAULT '',
      modelo TEXT NOT NULL DEFAULT '',
      etiqueta TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Disponível',
      condicao TEXT NOT NULL DEFAULT '',
      sta TEXT NOT NULL DEFAULT '',
      data_estoque TEXT NOT NULL DEFAULT '',
      hu TEXT NOT NULL DEFAULT '',
      contrato TEXT NOT NULL DEFAULT '',
      nf TEXT NOT NULL DEFAULT '',
      os TEXT NOT NULL DEFAULT '',
      descricao TEXT NOT NULL DEFAULT '',
      endereco TEXT NOT NULL DEFAULT '',
      rua TEXT NOT NULL DEFAULT '',
      quantidade REAL NOT NULL DEFAULT 1,
      reservado REAL NOT NULL DEFAULT 0,
      saldo REAL NOT NULL DEFAULT 1,
      data_fabricacao TEXT NOT NULL DEFAULT '',
      patrimonio TEXT NOT NULL DEFAULT '',
      voltagem TEXT NOT NULL DEFAULT '',
      legenda TEXT NOT NULL DEFAULT '',
      cliente_nacional TEXT NOT NULL DEFAULT '',
      canal TEXT NOT NULL DEFAULT '',
      conectividade TEXT NOT NULL DEFAULT '',
      logsmart_raw_json TEXT NOT NULL DEFAULT '{}',
      tec_overrides_json TEXT NOT NULL DEFAULT '{}',
      locked_fields_json TEXT NOT NULL DEFAULT '[]',
      custom_fields_json TEXT NOT NULL DEFAULT '{}',
      source_version_id INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      tag_type TEXT NOT NULL DEFAULT '',
      tag_comment TEXT NOT NULL DEFAULT '',
      tag_highlight INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT 'Sistema'
    );

    CREATE INDEX IF NOT EXISTS idx_equipments_active ON equipments(is_active);
    CREATE INDEX IF NOT EXISTS idx_equipments_cdd ON equipments(cdd);
    CREATE INDEX IF NOT EXISTS idx_equipments_status ON equipments(status);
    CREATE INDEX IF NOT EXISTS idx_equipments_logomarca ON equipments(logomarca);
    CREATE INDEX IF NOT EXISTS idx_equipments_etiqueta ON equipments(etiqueta);

    CREATE TABLE IF NOT EXISTS observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      equipment_rg TEXT NOT NULL,
      content TEXT NOT NULL,
      author_id INTEGER,
      author_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_observations_rg ON observations(equipment_rg);

    CREATE TABLE IF NOT EXISTS movement_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      equipment_rg TEXT NOT NULL,
      action_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      user_id INTEGER,
      user_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_movements_rg ON movement_logs(equipment_rg);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      module TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_rg TEXT NOT NULL DEFAULT '',
      entity_id TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      user_id INTEGER,
      user_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_module ON audit_logs(module);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_rg ON audit_logs(entity_rg);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_name);

    CREATE TABLE IF NOT EXISTS attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      equipment_rg TEXT NOT NULL,
      category TEXT NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      rel_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      uploaded_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_attachments_rg ON attachments(equipment_rg);

    CREATE TABLE IF NOT EXISTS fiscal_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      equipment_rg TEXT NOT NULL,
      nf_type TEXT NOT NULL,
      nf_number TEXT NOT NULL DEFAULT '',
      access_key TEXT NOT NULL DEFAULT '',
      issue_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pendente',
      notes TEXT NOT NULL DEFAULT '',
      pdf_attachment_id INTEGER,
      xml_attachment_id INTEGER,
      updated_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_fiscal_rg ON fiscal_records(equipment_rg);

    CREATE TABLE IF NOT EXISTS segregated_equipments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rg TEXT NOT NULL,
      cdd TEXT NOT NULL DEFAULT '',
      logomarca TEXT NOT NULL DEFAULT '',
      modelo TEXT NOT NULL DEFAULT '',
      etiqueta TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '',
      condicao TEXT NOT NULL DEFAULT '',
      sta TEXT NOT NULL DEFAULT '',
      data_estoque TEXT NOT NULL DEFAULT '',
      hu TEXT NOT NULL DEFAULT '',
      contrato TEXT NOT NULL DEFAULT '',
      nf TEXT NOT NULL DEFAULT '',
      os TEXT NOT NULL DEFAULT '',
      descricao TEXT NOT NULL DEFAULT '',
      endereco TEXT NOT NULL DEFAULT '',
      rua TEXT NOT NULL DEFAULT '',
      data_fabricacao TEXT NOT NULL DEFAULT '',
      patrimonio TEXT NOT NULL DEFAULT '',
      voltagem TEXT NOT NULL DEFAULT '',
      legenda TEXT NOT NULL DEFAULT '',
      cliente_nacional TEXT NOT NULL DEFAULT 'Não',
      canal TEXT NOT NULL DEFAULT 'Off',
      conectividade TEXT NOT NULL DEFAULT 'Não',
      segregation_reason TEXT NOT NULL DEFAULT '',
      investigation_status TEXT NOT NULL DEFAULT 'Em análise',
      tag_type TEXT NOT NULL DEFAULT '',
      tag_comment TEXT NOT NULL DEFAULT '',
      tag_highlight INTEGER NOT NULL DEFAULT 0,
      promoted_to_stock INTEGER NOT NULL DEFAULT 0,
      promoted_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_segregated_rg ON segregated_equipments(rg);
    CREATE INDEX IF NOT EXISTS idx_segregated_status ON segregated_equipments(investigation_status);

    CREATE TABLE IF NOT EXISTS segregated_observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      segregated_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      author_id INTEGER,
      author_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (segregated_id) REFERENCES segregated_equipments(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_segregated_obs_sid ON segregated_observations(segregated_id);

    CREATE TABLE IF NOT EXISTS segregated_attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      segregated_id INTEGER NOT NULL,
      category TEXT NOT NULL DEFAULT 'DOCUMENTO',
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      rel_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      uploaded_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (segregated_id) REFERENCES segregated_equipments(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_segregated_att_sid ON segregated_attachments(segregated_id);

    CREATE TABLE IF NOT EXISTS import_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version_number INTEGER NOT NULL,
      filename TEXT NOT NULL,
      stored_path TEXT NOT NULL DEFAULT '',
      total_rows INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'EM_CONFERENCIA',
      summary_json TEXT NOT NULL DEFAULT '{}',
      uploaded_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      approved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS import_diffs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version_id INTEGER NOT NULL,
      rg TEXT NOT NULL,
      diff_type TEXT NOT NULL,
      changed_fields_json TEXT NOT NULL DEFAULT '[]',
      previous_data_json TEXT NOT NULL DEFAULT '{}',
      new_data_json TEXT NOT NULL DEFAULT '{}',
      resolution TEXT NOT NULL DEFAULT 'PENDENTE',
      resolved_by TEXT,
      resolved_at TEXT,
      FOREIGN KEY (version_id) REFERENCES import_versions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_import_diffs_version ON import_diffs(version_id);

    CREATE TABLE IF NOT EXISTS inventories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      inventory_type TEXT NOT NULL DEFAULT 'SEMANAL',
      cdd_filter TEXT NOT NULL DEFAULT 'TODOS',
      status TEXT NOT NULL DEFAULT 'ABERTO',
      responsible_name TEXT NOT NULL,
      participants_json TEXT NOT NULL DEFAULT '[]',
      expected_count INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      paused_at TEXT,
      closed_at TEXT,
      applied_to_stock INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS inventory_scans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inventory_id INTEGER NOT NULL,
      rg TEXT NOT NULL,
      scan_status TEXT NOT NULL,
      read_method TEXT NOT NULL DEFAULT 'MANUAL',
      found_cdd TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      scanned_by TEXT NOT NULL,
      scanned_at TEXT NOT NULL,
      resolved_action TEXT NOT NULL DEFAULT 'PENDENTE',
      review_status TEXT NOT NULL DEFAULT 'CONFIRMADO',
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      last_duplicate_at TEXT,
      last_duplicate_by TEXT,
      override_reason TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (inventory_id) REFERENCES inventories(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_inv_scans_inv ON inventory_scans(inventory_id);

    CREATE TABLE IF NOT EXISTS inventory_duplicate_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inventory_id INTEGER NOT NULL,
      rg TEXT NOT NULL,
      first_scanned_by TEXT NOT NULL,
      first_scanned_at TEXT NOT NULL,
      attempted_by TEXT NOT NULL,
      attempted_at TEXT NOT NULL,
      was_overridden INTEGER NOT NULL DEFAULT 0,
      override_reason TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (inventory_id) REFERENCES inventories(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_inv_dups_inv ON inventory_duplicate_logs(inventory_id);

    CREATE TABLE IF NOT EXISTS exit_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      equipment_rg TEXT NOT NULL,
      cdd TEXT NOT NULL DEFAULT '',
      logomarca TEXT NOT NULL DEFAULT '',
      modelo TEXT NOT NULL DEFAULT '',
      etiqueta TEXT NOT NULL DEFAULT '',
      status_at_exit TEXT NOT NULL DEFAULT '',
      condicao_at_exit TEXT NOT NULL DEFAULT '',
      exit_date TEXT NOT NULL,
      responsible TEXT NOT NULL,
      reason TEXT NOT NULL,
      observations TEXT NOT NULL DEFAULT '',
      snapshot_json TEXT NOT NULL DEFAULT '{}',
      recorded_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS catalogs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      catalog_type TEXT NOT NULL,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#64748B',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(catalog_type, name)
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id INTEGER NOT NULL,
      pref_key TEXT NOT NULL,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, pref_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS backup_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      rel_path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      backup_type TEXT NOT NULL DEFAULT 'MANUAL',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS system_updates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version TEXT NOT NULL,
      package_name TEXT NOT NULL,
      package_type TEXT NOT NULL,
      status TEXT NOT NULL,
      backup_filename TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      applied_by TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oficina_state (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workshop_orders (
      id TEXT PRIMARY KEY,
      version INTEGER NOT NULL DEFAULT 1,
      data_json TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_workshop_orders_updated ON workshop_orders(updated_at);

    CREATE TABLE IF NOT EXISTS workshop_parts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      compatible_models TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 0 CHECK(quantity >= 0),
      min_stock INTEGER NOT NULL DEFAULT 1,
      shelf TEXT NOT NULL DEFAULT '',
      rack_level TEXT NOT NULL DEFAULT '',
      box TEXT NOT NULL DEFAULT '',
      address_code TEXT NOT NULL DEFAULT '',
      origin_type TEXT NOT NULL DEFAULT 'NOVA',
      origin_rg TEXT NOT NULL DEFAULT '',
      to_identify INTEGER NOT NULL DEFAULT 0,
      photo_path TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_workshop_parts_code ON workshop_parts(code);
    CREATE INDEX IF NOT EXISTS idx_workshop_parts_address ON workshop_parts(address_code);
    CREATE INDEX IF NOT EXISTS idx_workshop_parts_shelf ON workshop_parts(shelf);
    CREATE INDEX IF NOT EXISTS idx_workshop_parts_identify ON workshop_parts(to_identify);

    CREATE TABLE IF NOT EXISTS workshop_part_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      part_id INTEGER NOT NULL,
      movement_type TEXT NOT NULL,
      qty_delta INTEGER NOT NULL,
      qty_after INTEGER NOT NULL,
      os_id TEXT NOT NULL DEFAULT '',
      os_code TEXT NOT NULL DEFAULT '',
      rg TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      actor_name TEXT NOT NULL DEFAULT '',
      user_id INTEGER,
      created_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_part_mov_part ON workshop_part_movements(part_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_part_mov_os ON workshop_part_movements(os_id);

    CREATE TABLE IF NOT EXISTS workshop_part_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      part_id INTEGER,
      part_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      os_id TEXT NOT NULL DEFAULT '',
      os_code TEXT NOT NULL DEFAULT '',
      rg TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDENTE',
      notes TEXT NOT NULL DEFAULT '',
      requested_by TEXT NOT NULL DEFAULT '',
      requested_at TEXT NOT NULL DEFAULT '',
      resolved_by TEXT NOT NULL DEFAULT '',
      resolved_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_part_req_status ON workshop_part_requests(status, id DESC);

    CREATE TABLE IF NOT EXISTS workshop_part_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_type TEXT NOT NULL DEFAULT 'MANUAL',
      invoice_number TEXT NOT NULL DEFAULT '',
      invoice_series TEXT NOT NULL DEFAULT '',
      nfe_key TEXT NOT NULL DEFAULT '',
      entry_date TEXT NOT NULL DEFAULT '',
      supplier TEXT NOT NULL DEFAULT '',
      supplier_doc TEXT NOT NULL DEFAULT '',
      reference_type TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      total_items INTEGER NOT NULL DEFAULT 0,
      total_qty INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL DEFAULT '',
      user_id INTEGER,
      created_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_part_entries_date ON workshop_part_entries(entry_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_part_entries_nf ON workshop_part_entries(invoice_number);
    CREATE INDEX IF NOT EXISTS idx_part_entries_nfe_key ON workshop_part_entries(nfe_key);
    CREATE INDEX IF NOT EXISTS idx_part_entries_ref ON workshop_part_entries(reference_type);

    CREATE TABLE IF NOT EXISTS workshop_part_entry_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id INTEGER NOT NULL,
      part_id INTEGER,
      code TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT 'UN',
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      reference_type TEXT NOT NULL DEFAULT '',
      shelf TEXT NOT NULL DEFAULT '',
      rack_level TEXT NOT NULL DEFAULT '',
      box TEXT NOT NULL DEFAULT '',
      address_code TEXT NOT NULL DEFAULT '',
      matched_existing INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (entry_id) REFERENCES workshop_part_entries(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_part_entry_items_entry ON workshop_part_entry_items(entry_id);
    CREATE INDEX IF NOT EXISTS idx_part_entry_items_part ON workshop_part_entry_items(part_id);
    CREATE INDEX IF NOT EXISTS idx_part_entry_items_code ON workshop_part_entry_items(code);

    CREATE TABLE IF NOT EXISTS oficina_attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL,
      slot TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      rel_path TEXT NOT NULL,
      uploaded_at TEXT NOT NULL,
      rg TEXT NOT NULL DEFAULT '',
      uploaded_by TEXT NOT NULL DEFAULT 'Sistema',
      created_at TEXT NOT NULL DEFAULT '',
      UNIQUE(order_id, slot)
    );

    CREATE TABLE IF NOT EXISTS technician_activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      user_name TEXT NOT NULL,
      action_type TEXT NOT NULL,
      order_id TEXT NOT NULL DEFAULT '',
      rg TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tech_activity_read ON technician_activity_logs(is_read, id);
    CREATE INDEX IF NOT EXISTS idx_tech_activity_created ON technician_activity_logs(created_at);

    CREATE TABLE IF NOT EXISTS logistics_pdvs (
      cod_pdv TEXT PRIMARY KEY,
      cliente TEXT NOT NULL DEFAULT '',
      cidade_bairro TEXT NOT NULL DEFAULT '',
      setor TEXT NOT NULL DEFAULT '',
      canal TEXT NOT NULL DEFAULT '',
      solicitante TEXT NOT NULL DEFAULT '',
      endereco TEXT NOT NULL DEFAULT '',
      observacoes TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT 'Sistema',
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS logistics_routes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      previsao TEXT NOT NULL DEFAULT '',
      num_chamado TEXT NOT NULL DEFAULT '',
      canal TEXT NOT NULL DEFAULT '',
      mov TEXT NOT NULL DEFAULT 'P',
      cliente TEXT NOT NULL DEFAULT '',
      cod_pdv TEXT NOT NULL DEFAULT '',
      setor TEXT NOT NULL DEFAULT '',
      prod TEXT NOT NULL DEFAULT '',
      descricao TEXT NOT NULL DEFAULT '',
      cidade_bairro TEXT NOT NULL DEFAULT '',
      rg TEXT NOT NULL DEFAULT '',
      obs_plus TEXT NOT NULL DEFAULT '',
      nf TEXT NOT NULL DEFAULT '',
      abertura TEXT NOT NULL DEFAULT '',
      solicitante TEXT NOT NULL DEFAULT '',
      data_venc TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'AGENDADO',
      contrato TEXT NOT NULL DEFAULT 'AMBEV',
      is_nok INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL DEFAULT 'Sistema',
      updated_by TEXT NOT NULL DEFAULT 'Sistema',
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS labasque_stock_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rg TEXT NOT NULL DEFAULT '',
      patrimonio TEXT NOT NULL DEFAULT '',
      data_recolha TEXT NOT NULL DEFAULT '',
      local_recolha TEXT NOT NULL DEFAULT '',
      observacoes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT 'Sistema',
      updated_by TEXT NOT NULL DEFAULT 'Sistema',
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_labasque_stock_rg ON labasque_stock_items(rg);
    CREATE INDEX IF NOT EXISTS idx_labasque_stock_patrimonio ON labasque_stock_items(patrimonio);
    CREATE INDEX IF NOT EXISTS idx_labasque_stock_data ON labasque_stock_items(data_recolha);

    CREATE TABLE IF NOT EXISTS logistics_products (
      prod_code TEXT NOT NULL,
      descricao TEXT NOT NULL DEFAULT '',
      usage_count INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT NOT NULL DEFAULT 'Sistema',
      updated_at TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (prod_code, descricao)
    );
    CREATE INDEX IF NOT EXISTS idx_logistics_products_code ON logistics_products(prod_code);

    CREATE TABLE IF NOT EXISTS logistics_daily_notes (
      route_date TEXT PRIMARY KEY,
      motorista TEXT NOT NULL DEFAULT '',
      ajudante TEXT NOT NULL DEFAULT '',
      veiculo TEXT NOT NULL DEFAULT '',
      hora_saida TEXT NOT NULL DEFAULT '',
      observacao_geral TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT 'Sistema',
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS mural_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL DEFAULT 'TAREFA',
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      emoji TEXT NOT NULL DEFAULT '📌',
      priority TEXT NOT NULL DEFAULT 'NORMAL',
      needs_attention INTEGER NOT NULL DEFAULT 0,
      is_done INTEGER NOT NULL DEFAULT 0,
      due_date TEXT NOT NULL DEFAULT '',
      recipient_scope TEXT NOT NULL DEFAULT 'ALL',
      recipient_ids_json TEXT NOT NULL DEFAULT '[]',
      recipient_names_json TEXT NOT NULL DEFAULT '[]',
      author_id INTEGER,
      author_name TEXT NOT NULL DEFAULT 'Sistema',
      author_role TEXT NOT NULL DEFAULT '',
      completed_by TEXT NOT NULL DEFAULT '',
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_logistics_routes_previsao ON logistics_routes(previsao);
    CREATE INDEX IF NOT EXISTS idx_logistics_routes_status ON logistics_routes(status);
    CREATE INDEX IF NOT EXISTS idx_logistics_routes_cod_pdv ON logistics_routes(cod_pdv);
    CREATE INDEX IF NOT EXISTS idx_logistics_routes_rg ON logistics_routes(rg);
    CREATE INDEX IF NOT EXISTS idx_mural_posts_state ON mural_posts(is_done, needs_attention, created_at);

    CREATE TABLE IF NOT EXISTS admin_diarias_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      person_name TEXT NOT NULL,
      entry_date TEXT NOT NULL,
      entry_type TEXT NOT NULL DEFAULT 'DIARIA',
      amount REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      is_settled INTEGER NOT NULL DEFAULT 0,
      settled_at TEXT,
      created_by TEXT NOT NULL DEFAULT 'Administrador',
      updated_by TEXT NOT NULL DEFAULT 'Administrador',
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_admin_diarias_date ON admin_diarias_entries(entry_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_admin_diarias_person ON admin_diarias_entries(person_name);
    CREATE INDEX IF NOT EXISTS idx_admin_diarias_settled ON admin_diarias_entries(is_settled);

    CREATE TABLE IF NOT EXISTS admin_diarias_people (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      role_label TEXT NOT NULL DEFAULT 'Motorista / Ajudante',
      phone TEXT NOT NULL DEFAULT '',
      pix_key TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_admin_diarias_people_name ON admin_diarias_people(full_name);

    CREATE TABLE IF NOT EXISTS admin_diarias_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      person_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      is_pinned INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL DEFAULT 'Administrador',
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_admin_diarias_notes_pin ON admin_diarias_notes(is_pinned DESC, updated_at DESC);

    CREATE TABLE IF NOT EXISTS nf_return_collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      manifest_code TEXT NOT NULL UNIQUE,
      collection_date TEXT NOT NULL,
      driver_name TEXT NOT NULL,
      driver_cpf TEXT NOT NULL DEFAULT '',
      driver_rg_doc TEXT NOT NULL DEFAULT '',
      driver_phone TEXT NOT NULL DEFAULT '',
      truck_plate TEXT NOT NULL DEFAULT '',
      trailer_plate TEXT NOT NULL DEFAULT '',
      carrier_name TEXT NOT NULL DEFAULT '',
      checker_name TEXT NOT NULL DEFAULT '',
      departure_time TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_nf_ret_col_date ON nf_return_collections(collection_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_nf_ret_col_driver ON nf_return_collections(driver_name);
    CREATE INDEX IF NOT EXISTS idx_nf_ret_col_plate ON nf_return_collections(truck_plate);

    CREATE TABLE IF NOT EXISTS nf_return_collection_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      collection_id INTEGER NOT NULL,
      equipment_rg TEXT NOT NULL,
      etiqueta TEXT NOT NULL DEFAULT '',
      modelo TEXT NOT NULL DEFAULT '',
      logomarca TEXT NOT NULL DEFAULT '',
      cdd TEXT NOT NULL DEFAULT '',
      status_snapshot TEXT NOT NULL DEFAULT '',
      nf_retorno_num TEXT NOT NULL DEFAULT '',
      nf_retorno_access_key TEXT NOT NULL DEFAULT '',
      nf_retorno_sent_date TEXT NOT NULL DEFAULT '',
      item_notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (collection_id) REFERENCES nf_return_collections(id) ON DELETE CASCADE
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_nf_ret_col_items_uniq ON nf_return_collection_items(collection_id, equipment_rg);
    CREATE INDEX IF NOT EXISTS idx_nf_ret_col_items_rg ON nf_return_collection_items(equipment_rg);
  `);

  // Additive migrations on equipments
  const equipCols = db.prepare('PRAGMA table_info(equipments)').all() as Array<{ name: string }>;
  const colNames = new Set(equipCols.map((c) => c.name));
  if (!colNames.has('cliente_nacional')) {
    db.exec(`ALTER TABLE equipments ADD COLUMN cliente_nacional TEXT NOT NULL DEFAULT ''`);
    if (colNames.has('cliente') && colNames.has('nacional')) {
      db.exec(`
        UPDATE equipments
        SET cliente_nacional = CASE WHEN COALESCE(cliente, '') != '' THEN cliente ELSE 'Não' END,
            canal = CASE WHEN nacional IN ('On', 'Off') THEN nacional ELSE canal END
        WHERE cliente_nacional = ''
      `);
    }
  } else if (colNames.has('cliente') && colNames.has('nacional')) {
    db.exec(`
      UPDATE equipments
      SET cliente_nacional = CASE WHEN COALESCE(cliente, '') != '' THEN cliente ELSE 'Não' END,
          canal = CASE WHEN nacional IN ('On', 'Off') AND canal IN ('Não', 'Sim', '') THEN nacional ELSE canal END
      WHERE cliente_nacional = ''
    `);
  }

  if (!colNames.has('tag_type')) {
    db.exec(`ALTER TABLE equipments ADD COLUMN tag_type TEXT NOT NULL DEFAULT ''`);
  }
  if (!colNames.has('tag_comment')) {
    db.exec(`ALTER TABLE equipments ADD COLUMN tag_comment TEXT NOT NULL DEFAULT ''`);
  }
  if (!colNames.has('tag_highlight')) {
    db.exec(`ALTER TABLE equipments ADD COLUMN tag_highlight INTEGER NOT NULL DEFAULT 0`);
  }
  if (!colNames.has('rua')) {
    db.exec(`ALTER TABLE equipments ADD COLUMN rua TEXT NOT NULL DEFAULT ''`);
  }

  // Additive migrations on fiscal_records (NF de Retorno sent/collected tracking)
  const fiscalCols = db.prepare('PRAGMA table_info(fiscal_records)').all() as Array<{ name: string }>;
  const fiscalColNames = new Set(fiscalCols.map((c) => c.name));
  if (!fiscalColNames.has('sent_date')) {
    db.exec(`ALTER TABLE fiscal_records ADD COLUMN sent_date TEXT NOT NULL DEFAULT ''`);
  }
  if (!fiscalColNames.has('collected_date')) {
    db.exec(`ALTER TABLE fiscal_records ADD COLUMN collected_date TEXT NOT NULL DEFAULT ''`);
  }
  if (!fiscalColNames.has('collected_by')) {
    db.exec(`ALTER TABLE fiscal_records ADD COLUMN collected_by TEXT NOT NULL DEFAULT ''`);
  }
  if (!fiscalColNames.has('collected_notes')) {
    db.exec(`ALTER TABLE fiscal_records ADD COLUMN collected_notes TEXT NOT NULL DEFAULT ''`);
  }
  if (!fiscalColNames.has('collected_driver_cpf')) {
    db.exec(`ALTER TABLE fiscal_records ADD COLUMN collected_driver_cpf TEXT NOT NULL DEFAULT ''`);
  }
  if (!fiscalColNames.has('collected_truck_plate')) {
    db.exec(`ALTER TABLE fiscal_records ADD COLUMN collected_truck_plate TEXT NOT NULL DEFAULT ''`);
  }
  if (!fiscalColNames.has('collection_id')) {
    db.exec(`ALTER TABLE fiscal_records ADD COLUMN collection_id INTEGER`);
  }

  // Additive migrations on mural_posts (direct user messaging support)
  const muralCols = db.prepare('PRAGMA table_info(mural_posts)').all() as Array<{ name: string }>;
  const muralColNames = new Set(muralCols.map((c) => c.name));
  if (!muralColNames.has('recipient_scope')) {
    db.exec(`ALTER TABLE mural_posts ADD COLUMN recipient_scope TEXT NOT NULL DEFAULT 'ALL'`);
  }
  if (!muralColNames.has('recipient_ids_json')) {
    db.exec(`ALTER TABLE mural_posts ADD COLUMN recipient_ids_json TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!muralColNames.has('recipient_names_json')) {
    db.exec(`ALTER TABLE mural_posts ADD COLUMN recipient_names_json TEXT NOT NULL DEFAULT '[]'`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_equipments_tag_type ON equipments(tag_type)');

  // Additive migrations on inventory_scans
  const scanCols = new Set(
    (db.prepare('PRAGMA table_info(inventory_scans)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!scanCols.has('review_status')) {
    db.exec(`ALTER TABLE inventory_scans ADD COLUMN review_status TEXT NOT NULL DEFAULT 'CONFIRMADO'`);
  }
  if (!scanCols.has('duplicate_count')) {
    db.exec(`ALTER TABLE inventory_scans ADD COLUMN duplicate_count INTEGER NOT NULL DEFAULT 0`);
  }
  if (!scanCols.has('last_duplicate_at')) {
    db.exec(`ALTER TABLE inventory_scans ADD COLUMN last_duplicate_at TEXT`);
  }
  if (!scanCols.has('last_duplicate_by')) {
    db.exec(`ALTER TABLE inventory_scans ADD COLUMN last_duplicate_by TEXT`);
  }
  if (!scanCols.has('override_reason')) {
    db.exec(`ALTER TABLE inventory_scans ADD COLUMN override_reason TEXT NOT NULL DEFAULT ''`);
  }

  // Additive migrations on oficina_attachments
  const ofAttCols = new Set(
    (db.prepare('PRAGMA table_info(oficina_attachments)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!ofAttCols.has('rg')) {
    db.exec(`ALTER TABLE oficina_attachments ADD COLUMN rg TEXT NOT NULL DEFAULT ''`);
  }
  if (!ofAttCols.has('uploaded_by')) {
    db.exec(`ALTER TABLE oficina_attachments ADD COLUMN uploaded_by TEXT NOT NULL DEFAULT 'Sistema'`);
  }
  if (!ofAttCols.has('created_at')) {
    db.exec(`ALTER TABLE oficina_attachments ADD COLUMN created_at TEXT NOT NULL DEFAULT ''`);
  }

  // Additive migrations on workshop_parts (NF, data entrada, fornecedor, unidade, referencia AMB/OAMB)
  const wpCols = new Set(
    (db.prepare('PRAGMA table_info(workshop_parts)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!wpCols.has('reference_type')) {
    db.exec(`ALTER TABLE workshop_parts ADD COLUMN reference_type TEXT NOT NULL DEFAULT ''`);
  }
  if (!wpCols.has('invoice_number')) {
    db.exec(`ALTER TABLE workshop_parts ADD COLUMN invoice_number TEXT NOT NULL DEFAULT ''`);
  }
  if (!wpCols.has('entry_date')) {
    db.exec(`ALTER TABLE workshop_parts ADD COLUMN entry_date TEXT NOT NULL DEFAULT ''`);
  }
  if (!wpCols.has('supplier')) {
    db.exec(`ALTER TABLE workshop_parts ADD COLUMN supplier TEXT NOT NULL DEFAULT ''`);
  }
  if (!wpCols.has('unit')) {
    db.exec(`ALTER TABLE workshop_parts ADD COLUMN unit TEXT NOT NULL DEFAULT 'UN'`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_workshop_parts_ref ON workshop_parts(reference_type)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_workshop_parts_nf ON workshop_parts(invoice_number)');

  // Additive migrations on workshop_part_movements (NF, data entrada, referencia AMB/OAMB, entry_id)
  const wpmCols = new Set(
    (db.prepare('PRAGMA table_info(workshop_part_movements)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!wpmCols.has('invoice_number')) {
    db.exec(`ALTER TABLE workshop_part_movements ADD COLUMN invoice_number TEXT NOT NULL DEFAULT ''`);
  }
  if (!wpmCols.has('entry_date')) {
    db.exec(`ALTER TABLE workshop_part_movements ADD COLUMN entry_date TEXT NOT NULL DEFAULT ''`);
  }
  if (!wpmCols.has('reference_type')) {
    db.exec(`ALTER TABLE workshop_part_movements ADD COLUMN reference_type TEXT NOT NULL DEFAULT ''`);
  }
  if (!wpmCols.has('entry_id')) {
    db.exec(`ALTER TABLE workshop_part_movements ADD COLUMN entry_id INTEGER`);
  }

  // Additive migrations on inventories (brand_filter, status_filter, condition_filter)
  const invCols = new Set(
    (db.prepare('PRAGMA table_info(inventories)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!invCols.has('brand_filter')) {
    db.exec(`ALTER TABLE inventories ADD COLUMN brand_filter TEXT NOT NULL DEFAULT 'TODOS'`);
  }
  if (!invCols.has('status_filter')) {
    db.exec(`ALTER TABLE inventories ADD COLUMN status_filter TEXT NOT NULL DEFAULT 'TODOS'`);
  }
  if (!invCols.has('condition_filter')) {
    db.exec(`ALTER TABLE inventories ADD COLUMN condition_filter TEXT NOT NULL DEFAULT 'TODOS'`);
  }

  // Additive migrations on logistics_routes (sort_order, is_nok, contrato)
  const routeCols = new Set(
    (db.prepare('PRAGMA table_info(logistics_routes)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!routeCols.has('sort_order')) {
    db.exec(`ALTER TABLE logistics_routes ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0`);
    db.exec(`UPDATE logistics_routes SET sort_order = id WHERE sort_order = 0`);
  }
  if (!routeCols.has('is_nok')) {
    db.exec(`ALTER TABLE logistics_routes ADD COLUMN is_nok INTEGER NOT NULL DEFAULT 0`);
  }
  if (!routeCols.has('contrato')) {
    db.exec(`ALTER TABLE logistics_routes ADD COLUMN contrato TEXT NOT NULL DEFAULT 'AMBEV'`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_logistics_routes_sort ON logistics_routes(sort_order)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_logistics_routes_contrato ON logistics_routes(contrato)');

  // Additive migrations on logistics_pdvs (lat, lng, place_id, formatted_address)
  const pdvCols = new Set(
    (db.prepare('PRAGMA table_info(logistics_pdvs)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!pdvCols.has('lat')) {
    db.exec(`ALTER TABLE logistics_pdvs ADD COLUMN lat REAL`);
  }
  if (!pdvCols.has('lng')) {
    db.exec(`ALTER TABLE logistics_pdvs ADD COLUMN lng REAL`);
  }
  if (!pdvCols.has('place_id')) {
    db.exec(`ALTER TABLE logistics_pdvs ADD COLUMN place_id TEXT NOT NULL DEFAULT ''`);
  }
  if (!pdvCols.has('formatted_address')) {
    db.exec(`ALTER TABLE logistics_pdvs ADD COLUMN formatted_address TEXT NOT NULL DEFAULT ''`);
  }

  // Additive migration on admin_diarias_notes (person_name)
  const diariaNoteCols = new Set(
    (db.prepare('PRAGMA table_info(admin_diarias_notes)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!diariaNoteCols.has('person_name')) {
    db.exec(`ALTER TABLE admin_diarias_notes ADD COLUMN person_name TEXT NOT NULL DEFAULT ''`);
  }

  // Additive migration on users (must_change_password)
  const userCols = new Set(
    (db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!userCols.has('must_change_password')) {
    db.exec(`ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0`);
  }

  const prefRows = db
    .prepare("SELECT user_id, value_json FROM user_preferences WHERE pref_key = 'visible_columns'")
    .all() as Array<{ user_id: number; value_json: string }>;
  const updPref = db.prepare("UPDATE user_preferences SET value_json = ? WHERE user_id = ? AND pref_key = 'visible_columns'");
  for (const row of prefRows) {
    try {
      const cols = JSON.parse(row.value_json);
      if (Array.isArray(cols) && (cols.includes('cliente') || cols.includes('nacional'))) {
        const mapped = Array.from(
          new Set(cols.map((c: string) => (c === 'cliente' || c === 'nacional' ? 'cliente_nacional' : c)))
        );
        updPref.run(JSON.stringify(mapped), row.user_id);
      }
    } catch {
      // ignore invalid json
    }
  }

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO app_settings (key, value_json, updated_at)
    VALUES ('schema_version', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run(JSON.stringify(CURRENT_SCHEMA_VERSION), now);
}

export function seedInitialDatabase(db: Database.Database): void {
  const now = new Date().toISOString();

  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (username, full_name, password_hash, role, permissions_json, is_active, must_change_password, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, 1, 1, ?, ?)
    `);
    insertUser.run('admin', 'Administrador TEC', hashPassword('tec1234'), 'ADMINISTRADOR', now, now);
    insertUser.run('supervisor', 'Supervisor Oficina', hashPassword('sup1234'), 'SUPERVISOR', now, now);
    insertUser.run('operador', 'Operador Estoque', hashPassword('op1234'), 'OPERADOR', now, now);
    insertUser.run('consulta', 'Consulta Estoque', hashPassword('con1234'), 'CONSULTA', now, now);
  }

  const upsertSettingIfAbsent = db.prepare(
    'INSERT OR IGNORE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)'
  );

  upsertSettingIfAbsent.run(
    'company',
    JSON.stringify({
      name: 'REFRIMAXX GERENCIADOR',
      cnpj: '',
      address: '',
      phone: '',
      logoDataUrl: '/assets/refrimaxx-logo.png',
    }),
    now
  );
  upsertSettingIfAbsent.run(
    'theme',
    JSON.stringify({
      mode: 'light',
      primary: '#140F5E',
      secondary: '#D97706',
      background: '#F4F6FA',
      surface: '#FFFFFF',
      menuBg: '#FFFFFF',
      buttonBg: '#140F5E',
    }),
    now
  );
  upsertSettingIfAbsent.run(
    'inventory_rules',
    JSON.stringify({
      blockDuplicates: true,
      allowUnregisteredRegistration: true,
      requireConferenceBeforeApply: true,
      weeklyDay: 'Segunda-feira',
      quarterlyReminderDays: 90,
    }),
    now
  );
  upsertSettingIfAbsent.run(
    'backup_config',
    JSON.stringify({
      autoDailyEnabled: true,
      autoHour: '23:00',
      retentionCount: 14,
      lastAutoBackupDate: '',
    }),
    now
  );
  upsertSettingIfAbsent.run(
    'alerts_config',
    JSON.stringify({
      maintenanceAlertDays: 7,
      lowPartThreshold: 2,
    }),
    now
  );
  upsertSettingIfAbsent.run(
    'https_config',
    JSON.stringify({
      enabled: true,
      port: 3443,
    }),
    now
  );
  db.prepare(
    `INSERT INTO app_settings (key, value_json, updated_at) VALUES ('current_version', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  ).run(JSON.stringify(APP_VERSION), now);

  // One-time brand upgrade for untouched legacy defaults (preserves any custom company name/logo/theme)
  const brandMigrated = db.prepare("SELECT key FROM app_settings WHERE key = 'refrimaxx_brand_v1'").get();
  if (!brandMigrated) {
    const companyRow = db.prepare("SELECT value_json FROM app_settings WHERE key = 'company'").get() as
      | { value_json: string }
      | undefined;
    if (companyRow) {
      try {
        const parsed = JSON.parse(companyRow.value_json);
        let changed = false;
        if (!parsed.name || parsed.name.trim() === 'ESTOQUE TEC. MOVIMENTAÇÃO') {
          parsed.name = 'REFRIMAXX GERENCIADOR';
          changed = true;
        }
        if (!parsed.logoDataUrl) {
          parsed.logoDataUrl = '/assets/refrimaxx-logo.png';
          changed = true;
        }
        if (typeof parsed.address === 'string' && parsed.address.trim() === 'Brasília / Gama - DF') {
          parsed.address = '';
          changed = true;
        }
        if (changed) {
          db.prepare("UPDATE app_settings SET value_json = ?, updated_at = ? WHERE key = 'company'").run(
            JSON.stringify(parsed),
            now
          );
        }
      } catch {
        // ignore invalid json
      }
    }

    const themeRow = db.prepare("SELECT value_json FROM app_settings WHERE key = 'theme'").get() as
      | { value_json: string }
      | undefined;
    if (themeRow) {
      try {
        const parsed = JSON.parse(themeRow.value_json);
        if (
          parsed &&
          String(parsed.primary || '').toUpperCase() === '#1E40AF' &&
          String(parsed.buttonBg || '').toUpperCase() === '#1E40AF'
        ) {
          parsed.primary = '#140F5E';
          parsed.secondary = '#D97706';
          parsed.background = '#F4F6FA';
          parsed.buttonBg = '#140F5E';
          db.prepare("UPDATE app_settings SET value_json = ?, updated_at = ? WHERE key = 'theme'").run(
            JSON.stringify(parsed),
            now
          );
        }
      } catch {
        // ignore invalid json
      }
    }

    db.prepare(
      "INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES ('refrimaxx_brand_v1', 'true', ?)"
    ).run(now);
  }

  // Base generic status & condition catalogs (no pre-loaded equipment data in fresh installs)
  const statusColors: Record<string, { color: string; isScrap?: boolean; isBlocked?: boolean }> = {
    'Disponível': { color: '#15803D' },
    'Aguardando OS de Reprocesso': { color: '#D97706' },
    'Aguardando Check List': { color: '#0369A1' },
    'Reservado': { color: '#6D28D9' },
    'BLOQUEADO': { color: '#DC2626', isBlocked: true },
    'Descartado': { color: '#475569', isScrap: true },
    'Laudo Reprovado': { color: '#B91C1C' },
    'Aguardando Aprovação de Descarte': { color: '#9A3412', isScrap: true },
    'Em manutenção': { color: '#C2410C' },
    'Sucata': { color: '#334155', isScrap: true },
  };

  const conditionColors: Record<string, string> = {
    'Liberado': '#15803D',
    'Em manutenção': '#D97706',
    'Retrabalhado': '#0369A1',
    'Retido Hub': '#7C3AED',
    'Descarte': '#475569',
    'Bloqueado': '#DC2626',
    'Novo': '#059669',
    'Sucata': '#334155',
  };

  const insertCatalog = db.prepare(`
    INSERT OR IGNORE INTO catalogs (catalog_type, name, color, metadata_json, sort_order, is_active)
    VALUES (?, ?, ?, ?, ?, 1)
  `);

  Object.entries(statusColors).forEach(([name, meta], idx) => {
    insertCatalog.run('STATUS', name, meta.color, JSON.stringify(meta), idx + 1);
  });
  Object.entries(conditionColors).forEach(([name, color], idx) => {
    insertCatalog.run('CONDICAO', name, color, '{}', idx + 1);
  });

  syncEquipmentCatalogs(db);
  backfillWorkshopOrders(db);
  migrateUserPermissionsV3(db);
}

function migrateUserPermissionsV3(db: Database.Database): void {
  try {
    const done = db
      .prepare("SELECT value_json FROM app_settings WHERE key = 'user_permissions_v3_migrated'")
      .get() as { value_json: string } | undefined;
    if (done) return;

    const users = db
      .prepare('SELECT id, role, permissions_json FROM users')
      .all() as Array<{ id: number; role: string; permissions_json: string | null }>;

    const LEGACY_DEFAULTS: Record<string, string[]> = {
      SUPERVISOR: [
        'view_stock', 'create_stock', 'edit_stock', 'batch_edit', 'delete_stock',
        'import_logsmart', 'approve_import', 'manage_attachments', 'manage_fiscal',
        'manage_scrap', 'run_inventory', 'approve_inventory', 'record_exit',
        'export_reports', 'print_reports', 'view_oficina', 'view_audit',
        'create_os', 'edit_os', 'conclude_os', 'return_os_to_tech', 'reopen_os',
        'delete_os', 'import_os', 'manage_parts', 'view_parts', 'create_parts',
        'edit_parts', 'delete_parts', 'view_rotas', 'create_rotas', 'edit_rotas',
        'delete_rotas', 'import_rotas', 'view_nf_retorno', 'create_nf_retorno',
        'edit_nf_retorno', 'delete_nf_retorno', 'import_nf_retorno', 'view_mural',
        'create_mural', 'edit_mural', 'delete_mural', 'create_audit', 'edit_audit',
        'report_stock', 'report_oficina', 'report_rotas', 'report_nf_retorno',
        'report_exits', 'report_audit', 'manage_backups', 'reset_user_passwords',
      ],
      OPERADOR: [
        'view_stock', 'create_stock', 'edit_stock', 'manage_attachments',
        'manage_fiscal', 'manage_scrap', 'run_inventory', 'export_reports',
        'print_reports', 'view_oficina', 'create_os', 'edit_os', 'conclude_os',
        'view_rotas', 'create_rotas', 'edit_rotas', 'import_rotas',
        'view_nf_retorno', 'create_nf_retorno', 'edit_nf_retorno', 'import_nf_retorno',
        'view_mural', 'create_mural', 'report_stock', 'report_oficina',
        'report_rotas', 'report_nf_retorno',
      ],
      TECNICO: ['view_oficina', 'edit_os', 'manage_attachments', 'view_parts'],
      CONSULTA: [
        'view_stock', 'export_reports', 'print_reports', 'view_oficina',
        'view_parts', 'view_rotas', 'view_nf_retorno', 'view_mural',
        'report_stock', 'report_oficina', 'report_rotas', 'report_nf_retorno',
      ],
      AUDITOR: ['view_audit', 'create_audit', 'edit_audit', 'report_audit'],
    };

    const now = new Date().toISOString();
    const upd = db.prepare('UPDATE users SET permissions_json = ?, updated_at = ? WHERE id = ?');
    const tx = db.transaction(() => {
      for (const u of users) {
        if (u.role === 'ADMINISTRADOR') continue;
        let current: string[] = [];
        if (u.permissions_json) {
          try {
            const parsed = JSON.parse(u.permissions_json);
            if (Array.isArray(parsed)) current = parsed.map(String);
          } catch {
            current = [];
          }
        }
        const preserved = new Set<string>(current.length > 0 ? current : (LEGACY_DEFAULTS[u.role] || []));
        if (preserved.has('manage_fiscal') || preserved.has('manage_scrap')) {
          preserved.add('view_nf_retorno');
          preserved.add('create_nf_retorno');
          preserved.add('edit_nf_retorno');
          preserved.add('import_nf_retorno');
        }
        if (preserved.has('manage_parts')) {
          preserved.add('view_parts');
          preserved.add('create_parts');
          preserved.add('edit_parts');
          preserved.add('delete_parts');
        }
        if (preserved.has('export_reports') || preserved.has('print_reports')) {
          preserved.add('report_stock');
          if (preserved.has('view_oficina')) preserved.add('report_oficina');
          preserved.add('report_rotas');
          preserved.add('report_nf_retorno');
          if (preserved.has('record_exit')) preserved.add('report_exits');
        }
        if (preserved.has('conclude_os') && u.role === 'SUPERVISOR') {
          preserved.add('return_os_to_tech');
        }
        if (u.role === 'AUDITOR' && preserved.size === 0) {
          preserved.add('view_audit');
          preserved.add('create_audit');
          preserved.add('edit_audit');
          preserved.add('report_audit');
        }
        upd.run(JSON.stringify(Array.from(preserved)), now, u.id);
      }
      db.prepare(`
        INSERT OR REPLACE INTO app_settings (key, value_json, updated_at)
        VALUES ('user_permissions_v3_migrated', 'true', ?)
      `).run(now);
    });
    tx();
  } catch (err) {
    writeSystemLog('WARN', `Falha na migração de permissões v3: ${String(err)}`);
  }
}

function backfillWorkshopOrders(db: Database.Database): void {
  try {
    const row = db
      .prepare("SELECT value_json, updated_at FROM oficina_state WHERE key = 'orders'")
      .get() as { value_json: string; updated_at: string } | undefined;
    if (!row?.value_json) return;
    const parsed = JSON.parse(row.value_json);
    if (!Array.isArray(parsed) || parsed.length === 0) return;

    const existingCount = (db.prepare('SELECT COUNT(*) as c FROM workshop_orders').get() as { c: number }).c;
    if (existingCount > 0) return;

    const ins = db.prepare(`
      INSERT OR IGNORE INTO workshop_orders (id, version, data_json, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    const fallbackAt = row.updated_at || new Date().toISOString();
    const tx = db.transaction(() => {
      for (let i = 0; i < parsed.length; i += 1) {
        const ord = parsed[i];
        if (!ord || typeof ord !== 'object') continue;
        const oid = String((ord as Record<string, unknown>).id || `os-migrated-${i + 1}`).trim();
        if (!oid) continue;
        const ver = Math.max(1, Number((ord as Record<string, unknown>).version || 1));
        const normalized = { ...(ord as Record<string, unknown>), id: oid, version: ver };
        const actor = String((ord as Record<string, unknown>).lastTouchedBy || 'Migracao');
        ins.run(oid, ver, JSON.stringify(normalized), actor, fallbackAt);
      }
    });
    tx();
  } catch (err) {
    writeSystemLog('WARN', `Falha no backfill de workshop_orders: ${String(err)}`);
  }
}

export function syncEquipmentCatalogs(db: Database.Database): void {
  const defaultConditions: Array<[string, string]> = [
    ['Liberado', '#15803D'],
    ['Em manutenção', '#D97706'],
    ['Retrabalhado', '#0369A1'],
    ['Retido Hub', '#7C3AED'],
    ['Descarte', '#475569'],
    ['Bloqueado', '#DC2626'],
    ['Novo', '#059669'],
    ['Sucata', '#334155'],
  ];
  const insertCat = db.prepare(`
    INSERT OR IGNORE INTO catalogs (catalog_type, name, color, metadata_json, sort_order, is_active)
    VALUES (?, ?, ?, ?, ?, 1)
  `);
  for (const [name, color] of defaultConditions) {
    const existsLower = db
      .prepare('SELECT id FROM catalogs WHERE catalog_type = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))')
      .get('CONDICAO', name);
    if (!existsLower) {
      insertCat.run('CONDICAO', name, color, '{}', 99);
    }
  }

  // Seed default editable Stock Markings (MARCACAO_ESTOQUE) if table has none for that type
  const existingMarkingsCount = (
    db.prepare("SELECT COUNT(*) as c FROM catalogs WHERE catalog_type = 'MARCACAO_ESTOQUE'").get() as { c: number }
  ).c;
  if (existingMarkingsCount === 0) {
    const defaultMarkings: Array<[string, string, string, number]> = [
      ['Saída em Contingência', '#D97706', 'SAIDA_CONTINGENCIA', 1],
      ['Outras Saídas', '#7C3AED', 'OUTRAS_SAIDAS', 2],
      ['Em Análise', '#0891B2', 'EM_ANALISE', 3],
    ];
    for (const [name, color, code, order] of defaultMarkings) {
      insertCat.run('MARCACAO_ESTOQUE', name, color, JSON.stringify({ code }), order);
    }
  }

  // Seed default editable Oficina catalogs (situations + pareceres) if none exist
  const existingOfSit = (
    db.prepare("SELECT COUNT(*) as c FROM catalogs WHERE catalog_type = 'OFICINA_SITUACAO'").get() as { c: number }
  ).c;
  if (existingOfSit === 0) {
    const sits: Array<[string, string, number]> = [
      ['ORÇAMENTO APROVADO', '#15803D', 1],
      ['AGUARDANDO APROVAÇÃO', '#D97706', 2],
      ['EM MANUTENÇÃO', '#1D4ED8', 3],
      ['AGUARDANDO PEÇA', '#7C3AED', 4],
      ['CONCLUÍDA', '#0F766E', 5],
      ['REPROVADO / SUCATA', '#DC2626', 6],
    ];
    for (const [name, color, order] of sits) {
      insertCat.run('OFICINA_SITUACAO', name, color, '{}', order);
    }
  }

  const pairs: Array<{ col: 'condicao' | 'status' | 'cdd' | 'logomarca' | 'modelo'; type: string; color: string }> = [
    { col: 'condicao', type: 'CONDICAO', color: '#475569' },
    { col: 'status', type: 'STATUS', color: '#475569' },
    { col: 'cdd', type: 'CDD', color: '#1E40AF' },
    { col: 'logomarca', type: 'MARCA', color: '#334155' },
    { col: 'modelo', type: 'MODELO', color: '#475569' },
  ];

  for (const { col, type, color } of pairs) {
    const distinctRows = db
      .prepare(`SELECT DISTINCT TRIM(${col}) as val FROM equipments WHERE is_active = 1 AND TRIM(${col}) != ''`)
      .all() as Array<{ val: string }>;
    for (const r of distinctRows) {
      const existsLower = db
        .prepare('SELECT id FROM catalogs WHERE catalog_type = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))')
        .get(type, r.val);
      if (!existsLower) {
        insertCat.run(type, r.val, color, '{}', 99);
      }
    }
  }
}

