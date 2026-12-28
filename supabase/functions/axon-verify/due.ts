// Which account emails are still owed. Kept apart from the function itself so it can be tested.

export interface DueRow {
  id: string;
  user_id: string | null;
  created_at: string;
  ends_at: string | null;
  lifted_at: string | null;
  lifted_note: string;
  emailed_at: string | null;
  emailed_lifted_at: string | null;
}

export interface Due {
  id: string;
  event: 'imposed' | 'lifted';
  /** True when the action simply ran out, so nobody pressed a button for it. */
  ran_out: boolean;
}

/** An email is retried or sent late only this long, so switching this on never mails old history. */
export const DUE_WINDOW_MS = 3 * 86400000;

const live = (r: DueRow, now: number) => !r.lifted_at && (!r.ends_at || Date.parse(r.ends_at) > now);

export function dueEmails(rows: DueRow[], now: number): Due[] {
  const recent = (iso: string | null) => !!iso && Date.parse(iso) <= now && now - Date.parse(iso) <= DUE_WINDOW_MS;
  const locked = new Set(rows.filter((r) => live(r, now)).map((r) => r.user_id));
  const out: Due[] = [];
  for (const r of rows) {
    if (!r.user_id) continue;
    if (live(r, now)) {
      if (!r.emailed_at && recent(r.created_at)) out.push({ id: r.id, event: 'imposed', ran_out: false });
      continue;
    }
    // "open again" is only true when nothing else is still holding the account
    if (r.emailed_lifted_at || locked.has(r.user_id) || /^Replaced by/i.test(r.lifted_note)) continue;
    const ranOut = !r.lifted_at;
    if (recent(r.lifted_at ?? r.ends_at)) out.push({ id: r.id, event: 'lifted', ran_out: ranOut });
  }
  return out;
}
