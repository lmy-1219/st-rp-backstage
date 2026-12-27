// 门只列人选，不替旁白或玩家决定谁此刻进场。
import { createHash } from 'node:crypto';
import { assertKnockReader } from './store.mjs';
import { sameIdentity, resolveIdentity, closeness } from './cast.mjs';
import { nameFinder } from './plan-fulfillment.mjs';
import { wayOf, partsBetween } from './arrival.mjs';
import { confirmedContacts } from './contact-verdict.mjs';
import { boardFor } from './board.mjs';
import { pendingFor } from './pending.mjs';
import { compareScene } from './slot-schedule.mjs';
import { menuOrder, relayAt, entryOf, awaitingExtract, afterBlocked, supplyVerdict, hasPocketAccess } from './planner.mjs';
import { sameName } from './setup.mjs';
import { normalizeRelations, personOf, leaderOf } from './relations.mjs';
import { absentPeople, pickContact } from './contacts.mjs';
import { sharedMatter } from './matters.mjs';
import { refusalState } from './refusal-dependencies.mjs';
import { travelContactFor } from './travel-contact.mjs';
import { visOf } from './visibility.mjs';
import { narrationOf, canonicalPart, PARTS } from './timeline.mjs';
// slot.mjs 也 import 这里（旁白那一格读名单）：两边都只在调用时用对方，循环引用没事
import { routePlaces, sceneOrderContext, promisesNow, timelineFor, playModeOf, menuDays, paceFor, supplyEligibility, pocketTime, candidateProjection, pocketAvailabilityFor, playerEntryMenuAt } from './slot.mjs';
import { enteredSince, emptySegment, arrivalState, confirmFloorOf } from './landing.mjs';
import { leadReady } from './eventlead.mjs';
import { PER_PART } from './knock.mjs';
import { paceName, MID } from './tempo.mjs';
import { setupKeyFor, setupKeyOfChat } from './setup-key.mjs';
import { activeRoster, isCard } from '../extension/sync.mjs';
import { sameText, sameSource, messageIn } from '../extension/source-valid.mjs';

// 被"引子"挂上门的那几件（活动快到了替它放进口袋，eventlead.eventStep）：按套过日子的菜单（和 eventStep 同一套）判引子自己到点没，
// 没到点标 early——门上不算到时候了。别的进口袋路径（stepPocket、改期、局势当下）一概不动（T073）
export function earlyLeads(store, menu = [], timeline = null, evidence = {}) {
    if (!menu.some(m => m.status === 'pocket' && m.pocket_by === '引子')) return menu;
    const days = menuDays(store, menu, timeline?.firmDayOf ?? timeline?.dayOf ?? null);
    const today = timeline?.firmToday ?? timeline?.today;
    return menu.map((m, i) => m.status === 'pocket' && m.pocket_by === '引子' && !leadReady(days[i], days, today, evidence) ? { ...m, early: true } : m);
}

// 递出去后回复还没记账的口袋件（T081）：门上这一轮先不算 ready，等记账确认是 shown 还是仍 pocket 再按原规则走
// 每件只算一次：算过的（m.awaiting 已是布尔）不再算，doorFor 先标、直接调 doorAt 的由它自己标
export function awaitingPockets(menu = [], { messages = [], isDone = null, record = true, same = (a, b) => a === b } = {}) {
    if (record === false || typeof isDone !== 'function' || !menu.some(m => m.status === 'pocket' && m.held_by && Number.isFinite(m.held_pos) && typeof m.awaiting !== 'boolean')) return menu;
    return menu.map(m => typeof m.awaiting === 'boolean' || m.status !== 'pocket' ? m : awaitingExtract(m, { messages, isDone, record, same }) ? { ...m, awaiting: true } : { ...m, awaiting: false });
}

// 旁白留的记号"（该来：名字／方式）"：方式可缺；不一定在最末（模型常在后面又补一句），几处都有就认最后一个、全剥掉。
// 名字里可以带一层括号（卡名"某某（来访）"，T135：带括号的名字认不出，记号漏到正文里、也没叫人）。扩展 sync.mjs 有同一份，两处一起改（测试核两边一致）
// 空白每处至多 3 个、姓名至多 40 字；括号内也封顶，缺闭括号时不能反复分配成千空白。
const MARK = /[（(]\s{0,3}该来\s{0,3}[:：]\s{0,3}(?!\s)((?:(?!\s{4})[^()（）\r\n/／]|[（(](?:(?!\s{4})[^()（）\r\n/／]){0,38}[）)]){1,40}?)\s{0,3}(?:[/／]\s{0,3}(去找他|他过来|消息|电话)\s{0,3})?[）)]/g;
export function doorMark(text) {
    const s = String(text ?? '');
    const valid = who => who === who.trim() && who.length > 0 && who.length <= 40 && !/\s{4}/.test(who);
    const all = [...s.matchAll(MARK)].filter(m => valid(m[1]));
    if (!all.length) return { who: null, way: null, text: s };
    return { who: all.at(-1)[1].trim(), way: all.at(-1)[2] ?? null, text: s.replace(MARK, (mark, who) => valid(who) ? '' : mark).replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trimEnd() };
}

const list = value => Array.isArray(value) ? value : Object.values(value ?? {});
const read = (store, key, fallback = null) => {
    try { return JSON.parse(store.getMeta?.(key) ?? 'null') ?? fallback; } catch { return fallback; }
};

