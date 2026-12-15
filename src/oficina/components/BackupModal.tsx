import { getTodayIsoSp } from '../../lib/brTime';
import React, { useEffect, useState } from 'react';
import { ServiceOrder, AppConfig } from '../types';
import { apiFetch, buildAuthenticatedFileUrl } from '../../lib/api';
import {
  exportAllAttachmentsBase64,
  importAllAttachmentsBase64,
  getAutoBackupSnapshot,
  SerializedAttachmentRecord,
  AutoBackupSnapshot,
} from '../utils/attachmentsDb';
import { scanAllLegacyOrdersInStorage, LegacySnapshotFound } from '../utils/storageMigration';
import { X, HardDriveDownload, Upload, CheckCircle2, AlertCircle, Database, RefreshCw, History, Archive, Download } from 'lucide-react';

interface BackupModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: ServiceOrder[];
  parts: string[];
  config: AppConfig;
  lastSavedAt: string;
  onRestoreBackup: (data: {
    orders: ServiceOrder[];
    parts: string[];
    config: AppConfig;
  }) => void;
  onBackupExported?: (exportedAtIso: string) => void;
  canManageBackups: boolean;
}

interface FullBackupFile {
  version: number;
  exportedAt: string;
  orders: ServiceOrder[];
  parts: string[];
  config: AppConfig;
  attachments?: SerializedAttachmentRecord[];
}

