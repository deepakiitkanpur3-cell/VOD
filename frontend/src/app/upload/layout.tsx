// SSR Layout — auth guard for all /upload/* routes
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import Sidebar from '@/components/Sidebar';

export default async function UploadLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const token = cookieStore.get('vod_token')?.value;
  if (!token) redirect('/login');

  // An invalid/expired token fails here the same way it would on the page's
  // own data fetch — redirect rather than render the sidebar as a fake admin.
  const user = await api.me(token).catch(() => null);
  if (!user) redirect('/login');

  return (
    <div className="flex min-h-screen bg-slate-50">
      <Sidebar user={user} />
      <main className="flex-1 overflow-auto">{children}</main>
    </div>
  );
}
