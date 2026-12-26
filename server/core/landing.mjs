// 删消息就等于没发生过（方案 删消息等于没发生过，质量窗 → 主窗 10/9；用户 10/9："我希望我删消息的时候不用顾虑他的记忆现在到哪里了，
// 也不用到处找刚刚明明触发了的口袋为什么又接不上了"）。一条总规矩：后台推出来的、交给某人去演的，都挂在它真正写出来的那条消息上——
// 那条还在就算数，删了、换掉了就撤。这里是进场那份、"要联系"用掉的那一下、他后来自己进了场（enteredSince）；口袋那几步在 store.menuOf（pending），隔离区间在 liveAnchors。
// 题材无关。

import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { projectSource, sourceIndex, sourceMessage } from './source-basis.mjs';
import { sameIdentity, messageIsPerson, resolveIdentity, identityRoster } from './cast.mjs';
import { isCard } from '../extension/sync.mjs';
import { assertKnockReader } from './store.mjs';
import { cutBranchAnchors, presenceAt } from '../extension/presence.mjs';
import { sameSource, sameText, messageIn } from '../extension/source-valid.mjs';
const num = v => (Number.isFinite(Number(v)) ? Number(v) : null);
const scopeOf = (messages, entries) => [...entries.map(e => ({ name: e.who ?? e.name, avatar: e.avatar })),
    ...messages.filter(m => !m.is_user && /\.(png|webp|jpe?g|gif)$/i.test(m.speaker ?? '')).map(m => ({ name: m.name, avatar: m.speaker }))].filter(p => p.avatar && p.name);
const isHis = (m, e, roster = []) => messageIsPerson(m, resolveIdentity(roster, e).person ?? { ...e, name: e.who ?? e.name }, roster);

// 这次进场之后他那条回复：他进场以后、他下一次进场之前，第一条他开口的消息；没有就 null
function replyOf(e, messages, entries = []) {
    const at = num(e?.at);
    if (at == null) return null;
    const roster = scopeOf(messages, entries);
    const next = Math.min(Infinity, ...entries.filter(x => x !== e && isSame(x, e, roster) && num(x.at) > at).map(x => num(x.at)));
    return messages.find(m => m.pos >= at && m.pos < next && isHis(m, e, roster)) ?? null;
}
const isSame = (a, b, roster = []) => sameIdentity(a, b, roster);

// 隔离区间封上了、中间一条都没有（拉进来又移出去，他一句没说）：等于没进过场，也不算"刚走"
export const emptySegment = s => s?.to != null && num(s.to) != null && num(s?.from) != null && num(s.to) <= num(s.from);
// 这次进场开的那段（起点就是 at 的最后一段）封上了、他一句没说：用户 10/15——点了他发消息，前台没调成功，点头像让他说的那条对不上删了，
// 人移出去，进场记录还挂在进场前那条上，门上就再也不挂他了
const leftSilent = (e, anchors) => { const segs = (e?.avatar ? anchors?.[e.avatar]?.segments ?? [] : []).filter(s => num(s?.from) === num(e.at)); return segs.length > 0 && emptySegment(segs.at(-1)); };

// 新来源只认本次保存版本。旧的纯消息/人工区间仍保留各自契约。
// T150c：confirmFloor（确认楼）给了，at ≥ 确认楼的进场一律不算数（同 boardAt 口径）；不给就和以前一样
// 这次进场还算不算数，唯一一处实现（ASK-004）：'live' 有效、'dead' 作废、'unknown' 查不清（凭据缺失或对不上，不等于消息没了）。
// 只要「算不算数」的调用方问 === 'live'（T168 收口删了 arrivalLive 薄壳）。
// sourceLive 可以是布尔读口（假一律读成 dead）或三态读口（store.sourceStateFor）。旧进场那一楼的字只问主件 sameText。
export function arrivalState(e, messages, entries = [], anchors = null, sourceLive = null, phase = 'prepare', confirmFloor = null) {
    assertKnockReader(sourceLive, arrivalState);
    if (confirmFloor != null && num(e?.at) != null && num(e.at) >= num(confirmFloor)) return 'dead';
    // 明确的进场产物必须拿到当前窗口的完整结论；缺上下文不能自造无限分支，
    // unknown 也不能落回“后来本人说过话”。独立人工区间保留原契约。
    if (e?.source_basis || e?.recs?.length || e?.menus?.length) {
        const s = sourceLive?.(e, { through: messages.at(-1)?.pos ?? -1, phase });
        const state = s === true || s === 'live' ? 'live' : s === 'unknown' ? 'unknown' : 'dead';
        return state !== 'dead' && leftSilent(e, anchors) ? 'dead' : state;
    }
    const at = num(e?.at);
    if (at == null || !sameText(messages[at - 1]?.fp, e.fp)) return 'dead';   // 照旧按数组第 at-1 条（调用方可能给过滤过的列表），只问字
    if (replyOf(e, messages, entries)) return 'live';
    return messages.length <= at && !leftSilent(e, anchors) ? 'live' : 'dead';
}

