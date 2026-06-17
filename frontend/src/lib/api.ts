const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export interface Video {
  id: string;
  title: string;
  course: string;
  department: string;
  description: string;
  language: string;
  status: 'pending' | 'transcoding' | 'ready' | 'error';
  file_size_bytes: number | null;
  original_filename: string | null;
  created_at: string;
  updated_at: string;
}

function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('vod_token');
}

function authHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res.json();
}

export const api = {
  async login(email: string, password: string) {
    const res = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await handleResponse<{
      token: string;
      user: { id: string; email: string; role: string };
    }>(res);
    localStorage.setItem('vod_token', data.token);
    return data;
  },

  logout() {
    localStorage.removeItem('vod_token');
  },

  async createVideo(payload: {
    title: string;
    course: string;
    department: string;
    description?: string;
    language?: string;
  }): Promise<Video> {
    const res = await fetch(`${BASE}/api/videos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
    });
    return handleResponse<Video>(res);
  },

  async getVideos(): Promise<Video[]> {
    const res = await fetch(`${BASE}/api/videos`, { headers: authHeaders() });
    return handleResponse<Video[]>(res);
  },

  async getVideo(id: string): Promise<Video> {
    const res = await fetch(`${BASE}/api/videos/${id}`, { headers: authHeaders() });
    return handleResponse<Video>(res);
  },

  // Uses XHR so we get upload progress events
  uploadFile(
    videoId: string,
    file: File,
    onProgress?: (pct: number) => void
  ): Promise<Video> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${BASE}/api/videos/${videoId}/upload`);
      const token = getToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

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
