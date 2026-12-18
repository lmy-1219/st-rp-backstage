import { createHash } from 'node:crypto';
import { sameText } from '../extension/source-valid.mjs';
import { actualMenuRecord, menuRecordVersion } from './menu-evidence.mjs';
import { refusalResponseRows } from './response-source.mjs';
import { requestResponseScope } from './request-choice.mjs';
import { supportsRequestChoice } from './landing.mjs';
import { hasStoredChoices } from './request-evidence.mjs';
import { quotePosition, requestSourceContext, retainRequestSources } from './request-source.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const recordIdentity = record => digest([record.type, record.holder, record.raw_text ?? record.text, record.quotes]);
const actorOf = message => message?.is_user ? 'user' : message?.speaker;
const sourceIdentity = (context, ref) => [context.stableSourceId(ref), ref.fp, ref.sw, ref.sentAt, ref.identity, ref.name, ref.channel];
const stableRecordVersion = record => menuRecordVersion({ ...record, pos: null, raw_text: record.raw_text ?? record.text, audience: [] });
const emptyBase = () => ({ rows: [], bases: new Map(), boundTargets: new Set() });
const readBase = (records, chatKey, through) => records?.refusalBase?.(chatKey, { through }) ?? emptyBase();
const actionTypes = new Set(['做', '说', '改变', '了结']);

const real = record => !!record && actualMenuRecord(record) && !record.source_unknown && !record.source_basis;
const eligibleAction = record => real(record) && actionTypes.has(record.type) && !record.todo && !record.promise;
const quoteSpan = (message, quote) => {
    const at = message ? quotePosition(message.text, quote) : null;
    return at == null ? null : { at, length: quote.length, digest: digest(quote) };
};
const preservesQuote = (message, span) => !!message && !!span && Number.isSafeInteger(span.at) && span.at >= 0
    && Number.isSafeInteger(span.length) && span.length > 0
    && digest(message.text.slice(span.at, span.at + span.length)) === span.digest;
const recordQuotes = (record, message) => (record.quotes ?? []).map(quote => quoteSpan(message, quote)).filter(Boolean);
const overlaps = (a, b) => a.at < b.at + b.length && b.at < a.at + a.length;
const exactRecordSource = (record, context) => {
    if (!real(record)) return null;
    const message = context.byPos.get(record.pos);
    if (!message || !sameText(record.fp, message.fp) || record.holder !== actorOf(message)
        || !record.quotes?.length || record.quotes.some(quote => !quoteSpan(message, quote))) return null;
    const ref = context.fromMessage(message);
    return ref ? { message, ref } : null;
};

function readersOf(context, participants, messages) {
    const people = [...new Map(participants.map(message => [actorOf(message), { avatar: actorOf(message), name: message.name }])).values()];
    return people.filter(viewer => messages.every(message => context.canRead(message, viewer, people))).map(viewer => viewer.avatar);
}

function legacyProof(context, entry) {
    const { target, refusal } = entry;
    if (!['说', '做'].includes(refusal?.type)) return null;
    const subject = exactRecordSource(target, context);
    const rejection = exactRecordSource(refusal, context);
    if (!subject || !rejection) return null;
    const targetSpans = recordQuotes(target, subject.message);
    const refusalSpans = recordQuotes(refusal, rejection.message);
    const order = Math.min(...refusalSpans.map(q => q.at));
    const after = rejection.message.pos > subject.message.pos || rejection.message.pos === subject.message.pos
        && order >= Math.max(...targetSpans.map(q => q.at + q.length));
    if (!after) return null;
    const subjectWitnesses = new Set(context.recordWitnesses(subject.message, target).map(person => person.avatar));
    const witnesses = context.recordWitnesses(rejection.message, refusal).filter(person => subjectWitnesses.has(person.avatar))
        .map(person => person.avatar);
    return { ...entry, subject, rejection, witnesses, order };
}

function sameBatchTarget(record, menu, context) {
    if (!menu || record?.matter?.menu !== menu.id || record.matter.kind === '没人接'
        || !['说', '做'].includes(record.type)) return null;
    const subject = exactRecordSource(record, context);
    if (!subject || !context.playerReadsRecord(subject.message, record)) return null;
    const version = digest([menu.id, menu.version, stableRecordVersion(record), sourceIdentity(context, subject.ref)]);
    return { subject, version };
}