const json = (v, fallback = null) => { try { return JSON.parse(v ?? 'null') ?? fallback; } catch { return fallback; } };
export function situationRecipientOf(name, { roster, members, principal, choices } = {}) {
    const people = [...new Map([...identityRoster(roster, { cardChoices: choices }), ...(members ?? [])]
        .filter(person => person?.avatar).map(person => [person.avatar, person])).values()];
    const cardInRoom = resolveIdentity(people, name, { members, identityChoices: choices });
    const result = cardInRoom.status === 'unmatched' && !choices?.[name] ? resolveIdentity(people, name) : cardInRoom;
    const avatar = result.person?.avatar;
    const realCard = isCard(result.person) || result.status === 'chosen' && isCard({ avatar });
    if (result.status === 'ambiguous' || choices?.[name] && !avatar || name === principal && realCard) return false;
    return name && name === principal ? 'user' : realCard ? avatar : null;
}

export const SITUATION_RECIPIENT = Symbol('situation recipient');

// 历史分支界限依次是本窗、父窗，再往上到各祖先窗。
export function situationReceiptBounds(db, limits) {
    const bounds = new Map();
    if (limits.size <= 1 || !db?.prepare("select 1 from sqlite_master where type = 'table' and name = 'events'").get()) return bounds;
    const branch = db.prepare("select id from events where chat_key = ? and kind = 'branch' order by id limit 1");
    let ceiling = Infinity;
    for (const origin of limits.keys()) {
        bounds.set(origin, ceiling);
        ceiling = Math.min(ceiling, branch.get(origin)?.id ?? Infinity);
    }
    return bounds;
}

export function situationReceiptIndex({ messages, limits, bounds = new Map() }) {
    const byPos = new Map(messages.map(message => [message.pos, message]));
    const bySid = Map.groupBy(messages.filter(message => message.sid), message => message.sid);
    return { byPos, bySid, limits, bounds };
}

export function situationTickReference(tick) {
    const basis = json(tick.time_basis);
    return { chatKey: tick.chat_key, pos: tick.anchor_pos, fp: tick.anchor_fp,
        sid: basis?.sid ?? null, sw: basis?.sw, sentAt: basis?.sentAt, eventFloor: basis?.eventFloor };
}

export function situationReceiptMessage(index, ref, through = Infinity, { exact = true } = {}) {
    const cut = index.limits.get(ref?.chatKey);
    if (cut == null || !Number.isInteger(ref.pos) || ref.pos < 0 || ref.pos >= cut) return null;
    const eventCeiling = index.bounds.get(ref.chatKey) ?? Infinity;
    if (ref.eventFloor !== undefined && (!Number.isSafeInteger(ref.eventFloor) || ref.eventFloor < 0 || ref.eventFloor >= eventCeiling)) return null;
    const numbered = ref.sid ? index.bySid.get(ref.sid) : null;
    const message = ref.sid ? (numbered?.length === 1 ? numbered[0] : null) : index.byPos.get(ref.pos);
    if (!message || message.hidden || message.pos >= cut || message.pos > through || !sameText(ref.fp, message.fp)) return null;
    if ((exact || ref.sw != null) && (message.sw ?? null) !== (ref.sw ?? null)) return null;
    if ((exact || ref.sentAt != null) && (message.sent_at ?? null) !== (ref.sentAt ?? null)) return null;
    return message;
}

