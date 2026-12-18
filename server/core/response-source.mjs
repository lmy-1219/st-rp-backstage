import { legacyMenuRefusals } from './menu-evidence.mjs';
import { requestResponseScope } from './request-choice.mjs';

export const asBackendChoice = ({ item, row, reply }) => ({
    menu: item.menu, version: item.version, part: item.part, instance: item.instance,
    sid: reply.sid, pos: reply.pos, choice: row.choice, revision: row.revision,
    request: item.request, order: item.order ?? null, proposedAt: item.proposedAt, receivedAt: item.receivedAt,
});

export function legacyResults(m, indexedRows, candidates, groups, choices, recordsById, { includeCovered = false } = {}) {
    if (!indexedRows.length) return [];
    const entries = candidates.flatMap(c => [...groups.get(c.id).values()].map(e => ({ part: c.part, e })));
    const receiptPositions = entries.flatMap(({ e }) => e.receipt ? [e.receipt.pos] : []);
    const settled = m.legacyPresentedAt ?? Math.min(...receiptPositions);
    if (!Number.isFinite(settled)) return [];
    return legacyMenuRefusals({ ...m, status: 'shown', settled_pos: settled }, indexedRows).flatMap(({ target, refusal }) => {
        const original = recordsById.get(target.id);
        if (!original || !recordsById.has(refusal.id)) return [];
        const matched = entries.filter(({ e }) => {
            const proposal = e.proposal.pos === target.pos && original.quotes.includes(e.proof.quote);
            const relay = e.receipt?.pos === target.pos && e.receiptProof?.relayQuote && original.quotes.includes(e.receiptProof.relayQuote);
            return proposal || relay;
        });
        const unique = matched.length === 1 ? matched[0] : null;
        const decisionFloor = unique?.e.complete?.message.pos;
        const scope = refusal.holder === 'user' && refusal.pos > decisionFloor ? { part: unique.part, instance: unique.e.id } : null;
        const override = scope && choices.find(c => c.instance === scope.instance && c.pos === refusal.pos)?.choice;
        return override && !includeCovered ? [] : [{ target, refusal, scope, matched: unique, covered: !!override, override }];
    });
}

export function refusalResponseRows(store, records, chatKey, through, base) {
    // 和回应事实共用按钮来源和历史联系。这里只读来源，不展开呈现、收尾或其结果摘要。
    if (!store.responseMenuHistory) return [];
    const menus = store.responseMenuHistory(chatKey, { through, excludeRefusalProjection: true });
    if (!menus.length) return [];
    const scope = requestResponseScope(store, records, chatKey, through, menus);
    if (!scope) return [];
    const candidates = Map.groupBy(scope.candidates, c => c.menu);
    const resolved = Map.groupBy(scope.resolved, r => r.item.menu);
    const visible = base.rows.filter(r => !base.bases.has(r.id));
    const byId = new Map(visible.map(r => [r.id, r]));
    const targets = Map.groupBy(visible.filter(r => r.refused_by?.length), r => r.matter?.menu);
    return menus.flatMap(m => {
        if (m.requestWithdrawn) return [];
        const entries = resolved.get(m.id) ?? [];
        const choices = entries.map(asBackendChoice);
        const legacy = legacyResults(m, targets.get(m.id) ?? [], candidates.get(m.id) ?? [], scope.groups, choices, byId, { includeCovered: true });
        return [{ menu: m, context: scope.context, choices: entries.filter(({ row }) => row.choice === 'reject'),
            legacy: legacy.filter(({ matched }) => !matched?.e.withdrawn).map(({ target, refusal, scope, covered }) =>
                ({ target, refusal: byId.get(refusal.id), scope, covered })) }];
    });
}
