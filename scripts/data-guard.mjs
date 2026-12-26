import { existsSync } from 'node:fs';
const forbidden = ['.sovereign-workpapers/store.json', '.env'];
for (const f of forbidden) {
  if (existsSync(f)) {
    console.error(`Data guard failed: forbidden file present: ${f}`);
    process.exit(1);
  }
}
console.log('data-guard: clean');
