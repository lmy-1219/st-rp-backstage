import { citedSentences } from './arrangement-receipt.mjs';
import { fresh, hypothetical, uncertain } from './arrangement-source.mjs';
import { resolveIdentity, sameIdentity } from './cast.mjs';
import { visibleTo } from './visibility.mjs';

const sentenceEnd = /[^。！？!?；;\n]+[。！？!?；;]?/gu;
const clauses = text => text.split(/[，,：:]/u).map(part => part.trim()).filter(Boolean);
const endMark = /[。！!；;]+$/u;
const prospect = /打算|准备|预计|将要|届时|考虑|提议|是否|还需|还要|明[早天晚日]|后天|[吗么吧]$/u;
const report = /据说|听说|以为|猜测|转述|声称|误以为|口误/u;
const negated = /没有|未曾|尚未|并未|还没|未能|没|不曾|不会|不能|并非|不是|撤回|撤销|取消|收回|失去|无权|作废/u;
const aspect = /^(?:(?:现已|实际(?:上)?|刚才|此刻|当时|已(?:经)?|早已|亲自|亲手|当面))+/u;
const obligationLead = /^(?:我|本人)?(?:答应|保证|约定|承诺|跟.+?说好|应下)?/u;
const bounded = /^(?:只(?:允许|许|能|准|可)|必须|须|务必|限定|指定)/u;
const sequentialStep = step => !!step.join && !step.join.startsWith('并');
const unorderedNote = /^(?:两(?:件事|项(?:要求|手续)?)|这两项)?(?:可(?:以)?)?(?:不分先后|不论先后|先后不限|并行办理)$/u;
const forbidsDelegation = /(?:不(?:可以|允许|得|能|许|准)|禁止).{0,24}(?:代(?:办|交|送|为|我)|替我|接手)/u;
const placeIntro = /^(到|在|于|经由|经过|通过|经|走|从|用|按)/u;
const actorRestriction = /(?:^|只(?:许|准|能|可)|必须|须|务必)本人(?=到场|[把将]|交|送|还)|(?:由(?:我本人|本人|我亲自|我亲手)|(?:我|本人)(?:自己|亲自|亲手|本人)|(?:亲自|亲手)(?=[把将]|交|送|还)|不(?:得|能|许|准).{0,8}代(?:办|交|送|为))/u;
const permissionToDelegate = /(?:允许|可以|可由|准许|同意|准由)(.+?)(?:代(?:办|交|送|为|我)|替我|接手)/u;
const stamping = /盖章|钤印/u;
const ownSigned = /^(?:由)?(?:收件人|接收方|对方)?(?:本人)?(?:必须|只认|须|务必)(?:亲自|亲手)?签收/u;
const statedReceipt = /^(?:以|凭).+签收(?:为准|才算办完)$/u;
const explicitReference = /^(?:但|而且|且|另外)?(?:这(?:一)?(?:笔|件|次交付)|本约|本次交付)(?:仍|也)?/u;

const fullSentences = text => [...text.matchAll(sentenceEnd)].map(([sentence]) => sentence.trim());
const atMostOne = (text, fragment) => text.indexOf(fragment) === text.lastIndexOf(fragment);
const escapeRe = text => text.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&');
const whenOf = row => typeof row.promise === 'string' ? JSON.parse(row.promise)?.when : row.promise?.when;
const quotesOf = row => typeof row.quotes === 'string' ? JSON.parse(row.quotes) : row.quotes;

function procedureOf(text, object) {
    const step = text.replace(/^(?:并且|并)?(?:必须|须|务必)?(?:先)?/u, '').replace(aspect, '');
    const match = new RegExp('^(?:给|为|把|将|在)?' + escapeRe(object) + '(?:上|的)?(.*)$', 'u').exec(step);
    return match?.[1].replace(aspect, '').replace(/(?:完毕|了)$/u, '') ?? null;
}

function routeOf(text) {
    const marker = placeIntro.exec(text);
    if (!marker) return null;
    const label = text.slice(marker[0].length).split(/[把将]/u)[0].replace(/(?:当面|亲自|亲手|已(?:经)?)$/u, '');
    return { kind: /^(?:到|在|于)$/u.test(marker[0]) ? 'place' : 'path', label };
}

