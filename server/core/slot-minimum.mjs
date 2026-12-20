// 完整展开也能满足同组核心已核实的必要事实。核心不能代替只在展开里有的依据。
function missesNeed(parts, kept) {
    const version = parts.findIndex(part => kept.has(part));
    return parts.some((part, index) => part.minimumNeed && (version < 0 || version > index));
}

export function resolveSlotMinimumConflict({ fixed, kept, candidates, events, fits }) {
    const units = [...candidates.map(part => [part]), ...events];
    if (!units.some(parts => missesNeed(parts, kept))) return null;

    // 先按实际成品核对各完整版本。固定内容与已保留的首场摘要参与每次核算。
    const available = units.map(parts => parts.filter(part => !fixed.has(part) && fits(new Set([...fixed, part]))))
        .filter(parts => parts.length);
    if (available.length < 2 || !available.some(parts => missesNeed(parts, kept))) return null;

    const complete = new Set([...fixed, ...available.map(parts => parts[0])]);
    if (fits(complete)) return complete;

    let selected = new Set(fixed);
    const remaining = new Set(available);
    // 有据的两种用途之后沿用既有候选和组顺序。同组只交付一个完整版本。
    for (const need of ['action', 'deadline', undefined]) {
        for (const parts of remaining) {
            const part = parts.find(part => part.minimumNeed === need && fits(new Set([...selected, part])));
            if (!part) continue;
            selected.add(part);
            remaining.delete(parts);
        }
    }
    for (const [full, core] of events) {
        if (!core?.minimumNeed || !selected.has(core)) continue;
        const expanded = new Set([...selected].map(part => part === core ? full : part));
        if (fits(expanded)) selected = expanded;
    }
    return selected;
}