// 只列本次普通记账已拿到的正式目标。玩家原稿尚未形成推掉关系，不能在这里当作拒绝。
export function readSameBatchRefusalTargets(store, records, chatKey, { through = Infinity, targetIds = [] } = {}) {
    const wanted = new Set(targetIds);
    if (!wanted.size) return new Map();
    const base = readBase(records, chatKey, through);
    const menus = new Map(refusalResponseRows(store, records, chatKey, through, base).map(entry => [entry.menu.id, entry]));
    return new Map(base.rows.flatMap(record => {
        if (!wanted.has(record.id) || base.bases.has(record.id)) return [];
        const { menu, context } = menus.get(record.matter?.menu) ?? {};
        const target = sameBatchTarget(record, menu, context);
        if (!target) return [];
        const { message } = target.subject;
        const readers = new Set(context.recordWitnesses(message, record).map(person => person.avatar));
        readers.add(record.holder);
        // sameBatchTarget 已核实玩家是原稿持有人或确有原请求的读权。
        readers.add('user');
        return [[record.id, {
            id: record.id, menu: menu.id, version: target.version, pos: message.pos, actor: record.holder,
            readers: [...readers], request: record.raw_text ?? record.text,
        }]];
    }));
}

function refusalSources(store, records, chatKey, through, base) {
    const sources = [];
    for (const { menu, context, choices, legacy } of refusalResponseRows(store, records, chatKey, through, base)) {
        const proofs = legacy.map(entry => legacyProof(context, entry)).filter(Boolean);
        for (const { item, row, reply } of choices) {
            const asker = context.byPos.get(item.proposedAt.pos);
            const receipt = context.byPos.get(item.receivedAt.pos);
            if (!asker || !receipt) continue;
            const { version, part, instance, request } = item;
            const key = digest(['choice', menu.id, version, part, instance, item.proof,
                row.source.origin, row.source.sid, row.source.sentAt, row.event, row.revision]);
            const readers = new Set(readersOf(context, [asker, reply], [receipt, reply]));
            const witnessRefs = new Map();
            for (const proof of proofs) {
                if (!proof.covered || proof.scope?.instance !== instance || proof.rejection.message.pos !== reply.pos) continue;
                for (const person of proof.witnesses) {
                    if (readers.has(person) && !witnessRefs.has(person)) continue;
                    readers.add(person);
                    witnessRefs.set(person, [...(witnessRefs.get(person) ?? []), proof.subject.ref, proof.rejection.ref]);
                }
            }
            sources.push({
                key, menu: menu.id, version, part, instance, pos: reply.pos, kind: 'choice',
                request, actor: actorOf(asker), readers: [...readers], floor: row.source, plan: menu.plan_id,
                refs: [context.fromMessage(asker), context.fromMessage(receipt)], witnessRefs,
            });
        }
        for (const { target, refusal, scope, covered, subject, rejection, witnesses, order } of proofs) {
            if (covered) continue;
            const { version, id } = menu;
            const part = scope?.part ?? null, instance = scope?.instance ?? null;
            const key = digest(['legacy', id, version, part, instance,
                stableRecordVersion(target), sourceIdentity(context, subject.ref),
                stableRecordVersion(refusal), sourceIdentity(context, rejection.ref)]);
            sources.push({
                key, menu: id, version, part, instance, pos: rejection.message.pos, kind: 'legacy',
                request: target.raw_text ?? target.text, actor: target.holder, order, floor: rejection.ref, plan: menu.plan_id,
                refs: [subject.ref, rejection.ref], targetId: target.id, refusalId: refusal.id,
                targetVersion: sameBatchTarget(target, menu, context)?.version,
                readers: [...new Set([...readersOf(context, [subject.message, rejection.message], [subject.message, rejection.message]), ...witnesses])],
            });
        }
    }
    return new Map(sources.sort((a, b) => a.pos - b.pos || (a.order ?? Infinity) - (b.order ?? Infinity))
        .map(({ floor, order, plan, refs, witnessRefs, targetId, refusalId, targetVersion, ...source }) =>
            [source.key, { source, floor, plan, refs, witnessRefs, targetId, refusalId, targetVersion }]));
}

export function readRefusalSources(store, records, chatKey, { through = Infinity } = {}) {
    const sources = refusalSources(store, records, chatKey, through, readBase(records, chatKey, through));
    return new Map([...sources].map(([key, { source }]) => [key, source]));
}

// 独立证据要求落账时已经存在、可定位，在拒绝之前且是该行动者的直接事实。
function independentSource(record, base, context) {
    if (!eligibleAction(record) || base.bases.has(record.id) || record.idea_ref != null
        || record.record_links?.length || record.known?.some(entry => entry?.basis)) return null;
    const evidence = exactRecordSource(record, context);
    return evidence && { ...evidence, version: digest([stableRecordVersion(record), sourceIdentity(context, evidence.ref)]) };
}

