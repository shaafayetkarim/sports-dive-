export const SHIPPING_METHODS = [
  {
    id: 'inside-dhaka',
    label: 'Inside Dhaka Metro',
    description: '3 to 5 business days',
    fee: 0,
  },
  {
    id: 'dhaka-suburban',
    label: 'Dhaka Suburban',
    description:
      'Demra, Savar, Ashulia, Keraniganj, Narayanganj, Gazipur, Dohar, Nawabganj, Rupganj · 3 to 5 business days',
    fee: 20,
  },
  {
    id: 'outside-dhaka',
    label: 'Outside of Dhaka',
    description: '5 to 8 business days',
    fee: 50,
  },
] as const;

export type ShippingMethodId = (typeof SHIPPING_METHODS)[number]['id'];

export function getShippingMethod(id: string) {
  return SHIPPING_METHODS.find((m) => m.id === id) || null;
}

export const PAYMENT_METHODS = [
  {
    id: 'COD',
    label: 'Cash on Delivery (COD)',
    description:
      'Our team will call you to verify and confirm your order before dispatch. Exchange delivery charge is ৳80 inside Dhaka & ৳130 outside Dhaka.',
  },
  {
    id: 'BKASH',
    label: 'bKash',
    description:
      'Our team will call you after placing the order to confirm availability and share bKash payment instructions.',
  },
] as const;

export type PaymentMethodId = (typeof PAYMENT_METHODS)[number]['id'];

export const ORDER_CONFIG = {
  currency: 'BDT',
  country: 'BD',
  maxOrdersPerHourPerPhone: 3,
  maxOrdersPerHourPerIp: 15,
  duplicatePendingWindowHours: 24,
  maxSyncAttempts: 5,
  metaEventMaxAgeDays: 7,
  cartCookieName: 'sportswear_cart',
} as const;

export function isCustomCheckoutEnabled(): boolean {
  return process.env.USE_CUSTOM_CHECKOUT !== 'false';
}

export function toMinorUnits(amount: number): number {
  return Math.round(amount * 100);
}

export function fromMinorUnits(minor: number): number {
  return Math.round(minor) / 100;
}

export function formatBdt(amount: number): string {
  return `৳${amount.toLocaleString('en-BD', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
