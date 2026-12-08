// Валидатор статей документации KRB.
// Проверяет, что все классы, методы и опции, упомянутые в статьях, реально существуют в src/.
// Запуск: node docs/tools/validate-articles.mjs
// Выход: код 0 — ок, 1 — есть ошибки (печатает список).

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { callbackNamesOf } from './shared.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const docsDir = resolve(here, '..');
const repoRoot = resolve(docsDir, '..');
const srcDir = join(repoRoot, 'src');

// ── 1. Манифест ──
// Источник правды о статьях — documentation.json. Путь к XML — articles/<id>.xml.
const manifest = JSON.parse(readFileSync(join(docsDir, 'documentation.json'), 'utf8'));
const articlesList = manifest.articles.map(a => ({ id: a.id, file: `articles/${a.id}.xml` }));

// ── 2. Индекс API из src: класс → Set(методов), класс → Set(полей Options) ──
// Берём только публичные члены классов (не private/protected, без '_').
function buildApiIndex() {
    const classes = new Map();   // className -> { methods:Set, file }
    const optionsTypes = new Map(); // interfaceName -> Set(props)

    const files = readdirSync(srcDir).filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts') && !f.includes('.bak'));
    for (const f of files) {
        const path = join(srcDir, f);
        const sf = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
        sf.forEachChild(function visit(node) {
            if (ts.isClassDeclaration(node) && node.name && hasExport(node)) {
                const methods = new Set();
                for (const m of node.members) {
                    if (!m.name || !ts.isIdentifier(m.name)) continue;
                    const name = m.name.text;
                    if (name.startsWith('_')) continue;
                    if (hasModifier(m, ts.SyntaxKind.PrivateKeyword) || hasModifier(m, ts.SyntaxKind.ProtectedKeyword)) continue;
                    if (ts.isMethodDeclaration(m) || ts.isGetAccessor(m) || ts.isSetAccessor(m)) methods.add(name);
                }
                // Наследование: добавим методы родителей по имени, если класс найден в индексе позже.
                classes.set(node.name.text, { methods, extends: node.heritageClauses?.[0]?.types?.[0]?.expression?.getText(sf) ?? null });
            }
            if (ts.isInterfaceDeclaration(node) && node.name && /(Options|Params|Hachure\w*|Config)$/.test(node.name.text)) {
                const props = new Set();
                for (const m of node.members) {
                    if (m.name && ts.isIdentifier(m.name)) props.add(m.name.text);
                }
                optionsTypes.set(node.name.text, props);
            }
            ts.forEachChild(node, visit);
        });
    }

    // Разворачиваем наследование (один уровень по цепочке extends).
    for (const [name, info] of classes) {
        let parent = info.extends;
        const seen = new Set();
        while (parent && classes.has(parent) && !seen.has(parent)) {
            seen.add(parent);
            for (const m of classes.get(parent).methods) info.methods.add(m);
            parent = classes.get(parent).extends;
        }
    }
    return { classes, optionsTypes };
}

function hasExport(node) {
    return (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export) !== 0;
}
function hasModifier(node, kind) {
    return !!node.modifiers?.some(m => m.kind === kind);
}

// ── 3. Разбор статьи ──
function parseArticleXml(text) {
    const pick = (re) => [...text.matchAll(re)].map(m => m[1]);
    return {
        // Методы объявляются в двух разделах: <Setters> и <Getters>.
        methods: [
            ...pick(/<Setter\s+name="([^"]+)"/g),
            ...pick(/<Getter\s+name="([^"]+)"/g),
        ],
        options: pick(/<Option\s+name="([^"]+)"/g),
        classes: pick(/\bKRB\.(\w+)/g),
        // Вызовы методов из примера: obj.setX( / obj.getX(
        callsInExample: pick(/\.(\w+)\s*\(/g),
    };
}

// ── 4. Проверка ──
const api = buildApiIndex();
const errors = [];
const warnings = [];

// Публичные имена класса KRB.X → класс в src. Ищем по имени экспорта в KRB.ts.
const krbExports = new Map();
const krbSrc = readFileSync(join(srcDir, 'KRB.ts'), 'utf8');
for (const m of krbSrc.matchAll(/export\s*\{([^}]+)\}\s*from/g)) {
    for (const part of m[1].split(',')) {
        const [orig, alias] = part.trim().split(/\s+as\s+/);
        if (orig) krbExports.set(alias ?? orig, orig.trim());
    }
}

const jsMethodNoise = new Set([
    // Методы JS/DOM/встроенных типов, которые встречаются в примерах как вызовы.
    'log','warn','error','info','addEventListener','getElementById','fromTextArea','setValue','getValue',
    'setSize','getContext','fitToBounds','then','catch','map','forEach','filter','push','slice','find',
    'includes','join','toFixed','toString','fromEntries','stringify','parse','stopPropagation','preventDefault',
    'writeText','trim','replace','split','matchAll','getBounds','getCenter','getLayer','setEnabled',
    'setStyle','flyTo','moveCamera','setCenter','getZoom','setZoom','on','off','emit','getPosition',
    'setTitleCaps','addLayer','removeLayer','getLayers','setView','getView','setTarget',
    'getTooltip','getText','getIconSize','getRotation','getZoomBounds','getLonLat',
]);

// ── Сверка колбэков: `only` секции callbacks должен совпадать с примером ──
// Колбэк считается используемым, если его имя встречается в секции script файла
// примера как ключ свойства (`name:`) или как вызов (`name(`) — по полному слову.
const sourceFiles = new Map();
function sourceOf(file) {
    if (!sourceFiles.has(file)) {
        const path = join(repoRoot, file);
        sourceFiles.set(file, ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true));
    }
    return sourceFiles.get(file);
}

