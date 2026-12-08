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
const TARGETS = [
    {
        id: 'marker',
        optionsInterface: 'MarkerOptions',
        classes: ['Marker'],
        inheritFrom: 'SpatialObject',
        varName: 'marker',
        exclude: [],
    },
    {
        // Статья про слой: читатель работает с pieLayer, а не с отдельным маркером.
        // Документируется только то, что применяется ко всему слою (@scope layer).
        id: 'diagram-pie',
        // Опции — конфиг diagram слоя (DiagramLayerConfig), методы — слойные (@scope layer).
        optionsInterface: 'DiagramLayerConfig',
        classes: ['GeoJSONLayer'],
        inheritFrom: null,
        varName: 'pieLayer',
        // Ключ словаря @applies, по которому выбирается описание опции/метода.
        // Опция/метод без описания для этого ключа в статью не попадает.
        articleType: 'pie',
        // Публичные члены, которые документируются только если помечены @scope layer.
        scope: 'layer',
        exclude: [],
    },
    {
        // Та же API-поверхность, что и diagram-pie: императивный вариант
        // (diagramToOptions) описывает те же опции и методы слоя.
        id: 'diagram-pie-imperative',
        optionsInterface: 'DiagramLayerConfig',
        classes: ['GeoJSONLayer'],
        inheritFrom: null,
        varName: 'pieLayer',
        articleType: 'pie',
        scope: 'layer',
        exclude: [],
    },
];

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
                    members.set(m.name.text, {
                        name: m.name.text,
                        type: doc.type ?? typeToText(m.type, sf),
                        default: doc.default ?? '—',
                        required: 'required' in doc || !m.questionToken,
                        description: doc.desc,
                        applies: doc.applies,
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

for (const t of TARGETS) {
    const api = buildTarget(sources, t);
    const xmlPath = join(docsDir, 'articles', `${t.id}.xml`);

    if (!existsSync(xmlPath)) {
        errors.push(`${t.id}: файл статьи не найден`);
        continue;
    }

    let xml = readFileSync(xmlPath, 'utf8');
    xml = replaceBlock(xml, 'Options', buildOptions(api.options), t.id);
    xml = replaceBlock(xml, 'Methods', buildMethods(api.methods, 'Methods', 'Method'), t.id);
    xml = replaceBlock(xml, 'Setters', buildMethods(api.setters, 'Setters', 'Setter'), t.id);
    xml = replaceBlock(xml, 'Getters', buildMethods(api.getters, 'Getters', 'Getter'), t.id);
    xml = replaceExampleCalls(xml, buildExampleCalls(api, t.varName, t.id), t.id);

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