import { NextRequest, NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/adminAuth';
import { getOrdersCollection } from '@/lib/db';
import { callLogSchema, serializeOrder, type CallLogEntry } from '@/lib/orders/types';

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

  const parsed = callLogSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid call log entry.' },
      { status: 400 },
    );
  }

  const now = new Date();
  const entry: CallLogEntry = {
    at: now.toISOString(),
    by: auth.session.username,
    outcome: parsed.data.outcome,
    note: parsed.data.note || (parsed.data.outcome === 'NO_ANSWER' ? 'No answer' : 'Spoke with customer'),
  };

  const orders = await getOrdersCollection();
  const existing = await orders.findOne({ id });
  if (!existing) {
    return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
  }

  const setFields: Record<string, unknown> = {
    lastCallAt: now,
    updatedAt: now,
  };
  if (
    parsed.data.outcome === 'NO_ANSWER' &&
    ['PENDING', 'NO_ANSWER'].includes(existing.status)
  ) {
    setFields.status = 'NO_ANSWER';
  }

  const updated = await orders.findOneAndUpdate(
    { id },
    {
      $inc: { callAttempts: 1 },
      $set: setFields,
      $push: { callNotes: entry },
    },
    { returnDocument: 'after' },
  );

  if (!updated) {
    return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
  }

  return NextResponse.json(
    { order: serializeOrder(updated) },
    { headers: { 'Cache-Control': 'no-store, private' } },
  );
}
