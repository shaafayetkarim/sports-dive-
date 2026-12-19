import { NextResponse, type NextRequest } from 'next/server';

const FBC_MAX_AGE_SECONDS = 60 * 60 * 24 * 90; // 90 days

export function proxy(request: NextRequest) {
  const fbclid = request.nextUrl.searchParams.get('fbclid');
  if (!fbclid) {
    return NextResponse.next();
  }

  const existingFbc = request.cookies.get('_fbc')?.value || '';
  const existingFbclid = existingFbc.split('.').slice(3).join('.');

  // Only update _fbc when missing or when fbclid changed; preserve exact fbclid casing
  if (existingFbc && existingFbclid === fbclid) {
    return NextResponse.next();
  }

  const fbcValue = `fb.1.${Date.now()}.${fbclid}`;
  const response = NextResponse.next();
  response.cookies.set('_fbc', fbcValue, {
    maxAge: FBC_MAX_AGE_SECONDS,
    path: '/',
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    httpOnly: false, // Meta Pixel also reads _fbc in browser
  });
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2|mp4|MP4)$).*)'],
};
