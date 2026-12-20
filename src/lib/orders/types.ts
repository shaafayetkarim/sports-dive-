import { z } from 'zod';

export type OrderStatus = 'PENDING' | 'NO_ANSWER' | 'CONFIRMING' | 'CONFIRMED' | 'CANCELLED';
export type ShopifySyncStatus = 'NONE' | 'SYNCED' | 'FAILED';
export type MetaSyncStatus = 'NONE' | 'SENT' | 'FAILED';
export type CallOutcome = 'NO_ANSWER' | 'SPOKE';

export type OrderItem = {
  variantId: string; // Shopify variant GID
  productId?: string; // Shopify product GID
  title: string; // snapshot
  variantTitle?: string; // snapshot
  sku?: string;
  quantity: number;
  unitPrice: number; // major units (BDT), rounded to 2 decimals via minor-unit math
  imageUrl?: string;
};

export type CallLogEntry = {
  at: string; // ISO timestamp
  by: string; // admin username
  outcome: CallOutcome;
  note: string;
};

export type OrderDoc = {
  id: string; // UUID, used in metaEventId
  orderNumber: number; // sequential human number
  status: OrderStatus;

  firstName: string;
  lastName: string;
  customerName: string;
  phoneRaw: string;
  phoneNormalized: string;
  email: string | null;
  address: string;
  city: string;
  postalCode: string | null;
  country: string;
  note: string | null;

  shippingMethodId: 'inside-dhaka' | 'dhaka-suburban' | 'outside-dhaka';
  shippingMethodLabel: string;
  paymentMethod: 'COD' | 'BKASH';

  items: OrderItem[];
  subtotal: number;
  discountCode?: string | null;
  discountAmount?: number;
  shippingFee: number;
  total: number;
  currency: string;

  fbp: string | null;
  fbc: string | null;
  clientIp: string | null;
  userAgent: string | null;
  sourceUrl: string | null;

  possibleDuplicate: boolean;
  duplicateOfOrderNumbers: number[];

  callAttempts: number;
  lastCallAt: Date | null;
  callNotes: CallLogEntry[];

  confirmedAt: Date | null;
  confirmedBy: string | null;
  cancelReason: string | null;

  shopifyOrderId: string | null;
  shopifyOrderName: string | null;
  shopifySyncStatus: ShopifySyncStatus;
  shopifySyncError: string | null;

  metaEventId: string; // unique: order_<id>
  metaSyncStatus: MetaSyncStatus;
  metaEventSentAt: Date | null;
  metaSyncError: string | null;

  syncAttempts: number;

  createdAt: Date;
  updatedAt: Date;
};

export type SerializedOrder = Omit<OrderDoc, 'lastCallAt' | 'confirmedAt' | 'metaEventSentAt' | 'createdAt' | 'updatedAt'> & {
  lastCallAt: string | null;
  confirmedAt: string | null;
  metaEventSentAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export function serializeOrder(doc: OrderDoc): SerializedOrder {
  return {
    ...doc,
    lastCallAt: doc.lastCallAt ? doc.lastCallAt.toISOString() : null,
    confirmedAt: doc.confirmedAt ? doc.confirmedAt.toISOString() : null,
    metaEventSentAt: doc.metaEventSentAt ? doc.metaEventSentAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export const orderItemInputSchema = z.object({
  variantId: z
    .string()
    .trim()
    .refine((v) => v.startsWith('gid://shopify/ProductVariant/'), 'Invalid product variant'),
  quantity: z.number().int().min(1).max(99),
});

export const createOrderSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name is required').max(120).optional(),
    firstName: z.string().trim().min(1).max(80).optional(),
    lastName: z.string().trim().max(80).optional().default(''),
    phone: z.string().trim().min(8, 'Phone number is required').max(30),
    email: z
      .string()
      .trim()
      .min(1, 'Email address is required')
      .email('Enter a valid email address')
      .max(160),
    address: z.string().trim().min(5, 'Full delivery address is required').max(300),
    city: z.string().trim().max(80).optional().default(''),
    postalCode: z.string().trim().max(20).optional().or(z.literal('')),
    note: z.string().trim().max(500).optional().or(z.literal('')),
    shippingMethodId: z.enum(['inside-dhaka', 'dhaka-suburban', 'outside-dhaka']),
    paymentMethod: z.enum(['COD', 'BKASH']).default('COD'),
    discountCode: z.string().trim().max(64).optional().or(z.literal('')),
    items: z.array(orderItemInputSchema).min(1, 'Your bag is empty').max(50),
    sourceUrl: z.string().trim().max(500).optional(),
    turnstileToken: z.string().trim().max(4096).optional(),
    honeypot: z.string().optional().default(''),
  })
  .refine((d) => Boolean((d.fullName && d.fullName.length >= 2) || d.firstName), {
    message: 'Full name is required',
    path: ['fullName'],
  });

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const callLogSchema = z.object({
  outcome: z.enum(['NO_ANSWER', 'SPOKE']),
  note: z.string().trim().max(500).optional().default(''),
});

export const cancelOrderSchema = z.object({
  reason: z.string().trim().min(1, 'Cancel reason is required').max(300),
});

export const updateOrderSchema = z.object({
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().max(80).optional(),
  email: z.string().trim().email().max(160).optional().or(z.literal('')).nullable(),
  address: z.string().trim().min(5).max(300).optional(),
  city: z.string().trim().min(2).max(80).optional(),
  postalCode: z.string().trim().max(20).optional().or(z.literal('')).nullable(),
  note: z.string().trim().max(500).optional().or(z.literal('')).nullable(),
  shippingMethodId: z.enum(['inside-dhaka', 'dhaka-suburban', 'outside-dhaka']).optional(),
  paymentMethod: z.enum(['COD', 'BKASH']).optional(),
  items: z.array(orderItemInputSchema).min(1).max(50).optional(),
});
