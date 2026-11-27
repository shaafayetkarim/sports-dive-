'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useCart } from './CartProvider';
import { fbPixelEvent, extractId, getPixelContentIds } from './MetaPixel';
import type { Product, Variant } from '@/lib/types';

interface AddToBagButtonProps {
  product: Product;
}

export function AddToBagButton({ product }: AddToBagButtonProps) {
  const { run, busy } = useCart();
  const [showSizes, setShowSizes] = useState(false);
  const [addingVariantId, setAddingVariantId] = useState<string | null>(null);
  const [justAdded, setJustAdded] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const variants = product.variants?.nodes || [];
  const availableVariants = variants.filter((v) => v.availableForSale);

  // If product is entirely sold out
  if (!product.availableForSale || (variants.length > 0 && availableVariants.length === 0)) {
    return (
      <div className="card-add-wrap">
        <button type="button" className="card-add-btn disabled" disabled>
          SOLD OUT
        </button>
      </div>
    );
  }

  const handleAddToCart = async (variant: Variant) => {
    if (busy || addingVariantId) return;
    setAddingVariantId(variant.id);
    setErrorMsg(null);

    const success = await run({ action: 'add', variantId: variant.id, quantity: 1 });
    setAddingVariantId(null);

    if (success) {
      setJustAdded(true);
      setShowSizes(false);

      const activeId = variant.id || product.id;
      const cleanId = extractId(activeId);
      const itemPrice = Number(variant.price?.amount || product.priceRange.minVariantPrice.amount);

      fbPixelEvent('AddToCart', {
        content_name: product.title,
        content_ids: getPixelContentIds(variant.id, product.id),
        content_type: 'product',
        contents: [
          {
            id: cleanId,
            quantity: 1,
            item_price: itemPrice,
          },
        ],
        value: itemPrice,
        currency: variant.price?.currencyCode || product.priceRange.minVariantPrice.currencyCode,
      });

      setTimeout(() => {
        setJustAdded(false);
      }, 2500);
    } else {
      setErrorMsg('Could not add to bag');
      setTimeout(() => setErrorMsg(null), 3000);
    }
  };

  const handleMainButtonClick = () => {
    // If only 1 variant exists or only 1 variant available
    if (variants.length <= 1) {
      const target = availableVariants[0] || variants[0];
      if (target) {
        void handleAddToCart(target);
      }
    } else {
      setShowSizes((prev) => !prev);
    }
  };

  if (justAdded) {
    return (
      <div className="card-add-wrap">
        <div className="card-add-success">
          <span className="card-add-success-text">ADDED TO BAG ✓</span>
          <Link href="/cart" className="card-view-bag-link">
            VIEW BAG →
          </Link>
        </div>
      </div>
    );
  }

  if (showSizes && variants.length > 1) {
    return (
      <div className="card-add-wrap">
        <div className="card-size-selector">
          <div className="card-size-header">
            <span className="card-size-prompt">SELECT SIZE</span>
            <button
              type="button"
              className="card-size-close"
              onClick={() => setShowSizes(false)}
              aria-label="Cancel size selection"
            >
              ✕
            </button>
          </div>
          <div className="card-size-pills">
            {variants.map((v) => {
              const sizeOption = v.selectedOptions?.find((o) => /size/i.test(o.name))?.value;
              const label = sizeOption || v.title.replace(/Default Title/i, 'ONE SIZE');
              const isAdding = addingVariantId === v.id;

              return (
                <button
                  key={v.id}
                  type="button"
                  disabled={!v.availableForSale || busy || Boolean(addingVariantId)}
                  className={`card-size-pill ${!v.availableForSale ? 'out-of-stock' : ''} ${isAdding ? 'loading' : ''}`}
                  onClick={() => handleAddToCart(v)}
                  title={v.availableForSale ? `Select ${label}` : `${label} - Sold out`}
                >
                  {isAdding ? '…' : label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  const isSingleAdding = addingVariantId !== null;

  return (
    <div className="card-add-wrap">
      <button
        type="button"
        className={`card-add-btn ${isSingleAdding ? 'loading' : ''}`}
        onClick={handleMainButtonClick}
        disabled={busy || isSingleAdding}
      >
        {isSingleAdding ? 'ADDING…' : 'ADD TO BAG ↗'}
      </button>
      {errorMsg && <span className="card-add-error">{errorMsg}</span>}
    </div>
  );
}
