import {
  ATTACHMENT_SLOTS,
  AttachmentSlotKey,
  OrderAttachmentMeta,
  ServiceOrder,
} from '../types';
import type { ServerAttachmentListItem } from './networkSync';

export const VALID_ATTACHMENT_SLOT_SET = new Set<string>(
  ATTACHMENT_SLOTS.map((s) => s.key)
);

export function normalizeAttachmentRgKey(val?: string | null): string {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function parseAttachmentTimestampMs(val?: string | null): number {
  const raw = String(val || '').trim();
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isServerAttachmentNewer(
  candidateUploadedAt?: string | null,
  currentUploadedAt?: string | null,
  candidateFileName?: string | null,
  currentFileName?: string | null,
  candidateSize?: number | null,
  currentSize?: number | null
): boolean {
  const candMs = parseAttachmentTimestampMs(candidateUploadedAt);
  const currMs = parseAttachmentTimestampMs(currentUploadedAt);

  if (candMs > 0 && currMs === 0) return true;
  if (candMs === 0 && currMs > 0) return false;
  if (candMs > 0 && currMs > 0) {
    if (candMs > currMs + 500) return true;
    if (candMs + 500 < currMs) return false;
  }

  const candName = String(candidateFileName || '').trim();
  const currName = String(currentFileName || '').trim();
  if (candName && currName && candName !== currName) {
    // Only consider filename change newer when timestamps match/missing or server explicitly updated
    if (candMs >= currMs) return true;
  }

  const cSize = Number(candidateSize || 0);
  const lSize = Number(currentSize || 0);
  if (cSize > 0 && lSize > 0 && cSize !== lSize && candMs >= currMs) {
    return true;
  }

  return false;
}

function buildMetaFromServerItem(
  srvItem: ServerAttachmentListItem,
  fallbackOrder: Pick<ServiceOrder, 'osOrcamento' | 'rg'>,
  existingMeta?: OrderAttachmentMeta
): OrderAttachmentMeta {
  const slotKey = srvItem.slot as AttachmentSlotKey;
  const fallbackName = `${fallbackOrder.osOrcamento || fallbackOrder.rg || 'OS'}_${slotKey}.jpg`;
  return {
    slot: slotKey,
    fileName: srvItem.file_name || existingMeta?.fileName || fallbackName,
    originalName: srvItem.file_name || existingMeta?.originalName || `${slotKey}.jpg`,
    mimeType: srvItem.mime_type || existingMeta?.mimeType || 'image/jpeg',
    size: Number(srvItem.size_bytes ?? existingMeta?.size ?? 0),
    uploadedAt: srvItem.uploaded_at || existingMeta?.uploadedAt || new Date().toISOString(),
    pendingSync: false,
  };
}

/**
 * Hydrates order.anexos with authoritative server attachment metadata.
 * - Accepts all canonical slots (including EQUIP_PRONTO and OUTROS_1..3).
 * - Adds missing slots from server AND updates existing slots when server has a newer replacement.
 */
export function hydrateOrdersWithServerAttachments(
  orderList: ServiceOrder[],
  serverList: ServerAttachmentListItem[]
): ServiceOrder[] {
  if (!serverList || serverList.length === 0) return orderList;

  const byOrderId = new Map<string, ServerAttachmentListItem[]>();
  const byRgCompact = new Map<string, ServerAttachmentListItem[]>();

  for (const item of serverList) {
    if (!item?.slot || !VALID_ATTACHMENT_SLOT_SET.has(item.slot)) continue;
    const oid = String(item.order_id || '').trim();
    if (oid) {
      const list = byOrderId.get(oid) || [];
      list.push(item);
      byOrderId.set(oid, list);
    }
    const rgKey = normalizeAttachmentRgKey(item.rg || '');
    if (rgKey) {
      const list = byRgCompact.get(rgKey) || [];
      list.push(item);
      byRgCompact.set(rgKey, list);
    }
  }

  const slotOrder = ATTACHMENT_SLOTS.map((s) => s.key);

  return orderList.map((order) => {
    const candidateIds = [
      order.id,
      ...((order.integratedSources || []).map((s) => s.id).filter(Boolean)),
    ];
    const matchedItems: Array<{ item: ServerAttachmentListItem; direct: boolean }> = [];
    for (const cid of candidateIds) {
      const list = byOrderId.get(cid);
      if (list) {
        for (const it of list) matchedItems.push({ item: it, direct: cid === order.id });
      }
    }
    const rgKey = normalizeAttachmentRgKey(order.rg || '');
    if (rgKey) {
      const list = byRgCompact.get(rgKey);
      if (list) {
        for (const it of list) {
          matchedItems.push({ item: it, direct: it.order_id === order.id });
        }
      }
    }
    if (matchedItems.length === 0) return order;

    // Pick winning server item per slot: prefer newest uploaded_at, breaking ties toward direct order_id match
    const bestServerBySlot = new Map<AttachmentSlotKey, { item: ServerAttachmentListItem; direct: boolean }>();
    for (const entry of matchedItems) {
      const slotKey = entry.item.slot as AttachmentSlotKey;
      const prev = bestServerBySlot.get(slotKey);
      if (!prev) {
        bestServerBySlot.set(slotKey, entry);
        continue;
      }
      const candMs = parseAttachmentTimestampMs(entry.item.uploaded_at);
      const prevMs = parseAttachmentTimestampMs(prev.item.uploaded_at);
      if (
        candMs > prevMs + 500 ||
        (Math.abs(candMs - prevMs) <= 500 && entry.direct && !prev.direct)
      ) {
        bestServerBySlot.set(slotKey, entry);
      }
    }

    const existingList = Array.isArray(order.anexos) ? order.anexos : [];
    const bySlot = new Map<AttachmentSlotKey, OrderAttachmentMeta>();
    for (const a of existingList) {
      if (a && a.slot && VALID_ATTACHMENT_SLOT_SET.has(a.slot)) {
        bySlot.set(a.slot, a);
      }
    }

    let changed = false;
    for (const [slotKey, { item: srvItem }] of bestServerBySlot.entries()) {
      const currentMeta = bySlot.get(slotKey);
      if (!currentMeta) {
        bySlot.set(slotKey, buildMetaFromServerItem(srvItem, order));
        changed = true;
        continue;
      }
      if (currentMeta.pendingSync) {
        const srvMs = parseAttachmentTimestampMs(srvItem.uploaded_at);
        const curMs = parseAttachmentTimestampMs(currentMeta.uploadedAt);
        const confirmedOnServer =
          srvItem.order_id === order.id &&
          (srvMs >= curMs - 5000 || (srvItem.file_name && srvItem.file_name === currentMeta.fileName));
        if (confirmedOnServer) {
          bySlot.set(slotKey, buildMetaFromServerItem(srvItem, order, currentMeta));
          changed = true;
        }
        continue;
      }
      if (
        isServerAttachmentNewer(
          srvItem.uploaded_at,
          currentMeta.uploadedAt,
          srvItem.file_name,
          currentMeta.fileName,
          srvItem.size_bytes,
          currentMeta.size
        )
      ) {
        bySlot.set(slotKey, buildMetaFromServerItem(srvItem, order, currentMeta));
        changed = true;
      }
    }

    if (!changed) return order;

    const merged = Array.from(bySlot.values()).sort(
      (a, b) => slotOrder.indexOf(a.slot) - slotOrder.indexOf(b.slot)
    );
    return {
      ...order,
      anexos: merged,
    };
  });
}

export interface MergedSlotMeta extends OrderAttachmentMeta {
  sourceOrderId?: string;
}

/**
 * Merges order.anexos, integratedSources[].anexos, and server rows for a single item,
 * keeping the newest version of each slot by uploadedAt timestamp.
 */
export function resolveMergedOficinaAttachments(
  orderId?: string,
  rg?: string,
  orderAnexos?: OrderAttachmentMeta[],
  integratedSources?: ServiceOrder[],
  serverRows: ServerAttachmentListItem[] = []
): MergedSlotMeta[] {
  const bySlot = new Map<AttachmentSlotKey, MergedSlotMeta>();
  const cleanNormRg = normalizeAttachmentRgKey(rg || '');

  if (Array.isArray(orderAnexos)) {
    for (const a of orderAnexos) {
      if (!a || !a.slot || !VALID_ATTACHMENT_SLOT_SET.has(a.slot)) continue;
      bySlot.set(a.slot, { ...a, sourceOrderId: orderId });
    }
  }

  if (Array.isArray(integratedSources)) {
    for (const src of integratedSources) {
      if (!Array.isArray(src.anexos)) continue;
      for (const a of src.anexos) {
        if (!a || !a.slot || !VALID_ATTACHMENT_SLOT_SET.has(a.slot)) continue;
        const existing = bySlot.get(a.slot);
        if (
          !existing ||
          isServerAttachmentNewer(a.uploadedAt, existing.uploadedAt, a.fileName, existing.fileName, a.size, existing.size)
        ) {
          bySlot.set(a.slot, { ...a, sourceOrderId: src.id || orderId });
        }
      }
    }
  }

  for (const srv of serverRows) {
    if (!srv?.slot || !VALID_ATTACHMENT_SLOT_SET.has(srv.slot)) continue;
    const matchesOrder = Boolean(orderId && srv.order_id === orderId);
    const matchesRg = Boolean(cleanNormRg && srv.rg && normalizeAttachmentRgKey(srv.rg) === cleanNormRg);
    if (!matchesOrder && !matchesRg) continue;

    const slot = srv.slot as AttachmentSlotKey;
    const existing = bySlot.get(slot);
    const shouldReplace =
      !existing ||
      isServerAttachmentNewer(
        srv.uploaded_at,
        existing.uploadedAt,
        srv.file_name,
        existing.fileName,
        srv.size_bytes,
        existing.size
      ) ||
      (matchesOrder &&
        existing.sourceOrderId !== orderId &&
        parseAttachmentTimestampMs(srv.uploaded_at) >= parseAttachmentTimestampMs(existing.uploadedAt));

    if (shouldReplace) {
      bySlot.set(slot, {
        slot,
        fileName: srv.file_name || existing?.fileName || `${orderId || rg}_${slot}`,
        originalName: srv.file_name || existing?.originalName || slot,
        mimeType: srv.mime_type || existing?.mimeType || 'image/jpeg',
        size: Number(srv.size_bytes ?? existing?.size ?? 0),
        uploadedAt: srv.uploaded_at || existing?.uploadedAt || '',
        sourceOrderId: srv.order_id,
      });
    }
  }

  const slotOrder = ATTACHMENT_SLOTS.map((s) => s.key);
  return Array.from(bySlot.values()).sort(
    (a, b) => slotOrder.indexOf(a.slot) - slotOrder.indexOf(b.slot)
  );
}
