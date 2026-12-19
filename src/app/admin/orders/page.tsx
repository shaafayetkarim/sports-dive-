import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getAdminSession } from '@/lib/adminAuth';
import { AdminOrdersDashboard } from '@/components/AdminOrdersDashboard';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Orders Dashboard',
  robots: { index: false, follow: false },
};

export default async function AdminOrdersPage() {
  const session = await getAdminSession();
  if (!session) redirect('/admin/login');
  return <AdminOrdersDashboard adminUsername={session.username} />;
}
