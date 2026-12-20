import { sourceIdsFromBrief } from './planner.mjs';

const ORIGINAL_CANDIDATE = '最初候选写的是（其中已谈妥改动的条件，以本次现行安排为准）：';
const CURRENT_CANDIDATE = '这件事按现行安排看待，是否接着做、怎样处理由当前场面和本人决定。';
const candidateText = ['surface', 'respond', 'know', 'origin', 'fit', 'errand', 'entryText',
    'causeText', 'early_why', 'sink', 'if_sunk', 'if_taken', 'signpost'];

export function supersededArrangements(records, chatKey, through) {
    const changes = records?.eventArrangements?.(chatKey, { through }) ?? [];
    return new Map(changes.flatMap(chain => chain.changes.map(change => [change.previousId, chain])));
}

function exactCondition(candidate, row, owner, object) {
    const when = row.promise?.when;
    if (!when || !object || !when.includes(object) || row.holder !== owner || !row.holder_name) return false;
    const fields = [candidate.surface, candidate.origin, candidate.errand, candidate.respond, candidate.know].filter(Boolean);
    return (row.quotes ?? []).some(quote => {
        const clauses = quote.split(/[。！？.!?；;\n]/u);
        return clauses.some(clause => {
            const at = clause.indexOf(when);
            if (at < 0 || clause.indexOf(when, at + when.length) >= 0) return false;
            const tail = clause.slice(at + when.length).trim();
            const term = tail.startsWith('我') ? tail.slice(1) : tail.startsWith(row.holder_name) ? tail.slice(row.holder_name.length) : tail;
            if (!term) return false;
            const exact = [when + term, when + row.holder_name + term];
            return fields.some(text => text.split(/[。！？.!?；;\n]/u).some(line => exact.some(fragment => line.trim().endsWith(fragment))));
        });
    });
}

export function arrangementRecord(candidate, superseded, brief, withSources) {
    if (!candidate || !superseded.size || !brief) return null;
    const { records: supplied } = sourceIdsFromBrief(brief);
    const binding = candidate.promise_ref;
    if (binding != null) return supplied.has(binding) && superseded.has(binding) ? binding : null;
    const references = [
        candidate.cause?.type === 'record' ? candidate.cause.id : null,
        ...(candidate.entryBasis?.records ?? []),
        ...(candidate.conditions ?? []).map(condition => condition.basis?.type === 'record' ? condition.basis.id : null),
    ].filter(Number.isSafeInteger);
    const sources = new Set(references.filter(id => supplied.has(id) && superseded.has(id)));
    if (references.length || !withSources) return sources.size === 1 ? sources.values().next().value : null;
    return withSources(supplied, (row, owner, object) => exactCondition(candidate, row, owner, object));
}

// 候选的自由文本没有逐句出处。知情完整时保留原候选的迹象和写法，明确其中改过的是旧情形。
// 其他人只从本轮有权看的材料行动。档案、候选选择、调度及守卫仍用原件。
export function arrangementCandidate(item, arrangement) {
    if (!item || !arrangement) return item;
    const shown = { ...item };
    for (const key of candidateText) if (shown[key] && !arrangement.independent?.(shown[key]))
        shown[key] = arrangement.historical ? ORIGINAL_CANDIDATE + shown[key] : null;
    if (!arrangement.historical) {
        shown.title = null;
        if (arrangement.material) {
            if (item.surface) shown.surface = CURRENT_CANDIDATE;
            if (item.sink) shown.sink = CURRENT_CANDIDATE;
        }
    }
    return shown;
}

function arrangementArrival(arrival, arrangement) {
    if (!arrival || !arrangement) return arrival;
    const historical = arrangement.historical;
    const sourceText = value => value && historical ? ORIGINAL_CANDIDATE + value : '';
    const message = value => value && { ...value, surface: sourceText(value.surface), respond: sourceText(value.respond) };
    return { ...arrival, why: sourceText(arrival.why), sent: message(arrival.sent), earlier: message(arrival.earlier) };
}

export function materialForArrival(arrival, arrangementOf, findCandidate) {
    const source = arrival?.sourceStep;
    const candidate = source?.kind === 'pocket' ? findCandidate(source.id) : null;
    const arrangement = arrangementOf(candidate, source?.kind === 'promise' ? source.id : null);
    return { arrival: arrangementArrival(arrival, arrangement), arrangement };
}

export function materialForDoor(item, arrangementOf, findCandidate, clean) {
    const arrangement = item.sent && arrangementOf(findCandidate(item.source?.id));
    const text = (item.lines ?? []).map(clean);
    const lines = !arrangement ? text : arrangement.historical
        ? text.map(why => arrangementArrival({ why }, arrangement).why)
        : [item.sent.way === '电话' ? '打来过电话' : '发来过消息'];
    return { item: { ...item, lines }, arrangement };
}

export function arrangementLines(lines, arrangement) {
    const material = arrangement?.material?.lines;
    if (lines == null) return material ?? lines;
    return lines.length && material ? [...lines, ...material] : lines;
}
