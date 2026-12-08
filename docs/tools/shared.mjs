// Общая логика генератора и валидатора статей: чтобы оба скрипта понимали
// «колбэк» и манифест одинаково.

import ts from 'typescript';

/**
 * FunctionTypeNode, если тип — функция, либо union функции с null/undefined.
 * Иначе null. Именованный алиас функции (например, OnEachFeatureCallback)
 * колбэком не считается: его сигнатура не видна в месте объявления.
 */
export function unwrapFunctionType(typeNode) {
    if (!typeNode) return null;
    if (ts.isFunctionTypeNode(typeNode)) return typeNode;
    if (ts.isParenthesizedTypeNode(typeNode)) return unwrapFunctionType(typeNode.type);
    if (ts.isUnionTypeNode(typeNode)) {
        const parts = typeNode.types.filter(t =>
            t.kind !== ts.SyntaxKind.NullKeyword && t.kind !== ts.SyntaxKind.UndefinedKeyword);
        if (parts.length === 1) return unwrapFunctionType(parts[0]);
    }
    return null;
}

/**
 * Имена колбэков интерфейса (поля с типом-функцией), без учёта наследования.
 * Единое определение для генератора и валидатора.
 */
export function callbackNamesOf(sourceFile, interfaceName) {
    const names = [];
    sourceFile.forEachChild(node => {
        if (ts.isInterfaceDeclaration(node) && node.name.text === interfaceName) {
            for (const m of node.members) {
                if (m.name && ts.isIdentifier(m.name) && unwrapFunctionType(m.type)) {
                    names.push(m.name.text);
                }
            }
        }
    });
    return names;
}
