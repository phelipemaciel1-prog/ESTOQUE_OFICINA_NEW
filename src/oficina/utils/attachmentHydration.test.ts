import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hydrateOrdersWithServerAttachments,
  isServerAttachmentNewer,
  resolveMergedOficinaAttachments,
  VALID_ATTACHMENT_SLOT_SET,
} from './attachmentHydration';
import type { ServiceOrder } from '../types';
import type { ServerAttachmentListItem } from './networkSync';

function makeOrder(overrides: Partial<ServiceOrder> = {}): ServiceOrder {
  return {
    id: 'os-1',
    dataAvaliacao: '01/12/2026',
    cdd: 'CDD SP',
    osOrcamento: '123456',
    rg: '551199',
    marca: 'METALFRIO',
    modelo: 'VN50',
    parecerTecnico: 'TROCA DE PEÇA',
    statusChecklist: 'PENDENTE',
    osReprocesso: '',
    statusOS: 'PENDENTE',
    pecasObservacao: '',
    referenciaAmbev: '',
    pecasSelecionadas: [],
    resumoPecas: '',
    observacoes: '',
    situacaoAtual: 'EM CONSERTO',
    anexos: [],
    ...overrides,
  };
}

test('VALID_ATTACHMENT_SLOT_SET covers all 7 canonical oficina slots', () => {
  for (const slot of ['CHECKLIST', 'EQUIP', 'RG', 'EQUIP_PRONTO', 'OUTROS_1', 'OUTROS_2', 'OUTROS_3']) {
    assert.equal(VALID_ATTACHMENT_SLOT_SET.has(slot), true, `Expected slot ${slot}`);
  }
});

test('hydrateOrdersWithServerAttachments hydrates EQUIP_PRONTO and OUTROS slots', () => {
  const order = makeOrder();
  const serverList: ServerAttachmentListItem[] = [
    {
      order_id: 'os-1',
      slot: 'EQUIP_PRONTO',
      file_name: '123456_EQUIP_PRONTO.jpg',
      mime_type: 'image/jpeg',
      size_bytes: 54000,
      uploaded_at: '2026-12-15T10:00:00.000Z',
      rg: '551199',
    },
    {
      order_id: 'os-1',
      slot: 'OUTROS_2',
      file_name: '123456_OUTROS_2.jpg',
      mime_type: 'image/jpeg',
      size_bytes: 31000,
      uploaded_at: '2026-12-15T10:05:00.000Z',
      rg: '551199',
    },
  ];

  const [hydrated] = hydrateOrdersWithServerAttachments([order], serverList);
  assert.equal(hydrated.anexos?.length, 2);
  assert.equal(hydrated.anexos?.[0].slot, 'EQUIP_PRONTO');
  assert.equal(hydrated.anexos?.[1].slot, 'OUTROS_2');
});

test('hydrateOrdersWithServerAttachments replaces existing slot metadata when server has newer upload', () => {
  const order = makeOrder({
    anexos: [
      {
        slot: 'EQUIP',
        fileName: '123456_EQUIP.png',
        originalName: 'foto_antiga.png',
        mimeType: 'image/png',
        size: 10000,
        uploadedAt: '2026-12-15T09:00:00.000Z',
      },
    ],
  });

  const serverList: ServerAttachmentListItem[] = [
    {
      order_id: 'os-1',
      slot: 'EQUIP',
      file_name: '123456_EQUIP.jpg',
      mime_type: 'image/jpeg',
      size_bytes: 62000,
      uploaded_at: '2026-12-15T11:30:00.000Z',
      rg: '551199',
    },
  ];

  const [hydrated] = hydrateOrdersWithServerAttachments([order], serverList);
  assert.equal(hydrated.anexos?.length, 1);
  assert.equal(hydrated.anexos?.[0].fileName, '123456_EQUIP.jpg');
  assert.equal(hydrated.anexos?.[0].size, 62000);
  assert.equal(hydrated.anexos?.[0].uploadedAt, '2026-12-15T11:30:00.000Z');
});

