// Генератор статей документации из TS-исходников.
//
// Читает размеченные JSDoc-блоки в src/ и собирает из них секции
// <Options>, <Setters>, <Getters> и закомментированные вызовы в примере.
//
// Формат разметки — docs/KAK-PISAT-STATI.md, раздел «Разметка в TS».
// Правила:
//   - опция интерфейса (внутри *Options) с @desc;
//   - метод класса с @desc (сеттер/геттер определяется префиксом);
//   - @deprecated — пропускается;
//   - @example — строка кода, попадает в пример ЗАКОММЕНТИРОВАННОЙ.
//
// Запуск: node docs/tools/gen-articles.mjs
// Выход: 0 — ок, 1 — ошибки разметки.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { unwrapFunctionType } from './shared.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const docsDir = resolve(here, '..');
const repoRoot = resolve(docsDir, '..');
const srcDir = join(repoRoot, 'src');

// ── Цели генерации ────────────────────────────────────────────────────
//
// Каждая статья описывает РОВНО тот публичный API, который реально доступен
// читателю примера. Поля цели:
//
//   id                 — совпадает с articles/<id>.xml
//   optionsInterface   — интерфейс опций, из которого берутся строки таблицы
//   classes            — классы, чьи методы входят в таблицы
//   inheritFrom        — предок, ВКЛЮЧАЯ его, до которого идёт цепочка extends
//                        (null — только собственные методы классов)
//   varName            — имя переменной в @example и в примере статьи
//   exclude            — члены, которые не документируются в этой статье
//
// Почему так: Diagram наследует Marker, а Marker — SpatialObject. Формально
// у диаграммы есть setIconUrl и setLonLat, но читателю статьи про
// картодиаграммы они не нужны — он работает со слоем и его diagram-конфигом.
// Наследование НЕ должно автоматически раздувать таблицы чужой статьи.
// Манифест docs/documentation.json — единственный источник правды о статьях.
// Здесь он адаптируется к внутренней форме цели `t`, которую понимает остальной код:
//   id, optionsInterface, classes, inheritFrom, varName, articleType, scope, exclude.
// Одна статья = один вызов `buildTargetFromManifest`; секции с разными фильтрами
// (scope, articleType, exclude) задаются в манифесте, а не в коде.
const manifest = JSON.parse(readFileSync(join(docsDir, 'documentation.json'), 'utf8'));

function buildTargetFromManifest(article) {
    const sec = article.sections;
    // Опции, методы, сеттеры и геттеры в статье могут идти из разных источников,
    // но в текущих статьях источник один на все секции — берём из `options`.
    const optSrc = manifest.sources[sec.options.from];
    const methodSrc = manifest.sources[sec.methods.from];
    const exclude = sec.options.exclude ?? [];
    return {
        id: article.id,
        optionsInterface: optSrc.options,
        classes: methodSrc.classes,
        inheritFrom: sec.methods.inherits ? (methodSrc.inherits?.[0] ?? null) : null,
        varName: article.variable,
        articleType: sec.options.articleType ?? article.articleType ?? null,
        scope: sec.methods.scope ?? null,
        exclude,
    };
}

// Текстовые статьи (article.text) собираются из HTML-файла, а не из JSDoc src/.
// Это крайний случай: у них нет ни примера, ни таблиц, ни разметки API.
const TEXT_ARTICLES = manifest.articles.filter(a => a.text);

const TARGETS = manifest.articles
    .filter(a => !a.text)
    .map(buildTargetFromManifest);

const errors = [];

// ── Разбор JSDoc ──────────────────────────────────────────────────────
/**
 * Достаёт теги из JSDoc-блока узла.
 * Возвращает null, если блок отсутствует или в нём нет @desc.
 */
