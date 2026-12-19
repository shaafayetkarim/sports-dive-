import { NextRequest, NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/adminAuth';
import { confirmOrder } from '@/lib/orders/confirmOrder';

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const result = await confirmOrder(id, auth.session.username);

  return NextResponse.json(
    {
      ok: result.ok,
      order: result.order,
      shopifySynced: result.shopifySynced,
      metaSent: result.metaSent,
      ...(result.metaWarning ? { metaWarning: result.metaWarning } : {}),
      ...(result.error ? { error: result.error } : {}),
    },
    { status: result.status, headers: { 'Cache-Control': 'no-store, private' } },
  );
}
