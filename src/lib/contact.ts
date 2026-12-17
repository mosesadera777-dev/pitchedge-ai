/** Optional operator contact shown on the legal pages (CONTACT_EMAIL env var). */
export function getContactEmail(): string | null {
  const raw = process.env.CONTACT_EMAIL?.trim();
  return raw && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(raw) && raw.length <= 254 ? raw : null;
}
