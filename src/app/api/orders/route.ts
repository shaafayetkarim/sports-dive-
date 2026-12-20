import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getNextOrderNumber, getOrdersCollection } from '@/lib/db';
import { fromMinorUnits, ORDER_CONFIG, toMinorUnits } from '@/lib/orders/config';
import { createOrderSchema, type OrderDoc } from '@/lib/orders/types';
import { priceOrderItems, PricingError } from '@/lib/orders/pricing';
import { maskPhoneForLog, normalizeBdPhone } from '@/lib/phone';
import { shopify, isDemo } from '@/lib/shopify';
import * as Q from '@/lib/queries';
import type { Cart } from '@/lib/types';

const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store, private' } });

function extractClientIp(req: NextRequest): string | null {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const ips = forwarded
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    // Prefer IPv6 if present in the leftmost chain segment, otherwise first IP
    const first = ips[0] || null;
    if (first && first.includes(':')) return first;
    const ipv6 = ips.find((ip) => ip.includes(':'));
    if (ipv6 && ips.length <= 2) return ipv6;
    return first;
  }
  return req.headers.get('x-real-ip')?.trim() || null;
}

function isSameOrigin(req: NextRequest): boolean {
  const host = req.headers.get('host');
  const origin = req.headers.get('origin');
  if (!origin || !host) return false;
  return [`http://${host}`, `https://${host}`].includes(origin);
}