function readDoc(node, sf) {
    const text = jsDocText(node, sf);
    if (!text) return null;

    const tags = {};
    const params = [];
    const re = /@(\w+)([^\n]*)/g;
    let m;
    while ((m = re.exec(text))) {
        const name = m[1];
        const value = m[2].trim();
        // @param встречается несколько раз — собираем все по порядку.
        if (name === 'param') {
            // Формат: "имя описание"; имя — один токен.
            const mm = /^(\S+)\s*([\s\S]*)$/.exec(value);
            if (mm) params.push({ name: mm[1], description: mm[2].trim() });
            continue;
        }
        if (!tags[name]) tags[name] = value;
    }
    if (!tags.desc) return null;

    const deprecated = /@deprecated/.test(text) || hasMod(node, ts.SyntaxKind.DeprecatedKeyword);
    return { ...tags, params, deprecated, applies: parseApplies(tags.applies) };
}

/**
 * Разбирает @applies — словарь `{ ключ: "описание", ... }` по типам диаграмм.
 * Формат строгий: ключ — идентификатор, значение — строка в двойных кавычках.
 * Не eval: разбор регулярным выражением, любой другой ввод — null (ошибка разметки).
 */
function parseApplies(raw) {
    if (!raw) return null;
    const body = raw.trim();
    if (!body.startsWith('{') || !body.endsWith('}')) return null;
    const map = {};
    const re = /([A-Za-z_][\w]*)\s*:\s*"((?:[^"\\]|\\.)*)"\s*(,|$)/g;
    const inner = body.slice(1, -1);
    let m;
    let consumed = 0;
    while ((m = re.exec(inner))) {
        map[m[1]] = m[2].replace(/\\"/g, '"');
        consumed = re.lastIndex;
    }
    if (!Object.keys(map).length || inner.slice(consumed).trim() !== '') return null;
    return map;
}

/**
 * Текст JSDoc-комментария, стоящего непосредственно перед узлом.
 * ts.getJSDocCommentsAndTags для свойств интерфейса обычный /** *\/ не отдаёт,
 * поэтому берём диапазоны комментариев и ищем последний перед началом узла.
 */
function jsDocText(node, sf) {
    const full = sf.getFullText();
    const ranges = ts.getLeadingCommentRanges(full, node.pos) ?? [];
    for (let i = ranges.length - 1; i >= 0; i--) {
        const r = ranges[i];
        if (r.kind !== ts.SyntaxKind.MultiLineCommentTrivia) continue;
        const raw = full.slice(r.pos, r.end);
        if (!raw.startsWith('/**')) continue;
        // Снимаем /** и */ и ведущие звёздочки строк.
        return raw
            .replace(/^\/\*\*?/, '')
            .replace(/\*\/$/, '')
            .split('\n')
            .map(l => l.replace(/^\s*\*?\s?/, ''))
            .join('\n');
    }
    return null;
}

function hasMod(node, kind) {
    return !!node.modifiers?.some(m => m.kind === kind);
}

// ── Сбор API ──────────────────────────────────────────────────────────
/**
 * Читает все классы и интерфейсы из src/ в таблицы:
 *   classes[name] = { members: Map<name, entry>, parent: string|null }
 *   interfaces[name] = { members: Map<name, entry> }
 * Потом конкретная цель собирается с учётом наследования.
 */
