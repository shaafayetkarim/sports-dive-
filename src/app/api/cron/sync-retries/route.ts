import { NextRequest, NextResponse } from 'next/server';
import { verifyCronSecret } from '@/lib/adminAuth';
import { getOrdersCollection } from '@/lib/db';
import { ORDER_CONFIG } from '@/lib/orders/config';
import { retryOrderSync } from '@/lib/orders/confirmOrder';

export async function GET(req: NextRequest) {
  if (!verifyCronSecret(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const orders = await getOrdersCollection();
    const candidates = await orders
      .find(
        {
          status: 'CONFIRMED',
          syncAttempts: { $lt: ORDER_CONFIG.maxSyncAttempts },
          $or: [{ shopifySyncStatus: 'FAILED' }, { metaSyncStatus: 'FAILED' }],
        },
        { projection: { id: 1, orderNumber: 1 } },
      )
      .sort({ updatedAt: 1 })
      .limit(20)
      .toArray();

    const results: { orderNumber: number; ok: boolean; error?: string }[] = [];
    for (const c of candidates) {
      const r = await retryOrderSync(c.id);
      results.push({
        orderNumber: c.orderNumber,
        ok: r.ok,
        ...(r.error ? { error: r.error } : {}),
      });
    }

    return NextResponse.json(
      {
        processed: results.length,
        succeeded: results.filter((r) => r.ok).length,
        failed: results.filter((r) => !r.ok).length,
        results,
      },
      { headers: { 'Cache-Control': 'no-store, private' } },
    );
  } catch (err) {
    console.error('[Cron sync-retries] Error:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Retry job failed.' }, { status: 500 });
  }
}
