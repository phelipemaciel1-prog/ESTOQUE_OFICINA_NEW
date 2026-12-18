import type { AuthUser, SyncMessage, UserRole } from '../types';

export type BrowserNotificationEventKey =
  // Ações do Técnico -> Gestão / Escritório
  | 'tech_conference_ready'
  | 'tech_update'
  | 'tech_part_request'
  | 'tech_attachment'
  | 'tech_undo'
  | 'tech_reopen_request'
  | 'tech_presence'
  // Envios da Gestão -> Técnico
  | 'admin_priority_sent'
  | 'admin_return_to_tech'
  | 'admin_part_request_updated'
  | 'admin_order_concluded'
  | 'admin_new_order';

export type BrowserNotificationGroup = 'technician_to_office' | 'office_to_technician';

export interface BrowserNotificationEventMeta {
  key: BrowserNotificationEventKey;
  group: BrowserNotificationGroup;
  label: string;
  description: string;
  defaultForOffice: boolean;
  defaultForTech: boolean;
}

export const BROWSER_NOTIFICATION_EVENTS: BrowserNotificationEventMeta[] = [
  {
    key: 'tech_conference_ready',
    group: 'technician_to_office',
    label: 'Técnico finalizou OS ("Terminei")',
    description: 'Quando o técnico conclui o serviço e envia a OS para conferência.',
    defaultForOffice: true,
    defaultForTech: false,
  },
  {
    key: 'tech_update',
    group: 'technician_to_office',
    label: 'Atualização de OS, parecer ou checklist',
    description: 'Quando o técnico salva parecer, peças usadas, temperatura ou checklist na OS.',
    defaultForOffice: true,
    defaultForTech: false,
  },
  {
    key: 'tech_part_request',
    group: 'technician_to_office',
    label: 'Pedido de peça no almoxarifado',
    description: 'Quando o técnico solicita uma peça para uma OS.',
    defaultForOffice: true,
    defaultForTech: false,
  },
  {
    key: 'tech_attachment',
    group: 'technician_to_office',
    label: 'Foto ou vídeo anexado na OS',
    description: 'Quando o técnico envia foto de equipamento, RG, etiqueta ou checklist.',
    defaultForOffice: true,
    defaultForTech: false,
  },
  {
    key: 'tech_undo',
    group: 'technician_to_office',
    label: 'Conferência desfeita pelo técnico',
    description: 'Quando o técnico puxa a OS de volta para "Em Conserto".',
    defaultForOffice: true,
    defaultForTech: false,
  },
  {
    key: 'tech_reopen_request',
    group: 'technician_to_office',
    label: 'Solicitação de reabertura pelo técnico',
    description: 'Quando o técnico solicita reabrir uma OS já finalizada ou concluída.',
    defaultForOffice: true,
    defaultForTech: false,
  },
  {
    key: 'tech_presence',
    group: 'technician_to_office',
    label: 'Técnico entrou no Painel da Oficina',
    description: 'Aviso quando um técnico abre a área do técnico.',
    defaultForOffice: false,
    defaultForTech: false,
  },
  {
    key: 'admin_priority_sent',
    group: 'office_to_technician',
    label: 'Nova OS Prioritária / Urgente / Antigos',
    description: 'Quando a gestão marca uma OS com selo de prioridade ou urgência para você.',
    defaultForOffice: false,
    defaultForTech: true,
  },
  {
    key: 'admin_return_to_tech',
    group: 'office_to_technician',
    label: 'OS devolvida pela conferência',
    description: 'Quando o escritório devolve a OS com observação ou ajuste pendente.',
    defaultForOffice: false,
    defaultForTech: true,
  },
  {
    key: 'admin_part_request_updated',
    group: 'office_to_technician',
    label: 'Pedido de peça atendido ou cancelado',
    description: 'Quando o almoxarifado atualiza o status de uma peça que você pediu.',
    defaultForOffice: false,
    defaultForTech: true,
  },
  {
    key: 'admin_order_concluded',
    group: 'office_to_technician',
    label: 'OS aprovada e concluída',
    description: 'Quando a conferência aprova e finaliza a OS.',
    defaultForOffice: false,
    defaultForTech: true,
  },
  {
    key: 'admin_new_order',
    group: 'office_to_technician',
    label: 'Nova OS cadastrada na Oficina',
    description: 'Quando uma nova ordem de serviço entra na fila da oficina.',
    defaultForOffice: false,
    defaultForTech: false,
  },
];

