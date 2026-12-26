import { eventId, inspect, rowsFromChat } from './presence-events.mjs';
import { isCamera, speakerOf, inUse } from './sync.mjs';
import { sameText } from './source-valid.mjs';

const object = value => value != null && typeof value === 'object' && !Array.isArray(value);
const stamp = value => JSON.stringify(value, (_, v) => object(v)
    ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v);
const validId = id => typeof id === 'string' && id.trim() !== '';
const validSlot = slot => Number.isSafeInteger(slot) && slot >= 0;
const draft = m => stamp([speakerOf(m), m.mes, m.swipe_id, m.swipes, m.swipe_info, m.hidden, m.is_system, m.is_user, m.send_date]);
const keyMatches = (chat, { avatar, source, opKey }) => chat.flatMap((message, at) =>
    [message?.extra?.rpePresence ?? []].flat().filter(event => event?.avatar === avatar
        && event.source === source && event.opKey === opKey).map(event => ({ at, event })));

export function manualLeaveCardMatches({ characters, members, roster, card, who, resolved }) {
    const { avatar } = card;
    if (!avatar?.trim() || avatar.startsWith('face:') || isCamera(card) || resolved !== card) return false;
    const cards = (characters ?? []).filter(candidate => members.includes(candidate.avatar));
    const named = cards.filter(candidate => candidate.name === who);
    const matches = Array.isArray(roster) ? roster.filter(candidate => candidate?.avatar === avatar) : [];
    return named.length === 1 && named[0] === card && cards.filter(candidate => candidate.avatar === avatar).length === 1
        && members.filter(id => id === avatar).length === 1 && matches.length === 1 && matches[0].name === who
        && typeof matches[0].role === 'string' && inUse(matches[0]);
}

function idsOf(chat, field) {
    const seen = new Set();
    for (const message of chat) {
        const top = message?.[field], nested = message?.extra?.[field];
        if (top != null && nested != null && top !== nested) return null;
        const id = nested ?? top;
        if (id == null) continue;
        if (!validId(id) || seen.has(id)) return null;
        seen.add(id);
    }
    return seen;
}

function acceptedAt(chat, roster, match, generating = null) {
    const input = { chat, roster, generating };
    const { effective, projection } = inspect(input, match.at, match.event, { includeProjection: true });
    if (!effective) return false;
    const { byAvatar } = projection;
    const beforeLeave = byAvatar[match.event.avatar]?.changes.findLast(change => change.at + Number(change.boundary === 'after') <= match.at);
    return beforeLeave?.state !== 'absent';
}

const outcome = (stage, reason, status = 'uncovered') => ({ status, stage, reason });

// T169 第 1 组：手动离场只在第 at 楼记一条 manual-leave 事件（挂楼，D-418 补），不碰存下来的区间。
// 承载楼没有 swipe_id（玩家楼常见）时 sw 记 null；指纹照旧要对上（确认楼那条挂版读法会核）。读法见 presence-events.mjs 的 overlayManualLeaves。
const unslotted = m => !['swipe_id', 'swipes', 'swipe_info'].some(key => Object.hasOwn(m ?? {}, key));
export function writeLeaveEvent({ chat, avatar }, at, { roster, generating, newId, opKey = newId }) {
    const reject = reason => outcome('prepare', reason);
    const message = validSlot(at) ? chat[at] : null;
    if (!message) return reject('carrier-invalid');
    const row = rowsFromChat(chat, null, generating)[at], extra = message?.extra;
    const sw = validSlot(row?.swipe_id) && validSlot(message.swipe_id) ? row.swipe_id : unslotted(message) ? null : undefined;
    if (!row?.fp || row.hidden || row.is_system || row.revisionPending || sw === undefined
        || extra != null && !object(extra)) return reject('carrier-invalid');
    const sources = idsOf(chat, 'rpeSourceId');
    if (!sources) return reject('instance-id-conflict');   // 同号、顶层与 extra 相异、畸形号都拒（只认 rpeSourceId）
    const existing = extra?.rpeSourceId ?? message.rpeSourceId;
    const key = opKey(), sid = existing ?? newId();
    if (!validId(key) || !validId(sid) || existing == null && sources.has(sid)) return reject('instance-id-conflict');

    const carrier = { sid, fp: row.fp, sw, send_date: message.send_date ?? null };
    const event = { schema: 1, source: 'manual-leave', avatar, opKey: key, carrier,
        version: 1, action: 'leave', way: null, deps: [] };
    event.id = eventId(event);
    if (extra && Object.hasOwn(extra, 'rpePresence') && !Array.isArray(extra.rpePresence)) return reject('event-slot-invalid');
    const [prior, ...copies] = keyMatches(chat, event), replay = !!prior;
    if (prior && !Object.hasOwn(prior.event.carrier ?? {}, 'send_date')) delete carrier.send_date;
    if (replay && (prior.at !== at || copies.length || stamp(prior.event) !== stamp(event))) return reject('op-conflict');
    const candidate = chat.slice(), patch = {};
    if (!replay) {
        patch.rpePresence = { value: [...(extra?.rpePresence ?? []), event] };
        if (extra?.rpeSourceId == null) patch.rpeSourceId = { value: sid };
        for (const [key, descriptor] of Object.entries(patch)) {
            const old = extra && Object.getOwnPropertyDescriptor(extra, key);
            if (old ? !old.writable : extra && !Object.isExtensible(extra)) return reject('event-slot-invalid');
            if (!old) Object.assign(descriptor, { writable: true, enumerable: true, configurable: true });
        }
        candidate[at] = { ...message, extra: Object.defineProperties({ ...extra }, patch) };
    }
    if (!acceptedAt(candidate, roster, { at, event: prior?.event ?? event }, generating)) return reject(replay ? 'op-conflict' : 'presence-rejected');
    if (!replay) Object.defineProperties(message.extra ??= {}, patch);
    return { status: replay ? 'replay' : 'attached', event, replay };
}

