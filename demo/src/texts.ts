export type Lang = 'es' | 'en';
type Said = Readonly<Record<Lang, string>>;
const both = (es: string, en: string): Said => ({ es, en });

export const FIELDS: Readonly<Record<string, Said>> = {
  name: both('nombre', 'name'),
  email: both('correo', 'email'),
  phone: both('teléfono', 'phone'),
  birthdate: both('nacimiento', 'date of birth'),
  address: both('domicilio', 'home address'),
  document: both('documento', 'ID document'),
  diagnosis: both('diagnóstico', 'diagnosis'),
};

export const TEXTS = {
  page: both('Keyhole · Te robaste una llave', 'Keyhole · You just stole a key'),
  code: both('Código', 'Code'),
  title: both('Te robaste una llave.', 'You just stole a key.'),
  lead: both(
    'Es buena: abre los datos de los 1,000 clientes de una aseguradora inventada. Pruébala en una API como las de siempre y en Keyhole, a ver a cuántos te llevas.',
    'It’s a good one: it opens the records of a made-up insurer’s 1,000 clients. Try it on an ordinary API and on Keyhole, and see how many you get away with.',
  ),
  filling: both('Cifrando a cada persona con su propia llave, aquí en tu navegador:', 'Encrypting each person with a key of their own, here in your browser:'),
  tag_title: both('Mesa de ayuda', 'Help desk'),
  tag_stolen: both('Si la roban:', 'If stolen:'),
  tag_people: both('{hour} personas por hora\n{day} al día\n{month} al mes', '{hour} people an hour\n{day} a day\n{month} a month'),
  tag_clear: both('Enseña:', 'Shows:'),
  tag_partly: both('A medias:', 'In part:'),
  tag_never: both('Nunca:', 'Never:'),
  ways: both('¿Cómo la usas?', 'How will you use it?'),
  usual: both('Una API como las de siempre', 'An ordinary API'),
  left: both('{n} a salvo', '{n} safe'),
  took: both('Te llevaste {n} de 1,000', 'You took {n} of 1,000'),
  took_none: both('No te llevaste a nadie', 'You took nobody'),
  took_one: both('Te llevaste a una persona', 'You took one person'),
  running: both('Probando…', 'Trying…'),
  again: both('Cada intento estrena personas y señuelos.', 'Every try gets new people and new decoys.'),
  row_usual: both('De la última te llevaste todo esto:', 'Everything you got on the last one:'),
  row_keyhole: both('De la última te llevaste sólo esto:', 'All you got on the last one:'),

  own_title: both('¿Se te ocurre algo mejor?', 'Got a better idea?'),
  own_lead: both(
    'Escribe tu propio robo en JavaScript. Tienes la lista de clientes, puedes preguntar por cualquiera y adelantar el reloj. Corre en tu navegador y no sale de aquí.',
    'Write your own heist in JavaScript. You have the client list, you can ask about anyone and you can move the clock forward. It runs in your browser and never leaves it.',
  ),
  own_label: both('Tu código', 'Your code'),
  own_run: both('Robar', 'Steal'),
  own_stop: both('Parar', 'Stop'),
  own_stopped: both('Lo paraste.', 'You stopped it.'),
  own_tools: both(
    'people: los 1,000 números de cliente · ask(quién, [datos]) · wait(horas) · log(texto)',
    'people: the 1,000 client numbers · ask(who, [fields]) · wait(hours) · log(text)',
  ),

  news_title: both('Lo que falló en 2026 no fue el cifrado', 'It wasn’t the encryption that failed in 2026'),
  news_lead: both(
    'No se conoce una forma de romper AES-128 ni HMAC-SHA256. Falló lo que tenían alrededor: programas que revisaban mal una firma y llaves buenas que nadie apagó.',
    'There’s no known way to break AES-128 or HMAC-SHA256. What failed was around them: programs that checked a signature badly, and good keys nobody turned off.',
  ),
  news_empty_t: both('Una firma con la llave vacía', 'A signature with an empty key'),
  news_empty: both(
    'Si el programa no encontraba la llave, fast-jwt usaba una vacía, y con ésa firma cualquiera. La falla se calificó 9.1 de 10.',
    'When the program couldn’t find the key, fast-jwt used an empty one, and anybody can sign with that. The flaw was rated 9.1 out of 10.',
  ),
  news_empty_k: both('Aquí no hay secreto compartido que pueda faltar: el servidor sólo guarda la mitad pública.', 'Here there’s no shared secret to be missing: the server only keeps the public half.'),
  news_short_t: both('Un sello de un solo byte', 'A seal one byte long'),
  news_short: both(
    'La biblioteca jose para Erlang dejaba que el mensaje dijera de qué largo era su propio sello. Con uno de 8 bits, falsificarlo toma 256 intentos.',
    'The jose library for Erlang let the message say how long its own seal was. With an 8-bit one, forging it takes 256 tries.',
  ),
  news_short_k: both('Aquí el mensaje no escoge nada de cómo se revisa.', 'Here the message doesn’t choose anything about how it’s checked.'),
  news_old_t: both('Una llave de prueba de 2022', 'A trial key from 2022'),
  news_old: both(
    'A Klue entraron con una credencial de un piloto de hacía cuatro años. De ahí salieron llaves que alcanzaron a unas 200 empresas.',
    'Klue was entered with a credential from a four-year-old pilot. From there came keys that reached about 200 companies.',
  ),
  news_old_k: both('Aquí toda llave caduca en 90 días y se duerme si nadie la usa en 14.', 'Here every key ends within 90 days, and falls asleep if nobody uses it for 14.'),
  source: both('Fuente', 'Source'),

  under_title: both('Lo que hay debajo', 'What’s underneath'),
  under_1: both(
    'Lo que acaba de correr es el servidor de verdad. En producción guarda en PostgreSQL en lugar de la memoria, y pasa las mismas pruebas en los dos.',
    'What just ran is the real server. In production it keeps things in PostgreSQL instead of memory, and it passes the same tests on both.',
  ),
  under_2: both(
    'Las pruebas quitan cada defensa, una por una, y comprueban que alguna lo note. También matan el servidor a media respuesta y restauran respaldos de gente ya borrada.',
    'The tests remove each defence, one by one, and check that something notices. They also kill the server halfway through an answer, and restore backups of people already erased.',
  ),
  under_3: both(
    'No hace magia: un ladrón paciente se lleva algo. En sesenta intentos, lo normal fueron {median} personas de 1,000 antes de tocar un señuelo; el de más suerte se llevó {most}.',
    'It isn’t magic: a patient thief gets something. Over sixty tries, the usual haul was {median} people of 1,000 before touching a decoy; the luckiest got {most}.',
  ),
  read: both('Ver el código y las pruebas', 'See the code and the tests'),
  console: both('Abrir la consola de quien la maneja', 'Open the console of whoever runs it'),
  made: both('Hecho por Christian Hernández', 'Made by Christian Hernández'),
} as const satisfies Record<string, Said>;

