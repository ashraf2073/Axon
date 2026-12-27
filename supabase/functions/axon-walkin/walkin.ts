// Pure helpers for the in-shop sign-in. No network here, so they are tested directly.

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

/** The private sign-in address made from the phone number. It never receives mail. */
export function walkinEmail(mailbox: string, phone: string): string {
  const at = mailbox.lastIndexOf('@');
  if (at < 1) throw new Error('The sender address is not valid');
  const local = mailbox.slice(0, at).split('+')[0];
  return `${local}+w${phone}${mailbox.slice(at)}`.toLowerCase();
}

export interface Entry {
  phone: string;
  name: string;
  password: string;
}

/**
 * After a shop gave a temporary password, the customer chooses their own. Returns the new password,
 * null when none was sent yet (the app then asks for one), or the sentence to show them.
 */
export function checkNewPassword(
  body: Record<string, unknown>,
  current: string,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (body.new_password === undefined || body.new_password === null || body.new_password === '') return { ok: true, value: null };
  const next = typeof body.new_password === 'string' ? body.new_password : '';
  if (next.length < 6) return { ok: false, error: 'Your new password needs at least 6 characters.' };
  if (next.length > 64) return { ok: false, error: 'That password is too long.' };
  if (next === current) return { ok: false, error: 'Choose a new password that is different from the temporary one.' };
  return { ok: true, value: next };
}

/** Checks what the person typed. Returns the cleaned entry, or the sentence to show them. */
export function checkEntry(body: Record<string, unknown>): { ok: true; entry: Entry } | { ok: false; error: string } {
  const phone = normalizePhone(body.phone);
  if (!phone) return { ok: false, error: 'Enter your phone number, for example 0712 345 678.' };
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 2) return { ok: false, error: 'Enter your name.' };
  if (name.length > 80) return { ok: false, error: 'That name is too long.' };
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < 6) return { ok: false, error: 'Your password needs at least 6 characters.' };
  if (password.length > 64) return { ok: false, error: 'That password is too long.' };
  return { ok: true, entry: { phone, name, password } };
}