export const BackupModal: React.FC<BackupModalProps> = ({
  isOpen,
  onClose,
  orders,
  parts,
  config,
  lastSavedAt,
  onRestoreBackup,
  onBackupExported,
  canManageBackups,
}) => {
  const [includeAttachments, setIncludeAttachments] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [lastUnifiedFilename, setLastUnifiedFilename] = useState('');
  const [autoSnapshot, setAutoSnapshot] = useState<AutoBackupSnapshot | null>(null);
  const [legacyFound, setLegacyFound] = useState<LegacySnapshotFound[]>([]);

  useEffect(() => {
    if (isOpen) {
      setStatusMsg('');
      setErrorMsg('');
      setLastUnifiedFilename('');
      getAutoBackupSnapshot().then(snap => setAutoSnapshot(snap));
      setLegacyFound(scanAllLegacyOrdersInStorage());
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleExportBackup = async () => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const attachments = includeAttachments ? await exportAllAttachmentsBase64() : [];
      const payload: FullBackupFile = {
        version: 2,
        exportedAt: new Date().toISOString(),
        orders,
        parts,
        config,
        attachments,
      };
      const jsonStr = JSON.stringify(payload, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `backup_oficina_tec_mov_${getTodayIsoSp()}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      onBackupExported?.(payload.exportedAt);

      setStatusMsg(
        `Backup salvo com sucesso! (${orders.length} OS, ${parts.length} peças${
          includeAttachments ? `, ${attachments.length} anexos` : ''
        }).`
      );
    } catch (err) {
      console.error(err);
      setErrorMsg('Erro ao gerar o arquivo de backup.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateFullSystemBackup = async () => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    setLastUnifiedFilename('');
    try {
      const result = await apiFetch<{ filename: string }>('/api/backups/create', {
        method: 'POST',
        body: JSON.stringify({ notes: 'Backup único completo solicitado pela Oficina' }),
      });
      setLastUnifiedFilename(result.filename);
      onBackupExported?.(new Date().toISOString());
      setStatusMsg(
        `Backup único completo criado com sucesso (Estoque, Oficina + Fotos, Rotas, Mural e Auditoria): ${result.filename}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível gerar o backup único completo.');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as FullBackupFile;
      if (!Array.isArray(parsed.orders)) {
        setErrorMsg('Arquivo de backup inválido: lista de OS não encontrada.');
        setBusy(false);
        return;
      }

      if (Array.isArray(parsed.attachments) && parsed.attachments.length > 0) {
        await importAllAttachmentsBase64(parsed.attachments);
      }

      onRestoreBackup({
        orders: parsed.orders,
        parts: Array.isArray(parsed.parts) && parsed.parts.length > 0 ? parsed.parts : parts,
        config: parsed.config ? { ...config, ...parsed.config } : config,
      });

      setStatusMsg(
        `Backup restaurado com sucesso! ${parsed.orders.length} OS carregadas.`
      );
    } catch (err) {
      console.error(err);
      setErrorMsg('Falha ao ler arquivo JSON de backup. Verifique se o arquivo é válido.');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreAutoSnapshot = () => {
    if (!autoSnapshot) return;
    onRestoreBackup({
      orders: autoSnapshot.orders,
      parts: autoSnapshot.parts,
      config: { ...config, ...autoSnapshot.config },
    });
    setStatusMsg(
      `Cópia automática restaurada (${autoSnapshot.orders.length} OS de ${new Date(
        autoSnapshot.updatedAt
      ).toLocaleString('pt-BR')}).`
    );
  };

  const handleMergeLegacy = (legacy: LegacySnapshotFound, mode: 'merge' | 'replace') => {
    if (mode === 'replace') {
      onRestoreBackup({ orders: legacy.orders, parts, config });
      setStatusMsg(`Dados de "${legacy.sourceKey}" restaurados (${legacy.orders.length} OS).`);
      return;
    }

    const existingMap = new Map<string, ServiceOrder>();
    for (const o of orders) {
      existingMap.set(o.id, o);
    }
    let added = 0;
    const existingOrcs = new Set(
      orders.map(o => (o.osOrcamento || '').trim().toUpperCase()).filter(Boolean)
    );

    const merged = [...orders];
    for (const item of legacy.orders) {
      const orcKey = (item.osOrcamento || '').trim().toUpperCase();
      if (!existingMap.has(item.id) && (!orcKey || !existingOrcs.has(orcKey))) {
        merged.unshift(item);
        if (orcKey) existingOrcs.add(orcKey);
        added++;
      }
    }
    onRestoreBackup({ orders: merged, parts, config });
    setStatusMsg(`Mesclagem concluída: ${added} OS novas trazidas de "${legacy.sourceKey}".`);
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden text-slate-700 dark:text-slate-200 border border-transparent dark:border-slate-800">
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="text-white px-6 py-4 flex items-center justify-between"
        >
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 bg-sky-500 rounded-xl flex items-center justify-center shadow">
              <Database className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-lg font-bold">Backup Único do Sistema</h3>
              <p className="text-xs text-sky-200">
                Tudo salvo em um só pacote .zip: Estoque, Oficina + Fotos, Rotas, Mural e Auditoria
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {statusMsg && (
            <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 p-3.5 rounded-xl text-xs sm:text-sm font-bold flex items-center space-x-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300 p-3.5 rounded-xl text-xs sm:text-sm font-bold flex items-center space-x-2">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="border-2 border-emerald-300 dark:border-emerald-800 rounded-xl p-4 space-y-3 bg-emerald-50/50 dark:bg-emerald-950/20">
            <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">
              Backup Único Completo do Sistema (.zip) — Recomendado
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Salva em um único arquivo <code>.zip</code> o banco completo de <strong>Estoque</strong>, <strong>Oficina + todas as fotos e anexos</strong> (mesmo em pasta personalizada), <strong>Rotas &amp; Logística</strong>, <strong>Mural</strong> e <strong>Auditoria de Campo</strong>. Para restaurar ou configurar a pasta de fotos/backups, use <strong>Configurações &amp; Backup → Backup &amp; Restauração</strong>.
            </p>
            {canManageBackups ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCreateFullSystemBackup}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-white text-xs font-bold disabled:opacity-50 shadow"
                  style={{ backgroundColor: 'var(--tec-primary)' }}
                >
                  <Archive className="w-4 h-4" />
                  {busy ? 'Gerando backup único...' : 'Gerar Backup Único Completo (.zip)'}
                </button>
                {lastUnifiedFilename && (
                  <a
                    href={buildAuthenticatedFileUrl(`/api/backups/${encodeURIComponent(lastUnifiedFilename)}/download`)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-emerald-600 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 text-xs font-bold"
                  >
                    <Download className="w-4 h-4" />
                    Baixar {lastUnifiedFilename}
                  </a>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                A criação do backup único completo requer permissão de gerenciamento de backups.
              </p>
            )}
          </div>

          {/* Auto-Save Status */}
          <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase">Status da Oficina</p>
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                {orders.length} OS • {parts.length} Peças • Última gravação: {lastSavedAt || 'Agora'}
              </p>
              {autoSnapshot && (
                <p className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold mt-0.5">
                  Cópia de segurança local ativa ({new Date(autoSnapshot.updatedAt).toLocaleString('pt-BR')})
                </p>
              )}
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Último backup manual registrado:{' '}
                <strong className="text-slate-700 dark:text-slate-200">
                  {config.lastManualBackupAt
                    ? new Date(config.lastManualBackupAt).toLocaleString('pt-BR')
                    : 'Ainda não registrado'}
                </strong>
              </p>
            </div>
            {autoSnapshot && (
              <button
                type="button"
                onClick={handleRestoreAutoSnapshot}
                className="px-3.5 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 rounded-xl text-xs font-bold flex items-center justify-center space-x-1.5 shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Recuperar Auto-Backup</span>
              </button>
            )}
          </div>

          {/* Legacy JSON Import / Export (collapsible for migration/compatibility only) */}
          <details className="border border-slate-200 dark:border-slate-700 rounded-xl p-4 bg-slate-50/40 dark:bg-slate-900/40">
            <summary className="cursor-pointer text-xs font-bold text-slate-600 dark:text-slate-300 select-none">
              Opções avançadas / Migração legada da Oficina (.json)
            </summary>
            <div className="mt-4 space-y-4">
              <div className="border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-3 bg-white dark:bg-slate-900">
                <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  Exportar somente dados locais da Oficina (.json)
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Use apenas se precisar transferir dados de um navegador antigo. Para backup completo do sistema, use o botão <strong>Backup Único Completo (.zip)</strong> acima.
                </p>
                <label className="flex items-center space-x-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeAttachments}
                    onChange={e => setIncludeAttachments(e.target.checked)}
                    className="accent-amber-500 w-4 h-4"
                  />
                  <span>Incluir arquivos anexados (PDFs e fotos) no arquivo .json</span>
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleExportBackup}
                  style={{ backgroundColor: 'var(--tec-primary)' }}
                  className="w-full sm:w-auto px-5 py-2.5 hover:opacity-90 disabled:opacity-50 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center space-x-2 shadow"
                >
                  <HardDriveDownload className="w-4 h-4 text-amber-400" />
                  <span>{busy ? 'Gerando...' : 'Exportar Oficina (.json)'}</span>
                </button>
              </div>

              <div className="border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-3 bg-amber-50/30 dark:bg-amber-950/20">
                <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  Importar arquivo legado da Oficina (.json)
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Importa um arquivo <code>.json</code> gerado por versões antigas da Oficina.
                </p>
                <label
                  style={{ backgroundColor: 'var(--tec-button-bg)' }}
                  className="inline-flex items-center space-x-2 px-4 py-2.5 hover:opacity-90 text-white rounded-xl text-xs sm:text-sm font-bold cursor-pointer shadow"
                >
                  <Upload className="w-4 h-4" />
                  <span>Selecionar Backup (.json)</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleRestoreFile}
                    className="hidden"
                    disabled={busy}
                  />
                </label>
              </div>
            </div>
          </details>

          {/* Legacy version recovery if present */}
          {legacyFound.length > 0 && (
            <div className="border border-indigo-200 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-950/30 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center space-x-2 text-indigo-900 dark:text-indigo-200 font-bold text-xs uppercase">
                <History className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>Dados de Versões Anteriores Encontrados Neste PC</span>
              </div>
              {legacyFound.map(leg => (
                <div
                  key={leg.sourceKey}
                  className="bg-white dark:bg-slate-900 border border-indigo-100 dark:border-indigo-800 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <span className="font-bold text-slate-800 dark:text-slate-100">{leg.sourceKey}</span>
                    <span className="text-slate-500 dark:text-slate-400 ml-2">({leg.orders.length} registros)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleMergeLegacy(leg, 'merge')}
                      className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold"
                    >
                      Mesclar Novas OS
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMergeLegacy(leg, 'replace')}
                      className="px-3 py-1.5 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 rounded-lg font-bold"
                    >
                      Restaurar Tudo
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-sm font-bold"
            >
              Fechar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
