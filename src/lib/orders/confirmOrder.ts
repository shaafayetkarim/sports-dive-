import 'server-only';
import { getOrdersCollection } from '@/lib/db';
import { createShopifyOrder } from '@/lib/shopifyAdmin';
import { sendMetaPurchaseEvent } from '@/lib/metaCapi';
import { ORDER_CONFIG } from './config';
import { serializeOrder, type OrderDoc, type SerializedOrder } from './types';

export type ConfirmResult = {
  status: number;
  ok: boolean;
  order?: SerializedOrder;
  shopifySynced?: boolean;
  metaSent?: boolean;
  error?: string;
  metaWarning?: string;
};

export async function confirmOrder(orderId: string, adminId: string): Promise<ConfirmResult> {
  const orders = await getOrdersCollection();
  const now = new Date();

  // 1. Atomic lock — only PENDING or NO_ANSWER can transition to CONFIRMING
  const locked = await orders.findOneAndUpdate(
    { id: orderId, status: { $in: ['PENDING', 'NO_ANSWER'] } },
    {
      $set: {
        status: 'CONFIRMING',
        confirmedBy: adminId,
        updatedAt: now,
      },
    },
    { returnDocument: 'after' },
  );

  if (!locked) {
    const existing = await orders.findOne({ id: orderId });
    if (!existing) {
      return { status: 404, ok: false, error: 'Order not found.' };
    }
    return {
      status: 409,
      ok: false,
      order: serializeOrder(existing),
      error: `Order #${existing.orderNumber} is already ${existing.status.toLowerCase()}.`,
    };
  }

  let currentOrder: OrderDoc = locked;

  // 2. Shopify orderCreate (skip if shopifyOrderId already exists)
  if (!currentOrder.shopifyOrderId) {
    try {
      const { shopifyOrderId, shopifyOrderName } = await createShopifyOrder(currentOrder);
      const confirmedAt = new Date();
      const updated = await orders.findOneAndUpdate(
        { id: orderId },
        {
          $set: {
            shopifyOrderId,
            shopifyOrderName,
            shopifySyncStatus: 'SYNCED',
            shopifySyncError: null,
            confirmedAt,
            status: 'CONFIRMED',
            updatedAt: confirmedAt,
          },
        },
        { returnDocument: 'after' },
      );
      if (updated) currentOrder = updated;
    } catch (err) {
      const message = (err instanceof Error ? err.message : 'Shopify order creation failed.').slice(
        0,
        400,
      );
      const failedAt = new Date();
      const reverted = await orders.findOneAndUpdate(
        { id: orderId },
        {
          $set: {
            status: 'PENDING',
            shopifySyncStatus: 'FAILED',
            shopifySyncError: message,
            updatedAt: failedAt,
          },
          $inc: { syncAttempts: 1 },
        },
        { returnDocument: 'after' },
      );
      return {
        status: 502,
        ok: false,
        shopifySynced: false,
        metaSent: false,
        order: reverted ? serializeOrder(reverted) : undefined,
        error: `Shopify order creation failed: ${message}`,
      };
    }
  } else if (currentOrder.status !== 'CONFIRMED') {
    const confirmedAt = currentOrder.confirmedAt || new Date();
    const updated = await orders.findOneAndUpdate(
      { id: orderId },
      {
        $set: {
          shopifySyncStatus: 'SYNCED',
          shopifySyncError: null,
          confirmedAt,
          status: 'CONFIRMED',
          updatedAt: new Date(),
        },
      },
      { returnDocument: 'after' },
    );
    if (updated) currentOrder = updated;
  }

  // 3. Meta CAPI Purchase (uses SAVED order data only — NEVER admin request headers)
  let metaWarning: string | undefined;
  let metaSent = currentOrder.metaSyncStatus === 'SENT';

  if (currentOrder.metaSyncStatus !== 'SENT') {
    const metaResult = await sendMetaPurchaseEvent(currentOrder);
    const metaTime = new Date();
    if (metaResult.ok) {
      metaSent = true;
      const updated = await orders.findOneAndUpdate(
        { id: orderId },
        {
          $set: {
            metaSyncStatus: 'SENT',
            metaEventSentAt: metaTime,
            metaSyncError: null,
            updatedAt: metaTime,
          },
        },
        { returnDocument: 'after' },
      );
      if (updated) currentOrder = updated;
    } else {
      metaSent = false;
      metaWarning = `Order confirmed in Shopify, but Meta CAPI failed: ${metaResult.error}`;
      const updated = await orders.findOneAndUpdate(
        { id: orderId },
        {
          $set: {
            metaSyncStatus: 'FAILED',
            metaSyncError: metaResult.error,
            updatedAt: metaTime,
          },
        },
        { returnDocument: 'after' },
      );
      if (updated) currentOrder = updated;
    }
  }

  return {
    status: 200,
    ok: true,
    shopifySynced: true,
    metaSent,
    order: serializeOrder(currentOrder),
    ...(metaWarning ? { metaWarning } : {}),
  };
}

