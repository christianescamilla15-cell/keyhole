import type { Policy } from '../core/policy.ts';

/** A made-up health insurer. It is what the tests, the attacks and the demo use. */
export const SAMPLE_POLICY: Policy = {
  version: 1,
  fields: {
    member: { about: 'Member number', find: true },
    name: { about: 'Full name', find: false },
    email: { about: 'Email', find: true },
    phone: { about: 'Phone', find: false },
    birthdate: { about: 'Date of birth', find: false },
    address: { about: 'Home address', find: false },
    document: { about: 'ID document number', find: false },
    diagnosis: { about: 'Diagnosis', find: false },
  },
  purposes: {
    support: {
      about: 'Helping someone who called us',
      sees: { name: 'clear', phone: 'last4', email: 'email' },
      findBy: ['member', 'email'],
      people: { hour: 20, day: 60, month: 600 },
      needsCase: true,
    },
    mailing: {
      about: 'Posting a new membership card',
      sees: { name: 'clear', address: 'clear' },
      findBy: ['member'],
      people: { hour: 50, day: 200, month: 2000 },
      needsCase: false,
    },
    statistics: {
      about: 'Counting diagnoses by age, without knowing whose they are',
      sees: { member: 'alias', birthdate: 'year', diagnosis: 'clear' },
      findBy: ['member'],
      people: { hour: 200, day: 1000, month: 5000 },
      needsCase: false,
    },
    emergency: {
      about: 'Telling a hospital what someone has',
      sees: { name: 'clear', birthdate: 'clear', diagnosis: 'clear', phone: 'clear' },
      findBy: ['member'],
      people: { hour: 3, day: 5, month: 20 },
      needsCase: true,
    },
  },
  keys: { maxDays: 90, idleDays: 14, callsPerMinute: 120, missesPerHour: 10 },
};
