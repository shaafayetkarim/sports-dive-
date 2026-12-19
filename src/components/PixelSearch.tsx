'use client';

import { useEffect, useRef } from 'react';
import { fbPixelEvent, getPixelContentIds } from './MetaPixel';

export function PixelSearch({
  query,
  contentIds,
}: {
  query: string;
  contentIds?: string[];
}) {
  const lastSearchKeyRef = useRef<string | null>(null);
  const contentKey = (contentIds || []).join(',');

  useEffect(() => {
    if (!query) return;
    const key = `${query}::${contentKey}`;
    if (lastSearchKeyRef.current === key) return;
    lastSearchKeyRef.current = key;

    const cleanIds = contentIds ? getPixelContentIds(...contentIds) : undefined;
    fbPixelEvent('Search', {
      search_string: query,
      content_type: 'product',
      ...(cleanIds && cleanIds.length > 0 ? { content_ids: cleanIds } : {}),
    });
  }, [query, contentKey, contentIds]);

  return null;
}