function readSources() {
    const classes = new Map();
    const interfaces = new Map();
    // Проверка разметки (@desc) применяется ТОЛЬКО к интерфейсам, которые
    // реально документируются (из TARGETS). Остальные интерфейсы в src/ —
    // внутренние типы, их разметка не требуется.
    const documentedIfaces = new Set(TARGETS.map(t => t.optionsInterface));
    const documentedClasses = new Set(TARGETS.map(t => t.className));
    const files = ts.sys.readDirectory(srcDir, ['.ts'])
        .filter(f => !f.endsWith('.d.ts') && !f.includes('.bak'));

    for (const file of files) {
        const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);

        sf.forEachChild(node => {
            if (ts.isInterfaceDeclaration(node)) {
                const members = new Map();
                const strict = documentedIfaces.has(node.name.text);
                for (const m of node.members) {
                    if (!m.name || !ts.isIdentifier(m.name)) continue;
                    const doc = readDoc(m, sf);
                    if (!doc) {
                        // Без @desc — ошибка только у документируемого интерфейса,
                        // и только если поле не устаревшее.
                        if (strict
                            && !jsDocText(m, sf)?.includes('@deprecated')
                            && !hasMod(m, ts.SyntaxKind.DeprecatedKeyword)) {
                            errors.push(`${node.name.text}.${m.name.text}: нет @desc`);
                        }
                        continue;
                    }
                    if (doc.deprecated) continue;
                    // Колбэк — свойство, чей тип (с учётом `| null | undefined`) — функция.
                    const fnNode = unwrapFunctionType(m.type);
                    const isCallback = !!fnNode;
                    // Параметры колбэка: имя и тип из его сигнатуры, описание — из @param поля.
                    const cbParams = fnNode
                        ? fnNode.parameters.filter(p => ts.isIdentifier(p.name)).map(p => ({
                            name: p.name.text,
                            type: typeToText(p.type, sf),
                            description: doc.params.find(d => d.name === p.name.text)?.description ?? '',
                        }))
                        : [];
                    members.set(m.name.text, {
                        name: m.name.text,
                        type: doc.type ?? typeToText(m.type, sf),
                        default: doc.default ?? '—',
                        required: 'required' in doc || !m.questionToken,
                        description: doc.desc,
                        applies: doc.applies,
                        isCallback,
                        params: cbParams,
                        returns: fnNode ? typeToText(fnNode.type, sf) : null,
                    });
                }
                // Родители интерфейса (extends): их поля входят в опции наравне со своими.
                const parents = (node.heritageClauses ?? [])
                    .filter(h => h.token === ts.SyntaxKind.ExtendsKeyword)
                    .flatMap(h => h.types.map(t => t.expression.getText(sf)));
                interfaces.set(node.name.text, { members, parents });
            }

            if (ts.isClassDeclaration(node) && node.name) {
                const members = new Map();
                for (const m of node.members) {
                    if (!m.name || !ts.isIdentifier(m.name)) continue;
                    if (m.name.text.startsWith('_')) continue;
                    if (hasMod(m, ts.SyntaxKind.PrivateKeyword) || hasMod(m, ts.SyntaxKind.ProtectedKeyword)) continue;
                    if (!ts.isMethodDeclaration(m)) continue;

                    const doc = readDoc(m, sf);
                    if (!doc || doc.deprecated) continue;

                    const typeText = typeToText(m.type, sf);
                    // Параметры: тип берём из сигнатуры, описание — из @param.
                    // Параметр без @param остаётся с типом и без описания.
                    const paramTypes = new Map();
                    for (const p of m.parameters) {
                        if (!ts.isIdentifier(p.name)) continue;
                        paramTypes.set(p.name.text, typeToText(p.type, sf));
                    }
                    const params = doc.params.map(p => ({
                        name: p.name,
                        type: paramTypes.get(p.name) ?? '—',
                        description: p.description,
                    }));
                    // @param для параметра, которого нет в сигнатуре — ошибка разметки.
                    for (const p of params) {
                        if (!paramTypes.has(p.name)) {
                            errors.push(`${node.name.text}.${m.name.text}: @param ${p.name} нет в сигнатуре`);
                        }
                    }
                    members.set(m.name.text, {
                        name: m.name.text,
                        returns: typeText !== '—' ? typeText : (doc.returns ?? '—'),
                        description: doc.desc,
                        params,
                        example: doc.example ?? null,
                        scope: doc.scope ?? null,
                        applies: doc.applies,
                    });
                }
                const heritage = node.heritageClauses?.find(h => h.token === ts.SyntaxKind.ExtendsKeyword);
                const parent = heritage?.types?.[0]?.expression?.getText(sf) ?? null;
                classes.set(node.name.text, { members, parent });
            }
        });
    }
    return { classes, interfaces };
}

/** Классифицирует метод: 'setter' | 'getter' | 'method'. */
function kindOf(name) {
    if (name.startsWith('set')) return 'setter';
    if (name.startsWith('get') || name.startsWith('is')) return 'getter';
    return 'method';
}

/**
 * Собирает API класса с наследованием: методы родителя, не переопределённые
 * в классе, добавляются с пометкой inheritedFrom. Опции — из интерфейса.
 */
