import {resolve} from 'node:path';
import {copyDatabase} from './local-database.ts';

const configured = process.env.SCHOOLOS_DB;
if (!configured || configured === ':memory:') throw Error('Set SCHOOLOS_DB to the existing database before backing it up.');
const target = resolve(process.argv[2] ?? 'data/classweave-local-demo.db');
await copyDatabase(resolve(configured), target);
console.log('Verified database copy saved at '+target);
