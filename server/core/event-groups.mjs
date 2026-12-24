import { randomUUID } from 'node:crypto';
import { sourceMessage } from './source-basis.mjs';
import { qualifiedAt } from './leaving.mjs';
import { isRemote } from './arrival.mjs';
import { amountsIn } from './money.mjs';
import { sameFloor, sameSource, sameText, sameVersion } from '../extension/source-valid.mjs';
import { resolveIdentity } from '../extension/sync.mjs';
import { fresh, hypothetical, negative, uncertain } from './arrangement-source.mjs';
import { arrangementEvidence, captureArrangement } from './event-arrangements.mjs';
import { captureRetelling, originalActionQuotes } from './event-retellings.mjs';
import { cnCount, DAY, elapsedUnits } from './timescale.mjs';
import { noteTime } from './timeline.mjs';

const indefiniteActor = /有人|某人|别人|他人/;
const missingEvidence = /^(?:还缺|尚缺|缺少|仍缺|缺了|尚需|还要补)(?:一[份张本件])?([\p{Script=Han}A-Za-z0-9-]{2,24})$/u;
const resuming = /(?:原先|先前|之前|原来)(?:说定|答应|约好|说好|接下|那一?[单笔份])|照旧|照原约(?:定)?|继续(?:履行|办|完成)/;
const linkageKinds = new Set(['回答', '改掉', '证实', '交代']);
const sentences = /[。；;！!\n]+/;
const clausesOf = text => text.split(/[，,：:。；;！!\n]+/).map(clause => clause.trim()).filter(Boolean);
const words = new Intl.Segmenter('zh', { granularity: 'word' });
const collectiveVoice = /我[们方]/u;
const singularVoice = text => [...words.segment(text)].some(({ segment, index }) =>
    segment === '我' && !collectiveVoice.test(text.slice(index, index + 2)));
const amountLiteral = /^[\p{Sc}]?[\d零〇一二两三四五六七八九十百千万亿]+(?:元|块|角|分)?$/u;
const otherEdition = /^(?:的)?(?:副本|复[制印刻]|另[一份件版])/;
// 两字名只收汉字。下面整词排除的泛称、手续动作、指代词和时间词常出现在记账检索词里，单凭它们认不出是哪一件东西。
// 词表只用来排除；不在表里不等于是物件，选用时另看依据（见 rowEvidence）。
const validObject = object => /^(?:\p{Script=Han}{2}|[\p{Script=Han}A-Za-z0-9-]{3,40})$/u.test(object)
    && !/^(?:这|那|该|某|原来那|前面那|同一|一|两|几)[只件个份张枚笔单套批卷本册]/.test(object)
    && !/^(?:交付物|样品|成品|材料|货物|东西|清单|委托|承诺|报酬|款项|这件事)$/.test(object)
    && !/^(?:物品|物件|原件|文件|资料|消息|事情|事项|手续|任务|工作|时间|地方|地点|地址|价格|价钱|费用|尾款|定金|订金|押金|货款|工钱|酬劳|赏金|金额|账目|约定)$/.test(object)
    && !/^(?:交付|交接|交还|归还|代收|接收|签收|收件|取件|验收|付款|改约|这里|那里|什么|大家|对方|双方|本人|现在|刚才)$/.test(object)
    && !/^(?:周[一二三四五六日天末]|[今明昨后前当][天日晚早]|月[初中底]|年[初中底])$/.test(object)
    && !/^(?:所有|两份|多项|其余)|(?:以及|或者|和这|与这|之后|之前|的话|那些|其他)/.test(object);

export function eventGroupDeclaration(item) {
    const value = item?.['事件组'];
    const clip = v => ['string', 'number'].includes(typeof v) ? String(v).trim().slice(0, 100) : '';
    if (value == null) return null;
    const id = clip(typeof value === 'object' ? value['编号'] : value);
    const object = clip(typeof value === 'object' ? value['对象'] : null);
    return id || object ? { id, object } : null;
}

const snapshot = message => ({ ...sourceMessage(message), sid: message.sid });
function exactSource(saved, message) {
    if (!message || message.hidden || !sameText(saved?.fp, message.fp)
        || (saved.revision ?? null) !== (message.doorRevision ?? null)) return false;
    if (saved.sid) return sameVersion({ ...saved, chat: 0 }, { ...snapshot(message), chat: 0 }) === true;
    // ST 的正常楼可以没有 sid。普通来源主件已判实例唯一后，再核保存的楼号和原稿版位。
    return sameSource(saved, { pos: message.pos, fp: message.fp }) && !!saved.sentAt
        && saved.sentAt === message.sent_at && Number.isInteger(saved.sw) && saved.sw === message.sw;
}
const factSignature = row => JSON.stringify([row.type, row.raw_text ?? row.text, row.quotes, row.holder, row.holder_name,
    row.promise, row.money, row.outcome, row.tense]);
const obligationOf = (proof, promise) => JSON.stringify([proof.object, proof.parties, proof.destination, proof.quote,
    promise.kind, promise.when]);
const sameObligationFloor = (before, after) => {
    const previous = before.source, current = after.source;
    if (previous.sid || current.sid)
        return sameFloor({ ...previous, chat: 0 }, { ...current, chat: 0 }) === true;
    return previous.pos === current.pos && !!previous.sentAt && previous.sentAt === current.sentAt;
};
const admissible = row => row?.status === 'ok' && row.job_id != null && !row.source_unknown
    && !row.source_basis && !row.guess && !row.fabricated && !row.unfinished;
const relevantType = new Set(['说', '做', '钱', '了结']);
const referencesOf = row => [...new Set([
    ...(['钱', '了结'].includes(row.type) ? [row.idea_ref] : []),
    ...(row.record_links ?? []).filter(link => linkageKinds.has(link.kind)).map(link => link.to),
].filter(Number.isInteger))];

