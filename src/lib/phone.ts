export function normalizeBdPhone(input: string): string | null {
  const d = input.replace(/\D/g, '');
  if (d.startsWith('8801') && d.length === 13) return d;
  if (d.startsWith('01') && d.length === 11) return '88' + d;
  if (d.startsWith('1') && d.length === 10) return '880' + d;
  return null;
}

/** Format normalized BD phone (8801XXXXXXXXX) as +8801XXXXXXXXX for tel: links and Shopify. */
export function formatBdPhoneE164(phoneNormalized: string): string {
  return phoneNormalized.startsWith('+') ? phoneNormalized : `+${phoneNormalized}`;
}

/** Mask phone number so full numbers are never logged in plain text. */
export function maskPhoneForLog(input: string): string {
  const d = input.replace(/\D/g, '');
  if (d.length <= 4) return '****';
  return `${d.slice(0, 4)}***${d.slice(-2)}`;
}
