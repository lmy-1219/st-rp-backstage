import { createHash } from 'node:crypto';
import { menuEvidenceVersion, menuSource } from './menu-evidence.mjs';
import { playStop } from './play-mode.mjs';
import { readRequestMeta, quotePosition, requestSentence, requestSourceContext, retainRequestSources, substantiveQuote, validWords } from './request-source.mjs';

const ACTIVE = new Set(['waiting', 'pocket', 'shown', 'used']);
const SUNK = new Set(['sunk', 'sunk_told']);
export const hasConfirmedBranch = chat => !chat.parent_key || chat.branch_len != null;
const roundKey = (chat, sid) => `request_round:${chat}:${sid}`;
const TARGET_LIMIT = 12;
const CANDIDATE_LIMIT = 16;
const PRIOR_LIMIT = 2;
const SOURCE_TEXT_LIMIT = 12_000;
const requestId = (menu, version, part) => `${menu}:${version}:${part}`;
const instanceId = (id, { sid, birth, sw, sentAt, fp, identity, name }) => createHash('sha256')
    .update(JSON.stringify([id, birth ?? sid, sw, sentAt, fp, identity, name])).digest('hex');
const modelSystem = `逐项核对实际采用稿是否明确提出对应请求、玩家角色本人是否实际收到、以及是否明确只需决定本人的行动。只采用当前有效场景中的事实，不把规划、旁白代写、意图、预告、已露面、公屏可读、默认听众或之后玩家答话当作依据。措辞不同也要按完整语义认同一项。证据不足省略相应字段。
一行格式为 {"型":"请求核实","候选":"原样回显候选编号","提出":{"楼":整数,"发起者":"采用稿身份","对象":"实际受话身份","引文":"该楼逐字原文"},"接收":{"楼":整数,"传达者":"采用稿身份","对象":"user","渠道":"当面","引文":"该楼逐字原文","受话":{"身份":"user","方式":"直呼","引文":"可定位的受话依据"}},"决定":{"范围":"本人行动","引文":"完整请求原文","行动者":{"身份":"user","引文":"本人称呼或承担行动的原文"},"权利人":{"身份":"user","引文":"由本人决定的主体原文"},"事项":"本项行动的连续原文"}}。渠道可为当面、电话、消息。接收引文须包含实际说给本人或实际收到的依据；当面有明确称呼时把称呼也引进来。发出、同行和听得见不等于收到。提出的「对象」必须给实际受话者身份，玩家为 user，第一跳接话的卡为其 avatar。转告目标不能替代实际受话者。受话方式限「直呼」「单聊」「指定接收」。群聊直呼请只引用玩家实际被叫到的称呼，不能把第三人谈起玩家当作直接说给玩家。单聊可用正文明确对玩家发问的整句，指定接收须有现有通讯目标。转述时分别引用最初请求和实际转述，第三人仅在场不代表接过口信。转述须另填「接收.转述引文」，逐字引用本项实际转达的完整请求并放在接收引文内。同楼多项转述可以共享「接收.引文」里的称呼。行动者、权利人和事项各自引用本项准确的原文范围。多人共同事项中本人能决定的范围不明确、代签、替别人行动或缺现行授权时省略决定。请求多步仍按一个独立分项核对，正文只提出其中一部分不能认作整个分项。只在待核楼新增凭据，给出的先前楼只用于同一次提出实例的来源；每个候选在同一提出楼最多一行。明确撤回时须引用原提出，再填「撤回」对象，其格式为 {"楼":整数,"发起者":"原发起者身份","引文":"该楼明确撤回此项的原文"}。`;

function candidatesOf(store, chatKey, context, through = Infinity, { readOnly = false, stateThrough = Infinity } = {}) {
    const current = store.lastReadyPlan(chatKey, { through: stateThrough });
    if (!current) return [];
    const menus = store.menuOf(chatKey, { readOnly, through: stateThrough })
        .filter(menu => menu.plan_id === current.id && ACTIVE.has(menu.status));
    return requestCandidates(store, context, menus, through);
}

function requestCandidates(store, context, menus, through) {
    const candidates = menus.flatMap(menu => {
        const source = menuSource(menu);
        if (!source || source.pos > through || (source.pos >= 0 && !context.byPos.get(source.pos))) return [];
        const parts = store.menuResponseParts(menu);
        if (!parts?.length) return [];
        const version = menuEvidenceVersion(menu), savedOwner = store.menuResponseOwner(menu.id);
        return parts.flatMap(({ request }, part) => validWords(request) ? [{
            id: requestId(menu.id, version, part), menu: menu.id, plan: menu.plan_id, version, part, request, who: menu.who, savedOwner,
            start: source.pos, anchor: context.fromMessage(context.byPos.get(source.pos)), withdrawn: menu.requestWithdrawn === true,
        }] : []);
    });
    const legacy = candidates.filter(c => c.savedOwner === undefined);
    const versions = new Map(legacy.map(c => [c.id, c.version]));
    // 仅旧档缺字段时允许使用同版正式取证留下的原卡。明确未决不能补认。
    const known = Map.groupBy(windowRows(store, context, legacy).filter(row => {
        const { origin, pos } = row.proposal.source;
        return pos < context.history.limits.get(origin);
    }), row => versions.get(row.candidate.id));
    return candidates.map(c => {
        if (c.savedOwner !== undefined) return { ...c, owner: c.savedOwner };
        const identities = new Set((known.get(c.version) ?? []).map(row => row.proposal.source.identity));
        return { ...c, owner: identities.size === 1 ? identities.values().next().value : null };
    });
}

