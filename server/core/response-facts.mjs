import { createHash } from 'node:crypto';
import { refusalState } from './refusal-dependencies.mjs';
import { messageIn } from '../extension/source-valid.mjs';
import {
    currentMenuRecords, menuBoundaryEvidence, menuEvidenceIndex, menuRecordVersion, menuSource, quotedMenuRecord,
} from './menu-evidence.mjs';
import { requestMaterialTraceKey, requestResponseScope } from './request-choice.mjs';
import { asBackendChoice, legacyResults } from './response-source.mjs';
import { requestFloorBirth, requestFloorBirthLive } from './request-source.mjs';

const digestOf = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const menuIdsOf = ids => [...new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0))].sort((a, b) => a - b);
const floorVersion = m => m ? [m.pos, m.fp, m.sw, m.sent_at, m.speaker, m.name] : null;
const sourcesOf = (proofs, messages) => proofs.flatMap(({ ref, record, audience, receiptParticipants }) => {
    const m = messageIn(messages, ref);
    return m ? [{
        pos: m.pos, fp: m.fp, sid: m.sid, sw: m.sw, sentAt: m.sent_at,
        holder: record?.holder ?? m.speaker, holderName: record?.holder_name ?? m.name,
        ...(record ? { recordId: record.id } : {}),
        ...(record?.audience || audience ? { audience: record?.audience ?? audience } : {}),
        ...(receiptParticipants ? { receiptParticipants } : {}),
    }] : [];
}).sort((a, b) => a.pos - b.pos);
const latest = list => list.at(-1) ?? null;

function requestResults(candidates, scope, choices, legacy) {
    const parts = [], verifiedReceipts = [], proofVersions = [];
    for (const c of candidates) {
        const entries = [...scope.groups.get(c.id).values()];
        const live = entries.filter(e => !e.withdrawn && !c.withdrawn);
        const answers = live.map(e => {
            const choice = choices.find(choice => choice.instance === e.id)?.choice;
            const refused = legacy.some(row => row.scope?.instance === e.id);
            return { accepted: choice === 'accept' && !refused, refused: choice === 'reject' || !choice && refused };
        });
        const receiptFloors = live.flatMap(e => e.receipt ? [e.receipt.pos] : []);
        const receivedPos = receiptFloors.length ? Math.min(...receiptFloors) : null;
        const offsets = new Set(live.flatMap(e => [...(e.receiptStarts.get(receivedPos) ?? [])]));
        const offset = offsets.values().next().value;
        const receiptOrder = offsets.size === 1 && Number.isSafeInteger(offset) ? offset : null;
        parts.push({
            part: c.part, request: c.request, proposed: !!live.length, received: receivedPos != null, receivedPos, receiptOrder,
            accepted: !!answers.length && answers.every(answer => answer.accepted),
            refused: !!answers.length && answers.every(answer => answer.refused),
        });
        for (const e of entries) {
            if (e.receipt) {
                const recipient = scope.context.locate(e.receiptProof.player);
                verifiedReceipts.push({ ref: e.receipt, audience: [e.receipt.name, recipient?.name].filter(Boolean),
                    receiptParticipants: [{ avatar: e.receipt.speaker, name: e.receipt.name },
                        ...(recipient ? [{ avatar: 'user', name: recipient.name }] : [])] });
            }
            proofVersions.push([c.part, e.id, floorVersion(e.proposal), e.proof,
                floorVersion(e.receipt), e.receiptProof, floorVersion(e.complete?.message), e.complete?.start,
                floorVersion(e.withdrawal?.message), e.withdrawal?.proof]);
        }
    }
    return { parts, verifiedReceipts, proofVersions };
}

