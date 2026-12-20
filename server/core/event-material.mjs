import { arrangementHistoryIds, projectArrangement } from './arrangement-material.mjs';
import { namedTravelSubjectIn } from './event-groups.mjs';
import { currentRouteGroup, travelAt, travelRelations } from './travel-context.mjs';

const promiseOpen = new Set(['排着', '到了', '过了时候']);
const unresolved = /未|还没|还未|尚未|仍需|还要|还得|须|不能|才可|才[能给付结]|条件|限制|待[查验核收付]|等(?:待|到|[人他她它你我]|[^，。；]{0,10}[验核确认])/;
const moneyQuery = /钱|报酬|价|款|付|结算|余额|费用|欠|元|块|币|[$￥€£]/i;
const planNotice = { live: '现行随行限制', past: '先前告知的随行限制' };

// 下一份规划继承的原号只用于复核原件的范围。正文和场面是否成立各看有效来源。
export function planTravelNoticeId(line, subject) {
    if (!subject) return null;
    const parsed = /^· \[(\d+)\](?: \[\d+\])* 「[^」]+」(.+)$/u.exec(String(line ?? ''));
    if (!parsed) return null;
    return Object.values(planNotice).some(label => parsed[2].startsWith(label + '：' + subject + '：'))
        ? Number(parsed[1]) : null;
}
const nonFact = new Set(['时间', '余波', '想法', '协议']);
const textOf = text => String(text ?? '').replace(/\s+/g, ' ').trim().replace(/[。！？]$/, '');
const firstPerson = /(?:^|[，,。；;、！？：:\s“「])(?:我|咱)/u;
const attributed = (row, text) => row.holder_name && firstPerson.test(text) ? row.holder_name + '这条记的是“' + text + '”' : text;
const sorted = (a, b) => a.pos - b.pos || (a.recordId ?? a.id) - (b.recordId ?? b.id);
const refs = ids => [...new Set(ids)].map(id => '[' + id + ']').join(' ');
const quoted = excerpts => excerpts.map(text => '“' + text + '”').join('、');

function retellingFacts(group, records) {
    return (group.retellings ?? []).flatMap(({ recordId, quotes, actionId, conditionId }) => {
        const row = records.get(recordId);
        if (row?.type !== '说' || row.guess || row.fabricated || !row.holder_name || !quotes?.length) return [];
        return [{ recordId, pos: row.pos, ids: [recordId], quotes, actionId, conditionId,
            text: '后续说法：' + row.holder_name + '说' + quoted(quotes) }];
    }).sort(sorted);
}

// 调用方已经按用途和接收者筛过。组的标题、待核声明和未通过关口的记录都不提供匹配词。
export function eventMaterialView(context) {
    const { visible = [], arrangementHistory = [], arrangements = [], arrangementWithdrawals = [], groups = [], through = Infinity } = context;
    const usable = r => Number.isSafeInteger(r.id) && r.pos <= through && !r.source_unknown;
    const records = visible.filter(usable).sort(sorted);
    const visibleById = new Map(records.map(row => [row.id, row]));
    const byId = new Map([...arrangementHistory.filter(usable).map(row => [row.id, row]), ...visibleById]);
    const chains = new Map();
    for (const chain of arrangements) {
        if (!chains.has(chain.groupId)) chains.set(chain.groupId, []);
        chains.get(chain.groupId).push(chain);
    }
    const withdrawals = Map.groupBy(arrangementWithdrawals, edge => edge.groupId);
    const eligible = groups.flatMap(group => {
        const travel = travelRelations(group, byId);
        const travelRows = new Map(travel.flatMap(state => [state.notice, ...state.entries]).map(entry => [entry.row.id, entry]));
        const arrangements = chains.get(group.id) ?? [];
        const members = new Map(group.members.map(member => [member.recordId, member]));
        for (const chain of arrangements) for (const recordId of [chain.originalId, ...chain.changes.map(step => step.currentId)]) {
            if (!members.has(recordId)) members.set(recordId, { recordId });
        }
        for (const { previousId } of withdrawals.get(group.id) ?? []) {
            if (!members.has(previousId)) members.set(previousId, { recordId: previousId });
        }
        const rows = [...members.values()].flatMap(member => {
            const row = byId.get(member.recordId);
            return row && !row.guess && !row.fabricated && !nonFact.has(row.type)
                && (!member.travel || travelRows.has(row.id)) ? [row] : [];
        }).sort(sorted);
        const object = textOf(group.object);
        const objectEvidence = object && rows.find(r => r.text?.includes(object));
        const retellings = retellingFacts(group, visibleById);
        if (objectEvidence) return [{ id: group.id, rows, object, objectEvidence, members, travel, travelRows, arrangements, retellings }];
        // 只听到说法时，能按其中确实提到的对象取材。原组的标题和任何原号都不随之提供。
        if (object && retellings.some(fact => fact.quotes.some(quote => quote.includes(object)))) {
            return [{ id: group.id, object, rows: [], travel: [], retellings }];
        }
        return [];
    });
    let states;
    return { byId, eligible, projections: new Map(), readStates: () => states ??= context.readStates?.(context, records) ?? null };
}

