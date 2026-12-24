import { currentMenuRecords, menuBoundaryEvidence, menuRecordVersion } from './menu-evidence.mjs';
import { completeRequestInstances } from './request-evidence.mjs';
import { quotePosition, requestSourceContext } from './request-source.mjs';
import { cnCount, scaleOf } from './timescale.mjs';
import { internalDayOf, internalDayOfDate, partOf } from './timeline.mjs';
import { visOf } from './visibility.mjs';
import { activeRoster, resolveIdentity } from '../extension/sync.mjs';
import { readNoticeClaims } from './notice-claim.mjs';
import { locateNoticeFloor, noticeFloor, noticeDisapproves } from './notice-source.mjs';

const tidy = value => String(value ?? '').trim().replace(/[「」]/gu, '');
const sentences = value => [...String(value ?? '').matchAll(/([^。！？!?；;\r\n]+)([。！？!?；;]|$)/gu)];
const adjacent = value => value.split(/[，,：:]/u).map(tidy).filter(Boolean);
const dateWord = /(?<![\d第])(?:\d{1,5}-\d{1,2}-\d{1,2}|(?:\d{1,5}\s*年\s*)?\d{1,2}\s*月\s*\d{1,2}\s*[日号]|第\s*[0-9０-９零〇一二两三四五六七八九十百千万]+\s*天|[0-9０-９零〇一二两三四五六七八九十百千万]+\s*天[后前]|大后天|前天|后天|次日|翌日|隔天|[今明昨][天日早晚夜儿])(?:\s*(?:清晨|早上|上午|中午|下午|傍晚|黄昏|晚上|深夜|凌晨))?/gu;
const shortDays = { 前天: -2, 后天: 2, 大后天: 3, 次日: 1, 翌日: 1, 隔天: 1 };

function dates(text, { start, day, scale }) {
    if (scale.unit !== '天') return [];
    return [...text.matchAll(dateWord)].map(({ 0: word, index }) => {
        const absolute = internalDayOfDate(start, word, day);
        const ordinal = /^第\s*(.+?)\s*天/u.exec(word);
        const offset = /^(.+?)\s*天([后前])/u.exec(word);
        const delta = offset ? cnCount(offset[1]) * (offset[2] === '前' ? -1 : 1)
            : shortDays[word.slice(0, word.startsWith('大') ? 3 : 2)] ?? ({ 今: 0, 明: 1, 昨: -1 })[word[0]];
        const part = partOf(word, scale) ?? (/^[今明昨]晚|^[今明昨]夜/u.test(word) ? '晚上' : /^[今明昨]早/u.test(word) ? '早上' : null);
        return { day: absolute ?? (ordinal ? internalDayOf(start, cnCount(ordinal[1])) : day + delta), part, index, end: index + word.length };
    });
}

// 用规划里指向该场的完整谓词和实际原引的肯定句相核。时地仍从原引分别折算，不能从规划补字。
function claims(text, place, venues, context, { planning = false } = {}) {
    return sentences(text).flatMap(([, sentence, end]) => {
        if (/[？?]/u.test(end)) return [];
        const clauses = adjacent(sentence);
        return (planning ? clauses : clauses.slice(0, 1)).flatMap(clause => {
            const time = dates(clause, context).at(-1);
            if (!time || !Number.isFinite(time.day)) return [];
            const before = clause.slice(0, time.index).trim();
            const tail = clause.slice(time.end).trim();
            if (!before && tail.startsWith(place)) return [{ ...time, predicate: tail.slice(place.length).trim() }];
            const subject = before.replace(/从[^，,]+?到$/u, '').trim();
            if (subject === place || subject.split(/和|与|、/u).every(venue => venues.has(venue)) && subject.split(/和|与|、/u).includes(place))
                return [{ ...time, predicate: tail.replace(/^也/u, '').trim() }];
            return [];
        });
    });
}

function confirms(quote, event, terms, context) {
    const wanted = partOf(event.trigger?.time, context.scale);
    const agrees = candidate => candidate.day === event.ready_day && (!wanted || candidate.part === wanted);
    const matches = line => claims(line, terms.place, terms.venues, context)
        .filter(candidate => agrees(candidate) && terms.predicates.has(candidate.predicate));
    // 旧原引只保留能按实际完整断言核对的写法。附带的时间限制可重用该断言的谓词，
    // 另外点明的场地可以各说各的。没有主体的另一个陈述不能借给本场肯定句。
    const distinct = clauses => clauses.length > 0 && !clauses.some(s => s.includes(terms.place))
        && [...terms.venues].some(place => place !== terms.place && clauses[0].startsWith(place));
    const restriction = clause => [...terms.predicates].some(predicate => clause.startsWith('只' + predicate))
        && /^只[^，,。]+(?:这|那)?[一半](?:天|晚|日|夜|天半)$/u.test(clause);
    let matchesTarget = false;
    for (const [, line, end] of sentences(quote)) {
        if (/[？?]/u.test(end)) continue;
        const clauses = adjacent(line);
        if (matches(line.split(/[，,：:]/u, 1)[0] ?? '').length) {
            if (!clauses.slice(1).every(clause => restriction(clause) || distinct([clause]))) return false;
            matchesTarget = true;
        } else if (!clauses.every(restriction) && !distinct(clauses)) return false;
    }
    return matchesTarget;
}

