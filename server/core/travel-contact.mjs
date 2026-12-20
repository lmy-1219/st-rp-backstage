import { resolveIdentity } from './cast.mjs';
import { planTravelNoticeId } from './event-material.mjs';
import { namedTravelSubjectIn } from './event-groups.mjs';
import { activeRoster } from '../extension/sync.mjs';
import { travelEncounterNames, travelEncounterTargets } from './planner.mjs';
import { menuSource } from './menu-evidence.mjs';
import { setupKeyOfChat } from './setup-key.mjs';
import { memberReaderKind } from './store.mjs';
import { sameTravelPlace, travelRelations } from './travel-context.mjs';
import { messageIn } from '../extension/source-valid.mjs';

function noticeIdsInBrief(store, item) {
    // 简报原号只保留入场前提。告知撤回后，不能用它证明该告知仍有效或已经相遇。
    const notices = new Map();
    const brief = store.planById?.(item.plan_id)?.brief;
    for (const line of String(brief ?? '').split('\n')) {
        const subject = line.slice(line.indexOf('」') + 1).split('：', 3)[1];
        const id = planTravelNoticeId(line, subject);
        if (!Number.isInteger(id)) continue;
        if (!notices.has(subject)) notices.set(subject, new Set());
        notices.get(subject).add(id);
    }
    return notices;
}

function scopedNoticeIds(item, subject, original) {
    const cited = (item.conditions ?? []).filter(row => row.basis?.type === 'record'
        && namedTravelSubjectIn(row.condition, subject)).map(row => row.basis.id);
    return cited.length ? new Set(cited) : original.get(subject);
}

function latestContact(states, notice, actor) {
    return states.find(state => state.notice.proof.recordId === notice)?.entries.findLast(({ proof }) =>
        proof.actor === actor && ['met', 'together', 'separated'].includes(proof.kind))?.proof;
}

export function travelContactFor(store, records, chatKey, { menu, messages, anchor, board, place = board?.camera?.place, reader, readerName, camera = false }) {
    const requirements = new Map(menu.filter(item => !Object.hasOwn(item, 'travelContact'))
        .map(item => [item.id, travelEncounterTargets(item)]).filter(([, targets]) => targets.length));
    if (!requirements.size && !menu.some(item => Object.hasOwn(item, 'travelContact'))) return () => true;
    if (!records?.eventGroups) return item => !Object.hasOwn(item, 'travelContact');

    const through = anchor === 'start' ? -1 : messages.at(-1)?.pos ?? -1;
    const tip = /^(\d+):(.+)$/.exec(anchor ?? '');
    const anchored = !tip || !!messageIn(messages, { pos: Number(tip[1]) - 1, fp: tip[2] });
    const groups = records.eventGroups(chatKey, { through });
    const notices = new Map();
    for (const group of groups) {
        for (const { travel } of group.members) {
            if (travel?.kind !== 'notice') continue;
            if (!notices.has(travel.subject)) notices.set(travel.subject, []);
            notices.get(travel.subject).push({ group, proof: travel });
        }
    }
    const roster = activeRoster(store.getCast?.(setupKeyOfChat(store, store.requireChat(chatKey))) ?? []);
    const viewers = [{ avatar: camera ? 'user' : reader, name: readerName }];
    if (camera) viewers.push(...(board?.people ?? []).filter(person => person.avatar !== reader && person.status === 'present'));
    const readers = viewers.map(({ avatar, name }) => store.recordKnowledgeFor?.({ chatKey, avatar, kind: memberReaderKind(avatar) },
        { speakerName: name, through, projected: true }));
    let visible, known;
    const states = new Map();
    return item => {
        const contact = item.travelContact;
        if (Object.hasOwn(item, 'travelContact') && !contact) return false;
        let subject, basisIds;
        if (contact) {
            subject = contact.subject;
            basisIds = new Set([contact.noticeId]);
        } else {
            const targets = requirements.get(item.id);
            if (!targets) return true;
            const original = noticeIdsInBrief(store, item);
            const subjects = [...new Set([...notices.keys(), ...original.keys()])].filter(subject =>
                travelEncounterNames(targets, subject));
            if (!subjects.length) return true;
            if (subjects.length !== 1) return false;
            [subject] = subjects;
            basisIds = scopedNoticeIds(item, subject, original);
        }
        const source = menuSource(item);
        if (!anchored || (Number.isInteger(source?.pos) && source.pos > through)) return false;
        const bound = notices.get(subject) ?? [];
        const candidates = basisIds?.size ? bound.filter(({ proof }) => basisIds.has(proof.recordId)) : bound;
        const owner = resolveIdentity(roster, item.avatar ? { avatar: item.avatar } : { name: item.who }).person;
        const relevant = candidates.filter(({ proof }) => proof.parties.includes(owner?.avatar));
        if (!place || !owner || (contact && contact.actor !== owner.avatar) || relevant.length !== 1
            || (source?.fp && !messageIn(messages, source))
            || board?.people?.some(p => p.avatar === owner.avatar && p.status === 'remote')) return false;

        visible ??= new Map(records.visible(chatKey, { through }).map(row => [row.id, row]));
        known ??= new Map([...visible].filter(([, row]) => readers.every(read => read?.(row).allow)));
        const { group, proof } = relevant[0];
        if (!states.has(group.id)) states.set(group.id, {
            live: travelRelations(group, visible),
            known: travelRelations(group, known),
        });
        const scopes = states.get(group.id);
        const relation = latestContact(scopes.live, proof.recordId, owner.avatar);
        if (!relation || relation.kind === 'separated' || !sameTravelPlace(relation.place, place)) return false;
        if (relation.kind === 'met' && Number.isInteger(board?.camera?.since) && relation.pos < board.camera.since) return false;
        return latestContact(scopes.known, proof.recordId, owner.avatar)?.recordId === relation.recordId;
    };
}