const initiatorMatches = (context, candidate, message, options) =>
    !!candidate.owner && context.initiator(message, candidate.owner, options);

function matchesCandidate(context, candidate, original) {
    return candidate?.id === original.id && (original.start === -1 ? candidate.start === -1
        : !!original.anchor && context.locate(original.anchor)?.pos === candidate.start);
}

const matchesPreparedCandidate = (context, current, prepared) =>
    !!current?.owner && current.owner === prepared.owner && matchesCandidate(context, current, prepared);

const afterStart = (c, m) => !!m && m.pos > c.start;
const windowRows = (store, { history }, candidates) => history.keys.flatMap(origin => candidates
    .flatMap(c => readRequestMeta(store.getRawMeta(`request_evidence:${origin}:${c.id}`), [])))
    .sort((a, b) => (a.savedAt ?? 0) - (b.savedAt ?? 0));

function quoteClaim(candidate, message, quote) {
    const start = message.text.indexOf(quote);
    return { candidate, pos: message.pos, start, end: start + quote.length };
}

const conflictingClaims = (a, b) => a.candidate !== b.candidate && a.pos === b.pos && a.start < b.end && b.start < a.end;

function reserveQuote(claims, claim) {
    if (claims.some(other => conflictingClaims(claim, other))) return false;
    claims.push(claim);
    return true;
}

function narrowerRequestQuote(message, quote, start, earlier) {
    const end = start + quote.length;
    let covered = start;
    for (const span of earlier.toSorted((a, b) => a.start - b.start)) {
        if (span.start < covered || message.text.slice(covered, span.start).trim()) continue;
        const sentence = requestSentence(message.text, span);
        if (sentence && sentence.following > covered && sentence.following < end) covered = sentence.following;
    }
    if (covered === start) return quote;
    const suffix = message.text.slice(covered, end).trimStart();
    const words = suffix.replace(/[\s\p{P}]+$/u, '');
    const closes = /\p{Sentence_Terminal}/u.test(suffix.slice(words.length)) || end === message.text.length
        || /^\s*\p{Sentence_Terminal}/u.test(message.text.slice(end));
    return substantiveQuote(words) && !/\p{Sentence_Terminal}/u.test(words) && closes
        && quotePosition(message.text, suffix) != null ? suffix : quote;
}

function resolveFirstHops(context, rows, { verified = false, saved = new Map(), narrow = false } = {}) {
    const scopes = new Map(saved), hops = new Map();
    const candidates = rows.flatMap(row => {
        const { source, target, quote } = row.proposal;
        if (target === 'user') return [];
        const message = context.requestQuoteAt(source, quote);
        return message ? [{ row, message, target, claim: quoteClaim(row.candidate.id, message, quote) }] : [];
    });
    for (const { row, message, target, claim } of candidates.sort((a, b) => a.claim.pos - b.claim.pos || a.claim.end - b.claim.end)) {
        const key = JSON.stringify([message.pos, target]);
        const previous = scopes.get(key) ?? [];
        const earlier = previous.filter(span => span.candidate !== row.candidate.id);
        const quote = narrow ? narrowerRequestQuote(message, row.proposal.quote, claim.start, earlier) : row.proposal.quote;
        const hop = context.firstHop(message, target, context.channelOf(message, { verified }), quote, { verified, earlier });
        if (!hop) continue;
        const accepted = quote === row.proposal.quote ? row : { ...row, proposal: { ...row.proposal, quote } };
        const span = quoteClaim(row.candidate.id, message, quote);
        scopes.set(key, [...previous, { ...span, address: hop.address }]);
        hops.set(row, accepted);
    }
    return { hops, scopes };
}

function receiptOf(context, row, proposal) {
    if (!row.receipt) return null;
    const receipt = context.quoteAt(row.receipt.source, row.receipt.quote);
    if (!receipt || receipt.pos < proposal.pos) return null;
    const direct = receipt.pos === proposal.pos;
    const utterance = direct ? row.proposal.quote : row.receipt.relayQuote;
    const start = quotePosition(receipt.text, utterance);
    if (start == null) return null;
    const decides = decisionSupported(context, row.decision, row.receipt, receipt, utterance);
    return { row, receipt, direct, utterance, start, end: start + utterance.length, decides };
}

