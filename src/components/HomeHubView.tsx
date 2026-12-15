import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpToLine,
  Bell,
  BellRing,
  Check,
  Globe,
  GripVertical,
  LogOut,
  Moon,
  RotateCcw,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { MuralBoard } from './MuralBoard';
import { RotaDoDiaWidget } from './RotaDoDiaWidget';
import type { AuthUser, CompanySettings, ThemeSettings } from '../types';

export interface HubNavItem {
  id: string;
  label: string;
  shortDesc: string;
  group: 'Operação' | 'Movimentação & Controle' | 'Relatórios & Sistema';
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
  featured?: boolean;
}

interface HomeHubViewProps {
  user: AuthUser;
  company: CompanySettings;
  theme: ThemeSettings;
  items: HubNavItem[];
  syncTrigger: number;
  onSelectModule: (id: string) => void;
  onToggleTheme: () => void;
  onLogout: () => void;
  browserNotifActive?: boolean;
  onOpenBrowserNotifications?: () => void;
}

const ROTA_CARD_ID = 'widget:rota_do_dia';
const MURAL_CARD_ID = 'widget:mural';

export const HomeHubView: React.FC<HomeHubViewProps> = ({
  user,
  company,
  theme,
  items,
  syncTrigger,
  onSelectModule,
  onToggleTheme,
  onLogout,
  browserNotifActive,
  onOpenBrowserNotifications,
}) => {
  const isAdmin = user.role === 'ADMINISTRADOR';
  const canSeeRotas = isAdmin || user.permissions.includes('view_rotas');
  const canSeeMural =
    isAdmin ||
    user.permissions.includes('view_mural') ||
    user.permissions.includes('create_mural') ||
    user.permissions.includes('edit_mural');

  const brandName = company.name?.trim() || 'REFRIMAXX GERENCIADOR';
  const brandLogo = company.logoDataUrl?.trim() || '/assets/refrimaxx-logo.png';

  const defaultOrder = useMemo(() => {
    const ids: string[] = [];
    if (canSeeMural) ids.push(MURAL_CARD_ID);
    if (canSeeRotas) ids.push(ROTA_CARD_ID);
    for (const item of items) ids.push(item.id);
    return ids;
  }, [canSeeRotas, canSeeMural, items]);

  const legacyDefaultOrder = useMemo(() => {
    const ids: string[] = [];
    if (canSeeRotas) ids.push(ROTA_CARD_ID);
    for (const item of items) ids.push(item.id);
    if (canSeeMural) ids.push(MURAL_CARD_ID);
    return ids;
  }, [canSeeRotas, canSeeMural, items]);

  const storageKey = `tec_home_layout_v3_${user.id}`;
  const [savedOrder, setSavedOrder] = useState<string[] | null>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return null;
  });

  const [organizeMode, setOrganizeMode] = useState(false);
  const [savingDefaultLayout, setSavingDefaultLayout] = useState(false);
  const [defaultLayoutNotice, setDefaultLayoutNotice] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [touchDraggingId, setTouchDraggingId] = useState<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<{ order: string[] | null }>('/api/preferences/home-layout')
      .then((res) => {
        if (!active) return;
        if (Array.isArray(res.order) && res.order.length > 0) {
          setSavedOrder(res.order);
          try {
            localStorage.setItem(storageKey, JSON.stringify(res.order));
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {
        // fallback to localStorage/default
      });
    return () => {
      active = false;
    };
  }, [storageKey]);

  const orderedIds = useMemo(() => {
    if (!savedOrder || savedOrder.length === 0) return defaultOrder;
    const validSet = new Set(defaultOrder);
    const merged: string[] = [];
    for (const id of savedOrder) {
      if (validSet.has(id) && !merged.includes(id)) merged.push(id);
    }
    for (const id of defaultOrder) {
      if (!merged.includes(id)) merged.push(id);
    }
    const matchesLegacyDefault =
      merged.length === legacyDefaultOrder.length &&
      merged.every((id, idx) => id === legacyDefaultOrder[idx]);
    if (matchesLegacyDefault) return defaultOrder;
    return merged;
  }, [savedOrder, defaultOrder, legacyDefaultOrder]);

  const persistOrder = useCallback(
    (nextOrder: string[]) => {
      setSavedOrder(nextOrder);
      try {
        localStorage.setItem(storageKey, JSON.stringify(nextOrder));
      } catch {
        // ignore
      }
      apiFetch('/api/preferences/home-layout', {
        method: 'PUT',
        body: JSON.stringify({ order: nextOrder }),
      }).catch(() => {
        // ignore transient offline error
      });
    },
    [storageKey]
  );

  const reorderIds = useCallback(
    (fromId: string, toId: string) => {
      if (!fromId || !toId || fromId === toId) return;
      const fromIdx = orderedIds.indexOf(fromId);
      const toIdx = orderedIds.indexOf(toId);
      if (fromIdx < 0 || toIdx < 0) return;
      const next = [...orderedIds];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      persistOrder(next);
    },
    [orderedIds, persistOrder]
  );

  const moveCard = (id: string, direction: 'up' | 'down' | 'top') => {
    const idx = orderedIds.indexOf(id);
    if (idx < 0) return;
    const next = [...orderedIds];
    if (direction === 'top') {
      if (idx === 0) return;
      const [moved] = next.splice(idx, 1);
      next.unshift(moved);
      persistOrder(next);
      return;
    }
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= next.length) return;
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    persistOrder(next);
  };

  const handleResetDefault = () => {
    persistOrder(defaultOrder);
  };

  const handleSaveAsGlobalDefault = async () => {
    if (user.role !== 'ADMINISTRADOR') return;
    setSavingDefaultLayout(true);
    setDefaultLayoutNotice(null);
    try {
      await apiFetch('/api/preferences/home-layout/default', {
        method: 'PUT',
        body: JSON.stringify({ order: orderedIds }),
      });
      setDefaultLayoutNotice('Ordem padrão salva para todos os novos usuários.');
      window.setTimeout(() => setDefaultLayoutNotice(null), 5000);
    } catch (err) {
      setDefaultLayoutNotice(
        err instanceof Error ? err.message : 'Não foi possível salvar a ordem padrão.'
      );
    } finally {
      setSavingDefaultLayout(false);
    }
  };

  // Mobile long-press drag support
  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchStartCard = (id: string) => {
    clearLongPress();
    longPressTimerRef.current = window.setTimeout(() => {
      setTouchDraggingId(id);
      setDraggedId(id);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(25);
        } catch {
          // ignore
        }
      }
    }, 320);
  };

  const handleTouchMoveCard = (e: React.TouchEvent) => {
    if (!touchDraggingId) {
      clearLongPress();
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;
    const el = document.elementFromPoint(touch.clientX, touch.clientY) as HTMLElement | null;
    const cardEl = el?.closest('[data-home-card-id]') as HTMLElement | null;
    const overId = cardEl?.getAttribute('data-home-card-id');
    if (overId && overId !== touchDraggingId) {
      setDragOverId(overId);
    }
  };

  const handleTouchEndCard = () => {
    clearLongPress();
    if (touchDraggingId && dragOverId && touchDraggingId !== dragOverId) {
      reorderIds(touchDraggingId, dragOverId);
    }
    setTouchDraggingId(null);
    setDraggedId(null);
    setDragOverId(null);
  };

  const itemMap = useMemo(() => {
    const map = new Map<string, HubNavItem>();
    for (const item of items) map.set(item.id, item);
    return map;
  }, [items]);

  const todayFormatted = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(new Date());

  const isCustomOrder = useMemo(() => {
    if (orderedIds.length !== defaultOrder.length) return true;
    return orderedIds.some((id, idx) => id !== defaultOrder[idx]);
  }, [orderedIds, defaultOrder]);

  const renderReorderToolbar = (id: string, idx: number, compact = false) => (
    <div
      className="flex items-center gap-1"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <span
        title="Arraste para mover (no celular, segure e arraste)"
        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-grab active:cursor-grabbing"
      >
        <GripVertical className="w-4 h-4" />
      </span>
      <button
        type="button"
        disabled={idx === 0}
        onClick={() => moveCard(id, 'top')}
        title="Ir para o topo"
        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30"
      >
        <ArrowUpToLine className="w-3.5 h-3.5" />
        {!compact && <span className="hidden sm:inline">Topo</span>}
      </button>
      <button
        type="button"
        disabled={idx === 0}
        onClick={() => moveCard(id, 'up')}
        title="Subir"
        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30"
      >
        <ArrowUp className="w-3.5 h-3.5" />
        {!compact && <span className="hidden sm:inline">Subir</span>}
      </button>
      <button
        type="button"
        disabled={idx === orderedIds.length - 1}
        onClick={() => moveCard(id, 'down')}
        title="Descer"
        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30"
      >
        <ArrowDown className="w-3.5 h-3.5" />
        {!compact && <span className="hidden sm:inline">Descer</span>}
      </button>
    </div>
  );

  return (
    <div
      className="min-h-screen flex flex-col text-slate-900 dark:text-slate-100"
      style={{ backgroundColor: 'var(--tec-bg)' }}
    >
      {/* Branded Top Bar — RefrimaXX Navy with Gold Hairline */}
      <header className="w-full bg-[#140F5E] text-white border-b-2 border-[#F5D400] px-4 sm:px-6 py-3 sticky top-0 z-30 shadow-sm">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={brandLogo}
              alt={brandName}
              className="h-9 sm:h-10 w-auto max-w-[170px] object-contain shrink-0"
            />
            <div className="hidden sm:block h-6 w-px bg-white/20 shrink-0" />
            <span className="hidden sm:inline font-display font-bold text-sm tracking-tight text-white truncate">
              {brandName}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden md:inline text-xs text-slate-200 whitespace-nowrap">
              {user.full_name}
            </span>
            {onOpenBrowserNotifications && (
              <button
                type="button"
                onClick={onOpenBrowserNotifications}
                className="relative min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-white/15 bg-white/[0.06] hover:bg-white/15 text-slate-100 transition-colors"
                title={
                  browserNotifActive
                    ? 'Notificações no navegador: ATIVAS (clique para configurar)'
                    : 'Ativar notificações no navegador'
                }
              >
                {browserNotifActive ? (
                  <BellRing className="w-4 h-4 text-emerald-300" />
                ) : (
                  <Bell className="w-4 h-4" />
                )}
                <span
                  className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ${
                    browserNotifActive ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-white/15 bg-white/[0.06] hover:bg-white/15 text-slate-100 transition-colors"
              title="Alternar tema claro / escuro"
            >
              {theme.mode === 'dark' ? <Sun className="w-4 h-4 text-[#F5D400]" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/15 bg-white/[0.06] hover:bg-red-500/20 hover:border-red-300/50 text-xs font-medium text-white transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sair</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Welcome + Layout Controls */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 capitalize">
              {todayFormatted}
            </div>
            <h1 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-white">
              Olá, {user.full_name.split(' ')[0]}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Arraste os cartões (ou segure no celular) para organizar sua tela inicial do seu jeito.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setOrganizeMode((v) => !v)}
              className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                organizeMode
                  ? 'bg-[#140F5E] text-white border-[#140F5E]'
                  : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>{organizeMode ? 'Concluir organização' : 'Organizar cartões'}</span>
            </button>

            <button
              type="button"
              onClick={handleResetDefault}
              disabled={!isCustomOrder}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 disabled:opacity-40 transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Restaurar padrão</span>
            </button>

            {organizeMode && user.role === 'ADMINISTRADOR' && (
              <button
                type="button"
                disabled={savingDefaultLayout}
                onClick={() => void handleSaveAsGlobalDefault()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-emerald-600 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition-colors"
                title="Aplica esta ordem como padrão inicial para usuários que ainda não personalizaram a tela"
              >
                <Globe className="w-4 h-4" />
                <span>{savingDefaultLayout ? 'Salvando...' : 'Salvar padrão p/ equipe'}</span>
              </button>
            )}
          </div>
        </div>

        {defaultLayoutNotice && (
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 px-4 py-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{defaultLayoutNotice}</span>
          </div>
        )}

        {touchDraggingId && (
          <div className="rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-300 dark:border-blue-800 px-4 py-2.5 text-xs font-medium text-blue-800 dark:text-blue-200">
            Arrastando cartão — solte sobre o cartão de destino para reposicionar.
          </div>
        )}

        {/* Unified Movable Grid: Rota do Dia + Separated Module Cards + Mural */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {orderedIds.map((cardId, idx) => {
            const isDragging = draggedId === cardId;
            const isDragOver = dragOverId === cardId && draggedId !== cardId;

            const dragProps = {
              'data-home-card-id': cardId,
              draggable: true,
              onDragStart: () => setDraggedId(cardId),
              onDragOver: (e: React.DragEvent) => {
                e.preventDefault();
                if (draggedId && draggedId !== cardId) setDragOverId(cardId);
              },
              onDragLeave: () => {
                if (dragOverId === cardId) setDragOverId(null);
              },
              onDrop: (e: React.DragEvent) => {
                e.preventDefault();
                if (draggedId && draggedId !== cardId) {
                  reorderIds(draggedId, cardId);
                }
                setDraggedId(null);
                setDragOverId(null);
              },
              onDragEnd: () => {
                setDraggedId(null);
                setDragOverId(null);
              },
              onTouchStart: () => handleTouchStartCard(cardId),
              onTouchMove: handleTouchMoveCard,
              onTouchEnd: handleTouchEndCard,
            };

            if (cardId === ROTA_CARD_ID) {
              return (
                <div
                  key={cardId}
                  {...dragProps}
                  className={`col-span-full space-y-2 transition-all ${
                    isDragging ? 'opacity-60 scale-[0.99]' : ''
                  } ${isDragOver ? 'ring-2 ring-[#140F5E] dark:ring-[#F5D400] rounded-2xl' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Rota do Dia
                    </span>
                    {renderReorderToolbar(cardId, idx, false)}
                  </div>
                  <RotaDoDiaWidget
                    user={user}
                    syncTrigger={syncTrigger}
                    onOpenRotas={items.some((i) => i.id === 'rotas') ? () => onSelectModule('rotas') : undefined}
                  />
                </div>
              );
            }

            if (cardId === MURAL_CARD_ID) {
              return (
                <div
                  key={cardId}
                  {...dragProps}
                  className={`col-span-full space-y-2 transition-all ${
                    isDragging ? 'opacity-60 scale-[0.99]' : ''
                  } ${isDragOver ? 'ring-2 ring-[#140F5E] dark:ring-[#F5D400] rounded-2xl' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Mural &amp; Mensagens
                    </span>
                    {renderReorderToolbar(cardId, idx, false)}
                  </div>
                  <MuralBoard
                    user={user}
                    syncTrigger={syncTrigger}
                    hideRouteSummary
                    onOpenRotas={items.some((i) => i.id === 'rotas') ? () => onSelectModule('rotas') : undefined}
                  />
                </div>
              );
            }

            const item = itemMap.get(cardId);
            if (!item) return null;
            const Icon = item.icon;

            return (
              <div
                key={cardId}
                {...dragProps}
                onClick={() => {
                  if (!organizeMode && !touchDraggingId) onSelectModule(item.id);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (!organizeMode) onSelectModule(item.id);
                  }
                }}
                className={`group text-left bg-white dark:bg-slate-900 rounded-2xl border p-4 sm:p-5 transition-all duration-150 flex flex-col justify-between min-h-[146px] select-none ${
                  isDragging ? 'opacity-50 scale-[0.98]' : ''
                } ${
                  isDragOver
                    ? 'border-[#140F5E] dark:border-[#F5D400] ring-2 ring-[#140F5E]/30 bg-blue-50/40 dark:bg-blue-950/20'
                    : 'border-slate-200 dark:border-slate-800 hover:border-[#140F5E] dark:hover:border-[#F5D400] hover:shadow-md'
                } ${organizeMode ? 'cursor-grab' : 'cursor-pointer'}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div
                    className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105 ${item.accentClass}`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>

                  {organizeMode ? (
                    renderReorderToolbar(cardId, idx, true)
                  ) : (
                    <div className="flex items-center gap-1">
                      <span
                        title="Arraste para reordenar"
                        className="p-1 text-slate-300 dark:text-slate-600 group-hover:text-slate-500 transition-colors cursor-grab"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <GripVertical className="w-4 h-4" />
                      </span>
                      <ArrowRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:text-[#140F5E] dark:group-hover:text-[#F5D400] group-hover:translate-x-0.5 transition-all shrink-0" />
                    </div>
                  )}
                </div>

                <div className="mt-4 space-y-1">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    {item.group}
                  </div>
                  <div className="font-display font-bold text-base text-slate-900 dark:text-white leading-snug">
                    {item.label}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {item.shortDesc}
                  </div>
                </div>

                {organizeMode && (
                  <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400">Posição #{idx + 1}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectModule(item.id);
                      }}
                      className="text-xs font-semibold text-[#140F5E] dark:text-[#F5D400] hover:underline"
                    >
                      Abrir módulo
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </main>
    </div>
  );
};
