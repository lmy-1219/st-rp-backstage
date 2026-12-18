// 改派只影响进场调度，原姓名供存档时按真实卡身份锁定。
export const PARSED_RESPONSE_INITIATOR = Symbol('parsedResponseInitiator');
export const PARSED_RESPONSE_PARTS = Symbol('parsedResponseParts');

const responseFields = new Set(['应答', '含接受后专属材料', '应答分项']);
const jsonPrimitive = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/;
const bareKey = /^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u;

// JSON.parse 仍负责实际解析。这里只认结构边界和键的原始出现次数，
// 因此外头少一个逗号时，仍能单独核对同一位置上写完整的事件。
function readEventSpans(text, eventKey) {
    const body = text.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
    const stack = [], events = [];
    let arrays = 0, previous = '';
    const completed = () => arrays === 1 ? events : [];
    for (const { 0: token, index } of body.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}\[\]:,]|[^"{}\[\]:,\s]+|"/g)) {
        const parent = stack.at(-1);
        if (!parent && token !== '{') return [];
        if (token === ':') {
            if (parent.open === '{' && previous.startsWith('"')) {
                try { parent.key = JSON.parse(previous); } catch { return completed(); }
                if (parent.kind === 'root' && parent.key === eventKey) arrays++;
                if ((parent.kind === 'event' && responseFields.has(parent.key))
                    || (parent.kind === 'row' && (parent.key === '请求' || parent.key === '内容'))) {
                    if (parent.keys.has(parent.key)) parent.event.conflict = true;
                    parent.keys.add(parent.key);
                }
            } else if (parent.kind === 'root' && previous === eventKey) arrays++;
        } else if (token === '{' || token === '[') {
            let kind, event = parent?.event;
            if (!parent) kind = 'root';
            else if (token === '[' && parent.kind === 'root' && parent.key === eventKey) kind = 'events';
            else if (parent.kind === 'events') {
                kind = token === '{' ? 'event' : null;
                event = kind ? { start: index } : null;
                events.push(event);
            } else if (token === '[' && parent.kind === 'event' && parent.key === '应答分项') kind = 'rows';
            else if (token === '{' && parent.kind === 'rows') kind = 'row';
            if (parent) parent.key = null;
            stack.push({ open: token, kind, event, keys: new Set() });
        } else if (token === '}' || token === ']') {
            if (parent.open !== (token === '}' ? '{' : '[')) return completed();
            if (parent.kind === 'event') parent.event.text = body.slice(parent.event.start, index + 1);
            stack.pop();
            if (!stack.length) return body.slice(index + 1).trim() ? [] : completed();
        } else {
            // 裸键只为找回边界。分项仍须来自能单独被 JSON.parse 收下的事件。
            const unquoted = parent.open === '{' && bareKey.test(token) && body.slice(index + token.length).trimStart().startsWith(':');
            if (token !== ',' && !(token.startsWith('"') && token.length > 1) && !jsonPrimitive.test(token) && !unquoted) return completed();
            if (parent.kind === 'events' && token !== ',') events.push(null);
            parent.key = null;
        }
        previous = token;
    }
    return completed();
}

function eventSignatures(spans) {
    const counts = new Map();
    const orderedFields = (_, value) => value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value;
    const signatures = spans.map(span => {
        if (!span?.text) return null;
        let key;
        try { key = JSON.stringify(JSON.parse(span.text), orderedFields); } catch { return null; }
        counts.set(key, (counts.get(key) ?? 0) + 1);
        return key;
    });
    return { counts, signatures };
}

export function verifiedResponseEvents(text, eventKey, repairSource) {
    const spans = readEventSpans(text, eventKey);
    const unambiguous = span => span?.text && !span.conflict;
    if (repairSource == null) return spans.map(unambiguous);
    const originals = readEventSpans(repairSource, eventKey);
    const before = eventSignatures(originals), after = eventSignatures(spans);
    return spans.map((span, i) => {
        const signature = after.signatures[i];
        return unambiguous(span) && unambiguous(originals[i]) && signature === before.signatures[i]
            && before.counts.get(signature) === 1 && after.counts.get(signature) === 1;
    });
}

export function parseResponseParts(item, respond) {
    const rows = item?.应答分项;
    if (item?.含接受后专属材料 !== true || !Array.isArray(rows) || item.应答 !== respond) return null;
    const parts = [], requests = new Set();
    for (const row of rows) {
        if (!row || typeof row !== 'object' || Array.isArray(row)
            || Object.keys(row).length !== 2 || !Object.hasOwn(row, '请求') || !Object.hasOwn(row, '内容')
            || typeof row.内容 !== 'string' || !row.内容.trim()) return null;
        if (row.请求 !== null) {
            const name = typeof row.请求 === 'string' ? row.请求.trim() : '';
            if (!name || requests.has(name)) return null;
            requests.add(name);
        }
        parts.push({ request: row.请求, content: row.内容 });
    }
    return requests.size && fullResponse(parts) === respond ? parts : null;
}

export const fullResponse = parts => parts.map(part => part.content).join('');
export const publicResponse = parts => fullResponse(parts.filter(part => part.request === null));

// 手交返回退件及照收提醒，分项通过核对时，诊断里的应答也只给普通部分。
export function publicResponseNote(note, parts) {
    if (!parts) return note;
    const { 含接受后专属材料, 应答分项, 应答, ...item } = note.item;
    const respond = publicResponse(parts);
    return { ...note, item: { ...item, ...(应答 === undefined ? { respond } : { 应答: respond }) } };
}
