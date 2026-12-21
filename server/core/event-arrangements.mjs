import { resolveIdentity } from '../extension/sync.mjs';
import { visibleTo } from './visibility.mjs';
import { explicitAcceptance, parseAmount } from './money.mjs';
import { knowsByName } from './records.mjs';
import { citedSentences, confirmsReceiptRevision, receiptIdentity, receiptProposed, receiptRevision } from './arrangement-receipt.mjs';

const wordSegments = new Intl.Segmenter('zh', { granularity: 'word' });
const sentences = text => text.match(/[^。！？!?；;\n]+[。！？!?；;]?/gu) ?? [];
const clauses = text => text.split(/[，,：:。；;！!？?\n]+/u).filter(Boolean);
const wordsOf = text => [...wordSegments.segment(text)].filter(word => word.isWordLike && word.segment.length > 1)
    .map(word => word.segment);
const without = (text, ignored) => ignored.reduce((result, item) => item ? result.replaceAll(item, ' ') : result, text);
const wordsIn = (text, ignored) => new Set(wordsOf(without(text, ignored)));
const sameQuantities = (a, b) => a.size === b.size && common(a, b).length === a.size;
const quantitiesIn = text => new Set([...wordSegments.segment(text)].flatMap(({ segment }) => {
    const value = /^(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万亿]+)/u.exec(segment)?.[0];
    return value == null ? [] : [parseAmount(value) ?? 0];
}));
const common = (a, b) => [...a].filter(value => b.has(value));
const matching = (list, test) => {
    const found = list.filter(test);
    return found.length === 1 ? found[0] : null;
};

const promiseRow = row => row?.type === '说' && row.promise && row.promise.kind !== '畅想' && row.tense !== '将来';
const relationTo = (row, target) => row.record_links?.find(link => link.to === target)?.kind;
const content = row => row.raw_text ?? row.text;

// 从原引去掉已经核定的当事人、物件和约在，自己逐项串起需修改的条件。
function conditionOf(before, after, object, quoted, approvedClause, negativeClause) {
    if (before.promise.kind !== after.promise.kind) return null;
    const prior = before.promise, next = after.promise;
    const ignored = [prior.when, next.when, object, before.holder_name, ...prior.doers, ...prior.with];
    const oldQuotes = quoted(before), newQuotes = quoted(after);
    if (!oldQuotes.some(q => q.includes(object) && (!prior.when || q.includes(prior.when)))
        || !newQuotes.some(q => q.includes(object) && (!next.when || q.includes(next.when)))) return null;
    const oldWords = wordsIn(oldQuotes.join('。'), ignored);
    const beforeText = content(before), afterText = content(after);
    if (beforeText === afterText) return null;
    const oldQuantities = quantitiesIn(without(oldQuotes.join('。'), ignored));
    const recordedQuantities = quantitiesIn(without(afterText, ignored));
    const parts = newQuotes.flatMap(clauses);
    const candidates = parts.filter(approvedClause).flatMap(text => {
        const terms = wordsIn(text, ignored);
        const scope = common(oldWords, terms);
        const revision = [...terms].filter(term => !oldWords.has(term));
        const quantities = quantitiesIn(without(text, ignored));
        const changedQuantity = !sameQuantities(oldQuantities, quantities);
        if (!scope.length || !revision.length && !changedQuantity || !sameQuantities(quantities, recordedQuantities)) return [];
        const supersededTerms = [...oldWords].filter(term => !terms.has(term));
        const releasesOldCondition = part => {
            if (!negativeClause(part)) return false;
            const referenced = wordsIn(part, ignored);
            return scope.some(term => referenced.has(term)) && supersededTerms.some(term => referenced.has(term))
                && !revision.some(term => referenced.has(term));
        };
        return [{ scope, revision, quantities, releasesOldCondition }];
    });
    const [candidate] = candidates;
    if (candidates.length !== 1 || parts.some(part => !approvedClause(part) && !candidate.releasesOldCondition(part))) return null;
    return candidate;
}

function ownPromise(row, person, counterparty, roster) {
    const exactly = (names, avatar) => names?.length === 1
        && resolveIdentity(roster, { name: names[0] }).person?.avatar === avatar;
    return promiseRow(row) && row.holder === person && exactly(row.promise.doers, person) && exactly(row.promise.with, counterparty)
        && knowsByName(row, roster.find(member => member.avatar === counterparty)?.name);
}