export function readRefusalIndependent(store, records, chatKey, { through = Infinity } = {}) {
    const base = readBase(records, chatKey, through), context = requestSourceContext(store, chatKey, through);
    return new Map(base.rows.flatMap(record => {
        const source = independentSource(record, base, context);
        return source ? [[record.id, { id: record.id, pos: record.pos, holder: record.holder,
            text: record.raw_text ?? record.text, quotes: [...record.quotes], version: source.version, menu: record.matter?.menu ?? null, audience: [...record.audience] }]] : [];
    }));
}

const verifiedBindings = new WeakMap();

export function prepareRefusalBinding(store, records, chatKey, { through = Infinity } = {}) {
    const base = readBase(records, chatKey, through);
    const sources = refusalSources(store, records, chatKey, through, base);
    const byId = new Map(base.rows.map(record => [record.id, record]));
    const context = requestSourceContext(store, chatKey, through);
    const retain = (plan, refs) => retainRequestSources(store, chatKey, plan, refs);
    return claim => bind(claim, sources, base, byId, context, retain);
}

export function bindRefusalBasis(store, records, chatKey, { through = Infinity, ...claim }) {
    return prepareRefusalBinding(store, records, chatKey, { through })(claim);
}

export function bindSameBatchRefusal(store, records, chatKey, {
    action, refusalId, targetId, targetVersion, originalRefusal, originalAction, quote, independent, through = Infinity,
}) {
    if (typeof targetVersion !== 'string' || !originalRefusal || !originalAction || !(originalRefusal.pos < originalAction.pos)) return null;
    const base = readBase(records, chatKey, through);
    const byId = new Map(base.rows.map(record => [record.id, record]));
    const rejection = byId.get(refusalId), target = byId.get(targetId);
    if (!Number.isSafeInteger(rejection?.job_id) || rejection.holder !== 'user' || target?.job_id === rejection.job_id
        || base.bases.has(refusalId) || base.bases.has(targetId)) return null;
    const links = rejection.record_links?.filter(link => link.kind === '推掉') ?? [];
    if (links.length !== 1 || links[0].to !== targetId) return null;
    const context = requestSourceContext(store, chatKey, through);
    if (context.locate(originalRefusal)?.pos !== rejection.pos) return null;
    const sources = refusalSources(store, records, chatKey, through, base);
    const matching = [...sources.values()].filter(entry => entry.targetId === targetId && entry.refusalId === refusalId);
    if (matching.length !== 1 || matching[0].targetVersion !== targetVersion) return null;
    const { source } = matching[0];
    const retain = (plan, refs) => retainRequestSources(store, chatKey, plan, refs);
    return bind({ source, action, originalAction, quote, independent }, sources, base, byId, context, retain, rejection.job_id);
}

function bind({ source, action, originalAction, quote, independent }, sources, base, byId, context, retain, sameBatchJob = null) {
    if (!eligibleAction(action) || !source?.key) return null;
    const { source: refusal, floor, plan, refs, witnessRefs } = sources.get(source.key) ?? {};
    if (!refusal?.readers.includes(action.holder) || refusal.version !== source.version) return null;
    const instance = action.sourceInstance;
    const message = context.byPos.get(instance?.pos);
    if (!message || !(message.pos > refusal.pos) || !sameText(action.fp, message.fp) || !sameText(instance.fp, message.fp)
        || instance.sw !== message.sw || instance.sentAt !== message.sent_at || action.holder !== actorOf(message)) return null;
    const ref = context.fromMessage(message);
    const span = quoteSpan(message, quote);
    if (!ref || originalAction && context.locate(originalAction)?.pos !== message.pos
        || !span || !recordQuotes(action, message).some(q => overlaps(span, q))) return null;
    let proof = { state: 'unknown' };
    if (independent?.none === true) {
        const exclusion = quoteSpan(message, independent.quote);
        if (exclusion && overlaps(exclusion, span)) proof = { state: 'none', span: exclusion };
    } else if (independent != null && independent !== 'unknown') {
        const candidate = byId.get(independent.id);
        const exact = independentSource(candidate, base, context);
        const evidence = quoteSpan(exact?.message, independent.quote);
        if (!exact || exact.version !== independent.version || candidate.holder !== action.holder
            || (sameBatchJob != null && candidate.job_id === sameBatchJob)
            || !(candidate.pos < refusal.pos) || !candidate.quotes.includes(independent.quote) || !evidence) return null;
        proof = { state: 'verified', id: candidate.id, version: exact.version, source: exact.ref, span: evidence };
    }
    const { key, menu, version, part, instance: request, kind, pos } = refusal;
    const value = {
        version: 1, refusal: { key, menu, version, part, instance: request, kind, pos, floor,
            ...(sameBatchJob != null ? { sameBatch: true } : {}) },
        action: { source: ref, holder: action.holder, version: recordIdentity(action), span },
        independent: proof,
    };
    const token = Object.freeze({});
    verifiedBindings.set(token, {
        value, action, retainSources: () => retain(plan, [ref, proof.source, ...refs, ...(witnessRefs?.get(action.holder) ?? [])]),
    });
    return token;
}

