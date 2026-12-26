export type Lang = 'es' | 'en';
type Said = Readonly<Record<Lang, string>>;
const both = (es: string, en: string): Said => ({ es, en });

export const T = {
  page: both('Keyhole · Consola', 'Keyhole · Console'),
  other: both('English', 'Español'),
  leave: both('Salir', 'Sign out'),
  state: both('{people} personas · periodo {period} · reglas v{version}', '{people} people · period {period} · rules v{version}'),

  who: both('¿Quién eres?', 'Who are you?'),
  who_id: both('Tu nombre de operador', 'Your operator name'),
  who_file: both('Tu llave', 'Your key'),
  who_file_note: both('El archivo que te dio «keyhole identity». Se queda en este navegador.', 'The file “keyhole identity” gave you. It stays in this browser.'),
  who_keep: both('Recordarla en este navegador', 'Remember it in this browser'),
  who_enter: both('Entrar', 'Come in'),
  who_as: both('Entrar como {id}', 'Come in as {id}'),
  who_forget: both('Olvidar esa llave', 'Forget that key'),
  who_none: both('¿Todavía no tienes llave?', 'No key yet?'),
  who_make: both('Crear una aquí', 'Make one here'),
  who_made: both(
    'Lista. La mitad privada no se puede sacar de este navegador, ni tú puedes. Pasa esta otra mitad a quien ya sea operador para que te proponga:',
    'Done. The private half can’t leave this browser, not even you can take it out. Give this other half to someone who is already an operator, so they can propose you:',
  ),
  who_no: both(
    'No te reconoció. Puede ser el nombre, la llave o el reloj de esta computadora: no puede ir más de un minuto atrás ni 5 segundos adelante.',
    'It didn’t recognise you. It may be the name, the key or this computer’s clock: it can’t be more than a minute behind or 5 seconds ahead.',
  ),
  who_wrong_file: both('Ese archivo no es una llave de Keyhole.', 'That file isn’t a Keyhole key.'),
  offline: both('No hay respuesta del servidor.', 'The server isn’t answering.'),

  waiting: both('Esperan a una segunda persona', 'Waiting for a second person'),
  waiting_none: both('Nada pendiente.', 'Nothing pending.'),
  by: both('{who}, hace {time}', '{who}, {time} ago'),
  approve: both('Aprobar', 'Approve'),
  reject: both('Rechazar', 'Reject'),
  withdraw: both('Retirarla', 'Take it back'),
  yours: both('La propusiste tú. La tiene que aprobar otra persona.', 'You proposed it. Someone else has to approve it.'),
  approved: both('Aprobado.', 'Approved.'),
  rejected: both('Descartado.', 'Dropped.'),
  no_change: both('Ninguna llave cambia de precio.', 'No key changes price.'),
  before: both('hoy, al día', 'a day, now'),
  after: both('al día, después', 'a day, after'),
  nothing: both('nada', 'nothing'),
  everyone: both('todas', 'everyone'),
  careful: both('Con esto podría juntar dos versiones del mismo dato: {what}.', 'With this it could put together two versions of the same field: {what}.'),
  whole_policy: both('Ver las reglas completas', 'See the whole rules'),

  keys: both('Llaves, de la más cara a la más barata', 'Keys, dearest first'),
  stolen: both('personas al día, si la roban', 'people a day, if stolen'),
  if_stolen: both('si la roban', 'if stolen'),
  rate: both('{hour} por hora y {total} en {days} días', '{hour} an hour, and {total} in {days} days'),
  sees: both('ve {what}', 'sees {what}'),
  sees_part: both('y a medias {what}', 'and part of {what}'),
  sees_only_part: both('ve a medias {what}', 'sees part of {what}'),
  until: both('termina en {time}', 'ends in {time}'),
  writes: both('Sólo escribe: no puede leer a nadie.', 'It only writes: it can’t read anyone.'),
  stop: both('Detener', 'Stop'),
  stopped: both('Detenida. Para volver a abrirla hacen falta dos personas.', 'Stopped. Opening it again takes two people.'),
  revoke: both('Revocar', 'Revoke'),
  revoke_sure: both('¿Para siempre?', 'For good?'),
  revoked: both('Revocada. Esa llave no vuelve.', 'Revoked. That key isn’t coming back.'),
  reopen: both('Proponer abrirla', 'Propose opening it'),
  is_active: both('Abierta', 'Open'),
  is_ended: both('Terminó', 'Ended'),
  is_asleep: both('Dormida: nadie la usa', 'Asleep: nobody uses it'),
  is_revoked: both('Revocada', 'Revoked'),
  is_frozen_decoy: both('Detenida sola: tocó un señuelo', 'Stopped itself: it touched a decoy'),
  is_frozen_guessing: both('Detenida sola: estaba adivinando', 'Stopped itself: it was guessing'),
  is_frozen_operator: both('Detenida por un operador', 'Stopped by an operator'),

  propose: both('Proponer', 'Propose'),
  propose_send: both('Proponer', 'Propose'),
  proposed: both('Propuesto. Falta que otra persona lo apruebe.', 'Proposed. Someone else has to approve it now.'),
  field_do: both('Qué', 'What'),
  field_id: both('Llave', 'Key'),
  field_new_id: both('Nombre de la llave', 'Name of the key'),
  field_app: both('Aplicación', 'App'),
  field_publicKey: both('Su mitad pública', 'Its public half'),
  field_purposes: both('Para qué', 'What for'),
  field_purposes_note: both('Sin ninguna, la llave sólo puede escribir.', 'With none, the key can only write.'),
  field_purpose: both('Para qué', 'What for'),
  field_days: both('Días', 'Days'),
  field_minutes: both('Minutos', 'Minutes'),
  field_policy: both('Reglas', 'Rules'),
  field_find: both('Quién', 'Who'),
  field_operator: both('Operador', 'Operator'),
  field_name: both('Cómo se llama', 'Their name'),
  bad_json: both('Las reglas no son un JSON válido.', 'The rules aren’t valid JSON.'),

  saw: both('¿Quién vio a esta persona?', 'Who saw this person?'),
  saw_send: both('Buscar', 'Look up'),
  saw_none: both('Nadie la ha visto.', 'Nobody has seen them.'),
  saw_note: both('Esta búsqueda también queda escrita.', 'This search is written down too.'),
  recent: both('Lo último que se hizo aquí', 'The latest from this console'),

  did_proposed: both('{who} propuso: {what}', '{who} proposed: {what}'),
  did_approved: both('{who} aprobó: {what}', '{who} approved: {what}'),
  did_rejected: both('{who} descartó una propuesta', '{who} dropped a proposal'),
  did_refused: both('A {who} no se le aceptó algo que pidió', 'Something {who} asked for wasn’t accepted'),
  did_frozen: both('{who} detuvo {key}', '{who} stopped {key}'),
  did_revoked: both('{who} revocó {key}', '{who} revoked {key}'),
  'did_who-saw': both('{who} preguntó quién vio a alguien', '{who} asked who saw someone'),
  'did_period-closed': both('Se cerró el periodo: {moved} personas cambiaron de llave', 'The period closed: {moved} people changed keys'),
  did_founded: both('Empezó Keyhole', 'Keyhole started'),
} as const;