function objectSpan(text, object) {
    const start = text.indexOf(object);
    if (start < 0 || text.indexOf(object, start + object.length) !== -1) return null;
    const end = start + object.length;
    if (/[A-Za-z0-9-]/.test(object[0]) && /[A-Za-z0-9-]$/.test(text.slice(0, start))
        || /[A-Za-z0-9-]/.test(object.at(-1)) && /^[A-Za-z0-9-]/.test(text.slice(end))) return null;
    const after = text.slice(end).replace(/^[》」』】”"]/, '');
    return otherEdition.test(after) ? null : { start, end, after };
}

// 两字名常是更长名称或别的词的一段，分词边界分不开（「信封口」会切成「信封」和「口」）。
// 前后须是句界、标点，或能看出名称到此为止的虚词、交接动词；认不出时不算提到。三字以上照旧。
// 后面是「的」时，只有「的」后紧跟报酬词或「事」（说的仍是这一件的报酬、这件事）才算提到；
// 「账本的钥匙」里所说的东西是后面的词。报酬词只收明指酬劳的，价钱、价格可能是物件本身的售价，不收。
const shortObject = object => [...object].length === 2;
const beforeShort = /(?:^|[^\p{Script=Han}A-Za-z0-9-]|[把将的了还回下到收取拿带送交寄递]|[这那][本份个把张封只件串枚])$/u;
const afterShort = /^(?:$|[^\p{Script=Han}A-Za-z0-9-]|[了时和与在到给我你他她已还这]|的(?=酬劳|酬金|酬谢|报酬|工钱|赏金|佣金|辛苦费|跑腿钱|跑腿费|事(?![物主故]))|当面|亲手|[交送带拿寄递][给到回还去来出]|收[下好])/u;
function objectMention(text, object) {
    const span = objectSpan(text, object);
    return !span || !shortObject(object)
        || beforeShort.test(text.slice(0, span.start)) && afterShort.test(text.slice(span.end)) ? span : null;
}

// 首次认两字名时，还要排除身份名册里的人、时间、金额和本条原引里写作去向的地点。
const towards = /(?:(?<![拿收得接找买取])到|[在至于往向进入去])了?$/u;
const namesThing = (key, roster, quotes) => resolveIdentity(roster, { name: key }).status === 'unmatched'
    && !elapsedUnits(key) && !noteTime(key).part && !amountsIn(key).size
    && !quotes.flatMap(clausesOf).some(clause => {
        const span = objectSpan(clause, key);
        return span && towards.test(clause.slice(0, span.start).trimEnd());
    });

// 地名须有完整的原文字面边界，靠普通检索词或共用动作词不认去向。
const locative = /[到在至于往向进入]$/u;
const locativeAspect = /^[到在至于往向进入]了$/u;
const normalizedRoute = text => [...words.segment(text)].map(({ segment }) =>
    locativeAspect.test(segment) ? segment[0] : segment).join('').replace(/[《》「」『』【】“”"\s]/g, '');
function endLocation(clause, object) {
    const span = objectSpan(clause, object);
    if (!span) return '';
    for (const { segment, index } of words.segment(span.after)) {
        if (!locative.test(normalizedRoute(segment))) continue;
        const name = span.after.slice(index + segment.length).trim();
        if (/^[\p{L}\p{N}-]{2,40}$/u.test(name)) return name;
    }
    return '';
}

function namesDestination(clause, candidate, object = null) {
    const name = objectSpan(clause, candidate);
    if (!name) return false;
    const head = normalizedRoute(clause.slice(0, name.start));
    if (!locative.test(head)) return false;
    if (!name.after || singularVoice(name.after) && name.after.startsWith('我')) return true;
    const material = object && objectSpan(clause, object);
    // 地点可以在前；同一原引若另有不同的动作终点，前面的地点不能改善这一冲突。
    return !!material && name.end <= material.start
        && (!endLocation(clause, object) || endLocation(clause, object) === candidate)
        && [...words.segment(clause)].some(word => word.index === name.end);
}

// 对实际交付核对宾语标记左边的施事字位，避免分词把代词和标记合在一起。
function disposalOf(clause, object) {
    const span = objectSpan(clause, object);
    if (!span) return null;
    const head = clause.slice(0, span.start).trimEnd();
    return head.endsWith('把') ? { actor: head.slice(0, -1).trim(), action: span.after } : null;
}

function sameDeliveryActor(clause, quote, message, row, summary, object) {
    const source = disposalOf(clause, object);
    if (row.type !== '做' || source?.actor !== '我' || !message.name) return false;
    const range = quoteRange(message.text, quote);
    if (!range || !quote.startsWith(clause)
        || range.start > 0 && !/[。；;！!\n（(]\s*$/u.test(message.text.slice(0, range.start))) return false;
    return clausesOf(summary).some(part => {
        const action = disposalOf(part, object);
        const actor = action && objectSpan(action.actor, message.name);
        return actor?.start === 0 && normalizedRoute(action.action) === normalizedRoute(source.action);
    });
}

function statedDestinationActor(clause, quote, message, row, summary, object, location) {
    const source = disposalOf(clause, object);
    if (!source) return false;
    if (source.actor === '我') return sameDeliveryActor(clause, quote, message, row, summary, object);
    // 旧格式只核没有歧义的直接施事，允许完成态及已核前置地点。
    const place = '在' + location;
    const head = source.actor.endsWith(place) ? source.actor.slice(0, -place.length).trimEnd() : source.actor;
    const actor = head.startsWith('我') ? '我' : message.name;
    if (!actor || !head.startsWith(actor)) return false;
    let aspect = head.slice(actor.length).trim();
    const day = [DAY.this, DAY.prev, DAY.prev2].find(time => aspect.startsWith(time));
    if (day) aspect = aspect.slice(day.length).trimStart();
    return aspect === '' || aspect[0] === '已' && (aspect.length === 1 || aspect.slice(1) === '经');
}

function suppliedDeliveryActor(claim, clause, quote, message, summary, object, actor, partyOf) {
    if (claim?.判定 !== '本人交付' || claim.动作 !== clause || claim.对象 !== object
        || typeof claim.施事 !== 'string' || typeof claim.去向 !== 'string' || !claim.施事 || !claim.去向
        || !quote.includes(clause) || !quoteRange(message.text, quote) || !quoteRange(message.text, clause)
        || !objectSpan(clause, claim.去向) || !objectSpan(summary, claim.去向)) return false;
    const subject = claim.施事;
    if (subject !== '我' && partyOf(subject) !== actor) return false;
    const stated = objectSpan(clause, subject);
    const material = objectSpan(clause, object);
    if (!stated || !material) return false;
    const before = stated.end <= material.start;
    const topicalized = stated.start >= material.end && clause.slice(material.end, stated.start).trim() === '';
    if (!before && !topicalized) return false;
    const framed = disposalOf(clause, object)?.actor === subject;
    const boundaries = new Set([...words.segment(clause)].map(token => token.index).concat(clause.length));
    return (framed || boundaries.has(stated.start) && boundaries.has(stated.end))
        && clausesOf(summary).some(part => message.name && part.startsWith(message.name));
}

function sameRoute(group, clause, object, summary) {
    if (group.namedDestination) {
        const stated = clausesOf(summary).map(part => endLocation(part, object)).filter(Boolean);
        return namesDestination(clause, group.namedDestination, object) && !!objectSpan(summary, group.namedDestination)
            && stated.every(location => sameText(location, group.namedDestination));
    }
    const span = objectSpan(clause, object);
    return !!group.destination && !!span?.after && normalizedRoute(span.after) === group.destination;
}

function argumentOf(clause, name) {
    const span = objectSpan(clause, name);
    if (!span) return null;
    const head = clause.slice(0, span.start).trim().replace(/了$/, '');
    const [word] = [...words.segment(head)].filter(token => token.isWordLike).slice(-1);
    if (!word || ![...words.segment(clause)].some(token => token.index === span.end) && span.end !== clause.length) return null;
    return { word: word.segment, location: locative.test(normalizedRoute(head)) };
}

function recipientMode(group, clause, name, summary, condition) {
    const origin = clausesOf(group.quote).find(part => objectSpan(part, group.object) && objectSpan(part, name));
    const agreed = origin && argumentOf(origin, name);
    const current = argumentOf(clause, name);
    if (!agreed || !current) return null;
    const contradicted = [...words.segment(clause)].some(({ segment, index }) => segment === agreed.word
        && !clause.slice(index + segment.length).trim().replace(/^了/, '').startsWith(name));
    if (contradicted) return null;
    if (current.word === agreed.word) return 'direct';
    if (!condition || !clausesOf(summary).some(part => {
        const claim = argumentOf(part, name);
        return claim?.location || claim?.word === agreed.word || claim?.word === current.word;
    })) return null;
    if (current.location) return 'located';
    // 连接原义务与本条的收件人角色字面，不能只认人名出现。独有原条件另由调用方核对。
    return current.word.endsWith(agreed.word[0]) || current.word.endsWith(agreed.word.at(-1)) ? 'direct' : null;
}

function sharedCondition(group, groups, excerpts) {
    const pieces = clausesOf(group.quote);
    const conditions = pieces.slice(1).filter(piece => !piece.includes(group.object));
    return conditions.some(condition => {
        const tokens = [...words.segment(condition)].filter(word => word.isWordLike);
        return tokens.some((token, index) => {
            const next = tokens[index + 1];
            if (!next) return false;
            const last = tokens[index + 2] ?? next;
            const term = condition.slice(token.index, last.index + last.segment.length);
            return term.length >= 4 && excerpts.some(excerpt => excerpt.includes(term))
                && !groups.some(other => other.id !== group.id && other.quote.includes(term));
        });
    });
}

function partyMentions(clause, roster) {
    return [...new Set(roster.filter(person => person.name && clause.includes(person.name)).map(person => person.avatar))];
}

function rowEvidence(row, message, people, existing, sameSourceRows, deliveryEvidence) {
    const player = message.is_user ? message : people.messages.findLast(m => m.is_user && !m.hidden && m.pos <= message.pos);
    const roster = player?.name ? [...people.roster, { name: player.name, avatar: 'user' }] : people.roster;
    const actor = resolveIdentity(roster, { avatar: message.is_user ? 'user' : message.speaker }).person?.avatar;
    if (!actor || actor !== row.holder) return null;
    const partyOf = name => resolveIdentity(roster, { name }).person?.avatar ?? null;
    const raw = row.raw_text ?? row.text;
    const names = new Set(roster.map(person => person.name));
    const currentPromise = row.type === '说' && row.promise?.kind !== '畅想' && row.promise?.when;
    const withNames = [...new Set((row.promise?.with ?? []).map(partyOf).filter(party => party && party !== actor))];
    const sourcePeers = sameSourceRows.filter(peer => admissible(peer) && peer.job_id === row.job_id && peer.holder === actor
        && peer.quotes.some(quote => message.text.includes(quote)));
    const sameScopeMoney = sourcePeers.filter(peer => peer.type === '钱' && peer.money?.stage === '说定'
        && partyOf(peer.money.from) === withNames[0] && partyOf(peer.money.to) === actor && Number.isFinite(peer.money.amount));
    const moneyEvidenceFor = object => sameScopeMoney.flatMap(peer => objectSpan(peer.raw_text ?? peer.text, object)
        ? peer.quotes.filter(quote => message.text.includes(quote) && objectMention(quote, object) && amountsIn(quote).has(peer.money.amount))
        : []);
    const references = new Set(referencesOf(row));
    const quoted = row.quotes.filter(quote => message.text.includes(quote));
    const grouped = new Set(existing.map(group => group.object));
    const named = [...new Set([...grouped, ...row.keys])].filter(key => validObject(key)
        && !names.has(key) && !amountLiteral.test(key) && key !== row.promise?.when
        && (!shortObject(key) || grouped.has(key) || namesThing(key, roster, quoted)));
    const vocab = named.filter(key => !!objectSpan(raw, key));
    const proofs = [];
    for (const quote of quoted) for (const part of quote.split(sentences)) {
        if (!part || uncertain.test(part)) continue;
        let objects = vocab.filter(object => objectMention(part, object));
        // 两字检索词常是动作词或普通词。有报酬原引或「把它……」为据的两字名优先于没有依据的两字名；
        // 都没有依据时，同段另有不是送达地点的长名就不认两字名。长名一律保留，仍分不清就不建组。
        // 字边界只决定能否选中；同段另有哪些两字名按原文字面算，免得漏认一件反使另一件显得唯一。
        const shorts = named.filter(key => shortObject(key) && part.includes(key));
        // 同一分句还有别的两字名时，「把」分不出指哪一件。
        const based = objects.filter(object => shortObject(object) && (moneyEvidenceFor(object).length
            || clausesOf(part).some(clause => disposalOf(clause, object)
                && !shorts.some(other => other !== object && clause.includes(other)))));
        if (based.length) objects = objects.filter(object => !shortObject(object) || based.includes(object));
        else if (objects.some(object => !shortObject(object)
            && !clausesOf(part).some(clause => namesDestination(clause, object))))
            objects = objects.filter(object => !shortObject(object));
        const groupObjects = objects.filter(object => existing.some(group => group.object === object));
        if (groupObjects.length && !currentPromise) objects = groupObjects;
        if (objects.length > 1 && currentPromise) {
            const corroborated = objects.filter(object => moneyEvidenceFor(object).length);
            if (corroborated.length === 1) objects = corroborated;
            else {
                const obligations = objects.filter(object => clausesOf(part).some(clause => objectSpan(clause, object)
                    && (clause.includes(row.promise.when) || partyMentions(clause, roster).some(person => withNames.includes(person)))));
                if (obligations.length === 1) objects = obligations;
            }
        }
        if (objects.length !== 1) continue;
        const [object] = objects;
        if (shortObject(object) && !based.includes(object)
            && shorts.some(other => other !== object && !objectMention(part, other))) continue;
        const anchored = clausesOf(part).filter(clause => objectMention(clause, object));
        if (anchored.length !== 1) continue;
        const [clause] = anchored, span = objectSpan(clause, object);
        const participants = partyMentions(clause.replace(object, ''), roster);
        const local = [...names].reduce((text, name) => text.replaceAll(name, ''), clause.replace(object, ''));
        const pairedNewPromise = row.money && sourcePeers.some(peer => peer.promise && partyOf(row.money.to) === actor
            && peer.promise.with.some(name => partyOf(name) === partyOf(row.money.from))
            && peer.quotes.some(evidence => message.text.includes(evidence) && objectMention(evidence, object) && fresh.test(evidence)));
        const proof = { object, quote, actor, fresh: fresh.test(part) || !!pairedNewPromise };
        const around = partyMentions(part.replace(object, ''), roster);
        const groups = existing.filter(group => group.object === object);
        if (negative.test(local) && !missingEvidence.test(span.after) || hypothetical.test(local)) continue;
        if (row.money && Number.isFinite(row.money.amount) && amountsIn(part).has(row.money.amount)) {
            const payer = partyOf(row.money.from), payee = partyOf(row.money.to);
            if (payer && payee && payer !== payee && [payer, payee].includes(actor))
                proofs.push({ ...proof, kind: 'money', parties: [payee, payer] });
            continue;
        }
        const actorInPromise = () => {
            if (singularVoice(local) || participants.includes(actor)) return true;
            const statement = part.replace(object, '');
            return !collectiveVoice.test(statement) && (singularVoice(statement) || around.includes(actor)
                || moneyEvidenceFor(object).some(evidence => singularVoice(evidence.replace(object, ''))));
        };
        if (currentPromise && part.includes(row.promise.when) && withNames.length === 1 && around.includes(withNames[0])
            && row.promise.doers.length === 1 && partyOf(row.promise.doers[0]) === actor && actorInPromise()
            && around.every(person => person === actor || person === withNames[0])) {
            const towardCustomer = partyMentions(span.after, roster).includes(withNames[0]);
            const location = !towardCustomer && endLocation(clause, object);
            const namedDestination = location && !names.has(location)
                && clausesOf(raw).some(summary => namesDestination(summary, location, object)) ? location : null;
            const destination = namedDestination || !participants.includes(withNames[0]) ? normalizedRoute(span.after) : '';
            proofs.push({ ...proof, kind: 'promise', parties: [actor, withNames[0]], destination, namedDestination,
                continues: resuming.test(part) });
            continue;
        }
        // 第一人称归本楼演员；有明确第三方的代述不能作本人的动作依据。
        const firstPerson = singularVoice(local);
        const attributed = !!message.name && clause.replace(object, '').includes(message.name) && participants.includes(actor);
        const subject = row.about ? partyOf(row.about) : null;
        if (indefiniteActor.test(local) || subject && subject !== actor) continue;
        const requirement = missingEvidence.exec(span.after)?.[1];
        if (requirement && (firstPerson || groups.some(group => group.parties.includes(actor))))
            proofs.push({ ...proof, kind: 'condition', parties: null, requirement });
        else if (row.type === '做' || row.type === '了结' || row.type === '说') {
            const actionDestination = groups.length > 1 && endLocation(clause, object);
            for (const group of groups) {
                const [provider, customer] = group.parties;
                const others = participants.filter(person => person !== actor);
                const linked = group.members.filter(member => references.has(member.recordId)).map(member => member.recordId);
                if (actor === customer && (firstPerson || attributed) && others.every(person => person === provider))
                    proofs.push({ ...proof, kind: 'review', parties: null });
                if (actor !== provider || row.type === '说' || others.some(person => person !== customer)) continue;
                if (span.after.startsWith('的')) {
                    const needs = group.members.filter(member => member.requirement && span.after === '的' + member.requirement);
                    if (needs.length && firstPerson && around.includes(customer) && around.every(person => person === actor || person === customer))
                        proofs.push({ ...proof, kind: 'supplement', parties: group.parties,
                            requiresCondition: needs.map(member => member.recordId) });
                    continue;
                }
                const venue = sameRoute(group, clause, object, raw);
                const recipient = roster.find(person => person.avatar === customer);
                const adjacent = clausesOf(part).filter(excerpt => excerpt !== clause);
                const mode = !group.destination && others.includes(customer)
                    && recipientMode(group, clause, recipient.name, raw, sharedCondition(group, existing, adjacent));
                const confirmed = group.destination ? venue : !!mode;
                const otherDestination = actionDestination && group.namedDestination && !namesDestination(clause, group.namedDestination, object);
                let direct, kind = 'delivery', dependsOn = [];
                if (row.type === '做' && deliveryEvidence !== undefined) {
                    direct = row.tense !== '将来' && confirmed
                        && suppliedDeliveryActor(deliveryEvidence, clause, quote, message, raw, object, actor, partyOf);
                    if (direct) {
                        const destination = deliveryEvidence.去向;
                        direct = group.namedDestination ? sameText(destination, group.namedDestination)
                            : group.destination ? namesDestination(clause, destination, object) : partyOf(destination) === customer;
                    }
                } else {
                    const locationActor = row.type === '做' && group.namedDestination;
                    const sourceActor = locationActor ? statedDestinationActor(clause, quote, message, row, raw, object, group.namedDestination)
                        : firstPerson || attributed || (mode === 'located'
                            && adjacent.some(excerpt => singularVoice(excerpt) && !indefiniteActor.test(excerpt) && !negative.test(excerpt)
                                && !hypothetical.test(excerpt) && partyMentions(excerpt, roster).every(person => person === actor)));
                    direct = confirmed && sourceActor;
                    if (!direct && !otherDestination) {
                        if (row.type === '了结') dependsOn = linked;
                        else {
                            const explained = (row.record_links ?? []).filter(link => link.kind === '交代' && linked.includes(link.to))
                                .map(link => link.to);
                            const subjectText = disposalOf(clause, object)?.actor;
                            const directSubject = subjectText === '我' || !!message.name && partyOf(subjectText) === actor;
                            // 明确交代原约的本人进展无需有交付去向，仍按原号承接。
                            if (row.tense !== '将来' && locationActor && directSubject && !others.length
                                && explained.includes(group.originId) && !endLocation(clause, object) && quoteRange(message.text, quote)) {
                                kind = 'progress';
                                dependsOn = [group.originId];
                            } else if (sourceActor && (locationActor || directSubject) || subjectText === '已') {
                                dependsOn = explained;
                            }
                        }
                    }
                }
                if (direct || dependsOn.length)
                    proofs.push({ ...proof, kind, parties: group.parties,
                        target: { id: group.id, requires: dependsOn } });
            }
        }
    }
    const distinct = new Set(proofs.map(proof => JSON.stringify([proof.object, proof.kind, proof.parties])));
    if (distinct.size !== 1) return null;
    if (!proofs[0].target) return proofs[0];
    const direct = proofs.filter(item => !item.target.requires.length);
    const actionTargets = new Map();
    for (const { target, ...proof } of direct.length ? direct : proofs) {
        if (!actionTargets.has(target.id)) actionTargets.set(target.id, { quote: proof.quote, requires: target.requires });
    }
    const [{ target, ...proof }] = direct.length ? direct : proofs;
    return { ...proof, actionTargets };
}

// 记账型态仍负责区分已说和已做。这里核对它说的是哪个对象、谁的关系，以及限制是否明确指向该对象。
const travelTypes = new Set(['说', '做', '改变']);
const companionArgument = /(?:跟着?|随|与|和|同)$/u;
const jointAdverb = /^一[起同道块]/u;
const modal = /(?:必?须|不得|不能|不可|不许|只[能可许]|仅[能可]|才[能可])/u;
export const travelEncounterAction = /[遇碰][上见到]/u;
const encounterArgument = new RegExp(travelEncounterAction.source + '(?:了)?(?:整.)?$', 'u');
const directMiss = /错过(?:了)?(?:整.)?$/u;
const stopsFollowing = /(?:不再|已不|没能|未能)$/u;

function namedSpan(clause, name) {
    const span = objectSpan(clause, name);
    if (!span || /^[的之第\p{N}零〇一二两三四五六七八九十百千-]/u.test(span.after) && !jointAdverb.test(span.after)) return null;
    const boundaries = new Set([...words.segment(clause)].map(word => word.index));
    return boundaries.has(span.start) && (span.end === clause.length || boundaries.has(span.end)) ? span : null;
}

export function namedTravelSubjectIn(text, subject) {
    return typeof subject === 'string' && !!subject && clausesOf(String(text ?? '')).some(clause => namedSpan(clause, subject));
}

function travelRole(clause, subject, actorName, corroboration = false) {
    const span = namedSpan(clause, subject);
    if (!span) return null;
    const prefix = clause.slice(0, span.start);
    const marker = companionArgument.exec(prefix);
    const head = prefix.slice(0, marker?.index ?? prefix.length);
    const actorClause = clause.slice(0, span.start) + ' ' + span.after;
    const firstPerson = /^我(?!们|方)/u.test(head) || singularVoice(actorClause);
    if ((!corroboration && !firstPerson && !namedSpan(actorClause, actorName)) || collectiveVoice.test(head)
        || indefiniteActor.test(head) || uncertain.test(actorClause) || hypothetical.test(actorClause)
        || /[“”"「」『』]/u.test(actorClause)) return null;
    const following = marker && !qualifiedAt(clause, marker.index, [actorName]);
    const joined = following && (marker[0] === '随' || marker[0] === '跟着' || jointAdverb.test(span.after));
    return { span, marker: marker?.[0], head, joined };
}

function contactAction(clause, role, shape, actorName) {
    if (role.marker || role.span.after && role.span.after !== '了' || isRemote(clause)) return false;
    const verb = shape.exec(role.head);
    return !!verb && !qualifiedAt(clause, verb.index, [actorName]);
}

function relationPlace(clause, previous, subject, role, boardPlace, confirmed) {
    const stated = endLocation(clause, subject);
    const place = boardPlace ?? stated;
    if (!place || stated && stated !== place) return null;
    if (namedSpan(clause, place) && confirmed(clause, place)) return place;
    // 只承接紧邻的地点。先写同行再写独自到了别处，后一段地点不反证前一段在那儿。
    const localScope = [...words.segment(role.head)].some(({ segment }) => locative.test(normalizedRoute(segment)));
    return previous && !localScope && namesDestination(previous, place) && confirmed(previous, place) ? place : null;
}

function restrictionOn(clause, subject) {
    const restriction = modal.exec(clause);
    if (!restriction || uncertain.test(clause) || hypothetical.test(clause)) return null;
    const name = clause.slice(0, restriction.index).trim();
    const demonstrative = /^[这该本此]/u.test(name) && name.length >= 3
        && (subject.endsWith(name.slice(1)) || subject.endsWith(name.slice(2)));
    return (name === subject || demonstrative) ? clause.slice(restriction.index) : null;
}

function travelEvidence(row, message, people, existing) {
    if (!travelTypes.has(row.type) || row.promise || row.tense === '当时') return null;
    const actor = row.holder;
    const player = message.is_user ? message : people.messages.findLast(m => m.is_user && !m.hidden && m.pos <= message.pos);
    const roster = player?.name ? [...people.roster, { name: player.name, avatar: 'user' }] : people.roster;
    const identity = resolveIdentity(roster, { avatar: actor }).person;
    if (!identity || row.about && resolveIdentity(roster, { name: row.about }).person?.avatar !== actor) return null;
    const actorName = identity.name;
    const summary = row.raw_text ?? row.text;
    const quotes = row.quotes.filter(quote => message.text.includes(quote));
    if (!quotes.length) return null;
    const cited = (clause, key) => quotes.find(quote =>
        quote.includes(clause) || clause.includes(quote) && quote.includes(key) && quote.length > key.length);
    const eligible = existing.filter(group => !group.superseded && group.parties.includes(actor));
    const partiesIn = text => partyMentions(text, roster).every(party => party === actor);
    const findings = new Map();
    const evidence = (group, subject, kind, clause, dependencies, details = {}) => {
        const quote = cited(clause, subject) ?? cited(clause, clause);
        if (!quote) return;
        const key = JSON.stringify([group.id, subject, kind, details]);
        if (!findings.has(key)) findings.set(key, { object: group.object, quote, kind: 'travel', actor, parties: group.parties,
            travel: { subject, kind, actor, parties: group.parties, requires: dependencies, ...details } });
    };
    for (const sentence of message.text.split(sentences)) {
        if (uncertain.test(sentence) || hypothetical.test(sentence)) continue;
        const clauses = clausesOf(sentence).map(clause => clause.replace(/^[（(*]+|[）)*]+$/gu, ''));
        const objects = existing.filter(group => clauses.some(clause => objectMention(clause, group.object)));
        if (row.type === '说') {
            if (objects.length !== 1 || objects[0].parties[0] !== actor || !eligible.includes(objects[0])) continue;
            const [group] = objects;
            if (!clausesOf(summary).some(clause => objectSpan(clause, group.object))) continue;
            const subjects = [...new Set(row.keys)].filter(key => key !== group.object && resolveIdentity(roster, { name: key }).status === 'unmatched'
                && [...key].length >= 3 && validObject(key) && !amountLiteral.test(key) && clausesOf(summary).some(clause => namedSpan(clause, key)));
            for (const subject of subjects) {
                const stated = clausesOf(summary).some(clause => travelRole(clause, subject, actorName, true)?.joined);
                if (!stated) continue;
                const relation = clauses.find(clause => objectMention(clause, group.object) && cited(clause, subject)
                    && partiesIn(clause) && travelRole(clause, subject, actorName)?.joined);
                if (!relation) continue;
                const limits = clauses.filter(clause => cited(clause, clause) && restrictionOn(clause, subject));
                if (limits.length === 1)
                    evidence(group, subject, 'notice', limits[0], [group.originId], { restriction: restrictionOn(limits[0], subject) });
            }
            continue;
        }
        if (row.tense === '将来' || objects.length > 1) continue;
        const notices = eligible.flatMap(group => group.members
            .filter(member => member.travel?.kind === 'notice')
            .map(member => ({ group, notice: member.travel, recordId: member.recordId })));
        for (const { group, notice, recordId } of notices) {
            const { subject, restriction } = notice;
            if (objects.length && objects[0] !== group || !clausesOf(summary).some(clause => namedSpan(clause, subject))
                || notices.some(other => other.group !== group && other.notice.subject === subject)) continue;
            if (row.keys.some(key => key !== subject && key.includes(subject) && clauses.some(clause => namedSpan(clause, key)))) continue;
            const relevant = clauses.filter(clause => namedSpan(clause, subject) && cited(clause, subject) && partiesIn(clause));
            if (relevant.length !== 1) continue;
            const [clause] = relevant;
            const previous = clauses[clauses.indexOf(clause) - 1];
            const priorActor = !!previous && partiesIn(previous) && (singularVoice(previous) || /^我(?!们|方)/u.test(previous)
                || !!namedSpan(previous, actorName));
            const role = travelRole(clause, subject, actorName, priorActor);
            if (!role) continue;
            const { marker, head, span, joined } = role;
            const summaryClauses = clausesOf(summary);
            const summaryRoles = summaryClauses.flatMap(part => {
                const parsed = travelRole(part, subject, actorName, true);
                return parsed ? [{ clause: part, role: parsed }] : [];
            });
            const place = relationPlace(clause, previous, subject, role, people.placeAt?.(message.pos),
                (part, name) => partiesIn(part) && cited(part, name) && summaryClauses.some(line => namedSpan(line, name)));
            const missed = contactAction(clause, role, directMiss, actorName);
            const broke = marker && stopsFollowing.test(head);
            if (row.type === '做' && (missed || broke)) {
                evidence(group, subject, 'separated', clause, [recordId], place ? { place } : {});
                continue;
            }
            if (row.type === '做' && place && contactAction(clause, role, encounterArgument, actorName)
                && summaryRoles.some(entry => contactAction(entry.clause, entry.role, encounterArgument, actorName))) {
                evidence(group, subject, 'met', clause, [recordId], { place });
                continue;
            }
            if (row.type === '做' && joined && place && !negative.test(span.after) && summaryRoles.some(entry => entry.role.joined)) {
                evidence(group, subject, 'together', clause, [recordId], { place });
                continue;
            }
            const prohibited = /^(?:不能|不可|不得|不许)(.+)$/u.exec(restriction)?.[1];
            if (row.type === '改变' && actor === notice.actor && prohibited
                && /(?:已|现在|如今)(?:可|能)/u.test(span.after) && span.after.endsWith(prohibited))
                evidence(group, subject, 'released', clause, [recordId], { restriction });
        }
    }
    return findings.size === 1 ? findings.values().next().value : null;
}

export function eventGroupMember(item, row, sourceText, groups, sameSourceRows) {
    const { object, quote, requirement, travel } = item;
    const sharedWithPrivate = excerpt => sameSourceRows.some(peer => peer.id !== row.id && peer.type === '心里'
        && admissible(peer) && peer.quotes.some(part => excerpt.includes(part) || part.includes(excerpt)));
    const actionQuotes = row.type === '做' && item.kind === 'delivery' && sourceText != null
        ? originalActionQuotes(row, sourceText, quote, excerpt => !sharedWithPrivate(excerpt) && !groups.some(group => group.id !== item.id
            && group.pos <= row.pos && (group.object !== object || excerpt !== quote) && objectSpan(excerpt, group.object))) : [];
    return { recordId: row.id, pos: row.pos, object, quote, requirement,
        ...(item.kind === 'supplement' && item.requiresCondition?.length ? { requiresCondition: item.requiresCondition } : {}),
        ...(actionQuotes.length ? { actionQuotes } : {}),
        ...(item.kind === 'money' && row.money?.stage === '说定' ? { moneyQuote: quote } : {}),
        ...(travel ? { travel: { ...travel, recordId: row.id, pos: row.pos } } : {}) };
}

export function readEventGroupEvidence(rows, stored, { messages, limits, textOf }) {
    const rowsById = new Map(rows.map(row => [row.id, row]));
    const rowsByPos = Map.groupBy(rows, row => row.pos);
    const byPos = new Map(messages.map(message => [message.pos, message]));
    const sids = Map.groupBy(messages, message => message.sid);
    const evidence = rows.flatMap(row => {
        if (!admissible(row)) return [];
        const saved = stored.get(row.id), message = byPos.get(row.pos);
        if (!saved || saved.signature !== factSignature(row) || !exactSource(saved.source, message)
            || saved.source.sid && sids.get(message.sid)?.length !== 1 || message.speaker !== row.holder
            || row.pos >= (limits.get(saved.chatKey) ?? -1)) return [];
        return [{ ...saved, pos: row.pos, recordId: row.id, superseded: !!row.superseded_by, supersededBy: row.superseded_by?.id, references: referencesOf(row) }];
    });
    const groups = new Map(evidence.filter(e => e.id && e.originId === e.recordId)
        .map(e => [e.id, { ...e, members: [] }]));
    const byId = new Map(evidence.map(item => [item.recordId, item]));
    const effective = new Map();
    const groupOf = item => {
        if (effective.has(item.recordId)) return effective.get(item.recordId);
        let group = groups.get(item.id);
        const original = item.obligationOrigin;
        // 原创建凭据已撤回时，只重核可独立指明物件、双方和交付动作的成员。
        // 这次读现行约定的原字与版本，旧相似度链接及旧组号都不能据以认定。
        if (!group && original && item.kind === 'delivery' && !item.requires?.length) {
            const candidates = [...groups.values()].filter(candidate => !candidate.superseded
                && candidate.obligation === original.obligation && candidate.pos <= item.pos
                && candidate.pos < (limits.get(original.chatKey) ?? -1) && sameObligationFloor(original, candidate));
            if (candidates.length === 1) group = candidates[0];
        }
        effective.set(item.recordId, group);
        return group;
    };
    const checks = new Map();
    const isMember = item => {
        if (checks.has(item.recordId)) return checks.get(item.recordId);
        checks.set(item.recordId, false); // 损坏或循环引用不能证明归属。
        const group = groupOf(item);
        const supported = !!group && item.pos >= group.pos && item.object === group.object
            && (item.parties ? item.parties.every((party, index) => party === group.parties[index]) : (item.kind === 'condition' ? group.parties.includes(item.actor) : group.parties[1] === item.actor))
            && (!item.travel || !group.superseded && item.travel.requires.every(id => {
                const ref = byId.get(id);
                return !!ref && ref.pos <= item.pos && isMember(ref) && groupOf(ref)?.id === group.id;
            }))
            && (!item.requires?.length || item.requires.some(id => {
                const ref = byId.get(id);
                return !!ref && ref.pos <= item.pos && item.references.includes(id) && isMember(ref) && groupOf(ref)?.id === group.id;
            }))
            && (!item.requiresCondition?.length || item.requiresCondition.some(id => {
                const ref = byId.get(id);
                return !!ref && ref.pos <= item.pos && !!ref.requirement && isMember(ref) && groupOf(ref)?.id === group.id;
            }));
        checks.set(item.recordId, supported);
        return supported;
    };
    const claims = [], membership = new Map();
    for (const item of evidence) {
        const member = isMember(item);
        if (member) membership.set(item.recordId, groupOf(item).id);
        const replacement = item.supersededBy && byId.get(item.supersededBy);
        const historicalNotice = item.travel?.kind === 'notice' && replacement?.travel?.kind === 'released'
            && replacement.travel.requires.includes(item.recordId) && isMember(replacement);
        if (member && (!item.superseded || historicalNotice)) {
            const row = rowsById.get(item.recordId);
            const sourceText = row.type === '做' && item.kind === 'delivery' ? textOf(byPos.get(row.pos)) : null;
            groupOf(item).members.push(eventGroupMember(item, row, sourceText, [...groups.values()], rowsByPos.get(row.pos)));
        }
        if (item.claim) claims.push({ recordId: item.recordId, ...item.claim });
        else if (item.id && !member) claims.push({ recordId: item.recordId, object: item.object, reason: '创建或承接依据在本窗口失效' });
    }
    for (const item of evidence) {
        if (!item.retelling || item.superseded) continue;
        const { groupId, actionId, conditionId, conditionRequired, actionQuotes, quotes, quoteSources } = item.retelling;
        const group = groups.get(groupId);
        const original = group?.members.find(member => member.recordId === actionId && member.pos < item.pos);
        if (!original?.actionQuotes || !actionQuotes.every(quote => original.actionQuotes.includes(quote))) continue;
        const liveBefore = id => id != null && group.members.some(member => member.recordId === id && member.pos < item.pos);
        const liveCondition = liveBefore(conditionId) ? conditionId : null;
        if (conditionRequired && liveCondition == null) continue;
        const survivingQuotes = quotes.filter((_, index) => {
            const sources = quoteSources?.[index];
            return Array.isArray(sources) && (!sources.length || sources.some(liveBefore));
        });
        if (!survivingQuotes.length) continue;
        // 这两个原号只供使用方分别按原动作和原条件的知情范围核对。
        (group.retellings ??= []).push({ recordId: item.recordId, quotes: survivingQuotes, actionId, conditionId: liveCondition });
    }
    const events = { groups, claims, evidence: byId, saved: stored, membership };
    const { arrangements, members, withdrawals } = byId.size && evidence.some(item => item.arrangement)
        ? arrangementEvidence(rows, events, { messages, limits, exactSource })
        : { arrangements: [], members: new Map(), withdrawals: [] };
    return { ...events, arrangements, arrangementMembers: members, arrangementWithdrawals: withdrawals };
}

export function captureEventArrangement(input) {
    const exactQuote = (row, message) => message?.speaker === row.holder && !message.hidden
        ? row.quotes.filter(quote => {
            const at = message.text.indexOf(quote);
            return at >= 0 && message.text.indexOf(quote, at + quote.length) < 0;
        })
        : [];
    const approvedClause = text => !uncertain.test(text) && !negative.test(text) && !hypothetical.test(text);
    const negativeClause = text => negative.test(text) && !uncertain.test(text) && !hypothetical.test(text);
    return captureArrangement({ ...input, exactQuote, approvedClause, negativeClause, snapshot, exactSource });
}

function quoteRange(text, quote) {
    const start = text.indexOf(quote);
    return start >= 0 && text.lastIndexOf(quote) === start ? { start, end: start + quote.length } : null;
}

function countedUndertaking({ quote, object }, when) {
    // 计件分句紧邻这份确切承诺。序数直接取原字，避免分词或叙述顺序改变编号。
    if (!when) return null;
    const counters = quote.split(sentences).flatMap(part => {
        const clauses = clausesOf(part);
        const action = clauses.findIndex(clause => objectSpan(clause, object) && clause.includes(when));
        if (action < 1) return [];
        const frame = clauses[action - 1];
        if (negative.test(frame) || hypothetical.test(frame) || uncertain.test(frame)) return [];
        const count = /(?<ordinal>第)?\s*(?<number>[0-9０-９零〇一二两三四五六七八九十百千万]+)\s*[笔单份]$/u.exec(frame);
        if (!count) return [];
        const head = frame.slice(0, count.index).trimEnd();
        const terms = [...words.segment(head)].filter(token => token.isWordLike).map(token => token.segment);
        if (terms[0] !== '我' || !terms.at(-1)?.endsWith('接') || terms.length > 3) return [];
        const value = cnCount(count.groups.number);
        return Number.isSafeInteger(value) && value > 0 && (count.groups.ordinal || value === 1)
            ? [{ ordinal: count.groups.ordinal ? value : null }] : [];
    });
    return counters.length === 1 ? counters[0] : null;
}

function sameFloorPromiseRelation(proof, group, promise, peers, text) {
    if (proof.continues || group.continues) return null;
    const current = quoteRange(text, proof.quote), origin = quoteRange(text, group.quote);
    if (!current || !origin || current.start < origin.end && origin.start < current.end) return null;
    const original = peers.find(peer => peer.id === group.originId && admissible(peer));
    const differentTerms = !!original?.promise?.when && !sameText(promise.when, original.promise.when)
        && !!proof.namedDestination && !!group.namedDestination && !sameText(proof.namedDestination, group.namedDestination);
    const currentCounter = countedUndertaking(proof, promise.when);
    const originCounter = countedUndertaking(group, original?.promise?.when);
    if (currentCounter?.ordinal && originCounter?.ordinal)
        return differentTerms && currentCounter.ordinal !== originCounter.ordinal ? 'independent' : 'unresolved';
    const another = current.start > origin.start ? proof.fresh || currentCounter : group.fresh || originCounter;
    if (another && differentTerms) return 'independent';
    return another || differentTerms ? 'unresolved' : null;
}

export function captureEventGroupEvidence(row, { message, chatKey, people, existing, sameSourceRows, declaration, deliveryEvidence }) {
    if (!admissible(row) || (!relevantType.has(row.type) && !travelTypes.has(row.type)) || !message?.sent_at
        || !Number.isInteger(message.sw) || message.hidden || message.speaker !== row.holder) return null;
    const travel = travelEvidence(row, message, people, existing);
    const candidate = travel ?? (relevantType.has(row.type) ? rowEvidence(row, message, people, existing, sameSourceRows, deliveryEvidence) : null);
    const { actionTargets, ...basis } = candidate ?? {};
    const proof = candidate && basis;
    // 复述里只有物件名收紧两字边界；同一查找函数还用来认人名，人名照旧。
    const groupMention = (text, term) => (existing.some(group => group.object === term) ? objectMention : objectSpan)(text, term);
    // 顾客的原有发言、有效条件和其他已有成员仍走原归属。
    const player = people.messages.findLast(m => m.is_user && !m.hidden && m.pos <= message.pos);
    const identities = player?.name ? [...people.roster, { name: player.name, avatar: 'user' }] : people.roster;
    const partyNames = parties => parties.flatMap(party => identities.filter(person => person.name && person.avatar === party
        && resolveIdentity(identities, { name: person.name }).person?.avatar === party).map(person => person.name));
    const outsideParties = parties => identities.filter(person => person.name && person.avatar !== row.holder
        && !parties.includes(person.avatar)).map(person => person.name);
    const retelling = !proof && (message.is_user || resolveIdentity(identities, { avatar: row.holder }).person)
        ? captureRetelling(row, message, existing, { objectSpan: groupMention, partyNames, outsideParties, references: referencesOf(row),
            outOfScope: quote => hypothetical.test(quote) || fresh.test(quote) || /[？?]$/u.test(quote) })
        : null;
    if (retelling) return { retelling, source: snapshot(message), chatKey, signature: factSignature(row), claim: null };
    const relevant = row.promise && row.promise.kind !== '畅想' || row.type === '钱'
        || existing.some(group => row.quotes.some(quote => quote.includes(group.object)
            || group.members.some(member => member.travel?.kind === 'notice' && quote.includes(member.travel.subject))));
    if (!proof && !declaration && !relevant) return null;
    const all = proof ? existing.filter(g => g.object === proof.object) : [];
    const matched = all.filter(g => proof.parties ? proof.parties.every((party, index) => party === g.parties[index])
        : (proof.kind === 'condition' ? g.parties.includes(proof.actor) : g.parties[1] === proof.actor));
    const opens = proof?.kind === 'promise';
    const sameOrigin = matched.filter(g => exactSource(g.source, message));
    const references = new Set(referencesOf(row));
    const referenced = existing.filter(group => group.members.some(member => references.has(member.recordId)));
    const conflicts = new Map();
    if (opens) for (const group of sameOrigin) {
        const relation = sameFloorPromiseRelation(proof, group, row.promise, sameSourceRows, message.text);
        if (relation) conflicts.set(group.id, relation);
    }
    const sameFloorIndependent = conflicts.size > 0 && conflicts.size === all.length
        && [...conflicts.values()].every(relation => relation === 'independent') && !referenced.length;

    // 多组共用物件时，引用、经核交付去向和同一原句都不能压过相反证据。
    let candidates = matched.filter(group => !conflicts.has(group.id) && (!actionTargets || actionTargets.has(group.id)));
    if (candidates.length > 1 && sameOrigin.length) {
        const quote = quoteRange(message.text, proof.quote);
        const scope = sameOrigin.filter(group => {
            if (!candidates.includes(group) || !quote) return false;
            const origin = quoteRange(message.text, group.quote);
            return origin && (origin.start <= quote.start && quote.end <= origin.end
                || quote.start <= origin.start && origin.end <= quote.end);
        });
        if (scope.length) candidates = scope;
    }
    const compatible = referenced.every(group => candidates.includes(group));
    if (candidates.length > 1 && referenced.length) candidates = candidates.filter(group => referenced.includes(group));
    const [only] = candidates;
    const links = only?.members.map(member => member.recordId).filter(id => references.has(id)) ?? [];
    const needsLink = opens && !proof.continues;
    const sameOriginMember = candidates.length === 1 && sameOrigin.includes(only);
    const canContinue = candidates.length === 1 && !proof.fresh && (!needsLink || links.length);
    const previous = compatible && (sameOriginMember || canContinue) ? only : null;
    const action = actionTargets?.get(previous?.id);
    const requires = previous && !sameOriginMember && needsLink ? links : action?.requires ?? proof?.requires;
    const canCreate = opens && compatible && !previous && (!all.length || sameFloorIndependent);
    const group = previous ?? (canCreate ? { id: randomUUID(), originId: row.id } : null);
    const inconsistent = declaration && (!group || declaration.id && declaration.id !== group.id
        || declaration.object && declaration.object !== proof?.object);
    const claim = !group || inconsistent
        ? { declaration, ...(proof ? { object: proof.object } : {}), reason: !proof ? '缺唯一原文对象、行动或当事人依据'
            : !group ? '缺唯一有效事件归属或独立创建依据' : '声明与已核归属不一致' }
        : null;
    const obligation = canCreate && proof.kind === 'promise' ? obligationOf(proof, row.promise) : undefined;
    const obligationOrigin = proof?.kind === 'delivery' && !requires?.length && previous?.obligation
        ? { obligation: previous.obligation, source: previous.source, chatKey: previous.chatKey } : undefined;
    return { ...(group ? { ...proof, ...(action ? { quote: action.quote } : {}),
            id: group.id, originId: group.originId, requires, obligation, obligationOrigin } : {}),
        source: snapshot(message), chatKey, signature: factSignature(row), claim };
}
