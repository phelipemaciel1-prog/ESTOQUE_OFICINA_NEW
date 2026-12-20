import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import {
  QUICK_OFFICE_NOTES,
  QUICK_TECH_NOTES,
  type ServiceOrder,
  getUnreadNotesCountForSide,
} from '../types';
import { addOrderNoteOnServer, markOrderNotesReadOnServer } from '../utils/networkSync';

interface OrderNotesBoxProps {
  order: ServiceOrder;
  viewerSide: 'OFFICE' | 'TECH';
  canSend?: boolean;
  compact?: boolean;
  onOrderUpdated?: (updatedOrder: ServiceOrder, updatedAt?: number) => void;
}

export const OrderNotesBox: React.FC<OrderNotesBoxProps> = ({
  order,
  viewerSide,
  canSend = true,
  compact = false,
  onOrderUpdated,
}) => {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const lastMarkedKeyRef = useRef<string>('');
  const notes = Array.isArray(order.recados) ? order.recados : [];
  const unreadCount = getUnreadNotesCountForSide(order, viewerSide);
  const quickPhrases = viewerSide === 'TECH' ? QUICK_TECH_NOTES : QUICK_OFFICE_NOTES;

  useEffect(() => {
    if (!canSend) return;
    if (!order.id || order.id.startsWith('stock-virtual-')) return;
    if (unreadCount <= 0) return;
    const markKey = `${order.id}:${notes.length}:${viewerSide}`;
    if (lastMarkedKeyRef.current === markKey) return;
    lastMarkedKeyRef.current = markKey;
    void markOrderNotesReadOnServer(order.id).then((res) => {
      if (res.ok && res.order && onOrderUpdated) {
        onOrderUpdated(res.order, res.updatedAt);
      }
    });
  }, [canSend, order.id, unreadCount, notes.length, viewerSide, onOrderUpdated]);

  const handleSend = async (rawText?: string) => {
    const clean = String(rawText ?? draft).trim();
    if (!clean || sending || !canSend) return;
    if (!order.id || order.id.startsWith('stock-virtual-')) {
      setErrMsg('Salve a OS primeiro para enviar recados.');
      return;
    }
    setSending(true);
    setErrMsg('');
    try {
      const res = await addOrderNoteOnServer(order.id, clean);
      if (!res.ok || !res.order) {
        setErrMsg(res.error || 'Não foi possível enviar o recado.');
        return;
      }
      setDraft('');
      onOrderUpdated?.(res.order, res.updatedAt);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
          <MessageSquare className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          <span>Recados da OS</span>
          <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 tabular-nums">
            ({notes.length})
          </span>
        </div>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Escritório ↔ Técnico
        </span>
      </div>

      {notes.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400 py-1">
          Nenhum recado registrado nesta OS ainda. Use os atalhos abaixo ou digite uma mensagem rápida.
        </p>
      ) : (
        <div className={`space-y-1.5 overflow-y-auto pr-0.5 ${compact ? 'max-h-36' : 'max-h-48'}`}>
          {notes.map((n) => {
            const isMine = n.side === viewerSide;
            return (
              <div
                key={n.id}
                className={`rounded-lg px-2.5 py-2 text-xs border ${
                  isMine
                    ? 'bg-blue-50/80 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800/80 text-slate-900 dark:text-slate-100'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                    {n.authorName} · {n.side === 'TECH' ? 'Técnico' : 'Escritório'}
                  </span>
                  <span className="font-mono tabular-nums shrink-0">{n.at}</span>
                </div>
                <p className="mt-0.5 whitespace-pre-wrap leading-relaxed">{n.text}</p>
              </div>
            );
          })}
        </div>
      )}

      {canSend && (
        <div className="space-y-2 pt-1 border-t border-slate-200/80 dark:border-slate-700/80">
          <div className="flex flex-wrap gap-1.5">
            {quickPhrases.map((phrase) => (
              <button
                key={phrase}
                type="button"
                disabled={sending}
                onClick={() => void handleSend(phrase)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-blue-50 dark:hover:bg-blue-950/40 hover:border-blue-300 dark:hover:border-blue-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors disabled:opacity-50"
              >
                {phrase}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={draft}
              disabled={sending}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="Escrever recado rápido nesta OS..."
              className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <button
              type="button"
              disabled={sending || !draft.trim()}
              onClick={() => void handleSend()}
              className="inline-flex items-center justify-center gap-1 min-h-[36px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors disabled:opacity-50 shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Enviar</span>
            </button>
          </div>
          {errMsg && <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{errMsg}</p>}
        </div>
      )}
    </div>
  );
};
