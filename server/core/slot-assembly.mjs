import { resolveSlotMinimumConflict } from './slot-minimum.mjs';

const partSize = p => p.lines.reduce((length, line) => length + line.length + 1, 0);
const recallLength = base => (base.text?.length ?? 0) + (base.mode === 'narrative' ? 0 : base.material.cutChars ?? 0);

export function classifySlotParts(all, widths, category) {
    const groups = widths.map((_, i) => all.filter(p => category(p) === i));
    return { widths, groups };
}

export function assembleSlot({ all, episodes, events = [], fit, pool, gapOnly, asked, budget }, {
    recall, render, slotLength, fitParts, capacityExit,
    legacyBase, legacyCurrent, legacyEpisode, emptyEpisode, used, renderFrame, episodeText, priority,
}) {
    const { widths, groups } = budget;
    const eligibleEvents = events.map(variants => variants.filter(part => !part.missingActionBasis)).filter(variants => variants.length);
    let kept, out;
    if (pool == null) {
        const legacy = recall(undefined);
        kept = new Set([...fitParts(0, legacyBase(groups[0]), widths[0]),
            ...fitParts(recallLength(legacy), groups[2], Math.round(widths[2] * fit.s)),
            ...fitParts(0, legacyCurrent(), widths[1])]);
        out = render(kept, legacy, legacyEpisode());
    } else {
        let memory = recall(0), episode = emptyEpisode;
        kept = new Set(all.filter(p => p.tier === 0 && p.lines.length));
        out = render(kept, memory, episode);
        const required = slotLength(out.text, out.parts);
        if (fit.spare != null && (fit.spare === 0 || (!gapOnly && required > fit.spare)))
            return { capacity: capacityExit(required) };
        let limit = Math.max(required, pool);
        const frame = renderFrame();
        const fixed = frame.budgetLength;
        const factor = Math.max(0, pool - fixed) / (2 * widths.reduce((a, b) => a + b));
        const tryEpisode = (count, cap, minimum = false) => {
            const text = episodeText(count);
            if (!text) return false;
            const result = render(kept, memory, text);
            if ((minimum ? slotLength(result.text, result.parts) : used(result)) > cap) return false;
            episode = text;
            out = result;
            return true;
        };
        const initialLimit = limit;
        const fixedParts = kept;
        const current = groups[1].filter(priority);
        const protectedCurrent = current.filter(part => part.minimumNeed || part.minimumDelivery);
        const ordinaryCurrent = current.filter(part => !protectedCurrent.includes(part));
        const firstText = episodes?.rows ? episodeText(1) : '';
        const firstEpisode = firstText ? { text: firstText } : null;
        const assembledLength = result => slotLength(result.text, result.parts);
        const addToLimit = () => { limit = Math.max(limit, Math.min(fit.spare ?? Infinity, used(out))); };
        const tryMinimum = part => {
            if (kept.has(part)) return true;
            const trial = new Set([...kept, part]);
            const result = render(trial, memory, episode);
            if (assembledLength(result) > (fit.spare ?? limit)) return false;
            kept = trial;
            out = result;
            addToLimit();
            return true;
        };
        if (eligibleEvents.length) for (const part of protectedCurrent) tryMinimum(part);
        // 一场符合资格的摘要须按标题和经过的完整长度先占用最低保障。
        if (firstEpisode && tryEpisode(1, fit.spare ?? limit, true)) addToLimit();
        if (eligibleEvents.length) for (const part of ordinaryCurrent) tryMinimum(part);
        for (const variants of eligibleEvents) variants.some(tryMinimum);

        if (eligibleEvents.length) {
            const cap = fit.spare ?? limit;
            // 首场也完整参加冲突试排。用现有摘要位置渲染，不把试排项记作实收的块。
            const candidates = [...protectedCurrent, ...(firstEpisode ? [firstEpisode] : []), ...ordinaryCurrent];
            const withEpisode = episode ? new Set([...kept, firstEpisode]) : kept;
            const fits = trial => {
                const first = firstEpisode && trial.has(firstEpisode);
                const parts = first ? new Set([...trial].filter(part => part !== firstEpisode)) : trial;
                return assembledLength(render(parts, memory, first ? firstEpisode.text : emptyEpisode)) <= cap;
            };
            const resolved = resolveSlotMinimumConflict({ fixed: fixedParts, kept: withEpisode, candidates, events: eligibleEvents, fits });
            if (resolved) {
                episode = firstEpisode && resolved.delete(firstEpisode) ? firstEpisode.text : emptyEpisode;
                kept = resolved;
                out = render(kept, memory, episode);
                limit = initialLimit;
                addToLimit();
            }
        }

        const grow = (i, cap, eligible = groups[i]) => {
            cap = Math.min(limit, cap);
            if (used(out) >= cap) return;
            if (i === 3) {
                for (let n = episodes?.rows?.length ?? 0; n > 0; n--) if (tryEpisode(n, cap)) break;
                return;
            }
            const pending = eligible.filter(p => !kept.has(p));
            let room = cap - used(out);
            if (i === 2) {
                // 先按整行缩减基础回忆，再用未占用的份额容纳其他回忆材料。
                let budget = memory.text.length + room;
                let expanded = recall(budget);
                let result = render(kept, expanded, episode);
                while (used(result) > cap && expanded.text.length > memory.text.length) {
                    budget = Math.min(budget, expanded.text.length) - 1;
                    if (budget < 0) break;
                    expanded = recall(budget);
                    result = render(kept, expanded, episode);
                }
                if (used(result) <= cap) { memory = expanded; out = result; }
                room = cap - used(out);
            }
            while (room > 0 && pending.length) {
                const selected = fitParts(0, pending, room);
                if (!selected.length) break;
                const trial = new Set([...kept, ...selected]);
                const result = render(trial, memory, episode);
                if (used(result) <= cap) { kept = trial; out = result; break; }
                room = selected.reduce((sum, p) => sum + partSize(p), 0) - 1;
            }
        };
        const fillRemainder = () => {
            for (const [i, width] of widths.entries()) {
                const occupied = groups[i].filter(p => kept.has(p)).reduce((sum, p) => sum + partSize(p), 0)
                    + (i === 2 ? memory.text.length : i === 3 ? episode.length : 0);
                grow(i, used(out) + Math.max(0, Math.floor(width * factor) - occupied));
            }
            if (asked) grow(2, limit);
            grow(1, limit, current);
            grow(2, limit);
            grow(3, limit);
            grow(0, limit);
            grow(1, limit);
        };
        const snapshot = () => ({ kept, out, memory, episode, limit });
        let minimum = snapshot();
        fillRemainder();
        if (!eligibleEvents.length && !gapOnly && fit.spare != null) {
            const missing = protectedCurrent.filter(p => !kept.has(p));
            if (missing.length) {
                // 普通余量确实挡住现行最低保障时，先给完整的这一项，再按原路补余量。
                const ordinary = snapshot();
                ({ kept, out, memory, episode, limit } = minimum);
                if (episode && missing.some(part => part.minimumNeed)) {
                    episode = emptyEpisode;
                    out = render(kept, memory, episode);
                    limit = initialLimit;
                }
                for (const need of ['action', 'deadline'])
                    for (const part of protectedCurrent) if (part.minimumNeed === need) tryMinimum(part);
                if (!episode && firstEpisode && tryEpisode(1, fit.spare, true)) addToLimit();
                for (const part of protectedCurrent) if (!part.minimumNeed) tryMinimum(part);
                if (missing.some(part => kept.has(part))) {
                    minimum = snapshot();
                    fillRemainder();
                } else {
                    ({ kept, out, memory, episode, limit } = ordinary);
                }
            }
        }
        const minimumMisses = new Map();
        if (!gapOnly && fit.spare != null) {
            for (const part of current) {
                if (!part.minimumDelivery || kept.has(part)) continue;
                const trial = new Set([...minimum.kept, part]);
                const required = assembledLength(render(trial, minimum.memory, minimum.episode));
                if (required > fit.spare) minimumMisses.set(part, { required, available: fit.spare });
            }
        }
        return { kept, out, minimumMisses };
    }
    return { kept, out };
}
