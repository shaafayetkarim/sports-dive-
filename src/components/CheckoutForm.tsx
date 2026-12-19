'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import Script from 'next/script';
import { useRouter } from 'next/navigation';
import { useCart } from './CartProvider';
import {
  fbPixelEvent,
  fbPixelSetAdvancedMatching,
  extractId,
  getPixelContentIds,
} from './MetaPixel';
import {
  formatBdt,
  fromMinorUnits,
  PAYMENT_METHODS,
  SHIPPING_METHODS,
  toMinorUnits,
  type PaymentMethodId,
  type ShippingMethodId,
} from '@/lib/orders/config';
import { normalizeBdPhone } from '@/lib/phone';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          callback: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
          theme?: 'light' | 'dark' | 'auto';
        },
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

export function CheckoutForm({ turnstileSiteKey }: { turnstileSiteKey?: string }) {
  const router = useRouter();
  const { cart, loading, refresh } = useCart();

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('Dhaka');
  const [postalCode, setPostalCode] = useState('');
  const [note, setNote] = useState('');
  const [shippingMethodId, setShippingMethodId] = useState<ShippingMethodId>('inside-dhaka');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodId>('COD');
  const [discountInput, setDiscountInput] = useState('');
  const [discountBusy, setDiscountBusy] = useState(false);
  const [discountError, setDiscountError] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [phoneTouched, setPhoneTouched] = useState(false);

  const turnstileContainerRef = useRef<HTMLDivElement>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);
  const checkoutEventFiredRef = useRef(false);

  // Fire ONLY Meta Pixel `InitiateCheckout` once when arriving on /checkout
  useEffect(() => {
    if (checkoutEventFiredRef.current || loading || !cart?.lines.nodes.length) return;
    checkoutEventFiredRef.current = true;
    const contents = cart.lines.nodes.map((l) => ({
      id: extractId(l.merchandise.id),
      quantity: l.quantity,
      item_price: Number(l.cost.totalAmount.amount) / Math.max(1, l.quantity),
    }));
    const contentIds = Array.from(
      new Set(cart.lines.nodes.flatMap((l) => getPixelContentIds(l.merchandise.id))),
    );
    fbPixelEvent('InitiateCheckout', {
      content_ids: contentIds,
      content_type: 'product',
      contents,
      num_items: cart.totalQuantity,
      value: Number(cart.cost.subtotalAmount.amount),
      currency: cart.cost.subtotalAmount.currencyCode,
    });
  }, [cart, loading]);

  useEffect(() => {
    if (!turnstileSiteKey) return;
    const renderWidget = () => {
      if (!window.turnstile || !turnstileContainerRef.current) return;
      if (turnstileWidgetIdRef.current) return;
      turnstileWidgetIdRef.current = window.turnstile.render(turnstileContainerRef.current, {
        sitekey: turnstileSiteKey,
        theme: 'dark',
        callback: (token) => setTurnstileToken(token),
        'expired-callback': () => setTurnstileToken(''),
        'error-callback': () => setTurnstileToken(''),
      });
    };
    renderWidget();
    const timer = window.setInterval(renderWidget, 400);
    return () => {
      window.clearInterval(timer);
      if (turnstileWidgetIdRef.current && window.turnstile) {
        window.turnstile.remove(turnstileWidgetIdRef.current);
        turnstileWidgetIdRef.current = null;
      }
    };
  }, [turnstileSiteKey]);

  const selectedShipping =
    SHIPPING_METHODS.find((m) => m.id === shippingMethodId) || SHIPPING_METHODS[0];
  const subtotalMinor = toMinorUnits(Number(cart?.cost.subtotalAmount.amount || 0));
  const appliedDiscountCode = cart?.discountCodes?.find((dc) => dc.applicable)?.code || null;
  const cartDiscountMinor = (cart?.discountAllocations || []).reduce(
    (sum, alloc) => sum + toMinorUnits(Number(alloc.discountedAmount.amount || 0)),
    0,
  );
  const lineDiscountMinor = (cart?.lines.nodes || []).reduce(
    (sum, line) =>
      sum +
      (line.discountAllocations || []).reduce(
        (ls, alloc) => ls + toMinorUnits(Number(alloc.discountedAmount.amount || 0)),
        0,
      ),
    0,
  );
  const netTotalFromShopifyMinor = cart?.cost.totalAmount
    ? toMinorUnits(Number(cart.cost.totalAmount.amount || 0))
    : subtotalMinor;
  const fallbackDiffMinor = Math.max(0, subtotalMinor - netTotalFromShopifyMinor);
  const rawDiscountMinor =
    cartDiscountMinor + lineDiscountMinor > 0
      ? cartDiscountMinor + lineDiscountMinor
      : fallbackDiffMinor;
  const discountMinor = Math.min(Math.max(0, rawDiscountMinor), subtotalMinor);
  const discountAmount = fromMinorUnits(discountMinor);
  const shippingMinor = toMinorUnits(selectedShipping.fee);
  const totalAmount = fromMinorUnits(Math.max(0, subtotalMinor - discountMinor) + shippingMinor);
  const subtotalAmount = fromMinorUnits(subtotalMinor);
  const currency = cart?.cost.subtotalAmount.currencyCode || 'BDT';

  async function applyDiscountCode(code: string) {
    if (discountBusy || loading) return;
    const trimmed = code.trim();
    setDiscountError('');
    setDiscountBusy(true);
    try {
      const res = await fetch('/api/cart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'discount', code: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setDiscountError(data.error || 'Could not apply discount code.');
      } else {
        setDiscountInput('');
      }
      await refresh();
    } catch {
      setDiscountError('Network error while checking discount code.');
    } finally {
      setDiscountBusy(false);
    }
  }

  const phoneIsValid = phone.trim().length === 0 ? true : normalizeBdPhone(phone) !== null;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting || !cart?.lines.nodes.length) return;
    setError('');

    if (!normalizeBdPhone(phone)) {
      setPhoneTouched(true);
      setError('Please enter a valid Bangladesh mobile number (e.g. 017XXXXXXXX).');
      return;
    }

    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }

    if (!firstName.trim() || !lastName.trim()) {
      setError('Please enter both your first name and last name.');
      return;
    }

    if (address.trim().length < 5) {
      setError('Please enter your full delivery address.');
      return;
    }

    if (city.trim().length < 2) {
      setError('Please enter your city / district.');
      return;
    }

    if (postalCode.trim().length < 2) {
      setError('Please enter your postal code.');
      return;
    }

    if (turnstileSiteKey && !turnstileToken) {
      setError('Please complete the security check before placing your order.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
        city: city.trim(),
        postalCode: postalCode.trim(),
        note: note.trim(),
        shippingMethodId,
        paymentMethod,
        discountCode: appliedDiscountCode || undefined,
        items: cart.lines.nodes.map((line) => ({
          variantId: line.merchandise.id,
          quantity: line.quantity,
        })),
        sourceUrl: window.location.href,
        turnstileToken: turnstileToken || undefined,
        honeypot,
      };

      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await res.json().catch(() => ({}))) as {
        orderNumber?: number;
        eventId?: string;
        error?: string;
      };

      if (!res.ok || !data.orderNumber) {
        setError(data.error || 'Could not place your order. Please try again.');
        if (turnstileWidgetIdRef.current && window.turnstile) {
          window.turnstile.reset(turnstileWidgetIdRef.current);
          setTurnstileToken('');
        }
        setSubmitting(false);
        return;
      }

      // Attach Manual Advanced Matching data before navigating to /thank-you
      const normalizedPhone = normalizeBdPhone(phone) || phone;
      fbPixelSetAdvancedMatching({
        em: email,
        ph: normalizedPhone,
        fn: firstName,
        ln: lastName,
        ct: city,
        zp: postalCode,
        country: 'bd',
      });

      // Refresh cart state (server already cleared cookie)
      void refresh();

      const params = new URLSearchParams({ o: String(data.orderNumber) });
      if (data.eventId) params.set('e', data.eventId);
      params.set('v', String(totalAmount));
      params.set('c', currency);
      router.replace(`/thank-you?${params.toString()}`);
    } catch {
      setError('Network error while placing your order. Please check your connection and try again.');
      setSubmitting(false);
    }
  }

  return (
    <div className="sd-checkout-shell">
      {turnstileSiteKey && (
        <Script
          src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
          strategy="afterInteractive"
        />
      )}

      <header className="sd-checkout-header">
        <div className="sd-checkout-header-inner">
          <Link href="/" className="sd-checkout-brand" aria-label="Sports Dive home">
            <img src="/brand/sports-dive-white.png" alt="Sports Dive" />
          </Link>
          <Link href="/cart" className="sd-checkout-back">
            ← Back to bag
          </Link>
        </div>
      </header>

      <div className="sd-checkout-container">
        {loading ? (
          <div className="sd-checkout-empty">
            <p role="status">Loading your bag…</p>
          </div>
        ) : !cart?.totalQuantity ? (
          <div className="sd-checkout-empty">
            <h1>Your bag is empty</h1>
            <p>Add an item before heading to checkout.</p>
            <Link className="sd-checkout-submit" href="/collections/all-products">
              Explore products
            </Link>
          </div>
        ) : (
          <div className="sd-checkout-grid">
            <form className="sd-checkout-form" onSubmit={handleSubmit} noValidate>
              {/* Hidden honeypot field for spam protection */}
              <div className="sd-honeypot" aria-hidden="true">
                <label htmlFor="sd-company">Company</label>
                <input
                  id="sd-company"
                  name="company"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                />
              </div>

              {error && (
                <div role="alert" className="sd-checkout-error">
                  {error}
                </div>
              )}

              <section className="sd-checkout-section">
                <div className="sd-checkout-section-head">
                  <h2>Contact</h2>
                  <span>We’ll call this number to confirm</span>
                </div>
                <div className="sd-field">
                  <label htmlFor="co-phone" className="sr-only">
                    Phone number (Bangladesh)
                  </label>
                  <input
                    id="co-phone"
                    name="phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="Phone number (e.g. 017XXXXXXXX) *"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    onBlur={() => setPhoneTouched(true)}
                    className={phoneTouched && !phoneIsValid ? 'is-invalid' : ''}
                  />
                  {phoneTouched && phone.trim().length > 0 && !phoneIsValid && (
                    <p className="sd-field-hint is-error">
                      Enter a valid 11-digit BD mobile number starting with 01 (or +8801).
                    </p>
                  )}
                </div>
                <div className="sd-field">
                  <label htmlFor="co-email" className="sr-only">
                    Email
                  </label>
                  <input
                    id="co-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    placeholder="Email address *"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              </section>

              <section className="sd-checkout-section">
                <div className="sd-checkout-section-head">
                  <h2>Delivery</h2>
                </div>
                <div className="sd-field-row">
                  <div className="sd-field">
                    <label htmlFor="co-first-name" className="sr-only">
                      First name
                    </label>
                    <input
                      id="co-first-name"
                      name="firstName"
                      type="text"
                      autoComplete="given-name"
                      placeholder="First name *"
                      required
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                    />
                  </div>
                  <div className="sd-field">
                    <label htmlFor="co-last-name" className="sr-only">
                      Last name
                    </label>
                    <input
                      id="co-last-name"
                      name="lastName"
                      type="text"
                      autoComplete="family-name"
                      placeholder="Last name *"
                      required
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                    />
                  </div>
                </div>
                <div className="sd-field">
                  <label htmlFor="co-address" className="sr-only">
                    Full delivery address
                  </label>
                  <input
                    id="co-address"
                    name="address"
                    type="text"
                    autoComplete="street-address"
                    placeholder="Full address (House, Road, Area) *"
                    required
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                  />
                </div>
                <div className="sd-field-row">
                  <div className="sd-field">
                    <label htmlFor="co-city" className="sr-only">
                      City / District
                    </label>
                    <input
                      id="co-city"
                      name="city"
                      type="text"
                      autoComplete="address-level2"
                      placeholder="City / District *"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                    />
                  </div>
                  <div className="sd-field">
                    <label htmlFor="co-postal" className="sr-only">
                      Postal code
                    </label>
                    <input
                      id="co-postal"
                      name="postalCode"
                      type="text"
                      autoComplete="postal-code"
                      placeholder="Postal code *"
                      required
                      value={postalCode}
                      onChange={(e) => setPostalCode(e.target.value)}
                    />
                  </div>
                </div>
                <div className="sd-field">
                  <label htmlFor="co-note" className="sr-only">
                    Order note (optional)
                  </label>
                  <input
                    id="co-note"
                    name="note"
                    type="text"
                    placeholder='Important note — landmark, best time to call, or gate info (e.g. "Beside Jamuna Gate, call after 5 PM")'
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </div>
              </section>

              <section className="sd-checkout-section">
                <div className="sd-checkout-section-head">
                  <h2>Shipping method</h2>
                </div>
                <div className="sd-radio-group" role="radiogroup" aria-label="Shipping method">
                  {SHIPPING_METHODS.map((method) => {
                    const checked = shippingMethodId === method.id;
                    return (
                      <label
                        key={method.id}
                        className={`sd-radio-card ${checked ? 'is-selected' : ''}`}
                      >
                        <input
                          type="radio"
                          name="shippingMethodId"
                          value={method.id}
                          checked={checked}
                          onChange={() => setShippingMethodId(method.id)}
                        />
                        <span className="sd-radio-dot" aria-hidden="true" />
                        <span className="sd-radio-copy">
                          <strong>{method.label}</strong>
                          <small>{method.description}</small>
                        </span>
                        <span className="sd-radio-price">
                          {method.fee === 0 ? 'FREE' : formatBdt(method.fee)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </section>

              <section className="sd-checkout-section">
                <div className="sd-checkout-section-head">
                  <h2>Payment</h2>
                  <span>No online payment charged now</span>
                </div>
                <div className="sd-radio-group" role="radiogroup" aria-label="Payment method">
                  {PAYMENT_METHODS.map((pm) => {
                    const checked = paymentMethod === pm.id;
                    return (
                      <div
                        key={pm.id}
                        className={`sd-radio-card-wrap ${checked ? 'is-selected' : ''}`}
                      >
                        <label className="sd-radio-card-header">
                          <input
                            type="radio"
                            name="paymentMethod"
                            value={pm.id}
                            checked={checked}
                            onChange={() => setPaymentMethod(pm.id)}
                          />
                          <span className="sd-radio-dot" aria-hidden="true" />
                          <strong>{pm.label}</strong>
                        </label>
                        {checked && <p className="sd-radio-card-body">{pm.description}</p>}
                      </div>
                    );
                  })}
                </div>
              </section>

              {turnstileSiteKey && (
                <div className="sd-turnstile-wrap" ref={turnstileContainerRef} />
              )}

              <button
                type="submit"
                className="sd-checkout-submit"
                disabled={submitting}
              >
                {submitting ? 'Placing your order…' : `Complete order · ${formatBdt(totalAmount)}`}
              </button>

              <div className="sd-checkout-footer-links">
                <Link href="/pages/returns">Returns &amp; exchanges</Link>
                <Link href="/pages/shipping">Shipping policy</Link>
              </div>
            </form>

            <aside className="sd-checkout-summary" aria-label="Order summary">
              <div className="sd-summary-items">
                {cart.lines.nodes.map((line) => (
                  <div className="sd-summary-item" key={line.id}>
                    <div className="sd-summary-thumb">
                      {line.merchandise.image ? (
                        <img
                          src={line.merchandise.image.url}
                          alt={line.merchandise.image.altText || line.merchandise.product.title}
                        />
                      ) : (
                        <span>SD</span>
                      )}
                      <span className="sd-summary-qty">{line.quantity}</span>
                    </div>
                    <div className="sd-summary-meta">
                      <strong>{line.merchandise.product.title}</strong>
                      {line.merchandise.title !== 'Default Title' && (
                        <small>{line.merchandise.title}</small>
                      )}
                    </div>
                    <span className="sd-summary-price">
                      {formatBdt(Number(line.cost.totalAmount.amount))}
                    </span>
                  </div>
                ))}
              </div>

              <div className="sd-discount-box">
                <div className="sd-discount-row">
                  <label htmlFor="co-discount" className="sr-only">
                    Discount code
                  </label>
                  <input
                    id="co-discount"
                    type="text"
                    placeholder="Discount code"
                    value={discountInput}
                    disabled={discountBusy}
                    onChange={(e) => {
                      setDiscountInput(e.target.value);
                      if (discountError) setDiscountError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (discountInput.trim()) void applyDiscountCode(discountInput);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="sd-discount-btn"
                    disabled={discountBusy || !discountInput.trim()}
                    onClick={() => void applyDiscountCode(discountInput)}
                  >
                    {discountBusy ? '…' : 'Apply'}
                  </button>
                </div>
                {discountError && <p className="sd-discount-error">{discountError}</p>}
                {appliedDiscountCode && (
                  <div className="sd-discount-applied">
                    <span>
                      Code <strong>{appliedDiscountCode}</strong> applied
                    </span>
                    <button
                      type="button"
                      disabled={discountBusy}
                      aria-label={`Remove discount code ${appliedDiscountCode}`}
                      onClick={() => void applyDiscountCode('')}
                    >
                      ✕
                    </button>
                  </div>
                )}
              </div>

              <div className="sd-summary-totals">
                <div className="sd-summary-row">
                  <span>Subtotal</span>
                  <span>{formatBdt(subtotalAmount)}</span>
                </div>
                {discountAmount > 0 && (
                  <div className="sd-summary-row sd-summary-discount">
                    <span>
                      Discount{appliedDiscountCode ? ` (${appliedDiscountCode})` : ''}
                    </span>
                    <span>−{formatBdt(discountAmount)}</span>
                  </div>
                )}
                <div className="sd-summary-row">
                  <span>Shipping</span>
                  <span>
                    {selectedShipping.fee === 0 ? 'FREE' : formatBdt(selectedShipping.fee)}
                  </span>
                </div>
                <div className="sd-summary-row sd-summary-total">
                  <span>Total</span>
                  <span>
                    <small>{currency}</small> {formatBdt(totalAmount)}
                  </span>
                </div>
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