// T169 第 2 组②：自动离场只记发生了什么——后台判出的离场（opKey＝后台事件编号）挂在推出它的那一楼上，挂版（D-418 补）：
// 编号、指纹、稿位都对上才算；后台判它失效（undo）时同一条链上再记一版 undo。不存区间快照，不撤区间。读法见 presence-events.mjs。
// 返回 { status: 'attached'|'replay'|'stale'|'none', reason }；写不上返回 uncovered。
// undo 不看 at：按编号在整窗找这条链（核对在场时她可能挑了别的楼）。
const verdictChain = (m, avatar, opKey) => [m?.extra?.rpePresence ?? []].flat().filter(e => e?.source === 'message-verdict' && e.avatar === avatar && e.opKey === opKey);
export function writeVerdictLeave({ chat, avatar }, at, { opKey, action = 'leave', generating = null, newId }) {
    const reject = reason => outcome('prepare', reason);
    if (action === 'undo') at = chat.findIndex(m => verdictChain(m, avatar, opKey).length);
    if (action === 'undo' && at < 0) return { status: 'none' };
    const message = validSlot(at) ? chat[at] : null;
    if (!message || !validId(opKey) || !validId(avatar)) return reject('carrier-invalid');
    const extra = message.extra, list = extra?.rpePresence;
    if (extra != null && !object(extra) || list != null && !Array.isArray(list)) return reject('event-slot-invalid');
    const last = verdictChain(message, avatar, opKey).reduce((a, b) => (b.version > (a?.version ?? 0) ? b : a), null);
    if (action === 'undo' && last.action === 'undo') return { status: 'none' };
    if (last && last.action === action) return { status: 'replay', event: last };
    const row = rowsFromChat(chat, null, generating)[at];
    const sw = validSlot(message.swipe_id) && row?.swipe_id === message.swipe_id ? message.swipe_id : unslotted(message) ? null : undefined;
    if (!row?.fp || row.hidden || row.is_system || row.revisionPending || sw === undefined) return action === 'undo' ? { status: 'stale' } : reject('carrier-invalid');
    if (last && (!sameText(last.carrier?.fp, row.fp) || last.carrier?.sw !== sw || last.carrier?.sid !== extra?.rpeSourceId)) return { status: 'stale' };   // 承载楼改过：读时已不认
    const sources = idsOf(chat, 'rpeSourceId');
    if (!sources) return reject('instance-id-conflict');
    const existing = extra?.rpeSourceId ?? message.rpeSourceId, sid = existing ?? newId();
    if (!validId(sid) || existing == null && sources.has(sid)) return reject('instance-id-conflict');
    const carrier = { sid, fp: row.fp, sw }, version = (last?.version ?? 0) + 1;
    const event = { schema: 1, source: 'message-verdict', avatar, opKey, carrier, version, action, way: null, deps: [{ ...carrier }],
        ...(action === 'undo' ? { targetVersion: last.version } : {}) };
    event.id = eventId(event);
    const target = message.extra ??= {};
    if (!Object.isExtensible(target)) return reject('event-slot-invalid');
    target.rpePresence = [...(list ?? []), event];
    if (target.rpeSourceId == null) target.rpeSourceId = sid;
    return { status: 'attached', event };
}