function receivedInOrder(context, candidates, scopes, { verified = false, reserve = () => true, narrow = false } = {}) {
    const received = [];
    for (const original of candidates.sort((a, b) => a.receipt.pos - b.receipt.pos || a.end - b.end)) {
        const previous = scopes.get(original.receipt.pos) ?? [];
        const earlier = previous.filter(scope => scope.candidate !== original.row.candidate.id);
        const proposed = narrow ? narrowerRequestQuote(original.receipt, original.utterance, original.start, earlier) : original.utterance;
        const normalized = proposed === original.utterance ? original : receiptOf(context,
            { ...original.row, proposal: { ...original.row.proposal, quote: proposed } }, original.receipt);
        if (!normalized) continue;
        const { row, receipt, utterance, start, end, decides } = normalized;
        const { way, quote, player, audience } = row.receipt;
        const matter = decides ? row.decision.事项 : null;
        if (!context.hear(receipt, 'user', way, quote, player, { verified, audience, utterance, matter, earlier })
            || !reserve(normalized)) continue;
        const matterAt = quotePosition(utterance, matter);
        scopes.set(receipt.pos, [...previous, { start, end, candidate: row.candidate.id,
            ...(matterAt == null ? {} : { focus: start + matterAt }) }]);
        received.push(normalized === original ? original : { ...normalized, original: original.row });
    }
    return received;
}

function projectRequests(store, context, candidates) {
    const verified = { verified: true };
    const byCandidate = new Map(candidates.map(c => [c.id, c]));
    const groups = new Map(candidates.map(c => [c.id, new Map()]));
    const claims = [], proposals = [], scopes = new Map();
    for (const row of windowRows(store, context, candidates)) {
        const group = groups.get(row.candidate.id);
        if (!group) continue;
        const candidate = byCandidate.get(row.candidate.id);
        if (!matchesCandidate(context, candidate, row.candidate)) continue;
        const proposal = context.requestQuoteAt(row.proposal.source, row.proposal.quote);
        if (!afterStart(candidate, proposal) || !context.channelOf(proposal, verified)
            || !initiatorMatches(context, candidate, proposal, verified) || !context.isTarget(proposal, row.proposal.target, verified)) continue;
        if (!reserveQuote(claims, quoteClaim(candidate.id, proposal, row.proposal.quote))) continue;
        const id = instanceId(candidate.id, row.proposal.source);
        if (!group.has(id)) group.set(id, { id, proposal, proof: row.proposal, receipt: null, receiptProof: null,
            receiptStarts: new Map(), decision: false, withdrawn: false });
        const entry = group.get(id);
        if (entry.proof.target !== row.proposal.target) continue;
        if (row.withdrawal) {
            const withdrawal = context.requestQuoteAt(row.withdrawal.source, row.withdrawal.quote);
            if (withdrawal?.pos > proposal.pos && withdrawal.speaker === proposal.speaker && context.channelOf(withdrawal, verified)) {
                entry.withdrawn = true;
                entry.withdrawal = { message: withdrawal, proof: row.withdrawal };
            }
        }
        proposals.push({ row, proposal, candidate, entry });
    }

    const first = resolveFirstHops(context, proposals.map(item => item.row), verified);
    const pending = proposals.flatMap(({ row, proposal, candidate, entry }) => {
        const relay = first.hops.has(row);
        if (relay) entry.firstHop = true;
        const item = receiptOf(context, row, proposal);
        if (!item) return [];
        const { direct, receipt, utterance } = item;
        if (direct && row.proposal.target !== 'user') return [];
        if (!direct && (!relay || row.proposal.target !== receipt.speaker
            || quotePosition(row.receipt.quote, utterance) == null || !context.requestQuoteAt(row.receipt.source, utterance))) return [];
        return [{ ...item, candidate, entry }];
    });
    const reserve = ({ direct, candidate, receipt, utterance }) =>
        direct || reserveQuote(claims, quoteClaim(candidate.id, receipt, utterance));
    for (const { row, receipt, direct, entry, start, decides } of receivedInOrder(context, pending, scopes, { ...verified, reserve })) {
        if (!entry.receiptStarts.has(receipt.pos)) entry.receiptStarts.set(receipt.pos, new Set());
        entry.receiptStarts.get(receipt.pos).add(start);
        if (!entry.receipt || receipt.pos < entry.receipt.pos) {
            entry.receipt = receipt;
            entry.receiptProof = row.receipt;
        }
        if (!entry.decision && decides) {
            entry.decision = true;
            entry.decisionAt = { message: receipt, origin: row.receipt.source.origin };
        }
        if (decides && (!entry.complete || receipt.pos < entry.complete.message.pos)) {
            entry.complete = { message: receipt, source: row.receipt.source, start,
                named: direct || quotePosition(row.receipt.quote, entry.proposal.name) != null };
        }
    }
    return { groups, claims, scopes, relayScopes: first.scopes };
}

const modelMessage = (m, context, target = false) => ({
    楼: m.pos, 身份: m.is_user ? 'user' : m.speaker, 姓名: m.name, 正文: m.text, 待核: target,
    ...(target ? { 可核渠道: context.channelOf(m), 玩家楼: context.player(m.pos)?.pos ?? null } : {}),
});

