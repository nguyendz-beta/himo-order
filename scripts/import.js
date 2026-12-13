// Dùng: node scripts/import.js data/2026-08.json [file2.json ...]
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../src/db.js';
import { importMonth } from '../src/importer.js';

const files = process.argv.slice(2);
if (!files.length) { console.error('Dùng: node scripts/import.js <file.json> ...'); process.exit(1); }
const db = openDb();
for (const f of files) {
  const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
  const r = importMonth(db, null, doc, path.basename(f));
  console.log(`${f}: ${r.orders} đơn, ${r.expenses} khoản chi, ${r.withdrawals} lần rút quỹ`);
  for (const w of r.warnings) console.log('  ⚠', w);
}
