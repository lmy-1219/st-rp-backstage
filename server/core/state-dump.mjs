// T154a 量尺：给一个 store 和一个 chatKey，把这个窗"知道的一切"倒成一份规范化、可深度比较的对象。
// 纯读：只调现有读口（historyOf、currentMessages、plansOf 的口径、menuOf、absences、contactOffers、notesOf、episodesOf、
// stateNotesOf、declarationsOf、getMeta……）和只读 SQL，不写库。
// 已知的读口副作用（幂等的派生值，不改"知道什么"）：historyOf 在分支窗还没量过共有前缀时会补写 chats.branch_len。
// records 读口要调用方传 { records }（openRecords 的返回）；不传就不倒记账那几类（table:records 为空）。
//
// 返回 { chat, know, cache }：
//   know  ：登记表里 knows=true 的每一类（键＝登记表的 key），三句判据拿它比；
//   cache ：knows=false 的类（缓存/游标/提示/序号/流水），只记有几条，不比；
//   规范化：去掉登记表 DROP_FIELDS 和该项 strip 里的字段（递归）、窗/局的随机标识换成占位、对象键排序。
import { liveEchoes, situationAftermathCheck, situationReader, situationTickTimeLive } from './situation.mjs';
import { confirmedDayFor, menuDays, timeBasisLive, timelineFor } from './slot.mjs';
import { DROP_FIELDS, TABLES, META } from './state-registry.mjs';
import { setupKeyFor } from './setup-key.mjs';
import { readRequestEvidence } from './request-evidence.mjs';
import { readRequestChoices } from './request-choice.mjs';
import { leadOf, readNoticeClaims } from './notice-claim.mjs';
import { noticeEvidenceFor } from './notice-evidence.mjs';
import { noticeClaimKey } from './notice-source.mjs';
import { requestSourceContext } from './request-source.mjs';

const CHAT = '<chat>', STORY = '<story>';
// 跟着设定归属键存的 meta；剧情进度那批（g2）跟着进度归属键；其余 story 域的（correction_rev、vis_protocol）仍按 story_id
const SETUP_TABLES = new Set(['cast', 'relations', 'setups', 'lore', 'card_groups']);
const SETUP_META = new Set(['plan_persona', 'lore_tries', 'lore_ver', 'roster_listed', 'opening_seeded', 'cast_promotion_dismissed', 'pack', 'prompt_pack', 'relations_draft']);
const PROGRESS_META = new Set(['absence_mode', 'absence_resumed_at', 'absence_mode_log', 'long_events', 'long_rolled', 'long_told', 'told', 'story_sofar', 'state_read', 'world_used', 'secret_leaks']);
const json = v => { if (v == null) return null; if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };

function canon(value, drop) {
    if (Array.isArray(value)) return value.map(v => canon(v, drop));
    if (value && typeof value === 'object') {
        const out = {};
        for (const k of Object.keys(value).sort()) if (!drop.has(k) && value[k] !== undefined) out[k] = canon(value[k], drop);
        return out;
    }
    return value;
}

