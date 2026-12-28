// Lista positiva. I nomi degli enti, gli account e i campi tecnici non sono anagrafiche.
const fields=new Set(['nome','cognome','nome_tutore','cognome_tutore','cittadinanza','emergenza_nome','nominativo',
 'luogo_nascita','provincia_nascita','stato_nascita','codice_fiscale','indirizzo','civico','cap','comune',
 'provincia_residenza','stato_residenza','localita','frazione']);
export function normalizzaDato(key:string,value:string,typing=false){
 if(!fields.has(key))return value;
 const upper=value.normalize('NFC').toLocaleUpperCase('it-IT');
 if(key==='codice_fiscale'||key.startsWith('provincia_'))return upper.replace(/\s+/gu,'');
 const text=upper.replace(/\s+/gu,' ').trimStart();
 return typing?text:text.trimEnd();
}
export function normalizzaForm(form:FormData){
 for(const key of fields){
  const value=form.get(key);
  if(typeof value==='string')form.set(key,normalizzaDato(key,value));
 }
}
export function campoPersonale(input:HTMLInputElement){
 return fields.has(input.name)&&input.type==='text'&&Boolean(input.form?.querySelector('[name="cognome"],[name="emergenza_nome"],[name="provincia_residenza"],[name="nome_tutore"]'));
}
export function formattaInput(input:HTMLInputElement,typing=true){
 if(!campoPersonale(input))return;
 const original=input.value,format=(s:string)=>normalizzaDato(input.name,s,typing);
 const value=format(original);
 if(original===value)return;
 const start=input.selectionStart,end=input.selectionEnd,direction=input.selectionDirection;
 input.value=value;
 if(start!==null&&end!==null&&input===document.activeElement)
  input.setSelectionRange(format(original.slice(0,start)).length,format(original.slice(0,end)).length,direction??'none');
}

export function preparaAnagrafica(form:HTMLFormElement){
 for(const el of form.querySelectorAll('input'))if(campoPersonale(el)){
  el.autocapitalize='characters';formattaInput(el,false);el.defaultValue=el.value;
 }
}
