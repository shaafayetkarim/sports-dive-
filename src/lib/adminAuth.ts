import 'server-only';
import crypto from 'crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

export const ADMIN_COOKIE_NAME = 'sportswear_admin_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function cleanEnvValue(value: string | undefined): string {
  if (!value) return '';
  let v = value.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1);
  }
  return v;
}

function getAdminCredentials() {
  const username = cleanEnvValue(process.env.ADMIN_USERNAME || process.env.adminusername);
  const password = cleanEnvValue(process.env.ADMIN_PASSWORD || process.env.pass);
  const rawSecret = cleanEnvValue(process.env.ADMIN_SESSION_SECRET);
  const secret = rawSecret || (password ? sha256(`sd-session:${password}`) : '');
  return { username, password, secret };
}

export function isAdminAuthConfigured(): boolean {
  const { username, password } = getAdminCredentials();
  return Boolean(username && password);
}

function sha256(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    // Compare dummy equal-length buffer to keep timing constant
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyAdminCredentials(username: string, password: string): boolean {
  const creds = getAdminCredentials();
  if (!creds.username || !creds.password) return false;
  const userOk = safeEqual(username.trim(), creds.username);
  const passOk = safeEqual(password, creds.password);
  return userOk && passOk;
}

function signPayload(payloadB64: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

export function createAdminSessionToken(username: string): string {
  const { secret } = getAdminCredentials();
  if (!secret) throw new Error('Admin auth is not configured.');
  const payload = {
    u: username,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64, secret);
  return `${payloadB64}.${sig}`;
}

export function verifyAdminSessionToken(token: string | undefined): { username: string } | null {
  if (!token) return null;
  const { secret, username: expectedUser } = getAdminCredentials();
  if (!secret || !expectedUser) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = signPayload(payloadB64, secret);
  if (!safeEqual(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      u?: string;
      exp?: number;
    };
    if (!parsed.u || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (!safeEqual(parsed.u, expectedUser)) return null;
    return { username: parsed.u };
  } catch {
    return null;
  }
}

export async function getAdminSession(): Promise<{ username: string } | null> {
  const jar = await cookies();
  const token = jar.get(ADMIN_COOKIE_NAME)?.value;
  return verifyAdminSessionToken(token);
}

export async function requireAdminApi(): Promise<
  { session: { username: string }; error?: never } | { session?: never; error: NextResponse }
> {
  const session = await getAdminSession();
  if (!session) {
    return {
      error: NextResponse.json(
        { error: 'Unauthorized. Please sign in to the admin dashboard.' },
        { status: 401, headers: { 'Cache-Control': 'no-store, private' } },
      ),
    };
  }
  return { session };
}

export function verifyCronSecret(request: Request): boolean {
  const expected = cleanEnvValue(process.env.CRON_SECRET);
  if (!expected) return false;
  const authHeader = request.headers.get('authorization');
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const customHeader = request.headers.get('x-cron-secret')?.trim() || '';
  const provided = bearer || customHeader;
  if (!provided) return false;
  return safeEqual(provided, expected);
}
