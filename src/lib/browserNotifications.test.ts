import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultNotificationPreferences,
  mergeNotificationPreferences,
  resolveBrowserNotificationForSync,
} from './browserNotifications';
import type { AuthUser, SyncMessage } from '../types';

const ADMIN_USER: AuthUser = {
  id: 1,
  username: 'admin',
  full_name: 'Phelipe Admin',
  role: 'ADMINISTRADOR',
  permissions: [],
  is_active: true,
};

const TECH_A: AuthUser = {
  id: 10,
  username: 'joao',
  full_name: 'João Silva',
  role: 'TECNICO',
  permissions: ['view_oficina', 'edit_os'],
  is_active: true,
};

const TECH_B: AuthUser = {
  id: 11,
  username: 'carlos',
  full_name: 'Carlos Souza',
  role: 'TECNICO',
  permissions: ['view_oficina', 'edit_os'],
  is_active: true,
};

function makeSync(partial: Partial<SyncMessage>): SyncMessage {
  return {
    type: 'sync',
    timestamp: new Date().toISOString(),
    ...partial,
  };
}

test('default preferences match office vs technician roles cleanly', () => {
  const adminPrefs = buildDefaultNotificationPreferences('ADMINISTRADOR');
  assert.equal(adminPrefs.enabled, false);
  assert.equal(adminPrefs.events.tech_conference_ready, true);
  assert.equal(adminPrefs.events.tech_part_request, true);
  assert.equal(adminPrefs.events.tech_presence, false);
  assert.equal(adminPrefs.events.admin_priority_sent, false);

  const techPrefs = buildDefaultNotificationPreferences('TECNICO');
  assert.equal(techPrefs.events.admin_priority_sent, true);
  assert.equal(techPrefs.events.admin_return_to_tech, true);
  assert.equal(techPrefs.events.admin_part_request_updated, true);
  assert.equal(techPrefs.events.tech_conference_ready, false);
});

test('notifies office when technician finishes OS, requests part, or undoes conference — and respects unchecked checkboxes', () => {
  const prefs = {
    ...buildDefaultNotificationPreferences('ADMINISTRADOR'),
    enabled: true,
  };

  const finishMsg = makeSync({
    domain: 'technician_activity',
    action: 'conference_ready',
    entityId: 'os-1',
    actor: 'João Silva',
    summary: 'Técnico João Silva clicou em "Terminei" na OS 9001 (RG 12345)',
    details: { orderId: 'os-1', rg: '12345', actorId: 10, actorUsername: 'joao' },
  });
  const resFinish = resolveBrowserNotificationForSync(finishMsg, ADMIN_USER, prefs);
  assert.ok(resFinish);
  assert.equal(resFinish.eventKey, 'tech_conference_ready');
  assert.equal(resFinish.rg, '12345');

  // Unchecking tech_conference_ready suppresses notification
  const mutedPrefs = mergeNotificationPreferences('ADMINISTRADOR', {
    ...prefs,
    events: { ...prefs.events, tech_conference_ready: false },
  });
  assert.equal(resolveBrowserNotificationForSync(finishMsg, ADMIN_USER, mutedPrefs), null);

  // Part request created
  const partMsg = makeSync({
    domain: 'oficina_parts',
    action: 'request_created',
    entityId: 44,
    actor: 'João Silva',
    summary: 'João Silva pediu 2x Termostato (OS 9001)',
    details: { requestId: 44, partName: 'Termostato', quantity: 2, rg: '12345', actorId: 10 },
  });
  const resPart = resolveBrowserNotificationForSync(partMsg, ADMIN_USER, prefs);
  assert.ok(resPart);
  assert.equal(resPart.eventKey, 'tech_part_request');

  // Tech undo
  const undoMsg = makeSync({
    domain: 'oficina',
    action: 'tech_undo',
    entityId: 'os-1',
    actor: 'João Silva',
    details: { orderId: 'os-1', osOrcamento: '9001', rg: '12345', actorId: 10 },
  });
  const resUndo = resolveBrowserNotificationForSync(undoMsg, ADMIN_USER, prefs);
  assert.ok(resUndo);
  assert.equal(resUndo.eventKey, 'tech_undo');

  // Self-authored action is never notified back to the actor
  assert.equal(resolveBrowserNotificationForSync(finishMsg, TECH_A, { ...prefs, events: { ...prefs.events, tech_conference_ready: true } }), null);
});