// 存储适配器只取原始数据；判定交给纯模块，不回调 menuOf/visible/时间线。
const projections = new WeakMap();
const contexts = new WeakMap();
export function setSourceContext(db, context) { contexts.set(db, context); projections.delete(db); }
export function sourceProjection(db, chatKey) {
    const version = db.prepare('select total_changes() n, data_version from pragma_data_version').get();
    let cache = projections.get(db);
    if (!cache || cache.version.n !== version.n || cache.version.data_version !== version.data_version)
        projections.set(db, cache = { version, values: new Map() });
    if (!cache.values.has(chatKey)) cache.values.set(chatKey, readSourceProjection(db, chatKey));
    return cache.values.get(chatKey);
}
function readSourceProjection(db, chatKey) {
    const q = sql => db.prepare(sql);
    const chat = q('select * from chats where key = ?').get(chatKey);
    const chats = q('select key, parent_key, branch_len from chats where story_id = ?').all(chat.story_id);
    const context = contexts.get(db)?.(chatKey);
    const limits = context?.limits ?? new Map();
    const meta = key => json(q('select value from meta where key = ?').get(key)?.value);
    const drafts = meta(`door_handoffs:${chatKey}`) ?? [];
    const messages = q(`select s.pos, s.fp, s.sid, s.hidden, s.sw, s.swipes, s.sent_at, m.is_user, m.speaker, m.name from chat_seq s
        join chats c on c.key = s.chat_key join messages m on m.story_id = c.story_id and m.fp = s.fp where s.chat_key = ? order by s.pos`).all(chatKey)
        .map(m => ({ ...m, doorRevision: drafts.find(d => sameSource(d, m))?.revision ?? null }));
    const entries = chats.flatMap(c => (meta(`arrivals:${c.key}`) ?? []).map(e => ({ ...e, origin: c.key })));
    const legacy = new Map(), legacyMenus = new Map(), legacyEntries = new Map(), groups = new Map();
    const entryKey = e => JSON.stringify([e.origin ?? chatKey, e.avatar, Number(e.at), e.fp]);
    for (const e of entries) {
        if (e.source_basis || !(e.recs?.length || e.menus?.length)) continue;
        const key = entryKey(e), group = groups.get(key) ?? [];
        if (!group.some(x => isDeepStrictEqual(x, e))) group.push(e);
        groups.set(key, group);
    }
    const ambiguous = e => ({ version: 1, kind: 'arrival', id: `legacy:${entryKey(e)}`, origin: e.origin ?? chatKey,
        avatar: e.avatar, trigger: { pos: Number(e.at) - 1, fp: e.fp }, incomplete: '旧进场关联不唯一' });
    for (const [key, group] of groups) {
        const e = group[0];
        const executions = meta(`auto_execution:${e.origin}`) ?? [];
        const candidates = executions.filter(x => x.avatar === e.avatar && x.through + 1 === Number(e.at) && x.reply && x.state === 'delivered' && x.handoff);
        const exec = candidates.length === 1 ? candidates[0] : null;
        const handoff = exec?.handoff;
        const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
        const sourceMatches = exec?.source && (exec.source.startsWith('v2:')
            ? exec.source === 'v2:' + digest([exec.through, messages.filter(m => m.pos <= exec.through).map(m => [m.pos, m.fp, !!m.hidden])])
            : exec.source === digest([exec.through, e.fp]));
        const incomplete = candidates.length > 1 ? '旧执行关联不唯一'
            : !sourceMatches || !sameSource(handoff, { pos: Number(e.at) - 1, fp: e.fp }) || handoff?.avatar !== e.avatar ? '旧执行与进场来源不一致或缺证明'
            : !handoff?.revision || !Number.isInteger(exec?.reply?.sw) ? '旧关联缺原交接稿本或回复稿本凭据' : null;
        const basis = group.length > 1 ? ambiguous(e) : { version: 1, kind: 'arrival', id: exec?.id ?? `legacy:${e.origin}:${e.at}:${e.fp}`, origin: e.origin, avatar: e.avatar,
            trigger: { pos: Number(e.at) - 1, fp: e.fp }, sourceStep: e.sourceStep ?? null, handoff: handoff ?? null,
            basisDay: e.basisDay ?? null, delivery: exec?.reply ?? null, incomplete };
        legacyEntries.set(key, basis);
        // 一个旧产物也只能关联一个来源。冲突使涉及的整次来源一起 unknown，不能各口挑首项或末项。
        for (const [map, field] of [[legacy, 'recs'], [legacyMenus, 'menus']]) for (const id of new Set(group.flatMap(x => x[field] ?? []))) {
            const previous = map.get(id);
            if (previous && previous !== basis) previous.incomplete = basis.incomplete = '旧产物关联不唯一';
            map.set(id, previous ?? basis);
        }
    }
    const seen = new Set();
    const adapted = entries.filter(e => {
        if (!limits.has(e.origin)) return false;
        if (e.source_basis) return true;
        const key = entryKey(e);
        if (seen.has(key)) return false;
        seen.add(key); return true;
    }).map(e => ({ ...e, source_basis: e.source_basis ?? legacyEntries.get(entryKey(e)) }));
    const linkedBases = new Map();
    for (const e of entries) {
        const basis = e.source_basis ?? legacyEntries.get(entryKey(e));
        if (!basis) continue;
        const key = entryKey(e), previous = linkedBases.get(key);
        linkedBases.set(key, !previous || isDeepStrictEqual(previous, basis) ? basis : ambiguous(e));
    }
    const arrivalBasis = entry => entry.source_basis ?? ((entry.recs?.length || entry.menus?.length)
        ? legacyEntries.get(entryKey(entry)) : linkedBases.get(entryKey(entry))) ?? null;
    const index = sourceIndex({ messages, chatKey, limits, arrivals: adapted });
    const evaluate = (basis, options = {}) => {
        const dependencies = new Map();
        const related = adapted.filter(e => e.source_basis?.origin === basis?.origin && e.avatar === basis?.avatar
            && !!basis?.trigger && sameSource(e.source_basis?.trigger, basis.trigger));
        for (const b of [basis, ...related.map(e => e.source_basis)].filter(Boolean))
            if (!b.incomplete && !dependencies.has(b.id)) dependencies.set(b.id, context?.dependencies(b, options));
        return projectSource(basis, { ...index, dependencies }, options);
    };
    // 同窗上门只把“来过”挂在叩门楼。原稿仍在这楼的版本表里，且叩门本身仍成立，才认同卡换稿。
    const swipedKnock = (entry, basis, through) => {
        const saved = basis.delivery;
        if (!saved || chat.parent_key || basis.origin !== chatKey || saved.pos !== entry.at || saved.pos > through) return null;
        const current = messages[saved.pos];
        if (!current || current.hidden || !Number.isInteger(current.sw) || current.sw === saved.sw
            || !sameText(json(current.swipes)?.[saved.sw], saved.fp)) return null;
        const visit = adapted.find(e => e.knock && e.source_basis?.id === basis.id && e.avatar === basis.avatar && e.at === saved.pos);
        if (!visit) return null;
        const knock = (meta(`knocks:${chatKey}`) ?? []).find(k => k.way === '上门' && !k.lapsed && k.avatar === visit.avatar
            && k.at === visit.at && sameText(k.fp, visit.fp) && isDeepStrictEqual(k.sourceStep, visit.sourceStep));
        return knock && arrivalState(knock, messages, [knock]) === 'live' ? current : null;
    };
    const arrival = (entry, options) => {
        const basis = arrivalBasis(entry);
        if (!basis) return { state: 'unknown', reason: '缺唯一进场来源', pos: null };
        // 只在本次进场读取中核当前稿的交付身份，其余来源照核。事实、菜单和原始回执始终用保存稿。
        const current = options?.phase === 'prepare' && swipedKnock(entry, basis, options.through);
        return evaluate(current ? { ...basis, delivery: sourceMessage(current) } : basis, options);
    };
    let bySid, receiptIndex, legacyDeliveries, receiptPeople;
    const readLegacyDeliveries = () => {
        if (!q("select 1 from sqlite_master where type = 'table' and name = 'situation_spreads'").get()) return new Map();
        const columns = q('pragma table_info(situation_spreads)').all();
        if (!columns.some(column => column.name === 'delivery_basis')) return new Map();
        const rows = q(`select t.chat_key, t.anchor_pos, t.anchor_fp, t.time_basis, s.id spread_id, s.record_id, s.delivery_basis
            from situation_ticks t join situation_spreads s on s.tick_id = t.id
            where t.story_id = ? and s.delivery_basis is not null`).all(chat.story_id);
        const receipts = new Map();
        for (const row of rows) {
            const refs = json(row.delivery_basis);
            if (row.record_id != null) receipts.set(row.record_id, {});
            if (Array.isArray(refs)) for (const ref of refs) {
                if (Number.isSafeInteger(ref?.record_id)) receipts.set(ref.record_id, { ...ref, tick: situationTickReference(row) });
            }
        }
        return receipts;
    };
    const situationReceipt = row => {
        const saved = json(row.source_instance);
        return saved?.kind === 'situation-delivery' ? saved : (legacyDeliveries ??= readLegacyDeliveries()).get(row.id);
    };
    const record = (row, options = {}) => {
        if (options.receipt) {
            const ref = options.receipt;
            const receipts = receiptIndex ??= situationReceiptIndex({ messages, limits, bounds: situationReceiptBounds(db, limits) });
            const tick = situationReceiptMessage(receipts, ref.tick, options.through, { exact: false });
            const delivery = tick && situationReceiptMessage(receipts, ref, options.through);
            if (delivery && ref.kind === 'situation-delivery') {
                receiptPeople ??= {
                    roster: q('select avatar, name, role from cast where story_id = ?').all(meta(`setup_split:${chatKey}`) ? chatKey : chat.story_id),
                    members: json(chat.members, []), choices: meta(`card_choices:${chatKey}`) ?? {},
                };
                const principal = messages.findLast(message => message.pos <= options.through && !message.hidden && message.is_user)?.name;
                const recipient = situationRecipientOf(ref.target, { ...receiptPeople, principal });
                if (recipient === false || recipient !== ref.targetAvatar || ref.targetAvatar && ref.targetAvatar !== row.holder)
                    return { state: 'not-live', reason: '传开收件身份已经改变', pos: null };
            }
            if (!delivery || !sameText(row.fp, ref.fp))
                return { state: 'not-live', reason: '传开交付不属于当前窗口或原稿', pos: null };
            return { state: 'live', pos: delivery.pos };
        }
        const basis = typeof row.source_basis === 'string' ? json(row.source_basis) : row.source_basis;
        if (row.source_basis != null && !basis) return { state: 'unknown', reason: '来源 JSON 无效', pos: null };
        const source = basis ?? legacy.get(row.id);
        if (source) return evaluate(source, options);
        if (row.job_id == null) return { state: 'live', reason: '普通正文来源', pos: row.pos };
        const ref = json(row.source_instance), candidates = index.byFp.get(row.fp) ?? [];
        const positions = ref?.pos == null ? json(q('select positions from extract_jobs where id = ?').get(row.job_id)?.positions, []) : [];
        if (ref?.sid) {
            bySid ??= Map.groupBy(messages, m => m.sid);
            const exact = (bySid.get(ref.sid)?.length === 1 ? candidates : []).filter(m => m.sid === ref.sid);
            const instance = uniqueOrdinarySource(row, exact, ref, Array.isArray(positions) ? positions : []);
            return instance ? { state: 'live', pos: instance.pos } : { state: 'not-live', reason: '普通账来源原稿已失效' };
        }
        const instance = uniqueOrdinarySource(row, candidates, ref, Array.isArray(positions) ? positions : []);
        if (instance && !meta(`ordinary_collision:${chatKey}:${row.fp}:${instance.sent_at}`)) return { state: 'live', pos: instance.pos };
        return { state: 'unknown', reason: '普通账来源实例不唯一', pos: ref?.pos ?? (positions.length === 1 ? positions[0] : null) };
    };
    return { index, entries, legacy, legacyMenus, arrivalBasis, evaluate, arrival, record, situationReceipt, refusalState: context?.refusalState };
}