/** What can be proposed, as it is offered and as it is read back. */
export const ACTIONS: Readonly<Record<string, { readonly offer: Said; readonly say: Said }>> = {
  'key.create': { offer: both('Dar una llave nueva', 'Give out a new key'), say: both('dar a «{app}» la llave {id} por {days} días, para {purposes}', 'give “{app}” the key {id} for {days} days, for {purposes}') },
  'key.renew': { offer: both('Renovar una llave', 'Renew a key'), say: both('renovar {id} por {days} días', 'renew {id} for {days} days') },
  'key.grant': { offer: both('Dar un permiso por unos minutos', 'Allow something for a few minutes'), say: both('dejar que {id} use «{purpose}» por {minutes} minutos', 'let {id} use “{purpose}” for {minutes} minutes') },
  'key.release': { offer: both('Volver a abrir una llave detenida', 'Open a stopped key again'), say: both('volver a abrir {id}', 'open {id} again') },
  policy: { offer: both('Cambiar las reglas', 'Change the rules'), say: both('cambiar las reglas a la versión {version}', 'change the rules to version {version}') },
  'person.erase': { offer: both('Borrar a una persona', 'Erase a person'), say: both('borrar a la persona {ref}', 'erase the person {ref}') },
  'person.decoy': { offer: both('Volver señuelo a alguien inventado', 'Turn someone made up into a decoy'), say: both('volver señuelo a {ref}', 'turn {ref} into a decoy') },
  'operator.add': { offer: both('Sumar a un operador', 'Add an operator'), say: both('que {name} ({id}) sea operador, con la llave {publicKey}', 'make {name} ({id}) an operator, with the key {publicKey}') },
  'operator.remove': { offer: both('Quitar a un operador', 'Remove an operator'), say: both('quitar a {id}', 'remove {id}') },
  'period.close': { offer: both('Cerrar el periodo', 'Close the period'), say: both('cerrar el periodo, para que quien se borró ya no esté ni en los respaldos', 'close the period, so whoever was erased is gone from the backups too') },
};
export const ONLY_WRITES = both('sólo escribir', 'writing only');