function buildTarget(sources, target) {
    const out = { options: [], methods: [], setters: [], getters: [] };
    const exclude = new Set(target.exclude ?? []);

    // Описание под тип статьи:
    //   - есть @applies с ключом articleType — берём его (смысл для этого типа);
    //   - @applies есть, но ключа нет — член НЕ относится к типу, в статью не попадает;
    //   - @applies не задан — описание общее для всех типов, берём @desc.
    const pick = (entry) => {
        if (!target.articleType || !entry.applies) return entry;
        const text = entry.applies[target.articleType];
        if (!text) return null;
        return { ...entry, description: text };
    };

    // Опции: интерфейс цели.
    // Опции собираются по цепочке extends интерфейса: сначала поля родителей,
    // затем свои (свои перекрывают одноимённые родительские).
    const collectOptions = (name, seen = new Map(), depth = 0) => {
        const src = sources.interfaces.get(name);
        if (!src || depth > 10) return seen;
        for (const p of src.parents ?? []) collectOptions(p, seen, depth + 1);
        for (const [k, v] of src.members) seen.set(k, v);
        return seen;
    };

    if (!sources.interfaces.has(target.optionsInterface)) {
        errors.push(`${target.optionsInterface}: интерфейс не найден в src/`);
    } else {
        for (const o of collectOptions(target.optionsInterface).values()) {
            if (exclude.has(o.name)) continue;
            const e = pick(o);
            if (e) out.options.push(e);
        }
    }

    for (const className of target.classes) {
        if (!sources.classes.has(className)) {
            errors.push(`${className}: класс не найден в src/`);
            continue;
        }

        // Цепочка наследования ОГРАНИЧЕНА целью: идём от класса к предкам,
        // включая inheritFrom, но не выше. Иначе таблица статьи получала бы API
        // чужих классов — как раз случай Diagram → Marker: управление иконкой
        // маркера к картодиаграммам в статье отношения не имеет.
        const chain = [];
        for (let name = className; name; ) {
            const cls = sources.classes.get(name);
            if (!cls) break;
            chain.unshift([name, cls]);
            if (name === target.inheritFrom) break;
            name = cls.parent;
        }
        if (!chain.length) {
            errors.push(`${className}: цепочка наследования не построена (inheritFrom=${target.inheritFrom})`);
            continue;
        }

        // Свои члены перекрывают унаследованные.
        const seen = new Map();
        for (const [ownerName, cls] of chain) {
            const isOwn = ownerName === className;
            for (const [name, entry] of cls.members) {
                if (exclude.has(name)) continue;
                if (seen.has(name) && !isOwn) continue;
                seen.set(name, {
                    ...entry,
                    inheritedFrom: isOwn ? null : ownerName,
                });
            }
        }

        for (const raw of seen.values()) {
            // Статья про слой: в таблицы попадает только то, что помечено @scope layer.
            if (target.scope && raw.scope !== target.scope) continue;
            const e = pick(raw);
            if (!e) continue;
            const k = kindOf(e.name);
            if (k === 'setter') out.setters.push(e);
            else if (k === 'getter') out.getters.push(e);
            else out.methods.push(e);
        }
    }
    return out;
}

/** Текст типа TS, если @type не задан вручную. */
function typeToText(typeNode, sf) {
    return typeNode ? typeNode.getText(sf) : '—';
}