// 取原引所在的完整采用句。另句只有明指本约，或明写同一原物和硬要求时，才补进来。
export function deliveryTerms(row, raw, source, terminalOf, splitSteps) {
    const cited = typeof source?.text === 'string' ? citedSentences(row, source, quotesOf(row)) : [];
    const sentences = cited.length ? cited : fullSentences(raw);
    const when = whenOf(row);
    const leadOff = part => {
        let text = part.replace(obligationLead, '');
        if (when && text.startsWith(when)) text = text.slice(when.length);
        return text.trim();
    };
    const candidates = sentences.flatMap(sentence => {
        const text = sentence.replace(endMark, '');
        const parts = splitSteps(text);
        const actions = parts.map((part, index) => ({ index, aim: terminalOf(part.text) })).filter(item => item.aim?.target);
        const scoped = actions.filter(item => item.aim.object);
        const terminals = scoped.length ? scoped : actions;
        return terminals.flatMap(({ index, aim }) => {
            const { object, target, before } = aim;
            const carry = object && typeof source?.text === 'string' && atMostOne(source.text, sentence) && terminals.length === 1
                ? fullSentences(source.text).filter(other => !cited.includes(other)
                    && (explicitReference.test(other) || other.includes(object) && stamping.test(other)
                        && clauses(other).some(step => bounded.test(leadOff(step))))) : [];
            const additions = carry.flatMap(other => splitSteps(other.replace(endMark, '')).map(part =>
                ({ ...part, text: part.text.replace(explicitReference, '') })));
            const otherParts = [...parts.filter((_, i) => i !== index), ...additions].map(step => leadOff(step.text));
            const actorTerms = [leadOff(before), ...otherParts.filter(step => /交|送|代/u.test(step) || forbidsDelegation.test(step))];
            const personal = actorTerms.some(step => actorRestriction.test(step) || forbidsDelegation.test(step)
                || bounded.test(step) && /^(?:由)?我(?:[把将]|$)/u.test(step));
            const permission = [leadOff(before), ...otherParts].map(step => permissionToDelegate.exec(step))
                .filter(match => match && !forbidsDelegation.test(match.input) && !negated.test(match.input)
                    && !hypothetical.test(match.input) && !uncertain.test(match.input));
            const delegates = [...new Set(permission.map(match => match[1].replace(/^由/u, '').trim()))];
            const beforeTerms = parts.slice(0, index);
            const afterTerms = parts.slice(index + 1);
            const delivered = parts[index];
            const explicitFirst = step => /^先/u.test(leadOff(step.text).replace(bounded, ''));
            const deliveryFirst = explicitFirst(delivered);
            let orderConflict = false;
            const requirements = [];
            let terminal = null;
            for (const step of [...beforeTerms, ...afterTerms, ...additions]) {
                const beforeDelivery = beforeTerms.includes(step);
                const afterDelivery = afterTerms.includes(step);
                const body = leadOff(step.text);
                const first = explicitFirst(step);
                const beforeHandoff = first || beforeDelivery && sequentialStep(delivered);
                const afterHandoff = deliveryFirst || afterDelivery && sequentialStep(step);
                const order = beforeHandoff ? 'before' : afterHandoff ? 'after' : null;
                const procedure = stamping.test(body) || beforeDelivery && bounded.test(body) && first;
                const signature = ownSigned.test(body) || statedReceipt.test(body);
                if (procedure) {
                    const requirement = object && procedureOf(body, object);
                    const bare = body.replace(/^(?:必须|须|务必)?先?/u, '');
                    const text = requirement || (/^(?:盖章|钤印)$/u.test(bare) ? bare : null);
                    orderConflict ||= beforeHandoff && afterHandoff;
                    requirements.push({ text, order });
                } else if (afterDelivery && !signature && !unorderedNote.test(body)
                    && !actorRestriction.test(body) && !forbidsDelegation.test(body) && !permissionToDelegate.test(body)) {
                    orderConflict ||= beforeHandoff && afterHandoff;
                    terminal = { text: first ? body.replace(/^先/u, '') : body, order };
                }
            }
            const routeScopes = [leadOff(before), ...otherParts.map(step => terminalOf(step)?.before).filter(Boolean)];
            const routes = routeScopes.flatMap(step => {
                const term = step.replace(bounded, '').replace(aspect, '');
                const route = term !== step && routeOf(term);
                return route ? [route] : [];
            });
            const signature = otherParts.some(step => ownSigned.test(step) || statedReceipt.test(step));
            const restricted = personal || delegates.length > 0 || requirements.length > 0 || routes.length > 0 || signature;
            if (!restricted) return [];
            const blocked = !source || !cited.includes(sentence) || !object || /[？?]$/u.test(sentence)
                || hypothetical.test(text) || uncertain.test(text) || report.test(text) || terminals.length > 1
                || personal && delegates.length || delegates.length > 1 || orderConflict || requirements.some(requirement => !requirement.text)
                || routes.some(route => !route.label || route.kind !== routes[0].kind || route.label !== routes[0].label);
            return [{ object, target, personal, delegate: delegates[0] ?? null, requirements,
                route: routes[0] ?? null, signature, terminal, blocked: !!blocked }];
        });
    });
    return candidates.length > 1 ? { blocked: true } : candidates[0] ?? null;
}