async function verifyTurnstile(token: string | undefined, remoteIp: string | null): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true; // Optional until configured
  if (!token) return false;

  try {
    const body = new URLSearchParams({ secret, response: token });
    if (remoteIp) body.set('remoteip', remoteIp);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(8000),
    });
    const data = (await res.json()) as { success?: boolean };
    return Boolean(data.success);
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return json(
      { error: 'This request could not be verified. Refresh the page and try again.' },
      403,
    );
  }
  if (!req.headers.get('content-type')?.includes('application/json')) {
    return json({ error: 'Invalid request format.' }, 415);
  }
  if (Number(req.headers.get('content-length') || 0) > 16384) {
    return json({ error: 'Request is too large.' }, 413);
  }

  let raw: unknown;
  try {
    const text = await req.text();
    if (text.length > 16384) return json({ error: 'Request is too large.' }, 413);
    raw = JSON.parse(text);
  } catch {
    return json({ error: 'Invalid request body.' }, 400);
  }

  const parsed = createOrderSchema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return json({ error: firstIssue?.message || 'Please check your order details.' }, 400);
  }

  const input = parsed.data;

  // Reject spam bots silently with 400 if honeypot is filled
  if (input.honeypot && input.honeypot.trim().length > 0) {
    return json({ error: 'Unable to submit order.' }, 400);
  }

  const clientIp = extractClientIp(req);
  const turnstileOk = await verifyTurnstile(input.turnstileToken, clientIp);
  if (!turnstileOk) {
    return json({ error: 'Security verification failed. Please try again.' }, 400);
  }

  const phoneNormalized = normalizeBdPhone(input.phone);
  if (!phoneNormalized) {
    return json(
      { error: 'Please enter a valid Bangladesh mobile number (e.g. 017XXXXXXXX).' },
      400,
    );
  }

  try {
    const orders = await getOrdersCollection();
    const now = new Date();
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);

    // Rate limit by phone and IP
    const phoneCount = await orders.countDocuments({
      phoneNormalized,
      createdAt: { $gte: oneHourAgo },
    });
    if (phoneCount >= ORDER_CONFIG.maxOrdersPerHourPerPhone) {
      return json(
        {
          error:
            'Too many orders submitted from this phone number recently. Please wait a bit or message us on WhatsApp.',
        },
        429,
      );
    }

    if (clientIp) {
      const ipCount = await orders.countDocuments({
        clientIp,
        createdAt: { $gte: oneHourAgo },
      });
      if (ipCount >= ORDER_CONFIG.maxOrdersPerHourPerIp) {
        return json(
          { error: 'Too many orders submitted from your connection. Please try again later.' },
          429,
        );
      }
    }

    // Re-price and verify stock on the server — NEVER trust client prices
    const priced = await priceOrderItems(input.items, input.shippingMethodId);

    // Duplicate check: flag any existing PENDING/NO_ANSWER orders within configured window
    const duplicateSince = new Date(
      now.getTime() - ORDER_CONFIG.duplicatePendingWindowHours * 60 * 60 * 1000,
    );
    const existingPending = await orders
      .find(
        {
          phoneNormalized,
          status: { $in: ['PENDING', 'NO_ANSWER'] },
          createdAt: { $gte: duplicateSince },
        },
        { projection: { orderNumber: 1 } },
      )
      .limit(10)
      .toArray();
    const duplicateOfOrderNumbers = existingPending.map((o) => o.orderNumber);

    // Capture cookies (cart + tracking data) from customer's request
    const jar = await cookies();
    const cartId = jar.get(ORDER_CONFIG.cartCookieName)?.value;

    // Server-side discount verification via Shopify Storefront Cart API (never trust client amounts)
    let discountCode: string | null = null;
    let discountAmount = 0;
    const requestedCode = input.discountCode?.trim() || '';

    if (!isDemo() && cartId) {
      try {
        const cartRes = requestedCode
          ? (
              await shopify<{ cartDiscountCodesUpdate: { cart: Cart | null } }>(
                Q.UPDATE_DISCOUNT_CODES,
                { cartId, discountCodes: [requestedCode] },
              )
            ).cartDiscountCodesUpdate.cart
          : (await shopify<{ cart: Cart | null }>(Q.GET_CART, { id: cartId })).cart;

        if (cartRes) {
          const applicableCode = cartRes.discountCodes?.find((dc) => dc.applicable)?.code || null;
          const cartDiscountMinor = (cartRes.discountAllocations || []).reduce(
            (sum, alloc) => sum + toMinorUnits(Number(alloc.discountedAmount.amount || 0)),
            0,
          );
          const lineDiscountMinor = (cartRes.lines?.nodes || []).reduce(
            (sum, line) =>
              sum +
              (line.discountAllocations || []).reduce(
                (ls, alloc) => ls + toMinorUnits(Number(alloc.discountedAmount.amount || 0)),
                0,
              ),
            0,
          );
          const subtotalMinor = toMinorUnits(priced.subtotal);
          const netTotalMinor = cartRes.cost.totalAmount
            ? toMinorUnits(Number(cartRes.cost.totalAmount.amount || 0))
            : subtotalMinor;
          const totalDiscountMinor =
            cartDiscountMinor + lineDiscountMinor > 0
              ? cartDiscountMinor + lineDiscountMinor
              : Math.max(0, subtotalMinor - netTotalMinor);
          const cappedDiscountMinor = Math.min(Math.max(0, totalDiscountMinor), subtotalMinor);

          if (cappedDiscountMinor > 0) {
            discountCode = applicableCode || (requestedCode || 'DISCOUNT');
            discountAmount = fromMinorUnits(cappedDiscountMinor);
          }
        }
      } catch (discountErr) {
        console.warn(
          '[Orders] Could not verify cart discount:',
          discountErr instanceof Error ? discountErr.message : discountErr,
        );
      }
    }

    const finalTotalMinor = Math.max(
      0,
      toMinorUnits(priced.subtotal) - toMinorUnits(discountAmount),
    ) + toMinorUnits(priced.shippingFee);
    const finalTotal = fromMinorUnits(finalTotalMinor);

    const fbp = jar.get('_fbp')?.value || null;
    const fbc = jar.get('_fbc')?.value || null;
    const userAgent = req.headers.get('user-agent')?.slice(0, 500) || null;
    const referer = req.headers.get('referer')?.slice(0, 500) || null;
    const sourceUrl =
      input.sourceUrl && /^https?:\/\//i.test(input.sourceUrl) ? input.sourceUrl : referer;

    const id = crypto.randomUUID();
    const orderNumber = await getNextOrderNumber();
    const rawFullName = (input.fullName || `${input.firstName || ''} ${input.lastName || ''}`).trim();
    const nameParts = rawFullName.split(/\s+/).filter(Boolean);
    const firstName = nameParts[0] || rawFullName;
    const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : '';
    const customerName = rawFullName;
    const resolvedCity =
      input.city?.trim() ||
      (input.shippingMethodId === 'outside-dhaka' ? 'Outside Dhaka' : 'Dhaka');

    const doc: OrderDoc = {
      id,
      orderNumber,
      status: 'PENDING',

      firstName,
      lastName,
      customerName,
      phoneRaw: input.phone,
      phoneNormalized,
      email: input.email ? input.email.toLowerCase() : null,
      address: input.address,
      city: resolvedCity,
      postalCode: input.postalCode || null,
      country: ORDER_CONFIG.country,
      note: input.note || null,

      shippingMethodId: input.shippingMethodId,
      shippingMethodLabel: priced.shippingMethodLabel,
      paymentMethod: input.paymentMethod,

      items: priced.items,
      subtotal: priced.subtotal,
      discountCode,
      discountAmount,
      shippingFee: priced.shippingFee,
      total: finalTotal,
      currency: priced.currency,

      fbp,
      fbc,
      clientIp,
      userAgent,
      sourceUrl,

      possibleDuplicate: duplicateOfOrderNumbers.length > 0,
      duplicateOfOrderNumbers,

      callAttempts: 0,
      lastCallAt: null,
      callNotes: [],

      confirmedAt: null,
      confirmedBy: null,
      cancelReason: null,

      shopifyOrderId: null,
      shopifyOrderName: null,
      shopifySyncStatus: 'NONE',
      shopifySyncError: null,

      metaEventId: `order_${id}`,
      metaSyncStatus: 'NONE',
      metaEventSentAt: null,
      metaSyncError: null,

      syncAttempts: 0,

      createdAt: now,
      updatedAt: now,
    };

    await orders.insertOne(doc);

    // Clear the storefront cart cookie so the customer starts fresh
    jar.delete(ORDER_CONFIG.cartCookieName);

    console.info(
      `[Orders] Created PENDING #${orderNumber} for ${maskPhoneForLog(phoneNormalized)} (${priced.currency} ${priced.total})`,
    );

    return json({ orderNumber, eventId: `lead_order_${orderNumber}` }, 201);
  } catch (err) {
    if (err instanceof PricingError) {
      return json({ error: err.message }, err.status);
    }
    console.error('[Orders] Failed to create order:', err instanceof Error ? err.message : err);
    return json(
      { error: 'We could not place your order right now. Please try again in a moment.' },
      502,
    );
  }
}