// ── Генерация XML-секций ──────────────────────────────────────────────
function xmlEscape(s) {
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function buildOptions(list) {
    const lines = ['    <Options>'];
    for (const o of list) {
        const req = o.required ? ' required="true"' : '';
        lines.push(`        <Option name="${xmlEscape(o.name)}" type="${xmlEscape(o.type)}"` +
            ` default="${xmlEscape(o.default)}"${req}`);
        lines.push(`                description="${xmlEscape(o.description)}" />`);
    }
    lines.push('    </Options>');
    return lines.join('\n');
}

function buildMethods(list, tag, singular) {
    if (!list.length) return `    <${tag} />`;
    const lines = [`    <${tag}>`];
    for (const m of list) {
        // inherited="Класс" — метод унаследован и не переопределён в классе статьи.
        // Ридер выводит такие строки серым с пометкой «(наследовано от X)».
        const inh = m.inheritedFrom ? ` inherited="${xmlEscape(m.inheritedFrom)}"` : '';
        const params = m.params ?? [];
        const returnsAttr = m.returns ? ` returns="${xmlEscape(m.returns)}"` : '';
        lines.push(`        <${singular} name="${xmlEscape(m.name)}"${returnsAttr}${inh}`);
        lines.push(`                description="${xmlEscape(m.description)}"${params.length ? '' : ' />'}`);
        if (params.length) {
            lines.push('                >');
            for (const p of params) {
                lines.push(`            <Param name="${xmlEscape(p.name)}"` +
                    ` type="${xmlEscape(p.type)}"` +
                    ` description="${xmlEscape(p.description)}" />`);
            }
            lines.push(`        </${singular}>`);
        }
    }
    lines.push(`    </${tag}>`);
    return lines.join('\n');
}

/**
 * Закомментированные примеры вызовов из @example.
 *
 * @example пишется ОДИН РАЗ в классе-владельце и не знает, как называется
 * переменная в конкретной статье. Поэтому в нём используется плейсхолдер
 * `{obj}`: `{obj}.setTitle('...')`. Генератор подставляет varName статьи.
 *
 * Если в @example стоит литеральное имя переменной — это ошибка разметки:
 * иначе в статье появится обращения к несуществующей переменной.
 */
function buildExampleCalls(api, varName, articleId) {
    // Порядок групп: методы (remove и др.), сеттеры, геттеры. addTo пропускаем:
    // по правилу раздела 7.1 он вызывается активным кодом статьи, и без пропуска
    // получился бы дубль. Остальные методы — с @example попадают в пример.
    const groups = [
        api.methods.filter(m => m.name !== 'addTo'),
        api.setters,
        api.getters,
    ];
    const lines = [];
    for (const group of groups) {
        const calls = [];
        for (const m of group) {
            if (!m.example) continue;
            const raw = m.example.trim();
            // Допустимо: "{obj}.method(...)" или "console.log({obj}.method(...))".
            const mm = /^(?:console\.log\()?(\{obj\}|[A-Za-z_$][\w$]*)/.exec(raw);
            const owner = mm ? mm[1] : null;
            if (owner !== '{obj}') {
                errors.push(`${articleId}: @example у ${m.name} должен начинаться ` +
                    `с {obj}, а не с "${owner ?? 'expression'}"`);
                continue;
            }
            calls.push(`//${raw.replace(/\{obj\}/g, varName)}`);
        }
        if (!calls.length) continue;
        if (lines.length) lines.push('');
        lines.push(...calls);
    }
    return lines.join('\n');
}

// ── Колбэки ───────────────────────────────────────────────────────────
/**
 * Колбэки статьи: члены интерфейса, чей тип — функция (`(...) => ...`).
 * Берутся из источника manifest.sections.callbacks.from, фильтруются по `only`.
 * Описание, параметры и возврат — из JSDoc того же поля в src/.
 */
function collectCallbacks(sec, sources) {
    // Пустой массив (или отсутствие секции) — у статьи нет колбэков.
    if (!sec || Array.isArray(sec) || !sec.from) return [];
    const src = manifest.sources[sec.from];
    if (!src) {
        errors.push(`callbacks: источник "${sec.from}" не объявлен в sources манифеста`);
        return [];
    }
    const iface = sources.interfaces.get(src.options);
    if (!iface) {
        errors.push(`callbacks: интерфейс ${src.options} не найден в src/`);
        return [];
    }
    const only = sec.only ?? null;
    const out = [];
    for (const [name, entry] of collectInterfaceMembers(sources, src.options)) {
        if (only && !only.includes(name)) continue;
        if (!entry.isCallback) continue;
        out.push(entry);
    }
    if (only) {
        for (const n of only) {
            if (!out.some(e => e.name === n)) errors.push(`callbacks: колбэк "${n}" не найден в ${src.options}`);
        }
    }
    return out;
}

/** Члены интерфейса с учётом цепочки extends (свои перекрывают родительские). */
function collectInterfaceMembers(sources, name, seen = new Map(), depth = 0) {
    const src = sources.interfaces.get(name);
    if (!src || depth > 10) return seen;
    for (const p of src.parents ?? []) collectInterfaceMembers(sources, p, seen, depth + 1);
    for (const [k, v] of src.members) seen.set(k, v);
    return seen;
}

/** Таблица колбэков: имя · параметры · возврат · описание. */
function buildCallbacks(list) {
    if (!list.length) return '    <Callbacks />';
    const lines = ['    <Callbacks>'];
    for (const c of list) {
        const params = c.params ?? [];
        const returnsAttr = c.returns ? ` returns="${xmlEscape(c.returns)}"` : '';
        lines.push(`        <Callback name="${xmlEscape(c.name)}"${returnsAttr}`);
        lines.push(`                description="${xmlEscape(c.description)}"${params.length ? '' : ' />'}`);
        if (params.length) {
            lines.push('                >');
            for (const p of params) {
                lines.push(`            <Param name="${xmlEscape(p.name)}"` +
                    ` type="${xmlEscape(p.type)}"` +
                    ` description="${xmlEscape(p.description)}" />`);
            }
            lines.push('        </Callback>');
        }
    }
    lines.push('    </Callbacks>');
    return lines.join('\n');
}

// ── Сборка статьи целиком ─────────────────────────────────────────────
/**
 * Читает файл примера articles/<id>.example.html. Формат — три секции,
 * разделённые служебными комментариями: <!-- html -->, <!-- script -->, <!-- calls -->.
 * Служебные комментарии в XML не попадают: это только разделители файла примера.
 */
function readExample(article) {
    const path = join(docsDir, article.example);
    if (!existsSync(path)) {
        errors.push(`${article.id}: файл примера не найден: ${article.example}`);
        return { html: '', script: '' };
    }
    // Нормализуем окончания строк к LF: статьи генерируются детерминированно,
    // независимо от того, как редактор сохранил файл примера.
    const text = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
    const part = (name) => {
        const m = new RegExp(`<!-- ${name} -->\\n?([\\s\\S]*?)(?=\\n?<!-- \\w+ -->|$)`).exec(text);
        return m ? m[1].replace(/\s+$/, '') : '';
    };
    return { html: part('html'), script: part('script') };
}

/**
 * Собирает XML статьи целиком: Title/Summary и примеры — из манифеста и файла примера,
 * таблицы и вызовы — из JSDoc src/. Структура и отступы — как в прежних статьях.
 */
function buildArticleXml(article, api, t, sources) {
    const ex = readExample(article);
    const callbacks = collectCallbacks(article.sections.callbacks, sources);
    const exampleCalls = buildExampleCalls(api, t.varName, t.id);
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const lines = [];
    lines.push('<?xml version="1.0" encoding="UTF-8"?>');
    lines.push(`<Article id="${article.id}">`);
    lines.push(`    <Title>${esc(article.title)}</Title>`);
    lines.push(`    <Summary>${esc(article.summary ?? '')}</Summary>`);
    lines.push('');
    lines.push('    <Example>');
    lines.push('        <Html><![CDATA[' + ex.html + ']]></Html>');
    lines.push('        <Script><![CDATA[');
    lines.push(ex.script);
    lines.push('        ]]></Script>');
    lines.push('');
    lines.push('        <ExampleCalls><![CDATA[');
    lines.push(exampleCalls);
    lines.push('        ]]></ExampleCalls>');
    lines.push('    </Example>');
    lines.push('');
    lines.push('    <!-- GEN:Options -->');
    lines.push(buildOptions(api.options));
    lines.push('    <!-- /GEN -->');
    lines.push('');
    lines.push('    <!-- GEN:Methods -->');
    lines.push(buildMethods(api.methods, 'Methods', 'Method'));
    lines.push('    <!-- /GEN -->');
    lines.push('');
    lines.push('    <!-- GEN:Setters -->');
    lines.push(buildMethods(api.setters, 'Setters', 'Setter'));
    lines.push('    <!-- /GEN -->');
    lines.push('');
    lines.push('    <!-- GEN:Getters -->');
    lines.push(buildMethods(api.getters, 'Getters', 'Getter'));
    lines.push('    <!-- /GEN -->');
    lines.push('');
    lines.push('    <!-- GEN:Callbacks -->');
    lines.push(buildCallbacks(callbacks));
    lines.push('    <!-- /GEN -->');
    lines.push('</Article>');
    return lines.join('\n') + '\n';
}

// ── Основной проход ───────────────────────────────────────────────────
console.log('Генерация секций статей из TS-разметки\n');

/**
 * Заменяет содержимое тега <ExampleCalls>...</ExampleCalls> целиком.
 * Отдельный путь, потому что этот тег попадает в видимый код примера:
 * служебные XML-маркеры внутри него показались бы пользователю.
 */
function replaceExampleCalls(xml, content, articleId) {
    const re = /(<ExampleCalls>\s*<!\[CDATA\[)([\s\S]*?)(\]\]>\s*<\/ExampleCalls>)/;
    if (!re.test(xml)) {
        errors.push(`${articleId}: нет тега <ExampleCalls>`);
        return xml;
    }
    return xml.replace(re, (_, open, _body, close) => `${open}\n${content}\n        ${close}`);
}

/**
 * Заменяет блок между маркерами <!-- GEN:x --> ... <!-- /GEN -->.
 * Используется только для XML-секций (Options, Methods, Setters, Getters).
 */
function replaceBlock(xml, name, content, articleId) {
    const open = `<!-- GEN:${name} -->`;
    const close = '<!-- /GEN -->';
    const i = xml.indexOf(open);
    if (i < 0) {
        errors.push(`${articleId}: нет маркера ${open}`);
        return xml;
    }
    const j = xml.indexOf(close, i);
    if (j < 0) {
        errors.push(`${articleId}: нет маркера ${close} после ${open}`);
        return xml;
    }
    return xml.slice(0, i + open.length) + '\n' + content + '\n    ' + xml.slice(j);
}

const sources = readSources();

/**
 * Текстовая статья: XML из Title, Summary и произвольной HTML-вёрстки.
 * Ни `<Example>`, ни таблиц: ридер отрисует только Content.
 */
function buildTextArticleXml(article) {
    const htmlPath = join(docsDir, article.text);
    if (!existsSync(htmlPath)) {
        errors.push(`${article.id}: файл текста не найден: ${article.text}`);
        return null;
    }
    const body = readFileSync(htmlPath, 'utf8')
        .replace(/\r\n/g, '\n')
        .replace(/<!DOCTYPE[^>]*>/i, '')
        .trim();
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        `<Article id="${article.id}">`,
        `    <Title>${esc(article.title)}</Title>`,
        `    <Summary>${esc(article.summary ?? '')}</Summary>`,
        '',
        '    <Content><![CDATA[',
        body,
        '    ]]></Content>',
        '</Article>',
    ].join('\n') + '\n';
}

for (const article of TEXT_ARTICLES) {
    const xmlPath = join(docsDir, 'articles', `${article.id}.xml`);
    const xml = buildTextArticleXml(article);
    if (!xml) continue;
    writeFileSync(xmlPath, xml, 'utf8');
    console.log(`${article.id}: текстовая статья -> articles/${article.id}.xml`);
}

for (const t of TARGETS) {
    const api = buildTarget(sources, t);
    const xmlPath = join(docsDir, 'articles', `${t.id}.xml`);

    if (!existsSync(xmlPath)) {
        errors.push(`${t.id}: файл статьи не найден`);
        continue;
    }

    // XML статьи целиком генерируется из манифеста + файла примера: руками не правится.
    const article = manifest.articles.find(a => a.id === t.id);
    const xml = buildArticleXml(article, api, t, sources);
    writeFileSync(xmlPath, xml, 'utf8');

    const inh = (list) => list.filter(m => m.inheritedFrom).length;
    console.log(`${t.id}: опций ${api.options.length}, методов ${api.methods.length}` +
        ` (унаследовано ${inh(api.methods)}), сеттеров ${api.setters.length}` +
        ` (унаследовано ${inh(api.setters)}), геттеров ${api.getters.length}` +
        ` (унаследовано ${inh(api.getters)}) -> articles/${t.id}.xml`);
}

if (errors.length) {
    console.log('\nОшибки разметки:');
    for (const e of errors) console.log('  ERROR ' + e);
    console.log(`\n✗ Ошибок: ${errors.length}`);
    process.exit(1);
}
console.log('\n✓ Разметка корректна.');