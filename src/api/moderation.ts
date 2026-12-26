import { check } from '../lib/errors';
import { supabase } from '../lib/supabase';
import type { MyStanding } from '../types';

/** How the signed-in person's account stands: fine, restricted, suspended or banned, and why. */
export async function myStanding(): Promise<MyStanding> {
  const res = await supabase.rpc('axon_my_standing');
  const data = check(res) as MyStanding | null;
  return data && typeof data.standing === 'string' ? { standing: data.standing, sanctions: data.sanctions ?? [] } : { standing: 'good', sanctions: [] };
}

/** Asks the AXON team to look at an action again. */
export async function requestReview(sanctionId: string, message: string): Promise<void> {
  check(await supabase.rpc('axon_appeal_request', { p_sanction: sanctionId, p_message: message }));
}
