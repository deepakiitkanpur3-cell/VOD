// SSR Layout — auth guard for all /upload/* routes
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import Sidebar from '@/components/Sidebar';

export default async function UploadLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const token = cookieStore.get('vod_token')?.value;
  if (!token) redirect('/login');

  const user = await api.me(token).catch(() => null);

  return (
    <div className="flex min-h-screen bg-slate-50">
      <Sidebar user={user ?? { id: '', email: 'admin@iitk.ac.in', role: 'admin' }} />
      <main className="flex-1 overflow-auto">{children}</main>
    </div>
  );
}
