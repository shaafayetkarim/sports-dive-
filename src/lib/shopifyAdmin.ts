import 'server-only';
import { formatBdPhoneE164 } from './phone';
import type { OrderDoc } from './orders/types';

type ShopifyAdminResponse<T> = {
  data?: T;
  errors?: { message: string }[];
};

type OrderCreatePayload = {
  orderCreate: {
    order: {
      id: string;
      name: string;
    } | null;
    userErrors: { field?: string[]; message: string }[];
  };
};

const ORDER_CREATE_MUTATION = `
  mutation OrderCreate($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
    orderCreate(order: $order, options: $options) {
      order {
        id
        name
      }
      userErrors {
        field
        message
      }
    }
  }
`;

function cleanEnvValue(value: string | undefined): string {
  if (!value) return '';
  let v = value.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1);
  }
  return v;
}

type CachedAdminToken = {
  accessToken: string;
  expiresAtMs: number;
};

const globalForShopifyAdmin = globalThis as unknown as {
  __shopifyAdminTokenCache?: CachedAdminToken;
  __shopifyAdminTokenInFlight?: Promise<string>;
};

const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000; // Refresh 5 minutes before 24h expiry

export function getShopifyAdminConfig() {
  const domain = cleanEnvValue(process.env.SHOPIFY_STORE_DOMAIN);
  const clientId = cleanEnvValue(process.env.SHOPIFY_ADMIN_CLIENT_ID);
  const clientSecret = cleanEnvValue(process.env.SHOPIFY_ADMIN_CLIENT_SECRET);
  const staticToken = cleanEnvValue(process.env.SHOPIFY_ADMIN_ACCESS_TOKEN);
  const version =
    cleanEnvValue(process.env.SHOPIFY_ADMIN_API_VERSION || process.env.SHOPIFY_API_VERSION) ||
    '2026-10';
  return { domain, clientId, clientSecret, staticToken, version };
}

async function fetchNewAdminToken(
  domain: string,
  clientId: string,
  clientSecret: string,
): Promise<string> {
  const response = await fetch(`https://${domain}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'client_credentials',
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(
      `Shopify OAuth token error HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ''}`,
    );
  }

  const data = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
  };

  if (!data.access_token) {
    throw new Error('Shopify OAuth response did not include an access_token.');
  }

  const expiresInSec = typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 86400;
  const ttlMs = Math.max(60_000, expiresInSec * 1000 - TOKEN_REFRESH_BUFFER_MS);
  globalForShopifyAdmin.__shopifyAdminTokenCache = {
    accessToken: data.access_token,
    expiresAtMs: Date.now() + ttlMs,
  };

  return data.access_token;
}

async function getAdminAccessToken(forceRefresh = false): Promise<string> {
  const { domain, clientId, clientSecret, staticToken } = getShopifyAdminConfig();

  if (clientId && clientSecret) {
    const cached = globalForShopifyAdmin.__shopifyAdminTokenCache;
    if (!forceRefresh && cached && cached.expiresAtMs > Date.now()) {
      return cached.accessToken;
    }

    if (forceRefresh) {
      globalForShopifyAdmin.__shopifyAdminTokenCache = undefined;
    }

    if (!globalForShopifyAdmin.__shopifyAdminTokenInFlight) {
      globalForShopifyAdmin.__shopifyAdminTokenInFlight = fetchNewAdminToken(
        domain,
        clientId,
        clientSecret,
      ).finally(() => {
        globalForShopifyAdmin.__shopifyAdminTokenInFlight = undefined;
      });
    }

    return globalForShopifyAdmin.__shopifyAdminTokenInFlight;
  }

  if (staticToken) {
    return staticToken;
  }

  throw new Error(
    'Shopify Admin API is not configured. Set SHOPIFY_ADMIN_CLIENT_ID and SHOPIFY_ADMIN_CLIENT_SECRET.',
  );
}

export async function shopifyAdmin<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const { domain, clientId, clientSecret, version } = getShopifyAdminConfig();
  if (!domain || !/^[-a-z0-9]+\.myshopify\.com$/i.test(domain)) {
    throw new Error('Shopify Admin API store domain is not configured.');
  }
  if (!/^\d{4}-(01|04|07|10)$/.test(version)) {
    throw new Error('Invalid Shopify Admin API version.');
  }

  const endpoint = `https://${domain}/admin/api/${version}/graphql.json`;
  const runRequest = async (accessToken: string) =>
    fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': accessToken,
      },
      body: JSON.stringify({ query, variables }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });

  let token = await getAdminAccessToken(false);
  let response = await runRequest(token);

  // If Shopify rotated/revoked the token early, force-refresh once and retry
  if (response.status === 401 && clientId && clientSecret) {
    token = await getAdminAccessToken(true);
    response = await runRequest(token);
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(
      `Shopify Admin HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ''}`,
    );
  }

  const body = (await response.json()) as ShopifyAdminResponse<T>;
  if (body.errors?.length) {
    throw new Error(body.errors.map((e) => e.message).join('; '));
  }
  if (!body.data) {
    throw new Error('Empty response from Shopify Admin API.');
  }
  return body.data;
}

