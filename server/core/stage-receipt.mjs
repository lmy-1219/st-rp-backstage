// 阶段只存明确声明。有效收件人从履约读口临时取，不回写规划原文。
export const STAGE_RECEIPT = Symbol('stage receipt');

const boundary = /[，,。；;！？!?\n]/u;
const exactKeys = (row, keys) => row && typeof row === 'object' && !Array.isArray(row)
    && Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row, key));

// 修格式时只认原回复中已写全的节点。重复的键会遮住原声明，整份声明按未给处理。
function stageNodeFrom(text) {
    const tokens = [...text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}\[\]:,]/g)];
    const stack = [], nodes = [];
    let opening = null, ambiguous = false;
    for (const [i, { 0: token, index }] of tokens.entries()) {
        const frame = stack.at(-1);
        if (token.startsWith('"') && tokens[i + 1]?.[0] === ':') {
            const key = JSON.parse(token);
            if (stack.length === 1 && key === '节点') {
                nodes.push(null);
                if (tokens[i + 2]?.[0] === '{') opening = tokens[i + 2].index;
            }
            if (stack.length >= 2 && opening != null && frame.keys.has(key)) ambiguous = true;
            frame?.keys.add(key);
        }
        if (token === '{' || token === '[') stack.push({ token, keys: new Set() });
        if (token === '}' || token === ']') {
            if (frame?.token !== (token === '}' ? '{' : '[')) return null;
            if (opening != null && stack.length === 2) {
                nodes[nodes.length - 1] = JSON.parse(text.slice(opening, index + 1));
                opening = null;
            }
            stack.pop();
        }
    }
    return !ambiguous && nodes.length === 1 ? nodes[0] : null;
}

export function verifiedStageReceiptNode(text, node, repairSource) {
    const matches = source => {
        let original;
        try { original = stageNodeFrom(source); } catch { return false; }
        const sort = (_, v) => v && typeof v === 'object' && !Array.isArray(v)
            ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v;
        return original?.算成 === node.算成 && JSON.stringify(original?.随约收件, sort) === JSON.stringify(node.随约收件, sort);
    };
    return matches(text) && (repairSource == null || matches(repairSource));
}

function completeReceiptItem(condition, from, to) {
    const before = condition.slice(0, from), text = condition.slice(from, to), after = condition.slice(to);
    // 顿号可把几个对象接在同一个动作上。即使换行也不能用它拆出独立收件项。
    if (before.trimEnd().endsWith('、') || text.endsWith('、') || after.trimStart().startsWith('、')) return false;
    const left = before.replace(/[\p{Zs}\t]+$/u, '');
    const right = after.replace(/^[\p{Zs}\t]+/u, '');
    return (!left || boundary.test(left.at(-1))) &&
        (!right || right.startsWith('\r\n') || boundary.test(right[0]) || boundary.test(text.at(-1)));
}

export function stageReceiptDeclarations(node, condition, source) {
    const declarations = node?.随约收件;
    if (!condition || typeof node?.算成 !== 'string' || node.算成.trim() !== condition || !Array.isArray(declarations) || !source) return [];
    const spans = declarations.flatMap(row => {
        if (typeof row?.条件 !== 'string' || !row.条件.trim() || row.条件 !== row.条件.trim()) return [];
        const occurrences = [];
        for (let from = condition.indexOf(row.条件); from >= 0; from = condition.indexOf(row.条件, from + 1))
            occurrences.push({ row, from, to: from + row.条件.length });
        return occurrences;
    });
    return spans.flatMap(({ row, from, to }, index) => {
        const { 条件: text, 收件人: name, 依据: basis } = row;
        if (row.关系 !== '仅依本约' || !exactKeys(row, ['条件', '收件人', '依据', '关系'])
            || !exactKeys(basis, ['记录']) || !Number.isSafeInteger(basis.记录) || basis.记录 <= 0
            || typeof name !== 'string' || !name || condition.lastIndexOf(text) !== from
            || !completeReceiptItem(condition, from, to)
            || spans.some((p, i) => i !== index && (from < p.to && p.from < to || p.row.依据?.记录 === basis.记录))) return [];
        const at = text.indexOf(name);
        if (at < 0 || at !== text.lastIndexOf(name)) return [];
        const version = source(basis.记录, name, text);
        if (!version) return [];
        return [{ ...row, 依据: { ...basis, 版本: version }, 位置: from + at }];
    });
}

export function stageReceiptProjection(node, store, chatKey, through) {
    const { 随约收件: declarations, ...value } = node;
    if (!Array.isArray(declarations) || !declarations.length) return value;
    const proofs = [];
    for (const row of [...declarations].sort((a, b) => b.位置 - a.位置)) {
        const id = row?.依据?.记录, version = row?.依据?.版本, at = row?.位置, name = row?.收件人;
        if (!Number.isSafeInteger(at) || !name || node.算成.slice(at, at + name.length) !== name) continue;
        const proof = store.stageReceiptOf?.(chatKey, { basis: { id }, promiseVersion: version }, through);
        if (!proof) continue;
        proofs.push(proof);
        if (proof.name) value.算成 = value.算成.slice(0, at) + proof.name + value.算成.slice(at + name.length);
    }
    Object.defineProperty(value, STAGE_RECEIPT, { value: {
        basis: JSON.stringify([value.算成, proofs]), pending: proofs.some(p => p.name && !p.receipt),
    } });
    return value;
}