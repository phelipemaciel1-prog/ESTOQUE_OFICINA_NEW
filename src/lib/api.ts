import { useEffect, useRef, useState } from 'react';
import type { SyncMessage } from '../types';

const LEGACY_TOKEN_STORAGE_KEY = 'tec_auth_token';
let inMemoryAuthToken: string | null = null;

function clearLegacyStoredToken(): void {
  try {
    sessionStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  try {
    localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

clearLegacyStoredToken();

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token ? String(token).trim() || null : null;
  clearLegacyStoredToken();
}

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;

  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export async function apiFetch<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getAuthToken();
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      credentials: 'same-origin',
      headers,
    });
  } catch {
    throw new ApiError(
      'Sem conexão com o servidor no momento. Verifique a rede e tente novamente.',
      0,
      { networkError: true }
    );
  }

  if (!res.ok) {
    let errMsg = `Erro HTTP ${res.status}`;
    let parsedData: Record<string, unknown> = {};
    try {
      const text = await res.text();
      if (text) {
        try {
          const data = JSON.parse(text);
          if (data && typeof data === 'object') {
            parsedData = data as Record<string, unknown>;
            if (typeof (parsedData.error || parsedData.detail) === 'string') {
              errMsg = String(parsedData.error || parsedData.detail);
            }
          }
        } catch {
          if (res.status >= 500) {
            errMsg = 'O servidor retornou uma resposta inesperada. Tente novamente.';
          }
        }
      }
    } catch {
      // ignore body read failure
    }
    throw new ApiError(errMsg, res.status, parsedData);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const rawText = await res.text();
    if (!rawText.trim()) {
      return {} as T;
    }
    try {
      return JSON.parse(rawText) as T;
    } catch {
      throw new ApiError('Resposta inválida do servidor (JSON malformado).', 502, {
        invalidJson: true,
      });
    }
  }
  if (contentType.includes('text/html') && url.startsWith('/api/')) {
    throw new ApiError('O servidor retornou HTML inesperado em uma rota de dados.', 502, {
      unexpectedHtml: true,
    });
  }
  return (await res.blob()) as unknown as T;
}

/**
 * Clean URL without sensitive tokens in query strings.
 * Same-origin file previews/downloads are authenticated automatically via the HttpOnly tec_session cookie.
 */
export function buildAuthenticatedFileUrl(url: string): string {
  return url;
}

export async function downloadAuthenticatedFile(url: string, fallbackName = 'arquivo'): Promise<void> {
  const token = getAuthToken();
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { credentials: 'same-origin', headers });
  if (!res.ok) {
    throw new ApiError(`Falha ao baixar arquivo (HTTP ${res.status}).`, res.status);
  }
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') || '';
  const match = /filename\*?=(?:UTF-8''|")?([^";\n]+)/i.exec(cd);
  const fileName = match ? decodeURIComponent(match[1].replace(/"/g, '').trim()) : fallbackName;
  const objUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
  }
}

export function useLiveSync(enabled: boolean, onSync: (msg: SyncMessage) => void) {
  const [connected, setConnected] = useState(false);
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      // Never pass auth tokens in the WebSocket URL query string
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);

      ws.onopen = () => {
        const token = getAuthToken();
        if (token && ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'auth', token }));
          } catch {
            // cookie auth already covers same-origin upgrades
          }
        }
        setConnected(true);
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data) as SyncMessage;
          if (msg.type === 'sync') {
            onSyncRef.current(msg);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!disposed) {
          reconnectTimer = window.setTimeout(connect, 3000);
        }
      };

      ws.onerror = () => {
        setConnected(false);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [enabled]);

  return { connected };
}
