import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  Download,
  Eye,
  FileText,
  Loader2,
  Search,
  X,
  AlertCircle,
} from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile, getAuthToken } from '../lib/api';

type ManualCategory =
  | 'Todos'
  | 'Fundamentos'
  | 'Estoque & Controle'
  | 'Oficina & Peças'
  | 'Logística & Campo'
  | 'Fiscal & Gestão';

interface ManualEntry {
  code: string;
  fileName: string;
  title: string;
  shortName: string;
  category: Exclude<ManualCategory, 'Todos'>;
  audience: string;
  pages: number;
  summary: string;
  keywords: string;
  kind: 'module' | 'master' | 'zip';
  available: boolean;
  sizeBytes: number;
  updatedAt: string | null;
}

interface ManualsApiResponse {
  ok: boolean;
  master: ManualEntry | null;
  zip: ManualEntry | null;
  modules: ManualEntry[];
}

const CATEGORIES: ManualCategory[] = [
  'Todos',
  'Fundamentos',
  'Estoque & Controle',
  'Oficina & Peças',
  'Logística & Campo',
  'Fiscal & Gestão',
];

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '-';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
  }
  return `${Math.round(bytes / 1024)} KB`;
}

export const ManualsCenterView: React.FC = () => {
  const [data, setData] = useState<ManualsApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<ManualCategory>('Todos');
  const [downloadingFile, setDownloadingFile] = useState<string>('');
  const [openingPreviewFile, setOpeningPreviewFile] = useState<string>('');
  const [actionError, setActionError] = useState('');
  const [previewState, setPreviewState] = useState<{
    entry: ManualEntry;
    blobUrl: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg('');
    apiFetch<ManualsApiResponse>('/api/manuals')
      .then((res) => {
        if (!active) return;
        setData(res);
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : 'Não foi possível carregar os manuais.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewState?.blobUrl) {
        URL.revokeObjectURL(previewState.blobUrl);
      }
    };
  }, [previewState]);

  const filteredModules = useMemo(() => {
    const list = data?.modules || [];
    const q = search
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    return list.filter((m) => {
      if (activeCategory !== 'Todos' && m.category !== activeCategory) {
        return false;
      }
      if (!q) return true;
      const hay = `${m.code} ${m.title} ${m.shortName} ${m.summary} ${m.audience} ${m.category} ${m.keywords}`
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      return hay.includes(q);
    });
  }, [data, search, activeCategory]);

  const handleDownload = async (entry: ManualEntry) => {
    setActionError('');
    setDownloadingFile(entry.fileName);
    try {
      await downloadAuthenticatedFile(
        `/api/manuals/file/${encodeURIComponent(entry.fileName)}?download=1`,
        entry.fileName
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : `Não foi possível baixar ${entry.shortName}.`
      );
    } finally {
      setDownloadingFile('');
    }
  };

  const handlePreviewPdf = async (entry: ManualEntry) => {
    if (entry.kind === 'zip') {
      await handleDownload(entry);
      return;
    }
    setActionError('');
    setOpeningPreviewFile(entry.fileName);
    try {
      const token = getAuthToken();
      const headers = new Headers();
      headers.set('X-Requested-With', 'XMLHttpRequest');
      if (token) headers.set('Authorization', `Bearer ${token}`);
      const res = await fetch(
        `/api/manuals/file/${encodeURIComponent(entry.fileName)}`,
        { credentials: 'same-origin', headers }
      );
      if (!res.ok) {
        throw new Error(`Falha ao abrir PDF (HTTP ${res.status}).`);
      }
      const blob = await res.blob();
      const pdfBlob = new Blob([blob], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(pdfBlob);
      setPreviewState((prev) => {
        if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
        return { entry, blobUrl };
      });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : `Não foi possível abrir ${entry.shortName}.`
      );
    } finally {
      setOpeningPreviewFile('');
    }
  };

  const closePreview = () => {
    setPreviewState((prev) => {
      if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
      return null;
    });
  };

  const master = data?.master || null;
  const zipBundle = data?.zip || null;
  const totalModulePages = (data?.modules || []).reduce((acc, m) => acc + m.pages, 0);

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 py-5 sm:py-6 space-y-6">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Documentação Oficial · Refrimaxx Gerenciador
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Central de Manuais do Sistema
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
            Consulte no próprio sistema ou baixe em PDF A4 pronto para impressão o manual completo e os guias individuais por módulo para treinamento de cada equipe.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {zipBundle && (
            <button
              type="button"
              disabled={!zipBundle.available || downloadingFile === zipBundle.fileName}
              onClick={() => void handleDownload(zipBundle)}
              className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white dark:text-slate-900 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {downloadingFile === zipBundle.fileName ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Archive className="w-4 h-4" />
              )}
              <span>
                Baixar Pacote ZIP ({formatFileSize(zipBundle.sizeBytes)})
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Action Error Alert */}
      {actionError && (
        <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError('')}
            className="p-1 hover:bg-rose-100 dark:hover:bg-rose-900/50 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Loading State */}
      {loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-36 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse p-5"
            />
          ))}
        </div>
      )}

      {/* Load Error State */}
      {!loading && errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 p-6 text-center space-y-2">
          <AlertCircle className="w-7 h-7 text-rose-600 mx-auto" />
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{errorMsg}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Recarregue a página ou verifique a conexão com o servidor.
          </p>
        </div>
      )}

      {!loading && !errorMsg && (
        <>
          {/* Featured Master Manual */}
          {master && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
              <div className="space-y-2 max-w-3xl">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  <span className="font-semibold text-blue-700 dark:text-blue-400">Edição Unificada</span>
                  <span aria-hidden="true">·</span>
                  <span>10 Módulos Integrados</span>
                  <span aria-hidden="true">·</span>
                  <span>{master.pages} páginas A4</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatFileSize(master.sizeBytes)}</span>
                </div>
                <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
                  {master.title}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  {master.summary} Ideal para impressão encadernada na mesa do escritório, consulta rápida da gestão e integração de novos colaboradores.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={!master.available || openingPreviewFile === master.fileName}
                  onClick={() => void handlePreviewPdf(master)}
                  className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {openingPreviewFile === master.fileName ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                  <span>Ler no Sistema</span>
                </button>
                <button
                  type="button"
                  disabled={!master.available || downloadingFile === master.fileName}
                  onClick={() => void handleDownload(master)}
                  className="px-4 py-2.5 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {downloadingFile === master.fileName ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>Baixar PDF Completo</span>
                </button>
              </div>
            </section>
          )}

          {/* Filter & Search Toolbar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg overflow-x-auto">
              {CATEGORIES.map((cat) => {
                const active = activeCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setActiveCategory(cat)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full lg:w-80 shrink-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar assunto (ex.: Kanban, Peças, Metalfrio)..."
                className="w-full pl-9 pr-8 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  title="Limpar busca"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Count Summary */}
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>
              Exibindo {filteredModules.length} de {data?.modules.length || 0} manuais por módulo
            </span>
            <span>{totalModulePages} páginas individuais disponíveis</span>
          </div>

          {/* Empty Filter State */}
          {filteredModules.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
              <BookOpen className="w-7 h-7 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Nenhum manual encontrado para esse filtro.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setActiveCategory('Todos');
                }}
                className="mt-1 px-3.5 py-2 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
              >
                Limpar filtros
              </button>
            </div>
          ) : (
            /* 10 Module Cards Grid */
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredModules.map((mod) => {
                const isDownloading = downloadingFile === mod.fileName;
                const isOpening = openingPreviewFile === mod.fileName;
                return (
                  <article
                    key={mod.fileName}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>{mod.category}</span>
                        <span>
                          {mod.pages} págs · {formatFileSize(mod.sizeBytes)}
                        </span>
                      </div>

                      <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 leading-snug">
                        {mod.code}. {mod.title}
                      </h3>

                      <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                        {mod.summary}
                      </p>

                      <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
                        Público: {mod.audience}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                        {mod.fileName}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={!mod.available || isOpening}
                          onClick={() => void handlePreviewPdf(mod)}
                          className="px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 transition disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {isOpening ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                          <span>Ler PDF</span>
                        </button>
                        <button
                          type="button"
                          disabled={!mod.available || isDownloading}
                          onClick={() => void handleDownload(mod)}
                          className="px-3 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg inline-flex items-center gap-1.5 transition disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {isDownloading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>Baixar</span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Built-In PDF Reader Modal */}
      {previewState && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-6xl h-[92vh] flex flex-col overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                    {previewState.entry.code === '00'
                      ? previewState.entry.title
                      : `${previewState.entry.code}. ${previewState.entry.title}`}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {previewState.entry.pages} páginas · {formatFileSize(previewState.entry.sizeBytes)}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={downloadingFile === previewState.entry.fileName}
                  onClick={() => void handleDownload(previewState.entry)}
                  className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap shrink-0"
                >
                  {downloadingFile === previewState.entry.fileName ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>Baixar PDF</span>
                </button>
                <button
                  type="button"
                  onClick={closePreview}
                  className="p-2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                  title="Fechar leitor"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 bg-slate-100 dark:bg-slate-950 relative">
              <iframe
                src={previewState.blobUrl}
                title={previewState.entry.title}
                className="w-full h-full border-0"
              />
            </div>

            <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                Se o navegador móvel não exibir o PDF embutido acima, clique em "Baixar PDF" para abrir diretamente no aparelho.
              </span>
              <button
                type="button"
                onClick={closePreview}
                className="font-semibold text-slate-700 dark:text-slate-200 hover:underline whitespace-nowrap shrink-0"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