export function refusalBasisForWrite(basis, action, { retainSources = false } = {}) {
    const verified = verifiedBindings.get(basis);
    if (!verified || verified.action !== action) return null;
    if (retainSources) verified.retainSources();
    return verified.value;
}

function evaluates(record, basis, sources, base, byId, context) {
    const adopted = context.locate(basis?.action?.source);
    if (!eligibleAction(record) || record.holder !== basis?.action?.holder || recordIdentity(record) !== basis.action.version
        || adopted?.pos !== record.pos || !preservesQuote(adopted, basis.action.span)) return 'absent';
    const entry = sources.get(basis.refusal?.key), refusal = entry?.source;
    if ((!basis.refusal?.sameBatch || entry?.targetVersion)
        && refusal?.readers.includes(record.holder) && refusal.pos < adopted.pos) return 'refused';
    const proof = basis.independent;
    if (proof?.state === 'none' && preservesQuote(adopted, proof.span)) return 'withdrawn';
    if (proof?.state === 'verified') {
        const evidence = byId.get(proof.id), exact = independentSource(evidence, base, context);
        const formerRefusal = basis.refusal.kind === 'choice' ? context.locatePlayerFloor(basis.refusal.floor)
            : context.locate(basis.refusal.floor);
        if (exact?.version === proof.version && evidence.holder === record.holder
            && exact.message === context.locate(proof.source) && exact.message.pos < (formerRefusal?.pos ?? adopted.pos)
            && preservesQuote(exact.message, proof.span)) return 'independent';
    }
    return 'pending';
}

const validState = state => state === 'refused' || state === 'independent';

function aftermathSource(basis, readers, details) {
    return {
        ...details, readers, basis,
        basisFor: reader => readers.includes(reader) ? { ...basis, reader } : null,
    };
}

export function readRefusalAftermath(store, records, chatKey, { through = Infinity } = {}) {
    return refusalState(store, records, chatKey, { through }).aftermath;
}

export function refusalState(store, records, chatKey, { through = Infinity } = {}) {
    const read = () => projectRefusals(store, records, chatKey, through);
    return records?.refusalSnapshot ? records.refusalSnapshot(chatKey, through, read) : read();
}

export function choseBeforeMissed(store, records, chatKey, menuId, through) {
    return Number.isSafeInteger(through) && through >= 0
        && supportsRequestChoice(store.getRawMeta?.(`menu_contract:${menuId}`))
        && refusalState(store, records, chatKey, { through }).hasExplicitChoice(menuId);
}

