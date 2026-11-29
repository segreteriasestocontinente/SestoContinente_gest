'use server';
import {requireAdmin} from '@/lib/security';
import {publishPrivacy} from '@/lib/legal-documents';
import {revalidatePath} from 'next/cache';
export async function publishAction(form:FormData){
 await requireAdmin();
 const title=String(form.get('titolo')??'').trim(),body=String(form.get('testo')??'').trim(),expected=String(form.get('versione_attesa')??'');
 if(form.get('conferma')!=='on'||title.length<3||title.length>160||body.length<200||body.length>40000)return {error:'Controlla titolo, testo e conferma esplicita.'};
 try{await publishPrivacy(title,body,expected);}catch{return {error:'Pubblicazione non riuscita: controlla il contenuto o ricarica la versione corrente. La versione precedente resta disponibile.'};}
 for(const path of ['/gestionale/amministrazione-dati/statuto-privacy','/informativa-privacy','/registrati','/richiesta/nuova'])revalidatePath(path);
}
