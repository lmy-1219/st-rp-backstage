export const POCKET_KIND = 'pocket';
export const NEAR_POCKET_KIND = 'near-pocket';
export const menuDeliveryKey = id => `menu:${id}`;

function compareRank(x, y) {
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
    return 0;
}

// 先定唯一类别。指定来访首句在名额内保留，眼前和已经呈现的后续不参加这里的竞争。
const categories = ['来访首句', '已答应', '必要行动', '即时后续', '近期后果', '联系来访', '重点线', '新事件', '兴头', '旧事件'];
export function sceneCategory(c) {
    if (c.firstVisit) return '来访首句';
    if (c.promised) return '已答应';
    if (c.action && !c.offered) return '必要行动';
    if (c.immediate) return '即时后续';
    if (c.recent) return '近期后果';
    if (c.visit || ['contact', 'door', 'lead', 'errand'].includes(c.kind)) return '联系来访';
    if (c.focus) return '重点线';
    if (c.kind === 'impulse') return '兴头';
    return c.offered ? '旧事件' : '新事件';
}

export function compareScene(a, b) {
    const kind = sceneCategory(a), other = sceneCategory(b);
    if (kind !== other) return categories.indexOf(kind) - categories.indexOf(other);
    if (kind === '已答应' || kind === '必要行动') {
        return Number(!!b.limited) - Number(!!a.limited) || Number(!!b.commitment) - Number(!!a.commitment)
            || Number(!!b.action) - Number(!!a.action) || (a.id ?? 0) - (b.id ?? 0);
    }
    return 0;
}

export function rankSlotCandidates(proposed) {
    const continuing = new Set(proposed.filter(p => p.candidate?.carry).map(p => p.candidate.sourceKey).filter(Boolean));
    const selectable = proposed.filter(p => p.candidate && !p.candidate.carry && !continuing.has(p.candidate.sourceKey));
    const nearby = selectable.filter(p => p.candidate.kind === NEAR_POCKET_KIND).sort((a, b) => compareRank(a.candidate.rank, b.candidate.rank));
    const candidates = selectable.filter(p => p.candidate.kind !== NEAR_POCKET_KIND).sort(({ candidate: a }, { candidate: b }) =>
        compareScene(a, b) || compareRank(a.rank, b.rank));
    return { nearby, candidates };
}

export function chooseSlotCandidates({ nearby, candidates }, { selection, givenNear, givenPocket }) {
    const chosenNear = selection ? nearby.find(p => p.candidate.sourceKey === selection.near)
        : (givenNear && nearby.find(p => p.candidate.sourceKey === menuDeliveryKey(givenNear.id))) || nearby[0];
    const chosen = selection ? candidates.find(p => p.candidate.sourceKey === selection.main)
        : givenPocket ? candidates.find(p => p.candidate.sourceKey === menuDeliveryKey(givenPocket.id)) ?? null
        : candidates[0] ?? null;
    return { chosen, chosenNear };
}