export async function createShopifyOrder(
  order: OrderDoc,
): Promise<{ shopifyOrderId: string; shopifyOrderName: string }> {
  const e164Phone = formatBdPhoneE164(order.phoneNormalized);
  const resolvedCity =
    order.city?.trim() || (order.shippingMethodId === 'outside-dhaka' ? 'Bangladesh' : 'Dhaka');
  const address = {
    firstName: order.firstName,
    ...(order.lastName?.trim() ? { lastName: order.lastName.trim() } : {}),
    address1: order.address,
    city: resolvedCity,
    ...(order.postalCode?.trim() ? { zip: order.postalCode.trim() } : {}),
    countryCode: order.country || 'BD',
    phone: e164Phone,
  };

  const lineItems = order.items.map((item) => ({
    variantId: item.variantId,
    quantity: item.quantity,
    priceSet: {
      shopMoney: {
        amount: item.unitPrice.toFixed(2),
        currencyCode: order.currency,
      },
    },
  }));

  const noteParts = [
    `Internal Order #${order.orderNumber}`,
    `Payment: ${order.paymentMethod}`,
    `Phone Verified: YES`,
  ];
  if (order.discountCode && (order.discountAmount || 0) > 0) {
    noteParts.push(`Discount: ${order.discountCode} (-${order.discountAmount!.toFixed(2)} ${order.currency})`);
  }
  if (order.note) noteParts.push(`Customer note: ${order.note}`);

  const customAttributes = [
    { key: 'internal_order_id', value: order.id },
    { key: 'internal_order_number', value: String(order.orderNumber) },
    { key: 'payment_method', value: order.paymentMethod },
  ];
  if (order.discountCode) {
    customAttributes.push({ key: 'discount_code', value: order.discountCode });
  }

  const orderInput: Record<string, unknown> = {
    lineItems,
    shippingAddress: address,
    billingAddress: address,
    phone: e164Phone,
    currency: order.currency,
    financialStatus: 'PENDING',
    tags: [order.paymentMethod, 'phone-verified', 'custom-checkout'],
    note: noteParts.join(' | '),
    customAttributes,
    shippingLines: [
      {
        title: order.shippingMethodLabel,
        priceSet: {
          shopMoney: {
            amount: order.shippingFee.toFixed(2),
            currencyCode: order.currency,
          },
        },
      },
    ],
  };

  if ((order.discountAmount || 0) > 0) {
    orderInput.discountCode = {
      itemFixedDiscountCode: {
        code: order.discountCode || 'DISCOUNT',
        amountSet: {
          shopMoney: {
            amount: order.discountAmount!.toFixed(2),
            currencyCode: order.currency,
          },
        },
      },
    };
  }

  if (order.email) {
    orderInput.email = order.email;
  }

  const result = await shopifyAdmin<OrderCreatePayload>(ORDER_CREATE_MUTATION, {
    order: orderInput,
    options: {
      inventoryBehaviour: 'DECREMENT_OBEYING_POLICY',
      sendReceipt: true,
      sendFulfillmentReceipt: true,
    },
  });

  const payload = result.orderCreate;
  if (payload.userErrors?.length) {
    throw new Error(payload.userErrors.map((e) => e.message).join('; '));
  }
  if (!payload.order?.id) {
    throw new Error('Shopify did not return an order ID.');
  }

  return {
    shopifyOrderId: payload.order.id,
    shopifyOrderName: payload.order.name,
  };
}

const LATEST_ORDER_QUERY = `
  query LatestOrderNumber {
    orders(first: 1, sortKey: ORDER_NUMBER, reverse: true, query: "status:any") {
      nodes {
        name
      }
    }
  }
`;

export async function getLatestShopifyOrderNumber(): Promise<number | null> {
  try {
    const { domain, clientId, clientSecret, staticToken } = getShopifyAdminConfig();
    if (!domain || (!staticToken && !(clientId && clientSecret))) {
      console.warn('[Shopify Admin] Missing credentials for latest order lookup.');
      return null;
    }

    const data = await shopifyAdmin<{ orders: { nodes: { name: string }[] } }>(
      LATEST_ORDER_QUERY,
    );
    const rawName = data.orders?.nodes?.[0]?.name || '';
    if (!rawName) {
      console.warn(
        '[Shopify Admin] Latest order query returned 0 orders (add read_all_orders scope if last order was >60 days ago).',
      );
      return null;
    }
    const digits = rawName.replace(/\D/g, '');
    if (!digits) return null;
    const parsed = Number.parseInt(digits, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch (err) {
    console.warn(
      '[Shopify Admin] Could not fetch latest order number:',
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

export function getShopifyAdminOrderUrl(shopifyOrderId: string | null): string | null {
  if (!shopifyOrderId) return null;
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  const numericId = shopifyOrderId.split('/').pop();
  if (!domain || !numericId || !/^\d+$/.test(numericId)) return null;
  return `https://${domain}/admin/orders/${numericId}`;
}
