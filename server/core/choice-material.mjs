import { menuEvidenceVersion } from './menu-evidence.mjs';
import { readResponseFacts } from './response-facts.mjs';
import { requestMaterialTraceKey } from './request-choice.mjs';
import { sameText } from '../extension/source-valid.mjs';

export function turnRequestChoice(store, records, chatKey, messages, anchor, menuIds) {
    if (!records || !store.menuResponseParts) return null;
    const edge = messages.at(-1);
    const match = /^(\d+):(.+)$/.exec(anchor ?? '');
    if (!edge || (anchor && (!match || edge.pos !== Number(match[1]) - 1 || !sameText(edge.fp, match[2])))) return null;
    const player = messages.findLast(m => m.is_user && !m.hidden);
    if (!player?.sid) return null;
    const facts = readResponseFacts(store, records, chatKey, { through: edge.pos, menuIds });
    const choice = [...facts.values()].flatMap(fact => fact.choices).find(row => row.pos === player.pos && row.sid === player.sid);
    return choice && { choice, player };
}

export function choiceMaterial(store, { turn, menu, speaker, messages, knowsReply, refusalHold = () => false }) {
    const { choice, player } = turn;
    if (choice.choice !== 'accept' || !speaker || choice.menu !== menu.id || refusalHold(choice.menu, choice.part)
        || choice.version !== menuEvidenceVersion(menu) || !knowsReply(player)) return '';
    const at = choice.proposedAt;
    const proposal = at && messages.find(m => m.pos === at.pos && (at.sid == null || m.sid === at.sid)
        && (at.sw == null || m.sw === at.sw) && (at.sentAt == null || m.sent_at === at.sentAt));
    // 专属安排属于实际提出这项请求的卡。同场、同名、转述都不证明了解该安排。
    const owner = store.menuResponseOwner?.(menu.id);
    if (!proposal || proposal.is_user || proposal.speaker !== speaker || owner !== undefined && owner !== speaker) return '';
    const part = store.menuResponseParts(menu)?.[choice.part];
    return typeof part?.request === 'string' && part.request.trim() && part.content ? part.content : '';
}

export function recordChoiceMaterial(store, chatKey, { choice, avatar, speaker, at }) {
    const status = 'response_given';
    // 分项与采用稿各自对版。同楼重组、同一选择改回同意时复用已实际提供的记录。
    const why = requestMaterialTraceKey(choice, avatar);
    const prior = store.db.prepare(`select 1 from menu_log
        where chat_key = ? and item_id = ? and status = ? and pos = ? and fp = ? and sid is ? and why = ? limit 1`)
        .get(chatKey, choice.menu, status, at.pos, at.fp, at.sid ?? null, why);
    if (!prior) store.updateMenu(chatKey, choice.menu, { status, at, by: speaker, why });
}
