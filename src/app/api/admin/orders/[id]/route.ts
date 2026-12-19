import { NextRequest, NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/adminAuth';
import { getOrdersCollection } from '@/lib/db';
import { fromMinorUnits, toMinorUnits } from '@/lib/orders/config';
import { priceOrderItems, PricingError } from '@/lib/orders/pricing';
import { serializeOrder, updateOrderSchema } from '@/lib/orders/types';
import { getShopifyAdminOrderUrl } from '@/lib/shopifyAdmin';

const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store, private' } });

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const orders = await getOrdersCollection();
  const order = await orders.findOne({ id });
  if (!order) return json({ error: 'Order not found.' }, 404);

  return json({
    order: serializeOrder(order),
    shopifyAdminUrl: getShopifyAdminOrderUrl(order.shopifyOrderId),
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid request body.' }, 400);
  }

  const parsed = updateOrderSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message || 'Invalid fields.' }, 400);
  }

  try {
    const orders = await getOrdersCollection();
    const existing = await orders.findOne({ id });
    if (!existing) return json({ error: 'Order not found.' }, 404);

    if (!['PENDING', 'NO_ANSWER'].includes(existing.status)) {
      return json(
        { error: `Cannot edit an order that is ${existing.status.toLowerCase()}.` },
        409,
      );
    }

    const input = parsed.data;
    const setFields: Record<string, unknown> = { updatedAt: new Date() };

    const nextFirstName = input.firstName ?? existing.firstName;
    const nextLastName = input.lastName ?? existing.lastName;
    if (input.firstName !== undefined) setFields.firstName = nextFirstName;
    if (input.lastName !== undefined) setFields.lastName = nextLastName;
    if (input.firstName !== undefined || input.lastName !== undefined) {
      setFields.customerName = `${nextFirstName} ${nextLastName || ''}`.trim();
    }
    if (input.email !== undefined) {
      setFields.email = input.email ? input.email.toLowerCase() : null;
    }
    if (input.address !== undefined) setFields.address = input.address;
    if (input.city !== undefined) setFields.city = input.city;
    if (input.postalCode !== undefined) setFields.postalCode = input.postalCode || null;
    if (input.note !== undefined) setFields.note = input.note || null;
    if (input.paymentMethod !== undefined) setFields.paymentMethod = input.paymentMethod;

    // Recompute totals on the server whenever items or shipping method change
    if (input.items !== undefined || input.shippingMethodId !== undefined) {
      const targetItems =
        input.items ?? existing.items.map((i) => ({ variantId: i.variantId, quantity: i.quantity }));
      const targetShipping = input.shippingMethodId ?? existing.shippingMethodId;
      const priced = await priceOrderItems(targetItems, targetShipping);
      const existingDiscountMinor = toMinorUnits(existing.discountAmount || 0);
      const subtotalMinor = toMinorUnits(priced.subtotal);
      const cappedDiscountMinor = Math.min(Math.max(0, existingDiscountMinor), subtotalMinor);
      const totalMinor = Math.max(0, subtotalMinor - cappedDiscountMinor) + toMinorUnits(priced.shippingFee);
      setFields.items = priced.items;
      setFields.subtotal = priced.subtotal;
      setFields.discountAmount = fromMinorUnits(cappedDiscountMinor);
      setFields.shippingFee = priced.shippingFee;
      setFields.total = fromMinorUnits(totalMinor);
      setFields.currency = priced.currency;
      setFields.shippingMethodId = targetShipping;
      setFields.shippingMethodLabel = priced.shippingMethodLabel;
    }

    const updated = await orders.findOneAndUpdate(
      { id, status: { $in: ['PENDING', 'NO_ANSWER'] } },
      { $set: setFields },
      { returnDocument: 'after' },
    );

    if (!updated) {
      return json({ error: 'Order status changed while saving. Please refresh.' }, 409);
    }

    return json({ order: serializeOrder(updated) });
  } catch (err) {
    if (err instanceof PricingError) {
      return json({ error: err.message }, err.status);
    }
    console.error('[Admin Orders] PATCH error:', err instanceof Error ? err.message : err);
    return json({ error: 'Failed to update order.' }, 500);
  }
}