const idSlot = (obj, field) => [obj != null && Object.hasOwn(obj, field), obj?.[field]];
const openIds = (m, source = idSlot(m.extra, 'rpeSourceId')) =>
    stamp([source, idSlot(m, 'rpeSourceId')]);
const openColumn = 'rpePresenceOpen', columns = [openColumn, 'rpePresence'];
const draftShape = m => ['swipe_id', 'swipes', 'swipe_info'].map(key => Object.hasOwn(m, key));
const openDraft = (m, shape = draftShape(m)) => shape.join(',') + draft(m);
const plainExtra = extra => extra == null || object(extra) && [null, Object.prototype].includes(Object.getPrototypeOf(extra));

export function captureSegmentOpen(proof, anchor, segment, message, { generating, newId }) {
    const { chat, avatar, opKey, way } = proof, at = segment.from - 1;
    if (!validSlot(at) || at + 1 !== chat.length || !message || chat[at] !== message) return outcome('capture', 'boundary-invalid');
    if (Object.hasOwn(message, 'revisionPending')) return outcome('capture', 'carrier-invalid');
    const shape = draftShape(message), [hasSlot, hasSwipes, hasInfo] = shape;
    const { extra, swipe_id: slot, swipes, swipe_info: info } = message, originalSid = extra?.rpeSourceId;
    const [row] = rowsFromChat([message], null, generating);
    const unslotted = message.is_user === true && !hasSlot && !hasSwipes && !hasInfo;
    const invalidCarrier = () => outcome('capture', 'carrier-invalid');
    if (!row?.fp || row.hidden || row.is_system || row.revisionPending || !row.mes.trim()) return invalidCarrier();
    if (!unslotted) {
        if (!hasSlot || !validSlot(slot) || slot !== row.swipe_id) return invalidCarrier();
        if (Array.isArray(swipes) ? swipes[slot] !== message.mes : slot !== 0 || hasSwipes || hasInfo) return invalidCarrier();
        if (hasInfo && (!Array.isArray(info) || slot >= info.length)) return invalidCarrier();
    }
    if (originalSid == null && message.rpeSourceId != null) return outcome('capture', 'top-only-source-id');
    if (Object.hasOwn(extra ?? {}, 'rpeSourceId') && !validId(originalSid)) return outcome('capture', 'source-id-conflict');
    const event = { schema: 2, source: 'segment-open', avatar, opKey, id: null, version: 1, action: 'enter', way, deps: [],
        carrier: { sid: originalSid ?? newId(), fp: row.fp, sw: unslotted ? null : row.swipe_id } };
    if (!validId(event.carrier.sid) || !validId(opKey) || !validId(avatar) || !['当面', '电话', '消息'].includes(way)) return outcome('capture', 'intent-invalid');
    event.id = eventId(event);
    return { ...proof, at, anchor, segment, message, event, originalSid, ids: openIds(message), draft: openDraft(message, shape),
        sourceSlot: idSlot(extra, 'rpeSourceId'), boundary: stamp(segment), revision: stamp(anchor?.rpeManualRevision) };
}

export function segmentOpenFailure(capture, result, generating) {
    if (!capture?.standalone) {   // T169：手动 /进场不开段（standalone），只核载体楼
        if (result?.status === 'achieved') return 'already-open';
        if (!capture || result?.status !== 'applied' || result.segment !== capture.segment) return 'open-unconfirmed';
        const { metadata, chatKey, avatar, at, anchor, segment } = capture;
        if (metadata.rp_emergence?.chatKey !== chatKey || metadata.contextIsolation?.anchors?.[avatar] !== anchor
            || !Array.isArray(anchor.segments) || !anchor.segments.includes(segment)
            || segment.to !== null || segment.from !== at + 1 || anchor.segments.filter(s => s && s.to == null).length !== 1
            || stamp(segment) !== capture.boundary || stamp(anchor.rpeManualRevision) !== capture.revision) return 'segment-changed';
    }
    const { chat, at, message } = capture;
    if (chat[at] !== message) return 'carrier-moved';
    if (Object.hasOwn(message, 'revisionPending')) return 'carrier-invalid';
    if (!plainExtra(message.extra)) return 'event-slot-invalid';
    if (openDraft(message) !== capture.draft) return 'carrier-changed';
    if (generating?.message === message || generating?.active && chat.length === at + 1 && !message.is_user) return 'carrier-invalid';
}

