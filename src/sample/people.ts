/** People who don't exist, always the same ones for the same seed. The phone numbers and the domain can't be anyone's. */
const NAMES = ['Ana', 'Bruno', 'Carla', 'Diego', 'Elena', 'Fabián', 'Gloria', 'Hugo', 'Inés', 'Joel', 'Karla', 'León', 'Marta', 'Noé', 'Olivia', 'Pablo', 'Quetzal', 'Rosa', 'Saúl', 'Tania', 'Uriel', 'Vera', 'Wendy', 'Ximena', 'Yair', 'Zoé'];
const SURNAMES = ['Aguirre', 'Barrera', 'Cortés', 'Durán', 'Estrada', 'Fuentes', 'Garza', 'Huerta', 'Ibarra', 'Juárez', 'Lozano', 'Medina', 'Navarro', 'Ochoa', 'Peña', 'Quiroz', 'Rosales', 'Salinas', 'Tovar', 'Uribe', 'Vargas', 'Yáñez', 'Zamora'];
const STREETS = ['Jacaranda', 'Fresno', 'Encino', 'Laurel', 'Magnolia', 'Nogal', 'Olmo', 'Roble'];
const DIAGNOSES = ['asthma', 'diabetes', 'hypertension', 'migraine', 'none', 'allergy', 'anemia', 'depression'];

/** Mulberry32: small and repeatable. It draws made-up names, nothing that has to be hard to guess. */
export function draws(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Made = Readonly<Record<string, string>> & { readonly member: string };
export const memberNumber = (n: number): string => `M${String(100000 + n)}`;

export function person(n: number, seed = 7): Made {
  const next = draws(seed * 1_000_003 + n);
  const pick = (list: readonly string[]): string => list[Math.floor(next() * list.length)] as string;
  const digits = (size: number): string => Array.from({ length: size }, () => Math.floor(next() * 10)).join('');
  const two = (value: number): string => String(value).padStart(2, '0');
  const name = pick(NAMES);
  const surname = pick(SURNAMES);
  const plain = (text: string): string => text.normalize('NFD').replace(/[^a-z]/gi, '').toLowerCase();
  return {
    member: memberNumber(n),
    name: `${name} ${surname} ${pick(SURNAMES)}`,
    email: `${plain(name)}.${plain(surname)}.${n}@example.com`,
    phone: `55 5555 ${digits(4)}`,
    birthdate: `${1940 + Math.floor(next() * 65)}-${two(1 + Math.floor(next() * 12))}-${two(1 + Math.floor(next() * 28))}`,
    address: `${pick(STREETS)} ${1 + Math.floor(next() * 900)}, ${1000 + Math.floor(next() * 90000)}`,
    document: `X${digits(9)}`,
    diagnosis: pick(DIAGNOSES),
  };
}
