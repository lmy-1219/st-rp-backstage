import { isCard } from '../extension/sync.mjs';
import { resolveIdentity, sameIdentity } from './cast.mjs';
import { fresh, hypothetical, negative, uncertain } from './arrangement-source.mjs';

export const RECEIPT_CORRECTION = Symbol('projected receipt source correction');
export const ARRANGEMENT_RECEIPT = Symbol('current authorized receipt');

const sentencePattern = /[^。！？!?；;\n]+[。！？!?；;]?/gu;
const splitClauses = text => text.split(/[，,：:。；;！!？?\n]+/u).map(part => part.trim()).filter(Boolean);
const notAsserted = /无权|缺少|缺了|取消|撤回|冒充|假扮|转述|声称|考虑|商量|或者|要不要|[吗么吧]$/u;
const doubtful = text => negative.test(text) || uncertain.test(text) || hypothetical.test(text) || notAsserted.test(text);
const receiverName = /^[\p{L}\p{N}·・ -]{1,30}$/u;
const receiptVerb = '(?:签收|接收|接件|收件|收取|验收)';
const ownTerm = new RegExp('^(?:由)?(?:我(?:必须|得|须)?(?:亲自|本人)|本人(?:亲自)?|我(?:必须|得|须))(' + receiptVerb + ')$', 'u');
const newTerm = new RegExp('^(?:改|换)?由(.+?)(?:代(?:为|替)?|替我)(' + receiptVerb + ')$', 'u');
const directTerm = new RegExp('^(.+?)替我(' + receiptVerb + ')$', 'u');

export function citedSentences(row, message, quotes = row.quotes) {
    if (message?.hidden || typeof message?.text !== 'string' || !quotes?.length) return [];
    const spans = quotes.flatMap(quote => {
        const start = message.text.indexOf(quote);
        return start >= 0 && start === message.text.lastIndexOf(quote) ? [[start, start + quote.length]] : [];
    });
    return [...message.text.matchAll(sentencePattern)].filter(({ 0: text, index }) =>
        spans.some(([start, end]) => {
            const from = Math.max(start, index), through = Math.min(end, index + text.length);
            if (from >= through) return false;
            return start >= index && end <= index + text.length
                || from === index && through === index + text.length
                || message.text.slice(from, through).trim().length >= 8;
        })).map(match => match[0].trim());
}

export function receiptIdentity(name, roster, messages) {
    if (!name || !receiverName.test(name) || /[他她它某别谁这那]人|(?:其他|另一|以及|或者)/u.test(name)) return null;
    const people = [...roster, ...messages.filter(m => !m.hidden && isCard({ avatar: m.speaker })).map(m => ({ avatar: m.speaker, name: m.name }))];
    if (people.some(person => person.name && person.name !== name && name.includes(person.name))) return null;
    const match = resolveIdentity(people, { name });
    if (match.status === 'ambiguous' || match.person && !isCard(match.person)) return null;
    return match.person?.avatar ?? 'name:' + name;
}

function receiptTerm(text) {
    const replacement = newTerm.exec(text) ?? directTerm.exec(text);
    return replacement ? { name: replacement[1], operation: replacement[2] } : null;
}

export function receiptProposed(text) {
    return splitClauses(text).some(part => /(?:由|替).*代(?:为|替)?.*(?:收|接)|(?:改由|换由).*(?:签收|接收|收件)/u.test(part)
        || receiptTerm(part));
}

function receiptTerms(sentences, when, player, read) {
    if (!when || !player) return [];
    return sentences.map(quote => {
        if (doubtful(quote)) return null;
        const parts = splitClauses(quote);
        const intro = parts.length === 2 && parts[0].includes(player) && /^(?:我[向与和跟](?:.+?))(?:保证|承诺|约好(?:了)?|谈妥(?:了)?|说定(?:了)?)$/u.test(parts[0]);
        const term = (intro ? parts[1] : parts.length === 1 ? parts[0] : '');
        return term.startsWith(when) ? read(term.slice(when.length).trim()) : null;
    }).filter(Boolean);
}

function priorTerms(sentences, when, party, player) {
    return receiptTerms(sentences, when, player, term => {
        const delegated = receiptTerm(term);
        const own = ownTerm.exec(term);
        return delegated ?? (own ? { name: party, operation: own[1] } : null);
    });
}

export function receiptPromiseRecipient(row, source, player) {
    if (!source || row?.type !== '说' || source.speaker !== row.holder || source.hidden || !row.promise
        || row.promise.kind === '畅想' || row.tense === '将来' || row[RECEIPT_CORRECTION]) return null;
    const terms = citedSentences(row, source).flatMap(sentence => priorTerms([sentence], row.promise.when, row.holder_name, player)
        .map(term => ({ ...term, sentence: sentence.replace(/[。！？!?；;]$/u, '').trimEnd() })));
    return terms.length === 1 ? terms[0] : null;
}