export function writeSegmentOpen(capture, { result, roster, generating, publicationFailure }) {
    const reject = reason => outcome('prepare', reason);
    const failure = segmentOpenFailure(capture, result, generating);
    if (failure) return reject(failure);
    const { chat, at, message, event, originalSid, ids } = capture, { sid } = event.carrier;
    const { extra } = message, records = extra?.[openColumn];
    if ((records !== undefined || Object.hasOwn(extra ?? {}, openColumn)) && !Array.isArray(records)) return reject('event-slot-invalid');
    const sources = new Set();
    const idSets = [['rpeSourceId', sources]];
    let prior, otherRef;
    for (const [i, row] of chat.entries()) {
        if (row === message && i !== at) return reject('carrier-duplicated');
        const extra = row?.extra;
        for (const [field, used] of idSets) {
            const [hasTop, top] = idSlot(row, field), [hasNested, nested] = idSlot(extra, field);
            if (!hasTop && !hasNested) continue;
            const id = hasNested ? nested : top;
            if (!validId(id) || hasTop && top !== id || used.has(id)) return reject('source-id-conflict');
            used.add(id);
        }
        for (const column of columns) {
            const records = extra?.[column];
            if (records == null) continue;
            for (const record of Array.isArray(records) ? records : [records]) {
                if (record?.id === event.id || record?.avatar === event.avatar && record.source === event.source && record.opKey === event.opKey) {
                    if (prior || i !== at || column !== openColumn || stamp(record) !== stamp(event)) return reject('op-conflict');
                    prior = record;
                } else if (originalSid == null && (record?.carrier?.sid === sid || [record?.deps ?? []].flat().some(ref => ref?.sid === sid))) otherRef = true;
            }
        }
    }
    const installed = prior && originalSid == null && extra?.rpeSourceId === sid;
    if (openIds(message, installed ? capture.sourceSlot : undefined) !== ids) return reject('carrier-id-changed');
    if (originalSid == null && (sources.has(sid) && !installed || otherRef)) return reject('source-id-collision');

    const nextExtra = prior ? extra : Object.create(Object.getPrototypeOf(extra ?? {}), Object.getOwnPropertyDescriptors(extra ?? {}));
    if (!prior) {
        if ('extra' in message && !Object.hasOwn(message, 'extra')) return reject('event-slot-invalid');
        if (extra && !Object.isExtensible(extra)) Object.preventExtensions(nextExtra);
        if (!Reflect.set(nextExtra, openColumn, [...(records ?? []), event])) return reject('event-slot-invalid');
        if (originalSid == null && !Reflect.set(nextExtra, 'rpeSourceId', sid)) return reject('event-slot-invalid');
    }
    const candidate = prior ? chat : chat.with(at, { ...message, extra: nextExtra });
    const checked = inspect({ chat: candidate, roster, generating }, at, prior ?? event, { prepared: true });
    if (!checked.effective) return reject(checked.ok ? 'presence-ineffective' : 'presence-rejected');
    const ineligible = publicationFailure?.();
    if (ineligible) return reject(ineligible);
    if (!prior && !Reflect.set(message, 'extra', nextExtra)) return reject('event-slot-invalid');
    return prior ? outcome('prepare', 'exact-replay', 'replay') : { status: 'attached' };
}

