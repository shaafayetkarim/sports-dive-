'use client';
import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import type { Image } from '@/lib/types';
import { Icon } from './Icons';

export function ProductGallery({ images, title }: { images: Image[]; title: string }) {
  const [active, setActive] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const handlePrev = useCallback(() => {
    setActive((prev) => (prev === 0 ? images.length - 1 : prev - 1));
  }, [images.length]);

  const handleNext = useCallback(() => {
    setActive((prev) => (prev === images.length - 1 ? 0 : prev + 1));
  }, [images.length]);

  useEffect(() => {
    if (!fullscreen) return;

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullscreen(false);
      } else if (e.key === 'ArrowLeft') {
        handlePrev();
      } else if (e.key === 'ArrowRight') {
        handleNext();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [fullscreen, handlePrev, handleNext]);

  const openFullscreen = () => {
    // Only allow full picture view on mobile
    if (typeof window !== 'undefined' && window.innerWidth <= 768) {
      setFullscreen(true);
    }
  };

  const currentImage = images[active];

  const lightbox = fullscreen && currentImage && (
    <div
      className="gallery-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="Full size product picture"
      onClick={() => setFullscreen(false)}
    >
      <div className="lightbox-header" onClick={(e) => e.stopPropagation()}>
        <span className="lightbox-title">
          {title} {images.length > 1 && <small>({active + 1} of {images.length})</small>}
        </span>
        <button
          type="button"
          className="lightbox-close-btn"
          onClick={() => setFullscreen(false)}
          aria-label="Close full picture"
        >
          <Icon name="close" />
        </button>
      </div>

      <div className="lightbox-content" onClick={(e) => e.stopPropagation()}>
        {images.length > 1 && (
          <button
            type="button"
            className="lightbox-nav-btn prev"
            onClick={handlePrev}
            aria-label="Previous image"
          >
            ‹
          </button>
        )}

        <div className="lightbox-image-wrap">
          <img
            src={currentImage.url}
            alt={currentImage.altText || title}
            className="lightbox-image"
          />
        </div>

        {images.length > 1 && (
          <button
            type="button"
            className="lightbox-nav-btn next"
            onClick={handleNext}
            aria-label="Next image"
          >
            ›
          </button>
        )}
      </div>

      {images.length > 1 && (
        <div className="lightbox-thumbs" onClick={(e) => e.stopPropagation()}>
          {images.map((img, i) => (
            <button
              key={`lb-${img.url}-${i}`}
              type="button"
              className={active === i ? 'selected' : ''}
              onClick={() => setActive(i)}
              aria-label={`Show image ${i + 1}`}
            >
              <img src={img.url} alt="" />
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="product-gallery">
      <div className="gallery-main">
        {currentImage ? (
          <>
            <img
              src={currentImage.url}
              alt={currentImage.altText || title}
              onClick={openFullscreen}
              className="gallery-main-img"
            />
            <button
              type="button"
              className="gallery-expand-btn"
              onClick={openFullscreen}
              aria-label="See full picture"
              title="See full picture"
            >
              <Icon name="expand" />
              <span>SEE FULL PICTURE</span>
            </button>
          </>
        ) : (
          <div className="no-image">{title}</div>
        )}
      </div>
      {images.length > 1 && (
        <div className="gallery-thumbs">
          {images.map((img, i) => (
            <button
              key={`${img.url}-${i}`}
              aria-label={`View image ${i + 1}`}
              aria-pressed={active === i}
              onClick={() => setActive(i)}
            >
              <img src={img.url} alt="" />
            </button>
          ))}
        </div>
      )}

      {mounted && typeof document !== 'undefined' && lightbox
        ? createPortal(lightbox, document.body)
        : null}
    </div>
  );
}
