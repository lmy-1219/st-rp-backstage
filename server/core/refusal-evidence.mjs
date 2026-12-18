import { bindSameBatchRefusal, prepareRefusalBinding, readRefusalIndependent, readRefusalSources, readSameBatchRefusalTargets } from './refusal-dependencies.mjs';
import { requestSourceContext } from './request-source.mjs';

const FIELD = '拒绝依据';
const actorOf = m => m.is_user ? 'user' : m.speaker;
const eligible = (source, m) => !m.hidden && source.pos < m.pos && source.readers.includes(actorOf(m));
const replyPosOf = m => m.replyPos ?? m.pos;

export const declaresRefusal = item => item != null && Object.hasOwn(item, FIELD);
export const refusalClaimIdentity = item => {
    const { 编号, 引文, 独立性, 另据, 另据引文 } = item[FIELD];
    const state = 独立性 ?? '未核';
    return JSON.stringify([编号, 引文, state, state === '有' ? 另据 : null, state === '未核' ? null : 另据引文]);
};

const guidance = `【拒绝与行动的记账】
只在这条采用稿明确说明本人已经做的行动取决于下列某次拒绝时，在该普通行动行加"拒绝依据"。只在列出的可核楼使用相应编号，逐字摘下本楼能支持该行动及归因的连续原文作为"引文"，并按原来的要求填"引"。同一个人、同一件事或前后相邻都不足以归因。没有这样的归因照常记，省去这一格。
"拒绝依据"为 {"编号":数字,"引文":"本楼原文","独立性":"未核|无|有"}。有可确认的、在拒绝前就成立且能独立支持同一行动的原稿时，填"有"，另填"另据"（该次拒绝下对应的数字）和"另据引文"（那份较早原稿的逐字引文）。转述同一次拒绝不算。只有本楼明确表明该行动全赖这次拒绝时才填"无"，并用"另据引文"逐字摘出本楼明确排除独立依据的原文。未提供较早原稿、没查清或只有一般背景时填"未核"。`;

const sameBatchGuidance = `同窗请求也可核对：玩家较早的待记楼确实推掉下方某一项时，照常用那一行的"接上"和该请求 #编号记"推掉"。较晚楼的实际行动明确因这次推掉而发生时，"拒绝依据"的"编号"写"本段N"，N 是原答数组里推掉那一行的次序，从 1 起。只认列出的楼位组合和该行唯一的推掉目标；数组里两行可以反序。另据只用该请求下给出的早先原稿。`;

export function prepareRefusalEvidence(store, records, chatKey, { window, context: prior, openItems }) {
    if (!store || !window.length) return null;
    const through = window.at(-1).pos;
    const sources = [...readRefusalSources(store, records, chatKey, { through }).values()]
        .filter(source => source.request && window.some(m => eligible(source, m)))
        .sort((a, b) => a.pos - b.pos || a.key.localeCompare(b.key));
    const given = new Set(openItems.map(r => r.id));
    const sameBatchPossible = given.size && window.slice(0, -1).some(m => m.is_user && !m.hidden);
    const targets = sameBatchPossible ? [...readSameBatchRefusalTargets(store, records, chatKey, { through, targetIds: given }).values()] : [];
    if (!sources.length && !targets.length) return null;

    const context = requestSourceContext(store, chatKey, through);
    const floors = window.flatMap(m => {
        const ref = context.fromMessage(m);
        return ref ? [{ m, ref }] : [];
    });
    const selected = sources.flatMap(source => {
        const actions = floors.filter(({ m }) => eligible(source, m)).map(({ ref }) => ref);
        return actions.length ? [{ source, actions }] : [];
    });
    const pending = targets.flatMap(source => {
        const eligibleFloors = floors.filter(({ m }) => eligible(source, m));
        const replies = eligibleFloors.filter(({ m }) => m.is_user && eligibleFloors.some(o => o.m.pos > m.pos)).map(({ ref }) => ref);
        if (!replies.length) return [];
        const actions = eligibleFloors.filter(({ m }) => m.pos > replies[0].pos).map(({ ref }) => ref);
        return [{ source, actions, replies }];
    });
    if (!selected.length && !pending.length) return null;

    const shown = new Set([...prior, ...window].map(m => m.pos));
    const independent = [...readRefusalIndependent(store, records, chatKey, { through }).values()];
    const proofsFor = (source, actions, before) => {
        const actors = new Set(actions.map(ref => ref.identity));
        return independent.filter(r => r.id !== source.id && r.pos < before && actors.has(r.holder)
            && (given.has(r.id) || shown.has(r.pos) || r.menu === source.menu))
            .sort((a, b) => b.pos - a.pos || b.id - a.id);
    };
    const proofLines = (label, proofs) => proofs.map((r, i) =>
        `${label} 的另据${i + 1}（原稿第${r.pos}楼）：${r.text}｜引文：${r.quotes.join(' / ')}`);
    const proofRefs = proofs => proofs.map(({ id, version }) => ({ id, version }));
    const lines = [];
    const entries = selected.map(({ source, actions }, i) => {
        const name = `拒绝${i + 1}`, proofs = proofsFor(source, actions, source.pos);
        lines.push(`${name} [可核楼 ${actions.map(f => f.pos).join('、')}]：${source.request}`, ...proofLines(name, proofs));
        return { key: source.key, version: source.version, floors: actions, proofs: proofRefs(proofs) };
    });
    const sameBatch = pending.map(({ source, actions, replies }) => {
        const name = `同窗请求 #${source.id}`, proofs = proofsFor(source, actions, replies.at(-1).pos);
        const pairs = replies.map(reply => `${reply.pos}→${actions.filter(ref => ref.pos > reply.pos).map(ref => ref.pos).join('、')}`);
        lines.push(`同窗可核请求 #${source.id} [可核楼 ${pairs.join('；')}]：${source.request}`, ...proofLines(name, proofs));
        return { id: source.id, version: source.version, floors: actions, replies, proofs: proofRefs(proofs) };
    });
    return { system: sameBatch.length ? `${guidance}\n${sameBatchGuidance}` : guidance, user: lines.join('\n'),
        snapshot: { v: 1, entries, ...(sameBatch.length ? { sameBatch } : {}) } };
}