function addMenuFacts(m, scope, candidates, resolved, context, visible) {
    const { messages, index, itemsByInstance } = context;
    const byRecord = index.byId;
    const choices = resolved.map(asBackendChoice);
    const historical = legacyResults(m, visible, candidates, scope.groups, choices, byRecord, { includeCovered: true });
    const legacy = historical.filter(entry => !entry.covered);
    const acceptedOverrides = historical.filter(entry => entry.override === 'accept' && !entry.matched.e.withdrawn
        && quotedMenuRecord(byRecord.get(entry.target.id), messages) && quotedMenuRecord(byRecord.get(entry.refusal.id), messages));
    const { parts, verifiedReceipts, proofVersions } = requestResults(candidates, scope, choices, legacy);
    const legacyRefused = legacy.length > 0 && !parts.length && !m.requestWithdrawn;
    const legacyRefusalSources = legacy.map(({ target, refusal, scope: request }) => {
        const item = itemsByInstance.get(request?.instance);
        return {
            targetId: target.id, recordId: refusal.id, pos: refusal.pos, part: request?.part ?? null, instance: request?.instance ?? null,
            requestPos: item?.order === undefined ? null : item.receivedAt.pos,
            order: item?.order ?? null,
        };
    });
    const shownProofs = menuBoundaryEvidence(m, '露面', context).proofs.map(({ result }) => ({ ref: result, record: result }));
    const completedProofs = menuBoundaryEvidence(m, '收尾', context).proofs.map(({ result }) => ({ ref: result, record: result }));
    // 旧版「推掉」链接是回应主件。目标自身须有有效原文，才能另外证明呈现。
    const legacyTargets = legacy.flatMap(({ target }) => {
        const record = byRecord.get(target.id);
        if (!(record?.pos > menuSource(m).pos) || record.source_unknown) return [];
        const source = messageIn(messages, record);
        return scope.context.recordSpeaker(source, record.holder, m.responseOwner) && quotedMenuRecord(record, messages)
            ? [{ ref: record, record }] : [];
    });
    const shownSources = sourcesOf([...verifiedReceipts, ...shownProofs, ...legacyTargets,
        ...m.shownProofs.map(proof => ({ ref: proof.evidence }))], messages);
    const completedSources = sourcesOf(completedProofs, messages);
    const fact = {
        menu: m.id, version: m.version, shown: !!shownSources.length, completed: !!completedSources.length,
        accepted: !!parts.length && parts.every(p => p.accepted),
        refused: legacyRefused || !!parts.length && parts.every(p => p.refused),
        legacyRefused, legacyRefusalSources, choices, parts, shownAt: latest(shownSources), completedAt: latest(completedSources),
        shownSources, completedSources,
    };
    if (m.responseStageSteps) {
        const expected = new Map(resolved.map(({ item, reply }) => [reply.pos,
            requestMaterialTraceKey(item, scope.context.byPos.get(item.proposedAt.pos)?.speaker)]));
        const staged = m.responseStageSteps.filter(step => expected.get(step.pos) === step.why).map(step => step.pos);
        fact.responseStagedAt = staged.length ? Math.max(...staged) : null;
    }
    const versionOfSources = sources => sources.map(({ sid, ...source }) => source);
    const signature = digestOf([m.version, m.requestWithdrawn, proofVersions,
        parts.map(({ receivedPos, receiptOrder }) => [receivedPos, receiptOrder]), legacyRefusalSources,
        versionOfSources(shownSources), versionOfSources(completedSources),
        resolved.map(({ row, reply, item }) => [item.proof, row.choice, row.revision, row.event, floorVersion(reply)]),
        index.linked(m.id).map(menuRecordVersion),
        legacy.map(({ target, refusal }) => [target.id, menuRecordVersion(byRecord.get(refusal.id))])]);
    return { fact, signature, acceptedOverrides };
}

