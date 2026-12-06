/** Tiny typed fetch client. Token lives in localStorage so a refresh keeps the session. */
const TOKEN_KEY = 'fixnexus.token';

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}
export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode */
  }
}

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let resp: Response;
  try {
    resp = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
  } catch {
    throw new ApiError('Network problem. Check your connection and try again.', 0);
  }
  let data: Record<string, unknown> = {};
  try {
    data = (await resp.json()) as Record<string, unknown>;
  } catch {
    /* empty */
  }
  if (!resp.ok || data.ok === false) {
    if (resp.status === 401 && path !== '/auth/login') window.dispatchEvent(new CustomEvent('fx:unauthorized'));
    throw new ApiError(String(data.error || `Request failed (${resp.status})`), resp.status);
  }
  return data as T;
}

export const api = {
  get: <T = Record<string, unknown>>(p: string, signal?: AbortSignal) => request<T>('GET', p, undefined, signal),
  post: <T = Record<string, unknown>>(p: string, body: unknown = {}) => request<T>('POST', p, body),
  patch: <T = Record<string, unknown>>(p: string, body: unknown = {}) => request<T>('PATCH', p, body),
  del: <T = Record<string, unknown>>(p: string) => request<T>('DELETE', p),
};

/** Reads a File/Blob into a data URL (images, audio). */
export function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the file.'));
    r.readAsDataURL(file);
  });
}

/** Downscale an image data URL so uploads stay small (Gemini only needs ~1280px). */
export async function shrinkImage(dataUrl: string, maxSide = 1280, quality = 0.85): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}

/** Reads an invoice image/PDF, downscales images for Gemini Vision, and runs `/me/devices/scan-invoice`. */
export async function scanInvoiceFile(file: File): Promise<{ ok: boolean; error?: string; result?: Record<string, unknown> }> {
  const raw = await fileToDataUrl(file);
  const dataUrl = file.type.startsWith('image/') ? await shrinkImage(raw, 1400) : raw;
  return api.post('/me/devices/scan-invoice', { dataUrl });
}