const codeIn = text => text.match(/\b(?=[A-Za-z0-9-]*[A-Za-z])(?=[A-Za-z0-9-]*\d)[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*\b/g) ?? [];
const wordIn = (text, word) => /^[A-Za-z0-9-]+$/.test(word) ? codeIn(text).includes(word) : text.includes(word);
const clauses = text => String(text ?? '').split(/[，,。；;：:！!?？]/).map(clause => clause.trim());
const distinctive = term => /[\p{L}\p{N}]{4}/u.test(term) || codeIn(term).some(code => code.length >= 4);

// 明确的条件结果限定可查的字面范围。比该结果前连续的原字，句首接话不必一起重提。
function conditionMention(row, promise, query, names, amountsIn) {
    if (!promise) return false;
    const mentions = clauses(row.text).flatMap(clause =>
        [...clause.matchAll(/(.+?)(?:通过后|完成后|合格后|才结款|才付款|才算)/gu)].map(([, text]) => text));
    const when = textOf(promise.when);
    const statedCondition = row.promise?.kind === '有条件';
    if (statedCondition && when && row.text.includes(when)) mentions.push(when);
    const excluded = [...names, ...promise.item.who, ...promise.item.with, !statedCondition ? when : ''].filter(Boolean);
    return mentions.some(mention => {
        const unqualified = excluded.reduce((text, word) => text.replaceAll(word, ' '), mention).trimEnd();
        const characters = [...unqualified.replace(/[\p{P}\s]+$/u, '')];
        for (let start = 0; start <= characters.length - 4; start++) {
            const term = characters.slice(start).join('');
            if (/^[\p{L}\p{N}-]+$/u.test(term) && distinctive(term) && !amountsIn(term).size && wordIn(query, term)) return true;
        }
        return false;
    });
}

function selectedGroup(view, context, { ledger, moves, amountsIn, promises }) {
    const { queryText, recentUser, queryKeys = [], sense, cast = [], userName } = context;
    const query = String((queryText === undefined ? recentUser : queryText) ?? '').trim();
    if (!query) return null;
    const exact = view.eligible.filter(({ object }) => wordIn(query, object)
        || codeIn(object).some(code => wordIn(query, code)));
    if (exact.length) return exact.length === 1 ? exact[0] : null;

    // 同人、同额及共用词不足以区分两笔，已有语义分也不能替它消除明确歧义。
    const names = new Set([userName, ...cast.map(entry => entry.name)].filter(Boolean));
    const amounts = moneyQuery.test(query) ? amountsIn(query) : new Set();
    const moneyIds = new Set([...ledger.states.values()].filter(({ row, kind }) => kind !== 'review'
        && (kind !== 'history' || moves.has(row.id))
        && amounts.has(row.money.amount)).map(({ row }) => row.id));
    const moneyGroups = view.eligible.filter(group => group.rows.some(r => moneyIds.has(r.id)));
    const sameAmountOutside = [...moneyIds].some(id => !moneyGroups.some(group => group.rows.some(r => r.id === id)));
    // 随行记录上的地点词和对象名不能把同场别的事拉进委托。
    const keys = view.eligible.filter(({ rows, travelRows }) => rows.some(r => !travelRows.has(r.id)
        && (r.keys ?? []).some(key => distinctive(key) && !names.has(key) && !amountsIn(key).size
            && (wordIn(query, key) || queryKeys.includes(key)))));
    const travelTerms = context.queryScope === 'recall'
        ? view.eligible.filter(group => group.travel.some(({ subject }) => namedTravelSubjectIn(query, subject)))
        : [];
    const terms = view.eligible.filter(({ rows }) =>
        rows.some(row => conditionMention(row, promises.get(row.id), query, names, amountsIn)));
    const literal = [...new Set([...keys, ...terms, ...travelTerms])];
    if (literal.length) return literal.length === 1 ? literal[0] : null;
    if (moneyIds.size && (moneyGroups.length !== 1 || sameAmountOutside)) return null;
    if (moneyGroups.length === 1) return moneyGroups[0];
    const route = context.queryScope === 'now' && currentRouteGroup(view.eligible, context);
    if (route) return route;
    const semantic = view.eligible.filter(({ rows, travelRows }) =>
        rows.some(r => !travelRows.has(r.id) && (sense?.get?.(r.id) ?? 0) >= 0.6));
    return semantic.length === 1 ? semantic[0] : null;
}

function promiseFact(row, { item: promise, when: whenText }, evidence, memberIds) {
    const open = promiseOpen.has(promise.status);
    const proof = evidence.get(promise.settledBy);
    const participants = [promise.who.join('、'), promise.with.join('、')].filter(Boolean).join('与');
    const when = textOf(whenText);
    const status = {
        到了: '已到说定的时间',
        过了时候: '已过说定的时间，仍没有了结',
        排着: '仍有待办的约定',
        办了: '这项约定已有履行依据',
        改了: '这项约定后来改了',
        黄了: '这项约定后来落空了',
        过去了: '这项约定过期未办',
    }[promise.status];
    const text = [participants ? participants + '说好' : '说好了', attributed(row, textOf(row.text)),
        when && !row.text.includes(when) ? '原话约在' + when : '', status,
        proof && !memberIds.has(proof.id) ? attributed(proof, textOf(proof.text)) : '']
        .filter(Boolean).join('。');
    return { text, open, condition: open, result: !!proof, at: proof?.pos ?? row.pos, ids: [row.id, ...(proof ? [proof.id] : [])] };
}

function moneyFact(row, facts) {
    const state = facts.ledger.states.get(row.id);
    if (!state || state.kind === 'review') return null;
    const paid = facts.moves.has(row.id);
    if (state.kind === 'history' && !paid) return null;
    const open = ['deal', 'debt', 'advance'].includes(state.kind);
    const adjusted = state.settledBy && state.left < row.money.amount;
    const prefix = paid ? facts.ledger.settlements.has(row.id) ? '实付结单款' : '实付记录' : {
        quote: '开过价，尚未说定',
        deal: row.money.monthly ? '说定按期给' : adjusted ? '说定后已处理一部分，还有 ' + state.left + ' 未结' : '报酬已说定，尚未见实付结清',
        debt: adjusted ? '还有 ' + state.left + ' 未还' : '仍欠着',
        advance: '垫付后待追偿',
        closed: state.why,
    }[state.kind];
    const content = textOf(row.text);
    const { from, to } = state.row.money;
    const parties = paid && firstPerson.test(content) && from && from !== '不明' && to && to !== '不明'
        ? '，' + from + '付给' + to : '';
    const body = attributed(row, content);
    const text = state.kind === 'closed' ? body + '。这笔后来' + prefix : prefix + parties + '。' + body;
    const proof = state.settledBy;
    return { text, open, condition: open, result: paid || state.kind === 'closed' || state.kind === 'deal', at: proof?.pos ?? row.pos,
        ids: [row.id, ...(proof ? [proof.id] : [])] };
}

function liveTravel(group, { travelPlace, queryScope }) {
    const active = new Map();
    if (queryScope === 'recall') return active;
    for (const state of group.travel) {
        const current = travelAt(state, travelPlace);
        if (!current.length) continue;
        active.set(state.notice.row.id, current.map(entry => entry.row.id));
        for (const entry of current) active.set(entry.row.id, []);
    }
    return active;
}

function travelFact({ row, proof, quote }, current, context) {
    const live = current.has(row.id);
    const details = {
        notice: live ? (context.travelTurn ? '本轮掌握的随行限制' : planNotice.live) : planNotice.past,
        together: live ? '实际随行进展' : '此前的随行进展',
        separated: '实际未能同行',
        released: '后来解除的限制',
        met: '实际相遇',
    };
    const notice = proof.kind === 'notice';
    const quoted = textOf(row.quotes?.join('，') || quote);
    const body = notice ? proof.subject + '：' + proof.restriction
        + (row.holder_name ? '（' + row.holder_name + '告知）' : '') : attributed(row, quoted);
    return { text: details[proof.kind] + '：' + body, open: notice && live,
        condition: notice && (live || context.queryScope === 'recall'), result: !notice, historical: notice && !live,
        keepCore: !notice && live, at: row.pos, ids: [row.id, ...proof.requires, ...(current.get(row.id) ?? [])] };
}

function arrangementFor(chain, states, view, context) {
    if (view.projections.has(chain)) return view.projections.get(chain);
    const describe = row => attributed(row, textOf(row.text));
    const info = projectArrangement(chain, {
        byId: view.byId, canReadSource: context.canReadArrangementSource, describe,
        currentFact: row => {
            const promise = states.promises.get(row.id);
            if (!promise) return null;
            const memberIds = new Set(view.eligible.find(group => group.id === chain.groupId)?.rows.map(r => r.id));
            const fact = promiseFact(row, promise, view.byId, memberIds);
            return { ...fact, text: (fact.open ? '现行安排：' : '后来定下的安排：') + fact.text };
        },
    });
    view.projections.set(chain, info);
    return info;
}

function groupFacts(group, facts, view, context) {
    const current = liveTravel(group, context);
    const memberIds = new Set(group.rows.map(r => r.id));
    const handled = new Set();
    const arrangements = group.arrangements.flatMap(chain => {
        handled.add(chain.originalId);
        for (const { currentId, evidenceIds } of chain.changes) {
            handled.add(currentId);
            for (const id of evidenceIds) if (view.byId.get(id)?.type === '了结') handled.add(id);
        }
        return arrangementFor(chain, facts, view, context).facts;
    });
    const ordinaryFacts = group.rows.flatMap(row => {
        if (handled.has(row.id)) return [];
        const text = textOf(row.text);
        if (!text) return [];
        const travel = group.travelRows.get(row.id);
        const ordinary = () => {
            const excerpts = row.type === '做' ? group.members.get(row.id)?.quotes ?? [] : [];
            const supplement = excerpts.filter(quote => !text.includes(quote));
            let body = row.type === '说' ? (row.holder_name ? row.holder_name + '曾说，' : '曾有人说，') + '“' + text + '”' : attributed(row, text);
            if (supplement.length || (row.type === '做' && group.retellings.length)) body = '原经过：' + body;
            if (supplement.length) {
                const speaker = row.holder_name ? row.holder_name + '当时的动作原引' : '动作原引';
                body += '。' + speaker + quoted(supplement);
            }
            return { text: body, open: false, condition: unresolved.test(text), result: ['做', '了结', '改变'].includes(row.type),
                originalAction: !!excerpts.length, at: row.pos, ids: [row.id] };
        };
        const promise = facts.promises.get(row.id);
        const detail = travel ? travelFact(travel, current, context)
            : promise ? promiseFact(row, promise, view.byId, memberIds) : row.money ? moneyFact(row, facts) : ordinary();
        return detail ? [{ ...detail, pos: row.pos, recordId: row.id }] : [];
    });
    return [...ordinaryFacts, ...arrangements].sort(sorted);
}

function slotVersion(group, facts) {
    if (!facts.length) return null;
    const sameFloorFacts = new Map();
    for (const fact of facts) {
        const key = JSON.stringify([fact.pos, fact.text]);
        const copy = sameFloorFacts.get(key);
        sameFloorFacts.set(key, copy ? { ...copy, ids: [...copy.ids, ...fact.ids] } : fact);
    }
    const sourceIds = group?.objectEvidence ? [group.objectEvidence.id] : [];
    const heading = sourceIds.length ? ['· 关于「' + group.object + '」 ' + refs(sourceIds)] : [];
    const lines = [...heading, ...[...sameFloorFacts.values()].map(fact => '· ' + fact.text + ' ' + refs(fact.ids))];
    return { lines, ids: [...new Set([...sourceIds, ...facts.flatMap(fact => fact.ids)])] };
}

export function candidateArrangementMaterial(context, recordId, view = eventMaterialView(context)) {
    const chains = context.arrangements?.filter(chain => chain.changes.some(step => step.previousId === recordId));
    if (chains?.length !== 1) return null;
    const chain = chains[0];
    const states = view.readStates();
    const info = states && arrangementFor(chain, states, view, context);
    return { superseded: true, historicalIds: arrangementHistoryIds(chains),
        historical: info?.historical ?? false, material: info?.current && slotVersion(null, info.facts) || null };
}

// 补交的作用取已核的缺件依据。这两条原引须在当前接收者实际能用的材料中有正文。
function supplementMinimum(group, facts, coreFacts, { actionPos, queryScope }) {
    if (queryScope !== 'now' || actionPos == null || !group.members) return {};
    const actions = group.rows.filter(row => row.type === '做' && group.members.get(row.id)?.requiresCondition);
    const byId = new Map(facts.map(fact => [fact.recordId, fact]));
    const core = new Set(coreFacts);
    const citedFact = id => {
        const fact = byId.get(id);
        const quote = textOf(group.members.get(id)?.quote);
        return quote && fact?.text.includes(quote) ? fact : null;
    };
    let minimum = null, missingActionBasis = false;
    for (const row of actions) {
        if (row.pos !== actionPos || row.tense === '当时' || row.tense === '将来') continue;
        const action = citedFact(row.id);
        if (!action) continue;
        const { requiresCondition } = group.members.get(row.id);
        const conditions = requiresCondition.map(citedFact).filter(fact => fact && fact.pos < row.pos);
        if (!conditions.length) continue;
        const hasAction = core.has(action);
        const hasBasis = conditions.some(fact => core.has(fact));
        if (hasAction && hasBasis) {
            minimum ??= 'core';
        } else {
            minimum = 'full';
            if (hasAction) missingActionBasis = true;
        }
    }
    return { minimum, missingActionBasis };
}

export function slotEventMaterials(context, view = eventMaterialView(context)) {
    if (!view.eligible.length) return [];
    const states = view.readStates();
    if (!states) return [];
    const group = selectedGroup(view, context, states);
    if (!group) return [];
    const facts = group.objectEvidence ? groupFacts(group, states, view, context) : [];
    const full = slotVersion(group, [...facts, ...group.retellings]);
    if (!full) return [];
    const latest = facts.filter(fact => fact.result).sort((a, b) => a.at - b.at || sorted(a, b)).at(-1) ?? facts.at(-1);
    const original = (group.retellings.length || group.arrangements?.length) && facts.findLast(fact => fact.originalAction);
    const coreFacts = facts.filter(fact => fact === latest || fact === original || fact.condition || fact.keepCore);
    const core = slotVersion(group, coreFacts);
    const { minimum, missingActionBasis } = supplementMinimum(group, facts, coreFacts, context);
    if (minimum === 'full') full.minimumNeed = 'action';
    if (minimum === 'core') core.minimumNeed = 'action';
    if (missingActionBasis) core.missingActionBasis = true;
    return [{ id: group.id, place: context.queryScope === 'now' ? 'now' : 'recall', full, core }];
}

function planOpenRequirement(item, group, states, view) {
    const row = view.byId.get(item.recordId);
    const member = group.members.get(row.id);
    const travel = group.travelRows.get(row.id);
    const condition = row.promise?.kind === '有条件' ? states.promises.get(row.id)?.when : null;
    const currentArrangement = group.arrangements.some(chain => chain.changes.at(-1)?.currentId === row.id);
    // 同行是否仍成立由上面的取材确认。约定只承接主管账中仍在用、并由本项原引明确写出的条件。
    const supported = condition && (member?.quote?.includes(condition) || currentArrangement
        && row.quotes?.some(quote => quote.includes(condition) && quote.includes(group.object))) ? condition : '';
    const text = travel?.proof.kind === 'notice' ? travel.proof.restriction : textOf(supported);
    if (!text) return null;
    const start = item.text.indexOf(text);
    if (start < 0 || item.text.indexOf(text, start + text.length) !== -1) return null;
    return { text, sourceId: row.id, start, end: start + text.length, body: item.text };
}

export function planEventMaterials(context) {
    const view = eventMaterialView(context);
    if (!view.eligible.length) return {};
    const states = view.readStates();
    if (!states) return {};
    const { nodeStart = -Infinity } = context;
    const previous = [], open = [], history = [], retellings = [];
    const retellingConditions = new Map();
    for (const group of view.eligible) {
        if (!group.objectEvidence) continue;
        const facts = groupFacts(group, states, view, context);
        const hasOpen = facts.some(fact => fact.open);
        const afterNodeStart = fact => fact.result && fact.at > (nodeStart ?? -Infinity);
        if (group.retellings.length && (hasOpen || facts.some(afterNodeStart))) {
            const known = new Map(facts.map(fact => [fact.recordId, fact]));
            for (const { recordId, pos, text, ids, actionId, conditionId } of group.retellings) {
                retellings.push({ recordId, pos, text: '「' + group.object + '」' + text, ids });
                const condition = known.get(conditionId);
                // 单列同样有权读取的原始告知，保留它在普通历史压缩中会遗漏的对照。
                if (!condition?.condition || condition.open || view.byId.get(conditionId)?.type !== '说'
                    || !known.get(actionId)?.originalAction) continue;
                retellingConditions.set(conditionId, { recordId: conditionId, pos: condition.pos, ids: [conditionId],
                    text: '「' + group.object + '」当时告知的条件：' + condition.text });
            }
        }
        for (const fact of facts) {
            const item = { recordId: fact.recordId, pos: fact.pos, text: '「' + group.object + '」' + fact.text,
                ids: [...new Set([fact.recordId, ...fact.ids, group.objectEvidence.id])] };
            if (fact.open) {
                const required = planOpenRequirement(item, group, states, view);
                open.push(required ? { ...item, required: [required] } : item);
            }
            if (afterNodeStart(fact)) previous.push(item);
            else if (!fact.open && !retellingConditions.has(fact.recordId)
                && (hasOpen || fact.result || fact.condition || fact.historical)) history.push(item);
        }
    }
    const historicalIds = arrangementHistoryIds(context.arrangements ?? []);
    return { previous: previous.sort(sorted), open: open.sort(sorted), history: history.sort(sorted),
        ...(retellings.length ? { retellings: retellings.sort(sorted) } : {}),
        ...(retellingConditions.size ? { retellingConditions: [...retellingConditions.values()].sort(sorted) } : {}),
        ...(historicalIds.length ? { historicalIds } : {}) };
}
