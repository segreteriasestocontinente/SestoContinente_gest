import 'server-only';
import { cache } from 'react';
import { cdaClient, UUID, type Call, type Page } from './cda-beta';
import type { Register } from './admissions';

export const register = cache(async (): Promise<Register | null> => {
  if (process.env.CDA_V14_BETA !== '1') return null;
  try {
    const call = await cdaClient(),
      r = await call('coda_ammissioni', { vista: 'quadro' });
    if (
      !Array.isArray(r.posizioni) ||
      !Array.isArray(r.sedute) ||
      typeof r.oggi !== 'string' ||
      ![...r.posizioni, ...r.sedute].every((x) => x && UUID.test(x.id))
    )
      return null;
    return r as Register;
  } catch {
    return null;
  }
});
export async function fullPage(call: Call, op: string, args: Record<string, string> = {}): Promise<Page> {
  const items: Page['items'] = [];
  for (let page = 1; page <= 4000; page++) {
    const r = await call(op, { ...args, page });
    if (!Array.isArray(r.items) || typeof r.more !== 'boolean' || page !== r.page) throw Error('Elenco incompleto');
    items.push(...r.items);
    if (!r.more) return { items, more: false, page: 1 };
  }
  throw Error('Archivio troppo ampio');
}
