import { resolveIdentity, sameIdentity } from './cast.mjs';

export function refusalParts(r, byId, roster, materialSources, allows = () => true) {
    const seen = [], parts = [];
    for (const link of r.refused_by ?? []) {
        const refusal = byId.get(link.id);
        if (!refusal || !allows(refusal)) continue;
        const { holder, holder_name: name } = refusal;
        if (!holder || !name) continue;
        const person = holder.startsWith('name:') ? resolveIdentity(roster, name).person : { avatar: holder, name };
        if (!person || seen.some(other => sameIdentity(other, person, roster))) continue;
        seen.push(person);
        parts.push({ text: `（${name}推掉了）`, sources: materialSources(refusal) });
    }
    return parts;
}

// 回忆与记录读口从原入口传入，避免把取材层接进现有的循环依赖。
export function takeSlotMaterial({ visible, through, knows, refusalRoster, recallOptions, readHistoryTime },
    { selectMaterial, renderPlain, recordParts, partsText, materialSources, TEXT_PARTS }) {
    let byId, roster;
    const allowsRefusal = r => r.pos <= through && knows(r);
    const projected = knows ? visible.map(r => {
        if (!r.refused_by?.length || !knows(r)) return r;
        byId ??= new Map(visible.map(row => [row.id, row]));
        roster ??= refusalRoster();
        const extra = refusalParts(r, byId, roster, materialSources, allowsRefusal);
        if (!extra.length) return r;
        const parts = [...recordParts(r), ...extra];
        const descriptors = Object.getOwnPropertyDescriptors(r);
        descriptors.text.value = partsText(parts);
        descriptors[TEXT_PARTS] = { value: parts };
        return Object.defineProperties({}, descriptors);
    }) : visible;
    const { messages, knowsRecord, ...options } = recallOptions();
    const material = selectMaterial({ ...options, messages, records: projected, knowsRecord });
    const historyTimeAt = readHistoryTime();
    material.historyWhen = r => r.lesson || material.state.includes(r) || material.open.includes(r) ? material.when(r) : historyTimeAt(r.pos);
    const cut = { ...material };
    if (knowsRecord) for (const key of ['hits', 'plainHits', 'state', 'open', 'pool', 'lessons']) cut[key] = material[key].filter(knowsRecord);
    if (['plainHits', 'state', 'open', 'lessons'].some(key => cut[key].length !== material[key].length))
        Object.defineProperty(cut, 'cutChars', { value: Math.max(0, renderPlain(material, null, { cap: Infinity }).length - renderPlain(cut, null, { cap: Infinity }).length) });
    const byPos = new Map(messages.map(m => [m.pos, m.text]));
    return { material: cut, messageText: pos => byPos.get(pos) ?? '' };
}

// 事账说关了的不再当"惦记着、问过没回音"给：有回音、失效的要求；关了的约定（没关的远期约定照旧在"惦记着"里，约定那块只给今天、过了时候的）；钱、规矩各归各的块
const CLOSED = new Set(['办了', '改了', '黄了', '过去了', '失效', '有回音']);
export function pendingRecallSkips(pendingLedger, skipOpen, { camera }) {
    const pendingSkip = pendingLedger && !camera ? pendingLedger.items
        .filter(x => (x.kind === '要求' && CLOSED.has(x.status)) || (x.kind === '约定' && CLOSED.has(x.status)) || ['钱', '规矩'].includes(x.kind))
        .map(x => x.source?.id).filter(x => x != null) : [];
    return new Set([...(skipOpen ?? []), ...pendingSkip]);
}