// 一次旁白交接绑定原楼、唯一卡和方式。拒绝也保留来源，防止下游换人。
export function narratorHandoff(store, chatKey) {
    const lit = read(store, `door_lit:${chatKey}`);
    if (lit?.by !== 'narrator') return null;
    const messages = store.currentMessages(chatKey).filter(m => !m.hidden);
    const source = messageIn(messages, lit);   // 旁白交接挂版原字（主件 text）
    if (!source || (messages.at(-1)?.pos ?? 0) - lit.pos > 4) return null;
    const drafts = read(store, `door_handoffs:${chatKey}`);
    if (drafts && !drafts.some(d => sameSource(d, lit) && d.revision === lit.revision && d.who === lit.who && d.way === lit.way && (!d.avatar || d.avatar === lit.avatar))) return null;
    const roster = activeRoster((store.getCast(setupKeyFor(store, chatKey)) ?? []));
    const person = resolveIdentity(roster, lit).person;
    return { ...lit, avatar: person?.avatar ?? null, reason: lit.reason || (!person ? '旁白点名的卡身份不唯一或已失效' : null) };
}

export function doorHandoffLive(store, chatKey, handoff) {
    const current = narratorHandoff(store, chatKey);
    return !!handoff && !!current && !current.reason
        && ['who', 'avatar', 'way', 'pos', 'fp', 'revision'].every(k => handoff[k] === current[k]);
}

export function receiveDoorHandoff(store, records, chatKey, input) {
    const messages = store.currentMessages(chatKey), last = messages.at(-1);
    const pos = input.pos ?? last?.pos, fp = input.fp ?? last?.fp;
    if (messageIn(messages.filter(m => !m.hidden), { pos, fp })?.pos !== pos) return { ok: false, why: '原旁白来源已失效' };
    const drafts = read(store, `door_handoffs:${chatKey}`);
    if (drafts && !drafts.some(d => sameSource(d, { pos, fp }) && d.revision === input.revision && d.who === input.who && d.way === (input.way ?? '') && (d.avatar ?? null) === (input.avatar ?? null))) return { ok: false, why: '原旁白稿本已撤回或换稿' };
    const roster = activeRoster((store.getCast(setupKeyFor(store, chatKey)) ?? []));
    const identity = resolveIdentity(roster, input), person = identity.person;
    const items = doorFor(store, records, chatKey).items;
    const reason = !person || (input.avatar && person.name !== input.who) ? '旁白点名的卡身份不唯一、不在活跃名册或与姓名不符' : !items.some(i => sameIdentity(i, person, roster) && i.ready) ? '旁白点名的人不在门名单、没有合法请求或还没到时候' : null;
    const lit = { who: input.who, avatar: person?.avatar ?? input.avatar ?? null, way: input.way ?? '', by: 'narrator', pos, fp, ...(input.revision ? { revision: input.revision } : {}), reason };
    store.setMeta(`door_lit:${chatKey}`, JSON.stringify(lit));
    if (reason) store.logEvent?.(chatKey, 'door_handoff_rejected', lit);
    return { ok: !reason, why: reason, handoff: lit };
}

// 跟随已经提交的消息序列更新，空稿也有依据；独立晚到的亮门请求不能复活旧稿。
export function syncDoorHandoffs(store, records, chatKey, drafts) {
    if (!Array.isArray(drafts)) return;
    const messages = store.currentMessages(chatKey);
    const byPos = new Map(messages.map(m => [m.pos, m]));
    const rows = drafts.filter(d => d && Number.isInteger(d.pos) && typeof d.fp === 'string'
        && typeof d.revision === 'string' && d.revision.length <= 100
        && byPos.has(d.pos) && !byPos.get(d.pos).hidden && !byPos.get(d.pos).is_user && byPos.get(d.pos).speaker === 'narrator' && sameText(byPos.get(d.pos).fp, d.fp))
        .map(d => ({ pos: d.pos, fp: d.fp, revision: d.revision, who: typeof d.who === 'string' ? d.who.slice(0, 80) : null, way: typeof d.way === 'string' ? d.way.slice(0, 20) : '', avatar: typeof d.avatar === 'string' ? d.avatar : null }));
    store.setMeta(`door_handoffs:${chatKey}`, JSON.stringify(rows));
    const latest = rows.sort((a, b) => a.pos - b.pos).at(-1);
    const lit = read(store, `door_lit:${chatKey}`);
    if (!latest?.who) {
        if (lit?.by === 'narrator') store.setMeta(`door_lit:${chatKey}`, null);
        return;
    }
    // 同一稿的拒绝也保留，守卫暂缓不消费它；不在每次同步重建或重报。
    if (lit?.revision === latest.revision && sameSource(lit, latest) && lit?.who === latest.who && lit?.way === latest.way) return;
    receiveDoorHandoff(store, records, chatKey, latest);
}
const remoteWay = text => /电话|来电/.test(text ?? '') ? '电话' : /消息|短讯|短信|发来/.test(text ?? '') ? '消息' : '';
const concrete = place => place && !/^(?:这里|那里|那儿|这儿|外头|别处|不明|未知)$/.test(place);
const priority = { contact: 0, named: 1, promise: 2, errand: 3, pocket: 4, reach: 5 };
// 旁白替他递过的消息、来电（sent）：排在结算的联系之后、玩家点名之前——他刚找过玩家，进来就接着这件说（场记章程 B1）
const rank = c => (c.sent ? 0.5 : priority[c.source.type]);
const doorOrder = c => c.ordering ?? { kind: 'door' };
const compareDoor = (a, b) => compareScene(doorOrder(a), doorOrder(b)) || rank(a) - rank(b);

// 调度只认已同步玩家原稿；草稿仅供展示/预跑，不写请求账。
export function contactRequests(store, chatKey, messages = store.currentMessages(chatKey)) {
    const visible = messages.filter(m => !m.hidden), message = visible.findLast(m => m.is_user);
    if (!message || visible.at(-1).pos - message.pos > 8) return [];
    const roster = store.getCast(setupKeyFor(store, chatKey)) ?? [];
    const history = read({ getMeta: store.getRawMeta ?? store.getMeta }, `knocks:${chatKey}`, []);
    return confirmedContacts(store, chatKey, [message], { phase: 'prepare' }).filter(proof => !history.some(k => k.playerRequest
        && sameIdentity(k, proof, roster) && ['pos', 'fp', 'sw', 'sentAt'].every(key => k.playerRequest[key] === proof[key])));
}