// 阶段声明已经绑定实际原约。这里只核该分句确实只说这一笔的收件动作。
export function stageReceiptCondition(text, { name, operation }, object, objects) {
    const sentence = text.replace(/[，,。；;！？!?、]$/u, '').trim();
    const lead = /^(?:(?:依|按|照)(?:(?:本|原)约|(?:本次|现行|有效|当前)?约定|约))?/u.exec(sentence)[0];
    const body = sentence.slice(lead.length).trimStart();
    const subject = (lead ? body.replace(/^[，,]\s*/u, '') : body).replace(/^(?:由|让|请)\s*/u, '');
    if (!subject.startsWith(name) || /[，,。；;！？!?、：:\n]/u.test(subject)) return false;
    const rest = subject.slice(name.length).trimStart();
    const term = /^(?:本人\s*)?(?:亲自\s*|亲手\s*)?(签收|接收|接件|收件|收下|收妥|收取|接过|收)(.*)$/u.exec(rest);
    if (!term || term[1] === '签收' && operation !== '签收') return false;
    const mentioned = term[2].trim();
    if (!mentioned) return !!lead && term[1] !== '收';
    return mentioned === object || object.endsWith(mentioned)
        && !objects.some(other => other !== object && other.endsWith(mentioned));
}

export function receiptRevision({ previous, current, original, revised, object, party, player }) {
    const when = previous.promise.when;
    if (!when || !when.includes(object) || when !== current.promise.when || previous.promise.kind !== current.promise.kind) return null;
    const prior = priorTerms(original, when, party, player);
    const next = receiptTerms(revised, when, player, receiptTerm);
    if (prior.length !== 1 || next.length !== 1 || prior[0].operation !== next[0].operation
        || sameIdentity(prior[0], next[0]) || sameIdentity(next[0], { name: party }) || sameIdentity(next[0], { name: player })) return null;
    return { object, when, ...next[0] };
}

export function confirmsReceiptRevision(sentence, receipt, acceptance, claimedTerm = null) {
    if (doubtful(sentence)) return false;
    const accepted = splitClauses(sentence).map(acceptance).filter(part => part?.direct);
    if (accepted.length !== 1 || splitClauses(sentence).length !== 1) return false;
    const tail = accepted[0].tail.replace(/^了?[：:]?\s*(?:这(?:一次|次|回))?/u, '');
    if (!tail.startsWith(receipt.when)) return false;
    const term = tail.slice(receipt.when.length).trim(), parsed = receiptTerm(term);
    return !!parsed && sameIdentity(parsed, receipt) && parsed.operation === receipt.operation
        && (claimedTerm == null || term === claimedTerm);
}

const reversed = /(?:取消|撤[回销]|收回|吊销|失去|撤职|卸任|调离|不再|无权|没(?:有|带)|未(?:带|获)|缺(?:少|了)|找不到|遗失|丢失|落在|被(?:拿|收|带)走)/u;
const receiptSubject = /(?:代收|签收|接收|收下|收妥|交还|归还|交回|接过|收件)/u;
const undertaking = /(?:委托|约定|约好|原约|本(?:件|笔|单))/u;
const continuationSubject = /^(?:(?:但|不过|然而|可|其实|而)[，,\s]*)?(?:这|那|此|该|它)/u;
const contrast = /^(?:但|不过|然而|可|其实|而)/u;
const reported = /(?:假如|设想|假扮|冒充|转述)/u;
const denies = /(?:并非|并不|不是|不属|弄错|拿错)/u;
const newUndertaking = /另(?:外)?(?:一|个|件|份|单|笔)|(?:他|别)人(?:的|那)(?:委托|约定|单)/u;

// 正面的依据来自原引。反证查看同一稿的相邻语义范围，不能凭摘录把相反定语裁掉。
export function conflictingReceiptText(text, receipt, qualification = false) {
    return (text.match(sentencePattern) ?? []).some(sentence => {
        const anchored = sentence.includes(receipt.object) && receiptSubject.test(sentence);
        return splitClauses(sentence).some(clause => {
            const pointsBack = continuationSubject.test(clause);
            const hasReceipt = receiptSubject.test(clause);
            const hasUndertaking = undertaking.test(clause);
            const namesObject = clause.includes(receipt.object);
            const aboutProof = namesObject || hasReceipt || pointsBack && hasUndertaking
                || anchored && (pointsBack || contrast.test(clause) && hasUndertaking);
            const different = fresh.test(clause) || newUndertaking.test(clause);
            const conditional = hypothetical.test(clause) || reported.test(clause);
            if ((conditional || uncertain.test(clause)) && (qualification || aboutProof || pointsBack)) return true;
            if (different && (qualification && hasUndertaking || aboutProof)) return true;
            return aboutProof && (negative.test(clause) || denies.test(clause));
        });
    });
}

export function disqualifiesReceipt(text, receipt, qualification) {
    const { name, object } = receipt;
    return splitClauses(text).some(clause => {
        const relevant = clause.includes(name) || clause.includes(object)
            || qualification.resources.some(resource => clause.includes(resource));
        return relevant && (reversed.test(clause) || conflictingReceiptText(clause, receipt));
    });
}

