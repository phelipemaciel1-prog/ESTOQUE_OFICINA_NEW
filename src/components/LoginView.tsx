import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, Truck, User, Wrench, LayoutDashboard } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { AuthUser, CompanySettings } from '../types';

interface LoginViewProps {
  company: CompanySettings;
  onSuccess: (user: AuthUser) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({ company, onSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const brandName = company.name?.trim() || 'REFRIMAXX GERENCIADOR';
  const brandLogo = company.logoDataUrl?.trim() || '/assets/refrimaxx-logo.png';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('Informe usuário e senha para entrar.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Usuário ou senha inválidos.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Left Brand Panel — RefrimaXX Navy + Gold Identity */}
      <div className="relative lg:col-span-6 xl:col-span-7 bg-[#140F5E] text-white flex flex-col justify-between p-8 sm:p-12 lg:p-16 overflow-hidden">
        {/* Subtle architectural grid lines & gold hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -right-24 w-96 h-96 rounded-full bg-[#F5D400]/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 right-0 h-1.5 bg-[#F5D400]"
        />

        {/* Brand Header */}
        <div className="relative z-10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-2.5 w-2.5 rounded-sm bg-[#F5D400]" />
            <span className="font-display text-xs font-semibold uppercase tracking-[0.18em] text-[#F5D400]">
              Sistema Operacional Interno
            </span>
          </div>
        </div>

        {/* Center Logo & Value Anchor */}
        <div className="relative z-10 my-10 lg:my-0 space-y-8 max-w-xl">
          <div className="inline-flex items-center rounded-2xl bg-white/[0.06] border border-white/15 px-5 py-4 backdrop-blur-xs">
            <img
              src={brandLogo}
              alt={brandName}
              className="h-14 sm:h-16 w-auto max-w-[290px] object-contain"
            />
          </div>

          <div className="space-y-3">
            <h1 className="font-display font-extrabold text-3xl sm:text-4xl tracking-tight leading-tight text-white">
              {brandName}
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-md">
              Gestão centralizada de equipamentos, ordens de serviço da oficina, rotas logísticas e comunicação da equipe.
            </p>
          </div>

          {/* Clean Operational Pillars */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            <div className="rounded-xl bg-white/[0.05] border border-white/10 p-4">
              <LayoutDashboard className="w-5 h-5 text-[#F5D400] mb-2.5" />
              <div className="font-display font-semibold text-sm text-white">Estoque</div>
              <div className="text-xs text-slate-300 mt-0.5">Equipamentos, inventário e fiscal</div>
            </div>
            <div className="rounded-xl bg-white/[0.05] border border-white/10 p-4">
              <Wrench className="w-5 h-5 text-[#F5D400] mb-2.5" />
              <div className="font-display font-semibold text-sm text-white">Oficina</div>
              <div className="text-xs text-slate-300 mt-0.5">Controle de OS, fotos e peças</div>
            </div>
            <div className="rounded-xl bg-white/[0.05] border border-white/10 p-4">
              <Truck className="w-5 h-5 text-[#F5D400] mb-2.5" />
              <div className="font-display font-semibold text-sm text-white">Rotas</div>
              <div className="text-xs text-slate-300 mt-0.5">Rota do dia, PDVs e print Ambev</div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="relative z-10 flex items-center justify-between text-xs text-slate-400 pt-6 border-t border-white/10">
          <span>{brandName}</span>
          <span className="inline-flex items-center gap-1.5 text-slate-300">
            <ShieldCheck className="w-3.5 h-3.5 text-[#F5D400]" />
            Acesso autenticado
          </span>
        </div>
      </div>

      {/* Right Authentication Form Panel */}
      <div className="lg:col-span-6 xl:col-span-5 flex items-center justify-center p-6 sm:p-10 lg:p-14">
        <div className="w-full max-w-md space-y-7">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#140F5E] dark:text-[#F5D400]">
              <Lock className="w-3.5 h-3.5" />
              <span>Acesso ao Painel</span>
            </div>
            <h2 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-white">
              Entrar no sistema
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Digite seu usuário e senha cadastrados para continuar.
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 sm:p-7 space-y-5 shadow-xs"
          >
            {error && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-xs font-medium"
              >
                {error}
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="login-username"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Usuário
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="login-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#140F5E]/30 dark:focus:ring-[#F5D400]/40 focus:border-[#140F5E] dark:focus:border-[#F5D400] transition-colors"
                  placeholder="Digite seu usuário"
                  autoComplete="username"
                  autoFocus
                  required
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Senha
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-10 pr-11 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#140F5E]/30 dark:focus:ring-[#F5D400]/40 focus:border-[#140F5E] dark:focus:border-[#F5D400] transition-colors"
                  placeholder="Digite sua senha"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 rounded-xl text-sm font-display font-bold text-white bg-[#140F5E] hover:bg-[#1C1678] dark:bg-[#F5D400] dark:hover:bg-[#E5C500] dark:text-[#140F5E] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {loading ? 'Validando acesso...' : 'Entrar'}
            </button>
          </form>

          <p className="text-center text-xs text-slate-500 dark:text-slate-400">
            Solicite suas credenciais ao administrador caso não possua acesso.
          </p>
        </div>
      </div>
    </div>
  );
};
