import { createHash } from 'node:crypto';
import { isPrivate, visibleTo } from './visibility.mjs';
import { messageBasis, sourceIndex } from './source-basis.mjs';
import { presenceOpts } from './landing.mjs';
import { arrangementHistoryIds, arrangementSupplyRows } from './arrangement-material.mjs';
import { candidateArrangementMaterial, eventMaterialView, slotEventMaterials, planEventMaterials } from './event-material.mjs';

export function eventGroupVersion(groups, recentUser, recent, present, arrangements = [], withdrawals = []) {
    if (!groups?.length) return '';
    const basis = groups.map(g => [g.id, g.object, g.originId,
        g.members.map(m => m.requiresCondition ? [m.recordId, m.requiresCondition]
            : m.quotes ? [m.recordId, m.travel ?? null, m.quotes]
                : m.travel ? [m.recordId, m.travel] : m.recordId),
        ...(g.retellings?.length ? [g.retellings] : [])]);
    const version = createHash('sha1').update(JSON.stringify([basis, recentUser, recent, present, ...arrangements, ...withdrawals])).digest('hex');
    return ':event-group:' + version;
}

function arrangementInputs({ store, records, chatKey, through, messages, visible }, canReadRow, canReadMessage) {
    const arrangements = records.eventArrangements?.(chatKey, { through }) ?? [];
    const arrangementWithdrawals = records.eventArrangementWithdrawals?.(chatKey, { through }) ?? [];
    if (!arrangements.length && !arrangementWithdrawals.length) return { visible: visible.map(originalEventText) };
    const historyIds = new Set(arrangementHistoryIds(arrangements));
    const oldIds = new Set(arrangementWithdrawals.map(edge => edge.previousId));
    const originals = records.visible(chatKey, { all: true, through })
        .filter(row => (historyIds.has(row.id) || oldIds.has(row.id)) && canReadRow(row));
    const supplied = arrangementSupplyRows(visible, arrangementWithdrawals, originals);
    const arrangementHistory = originals.filter(row => historyIds.has(row.id)).map(originalEventText);
    const index = sourceIndex({ messages });
    const byPos = new Map(messages.map(message => [message.pos, message]));
    const canReadArrangementSource = basis => {
        const live = messageBasis(basis, index, through);
        const message = live.state === 'live' && byPos.get(live.pos);
        return message?.is_user && (basis.sid == null || message.sid === basis.sid)
            && store.sourceLive?.(chatKey, { ...message, exact: true }) && canReadMessage(message);
    };
    return { arrangements, arrangementHistory, arrangementWithdrawals, canReadArrangementSource, visible: supplied.map(originalEventText) };
}

