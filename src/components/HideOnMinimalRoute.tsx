'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';

export function isMinimalRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return pathname.startsWith('/checkout') || pathname.startsWith('/admin');
}

export function HideOnMinimalRoute({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (isMinimalRoute(pathname)) return null;
  return <>{children}</>;
}