// 只归整本窗的正式来源账。复用有号的共同历史由对应证据读口决定。
function requestLifeOf(store, chatKey, messages) {
    const life = json(store.getRawMeta(`request_source_life:${chatKey}`));
    if (!life) return {};
    const positionsByNumber = Map.groupBy(messages.filter(m => m.sid), m => m.sid);
    const oldNumbers = new Map();
    const numberOf = sid => {
        if (sid == null) return null;
        const current = positionsByNumber.get(sid);
        if (current) return { positions: current.map(m => m.pos) };
        if (!oldNumbers.has(sid)) oldNumbers.set(sid, oldNumbers.size + 1);
        return { historical: oldNumbers.get(sid) };
    };
    const prefix = chatKey + ':';
    const birthOf = born => {
        if (typeof born !== 'string' || !born.startsWith(prefix)) return null;
        const [revision, pos] = born.slice(prefix.length).split(':').map(Number);
        return Number.isSafeInteger(revision) && Number.isSafeInteger(pos) ? { revision, pos } : null;
    };
    const active = Number(life.revision) === Number(store.syncRevision(chatKey))
        ? Object.entries(life.active ?? {}).map(([pos, row]) => ({
            pos: Number(pos), version: json(row.version), birth: birthOf(row.born),
            number: numberOf(row.sid), pinned: row.pin != null,
        })) : [];
    const promoted = Object.entries(life.promoted ?? {}).flatMap(([born, row]) => {
        const birth = birthOf(born);
        return birth ? [{ birth, row }] : [];
    }).sort((a, b) => a.birth.revision - b.birth.revision || a.birth.pos - b.birth.pos)
        .map(({ birth, row }) => ({ birth, pos: row.pos, version: json(row.version), number: numberOf(row.sid) }));
    return active.length || promoted.length ? { active, promoted } : {};
}

