import { requireAdmin } from '@/lib/security';
import { UUID } from '@/lib/cda-beta';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const { user, supabase } = await requireAdmin();
  const p = new URL(request.url).searchParams,
    id = p.get('id'),
    format = p.get('formato');
  if (process.env.CDA_V14_BETA !== '1' || !id || !UUID.test(id) || (format !== 'pdf' && format !== 'docx'))
    return new Response(null, { status: 404 });
  const { data } = await supabase
    .from('cda_simulazioni')
    .select('pdf,word')
    .eq('id', id)
    .eq('autore', user.id)
    .maybeSingle();
  if (!data?.pdf || !data.word) return new Response('Versione di prova non disponibile.', { status: 404 });
  const pdf = format === 'pdf';
  return new Response(new Uint8Array(Buffer.from(pdf ? data.pdf : data.word, 'base64')), {
    headers: {
      'Content-Type': pdf
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition':
        (pdf && p.get('inline') === '1' ? 'inline' : 'attachment') +
        '; filename="COLLAUDO-verbale-' +
        id.slice(0, 8) +
        '.' +
        format +
        '"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
