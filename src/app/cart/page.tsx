import { CartClient } from '@/components/CartClient';
import { isCustomCheckoutEnabled } from '@/lib/orders/config';

export const dynamic = 'force-dynamic';

export default function CartPage() {
  return <CartClient useCustomCheckout={isCustomCheckoutEnabled()} />;
}
