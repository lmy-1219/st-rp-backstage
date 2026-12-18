// 源串须已通过严格的 JSON.parse。保留实际键，避免 JSON.parse 只留下冲突中的最后一个值。
const isSpace = ch => ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';

function stringEnd(source, start) {
    for (let i = start + 1; i < source.length; i++) {
        if (source[i] === '\\') i++;
        else if (source[i] === '"') return i;
    }
    return source.length;
}

export function inspectRequestRows(source, parsed, { cell = null, receive = true } = {}) {
    const rows = cell === null ? parsed : parsed[cell];
    const requestIndexes = new Set();
    if (!Array.isArray(rows)) return { requestIndexes, answers: null };

    const stack = [], conflicts = new Set();
    let cellCount = 0;
    for (let i = 0; i < source.length; i++) {
        const ch = source[i], parent = stack.at(-1);
        if (ch === '"') {
            const end = stringEnd(source, i);
            if (parent?.keys) {
                let next = end + 1;
                while (isSpace(source[next])) next++;
                if (source[next] === ':') {
                    const key = JSON.parse(source.slice(i, end + 1));
                    if (parent.row != null && parent.keys.has(key)) conflicts.add(parent.row);
                    if (stack.length === 1 && key === cell) cellCount++;
                    parent.keys.add(key);
                    parent.key = key;
                } else if (parent.directRow && parent.key === '型' && JSON.parse(source.slice(i, end + 1)) === '请求核实') {
                    // 即使另一处同名键覆盖了这一次，整行也属于核验，不能进原记账。
                    requestIndexes.add(parent.row);
                }
            }
            i = end;
        } else if (ch === '[' || ch === '{') {
            const target = ch === '[' && (cell === null ? !parent : stack.length === 1 && parent.key === cell);
            const row = parent?.target ? parent.index : parent?.row;
            const directRow = ch === '{' && parent?.target;
            const keys = ch === '{' && (directRow || receive && (row != null || cell !== null && !parent)) ? new Set() : null;
            stack.push({ target, index: 0, row, directRow, keys });
        } else if (ch === ']' || ch === '}') {
            stack.pop();
        } else if (ch === ',' && parent?.target) {
            parent.index++;
        }
    }
    const answers = receive && (cell === null || cellCount === 1)
        ? rows.filter((row, index) => requestIndexes.has(index) && !conflicts.has(index) && row?.型 === '请求核实') : null;
    return { requestIndexes, answers };
}

export function requestReplyRows(source, parsed, options) {
    return inspectRequestRows(source, parsed, options).answers;
}
