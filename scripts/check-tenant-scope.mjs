#!/usr/bin/env node
/**
 * Guardrail F1 — prohíbe Query Engine / Entity Service en la API.
 *
 * El aislamiento multi-tenant vive en el middleware del Document Service
 * (src/index.ts) y solo intercepta `strapi.documents`. Cualquier acceso vía
 * `strapi.db.query` o `strapi.entityService` desde un controller/service/route LO
 * SALTA -> lectura/escritura cross-tenant sin gate de rol. Este check hace fallar
 * el build si aparece uno de esos patrones.
 *
 * Cobertura: `src/api/**` y `src/utils/**` (este último porque un util importado
 * desde la API saltaría el scope igual que un acceso directo — N-10).
 *
 * Exclusiones legítimas (Query Engine permitido):
 *  - Lifecycles bajo `content-types/**` (validaciones internas; el tenant ya está
 *    resuelto y el where va acotado, p.ej. unicidad de slug por tenant). La
 *    exclusión es por SEGMENTO de directorio exacto, no por substring (N-11).
 *  - Archivos en ALLOWLIST (usos auditados que necesitan Query Engine a propósito).
 *
 * Uso: `node scripts/check-tenant-scope.mjs` (corre en `npm run build`).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

const ROOTS = [
  join(process.cwd(), 'src', 'api'),
  join(process.cwd(), 'src', 'utils'),
];

// Usos legítimos y auditados de Query Engine fuera de lifecycles. `lifecycle-helpers`
// resuelve unicidad de slug POR TENANT (where acotado al tenant ya resuelto).
const ALLOWLIST = new Set([
  join(process.cwd(), 'src', 'utils', 'lifecycle-helpers.ts'),
]);

const FORBIDDEN = [
  { re: /strapi\s*\.\s*entityService/, label: 'strapi.entityService' },
  { re: /strapi\s*\.\s*db\s*\.\s*query/, label: 'strapi.db.query' },
  { re: /strapi\s*\.\s*query\s*\(/, label: 'strapi.query(' },
];

function walk(dir) {
  let files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files = files.concat(walk(full));
    } else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts')) {
      files.push(full);
    }
  }
  return files;
}

// Verdadero si el archivo vive dentro de un directorio llamado exactamente
// `content-types` (coincidencia por segmento, no por substring: descarta nombres
// como `content-types-helper`).
function isUnderContentTypes(file) {
  return file.split(sep).includes('content-types');
}

let files = [];
for (const root of ROOTS) {
  try {
    files = files.concat(walk(root));
  } catch {
    // root vacío o inexistente: nada que comprobar en él.
  }
}

const violations = [];

for (const file of files) {
  // Lifecycles pueden usar Query Engine legítimamente.
  if (isUnderContentTypes(file)) continue;
  if (ALLOWLIST.has(file)) continue;

  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    const trimmed = line.trimStart();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) return; // ignora comentarios
    for (const { re, label } of FORBIDDEN) {
      if (re.test(line)) {
        violations.push(`${file}:${i + 1}  ->  ${label}`);
      }
    }
  });
}

if (violations.length > 0) {
  console.error('\n[check:tenant-scope] Uso prohibido de Query Engine / Entity Service en la API:');
  for (const v of violations) console.error('  ' + v);
  console.error(
    '\nUsa strapi.documents(uid): pasa por el scope de tenant (src/index.ts).\n' +
      'Si de verdad necesitas saltar el scope (caso excepcional), hazlo fuera de\n' +
      'src/api (p.ej. un middleware) y documenta el porqué.\n'
  );
  process.exit(1);
}

console.log('[check:tenant-scope] OK: sin accesos a Query Engine en la API.');
