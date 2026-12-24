import { visOf } from './visibility.mjs';
import { resolveIdentity } from '../extension/sync.mjs';

export const noticeClaimKey = (chatKey, id) => `notice_claim:${chatKey}:${id}`;
export const noticeClaimRows = (getRawMeta, chatKey, id) => JSON.parse(getRawMeta(noticeClaimKey(chatKey, id)) ?? '[]');

export function noticeFloor(context, message, chatKey) {
    if (!message) return null;
    const ref = context.fromMessage(message);
    if (ref) return ref;
    if (message.sid || message.sw != null || !message.sent_at || message.hidden) return null;
    return { origin: chatKey, pos: message.pos, fp: message.fp, sentAt: message.sent_at,
        identity: message.is_user ? 'user' : message.speaker, name: message.name, tag: visOf(message), legacy: true };
}

export function locateNoticeFloor(context, ref) {
    if (!ref) return null;
    if (!ref.legacy) return context.locate(ref);
    const m = context.byPos.get(context.history.where({ ...ref, anchor: 'text' }));
    return m && m.sent_at === ref.sentAt && m.sw == null && !m.hidden
        && resolveIdentity([{ name: ref.name, avatar: ref.identity }], { name: m.name }).person?.avatar === (m.is_user ? 'user' : m.speaker)
        && JSON.stringify(visOf(m)) === JSON.stringify(ref.tag) ? m : null;
}

export function noticeDisapproves(getRawMeta, context, event, lead, pos, owner) {
    return context.history.keys.some(origin => noticeClaimRows(getRawMeta, origin, event).some(row => {
        if (row.item.lead !== lead || !['改期', '取消', '冲突'].includes(row.stance)) return false;
        const message = locateNoticeFloor(context, row.at);
        if (row.stance === '冲突') return message?.pos === pos && row.quote === message.text;
        return message && message.pos >= pos && row.quote === message.text
            && owner && (row.at.legacy ? row.at.identity === owner : context.initiator(message, owner, { verified: true }));
    }));
}
