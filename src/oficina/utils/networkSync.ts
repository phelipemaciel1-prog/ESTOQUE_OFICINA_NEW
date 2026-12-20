import { apiFetch, buildAuthenticatedFileUrl } from '../../lib/api';
import type { AppConfig, AttachmentSlotKey, ServiceOrder } from '../types';

export interface StockMaintenanceEquipment {
  rg: string;
  cdd: string;
  logomarca: string;
  modelo: string;
  etiqueta: string;
  status: string;
  condicao: string;
  os: string;
  data_estoque: string;
  tag_comment?: string;
  rua?: string;
  patrimonio?: string;
  voltagem?: string;
  sta?: string;
  updated_at?: string;
}

export interface StockCatalogHints {
  cdds: string[];
  marcas: string[];
  modelos: string[];
}

export interface StockAttachmentListItem {
  id: number;
  equipment_rg: string;
  category: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  uploaded_by?: string;
  created_at: string;
}

export interface ServerSyncState {
  initialized: boolean;
  updatedAt: number;
  orders: ServiceOrder[];
  parts: string[];
  config: Partial<AppConfig> | null;
  stockMaintenanceEquipments?: StockMaintenanceEquipment[];
  stockCatalogHints?: StockCatalogHints;
  serverAttachmentList?: ServerAttachmentListItem[];
  stockAttachmentList?: StockAttachmentListItem[];
}

export interface ServerAttachmentPayload {
  ok: boolean;
  orderId: string;
  slot: AttachmentSlotKey;
  fileName: string;
  mimeType: string;
  uploadedAt: string;
  dataUrl: string;
}

export interface ServerAttachmentListItem {
  order_id: string;
  slot: AttachmentSlotKey;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  uploaded_at: string;
  rg?: string;
  uploaded_by?: string;
}

export function shouldApplyServerWorkshopState(
  serverUpdatedAt: number,
  lastServerUpdatedAt: number
): boolean {
  return serverUpdatedAt > lastServerUpdatedAt;
}

export function shouldForceInitialWorkshopSync(
  initialSyncStarted: boolean,
  localOrdersCount: number
): boolean {
  return !initialSyncStarted && localOrdersCount === 0;
}

export function shouldSeedUninitializedWorkshopServer(
  localOrdersCount: number,
  localPartsCount: number
): boolean {
  return localOrdersCount > 0 || localPartsCount > 0;
}

export function shouldPreserveLocalWorkshopOrders(
  localOrdersCount: number,
  serverOrdersCount: number
): boolean {
  return localOrdersCount > 0 && serverOrdersCount === 0;
}

export function shouldAutoPushWorkshopState(
  initialSyncCompleted: boolean,
  canEdit: boolean
): boolean {
  return initialSyncCompleted && canEdit;
}

export async function fetchServerSyncStateWithError(): Promise<
  | { ok: true; data: ServerSyncState }
  | { ok: false; error: string }
> {
  let lastErr = 'Não foi possível carregar os dados da Oficina do servidor.';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const data = await apiFetch<ServerSyncState>('/api/oficina/state');
      return { ok: true, data };
    } catch (err) {
      const status = (err as { status?: number })?.status;
      lastErr = err instanceof Error && err.message ? err.message : lastErr;
      if (status === 401 || status === 403) {
        return { ok: false, error: lastErr };
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 450));
      }
    }
  }
  return { ok: false, error: lastErr };
}

export async function fetchServerSyncState(): Promise<ServerSyncState | null> {
  const res = await fetchServerSyncStateWithError();
  return res.ok ? res.data : null;
}

