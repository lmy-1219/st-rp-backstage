// 模型常在字符串里用英文双引号引人说的话，JSON 因此断掉。
// 修法：一个 " 若前面（跳过空白）不是 { [ , : 、后面（跳过空白）也不是 : , } ]，就当作正文里的引号转义掉。
export function repairQuotes(json) {
    let out = '', inString = false;
    for (let i = 0; i < json.length; i++) {
        const c = json[i];
        if (c === '\\' && inString) { out += c + (json[i + 1] ?? ''); i++; continue; }
        if (c !== '"') { out += c; continue; }
        if (!inString) { inString = true; out += c; continue; }
        let j = i + 1;
        while (j < json.length && /\s/.test(json[j])) j++;
        if (j >= json.length || ':,}]'.includes(json[j])) { inString = false; out += c; }
        else out += '\\"';
    }
    return out;
}

export function decodeOutput(text) {
    const s = String(text).replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '');
    const start = s.indexOf('['), end = s.lastIndexOf(']');
    if (start < 0 || end < start) throw new Error('no_json_array');
    let body = s.slice(start, end + 1);
    let items, repaired = false;
    try { items = JSON.parse(body); } catch { body = repairQuotes(body); items = JSON.parse(body); repaired = true; }
    if (!Array.isArray(items)) throw new Error('not_array');
    return { items, repaired, body };
}

export function parseOutput(text) {
    return decodeOutput(text).items;
}
