// Fails if a module imports another module, or core imports a module. Run: npm run lint:boundaries
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
let bad = 0;
for (const dir of ['modules', 'packages']) {
  for (const m of readdirSync(dir)) {
    for (const file of walk(join(dir, m, 'src')).filter((f) => f.endsWith('.ts'))) {
      for (const [, spec] of readFileSync(file, 'utf8').matchAll(/from '([^']+)'/g)) {
        const isMod = spec.startsWith('@erp/module-');
        const contractsImportsCore = dir === 'packages' && m === 'contracts' && spec.startsWith('@erp/');
        const coreImportsMod = dir === 'packages' && m === 'core' && isMod;
        if ((dir === 'modules' && isMod) || contractsImportsCore || coreImportsMod) {
          console.error(`BOUNDARY VIOLATION: ${file} imports ${spec}`);
          bad++;
        }
      }
    }
  }
}
console.log(bad ? `${bad} violation(s)` : 'Module boundaries OK');
process.exit(bad ? 1 : 0);