export function prepareRequests(store, records, chatKey, messages, { urgent = false } = {}) {
    if (!messages?.length || !store.requireChat(chatKey).enabled || playStop(store, chatKey)) return null;
    const through = Math.max(...messages.map(m => m.pos));
    const context = requestSourceContext(store, chatKey, through);
    const possible = messages.slice(-TARGET_LIMIT).filter(m => {
        const ref = context.fromMessage(m);
        return !m.is_user && !!ref && context.locate(ref) === context.byPos.get(m.pos) && !!context.channelOf(context.locate(ref));
    }).map(m => context.byPos.get(m.pos));
    if (!possible.length) return null;
    const round = urgent ? context.fromMessage(context.player(Infinity)) : null;
    if (urgent && (!round?.sid || !possible.some(m => m.pos > round.pos))) return null;
    const current = candidatesOf(store, chatKey, context, through);
    const { groups: existing } = projectRequests(store, context, current);
    const related = (c, m) => {
        if (m.pos <= c.start || urgent && m.pos <= round.pos) return false;
        if (initiatorMatches(context, c, m)) return true;
        const before = p => p.pos > c.start && p.pos < m.pos;
        return [...existing.get(c.id).values()].some(e => !e.withdrawn && e.firstHop && e.proof.target === m.speaker && before(e.proposal))
            || possible.some(p => before(p) && initiatorMatches(context, c, p)
                && context.firstHop(p, m.speaker, context.channelOf(p), p.text, { preview: true }));
    };
    const relevant = possible.filter(m => current.some(c => related(c, m)));
    // 保留整楼供逐字引用。超出附加材料预算的楼仍走原记账。
    let chars = 0;
    const included = new Map();
    const addMessages = (rows, extraChars = 0) => {
        const added = rows.filter(m => m && !included.has(m.pos));
        const length = added.reduce((sum, m) => sum + m.text.length, extraChars);
        if (chars + length > SOURCE_TEXT_LIMIT) return false;
        chars += length;
        for (const m of added) included.set(m.pos, m);
        return true;
    };
    const targets = relevant.toReversed().filter(m => addMessages([m, context.player(m.pos)])).toReversed();
    const candidates = current.flatMap(c => {
        const instances = [...existing.get(c.id).values()];
        const floors = targets.filter(m => related(c, m)
            && !instances.some(e => !e.withdrawn && e.decision && e.receipt?.pos === m.pos));
        return floors.length ? [{ ...c, floors: floors.map(m => m.pos) }] : [];
    }).slice(0, CANDIDATE_LIMIT);
    const targetFloors = new Set(candidates.flatMap(c => c.floors));
    const selected = targets.filter(m => targetFloors.has(m.pos));
    const prior = candidates.flatMap(c => [...existing.get(c.id).values()].filter(e => !e.withdrawn)
        .sort((a, b) => a.proposal.pos - b.proposal.pos).slice(-PRIOR_LIMIT).map(e => e.proposal));
    included.clear();
    chars = 0;
    for (const m of selected) addMessages([m, context.player(m.pos)]);
    for (const proposal of prior.toReversed()) addMessages([proposal]);
    // 只用常规批次原有事项占用之后的余量。看一眼仍沿用原取材。
    const sunk = !urgent && candidates.length < CANDIDATE_LIMIT
        ? prepareSunkWithdrawals(store, records, chatKey, context, possible, addMessages, CANDIDATE_LIMIT - candidates.length)
        : [];
    candidates.push(...sunk);
    if (!candidates.length) return null;
    for (const c of sunk) for (const pos of c.floors) targetFloors.add(pos);
    const promptMessages = [...included.values()].sort((a, b) => a.pos - b.pos);
    return {
        chatKey, through, round, candidates, refs: promptMessages.map(context.fromMessage).filter(Boolean),
        system: modelSystem + (sunk.length ? '\n标为「仅核撤回」的事项，只核实列出的原提出是否被原发起者明确撤回。按原提出逐字填写「提出」，并给出相应楼的「撤回」。没有明确证据则省略。' : ''),
        user: JSON.stringify({
            候选: candidates.map(c => ({
                编号: c.id, 事项: c.request,
                发起者: promptMessages.findLast(m => !m.is_user && m.speaker === c.owner && m.name)?.name ?? c.owner ?? c.who,
                楼: c.floors,
                ...(c.withdrawals ? { 用途: '仅核撤回', 原提出: c.withdrawals.map(({ proposal }) => proposal) } : {}),
            })),
            采用稿: promptMessages.map(m => modelMessage(m, context, targetFloors.has(m.pos))),
        }),
    };
}

