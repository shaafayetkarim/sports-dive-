import { NextRequest, NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/adminAuth';
import { getOrdersCollection } from '@/lib/db';
import { cancelOrderSchema, serializeOrder } from '@/lib/orders/types';

export async function POST(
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
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = cancelOrderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Cancel reason is required.' },
      { status: 400 },
    );
  }

  const orders = await getOrdersCollection();
  const updated = await orders.findOneAndUpdate(
    { id, status: { $in: ['PENDING', 'NO_ANSWER'] } },
    {
      $set: {
        status: 'CANCELLED',
        cancelReason: parsed.data.reason,
        updatedAt: new Date(),
      },
    },
    { returnDocument: 'after' },
  );

  if (!updated) {
    const existing = await orders.findOne({ id });
    if (!existing) {
      return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
    }
    return NextResponse.json(
      { error: `Cannot cancel an order that is ${existing.status.toLowerCase()}.` },
      { status: 409 },
    );
  }

  return NextResponse.json(
    { order: serializeOrder(updated) },
    { headers: { 'Cache-Control': 'no-store, private' } },
  );
}