function uniqueOrdinarySource(row, candidates, ref, positions) {
    if (row.source_instance == null) return candidates.length === 1 && candidates[0].sent_at && positions.includes(candidates[0].pos) ? candidates[0] : null;
    if (!sameText(ref?.fp, row.fp) || ref.ambiguous || !ref.sentAt || !Number.isInteger(ref.pos) || (ref.legacy && candidates.length !== 1)) return null;
    const [m, duplicate] = candidates.filter(m => m.sent_at === ref.sentAt);
    return m && !duplicate && (m.sw === ref.sw || ref.legacy && ref.sw == null) && (ref.revision == null || m.doorRevision === ref.revision) ? m : null;
}

export function supportsRequestChoice(value) {
    const contract = json(value);
    return contract?.version === 1 && Array.isArray(contract.responseParts)
        && contract.responseParts.some(part => typeof part?.request === 'string' && part.request.trim());
}

// 仅识别 settleMatters 写的旧派生形态。实际采用稿与同题的其他记录仍按各自来源。
export function programMissedMenu(row) {
    if (row.job_id != null || row.type !== '心里' || row.quotes !== '[]' || row.source_basis) return null;
    const matter = json(row.matter);
    if (matter?.kind !== '没人接' || !Number.isSafeInteger(matter.menu) || !matter.who
        || matter.who !== row.holder_name || matter.who !== row.about) return null;
    const sentence = `${matter.who}排的「${matter.title ?? ''}」没人接`;
    return row.text === sentence || row.text.startsWith(sentence + '：') ? matter.menu : null;
}