function prepareSunkWithdrawals(store, records, chatKey, context, possible, addMessages, limit) {
    const candidates = new Map();
    for (const { choice, candidate, entry } of editableSunkRequests(store, records, chatKey)) {
        const captured = candidates.get(candidate.id);
        if (!captured && candidates.size >= limit) continue;
        let quoteChars = entry.proof.quote.length;
        const floors = possible.flatMap(m => {
            if (m.pos <= choice.reply.pos || !initiatorMatches(context, candidate, m)) return [];
            if (!addMessages([m, context.player(m.pos), entry.proposal], quoteChars)) return [];
            quoteChars = 0;
            return [m.pos];
        });
        if (!floors.length) continue;
        const proposal = { 楼: entry.proposal.pos, 发起者: entry.proposal.speaker,
            对象: entry.proof.target, 引文: entry.proof.quote };
        const next = captured ?? { ...candidate, floors: [], withdrawals: [] };
        next.floors = [...new Set([...next.floors, ...floors])];
        next.withdrawals.push({ proof: choice.item.proof, proposal, floors });
        candidates.set(candidate.id, next);
    }
    return [...candidates.values()];
}

export function claimRequestRound(store, chatKey, batch) {
    if (batch?.chatKey !== chatKey || !batch.round?.sid || !store.requireChat(chatKey).enabled || playStop(store, chatKey)) return false;
    const context = requestSourceContext(store, chatKey);
    if (context.locate(batch.round) !== context.player(Infinity)) return false;
    const candidates = candidatesOf(store, chatKey, context);
    if (!batch.candidates.some(c => !c.withdrawals && matchesPreparedCandidate(context, candidates.find(now => now.id === c.id), c)
        && c.floors.some(pos => context.channelOf(context.locate(batch.refs.find(ref => ref.pos === pos)))))) return false;
    // 轮次占额只认本窗口和原玩家楼，改稿或重启不重发。INSERT 兼顾并行进程。
    return store.db.prepare('insert or ignore into meta(key, value) values (?, ?)').run(roundKey(chatKey, batch.round.sid), String(batch.round.pos)).changes > 0;
}

function proofAt(context, batch, model, identityField, { requiresRequest = false } = {}) {
    if (!Number.isSafeInteger(model?.楼)) return null;
    const source = batch.refs.find(r => r.pos === model.楼 && r.identity === model[identityField]);
    const locateQuote = requiresRequest ? context.requestQuoteAt : context.quoteAt;
    const message = locateQuote(source, model.引文);
    // 回包时位置变了，留给下一次准备时按新的窗口楼序核对。
    return message && message.pos === source.pos && context.channelOf(message) ? { source, message, quote: model.引文 } : null;
}

function decisionSupported(context, decision, receipt, message, utterance) {
    const full = decision?.引文, action = decision?.事项, actor = decision?.行动者, owner = decision?.权利人;
    return decision?.范围 === '本人行动' && quotePosition(receipt.quote, full) != null
        && quotePosition(full, utterance) != null
        && context.requestExcerpt(message, utterance, action) && action !== actor?.引文 && action !== owner?.引文
        && context.playerReference(receipt.player, actor, utterance) && context.playerReference(receipt.player, owner, utterance);
}

function acceptedRow(context, batch, c, row) {
    const proposal = proofAt(context, batch, row.提出, '发起者', { requiresRequest: true });
    if (!afterStart(c, proposal?.message) || !initiatorMatches(context, c, proposal.message)) return null;
    const receipt = proofAt(context, batch, row.接收, '传达者');
    const withdrawal = proofAt(context, batch, row.撤回, '发起者', { requiresRequest: true });
    const target = row.提出.对象;
    if (!context.isTarget(proposal.message, target)) return null;
    const candidate = { id: c.id, start: c.start, anchor: c.anchor };
    const result = { candidate, proposal: { source: proposal.source, quote: proposal.quote, target } };
    if (withdrawal && c.floors.includes(withdrawal.source.pos) && withdrawal.source.pos > proposal.source.pos
        && withdrawal.source.identity === proposal.source.identity && !row.接收 && !row.决定)
        return { ...result, withdrawal: { source: withdrawal.source, quote: withdrawal.quote } };
    if (row.撤回) return null;
    if (receipt && c.floors.includes(receipt.source.pos) && receipt.source.pos >= proposal.source.pos && row.接收.对象 === 'user') {
        const direct = receipt.source.pos === proposal.source.pos;
        const way = row.接收.渠道;
        const player = batch.refs.find(r => r.identity === 'user' && r.pos === context.player(receipt.source.pos)?.pos);
        const link = direct ? target === 'user' && quotePosition(receipt.quote, proposal.quote) != null
            : target === receipt.source.identity;
        const relayQuote = direct ? null : row.接收.转述引文;
        const quotedRelay = direct || quotePosition(receipt.quote, relayQuote) != null && context.requestQuoteAt(receipt.source, relayQuote);
        const audience = row.接收.受话, utterance = direct ? proposal.quote : relayQuote;
        if (link && quotedRelay) {
            result.receipt = { source: receipt.source, quote: receipt.quote, way, player, audience,
                ...(!direct ? { relayQuote } : {}) };
            if (decisionSupported(context, row.决定, result.receipt, receipt.message, utterance))
                result.decision = row.决定;
        }
    }
    return c.floors.includes(proposal.source.pos) || result.receipt ? result : null;
}