// T169 第 2 组（二）：手动 /进场只在当时最后一楼挂一条 segment-open 事件（挂楼，D-418 补），不碰存下来的区间。
// 复用门那条的捕获和核验，只是不要开段结果（standalone）。读法见 presence-events.mjs 的 overlayManualLeaves（进场从下一楼起在）。
export function writeEnterEvent({ chat, avatar, way, dialed = false }, { roster, generating, newId }) {
    // dialed：电话按钮拨出的。记在 opKey 前缀上，读时投影成区间的 dialed（T273）
    const at = chat.length - 1, opKey = dialed ? `dial:${dialed === 'private' ? 'private:' : ''}${newId()}` : newId();
    const capture = captureSegmentOpen({ chat, avatar, opKey, way }, null, { from: at + 1 }, chat[at], { generating, newId });
    if (capture.status) return capture;
    const result = writeSegmentOpen({ ...capture, standalone: true }, { roster, generating });
    return result.status === 'attached' ? { status: 'attached', at, event: capture.event } : result;
}
// 进场没走完（同步失败、后台没确认）时摘掉刚挂、还没保存过的那条：只在内存里退这一步，和以前 finally 把区间还原成 before 同一回事，不记账
export function dropEnterEvent(chat, { at, event }) {
    const extra = chat[at]?.extra, list = extra?.rpePresenceOpen;
    if (!Array.isArray(list) || !list.includes(event)) return false;
    if (list.length === 1) delete extra.rpePresenceOpen; else extra.rpePresenceOpen = list.filter(e => e !== event);
    return true;
}
// T169 ③：自动准备只记发生了什么——发令前在触发楼（进场那一楼的前一楼）挂一条 segment-open 进场，opKey＝后台执行编号，读时从下一楼起在（同手动进场）。
// 不开段、不记段指纹；这条还算不算由后台对账答（presence.mjs registerPreparationOverlay，只在内存）。同一执行重试时认已有的那条。
export function writePreparationOpen({ chat, avatar, way }, at, { opKey, generating = null, newId }) {
    const reject = reason => outcome('prepare', reason), message = validSlot(at) ? chat[at] : null;
    if (!message || !validId(opKey) || !validId(avatar) || !['当面', '电话', '消息'].includes(way)) return reject('carrier-invalid');
    const extra = message.extra, list = extra?.[openColumn];
    if (extra != null && !object(extra) || list != null && !Array.isArray(list)) return reject('event-slot-invalid');
    const prior = list?.find(e => e?.source === 'segment-open' && e.avatar === avatar && e.opKey === opKey);
    if (prior) return { status: 'replay', at, event: prior };
    const row = rowsFromChat(chat, null, generating)[at];
    const sw = validSlot(message.swipe_id) && row?.swipe_id === message.swipe_id ? message.swipe_id : unslotted(message) ? null : undefined;
    if (!row?.fp || row.hidden || row.is_system || row.revisionPending || sw === undefined) return reject('carrier-invalid');
    const sources = idsOf(chat, 'rpeSourceId'), existing = extra?.rpeSourceId ?? message.rpeSourceId, sid = existing ?? newId();
    if (!sources || !validId(sid) || existing == null && sources.has(sid)) return reject('instance-id-conflict');
    const event = { schema: 2, source: 'segment-open', avatar, opKey, id: null, version: 1, action: 'enter', way, deps: [], carrier: { sid, fp: row.fp, sw } };
    event.id = eventId(event);
    const target = message.extra ??= {};
    if (!Object.isExtensible(target)) return reject('event-slot-invalid');
    target[openColumn] = [...(list ?? []), event];
    target.rpeSourceId ??= sid;
    return { status: 'attached', at, event };
}

export function segmentOpenArrivalFailure(got, remote, { avatar, chatKey, mode, way, bucket }) {
    if (!object(got) || got.skipped) return 'arrive-unconfirmed';
    const channel = mode === 'come' ? null : way === '电话' ? 'phone' : 'message';
    const actual = remote == null ? null : remote.avatar === avatar && remote.chatKey === chatKey
        ? ({ 打电话: 'phone', 发消息: 'message' })[remote.how] : undefined;
    const basis = got.source_basis;
    const dependent = [basis?.deps, got.deps].some(deps => deps != null && (!Array.isArray(deps) || deps.length));
    if (dependent || basis?.handoff || basis?.sourceStep || basis?.playerRequest || basis?.delivery || basis?.factBasis
        || got.sourceStep || got.sent || got.factBasis || basis != null && !object(basis)) return 'dependent-arrival';
    if (actual !== channel || ('mode' in got && got.mode !== mode) || ('channel' in got && got.channel !== channel)
        || ('way' in got && got.way !== way && !(mode === 'come' && ['上门', bucket].includes(got.way)))) return 'way-conflict';
}
