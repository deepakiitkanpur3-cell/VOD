const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export interface Video {
  id: string;
  title: string;
  description: string;
  status: 'pending' | 'transcoding' | 'ready' | 'error';
  file_path?: string | null;
  file_size_bytes: number | null;
  original_filename: string | null;
  thumbnail_path?: string | null;
  created_at: string;
  updated_at: string;
}

export interface User {
  id: string;
  email: string;
  role: string;
}

export interface RegisterPayload {
  org_name: string;
  username: string;
  email: string;
  password: string;
  phone: string;
  logo_url?: string;
}

export interface TeamUser {
  id: string;
  email: string;
  role: string;
  created_at: string;
}

export interface WatchTimeDay {
  day: string;
  minutes: number;
  views: number;
}

export interface TopVideo {
  id: string;
  title: string;
  thumbnailPath?: string | null;
  totalMinutes: number;
  viewCount: number;
}

export interface WatchTimeAnalytics {
  weeklyWatchTime: WatchTimeDay[];
  topVideos: TopVideo[];
  mostWatchedToday: TopVideo | null;
}

export interface Analytics {
  summary: {
    totalVideos: number;
    readyCount: number;
    transcodingCount: number;
    pendingCount: number;
    storageBytes: number;
  };
  byStatus: { status: string; count: number }[];
  uploadsByDay: { date: string; count: number }[];
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res.json();
}

function serverHeaders(token: string): HeadersInit {
  return { Cookie: `vod_token=${token}` };
}

