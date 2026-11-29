// Транспилирует модуль src/styles/mapLibre/*.ts в dist-test/mapLibre/*.js
// для запуска тестов через node --test. Не часть сборки библиотеки.
//
// Запуск: node scripts/build-mapLibre-tests.mjs && node --test tests/mapLibre.test.mjs

import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'src', 'styles', 'mapLibre');
const outDir = join(root, 'dist-test', 'mapLibre');

rmSync(join(root, 'dist-test'), { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

let failed = false;
for (const file of readdirSync(srcDir)) {
    if (!file.endsWith('.ts')) continue;
    const source = readFileSync(join(srcDir, file), 'utf8');
    const result = ts.transpileModule(source, {
        fileName: file,
        reportDiagnostics: true,
        compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
    });
    if (result.diagnostics?.length) {
        failed = true;
        for (const d of result.diagnostics) {
            console.error(`${file}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
        }
    }
    // Относительные импорты './x.js' уже есть в исходниках, менять ничего не нужно.
    writeFileSync(join(outDir, file.replace(/\.ts$/, '.js')), result.outputText);
}

if (failed) process.exit(1);
console.log(`mapLibre: транспилировано в ${outDir}`);