function acceptedSunkWithdrawals(store, records, chatKey, context, batch, answers) {
    const captured = new Map(batch.candidates.filter(c => c.withdrawals).map(c => [c.id, c]));
    if (!captured.size) return [];
    const editable = Map.groupBy(editableSunkRequests(store, records, chatKey), ({ candidate }) => candidate.id);
    const checked = answers.flatMap(row => {
        const request = captured.get(row?.候选);
        if (row?.型 !== '请求核实' || !request || !row.撤回 || Object.hasOwn(row, '接收') || Object.hasOwn(row, '决定')) return [];
        const originals = (editable.get(request.id) ?? []).filter(({ choice, candidate, entry }) =>
            matchesPreparedCandidate(context, candidate, request)
            && request.withdrawals.some(old => old.proof === choice.item.proof && old.floors.includes(row.撤回.楼))
            && row.撤回.楼 > choice.reply.pos
            && row.提出?.楼 === entry.proposal.pos && row.提出.对象 === entry.proof.target && row.提出.引文 === entry.proof.quote);
        if (originals.length !== 1) return [];
        const accepted = acceptedRow(context, batch, request, row);
        const [{ choice, entry }] = originals;
        return accepted?.withdrawal && context.locate(accepted.proposal.source) === context.locate(entry.proof.source)
            ? [{ proof: choice.item.proof, row: accepted }] : [];
    });
    return [...Map.groupBy(checked, item => item.proof).values()].flatMap(group =>
        group.length === 1 ? [group[0].row] : []);
}

export function commitRequests(store, records, chatKey, batch, answers) {
    if (batch?.chatKey !== chatKey || !Array.isArray(answers) || !store.requireChat(chatKey).enabled || playStop(store, chatKey)) return 0;
    const context = requestSourceContext(store, chatKey, batch.through);
    if (batch.round && !requestSourceContext(store, chatKey).locate(batch.round)) return 0;
    if (batch.round && store.currentMessages(chatKey).some(m => !m.hidden && m.is_user && m.pos > batch.round.pos)) return 0;
    const current = candidatesOf(store, chatKey, context, batch.through);
    const { claims: existing, groups, scopes, relayScopes } = projectRequests(store, context, current);
    const checked = answers.flatMap(row => {
        if (row?.型 !== '请求核实') return [];
        const captured = batch.candidates.find(c => c.id === row.候选);
        if (!captured || captured.withdrawals || !matchesPreparedCandidate(context, current.find(c => c.id === row.候选), captured)) return [];
        const accepted = acceptedRow(context, batch, captured, row);
        if (!accepted) return [];
        const instance = groups.get(captured.id).get(instanceId(captured.id, accepted.proposal.source));
        return !instance || instance.proof.target === accepted.proposal.target ? [accepted] : [];
    });
    const narrowed = resolveFirstHops(context, checked, { saved: relayScopes, narrow: true });
    const direct = checked.flatMap(row => {
        const item = receiptOf(context, row, context.locate(row.proposal.source));
        return item?.direct ? [item] : [];
    });
    const directQuotes = new Map(receivedInOrder(context, direct, new Map(scopes), { narrow: true })
        .filter(item => item.original).map(item => [item.original, item.row]));
    const verified = checked.map(row => narrowed.hops.get(row) ?? directQuotes.get(row) ?? row);
    const byTarget = Map.groupBy(verified, r => JSON.stringify([r.candidate.id, r.proposal.source.pos]));
    const claimOf = (row, kind) => {
        const proof = row[kind];
        if (!proof || kind === 'receipt' && proof.source.pos === row.proposal.source.pos) return null;
        const quote = kind === 'receipt' ? proof.relayQuote ?? proof.quote : proof.quote;
        return quoteClaim(row.candidate.id, context.locate(proof.source), quote);
    };
    const received = verified.flatMap(row => [claimOf(row, 'proposal'), claimOf(row, 'receipt')].filter(Boolean));
    const conflict = claim => [...existing, ...received].some(other => conflictingClaims(claim, other));
    const rows = [];
    for (const group of byTarget.values()) {
        if (group.length !== 1) continue;
        const [row] = group;
        if (conflict(claimOf(row, 'proposal'))) continue;
        const receipt = claimOf(row, 'receipt');
        if (receipt && conflict(receipt)) {
            const { receipt, decision, ...proposal } = row;
            if (batch.candidates.find(c => c.id === row.candidate.id).floors.includes(row.proposal.source.pos)) rows.push(proposal);
        } else rows.push(row);
    }
    const eligible = candidate => batch.candidates.find(c => c.id === candidate.id);
    const first = resolveFirstHops(context, rows, { saved: relayScopes });
    const pending = rows.flatMap(row => {
        const item = receiptOf(context, row, context.locate(row.proposal.source));
        return item && (item.direct || first.hops.has(row)) ? [item] : [];
    });
    const receivedRows = new Set(receivedInOrder(context, pending, scopes).map(item => item.row));
    const acceptedRows = rows.flatMap(row => {
        if (!row.receipt || receivedRows.has(row)) return [row];
        const { receipt, decision, ...proposal } = row;
        return eligible(row.candidate).floors.includes(row.proposal.source.pos) ? [proposal] : [];
    });
    const withdrawals = acceptedSunkWithdrawals(store, records, chatKey, context, batch, answers);
    let committed = 0;
    for (const [candidate, additions] of Map.groupBy([...acceptedRows, ...withdrawals], row => row.candidate.id)) {
        const key = `request_evidence:${chatKey}:${candidate}`;
        const stored = readRequestMeta(store.getRawMeta(key), []);
        const keys = new Set(stored.map(({ savedAt, ...row }) => JSON.stringify(row)));
        const fresh = additions.filter(r => !keys.has(JSON.stringify(r))).map(r => ({ ...r, savedAt: Date.now() }));
        if (fresh.length) {
            store.setMeta(key, JSON.stringify([...stored, ...fresh]));
            retainRequestSources(store, chatKey, eligible(fresh[0].candidate).plan, fresh.flatMap(row =>
                [row.candidate.anchor, row.proposal.source, row.receipt?.source, row.receipt?.player, row.withdrawal?.source]));
        }
        committed += fresh.length;
    }
    return committed;
}

