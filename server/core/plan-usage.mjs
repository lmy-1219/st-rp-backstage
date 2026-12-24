// 当前规划的事件是否实际全部用完（R16014）。事件集合由 store.planUsageSet 给出，这里只逐件核对实际处置。
// 依据只用现成的三类：履行（回应事实的完成、仍有效的核验结论「办完了」）、明确拒绝（不在待核中）、有通知依据的真正错过。
// 其余（只给过材料、used、待回应、过期、沉底、暂停、失去用途、前提没了、演过了、跳时的场外结果）一律未证。
import { readResponseFacts } from './response-facts.mjs';
import { refusalState } from './refusal-dependencies.mjs';
import { leadOf } from './notice-claim.mjs';
import { hasStoredChoices } from './request-evidence.mjs';

const inSet = m => m.current || m.carried;

// 同一次机会归成一组：回音与原件，仍暂停的邀约与前事。
function opportunities({ members, links }) {
    const parent = new Map(members.map(m => [m.item.id, m.item.id]));
    const root = id => parent.get(id) === id ? id : root(parent.get(id));
    const pairs = [...links, ...members.filter(m => inSet(m) && m.pausedFor != null).map(m => [m.item.id, m.pausedFor])];
    for (const [a, b] of pairs) if (parent.has(a) && parent.has(b)) parent.set(root(a), root(b));
    return [...Map.groupBy(members, m => root(m.item.id)).values()].filter(group => group.some(inSet));
}

// 定日活动的引子是这场活动的通知：返回 引子 id → 它通知的活动。认不出唯一引子的、引子另带约定或逐项请求的不在其中（照旧单独计）。
// 单向的关系，不放进 links。
function noticeLeads(store, members) {
    const rows = members.map(m => m.item);
    const acts = Map.groupBy(members.filter(m => m.item.entry === '到现场' && m.item.lead), m => leadOf(m.item, rows)?.id);
    for (const m of members) if (m.item.promise_ref != null || store.menuResponseParts(m.item)?.length) acts.delete(m.item.id);
    return acts;
}

export function planUsedUp(store, records, chatKey, { through = Infinity } = {}) {
    const set = store.planUsageSet?.(chatKey, { through });
    if (!set?.members.length) return false;
    const groups = opportunities(set);
    if (!groups.length) return false;
    const leads = noticeLeads(store, set.members);
    const step = id => store.eventEchoStep(chatKey, id, { through });
    // 正等玩家回应的回音：这次机会仍在进行。
    if (groups.some(group => group.some(m => m.echoOf != null && inSet(m) && m.item.status === 'shown'))) return false;
    // 先看有没有明显未证的件，省掉读回应事实：三类依据都要有自己的原件（挂在这件上的记录、核验结论、已存的选择、过期那一步）。
    const linked = new Set(store.menuEvidenceRecords(chatKey, { through }).map(r => r.matter?.menu));
    const chosen = hasStoredChoices(store, store.historyOf(chatKey));
    const bare = ({ item }) => !linked.has(item.id) && !chosen && item.verification?.state !== '办完了' && !step(item.id);
    if (groups.some(group => {
        const originals = group.filter(m => m.echoOf == null);
        return originals.some(m => inSet(m) && !leads.has(m.item.id)) && originals.every(bare);
    })) return false;
    const facts = readResponseFacts(store, records, chatKey, { through,
        menuIds: [...groups.flat(), ...[...leads.values()].flat()].map(m => m.item.id) });
    const { hold } = refusalState(store, records, chatKey, { through });
    // 真正错过落在认定它的那一楼；跳时的场外结果没有通知依据，不算。
    const missedAt = id => {
        const row = step(id);
        return row && JSON.parse(store.getMeta(`menu_proof:${row.id}`) ?? 'null')?.noticeBasis ? row.pos : null;
    };
    // 这件的实际处置最早落在哪一楼；没有依据返回 null。
    const refusals = ({ item }) => {
        const fact = facts.get(item.id);
        return fact?.refused && !hold(item.id) ? [...fact.choices.filter(c => c.choice === 'reject').map(c => c.pos),
            ...fact.legacyRefusalSources.map(source => source.pos)] : [];
    };
    const earliest = at => at.length ? Math.min(...at) : null;
    const refusedAt = m => earliest(refusals(m));
    const disposedAt = m => {
        const { item } = m, fact = facts.get(item.id), at = refusals(m);
        if (fact?.completed) at.push(...fact.completedSources.map(source => source.pos));
        if (item.verification?.state === '办完了') at.push(...item.verification.proofs.map(proof => proof.through));
        const missed = missedAt(item.id);
        if (missed != null) at.push(missed);
        return earliest(at);
    };
    let counted = 0;
    // 引子不单独要求处置：它通知的本份活动另行逐件核对；本份没有它的活动时，那些活动须都已有处置。它自己的经过不替活动作证。
    const noticeOnly = m => {
        const acts = leads.get(m.item.id);
        return !!acts && (acts.some(inSet) || acts.every(act => disposedAt(act) != null));
    };
    for (const group of groups) {
        // 回音不替原件作证，自己也不要求处置。
        const originals = group.filter(m => m.echoOf == null);
        if (!originals.some(m => inSet(m) && !noticeOnly(m))) continue;
        // 仍暂停的邀约还没有自己的经过：合并的这一组只认前事被明确拒绝，前事办完（例如通知已听到）不代替玩家对邀请的决定。
        const paused = originals.filter(m => inSet(m) && m.pausedFor != null);
        const done = (paused.length ? originals.filter(m => paused.some(p => p.pausedFor === m.item.id)).map(refusedAt)
            : originals.map(disposedAt)).filter(pos => pos != null);
        if (!done.length) return false;
        // 旧件在当前规划生效前就已经结束的，不算本份的事。
        if (!originals.some(m => m.current) && Math.min(...done) <= set.anchor) continue;
        counted++;
    }
    return counted > 0;
}
