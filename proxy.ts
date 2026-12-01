import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return NextResponse.next({ request });
  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() { return request.cookies.getAll(); },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        const previous=response;
        response = NextResponse.next({ request });
        // Preserve cookies from earlier writes during the same request.
        previous.cookies.getAll().forEach(cookie=>response.cookies.set(cookie));
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        // SSR >= 0.10 supplies anti-cache headers when refreshing a session.
        // Never allow a response carrying updated auth cookies to enter a shared cache.
        if(headers)Object.entries(headers).forEach(([name,value])=>response.headers.set(name,value));
        response.headers.set('Cache-Control','private, no-store');
      },
    },
  });
  // Valida e rinnova eventuali token; l'autorizzazione è nelle pagine e nelle policy SQL.
  await supabase.auth.getUser();
  return response;
}
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|webp)$).*)'] };