/** The gateway answers in English. These are the answers an operator can run into. */
const ANSWERS: Readonly<Record<string, string>> = {
  'someone else has to approve it': 'Lo tiene que aprobar otra persona.',
  'there is no such proposal, or it is more than a day old': 'Esa propuesta ya no existe: alguien la resolvió o pasó más de un día.',
  'whoever proposed it no longer runs this gateway': 'Quien la propuso ya no es operador.',
  'there is no such key': 'Esa llave no existe.',
  'there is no such key, or it was revoked': 'Esa llave no existe o ya se revocó.',
  'there is no such key, or it can’t read': 'Esa llave no existe o no puede leer.',
  'that key is already revoked': 'Esa llave ya estaba revocada.',
  'that id was already used, and ids are never used again': 'Ese nombre ya se usó, y los nombres no se repiten.',
  'id: app: followed by lowercase letters, digits, dots or dashes': 'El nombre va como app:mi-aplicacion, en minúsculas y sin espacios.',
  'id: op: followed by lowercase letters, digits, dots or dashes': 'El nombre va como op:ana, en minúsculas y sin espacios.',
  'publicKey is missing or too long': 'Falta la mitad pública.',
  'publicKey must be an Ed25519 public key: 32 bytes in base64url': 'Esa mitad pública no es válida: son 43 caracteres.',
  'app is missing or too long': 'Falta el nombre de la aplicación.',
  'name is missing or too long': 'Falta cómo se llama.',
  'there is no such person': 'No hay nadie así.',
  'that operator already exists': 'Ese operador ya existe.',
  'someone else already uses that key': 'Esa llave ya es de otro operador.',
  'two have to be left: with one, nothing could be approved': 'Tienen que quedar dos: con uno solo no se podría aprobar nada.',
};
export function answer(text: string, lang: Lang): string {
  if (lang === 'en') return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
  const range = /^(days|minutes) must be from (\d+) to (\d+)$/.exec(text);
  if (range) return `${range[1] === 'days' ? 'Los días' : 'Los minutos'} van de ${range[2]} a ${range[3]}.`;
  const version = /^its version must be (\d+)$/.exec(text);
  if (version) return `Su versión tiene que ser la ${version[1]}.`;
  return ANSWERS[text] ?? text;
}

export const fill = (text: string, values: Readonly<Record<string, unknown>>): string =>
  text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''));

const UNITS = [
  [86_400_000, both('{n} días', '{n} days'), both('1 día', '1 day')],
  [3_600_000, both('{n} horas', '{n} hours'), both('1 hora', '1 hour')],
  [60_000, both('{n} min', '{n} min'), both('1 min', '1 min')],
] as const;
export function span(ms: number, lang: Lang): string {
  for (const [size, many, one] of UNITS) {
    const n = Math.floor(ms / size);
    if (n >= 1) return n === 1 ? one[lang] : fill(many[lang], { n });
  }
  return lang === 'es' ? 'menos de 1 min' : 'under 1 min';
}