// 基础候选先补入有明确旧关联的 ID；gone: / 被搬过的 fp 不能在 SQL join 时丢失。
export function sourceRows(db, chatKey, { status = 'ok', type = null, through = Infinity, rawBasis = false, excludeRefusalProjection = false } = {}) {
    const projection = sourceProjection(db, chatKey), ids = [...projection.legacy.keys()];
    const rows = db.prepare(`select r.*, min(s.pos) pos from records r join chats c on c.key = ? and c.story_id = r.story_id
        left join chat_seq s on s.chat_key = c.key and s.fp = r.fp
        where r.status = ? ${type ? 'and r.type = ?' : ''}
        and (s.pos is not null or r.source_basis is not null ${ids.length ? `or r.id in (${ids.map(() => '?').join(',')})` : ''})
        group by r.id`).all(chatKey, status, ...(type ? [type] : []), ...ids);
    const visible = [], rejected = [], bases = new Map(), candidateBases = new Map(), aftermath = new Map();
    let readContract;
    const missedHadChoice = (id, through) => {
        if (id == null) return false;
        readContract ??= db.prepare('select value from meta where key = ?');
        return supportsRequestChoice(readContract.get(`menu_contract:${id}`)?.value)
            && projection.refusalState?.({ through })?.hasExplicitChoice?.(id);
    };
    for (const { refusal_basis, refusal_aftermath, ...row } of rows) {
        if (refusal_aftermath != null && excludeRefusalProjection) continue;
        candidateBases.set(row.id, refusal_basis != null);
        const receipt = refusal_aftermath != null && row.job_id == null ? projection.situationReceipt(row) : null;
        const state = projection.record(row, { through, rawBasis, receipt });
        if (state.state !== 'live') rejected.push({ id: row.id, fp: row.fp, status: row.status, ...state, recoverable: state.state !== 'unknown' });
        if (state.pos == null || state.pos > through || state.state === 'not-live') continue;
        const source_basis = json(row.source_basis) ?? projection.legacy.get(row.id) ?? null;
        const missed = status === 'ok' && !rawBasis && !excludeRefusalProjection && !source_basis ? programMissedMenu(row) : null;
        if (missedHadChoice(missed, state.pos)) continue;
        if (refusal_aftermath != null) aftermath.set(row.id, json(refusal_aftermath));
        if (refusal_basis != null) bases.set(row.id, excludeRefusalProjection ? json(refusal_basis) : null);
        visible.push({ ...row, ...(receipt ? { source_instance: null, [SITUATION_RECIPIENT]: receipt.targetAvatar ?? null } : {}),
            original_fp: row.fp, fp: source_basis?.delivery?.fp ?? row.fp, pos: state.pos, source_basis, source_unknown: state.state === 'unknown' });
    }
    visible.sort((a, b) => a.pos - b.pos || a.id - b.id);
    // 明确办结指向的行动可能已离开本窗或晚于截止。按原记录号核查，不能拿同名行动补证。
    const targets = [...new Set(visible.filter(r => r.type === '了结' && r.idea_ref != null).map(r => r.idea_ref))];
    const unresolved = rows[0] && Object.hasOwn(rows[0], 'refusal_basis') ? targets.filter(id => !candidateBases.has(id)) : [];
    const boundTargets = new Set(targets.filter(id => candidateBases.get(id)));
    if (unresolved.length) for (const row of db.prepare('select r.id, r.refusal_basis from json_each(?) ids join records r on r.id = ids.value').all(JSON.stringify(unresolved))) {
        if (row.refusal_basis != null) boundTargets.add(row.id);
    }
    if (excludeRefusalProjection) {
        const refusalLinked = new Set(bases.keys());
        for (const r of visible) if (r.type === '了结' && boundTargets.has(r.idea_ref)) refusalLinked.add(r.id);
        return { rows: visible, rejected, projection, bases, refusalLinked, boundTargets };
    }
    // 原始时间线无须读行动。若没有接上依赖核查，带绑定的记录及其办结不得充当事实。
    if (!bases.size && !boundTargets.size && !aftermath.size) return { rows: visible, rejected, projection };
    const state = rawBasis ? null : projection.refusalState?.({ through });
    const live = state?.liveRecords;
    const aftermathLive = proofs => Array.isArray(proofs) && proofs.length > 0 && proofs.every(proof => state?.aftermath?.live(proof));
    return { rows: visible.filter(r => (!bases.has(r.id) || live?.has(r.id))
        && (!aftermath.has(r.id) || aftermathLive(aftermath.get(r.id)))
        && (r.type !== '了结' || !boundTargets.has(r.idea_ref) || live?.has(r.idea_ref))), rejected, projection };
}

