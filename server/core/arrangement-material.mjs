import { TEXT_PARTS } from './records.mjs';

// 副本只供这次表演或规划。撤证号由改约主件一次核定，原账和已收录的正文照常保留。
export function arrangementSupplyRows(rows, withdrawals = [], originals = []) {
    if (!withdrawals.length) return rows;
    const withdrawnIds = new Set(withdrawals.flatMap(edge => [edge.currentId, ...edge.evidenceIds]));
    const previousIds = new Set(withdrawals.map(edge => edge.previousId));
    const byId = new Map(rows.filter(row => !withdrawnIds.has(row.id)).map(row => [row.id, row]));
    for (const row of originals) {
        if (!byId.has(row.id) && previousIds.has(row.id) && !withdrawnIds.has(row.id)
            && withdrawnIds.has(row.superseded_by?.id)) byId.set(row.id, row);
    }
    const storedLinks = ['closed_by', 'answered_by', 'superseded_by'];
    return [...byId.values()].map(row => {
        const removed = storedLinks.filter(key => withdrawnIds.has(row[key]?.id));
        const detached = withdrawnIds.has(row.ref_id);
        const links = row.record_links?.filter(link => !withdrawnIds.has(link.to));
        if (!removed.length && !detached && links?.length === row.record_links?.length) return row;
        const fields = Object.getOwnPropertyDescriptors(row);
        for (const key of removed) delete fields[key];
        if (fields.record_links && links.length !== row.record_links.length) fields.record_links.value = links;
        if (detached) {
            // 原记录仍可用，只去掉程序从失据原号拼来的扩写。
            delete fields.ref_id;
            delete fields.refers;
            delete fields[TEXT_PARTS];
            fields.text.value = row.raw_text ?? row.text;
        }
        return Object.defineProperties({}, fields);
    }).sort((a, b) => a.pos - b.pos || a.id - b.id);
}


export function arrangementHistoryIds(arrangements) {
    return [...new Set(arrangements.flatMap(chain => chain.changes.map(change => change.previousId)))];
}

// 这里只投影甲核定的关系。每一段经过需要独立可知的原话和依据，最新条件则可单独提供。
export function projectArrangement(chain, { byId, canReadSource, describe, currentFact }) {
    const original = byId.get(chain.originalId);
    const last = chain.changes.at(-1);
    const facts = [];
    if (original) facts.push({
        text: '最初要求：' + describe(original), pos: original.pos, at: original.pos,
        recordId: original.id, ids: [original.id], historical: true, keepCore: true,
    });
    const knownChanges = new Set();
    for (const change of chain.changes) {
        const previous = byId.get(change.previousId), current = byId.get(change.currentId);
        const evidence = change.evidenceIds.map(id => byId.get(id));
        if (!previous || !current || evidence.some(row => !row)
            || (change.confirmation && !canReadSource?.(change.confirmation))) continue;
        knownChanges.add(change);
        const discussion = evidence.filter(row => row.id !== previous.id && row.id !== current.id);
        const texts = [...new Set(discussion.map(describe).filter(Boolean))];
        if (change !== last) texts.push(describe(current));
        facts.push({
            text: texts.length ? '后来谈妥的变化：' + texts.join('。') : '后来双方谈妥调整了这项要求',
            pos: current.pos, at: Math.max(current.pos, ...evidence.map(row => row.pos)),
            recordId: current.id, ids: [previous.id, ...change.evidenceIds, current.id],
            result: true, keepCore: true,
        });
    }

    const row = last && byId.get(last.currentId);
    const current = row && currentFact(row);
    if (current) facts.push({ ...current, pos: row.pos, recordId: row.id, keepCore: true });
    return { facts, current, historical: !!(original && current && knownChanges.size === chain.changes.length) };
}
