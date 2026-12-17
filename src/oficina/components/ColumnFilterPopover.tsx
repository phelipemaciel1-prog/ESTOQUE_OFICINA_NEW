import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Filter, Search, X, Check } from 'lucide-react';
import { sortOptionsPtBr } from '../types';

export const EMPTY_COLUMN_FILTER_TOKEN = '__EMPTY__';

export type ColumnItemFilterMap = Record<string, string[]>;

export function getUniqueColumnFilterItems<T>(
  rows: readonly T[],
  getValue: (row: T) => string,
  activeFilters: ColumnItemFilterMap,
  currentColumnKey: string,
  allGetters: Record<string, (row: T) => string>
): { values: string[]; hasEmpty: boolean } {
  // Filter rows by all OTHER active column filters so available options reflect current context cleanly
  const matchingRows = rows.filter((row) => {
    for (const [key, selected] of Object.entries(activeFilters)) {
      if (key === currentColumnKey || !selected || selected.length === 0) continue;
      const getter = allGetters[key];
      if (!getter) continue;
      const raw = String(getter(row) || '').trim();
      const token = raw || EMPTY_COLUMN_FILTER_TOKEN;
      if (!selected.includes(token)) return false;
    }
    return true;
  });

  const rawValues: string[] = [];
  let hasEmpty = false;
  for (const row of matchingRows) {
    const val = String(getValue(row) || '').trim();
    if (!val) {
      hasEmpty = true;
    } else {
      rawValues.push(val);
    }
  }
  return {
    values: sortOptionsPtBr(rawValues),
    hasEmpty,
  };
}

export function applyColumnItemFilters<T>(
  rows: readonly T[],
  activeFilters: ColumnItemFilterMap,
  allGetters: Record<string, (row: T) => string>
): T[] {
  const activeEntries = Object.entries(activeFilters).filter(
    ([, selected]) => Array.isArray(selected) && selected.length > 0
  );
  if (activeEntries.length === 0) return [...rows];

  return rows.filter((row) => {
    for (const [key, selected] of activeEntries) {
      const getter = allGetters[key];
      if (!getter) continue;
      const raw = String(getter(row) || '').trim();
      const token = raw || EMPTY_COLUMN_FILTER_TOKEN;
      if (!selected.includes(token)) return false;
    }
    return true;
  });
}

interface ColumnFilterPopoverProps {
  label: string;
  items: string[];
  hasEmpty: boolean;
  selected: string[];
  onChange: (nextSelected: string[]) => void;
  buttonClassName?: string;
}

export const ColumnFilterPopover: React.FC<ColumnFilterPopoverProps> = ({
  label,
  items,
  hasEmpty,
  selected,
  onChange,
  buttonClassName = '',
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const isActive = selected.length > 0;

  useEffect(() => {
    if (!open) {
      setSearch('');
      return;
    }
    const updatePosition = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const panelWidth = 272;
      const panelHeight = 340;
      const viewportW = window.innerWidth;
      const viewportH = window.innerHeight;
      let left = rect.left;
      if (left + panelWidth > viewportW - 12) {
        left = Math.max(12, viewportW - panelWidth - 12);
      }
      let top = rect.bottom + 6;
      if (top + panelHeight > viewportH - 12) {
        top = Math.max(12, rect.top - panelHeight - 6);
      }
      setPos({ top, left });
    };

    updatePosition();

    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        triggerRef.current?.contains(target) ||
        panelRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleEsc);
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleEsc);
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [open]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('pt-BR');
    if (!q) return items;
    return items.filter((it) => it.toLocaleLowerCase('pt-BR').includes(q));
  }, [items, search]);

  const showEmptyOption =
    hasEmpty &&
    (!search.trim() || '(vazio)'.includes(search.trim().toLocaleLowerCase('pt-BR')));

  const toggleToken = (token: string) => {
    if (selected.includes(token)) {
      onChange(selected.filter((x) => x !== token));
    } else {
      onChange([...selected, token]);
    }
  };

  const selectAllVisible = () => {
    const allTokens = [
      ...(showEmptyOption ? [EMPTY_COLUMN_FILTER_TOKEN] : []),
      ...filteredItems,
    ];
    const merged = Array.from(new Set([...selected, ...allTokens]));
    onChange(merged);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        title={
          isActive
            ? `Filtro ativo em "${label}" (${selected.length} ${selected.length === 1 ? 'item' : 'itens'})`
            : `Filtrar itens da coluna "${label}"`
        }
        className={`inline-flex items-center justify-center rounded p-1 transition-colors shrink-0 ${
          isActive
            ? 'bg-blue-600 text-white hover:bg-blue-700 shadow-xs'
            : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/70'
        } ${buttonClassName}`}
      >
        <Filter className="w-3 h-3" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            onClick={(e) => e.stopPropagation()}
            style={{ top: pos.top, left: pos.left, width: 272 }}
            className="no-print fixed z-[95] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl text-slate-800 dark:text-slate-100 flex flex-col overflow-hidden"
          >
            <div className="px-3 py-2 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wide truncate text-slate-700 dark:text-slate-200">
                Filtrar: {label}
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500"
                aria-label="Fechar filtro da coluna"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-2 border-b border-slate-200 dark:border-slate-700">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  autoFocus
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar item..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div className="flex items-center justify-between mt-1.5 px-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={selectAllVisible}
                  className="font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Marcar visíveis
                </button>
                <button
                  type="button"
                  onClick={() => onChange([])}
                  disabled={!isActive}
                  className="font-semibold text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-40 disabled:no-underline"
                >
                  Limpar ({selected.length})
                </button>
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto p-1.5 space-y-0.5 text-xs">
              {showEmptyOption && (
                <button
                  type="button"
                  onClick={() => toggleToken(EMPTY_COLUMN_FILTER_TOKEN)}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-colors ${
                    selected.includes(EMPTY_COLUMN_FILTER_TOKEN)
                      ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-200 font-semibold'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 italic'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                      selected.includes(EMPTY_COLUMN_FILTER_TOKEN)
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    {selected.includes(EMPTY_COLUMN_FILTER_TOKEN) && (
                      <Check className="w-3 h-3" />
                    )}
                  </span>
                  <span className="truncate">(Vazio)</span>
                </button>
              )}

              {filteredItems.map((val) => {
                const checked = selected.includes(val);
                return (
                  <button
                    key={val}
                    type="button"
                    onClick={() => toggleToken(val)}
                    className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-colors ${
                      checked
                        ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-200 font-semibold'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <span
                      className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                        checked
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </span>
                    <span className="truncate" title={val}>
                      {val}
                    </span>
                  </button>
                );
              })}

              {!showEmptyOption && filteredItems.length === 0 && (
                <div className="px-2 py-4 text-center text-[11px] text-slate-400">
                  Nenhum item encontrado.
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
