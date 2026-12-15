import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  RotateCcw,
  Send,
  ShieldAlert,
  Volume2,
  Wrench,
  X,
} from 'lucide-react';
import type { AuthUser, CompanySettings } from '../types';
import {
  BROWSER_NOTIFICATION_EVENTS,
  buildDefaultNotificationPreferences,
  dispatchNativeBrowserNotification,
  getBrowserNotificationPermission,
  getBrowserNotificationSupport,
  requestBrowserNotificationPermission,
  type BrowserNotificationEventKey,
  type BrowserNotificationGroup,
  type BrowserNotificationPreferences,
} from '../lib/browserNotifications';
import { playTechnicianNotificationTone } from '../lib/scannerAudio';

interface BrowserNotificationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: AuthUser;
  company?: CompanySettings;
  prefs: BrowserNotificationPreferences;
  onChangePrefs: (next: BrowserNotificationPreferences) => void;
}

export const BrowserNotificationsModal: React.FC<BrowserNotificationsModalProps> = ({
  isOpen,
  onClose,
  user,
  company,
  prefs,
  onChangePrefs,
}) => {
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission()
  );
  const [support, setSupport] = useState(() => getBrowserNotificationSupport());
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'warn'; text: string } | null>(null);
  const [requesting, setRequesting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSupport(getBrowserNotificationSupport());
    setPermission(getBrowserNotificationPermission());
    setFeedback(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isTech = user.role === 'TECNICO';
  const techEvents = BROWSER_NOTIFICATION_EVENTS.filter((e) => e.group === 'technician_to_office');
  const officeEvents = BROWSER_NOTIFICATION_EVENTS.filter((e) => e.group === 'office_to_technician');

  // Show the most relevant section first for each profile
  const sections: Array<{
    group: BrowserNotificationGroup;
    title: string;
    subtitle: string;
    items: typeof BROWSER_NOTIFICATION_EVENTS;
  }> = isTech
    ? [
        {
          group: 'office_to_technician',
          title: 'O que a Gestão envia para você (Técnico)',
          subtitle: 'Prioridades, devoluções da conferência, pedidos de peça e novas OS.',
          items: officeEvents,
        },
        {
          group: 'technician_to_office',
          title: 'Atividades de outros Técnicos',
          subtitle: 'Opcional — marque apenas se quiser acompanhar ações da equipe.',
          items: techEvents,
        },
      ]
    : [
        {
          group: 'technician_to_office',
          title: 'O que o Técnico faz na Oficina',
          subtitle: 'Receba aviso no navegador quando o técnico finalizar, atualizar ou pedir peça.',
          items: techEvents,
        },
        {
          group: 'office_to_technician',
          title: 'Envios da Gestão para o Técnico',
          subtitle: 'Opcional — marque se quiser receber cópia do que outros gestores enviarem.',
          items: officeEvents,
        },
      ];

  const handleEnableOrToggle = async () => {
    setFeedback(null);
    if (prefs.enabled) {
      onChangePrefs({ ...prefs, enabled: false });
      setFeedback({ type: 'warn', text: 'Notificações no navegador desativadas para esta conta.' });
      return;
    }

    if (support === 'unsupported') {
      setFeedback({
        type: 'warn',
        text: 'Este navegador não suporta notificações nativas. Tente abrir no Chrome, Edge ou Firefox.',
      });
      return;
    }
    if (support === 'insecure_context') {
      setFeedback({
        type: 'warn',
        text: 'O navegador exige acesso via HTTPS ou localhost para mostrar notificações nativas. Use o endereço seguro (https://) do servidor.',
      });
      return;
    }

    setRequesting(true);
    try {
      const nextPerm = permission === 'granted' ? 'granted' : await requestBrowserNotificationPermission();
      setPermission(nextPerm);
      if (nextPerm === 'granted') {
        onChangePrefs({ ...prefs, enabled: true });
        setFeedback({
          type: 'ok',
          text: 'Notificações no navegador ativadas! Agora escolha abaixo os tipos de aviso.',
        });
      } else if (nextPerm === 'denied') {
        setFeedback({
          type: 'warn',
          text: 'Permissão bloqueada no navegador. Clique no cadeado/ícone ao lado do endereço do site e libere "Notificações".',
        });
      } else {
        setFeedback({
          type: 'warn',
          text: 'Permissão não confirmada. Clique novamente em "Ativar" e aceite o aviso do navegador.',
        });
      }
    } finally {
      setRequesting(false);
    }
  };

  const handleTestNotification = async () => {
    setFeedback(null);
    if (support !== 'supported') {
      setFeedback({
        type: 'warn',
        text:
          support === 'insecure_context'
            ? 'Para testar notificações do navegador, abra o sistema pelo endereço HTTPS ou localhost.'
            : 'Este navegador não suporta notificações nativas.',
      });
      return;
    }
    let perm = permission;
    if (perm !== 'granted') {
      perm = await requestBrowserNotificationPermission();
      setPermission(perm);
    }
    if (perm !== 'granted') {
      setFeedback({
        type: 'warn',
        text: 'Permita as notificações no navegador primeiro para receber o teste.',
      });
      return;
    }
    if (prefs.playSound) {
      playTechnicianNotificationTone();
    }
    const ok = await dispatchNativeBrowserNotification({
      title: `${company?.name || 'REFRIMAXX'} · Notificação ativa`,
      body: isTech
        ? 'Tudo certo! Você receberá aqui no navegador prioridades e retornos da gestão.'
        : 'Tudo certo! Você receberá aqui no navegador o que os técnicos fizerem na oficina.',
      tag: `test-notif-${Date.now()}`,
      icon: company?.logoDataUrl || '/assets/refrimaxx-logo.png',
      bypassVisibilityCheck: true,
    });
    if (ok) {
      setFeedback({
        type: 'ok',
        text: 'Notificação de teste enviada para o navegador / sistema operacional!',
      });
    } else {
      setFeedback({
        type: 'warn',
        text: 'O navegador não exibiu o teste. Verifique se o modo "Não Perturbe" do Windows/celular está desativado.',
      });
    }
  };

  const toggleEvent = (key: BrowserNotificationEventKey) => {
    onChangePrefs({
      ...prefs,
      events: {
        ...prefs.events,
        [key]: !prefs.events[key],
      },
    });
  };

  const setGroupAll = (group: BrowserNotificationGroup, value: boolean) => {
    const nextEvents = { ...prefs.events };
    for (const item of BROWSER_NOTIFICATION_EVENTS) {
      if (item.group === group) nextEvents[item.key] = value;
    }
    onChangePrefs({ ...prefs, events: nextEvents });
  };

  const handleResetRoleDefaults = () => {
    const defaults = buildDefaultNotificationPreferences(user.role);
    onChangePrefs({
      ...defaults,
      enabled: prefs.enabled,
      notifyWhenVisible: prefs.notifyWhenVisible,
      playSound: prefs.playSound,
    });
    setFeedback({ type: 'ok', text: 'Seleção restaurada para o padrão recomendado do seu perfil.' });
  };

  const isEffectivelyActive = prefs.enabled && support === 'supported' && permission === 'granted';
  const enabledEventsCount = Object.values(prefs.events).filter(Boolean).length;

  return (
    <div
      className="fixed inset-0 z-[85] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[90vh] bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="px-4 py-3.5 text-white flex items-center justify-between gap-3 shrink-0"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-white/15 shrink-0">
              {isEffectivelyActive ? (
                <BellRing className="w-5 h-5 text-amber-300" />
              ) : (
                <Bell className="w-5 h-5 text-white/90" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold truncate">
                Notificações no Navegador
              </h3>
              <p className="text-[11px] text-white/80 truncate">
                Avisos nativos fora do programa · {enabledEventsCount} tipo(s) marcado(s)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/15 shrink-0"
            aria-label="Fechar"
            title="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Status + Master Action Card */}
          <div
            className={`p-3.5 rounded-xl border space-y-3 ${
              isEffectivelyActive
                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/25'
                : permission === 'denied' || support !== 'supported'
                ? 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/25'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {isEffectivelyActive ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : permission === 'denied' || support !== 'supported' ? (
                  <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                ) : (
                  <BellOff className="w-5 h-5 text-slate-500 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 dark:text-slate-100 text-xs sm:text-sm">
                    {isEffectivelyActive
                      ? 'Notificações no navegador ativas'
                      : support === 'insecure_context'
                      ? 'Conexão HTTPS necessária no navegador'
                      : support === 'unsupported'
                      ? 'Navegador sem suporte a notificações'
                      : permission === 'denied'
                      ? 'Notificações bloqueadas no navegador'
                      : 'Notificações no navegador desativadas'}
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300">
                    {isEffectivelyActive
                      ? 'Os avisos marcados abaixo aparecem direto no Windows / celular, mesmo em outra aba.'
                      : support === 'insecure_context'
                      ? 'Em rede local, acesse pelo link HTTPS do servidor para o navegador liberar notificações.'
                      : permission === 'denied'
                      ? 'Clique no cadeado na barra de endereço do navegador e mude "Notificações" para Permitir.'
                      : 'Clique em ativar para receber os alertas direto no navegador.'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={requesting}
                  onClick={() => void handleEnableOrToggle()}
                  className={`px-3 py-2 rounded-xl font-bold text-xs transition inline-flex items-center gap-1.5 ${
                    prefs.enabled && permission === 'granted'
                      ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-300 dark:hover:bg-slate-600'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                  }`}
                >
                  {prefs.enabled && permission === 'granted' ? (
                    <>
                      <BellOff className="w-3.5 h-3.5" />
                      Desativar
                    </>
                  ) : (
                    <>
                      <BellRing className="w-3.5 h-3.5" />
                      {requesting ? 'Solicitando...' : 'Ativar no navegador'}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void handleTestNotification()}
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 font-semibold text-xs text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                  title="Enviar uma notificação de teste agora"
                >
                  <Send className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  Testar
                </button>
              </div>
            </div>

            {/* Extra behavior toggles */}
            <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-700/70 grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="flex items-center gap-2 cursor-pointer select-none p-2 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-700/80">
                <input
                  type="checkbox"
                  checked={prefs.notifyWhenVisible}
                  onChange={(e) => onChangePrefs({ ...prefs, notifyWhenVisible: e.target.checked })}
                  className="w-4 h-4 rounded accent-indigo-600"
                />
                <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  Mostrar mesmo com a aba aberta
                </span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer select-none p-2 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-700/80">
                <input
                  type="checkbox"
                  checked={prefs.playSound}
                  onChange={(e) => onChangePrefs({ ...prefs, playSound: e.target.checked })}
                  className="w-4 h-4 rounded accent-indigo-600"
                />
                <Volume2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  Tocar som junto com o aviso
                </span>
              </label>
            </div>
          </div>

          {feedback && (
            <div
              className={`p-2.5 rounded-xl border text-[11px] font-semibold flex items-center gap-2 ${
                feedback.type === 'ok'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                  : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
              }`}
            >
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Event Checkboxes */}
          {sections.map((section) => {
            const allChecked = section.items.every((i) => prefs.events[i.key]);
            return (
              <div
                key={section.group}
                className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
              >
                <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <Wrench className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <span>{section.title}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {section.subtitle}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setGroupAll(section.group, !allChecked)}
                      className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                    >
                      {allChecked ? 'Desmarcar grupo' : 'Marcar todos'}
                    </button>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {section.items.map((item) => {
                    const checked = Boolean(prefs.events[item.key]);
                    return (
                      <label
                        key={item.key}
                        className={`flex items-start gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${
                          checked
                            ? 'bg-indigo-50/40 dark:bg-indigo-950/15'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleEvent(item.key)}
                          className="mt-0.5 w-4 h-4 rounded accent-indigo-600 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {item.label}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                            {item.description}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={handleResetRoleDefaults}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Padrão do perfil
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-sm"
          >
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
};
