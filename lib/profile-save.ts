import {preparaAnagrafica} from './anagrafica';
import {isDirty,snapshot,type Snapshot} from './dirty-navigation';
type Editor={save:()=>Promise<boolean>;baseline:Snapshot};
const editors=new WeakMap<HTMLFormElement,Editor>();
const pending=new WeakSet<Element>();
export function registerEditor(form:HTMLFormElement,save:Editor['save']){
 preparaAnagrafica(form);
 editors.set(form,{save,baseline:snapshot(form)});
 return ()=>{editors.delete(form);};
}
export function savedEditor(form:HTMLFormElement){
 const editor=editors.get(form);
 if(editor)editor.baseline=snapshot(form);
}
export function canSave(form:HTMLFormElement){return editors.has(form);}
export async function saveProfileGroup(group:Element,scope?:HTMLFormElement[]){
 if(pending.has(group))return 'error';
 pending.add(group);
 group.dispatchEvent(new CustomEvent('sc:saving',{detail:true}));
 try{
  const forms=scope??Array.from(group.querySelectorAll<HTMLFormElement>('form[data-profile-editor]'));
  const changed=forms.filter(f=>{const e=editors.get(f);return e&&isDirty(f,e.baseline);});
  if(!changed.length)return 'clean';
  for(const form of changed){
   const invalid=form.querySelector<HTMLElement>('input:invalid,select:invalid,textarea:invalid');
   if(invalid){
    for(let el=invalid.parentElement;el;el=el.parentElement)if(el instanceof HTMLDetailsElement)el.open=true;
    form.reportValidity();invalid.focus();return 'error';
   }
  }
  for(const form of changed){
   const editor=editors.get(form);
   if(!editor||!form.isConnected||!await editor.save())return 'error';
  }
  // Anche durante due azioni successive l'utente può aver iniziato una nuova modifica.
  return Array.from(group.querySelectorAll<HTMLFormElement>('form[data-profile-editor]')).some(f=>{
   const e=editors.get(f);return e&&isDirty(f,e.baseline);
  })?'error':'saved';
 }finally{
  pending.delete(group);
  group.dispatchEvent(new CustomEvent('sc:saving',{detail:false}));
 }
}
