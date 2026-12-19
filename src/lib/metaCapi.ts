import 'server-only';
import crypto from 'crypto';
import { ORDER_CONFIG } from './orders/config';
import type { OrderDoc } from './orders/types';

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function normalizeForHash(value: string): string {
  return value.trim().toLowerCase();
}

function extractNumericId(gid: string): string {
  if (!gid) return '';
  return gid.includes('/') ? gid.split('/').pop() || gid : gid;
}

function omitEmpty<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out as Partial<T>;
}

export type MetaCapiResult =
  | { ok: true; eventsReceived: number }
  | { ok: false; error: string; expired?: boolean };

export async function sendMetaPurchaseEvent(order: OrderDoc): Promise<MetaCapiResult> {
  const pixelId =
    process.env.META_PIXEL_ID || process.env.NEXT_PUBLIC_META_PIXEL_ID || '3247003572156693';
  const accessToken = process.env.META_CAPI_ACCESS_TOKEN;
  const testEventCode = process.env.META_TEST_EVENT_CODE?.trim();
  const apiVersion = process.env.META_CAPI_API_VERSION || 'v21.0';

  if (!pixelId || !accessToken) {
    return { ok: false, error: 'Meta CAPI is not configured (META_CAPI_ACCESS_TOKEN missing).' };
  }

  const nowMs = Date.now();
  const maxAgeMs = ORDER_CONFIG.metaEventMaxAgeDays * 24 * 60 * 60 * 1000;

  if (order.confirmedAt && nowMs - order.confirmedAt.getTime() > maxAgeMs) {
    return {
      ok: false,
      expired: true,
      error: `Order was confirmed more than ${ORDER_CONFIG.metaEventMaxAgeDays} days ago; skipped Meta CAPI Purchase.`,
    };
  }

  if (nowMs - order.createdAt.getTime() > maxAgeMs) {
    console.warn(
      `[Meta CAPI] Order #${order.orderNumber} was submitted more than ${ORDER_CONFIG.metaEventMaxAgeDays} days ago; sending current confirmation timestamp.`,
    );
  }

  const userData = omitEmpty({
    ph: [sha256(order.phoneNormalized)],
    em: order.email ? [sha256(normalizeForHash(order.email))] : undefined,
    fn: order.firstName ? [sha256(normalizeForHash(order.firstName))] : undefined,
    ln: order.lastName ? [sha256(normalizeForHash(order.lastName))] : undefined,
    ct: order.city
      ? [sha256(order.city.trim().toLowerCase().replace(/[^a-z0-9]/g, ''))]
      : undefined,
    zp: order.postalCode
      ? [sha256(order.postalCode.trim().toLowerCase().replace(/\s+/g, ''))]
      : undefined,
    country: order.country ? [sha256(normalizeForHash(order.country))] : undefined,
    external_id: [sha256(order.id)],
    // NEVER hash fbp, fbc, IP, or User Agent
    fbp: order.fbp || undefined,
    fbc: order.fbc || undefined,
    client_ip_address: order.clientIp || undefined,
    client_user_agent: order.userAgent || undefined,
  });

  const contentIds = Array.from(
    new Set(order.items.map((item) => extractNumericId(item.variantId)).filter(Boolean)),
  );
  const contents = order.items.map((item) => ({
    id: extractNumericId(item.variantId),
    quantity: item.quantity,
    item_price: item.unitPrice,
  }));
  const numItems = order.items.reduce((sum, item) => sum + item.quantity, 0);

  const eventPayload = omitEmpty({
    event_name: 'Purchase',
    event_time: Math.floor(nowMs / 1000),
    event_id: order.metaEventId,
    action_source: 'website',
    event_source_url: order.sourceUrl || undefined,
    user_data: userData,
    custom_data: {
      currency: order.currency,
      value: order.total, // major units (BDT)
      content_type: 'product',
      content_ids: contentIds,
      contents,
      num_items: numItems,
    },
  });

  const requestBody: Record<string, unknown> = {
    data: [eventPayload],
  };
  if (testEventCode) {
    requestBody.test_event_code = testEventCode;
  }

  const endpoint = `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(accessToken)}`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });

    const json = (await response.json().catch(() => ({}))) as {
      events_received?: number;
      error?: { message?: string; code?: number; error_user_msg?: string };
    };

    if (!response.ok || json.error) {
      const msg =
        json.error?.error_user_msg ||
        json.error?.message ||
        `Meta CAPI HTTP ${response.status}`;
      return { ok: false, error: msg.slice(0, 300) };
    }

    return { ok: true, eventsReceived: json.events_received ?? 1 };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Meta CAPI request failed.';
    return { ok: false, error: msg.slice(0, 300) };
  }
}