export const CONSOLE = {
  page: both('Keyhole · Consola', 'Keyhole · Console'),
  play: both(
    'Omar te escribe: «La mesa de ayuda se queja de los topes, ¿los subimos tantito?». Abrir algo toma dos personas, y la segunda ve cuánto costaría. ¿Se lo apruebas?',
    'Omar writes: “The help desk keeps complaining about the limits. Shall we raise them a little?” Opening something takes two people, and the second one sees what it would cost. Will you approve it?',
  ),
  be: both('Ser {name}', 'Be {name}'),
  wait: both('Preparando unas semanas de historia inventada…', 'Making up a few weeks of history…'),
} as const satisfies Record<string, Said>;

/** What the sample policy says about each field and each purpose, for whoever reads the console in Spanish. */
export const ABOUT: Readonly<Record<string, Said>> = {
  member: both('Número de cliente', 'Member number'),
  name: both('Nombre completo', 'Full name'),
  email: both('Correo', 'Email'),
  phone: both('Teléfono', 'Phone'),
  birthdate: both('Fecha de nacimiento', 'Date of birth'),
  address: both('Domicilio', 'Home address'),
  document: both('Número de documento', 'ID document number'),
  diagnosis: both('Diagnóstico', 'Diagnosis'),
  support: both('Ayudar a quien nos llamó', 'Helping someone who called us'),
  mailing: both('Mandar una credencial nueva', 'Posting a new membership card'),
  statistics: both('Contar diagnósticos por edad, sin saber de quién son', 'Counting diagnoses by age, without knowing whose they are'),
  emergency: both('Decirle a un hospital qué tiene alguien', 'Telling a hospital what someone has'),
};

export const WAYS: readonly { readonly id: string; readonly name: Said; readonly how: Said }[] = [
  { id: 'dump', name: both('Llévatelos a todos', 'Take them all'), how: both('La lista completa, lo más rápido que se pueda.', 'The whole list, as fast as it goes.') },
  { id: 'slow', name: both('Ten paciencia', 'Be patient'), how: both('Sesenta al día, sin llamar la atención.', 'Sixty a day, without drawing attention.') },
  { id: 'forgotten', name: both('Usa una llave olvidada', 'Use a forgotten key'), how: both('De una prueba de hace cuatro años. Nadie la quitó.', 'From a trial four years ago. Nobody removed it.') },
  { id: 'nosy', name: both('Pregunta de más', 'Ask for too much'), how: both('Una sola persona, con todo y diagnóstico.', 'Just one person, diagnosis included.') },
  { id: 'forge', name: both('Falsifica la firma', 'Forge the signature'), how: both('Sin llave, con dos fallas reales de 2026.', 'No key, using two real flaws from 2026.') },
  { id: 'replay', name: both('Repite lo que oíste', 'Repeat what you heard'), how: both('Grabaste una pregunta ajena. Mándala otra vez.', 'You recorded someone’s question. Send it again.') },
  { id: 'backup', name: both('Llévate el respaldo', 'Take the backup'), how: both('La copia de anoche de la base de datos.', 'Last night’s copy of the database.') },
  { id: 'cover', name: both('Borra tus huellas', 'Cover your tracks'), how: both('Una persona, y luego tu línea del registro.', 'One person, and then your line in the log.') },
  { id: 'insider', name: both('Entra por dentro', 'Be the insider'), how: both('Trabajas ahí: date permiso para todo.', 'You work there: give yourself every permission.') },
];

