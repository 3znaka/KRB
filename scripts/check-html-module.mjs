// Проверяет синтаксис inline <script type="module"> в HTML-странице.
// Использование: node scripts/check-html-module.mjs <путь к html>
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const file = process.argv[2];
if (!file) {
    console.error('Укажите путь к HTML-файлу');
    process.exit(2);
}
const html = readFileSync(file, 'utf8');
const match = /<script type="module">([\s\S]*?)<\/script>/.exec(html);
if (!match) {
    console.error('module-скрипт не найден');
    process.exit(1);
}
const result = ts.transpileModule(match[1], {
    reportDiagnostics: true,
    fileName: 'page.js',
    compilerOptions: { allowJs: true, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
});
if (result.diagnostics?.length) {
    for (const d of result.diagnostics) console.error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    process.exit(1);
}
console.log('OK');
