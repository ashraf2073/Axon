/**
 * Picks the transaction code and amount out of a pasted M-Pesa (or similar) message. Only these two
 * are kept: the rest of the message, including the balance, never leaves the phone.
 */
export function parsePayment(text: string): { code: string | null; amount: number | null } {
  const code = text.match(/\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{10}\b/)?.[0] ?? null;
  const money = text.match(/\bKsh\.?\s?([\d,]+(?:\.\d{1,2})?)/i);
  const amount = money ? Number(money[1].replace(/,/g, '')) : 0;
  return { code, amount: amount > 0 ? amount : null };
}

export const looksLikeMessage = (text: string) => text.trim().length > 30 && /\s/.test(text.trim());

/** What a buyer says they paid. */
export interface Claim {
  code: string;
  amount: string;
  name: string;
}

export const claimCode = (c: Claim) => c.code.replace(/[^a-z0-9]/gi, '').toUpperCase();
export const claimAmount = (c: Claim) => Number(c.amount.replace(/,/g, '').trim());

/** Why a payment claim cannot be sent yet, or null when it can. */
export function claimProblem(c: Claim): string | null {
  const code = claimCode(c);
  if (code.length < 8 || code.length > 30 || !/\d/.test(code)) return 'Enter the transaction code from your payment message.';
  if (!(claimAmount(c) > 0)) return 'Enter the amount you paid.';
  if (c.name.trim().length < 2) return 'Enter the name you paid with.';
  return null;
}