export function arrivalBasis(store, chatKey, { avatar, trigger, sourceStep = null, handoff = null, basisDay = null }) {
    const messages = store.currentMessages(chatKey);
    const step = sourceStep ? { ...sourceStep, ...sourceMessage(messageIn(messages, sourceStep)) } : null;
    return { version: 1, kind: 'arrival', id: randomUUID(), origin: chatKey, avatar,
        trigger: sourceMessage(trigger), sourceStep: step,
        handoff: handoff ? { ...sourceMessage(messageIn(messages, handoff)),
            pos: handoff.pos, fp: handoff.fp, revision: handoff.revision, avatar: handoff.avatar, way: handoff.way } : null,
        basisDay, delivery: null };
}

export function cancelArrival(store, chatKey, id) {
    const entries = json(store.getRawMeta(`arrivals:${chatKey}`), []);
    const entry = entries.find(e => e.source_basis?.id === id);
    if (!entry || entry.source_basis.delivery) return false;
    store.setMeta(`arrivals:${chatKey}`, JSON.stringify(entries.filter(e => e !== entry)));
    const arrived = json(store.getRawMeta(`arrived:${chatKey}`));
    if (arrived?.source_basis?.id === id) store.setMeta(`arrived:${chatKey}`, null);
    return true;
}

// 保存回执只绑定一次；改稿/后来的本人发言绝不重新绑定。
export function bindArrivalReceipts(store, records, chatKey, receipts = []) {
    if (!Array.isArray(receipts) || !receipts.length) return 0;
    let bound = 0;
    for (const receipt of receipts) {
        const entries = json(store.getRawMeta(`arrivals:${chatKey}`), []);
        const entry = entries.find(e => e.source_basis?.id === receipt.id && e.avatar === receipt.avatar);
        if (!entry || entry.source_basis.delivery || entry.source_basis.origin !== chatKey) continue;
        const message = [messageIn(store.currentMessages(chatKey), receipt)].find(m => m && !m.hidden
            && !m.is_user && m.speaker === receipt.avatar && (m.sw ?? null) === (receipt.sw ?? null) && (m.sent_at ?? null) === (receipt.sentAt ?? null));
        if (!message || message.pos !== Number(entry.at)) continue;
        const basis = { ...entry.source_basis, delivery: { ...sourceMessage(message), execution: receipt.execution ?? null } };
        if (sourceProjection(store.db, chatKey).evaluate(basis).state !== 'live') continue;
        entry.source_basis = basis;
        store.setMeta(`arrivals:${chatKey}`, JSON.stringify(entries));
        const arrived = json(store.getRawMeta(`arrived:${chatKey}`));
        if (arrived?.source_basis?.id === basis.id) store.setMeta(`arrived:${chatKey}`, JSON.stringify({ ...arrived, source_basis: basis }));
        // 只补交付元数据，原始 fp/status/id 保持原样。
        if (entry.recs?.length) {
            const update = store.db.prepare('update records set source_basis = ? where id = ? and story_id = ? and source_basis is not null');
            for (const id of entry.recs) update.run(JSON.stringify(basis), id, store.requireChat(chatKey).story_id);
        }
        for (const id of entry.menus ?? []) store.setMeta(`event_source:${id}`, JSON.stringify(basis));
        bound++;
    }
    return bound;
}

// 保留旧导出供下游显式迁移；同步已不调用，也不再搬动任何记录。
export const GONE = 'gone:';
export const relinkArrivals = () => 0;