function playerAcceptance(part) {
    const word = explicitAcceptance(part);
    if (!word) return null;
    const at = part.indexOf(word);
    const prefix = part.slice(0, at).trim();
    const end = at + word.length;
    const tail = part.slice(end).trim();
    // 只收玩家自己的肯认谓语。无主语的「同意……这件事」可以是随后讨论的主题。
    const direct = prefix
        ? /^我(?:们)?(?:已(?:经)?)?(?:明确地?)?$/u.test(prefix)
        : !/[这那]\p{Script=Han}?事$/u.test(tail);
    return { direct, head: part.slice(0, end), tail };
}

function confirmationOf({ current, previous, player, rows, roster, messages, scope, revision, quantities, releasesOldCondition, object, objects, people, approvedClause, quoted, exactSource, confirmationEvidence, receipt }) {
    // 用当事人自己的真实消息确认新条件。相邻、报酬、同人均不能补齐所改条件。
    // 已核原话里若有其他委托的物件，须先排除该对象冲突。
    const later = messages.findLast(message => !message.hidden && message.is_user && message.pos < current.pos);
    if (!later || later.pos <= previous.pos || later.name !== player.name || !later.sent_at || !Number.isInteger(later.sw)) return null;
    if (!visibleTo({ message: later, viewer: { avatar: current.holder, name: current.holder_name, kind: 'card' },
        userName: player.name, roster: people.roster })) return null;
    const otherObjects = objects.filter(other => other !== object && later.text.includes(other));
    const ownsConfirmation = row => row.pos === later.pos && row.holder === 'user' && !row.source_unknown
        && !row.source_basis && row.job_id != null && !row.superseded_by && !row.guess && !row.fabricated
        && row.type === '协议' && row.faction?.stage === '说定' && relationTo(row, previous.id) === '回答'
        && row.faction.parties.length === 2 && new Set(row.faction.parties
            .map(name => resolveIdentity(roster, { name }).person?.avatar))
            .size === 2 && row.faction.parties.every(name =>
                ['user', current.holder].includes(resolveIdentity(roster, { name }).person?.avatar));
    const explicit = matching(rows, ownsConfirmation);
    const agreementQuotes = explicit ? quoted(explicit) : [];
    const supports = text => {
        const spoken = wordsIn(text, []);
        return scope.some(term => spoken.has(term)) && (!revision.length || revision.some(term => spoken.has(term)))
            && sameQuantities(quantitiesIn(text), quantities);
    };
    const partsOf = sentence => sentence.split(/[，,。；;！!？?\n]+/u).filter(part => part.trim());
    const validSentence = sentence => !/[？?]/u.test(sentence)
        && !partsOf(sentence).some(part => /[吗么]\s*$/u.test(part))
        && (!otherObjects.length || sentence.includes(object) && !otherObjects.some(other => sentence.includes(other)))
        && !roster.some(person => person.avatar !== current.holder && person.avatar !== 'user'
            && person.avatar !== receipt?.avatar && person.name && sentence.includes(person.name));
    if (confirmationEvidence !== undefined) {
        const { claim, source } = confirmationEvidence ?? {};
        if (claim?.判定 !== '明确同意' || claim.原约 !== previous.id || !exactSource(source, later)) return null;
        const sentence = matching(sentences(later.text), text => text.trim() === claim.原句);
        const at = later.text.indexOf(claim.原句);
        if (!sentence || !validSentence(sentence) || at < 0 || at !== later.text.lastIndexOf(claim.原句)
            || at + claim.原句.length > source.visibleEnd) return null;
        if (receipt) return confirmsReceiptRevision(sentence, receipt, playerAcceptance, claim.条件)
            ? { message: later, recordId: explicit?.id ?? null } : null;
        if (!supports(claim.条件)) return null;
        const condition = matching(partsOf(sentence), part => approvedClause(part) && supports(part));
        if (!condition || !condition.includes(claim.条件) || sentence.indexOf(claim.条件) !== sentence.lastIndexOf(claim.条件)) return null;
        return { message: later, recordId: explicit?.id ?? null };
    }

    // 旧格式只用能直接核定的条件分句。完整肯认保留冒号引语边界。
    const support = matching(sentences(later.text), sentence => {
        if (!validSentence(sentence)) return false;
        if (receipt) return confirmsReceiptRevision(sentence, receipt, playerAcceptance);
        const parts = partsOf(sentence).map(text => ({
            text, acceptance: playerAcceptance(text), approved: approvedClause(text), supports: supports(text),
        }));
        const acceptsRelease = ({ text, acceptance }) => acceptance?.direct && approvedClause(acceptance.head)
            && releasesOldCondition(text);
        if (parts.some(part => part.acceptance && !part.acceptance.direct
            || !part.approved && (part.supports || (part.acceptance || part.text.includes('我')) && !acceptsRelease(part)))) return false;
        const subject = matching(parts, part => part.supports && part.approved);
        if (!subject) return false;
        const words = [...wordSegments.segment(subject.text)].filter(word => word.isWordLike).map(word => word.segment);
        if (words.at(-1) === '了') words.pop();
        if (!scope.includes(words.at(-1)) && !revision.includes(words.at(-1))) return false;
        if (subject.acceptance) return true;
        // 协议原引要表达肯定许可，仅仅向当事人提及条件还不能确认。
        const permits = /^(?:[这本]\p{Script=Han})?(?:你(?:[这本]\p{Script=Han})?)?可以/u.test(subject.text.trimStart());
        if (permits && agreementQuotes.some(quote => quote.includes(subject.text))) return true;
        // 独立的肯认分句由同一句中唯一明确的条件承接。
        return parts.some(part => acceptsRelease(part)
            || part.approved && part.acceptance && /^了?$/u.test(part.acceptance.tail));
    });
    return support ? { message: later, recordId: explicit?.id ?? null } : null;
}