function exampleScript(article) {
    if (!article.example) return null;
    const path = join(docsDir, article.example);
    if (!existsSync(path)) return null;
    const text = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
    const m = /<!-- script -->\n?([\s\S]*?)(?=\n?<!-- \w+ -->|$)/.exec(text);
    return m ? m[1] : '';
}

function checkCallbacks(article) {
    const sec = article.sections?.callbacks;
    // Пустой массив — колбэков нет; с from — сверяем `only`.
    if (!sec || Array.isArray(sec) || !sec.from) return;
    const src = manifest.sources[sec.from];
    if (!src) {
        errors.push(`[${article.id}] callbacks.from "${sec.from}" не объявлен в sources`);
        return;
    }
    const sf = sourceOf(src.file);
    const available = callbackNamesOf(sf, src.options);
    const only = sec.only ?? [];

    // Имена из only должны существовать в источнике.
    for (const n of only) {
        if (!available.includes(n)) {
            errors.push(`[${article.id}] callbacks.only: "${n}" не колбэк интерфейса ${src.options}`);
        }
    }

    const script = exampleScript(article);
    if (script === null) return; // файл примера проверяется отдельно
    const used = available.filter(name => new RegExp(`\\b${name}\\s*:|\\b${name}\\s*\\(`).test(script));

    const extra = used.filter(n => !only.includes(n));   // в примере есть, в статье нет
    const missing = only.filter(n => !used.includes(n)); // в статье есть, в примере нет
    for (const n of extra)   errors.push(`[${article.id}] колбэк "${n}" используется в примере, но не указан в callbacks.only`);
    for (const n of missing) errors.push(`[${article.id}] колбэк "${n}" указан в callbacks.only, но не используется в примере`);
}

for (const a of manifest.articles) checkCallbacks(a);

// Устаревшие алиасы (см. @deprecated в src): в статьях запрещены.
const DEPRECATED = new Set(['setSize', 'getSize', 'setRotate', 'getRotate', 'setStroke', 'setWidth']);

for (const meta of articlesList) {
    const path = join(docsDir, meta.file);
    if (!existsSync(path)) {
        errors.push(`[${meta.id}] файл не найден: ${meta.file}`);
        continue;
    }
    const xml = readFileSync(path, 'utf8');
    // Текстовая статья (article.text): вёрстка без разметки API. Проверяем только,
    // что <Content> на месте и не пуст, — остальные секции к ней неприменимы.
    const metaArticle = manifest.articles.find(a => a.id === meta.id);
    if (metaArticle?.text) {
        if (!/<Content>[\s\S]*\S[\s\S]*<\/Content>/.test(xml)) {
            errors.push(`[${meta.id}] текстовая статья: пустой <Content>`);
        }
        continue;
    }
    const parsed = parseArticleXml(xml);
    const tag = `[${meta.id}]`;

    // Классы из KRB.X.
    for (const cls of new Set(parsed.classes)) {
        if (!krbExports.has(cls) && !krbExports.has(cls.replace(/^Map$/, 'Map'))) {
            errors.push(`${tag} KRB.${cls} не экспортируется из src/KRB.ts`);
        }
    }

    // Методы, объявленные в <Setters>/<Getters>, должны существовать в каком-либо классе src.
    const allMethods = new Set();
    for (const { methods } of api.classes.values()) for (const m of methods) allMethods.add(m);
    for (const m of new Set(parsed.methods)) {
        if (!allMethods.has(m)) errors.push(`${tag} метод "${m}" не найден ни в одном классе src/`);
    }

    // Вызовы set*/get* из примера — тоже должны существовать, и не быть устаревшими.
    for (const call of new Set(parsed.callsInExample)) {
        if (!/^(set|get)[A-Z]/.test(call)) continue;
        if (DEPRECATED.has(call)) errors.push(`${tag} в примере используется устаревший ${call}()`);
        else if (!allMethods.has(call)) errors.push(`${tag} в примере вызывается ${call}(), такого метода нет в src/`);
    }
    for (const m of new Set(parsed.methods)) {
        if (DEPRECATED.has(m)) errors.push(`${tag} "${m}" — устаревший метод, не документируется`);
    }

    // Опции: имя опции из <Option>. Вложенные пути (a.b) проверяются по последнему сегменту
    // в интерфейсах *Options / *Params / *Hachure*, т.к. корневой объект может быть передан
    // через неописанный (@ts-nocheck) класс. Расхождение — предупреждение, не ошибка.
    const optionProps = new Set();
    for (const [name, props] of api.optionsTypes) for (const p of props) optionProps.add(p);
    for (const o of new Set(parsed.options)) {
        const leaf = o.split('.').pop();
        if (!optionProps.has(leaf)) warnings.push(`${tag} опция "${o}": поле "${leaf}" не найдено в *Options/*Params интерфейсах src/`);
    }
}

// ── 5. Отчёт ──
console.log(`Статей проверено: ${articlesList.length}`);
for (const w of warnings) console.log('  WARN  ' + w);
for (const e of errors) console.log('  ERROR ' + e);
if (errors.length) {
    console.log(`\n✗ Ошибок: ${errors.length}`);
    process.exit(1);
}
console.log(`\n✓ Ошибок нет${warnings.length ? `, предупреждений: ${warnings.length}` : ''}.`);
