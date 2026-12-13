export interface CameraHttpsSuggestion {
  httpsUrl: string | null;
  tunnelUrl: string | null;
  httpsActive: boolean;
}

/**
 * Returns true only when the browser allows live `getUserMedia` video streams.
 * On LAN HTTP (`http://192.168.x.x:3000`), mobile browsers set `isSecureContext === false`
 * and hide `navigator.mediaDevices` — in that case, our native photo capture fallback works
 * immediately with ZERO Chrome Flags!
 */
export function isLiveCameraSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return Boolean(
    window.isSecureContext &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
  );
}

/**
 * Fetches server HTTPS / Tunnel URL so mobile users on plain HTTP can either:
 * 1) Use the instant Native Phone Camera (works on HTTP without any Chrome Flags), OR
 * 2) Tap once to switch to HTTPS for continuous live video scanning.
 */
export async function fetchCameraHttpsSuggestion(): Promise<CameraHttpsSuggestion> {
  const fallback: CameraHttpsSuggestion = {
    httpsUrl: null,
    tunnelUrl: null,
    httpsActive: false,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const resp = await fetch('/api/system/camera-access-info');
    if (!resp.ok) return fallback;
    const data = (await resp.json()) as {
      httpsActive?: boolean;
      httpsPort?: number;
      tunnelUrl?: string | null;
    };
    const host = window.location.hostname;
    const httpsPort = Number(data.httpsPort) || 3443;
    const httpsUrl =
      data.httpsActive && host && host !== 'localhost' && host !== '127.0.0.1'
        ? `https://${host}:${httpsPort}${window.location.pathname}${window.location.search}`
        : data.httpsActive && host
        ? `https://${host}:${httpsPort}${window.location.pathname}${window.location.search}`
        : null;
    return {
      httpsUrl,
      tunnelUrl: data.tunnelUrl || null,
      httpsActive: Boolean(data.httpsActive),
    };
  } catch {
    return fallback;
  }
}
