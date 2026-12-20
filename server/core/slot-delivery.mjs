import { sameText } from '../extension/source-valid.mjs';
import { sourceMessage } from './source-basis.mjs';

export function deliverSlotParts({ all, kept, out, chosen, chosenNear, fit, gapOnly, minimumMisses, opts }, { displayGapLength, capacityExit }) {
    if (gapOnly) {
        const required = displayGapLength(out);
        if (fit.spare != null && required > fit.spare) return capacityExit(required);
    } else {
        for (const p of all) {
            if (!kept.has(p)) continue;
            p.delivery?.(out);
            if (p === chosen || p === chosenNear || p.candidate?.carry) p.candidate?.commit?.();
        }
    }
    const ids = gapOnly ? [] : [...kept].flatMap(p => [...(p.eventIds ?? []), ...(p.arrangementIds ?? [])]);
    if (ids.length) out.ids = [...new Set([...(out.ids ?? []), ...ids])];
    if (opts.recordReplay) {
        out.selection = { main: chosen?.candidate.sourceKey ?? null, near: chosenNear?.candidate.sourceKey ?? null };
        if (!gapOnly && opts.planner?.record !== false && minimumMisses?.size)
            out.minimumMisses = [...minimumMisses].flatMap(([part, room]) => part.minimumSource ? [{ ...part.minimumSource, ...room }] : []);
    }
    delete out.budgetLength;
    delete out.render;
    delete out.approved;
    return out;
}

function logSlotDeliveryGaps(store, { chatKey, speaker, anchor }, source, misses) {
    if (!store.logEvent || !misses?.length) return;
    const kind = 'slot_delivery_gap';
    const at = { ...sourceMessage(source), sid: source.sid ?? null };
    const prior = store.db?.prepare(`select 1 from events where chat_key = ? and kind = ?
        and json_extract(detail, '$.id') = ? and json_extract(detail, '$.speaker') = ?
        and json_extract(detail, '$.anchor') = ? and json_extract(detail, '$.at') = ?
        and json_extract(detail, '$.review') = ? limit 1`);
    for (const miss of misses) {
        const { id, review } = miss;
        if (!prior?.get(chatKey, kind, id, speaker, anchor, JSON.stringify(at), JSON.stringify(review)))
            store.logEvent(chatKey, kind, { ...miss, speaker, anchor, at, reason: 'capacity' });
    }
}

export function saveSlotDelivery(store, records, result, { saved, gapOnly, version, access, budgetKey, refreshTooLong }, { slotLength, knowsThrough }) {
    if (gapOnly || result.mode === 'capacity') return;
    const { chatKey, speaker, anchor } = saved;
    const length = slotLength(result.text, result.parts);
    const prior = store.db?.prepare('select text, ids, ver, authorization from slots where chat_key = ? and speaker = ? and anchor = ?')
        .get(chatKey, speaker, anchor);
    const match = /^(\d+):(.+)$/.exec(anchor ?? '');
    const through = match ? Number(match[1]) - 1 : -1;
    const source = match && store.currentMessages(chatKey)[through];
    const currentAnchor = source && sameText(source.fp, match[2]);
    if (currentAnchor) logSlotDeliveryGaps(store, saved, source, result.minimumMisses);
    const sameDelivery = prior?.authorization && prior.authorization === access.stamp && currentAnchor;
    const oldIds = sameDelivery ? JSON.parse(prior.ids ?? '[]') : [];
    let liveIds = oldIds;
    if (oldIds.length) {
        const knows = knowsThrough(through);
        const withdrawn = new Set((records?.eventArrangementWithdrawals?.(chatKey, { through }) ?? [])
            .flatMap(row => row.evidenceIds));
        const live = new Set((records?.visible(chatKey, { through }) ?? []).filter(r => !withdrawn.has(r.id) && knows(r)).map(r => r.id));
        if (prior.ver === version && oldIds.some(id => !live.has(id))) {
            const historical = new Set((records?.eventArrangements?.(chatKey, { through }) ?? [])
                .flatMap(chain => chain.changes.map(change => change.previousId)));
            if (oldIds.some(id => historical.has(id) && !live.has(id)))
                for (const r of records.visible(chatKey, { all: true, through })) {
                    if (historical.has(r.id) && !withdrawn.has(r.id) && !r.source_unknown && knows(r)) live.add(r.id);
                }
        }
        liveIds = oldIds.filter(id => live.has(id));
    }
    const ids = [...new Set([...liveIds, ...(result.ids ?? [])])];
    // 只为篇幅复用已定稿的正文，来源编号始终按同一有效位置的实际交付合并。
    const history = sameDelivery ? store.getSlotParts?.({ ...saved, withReplay: true }) : null;
    const oldBudget = history?.replay?.budget;
    const keepText = prior?.ver === version && oldBudget?.version === version && oldIds.length === liveIds.length
        && oldBudget.length > length && (oldBudget.key !== budgetKey || refreshTooLong);
    if (keepText) {
        if (ids.length !== oldIds.length || ids.some((id, i) => id !== oldIds[i]))
            store.putSlot({ ...saved, text: prior.text, ids, parts: history, ver: version, authorization: access.stamp });
    } else {
        const replay = { ...result.replay, budget: { version, key: budgetKey, length, selection: result.selection } };
        const row = { ...saved, text: result.text, ids, parts: { parts: result.parts ?? null, replay }, authorization: access.stamp };
        if (result.final) store.putSlot({ ...row, ver: version });
        // 暂用的程序场记也记录实际提供的材料，但不能作为定稿复用。
        else if (result.text) store.putGiven?.(row);
        if (result.mode !== 'test' && result.mode !== 'none')
            store.putCarry?.({ ...saved, carry: result.carry ?? [], authorization: access.stamp });
    }
}