// 分支事件的单调行号界定写入先后。同一分钟或同一毫秒的后写也不能补进旧分支。
function ancestryBounds(store, history) {
    const eventFor = store.db.prepare("select id from events where chat_key = ? and kind = 'branch' order by id limit 1");
    const bounds = new Map();
    let bound = Infinity;
    for (const origin of history.keys) {
        bounds.set(origin, bound);
        bound = Math.min(bound, Number(eventFor.get(origin)?.id ?? 0));
    }
    return bounds;
}

const choicePrefix = origin => `request_choice:${origin}`;

export function hasStoredChoices(store, history) {
    const any = store.db.prepare('select 1 from meta where key >= ? and key < ? limit 1');
    return history.keys.some(origin => {
        const prefix = choicePrefix(origin);
        return any.get(prefix + ':', prefix + ';');
    });
}

export function storedChoices(store, history, locatePlayerFloor = () => null) {
    let bounds;
    const list = store.db.prepare('select value from meta where key >= ? and key < ?');
    const byReply = new Map();
    for (const origin of history.keys) {
        const prefix = choicePrefix(origin);
        for (const meta of list.all(prefix + ':', prefix + ';')) {
            const rows = readRequestMeta(meta.value, []);
            if (!Array.isArray(rows)) continue;
            for (const row of rows) {
                const { source } = row;
                bounds ??= ancestryBounds(store, history);
                if (row.event >= bounds.get(origin)) continue;
                const reply = row.retired ? null : locatePlayerFloor(source);
                if (!reply && source.pos >= history.limits.get(origin)) continue;
                const entry = byReply.get(source.sid);
                if (!entry || row.event > entry.row.event) byReply.set(source.sid, { row, reply });
            }
        }
    }
    return byReply;
}

export function requestScope(store, records, chatKey, through, historicalMenus = null) {
    const { items, context, groups, candidates } = completeRequestInstances(store, records, chatKey, { through, historicalMenus });
    const players = context.messages.filter(m => m.is_user && !m.hidden);
    const choices = storedChoices(store, context.history, context.locatePlayerFloor);
    const reserved = new Set([...choices.values()].map(({ row }) => row.proof));
    const firstReply = item => players.find(m => m.pos > item.firstReceivedPos);
    const resolved = resolveChoices(items, choices, firstReply);
    return { context, items, players, choices, reserved, resolved, firstReply, groups, candidates };
}

function resolveChoices(items, choices, firstReply) {
    const byProof = new Map(items.map(item => [item.proof, item]));
    const resolved = [];
    for (const { row, reply } of choices.values()) {
        const item = byProof.get(row.proof);
        if (reply && item && firstReply(item) === reply && reply.pos > item.receivedPos) resolved.push({ item, row, reply });
    }
    return resolved;
}

export function editableRequestScope(store, records, chatKey, through) {
    const scope = requestScope(store, records, chatKey, through);
    scope.resolved.push(...editableSunkRequests(store, records, chatKey, through, scope).map(({ choice }) => choice));
    return scope;
}