const dutyActivity = /(?:管(?:理|收|员|护)|保管|经办|签领|签收|收(?:件|管|领)|验收|登记|交接)/u;
const authority = /^(?:(?:现在|仍|已(?:经)?|也|并|且))*(?:有权代(?:为)?(?:收|签收)(?:件)?|有(?:本(?:件|次|笔))?代收(?:件)?(?:的)?权限|获准代(?:为)?(?:收|签收)(?:件)?|获(?:得|授予)代收(?:件)?(?:许可|权限))$/u;
const acquaint = /^(?:(?:也|并|且))*(?:已(?:经)?)(?:核对|核验|查验|查过|确认)(.+)$/u;
const prepared = /^(?:这次|本次|这笔|本件|办(?:理)?)?(?:本次|本件|本笔)?(?:其|该)?(?:(?:交接|收件|签领|代收|签收|手续)(?:所需|需要)|所需的?)(?:的)?(?:物资|工具|凭具|用具|凭证|材料)?已(?:经)?(?:备齐|备妥|到位|配齐)(?:了)?$/u;
const possesses = /^(?:也|并|且|已(?:经)?)*(?:带有|带着|备有|备齐|备好|持有|携带|手头有)(.+)$/u;
const sameReference = /(?:这|本|该|此)(?:一?[笔单件]|次)(?:的)?(?:委托|约定)|(?:和|及|与)原约(?:定)?$/u;

// 这些分句必须连续归于同一人。同句可换语序；旁句只参与反证。
export function receiptQualification(sentence, receipt, otherNames, linked, unambiguous) {
    if (conflictingReceiptText(sentence, receipt, true)) return null;
    const entries = [];
    let subject = null, duty = false;
    for (const part of splitClauses(sentence)) {
        if (otherNames.some(name => part.startsWith(name))) subject = null;
        if (part.startsWith(receipt.name)) {
            subject = receipt.name;
            const predicate = part.slice(receipt.name.length).replace(/^(?:现在|是|正担任|担任|作为)+/u, '');
            if (dutyActivity.test(predicate) && /^(?:当班|值班|轮班|负责|经办|主管|保管|管理员|收件|登记|交接)/u.test(predicate)
                && !doubtful(predicate)) duty = true;
            entries.push(predicate);
        } else {
            const nameAt = part.indexOf(receipt.name), prefix = part.slice(0, nameAt);
            if (nameAt > 0 && /^(?:当|值|轮|现)(?:班|岗|任|职)/u.test(prefix) && dutyActivity.test(prefix)
                && !otherNames.some(name => prefix.includes(name)) && !doubtful(prefix)) {
                subject = receipt.name;
                duty = true;
                entries.push(part.slice(nameAt + receipt.name.length));
            } else if (subject) entries.push(part);
        }
    }
    duty ||= entries.some(part => /^(?:负责|经办|主管)/u.test(part) && dutyActivity.test(part));
    if (!duty || entries.some(part => doubtful(part) || reversed.test(part))) return null;
    const permissions = entries.filter(part => authority.test(part));
    const informed = entries.map(part => acquaint.exec(part)?.[1]).filter(Boolean);
    if (permissions.length !== 1 || informed.length !== 1
        || !linked && !informed[0].includes(receipt.object) && !(unambiguous && sameReference.test(informed[0]))) return null;
    const resources = [...new Set(entries.flatMap(part => possesses.exec(part)?.[1]?.split(/[、及和与]/u) ?? [])
        .filter(resource => /^[\p{L}\p{N}]{2,24}$/u.test(resource)))];
    const ready = entries.some(part => prepared.test(part));
    if (!ready && !resources.length) return null;
    const restriction = entries.filter(part => /^(?:只限|仅限|仅在|只在)/u.test(part));
    const place = restriction.map(part => /^(?:(?:只限|仅限)在|仅在|只在)(.+?)(?:才)?(?:代收|签收|接收|收件)$/u.exec(part)?.[1]);
    if (place.some(value => !value) || new Set(place).size > 1) return null;
    return { resources, ready, place: place[0] ?? null };
}

// 「签收了」含实际签认。旧版没有凭具字段时，只接受原句明确描述用途的凭具。
const receiptInstrument = /^(?:签收|接收|收件|收货|交接)(?:\p{L}{0,4})(?:簿|册|单|表|凭据|凭证)$/u;
export function receiptResourcesFit(qualification, action, operation) {
    const { used, signed, signatures } = action;
    const namedResource = resource => qualification.resources.includes(resource);
    if (operation === '签收' && !signed
        && !signatures.some(resource => namedResource(resource) || qualification.ready && receiptInstrument.test(resource))) return false;
    if (qualification.ready) return true;
    if (used.length) return used.some(namedResource);
    return signed && qualification.resources.some(resource => receiptInstrument.test(resource));
}