export async function retryOrderSync(orderId: string): Promise<ConfirmResult> {
  const orders = await getOrdersCollection();
  const order = await orders.findOne({ id: orderId });
  if (!order) {
    return { status: 404, ok: false, error: 'Order not found.' };
  }
  if (order.status !== 'CONFIRMED') {
    return {
      status: 409,
      ok: false,
      order: serializeOrder(order),
      error: 'Only confirmed orders can retry sync. Use Confirm for pending orders.',
    };
  }

  let currentOrder = order;
  let shopifySynced = Boolean(currentOrder.shopifyOrderId) && currentOrder.shopifySyncStatus === 'SYNCED';
  let metaSent = currentOrder.metaSyncStatus === 'SENT';
  let errorMsg: string | undefined;
  let didRun = false;

  // Retry Shopify only if shopifyOrderId does not exist yet
  if (!currentOrder.shopifyOrderId) {
    didRun = true;
    try {
      const { shopifyOrderId, shopifyOrderName } = await createShopifyOrder(currentOrder);
      const updated = await orders.findOneAndUpdate(
        { id: orderId },
        {
          $set: {
            shopifyOrderId,
            shopifyOrderName,
            shopifySyncStatus: 'SYNCED',
            shopifySyncError: null,
            updatedAt: new Date(),
          },
          $inc: { syncAttempts: 1 },
        },
        { returnDocument: 'after' },
      );
      if (updated) currentOrder = updated;
      shopifySynced = true;
    } catch (err) {
      errorMsg = (err instanceof Error ? err.message : 'Shopify retry failed.').slice(0, 400);
      const updated = await orders.findOneAndUpdate(
        { id: orderId },
        {
          $set: {
            shopifySyncStatus: 'FAILED',
            shopifySyncError: errorMsg,
            updatedAt: new Date(),
          },
          $inc: { syncAttempts: 1 },
        },
        { returnDocument: 'after' },
      );
      if (updated) currentOrder = updated;
    }
  }

  // Retry Meta only if Shopify order exists and Meta not sent yet
  if (shopifySynced && currentOrder.metaSyncStatus !== 'SENT') {
    didRun = true;
    const metaResult = await sendMetaPurchaseEvent(currentOrder);
    const metaTime = new Date();
    if (metaResult.ok) {
      const updated = await orders.findOneAndUpdate(
        { id: orderId },
        {
          $set: {
            metaSyncStatus: 'SENT',
            metaEventSentAt: metaTime,
            metaSyncError: null,
            updatedAt: metaTime,
          },
          $inc: { syncAttempts: currentOrder.shopifyOrderId ? 1 : 0 },
        },
        { returnDocument: 'after' },
      );
      if (updated) currentOrder = updated;
      metaSent = true;
    } else {
      const nextAttempts = metaResult.expired
        ? ORDER_CONFIG.maxSyncAttempts
        : currentOrder.syncAttempts + 1;
      const updated = await orders.findOneAndUpdate(
        { id: orderId },
        {
          $set: {
            metaSyncStatus: 'FAILED',
            metaSyncError: metaResult.error,
            syncAttempts: Math.max(nextAttempts, currentOrder.syncAttempts),
            updatedAt: metaTime,
          },
        },
        { returnDocument: 'after' },
      );
      if (updated) currentOrder = updated;
      errorMsg = errorMsg ? `${errorMsg} | Meta: ${metaResult.error}` : metaResult.error;
    }
  }

  return {
    status: didRun && errorMsg ? 502 : 200,
    ok: !errorMsg,
    shopifySynced,
    metaSent,
    order: serializeOrder(currentOrder),
    ...(errorMsg ? { error: errorMsg } : {}),
  };
}
