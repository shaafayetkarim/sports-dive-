import { NextRequest, NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/adminAuth';
import { retryOrderSync } from '@/lib/orders/confirmOrder';

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const result = await retryOrderSync(id);

  return NextResponse.json(
    {
      ok: result.ok,
      order: result.order,
      shopifySynced: result.shopifySynced,
      metaSent: result.metaSent,
      ...(result.error ? { error: result.error } : {}),
    },
    { status: result.status, headers: { 'Cache-Control': 'no-store, private' } },
  );
}