export function captureArrangement({ current, accepted, rows, events, people, exactQuote, approvedClause, negativeClause, snapshot, exactSource, confirmationEvidence }) {
    if (!promiseRow(current) || !events.evidence.has(current.id)) return null;
    const { messages } = people;
    const actorMessage = messages.find(message => message.pos === current.pos);
    const userMessage = messages.findLast(message => !message.hidden && message.is_user && message.pos < current.pos);
    if (!actorMessage || actorMessage.is_user || !userMessage?.name) return null;
    const player = { name: userMessage.name, avatar: 'user' }, roster = [...people.roster, player];
    const actor = resolveIdentity(roster, { avatar: current.holder }).person;
    if (!actor || actor.avatar === 'user' || !ownPromise(current, actor.avatar, player.avatar, roster)) return null;

    const quoted = row => exactQuote(row, messages.find(message => message.pos === row.pos));
    const newQuotes = quoted(current);
    if (!newQuotes.some(quote => quote.includes(player.name))) return null;
    const byId = new Map(rows.map(row => [row.id, row]));
    const closures = accepted.map(row => byId.get(row.id)).filter(row => row?.type === '了结' && row.outcome === '改了'
        && row.pos === current.pos && row.holder === current.holder && events.evidence.has(row.id));
    const links = current.record_links ?? [];
    if (links.some(link => !['回答', '改掉'].includes(link.kind)) || links.length > 1) return null;
    const [link] = links;
    const previous = byId.get(link?.to ?? matching(closures, () => true)?.idea_ref);
    if (!ownPromise(previous, actor.avatar, player.avatar, roster) || previous.pos >= current.pos) return null;
    const groupId = events.membership.get(previous.id) ?? events.arrangementMembers.get(previous.id);
    const group = events.groups.get(groupId);
    if (!group || group.parties[0] !== actor.avatar || group.parties[1] !== player.avatar) return null;
    const fullQuotes = row => citedSentences(row, messages.find(message => message.pos === row.pos), quoted(row));
    const revised = fullQuotes(current);
    const receiverChange = revised.some(receiptProposed);
    let receipt, scope;
    if (receiverChange) {
        receipt = receiptRevision({ previous, current, object: group.object, party: actor.name, player: player.name,
            original: fullQuotes(previous), revised });
        const replacingOrigin = link?.kind === '改掉' && group.originId === previous.id && group.supersededBy === current.id;
        if (!receipt || group.superseded && !replacingOrigin
            && !events.arrangements.some(chain => chain.changes.at(-1)?.currentId === previous.id)) return null;
        const avatar = receiptIdentity(receipt.name, roster, messages.filter(message => message.pos <= current.pos));
        if (!avatar) return null;
        receipt = { ...receipt, avatar, player: player.name };
    } else {
        if (group.superseded) return null;
        scope = conditionOf(previous, current, group.object, quoted, approvedClause, negativeClause);
        if (!scope) return null;
    }

    const replacement = link?.kind === '改掉';
    const change = replacement ? null : matching(closures, row => row.idea_ref === previous.id);
    if (replacement ? previous.superseded_by?.id !== current.id : !change) return null;
    if (change && !quoted(change).some(quote => quote.includes(group.object) && quote.includes(player.name)
        && clauses(quote).every(approvedClause))) return null;
    const conflict = closures.some(row => row.id !== change?.id && row.idea_ref === previous.id);
    if (conflict) return null;
    const objects = [...events.groups.values()].map(item => item.object);
    if (newQuotes.some(quote => objects.some(other => other !== group.object && quote.includes(other)))) return null;

    const confirmation = confirmationOf({ current, previous, player, rows, roster, messages, ...scope, object: group.object,
        objects, people, approvedClause, quoted, exactSource, confirmationEvidence, receipt });
    if (!confirmation) return null;
    return { previousId: previous.id, groupId, changeId: change?.id ?? null, link: link?.kind ?? null,
        confirmation: snapshot(confirmation.message), confirmationId: confirmation.recordId, ...(receipt ? { receipt } : {}) };
}