function projectRefusals(store, records, chatKey, through) {
    const blockedRecords = new Set(), liveRecords = new Set(), held = new Map(), states = new Map();
    let base, byId, context, sources, refusals, actions, products, sourceRecords, chosenMenus;
    const hasExplicitChoice = menuId => {
        if (!chosenMenus) {
            const menus = store.responseMenuHistory && hasStoredChoices(store, store.historyOf(chatKey))
                ? store.responseMenuHistory(chatKey, { through, excludeRefusalProjection: true }) : [];
            // 与回应事实共用选择投影，跳过需要反查本投影的派生记录。
            const scope = menus.length ? requestResponseScope(store, records, chatKey, through, menus) : null;
            chosenMenus = new Set(scope?.resolved.map(({ item }) => item.menu));
        }
        return chosenMenus.has(menuId);
    };
    const getBase = () => base ??= readBase(records, chatKey, through);
    const getRows = () => byId ??= new Map(getBase().rows.map(record => [record.id, record]));
    const getContext = () => context ??= requestSourceContext(store, chatKey, through);
    const getSources = () => sources ??= refusalSources(store, records, chatKey, through, getBase());
    const getRefusals = () => refusals ??= new Map([...getSources()].map(([key, { source, targetId, refusalId }]) =>
        [key, aftermathSource({ kind: 'refusal', key }, source.readers, { ...source, targetId, refusalId })]));
    const actionSource = (id, state) => {
        if (!validState(state)) return null;
        const record = getRows().get(id), current = getContext();
        const message = current.byPos.get(record.pos);
        const readers = new Set([record.holder, ...current.recordWitnesses(message, record).map(person => person.avatar)]);
        if (current.playerReadsRecord(message, record)) readers.add('user');
        return aftermathSource({ kind: 'action', id, version: digest(getBase().bases.get(id)) }, [...readers],
            { id, holder: record.holder, pos: record.pos });
    };
    const getActions = () => actions ??= new Map([...states].flatMap(([id, state]) => {
        const source = actionSource(id, state);
        return source ? [[id, source]] : [];
    }));
    const getProducts = () => products ??= new Map(getBase().rows.flatMap(record => {
        if (record.type !== '了结' || record.todo || record.promise || getBase().bases.has(record.id)) return [];
        const action = getActions().get(record.idea_ref);
        if (!action || record.pos < action.pos) return [];
        const current = getContext();
        const original = exactRecordSource(record, current);
        if (!original) return [];
        if (record.pos === action.pos) {
            const adopted = getBase().bases.get(action.id).action.span;
            const first = Math.min(...recordQuotes(record, original.message).map(quote => quote.at));
            if (first < adopted.at + adopted.length) return [];
        }
        const readers = new Set([record.holder, ...current.recordWitnesses(original.message, record).map(person => person.avatar)]);
        if (current.playerReadsRecord(original.message, record)) readers.add('user');
        const version = digest([record.idea_ref, action.basis.version, stableRecordVersion(record), sourceIdentity(current, original.ref)]);
        const source = aftermathSource({ kind: 'product', id: record.id, version }, action.readers.filter(reader => readers.has(reader)),
            { id: record.id, holder: record.holder, pos: record.pos, action: action.id });
        return [[record.id, source]];
    }));
    const state = basis => {
        if (basis?.kind === 'product') {
            const product = getProducts().get(basis.id);
            if (!product || product.basis.version !== basis.version
                || basis.reader != null && !product.readers.includes(basis.reader)) return 'absent';
            return states.get(product.action);
        }
        if (basis?.kind === 'refusal') {
            const refusal = getSources().get(basis.key)?.source;
            return refusal && (basis.reader == null || refusal.readers.includes(basis.reader)) ? 'refused' : 'absent';
        }
        if (basis?.kind !== 'action' || !states.has(basis.id)
            || digest(getBase().bases.get(basis.id)) !== basis.version) return 'absent';
        const current = states.get(basis.id);
        if (validState(current) && basis.reader != null && !getActions().get(basis.id)?.readers.includes(basis.reader)) return 'absent';
        return current;
    };
    const aftermath = {
        get refusals() { return getRefusals(); },
        get actions() { return getActions(); },
        get products() { return getProducts(); },
        get sourceRecords() {
            return sourceRecords ??= new Map([...getRows()].filter(([id, record]) => !blockedRecords.has(id)
                && (record.type !== '了结' || !getBase().boundTargets?.has(record.idea_ref) || liveRecords.has(record.idea_ref))));
        },
        state, live: basis => validState(state(basis)),
        retain: proofs => {
            const byPlan = new Map();
            for (const proof of proofs) {
                if (proof?.kind !== 'refusal' || !validState(state(proof))) continue;
                const { plan, refs, witnessRefs } = getSources().get(proof.key);
                if (!byPlan.has(plan)) byPlan.set(plan, []);
                byPlan.get(plan).push(...refs, ...(witnessRefs?.get(proof.reader) ?? []));
            }
            for (const [plan, refs] of byPlan) retainRequestSources(store, chatKey, plan, refs);
        },
    };
    const hold = (menuId, part = null) => {
        const parts = held.get(menuId);
        return !!parts && (part == null || parts.has(null) || parts.has(part));
    };
    // 纯粹由拒绝引起的设想不算已经开始的行动。只有实际行动待核时才暂停原机会。
    const signature = [];
    if (records?.hasRefusalBases?.(chatKey)) for (const [id, basis] of getBase().bases) {
        const current = evaluates(getRows().get(id), basis, getSources(), getBase(), getRows(), getContext());
        states.set(id, current);
        signature.push([id, basis?.refusal?.key ?? null, current]);
        if (validState(current)) liveRecords.add(id);
        else blockedRecords.add(id);
        if (current === 'pending') {
            const { menu, part } = basis.refusal;
            if (!held.has(menu)) held.set(menu, new Set());
            held.get(menu).add(part);
        }
    }
    return { blockedRecords, liveRecords, hold, hasExplicitChoice, aftermath, signature: digest(signature.sort((a, b) => a[0] - b[0])) };
}