const exact = (quote, text) => typeof quote === 'string' && quote.length >= 2 && quote.length <= 240 && text.includes(quote);
const refAt = (list, n) => Number.isSafeInteger(n) && n > 0 ? list?.[n - 1] : null;
const sameBatchOrdinal = n => {
    const match = typeof n === 'string' && n.match(/^本段([1-9]\d*)$/u);
    const ordinal = match ? Number(match[1]) : null;
    return Number.isSafeInteger(ordinal) ? ordinal : null;
};

export function refusalBinder(store, records, chatKey, window, snapshot) {
    if (!store || snapshot?.v !== 1 || !window.length) return null;
    const through = window.at(-1).pos;
    const bind = snapshot.entries?.length ? prepareRefusalBinding(store, records, chatKey, { through }) : null;
    return (item, action, message, body) => {
        const claim = item[FIELD], quote = claim?.引文, state = claim?.独立性 ?? '未核';
        if (message.hidden || action.holder !== actorOf(message) || !exact(quote, body)
            || !['未核', '无', '有'].includes(state)) return null;
        let independent;
        if (state === '无' && exact(claim.另据引文, body)) independent = { none: true, quote: claim.另据引文 };
        if (state === '有') {
            if (!Number.isSafeInteger(claim.另据) || claim.另据 < 1 || typeof claim.另据引文 !== 'string') return null;
            independent = { number: claim.另据, quote: claim.另据引文 };
        }

        const refusalN = sameBatchOrdinal(claim.编号);
        if (refusalN != null) {
            const targets = (snapshot.sameBatch ?? []).filter(target => target.floors.some(f => f.pos === replyPosOf(message)));
            const originalAction = targets[0]?.floors.find(f => f.pos === replyPosOf(message));
            return originalAction ? { sameBatch: { refusalN, targets, originalAction, quote, independent } } : null;
        }
        const source = refAt(snapshot.entries, claim.编号);
        const originalAction = source?.floors.find(f => f.pos === replyPosOf(message));
        if (!originalAction) return null;
        const proof = refAt(source.proofs, independent?.number);
        if (independent?.number && !proof) return null;
        const basis = bind({ source: { key: source.key, version: source.version }, action, originalAction, quote,
            independent: proof ? { ...proof, quote: independent.quote } : independent });
        return basis ? { basis } : null;
    };
}

export function sameBatchRefusalBinder(store, records, chatKey, window, items, accepted) {
    const through = window.at(-1).pos;
    const byOrdinal = new Map(accepted.map(row => [row._n, row]));
    const byPos = new Map(window.map(m => [m.pos, m]));
    return (action, { refusalId }) => {
        const { refusalN, targets, originalAction, quote, independent } = action.sameBatchRefusal;
        const refusal = byOrdinal.get(refusalN), message = byPos.get(refusal?.sourceInstance?.pos);
        if (!message?.is_user || message.pos >= action.sourceInstance.pos || refusal.sameBatchRefusal || refusal.refusalBasis) return null;
        const rawLinks = items[refusalN - 1]?.接上;
        const pushes = refusal.links.filter(link => link.kind === '推掉');
        if (!Array.isArray(rawLinks) || rawLinks.filter(link => link?.关系 === '推掉').length !== 1 || pushes.length !== 1) return null;
        const target = targets.find(row => row.id === pushes[0].to);
        const originalRefusal = target?.replies.find(ref => ref.pos === replyPosOf(message));
        if (!originalRefusal || originalRefusal.pos >= originalAction.pos) return null;
        const proof = refAt(target.proofs, independent?.number);
        if (independent?.number && !proof) return null;
        return bindSameBatchRefusal(store, records, chatKey, { action, refusalId, targetId: target.id, targetVersion: target.version,
            originalRefusal, originalAction, quote, independent: proof ? { ...proof, quote: independent.quote } : independent, through });
    };
}

// 记账原答还能用于旧记录重核，归因引文和编号只留在专用依据中。
// 拒收行保留空标记，避免旧工具重核时把该行当作普通独立账放行。
export function withoutRefusalClaims(raw, items, bound = new Set(), quarantined = new Set()) {
    if (!items.some(declaresRefusal)) return raw;
    return JSON.stringify(items.map((item, i) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
        const { [FIELD]: claim, __n, ...row } = item;
        return quarantined.has(i + 1) || (declaresRefusal(item) && !bound.has(i + 1)) ? { ...row, [FIELD]: null } : row;
    }));
}
