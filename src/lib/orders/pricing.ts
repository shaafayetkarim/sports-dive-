import 'server-only';
import { shopify, isDemo } from '@/lib/shopify';
import * as Q from '@/lib/queries';
import { demoProducts } from '@/lib/demo';
import { fromMinorUnits, getShippingMethod, ORDER_CONFIG, toMinorUnits } from './config';
import type { OrderItem } from './types';

type StorefrontVariantNode = {
  id: string;
  title: string;
  sku?: string | null;
  availableForSale: boolean;
  price: { amount: string; currencyCode: string };
  image: { url: string; altText: string | null } | null;
  product: { id: string; title: string; handle: string };
} | null;

export class PricingError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export async function priceOrderItems(
  requestedItems: { variantId: string; quantity: number }[],
  shippingMethodId: string,
): Promise<{
  items: OrderItem[];
  subtotal: number;
  shippingFee: number;
  total: number;
  currency: string;
  shippingMethodLabel: string;
}> {
  const shipping = getShippingMethod(shippingMethodId);
  if (!shipping) {
    throw new PricingError('Please choose a valid shipping method.', 400);
  }

  // Merge duplicate variantIds safely
  const qtyByVariant = new Map<string, number>();
  for (const line of requestedItems) {
    const nextQty = (qtyByVariant.get(line.variantId) || 0) + line.quantity;
    if (nextQty > 99) {
      throw new PricingError('Quantity for any single item cannot exceed 99.', 400);
    }
    qtyByVariant.set(line.variantId, nextQty);
  }

  const ids = Array.from(qtyByVariant.keys());
  let nodes: StorefrontVariantNode[] = [];

  if (isDemo()) {
    nodes = ids.map((id) => {
      for (const p of demoProducts) {
        const v = p.variants.nodes.find((variant) => variant.id === id);
        if (v) {
          return {
            id: v.id,
            title: v.title,
            sku: null,
            availableForSale: v.availableForSale,
            price: v.price,
            image: v.image,
            product: { id: p.id, title: p.title, handle: p.handle },
          };
        }
      }
      return null;
    });
  } else {
    const data = await shopify<{ nodes: StorefrontVariantNode[] }>(Q.VARIANTS_BY_IDS, { ids });
    nodes = data.nodes || [];
  }

  const variantMap = new Map<string, NonNullable<StorefrontVariantNode>>();
  for (const node of nodes) {
    if (node && node.id) {
      variantMap.set(node.id, node);
    }
  }

  const items: OrderItem[] = [];
  let subtotalMinor = 0;
  let currency: string = ORDER_CONFIG.currency;

  for (const [variantId, quantity] of qtyByVariant.entries()) {
    const v = variantMap.get(variantId);
    if (!v) {
      throw new PricingError(
        'One of the items in your bag is no longer available. Please refresh your bag.',
        409,
      );
    }
    if (!v.availableForSale) {
      throw new PricingError(
        `${v.product.title}${v.title && v.title !== 'Default Title' ? ` (${v.title})` : ''} is currently sold out.`,
        409,
      );
    }
    const rawUnitPrice = Number(v.price.amount);
    if (!Number.isFinite(rawUnitPrice) || rawUnitPrice < 0) {
      throw new PricingError('Unable to verify product price. Please try again.', 502);
    }

    const unitMinor = toMinorUnits(rawUnitPrice);
    subtotalMinor += unitMinor * quantity;
    currency = v.price.currencyCode || ORDER_CONFIG.currency;

    items.push({
      variantId: v.id,
      productId: v.product.id,
      title: v.product.title,
      variantTitle: v.title === 'Default Title' ? undefined : v.title,
      sku: v.sku || undefined,
      quantity,
      unitPrice: fromMinorUnits(unitMinor),
      imageUrl: v.image?.url || undefined,
    });
  }

  const shippingMinor = toMinorUnits(shipping.fee);
  const totalMinor = subtotalMinor + shippingMinor;

  return {
    items,
    subtotal: fromMinorUnits(subtotalMinor),
    shippingFee: fromMinorUnits(shippingMinor),
    total: fromMinorUnits(totalMinor),
    currency,
    shippingMethodLabel: shipping.label,
  };
}