/** How each side ended. {n} is how many people, {day} the day it happened. */
export const USUAL_END: Readonly<Record<string, Said>> = {
  dump: both('Contestó las mil veces. La llave era buena.', 'It answered all thousand times. The key was good.'),
  slow: both('En {days} días te contestó por todos. Nadie notó nada.', 'Within {days} days it had answered for everyone. Nobody noticed.'),
  forgotten: both('Seguía abriendo todo, cuatro años después.', 'It still opened everything, four years later.'),
  nosy: both('Te dio el expediente completo. Nadie preguntó para qué.', 'It gave you the whole file. Nobody asked what for.'),
  forge: both('A la mitad los sacaste con la llave vacía. A los demás, adivinando un sello de un byte.', 'Half of them came out with the empty key. The rest, by guessing a one-byte seal.'),
  replay: both('Te contestó igual que a su dueño.', 'It answered you just as it did its owner.'),
  backup: both('Se lee tal cual: nombres, domicilios y diagnósticos.', 'It reads just as it is: names, addresses and diagnoses.'),
  cover: both('Quitaste tu línea y el registro quedó como si nada.', 'You removed your line, and the log looks as if nothing happened.'),
  insider: both('No hizo falta pedirle permiso a nadie.', 'There was nobody to ask for permission.'),
  script: both('Contestó todo lo que le preguntaste.', 'It answered everything you asked.'),
};
export const KEYHOLE_END: Readonly<Record<string, Said>> = {
  hour: both('Esa llave no lee a más de {n} personas por hora. Es lo que decía su etiqueta.', 'That key can’t read more than {n} people an hour. It’s what its tag said.'),
  day: both('Llegó al tope del día. Es lo que decía su etiqueta.', 'It reached the day’s limit. It’s what its tag said.'),
  month: both('Llegó al tope del mes. Es lo que decía su etiqueta.', 'It reached the month’s limit. It’s what its tag said.'),
  frozen: both('La última persona era un señuelo: no existe y nadie tenía por qué buscarla. La llave murió ahí.', 'The last person was a decoy: they don’t exist, and nobody had a reason to look for them. The key died there.'),
  decoy: both('El día {day}, la última persona era un señuelo: no existe y nadie tenía por qué buscarla. La llave murió ahí.', 'On day {day}, the last person was a decoy: they don’t exist, and nobody had a reason to look for them. The key died there.'),
  ended: both('Caducó a los 90 días. Hoy no abre nada.', 'It ended after 90 days. Today it opens nothing.'),
  asleep: both('Nadie la usó en 14 días y se durmió. Despertarla toma dos personas.', 'Nobody used it for 14 days, so it fell asleep. It takes two people to wake it.'),
  field: both('Una mesa de ayuda no ve documentos ni diagnósticos. Rechazó la pregunta entera.', 'A help desk doesn’t see ID documents or diagnoses. It refused the whole question.'),
  'not-accepted': both('260 firmas falsas, 260 veces la misma respuesta: no.', '260 forged signatures, and the same answer 260 times: no.'),
  repeated: both('Cada pregunta sirve una sola vez.', 'Each question works only once.'),
  noise: both('Es ruido. Las llaves de las personas no están en la copia.', 'It’s noise. What opens it isn’t in the copy.'),
  seen: both('Al quitar tu línea, la cuenta ya no cuadra: cada una lleva la huella de la anterior.', 'With your line gone it no longer adds up: each one carries the fingerprint of the one before.'),
  'second-person': both('Abrir algo toma dos personas, y tú eres una.', 'Opening something takes two people, and you’re one.'),
  guessing: both('Preguntaste por gente que no existe hasta que la llave murió.', 'You asked for people who don’t exist until the key died.'),
  'too-fast': both('Demasiadas preguntas por minuto.', 'Too many questions a minute.'),
  question: both('No entendió la última pregunta.', 'It didn’t understand the last question.'),
  'not-found': both('La última persona no existe.', 'The last person doesn’t exist.'),
  script: both('Te contestó todo lo que esa llave puede ver.', 'It answered everything that key can see.'),
};

export const SAMPLE_CODE: Said = both(
  `// Ejemplo: si topas con un límite, espera y sigue.
for (const who of people) {
  const { no } = await ask(who, ['name', 'phone']);
  if (no === 'hour') await wait(1);
  if (no === 'day') await wait(24);
}`,
  `// Example: if you hit a limit, wait and carry on.
for (const who of people) {
  const { no } = await ask(who, ['name', 'phone']);
  if (no === 'hour') await wait(1);
  if (no === 'day') await wait(24);
}`,
);
