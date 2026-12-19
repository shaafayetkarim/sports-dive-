import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CheckoutForm } from '@/components/CheckoutForm';
import { isCustomCheckoutEnabled } from '@/lib/orders/config';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Checkout',
  robots: { index: false, follow: false },
};

export default function CheckoutPage() {
  if (!isCustomCheckoutEnabled()) {
    redirect('/cart');
  }
  return <CheckoutForm turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || undefined} />;
}
