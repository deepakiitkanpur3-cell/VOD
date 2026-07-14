// SSR Server Component — always fetched fresh (no ISR cache), auth via cookies()
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import AnalyticsClient from './_components/AnalyticsClient';

export default async function AnalyticsPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get('vod_token');
  if (!token) redirect('/login');

  let data: Awaited<ReturnType<typeof api.getWatchTimeAnalytics>> | null = null;
  let fetchError = '';
  try {
    data = await api.getWatchTimeAnalytics(token.value);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to load analytics';
    if (msg.includes('401')) redirect('/login');
    fetchError = msg;
  }

  // Org-scoped media token for the thumbnails only — same reasoning as the dashboard
  // grid, and best-effort for the same reason.
  const mediaToken = await api.mediaToken(token.value).catch(() => undefined);

  return (
    // AnalyticsClient is a Client Component — handles chart interactions, expand/collapse
    <AnalyticsClient initialData={data} errorMessage={fetchError} token={mediaToken} />
  );
}