export function arrangementEvidence(rows, events, { messages, limits, exactSource }) {
    const byId = new Map(rows.map(row => [row.id, row]));
    const members = new Map();
    const byPos = new Map(messages.map(message => [message.pos, message]));
    const bySid = Map.groupBy(messages, message => message.sid);
    const proposals = [], withdrawn = new Map();
    for (const current of rows) {
        const proof = events.evidence.get(current.id), saved = proof?.arrangement;
        if (!saved) continue;
        const previous = byId.get(saved.previousId);
        const change = saved.changeId == null ? null : byId.get(saved.changeId);
        const source = saved.confirmation.sid ? matching(bySid.get(saved.confirmation.sid) ?? [], () => true) : byPos.get(saved.confirmation.pos);
        if (!promiseRow(previous) || !promiseRow(current) || !events.evidence.has(previous.id)
            || !events.groups.has(saved.groupId)) continue;
        if (saved.link ? relationTo(current, previous.id) !== saved.link : current.record_links?.length) continue;
        if (saved.link === '改掉' ? previous.superseded_by?.id !== current.id
            : previous.superseded_by || !change || change.idea_ref !== previous.id || change.outcome !== '改了'
                || change.type !== '了结' || change.superseded_by || !events.evidence.has(change.id)) continue;
        const confirmation = saved.confirmationId == null ? null : byId.get(saved.confirmationId);
        const confirmationLive = exactSource(saved.confirmation, source) && source.is_user
            && previous.pos < source.pos && source.pos < current.pos && source.pos < (limits.get(proof.chatKey) ?? -1)
            && (saved.confirmationId == null || confirmation && confirmation.pos === source.pos && !confirmation.source_unknown
                && confirmation.holder === 'user' && confirmation.faction?.stage === '说定'
                && !confirmation.superseded_by && relationTo(confirmation, previous.id) === '回答');
        const evidenceIds = [change?.id, saved.confirmationId, current.id].filter(Number.isInteger);
        if (!confirmationLive || withdrawn.has(previous.id)) {
            // 这里只给只读取材端旧号。普通说法、了结和账本都沿用各自的生效规则。
            withdrawn.set(current.id, { groupId: saved.groupId, previousId: previous.id, currentId: current.id, evidenceIds });
            continue;
        }
        proposals.push({ groupId: saved.groupId, previous, current, evidenceIds,
            confirmation: { ...saved.confirmation, pos: source.pos }, receipt: saved.receipt });
    }
    const outgoing = Map.groupBy(proposals, proof => proof.previous.id);
    const incoming = Map.groupBy(proposals, proof => proof.current.id);
    const chains = new Map();
    for (const proof of proposals) {
        const { groupId, previous, current, evidenceIds, confirmation, receipt } = proof;
        if (outgoing.get(previous.id).length !== 1 || incoming.get(current.id).length !== 1) continue;
        const upstream = chains.get(previous.id);
        if ((incoming.has(previous.id) || events.evidence.get(previous.id)?.arrangement) && !upstream) continue;
        if ((members.get(previous.id) ?? events.membership.get(previous.id)) !== groupId) continue;
        const chain = upstream ?? { groupId, originalId: previous.id, changes: [] };
        chain.changes.push({ previousId: previous.id, currentId: current.id, evidenceIds, confirmation, ...(receipt ? { receipt } : {}) });
        chains.delete(previous.id);
        chains.set(current.id, chain);
        members.set(previous.id, groupId);
        members.set(current.id, groupId);
    }
    const arrangements = [...chains].filter(([id]) => !byId.get(id)?.superseded_by).map(([, chain]) => chain);
    return { arrangements, members, withdrawals: [...withdrawn.values()] };
}