export async function pushServerSyncState(payload: {
  orders: ServiceOrder[];
  parts: string[];
  config: AppConfig;
  allowReplaceAll?: boolean;
  allowEmptyOverwrite?: boolean;
}): Promise<{ ok: boolean; updatedAt: number } | null> {
  try {
    return await apiFetch<{ ok: boolean; updatedAt: number }>('/api/oficina/state', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  } catch {
    return null;
  }
}

export interface OrderVersionConflict {
  conflict: true;
  error: string;
  serverVersion: number;
  serverOrder: ServiceOrder;
  updatedBy: string;
  updatedAt: string;
}

export interface OrderDuplicateConflictResult {
  duplicateConflict: true;
  code: 'DUPLICATE_OPEN_RG' | 'DUPLICATE_OS_ORCAMENTO' | 'DUPLICATE_OS_REPROCESSO';
  error: string;
  conflictOrder: ServiceOrder;
}

export type SaveSingleOrderResult =
  | { ok: true; order: ServiceOrder; version: number; updatedAt: number }
  | OrderVersionConflict
  | OrderDuplicateConflictResult
  | { ok: false; error: string };

export async function saveSingleOficinaOrder(
  order: ServiceOrder,
  options?: { isNew?: boolean; expectedVersion?: number; forceOverwrite?: boolean }
): Promise<SaveSingleOrderResult> {
  try {
    const isNew = Boolean(options?.isNew);
    const url = isNew
      ? '/api/oficina/orders'
      : `/api/oficina/orders/${encodeURIComponent(order.id)}`;
    const method = isNew ? 'POST' : 'PUT';
    const res = await apiFetch<{ ok: boolean; order: ServiceOrder; version: number; updatedAt: number }>(url, {
      method,
      body: JSON.stringify({
        order,
        expectedVersion: options?.expectedVersion ?? order.version,
        forceOverwrite: Boolean(options?.forceOverwrite),
      }),
    });
    return {
      ok: true,
      order: { ...res.order, version: res.version },
      version: res.version,
      updatedAt: res.updatedAt,
    };
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    const data = (err as { data?: Record<string, unknown> })?.data || {};
    if (status === 409 && data.code === 'VERSION_CONFLICT') {
      return {
        conflict: true,
        error: String(data.error || 'Esta OS foi alterada por outro usuário enquanto você editava.'),
        serverVersion: Number(data.serverVersion || 1),
        serverOrder: data.serverOrder as ServiceOrder,
        updatedBy: String(data.updatedBy || 'outro usuário'),
        updatedAt: String(data.updatedAt || ''),
      };
    }
    if (
      status === 409 &&
      (data.code === 'DUPLICATE_OPEN_RG' ||
        data.code === 'DUPLICATE_OS_ORCAMENTO' ||
        data.code === 'DUPLICATE_OS_REPROCESSO') &&
      data.conflictOrder
    ) {
      return {
        duplicateConflict: true,
        code: data.code,
        error: String(data.error || 'Já existe um chamado em aberto para este RG ou número de OS.'),
        conflictOrder: data.conflictOrder as ServiceOrder,
      };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao salvar OS no servidor.',
    };
  }
}

export async function mergeOficinaOrdersOnServer(payload: {
  targetId: string;
  sourceId?: string;
  mergedOrder: ServiceOrder;
}): Promise<{
  ok: boolean;
  order?: ServiceOrder;
  removedSourceId?: string | null;
  transferredAttachmentsCount?: number;
  updatedAt?: number;
  error?: string;
}> {
  try {
    return await apiFetch<{
      ok: boolean;
      order: ServiceOrder;
      removedSourceId?: string | null;
      transferredAttachmentsCount?: number;
      updatedAt?: number;
    }>('/api/oficina/orders/merge', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao unificar chamados no servidor.',
    };
  }
}

export async function deleteSingleOficinaOrder(
  orderId: string
): Promise<{ ok: boolean; updatedAt?: number; error?: string }> {
  try {
    return await apiFetch<{ ok: boolean; updatedAt?: number }>(
      `/api/oficina/orders/${encodeURIComponent(orderId)}`,
      { method: 'DELETE' }
    );
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Falha ao excluir OS.' };
  }
}

export async function syncStockConditionFromOficina(payload: {
  rg: string;
  condicao: string;
  status?: string;
  obs?: string;
}): Promise<{ ok: boolean; rg?: string; condicao?: string; status?: string; error?: string }> {
  try {
    return await apiFetch<{ ok: boolean; rg: string; condicao: string; status: string }>(
      '/api/oficina/sync-stock-condition',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao atualizar condição no Estoque.',
    };
  }
}

export async function uploadServerAttachmentFile(
  orderId: string,
  slot: AttachmentSlotKey,
  fileName: string,
  fileOrBlob: Blob,
  rg = ''
): Promise<{
  ok: boolean;
  orderId: string;
  slot: AttachmentSlotKey;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
  rg?: string;
  uploadedBy?: string;
}> {
  const formData = new FormData();
  const namedFile =
    fileOrBlob instanceof File && fileOrBlob.name === fileName
      ? fileOrBlob
      : new File([fileOrBlob], fileName, { type: fileOrBlob.type || 'application/octet-stream' });
  formData.append('file', namedFile, fileName);
  if (rg.trim()) {
    formData.append('rg', rg.trim());
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller && typeof setTimeout === 'function'
      ? setTimeout(() => controller.abort(), 35000)
      : null;

  try {
    return await apiFetch(
      `/api/oficina/attachments/${encodeURIComponent(orderId)}/${encodeURIComponent(slot)}/upload`,
      {
        method: 'POST',
        body: formData,
        ...(controller ? { signal: controller.signal } : {}),
      }
    );
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Tempo esgotado ao enviar anexo ao servidor (35s).');
    }
    throw err;
  } finally {
    if (timeoutId !== null && typeof clearTimeout === 'function') {
      clearTimeout(timeoutId);
    }
  }
}

export async function uploadServerAttachment(
  orderId: string,
  slot: AttachmentSlotKey,
  fileName: string,
  mimeType: string,
  dataUrl: string,
  rg = ''
): Promise<boolean> {
  try {
    await apiFetch(
      `/api/oficina/attachments/${encodeURIComponent(orderId)}/${encodeURIComponent(slot)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ fileName, mimeType, dataUrl, rg }),
      }
    );
    return true;
  } catch {
    return false;
  }
}

export function getServerAttachmentRawUrl(
  orderId: string,
  slot: AttachmentSlotKey,
  download = false,
  rg = '',
  cacheBuster = ''
): string {
  const base = `/api/oficina/attachments/${encodeURIComponent(orderId)}/${encodeURIComponent(slot)}/raw`;
  const qs = new URLSearchParams();
  if (download) qs.set('download', '1');
  if (rg.trim()) qs.set('rg', rg.trim());
  if (cacheBuster.trim()) qs.set('v', cacheBuster.trim());
  const q = qs.toString();
  return buildAuthenticatedFileUrl(q ? `${base}?${q}` : base);
}

export function getStockAttachmentRawUrl(attachmentId: number, download = false): string {
  const base = `/api/attachments/${encodeURIComponent(String(attachmentId))}/file`;
  return buildAuthenticatedFileUrl(download ? `${base}?download=1` : base);
}

export async function fetchServerAttachmentListBundle(params?: {
  orderId?: string;
  rg?: string;
}): Promise<{
  attachments: ServerAttachmentListItem[];
  stockAttachments: StockAttachmentListItem[];
}> {
  try {
    const qs = new URLSearchParams();
    if (params?.orderId) qs.set('orderId', params.orderId);
    if (params?.rg) qs.set('rg', params.rg);
    const query = qs.toString();
    const res = await apiFetch<{
      attachments: ServerAttachmentListItem[];
      stockAttachments?: StockAttachmentListItem[];
    }>(`/api/oficina/attachments/list${query ? `?${query}` : ''}`);
    return {
      attachments: res.attachments || [],
      stockAttachments: res.stockAttachments || [],
    };
  } catch {
    return { attachments: [], stockAttachments: [] };
  }
}

export async function fetchServerAttachmentList(params?: {
  orderId?: string;
  rg?: string;
}): Promise<ServerAttachmentListItem[]> {
  const bundle = await fetchServerAttachmentListBundle(params);
  return bundle.attachments;
}

export async function fetchServerAttachment(
  orderId: string,
  slot: AttachmentSlotKey,
  rg = ''
): Promise<ServerAttachmentPayload | null> {
  try {
    const qs = rg.trim() ? `?rg=${encodeURIComponent(rg.trim())}` : '';
    const data = await apiFetch<ServerAttachmentPayload>(
      `/api/oficina/attachments/${encodeURIComponent(orderId)}/${encodeURIComponent(slot)}${qs}`,
      { cache: 'no-store' }
    );
    return data && data.ok ? data : null;
  } catch {
    return null;
  }
}

export async function deleteServerAttachment(
  orderId: string,
  slot: AttachmentSlotKey,
  rg = ''
): Promise<void> {
  try {
    const qs = rg.trim() ? `?rg=${encodeURIComponent(rg.trim())}` : '';
    await apiFetch(
      `/api/oficina/attachments/${encodeURIComponent(orderId)}/${encodeURIComponent(slot)}${qs}`,
      { method: 'DELETE' }
    );
  } catch {
    // ignore offline
  }
}

export async function deleteAllServerOrderAttachments(orderId: string): Promise<void> {
  try {
    await apiFetch(`/api/oficina/attachments/order/${encodeURIComponent(orderId)}`, {
      method: 'DELETE',
    });
  } catch {
    // ignore offline
  }
}

export async function updateServerOsNumber(
  orderId: string,
  oldOs: string,
  newOs: string,
  rg: string
): Promise<{ ok: boolean; renamedCount?: number; errors?: string[] }> {
  return apiFetch('/api/oficina/order/update-os-number', {
    method: 'POST',
    body: JSON.stringify({ orderId, oldOs, newOs, rg }),
  });
}

export async function syncTechnicianParecerToServer(payload: {
  orderId?: string;
  rg?: string;
  parecerTecnico?: string;
  situacao?: string;
  observacoes?: string;
  temperaturaFinal?: string;
}): Promise<{ ok: boolean }> {
  try {
    return await apiFetch('/api/oficina/sync-technician-parecer', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.warn('Falha ao sincronizar parecer técnico no servidor:', err);
    return { ok: false };
  }
}

export async function notifyTechnicianPresence(): Promise<{ ok: boolean; id?: number }> {
  try {
    return await apiFetch<{ ok: boolean; id?: number }>('/api/oficina/technician-presence', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  } catch {
    return { ok: false };
  }
}

export async function syncTechnicianFullUpdate(payload: {
  orderId: string;
  rg: string;
  patch: Partial<ServiceOrder>;
  summary?: string;
  historyEntry?: { at: string; action: string; detail?: string };
  partRequestUpdate?: boolean;
}): Promise<{ ok: boolean; updatedAt?: number; order?: ServiceOrder; error?: string }> {
  try {
    return await apiFetch<{ ok: boolean; updatedAt?: number; order?: ServiceOrder }>(
      '/api/oficina/technician-update',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  } catch (err) {
    console.warn('Falha ao salvar atualização técnica no servidor:', err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao salvar atualização no servidor.',
    };
  }
}

export async function techFinishOrder(
  orderId: string,
  payload: { obs?: string; order?: ServiceOrder }
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  const bodyPayload = { orderId, ...payload };
  try {
    return await apiFetch<{ ok: boolean; order: ServiceOrder; version: number; updatedAt: number }>(
      '/api/oficina/tech-finish',
      {
        method: 'POST',
        body: JSON.stringify(bodyPayload),
      }
    );
  } catch (primaryErr: unknown) {
    const status = (primaryErr as { status?: number })?.status;
    if ((status === 404 || status === 405) && orderId) {
      try {
        return await apiFetch<{ ok: boolean; order: ServiceOrder; version: number; updatedAt: number }>(
          `/api/oficina/orders/${encodeURIComponent(orderId)}/tech-finish`,
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        );
      } catch (fallbackErr: unknown) {
        return {
          ok: false,
          error: fallbackErr instanceof Error ? fallbackErr.message : 'Falha ao enviar OS para conferência.',
        };
      }
    }
    return {
      ok: false,
      error: primaryErr instanceof Error ? primaryErr.message : 'Falha ao enviar OS para conferência.',
    };
  }
}

export async function techUndoOrder(
  orderId: string
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  try {
    return await apiFetch<{ ok: boolean; order: ServiceOrder; version: number; updatedAt: number }>(
      `/api/oficina/orders/${encodeURIComponent(orderId)}/tech-undo`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Não foi possível desfazer.',
    };
  }
}

async function postAdminWorkflowWithFallback(
  orderId: string,
  flatPath: string,
  paramPathSuffix: string,
  body: Record<string, unknown>,
  defaultError: string,
  orderSnapshot?: ServiceOrder | null,
  legacyPatchBuilder?: (base: ServiceOrder) => ServiceOrder
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  const safeSnapshot =
    orderSnapshot && typeof orderSnapshot === 'object' ? orderSnapshot : undefined;
  const effectiveId = String(orderId || safeSnapshot?.id || '').trim();
  const fullPayload: Record<string, unknown> = {
    ...body,
    orderId: effectiveId,
    rg: String(body.rg || safeSnapshot?.rg || '').trim(),
    ...(safeSnapshot ? { orderSnapshot: safeSnapshot } : {}),
  };

  try {
    return await apiFetch<{ ok: boolean; order: ServiceOrder; version: number; updatedAt: number }>(
      flatPath,
      {
        method: 'POST',
        body: JSON.stringify(fullPayload),
      }
    );
  } catch (flatErr: unknown) {
    const flatStatus = (flatErr as { status?: number })?.status;
    if (flatStatus !== 404 && flatStatus !== 405) {
      return {
        ok: false,
        error: flatErr instanceof Error ? flatErr.message : defaultError,
      };
    }

    if (effectiveId && !effectiveId.startsWith('stock-virtual-')) {
      try {
        return await apiFetch<{ ok: boolean; order: ServiceOrder; version: number; updatedAt: number }>(
          `/api/oficina/orders/${encodeURIComponent(effectiveId)}/${paramPathSuffix}`,
          {
            method: 'POST',
            body: JSON.stringify(fullPayload),
          }
        );
      } catch (paramErr: unknown) {
        const paramStatus = (paramErr as { status?: number })?.status;
        if ((paramStatus !== 404 && paramStatus !== 405) || !safeSnapshot || !legacyPatchBuilder) {
          return {
            ok: false,
            error: paramErr instanceof Error ? paramErr.message : defaultError,
          };
        }
      }
    }

    if (safeSnapshot && legacyPatchBuilder) {
      const patched = legacyPatchBuilder(safeSnapshot);
      const isVirtual = !patched.id || String(patched.id).startsWith('stock-virtual-');
      const saveRes = await saveSingleOficinaOrder(
        {
          ...patched,
          id: isVirtual ? `os-adm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` : patched.id,
        },
        isVirtual ? { isNew: true } : { forceOverwrite: true }
      );
      if ('ok' in saveRes && saveRes.ok) {
        return {
          ok: true,
          order: saveRes.order,
          version: saveRes.version,
          updatedAt: saveRes.updatedAt,
        };
      }
      if (!isVirtual && 'error' in saveRes && /não encontrada|404/i.test(String(saveRes.error || ''))) {
        const createRes = await saveSingleOficinaOrder(patched, { isNew: true });
        if ('ok' in createRes && createRes.ok) {
          return {
            ok: true,
            order: createRes.order,
            version: createRes.version,
            updatedAt: createRes.updatedAt,
          };
        }
      }
      return {
        ok: false,
        error: 'error' in saveRes && saveRes.error ? saveRes.error : defaultError,
      };
    }

    return {
      ok: false,
      error: flatErr instanceof Error ? flatErr.message : defaultError,
    };
  }
}

export async function concludeOficinaOrder(
  orderId: string,
  orderSnapshot?: ServiceOrder
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  const stamp = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const todayBr = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  return postAdminWorkflowWithFallback(
    orderId,
    '/api/oficina/conclude',
    'conclude',
    {},
    'Falha ao concluir OS.',
    orderSnapshot,
    (base) => ({
      ...base,
      concluidoManual: true,
      concluidoEm: stamp,
      aguardandoConferenciaPor: '',
      aguardandoConferenciaEm: '',
      aguardandoConferenciaObs: '',
      aguardandoConferenciaOrigem: '',
      devolvidoAoTecnicoPor: '',
      devolvidoAoTecnicoEm: '',
      devolvidoAoTecnicoMotivo: '',
      solicitacaoReabertura: false,
      solicitacaoReaberturaPor: '',
      solicitacaoReaberturaEm: '',
      solicitacaoReaberturaMotivo: '',
      dataFinalizacao: String(base.dataFinalizacao || '').trim() || todayBr,
      situacaoAtual: 'CONCLUÍDA',
      statusOS: 'CONCLUÍDA',
      customTabId: '',
      historico: [
        ...(Array.isArray(base.historico) ? base.historico : []),
        { at: stamp, action: 'OS Concluída pelo ADM', detail: 'Conferida e movida para Concluídas' },
      ],
    })
  );
}

export async function returnOrderToTech(
  orderId: string,
  motivo: string,
  orderSnapshot?: ServiceOrder
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  const stamp = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  return postAdminWorkflowWithFallback(
    orderId,
    '/api/oficina/return-to-tech',
    'return-to-tech',
    { motivo },
    'Falha ao devolver OS ao técnico.',
    orderSnapshot,
    (base) => ({
      ...base,
      concluidoManual: false,
      concluidoPor: '',
      concluidoEm: '',
      dataFinalizacao: '',
      dataConclusao: '',
      situacaoAtual: 'EM CONSERTO',
      statusOS: 'EM CONSERTO',
      autorizadoTecnico: true,
      aguardandoConferenciaPor: '',
      aguardandoConferenciaEm: '',
      aguardandoConferenciaObs: '',
      aguardandoConferenciaOrigem: '',
      conferido: false,
      conferidoEm: '',
      conferidoPor: '',
      solicitacaoReabertura: false,
      solicitacaoReaberturaPor: '',
      solicitacaoReaberturaEm: '',
      solicitacaoReaberturaMotivo: '',
      devolvidoAoTecnicoEm: stamp,
      devolvidoAoTecnicoMotivo: motivo,
      customTabId: '',
      historico: [
        ...(Array.isArray(base.historico) ? base.historico : []),
        { at: stamp, action: 'Devolvida ao técnico pelo ADM', detail: `Motivo: ${motivo}` },
      ],
    })
  );
}

export async function requestOrderReopen(
  orderId: string,
  motivo: string
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  try {
    return await apiFetch<{ ok: boolean; order: ServiceOrder; version: number; updatedAt: number }>(
      `/api/oficina/orders/${encodeURIComponent(orderId)}/request-reopen`,
      {
        method: 'POST',
        body: JSON.stringify({ motivo }),
      }
    );
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao solicitar reabertura da OS.',
    };
  }
}

export async function dismissOrderReopen(
  orderId: string,
  motivoOrSnapshot?: string | ServiceOrder,
  orderSnapshotArg?: ServiceOrder
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  const motivo = typeof motivoOrSnapshot === 'string' ? motivoOrSnapshot : '';
  const orderSnapshot =
    typeof motivoOrSnapshot === 'object' && motivoOrSnapshot !== null ? motivoOrSnapshot : orderSnapshotArg;
  const stamp = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  return postAdminWorkflowWithFallback(
    orderId,
    '/api/oficina/dismiss-reopen',
    'dismiss-reopen',
    { motivo },
    'Falha ao dispensar solicitação de reabertura.',
    orderSnapshot,
    (base) => ({
      ...base,
      solicitacaoReabertura: false,
      solicitacaoReaberturaPor: '',
      solicitacaoReaberturaEm: '',
      solicitacaoReaberturaMotivo: '',
      historico: [
        ...(Array.isArray(base.historico) ? base.historico : []),
        { at: stamp, action: 'Solicitação de reabertura dispensada', detail: motivo || 'OS mantida no status atual' },
      ],
    })
  );
}

export async function fetchOficinaTechnicianUsers(): Promise<
  Array<{ id: number; username: string; full_name: string; role: string }>
> {
  try {
    const res = await apiFetch<{
      users?: Array<{ id: number; username: string; full_name: string; role: string }>;
    }>('/api/oficina/technician-users');
    return Array.isArray(res?.users) ? res.users : [];
  } catch {
    return [];
  }
}

export async function addOrderNoteOnServer(
  orderId: string,
  text: string
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  try {
    return await apiFetch<{ ok: boolean; order: ServiceOrder; version: number; updatedAt: number }>(
      `/api/oficina/orders/${encodeURIComponent(orderId)}/notes`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      }
    );
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao enviar recado na OS.',
    };
  }
}

export async function markOrderNotesReadOnServer(
  orderId: string
): Promise<{ ok: boolean; order?: ServiceOrder; updatedAt?: number }> {
  try {
    return await apiFetch<{ ok: boolean; order: ServiceOrder; updatedAt: number }>(
      `/api/oficina/orders/${encodeURIComponent(orderId)}/notes/read`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
  } catch {
    return { ok: false };
  }
}

export async function startOrderBenchOnServer(
  orderId: string
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  try {
    return await apiFetch<{ ok: boolean; order: ServiceOrder; version: number; updatedAt: number }>(
      `/api/oficina/orders/${encodeURIComponent(orderId)}/start-bench`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao iniciar trabalho na bancada.',
    };
  }
}

export async function releaseOrderPartOnServer(
  orderId: string,
  payload?: { partName?: string; resolvePartRequests?: boolean; note?: string }
): Promise<{
  ok: boolean;
  order?: ServiceOrder;
  version?: number;
  updatedAt?: number;
  resolvedRequestsCount?: number;
  error?: string;
}> {
  try {
    return await apiFetch<{
      ok: boolean;
      order: ServiceOrder;
      version: number;
      updatedAt: number;
      resolvedRequestsCount?: number;
    }>(`/api/oficina/orders/${encodeURIComponent(orderId)}/release-part`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao liberar peça para o técnico.',
    };
  }
}

export async function fetchPendingPartRequestsCount(): Promise<number> {
  try {
    const res = await apiFetch<{ requests?: Array<{ status?: string }> }>('/api/oficina/parts/requests');
    const list = Array.isArray(res?.requests) ? res.requests : [];
    return list.filter((r) => String(r?.status || '').toUpperCase() === 'PENDENTE').length;
  } catch {
    return 0;
  }
}

export async function authorizeOrderOnServer(
  orderId: string,
  payload: {
    authorized: boolean;
    tecnicoResponsavel?: string;
    prioridadeDiaData?: string;
    orderSnapshot?: ServiceOrder;
  },
  orderSnapshot?: ServiceOrder
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  const { orderSnapshot: payloadSnapshot, ...bodyPayload } = payload;
  const resolvedSnapshot = orderSnapshot || payloadSnapshot;
  const stamp = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  return postAdminWorkflowWithFallback(
    orderId,
    '/api/oficina/authorize',
    'authorize',
    bodyPayload,
    'Falha ao atualizar autorização da OS.',
    resolvedSnapshot,
    (base) => ({
      ...base,
      autorizadoTecnico: payload.authorized !== false,
      autorizadoEm: payload.authorized !== false ? stamp : '',
      ...(typeof payload.tecnicoResponsavel === 'string'
        ? { tecnicoResponsavel: payload.tecnicoResponsavel.trim() }
        : {}),
      ...(payload.prioridadeDiaData !== undefined
        ? { prioridadeDiaData: payload.prioridadeDiaData.trim().slice(0, 10) }
        : {}),
      ...(payload.authorized !== false
        ? {
            solicitacaoAbertura: false,
            solicitacaoAberturaPor: '',
            solicitacaoAberturaEm: '',
            solicitacaoAberturaMotivo: '',
          }
        : {}),
    })
  );
}

export async function requestOpenOrderOnServer(
  orderId: string,
  motivo = '',
  extra?: { rg?: string; stockEquipment?: StockMaintenanceEquipment | null }
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  const payload = {
    orderId: orderId || '',
    rg: extra?.rg || extra?.stockEquipment?.rg || '',
    motivo,
    stockEquipment: extra?.stockEquipment || undefined,
  };
  try {
    return await apiFetch<{ ok: boolean; order: ServiceOrder; version: number; updatedAt: number }>(
      '/api/oficina/request-open',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  } catch (primaryErr: unknown) {
    const status = (primaryErr as { status?: number })?.status;
    if ((status === 404 || status === 405) && orderId && !orderId.startsWith('stock-virtual-')) {
      try {
        return await apiFetch<{ ok: boolean; order: ServiceOrder; version: number; updatedAt: number }>(
          `/api/oficina/orders/${encodeURIComponent(orderId)}/request-open`,
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        );
      } catch (fallbackErr: unknown) {
        return {
          ok: false,
          error: fallbackErr instanceof Error ? fallbackErr.message : 'Falha ao enviar pedido de liberação.',
        };
      }
    }
    return {
      ok: false,
      error: primaryErr instanceof Error ? primaryErr.message : 'Falha ao enviar pedido de liberação.',
    };
  }
}

export async function respondOpenRequestOnServer(
  orderId: string,
  payload: { approve: boolean; motivo?: string; assignRequester?: boolean; orderSnapshot?: ServiceOrder },
  orderSnapshot?: ServiceOrder
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  const { orderSnapshot: payloadSnapshot, ...bodyPayload } = payload;
  const resolvedSnapshot = orderSnapshot || payloadSnapshot;
  const stamp = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const nowIso = new Date().toISOString();
  const approve = Boolean(payload.approve);
  const motivo = String(payload.motivo || '').trim() || (approve ? 'OS liberada pelo administrativo' : 'Pedido recusado pelo administrativo');
  return postAdminWorkflowWithFallback(
    orderId,
    '/api/oficina/respond-open-request',
    'respond-open-request',
    bodyPayload,
    'Falha ao responder pedido de liberação.',
    resolvedSnapshot,
    (base) => ({
      ...base,
      solicitacaoAbertura: false,
      solicitacaoAberturaPor: '',
      solicitacaoAberturaEm: '',
      solicitacaoAberturaMotivo: '',
      ...(approve
        ? {
            autorizadoTecnico: true,
            autorizadoEm: stamp,
            bloqueado: false,
            bloqueadoMotivo: '',
            solicitacaoAberturaRecusadaEm: '',
            solicitacaoAberturaRecusadaPor: '',
            solicitacaoAberturaRecusadaMotivo: '',
            ...(payload.assignRequester && base.solicitacaoAberturaPor
              ? { tecnicoResponsavel: base.solicitacaoAberturaPor }
              : {}),
          }
        : {
            solicitacaoAberturaRecusadaEm: stamp,
            solicitacaoAberturaRecusadaMotivo: motivo,
          }),
      recados: [
        ...(Array.isArray(base.recados) ? base.recados : []),
        {
          id: `note-open-${Date.now()}`,
          at: stamp,
          createdAtIso: nowIso,
          authorName: 'Administrativo',
          authorRole: 'ADMINISTRADOR',
          side: 'OFFICE' as const,
          text: approve ? `[LIBERAÇÃO APROVADA] ${motivo}` : `[LIBERAÇÃO RECUSADA] ${motivo}`,
        },
      ],
    })
  );
}

export async function returnOrderToAdmOnServer(
  orderId: string,
  motivo: string,
  extra?: { rg?: string; stockEquipment?: StockMaintenanceEquipment | null }
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  const payload = {
    orderId: orderId || '',
    rg: extra?.rg || extra?.stockEquipment?.rg || '',
    motivo,
    stockEquipment: extra?.stockEquipment || undefined,
  };
  try {
    return await apiFetch<{ ok: boolean; order: ServiceOrder; version: number; updatedAt: number }>(
      '/api/oficina/return-to-adm',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  } catch (primaryErr: unknown) {
    const status = (primaryErr as { status?: number })?.status;
    if ((status === 404 || status === 405) && orderId && !orderId.startsWith('stock-virtual-')) {
      try {
        return await apiFetch<{ ok: boolean; order: ServiceOrder; version: number; updatedAt: number }>(
          `/api/oficina/orders/${encodeURIComponent(orderId)}/return-to-adm`,
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        );
      } catch (fallbackErr: unknown) {
        return {
          ok: false,
          error: fallbackErr instanceof Error ? fallbackErr.message : 'Falha ao devolver OS ao ADM.',
        };
      }
    }
    return {
      ok: false,
      error: primaryErr instanceof Error ? primaryErr.message : 'Falha ao devolver OS ao ADM.',
    };
  }
}

export async function resolveReturnToAdmOnServer(
  orderId: string,
  resposta = '',
  orderSnapshot?: ServiceOrder
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  const stamp = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const nowIso = new Date().toISOString();
  const finalResposta = String(resposta || '').trim() || 'Pendência analisada e liberada pelo administrativo.';
  return postAdminWorkflowWithFallback(
    orderId,
    '/api/oficina/resolve-return',
    'resolve-return',
    { resposta: finalResposta },
    'Falha ao encerrar devolução.',
    orderSnapshot,
    (base) => ({
      ...base,
      devolvidoAoAdm: false,
      devolvidoAoAdmResolvidoEm: stamp,
      devolvidoAoAdmResposta: finalResposta,
      recados: [
        ...(Array.isArray(base.recados) ? base.recados : []),
        {
          id: `note-adm-${Date.now()}`,
          at: stamp,
          createdAtIso: nowIso,
          authorName: 'Administrativo',
          authorRole: 'ADMINISTRADOR',
          side: 'OFFICE' as const,
          text: `[RETORNO ADM] ${finalResposta}`,
        },
      ],
    })
  );
}

export async function approvePartSwapOnServer(
  orderId: string,
  noteOrOptions: string | { approve?: boolean; note?: string; motivo?: string; orderSnapshot?: ServiceOrder } = '',
  orderSnapshotArg?: ServiceOrder
): Promise<{ ok: boolean; order?: ServiceOrder; version?: number; updatedAt?: number; error?: string }> {
  const opts =
    typeof noteOrOptions === 'string'
      ? { approve: true, note: noteOrOptions, orderSnapshot: orderSnapshotArg }
      : {
          approve: noteOrOptions.approve !== false,
          note: noteOrOptions.note || noteOrOptions.motivo || '',
          orderSnapshot: noteOrOptions.orderSnapshot || orderSnapshotArg,
        };
  const approve = opts.approve !== false;
  const noteText = String(opts.note || '').trim();
  const stamp = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const nowIso = new Date().toISOString();
  const finalNote = approve
    ? noteText || 'Troca de peça aprovada pelo ADM — serviço liberado para continuidade.'
    : noteText || 'Troca de peça recusada pelo ADM — revisar parecer técnico ou peças.';

  return postAdminWorkflowWithFallback(
    orderId,
    '/api/oficina/approve-part-swap',
    'approve-part-swap',
    { approve, note: finalNote, motivo: finalNote },
    approve ? 'Falha ao aprovar Troca de Peça.' : 'Falha ao recusar Troca de Peça.',
    opts.orderSnapshot,
    (base) => ({
      ...base,
      trocaPecaAprovacaoStatus: approve ? 'APROVADO' : 'RECUSADO',
      ...(approve
        ? {
            trocaPecaAprovadoEm: stamp,
            trocaPecaRecusadoPor: '',
            trocaPecaRecusadoEm: '',
            trocaPecaRecusadoMotivo: '',
            autorizadoTecnico: true,
          }
        : {
            trocaPecaAprovadoPor: '',
            trocaPecaAprovadoEm: '',
            trocaPecaRecusadoEm: stamp,
            trocaPecaRecusadoMotivo: finalNote,
          }),
      recados: [
        ...(Array.isArray(base.recados) ? base.recados : []),
        {
          id: `note-troca-${Date.now()}`,
          at: stamp,
          createdAtIso: nowIso,
          authorName: 'Administrativo',
          authorRole: 'ADMINISTRADOR',
          side: 'OFFICE' as const,
          text: approve ? `[TROCA DE PEÇA APROVADA] ${finalNote}` : `[TROCA DE PEÇA RECUSADA] ${finalNote}`,
        },
      ],
    })
  );
}

export async function batchUpdateOperationalStageOnServer(
  orderIds: string[],
  stage: 'AVALIACAO' | 'REPARO' | 'HIGIENIZACAO' | 'TESTE' | 'EMBALAGEM'
): Promise<{
  ok: boolean;
  orders?: ServiceOrder[];
  skipped?: Array<{ id: string; reason: string }>;
  updatedAt?: number;
  error?: string;
}> {
  try {
    return await apiFetch<{
      ok: boolean;
      orders: ServiceOrder[];
      skipped: Array<{ id: string; reason: string }>;
      updatedAt: number;
    }>('/api/oficina/orders/batch-stage', {
      method: 'POST',
      body: JSON.stringify({ orderIds, stage }),
    });
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao atualizar etapas em lote.',
    };
  }
}

export interface WorkshopPartCatalogItem {
  id: number;
  code: string;
  name: string;
  compatible_models?: string;
  quantity: number;
  min_stock: number;
  reference_type: 'AMB' | 'OAMB' | '';
  invoice_number: string;
  entry_date: string;
  supplier: string;
  unit: string;
  address_code: string;
  shelf: string;
  rack_level: string;
  box: string;
  to_identify: boolean;
}

export async function fetchWorkshopPartsCatalog(): Promise<WorkshopPartCatalogItem[]> {
  try {
    const res = await apiFetch<{ parts?: WorkshopPartCatalogItem[] }>('/api/oficina/parts');
    if (!Array.isArray(res?.parts)) return [];
    return res.parts.filter((p) => !p?.to_identify);
  } catch {
    return [];
  }
}

export async function fetchWorkshopPartNames(): Promise<string[]> {
  const catalog = await fetchWorkshopPartsCatalog();
  const unique = new Set<string>();
  for (const p of catalog) {
    const clean = String(p?.name || '').trim();
    if (clean) unique.add(clean);
  }
  return Array.from(unique);
}

export async function applyOrderWarehousePartsOnServer(
  orderId: string,
  payload: {
    action: 'deduct' | 'reverse';
    targetItemId?: string;
    removeItem?: boolean;
    items?: Array<{
      id: string;
      partId?: number | null;
      code: string;
      name: string;
      quantity: number;
      referenceType?: 'AMB' | 'OAMB' | '';
      invoiceNumber?: string;
      stockDeducted?: boolean;
      stockDeductedAt?: string;
      stockDeductedBy?: string;
    }>;
  }
): Promise<{
  ok: boolean;
  order?: ServiceOrder;
  deductedCount?: number;
  reversedCount?: number;
  updatedAt?: number;
  error?: string;
}> {
  try {
    return await apiFetch<{
      ok: boolean;
      order: ServiceOrder;
      deductedCount: number;
      reversedCount: number;
      updatedAt: number;
    }>(`/api/oficina/orders/${encodeURIComponent(orderId)}/apply-parts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao atualizar baixa de peças no servidor.',
    };
  }
}

