import { contract } from '../contract.ts';
import { database } from './database.ts';

contract(async () => (await database()).store);