function keyOf({ message, day, part, record }, context, chatKey) {
    const at = noticeFloor(context, message, chatKey);
    return { at, day, ...(part ? { part } : {}),
        ...(record ? { record: { id: record.id, text: record.text, fp: record.fp, version: menuRecordVersion(record) } } : {}) };
}

// 旧档收信检验限明确标出发、收身份的实际私信，且已有同一楼的呈现原引。
function oldDirectMessage(message, prior, owner, roster) {
    if (message.sid || message.sw != null || !message.sent_at || message.hidden || message.is_user || message.speaker !== owner || !prior?.name) return false;
    const tag = visOf(message);
    if (tag?.way !== '消息' || tag.fromAvatar && tag.fromAvatar !== owner
        || resolveIdentity(roster, { name: message.name }).person?.avatar !== owner
        || tag.from && resolveIdentity(roster, { name: tag.from }).person?.avatar !== owner) return false;
    const scope = [...roster, { name: prior.name, avatar: 'user' }];
    if (tag.toAvatar && tag.toAvatar !== 'user') return false;
    if (tag.to === 'user' || tag.toAvatar && !tag.to) return true;
    return resolveIdentity(scope, { name: tag.to }).person?.avatar === 'user';
}

function receipt(context, message, quote, utterance) {
    const source = context.fromMessage(message), way = context.channelOf(message, { verified: true });
    const prior = context.player(message.pos), playerSource = context.fromMessage(prior);
    if (!source || !way || !playerSource || quotePosition(quote, utterance) == null) return false;
    const tag = visOf(message);
    const proofs = tag?.to || tag?.toAvatar ? [['指定接收', utterance]]
        : way === '当面' ? [['直呼', prior.name], ['单聊', utterance]] : [];
    return proofs.some(([方式, 引文]) =>
        context.hear(message, 'user', way, quote, playerSource, { verified: true, audience: { 身份: 'user', 方式, 引文 }, utterance }));
}