// 隔离扩展记的在场区间，按两头那条消息的时间认回这条序列里的位置（后台按条号认的话，删回去以后新写在同样条号上的消息也会被当成他在场）：
// - 起点那条（他进场前那条）没了：照条号认起点（左滑重来过的那条日期会变；整段删回去重写的，结尾那一步截完是空的）；
// - 只有结尾那条（他离场前看到的最后一条）没了：截到还在的、比他离场时间早的最后一条——删回去以后新写的消息时间都更晚，不会算进来；
// - 没记时间的（老数据、从头就在的）照条号。dates：这条序列里每条的发送时间（ST 的 send_date）
export function liveAnchors(anchors, dates = []) {
    if (!anchors || typeof anchors !== 'object') return anchors;
    const at = d => (d ? dates.indexOf(String(d)) : -1);
    const time = d => Date.parse(d ?? '');
    const out = {};
    for (const [key, rec] of Object.entries(anchors)) {
        if (!rec || !Array.isArray(rec.segments)) { out[key] = rec; continue; }
        const segments = [];
        for (const s of rec.segments) {
            if (!s || typeof s !== 'object') continue;
            let from = s.from, to = s.to;
            // 起点那条找不到：照条号（隔离扩展也是这样，前台、后台认的得是同一段）。封上的段不再整段作废（用户 10/14：那条进场后被左滑重来过、
            // 日期变了，人一移出整段在场作废，退回上一回进场的记忆）——结尾照下面只收他离场前写下的，删回去重写的照样进不来
            if (s.fromDate) { const i = at(s.fromDate); if (i >= 0) from = i + 1; }
            if (to != null && s.toDate) {
                const i = at(s.toDate);
                if (i >= 0) to = i + 1;
                else {
                    const limit = time(s.toDate);
                    let j = -1;
                    if (Number.isFinite(limit)) dates.forEach((d, n) => { const t = time(d); if (Number.isFinite(t) && t < limit) j = n; });
                    if (j + 1 <= from) continue;
                    to = j + 1;
                }
            }
            segments.push({ ...s, from, to });
        }
        out[key] = { ...rec, segments };
    }
    return out;
}

// T158：切点折算是纯函数，前端要共用，实现放在 extension/presence.mjs（后台和扩展读同一份）。
export { cutBranchAnchors };

// T166 第 3 组：后台各作答点问主件（extension/presence.mjs presenceAt，口径 B，D-415）时的参数，和场面表 boardAt 同一口径：
// opening＝群里开场前（第一句玩家话之前）当面开过口的人，远程或叩门进来的不算；solo＝单聊那一位。
// messages 是后台的当前消息（pos、speaker、is_user、hidden、extra.rp_vis）；arrivals 是进场记录。
// members 给了而且是单聊（group 为假）：唯一一个没静音的成员就是单聊那一位（同场面表 soloMember 的意思）
export function presenceOpts(messages = [], { arrivals = [], group = true, solo = null, members = null } = {}) {
    if (!group && solo == null && Array.isArray(members)) { const live = members.filter(m => m?.name && m.disabled !== true); if (live.length === 1) solo = live[0].avatar; }
    const opening = new Map();
    if (group) for (const m of [...messages].sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0))) {
        if (m.is_user) break;
        if (m.hidden || m.extra?.rp_vis || !m.speaker || m.speaker === 'narrator' || opening.has(m.speaker)) continue;
        opening.set(m.speaker, Number(m.pos));
    }
    for (const e of Array.isArray(arrivals) ? arrivals : Object.values(arrivals ?? {}))
        if (e?.avatar && (/电话|消息|来电|短讯|短信/.test(e.how ?? '') || e.knock)) opening.delete(e.avatar);
    return { opening, solo };
}
// 那一楼他在不在（当面或远程都算在）；anchors 为 null＝这个窗从没送过区间、系统不管，由调用方照老样子（N-40）
export const presentIn = (anchors, avatar, pos, opts = {}) => ['present', 'remote'].includes(presenceAt(anchors, avatar, pos, opts).status);

