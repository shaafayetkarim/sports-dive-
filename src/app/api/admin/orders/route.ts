import { NextRequest, NextResponse } from 'next/server';
import type { Filter } from 'mongodb';
import { requireAdminApi } from '@/lib/adminAuth';
import { getOrdersCollection } from '@/lib/db';
import { serializeOrder, type OrderDoc, type OrderStatus } from '@/lib/orders/types';

const ALLOWED_STATUSES: OrderStatus[] = [
  'PENDING',
  'NO_ANSWER',
  'CONFIRMING',
  'CONFIRMED',
  'CANCELLED',
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function GET(req: NextRequest) {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;

  const sp = req.nextUrl.searchParams;
  const statusParam = sp.get('status')?.trim().toUpperCase() || '';
  const q = sp.get('q')?.trim().slice(0, 80) || '';
  const from = sp.get('from')?.trim() || '';
  const to = sp.get('to')?.trim() || '';
  const page = Math.max(1, Number.parseInt(sp.get('page') || '1', 10) || 1);
  const pageSize = 25;

  const filter: Filter<OrderDoc> = {};

  if (statusParam && ALLOWED_STATUSES.includes(statusParam as OrderStatus)) {
    filter.status = statusParam as OrderStatus;
  }

  if (q) {
    const digits = q.replace(/\D/g, '');
    const orderNum = /^\d+$/.test(q.replace(/^#/, ''))
      ? Number.parseInt(q.replace(/^#/, ''), 10)
      : null;
    const regex = new RegExp(escapeRegex(q), 'i');
    const orClauses: Filter<OrderDoc>[] = [
      { customerName: regex },
      { phoneRaw: regex },
      { city: regex },
      { shopifyOrderName: regex },
    ];
    if (digits.length >= 3) {
      orClauses.push({ phoneNormalized: new RegExp(escapeRegex(digits)) });
    }
    if (orderNum !== null && Number.isFinite(orderNum)) {
      orClauses.push({ orderNumber: orderNum });
    }
    filter.$or = orClauses;
  }

  if (from || to) {
    const createdAt: { $gte?: Date; $lte?: Date } = {};
    if (from) {
      const fromDate = new Date(from);
      if (!Number.isNaN(fromDate.getTime())) createdAt.$gte = fromDate;
    }
    if (to) {
      const toDate = new Date(to);
      if (!Number.isNaN(toDate.getTime())) {
        // Include the entire end day if YYYY-MM-DD format
        if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
          toDate.setHours(23, 59, 59, 999);
        }
        createdAt.$lte = toDate;
      }
    }
    if (createdAt.$gte || createdAt.$lte) {
      filter.createdAt = createdAt;
    }
  }

  try {
    const orders = await getOrdersCollection();
    const [docs, totalCount, statusAgg] = await Promise.all([
      orders
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .toArray(),
      orders.countDocuments(filter),
      orders
        .aggregate<{ _id: OrderStatus; count: number }>([
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ])
        .toArray(),
    ]);

    const counts: Record<string, number> = {
      ALL: 0,
      PENDING: 0,
      NO_ANSWER: 0,
      CONFIRMING: 0,
      CONFIRMED: 0,
      CANCELLED: 0,
    };
    for (const row of statusAgg) {
      counts[row._id] = row.count;
      counts.ALL += row.count;
    }

    return NextResponse.json(
      {
        orders: docs.map(serializeOrder),
        totalCount,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
        counts,
      },
      { headers: { 'Cache-Control': 'no-store, private' } },
    );
  } catch (err) {
    console.error('[Admin Orders] List error:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Failed to load orders.' }, { status: 500 });
  }
}
