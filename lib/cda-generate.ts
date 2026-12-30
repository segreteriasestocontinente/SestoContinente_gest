import 'server-only';
import { createHmac } from 'node:crypto';
import { cdaDocumentClient, UUID, str } from '@/lib/cda-beta';
import { renderCdaPair, modelHash, hash } from '@/lib/cda-beta-docs';
const sha = (v: unknown) => {
  if (typeof v !== 'string' || !/^[a-f0-9]{64}$/.test(v)) throw new Error('Impronta non valida');
  return v;
};
export function sign(parts: string[]) {
  const key = process.env.CDA_V14_GUIDED_RENDER_KEY ?? process.env.CDA_V14_RENDER_KEY ?? '';
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Generatore non configurato');
  return createHmac('sha256', Buffer.from(key, 'hex')).update(parts.join('|'), 'utf8').digest('hex');
}
export const size = (b: Buffer) => {
  if (b.length < 1 || b.length > 1048576) throw new Error('Dimensione documentale non supportata');
  return b;
};
export async function generateVersion(sid: string, id: string, previous: string, nota: string) {
  if (!UUID.test(sid) || !UUID.test(id) || typeof nota !== 'string' || nota.length > 2000)
    throw Error('Documento non valido');
  const call = await cdaDocumentClient();
  // Validate configuration before reserving an immutable version.
  sign(['configuration-check']);
  if (previous && !UUID.test(previous)) throw new Error('Precedente non valido');
  const v = await call('prenota', { id, seduta_id: sid, precedente_id: previous, nota });
  if (str(v, 'id') !== id || str(v, 'seduta_id') !== sid || v.modello_sha256 !== modelHash(v.fonte, v.modello_sha256))
    throw new Error('Prenotazione incompatibile');
  if (v.stato !== 'verificata_lab') {
    if (v.stato !== 'prenotata' || typeof v.versione !== 'number') throw new Error('Versione non generabile');
    const sourceHash = sha(v.fonte_sha256),
      rendererHash = modelHash(v.fonte, v.modello_sha256),
      { pdf, docx } = await renderCdaPair(v.fonte, { kind: 'versione', version: v.versione, sourceHash, rendererHash });
    size(pdf);
    size(docx);
    const proof = sign(['cda-beta-pair-v1', id, sourceHash, rendererHash, hash(docx), hash(pdf)]);
    await call('registra', { id, pdf: pdf.toString('base64'), docx: docx.toString('base64'), proof });
  }
}
