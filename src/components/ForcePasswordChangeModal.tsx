import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, LogOut, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthUser } from '../types';

interface ForcePasswordChangeModalProps {
  user: AuthUser;
  onSuccess: () => void;
  onLogout: () => void;
}

export const ForcePasswordChangeModal: React.FC<ForcePasswordChangeModalProps> = ({
  user,
  onSuccess,
  onLogout,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!currentPassword) {
      setError('Informe a senha atual para confirmar a alteração.');
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      setError('A nova senha deve ter entre 6 e 128 caracteres.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('A nova senha precisa ser diferente da senha atual.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('A confirmação de senha não confere.');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível atualizar a senha.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="force-pw-title"
        className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100"
      >
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="px-5 py-4 text-white flex items-center gap-3"
        >
          <div className="p-2 rounded-xl bg-white/15 shrink-0">
            <ShieldAlert className="w-5 h-5 text-amber-300" />
          </div>
          <div className="min-w-0">
            <h2 id="force-pw-title" className="text-base font-display font-bold">
              Troca Obrigatória de Senha
            </h2>
            <p className="text-xs text-white/80 truncate">
              Conta: {user.full_name} ({user.username})
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 leading-relaxed">
            Por segurança, esta conta ainda utiliza uma senha inicial padrão ou redefinida. Cadastre uma senha pessoal (mínimo de 6 caracteres) para continuar.
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 font-medium"
            >
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="force-current-pw" className="block font-semibold text-slate-700 dark:text-slate-300">
              Senha atual
            </label>
            <input
              id="force-current-pw"
              type={showPasswords ? 'text' : 'password'}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              autoFocus
              required
              className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              placeholder="Digite sua senha atual"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="force-new-pw" className="block font-semibold text-slate-700 dark:text-slate-300">
              Nova senha pessoal
            </label>
            <input
              id="force-new-pw"
              type={showPasswords ? 'text' : 'password'}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              required
              className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              placeholder="Mínimo de 6 caracteres"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="force-confirm-pw" className="block font-semibold text-slate-700 dark:text-slate-300">
              Confirmar nova senha
            </label>
            <input
              id="force-confirm-pw"
              type={showPasswords ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              required
              className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              placeholder="Repita a nova senha"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowPasswords((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
          >
            {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {showPasswords ? 'Ocultar senhas' : 'Mostrar senhas'}
          </button>

          <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              disabled={submitting}
              onClick={onLogout}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
            >
              <LogOut className="w-4 h-4" />
              Sair da conta
            </button>
            <button
              type="submit"
              disabled={submitting}
              style={{ backgroundColor: 'var(--tec-primary)' }}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-white font-bold hover:opacity-95 disabled:opacity-60"
            >
              <KeyRound className="w-4 h-4" />
              {submitting ? 'Salvando...' : 'Salvar Nova Senha'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
