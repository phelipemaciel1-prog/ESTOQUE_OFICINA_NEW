import React, { useState } from 'react';
import { Eye, EyeOff, Lock, User } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { AuthUser, CompanySettings } from '../types';

interface LoginViewProps {
  company: CompanySettings;
  onSuccess: (user: AuthUser) => void;
}

const DEFAULT_LOGIN_BG = '#140F5E';

function isLightHexColor(hex: string): boolean {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return false;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.65;
}

export const LoginView: React.FC<LoginViewProps> = ({ company, onSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [logoFailed, setLogoFailed] = useState(false);

  const brandName = company.name?.trim() || 'REFRIMAXX GERENCIADOR';
  const brandLogo = company.logoDataUrl?.trim() || '/assets/refrimaxx-logo.png';
  const loginBgColor = company.loginBgColor?.trim() || DEFAULT_LOGIN_BG;
  const lightBg = isLightHexColor(loginBgColor);
  const buttonBg = lightBg ? DEFAULT_LOGIN_BG : loginBgColor;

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
    <div
      className="relative min-h-screen w-full flex flex-col items-center justify-center p-6 sm:p-10 transition-colors duration-200"
      style={{ backgroundColor: loginBgColor }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage: lightBg
            ? 'radial-gradient(circle at 50% 0%, rgba(15,23,42,0.04), transparent 65%)'
            : 'radial-gradient(circle at 50% 0%, rgba(255,255,255,0.10), transparent 60%)',
        }}
      />

      <div className="relative z-10 w-full max-w-[390px] flex flex-col items-center gap-8">
        {/* Clean Brand Logo Only */}
        <div className="flex items-center justify-center w-full px-2">
          {brandLogo && !logoFailed ? (
            <img
              src={brandLogo}
              alt={brandName}
              referrerPolicy="no-referrer"
              onError={() => setLogoFailed(true)}
              className="max-h-24 sm:max-h-28 w-auto max-w-[320px] object-contain select-none"
            />
          ) : (
            <h1
              className={`font-display font-extrabold text-2xl sm:text-3xl tracking-tight text-center ${
                lightBg ? 'text-slate-900' : 'text-white'
              }`}
            >
              {brandName}
            </h1>
          )}
        </div>

        {/* Clean Minimal Login Form */}
        <form
          onSubmit={handleSubmit}
          className="w-full bg-white rounded-2xl border border-black/5 p-7 sm:p-8 space-y-5 shadow-2xl"
        >
          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium"
            >
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="login-username"
              className="block text-xs font-semibold text-slate-700"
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
                className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500 transition-colors"
                placeholder="Usuário"
                autoComplete="username"
                autoFocus
                required
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="login-password"
              className="block text-xs font-semibold text-slate-700"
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
                className="w-full pl-10 pr-11 py-2.5 text-sm rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500 transition-colors"
                placeholder="Senha"
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            style={{ backgroundColor: buttonBg }}
            className="w-full py-3 px-4 rounded-xl text-sm font-display font-bold text-white hover:opacity-95 disabled:opacity-60 transition-opacity cursor-pointer"
          >
            {loading ? 'Entrando...' : 'Entrar'}
          </button>
        </form>
      </div>
    </div>
  );
};
