import React from 'react';
import { AlertTriangle, Home, RefreshCw } from 'lucide-react';

interface ModuleErrorBoundaryProps {
  moduleName?: string;
  onGoHome?: () => void;
  children: React.ReactNode;
}

interface ModuleErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ModuleErrorBoundary extends React.Component<
  ModuleErrorBoundaryProps,
  ModuleErrorBoundaryState
> {
  constructor(props: ModuleErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): ModuleErrorBoundaryState {
    const msg =
      error instanceof Error && error.message
        ? error.message
        : 'Ocorreu uma falha inesperada ao exibir esta tela.';
    return { hasError: true, errorMessage: msg };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error(`[TEC ErrorBoundary:${this.props.moduleName || 'Tela'}]`, error, info?.componentStack);
  }

  handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[340px] w-full items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm dark:border-rose-900/50 dark:bg-slate-900">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-rose-100 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Não foi possível carregar {this.props.moduleName ? `a tela ${this.props.moduleName}` : 'esta tela'}
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
              Seus dados continuam salvos com segurança. Você pode tentar carregar novamente agora.
            </p>
            {this.state.errorMessage && (
              <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                {this.state.errorMessage}
              </p>
            )}
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <RefreshCw className="h-4 w-4" />
                Tentar de novo
              </button>
              {this.props.onGoHome && (
                <button
                  type="button"
                  onClick={() => {
                    this.handleRetry();
                    this.props.onGoHome?.();
                  }}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Home className="h-4 w-4" />
                  Voltar ao Início
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