function editableSunkRequests(store, records, chatKey, through = Infinity, scope = null) {
    if (!hasConfirmedBranch(store.requireChat(chatKey))) return [];
    const context = scope?.context ?? requestSourceContext(store, chatKey, through);
    const choices = scope?.choices ?? storedChoices(store, context.history, context.locatePlayerFloor);
    const firstReply = scope?.firstReply ?? (item => context.messages.find(m => m.is_user && !m.hidden && m.pos > item.firstReceivedPos));
    const alreadyResolved = new Set(scope?.resolved.map(({ row }) => row.event));
    const unresolved = new Map([...choices].filter(([, { row, reply }]) => reply && !alreadyResolved.has(row.event)));
    if (!unresolved.size) return [];
    const plan = store.lastReadyPlan(chatKey, { through });
    if (!plan) return [];
    const sunk = new Set(store.menuOf(chatKey, { readOnly: true, through })
        .filter(menu => menu.plan_id === plan.id && SUNK.has(menu.status)).map(menu => menu.id));
    if (!sunk.size) return [];

    // 按共同历史的原楼重定位，再以当前角色、采用稿和已有回应核对资格。
    const menus = store.responseMenuHistory(chatKey, { through });
    const { items, groups, candidates } = completeRequestInstances(store, records, chatKey, { through, context, historicalMenus: menus });
    const reselectable = resolveChoices(items.filter(item => sunk.has(item.menu)), unresolved, firstReply);
    if (!reselectable.length) return [];
    const history = requestScope(store, records, chatKey, through, menus);
    const historical = new Set(history.resolved.map(({ row }) => row.event));
    const byId = new Map(candidates.map(candidate => [candidate.id, candidate]));
    return reselectable.filter(({ row }) => historical.has(row.event)).map(choice => {
        const { menu, version, part, instance } = choice.item;
        const id = requestId(menu, version, part);
        return { choice, candidate: byId.get(id), entry: groups.get(id).get(instance) };
    });
}

// 只给后台选择读口。请求原文、位置内偏移及首次接收不进入面板接口。
export function completeRequestInstances(store, records, chatKey, {
    through = Infinity, historicalMenus = null, context = null,
} = {}) {
    context ??= requestSourceContext(store, chatKey, through, { historical: historicalMenus != null });
    const candidates = historicalMenus
        ? requestCandidates(store, context, historicalMenus, through)
        : candidatesOf(store, chatKey, context, through, { readOnly: true, stateThrough: through });
    const { groups } = projectRequests(store, context, candidates);
    const byFloor = new Map();
    for (const group of groups.values()) for (const entry of group.values()) for (const [pos, starts] of entry.receiptStarts) {
        if (!byFloor.has(pos)) byFloor.set(pos, []);
        byFloor.get(pos).push(starts.size === 1 ? starts.values().next().value : null);
    }
    for (const starts of byFloor.values()) starts.sort((a, b) => a - b);
    const items = candidates.flatMap(c => [...groups.get(c.id).values()].flatMap(e => {
        if (c.withdrawn || e.withdrawn || !e.complete) return [];
        const { source, message, start, named } = e.complete;
        const proof = instanceId(e.id, source);
        const starts = byFloor.get(message.pos);
        // 同楼已实际收到但不能点的分项也占原位置。两个归属不能可靠区分时，整楼用自由输入。
        const distinct = starts.every(Number.isSafeInteger) && new Set(starts).size === starts.length;
        const order = distinct ? (starts.length === 1 ? null : starts.indexOf(start) + 1) : undefined;
        return [{ menu: c.menu, version: c.version, part: c.part, instance: e.id, proof,
            who: named ? e.proposal.name : null, firstReceivedPos: e.receipt.pos, receivedPos: message.pos, order,
            request: c.request, proposedAt: at(e.proposal, e.proof.source.origin), receivedAt: at(e.receipt, e.receiptProof.source.origin) }];
    }));
    return { context, items, groups, candidates };
}

const at = (message, origin) => message ? { chat: origin, pos: message.pos, sid: message.sid, sw: message.sw, sentAt: message.sent_at } : null;
export function readRequestEvidence(store, records, chatKey, { through = Infinity } = {}) {
    const context = requestSourceContext(store, chatKey, through);
    const candidates = candidatesOf(store, chatKey, context, through, { readOnly: true, stateThrough: through });
    const { groups: evidence } = projectRequests(store, context, candidates);
    return candidates.flatMap(c => {
        const group = [...evidence.get(c.id).values()];
        const items = group.filter(e => !e.withdrawn).sort((a, b) => a.proposal.pos - b.proposal.pos);
        const base = { menu: c.menu, part: c.part, version: c.version };
        if (!items.length) return [{ ...base, instance: null, proposed: false, received: false, canDecide: false,
            missing: [group.length ? '对应提出已撤回' : '缺少有效提出引文', '实际接收待核', '决定权待核'] }];
        return items.map(e => ({
            ...base, instance: e.id, proposed: true, received: !!e.receipt, canDecide: e.decision,
            proposedAt: at(e.proposal, e.proof.source.origin),
            ...(e.receipt ? { receivedAt: at(e.receipt, e.receiptProof.source.origin) } : {}),
            ...(e.decisionAt ? { decisionAt: at(e.decisionAt.message, e.decisionAt.origin) } : {}),
            missing: [...(e.receipt ? [] : ['实际接收待核']), ...(e.decision ? [] : ['决定权待核'])],
        }));
    });
}
