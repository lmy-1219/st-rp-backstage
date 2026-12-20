export const POCKET_KIND = 'pocket';
export const NEAR_POCKET_KIND = 'near-pocket';
export const menuDeliveryKey = id => `menu:${id}`;

function compareRank(x, y) {
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
    return 0;
}

export function rankSlotCandidates(proposed) {
    const continuing = new Set(proposed.filter(p => p.candidate?.carry).map(p => p.candidate.sourceKey).filter(Boolean));
    const selectable = proposed.filter(p => p.candidate && !p.candidate.carry && !continuing.has(p.candidate.sourceKey));
    const nearby = selectable.filter(p => p.candidate.kind === NEAR_POCKET_KIND).sort((a, b) => compareRank(a.candidate.rank, b.candidate.rank));
    const candidates = selectable.filter(p => p.candidate.kind !== NEAR_POCKET_KIND).sort((a, b) => {
        const crossRank = p => p.candidate.kind === POCKET_KIND
            ? [p.candidate.rank[0], p.candidate.rank[1], ...p.candidate.rank.slice(3)] : p.candidate.rank;
        return compareRank(crossRank(a), crossRank(b));
    });
    return { nearby, candidates };
}

function competingSlotCandidates(candidates) {
    if (!candidates.some(({ candidate }) => candidate.promised && !candidate.contactFollowup)) return candidates;
    return candidates.filter(({ candidate }) => !candidate.contactFollowup || candidate.promised);
}

export function chooseSlotCandidates({ nearby, candidates }, { selection, givenNear, givenPocket }) {
    const chosenNear = selection ? nearby.find(p => p.candidate.sourceKey === selection.near)
        : (givenNear && nearby.find(p => p.candidate.sourceKey === menuDeliveryKey(givenNear.id))) || nearby[0];
    const competing = competingSlotCandidates(candidates);
    const first = competing[0] ?? null;
    const chosen = selection ? candidates.find(p => p.candidate.sourceKey === selection.main)
        : givenPocket ? candidates.find(p => p.candidate.sourceKey === menuDeliveryKey(givenPocket.id)) ?? null
        : first?.candidate.kind === POCKET_KIND
            ? competing.filter(p => p.candidate.kind === POCKET_KIND).sort((a, b) => compareRank(a.candidate.rank, b.candidate.rank))[0] : first;
    return { chosen, chosenNear };
}