// 共用查询只返回本场交付、决定和到期结果。由调用方沿原方式处理独立跳时和场外事实。
export function noticeEvidenceFor(store, records, chatKey, { menu, through, today, dayOf, partAt = () => null, start = null }) {
    const context = requestSourceContext(store, chatKey, through, { historical: true });
    const roster = activeRoster(JSON.parse(store.requireChat(chatKey).members ?? '[]'));
    const scale = scaleOf(start), players = context.messages.filter(m => m.is_user && !m.hidden && m.text?.trim());
    const ids = menu.map(m => m.id);
    const histories = new Map(store.responseMenuHistory(chatKey, { through, menuIds: ids }).map(m => [m.id, m]));
    const currentPlan = store.lastReadyPlan(chatKey, { through })?.id;
    const seen = currentMenuRecords({ visible: store.menuEvidenceRecords(chatKey, { through }), messages: context.messages });
    const { groups, candidates } = completeRequestInstances(store, records, chatKey, {
        through, context, historicalMenus: [...histories.values()],
    });
    const parts = Map.groupBy(candidates, c => c.menu);
    const venues = new Set(menu.map(m => tidy(m.place)).filter(Boolean));
    const when = day => ({ start, day, scale });
    return (event, lead) => {
        const base = { received: false, canDecide: false, missed: false };
        if (!Number.isFinite(event.ready_day) || !Number.isFinite(today)) return { ...base, state: '期限待核' };
        const expired = event.ready_day < today;
        const item = histories.get(lead?.id);
        const place = tidy(event.place);
        if (!place || !item || item.requestWithdrawn || event.plan_id !== currentPlan && event.kept_pos == null)
            return { ...base, state: expired ? '通知送达待核' : '未到期' };
        const samePlan = menu.filter(m => m.plan_id === event.plan_id && tidy(m.place) === place && tidy(m.lead) === tidy(event.lead));
        const eventPart = partOf(event.trigger?.time, scale);
        const legacyUnique = samePlan.every(m => {
            const part = partOf(m.trigger?.time, scale);
            return m.id === event.id || m.ready_day !== event.ready_day || eventPart && part && part !== eventPart;
        });
        const planned = when(event.said_day);
        const predicates = new Set([lead.surface, event.fit].flatMap(text =>
            claims(text, place, venues, planned, { planning: true }).filter(c => !eventPart || c.part === eventPart)
                .map(c => c.predicate)).filter(Boolean));
        const terms = { place, venues, predicates };
        const semantic = readNoticeClaims(store, context, event, item);
        const byFloor = new Map(semantic.map(row => [row.message.pos, row]));
        const sourceRows = item.shownProofs.flatMap(proof => {
            const message = context.byPos.get(proof.evidence.pos);
            if (Object.hasOwn(proof, 'noticeSource') && locateNoticeFloor(context, proof.noticeSource) !== message) return [];
            if (!Object.hasOwn(proof, 'noticeSource') && (message?.sw > 0 || message?.swipes?.length > 1)) return [];
            return message && !byFloor.has(message.pos) ? [{ message, quote: message.text }] : [];
        });
        const boundary = menuBoundaryEvidence(item, '露面', { visible: seen, messages: context.messages });
        if (boundary.conflicts.length) return { ...base, state: expired ? '通知已有撤回依据' : '未到期' };
        for (const { result } of boundary.proofs) for (const quote of result.quotes)
            sourceRows.push({ message: context.byPos.get(result.pos), quote, record: result });
        const owner = store.menuResponseOwner(lead.id);
        const verified = [];
        for (const candidate of parts.get(lead.id) ?? []) for (const entry of groups.get(candidate.id).values()) {
            if (candidate.withdrawn || entry.withdrawn || !entry.receipt) continue;
            const proof = entry.receiptProof;
            verified.push({ message: entry.receipt, quote: proof.relayQuote ?? proof.quote });
        }
        const formal = semantic.filter(row => row.stance === '确认');
        const afterMove = message => message.pos >= (event.moved?.at?.pos ?? -1);
        const confirmationMatches = (row, day) => {
            const time = dates(row.time, when(day));
            return time.length === 1 && time[0].index === 0 && time[0].end === row.time.length
                && time[0].day === event.ready_day && (!eventPart || time[0].part === eventPart);
        };
        const contacts = [...sourceRows, ...verified, ...formal].flatMap(row => {
            const { message, quote, record } = row;
            if (!message || !afterMove(message)) return [];
            const day = dayOf(message.pos + 0.5);
            if (!Number.isFinite(day) || day > event.ready_day || noticeDisapproves(store.getRawMeta, context, event.id, lead.id, message.pos, owner)) return [];
            if (row.stance ? !confirmationMatches(row, day)
                : !legacyUnique || byFloor.has(message.pos) || !confirms(quote, event, terms, when(day))) return [];
            const direct = owner && (oldDirectMessage(message, context.player(message.pos), owner, roster)
                || context.initiator(message, owner, { verified: true })
                    && (row.stance ? receipt(context, message, quote, quote)
                        : sentences(quote).some(([utterance, line, end]) => confirms(line + end, event, terms, when(day))
                            && receipt(context, message, quote, utterance))));
            const original = row.originalMessage && formal.find(candidate => candidate.message === row.originalMessage);
            const originalDay = original && dayOf(original.message.pos + 0.5);
            const relayed = original && context.initiator(original.message, owner, { verified: true })
                && afterMove(original.message) && originalDay <= event.ready_day && confirmationMatches(original, originalDay)
                && !noticeDisapproves(store.getRawMeta, context, event.id, lead.id, original.message.pos, owner)
                && context.firstHop(original.message, message.speaker, context.channelOf(original.message, { verified: true }),
                    original.quote, { verified: true }) && receipt(context, message, quote, quote);
            if (!(direct || relayed || verified.includes(row) || record && context.playerReadsRecord(message, record))) return [];
            const at = keyOf({ message, day, record }, context, chatKey);
            if (relayed) at.original = keyOf({ message: original.message, day: originalDay }, context, chatKey);
            return at.at ? [{ message, at, direct: !!direct && row.stance === '确认' }] : [];
        });
        const wanted = scale.parts.indexOf(partOf(event.trigger?.time, scale));
        const before = (m, day) => {
            if (day < event.ready_day) return true;
            const part = scale.parts.indexOf(partAt(m.pos));
            return day === event.ready_day && part >= 0 && wanted >= 0 && part < wanted;
        };
        const pairs = contacts.flatMap(({ message, at }) => {
            const person = context.player(message.pos);
            if (!person) return [];
            const scope = [...roster, { name: person.name, avatar: 'user' }];
            const turns = players.filter(m => m.pos > message.pos && before(m, dayOf(m.pos + 0.5))
                && resolveIdentity(scope, { name: m.name }).person?.avatar === 'user');
            return turns.flatMap(turn => {
                const day = dayOf(turn.pos + 0.5);
                const decision = keyOf({ message: turn, day, part: day === event.ready_day ? partAt(turn.pos) : null }, context, chatKey);
                return decision.at ? [{ receipt: at, decision, lead: lead.id, owner }] : [];
            });
        });
        const received = contacts.length > 0, canDecide = pairs.length > 0;
        const gap = legacyUnique || formal.length ? '通知送达待核' : '通知场次待核';
        return { received, canDecide, missed: expired && canDecide, pairs,
            directPositions: contacts.filter(contact => contact.direct).map(contact => contact.message.pos),
            state: !expired ? '未到期' : !received ? gap : !canDecide ? '截止前无决定机会' : '真正错过' };
    };
}