test('hydrateOrdersWithServerAttachments does not overwrite newer local/order slot with older server row', () => {
  const order = makeOrder({
    id: 'os-main',
    anexos: [
      {
        slot: 'EQUIP',
        fileName: '123456_EQUIP.jpg',
        originalName: 'nova.jpg',
        mimeType: 'image/jpeg',
        size: 75000,
        uploadedAt: '2026-12-15T12:00:00.000Z',
      },
    ],
    integratedSources: [
      makeOrder({ id: 'os-legacy', anexos: [] }),
    ],
  });

  const serverList: ServerAttachmentListItem[] = [
    {
      order_id: 'os-legacy',
      slot: 'EQUIP',
      file_name: 'old_EQUIP.jpg',
      mime_type: 'image/jpeg',
      size_bytes: 12000,
      uploaded_at: '2026-12-14T08:00:00.000Z',
      rg: '551199',
    },
  ];

  const [hydrated] = hydrateOrdersWithServerAttachments([order], serverList);
  assert.equal(hydrated.anexos?.[0].fileName, '123456_EQUIP.jpg');
  assert.equal(hydrated.anexos?.[0].size, 75000);
});

test('resolveMergedOficinaAttachments prefers latest replacement between integrated source and server', () => {
  const legacySrc = makeOrder({
    id: 'os-old',
    anexos: [
      {
        slot: 'EQUIP',
        fileName: 'old.jpg',
        originalName: 'old.jpg',
        mimeType: 'image/jpeg',
        size: 20000,
        uploadedAt: '2026-12-14T10:00:00.000Z',
      },
    ],
  });

  const merged = resolveMergedOficinaAttachments(
    'os-new',
    '551199',
    [],
    [legacySrc],
    [
      {
        order_id: 'os-new',
        slot: 'EQUIP',
        file_name: '123456_EQUIP.jpg',
        mime_type: 'image/jpeg',
        size_bytes: 80000,
        uploaded_at: '2026-12-15T10:00:00.000Z',
        rg: '551199',
      },
      {
        order_id: 'os-old',
        slot: 'EQUIP',
        file_name: 'old.jpg',
        mime_type: 'image/jpeg',
        size_bytes: 20000,
        uploaded_at: '2026-12-14T10:00:00.000Z',
        rg: '551199',
      },
    ]
  );

  assert.equal(merged.length, 1);
  assert.equal(merged[0].fileName, '123456_EQUIP.jpg');
  assert.equal(merged[0].sourceOrderId, 'os-new');
});

test('isServerAttachmentNewer detects newer timestamp and rejects identical timestamps', () => {
  assert.equal(
    isServerAttachmentNewer('2026-12-15T10:01:00.000Z', '2026-12-15T10:00:00.000Z'),
    true
  );
  assert.equal(
    isServerAttachmentNewer('2026-12-15T10:00:00.200Z', '2026-12-15T10:00:00.000Z'),
    false
  );
  assert.equal(
    isServerAttachmentNewer('2026-12-15T09:00:00.000Z', '2026-12-15T10:00:00.000Z'),
    false
  );
});

test('hydrateOrdersWithServerAttachments preserves pendingSync slot until confirmed by matching orderId on server', () => {
  const order = makeOrder({
    id: 'os-pending',
    anexos: [
      {
        slot: 'EQUIP',
        fileName: '123456_EQUIP.jpg',
        originalName: 'camera.jpg',
        mimeType: 'image/jpeg',
        size: 64000,
        uploadedAt: '2026-12-16T10:00:00.000Z',
        pendingSync: true,
        syncError: 'Offline',
      },
    ],
  });

  // Older RG-fallback row from another order must NOT clear or overwrite pending local upload
  const [stillPending] = hydrateOrdersWithServerAttachments([order], [
    {
      order_id: 'os-other',
      slot: 'EQUIP',
      file_name: '123456_EQUIP.jpg',
      mime_type: 'image/jpeg',
      size_bytes: 64000,
      uploaded_at: '2026-12-16T10:05:00.000Z',
      rg: '551199',
    },
  ]);
  assert.equal(stillPending.anexos?.[0].pendingSync, true);

  // Matching orderId confirms upload and clears pendingSync
  const [confirmed] = hydrateOrdersWithServerAttachments([order], [
    {
      order_id: 'os-pending',
      slot: 'EQUIP',
      file_name: '123456_EQUIP.jpg',
      mime_type: 'image/jpeg',
      size_bytes: 64000,
      uploaded_at: '2026-12-16T10:01:00.000Z',
      rg: '551199',
    },
  ]);
  assert.equal(confirmed.anexos?.[0].pendingSync, false);
});

