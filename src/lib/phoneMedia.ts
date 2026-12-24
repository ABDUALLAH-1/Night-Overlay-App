/**
 * Photos and voice notes of one handset (/api/phone/:citizenId/media), in the
 * phone app's words. The app uploads to a URL it is given; `catchUploads` takes
 * those requests inside its frame and sends the file to the server our way.
 */

/** Stands for "hand this upload to the host" in the address the app is given. */
export const UPLOAD_PREFIX = 'https://nightos-upload.invalid/';
const PHOTO_WIDTH = 1280;
const PHOTO_BYTES = 150_000;

export interface Media {
  mediaId: string;
  kind: 'photo' | 'voice';
  mime: string;
  durationMs?: number | null;
  waveform?: number[] | null;
  title?: string | null;
  favorite?: boolean;
  createdAt: string | number;
}

/** The server's address for one phone: media, and the `?device=` it is held on. */
export interface MediaPhone {
  citizenId: string;
  deviceId?: string;
}

const address = (phone: MediaPhone, path: string, params: Record<string, string> = {}) => {
  const query = new URLSearchParams({ ...(phone.deviceId ? { device: phone.deviceId } : {}), ...params }).toString();
  return `/api/phone/${encodeURIComponent(phone.citizenId)}/${path}${query ? `?${query}` : ''}`;
};

const HEADERS = { 'x-nightos-client': 'desktop' };

/** The server keeps 64 bars: thin the app's longer waveform evenly so the end is not cut off. */
export function waveformParam(values: unknown): string {
  if (!Array.isArray(values)) return '';
  const count = Math.min(values.length, 64);
  return Array.from({ length: count }, (_, i) => values[Math.floor((i * values.length) / count)]).join(',');
}

export async function uploadMedia(
  phone: MediaPhone,
  blob: Blob,
  params: Record<string, string>
): Promise<{ media?: Media; error?: string }> {
  try {
    const res = await fetch(address(phone, 'media', params), {
      method: 'POST',
      headers: { ...HEADERS, 'Content-Type': blob.type.split(';')[0] },
      body: blob,
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.media) return { media: body.media };
    return { error: typeof body.error === 'string' ? body.error : 'upload_failed' };
  } catch {
    return { error: 'upload_failed' };
  }
}

export async function mediaBlob(phone: MediaPhone, mediaId: string): Promise<Blob | null> {
  try {
    const res = await fetch(address(phone, `media/${encodeURIComponent(mediaId)}`), { headers: HEADERS });
    return res.ok ? await res.blob() : null;
  } catch {
    return null;
  }
}

/** Object URLs of files already fetched; a file never changes under its id. */
const urls = new Map<string, Promise<string>>();

export function mediaUrl(phone: MediaPhone, mediaId: string): Promise<string> {
  let url = urls.get(mediaId);
  if (!url) {
    url = mediaBlob(phone, mediaId).then((blob) => {
      if (blob) return URL.createObjectURL(blob);
      urls.delete(mediaId);
      return '';
    });
    urls.set(mediaId, url);
  }
  return url;
}

const time = (value: string | number) => (typeof value === 'number' ? value : Date.parse(value)) || 0;

export const toAppPhoto = (m: Media, url: string) => ({
  id: m.mediaId,
  mediaType: 'photo',
  url,
  thumbnailUrl: url,
  mimeType: m.mime,
  favorite: Boolean(m.favorite),
  createdAt: time(m.createdAt),
});

export const toAppMemo = (m: Media, url: string) => ({
  id: m.mediaId,
  title: m.title ?? '',
  note: '',
  url,
  mimeType: m.mime,
  durationMs: m.durationMs ?? 0,
  waveform: m.waveform ?? [],
  pinned: Boolean(m.favorite),
  revision: 1,
  createdAt: time(m.createdAt),
  updatedAt: time(m.createdAt),
});

export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export const fromBase64 = (payload: string, mime: string) =>
  new Blob([Uint8Array.from(atob(payload), (c) => c.charCodeAt(0))], { type: mime.split(';')[0] });

/** The game photo, scaled and recompressed until it is small. */
export async function compressPhoto(dataUrl: string): Promise<Blob> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const scale = Math.min(1, PHOTO_WIDTH / image.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  let blob: Blob | null = null;
  for (const quality of [0.7, 0.55, 0.4, 0.25]) {
    blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= PHOTO_BYTES) break;
  }
  if (!blob) throw new Error('capture_failed');
  return blob;
}

/**
 * Takes the app's uploads inside its own frame (same origin): `handle` gets the
 * token from the address and the file, and answers what the app expects back.
 */
export function catchUploads(frame: Window, handle: (token: string, file: Blob) => Promise<{ id: string; url: string } | { error: string }>) {
  const real = frame.fetch.bind(frame);
  frame.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof URL ? input.href : typeof input === 'string' ? input : input.url);
    if (!url.startsWith(UPLOAD_PREFIX)) return real(input, init);
    // The frame's FormData and Blob are its own: read them by shape.
    const file = (init?.body as FormData | undefined)?.get?.('file') as Blob | null | undefined;
    const reply = file ? await handle(url.slice(UPLOAD_PREFIX.length), file) : { error: 'upload_failed' };
    return new Response(JSON.stringify(reply), { status: 'error' in reply ? 400 : 200 });
  };
}