export function slotEventContext(context, { turn, scene, guard, camera, faces, timeline, recall, visible, memberReaderKind, heardAt }) {
    const { store, records, chatKey, speaker, present, recentUser, groups } = context;
    const { confirmed, upto: messages, roster, sees: canSee } = turn;
    const last = messages.at(-1);
    if (!confirmed || !last?.sent_at || !canSee(last) || !store.sourceLive?.(chatKey, { ...last, exact: true })) return null;
    const through = last.pos;
    if (!store.recordKnowledgeFor) return null;
    const userName = messages.findLast(m => m.is_user)?.name;
    const player = { name: userName, avatar: 'user' };
    const person = roster.find(p => p.avatar === speaker);
    if (!camera && (!person || person.disabled || memberReaderKind(speaker) !== 'card'
        || scene.stance.status === 'absent' || (scene.stance.status === 'remote' && !isPrivate(last)))) return null;
    const readers = camera ? [player, ...faces()] : [person];
    const readable = message => !message.hidden && readers.every(viewer => visibleTo({ message, viewer, roster, userName }));
    if (readers.some(reader => !reader.name) || !readable(last)) return null;
    const knows = readers.map(({ avatar, name }) => store.recordKnowledgeFor({ chatKey, avatar, kind: memberReaderKind(avatar) },
        { speakerName: name, through, projected: true }));
    const byPos = new Map(messages.map(message => [message.pos, message]));
    const canReadRow = r => {
        if (r.source_unknown || !guard.keep(r) || !knows.every(read => read(r).allow)) return false;
        const source = byPos.get(r.pos);
        return source && readable(source);
    };
    const allowed = visible(through).filter(canReadRow);
    const canReadConsent = message => {
        if (!readable(message)) return false;
        if (isPrivate(message)) return true;
        // 没有区间的正常单聊仍由在场主件识别唯一单聊卡。群聊不从当前读者补认过去的听众。
        const chat = !heardAt && store.requireChat(chatKey);
        const solo = chat && !chat.group_id && chat.anchors == null
            && presenceOpts(messages, { group: false, members: JSON.parse(chat.members ?? '[]') }).solo;
        return readers.every(({ avatar }) => avatar === player.avatar
            || (heardAt ? heardAt(avatar, message.pos) : avatar === solo));
    };
    const supply = arrangementInputs({ store, records, chatKey, through, messages, visible: allowed }, canReadRow, canReadConsent);
    if (!supply.visible.length && !supply.arrangements?.length) return null;
    const queryText = String(last.text ?? '').slice(-4000);
    const useRecall = queryText.trim() === recentUser?.trim() && !camera;
    const material = { store, records, chatKey, through, messages, groups, ...supply,
        userName, cast: roster, speaker, speakerName: camera ? userName : person.name, present, camera,
        relation: context.relation, same: context.same, history: store.historyOf?.(chatKey),
        travelPlace: scene.board?.camera?.place,
        travelTurn: { messages, canRead: message => readable(message) && store.sourceLive(chatKey, { ...message, exact: true }) },
        timeline: timeline(messages), readStates: context.readStates, queryText, actionPos: through,
        queryScope: recall(queryText) ? 'recall' : 'now',
        recent: [queryText], recentUser: useRecall ? recentUser : '',
        queryKeys: useRecall ? context.queryKeys : [], sense: useRecall ? context.sense : null };
    return { material, view: eventMaterialView(material) };
}

export function slotEventsFromContext(prepared) {
    return prepared ? slotEventMaterials(prepared.material, prepared.view) : [];
}

export function slotEvents(context, guards) {
    return slotEventsFromContext(slotEventContext(context, guards));
}

export function slotCandidateArrangementFromContext(prepared, { recordId }) {
    return prepared ? candidateArrangementMaterial(prepared.material, recordId, prepared.view) : null;
}

export function slotCandidateArrangement(context, guards, candidate) {
    return slotCandidateArrangementFromContext(slotEventContext(context, guards), candidate);
}

export function planEvents({ store, records, chatKey, context, through, nodeStart, relation, same, readStates, travelPlace }) {
    const groups = records.eventGroups?.(chatKey, { through });
    if (!groups?.length) return {};
    const messages = context.messages ?? [];
    const byPos = new Map(messages.map(message => [message.pos, message]));
    const supply = arrangementInputs({ store, records, chatKey, through, messages, visible: context.visible },
        row => !row.source_unknown && byPos.has(row.pos) && !byPos.get(row.pos).hidden, () => true);
    return planEventMaterials({ ...context, store, records, chatKey, through, groups, nodeStart, travelPlace, ...supply,
        cast: context.roster, relation, same, readStates, history: store.historyOf?.(chatKey) });
}

// visible 已完成更正和来源核验；原正文避免把链接扩写误算成该条自己的事实。
function originalEventText(record) {
    return record.raw_text == null || record.raw_text === record.text ? record : { ...record, text: record.raw_text };
}

export function eventSlotVariants(events) {
    const block = (event, material) => material?.lines.length
        ? { place: event.place, lines: material.lines, eventIds: material.ids,
            ...(material.minimumNeed ? { minimumNeed: material.minimumNeed } : {}),
            ...(material.missingActionBasis ? { missingActionBasis: true } : {}) }
        : null;
    return events.map(event => [block(event, event.full), block(event, event.core)].filter(Boolean)).filter(parts => parts.length);
}

// 逐字相同且带原号的事实才可共用已保留的位置。主管提醒和普通纲要仍按自身口径展示。
export function dedupEventLines(kept, recall, displayLines, isAction) {
    if (![...kept].some(p => p.eventIds)) return null;
    const seen = new Set(String(recall ?? '').split('\n'));
    for (const p of kept) if (isAction(p)) for (const line of displayLines.get(p)) seen.add(line);
    return new Map([...kept].filter(p => p.eventIds).map(p => [p, p.lines.filter(line => !seen.has(line))]));
}
