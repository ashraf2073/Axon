// Pure helpers for shopping inside a shop. No network here, so they are tested directly.

/**
 * A phone number as digits with the country code, or null when it cannot be a phone number.
 * "0712 345 678", "+254 712 345 678" and "712345678" are all 254712345678 (Kenya is the default).
 */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let d = raw.replace(/[^0-9]/g, '');
  if (!d) return null;
  if (raw.trim().startsWith('+') || raw.trim().startsWith('00')) {
    if (raw.trim().startsWith('00')) d = d.slice(2);
  } else if (d.startsWith('0') && d.length === 10) {
    d = '254' + d.slice(1);
  } else if (d.length === 9 && /^[17]/.test(d)) {
    d = '254' + d;
  }
  return /^[0-9]{9,15}$/.test(d) ? d : null;
}

/** The private sign-in address of one visit. It never receives mail. */
export function visitAddress(mailbox: string, random: string): string {
  const at = mailbox.lastIndexOf('@');
  if (at < 1) throw new Error('The sender address is not valid');
  const local = mailbox.slice(0, at).split('+')[0];
  return `${local}+v${random.replace(/[^a-z0-9]/gi, '')}${mailbox.slice(at)}`.toLowerCase();
}

export interface Visit {
  name: string;
  phone: string;
  email: string;
}

/** Checks what the shopper typed. Returns the cleaned entry, or the sentence to show them. */
export function checkVisit(body: Record<string, unknown>): { ok: true; visit: Visit } | { ok: false; error: string } {
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (name.split(' ').filter(Boolean).length < 2) return { ok: false, error: 'Enter your first and last name.' };
  if (name.length > 80) return { ok: false, error: 'That name is too long.' };
  const digits = normalizePhone(body.phone);
  if (!digits) return { ok: false, error: 'Enter your phone number.' };
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 200 || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i.test(email)) {
    return { ok: false, error: 'Enter your email address. Your receipt is sent there.' };
  }
  return { ok: true, visit: { name, phone: `+${digits}`, email } };
}
