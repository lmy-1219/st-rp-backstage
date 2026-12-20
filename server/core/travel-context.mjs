import { movement } from './board.mjs';
import { namedTravelSubjectIn } from './event-groups.mjs';
import { qualifiedAt } from './leaving.mjs';
import { narrationOf } from './timeline.mjs';

const byPosition = (a, b) => a.row.pos - b.row.pos || a.row.id - b.row.id;
const currentPlace = place => String(place ?? '').trim();
export const sameTravelPlace = (a, b) => !!currentPlace(a) && currentPlace(a) === currentPlace(b);

// 调用者先按用途和接收者筛过。只按甲核准的来源承接同一项告知。
export function travelRelations(group, byId) {
    const evidence = group.members.flatMap(({ travel: proof, recordId, quote }) => {
        const row = byId.get(recordId);
        return proof?.recordId === recordId && row && !row.source_unknown && !row.guess && !row.fabricated
            ? [{ proof, row, quote }] : [];
    }).sort(byPosition);
    if (!evidence.length) return [];
    const visibleMembers = new Set(group.members.filter(({ recordId }) => {
        const row = byId.get(recordId);
        return row && !row.source_unknown && !row.guess && !row.fabricated;
    }).map(member => member.recordId));
    const active = new Map();
    for (const entry of evidence) {
        const { proof, row } = entry;
        if (!proof.requires?.every(id => visibleMembers.has(id) && byId.get(id).pos <= row.pos)) continue;
        if (proof.kind === 'notice') {
            active.set(row.id, { subject: proof.subject, notice: entry, relations: new Map(), entries: [], release: null });
            continue;
        }
        for (const id of proof.requires) {
            const state = active.get(id);
            if (state?.subject !== proof.subject) continue;
            state.entries.push(entry);
            if (proof.kind === 'released') state.release = entry;
            else if (proof.kind === 'together' || proof.kind === 'separated') state.relations.set(proof.actor, entry);
        }
    }
    return [...active.values()];
}

export function travelAt(state, place) {
    if (state.release) return [];
    return [...state.relations.values()].filter(({ proof }) =>
        proof.kind === 'together' && sameTravelPlace(proof.place, place));
}

const author = message => message.is_user ? 'user' : message.speaker;
// 问路与具体行动只用来判这轮是否用得上。同行、地点和限制取已有事实。
const routeTopic = /[哪何][^，。！？?]*(?:路|方向)|[往朝][^，。！？?]*哪[^，。！？?]*走|路线|绕[行道]/u;
const changesPath = /[转拐绕][进出]/u;

function routeUse(text) {
    if (/[？?]/u.test(text) && (routeTopic.test(text) || changesPath.test(text))) return true;
    const narration = narrationOf(text);
    const change = changesPath.exec(narration);
    return !!(change && !qualifiedAt(narration, change.index)) || (/[往朝]/u.test(narration) && !!movement(text));
}
const words = new Intl.Segmenter('zh', { granularity: 'word' });

function namesAnotherSubject(text, subject) {
    // 同名是称名，不把明确说成另一支的对象接到这条关系上。
    const other = /(?:另|别)(?:一[\p{Script=Han}])?(?:同名)?的?\s*$/u;
    if (text.split(subject).slice(0, -1).some(prefix => other.test(prefix))) return true;
    const head = [...words.segment(subject)].filter(part => part.isWordLike).at(-1)?.segment;
    return head && head !== subject && [...words.segment(text)].some(part => part.segment === head)
        && !namedTravelSubjectIn(text, subject);
}

function switchesTravelMatter(text, group, state, groups) {
    if (namesAnotherSubject(text, state.subject)) return true;
    return groups.some(other => other.id !== group.id
        && (text.includes(other.object)
            || other.travel.some(({ subject }) => subject !== state.subject && namedTravelSubjectIn(text, subject))));
}

export function currentRouteGroup(groups, { travelTurn, travelPlace }) {
    if (!travelTurn) return null;
    const { messages, canRead } = travelTurn;
    const last = messages.at(-1);
    if (!last) return null;
    const query = String(last.text ?? '');
    const matches = groups.filter(group => group.travel.some(state => {
        if (switchesTravelMatter(query, group, state, groups)) return false;
        return travelAt(state, travelPlace).some(({ proof, row }) => {
            if (!proof.parties.includes(author(last))) return false;
            if (row.pos === last.pos) return true;
            if (!routeUse(query) && !query.includes(state.notice.proof.restriction)) return false;
            if (namedTravelSubjectIn(query, state.subject)) return true;
            const index = messages.findIndex(message => message.pos === row.pos);
            // 沿途见闻可以插在同一场商量之间。已换明确事项或失去共同上下文就不承接。
            return index >= 0 && messages.slice(index + 1, -1).every(message =>
                canRead(message) && proof.parties.includes(author(message))
                && !switchesTravelMatter(String(message.text ?? ''), group, state, groups));
        });
    }));
    return matches.length === 1 ? matches[0] : null;
}
