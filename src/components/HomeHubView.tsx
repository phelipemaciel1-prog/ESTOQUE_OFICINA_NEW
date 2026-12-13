import React from 'react';
import {
  ArrowRight,
  LogOut,
  Moon,
  Sun,
} from 'lucide-react';
import { MuralBoard } from './MuralBoard';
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
}

export const HomeHubView: React.FC<HomeHubViewProps> = ({
  user,
  company,
  theme,
  items,
  syncTrigger,
  onSelectModule,
  onToggleTheme,
  onLogout,
}) => {
  const primaryItems = items.filter((i) => i.group === 'Operação');
  const secondaryItems = items.filter((i) => i.group !== 'Operação');
  const brandName = company.name?.trim() || 'REFRIMAXX GERENCIADOR';
  const brandLogo = company.logoDataUrl?.trim() || '/assets/refrimaxx-logo.png';

  const todayFormatted = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(new Date());

  return (
    <div
      className="min-h-screen flex flex-col text-slate-900 dark:text-slate-100"
      style={{ backgroundColor: 'var(--tec-bg)' }}
    >
      {/* Branded Top Bar — RefrimaXX Navy with Gold Hairline (no sidebar on start screen) */}
      <header className="w-full bg-[#140F5E] text-white border-b-2 border-[#F5D400] px-6 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-6">
          <div className="flex items-center gap-3.5 min-w-0">
            <img
              src={brandLogo}
              alt={brandName}
              className="h-9 sm:h-10 w-auto max-w-[175px] object-contain shrink-0"
            />
            <div className="hidden sm:block h-6 w-px bg-white/20 shrink-0" />
            <span className="hidden sm:inline font-display font-bold text-sm tracking-tight text-white truncate">
              {brandName}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden md:inline text-xs text-slate-200 whitespace-nowrap">
              {user.full_name}
            </span>
            <button
              type="button"
              onClick={onToggleTheme}
              className="p-2 rounded-lg border border-white/15 bg-white/[0.06] hover:bg-white/15 text-slate-100 transition-colors"
              title="Alternar tema claro / escuro"
            >
              {theme.mode === 'dark' ? <Sun className="w-4 h-4 text-[#F5D400]" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/15 bg-white/[0.06] hover:bg-red-500/20 hover:border-red-300/50 text-xs font-medium text-white transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sair</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Hub: Module Cards + Team Mural */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-5 sm:px-6 py-8 sm:py-10 space-y-8">
        <div className="space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400 capitalize">
            {todayFormatted}
          </div>
          <h1 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-white">
            Olá, {user.full_name.split(' ')[0]}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Escolha o painel desejado ou acompanhe o mural.
          </p>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Column — Module Cards */}
          <div className="xl:col-span-7 space-y-7">
            {primaryItems.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Operação Principal
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {primaryItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectModule(item.id)}
                        className="group text-left bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 hover:border-[#140F5E] dark:hover:border-[#F5D400] p-5 transition-all duration-150 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#140F5E] dark:focus-visible:ring-[#F5D400] flex flex-col justify-between min-h-[144px]"
                      >
                        <div className="flex items-start justify-between gap-4">
                          <div
                            className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105 ${item.accentClass}`}
                          >
                            <Icon className="w-5 h-5" />
                          </div>
                          <ArrowRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:text-[#140F5E] dark:group-hover:text-[#F5D400] group-hover:translate-x-0.5 transition-all shrink-0 mt-1" />
                        </div>
                        <div className="mt-4">
                          <div className="font-display font-bold text-base text-slate-900 dark:text-white">
                            {item.label}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {item.shortDesc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {secondaryItems.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Movimentação, Relatórios & Sistema
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {secondaryItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectModule(item.id)}
                        className="group text-left bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#140F5E] dark:hover:border-[#F5D400] p-3.5 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#140F5E] dark:focus-visible:ring-[#F5D400] flex items-center gap-3"
                      >
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${item.accentClass}`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-display font-semibold text-sm text-slate-900 dark:text-white truncate">
                            {item.label}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {item.shortDesc}
                          </div>
                        </div>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 group-hover:text-[#140F5E] dark:group-hover:text-[#F5D400] transition-colors shrink-0" />
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>

          {/* Right Column — Daily Route Summary & Team/Direct Mural */}
          <div className="xl:col-span-5">
            <MuralBoard
              user={user}
              syncTrigger={syncTrigger}
              onOpenRotas={items.some((i) => i.id === 'rotas') ? () => onSelectModule('rotas') : undefined}
            />
          </div>
        </div>
      </main>
    </div>
  );
};