export function dumpWindow(store, chatKey, { records = null, situation = null } = {}) {
    const db = store.db;
    const chat = store.requireChat(chatKey), storyId = chat.story_id;
    // T154g1：开局设定那批（名册、关系表、开局单、世界书、card_groups、规划人设、包设置……）按设定归属键读：新局＝story_id，分开存的新分支＝自己的 chatKey
    const setupKey = setupKeyFor(store, chatKey);
    const progressKey = store.progressKeyOf ? store.progressKeyOf(chatKey) : storyId;   // T154g2：剧情进度按窗（新局和旧窗＝story_id）
    const hasTable = name => !!db.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name);
    // records 由调用方传入（openRecords 开库时会跑一次迁移写库，倒出来不自己开）；situationReader 只读
    const rec = records;
    const sit = situation ?? (hasTable('situation_ticks') ? situationReader(db) : null);
    const h = store.historyOf(chatKey);
    const msgs = store.currentMessages(chatKey);
    const fps = new Set(msgs.map(m => m.fp));
    const inFps = list => list.filter(r => fps.has(r.fp));
    // records / situation 的表由各自模块开库时才建；没建的当没有
    const all = (sql, ...args) => { try { return db.prepare(sql).all(...args); } catch (e) { if (/no such table/.test(e.message)) return []; throw e; } };

    // 规划用"第几份"代替自增编号（按本窗看得见的、锚点位置排）
    const planRows = (() => {
        const keys = h.keys, rows = all(`select * from plans where chat_key in (${keys.map(() => '?').join(', ')}) and status != 'withdrawn' order by id`, ...keys)
            // 规划挂楼（T168，状态登记表）：同 store.planSeen，按编号、改稿左滑不撤
            .filter(p => h.sees(p.chat_key, p.anchor_pos, p.anchor_fp, p.anchor_sid, 'floor'))
            .filter(p => (b => !b || h.sees(p.chat_key, b.pos, b.fp, b.sid, 'floor'))(json(store.getMeta(`plan_basis:${p.id}`))))
            .sort((a, b) => (a.anchor_pos ?? -1) - (b.anchor_pos ?? -1) || a.id - b.id);
        return rows;
    })();
    const planNo = new Map(planRows.map((p, i) => [p.id, `plan${i + 1}`]));
    const menuItems = store.menuOf(chatKey, { all: true });
    const itemLabel = new Map(menuItems.map(m => [m.id, `${planNo.get(m.plan_id) ?? '?'}|${m.who}|${m.title}`]));
    // 口袋日志挂楼（T168，同 store.baseLive）
    const logRows = all(`select * from menu_log where chat_key in (${h.keys.map(() => '?').join(', ')}) order by id`, ...h.keys).filter(r => h.sees(r.chat_key, r.pos, r.fp, r.sid, 'floor'));
    const logLabel = new Map(logRows.map(r => [r.id, `${itemLabel.get(r.item_id) ?? '?'}|${r.status}|${r.pos}`]));
    const absRows = store.absences(chatKey);
    const absLabel = new Map(absRows.map(a => [a.id, a.from_fp]));
    const recRows = rec ? rec.visible(chatKey, { all: true }) : [];
    const recLabel = new Map(recRows.map(r => [r.id, `${r.fp}|${r.type}|${r.holder_name ?? ''}|${String(r.raw_text ?? r.text).slice(0, 40)}`]));

    const through = msgs.at(-1)?.pos ?? -1;
    const groupOf = new Map();
    for (const { originId, members } of rec?.eventGroups?.(chatKey, { through }) ?? [])
        for (const { recordId } of members) groupOf.set(recordId, recLabel.get(originId));
    const aftermathLive = situationAftermathCheck(store, rec, chatKey, through);
    const ticks = sit?.ticksFor(storyId, fps) ?? [];
    const tickIds = ticks.map(tick => tick.id);
    const tickOf = new Map(ticks.map(tick => [tick.id, tick]));
    const tickTimes = new Map();
    let time;
    const tickTimeLive = tick => {
        if (!tickTimes.has(tick.id)) {
            time ??= timelineFor(store, rec, chatKey, msgs);
            tickTimes.set(tick.id, situationTickTimeLive(tick, {
                messages: msgs, dayOf: time.dayOf, proofLive: proof => timeBasisLive(store, rec, chatKey, proof),
            }));
        }
        return tickTimes.get(tick.id);
    };
    const visibleSpreads = () => (sit?.spreadsOf(tickIds) ?? []).flatMap(spread => {
        if (!Object.hasOwn(spread, 'refusal_aftermath')) return [spread];
        const tick = tickOf.get(spread.tick_id);
        if (!tick || !aftermathLive(spread, tick) || !tickTimeLive(tick)) return [];
        const receipts = (Array.isArray(spread.delivery_basis) ? spread.delivery_basis : [])
            .filter(receipt => receipt?.chatKey && recLabel.has(receipt.record_id) && aftermathLive(spread, tick, receipt));
        return [{ ...spread, delivery_basis: receipts, record_id: receipts[0]?.record_id ?? null }];
    });
    const echoVersion = e => JSON.stringify([e.origin, e.id, e.version]);
    const retainedEchoes = refs => {
        const live = new Map();
        if (rec) for (const [origin, entries] of Map.groupBy(refs, e => e.origin)) {
            for (const echo of liveEchoes(store, rec, chatKey, { origin, through, includeUsed: true, ids: entries.map(e => e.id) }))
                live.set(echoVersion(echo), echo);
        }
        return live;
    };
    const visibleEchoes = rows => {
        const live = retainedEchoes(rows.filter(e => e?.version && e.origin));
        return rows.flatMap(e => {
            if (!e?.version) return !Object.hasOwn(e ?? {}, 'refusal_aftermath') || !!rec && aftermathLive(e) ? [e] : [];
            const { origin, version, ...value } = e;
            return live.has(echoVersion(e)) ? [value] : [];
        });
    };
    const readers = {
        'table:messages': () => msgs.map(m => ({ pos: m.pos, fp: m.fp, is_user: m.is_user, speaker: m.speaker, name: m.name, text: m.text, lore: m.lore, vis: m.vis, sent_at: m.sent_at })),
        'table:records': () => recRows.map(r => ({ ...r, plan_label: undefined,
            ...(groupOf.has(r.id) ? { event_group_origin: groupOf.get(r.id) } : {}) })),
        'table:extract_done': () => inFps(all('select fp from extract_done where story_id = ? order by fp', storyId)),
        'table:record_links': () => !recRows.length ? [] : all(`select l.from_id, l.to_id, l.kind, r.refusal_basis is not null or r.refusal_aftermath is not null or action.refusal_basis is not null as refusal_target
            from record_links l left join records r on r.id = l.to_id
            left join records action on r.type = '了结' and action.id = r.idea_ref where l.story_id = ? order by l.id`, storyId)
            .filter(l => recLabel.has(l.from_id) && (!l.refusal_target || recLabel.has(l.to_id)))
            .map(l => ({ from: recLabel.get(l.from_id), to: recLabel.get(l.to_id) ?? `#${l.to_id}`, kind: l.kind })),
        'table:state_notes': () => store.stateNotesOf(chatKey),
        'table:episodes': () => store.episodesOf(chatKey),
        'table:situation_ticks': () => ticks,
        'table:situation_moves': () => sit?.movesOf(tickIds) ?? [],
        'table:situation_move_reviews': () => sit?.reviewsOf(tickIds) ?? [],
        'table:situation_spreads': visibleSpreads,
        'table:situation_outcomes': () => sit?.outcomesOf(tickIds) ?? [],
        'table:chats': () => ({ members: json(chat.members), anchors: json(chat.anchors), test_slot: chat.test_slot, enabled: chat.enabled, extract_from: chat.extract_from ?? null, extract: chat.extract ?? 0 }),
        'table:event_corrections': () => rec?.eventCorrectionHistory?.(chatKey, { currentOnly: true }) ?? [],
        'table:chat_seq': () => all('select pos, fp, hidden, sent_at, mark, sw, swipes, board_mark, vis from chat_seq where chat_key = ? order by pos', chatKey),
        'table:plans': () => planRows.map(p => ({ no: planNo.get(p.id), status: p.status, reason: p.reason, story_day: p.story_day, goal: p.goal, node: json(p.node), bring_next: json(p.bring_next), anchor_pos: p.anchor_pos, anchor_fp: p.anchor_fp })),
        'table:menu': () => menuItems.map(m => ({ ...m, plan_label: planNo.get(m.plan_id) ?? null })),
        'table:menu_log': () => logRows.map(r => ({ item: itemLabel.get(r.item_id) ?? '?', status: r.status, story_day: r.story_day, pos: r.pos, fp: r.fp, by_name: r.by_name, why: r.why, basis_part: r.basis_part, pending: r.pending })),
        'table:intimate_progress': () => store.intimateProgressOf(chatKey),
        'table:intimate_stops': () => store.intimateStopsOf(chatKey),
        'table:absences': () => absRows,
        'table:slots': () => all('select speaker, anchor, text, ids, parts, ver from slots where chat_key = ? order by speaker, anchor', chatKey),
        'table:carries': () => Object.fromEntries([...new Set(all('select distinct c.speaker from carries c join chats h on h.key = c.chat_key where h.story_id = ?', storyId).map(r => r.speaker))].sort().map(sp => [sp, store.carryBefore({ chatKey, speaker: sp })]).filter(([, v]) => v.length)),
        'table:snapshots': () => all('select pos, fp, data from snapshots where chat_key = ? order by pos', chatKey),
        'table:notes': () => store.notesOf(chatKey),
        'table:contact_offers': () => store.contactOffers(chatKey),
        'table:handoffs': () => store.pendingHandoffs().filter(x => x.chat_key == null || x.chat_key === chatKey).map(x => ({ kind: x.kind, key: x.key, global: x.chat_key == null, status: x.status })),
        'table:plan_attempts': () => all('select count(*) n from plan_attempts where chat_key = ?', chatKey)[0]?.n ?? 0,
        'table:events': () => all('select kind from events where chat_key = ? order by id', chatKey).map(e => e.kind),
        'table:extract_jobs': () => all('select count(*) n from extract_jobs where chat_key = ?', chatKey)[0]?.n ?? 0,
        'table:assemble_calls': () => all('select count(*) n from assemble_calls where chat_key = ?', chatKey)[0]?.n ?? 0,
        'table:stories': () => ({ exists: !!all('select 1 from stories where id = ?', storyId).length }),
        'table:cast': () => store.getCast(setupKey),
        'table:relations': () => store.relationsOf(setupKey),
        'table:setups': () => { const s = store.setupOf(setupKey); return s ? { status: s.status, data: s.data } : null; },
        'table:lore': () => store.loreOf(setupKey),
        'table:card_groups': () => store.declarationsOf(setupKey),
        'table:card_profiles': () => store.getCast(setupKey).map(e => store.profileOf(e.avatar)).filter(Boolean).map(({ avatar, text, card_text, card_name }) => ({ avatar, text, card_text, card_name })),
    };

    // meta：按登记表逐项读（getMeta＝现在实际的读口，带来源过滤）
    const metaRows = prefix => all('select key from meta where key like ? escape \'\\\'', `${prefix.replace(/[\\_%]/g, c => '\\' + c)}:%`).map(r => r.key);
    // 值里带 { pos, fp } 的条目，那一楼在本窗序列里已经不是那条消息（删了、改了）就不算数——和 store.readMeta 里那七类、
    // 以及各读口按 pos/fp 过滤的口径一致（读口各自判，这里统一按"那一楼还是不是那条"）。数组滤元素，按人名/编号分键的对象滤值；滤空了当没有。
    // 楼号取 pos，没有 pos 的取 at（settled_contact 这类 at＝楼号）；arrived 的 at 是进场后的下一楼，另按 at-1
    const posOf = (e, shift = 0) => Number.isInteger(e?.pos) ? e.pos : Number.isInteger(e?.at) ? e.at - shift : null;
    // T169 第 3 组：at／anchor 是 { pos, fp } 的（事件余响、推演余响，读口 liveMap／liveAt 按它核）取里面那一楼
    const refOf = e => e && typeof e === 'object' && !Array.isArray(e) && typeof e.fp === 'string' && posOf(e, 0) != null ? null
        : [e?.at, e?.anchor].find(x => x && typeof x === 'object' && Number.isInteger(x.pos) && typeof x.fp === 'string') ?? null;
    const deadAt = (e, shift = 0) => e && typeof e === 'object' && !Array.isArray(e) && (refOf(e) ? !(msgs[refOf(e).pos] && h.sees(chatKey, refOf(e).pos, refOf(e).fp, refOf(e).sid))
        : posOf(e, shift) != null && typeof e.fp === 'string' && posOf(e, shift) >= 0
        && !(msgs[posOf(e, shift)] && h.sees(chatKey, posOf(e, shift), e.fp, e.sid)));   // 旧记录问主件（楼号加指纹、改稿链）
    const liveValue = (v, shift = 0) => {
        if (Array.isArray(v)) { const r = v.filter(e => !deadAt(e, shift)); return r.length ? r : null; }
        if (!v || typeof v !== 'object') return v;
        if (deadAt(v, shift)) return null;
        const vals = Object.values(v);
        const anchored = x => x && typeof x === 'object' && !Array.isArray(x) && (refOf(x) || posOf(x, shift) != null && typeof x.fp === 'string');
        if (vals.length && vals.every(x => anchored(x) || Array.isArray(x) && x.length && x.every(anchored))) {
            const r = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Array.isArray(x) ? x.filter(e => !deadAt(e, shift)) : deadAt(x, shift) ? null : x])
                .filter(([, x]) => x != null && !(Array.isArray(x) && !x.length)));
            return Object.keys(r).length ? r : null;
        }
        return v;
    };
    const requestAt = at => at ? { pos: at.pos, sw: at.sw, sentAt: at.sentAt, fp: msgs.find(m => m.pos === at.pos)?.fp } : null;
    const noticeState = entry => {
        const keys = new Set(metaRows(entry.prefix));
        if (!keys.size) return [];
        const active = store.lastReadyPlan(chatKey, { through })?.id;
        const tracked = menuItems.filter(m => (m.plan_id === active || m.kept_pos != null)
            && m.status !== 'void' && h.keys.some(origin => keys.has(noticeClaimKey(origin, m.id))));
        if (!tracked.length) return [];
        const context = requestSourceContext(store, chatKey, through, { historical: true });
        const history = new Map(store.responseMenuHistory(chatKey, { through }).map(m => [m.id, m]));
        time ??= timelineFor(store, rec, chatKey, msgs);
        const dayOf = confirmedDayFor(store, rec, chatKey, msgs);
        const menu = menuDays(store, menuItems, dayOf, { includeWithheld: true });
        const dated = new Map(menu.map(m => [m.id, m]));
        const parts = new Map(time.firmRows.filter(row => !row.unsure && !row.provisional).map(row => [row.pos, row.part]));
        const statusOf = noticeEvidenceFor(store, rec, chatKey, { menu, through, today: dayOf(through + 0.5), dayOf,
            partAt: pos => parts.get(pos), start: time.start });
        return tracked.flatMap(row => {
            const event = dated.get(row.id), lead = history.get(leadOf(event, menu)?.id);
            if (!lead || lead.requestWithdrawn) return [];
            const { state, received, canDecide, directPositions } = statusOf(event, lead);
            const direct = new Set(directPositions);
            const sources = readNoticeClaims(store, context, event, lead)
                .filter(row => !row.original || row.originalMessage || direct.has(row.message.pos))
                .map(row => ({ pos: row.message.pos, stance: row.stance,
                    originalPos: direct.has(row.message.pos) ? null : row.originalMessage?.pos ?? null }))
                .sort((a, b) => a.pos - b.pos || a.stance.localeCompare(b.stance) || a.originalPos - b.originalPos);
            if (!sources.length) return [];
            return [{ menu: itemLabel.get(event.id), lead: itemLabel.get(lead.id), state, received, canDecide,
                sources: [...new Map(sources.map(value => [JSON.stringify(value), value])).values()] }];
        }).sort((a, b) => a.menu.localeCompare(b.menu));
    };
    const readMeta = entry => {
        if (entry.prefix === 'situation_echo_consumptions') {
            const rows = store.planEchoConsumptions(chatKey, { through, messages: msgs });
            const live = retainedEchoes(rows.map(row => row.echo));
            return rows.flatMap(({ echo, pos }) => {
                const original = live.get(echoVersion(echo));
                return original ? [{ pos, who: original.who, intention: original.intention }] : [];
            });
        }
        if (entry.prefix === 'request_source_life') return requestLifeOf(store, chatKey, msgs);
        if (entry.prefix === 'request_choice') return readRequestChoices(store, rec, chatKey).map(e => ({
            menu: itemLabel.get(e.menu), part: e.part, pos: e.pos, choice: e.choice, revision: e.revision,
        }));
        if (entry.prefix === 'request_evidence') return readRequestEvidence(store, rec, chatKey).map(e => ({
            menu: itemLabel.get(e.menu), part: e.part, proposed: e.proposed, received: e.received, canDecide: e.canDecide, missing: e.missing,
            proposedAt: requestAt(e.proposedAt), receivedAt: requestAt(e.receivedAt), decisionAt: requestAt(e.decisionAt),
        }));
        if (entry.prefix === 'notice_claim') return noticeState(entry);
        const out = {};
        if (entry.scope === 'global') {   // 无后缀的全局键，键名就是前缀本身
            const v = store.getMeta(entry.prefix);
            return v == null ? out : { '-': json(v) };
        }
        const base = entry.scope === 'story' ? (SETUP_META.has(entry.prefix) ? setupKey : PROGRESS_META.has(entry.prefix) ? progressKey : storyId) : chatKey;
        if (entry.prefix === 'arrivals') {   // 进场记账是"顺着父窗读"的：sourceProjection 读同局各窗，只到分叉点（和 store.readMeta 顺父窗读共用 inheritedMeta）
            const list = store.inheritedMeta(chatKey, 'arrivals', '', (hh, origin, e) => hh.sees(origin, Number(e.at) - 1, e.fp, e.sid, 'version'), true)
                .flatMap(({ raw, keep }) => Array.isArray(raw) ? raw.filter(keep) : []);
            const live = list.length ? list : null;
            return live == null ? out : { '-': live };
        }
        // 按窗的键：本窗没有、父窗（到分叉点）有的，照读口（store.getMeta 顺父窗读，T169 第 3 组）问本窗自己的键名
        const own = entry.scope === 'window' ? new Set([...metaRows(entry.prefix), ...h.keys.slice(1).flatMap(o => metaRows(entry.prefix)
            .filter(k => k.slice(entry.prefix.length + 1).startsWith(o) && [':', undefined].includes(k[entry.prefix.length + 1 + o.length]))
            .map(k => `${entry.prefix}:${chatKey}${k.slice(entry.prefix.length + 1 + o.length)}`))]) : metaRows(entry.prefix);
        for (const key of own) {
            const rest = key.slice(entry.prefix.length + 1);
            let name = null, value;
            if (entry.scope === 'window' || entry.scope === 'story') {
                if (rest !== base && !rest.startsWith(base + ':')) continue;
                name = rest.slice(base.length + 1) || '-';
            } else if (entry.scope === 'plan') {
                const id = Number(rest); if (!planNo.has(id)) continue;
                name = planNo.get(id);
            } else if (entry.scope === 'step') {
                const id = Number(rest);
                name = entry.prefix === 'menu_proof' ? logLabel.get(id) : entry.prefix === 'back_planned' ? absLabel.get(id) : itemLabel.get(id);
                if (name == null) continue;
            } else if (entry.scope === 'fp') {
                if (!fps.has(rest)) continue;
                name = rest;
            } else continue;
            value = store.getMeta(key);
            if (value == null) continue;
            value = liveValue(json(value), ['arrived', 'away_plan'].includes(entry.prefix) ? 1 : 0);   // T169：去向的 at 也是下一楼（同 validAwayPlan）
            if (value == null) continue;
            if (entry.prefix === 'situation_echoes' && Array.isArray(value)) {
                value = visibleEchoes(value);
                if (!value.length) continue;
            }
            if (entry.prefix === 'replan_of') value = planNo.get(Number(value)) ?? value;
            out[name] = value;
        }
        return out;
    };

    const know = {}, cache = {};
    const finish = (value, entry) => {
        const drop = new Set([...DROP_FIELDS, ...(entry.strip ?? [])]);
        // 这批类（设定归属键下的表和 meta）：设定归属键（story_id 或分开存的新分支自己的 chatKey）统一成占位，两个窗才能直接比；别的类照旧
        const setupClass = entry.kind === 'table' ? SETUP_TABLES.has(entry.table) : SETUP_META.has(entry.prefix);
        const raw = JSON.stringify(value ?? null);
        const progressClass = entry.kind === 'meta' && PROGRESS_META.has(entry.prefix);
        const text = (setupClass ? raw.replaceAll(setupKey, STORY) : progressClass ? raw.replaceAll(progressKey, STORY) : raw).replaceAll(chatKey, CHAT).replaceAll(storyId, STORY);
        return canon(JSON.parse(text), drop);
    };
    for (const entry of TABLES) {
        if (entry.dump === false) continue;
        const read = readers[entry.key];
        if (!read) throw new Error(`state-dump: 登记表里的 ${entry.key} 没有读法`);
        (entry.knows ? know : cache)[entry.key] = entry.knows ? finish(read(), entry) : (v => Array.isArray(v) ? v.length : v)(read());
    }
    for (const entry of META) {
        if (entry.should === 'counter') continue;
        const value = readMeta(entry);
        if (entry.knows) know[entry.key] = finish(value, entry);
        else cache[entry.key] = Object.keys(value).length;
    }
    const sorted = o => Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]]));
    return { chat: { total: msgs.length }, know: sorted(know), cache: sorted(cache) };
}