test('notifies only the targeted technician for priority OS and notifies all technicians when unassigned', () => {
  const techPrefs = {
    ...buildDefaultNotificationPreferences('TECNICO'),
    enabled: true,
  };

  const targetedPriority = makeSync({
    domain: 'oficina',
    action: 'priority_assigned',
    entityId: 'os-77',
    actor: 'Phelipe Admin',
    summary: 'RG 77777 · OS 500 — Prioridade (URGENTE) enviada por Phelipe Admin',
    details: {
      orderId: 'os-77',
      rg: '77777',
      osOrcamento: '500',
      seal: 'URGENTE',
      sealLabel: 'URGENTE',
      targetUserId: 10,
      targetUsername: 'joao',
      targetName: 'João Silva',
      actorId: 1,
      actorUsername: 'admin',
    },
  });

  // Assigned technician receives notification
  const resA = resolveBrowserNotificationForSync(targetedPriority, TECH_A, techPrefs);
  assert.ok(resA);
  assert.equal(resA.eventKey, 'admin_priority_sent');
  assert.match(resA.title, /URGENTE/);

  // Different technician does NOT receive notification
  const resB = resolveBrowserNotificationForSync(targetedPriority, TECH_B, techPrefs);
  assert.equal(resB, null);

  // Admin who sent it does NOT receive notification
  const adminOptIn = {
    ...buildDefaultNotificationPreferences('ADMINISTRADOR'),
    enabled: true,
    events: { ...buildDefaultNotificationPreferences('ADMINISTRADOR').events, admin_priority_sent: true },
  };
  assert.equal(resolveBrowserNotificationForSync(targetedPriority, ADMIN_USER, adminOptIn), null);

  // Unassigned priority ("Qualquer técnico") notifies both Tech A and Tech B
  const openPriority = makeSync({
    domain: 'oficina',
    action: 'priority_assigned',
    entityId: 'os-88',
    actor: 'Phelipe Admin',
    details: {
      orderId: 'os-88',
      rg: '88888',
      seal: 'ANALISE_ANTIGOS',
      sealLabel: 'ANÁLISE ANTIGOS',
      targetUserId: null,
      targetUsername: '',
      targetName: '',
      actorId: 1,
    },
  });
  assert.ok(resolveBrowserNotificationForSync(openPriority, TECH_A, techPrefs));
  assert.ok(resolveBrowserNotificationForSync(openPriority, TECH_B, techPrefs));
});

test('notifies technician on return-to-tech and part request updates', () => {
  const techPrefs = {
    ...buildDefaultNotificationPreferences('TECNICO'),
    enabled: true,
  };

  const returnMsg = makeSync({
    domain: 'oficina',
    action: 'return_to_tech',
    entityId: 'os-99',
    actor: 'Phelipe Admin',
    details: {
      orderId: 'os-99',
      osOrcamento: '9900',
      rg: '99999',
      motivo: 'Falta foto da etiqueta',
      targetName: 'João Silva',
      actorId: 1,
    },
  });
  const resRet = resolveBrowserNotificationForSync(returnMsg, TECH_A, techPrefs);
  assert.ok(resRet);
  assert.equal(resRet.eventKey, 'admin_return_to_tech');
  assert.equal(resolveBrowserNotificationForSync(returnMsg, TECH_B, techPrefs), null);

  const partUpdMsg = makeSync({
    domain: 'oficina_parts',
    action: 'request_updated',
    entityId: 55,
    actor: 'Phelipe Admin',
    details: {
      requestId: 55,
      partName: 'Ventilador',
      quantity: 1,
      status: 'ATENDIDO',
      rg: '99999',
      requestedBy: 'João Silva',
      actorId: 1,
    },
  });
  const resPartUpd = resolveBrowserNotificationForSync(partUpdMsg, TECH_A, techPrefs);
  assert.ok(resPartUpd);
  assert.equal(resPartUpd.eventKey, 'admin_part_request_updated');
  assert.equal(resolveBrowserNotificationForSync(partUpdMsg, TECH_B, techPrefs), null);
});