export const api = {
  async register(payload: RegisterPayload): Promise<{ user: User }> {
    const res = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    return handleResponse<{ user: User }>(res);
  },

  async login(email: string, password: string): Promise<{ user: User }> {
    const res = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email, password }),
    });
    return handleResponse<{ user: User }>(res);
  },

  async logout(): Promise<void> {
    await fetch(`${BASE}/api/auth/logout`, {
      method: 'POST',
      credentials: 'include',
    }).catch(() => {});
  },

  async me(token?: string): Promise<User> {
    const res = await fetch(`${BASE}/api/auth/me`, {
      credentials: 'include',
      headers: token ? serverHeaders(token) : undefined,
    });
    return handleResponse<User>(res);
  },

  async createVideo(payload: {
    title: string;
    description?: string;
  }): Promise<Video> {
    const res = await fetch(`${BASE}/api/videos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    return handleResponse<Video>(res);
  },

  // token is passed for server-side calls; browser calls rely on credentials: 'include'
  async getVideos(token?: string): Promise<Video[]> {
    const res = await fetch(`${BASE}/api/videos`, {
      credentials: 'include',
      headers: token ? serverHeaders(token) : undefined,
      cache: 'no-store',
    });
    return handleResponse<Video[]>(res);
  },

  async getVideo(id: string, token?: string): Promise<Video> {
    const res = await fetch(`${BASE}/api/videos/${id}`, {
      credentials: 'include',
      headers: token ? serverHeaders(token) : undefined,
      cache: 'no-store',
    });
    return handleResponse<Video>(res);
  },

  async updateVideo(id: string, payload: {
    title?: string;
    description?: string;
  }): Promise<Video> {
    const res = await fetch(`${BASE}/api/videos/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    return handleResponse<Video>(res);
  },

  async uploadThumbnail(id: string, file: File): Promise<void> {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${BASE}/api/videos/${id}/thumbnail`, {
      method: 'POST',
      credentials: 'include',
      body: form,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error ?? `Request failed (${res.status})`);
    }
  },

  // Exchanges the httpOnly access token for a short-lived, read-only media token.
  // <video> and <img> can't send a SameSite=Strict cookie on a cross-origin
  // sub-resource load, so their URLs have to carry a credential — and a URL is the
  // worst place to put one (history, Referer, access logs). This is the credential
  // that's safe to put there: it only reads media, and the backend refuses it on
  // every other route. Pass videoId to pin it to a single video (the player);
  // omit it for an org-scoped token that covers a whole grid of thumbnails without
  // one round-trip per card.
  //
  // Server-side only — it needs the access token from cookies(), which by design
  // no client component can read.
  async mediaToken(token: string, videoId?: string): Promise<string> {
    const res = await fetch(`${BASE}/api/videos/media-token`, {
      method: 'POST',
      headers: { ...serverHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify(videoId ? { videoId } : {}),
      cache: 'no-store',
    });
    const { token: mediaToken } = await handleResponse<{ token: string }>(res);
    return mediaToken;
  },

  thumbnailUrl(id: string, token?: string): string {
    return token
      ? `${BASE}/api/videos/${id}/thumbnail?token=${encodeURIComponent(token)}`
      : `${BASE}/api/videos/${id}/thumbnail`;
  },

  async deleteVideo(id: string): Promise<void> {
    const res = await fetch(`${BASE}/api/videos/${id}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error ?? `Request failed (${res.status})`);
    }
  },

  async getAnalytics(): Promise<Analytics> {
    const res = await fetch(`${BASE}/api/analytics`, { credentials: 'include' });
    return handleResponse<Analytics>(res);
  },

  async getWatchTimeAnalytics(token?: string): Promise<WatchTimeAnalytics> {
    const res = await fetch(`${BASE}/api/analytics/watch-time`, {
      credentials: 'include',
      headers: token ? serverHeaders(token) : undefined,
      cache: 'no-store',
    });
    return handleResponse<WatchTimeAnalytics>(res);
  },

  async getVideoWatchTime(videoId: string, token?: string): Promise<{ weeklyWatchTime: WatchTimeDay[]; totalViews: number }> {
    const res = await fetch(`${BASE}/api/analytics/watch-time/${videoId}`, {
      credentials: 'include',
      headers: token ? serverHeaders(token) : undefined,
      cache: 'no-store',
    });
    return handleResponse<{ weeklyWatchTime: WatchTimeDay[]; totalViews: number }>(res);
  },

  async getUsers(token?: string): Promise<TeamUser[]> {
    const res = await fetch(`${BASE}/api/users`, {
      credentials: 'include',
      headers: token ? serverHeaders(token) : undefined,
      cache: 'no-store',
    });
    return handleResponse<TeamUser[]>(res);
  },

  async createUser(payload: { email: string; password: string; role: string }): Promise<TeamUser> {
    const res = await fetch(`${BASE}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    return handleResponse<TeamUser>(res);
  },

  // Fire-and-forget watch-time ping. keepalive lets the request survive a page
  // unload/navigation (same guarantee sendBeacon gives, but keeps credentials +
  // a JSON content-type, which sendBeacon can't do reliably cross-origin).
  recordView(videoId: string, watchDurationSec: number): void {
    if (watchDurationSec < 1) return;
    fetch(`${BASE}/api/videos/${videoId}/view`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      keepalive: true,
      body: JSON.stringify({ watchDurationSec: Math.round(watchDurationSec) }),
    }).catch(() => {});
  },

  async getVideoStatus(id: string): Promise<{ id: string; status: string; updatedAt: string }> {
    const res = await fetch(`${BASE}/api/videos/${id}/status`, {
      credentials: 'include',
      cache: 'no-store',
    });
    return handleResponse<{ id: string; status: string; updatedAt: string }>(res);
  },

  async initUpload(
    videoId: string,
    payload: {
      totalChunks: number;
      originalFilename: string;
      mimetype: string;
      fileSizeBytes: number;
    }
  ): Promise<{ uploadId: string; chunkSizeBytes: number }> {
    const res = await fetch(`${BASE}/api/videos/${videoId}/upload/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    return handleResponse<{ uploadId: string; chunkSizeBytes: number }>(res);
  },

  // Uses XHR so binary chunks are sent reliably (same as uploadFile) and we get
  // per-byte upload progress events — fetch can stall on binary Blob bodies with
  // custom headers in certain browser/CORS combinations.
  uploadChunk(
    videoId: string,
    uploadId: string,
    chunkIndex: number,
    chunk: Blob,
    onProgress?: (pct: number) => void
  ): Promise<{
    receivedChunks?: number[];
    totalChunks?: number;
    complete?: boolean;
    videoId?: string;
    status?: string;
  }> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${BASE}/api/videos/${videoId}/upload/chunk`);
      xhr.withCredentials = true;
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('X-Upload-Id', uploadId);
      xhr.setRequestHeader('X-Chunk-Index', String(chunkIndex));

      if (onProgress) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
        };
      }

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try { resolve(JSON.parse(xhr.responseText)); }
          catch { reject(new Error('Invalid response from server')); }
        } else {
          try {
            const body = JSON.parse(xhr.responseText);
            reject(new Error(body?.error ?? `Chunk upload failed (${xhr.status})`));
          } catch {
            reject(new Error(`Chunk upload failed (${xhr.status})`));
          }
        }
      };

      xhr.onerror   = () => reject(new Error('Network error during chunk upload'));
      xhr.ontimeout = () => reject(new Error('Chunk upload timed out'));

      xhr.send(chunk);
    });
  },

  async getUploadStatus(
    videoId: string,
    uploadId: string
  ): Promise<{ uploadId: string; receivedChunks: number[]; totalChunks: number; createdAt: string }> {
    const url = new URL(`${BASE}/api/videos/${videoId}/upload/status`);
    url.searchParams.set('uploadId', uploadId);
    const res = await fetch(url.toString(), { credentials: 'include', cache: 'no-store' });
    return handleResponse<{ uploadId: string; receivedChunks: number[]; totalChunks: number; createdAt: string }>(res);
  },

  // Uses XHR so we get upload progress events (legacy single-shot upload — kept for reference)
  uploadFile(
    videoId: string,
    file: File,
    onProgress?: (pct: number) => void
  ): Promise<Video> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${BASE}/api/videos/${videoId}/upload`);
      xhr.withCredentials = true;

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100));
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(JSON.parse(xhr.responseText));
        } else {
          const msg = JSON.parse(xhr.responseText)?.error ?? 'Upload failed';
          reject(new Error(msg));
        }
      };

      xhr.onerror = () => reject(new Error('Upload failed'));

      const form = new FormData();
      form.append('file', file);
      xhr.send(form);
    });
  },
};