// 他在 pos 那条以后自己进了场没有（场记章程 第二节第 3、10 条，试玩 10/10：结算替他写了"要联系"，之后他自己打来电话、人也在戏里，
// 门上那条还挂着、还被当成"没人接"又结算了两回）。按消息认，删回去就回来：
// - 隔离区间（liveAnchors 认过的那份，按 avatar）有一段从 pos 以后开始、开头那条还在这条序列里，而且这段不是一次作废了的进场开的
//   （和场面表 board.liveSegment 一样：起点上记过他进场、那几次全不算数了，这段就不算）；
// - 或者进场记录里有他一次 at 在 pos 以后、而且这次进场还算数（arrivalState 答 live）。
// 远程（电话、消息）进来的也算：他已经亲自出面说过话了，后台替他挂的那一下就过时了
// T150b：confirmFloor（确认楼）及以后只认隔离区间（前端送来的新区间），进场记录里 at ≥ 确认楼的不看；不给就和以前一样
export const confirmFloorOf = (store, chatKey) => { const v = store?.getMeta?.(`confirm_floor:${chatKey}`); return v == null || !Number.isSafeInteger(Number(v)) ? null : Number(v); };
export function enteredSince(pos, { who = null, avatar = null, messages = [], anchors = null, arrivals = [], knockLive = null, confirmFloor = null } = {}) {
    assertKnockReader(knockLive, enteredSince);
    const p = num(pos);
    if (p == null || (!who && !avatar)) return false;
    const floor = confirmFloor == null ? null : num(confirmFloor);
    const entries = (Array.isArray(arrivals) ? arrivals.filter(Boolean) : []).filter(e => floor == null || !(num(e.at) >= floor));
    const me = { who, avatar };
    const mine = entries.filter(e => isSame(e, me, scopeOf(messages, entries)));
    // 明确来源只查一次事实结论；普通对象保留原来源预检和消息/人工区间契约。
    const live = e => (e.source_basis || e.recs?.length || e.menus?.length || knockLive?.(e, { phase: 'prepare' }) !== false)
        && (arrivalState(e, messages, entries, anchors, knockLive, 'fact', floor) === 'live');
    const segs = avatar ? anchors?.[avatar]?.segments : null;
    const segLive = s => { if (floor != null && s.from >= floor) return true; const atStart = mine.filter(e => num(e.at) === s.from); return !atStart.length || atStart.some(live); };
    if (Array.isArray(segs) && segs.some(s => Number.isFinite(s?.from) && s.from > p && s.from <= messages.length && !emptySegment(s) && segLive(s))) return true;
    return mine.some(e => num(e.at) > p && live(e));
}

// 旁白替他递过消息、来电，他从门上进来接着这条说（场记章程 B1）：进场时替他记一笔"他刚给玩家发过消息……"（他和玩家都知道；
// 返回的编号由调用的人放进这次进场的 recs，relinkArrivals 把它挂到他那条回复上——以后他也想得起是自己发的）；
// 那件口袋标用掉：这一步挂在进场前那条上、等他那条回复（store.menuOf 的 pending），他那条删了、换了别人在说，就回到"拿出来了"、门上又挂他。
// sent：门上那一项的 sent（{ id, way, surface, respond }）；at：他从哪条起在场；fp：进场前那条的指纹
export function landSent(store, records, { chatKey, storyId, who, avatar = null, userName = '玩家', sent, at, fp, source_basis = null }) {
    if (!sent?.surface || !fp || !Number.isInteger(at)) return null;
    const verb = sent.way === '电话' ? '打过电话' : '发过消息';
    const rec = records?.addDerived ? records.addDerived({ storyId, fp, type: '做', text: `${who}刚给${userName}${verb}：${sent.surface}`.slice(0, 200), holder: avatar ?? `name:${who}`, holderName: who, audience: [who, userName], about: who, source_basis }) : null;
    if (Number.isInteger(sent.id) && store?.updateMenu) store.updateMenu(chatKey, sent.id, { status: 'used', by: who, pending: true, at: { pos: at - 1, fp } });
    return rec;
}

// 结算写的"要联系"用掉了没有：用掉那一下记在哪条（usedAt），那条还在才算；进场用掉的，还要他那条回复在（同进场）。
// 写下它以后他自己进了场（enteredSince）也算用掉——他人都来过了，这条不用再等人点。entries：进场记录（arrivals）；
// opts：{ anchors, who, avatar }（不给就只认 usedAt，老调用照旧）。老数据只有 used: true，照旧算用掉
export function contactUsed(c, messages, entries = [], opts = {}) {
    assertKnockReader(opts.knockLive, contactUsed);
    if (!c) return false;
    const who = opts.who ?? c.who ?? null, avatar = opts.avatar ?? c.avatar ?? null;
    if (c.at != null && enteredSince(c.at, { who, avatar, messages, anchors: opts.anchors ?? null, arrivals: entries, knockLive: opts.knockLive, confirmFloor: opts.confirmFloor ?? null })) return true;
    if (!c.usedAt) return !!c.used;
    const u = c.usedAt;
    if (u.arrivalId) { const e = entries.find(e => e.source_basis?.id === u.arrivalId); return !!e && (arrivalState(e, messages, entries, opts.anchors, opts.knockLive, 'fact', opts.confirmFloor ?? null) === 'live'); }
    const linked = entries.filter(e => sameSource({ pos: Number(e.at) - 1, fp: e.fp }, u)
        && isSame(e, { who: u.who, avatar: u.avatar }, scopeOf(messages, entries)));
    if (linked.length) return linked.some(e => (arrivalState(e, messages, entries, opts.anchors, opts.knockLive, 'fact', opts.confirmFloor ?? null) === 'live'));
    if (!sameText(messages[u.pos]?.fp, u.fp)) return false;
    if (!u.who) return true;
    return messages.length <= u.pos + 1 || messages.slice(u.pos + 1).some(m => isHis(m, { who: u.who, avatar: u.avatar ?? null }, scopeOf(messages, entries)));
}
