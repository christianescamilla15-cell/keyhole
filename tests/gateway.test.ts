import { MemoryStore } from '../src/store/memory.ts';
import { contract } from './contract.ts';

contract(async () => new MemoryStore());
