import { openDatabase } from './database.ts';
const db = openDatabase();
db.close();
console.log('Database migrations are up to date');