// 同一批同时保留供简报在途检查的摘要。它不随事实对象或正文一起序列化。
const factReads = new WeakMap();
export function readResponseFacts(store, records, chatKey, { through = Infinity, menuIds = null, includeStaged = false } = {}) {
    const facts = new Map(), signatures = new Map(), acceptedOverrides = new Map();
    const filter = menuIds == null ? null : new Set(menuIds);
    factReads.set(facts, { store, records, chatKey, through, filter, signatures, acceptedOverrides });
    if (filter?.size === 0 || !store.responseMenuHistory) return facts;
    const menus = store.responseMenuHistory(chatKey, { through, includeStaged });
    const scope = requestResponseScope(store, records, chatKey, through, menus);
    if (!scope || !menus.length) return facts;
    const candidates = Map.groupBy(scope.candidates, c => c.menu);
    const resolved = Map.groupBy(scope.resolved.sort((a, b) => a.reply.pos - b.reply.pos), r => r.item.menu);
    const messages = scope.context.messages.filter(m => !m.hidden);
    const currentRecords = currentMenuRecords({ visible: store.menuEvidenceRecords(chatKey, { through }), messages, through });
    const index = menuEvidenceIndex(currentRecords);
    const visible = records?.visible?.(chatKey, { through }) ?? [];
    const legacyByMenu = Map.groupBy(visible.filter(r => r.refused_by?.length), r => r.matter?.menu);
    const itemsByInstance = new Map(scope.items.map(item => [item.instance, item]));
    const context = { messages, index, itemsByInstance };
    const refusals = refusalState(store, records, chatKey, { through });
    for (const m of menus) {
        if (filter && !filter.has(m.id)) continue;
        const { fact, signature, acceptedOverrides: overridden } = addMenuFacts(m, scope, candidates.get(m.id) ?? [], resolved.get(m.id) ?? [], context, legacyByMenu.get(m.id) ?? []);
        facts.set(m.id, fact);
        const held = [refusals.hold(m.id), ...fact.parts.map(part => refusals.hold(m.id, part.part))];
        signatures.set(m.id, held[0] ? digestOf([signature, held]) : signature);
        for (const { target, refusal } of overridden) {
            if (!acceptedOverrides.has(target.id)) acceptedOverrides.set(target.id, new Set());
            acceptedOverrides.get(target.id).add(refusal.id);
        }
    }
    return facts;
}

export function acceptedLegacyOverrides(store, records, chatKey, { through, menuIds }) {
    const facts = readResponseFacts(store, records, chatKey, { through, menuIds });
    return factReads.get(facts).acceptedOverrides;
}

const edgeOf = (store, chatKey, through) => {
    const history = store.historyOf(chatKey), pos = Math.max(-1, Math.min(through, history.last));
    const edge = store.currentMessages(chatKey).find(m => m.pos === pos);
    const anchor = edge ? { pos, sid: history.sidFor(pos, edge.fp), birth: requestFloorBirth(store, chatKey, edge),
        fp: edge.fp, sw: edge.sw, sentAt: edge.sent_at } : null;
    return { history, pos, anchor, edge };
};

export function responseBasis(store, records, chatKey, { through = Infinity, menuIds = [], facts = null } = {}) {
    const ids = menuIdsOf(menuIds), edge = edgeOf(store, chatKey, through);
    const read = factReads.get(facts);
    const reusable = read?.store === store && read.records === records && read.chatKey === chatKey
        && (read.through === edge.pos || read.through === through) && ids.every(id => !read.filter || read.filter.has(id));
    const { signatures } = reusable ? read : factReads.get(readResponseFacts(store, records, chatKey, { through: edge.pos, menuIds: ids }));
    return { version: 1, chatKey, through: edge.pos, menuIds: ids, anchor: edge.anchor,
        digest: digestOf(ids.map(id => [id, signatures.get(id) ?? null])) };
}

export function responseBasisLive(store, records, chatKey, basis) {
    if (basis?.version !== 1 || basis.chatKey !== chatKey || !Array.isArray(basis.menuIds)
        || !Number.isSafeInteger(basis.through) || basis.through < -1) return false;
    const { anchor, through } = basis;
    const { history, edge } = edgeOf(store, chatKey, through);
    if (through >= 0 && (!anchor || anchor.pos !== through || !edge || edge.sent_at !== anchor.sentAt || edge.sw !== anchor.sw
        || history.where({ ...anchor, origin: chatKey, anchor: 'text' }) !== through
        || !requestFloorBirthLive(store, chatKey, anchor, edge))) return false;
    if (through === -1 && anchor != null) return false;
    const fresh = responseBasis(store, records, chatKey, { through, menuIds: basis.menuIds });
    return fresh.digest === basis.digest;
}
