import type { Metadata } from 'next';
import Link from 'next/link';
import { PixelLead } from '@/components/PixelLead';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Order Received',
  robots: { index: false, follow: false },
};

export default async function ThankYouPage({
  searchParams,
}: {
  searchParams: Promise<{ o?: string; e?: string; v?: string; c?: string }>;
}) {
  const params = await searchParams;
  const orderNumber = typeof params.o === 'string' && /^\d+$/.test(params.o) ? params.o : '';
  const eventId = typeof params.e === 'string' ? params.e.slice(0, 80) : undefined;
  const numericValue =
    typeof params.v === 'string' && Number.isFinite(Number(params.v))
      ? Number(params.v)
      : undefined;
  const currency =
    typeof params.c === 'string' && /^[A-Z]{3}$/.test(params.c) ? params.c : 'BDT';

  return (
    <section className="thankyou-page">
      {orderNumber && (
        <PixelLead
          orderNumber={orderNumber}
          eventId={eventId}
          value={numericValue}
          currency={currency}
        />
      )}
      <div className="thankyou-card">
        <p className="eyebrow">ORDER RECEIVED</p>
        <h1>{orderNumber ? `Thank you! Order #${orderNumber}` : 'Thank you for your order!'}</h1>
        <p className="thankyou-lead">
          Your order is currently <strong>pending phone confirmation</strong>. One of our team
          members will call you shortly to verify your delivery details and confirm dispatch.
        </p>
        <div className="thankyou-steps">
          <div>
            <strong>1. Phone Verification</strong>
            <p>Keep your phone nearby — we usually call within business hours.</p>
          </div>
          <div>
            <strong>2. Dispatch</strong>
            <p>Once confirmed by phone, your order is packed and handed to our delivery partner.</p>
          </div>
        </div>
        <div className="thankyou-actions">
          <Link className="button" href="/collections/all-products">
            CONTINUE SHOPPING ↗
          </Link>
          <a
            className="text-link"
            href={`https://wa.me/8801763572148?text=${encodeURIComponent(
              orderNumber
                ? `Hi SportsDive, I just placed Order #${orderNumber} and have a question.`
                : 'Hi SportsDive, I have a question about my order.',
            )}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Need help? Chat on WhatsApp ↗
          </a>
        </div>
      </div>
    </section>
  );
}
