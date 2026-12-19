import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getAdminSession } from '@/lib/adminAuth';
import { AdminLoginForm } from '@/components/AdminLoginForm';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Admin Sign In',
  robots: { index: false, follow: false },
};

export default async function AdminLoginPage() {
  const session = await getAdminSession();
  if (session) redirect('/admin/orders');
  return <AdminLoginForm />;
}