// 只有当前人的句首动作确实是门上这一项的联系方式，才省掉“方式：内容”。
const surfaceSaysWay = (surface, who, entry, label) => {
    if (!['消息', '电话', '找上门'].includes(entry)) return false;
    let start = String(surface ?? '').trimStart();
    if (start.startsWith(who)) start = start.slice(who.length).trimStart();
    const said = /^(?:发来短讯|发来消息|打来电话|来了|上门)/.exec(start)?.[0];
    return (label === '发来短讯' && ['发来短讯', '发来消息'].includes(said))
        || (label === '来电' && said === '打来电话')
        || (label === '上门' && ['来了', '上门'].includes(said));
};

// input：board、pending、roster、menu、relations、userName、recentUser、holds、timeline、messages、reach、request、anchors（隔离区间）、arrivals（进场记录）、members（群里的卡）。
export function doorAt(input = {}) {
    assertKnockReader(input.knockLive, doorAt);
    const { board = {}, pending = {}, roster = [], userName = '玩家', recentUser = '', timeline = {}, messages = [], reach = null, request = null } = input;
    const memory = input.playMode === 'memory';
    const names = activeRoster(roster).map(e => e.name);
    const rel = input.relations ? normalizeRelations(input.relations) : null;
    const same = (a, b) => !!a && !!b && (sameName(a, b, names) || (!!rel && !!personOf(rel, a, names) && personOf(rel, a, names) === personOf(rel, b, names)));
    const project = candidateProjection({ messages: input.candidateMessages ?? messages, userName, roster, rel });
    const menu = awaitingPockets(input.menu ?? [], { messages, isDone: input.isDone, record: input.record !== false, same });
    const heldMenus = new Set(input.heldMenus);
    const last = messages.at(-1)?.pos ?? board.pos ?? 0;
    const rowAt = pos => (timeline.firmRows ?? timeline.rows)?.filter(r => r.pos <= pos).at(-1) ?? { day: timeline.firmToday ?? timeline.today ?? board.time?.day ?? 0, part: timeline.firmPart ?? timeline.part ?? board.time?.part };
    const parts = timeline.parts ?? PARTS, now = rowAt(last);
    const earlyPart = m => {
        const fit = /之前|以前|之后|以后|[前后不别或到]/.test(String(m.fit ?? '')) ? null : canonicalPart(m.fit, timeline.scale);
        return !!fit && (parts.indexOf(now.part) < 0 || (now.day === m.ready_day && parts.indexOf(fit) > parts.indexOf(now.part)));
    };
    const items = [];
    for (const card of roster.filter(e => isCard(e) && e.name !== '旁白')) {
        const who = card.name;
        const uniqueName = name => resolveIdentity(roster.filter(isCard), name).person?.avatar === card.avatar;
        const ownIdentity = ref => sameIdentity(ref,card,roster.filter(isCard));
        const person = list(board.people).find(p => sameIdentity(p, card, roster)) ?? { status: 'never' };
        if (['present', 'remote'].includes(person.status)) continue;
        if ((input.holds ?? []).some(h => same(h.who, who) && h.at <= last && partsBetween(rowAt(h.at), rowAt(last), timeline.parts ?? PARTS) <= 0)) continue;
        const own = list(pending.items).filter(p => p.avatar ? ownIdentity(p) : uniqueName(p.owner) || (p.who ?? []).some(uniqueName));
        const contacts = (memory ? [] : own).filter(p => p.kind === '联系' && !['办了', '用上了', '失效'].includes(p.status));
        // 他牵头、已经拿出来了、后半截还等他自己说的（status shown）也在门上：别人不替他交后半截（slot.menuFor）
        // 拿出来那条以后他自己进了场（landing.enteredSince）：这件门上不再挂——他来过了，后半截他在场时自己说（slot.menuFor 照旧给他）
        const pocketAt = m => (m.status === 'shown' ? m.settled_pos ?? m.pocket_pos : m.pocket_pos);
        // 口袋件挂不挂在门上：各条照原样拆成具名判断，仍按原顺序短路求值
        const notVetoed = m => m.status === 'shown' || supplyVerdict(m).state !== '否决';
        const inPocket = m => m.status === 'shown' || (m.status === 'pocket' && (!hasPocketAccess(m) || m.playerEntry?.allowed === true));
        const notBlocked = m => m.status === 'shown' || !afterBlocked(m, menu, x => x.status, { visible: input.visible, messages });
        const comesToDoor = m => (m.playerEntry?.entry !== 'triggered' || m.playerEntry.action?.avatar === card.avatar)
            && (entryOf(m) === '找上门' || ['消息', '电话'].includes(m.entry));
        const notEnteredYet = m => !enteredSince(pocketAt(m), { who, avatar: card.avatar, messages, anchors: input.anchors ?? null, arrivals: input.arrivalHistory ?? input.arrivals ?? [], knockLive: input.knockLive, confirmFloor: input.confirmFloor ?? null });
        const pockets = (memory ? [] : menu).filter(m => !m.travelContactPending && !heldMenus.has(m.id) && ownIdentity(m) && notVetoed(m) && inPocket(m) && notBlocked(m) && comesToDoor(m) && notEnteredYet(m));
        const reached = !memory && reach && ownIdentity({...reach,who:reach.person ?? reach.who});
        let playerRequest = (input.playerRequests ?? []).find(r => ownIdentity(r));
        const called = playerRequest ? playerRequest.way === '电话' ? '打来电话' : playerRequest.way === '上门' ? '叫他过来' : '发来消息'
            : '';
        const requestMessage = request && messages.find(m => m.pos === request.at);
        const follower = rel && leaderOf(rel, who, names);
        // 依附者的按钮请求须能核实原指纹；其他人的旧请求行为保留。
        const requestLive = requestMessage && (Object.hasOwn(request, 'fp') ? sameText(requestMessage.fp, request.fp) : !follower && !!requestMessage.is_user);
        const requested = request && ownIdentity(request) && requestLive && last >= request.at && last - request.at <= 8;
        if (!playerRequest && requested && request.fp) playerRequest = { ...request, type: 'button', avatar: card.avatar };
        // 只跟着别人出现的人（关系表"跟着"）：门上不单独挂他——他不单独上门、发消息、打电话，跟着的那人来了他才在（T135）。玩家点名叫他的照旧
        if (follower && !called && !requested) continue;
        const promises = list(pending.items).filter(p => p.kind === '约定' && ['到了', '排着'].includes(p.status)
            && (person.since == null || p.since >= person.since - 3)
            && [...(p.who ?? []), ...(p.with ?? [])].some(uniqueName)
            && [...(p.who ?? []), ...(p.with ?? [])].some(n => same(n, userName)));
        // 这局从没出场的：后台排了他（口袋、来联系、结算的联系）或者玩家叫他，才进名单
        if (person.status === 'never' && !contacts.length && !pockets.length && !reached && !called && !requested && !(memory && promises.length)) continue;
        const errands = own.filter(p => p.kind === '去办' && uniqueName(p.owner) && (person.since == null || p.since >= person.since - 3));
        const place = person.place || errands.find(e => concrete(e.place))?.place || promises.find(p => concrete(p.place))?.place;
        // 时机由玩家定（D-175）：刚走的、还在外头办事的也给"他过来"；"去找他"只要他在这局出现过（进场那份照他的去向写他在哪），或者知道他在哪
        const defaults = [...(person.status !== 'never' || concrete(place) ? ['去找他'] : []), '他过来', '消息', '电话'];
        // 跟玩家什么关系：只要头一个短语（关系表里这一格常是一大段相处的分寸，那是他自己的底子，旁白要了就又入戏了）
        const tie = String((rel ? personOf(rel, who, names)?.关系?.find(r => same(r.对, userName))?.是 : '') ?? '').split(/[。；;（(\n]/)[0].trim().slice(0, 20);
        const context = [place ? `在${place}` : '', errands.map(e => e.text).join('；'), person.plan?.backLine ? `说过：${person.plan.backLine}` : '', tie ? `和${userName}：${tie}` : ''].filter(Boolean).join('；');
        const candidates = [];
        // at：这一项从哪条起挂着（他的口袋进口袋、拿出来那条；结算写下联系那条）——门上等了多久从这儿算（waiting.mjs）
        const add = (type, id, ready, known, label, reason, way = '', surface = '', at = null, extra = {}) => {
            const remote = remoteWay(way);
            const ways = remote ? [remote] : type === 'contact' ? ['他过来'] : defaults;
            const display = extra.display ?? (type === 'named' ? `玩家点名：${label}` : type === 'promise' ? `约定：${label}` : type === 'errand' ? `可能回来：${label}` : label);
            const item = type === 'pocket' && pockets.find(m => m.id === id);
            const ordering = item ? { kind: 'door', ...item.ordering, id, offered: item.offered_n ?? 0,
                action: item.playerEntry?.entry === 'triggered' && !!item.playerEntry.action }
                : { kind: 'door', id, promised: type === 'promise' && ready, commitment: type === 'promise',
                    recent: ['reach', 'contact'].includes(type) && input.recentRecords?.includes(id) };
            candidates.push({ ordering, who, avatar: card.avatar, known, ready, label, display, lines: known ? [...new Set([context, label].filter(Boolean))].slice(0, 2) : [label], ways, source: { type, id }, reason, ...(Number.isInteger(at) ? { at } : {}), ...extra });
        };
        for (const c of contacts) add('contact', c.source?.id ?? c.id, true, true, c.text, c.text, c.why || c.entry, '', c.since, { ...(c.earlier?.surface ? { earlier: c.earlier } : {}), display: `${c.entry === '电话来' ? '想打电话' : c.entry === '消息来' ? '想发消息' : '可能上门'}：${c.text}` });
        if (called || requested) add('named', request?.at ?? last, true, true, `玩家${called || '叫他过来'}`, `玩家${called || '叫他过来'}`, called);
        for (const p of promises) add('promise', p.source?.id ?? p.id, p.status === '到了', true, p.text, p.text);
        // 给玩家看的那句不带后台用语（排着、到了）：只说他去办什么，办得差不多了说一声
        // T149g：去办的事全到了、回不回来写的是"没说"又没留话：也算到时候，方式用消息（最不打扰）；明写"不回来"的照旧不算
        const unsaid = errands.length > 0 && errands.every(e => e.status !== '排着') && person.plan?.back === '没说' && !person.plan?.backLine;
        const errandsDue = errands.every(e => e.status !== '排着') && person.plan?.back !== '不回来' && (['上门', '消息', '电话'].includes(person.plan?.back) || !!person.plan?.backLine || unsaid);
        if (errands.length) add('errand', errands[0].id, errandsDue, true, `在外头办事：${errands.map(e => e.text).join(' → ')}${errandsDue ? '，差不多办完了' : ''}`, context, unsaid ? '消息' : '');
        const contactPockets = new Set(pockets.filter(m => m.playerEntry?.entry === 'triggered').map(m => m.id));
        for (const m of pockets) {
            const clean = project(m);
            if (!clean || (m.surface && !clean.surface) || (!clean.surface && !clean.title)) continue;
            if (m.playerEntry?.entry === 'triggered') {
                const { way } = m.playerEntry.action;
                const label = '接续玩家已开始的联系';
                add('pocket', m.id, !m.early && !m.awaiting && !earlyPart(m), false, label,
                    [clean.title, clean.surface].filter(Boolean).join('：'), '', '', pocketAt(m), { ways: [way] });
                continue;
            }
            // 写明当面来访的（T283）：方式不看题和露面里的字；只认交付记录——它落着的那一楼是他发来的消息、来电（楼上的记号），或叩门记录记着这件用消息、电话递过
            const visit = m.visit === '当面';
            const sentFloor = visit && m.status === 'shown' ? visOf(messages.find(x => x.pos === m.settled_pos)) : null;
            const knocked = visit && m.status === 'shown' ? list(input.knocks).findLast(k => !k.ringing && k.source?.type === 'pocket' && k.source.id === m.id && ownIdentity(k)) : null;
            const delivered = sentFloor && uniqueName(sentFloor.from) ? sentFloor.way : knocked?.way;
            const way = visit ? ({ 电话: '打来电话', 消息: '发来消息' })[delivered] ?? ''
                : m.entry === '电话' ? '打来电话' : m.entry === '消息' ? '发来消息' : wayOf(`${m.title ?? ''}${m.surface ?? ''}`);
            // 旁白已经替他把消息、来电递出来了（拿出来了、不是他自己当面拿的）：门上写"发来过消息：露面那句"，方式只给那一种；
            // 进场那份接着这条说（main.arrive 看 sent：露面原文、应答带过去，别重发一遍）（场记章程 B1）
            if (m.status === 'shown' && way && !same(m.settled_by, who)) {
                const phone = way === '打来电话';
                add('pocket', m.id, true, false, `${phone ? '打来过电话' : '发来过消息'}：${String(clean.surface || clean.title || '').slice(0, 40)}`, [clean.title, clean.surface].filter(Boolean).join('：'), way, clean.surface, pocketAt(m),
                    { display: `${phone ? '打来过电话' : '发来过消息'}：${clean.surface || clean.title || ''}`, sent: { id: m.id, way: phone ? '电话' : '消息', title: clean.title ?? '', surface: clean.surface ?? '', respond: clean.respond ?? '' } });
                continue;
            }
            const saysArrival = m.entry === '找上门' && surfaceSaysWay(m.surface, who, m.entry, '上门');
            const label = way === '打来电话' ? '来电' : way === '发来消息' ? '发来短讯' : saysArrival || visit || /上门|来找|敲门/.test(`${m.title ?? ''}${m.surface ?? ''}`) ? '上门' : '可能会来';
            // 活动快到了、替它挂上门的引子，引子自己没到点（doorFor 标 early）；或递出后那条回复还没记账（标 awaiting，T081）：门上列着，但不算到时候了（T073/T081）
            // 门上的候选还没有发生：只给方式，不把有卡人的动作、私下打算或亲密原文预先交给镜头。
            const displayWay = label === '来电' ? '想打电话' : label === '发来短讯' ? '想发消息' : label === '上门' ? '可能上门' : '可能来联系';
            const surface = clean.surface || clean.title || '';
            const alreadySaysWay = surfaceSaysWay(surface, who, m.entry, label);
            add('pocket', m.id, !m.early && !m.awaiting && !earlyPart(m), false, label, [clean.title, clean.surface].filter(Boolean).join('：'), way, clean.surface, pocketAt(m), { ...(!way && m.entry === '找上门' ? { preferredWay: '上门' } : {}), ...(!way && visit ? { visit: '当面' } : {}), display: alreadySaysWay ? surface : `${displayWay}：${surface}` });
        }
        if (reached) add('reach', reach.id ?? who, true, false, reach.matter ? `可能来联系：${reach.matter}` : '可能来联系', [...new Set([reach.matterText, reach.hook, ...(reach.threads ?? []).map(r => r.text)].filter(Boolean))].join('；'));
        candidates.sort((a, b) => Number(b.ready) - Number(a.ready) || compareDoor(a, b));
        // 在压成每人一条之前保留请求，既有来意不改来源，联系方式以玩家这次动作优先。
        const withRequest = c => playerRequest && (c.source.type !== 'pocket' || !contactPockets.has(c.source.id) || c.ways.includes(playerRequest.way)) ? { ...c, playerRequest, ...(['电话', '消息', '上门'].includes(playerRequest.way) ? { ways: [playerRequest.way] } : {}) } : c;
        if (candidates[0]) {
            const top = withRequest(candidates[0]);
            // 约定只改变来由的先后，不能丢掉同一人已经递出的消息。
            const sent = top.source.type === 'promise' && candidates.find(c => c.sent)?.sent;
            items.push({ ...top, ...(sent ? { sent } : {}), alternatives: candidates.slice(1).map(withRequest) });
        }
    }
    // 一人一条（试玩 10/10：名册里同一个人有旧卡、现卡两张，门上挂了两条）：按关系表认成同一个人的几张卡只留一条——
    // 能接上的优先；再是在群里的那张、最近进过场的那张；再按由头的先后
    const members = list(input.members);
    const inGroup = i => members.some(m => m && !m.disabled && sameIdentity(i, m, roster)) ? 1 : 0;
    const anchors = input.anchors ?? {};
    // 最近进过场的那张：零长度的封段（拉进来判不在场当场封上，T070）不算进过场（用户 10/15）
    const lastIn = i => Math.max(-1, ...list(input.arrivals).filter(e => e && sameIdentity(i, e, roster)).map(e => Number(e.at)).filter(Number.isFinite),
        ...(i.avatar ? anchors[i.avatar]?.segments ?? [] : []).filter(s => !emptySegment(s)).map(s => Number(s?.from)).filter(Number.isFinite));
    const better = (a, b) => Number(b.ready) - Number(a.ready) || compareScene(doorOrder(a), doorOrder(b)) || inGroup(b) - inGroup(a) || lastIn(b) - lastIn(a) || rank(a) - rank(b);
    const one = [];
    for (const i of items) {
        const k = one.findIndex(x => sameIdentity(x, i, roster));
        if (k < 0) one.push(i);
        else if (better(i, one[k]) < 0) one[k] = i;
    }
    const ready = one.filter(i => i.ready);
    const itemsReady = [...ready].sort((a, b) => Number(b.ready) - Number(a.ready) || compareDoor(a, b)).slice(0, 3);
    const allReady = ready.sort((a, b) => compareDoor(a, b) || (a.at ?? 0) - (b.at ?? 0));
    return { items: itemsReady, allReady };
}

// 这个时段里已经到场的人（节奏上限的"已到场次数"）。T150f：只看"他来过"，不看"他在不在"——确认楼不挡，挡了上限会放过更多人
export function cameThisPart(entries, { messages, anchors, knockLive, last, now, parts, rowAt, same }) {
    const came = [];
    for (const e of entries) {
        if (!Number.isFinite(Number(e?.at)) || Number(e.at) > last + 1 || partsBetween(rowAt(Number(e.at)), now, parts) !== 0
            // 已到场次数是交付事实；本人首回的 prepare 不能提前占掉另一人的供给名额。
            || !(arrivalState(e, messages, entries, anchors, knockLive, 'fact', null) === 'live') || !e.who || came.some(w => same(w, e.who))) continue;
        came.push(e.who);
    }
    return came;
}

// 只在门对外展示与自动叩门挑人时限量；组格和等待记录仍读 doorFor 的原始 items。
export function capFresh(store, records, chatKey, { present = [], recentUser = '', timeline = null, litWho = null, litPerson = null, automatic = false, eligible = null } = {}) {
    const messages = store.currentMessages(chatKey);
    timeline ??= timelineFor(store, records, chatKey, messages);
    const { items, allReady = items } = doorFor(store, records, chatKey, { present, recentUser, timeline, automatic });
    const chat = store.requireChat(chatKey), roster = store.getCast?.(setupKeyOfChat(store, chat)) ?? [];
    const scope = activeRoster(roster), names = scope.map(c => c.name), relations = store.relationsOf?.(setupKeyOfChat(store, chat));
    const litIdentity = litPerson ?? resolveIdentity(scope, litWho).person;
    const rel = relations ? normalizeRelations(relations) : null;
    const same = (a, b) => !!a && !!b && (sameName(a, b, names) || (!!rel && !!personOf(rel, a, names) && personOf(rel, a, names) === personOf(rel, b, names)));
    const knocks = read(store, `knocks:${chatKey}`, []), arrivals = read(store, `arrivals:${chatKey}`, []);
    const entries = [...knocks, ...arrivals];
    let anchors = null;
    try { anchors = JSON.parse(chat.anchors ?? 'null'); } catch {}
    const last = messages.at(-1)?.pos ?? 0, parts = timeline.parts ?? PARTS;
    const rowAt = pos => (timeline.firmRows ?? timeline.rows)?.filter(r => r.pos <= pos).at(-1) ?? { day: timeline.firmToday ?? timeline.today, part: timeline.firmPart ?? timeline.part };
    const now = rowAt(last);
    const came = cameThisPart(entries, { messages, anchors, knockLive: store.knockLiveFor?.(chatKey), last, now, parts, rowAt, same });
    const paceValue = paceFor(store, chatKey);
    const pace = paceName(paceValue?.name ?? paceValue) ?? MID;
    const limit = PER_PART[pace];
    let used = came.length;
    const selected = eligible ? allReady.flatMap(i => {
        const allowed = [i, ...(i.alternatives ?? [])].find(c => c.ready && eligible(c));
        return allowed ? [allowed] : [];
    }) : allReady;
    return selected.map(i => {
        if (!['pocket', 'contact', 'reach'].includes(i.source.type) || i.playerRequest || i.sent || sameIdentity(i, litIdentity, scope) || came.some(w => same(w, i.who))) return i;
        if (used >= limit) return { ...i, ready: false };
        used++; return i;
    }).sort((a, b) => Number(b.ready) - Number(a.ready) || compareDoor(a, b) || (a.at ?? 0) - (b.at ?? 0));
}

const caches = new WeakMap();
export function doorFor(store, records, chatKey, { present = [], recentUser = '', timeline = null, anchor = null, contacts = null, planner = null, exhausted = null, automatic = false } = {}) {
    const chat = store.requireChat(chatKey);
    const all = store.currentMessages(chatKey);
    const match = /^(\d+):(.+)$/.exec(anchor ?? '');
    const matched = match && messageIn(all, { pos: Number(match[1]) - 1, fp: match[2] });
    const messages = matched ? all.slice(0, Number(match[1])) : all;
    // 没给时间线就自己算：场面表判"到时候了"、"先不"过没过这个时段都要它
    timeline ??= timelineFor(store, records, chatKey, messages);
    const options = { present, recentUser, timeline, anchor };
    const board = boardFor(store, records, chatKey, options);
    const pending = pendingFor(store, records, chatKey, options);
    const roster = store.getCast?.(setupKeyOfChat(store, chat)) ?? [];
    const relations = store.relationsOf?.(setupKeyOfChat(store, chat)) ?? null;
    const names = activeRoster(roster).map(e => e.name);
    const rel = relations ? normalizeRelations(relations) : null;
    const sameWho = (a, b) => sameName(a, b, names) || (!!rel && !!personOf(rel, a, names) && personOf(rel, a, names) === personOf(rel, b, names));
    const isDone = typeof records?.isDone === 'function' ? fp => records.isDone(chat.story_id, fp) : null;
    const through = messages.at(-1)?.pos ?? -1;
    const visible = records.visible(chatKey, { through }).filter(r => r.pos <= through);
    const refusalHold = refusalState(store, records, chatKey, { through }).hold;
    // 核验耗尽的口袋件（T140b 第三项）：由调用方传入同一份派生资格，只做标记（exhausted）。T173 1b 起谁有资格上门只问 supplyVerdict：
    // 耗尽算未知、按可供，照样挂在门上；什么时候叩门仍由 knock 那套判。只做标记、不滤出目录（后件依赖照旧按全目录判）
    const out = exhausted ?? supplyEligibility(store, records, chatKey, planner);
    const entryMessages = anchor === 'start' || (match && !matched) ? [] : messages;
    // 后件仍按完整目录核实前件是否已有独立收尾。
    const rawMenu = playerEntryMenuAt(store, records, chatKey, store.menuOf?.(chatKey) ?? [], entryMessages, undefined, { includeHeld: true });
    const userName = [...messages].reverse().find(m => m.is_user)?.name ?? '玩家';
    const contact = travelContactFor(store, records, chatKey, {
        menu: rawMenu, messages: entryMessages, anchor, board, reader: 'user', readerName: userName,
    });
    const heldMenus = rawMenu.filter(m => refusalHold(m.id)).map(m => m.id);
    const availability = pocketAvailabilityFor(store, records, chatKey, { menu: rawMenu, messages: entryMessages, timeline, present, board, exhausted: out, planner });
    const agreed = visible.some(r => r.promise) && rawMenu.length ? promisesNow(store, records, chatKey, {
        visible, messages, present, dayOf: timeline.dayOf, today: timeline.today, rosterNames: names, rel, tl: timeline,
        setup: store.setupOf?.(setupKeyOfChat(store, chat))?.data }).agreed : null;
    const ordering = sceneOrderContext(store, records, chatKey, { messages, visible, here: present, names, agreed });
    const sites = routePlaces(store, records, chatKey, nameFinder(rel, names), entryMessages);
    const menu = awaitingPockets(earlyLeads(store, rawMenu, timeline, { visible, messages }), { messages, isDone, record: planner?.record !== false, same: sameWho })
        .map(m => {
            const entry = hasPocketAccess(m) ? availability.get(m.id) : null;
            if (!contact(m)) return { ...m, travelContactPending: true };
            // 只有实际离开后可用的远程接续才转给既有电话或消息入口，来源仍是原口袋件。
            const relay = m.status === 'pocket' && relayAt(m, board.camera?.place, sites) && m.trigger.route.relay;
            const way = relay && remoteWay(relay);
            return { ...m, ...(way ? { entry: way, surface: relay, title: '', place: '', fit: '' } : {}), ordering: menuOrder(m, ordering), ...(entry ? { playerEntry: { allowed: entry.allowed, entry: entry.entry, action: entry.action } } : {}), ...(out(m) ? { exhausted: true } : {}) };
        });
    const holds = read(store, `arrival_hold:${chatKey}`, []);
    const arrivals = read(store, `arrivals:${chatKey}`, []), arrivalHistory = read({ getMeta: store.getRawMeta ?? store.getMeta }, `arrivals:${chatKey}`, []);
    const knocks = read(store, `knocks:${chatKey}`, []);
    let anchors = null, members = [];
    try { anchors = chat.anchors ? JSON.parse(chat.anchors) : null; } catch {}
    try { members = (chat.members ? JSON.parse(chat.members) : []).map(m => ({ avatar: m?.avatar ?? null, name: m?.name ?? null, disabled: !!m?.disabled })); } catch {}
    const request = read(store, `arrival_request:${chatKey}`);
    const dayOf = timeline?.dayOf ?? (pos => timeline?.rows?.filter(r => r.pos <= pos).at(-1)?.day ?? timeline?.today ?? 0);
    const offers = store.contactOffers?.(chatKey) ?? [];
    const lastPos = messages.at(-1)?.pos ?? 0;
    const contactEvidence = visible.filter(r => !refusalHold(r.matter?.menu));
    const people = absentPeople({ records: contactEvidence, messages, present, userName, roster, dayOf, openIdeaIds: new Set((records.openIdeas?.(chatKey) ?? []).map(r => r.id)) })
        .filter(p => (!planner?.provider || p.lastPos >= 0) && !(rel && leaderOf(rel, p.person, roster.map(e => e.name))));
    // "可能来联系"得有由头（场记章程 #2）：他和玩家之间有一件碰上了、还没下文的事才挂，label 带那件事的题；没出场过的也一样
    const reachable = people.flatMap(p => {
        // 没出场过的人也一样：门上不随机挑（他该怎么登场由规划、口袋、名册钩子排；旁白那一格里的"此刻可以有这件事"另算）
        const r = sharedMatter(contactEvidence, { person: p.person, userName, same: sameWho });
        return r ? [{ ...p, id: r.id, matter: String(r.matter?.title || r.text || '').slice(0, 24), matterText: String(r.text ?? '').slice(0, 80) }] : [];
    });
    const already = offers.find(o => o.round === String(recentUser).slice(-300));
    const justBack = store.absences?.(chatKey)?.at(-1)?.from_pos;
    const reach = contacts?.enabled === false || !recentUser || (justBack != null && lastPos - justBack <= 8) ? null
        : already ? reachable.find(p => p.person === already.person) : pickContact({ people: reachable, dayOf, lastPos, offers,
            minGap: contacts?.minGap ?? 16, periodAt: offers.length ? pocketTime(timeline).periodAt : null });
    const recentRecords = [reach?.id, ...(pending.items ?? []).filter(p => p.kind === '联系').map(p => p.source?.id ?? p.id)]
        .filter(id => Number.isSafeInteger(id) && ordering.recent({ cause: { type: 'record', id } }));
    const input = { playMode: playModeOf(store, chatKey), board, pending, recentRecords, roster, relations, menu, heldMenus, visible, holds, request, messages, userName, recentUser,
        ...(anchor === 'start' || (match && !matched) ? { candidateMessages: [] } : {}),
        playerRequests: contactRequests(store, chatKey, messages), timeline: timeline ?? {}, present, reach, anchors, arrivals, arrivalHistory, knockLive: store.knockLiveFor?.(chatKey), knocks, members, pace: paceFor(store, chatKey), ...(confirmFloorOf(store, chatKey) == null ? {} : { confirmFloor: confirmFloorOf(store, chatKey) }) };
    const key = `${chatKey}:${createHash('sha1').update(JSON.stringify(input)).digest('hex')}`;
    let cache = caches.get(store);
    if (!cache) caches.set(store, cache = new Map());
    if (cache.has(key)) return cache.get(key);
    const value = doorAt(input);
    cache.set(key, value);
    while (cache.size > 32) cache.delete(cache.keys().next().value);
    return value;
}

export function doorLines(items) {
    return !items.length ? [] : [
        '外头的人（有自己的卡，旁白不替他们写话和动作）：',
        ...items.map(item => `· ${item.who}：${item.lines.join('；')}（可选：${item.ways.join('、')}）`),
        '这几位里哪位这会儿顺理成章该出现了（说好的时候到了、玩家正往他那儿去、他该来消息了）：消息、电话写出玩家看得到的消息抬头或来电显示上的来信人名字，到这里停，正文留给他自己说；他过来、去找他，写到他出现之前那一刻停。末尾单独一行：（该来：名字／去找他、他过来、消息、电话里挑一个）。没到时候就不写这一行。一段最多点一个。',
    ];
}

// 门上长期没人时兜底挑谁（T149b）：和玩家最有牵连、又不在场的那一位。只读现有数据，不碰 doorAt 的判定。
// 分数＝亲疏（cast.closeness：名册 bond，没设按档位默认；加近几天来往、关系大事、一起在做的事、最近来往）
//   ＋他和玩家之间还开着的约定（排着、到了；每件 1 分，至多 2 分）＋最新规划里他对玩家压着的心事（1 分）＋生效的亲密线里有他和玩家（1 分）。
// 同分：离开得近的先（since 大），再按名册顺序。只挑有卡、离开过的（场面表 away／absent）；跟着别人出现的、在冷却里的（cooling(人)）不挑。
// 认人照 doorAt：名册卡按 avatar（sameIdentity）；记账、规划里写的名字按 resolveIdentity 唯一认到这张卡才算。
export function mostTied({ roster = [], board = {}, relations = null, userName = '玩家', pending = {}, hearts = [], intimate = [], closenessOf = null, cooling = () => false } = {}) {
    const names = activeRoster(roster).map(e => e.name);
    const rel = relations ? normalizeRelations(relations) : null;
    const same = (a, b) => !!a && !!b && (sameName(a, b, names) || (!!rel && !!personOf(rel, a, names) && personOf(rel, a, names) === personOf(rel, b, names)));
    const cards = roster.filter(e => isCard(e) && e.name !== '旁白' && !same(e.name, userName) && e.role !== '路过');
    const out = [];
    for (const [order, card] of cards.entries()) {
        const uniqueName = name => resolveIdentity(roster.filter(isCard), name).person?.avatar === card.avatar;
        const person = list(board.people).find(p => sameIdentity(p, card, roster));
        if (!person || !['away', 'absent'].includes(person.status)) continue;
        if (rel && leaderOf(rel, card.name, names)) continue;
        if (cooling(card)) continue;
        const promises = list(pending.items).filter(p => p.kind === '约定' && ['到了', '排着'].includes(p.status)
            && [...(p.who ?? []), ...(p.with ?? [])].some(uniqueName) && [...(p.who ?? []), ...(p.with ?? [])].some(n => same(n, userName))).length;
        const heart = list(hearts).some(h => uniqueName(String(h?.谁 ?? '').trim()) && same(String(h?.对谁 ?? '').trim(), userName)) ? 1 : 0;
        const line = list(intimate).some(x => (x?.谁 ?? []).some(uniqueName) && (x?.谁 ?? []).some(n => same(n, userName))) ? 1 : 0;
        const close = closenessOf ? Number(closenessOf(card.name, card)?.score) || 0 : 0;
        const parts = { 亲疏: close, 约定: Math.min(2, promises), 心事: heart, 亲密线: line };
        out.push({ who: card.name, avatar: card.avatar, score: Math.round(Object.values(parts).reduce((s, v) => s + v, 0) * 10) / 10, parts, since: Number(person.since ?? -1), order });
    }
    out.sort((a, b) => b.score - a.score || b.since - a.since || a.order - b.order);
    return out;
}
// 读口：从同一窗口的现有数据拼 mostTied 的输入（规划节点、亲密线由调用方给，免得这里再去读规划）
export function fallbackPick(store, records, chatKey, { timeline = null, hearts = [], intimate = [], cooling = () => false } = {}) {
    const chat = store.requireChat(chatKey);
    const messages = store.currentMessages(chatKey);
    timeline ??= timelineFor(store, records, chatKey, messages);
    const roster = store.getCast?.(setupKeyOfChat(store, chat)) ?? [];
    const visible = records.visible(chatKey);
    const lastPos = messages.at(-1)?.pos ?? 0;
    const userName = [...messages].reverse().find(m => m.is_user)?.name ?? '玩家';
    const dayOf = timeline.firmDayOf ?? timeline.dayOf ?? (() => 0);
    const openIdeaIds = new Set((records.openIdeas?.(chatKey) ?? []).map(r => r.id));
    const board = boardFor(store, records, chatKey, { present: [], timeline });
    const pending = pendingFor(store, records, chatKey, { present: [], timeline });
    const closenessOf = (name, entry) => closeness({ name, userName, entry, records: visible, dayOf, lastPos, openIdeaIds });
    return mostTied({ roster, board, relations: store.relationsOf?.(setupKeyOfChat(store, chat)) ?? null, userName, pending, hearts, intimate, closenessOf, cooling });
}
