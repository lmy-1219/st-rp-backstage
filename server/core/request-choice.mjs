import { createHash } from 'node:crypto';
import { sameText } from '../extension/source-valid.mjs';
import { editableRequestScope, hasConfirmedBranch, requestScope, storedChoices } from './request-evidence.mjs';
import { readRequestMeta, validWords } from './request-source.mjs';
import { playStop } from './play-mode.mjs';

const prefixOf = chatKey => 'request_choice:' + chatKey;
const keyOf = (chatKey, sid) => `request_choice:${chatKey}:${sid}`;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const tokenOf = (chatKey, item) => digest([chatKey, item.instance, item.proof]);
export const requestMaterialTraceKey = (choice, avatar) =>
    `请求分项 ${choice.part + 1} ${digest([choice.version, choice.instance, avatar])}`;
const validChoice = choice => choice === 'accept' || choice === 'reject';
const available = (store, chatKey) => {
    const chat = store.requireChat(chatKey);
    return chat.enabled && hasConfirmedBranch(chat) && !playStop(store, chatKey);
};
const denied = () => ({ ok: false, reason: '所选请求或回复已变化' });
const projection = (chatKey, item, reply, row) => ({
    token: tokenOf(chatKey, item), sid: reply.sid, pos: reply.pos, choice: row.choice, revision: row.revision,
});

// 供后台按实际来源读取历史里仍有效的回应。
export function requestResponseScope(store, records, chatKey, through, menus) {
    if (!hasConfirmedBranch(store.requireChat(chatKey))) return null;
    return requestScope(store, records, chatKey, through, menus);
}

export function readRequestChoices(store, records, chatKey, { through = Infinity } = {}) {
    if (!hasConfirmedBranch(store.requireChat(chatKey))) return [];
    const { resolved } = editableRequestScope(store, records, chatKey, through);
    return resolved.sort((a, b) => a.reply.pos - b.reply.pos).map(({ item, row, reply }) => ({
        menu: item.menu, version: item.version, part: item.part, instance: item.instance,
        sid: reply.sid, pos: reply.pos, choice: row.choice, revision: row.revision,
    }));
}

const offerable = item => item.who && item.order !== undefined;

export function requestChoicesFor(store, records, chatKey) {
    if (!available(store, chatKey)) return { chatKey, offers: [], choices: [] };
    const { items, firstReply, reserved, resolved } = editableRequestScope(store, records, chatKey, Infinity);
    const offers = items.filter(item => offerable(item) && !firstReply(item) && !reserved.has(item.proof))
        .sort((a, b) => a.receivedPos - b.receivedPos || a.order - b.order)
        .map(item => ({ token: tokenOf(chatKey, item), who: item.who, pos: item.receivedPos, order: item.order }));
    const choices = resolved.sort((a, b) => a.reply.pos - b.reply.pos)
        .map(({ item, row, reply }) => projection(chatKey, item, reply, row));
    return { chatKey, offers, choices };
}

function appendChoice(store, chatKey, row) {
    const sid = row.source.sid;
    const rows = readRequestMeta(store.getRawMeta(keyOf(chatKey, sid)), []);
    const event = Number(store.logEvent(chatKey, 'request_choice', null).lastInsertRowid);
    const next = { ...row, event };
    store.setMeta(keyOf(chatKey, sid), JSON.stringify([...rows, next]));
    return next;
}

export function requestChoiceSourcesBeforeSync(store, chatKey, sequence) {
    const chat = store.requireChat(chatKey);
    if (!chat.parent_key && !store.db.prepare('select 1 from meta where key >= ? and key < ? limit 1')
        .get(prefixOf(chatKey) + ':', prefixOf(chatKey) + ';')) return [];
    const history = store.historyOf(chatKey);
    const locate = source => {
        const pos = history.where({ ...source, anchor: 'floor' });
        return pos == null ? null : { pos };
    };
    const liveIds = new Set(sequence.map(m => m.i));
    return [...storedChoices(store, history, locate).values()].flatMap(({ row, reply }) =>
        reply && !liveIds.has(row.source.sid) ? [{ ...row, source: { ...row.source, origin: chatKey, pos: reply.pos }, retired: true }] : []);
}

// 正式同步观察到玩家原楼消失才撤回。保留同步前实际楼位，旧编号回放也不能恢复选择。
export function retireMissingRequestChoices(store, chatKey, removed) {
    if (!removed.length) return;
    store.db.exec('begin immediate');
    try {
        for (const row of removed) appendChoice(store, chatKey, row);
        store.db.exec('commit');
    } catch (error) {
        store.db.exec('rollback');
        throw error;
    }
}

export function recordRequestChoice(store, records, { chatKey, token, sid, pos, fp, choice, revision }) {
    if (!validChoice(choice) || !Number.isSafeInteger(revision) || revision < 0 || !validWords(sid)) return denied();
    // 一个事务内重核当前序列、修订号及分支，再追加选择。
    store.db.exec('begin immediate');
    try {
        const result = writeChoice();
        store.db.exec('commit');
        return result;
    } catch (error) {
        store.db.exec('rollback');
        throw error;
    }

    function writeChoice() {
        if (!available(store, chatKey)) return denied();
        const scope = editableRequestScope(store, records, chatKey, Infinity);
        const reply = scope.context.byPos.get(pos);
        const source = scope.context.playerFloor(reply);
        if (!source || source.sid !== sid || !sameText(fp, reply.fp)) return denied();
        const previous = scope.choices.get(sid)?.row;
        const item = previous
            ? scope.resolved.find(entry => entry.reply === reply && tokenOf(chatKey, entry.item) === token)?.item
            : scope.items.find(item => tokenOf(chatKey, item) === token);
        if (!item || scope.firstReply(item) !== reply || reply.pos <= item.receivedPos) return denied();
        if (previous?.proof === item.proof && previous.choice === choice && previous.revision === revision + 1)
            return { ok: true, ...projection(chatKey, item, reply, previous) };
        if (previous && (previous.proof !== item.proof || previous.revision !== revision)) return denied();
        if (!previous && (revision !== 0 || scope.reserved.has(item.proof)
            || scope.players.at(-1) !== reply || !offerable(item))) return denied();
        if (previous?.choice === choice) return { ok: true, ...projection(chatKey, item, reply, previous) };
        const row = appendChoice(store, chatKey, { source, proof: item.proof, choice, revision: revision + 1 });
        return { ok: true, ...projection(chatKey, item, reply, row) };
    }
}
