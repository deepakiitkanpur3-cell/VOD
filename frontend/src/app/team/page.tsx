// SSR Server Component — auth via cookies(), fetches team list server-side
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import TeamClient from './_components/TeamClient';

export default async function TeamPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get('vod_token');
  if (!token) redirect('/login');

  let users: Awaited<ReturnType<typeof api.getUsers>> = [];
  let fetchError = '';
  try {
    users = await api.getUsers(token.value);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to load team';
    if (msg.includes('401')) redirect('/login');
    fetchError = msg;
  }

  return (
    // TeamClient is a Client Component — handles the Add Member modal and live list updates
    <TeamClient initialUsers={users} errorMessage={fetchError} />
  );
}