export interface BrowserNotificationPreferences {
  enabled: boolean;
  notifyWhenVisible: boolean;
  playSound: boolean;
  events: Record<BrowserNotificationEventKey, boolean>;
}

export interface ResolvedBrowserNotification {
  eventKey: BrowserNotificationEventKey;
  title: string;
  body: string;
  tag: string;
  rg?: string;
  requireInteraction?: boolean;
}

export type BrowserNotificationSupport = 'supported' | 'insecure_context' | 'unsupported';

export function buildDefaultNotificationPreferences(role: UserRole): BrowserNotificationPreferences {
  const isTech = role === 'TECNICO';
  const events = {} as Record<BrowserNotificationEventKey, boolean>;
  for (const item of BROWSER_NOTIFICATION_EVENTS) {
    events[item.key] = isTech ? item.defaultForTech : item.defaultForOffice;
  }
  return {
    enabled: false,
    notifyWhenVisible: true,
    playSound: true,
    events,
  };
}

export function mergeNotificationPreferences(
  role: UserRole,
  raw: unknown
): BrowserNotificationPreferences {
  const defaults = buildDefaultNotificationPreferences(role);
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;
  const rawEvents = obj.events && typeof obj.events === 'object' ? (obj.events as Record<string, unknown>) : {};
  const mergedEvents = { ...defaults.events };
  for (const item of BROWSER_NOTIFICATION_EVENTS) {
    if (typeof rawEvents[item.key] === 'boolean') {
      mergedEvents[item.key] = rawEvents[item.key] as boolean;
    }
  }
  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : defaults.enabled,
    notifyWhenVisible:
      typeof obj.notifyWhenVisible === 'boolean' ? obj.notifyWhenVisible : defaults.notifyWhenVisible,
    playSound: typeof obj.playSound === 'boolean' ? obj.playSound : defaults.playSound,
    events: mergedEvents,
  };
}

export function getBrowserNotificationStorageKey(userId: number): string {
  return `tec_browser_notifications_v1_${userId}`;
}

export function loadLocalNotificationPreferences(
  userId: number,
  role: UserRole
): BrowserNotificationPreferences {
  try {
    const raw = localStorage.getItem(getBrowserNotificationStorageKey(userId));
    if (raw) {
      return mergeNotificationPreferences(role, JSON.parse(raw));
    }
  } catch {
    // ignore storage failures
  }
  return buildDefaultNotificationPreferences(role);
}

export function saveLocalNotificationPreferences(
  userId: number,
  prefs: BrowserNotificationPreferences
): void {
  try {
    localStorage.setItem(getBrowserNotificationStorageKey(userId), JSON.stringify(prefs));
  } catch {
    // ignore storage failures
  }
}

