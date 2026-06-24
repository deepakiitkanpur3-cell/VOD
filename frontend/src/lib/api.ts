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

export interface Analytics {
  summary: {
    totalVideos: number;
    readyCount: number;
    transcodingCount: number;
    pendingCount: number;
    storageBytes: number;
    departmentCount: number;
  };
  byStatus: { status: string; count: number }[];
  byDepartment: { department: string; count: number; storageBytes: number }[];
  uploadsByDay: { date: string; count: number }[];
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res.json();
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
    if (typeof window !== 'undefined') {
      localStorage.removeItem('vod_user');
    }
  },

  async me(): Promise<User> {
    const res = await fetch(`${BASE}/api/auth/me`, { credentials: 'include' });
    return handleResponse<User>(res);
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
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    return handleResponse<Video>(res);
  },

  async getVideos(): Promise<Video[]> {
    const res = await fetch(`${BASE}/api/videos`, { credentials: 'include' });
    return handleResponse<Video[]>(res);
  },

  async getVideo(id: string): Promise<Video> {
    const res = await fetch(`${BASE}/api/videos/${id}`, { credentials: 'include' });
    return handleResponse<Video>(res);
  },

  async getAnalytics(): Promise<Analytics> {
    const res = await fetch(`${BASE}/api/analytics`, { credentials: 'include' });
    return handleResponse<Analytics>(res);
  },

  async getUsers(): Promise<TeamUser[]> {
    const res = await fetch(`${BASE}/api/users`, { credentials: 'include' });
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

  // Uses XHR so we get upload progress events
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
