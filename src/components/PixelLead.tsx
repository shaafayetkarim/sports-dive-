'use client';

import { useEffect, useRef } from 'react';
import { fbPixelEvent } from './MetaPixel';

/**
 * Fires Meta Pixel `Lead` (NEVER `Purchase`) on the custom checkout thank-you page.
 * The real `Purchase` event is sent server-side via Meta CAPI only after phone verification.
 */
export function PixelLead({
  orderNumber,
  eventId,
  value,
  currency,
}: {
  orderNumber: string;
  eventId?: string;
  value?: number;
  currency?: string;
}) {
  const firedRef = useRef(false);

  useEffect(() => {
    if (firedRef.current || !orderNumber) return;
    firedRef.current = true;
    const dedupKey = `sd_lead_fired_${orderNumber}`;
    try {
      if (window.sessionStorage.getItem(dedupKey)) return;
      window.sessionStorage.setItem(dedupKey, '1');
    } catch {
      // sessionStorage unavailable
    }

    const params: Record<string, unknown> = {
      content_name: `Order #${orderNumber}`,
    };
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      params.value = value;
      params.currency = currency || 'BDT';
    }

    fbPixelEvent(
      'Lead',
      params,
      eventId ? { eventID: eventId } : undefined,
    );
  }, [orderNumber, eventId, value, currency]);

  return null;
}
