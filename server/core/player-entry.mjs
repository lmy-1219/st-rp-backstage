import { resolveIdentity, sameIdentity } from './cast.mjs';
import { confirmedContacts, contactContext } from './contact-verdict.mjs';
import { menuSource } from './menu-evidence.mjs';
import { messageIn, sameSource } from '../extension/source-valid.mjs';

const CONTACT = new Set(['电话', '消息', '上门']);
const PLAYER_ROLES = new Set(['玩家', '主角']);
const text = value => typeof value === 'string' ? value.trim() : '';
const isContact = action => action?.purpose === '联系' && CONTACT.has(action.way);

function contactTargetOf({ eligible }, name) {
    const named = resolveIdentity(eligible, name);
    if (named.status !== 'unmatched') return named.person;
    const aliases = eligible.filter(person => person.aliases.includes(name));
    return aliases.length === 1 ? aliases[0] : null;
}

export function contactTargetFor(store, chatKey) {
    let scope;
    return name => contactTargetOf(scope ??= contactContext(store, chatKey), name);
}

export function entryPlayerAt(messages, through = Infinity) {
    return text(messages.findLast(m => m.pos <= through && m.is_user && !m.hidden)?.name) || null;
}

export function parsePlayerEntry(start, { player, contactTarget, sourcePlayer }) {
    if (start?.唯一入口 === '未核') return { actionUnverified: true };
    if (start?.唯一入口 !== '玩家主动') return null;
    const actions = Array.isArray(start.主动行动) ? start.主动行动.map(raw => {
        const actor = text(raw?.谁), target = text(raw?.对象), way = text(raw?.方式), purpose = text(raw?.目的);
        if ((!PLAYER_ROLES.has(actor) && !player.includes(actor)) || !target || !way || !purpose) return null;
        const action = { actor: PLAYER_ROLES.has(actor) ? '玩家' : actor, target, way, purpose };
        if (purpose === '联系' && !isContact(action)) return null;
        if (isContact(action) && contactTarget) {
            const person = contactTarget(target);
            return person?.avatar ? { ...action, target: person.name, targetAvatar: person.avatar } : null;
        }
        return action;
    }) : [];
    if (!actions.length || actions.some(action => !action)) return { onlyPlayer: true, actionUnverified: true };
    return { onlyPlayer: true, action: actions[0], ...(actions.length > 1 ? { actions } : {}),
        ...(sourcePlayer ? { playerName: sourcePlayer() } : {}) };
}

export function playerEntryAction(item, { actionFor } = {}, through = Infinity) {
    const actions = item.access.actions ?? [item.access.action];
    if (!actions.length || !actions.every(isContact)) return null;
    const facts = actions.map(action => actionFor?.(item, action, through));
    if (facts.some((fact, i) => fact?.kind !== '联系' || fact.pos > through || fact.way !== actions[i].way
        || (actions[i].targetAvatar && !sameIdentity(fact, { avatar: actions[i].targetAvatar })))) return null;
    return facts.reduce((last, fact) => fact.pos >= last.pos ? fact : last);
}

function inAdoptedScope(scoped, adopted) {
    return !!scoped && !scoped.hidden && scoped.is_user === adopted.is_user
        && sameIdentity({ avatar: scoped.speaker }, { avatar: adopted.speaker })
        && !!resolveIdentity([adopted], scoped.name).person
        && sameSource(scoped, adopted) && scoped.sw === adopted.sw
        && String(scoped.sent_at ?? '') === String(adopted.sent_at ?? '');
}

export function contactEntryContext(store, chatKey, { messages } = {}) {
    let scope, scoped, playerName, possible;
    let checkedFrom = Infinity;
    const facts = [];
    function actionFor(item, action = item.access?.action, through = Infinity) {
        if (item.access?.onlyPlayer !== true || item.access.actionUnverified || !isContact(action) || !action.targetAvatar
            || typeof store.requireChat !== 'function' || typeof store.getCast !== 'function') return null;
        scope ??= contactContext(store, chatKey);
        scoped ??= messages ?? scope.messages;
        const source = menuSource(item);
        if (!source) return null;
        if (source.pos === -1) {
            if (source.fp != null) return null;
        } else {
            const readerSource = messageIn(scoped, source);
            const adoptedSource = messageIn(scope.messages, source);
            if (!adoptedSource || !inAdoptedScope(readerSource, adoptedSource)) return null;
        }
        const target = contactTargetOf(scope, action.target);
        if (!sameIdentity(target, { avatar: action.targetAvatar })) return null;
        if (!possible) {
            const byPos = new Map(scoped.map(m => [m.pos, m]));
            possible = scope.messages.filter(m => m.is_user && !m.hidden && inAdoptedScope(byPos.get(m.pos), m));
            playerName = entryPlayerAt(possible);
        }
        const sourcePlayer = entryPlayerAt(possible, source.pos);
        const boundPlayer = Object.hasOwn(item.access, 'playerName') ? item.access.playerName : sourcePlayer;
        if (!boundPlayer || playerName !== boundPlayer || sourcePlayer !== boundPlayer
            || (!PLAYER_ROLES.has(action.actor) && action.actor !== boundPlayer)) return null;
        if (source.pos < checkedFrom) {
            const player = [{ name: playerName, avatar: 'user' }];
            const owned = possible.filter(m => m.pos > source.pos && m.pos <= checkedFrom && !!resolveIdentity(player, m.name).person);
            facts.unshift(...confirmedContacts(store, chatKey, owned, { phase: 'fact' }));
            checkedFrom = source.pos;
        }
        const hit = facts.findLast(proof => proof.pos > source.pos && proof.pos <= through && sameIdentity(proof, target) && proof.way === action.way);
        return hit ? { ...hit, kind: '联系', actor: playerName, target: target.name, targetAvatar: target.avatar,
            purpose: action.purpose, quote: hit.evidence.text } : null;
    }
    return { actionFor };
}