export function frameOf(text, message, people) {
    if (!text) return null;
    let body = text.replace(aspect, '');
    const source = { name: message.name, avatar: message.speaker };
    const self = /^(?:我|本人)/u.exec(body);
    if (self && source.avatar !== 'narrator') {
        return { person: source, body: body.slice(self[0].length).replace(aspect, '') };
    }
    const matches = [...new Set(people.map(person => person.name).filter(name => name && body.startsWith(name)))];
    if (matches.length !== 1) return null;
    const [name] = matches;
    const named = sameIdentity(source, { name }) && source.avatar !== 'narrator' ? source : resolveIdentity(people, { name }).person;
    if (!named) return null;
    body = body.slice(name.length).replace(aspect, '');
    return { person: named, body };
}

export const actualDeliveryText = text => !hypothetical.test(text) && !uncertain.test(text)
    && !prospect.test(text) && !report.test(text) && !negated.test(text) && !fresh.test(text);

export function deliveryActor(action, message, people, route) {
    const head = action.before.split(/[把将]/u)[0];
    const frame = frameOf(head, message, people);
    if (!frame) return null;
    const actual = routeOf(frame.body);
    if (route && (route.kind !== actual?.kind || route.label !== actual?.label)) return null;
    return frame.body && !actual ? null : frame.person;
}

function validParts(row, message) {
    return citedSentences(row, message, quotesOf(row)).flatMap(sentence => {
        if (hypothetical.test(sentence) || uncertain.test(sentence) || prospect.test(sentence) || report.test(sentence)) return [];
        return clauses(sentence.replace(endMark, ''));
    });
}

function procedureMatches(predicate, expected) {
    if (predicate === expected) return true;
    // “做了某手续”里的完成助词不改变手续本身。其余字仍须对上。
    return !!predicate && /^[\p{Script=Han}]+$/u.test(expected)
        && new RegExp('^' + expected[0] + '(?:了|过|好|完)' + escapeRe(expected.slice(1)) + '$', 'u').test(predicate);
}

export function deliveryStepProofs(terms, action, proofs, people) {
    const found = [];
    for (const { text, order } of terms.requirements) {
        let fulfilled = null;
        for (const { row, message } of proofs) {
            if (row.promise) continue;
            const parts = validParts(row, message);
            const handoff = row.pos === action.row.pos ? message.text.indexOf(action.part) : -1;
            for (const part of parts) {
                const predicate = frameOf(part, message, people)?.body ?? part;
                const procedure = procedureOf(predicate.replace(negated, ''), terms.object);
                if (!procedure) continue;
                const partAt = message.text.indexOf(part);
                const before = row.pos < action.row.pos || handoff >= 0 && partAt < handoff;
                const after = row.pos > action.row.pos || handoff >= 0 && partAt > handoff;
                if (order === 'before' && !before || order === 'after' && !after) continue;
                const marked = /已(?:经)?|了|完毕$|好了$/u.test(part);
                if (procedureMatches(procedure, text)) fulfilled = marked && actualDeliveryText(part) ? row : null;
                if (negated.test(part) && parts.some(step => step.endsWith('重新' + text))) fulfilled = null;
            }
        }
        if (!fulfilled) return null;
        found.push(fulfilled.id);
    }
    return found;
}

const eligible = /^(?:具备.+资格|符合.+资格|有(?:本次|本笔|该项)?办理资格|是(?:合格|当班|值班|持证).{2,16})$/u;
const rightBefore = /^(?:(?:并|也|已|已经|仍|还|不再|无权|有权|没有|并未|未曾|没|获准|获(?:得|取)|取(?:得|消)|得到|有|授予|授予了|授予过|授权|允许|同意|撤销|收回|撤回|失去|被)[\s]*)+/u;
const rightTask = /^(?:代(?:我|为)?(?:交付|交|送交|送|办)|替([^把将]{1,20}?)(?:交付|送交|交|送))/u;
const rightAfter = /^(?:的)?(?:权限|许可)(?:已(?:经)?(?:被)?(?:撤销|撤回|收回|取消))?$/u;
const grantsRight = /(?:有权|获准|授予(?:了|过)?|授权|允许|同意)$/u;
const holdsRight = /(?:有|获得|获取|取得|得到)$/u;
const rightDenied = /撤回|撤销|取消|收回|失去|没有|不再|并未|无权|不得|不能/u;
const informed = /^(?:核对|读过|看过|查阅|知悉|知道|了解)/u;
const reference = /^(?:的)?(?:交付|交接)?(?:原约|约定|要求)(?:了)?$/u;
const possession = /^(?:保管|持有|带着|备有|备齐|拿着|掌握|手(?:中|里|头)有)/u;
const releases = /^(?:交还|交回|还回|归还|丢失|失去)/u;
const endsDuty = /^(?:被)?(?:撤销|取消|失去)(.+?)的(?:经办|办理|交付)资格$/u;
const custody = /^(.+?)(?:都|均)?(?:在|由)(.+?)(?:的?手[中里]|保管|持有)$/u;
const objects = text => text.split(/[、及和与]/u).map(value => value.trim());
const past = /原来|先前|以前|曾经|一度/u;