export function getBrowserNotificationSupport(): BrowserNotificationSupport {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  if (window.isSecureContext === false) {
    return 'insecure_context';
  }
  return 'supported';
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (getBrowserNotificationSupport() !== 'supported') {
    return getBrowserNotificationPermission();
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

function normalizeIdentity(val: unknown): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isSameUserActor(msg: SyncMessage, user: AuthUser): boolean {
  const details = (msg.details || {}) as Record<string, unknown>;
  const actorId = details.actorId !== undefined && details.actorId !== null ? Number(details.actorId) : null;
  if (actorId !== null && Number.isFinite(actorId) && actorId === user.id) {
    return true;
  }
  const actorUsername = normalizeIdentity(details.actorUsername);
  if (actorUsername && actorUsername === normalizeIdentity(user.username)) {
    return true;
  }
  const actorName = normalizeIdentity(msg.actor);
  if (actorName && actorName === normalizeIdentity(user.full_name)) {
    return true;
  }
  return false;
}

function matchesTargetTechnician(details: Record<string, unknown>, user: AuthUser): boolean {
  const targetUserId =
    details.targetUserId !== undefined && details.targetUserId !== null && String(details.targetUserId).trim() !== ''
      ? Number(details.targetUserId)
      : null;
  const targetUsername = normalizeIdentity(details.targetUsername);
  const targetName = normalizeIdentity(details.targetName || details.tecnicoResponsavel || details.requestedBy);

  const hasSpecificTarget = Boolean(
    (targetUserId !== null && Number.isFinite(targetUserId) && targetUserId > 0) ||
      targetUsername ||
      targetName
  );
  if (!hasSpecificTarget) return true;

  if (targetUserId !== null && Number.isFinite(targetUserId) && targetUserId === user.id) {
    return true;
  }
  const userNorm = normalizeIdentity(user.username);
  const fullNorm = normalizeIdentity(user.full_name);
  if (targetUsername && (targetUsername === userNorm || targetUsername === fullNorm)) {
    return true;
  }
  if (targetName) {
    if (targetName === fullNorm || targetName === userNorm) return true;
    // Match first name or substring safely when legacy orders store short technician names
    if (fullNorm.includes(targetName) || targetName.includes(fullNorm)) return true;
  }
  return false;
}

function cleanText(val: unknown): string {
  return String(val ?? '').trim();
}

export function resolveBrowserNotificationForSync(
  msg: SyncMessage,
  user: AuthUser,
  prefs: BrowserNotificationPreferences
): ResolvedBrowserNotification | null {
  if (!prefs.enabled || !msg || msg.type !== 'sync') return null;
  if (isSameUserActor(msg, user)) return null;

  const domain = cleanText(msg.domain);
  const action = cleanText(msg.action);
  const details = (msg.details || {}) as Record<string, unknown>;
  const actor = cleanText(msg.actor) || 'Equipe';
  const rg = cleanText(details.rg) || undefined;
  const osCode = cleanText(details.osOrcamento || details.osCode);
  const orderId = cleanText(details.orderId || msg.entityId);
  const summary = cleanText(msg.summary);
  const isTechUser = user.role === 'TECNICO';

  // --- 1. AÇÕES DO TÉCNICO -> GESTÃO ---
  if (domain === 'technician_activity') {
    if (action === 'read' || action === 'delete' || action === 'clear') return null;

    if (action === 'conference_ready') {
      if (!prefs.events.tech_conference_ready) return null;
      return {
        eventKey: 'tech_conference_ready',
        title: 'Técnico finalizou OS (Conferência)',
        body:
          summary ||
          `${actor} clicou em "Terminei"${osCode ? ` na OS ${osCode}` : ''}${rg ? ` (RG ${rg})` : ''}.`,
        tag: `tech-conf-${orderId || rg || Date.now()}`,
        rg,
        requireInteraction: true,
      };
    }

    if (action === 'attachment') {
      if (!prefs.events.tech_attachment) return null;
      return {
        eventKey: 'tech_attachment',
        title: 'Novo anexo do Técnico',
        body: summary || `${actor} anexou foto/documento${rg ? ` no RG ${rg}` : ''}.`,
        tag: `tech-att-${orderId || rg || Date.now()}-${cleanText(details.slot)}`,
        rg,
      };
    }

    if (action === 'entry' || action === 'presence') {
      if (!prefs.events.tech_presence) return null;
      return {
        eventKey: 'tech_presence',
        title: 'Técnico entrou na Oficina',
        body: summary || `${actor} acessou o Painel do Técnico.`,
        tag: `tech-entry-${normalizeIdentity(actor)}`,
      };
    }

    if (action === 'update') {
      if (!prefs.events.tech_update) return null;
      return {
        eventKey: 'tech_update',
        title: 'Atualização do Técnico',
        body: summary || `${actor} atualizou uma OS${rg ? ` (RG ${rg})` : ''}.`,
        tag: `tech-upd-${orderId || rg || Date.now()}`,
        rg,
      };
    }
  }

  if (domain === 'oficina_parts' && action === 'request_created') {
    if (!prefs.events.tech_part_request) return null;
    const partName = cleanText(details.partName);
    const qty = Number(details.quantity || 1);
    return {
      eventKey: 'tech_part_request',
      title: 'Pedido de peça do Técnico',
      body:
        summary ||
        `${actor} pediu ${qty}x ${partName || 'peça'}${osCode ? ` (OS ${osCode})` : ''}${rg ? ` · RG ${rg}` : ''}.`,
      tag: `part-req-${cleanText(details.requestId || msg.entityId || Date.now())}`,
      rg,
      requireInteraction: true,
    };
  }

  if (domain === 'oficina' && action === 'tech_undo') {
    if (!prefs.events.tech_undo) return null;
    return {
      eventKey: 'tech_undo',
      title: 'Técnico desfez envio p/ conferência',
      body:
        summary ||
        `${actor} retornou ${osCode ? `a OS ${osCode}` : 'a OS'}${rg ? ` (RG ${rg})` : ''} para Em Conserto.`,
      tag: `tech-undo-${orderId || rg || Date.now()}`,
      rg,
    };
  }

  if (domain === 'oficina' && action === 'reopen_requested') {
    if (!prefs.events.tech_reopen_request) return null;
    const motivo = cleanText(details.motivo);
    return {
      eventKey: 'tech_reopen_request',
      title: 'Solicitação de reabertura de OS',
      body:
        summary ||
        `${actor} solicitou reabertura ${osCode ? `da OS ${osCode}` : 'da OS'}${rg ? ` (RG ${rg})` : ''}${motivo ? `: ${motivo}` : ''}.`,
      tag: `tech-reopen-${orderId || rg || Date.now()}`,
      rg,
      requireInteraction: true,
    };
  }

  // --- 2. ENVIOS DA GESTÃO -> TÉCNICO ---
  if (domain === 'oficina' && action === 'priority_assigned') {
    if (!prefs.events.admin_priority_sent) return null;
    if (isTechUser && !matchesTargetTechnician(details, user)) return null;
    const sealLabel = cleanText(details.sealLabel || details.seal) || 'PRIORIDADE';
    const obs = cleanText(details.obs);
    const bodyParts: string[] = [];
    if (rg) bodyParts.push(`RG ${rg}`);
    if (osCode) bodyParts.push(`OS ${osCode}`);
    const refText = bodyParts.join(' · ');
    return {
      eventKey: 'admin_priority_sent',
      title: `Nova Prioridade (${sealLabel})`,
      body:
        summary ||
        `${refText ? `${refText} — ` : ''}Enviada por ${actor}${obs ? `: ${obs}` : ''}`,
      tag: `priority-${orderId || rg || Date.now()}`,
      rg,
      requireInteraction: true,
    };
  }

  if (domain === 'oficina' && action === 'return_to_tech') {
    if (!prefs.events.admin_return_to_tech) return null;
    if (isTechUser && !matchesTargetTechnician(details, user)) return null;
    const motivo = cleanText(details.motivo);
    return {
      eventKey: 'admin_return_to_tech',
      title: 'OS devolvida para revisão',
      body:
        summary ||
        `${osCode ? `OS ${osCode}` : 'OS'}${rg ? ` (RG ${rg})` : ''} devolvida por ${actor}${motivo ? `: ${motivo}` : ''}.`,
      tag: `return-tech-${orderId || rg || Date.now()}`,
      rg,
      requireInteraction: true,
    };
  }

  if (domain === 'oficina_parts' && action === 'request_updated') {
    if (!prefs.events.admin_part_request_updated) return null;
    if (isTechUser && !matchesTargetTechnician(details, user)) return null;
    const status = cleanText(details.status) || 'ATUALIZADO';
    const partName = cleanText(details.partName);
    const qty = Number(details.quantity || 1);
    return {
      eventKey: 'admin_part_request_updated',
      title: `Pedido de peça: ${status}`,
      body:
        summary ||
        `${partName ? `${qty}x ${partName}` : 'Seu pedido de peça'}${rg ? ` (RG ${rg})` : ''} foi marcado como ${status} por ${actor}.`,
      tag: `part-upd-${cleanText(details.requestId || msg.entityId || Date.now())}-${status}`,
      rg,
    };
  }

  if (domain === 'oficina' && action === 'conclude_order') {
    if (!prefs.events.admin_order_concluded) return null;
    if (isTechUser && !matchesTargetTechnician(details, user)) return null;
    return {
      eventKey: 'admin_order_concluded',
      title: 'OS aprovada e concluída',
      body:
        summary ||
        `${osCode ? `OS ${osCode}` : 'OS'}${rg ? ` (RG ${rg})` : ''} foi conferida e concluída por ${actor}.`,
      tag: `conclude-${orderId || rg || Date.now()}`,
      rg,
    };
  }

  if (domain === 'oficina' && action === 'returned_to_adm') {
    if (isTechUser || !prefs.events.tech_update) return null;
    const motivo = cleanText(details.motivo);
    return {
      eventKey: 'tech_update',
      title: 'OS devolvida ao ADM pelo técnico',
      body:
        summary ||
        `${actor} devolveu ${osCode ? `a OS ${osCode}` : 'uma OS'}${rg ? ` (RG ${rg})` : ''} ao ADM${motivo ? `: ${motivo}` : ''}.`,
      tag: `ret-adm-${orderId || rg || Date.now()}`,
      rg,
      requireInteraction: true,
    };
  }

  if (domain === 'oficina' && action === 'open_requested') {
    if (isTechUser || !prefs.events.tech_reopen_request) return null;
    const motivo = cleanText(details.motivo);
    return {
      eventKey: 'tech_reopen_request',
      title: 'Solicitação de abertura de OS',
      body:
        summary ||
        `${actor} solicitou autorização para iniciar ${osCode ? `a OS ${osCode}` : 'a OS'}${rg ? ` (RG ${rg})` : ''}${motivo ? `: ${motivo}` : ''}.`,
      tag: `open-req-${orderId || rg || Date.now()}`,
      rg,
      requireInteraction: true,
    };
  }

  if (domain === 'oficina' && action === 'troca_peca_pending') {
    if (isTechUser || !prefs.events.tech_update) return null;
    return {
      eventKey: 'tech_update',
      title: 'TROCA DE PEÇA aguardando aprovação ADM',
      body:
        summary ||
        `${actor} marcou TROCA DE PEÇA em ${osCode ? `OS ${osCode}` : 'uma OS'}${rg ? ` (RG ${rg})` : ''}.`,
      tag: `troca-pend-${orderId || rg || Date.now()}`,
      rg,
      requireInteraction: true,
    };
  }

  if (domain === 'oficina' && action === 'order_authorized') {
    if (!isTechUser || !prefs.events.admin_priority_sent) return null;
    if (!matchesTargetTechnician(details, user)) return null;
    return {
      eventKey: 'admin_priority_sent',
      title: 'OS liberada para execução',
      body:
        summary ||
        `${actor} liberou ${osCode ? `a OS ${osCode}` : 'uma OS'}${rg ? ` (RG ${rg})` : ''} para você executar.`,
      tag: `auth-os-${orderId || rg || Date.now()}`,
      rg,
      requireInteraction: true,
    };
  }

  if (domain === 'oficina' && action === 'open_approved') {
    if (!isTechUser || !prefs.events.admin_priority_sent) return null;
    if (!matchesTargetTechnician(details, user)) return null;
    return {
      eventKey: 'admin_priority_sent',
      title: 'Liberação de OS aprovada pelo ADM',
      body:
        summary ||
        `${actor} aprovou seu pedido e liberou ${osCode ? `a OS ${osCode}` : 'a OS'}${rg ? ` (RG ${rg})` : ''} para execução.`,
      tag: `open-ok-${orderId || rg || Date.now()}`,
      rg,
      requireInteraction: true,
    };
  }

  if (domain === 'oficina' && action === 'open_refused') {
    if (!isTechUser || !prefs.events.admin_return_to_tech) return null;
    if (!matchesTargetTechnician(details, user)) return null;
    const motivo = cleanText(details.motivo);
    return {
      eventKey: 'admin_return_to_tech',
      title: 'Pedido de liberação recusado pelo ADM',
      body:
        summary ||
        `${actor} recusou a liberação ${osCode ? `da OS ${osCode}` : 'da OS'}${rg ? ` (RG ${rg})` : ''}${motivo ? `: ${motivo}` : ''}.`,
      tag: `open-no-${orderId || rg || Date.now()}`,
      rg,
      requireInteraction: true,
    };
  }

  if (domain === 'oficina' && action === 'return_resolved') {
    if (!isTechUser || !prefs.events.admin_return_to_tech) return null;
    if (!matchesTargetTechnician(details, user)) return null;
    const resposta = cleanText(details.resposta);
    return {
      eventKey: 'admin_return_to_tech',
      title: 'Retorno do ADM na sua devolução',
      body:
        summary ||
        `${actor} respondeu sua devolução ${osCode ? `na OS ${osCode}` : ''}${rg ? ` (RG ${rg})` : ''}${resposta ? `: ${resposta}` : ''}.`,
      tag: `ret-res-${orderId || rg || Date.now()}`,
      rg,
      requireInteraction: true,
    };
  }

  if (domain === 'oficina' && action === 'troca_peca_approved') {
    if (!isTechUser || !prefs.events.admin_priority_sent) return null;
    if (!matchesTargetTechnician(details, user)) return null;
    const note = cleanText(details.note);
    return {
      eventKey: 'admin_priority_sent',
      title: 'Troca de Peça aprovada pelo ADM',
      body:
        summary ||
        `${actor} aprovou a Troca de Peça em ${osCode ? `OS ${osCode}` : 'uma OS'}${rg ? ` (RG ${rg})` : ''}${note ? `: ${note}` : ''}.`,
      tag: `troca-ok-${orderId || rg || Date.now()}`,
      rg,
      requireInteraction: true,
    };
  }

  if (domain === 'oficina' && action === 'create_order') {
    if (!prefs.events.admin_new_order) return null;
    return {
      eventKey: 'admin_new_order',
      title: 'Nova OS na Oficina',
      body:
        summary ||
        `${osCode ? `OS ${osCode}` : 'Nova OS'}${rg ? ` (RG ${rg})` : ''} cadastrada por ${actor}.`,
      tag: `new-os-${orderId || rg || Date.now()}`,
      rg,
    };
  }

  return null;
}

const recentDispatchedTags = new Map<string, number>();

function cleanupRecentTags(now: number): void {
  for (const [k, ts] of recentDispatchedTags.entries()) {
    if (now - ts > 8000) recentDispatchedTags.delete(k);
  }
}

export async function dispatchNativeBrowserNotification(
  payload: {
    title: string;
    body: string;
    tag: string;
    icon?: string;
    requireInteraction?: boolean;
    bypassVisibilityCheck?: boolean;
    notifyWhenVisible?: boolean;
    onClick?: () => void;
  }
): Promise<boolean> {
  if (getBrowserNotificationSupport() !== 'supported') return false;
  if (Notification.permission !== 'granted') return false;

  if (
    !payload.bypassVisibilityCheck &&
    payload.notifyWhenVisible === false &&
    typeof document !== 'undefined' &&
    document.visibilityState === 'visible' &&
    document.hasFocus()
  ) {
    return false;
  }

  const now = Date.now();
  cleanupRecentTags(now);
  const lastSent = recentDispatchedTags.get(payload.tag);
  if (lastSent && now - lastSent < 5000) {
    return false;
  }
  recentDispatchedTags.set(payload.tag, now);

  const icon = payload.icon || '/assets/refrimaxx-logo.png';
  const options: NotificationOptions = {
    body: payload.body,
    icon,
    badge: icon,
    tag: payload.tag,
    requireInteraction: Boolean(payload.requireInteraction),
  };

  try {
    const notif = new Notification(payload.title, options);
    notif.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore focus restriction
      }
      notif.close();
      payload.onClick?.();
    };
    return true;
  } catch {
    // Android Chrome / PWA fallback when new Notification() requires ServiceWorkerRegistration
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(payload.title, options);
          return true;
        }
      }
    } catch {
      // ignore fallback failure
    }
    return false;
  }
}