function rightOf(fact, object, doers, people) {
    const intro = rightBefore.exec(fact);
    const task = rightTask.exec(fact.slice(intro?.[0].length ?? 0));
    if (!task || task[1] && !doers.some(person => sameIdentity(person, { name: task[1] }, people))) return null;
    const tail = fact.slice((intro?.[0].length ?? 0) + task[0].length);
    if (!tail.startsWith(object)) return null;
    const after = tail.slice(object.length);
    if (after && !rightAfter.test(after) || !after && !intro) return null;
    if (rightDenied.test(fact)) return false;
    const predicate = intro?.[0].trim() ?? '';
    return grantsRight.test(predicate) || rightAfter.test(after) && holdsRight.test(predicate) ? true : null;
}

export function authorizedDelivery(terms, action, proofs, doers, receivers, people, userName) {
    if (!terms.delegate || terms.personal || !action.person.avatar || action.person.avatar === 'narrator') return false;
    const { person } = action;
    const named = resolveIdentity(people, { name: terms.delegate });
    if (named.status === 'ambiguous' || named.person && !sameIdentity(named.person, person, people)) return false;
    const assumedRole = !named.person && /^合格(.+)$/u.exec(terms.delegate)?.[1];
    if (!named.person && !assumedRole && !/^(?:具备资格的人|合格的人|他人|别人)$/u.test(terms.delegate)) return false;
    const same = other => sameIdentity(person, other, people);
    const included = other => [...doers, ...receivers].some(party => sameIdentity(party, other, people));
    let duty = false, right = false, aware = false, resources = false;
    for (const { row, message } of proofs) {
        if (row.pos >= action.row.pos || row.promise || !['做', '说', '改变'].includes(row.type)) continue;
        const speaker = { name: message.name, avatar: message.speaker };
        if (!same(speaker) && !included(speaker) && speaker.avatar !== 'narrator') continue;
        if (!visibleTo({ message, viewer: person, userName, roster: people })) continue;
        const cited = validParts(row, message);
        for (const sentence of fullSentences(message.text)) {
            let subject = false;
            let deniedInSentence = false;
            for (const part of clauses(sentence.replace(endMark, ''))) {
                const frame = frameOf(part, message, people);
                if (frame) subject = same(frame.person);
                const fact = frame?.body ?? part;
                const affirmed = cited.includes(part) && !past.test(part) && actualDeliveryText(part);
                const marker = rightOf(fact, terms.object, doers, people);
                const read = informed.exec(fact);
                const held = custody.exec(fact);
                if (subject && affirmed && eligible.test(fact) && (!assumedRole || fact.endsWith(assumedRole))) duty = true;
                const removed = endsDuty.exec(fact)?.[1].replace(/(?:的)?(?:交付|交接)$/u, '');
                if (subject && removed === terms.object) duty = false;
                if (subject && marker === false) { deniedInSentence = true; right = false; }
                if (subject && marker === true && affirmed && !deniedInSentence) right = true;
                const known = read && fact.slice(read[0].length).startsWith(terms.object)
                    && reference.test(fact.slice(read[0].length + terms.object.length));
                if (subject && affirmed && known) aware = true;
                const heldBy = held?.[2] === '我' ? speaker : held && { name: held[2] };
                if (affirmed && (held && objects(held[1]).includes(terms.object) && same(heldBy)
                    || subject && possession.test(fact) && objects(fact.replace(possession, '')).includes(terms.object))) resources = true;
                if (subject && affirmed && releases.test(fact) && objects(fact.replace(releases, '')).includes(terms.object)) resources = false;
                if (!frame && !marker && !read && !held && !possession.test(fact) && !eligible.test(fact)) subject = false;
            }
        }
    }
    return duty && right && aware && resources;
}
