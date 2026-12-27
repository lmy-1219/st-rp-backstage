// 本机后台的存储：局（story）、窗口（chat）、消息正文、每个窗口当前的消息序列、钉住的材料格。
// 消息按内容指纹去重、按局共享：分支之间共用前缀，不重复上传也不重复抽取。
// 一个窗口"现在有哪些消息"只看它当前的序列；改稿、删稿、换 swipe 之后，旧版本自然不再可见。
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { liveEpisodes } from './episodes.mjs';
import { arrivalBasis, sourceProjection, sourceRows, liveAnchors, cutBranchAnchors, setSourceContext, presenceOpts, presentIn, situationReceiptBounds, situationReceiptIndex, situationReceiptMessage } from './landing.mjs';
import { identifyNode, createMenuVerifier, effectivePlanNode } from './held.mjs';
import { sourceVersion } from './board.mjs';
import { bindHistoricalMenuSource, bindResponsePartsVersion, currentMenuRecords, matchesResponsePartsVersion, menuEvidenceVersion, menuRecordVersion, menuSource, shownMenuProofLive } from './menu-evidence.mjs';
import { readResponseFacts, responseBasisLive } from './response-facts.mjs';
import { requestSourceContext } from './request-source.mjs';
import { OPTIONAL_WAIT, boundedOptionalWaitMaterial, optionalWaitFits, optionalWaitSources } from './optional-wait.mjs';
import { locateNoticeFloor, noticeFloor, noticeDisapproves } from './notice-source.mjs';
import { PARSED_RESPONSE_INITIATOR, PARSED_RESPONSE_PARTS, fullResponse, publicResponse } from './response-parts.mjs';
import { decideRecordKnowledge, recordAudienceFor, legacyMenuCopies, knowsByName, setRecordCallContexts, recordReceiptRows } from './records.mjs';
import { callContexts } from './arrival.mjs';
import { visibilityTag, visOf, visibleTo, wayOf, isPlayerDm, dmTo } from './visibility.mjs';
import { measure } from './request-timing.mjs';
import { weekOf } from './drift.mjs';
import { messageBasis } from './source-basis.mjs';
import { freshChain, freshAncestorIn, legacySame, sourceView, sameText, sameSource, sameFloor, messageIn } from '../extension/source-valid.mjs';
import { sameIdentity, resolveIdentity, cardMeta } from './cast.mjs';
import { activeRoster, callAudienceOf, isCard, statusMark } from '../extension/sync.mjs';
import { HERE, statusStateNotes } from './state.mjs';
import { scaleOf } from './timescale.mjs';
import { normalizeRelations } from './relations.mjs';
import { META } from './state-registry.mjs';
import { nameFinder, promiseDependency, promiseProofReader, promiseVersion, timelineFor } from './plan-fulfillment.mjs';
import { ARRANGEMENT_RECEIPT } from './arrangement-receipt.mjs';
import { STAGE_RECEIPT } from './stage-receipt.mjs';
import { stageVerdictLive } from './stage-evidence.mjs';
import { promiseRefusalView } from './promises.mjs';
import { evaluationState, isVerifyVeto, mainScene, EXPIRY_REVIEW, ECHO_PREDECESSOR_MISSING, PLAN_FULFILLMENT, candidateBlocked, fulfillmentBlocked, fulfillmentWithdraws, supplyVerdict, optionalWaitBlocked } from './plan-supply.mjs';

// 按函数对象登记，不导出；只有正式绑定和统一派生 API 能创建合法的来源读口。
const KNOCK_READERS = new WeakSet();
export function assertKnockReader(reader, caller) {
    if (process.env.RP_STRICT_PHASE !== '1' || reader == null) return;
    if (KNOCK_READERS.has(reader)) return;
    readerError(caller, '收到未带正式记号的读口；请用 store.knockLiveFor / store.deriveReader');
}
function readerError(caller, message) {
    const error = new Error(`${caller.name} ${message}`);
    Error.captureStackTrace(error, caller);
    error.message += `；调用位置：${error.stack.split('\n')[1]?.trim() ?? caller.name}`;
    throw error;
}
function requirePhase(options, caller) {
    if (process.env.RP_STRICT_PHASE !== '1') return;
    if (options && Object.hasOwn(options, 'phase') && ['prepare', 'fact'].includes(options.phase)) return;
    readerError(caller, "必须显式传入 phase: 'prepare' 或 'fact'");
}
const registerReader = reader => { KNOCK_READERS.add(reader); return reader; };

// 这几种重新规划（玩家转向、弄断、局面变了）交回以后，旧节点里还在口袋里的事一并撤下（menuOf），要用的规划者重写进新的事件（用户 10/4）。
export const RETIRES_POCKET = new Set(['turn', 'broken', 'shift']);
// 菜单日志里的"留下"（章程 H3）：新规划的规划者答了留的旧件——不改它在哪一步，只让它换了规划也接着排、接着在口袋里（menuOf）
export const KEPT = 'kept';
// 菜单日志里的"新规划接手"（T173）：新规划生效时，旧规划里还排着、规划者没答留／撤／换就看不见了的件，逐件记一步，只留痕——
// 菜单回放不认这一步（件的去留照旧由 menuOf 的 included 管，2c 再改）
export const HANDOVER = 'handover';
export const HANDOVER_WHY = '新规划接手，未作答';
// 核验否决（T173 1b）：核验收下「前提没了／演过了／办完了」时记一步，why 写是哪一类。和 handover 一样只留痕：
// 去留照旧由 menuOf 读核验时现算（来源删了、依据变了又核成还成立，件照样回来），菜单回放和 updateMenu 查最近一步都不认它
export const VETO = 'veto';
export const TRACE_ONLY = `'${HANDOVER}', '${VETO}', 'response_given'`;
const PLAN_SOURCES = new Set(['auto','auto-retry','behind-reroll','pending-reroll','next-node','panel-repair','panel-abandon','handoff-retry','handoff','supplement','button','repair']);
const safePlanSource = value => PLAN_SOURCES.has(value) ? value : null;
// 请求诊断只收时间、长度与固定原因；任何正文、地址或错误原文都不进这格。
function safePlanTimings(value) {
    if (!Array.isArray(value)) return [];
    const codes = new Set(['UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_SOCKET','UND_ERR_ABORTED','ECONNRESET','ECONNREFUSED','ETIMEDOUT','ENOTFOUND','EAI_AGAIN','EPIPE','ABORT_ERR','ERR_STREAM_PREMATURE_CLOSE']);
    return value.slice(0, 128).filter(t => t && Number.isSafeInteger(t.sentAt) && t.sentAt >= 0).map(t => {
        const row = {};
        for (const k of ['sentAt','headersAt','firstDataAt','firstTextAt','lastDataAt','endedAt']) row[k] = Number.isSafeInteger(t[k]) && t[k] >= t.sentAt ? t[k] : null;
        row.receivedBytes = Number.isSafeInteger(t.receivedBytes) && t.receivedBytes >= 0 ? t.receivedBytes : 0;
        row.endReason = ['complete','error','retry'].includes(t.endReason) ? t.endReason : null;
        row.errorCode = codes.has(t.errorCode) ? t.errorCode : null;
        row.httpStatus = Number.isInteger(t.httpStatus) && t.httpStatus >= 100 && t.httpStatus <= 599 ? t.httpStatus : null;
        row.finishReason = ['stop','length','max_tokens','end_turn','stop_sequence','tool_calls','function_call','content_filter','refusal','pause_turn','model_context_window_exceeded'].includes(t.finishReason) ? t.finishReason : null;
        return row;
    });
}

export function planFailure(error) {
    if (error?.planRepair) return 'bad_answer';
    const text = String(error?.message ?? error ?? '');
    if (/plan_(?:withdrawn|superseded|late)/.test(text)) return 'late';
    if (/content_filter|refusal/.test(text)) return 'filtered';
    if (/model_http_(?:502|503|504|529)/.test(text)) return 'overloaded';
    if (/model_truncated|model_stream_cut/.test(text)) return 'truncated';
    if (/timeout|超时|model_no_response/i.test(text)) return 'timeout';
    if (/no_content/.test(text)) return 'empty';
    if (/bad_json|bad_structure|no_content|refusal|一件都没过|一条都没过/.test(text)) return 'bad_answer';
    if (/budget|no_api/.test(text)) return 'unavailable';
    return 'connection';
}

// 六格（章程 F1）落账：列名 purpose、trig、ttl、premise、if_taken、if_sunk；读出来（menuOf）是 purpose、trigger、ttl、premise、ifTaken、ifSunk
// 再加一格类别（章程 J1）：列名、读出来都是 category——撑的是开局单类别里的哪一样（简报数最近两份各类别排了几件）；没有这一格的旧件是空的
// 再加收尾、变数（章程 K1）：列名 close_text、twist；读出来 close_text 和 closeText 都有（K2 读 m.close_text ?? m.closeText），twist 原样
// 再加引子（章程 L1）：列名、读出来都是 lead——有日子的现场活动配的那件找上门的题；没有的是空的
// 再加来访（T283）：列名、读出来都是 visit，只有「当面」一个值；没写明的读出来没有这一格
const CELL_COLS = 'purpose, trig, ttl, premise, if_taken, if_sunk, category, close_text, twist, lead, intimate, visit';
const cellValues = m => [m.purpose || null, m.trigger ? JSON.stringify(m.trigger) : null, m.ttl ? JSON.stringify(m.ttl) : null, m.premise || null, m.ifTaken || null, m.ifSunk || null, m.category || null, m.closeText || null, m.twist || null, m.lead || null, m.intimate ? JSON.stringify(m.intimate) : null, m.visit || null];
const CELL_MARKS = CELL_COLS.split(',').map(() => '?').join(', ');
const fromJson = v => { if (v == null || v === '') return null; try { return JSON.parse(v); } catch { return null; } };
const storedVisibilityTag = value => value === 'null' ? null : visibilityTag(value);
// 坏标暂停授权，包住上个私标以保留原凭据；只有有效标签或明确清标能解除。
function invalidVisibility(prior) {
    const tag = storedVisibilityTag(prior);
    if (tag === false) return prior;
    return tag && tag.way !== '上门' ? JSON.stringify([tag]) : 'false';
}
function uniqueVisibilityRow(prior, incoming, x, pos) {
    if (!prior) return null;
    const date = x.d ?? null;
    const old = prior.filter(row => row.sent_at === date);
    const next = incoming.filter(row => (row.d ?? null) === date);
    if (old.length !== 1 || next.length !== 1 || (x.w != null && old[0].sw != null && x.w !== old[0].sw)) return null;
    return date !== null || old[0].pos === pos ? old[0] : null;
}
function readCells(m) {
    m.trigger = fromJson(m.trig);
    m.ttl = fromJson(m.ttl);
    m.ifTaken = m.if_taken ?? null;
    m.ifSunk = m.if_sunk ?? null;
    m.closeText = m.close_text ?? null;
    if (m.intimate) m.intimate = fromJson(m.intimate); else delete m.intimate;
    if (!m.visit) delete m.visit;   // 来访（T283）：没写明的件读出来和以前一样，没有这一格
    return m;
}
// 同一拍子（章程 F1 重复不收）：同线、同用意、题相近（互相包含，或有两个实在的两字词一样）
const WEAK_BIGRAM = /^[的了是着在也就都和与把被给让向从到很还又再才只么吗呢吧啊]|[的了是着吗呢吧啊]$/;
const bigrams = t => new Set((String(t ?? '').match(/[一-鿿]{2,}/g) ?? []).flatMap(w => [...w].slice(0, -1).map((_, i) => w.slice(i, i + 2))).filter(w => !WEAK_BIGRAM.test(w)));
export function titleNear(a, b) {
    const x = String(a ?? '').trim(), y = String(b ?? '').trim();
    if (x.length < 2 || y.length < 2) return false;
    if (x.includes(y) || y.includes(x)) return true;
    const bx = bigrams(x);
    return [...bigrams(y)].filter(w => bx.has(w)).length >= 2;
}
export const sameBeat = (old, n) => !!String(old?.line ?? '').trim() && String(old.line).trim() === String(n?.line ?? '').trim()
    && !!old.purpose && old.purpose === n.purpose && titleNear(old.title, n.title);

const EDIT_RUN = 6;
const CAMERA_LABEL = '旁白';   // 镜头那张卡在组格时用的名字（slot.CAMERA_NAME）：它的消息记成 narrator
// 这条消息是不是他（who）的回复：非玩家，名字对得上（same 可换成按名册认同一个人），或镜头那张卡对旁白消息。menuOf 的"递出后他回了没"和 planner.awaitingExtract 共用
export const hisReply = (row, who, same = (a, b) => a === b) => !!row && !row.is_user && (row.name === who || same(row.name, who) || (who === CAMERA_LABEL && row.speaker === 'narrator'));
// 用户在消息上点的剧情日期（N-265）：day＝从这条起算新的一天｜same＝这里没有跨天｜d:N＝这条是第 N 天；后面可以带 @时段（10/3：时段也能手动改）
export const DAY_MARK = /^(?:day|same|d:\d{1,4})?(?:@(?:早上|上午|中午|下午|傍晚|晚上|深夜|凌晨))?$/;
export const validMark = k => typeof k === 'string' && k !== '' && DAY_MARK.test(k);   // 中间连着改至多几条还认作就地改稿（inPlaceEdits）
const SCHEMA = `
create table if not exists stories(
  id text primary key, label text, created_at text not null);
create table if not exists card_groups(
  story_id text primary key, data text not null, version integer not null, updated_at text not null);
create table if not exists chats(
  key text primary key, story_id text not null references stories(id), parent_key text,
  st_chat_id text, group_id text, label text,
  members text, anchors text,
  test_slot integer not null default 0, enabled integer not null default 1,
  joined_at text not null, synced_at text);
create table if not exists messages(
  story_id text not null, fp text not null,
  is_user integer not null, speaker text not null, name text, text text not null,
  first_seen text not null,
  primary key(story_id, fp));
create table if not exists chat_seq(
  chat_key text not null, pos integer not null, fp text not null,
  hidden integer not null default 0, sent_at text, board_mark text, status_notes text,
  primary key(chat_key, pos));
create index if not exists chat_seq_fp on chat_seq(chat_key, fp);
create table if not exists lore(
  story_id text not null, ekey text not null, hash text not null, world text, title text, text text,
  verdict text, source text, updated_at text not null,
  primary key(story_id, ekey));
create table if not exists slots(
  chat_key text not null, speaker text not null, anchor text not null,
  text text not null, created_at text not null,
  primary key(chat_key, speaker, anchor));
create table if not exists contact_offers(
  id integer primary key autoincrement, chat_key text not null, person text not null, day integer not null,
  at integer not null, round text not null, speaker text, created_at text not null);
create table if not exists card_profiles(
  avatar text primary key, hash text not null, text text, updated_at text not null);
create table if not exists cast(
  story_id text not null, avatar text not null, name text not null, role text not null, hook text,
  set_by text not null default 'auto', updated_at text not null,
  primary key(story_id, avatar));
create table if not exists absences(
  id integer primary key autoincrement, chat_key text not null, from_fp text not null, to_fp text,
  started_at text not null, ended_at text not null, hours real not null, days integer not null,
  seen text not null default '[]', created_at text not null,
  unique(chat_key, from_fp));
create table if not exists meta(key text primary key, value text);
create table if not exists event_corrections(
  id integer primary key autoincrement, chat_key text not null references chats(key), change text not null);
create index if not exists event_corrections_window on event_corrections(chat_key, id);
create trigger if not exists authorize_event_correction after insert on event_corrections begin
  insert into meta(key, value) values ('authorization_rev:' || new.chat_key, '1')
  on conflict(key) do update set value = value + 1;
end;
create table if not exists plans(
  id integer primary key autoincrement, chat_key text not null, status text not null, reason text, story_day integer not null,
  provider text, brief text, raw text, goal text, bring_next text, error text, created_at text not null, ready_at text);
create table if not exists plan_attempts(
  id text primary key, plan_id integer not null, node_id integer not null, chat_key text not null,
  entry text not null, model text, thinks integer not null, brief_chars integer not null,
  output_chars integer not null default 0, internal_retries integer not null default 0,
  stage text not null, finish_reason text, failure text, status text not null,
  started_at text not null, finished_at text, elapsed_ms integer);
create index if not exists plan_attempts_chat on plan_attempts(chat_key, started_at);
create table if not exists intimate_progress(
  id integer primary key autoincrement, chat_key text not null, plan_id integer,
  people text not null, current_text text not null, basis text not null,
  story_day integer not null, pos integer, fp text, source text not null);
create table if not exists intimate_stops(
  id integer primary key autoincrement, chat_key text not null, people text not null,
  story_day integer not null, place text, part text, pos integer, fp text);
create table if not exists menu(
  id integer primary key autoincrement, plan_id integer not null, chat_key text not null, who text not null, title text not null,
  surface text not null, respond text not null, sink text, fit text, weight text, ready_day integer not null,
  status text not null default 'waiting', pocket_day integer, updated_at text not null);
create table if not exists handoffs(
  id integer primary key autoincrement, kind text not null, key text, chat_key text, status text not null default 'pending',
  payload text not null, result text, created_at text not null, closed_at text);
create table if not exists setups(
  id integer primary key autoincrement, story_id text not null, status text not null, data text, source text,
  unchecked text, error text, cost real, created_at text not null, updated_at text not null);
create table if not exists menu_log(
  id integer primary key autoincrement, chat_key text not null, item_id integer not null, status text not null,
  story_day integer, pos integer not null, fp text, created_at text not null);
create table if not exists notes(
  id integer primary key autoincrement, chat_key text not null, kind text not null, text text not null,
  story_day integer, pos integer, used_in_plan integer, cleared integer not null default 0, created_at text not null);
create table if not exists relations(
  story_id text primary key, data text not null, set_by text, updated_at text not null);
create table if not exists events(
  id integer primary key autoincrement, chat_key text, at text not null, kind text not null, detail text);
create table if not exists state_notes(
  id integer primary key autoincrement, story_id text not null, fp text not null, who text not null, aspect text not null, text text not null,
  created_at text not null);
create index if not exists state_notes_fp on state_notes(story_id, fp);
-- 场次摘要（core/episodes.mjs，N-284）：第 from_pos～to_pos 条的一段经过；span＝那几条消息的指纹串，对不上就作废
create table if not exists episodes(
  id integer primary key autoincrement, story_id text not null, from_pos integer not null, to_pos integer not null, span text not null,
  place text, present text not null default '[]', text text not null, edited integer not null default 0, model text, created_at text not null);
create index if not exists episodes_story on episodes(story_id, from_pos);
`;

// 一条消息的身份：谁说的 + 说了什么。浏览器端用同样的算法（extension/sync.mjs）。
export function fingerprint(isUser, speaker, text) {
    return createHash('sha256').update(`${isUser ? 1 : 0}\u0001${speaker}\u0001${text}`).digest('hex').slice(0, 32);
}
const isFp = fp => typeof fp === 'string' && /^[0-9a-f]{32}$/.test(fp);
export function validSwipeEvidence(x) {
    return !Object.hasOwn(x, 'swipes') || (Array.isArray(x.swipes) && x.swipes.length > 0 && x.swipes.length <= 10000
        && Number.isInteger(x.w) && x.w >= 0 && x.w < x.swipes.length
        && Array.from({ length: x.swipes.length }, (_, i) => Object.hasOwn(x.swipes, i) && (x.swipes[i] === null || isFp(x.swipes[i]))).every(Boolean)
        && x.swipes[x.w] === x.f);
}

// 改稿链（旧读法）收在「来源有效」主件里（T168），这里只转出给老调用方。
export { freshChain, freshAncestorIn };

// 序列一下子少了很多条，多半是聊天文件塌了（N-51），先不认，等用户确认。
export function looksCollapsed(oldLength, newLength) {
    return oldLength >= 20 && newLength < oldLength * 0.5 && oldLength - newLength >= 10;
}

function countBy(values) {
    const counts = new Map();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    return counts;
}

// 新旧两个序列按内容比：多出来的、少掉的各几条（同内容重复出现也算数）。
export function diffSequences(oldFps, newFps) {
    const before = countBy(oldFps), after = countBy(newFps);
    let added = 0, removed = 0;
    for (const [fp, n] of after) added += Math.max(0, n - (before.get(fp) ?? 0));
    for (const [fp, n] of before) removed += Math.max(0, n - (after.get(fp) ?? 0));
    return { added, removed };
}

const DECLARATION_TYPE = '同一人不同经历';
const EMPTY_DECLARATIONS = Object.freeze({ groups: Object.freeze([]), version: 0 });
const declarationError = message => Object.assign(new Error('人物关系声明：' + message), { status: 400 });
function validateDeclarations(value, stored = false) {
    if (!Array.isArray(value)) throw declarationError('须填写组列表，清空请用 []');
    const seen = new Set();
    return Array.from(value, group => {
        if (['不同人、认知共享', '不同人认知共享', '认知共享'].includes(group?.类型)) throw declarationError('「不同人、认知共享」下一单支持');
        if (group?.类型 !== DECLARATION_TYPE) throw declarationError('只接受「同一人不同经历」');
        if (!Array.isArray(group.卡) || Array.from(group.卡).some(id => typeof id !== 'string' || !/^[^<>:"/\\|?*\x00-\x1f]+\.(png|webp|jpe?g|gif)$/i.test(id)))
            throw declarationError('请填写确切的卡文件名');
        const 卡 = [...new Set(group.卡)];
        if (卡.length < 2) throw declarationError('每组至少选两张不同的卡');
        if (stored && 卡.length !== group.卡.length) throw declarationError('已存组内有重复卡');
        if (卡.some(id => seen.has(id))) throw declarationError('各组有重叠的卡，请整理后再保存');
        for (const id of 卡) seen.add(id);
        return Object.freeze({ 类型: DECLARATION_TYPE, 卡: Object.freeze(卡) });
    });
}

export function declarationGroupsOf(store, story) {
    return store.cachedDeclarations(story).groups;
}

export function memberReaderKind(avatar) {
    if (avatar === 'user' || avatar === 'narrator') return avatar;
    if (typeof avatar !== 'string' || !avatar) return 'no-avatar';
    if (avatar.startsWith('face:')) return 'face';
    return avatar.startsWith('name:') ? 'name' : 'card';
}

export function openStore(file) {
    const db = new DatabaseSync(file);
    let confirmedDayOf = null, confirmedDaysOf = null, confirmedPointOf = null;
    const setConfirmedDayOf = (fn, daysFn = null, pointFn = null) => { confirmedDayOf = fn; confirmedDaysOf = daysFn; confirmedPointOf = pointFn; };
    const basisLive = (chatKey, pos, basisDay, basisPart = null) => {
        if (basisPart == null) return !Number.isFinite(basisDay) || !confirmedDayOf || (Number.isInteger(pos) && confirmedDayOf(chatKey, pos) >= basisDay);
        if (!Number.isFinite(basisDay) || !Number.isInteger(pos) || !confirmedPointOf) return false;
        const point = confirmedPointOf(chatKey, pos), parts = point?.parts ?? [];
        const before = parts.indexOf(basisPart), now = parts.indexOf(point?.part);
        return before >= 0 && Number.isFinite(point?.day) && (point.day > basisDay || (point.day === basisDay && now >= before && now >= 0));
    };
    const timeProofLive = (chatKey, proof) => {
        if (!proof?.sentAt || !currentMessages(chatKey).some(m => m.pos === proof.pos && sameText(m.fp, proof.fp)
            && m.sent_at === proof.sentAt)) return false;
        if (!confirmedPointOf) return true;
        const point = confirmedPointOf(chatKey, proof.pos);
        return point?.day === proof.day && point?.version === proof.version;
    };
    db.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 3000;');
    db.exec(SCHEMA);
    for (const column of ['partial text', 'continuation text', 'partial_kind text', 'repairable integer not null default 0', 'repair_error text', 'repaired integer not null default 0', 'source text', 'response_input text']) {
        try { db.exec(`alter table plan_attempts add column ${column}`); } catch {}
    }
    try { db.exec("alter table plan_attempts add column request_timings text not null default '[]'"); } catch {}
    try { db.exec('alter table slots add column ids text'); } catch {}
    try { db.exec('alter table chat_seq add column mark text'); } catch {}   // 用户在这条消息上点的剧情日期：day＝从这条起算新的一天｜same＝这里没有跨天｜d:N＝这条是第 N 天（存在消息的附加字段里，同步时带过来）
    try { db.exec('alter table slots add column carry text'); } catch {}   // 老地方：余波原来跟着钉住的格子存，现在搬到 carries（下面）
    try { db.exec('alter table slots add column parts text'); } catch {}   // 分块放时各块的文字（9/29）
    // 情绪余波（mood.mjs）：这一格给了、他之后几次开口还要接着的。单独存，不跟着"钉住"走——第一个开口的人到点先给纯程序那一格、
    // 不钉住（D-100），余波也得记下。
    db.exec('create table if not exists carries(chat_key text not null, speaker text not null, anchor text not null, carry text not null, created_at text not null, primary key(chat_key, speaker, anchor))');
    try { db.exec("insert or ignore into carries(chat_key, speaker, anchor, carry, created_at) select chat_key, speaker, anchor, carry, created_at from slots where carry is not null"); } catch {}
    try { db.exec('alter table cast add column priority integer not null default 0'); } catch {}   // 名册里用户勾的"优先"
    try { db.exec('alter table cast add column bond integer'); } catch {}
    try { db.exec('alter table cast add column gender text'); } catch {}
    try { db.exec('alter table cast add column interests text'); } catch {}
    try { db.exec('alter table cast add column call text'); } catch {}   // 新面孔没名字时怎么叫（N-269：生人在正文里叫出名字以前只用称呼）
    try { db.exec('alter table cast add column stranger integer'); } catch {}   // 新面孔是不是生人（1＝生人，0＝街坊熟人，null＝没说）
    try { db.exec('alter table cast add column is_group integer not null default 0'); } catch {}
    try { db.exec('alter table card_profiles add column card_text text'); } catch {}   // 卡的正文（规划前备料时给 Gemini 读，D-109 第 3 步；只在本机数据库里）
    try { db.exec('alter table card_profiles add column card_hash text'); } catch {}
    try { db.exec('alter table card_profiles add column card_name text'); } catch {}   // 这一局里用户改过的"兴趣和习惯"（空＝用读卡写的那份，card_profiles）   // 基础亲疏 0～5（空＝按档位默认）   // 这一格用了哪些记录（别让同一件旧事轮轮都被想起）
    try { db.exec('alter table plans add column anchor_pos integer'); } catch {}   // 规划是在哪条消息之后要的（删到它之前＝撤回）
    try { db.exec('alter table plans add column anchor_fp text'); } catch {}
    try { db.exec('alter table chats add column branch_len integer'); } catch {}
    try { db.exec('alter table chats add column event_correction_cut integer'); } catch {}
    try { db.exec('alter table chats add column extract_from integer'); } catch {}   // 自动记账从第几条起（老窗口接入时只记接入以后的；空＝从头）   // 分支出来时和上一个窗口共有的前缀条数
    try { db.exec('alter table absences add column story text'); } catch {}   // 离开期间各人以为的、做了的（模型推的，JSON）
    try { db.exec('alter table absences add column story_status text'); } catch {}   // working｜ready｜failed
    try { db.exec('alter table menu add column know text'); } catch {}   // 这件事露面时牵头的人知道什么、看到什么（规划者写）
    try { db.exec('alter table menu add column line text'); } catch {}   // 哪条线（感情线、工作线、某人的关系线……）
    try { db.exec('alter table menu add column after_title text'); } catch {}
    try { db.exec('alter table menu add column motif text'); } catch {}
    try { db.exec('alter table menu add column anchor_pos integer'); } catch {}   // 后来补进节点的几件：挂在哪条消息上（删到它之前就撤回）
    try { db.exec('alter table menu add column anchor_fp text'); } catch {}   // 这件事是哪一类（规划者写，母题账用）   // 在哪件之后（同一份规划里那件的题）
    try { db.exec('alter table plans add column node text'); } catch {}
    try { db.exec('alter table plans add column response_input text'); } catch {}
    try { db.exec('alter table menu add column promise_ref integer'); } catch {}
    try { db.exec('alter table menu add column offscreen integer'); } catch {}
    // 怎么进场（找上门／到现场／镜头外，质量窗 10/5 方案）；到现场的：在哪、谁去、去的由头
    try { db.exec('alter table menu add column origin text'); } catch {}   // 来由（用户 10/7）：这件事背后是怎么回事——规划者写，有人追查时才交给镜头一截
    try { db.exec('alter table menu add column cause_ref text'); } catch {}   // 可核的起因；与不向前台直递的 origin 分开
    try { db.exec('alter table menu add column entry_basis text'); } catch {}   // 到场前投影只保存来源引用
    for (const col of ['entry', 'place', 'goer', 'errand', 'signpost']) { try { db.exec(`alter table menu add column ${col} text`); } catch {} }   // 镜头外：玩家不在时发生在牵头的人身上（规划者写的）
    try { db.exec('alter table slots add column ver text'); } catch {}
    for (const table of ['slots', 'carries']) try { db.exec(`alter table ${table} add column authorization text`); } catch {}
    try { db.exec('alter table menu_log add column by_name text'); } catch {}
    try { db.exec('alter table menu_log add column pending integer not null default 0'); } catch {}
    // 六格（章程 F1）：用意、触发（JSON）、时效（JSON）、前提、接了会怎样、没接会怎样；菜单项上读作 purpose、trigger、ttl、premise、ifTaken、ifSunk
    for (const col of ['purpose', 'trig', 'ttl', 'premise', 'if_taken', 'if_sunk', 'category', 'close_text', 'twist', 'lead', 'intimate', 'visit']) { try { db.exec(`alter table menu add column ${col} text`); } catch {} }   // intimate：亲密线四格 JSON，旧件为 null
    try { db.exec('alter table menu_log add column why text'); } catch {}   // 这一步为什么（过期了"没赶上：……"、前提不成立、被新规划替换）
    try { db.exec('alter table menu_log add column basis_part text'); } catch {}
    try { db.exec('alter table menu_log add column by_plan integer'); } catch {}
    // 每条消息当最后一条时的小快照（rewind.mjs：删回去以后拿重算的和它比，对不上的亮出来）
    db.exec('create table if not exists snapshots(chat_key text not null, pos integer not null, fp text not null, data text not null, at text not null, primary key(chat_key, fp))');   // 交给某人那一格里的一步（递给他、用上了、顺带提了）：等他那条回复（方案 删消息等于没发生过）
    try { db.exec('alter table messages add column lore text'); } catch {}
    try { db.exec('alter table messages add column vis text'); } catch {}   // 谁看得见（extra.rp_vis：{ from, way, to? }，发消息、打电话来的那条只有本人、玩家、旁白看得见；visibility.mjs）   // 生成这条时酒馆真触发的世界书条目（"书|uid" 的 JSON 数组；质量窗 10/2：记账时这几条给全文）   // 递给了谁（N-277：口袋里别人牵头的事递出去就先锁给他）
    try { db.exec('alter table chat_seq add column sw integer'); } catch {}   // 正在用的是第几版左滑（分清改稿和左滑，N-271）   // 钉住那一格时的代码指纹（slot.SLOT_CODE）   // 跟着哪件约定（N-268：规划者写的；到了那天和它一起给，不让路）   // 节点规划：局面、目标、算成、落空、跨度、各条线、往后（JSON）
    try { db.exec('alter table chat_seq add column swipes text'); } catch {}
    try { db.exec('alter table chat_seq add column board_mark text'); } catch {}
    try { db.exec('alter table chat_seq add column status_notes text'); } catch {}
    try { db.exec('alter table chat_seq add column vis text'); } catch {} // SQL NULL 继承旧正文标签，JSON null 明确公开。
    try { db.exec('alter table chat_seq add column sid text'); } catch {}   // T168：这一楼的 rpeSourceId（前端补号后随同步带来；旧行为空，按旧读法认）
    // T168：新记录挂上楼的编号（rpeSourceId）；旧行为空，按旧读法认。挂楼还是挂版见 state-registry
    for (const [table, col] of [['plans', 'anchor_sid'], ['menu', 'anchor_sid'], ['menu_log', 'sid']]) try { db.exec(`alter table ${table} add column ${col} text`); } catch {}
    // 清掉挂在空消息上的改稿链（试玩 10/7）：生成时的空占位被当成改稿，空消息的指纹人人一样，把不相干的几条串到了一起——
    // 昨天的"此刻的样子"、旧账的接续跟着链跑到了今天的消息上。以后同步不再挂（sync 里滤掉），这里把已经挂上的拆掉；没有就不动
    try {
        const blank = new Set(db.prepare("select fp from messages where trim(coalesce(text, '')) = ''").all().map(r => r.fp));
        if (blank.size) {
            const del = db.prepare('delete from meta where key = ?');
            for (const r of db.prepare("select key, value from meta where key like 'fresh_from:%'").all()) if (blank.has(r.key.slice('fresh_from:'.length)) || blank.has(r.value)) del.run(r.key);
        }
    } catch {}
    const now = () => new Date().toISOString();
    const tx = fn => {
        db.exec('begin immediate');
        try { const result = fn(); db.exec('commit'); return result; }
        catch (error) { db.exec('rollback'); memoStore.clear(); setSourceContext(db, sourceContext); throw error; }
    };
    // 预备句柄复用（10/16 提速：以前每次 q() 都重新 prepare，一轮几千次）；.all()/.get() 都是一次取完，复用没有重入问题
    const stmts = new Map();
    const q = sql => { let s = stmts.get(sql); if (!s) { s = db.prepare(sql); stmts.set(sql, s); } return s; };
    // 读缓存（10/16 提速）：同一连接上任何一次写都让 total_changes 变，变了就全清；一轮里几十次重读消息、状态、meta 只算一次。
    // 返回的是数组的浅拷贝（谁 sort 都不影响别人），行对象共用——别就地改行
    const changesQ = q('select total_changes() n');
    const memoStore = new Map(), externalQ = q('pragma data_version');
    let dataVersion = externalQ.get().data_version;
    const externalVersion = () => {
        const version = externalQ.get().data_version;
        if (version !== dataVersion) {
            dataVersion = version; memoStore.clear(); declarationCache.clear(); setSourceContext(db, sourceContext);
        }
        return version;
    };
    const memo = (name, key, fn, copy = v => v) => {
        const ver = changesQ.get().n;
        let slot = memoStore.get(name);
        if (!slot || slot.ver !== ver) { slot = { ver, map: new Map() }; memoStore.set(name, slot); }
        if (slot.map.has(key)) return copy(slot.map.get(key));
        const v = fn();
        slot.map.set(key, v);
        return copy(v);
    };
    const declarationRow = story => q('select data, version from card_groups where story_id = ?').get(story);
    function readDeclarations(story) {
        const row = declarationRow(story);
        if (!row) return EMPTY_DECLARATIONS;
        try {
            const groups = validateDeclarations(JSON.parse(row.data), true);
            if (!Number.isSafeInteger(row.version) || row.version < 1) throw Error('版本无效');
            return Object.freeze({ groups: groups.length ? Object.freeze(groups) : EMPTY_DECLARATIONS.groups, version: row.version });
        } catch (error) { throw new Error('已存人物关系声明损坏：' + error.message, { cause: error }); }
    }
    let declarationGeneration = 0;
    const declarationCache = new Map();
    function cachedDeclarations(story) {
        if (db.isTransaction) return readDeclarations(story);
        const cached = declarationCache.get(story);
        if (cached?.generation === declarationGeneration) return cached.value;
        const value = readDeclarations(story);
        declarationCache.set(story, { generation: declarationGeneration, value });
        return value;
    }
    function putDeclarations(story, groups, version) {
        const saved = tx(() => {
            if (version !== (declarationRow(story)?.version ?? 0))
                throw Object.assign(new Error('另一页已改过人物关系声明，请重新打开'), { status: 409 });
            groups = validateDeclarations(groups);
            q('insert or replace into card_groups(story_id, data, version, updated_at) values (?, ?, ?, ?)').run(story, JSON.stringify(groups), version + 1, now());
            return { groups, version: version + 1 };
        });
        declarationGeneration++;
        return saved;
    }
    const copyArr = a => [...a];
    const getChat = q('select * from chats where key = ?');
    const splitQ = q('select 1 from meta where key = ?');   // setupKeyOf 用：开库时就备好句柄（热路径读口不能现场 prepare）
    const castByStory = q(`select c.avatar, c.name, c.gender, c.role, c.hook, c.priority, c.bond, c.set_by, c.call, c.stranger, c.is_group, coalesce(c.interests, p.text) interests, c.interests is not null interests_own
                  from cast c left join card_profiles p on p.avatar = c.avatar where c.story_id = ? order by c.name`);
    const logEvent = q('insert into events(chat_key, at, kind, detail) values (?, ?, ?, ?)');
    const log = (chatKey, kind, detail) => logEvent.run(chatKey, now(), kind, JSON.stringify(detail ?? null));
    // 快照：一条消息当最后一条时各处的样子（rewind.mjs）。同一条覆盖；一个窗口只留最近 400 条的
    function putSnapshot(chatKey, { pos, fp, data }) {
        q('insert into snapshots(chat_key, pos, fp, data, at) values (?, ?, ?, ?, ?) on conflict(chat_key, fp) do update set pos = excluded.pos, data = excluded.data, at = excluded.at').run(chatKey, pos, fp, JSON.stringify(data), now());
        q('delete from snapshots where chat_key = ? and pos < (select max(pos) from snapshots where chat_key = ?) - 400').run(chatKey, chatKey);
    }
    function snapshotOf(chatKey, fp) { const r = q('select pos, fp, data from snapshots where chat_key = ? and fp = ?').get(chatKey, fp); return r ? { ...r, data: JSON.parse(r.data) } : null; }

    // ---------- T154g1：开局设定按"设定归属键"存（D-405 第 2 条：分支时带一份走，之后各改各的）----------
    // 没有 setup_split 标记的窗（新局、这一版以前开出来的旧窗）：键＝story_id，父子共用一份，行为不变。
    // 这一版以后开出来的新分支：键＝子窗自己的 chatKey，开分支时把父窗当时那一份整份复制过来。
    const SETUP_META = ['plan_persona', 'lore_tries', 'lore_ver', 'roster_listed', 'pack', 'prompt_pack', 'relations_draft'];
    const SETUP_META_PREFIX = ['opening_seeded', 'cast_promotion_dismissed'];
    function setupKeyOf(chatKey) {
        const chat = requireChat(chatKey);
        return memo('setup_split', chatKey, () => !!splitQ.get(`setup_split:${chatKey}`)) ? chatKey : chat.story_id;
    }
    // 旧 id → 新 id（复制开局单各版时 id 会换）：子窗继承来的规划里记着父窗那一版的前史证据，核对时先经这份对照（held.nodeContext）
    function setupIdMap(chatKey) { try { return JSON.parse(getRawMeta(`setup_idmap:${chatKey}`) ?? '{}') ?? {}; } catch { return {}; } }
    function forkSetup(parentKey, branchKey) {
        const from = setupKeyOf(parentKey), to = branchKey;
        q('insert or replace into cast(story_id, avatar, name, role, hook, set_by, updated_at, priority, bond, gender, interests, call, stranger, is_group) select ?, avatar, name, role, hook, set_by, updated_at, priority, bond, gender, interests, call, stranger, is_group from cast where story_id = ?').run(to, from);
        q('insert or replace into relations(story_id, data, set_by, updated_at) select ?, data, set_by, updated_at from relations where story_id = ?').run(to, from);
        q('insert or replace into lore(story_id, ekey, hash, world, title, text, verdict, source, updated_at) select ?, ekey, hash, world, title, text, verdict, source, updated_at from lore where story_id = ?').run(to, from);
        q('insert or replace into card_groups(story_id, data, version, updated_at) select ?, data, version, updated_at from card_groups where story_id = ?').run(to, from);
        // 开局单：只带确认过的各版（草稿、分格中、失败的不带），按原来的先后和时间保留
        const idMap = {};
        for (const r of q("select * from setups where story_id = ? and status = 'confirmed' order by id").all(from))
            idMap[r.id] = Number(q('insert into setups(story_id, status, data, source, unchecked, error, cost, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
                .run(to, r.status, r.data, r.source, r.unchecked, r.error, r.cost, r.created_at, r.updated_at).lastInsertRowid);
        const composed = {};
        for (const [a, b] of Object.entries(setupIdMap(parentKey))) if (idMap[b] != null) composed[a] = idMap[b];
        Object.assign(composed, idMap);
        if (Object.keys(composed).length) setMeta(`setup_idmap:${to}`, JSON.stringify(composed));
        for (const name of SETUP_META) {
            let v = getRawMeta(`${name}:${from}`);
            if (v == null) continue;
            if (name === 'relations_draft') try { const d = JSON.parse(v); if (d && idMap[d.setupId] != null) v = JSON.stringify({ ...d, setupId: idMap[d.setupId] }); } catch {}
            setMeta(`${name}:${to}`, v);
        }
        for (const prefix of SETUP_META_PREFIX)
            for (const r of q('select key, value from meta where key like ? escape ?').all(`${prefix}:${from.replace(/[\\_%]/g, c => '\\' + c)}:%`, '\\'))
                setMeta(`${prefix}:${to}:${r.key.slice(prefix.length + from.length + 2)}`, r.value);
        setMeta(`setup_split:${to}`, '1');
    }

    // ---------- T154g2：剧情进度按窗存（D-405：玩家在切点之后才触发的进度不出现在子窗，子窗自己玩出的也不改父窗）----------
    // 没有 progress_split 标记的窗（新局、这一版以前开出来的旧窗，含 g1 时开出来的分支）：键＝story_id，父子共用一份，行为不变。
    // 这一版以后开出来的新分支：键＝子窗自己的 chatKey；开分支时整份带过去，第一次量出切点（branchLen）时按楼号/指纹截一次，认不出位置的不带。
    // absence_resumed_at 是毫秒时间戳基点（游标），按窗存但不复制，子窗自己重算。
    // 不按窗的：correction_rev（共用记录被纠正的版本号，只用来让缓存失效）、vis_protocol（同局消息格式标记，同步时重推）——都不是"这个窗知道的东西"，保持按局。
    const PROGRESS_META = ['absence_mode', 'absence_mode_log', 'long_events', 'long_rolled', 'long_told', 'told', 'story_sofar', 'state_read', 'world_used', 'secret_leaks'];
    function progressKeyOf(chatKey) {
        const chat = requireChat(chatKey);
        return memo('progress_split', chatKey, () => !!splitQ.get(`progress_split:${chatKey}`)) ? chatKey : chat.story_id;
    }
    function forkProgress(parentKey, branchKey) {
        const from = progressKeyOf(parentKey);
        for (const name of PROGRESS_META) {
            const v = getRawMeta(`${name}:${from}`);
            if (v != null) setMeta(`${name}:${branchKey}`, v);
        }
        setMeta(`progress_split:${branchKey}`, '1');
    }
    // 切点量出来以后（n＝和父窗共有的前缀条数，own＝这个窗的指纹序列）：只留切点以前的。唯一调用点是 branchLen 刚写下 branch_len 的那一刻（已有值就提前返回），所以只会跑一次。
    function cutProgress(chatKey, n, own) {
        if (!getRawMeta(`progress_split:${chatKey}`)) return;
        sealAbsences(chatKey, n, own);
        const live = (pos, fp) => Number.isInteger(pos) && pos >= 0 && pos < n && typeof fp === 'string' && own[pos] != null && sameMessage(own[pos], fp);
        const read = name => { try { return JSON.parse(getRawMeta(`${name}:${chatKey}`) ?? 'null'); } catch { return null; } };
        const put = (name, value) => {
            const empty = value == null || (Array.isArray(value) ? !value.length : typeof value === 'object' && !Object.keys(value).length);
            setMeta(`${name}:${chatKey}`, empty ? null : JSON.stringify(value));
        };
        const list = name => { const v = read(name); return Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []; };
        const events = list('long_events').filter(e => Number.isFinite(e.起_pos) && e.起_pos < n);
        put('long_events', events);
        // 掷过的周没有楼号：只留到"留下来的最后一件事所在那一周"；更晚的周让子窗自己重掷（同一局同一周掷出来一样，不会重复起事）
        const rolled = read('long_rolled');
        const lastWeek = Math.max(-1, ...events.filter(e => Number.isFinite(e.起)).map(e => weekOf(e.起, setupOf(progressKeyOfSetup(chatKey))?.data ?? undefined)));
        put('long_rolled', rolled && typeof rolled === 'object' && !Array.isArray(rolled) ? Object.fromEntries(Object.entries(rolled).filter(([w]) => /^\d+$/.test(w) && Number(w) <= lastWeek)) : null);
        put('long_told', list('long_told').filter(t => live(t.pos, t.fp)));
        put('told', list('told').filter(t => live(t.at, t.fp)));
        put('world_used', list('world_used').filter(u => live(u.pos, u.fp)));   // 旧格式纯数字没有楼号，不带
        put('secret_leaks', list('secret_leaks').filter(x => x.at && live(x.at.pos, x.at.fp)));   // 没记楼号的不带
        const seen = new Set();
        for (const fp of own.slice(0, n)) for (const f of freshChain(fp, p => getMeta(`fresh_from:${p}`))) seen.add(f);
        const reads = read('state_read');
        put('state_read', Array.isArray(reads) ? reads.filter(f => typeof f === 'string' && seen.has(f)) : null);
        // 前情大意是一整段话盖到哪几个节点：节点都在切点以前才整段带，有一个在切点以后就不带（让子窗从头续写）
        // 离开模式：按切点那一刻父窗的值（absence_mode_log 里每次切换记着楼号/指纹）；没有记录的旧值定位不了，不带，子窗用默认（跟着配置）
        const modeLog = list('absence_mode_log').filter(e => e.pos === -1 || live(e.pos, e.fp));
        setMeta(`absence_mode:${chatKey}`, modeLog.at(-1)?.mode ?? null);
        put('absence_mode_log', modeLog);
        const sofar = read('story_sofar');
        const planAt = id => q('select chat_key, anchor_pos, anchor_fp from plans where id = ?').get(id);
        put('story_sofar', sofar && Array.isArray(sofar.ids) && sofar.ids.length && sofar.ids.every(id => { const p = planAt(id); return p && live(p.anchor_pos, p.anchor_fp); }) ? sofar : null);
    }
    const progressKeyOfSetup = chatKey => setupKeyOf(chatKey);
    // T154i 第四十二封：新分支第一次量出切点时，把继承来的每条离开记录此刻的进度（读过/处理/故事/天数）封存进子窗自己的 absence_ov 覆盖，
    // 之后父窗再改行、子窗再改覆盖互不影响。和 cutProgress 同一时机（只跑一次）；没有 progress_split 标记的旧窗、新局不封存，照旧读公共行值。
    function sealAbsences(chatKey, n, own) {
        const chat = getChat.get(chatKey);
        if (!chat?.parent_key) return;
        for (const a of absences(chat.parent_key)) {
            if (a.chat_key === chatKey || !Number.isInteger(a.from_pos) || a.from_pos >= n || own[a.from_pos] == null || !sameMessage(own[a.from_pos], a.from_fp)) continue;
            if (getMeta(`absence_ov:${chatKey}:${a.from_fp}`) != null) continue;
            setMeta(`absence_ov:${chatKey}:${a.from_fp}`, JSON.stringify({ seen: a.seen, story_status: a.story_status ?? null, story: a.story ?? null, days: a.days }));
        }
    }

    // 这一窗的离开模式（real｜pause｜null＝跟着配置）：写值的同时记下是在第几楼切的，开分支时才能按切点取当时的值
    function setAbsenceMode(chatKey, mode) {
        const key = progressKeyOf(chatKey), last = currentMessages(chatKey).at(-1);
        let log = []; try { log = JSON.parse(getRawMeta(`absence_mode_log:${key}`) ?? '[]') ?? []; } catch {}
        setMeta(`absence_mode:${key}`, mode ?? null);
        setMeta(`absence_mode_log:${key}`, JSON.stringify([...(Array.isArray(log) ? log : []), { mode: mode ?? null, pos: last?.pos ?? -1, fp: last?.fp ?? null }].slice(-50)));
    }

    function requireChat(chatKey) {
        const chat = getChat.get(chatKey);
        if (!chat) throw Object.assign(new Error('unknown_chat'), { status: 404 });
        return chat;
    }

    const memberNameIndexes = new Map();
    function memberNameIndex(chatKey) {
        const raw = q('select members from chats where key = ?').get(chatKey)?.members ?? null;
        const cached = memberNameIndexes.get(chatKey);
        if (cached?.raw === raw) return cached.lookup;
        let members;
        try { members = JSON.parse(raw); } catch {}
        const valid = Array.isArray(members) && members.every(m => m && typeof m === 'object' && !Array.isArray(m)
            && (m.avatar == null || typeof m.avatar === 'string') && (memberReaderKind(m.avatar) !== 'card' || typeof m.name === 'string'));
        const cards = valid ? members.filter(m => memberReaderKind(m.avatar) === 'card') : [];
        const pairs = new Set(cards.map(m => JSON.stringify([m.name, m.avatar])));
        const state = raw === null ? 'missing' : valid ? 'ready' : 'damaged';
        let lookup = cached?.lookup;
        if (cached?.state !== state || cached.pairs.size !== pairs.size || [...pairs].some(pair => !cached.pairs.has(pair))) {
            const byName = Map.groupBy(cards, m => m.name);
            for (const [name, group] of byName) byName.set(name, new Set(group.map(m => m.avatar)));
            lookup = name => {
                if (state !== 'ready') return { status: state };
                const avatars = byName.get(name);
                if (!avatars) return { status: 'not-found' };
                return { status: avatars.size === 1 ? 'unique' : 'multiple', count: avatars.size, avatars: avatars.values() };
            };
        }
        memberNameIndexes.set(chatKey, { raw, state, pairs, lookup });
        return lookup;
    }

    // 每次读取重新取快照。stableNameAt 由调用方按笔确认历史标签，当前名册唯一不能代替这一证据。
    function recordKnowledgeFor(reader, { speakerName, through = Infinity, stableNameAt, projected = false, same = (a, b) => a === b } = {}) {
        const { chatKey, avatar, kind } = reader;
        if (!chatKey || kind !== memberReaderKind(avatar)) return () => ({ allow: false, reason: 'identity-pending' });
        const names = memberNameIndex(chatKey);
        const window = currentMessages(chatKey).filter(m => m.pos <= through);
        const messages = new Map(window.map(m => [m.pos, m])), userName = window.findLast(m => m.is_user)?.name;
        const jobs = projected ? null : new Set(q('select id from extract_jobs where chat_key = ?').all(chatKey).map(row => row.id));
        const presentAt = presenceAtFor(chatKey, window);
        const sourceOf = record => {
            if (record.status !== 'ok' || record.source_basis || jobs && (record.source_unknown !== false || !jobs.has(record.job_id))) return null;
            const message = messages.get(record.pos);
            // 记账记录挂版原字（从正文推出）：那一楼这一版的字（主件 sameText），出处实例再核编号外的版凭据
            if (!message || !sameText(message.fp, record.fp) || !projected && !message.sent_at) return null;
            const raw = record.source_instance, ref = typeof raw === 'string' ? fromJson(raw) : raw;
            if (!projected && raw != null && (ref?.ambiguous || !sameSource(ref, message) || ref.sentAt !== message.sent_at
                || (ref.sw !== message.sw && !(ref.legacy && ref.sw == null)) || (ref.revision != null && ref.revision !== message.doorRevision))) return null;
            return message;
        };
        return record => decideRecordKnowledge(record, reader, { speakerName, names, sourceOf, stableNameAt, same, userName, projected, presentAt });
    }
    // 某张卡某一楼在不在场（问在场主件，口径 B）；这个窗从没送过区间（系统不管）返回 null（N-40）
    function presenceAtFor(chatKey, messages) {
        const chat = requireChat(chatKey), anchors = fromJson(chat.anchors);
        if (anchors == null) return null;
        const members = fromJson(chat.members) ?? [], arrivals = fromJson(getRawMeta(`arrivals:${chatKey}`)) ?? [];
        const opts = presenceOpts(messages, { arrivals, group: !!chat.group_id, members });
        return (avatar, pos) => presentIn(anchors, avatar, pos, opts);
    }

    function newChat({ storyId, parentKey = null, stChatId, groupId, label }) {
        const key = 'c-' + randomUUID();
        q(`insert into chats(key, story_id, parent_key, st_chat_id, group_id, label, joined_at)
           values (?, ?, ?, ?, ?, ?, ?)`).run(key, storyId, parentKey, stChatId ?? null, groupId ?? null, label ?? null, now());
        return key;
    }

    // 新接入一个窗口 = 开一局新的。同一个聊天重复接入（比如 ST 连发了两次切换事件）就返回已有的那条。
    function join({ stChatId, groupId = null, label = null }) {
        groupId ||= null;
        return tx(() => {
            const existing = q(`select key, story_id from chats where st_chat_id = ? and coalesce(group_id, '') = coalesce(?, '')
                                order by joined_at desc limit 1`).get(stChatId, groupId);
            if (existing) return { chatKey: existing.key, storyId: existing.story_id, status: 'existing' };
            const storyId = 's-' + randomUUID();
            q('insert into stories(id, label, created_at) values (?, ?, ?)').run(storyId, label, now());
            const chatKey = newChat({ storyId, stChatId, groupId, label });
            log(chatKey, 'join', { stChatId, groupId });
            return { chatKey, storyId, status: 'joined' };
        });
    }

    // 打开一个带着我们标记的窗口：同一个 / 改了名 / 分支出来的（元数据被 ST 原样复制过来）。
    // siblings：浏览器知道的同组其他聊天 id；旧 id 还在 ⇒ 这是分支，旧 id 没了 ⇒ 是改名。
    function open({ chatKey, stChatId, groupId = null, siblings = null, mainChat = null }) {
        groupId ||= null;
        const resolve = writing => {
            const chat = getChat.get(chatKey);
            if (!chat) return { status: 'unknown' };
            const changedHome = (chat.group_id || null) !== groupId;
            if (!changedHome && chat.st_chat_id === stChatId)
                return { status: 'same', chatKey, storyId: chat.story_id, enabled: !!chat.enabled };
            const oldStillThere = changedHome || (Array.isArray(siblings) ? siblings.includes(chat.st_chat_id) : !!mainChat);
            const conflict = () => { throw Object.assign(new Error('聊天文件归属待核对'), { status: 409 }); };
            if (groupId || changedHome) {
                const targets = q("select key, parent_key, story_id, enabled from chats where st_chat_id = ? and coalesce(group_id, '') = coalesce(?, '') limit 2").all(stChatId, groupId);
                if (targets.length) {
                    const [target] = targets;
                    if (targets.length !== 1 || target.parent_key !== chatKey || target.story_id !== chat.story_id) conflict();
                    return { status: 'branch', chatKey: target.key, storyId: target.story_id, enabled: !!target.enabled };
                }
            }
            if (!writing) return tx(() => resolve(true));
            if (!oldStillThere) {
                q('update chats set st_chat_id = ? where key = ?').run(stChatId, chatKey);
                log(chatKey, 'renamed', { from: chat.st_chat_id, to: stChatId });
                return { status: 'renamed', chatKey, storyId: chat.story_id, enabled: !!chat.enabled };
            }
            const branchKey = newChat({ storyId: chat.story_id, parentKey: chatKey, stChatId, groupId, label: chat.label });
            q(`update chats set members = ?, anchors = ?, test_slot = ?, extract_from = ? where key = ?`)
                .run(chat.members, chat.anchors, chat.test_slot, chat.extract_from ?? null, branchKey);
            // 记账跟着上一个窗口（D-100）：它开着，分支也开着。
            try { q('update chats set extract = ? where key = ?').run(chat.extract ?? 0, branchKey); } catch {}
            const drafts = getRawMeta(`door_handoffs:${chatKey}`);
            if (drafts) setMeta(`door_handoffs:${branchKey}`, drafts);
            q('update chats set event_correction_cut = (select coalesce(max(id), 0) from event_corrections) where key = ?').run(branchKey);
            forkSetup(chatKey, branchKey);
            forkProgress(chatKey, branchKey);
            log(branchKey, 'branch', { parent: chatKey, stChatId });
            return { status: 'branch', chatKey: branchKey, storyId: chat.story_id, enabled: true };
        };
        return resolve(false);
    }

    // 接入时自动开的记账：从哪条记起等第一次同步再定（见 sync）。
    function autoExtract(chatKey) { q('update chats set extract_from = -1 where key = ?').run(chatKey); }

    function setEnabled({ chatKey, enabled }) {
        requireChat(chatKey);
        q('update chats set enabled = ? where key = ?').run(enabled ? 1 : 0, chatKey);
        log(chatKey, enabled ? 'enabled' : 'disabled');
        return { ok: true };
    }

    function setOptions({ chatKey, testSlot }) {
        requireChat(chatKey);
        if (typeof testSlot === 'boolean') q('update chats set test_slot = ? where key = ?').run(testSlot ? 1 : 0, chatKey);
        return { ok: true };
    }

    // 上传正文。指纹对不上的拒收（防止传错窗口或内容被截断）。
    function putMessages({ chatKey, messages }) {
        const chat = requireChat(chatKey);
        // 同一条早先传过但没带世界书（生成完还没记上就先同步了）：补上
        const insert = q(`insert into messages(story_id, fp, is_user, speaker, name, text, first_seen, lore, vis)
                          values (?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict(story_id, fp) do update set lore = coalesce(messages.lore, excluded.lore), vis = coalesce(excluded.vis, messages.vis)
                          where excluded.lore is not null or excluded.vis is not null`);
        const rejected = [];
        let stored = 0, changedVis = false;
        tx(() => {
            for (const m of messages) {
                if (fingerprint(!!m.u, m.s, m.t) !== m.f) { rejected.push(m.f); continue; }
                const tag = visibilityTag(m.v);
                const prior = tag !== null && q('select vis from messages where story_id = ? and fp = ?').get(chat.story_id, m.f);
                const vis = tag === false ? invalidVisibility(prior?.vis) : tag && JSON.stringify(tag);
                if (prior && vis !== prior.vis) changedVis ||= JSON.stringify(tag) !== JSON.stringify(storedVisibilityTag(prior.vis));
                stored += Number(insert.run(chat.story_id, m.f, m.u ? 1 : 0, m.s, m.n ?? null, m.x ? '' : m.t, now(), m.l?.length ? JSON.stringify(m.l) : null, vis).changes);
            }
            if (changedVis) bumpAuthorization(`story:${chat.story_id}`);
        });
        return { stored, rejected };
    }

    // 同名多版本卡以群里唯一在用的头像为准；只改这一局的名册，不碰读卡资料。
    function alignCastToGroup(storyId, members, chatKey = null) {
        if (!Array.isArray(members) || !members.length) return [];
        const inGroup = new Set(members.map(m => m?.avatar).filter(a => typeof a === 'string' && a));
        if (!inGroup.size) return [];
        const rows = q('select avatar, name, role, hook, priority, bond, call, stranger, gender, is_group, interests, set_by, updated_at from cast where story_id = ?').all(storyId);
        const byName = new Map();
        for (const row of rows) {
            if (!row.name || row.name === CAMERA_LABEL || !/\.(png|webp|jpe?g|gif)$/i.test(row.avatar) || row.avatar.startsWith('face:')) continue;
            if (!byName.has(row.name)) byName.set(row.name, []);
            byName.get(row.name).push(row);
        }
        const rank = role => ({ '主要': 3, '可能登场': 2, '路过': 1 })[role] ?? 0;
        const aligned = [];
        for (const [name, versions] of byName) {
            if (versions.length < 2) continue;
            const present = versions.filter(v => inGroup.has(v.avatar));
            if (present.length !== 1) continue;
            const current = present[0];
            const others = versions.filter(v => v !== current);
            if (current.role === '不用') {
                const source = others.filter(v => v.role !== '不用').sort((a, b) =>
                    Number(b.set_by === 'user') - Number(a.set_by === 'user') || rank(b.role) - rank(a.role)
                    || b.updated_at.localeCompare(a.updated_at) || a.avatar.localeCompare(b.avatar))[0];
                if (!source) continue;
                q(`update cast set role = ?, hook = ?, priority = ?, bond = ?, call = ?, stranger = ?, gender = ?, is_group = ?,
                   interests = case when interests is null or trim(interests) = '' then ? else interests end,
                   set_by = ?, updated_at = ? where story_id = ? and avatar = ?`)
                    .run(source.role, source.hook, source.priority, source.bond, source.call, source.stranger, source.gender,
                        source.is_group, source.interests, source.set_by, now(), storyId, current.avatar);
            }
            for (const old of others) {
                if (old.role === '不用' && old.set_by === 'user') continue;
                q("update cast set role = '不用', set_by = 'user', updated_at = ? where story_id = ? and avatar = ?")
                    .run(now(), storyId, old.avatar);
                log(chatKey, 'cast_group_aligned', { storyId, name, from: old.avatar, to: current.avatar });
                aligned.push({ name, from: old.avatar, to: current.avatar });
            }
        }
        return aligned;
    }

    const syncRevision = chatKey => q('select value from meta where key = ?').get(`sync_rev:${chatKey}`)?.value ?? 0;
    const awayTailCuts = new Map();
    const awayTailCutRevision = (chatKey, pos) => awayTailCuts.get(chatKey)?.findLast(cut => cut.from <= pos)?.revision ?? 0;

    // 补救 ①（删不掉，写进回执）：尾删时清掉被删楼上的人工离场和去向。
    // 旧档：没编号的人工离场只有楼号加指纹，她库里旧去向也没有 send_date 之类凭据，尾删后同文同楼补回分不出来，只能写时清（批 4 删）。
    // 新记录：manualAt 带编号，这里按编号找楼；但去向本身（at/fp）的读口（validAwayPlan 等）还没问主件，第 4 条收完那几处再删这一段
    function cutAwayPlans(chatKey, oldRows, from) {
        const key = `away_plan:${chatKey}`, plans = fromJson(getRawMeta(key));
        const ownedAt = ref => ref?.sid ? oldRows.findIndex(r => r.sid === ref.sid) : Number.isInteger(ref?.pos) && !!ref.fp && oldRows[ref.pos]?.fp === ref.fp ? ref.pos : -1;
        const owned = (pos, fp) => Number.isInteger(pos) && !!fp && oldRows[pos]?.fp === fp;
        let changed = false;
        for (const [avatar, plan] of Object.entries(plans ?? {})) {
            const manual = plan?.manualAt, manualPos = ownedAt(manual);
            if (plan?.manual !== true || plan.seed || manualPos < 0) continue;
            const manualGone = manualPos >= from;
            const planPos = Number(plan.at) - 1;
            // 去向记在人工离场那一楼上的（同一楼，改过稿也算），跟着那一楼走
            const planGone = planPos >= from && (owned(planPos, plan.fp) || planPos === manualPos);
            if (manualGone && planGone) delete plans[avatar];
            else if (manualGone) {
                delete plan.manualAt;
                delete plan.manual; // 缺 manualAt 的旧计划会按 at/fp 读取人工来源。
            } else if (planGone) {
                // 去向随尾部撤掉，保留楼仍拥有人工离场。
                plans[avatar] = { who: plan.who, avatar: plan.avatar, at: manualPos + 1, fp: oldRows[manualPos].fp, manual: true, manualAt: manual };
            } else continue;
            changed = true;
        }
        if (changed) setMeta(key, JSON.stringify(plans));
    }

    // 浏览器报来当前序列（每条的指纹）。缺正文 ⇒ 列出来让它补传；齐了 ⇒ 整体替换该窗口的序列。
    function sync({ chatKey, seq, members = null, anchors = null, confirmFloor = null, force = false }) {
        const chat = requireChat(chatKey);
        if (!Array.isArray(seq) || seq.some(x => !x || !isFp(x.f) || !validSwipeEvidence(x))) throw Object.assign(new Error('seq entry invalid'), { status: 400 });
        const known = q('select 1 from messages where story_id = ? and fp = ?');
        const need = [...new Set(seq.map(x => x.f))].filter(fp => !known.get(chat.story_id, fp));
        if (need.length) return { committed: false, need };
        const { tailCutRevision, ...result } = measure('sync.tx', () => tx(() => syncKnown(chatKey, chat, seq, members, anchors, force, confirmFloor)));
        if (tailCutRevision != null) {
            // 提交后才通知本进程里等回包的离场。保留较短的旧截点，供较早的请求核对。
            const cuts = awayTailCuts.get(chatKey)?.filter(cut => cut.from < seq.length) ?? [];
            awayTailCuts.set(chatKey, [...cuts, { from: seq.length, revision: tailCutRevision }]);
        }
        return result;
    }

    function syncKnown(chatKey, chat, seq, members, anchors, force, confirmFloor = null) {
        const oldRows = q(`select pos, fp, hidden, sent_at, mark, sw, swipes, board_mark, vis, sid, status_notes
            from chat_seq where chat_key = ? order by pos`).all(chatKey)
            .map(r => ({ ...r, swipes: r.swipes ? JSON.parse(r.swipes) : null }));
        const legacyVis = prior => prior.vis ?? q('select vis from messages where story_id = ? and fp = ?').get(chat.story_id, prior.fp)?.vis;
        const oldFps = oldRows.map(r => r.fp);
        const newFps = seq.map(x => x.f);
        if (!force && looksCollapsed(oldFps.length, newFps.length)) {
            log(chatKey, 'collapse_blocked', { before: oldFps.length, after: newFps.length });
            return { committed: false, need: [], collapsed: { before: oldFps.length, after: newFps.length } };
        }
        const change = diffSequences(oldFps, newFps);
        // 改前或改后是空消息的不算改稿：空消息的指纹人人一样（生成时的空占位），挂上链就把不相干的几条串成一条（试玩 10/7）
        const textOf = q('select text, is_user from messages where story_id = ? and fp = ?');
        const blank = fp => !String(textOf.get(chat.story_id, fp)?.text ?? '').trim();
        const coexists = (table, a, b) => Array.isArray(table) && table.includes(a) && table.includes(b);
        const swipeAt = k => {
            const o = oldRows[k], x = seq[k];
            return !!o && !!x && o.fp !== x.f && (coexists(o.swipes, o.fp, x.f) || coexists(x.swipes, o.fp, x.f)
                || (o.sw != null && Number.isInteger(x.w) && o.sw !== x.w));
        };
        const edits = inPlaceEdits(oldRows, seq, swipeAt).filter(e => !blank(e.fp) && !blank(e.old));
        return writeSequence();
        function writeSequence() {
            const revision = Number(syncRevision(chatKey)) + 1;
            let tailCut = seq.length < oldRows.length;
            let authorizationWrite = tailCut || !!(members && JSON.stringify(members) !== chat.members);
            const repaired = repairSwipes(chatKey, chat, oldRows, seq);
            q('delete from chat_seq where chat_key = ?').run(chatKey);
            const insert = q(`insert into chat_seq(chat_key, pos, fp, hidden, sent_at, mark, sw, swipes, board_mark, vis, sid, status_notes)
                values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
            const statusChanged = [];
            const legacyRows = seq.some(x => x.v === undefined || x.v === false) ? Map.groupBy(oldRows, r => r.fp) : null;
            const incoming = (legacyRows || new Set(newFps).size !== newFps.length) ? Map.groupBy(seq, x => x.f) : null;
            // 同局启用逐楼协议后，旧包中无法定位的实例按未知处理。
            const visibilityKey = `vis_protocol:${chat.story_id}`;
            const recordedProtocol = getMeta(visibilityKey);
            const upgraded = recordedProtocol || oldRows.some(r => r.vis != null) || (legacyRows && q(`select 1 from chats c join chat_seq s on s.chat_key = c.key
                where c.story_id = ? and s.vis is not null limit 1`).get(chat.story_id));
            if (!recordedProtocol && (upgraded || seq.some(x => x.v !== undefined))) setMeta(visibilityKey, '1');
            seq.forEach((x, pos) => {
                const old = oldRows[pos], unchanged = old?.fp === x.f;
                const sw = Number.isInteger(x.w) && (x.swipes || !old?.swipes || x.w < old.swipes.length) ? x.w : unchanged && old?.sw != null ? old.sw : null;
                const swipes = x.swipes ?? (unchanged ? old?.swipes : null);
                const hidden = x.h ? 1 : 0, sent = x.d ?? null, mark = validMark(x.k) ? x.k : null, board = typeof x.b === 'string' ? x.b : null;
                tailCut &&= unchanged && old.pos === pos && old.sent_at === sent && old.sw === sw;
                if (sent && incoming?.get(x.f).filter(m => m.d === sent).length > 1) setMeta(`ordinary_collision:${chatKey}:${x.f}:${sent}`, '1');
                authorizationWrite ||= !!old && (!unchanged || old.hidden !== hidden || old.sent_at !== sent || old.mark !== mark || old.sw !== sw || old.board_mark !== board);
                const prior = uniqueVisibilityRow(legacyRows?.get(x.f), incoming?.get(x.f), x, pos);
                let vis = x.v === undefined ? prior?.vis ?? null : JSON.stringify(x.v);
                if (x.v === false) vis = invalidVisibility(prior && legacyVis(prior));
                if (x.v === undefined && !prior && upgraded) vis = 'false';
                if (!authorizationWrite && unchanged && vis !== old.vis) {
                    authorizationWrite = JSON.stringify(storedVisibilityTag(legacyVis(old))) !== JSON.stringify(storedVisibilityTag(vis));
                }
                // 状态板按窗口的当前稿存放。同正文的两个稿可以报出不同状态，旧稿也不沿改稿链继承。
                const report = !hidden && sameText(x.status?.fp, x.f) && statusMark(x.status.raw, { legacy: true });
                const notes = report && !textOf.get(chat.story_id, x.f)?.is_user
                    ? statusStateNotes(report, { remote: ['消息', '电话'].includes(storedVisibilityTag(vis)?.way) }) : [];
                const status = notes.length ? JSON.stringify(notes) : null;
                if (status && (!unchanged || status !== old.status_notes)) statusChanged.push(pos);
                insert.run(chatKey, pos, x.f, hidden, sent, mark, sw, swipes ? JSON.stringify(swipes) : null, board, vis, typeof x.i === 'string' && x.i ? x.i : null, status);
            });
            if (tailCut) cutAwayPlans(chatKey, oldRows, seq.length);
            // 这个窗口有了动静（新消息、删了、改了、左滑换了）：记下来；上一次动静隔得久，记一段"没动静"（离开从这里算，10/3 用户）
            if (change.added || change.removed || edits.length) {
                const before = new Set(oldFps);
                touch(chatKey, [...newFps].reverse().find(f => before.has(f)) ?? null);
            }
            // 删掉的消息里最晚的那个时间（10/3：删回去重来以后，删掉的那几条上玩过的时间不能忘，不然离开计时把中间算成空白，一下算出离开了 27.9 小时）
            const kept = new Set(newFps);
            const gone = Math.max(Number(getMeta(`gone_sent:${chatKey}`)) || 0, ...oldRows.filter(r => !kept.has(r.fp)).map(r => Date.parse(r.sent_at ?? '')).filter(Number.isFinite));
            if (gone > 0) setMeta(`gone_sent:${chatKey}`, String(gone));
            // 改了一条（不是删了、不是左滑换了一版）：新字挂到旧字上——挂在它上面的规划、口袋那一步、局势、此刻的样子都留着；
            // 它重新记账以后，后面的了结接到新记录上（records.relinkEdited）
            for (const e of edits) markFreshened(e.fp, e.old);
            if (edits.length) log(chatKey, 'edited', { at: edits.map(e => e.pos) });
            // T168：删了补救 ③「改稿换指纹」——键值表里的旧指纹不再整体替换。人工离场挂楼按编号认（board 问主件）；
            // 从正文推出的去向、进场、结算挂版，字改了依据就没了（D-418）；没编号的旧记录走主件旧读法
            // 隔离扩展的在场区间：存原样的，后台用按两头时间认过位置的（landing.liveAnchors；删回去以后截短不作废、新写的不算进去）。
            // 这次没带区间（后台自己同步那回）：拿上回存的原样那份按新的序列再认一遍
            // T154c：分支窗的区间先按切出点截（ST 复制来的父窗那份带着未来的区间；分支自己后来写的留下）。没开过分支的窗不走这里。
            let cutK = null;
            // T154e 第二十五封：切点一旦记下（branch_cut）就沿用它，不再随父窗之后的删改重算（父窗删回去、改稿都不影响已定的切点）
            const recordedCut = chat.parent_key ? getMeta(`branch_cut:${chatKey}`) : null;
            if (recordedCut != null && Number.isInteger(Number(recordedCut))) cutK = Number(recordedCut);
            else if (chat.parent_key && newFps.length) {
                const k = branchLen(chat, newFps);
                // 从最后一楼开的分支（共有前缀就是父窗全部）：没有"未来"可截，和父窗完全一样
                if (k < q('select count(*) n from chat_seq where chat_key = ?').get(chat.parent_key).n) cutK = k;
            }
            const branchCut = a => {
                if (!a || cutK == null) return a;
                let parentRaw = null;
                try { parentRaw = JSON.parse(getMeta(`anchors_raw:${chat.parent_key}`) ?? 'null'); } catch {}
                return cutBranchAnchors(a, { k: cutK, dates: seq.map(x => x.d ?? null), parentRaw });
            };
            if (anchors) anchors = branchCut(anchors);
            // 第一次同步才知道切出点：open() 复制来的后台那份（chats.anchors）和草稿（door_handoffs）在这里按切出点截一次
            const storedCut = cutK != null ? getMeta(`branch_cut:${chatKey}`) : null;
            const firstCut = cutK != null && storedCut == null;   // T154e：这一次才量出切点
            // T154e2：切点定了以后每次都回给前端（前端靠自己的标记判断截没截过）；首次结果没落到 ST 时重进仍能补截。沿用已记的那个 k。
            const reportK = firstCut ? cutK : (storedCut != null && Number.isInteger(Number(storedCut)) ? Number(storedCut) : null);
            if (firstCut) {
                setMeta(`branch_cut:${chatKey}`, String(cutK));
                let own = null;
                try { own = JSON.parse(chat.anchors ?? 'null'); } catch {}
                if (own) q('update chats set anchors = ? where key = ?').run(JSON.stringify(cutBranchAnchors(own, { k: cutK, parentRaw: own })), chatKey);
                let drafts = null;
                try { drafts = JSON.parse(getRawMeta(`door_handoffs:${chatKey}`) ?? 'null'); } catch {}
                if (Array.isArray(drafts)) setMeta(`door_handoffs:${chatKey}`, JSON.stringify(drafts.filter(d => !(d && Number.isInteger(d.pos) && d.pos >= cutK))));
            }
            if (anchors) setMeta(`anchors_raw:${chatKey}`, JSON.stringify(anchors));
            // T150b：确认楼跟着前端送来的区间走（anchors 里确认楼及以后已经是新记录算的）；这次带了区间却没带确认楼就清掉。后台自己同步（没带区间）不动它。没有确认楼的窗不写这一行。
            if (anchors) {
                const floor = Number.isSafeInteger(confirmFloor) && confirmFloor >= 0 ? String(confirmFloor) : null;
                if (floor != null || getMeta(`confirm_floor:${chatKey}`) != null) setMeta(`confirm_floor:${chatKey}`, floor);
            }
            let raw = anchors;
            if (!raw) try { raw = JSON.parse(getMeta(`anchors_raw:${chatKey}`) ?? 'null'); } catch {}
            const live = raw ? liveAnchors(raw, seq.map(x => x.d ?? null)) : null;
            q('update chats set synced_at = ?, members = coalesce(?, members), anchors = coalesce(?, anchors) where key = ?')
                .run(now(), members ? JSON.stringify(members) : null, live ? JSON.stringify(live) : null, chatKey);
            alignCastToGroup(setupKeyOf(chatKey), members, chatKey);
            if (change.added || change.removed) log(chatKey, 'sync', { total: newFps.length, ...change, forced: force || undefined });
            if (chat.parent_key && chat.branch_len == null && newFps.length) branchLen(chat, newFps);
            // T158：只读字段，不改场面来源也不改 branch_cut 的写入。分支窗的共有前缀条数已确认就回给前端（从父窗最后一楼切出的分支没有 branchCut.k，靠它认领）；
            // 是分支但还没量出（空窗）给 null；不是分支的窗不带这个字段
            const branchLenOut = chat.parent_key ? (q('select branch_len from chats where key = ?').get(chatKey)?.branch_len ?? null) : undefined;
            // 接入时自动开了记账的（extract_from＝-1）：第一次同步时，带着一大段旧聊天的只从接入以后记（旧的要不要补记，面板上给估价由用户点，D-100）。
            if (chat.extract_from === -1) q('update chats set extract_from = ? where key = ?').run(newFps.length > 3 ? newFps.length : 0, chatKey);
            if (authorizationWrite) bumpAuthorization(chatKey);
            setMeta(`sync_rev:${chatKey}`, String(revision));
            return { committed: true, need: [], total: newFps.length, ...change, hasAnchorProjection: raw != null || chat.anchors != null,
                tailCutRevision: tailCut ? revision : null,
                ...(statusChanged.length ? { statusChanged } : {}),
                ...(edits.length ? { edited: edits.map(e => e.pos) } : {}), ...(repaired ? { repaired } : {}), ...(reportK != null ? { branchCut: { k: reportK } } : {}), ...(branchLenOut !== undefined ? { branchLen: branchLenOut } : {}),
                // T154h：后台此前没有这个窗的已同步序列、也不是分支窗＝真·新聊天的第一次同步（旧窗回来、分支都不会是）
                ...(oldRows.length === 0 && !chat.parent_key && newFps.length ? { firstSync: true } : {}) };
        }
    }

    // 哪几条是就地改的（N-271）：同一个位置、前后挨着的都没变、只有这一条的字变了，而且正在用的还是同一版左滑。
    // 老扩展不带左滑序号：最后一条字变了多半是左滑换了一版，不算改稿。
    // 中间连着改了几条也算（质量窗 10/2：离线直接改聊天文件常一次改挨着的几条，以前只认孤零零的一条，挨着的都当删了重写）：
    // 连着变了的一段两头都没变、总条数不变、不超过 EDIT_RUN 条；挨着末尾的只认一条（末尾连着变多半是删回去重写了）。
    function inPlaceEdits(oldRows, seq, swipeAt) {
        const n = Math.min(oldRows.length, seq.length), out = [];
        const kept = i => oldRows[i].fp === seq[i].f;
        for (let i = 0; i < n; i++) {
            if (kept(i)) continue;
            let j = i;
            while (j + 1 < n && !kept(j + 1)) j++;
            const ok = (i === 0 || kept(i - 1)) && (j + 1 >= n ? oldRows.length === seq.length && i === j : j - i < EDIT_RUN);
            if (ok) for (let k = i; k <= j; k++) {
                const o = oldRows[k], x = seq[k];
                const sameSwipe = o.sw != null && Number.isInteger(x.w) ? o.sw === x.w : k < n - 1;
                if (sameSwipe && !swipeAt(k) && !sameMessage(x.f, o.fp)) out.push({ pos: k, fp: x.f, old: o.fp });
            }
            i = j;
        }
        return out;
    }

    // 只拆同一张版本表中并存的兄弟边。先用旧序列接住原本可见的规划，再拆全局键。
    function repairSwipes(chatKey, chat, oldRows, seq) {
        const evidence = new Map();
        for (let pos = 0; pos < Math.max(oldRows.length, seq.length); pos++)
            for (const table of [oldRows[pos]?.swipes, seq[pos]?.swipes])
                if (Array.isArray(table)) for (const fp of table) if (fp) {
                    const parent = getMeta(`fresh_from:${fp}`);
                    if (parent && parent !== fp && table.includes(parent)) {
                        const prior = evidence.get(fp);
                        evidence.set(fp, { parent, pos, ambiguous: prior?.ambiguous || (prior && prior.pos !== pos) });
                    }
                }
        if (!evidence.size) return 0;
        const edges = new Map();
        const message = q('select story_id, is_user, speaker, text from messages where fp = ?');
        const uses = q('select s.pos, c.story_id from chat_seq s join chats c on c.key = s.chat_key where s.fp = ?');
        for (const [fp, edge] of evidence) {
            const a = message.all(fp), b = message.all(edge.parent);
            const positions = [...uses.all(fp), ...uses.all(edge.parent)];
            const conflict = edge.ambiguous || a.length !== 1 || b.length !== 1 || a[0].story_id !== chat.story_id || b[0].story_id !== chat.story_id
                || a[0].is_user !== b[0].is_user || a[0].speaker !== b[0].speaker || !a[0].text.trim() || !b[0].text.trim()
                || positions.some(r => r.story_id !== chat.story_id || r.pos !== edge.pos);
            if (conflict) {
                const key = `swipe_conflict:${fp}`;
                if (getMeta(key) !== edge.parent) { setMeta(key, edge.parent); log(chatKey, 'swipe_repair_conflict', { edge: [fp, edge.parent], reason: 'shared_identity_or_position' }); }
            } else edges.set(fp, edge.parent);
        }
        if (!edges.size) return 0;
        // T168：规划、口袋日志挂楼（主件 floor），旧记录的旧字和现在的字在同一张版本表里就认，不再迁锚点改写旧记录（原补救 ⑥ 后半段删掉）；
        // 这里只拆误认的改稿边——挂版的记录还按改稿链认，边错了左滑会被当成改稿
        const previous = fp => getMeta(`fresh_from:${fp}`), after = x => edges.has(x) ? null : previous(x);
        const affected = new Set(q('select key from chats where story_id = ?').all(chat.story_id).map(c => c.key).filter(key =>
            q('select fp from chat_seq where chat_key = ? order by pos').all(key).some(({ fp }) => {
                const old = [...freshChain(fp, previous)], newer = [...freshChain(fp, after)];
                return old.length !== newer.length || old.some((x, i) => x !== newer[i]);
            })));
        const deleted = q('delete from meta where key = ? and value = ?');
        let repaired = 0;
        for (const [fp, parent] of edges) repaired += deleted.run(`fresh_from:${fp}`, parent).changes;
        if (repaired) {
            for (const key of affected) {
                setMeta(`swipe_repair_rev:${key}`, String((Number(getRawMeta(`swipe_repair_rev:${key}`)) || 0) + 1));
                q('delete from carries where chat_key = ?').run(key);
                q('update slots set carry = null where chat_key = ?').run(key);
            }
            log(chatKey, 'swipe_repaired', { edges: [...edges].map(([fp, parent]) => [fp, parent]), repaired, windows: affected.size });
        }
        return repaired;
    }

    // 窗口当前可见的消息（按位置）。后续的抽取、选料都从这里取。
    const readingCalls = new Set();
    function callContextsFor(chatKey) {
        if (readingCalls.has(chatKey)) return new Map();
        return memo('call_contexts', chatKey, () => {
            const chat = getChat.get(chatKey);
            if (!chat) return new Map();
            const anchors = fromJson(chat.anchors), members = fromJson(chat.members) ?? [];
            if (!anchors || !members.length) return new Map();
            readingCalls.add(chatKey);
            try {
                const rows = memo('messages', chatKey, () => readMessages(chatKey)).rows;
                const arrivals = arrivalsAt(chatKey, rows.at(-1)?.pos ?? -1);
                const floor = getMeta(`confirm_floor:${chatKey}`);
                if (floor == null && !Object.values(arrivals).some(e => /电话|来电/.test(e?.how ?? '')) && !Object.values(anchors).some(rec => Array.isArray(rec?.segments) && rec.segments.some(s => s?.way === '电话')) && !rows.some(m => m.boardMark?.includes('电话'))) return new Map();
                return callContexts(rows, { arrivals, anchors, members, confirmFloor: floor == null ? null : Number(floor),
                    presence: presenceOpts(rows, { arrivals, group: !!chat.group_id, members }),
                    notes: stateNotesOf(chatKey), knockLive: knockLiveFor(chatKey) });
            } finally { readingCalls.delete(chatKey); }
        });
    }
    // T275：玩家发出的私信楼默认置隐藏、清空正文（库里不动）。reader（角色头像）＝取他本人的材料，发给他的那几楼给原样；
    // includePrivate＝记账、叩门、玩家自己看的读口
    function currentMessages(chatKey, { revision, refresh, reader = null, includePrivate = false } = {}) {
        externalVersion();
        const cache = memoStore.get('messages')?.map;
        if (refresh || (revision !== undefined && cache?.get(chatKey)?.revision !== revision)) {
            cache?.delete(chatKey);
            memoStore.get('call_contexts')?.map.delete(chatKey);
        }
        const rows = memo('messages', chatKey, () => readMessages(chatKey)).rows;
        const calls = callContextsFor(chatKey);
        const out = calls.size ? rows.map(message => calls.has(message.pos) ? { ...message, callContext: calls.get(message.pos) } : message) : copyArr(rows);
        // 只有玩家看得见的动作楼：谁取都是空的隐藏楼，记账也一样
        for (let i = 0; i < out.length; i++) if (out[i].boardMark?.includes('"unseen":true')) out[i] = { ...out[i], hidden: 1, text: '' };
        // 给看（LX02）：标记在那一楼的 rp_vis.seen 上；from＝点给看时的楼位（认不出就当早已给看），按更早的楼位取数时用
        if (out.some(m => m.extra?.rp_vis?.seen)) {
            const at = new Map(out.filter(m => m.sid).map(m => [m.sid, m.pos]));
            for (let i = 0; i < out.length; i++) if (out[i].extra?.rp_vis?.seen) out[i] = { ...out[i], shownTo: Object.entries(out[i].extra.rp_vis.seen).filter(([, x]) => x.on).map(([avatar, x]) => ({ avatar, from: at.get(x.since) ?? -1 })) };
        }
        if (includePrivate || !out.some(isPlayerDm)) return out;
        const who = reader && { avatar: reader, name: rosterName(chatKey, reader) };
        return out.map(m => !isPlayerDm(m) || who && (dmTo(m, who) || m.shownTo?.some(x => x.avatar === who.avatar)) ? m : { ...m, hidden: 1, text: '', playerDm: true, storedHidden: m.hidden });
    }
    // 写给某位角色本人用的原文（进场简报、离开前那几句）：只留他读得到的（visibleTo）。
    // apart＝他不在这儿（电话、消息）：现场的话隔着消息听不见，只留发给他的、他自己的、给他看过的，和他当时当面在场的
    function heardBy(chatKey, messages, { avatar, name }, { apart = false } = {}) {
        const roster = [...new Map([...(getCast(setupKeyOf(chatKey)) ?? []), ...(fromJson(requireChat(chatKey).members) ?? [])].map(p => [p.avatar, p])).values()];
        const present = apart ? presenceAtFor(chatKey, messages) : null;
        const own = m => m.speaker === avatar || dmTo(m, { avatar, name }) || visOf(m)?.toAvatar === avatar || m.shownTo?.some(x => x.avatar === avatar);
        // 通话里的人读这通话；旁人只读得到外放的（他当时不在那间屋里也一样）。悄悄那一次的现场占位句也不给
        const overheard = m => m.callContext?.calls.every(call => call.avatar === avatar || call.mode === '外放') ?? true;
        const hushed = m => String(m.boardMark ?? '').includes('"quiet":true');
        return messages.filter(m => !m.hidden && overheard(m) && !hushed(m) && visibleTo({ message: m, viewer: { avatar, name }, roster }) && (!apart || own(m) || !!present?.(avatar, m.pos)));
    }
    // 读者的名字：群名单，没有就看角色名册
    function rosterName(chatKey, avatar) {
        const members = fromJson(requireChat(chatKey).members) ?? [];
        return members.find(m => m.avatar === avatar)?.name ?? getCast(setupKeyOf(chatKey)).find(c => c.avatar === avatar)?.name ?? null;
    }
    // 私信楼的指纹 → 读得到它的人（记录读口用）：收件人，加上被给看的人（from＝从哪一楼之后起）
    function playerDmFloors(chatKey) {
        const rows = currentMessages(chatKey, { includePrivate: true }).filter(m => isPlayerDm(m) || m.shownTo);
        // 正文相同的几楼指纹相同（一次群发同一句）：收件人合在一起，谁是收件人谁读得到
        const out = new Map();
        for (const m of rows) {
            const was = out.get(m.fp), own = isPlayerDm(m) ? [{ avatar: visOf(m).toAvatar ?? null, name: visOf(m).to ?? null }] : [];
            out.set(m.fp, { own: was?.own || own.length ? [...(was?.own ?? []), ...own] : null, shownTo: [...(was?.shownTo ?? []), ...(m.shownTo ?? [])] });
        }
        return out;
    }
    function readMessages(chatKey) {
        const meta = q('select (select value from meta where key = ?) drafts, (select value from meta where key = ?) revision').get(`door_handoffs:${chatKey}`, `sync_rev:${chatKey}`);
        const drafts = fromJson(meta.drafts) ?? [];
        const rows = q(`select s.pos, s.fp, s.sid, s.hidden, s.sent_at, s.mark, s.sw, s.swipes, s.board_mark as boardMark, s.status_notes as statusNotes,
                  m.is_user, m.speaker, m.name, m.text, m.lore, nullif(coalesce(s.vis, m.vis), 'null') as vis
                  from chat_seq s join chats c on c.key = s.chat_key
                  join messages m on m.story_id = c.story_id and m.fp = s.fp
                  where s.chat_key = ? order by s.pos`).all(chatKey).map(({ statusNotes, ...r }) => {
            const scene = fromJson(statusNotes)?.find(n => n.source === 'status' && n.aspect === '场面')?.text;
            if (scene !== undefined) r.scene = scene;
            // 谁看得见的记号照 ST 消息的样子放回 extra.rp_vis（visibility.visOf 读这儿）
            r.doorRevision = drafts.find(d => sameSource(d, r))?.revision ?? null;
            if (!r.vis) return r;
            return { ...r, extra: { rp_vis: visibilityTag(r.vis) } };
        });
        return { rows, revision: meta.revision ?? 0 };
    }

    // 在途任务只认单调序号；钉格另按当前读者的有效权限判断。
    const bumpAuthorization = key => q(`insert into meta(key, value) values (?, '1')
        on conflict(key) do update set value = value + 1`).run(`authorization_rev:${key}`);
    const authorizationEpoch = (chatKey, external = externalVersion()) => memo('authorization_epoch', chatKey, () => q(`select coalesce(g.version, 0) + coalesce((select sum(value) from meta where key in
            ('authorization_rev:' || c.key, 'authorization_rev:story:' || c.story_id)), 0) n
            from chats c left join card_groups g on g.story_id = case when (select value from meta where key = 'setup_split:' || c.key) is not null then c.key else c.story_id end where c.key = ?`).get(chatKey)?.n ?? 0);
    function authorizationVersion(chatKey, { reader = null, anchor = null, through = null, mode = 'current' } = {}, external = externalVersion()) {
        const messages = currentMessages(chatKey);
        const match = /^(\d+):(.+)$/.exec(anchor ?? '');
        const pos = match ? Number(match[1]) - 1 : null, last = messages.length - 1;
        through ??= match && isFp(match[2]) ? (sameText(messages[pos]?.fp, match[2]) ? pos : last) : match && requireChat(chatKey).test_slot ? -1 : pos == null ? last : Math.min(last, pos);
        const digest = memo('authorization', JSON.stringify([chatKey, reader, through, mode, !!anchor && !match]), () => {
            try {
                const chat = requireChat(chatKey), read = key => JSON.parse(getRawMeta(`${key}:${chatKey}`) ?? 'null');
                const members = JSON.parse(chat.members ?? '[]') ?? [], anchors = JSON.parse(chat.anchors ?? 'null');
                const cast = getCast(setupKeyOf(chatKey)).map(p => [p.avatar, p.name, p.role]).sort();
                const name = members.find(m => m.avatar === reader)?.name ?? cast.find(([avatar]) => avatar === reader)?.[1];
                const roster = [...new Map([...cast.map(([avatar, name]) => ({ avatar, name })), ...members].map(m => [m.avatar, m])).values()];
                const relevant = avatar => !name || avatar === reader || roster.some(m => m.avatar === avatar && m.name === name);
                const segments = Object.keys(anchors ?? {}).filter(relevant).sort().map(avatar => [avatar, anchors[avatar]?.segments?.filter(s => s.from <= through + 1)
                    .map(s => [s.from, s.to <= through + 1 ? s.to : null, wayOf(s.way), s.fromDate, s.to != null && s.to <= through + 1 ? s.toDate : null]) ?? null]);
                const groups = cachedDeclarations(setupKeyOf(chatKey)).groups;
                const ownAftermath = groups.some(g => g.卡.includes(reader));
                const prefix = JSON.stringify([chatKey, through]);
                const arrivals = memo('authorization_arrivals', prefix, () => (read('arrivals') ?? []).filter(e => e.at <= through + 1).map(e => [e.avatar, e.who, e.at, e.fp, e.how, wayOf(e.way), e.source_basis?.id, knockLive(chatKey, e, { phase: 'fact' })]));
                const candidates = memo('authorization_sources', prefix, () => {
                    if (!q("select 1 from sqlite_master where type = 'table' and name = 'records'").get()) return [];
                    const check = memo('source_reader', prefix, () => sourceReader(chatKey, { through }));
                    const audienceFor = memo('record_audience', chatKey, () => recordAudienceFor(db, chatKey, setupKeyOf));
                    return sourceRows(db, chatKey, { through }).rows.flatMap(row => {
                        const bases = [row.source_basis, ...(JSON.parse(row.known ?? '[]') ?? []).map(k => k?.basis)].filter(Boolean);
                        if (!bases.every(check)) return [];
                        return [Object.assign(row, { audience: audienceFor(row, JSON.parse(row.audience)) })];
                    });
                });
                const decide = name && memberReaderKind(reader) === 'card' && candidates.length
                    ? recordKnowledgeFor({ chatKey, avatar: reader, kind: 'card' }, { speakerName: name, through, projected: true }) : null;
                const sources = candidates.filter(row => !ownAftermath || row.type !== '余波' || row.holder === reader)
                    .map(row => [row.id, row.pos, row.holder, !name ? [...new Set(row.audience)].sort()
                        : decide ? decide(row).allow : knowsByName(row, name)]);
                const instances = memo('authorization_messages', prefix, () => {
                    const fresh = memo('fresh_links', '', () => new Map(q("select key, value from meta where key glob 'fresh_from:*'").all().map(r => [r.key, r.value])));
                    return messages.slice(0, through + 1).map(m => ({ m, tag: visOf(m), instance: [m.pos, m.fp, m.sent_at, m.hidden, m.mark, null, m.sw, m.boardMark, m.doorRevision, fresh.get(`fresh_from:${m.fp}`)] }));
                });
                const viewer = { avatar: reader, name };
                const rows = instances.filter(({ m }) => !anchor || match || anchors || m.vis || m.hidden || m.boardMark || m.doorRevision).map(({ m, tag, instance }) => {
                    const tuple = instance.slice();
                    const call = callAudienceOf(m);
                    const privateWay = tag?.way === '电话' || tag?.way === '消息' || call != null;
                    if (privateWay) tuple[5] = !name ? call ? [tag, call.mode, m.callContext.room] : tag
                        : visibleTo({ message: m, viewer, roster }) && (tag?.way ?? '电话');
                    else tuple[5] = tag === false ? false : tag?.way ?? null;
                    return tuple;
                });
                if (externalVersion() !== external) return null;
                const correction = q('select max(id) id from event_corrections where chat_key = ?').get(chatKey).id;
                return createHash('sha256').update(JSON.stringify([3, mode, !!chat.group_id, groups,
                    members.map(m => [m.avatar, m.name, !!m.disabled]), cast, read('card_choices'), segments, rows, arrivals, sources,
                    ['auto_came', 'auto_leave_events'].map(key => (read(key) ?? []).filter(e => (e.pos ?? e.at) <= through + 1)),
                    ...(correction == null ? [] : [correction])])).digest('hex');
            } catch { return null; }
        });
        return digest && `${digest}:${reader ?? ''}`;
    }
    const authorized = (row, chatKey, speaker, anchor) => !!row?.authorization && row.authorization === authorizationVersion(chatKey, { reader: speaker, anchor });

    // ver：钉住时那一版代码的指纹（slot.SLOT_CODE）；给了 ver 就只认同一版钉的（旧版本钉的、没记版本的都当没钉过）
    function getSlot({ chatKey, speaker, anchor, ver = undefined }) {
        const r = q('select text, ver, authorization from slots where chat_key = ? and speaker = ? and anchor = ?').get(chatKey, speaker, anchor);
        if (!authorized(r, chatKey, speaker, anchor) || r.ver === 'given' || (ver !== undefined && r.ver !== ver)) return null;   // given＝只记下给了什么，从不当钉住的用
        return r.text;
    }

    // parts＝这一格分块放时各块的文字（slot.mjs PLACES）；没有就是整格放最后
    function putSlot({ chatKey, speaker, anchor, text, ids = null, parts = null, ver = null, authorization = authorizationVersion(chatKey, { reader: speaker, anchor }) }) {
        q('insert or replace into slots(chat_key, speaker, anchor, text, ids, parts, ver, created_at, authorization) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(chatKey, speaker, anchor, text, ids?.length ? JSON.stringify(ids) : null, parts ? JSON.stringify(parts) : null, ver, now(), authorization);
    }
    // 没钉住的那一格给了什么（ver＝given：getSlot 不当钉住的用；getSlotParts、recentSlotIds 照样读得到）
    function putGiven(slot) { putSlot({ ...slot, ver: 'given' }); }
    function getSlotParts({ chatKey, speaker, anchor, withReplay = false }) {
        const r = q('select parts, authorization from slots where chat_key = ? and speaker = ? and anchor = ?').get(chatKey, speaker, anchor);
        const saved = authorized(r, chatKey, speaker, anchor) ? fromJson(r.parts) : null;
        const slot = saved?.replay ? saved : { parts: saved };
        return withReplay ? slot : slot.parts;
    }

    // 这一格留下的余波（钉没钉住都记；同一格重组一次就换成新的，没有就删掉）。
    function putCarry({ chatKey, speaker, anchor, carry = [], authorization = authorizationVersion(chatKey, { reader: speaker, anchor }) }) {
        if (carry?.length) q('insert or replace into carries(chat_key, speaker, anchor, carry, created_at, authorization) values (?, ?, ?, ?, ?, ?)').run(chatKey, speaker, anchor, JSON.stringify(carry), now(), authorization);
        else q('delete from carries where chat_key = ? and speaker = ? and anchor = ?').run(chatKey, speaker, anchor);
    }

    // 降级前停接请求并排空在途组装，避免旧版重新读出未获授权的派生内容。
    function prepareSlotRollback() {
        return tx(() => {
            const scans = ['slots', 'carries'].map(table => q(`select s.chat_key, s.speaker, s.anchor, s.authorization, c.story_id from ${table} s join chats c on c.key = s.chat_key`).all());
            const prefix = (key, n) => q('select fp from chat_seq where chat_key = ? order by pos limit ?').all(key, n + 1);
            const unsafeCarry = row => {
                const n = parseInt(row.anchor, 10);
                if (!Number.isSafeInteger(n) || n < 1) return false;
                const source = prefix(row.chat_key, n);
                if (source.length < n || row.anchor !== `${n}:${source[n - 1].fp}`) return false;
                // 目的窗还没续到这条回复时，已有前缀也可能在降级后接上源窗的余波。
                return q('select key from chats where story_id = ? and key <> ?').all(row.story_id, row.chat_key).some(({ key }) =>
                    prefix(key, n).slice(0, source.length).every(({ fp }, i) => fp === source[i].fp) && !authorized(row, key, row.speaker, row.anchor));
            };
            const [slots, carries] = scans.map((rows, i) => rows.filter(row =>
                !authorized(row, row.chat_key, row.speaker, row.anchor) || (i === 1 && unsafeCarry(row))));
            for (const [table, rows] of [['slots', slots], ['carries', carries]]) for (const row of rows)
                q(`delete from ${table} where chat_key = ? and speaker = ? and anchor = ?`).run(row.chat_key, row.speaker, row.anchor);
            const legacy = q('update slots set carry = null where carry is not null').run().changes;
            return { slots: slots.length, carries: carries.length, legacy };
        });
    }

    // 这个角色在这段上文之前的格子里留下的余波。同一局的别的窗口（分支）也算，但得是一样的上文，连那一格写出来的回复都一样：
    // 那个窗口从头到那条回复为止和这个窗口一条不差（只比最后一条会认错——两个分支里用户说了同一句话）。
    // 自己窗口里只认锚点还在眼下序列里的（删稿、改稿回退后，后面的旧格子不算）。
    // 返回 [{ n, i, carry }]，新的在前，只含留了余波的格子；i＝那一格之后到眼下，他又开口了几次（按他的消息数，没钉住的格子也算）。
    function carryBefore({ chatKey, speaker, anchor = null }) {
        const chat = requireChat(chatKey);
        const at = n => { const v = parseInt(String(n), 10); return Number.isFinite(v) ? v : -1; };
        const seq = q('select s.pos, s.fp, m.speaker from chat_seq s join messages m on m.story_id = ? and m.fp = s.fp where s.chat_key = ? order by s.pos').all(chat.story_id, chatKey);
        const now = anchor == null ? seq.length : at(anchor);
        const mine = seq.map(r => r.fp);
        const shared = new Map([[chatKey, mine.length]]);
        const sharedWith = key => {
            if (!shared.has(key)) {
                const theirs = q('select fp from chat_seq where chat_key = ? order by pos').all(key);
                let n = 0;
                while (n < mine.length && n < theirs.length && theirs[n].fp === mine[n]) n++;
                shared.set(key, n);
            }
            return shared.get(key);
        };
        const byAnchor = new Map();
        for (const r of q('select s.chat_key, s.anchor, s.carry, s.authorization from carries s join chats c on c.key = s.chat_key where c.story_id = ? and s.speaker = ?').all(chat.story_id, speaker)) {
            const n = at(r.anchor);
            if (n < 1 || n >= now || byAnchor.has(n) || r.anchor !== `${n}:${mine[n - 1]}`) continue;
            // 余波跟着那一格写出来的那条回复走：这个窗口里第 n 条得是他开的口；别的窗口的，连那条回复都得一样
            // （只比上文会认错：从回来那一刻之前分出去的分支没有那次离开，却把回来后那一格的余波带了过去——Q 副本实测）。
            if (seq[n]?.speaker !== speaker || (r.chat_key !== chatKey && sharedWith(r.chat_key) < n + 1)) continue;
            if (!authorized(r, r.chat_key, speaker, r.anchor) || (r.chat_key !== chatKey && !authorized(r, chatKey, speaker, r.anchor))) continue;
            byAnchor.set(n, JSON.parse(r.carry));
        }
        const spoke = seq.filter(r => r.speaker === speaker).map(r => r.pos);
        return [...byAnchor].map(([n, carry]) => ({ n, carry, i: spoke.filter(p => p > n && p < now).length })).sort((x, y) => y.n - x.n);
    }

    // 这个角色在这段上文之前最近几格里用过的记录（锚点 "N:指纹" 的 N＝当时的消息条数）。
    // 返回 记录编号 → 出现过几格。改稿回退后，锚点在后面的旧格子不算。
    function recentSlotIds({ chatKey, speaker, anchor = null, limit = 3 }) {
        const at = n => { const v = parseInt(String(n), 10); return Number.isFinite(v) ? v : -1; };
        const before = anchor == null ? Infinity : at(anchor);
        const rows = q('select anchor, ids, authorization from slots where chat_key = ? and speaker = ? and ids is not null').all(chatKey, speaker)
            .filter(r => at(r.anchor) < before).sort((a, b) => at(b.anchor) - at(a.anchor));
        const counts = new Map();
        for (const r of rows) {
            if (limit <= 0) break;
            if (!authorized(r, chatKey, speaker, r.anchor)) continue;
            limit--;
            for (const id of JSON.parse(r.ids)) counts.set(id, (counts.get(id) ?? 0) + 1);
        }
        return counts;
    }

    // 递过的"不在场的人来联系"机会。round＝那一轮用户那句话（一轮只递一个）；at＝当时的消息条数。
    function contactOffers(chatKey) {
        return q('select person, day, at, round, speaker from contact_offers where chat_key = ? order by id').all(chatKey)
            .filter(o => basisLive(chatKey, o.at, o.day));
    }
    function putContactOffer({ chatKey, person, day, at, round, speaker }) {
        q('insert into contact_offers(chat_key, person, day, at, round, speaker, created_at) values (?, ?, ?, ?, ?, ?, ?)')
            .run(chatKey, person, day, at, String(round).slice(-300), speaker ?? null, now());
    }

    // 名册（按局）：谁是主要角色、谁会来找、谁只是路过、谁还没出场。用户改过的（set_by = 'user'）不被自动覆盖。
    // interests：这个人的兴趣和习惯（D-109：生活感的来源）。这一局用户改过的优先，没改就用读卡写的那份（按卡存，各局共用）。
    function getCast(storyId) {
        return castByStory.all(storyId).map(({ gender, is_group, ...e }) => ({ ...e, ...(gender == null ? {} : { gender }), ...(is_group ? { 群体: true } : {}) }));
    }
    function profileOf(avatar) { return q('select avatar, hash, text, card_text, card_hash, card_name, updated_at from card_profiles where avatar = ?').get(avatar) ?? null; }
    // 存卡的正文（不动读卡写的那份）：hash＝这份正文的指纹
    function putCardText(avatar, name, hash, text) {
        q(`insert into card_profiles(avatar, hash, text, card_text, card_hash, card_name, updated_at) values (?, '', null, ?, ?, ?, ?)
           on conflict(avatar) do update set card_text = excluded.card_text, card_hash = excluded.card_hash, card_name = excluded.card_name, updated_at = excluded.updated_at`)
            .run(avatar, String(text ?? '').slice(0, 20000), hash, name ?? null, now());
    }
    function putProfile(avatar, hash, text) {
        q('insert into card_profiles(avatar, hash, text, updated_at) values (?, ?, ?, ?) on conflict(avatar) do update set hash = excluded.hash, text = excluded.text, updated_at = excluded.updated_at').run(avatar, hash, text ?? null, now());
    }
    function setInterests(storyId, avatar, text) {
        q('update cast set interests = ?, updated_at = ? where story_id = ? and avatar = ?').run(typeof text === 'string' && text.trim() ? text.trim().slice(0, 1600) : null, now(), storyId, avatar);
    }
    function putCast(storyId, entries, { byUser = false } = {}) {
        const existing = new Map(getCast(storyId).map(e => [e.avatar, e]));
        tx(() => {
            const up = q(`insert into cast(story_id, avatar, name, role, hook, priority, bond, set_by, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)
                          on conflict(story_id, avatar) do update set name = excluded.name, role = excluded.role, hook = excluded.hook,
                          priority = excluded.priority, bond = excluded.bond, set_by = excluded.set_by, updated_at = excluded.updated_at`);
            for (const e of entries) {
                const old = existing.get(e.avatar);
                if (!byUser && old?.set_by === 'user') {
                    if (old.name !== e.name) q('update cast set name = ? where story_id = ? and avatar = ?').run(e.name, storyId, e.avatar);
                    continue;
                }
                const bond = e.bond === undefined ? (old?.bond ?? null) : Number.isInteger(e.bond) && e.bond >= 0 && e.bond <= 5 ? e.bond : null;
                up.run(storyId, e.avatar, e.name, e.role, e.hook ?? old?.hook ?? null, e.priority != null ? (e.priority ? 1 : 0) : (old?.priority ?? 0), bond, byUser ? 'user' : 'auto', now());
                if (e.gender !== undefined) q('update cast set gender = ? where story_id = ? and avatar = ?').run(e.gender || null, storyId, e.avatar);
                if (typeof e.群体 === 'boolean') q('update cast set is_group = ? where story_id = ? and avatar = ?').run(e.群体 ? 1 : 0, storyId, e.avatar);
                if (e.call !== undefined || e.stranger !== undefined) q('update cast set call = ?, stranger = ? where story_id = ? and avatar = ?').run(e.call ?? old?.call ?? null, e.stranger === undefined ? (old?.stranger ?? null) : e.stranger == null ? null : e.stranger ? 1 : 0, storyId, e.avatar);
            }
        });
        return getCast(storyId);
    }

    // 离开记录（按窗口）：从哪条消息之后离开、离开了多久；seen＝回来后已经拿到过"回来"那段的角色。
    // 这个窗口看得见的离开：自己的，加上一路往上的窗口里、分叉前就记下的（离开挂在离开前那条消息上，那条在共有的前缀里才算）。
    // 同一次离开（同一条消息）在几个窗口里各记了一份的，只算一次，先认自己这份。
    function absences(chatKey) {
        const h = historyOf(chatKey);
        const rows = q(`select a.*, s.pos from_pos from absences a left join chat_seq s on s.chat_key = a.chat_key and s.fp = a.from_fp
                  where a.chat_key in (${h.keys.map(() => '?').join(', ')}) order by a.id`).all(...h.keys)
            .filter(a => a.chat_key === chatKey || (a.from_pos != null && h.sees(a.chat_key, a.from_pos, a.from_fp, null, 'version')))   // 离开记录挂版（从正文推出，T168 登记照旧）
            .sort((a, b) => (a.chat_key === chatKey ? 0 : 1) - (b.chat_key === chatKey ? 0 : 1) || a.id - b.id);
        const seenFp = new Set();
        return rows.filter(a => !seenFp.has(a.from_fp) && seenFp.add(a.from_fp)).sort((a, b) => a.id - b.id)
            .map(a => {
                const ov = absenceOverlay(chatKey, a.from_fp);   // T154i：本窗对这条离开的读过/处理/天数，盖在行上的公共值之上
                return {
                    ...a, ...(ov?.days != null ? { days: ov.days } : {}), ...(ov?.story_status !== undefined ? { story_status: ov.story_status } : {}),
                    seen: ov?.seen ?? JSON.parse(a.seen), story: ov && 'story' in ov ? ov.story : a.story ? JSON.parse(a.story) : null,
                };
            });
    }
    // 本窗覆盖：meta absence_ov:<窗>:<那条离开的 from_fp> = { seen?, story_status?, story?, days? }；没有这个键＝照旧读行上的公共值（旧窗、新局不变）
    function absenceOverlay(chatKey, fromFp) {
        try { const v = JSON.parse(getMeta(`absence_ov:${chatKey}:${fromFp}`) ?? 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; }
    }
    // 改"读过/处理/天数"：不带 chatKey＝旧写法直接改行；带了且这行是本窗自己建的＝改行（分支认分叉前父窗已给过的，靠它）；是继承来的（别窗的行）＝只写本窗覆盖，不动那一行
    function absenceWrite(id, chatKey, patch, direct) {
        const row = chatKey == null ? null : q('select chat_key, from_fp, seen from absences where id = ?').get(id);
        if (!row || row.chat_key === chatKey) return direct();
        const old = absenceOverlay(chatKey, row.from_fp) ?? {};
        setMeta(`absence_ov:${chatKey}:${row.from_fp}`, JSON.stringify({ ...old, ...patch(old, row) }));
    }
    function putAbsence({ chatKey, fromFp, toFp = null, startedAt, endedAt, hours, days }) {
        q(`insert or ignore into absences(chat_key, from_fp, to_fp, started_at, ended_at, hours, days, created_at)
           values (?, ?, ?, ?, ?, ?, ?, ?)`).run(chatKey, fromFp, toFp, startedAt, endedAt, hours, days, now());
        return absences(chatKey).find(a => a.from_fp === fromFp);
    }
    // 玩家交代了实际过了几天（重推离开时，质量窗 10/3）：0＝其实没空白，日期不跳、回来那一段和余波都撤
    function setAbsenceDays(id, days, chatKey = null) {
        absenceWrite(id, chatKey, () => ({ days }), () => { q('update absences set days = ? where id = ?').run(days, id); });
    }
    function setAbsenceStory(id, status, story = null, chatKey = null) {
        absenceWrite(id, chatKey, (old, row) => ({ story_status: status, ...(story ? { story } : {}) }),
            () => { q('update absences set story_status = ?, story = coalesce(?, story) where id = ?').run(status, story ? JSON.stringify(story) : null, id); });
    }
    function markAbsenceSeen(id, speaker, chatKey = null) {
        absenceWrite(id, chatKey, (old, row) => ({ seen: [...new Set([...(old.seen ?? JSON.parse(row.seen ?? '[]')), speaker])] }), () => {
            const row = q('select seen from absences where id = ?').get(id);
            const seen = new Set(JSON.parse(row?.seen ?? '[]')); seen.add(speaker);
            q('update absences set seen = ? where id = ?').run(JSON.stringify([...seen]), id);
        });
    }

    // 全局小设置（离开计时暂停等）。
    // 离开＝这个窗口多久没有任何动静（10/3 用户：没输入、没删、没改；以前按最后一条消息的时间算，删回去重来就错）。
    // act:<窗口>＝最近一次动静；gap:<窗口>＝最近一段一小时以上的"没动静"（从哪条之后、从几点到几点），离开记账时（slot.noteAbsence）按设的小时数取用。
    // 还没记过动静的窗口（刚接入、老数据）不在这里起头：第一次组那一格时按消息时间算一次，再从那时起记。
    const GAP_MIN_MS = 3600000;
    function touch(chatKey, fromFp = null, at = Date.now()) {
        let act = null;
        try { act = JSON.parse(getMeta(`act:${chatKey}`) ?? 'null'); } catch {}
        if (!act?.last) return;
        if (at - act.last >= GAP_MIN_MS) setMeta(`gap:${chatKey}`, JSON.stringify({ from: act.last, to: at, fromFp }));
        setMeta(`act:${chatKey}`, JSON.stringify({ last: at }));
    }
    const getRawMeta = key => memo('meta', key, () => q('select value from meta where key = ?').get(key)?.value ?? null);
    // 读口绑定当前窗口和可选截点；调用方的阶段及其余来源上下文完整送入组合器。
    function knockLiveFor(chatKey, { through = Infinity } = {}) {
        return registerReader(function boundKnockLive(entry, options = {}) {
            requirePhase(options, boundKnockLive);
            return knockLive(chatKey, entry, { ...options, through: Math.min(through, options.through ?? Infinity) });
        });
    }
    // 唯一合法派生：先校验原始 options，再合并，最后才查缓存。
    // 调用方 phase 优先，through 取较严者，其余上下文完整透传。
    function deriveReader(reader, extra = {}, { cache = null } = {}) {
        assertKnockReader(reader, deriveReader);
        return registerReader(function derivedKnockLive(entry, options = {}) {
            requirePhase(options, derivedKnockLive);
            const effective = { ...extra, ...options, through: Math.min(extra.through ?? Infinity, options?.through ?? Infinity) };
            if (effective.phase === undefined) effective.phase = 'prepare';
            if (!cache || !entry || typeof entry !== 'object') return reader(entry, effective);
            // 普通对象保留跨锚点预检缓存；阶段和其余上下文仍独立。
            const { through, ...context } = effective;
            const explicit = entry.source_basis || entry.recs?.length || entry.menus?.length;
            const key = JSON.stringify(explicit ? { ...context, through: String(through) } : context);
            if (!cache.has(entry)) cache.set(entry, new Map());
            const values = cache.get(entry);
            if (!values.has(key)) values.set(key, reader(entry, effective));
            return values.get(key);
        });
    }
    // 布尔读口＝正式三态读口 sourceState 答 'live'（T168 收口：同一处作答，unknown 在这里读作不认）
    function knockLive(chatKey, entry, options = {}) {
        requirePhase(options, knockLive);
        return sourceState(chatKey, entry, options) === 'live';
    }
    // 进场来源三态（ASK-004，T168 收口转正式）：'live' / 'dead' / 'unknown'。布尔读口都从这里取，不许另判；
    // 'unknown' 是 truthy，所以要分三态的调用方走 sourceStateFor，不许把它塞进布尔读口。
    function sourceState(chatKey, entry, options = {}) {
        const { through = Infinity, phase = 'prepare', ...context } = options;
        if (!entry) return 'dead';
        if (!(entry.source_basis || entry.recs?.length || entry.menus?.length)) {
            const s = entry.sourceStep;
            const key = `${chatKey}|${entry.who ?? ''}|${entry.at ?? ''}|${entry.fp ?? ''}|${entry.basisDay ?? ''}|${s ? `${s.kind}:${s.id}:${s.pos}:${s.fp}:${s.day}:${s.step ?? ''}` : ''}`;
            return memo('knock_live', key, () => readKnockLive(chatKey, entry)) ? 'live' : 'dead';
        }
        const projection = sourceProjection(db, chatKey);
        const basis = projection.arrivalBasis(entry);
        if (phase === 'prepare' && !basis?.delivery && basis?.sourceStep?.kind === 'pocket') {
            const sources = candidateEchoSources(basis.sourceStep.id);
            if (sources.length && !menuEchoSourcesLive(chatKey, sources, { through })) return 'dead';
        }
        const state = projection.arrival(entry, { ...context, phase, through }).state;
        if (state !== 'unknown') return state === 'live' ? 'live' : 'dead';
        // 凭据查不清，但挂的那条消息（触发楼、保存回复）确实不在了：仍是作废（投影对缺凭据的旧记录先答 unknown，不再看消息）
        return [basis?.trigger, basis?.delivery].some(ref => ref && messageBasis(ref, projection.index, through).state === 'not-live') ? 'dead' : 'unknown';
    }
    function sourceStateFor(chatKey, { through = Infinity } = {}) {
        return registerReader(function boundSourceState(entry, options = {}) {
            requirePhase(options, boundSourceState);
            return sourceState(chatKey, entry, { ...options, through: Math.min(through, options.through ?? Infinity) });
        });
    }
    function readKnockLive(chatKey, entry) {
        if (!basisLive(chatKey, Number(entry.at) - 1, entry.basisDay)) return false;
        const source = entry.sourceStep;
        if (!source) return true; // 旧记录没有来源依据
        if (!Number.isInteger(source.pos) || !source.fp) return false;
        if (!sourceLive(chatKey, { pos: source.pos, fp: source.fp, day: source.day })) return false;
        if (source.kind === 'contact') {
            let current = null;
            try { current = JSON.parse(cardMeta(getMeta, 'settled_contact', requireChat(chatKey), entry.who, entry.avatar, getCast(setupKeyOf(chatKey))).value ?? 'null'); } catch {}
            return !!current && current.at === source.pos && (sameFloor({ sid: current.sid, chat: 0 }, { sid: source.sid, chat: 0 }) ?? sameMessage(current.fp, source.fp)) && (current.basisDay ?? source.day) === source.day && (source.step == null || current.step === source.step);
        }
        if (source.kind === 'pocket') {
            const item = menuOf(chatKey, { all: true }).find(m => m.id === source.id);
            return !!item && ((item.pocket_pos === source.pos && (source.step == null || source.step === item.pocket_step)) || (item.settled_pos === source.pos && (source.step == null || source.step === item.settled_step)));
        }
        return true;
    }
    const checkingArrivalDependencies = new Set();
    function arrivalDependencies(chatKey, basis, { rawBasis = false, through = Infinity } = {}) {
        const key = JSON.stringify([chatKey, basis.id, rawBasis, through]);
        if (checkingArrivalDependencies.has(key)) return {}; // 循环来源缺证明，不能互相认回。
        checkingArrivalDependencies.add(key);
        try {
            const source = basis.sourceStep;
            // 一次当前窗口的确认时间读口供所有来源复用，避免逐条重建同一时间线。
            const dayLive = (pos, day, part = null) => {
                if (part != null || !Number.isFinite(day) || !confirmedDaysOf) return basisLive(chatKey, pos, day, part);
                const at = memo('arrival_days', chatKey, () => confirmedDaysOf(chatKey));
                return Number.isInteger(pos) && at(pos) >= day;
            };
            const time = rawBasis || (dayLive(basis.trigger?.pos, basis.basisDay)
                && (!source || dayLive(source.pos, source.day, source.part)));
            let step = true;
            if (source?.kind === 'contact') {
                const cast = getCast(setupKeyOf(chatKey)), person = cast.find(p => p.avatar === basis.avatar);
                const current = person && fromJson(cardMeta(getRawMeta, 'settled_contact', requireChat(chatKey), person.name, person.avatar, cast).value);
                step = source.step == null ? null : !!current && current.at === source.pos && (sameFloor({ sid: current.sid, chat: 0 }, { sid: source.sid, chat: 0 }) ?? sameMessage(current.fp, source.fp))
                    && (current.basisDay ?? source.day) === source.day && current.step === source.step
                    && (rawBasis || !current.timeBasis || timeProofLive(chatKey, current.timeBasis));
            } else if (source?.kind === 'pocket') {
                const h = historyOf(chatKey), plans = plansOf(chatKey, h).filter(p => p.status === 'ready');
                const live = new Set(plans.map(p => p.id)), replaced = new Set();
                for (const p of plans) for (const old of rerollChain(Number(getMeta(`replan_of:${p.id}`)), live)) replaced.add(old);
                const item = q('select * from menu where id = ?').get(source.id);
                const itemBasis = item && (fromJson(getRawMeta(`event_source:${item.id}`)) ?? sourceProjection(db, chatKey).legacyMenus.get(item.id));
                const itemLive = item && live.has(item.plan_id) && (itemBasis?.kind === 'arrival'
                    ? sourceProjection(db, chatKey).evaluate(itemBasis, { rawBasis, through }).state === 'live'
                    : (item.anchor_pos == null || h.sees(item.chat_key, item.anchor_pos, item.anchor_fp, item.anchor_sid, 'floor')) && (!itemBasis || (rawBasis ? h.sees(chatKey, itemBasis.pos, itemBasis.fp) : sourceReader(chatKey, { through, checkPlanEchoes: false })(itemBasis))));
                if (!itemLive || !Number.isInteger(source.step)) step = false;
                else {
                    readCells(item);
                    readMenuCondition(chatKey, item, planById(item.plan_id));
                    // 来源投影不能再从菜单或记账可见记录反查自身。带起因引用的件沿用既有判法。
                    if (!item.cause_ref && readMenuContract(item, { responsePartsOnly: true })) item.entryBasis = fromJson(item.entry_basis);
                    const steps = sourceMenuSteps(chatKey, [item], plans, { rawBasis }, h, live, replaced).steps.filter(s => s.item_id === item.id && s.pos <= through);
                    let pocket = null, settled = null;
                    for (const s of steps) {
                        if (s.status === 'waiting') { pocket = null; settled = null; }
                        if (s.status === 'pocket') pocket = s;
                        if (!settled && ['shown', 'used', 'sunk', 'void', 'expired'].includes(s.status)) settled = s;
                    }
                    step = [pocket, settled].some(s => s?.id === source.step && s.pos === source.pos);
                }
            }
            return { time, step };
        } finally { checkingArrivalDependencies.delete(key); }
    }
    function getMeta(key) {
        return memo('meta_live', key, () => readMeta(key));
    }
    // T169 ⑦：去向是从离场推出来的。后台判那次离场失效（auto_leave_events 里 action:'undo'）时，读时不算它推出的去向，不再删存下来的。
    // 同一人、同一来源（同指纹，或旧档改稿链上同一楼）才算；离场判回有效，去向跟着回来。只在读口过滤：读了改了要写回的路径用 getRawMeta，写原值。
    function awayPlansLive(chatKey, value) {
        try {
            const plans = JSON.parse(value), events = JSON.parse(getRawMeta(`auto_leave_events:${chatKey}`) ?? '[]');
            const undone = Array.isArray(events) ? events.filter(e => e?.action === 'undo') : [];
            if (!plans || typeof plans !== 'object' || !undone.length) return value;
            const roster = activeRoster(getCast(setupKeyOf(chatKey)) ?? []);
            const gone = p => undone.some(e => sameIdentity(p, e, roster) && (sameText(p?.fp, e.fp) || (p?.at === e.at + 1 && sameMessage(p?.fp, e.fp))));
            const kept = Object.entries(plans).filter(([, p]) => !gone(p));
            return kept.length === Object.keys(plans).length ? value : JSON.stringify(Object.fromEntries(kept));
        } catch { return value; }
    }
    function arrivalsAt(chatKey, through) {
        return memo('arrivals_at', `${chatKey}|${through}`, () => fromJson(readMeta(`arrivals:${chatKey}`, { arrivalThrough: through })) ?? []);
    }
    function readMeta(key, { arrivalThrough = null } = {}) {
        const value = getRawMeta(key) ?? parentMeta(key);
        const knock = /^(arrived|arrivals|knocks|knock_pending):(.+)$/.exec(key);
        if (knock && value) {
            const data = fromJson(value);
            if (!data || typeof data !== 'object') return null;
            // 旧 arrived 是同次进场的简报镜像，本身可能没有 recs/menus。
            // 关联及唯一性由同一个来源适配器处理，镜像不另选首项、末项或按重复数量拒绝。
            const basis = knock[1] === 'arrived' && !data.source_basis
                ? sourceProjection(db, knock[2]).arrivalBasis(data) : null;
            const live = entry => knockLive(knock[2], entry, { phase: 'prepare', through: arrivalThrough ?? Infinity });
            // 消息取证只看能覆盖实际楼位的进场，准备中的记录还不能影响已采用的消息。
            const reachesHistory = entry => arrivalThrough == null || (Number(entry?.at) <= arrivalThrough
                && (!entry.source_basis || entry.source_basis.delivery != null));
            // 换稿后只保留来访身份和事件，不能把旧稿的简报、派生记录带回场记。
            const view = entry => {
                const saved = entry.source_basis?.delivery;
                if (!saved || messageBasis(saved, sourceProjection(db, knock[2]).index, arrivalThrough ?? Infinity).state === 'live') return entry;
                const { source_basis, who, avatar, at, fp, basisDay, sourceStep, how, knock: knocking, visitItem } = entry;
                return { source_basis, who, avatar, at, fp, basisDay, sourceStep, how, knock: knocking, visitItem };
            };
            const filtered = Array.isArray(data) ? data.filter(entry => reachesHistory(entry) && live(entry)).map(view)
                : live(basis ? { ...data, source_basis: basis } : data) ? view(data) : null;
            return JSON.stringify(filtered);
        }
        const match = /^(settled|settled_contact|crew_pushed):([^:]+):/.exec(key);
        const away = /^away_plan:(.+)$/.exec(key);
        if (away && value) return awayPlansLive(away[1], value);
        if (!match || !value) return value;
        try { const v = JSON.parse(value); return v && ((!basisLive(match[2], v.pos ?? v.at, v.basisDay)) || (v.timeBasis && !timeProofLive(match[2], v.timeBasis))) ? null : value; } catch { return value; }
    }
    // T169 第 3 组（主窗 12/05 定 A）：「分支＝父窗删回到那一楼」。按窗存、值里带楼号和指纹的键，本窗没有值时顺着父窗（再往上）读，
    // 每条过主件的闸（sees，只到分叉点）；读上来的只给读的人，不写进本窗（写回由调用方写本窗自己的键）。
    // 哪些键适用照状态登记表：scope 窗、inherit none、should per-window、knows（设定类、共用类、缓存类不走这条）；
    // 值里每一条都要有楼号（pos，没有的取 at）和指纹，缺一条就整份不继承（拿不准当没有）。
    const INHERIT_BY_FLOOR = new Set(META.filter(e => e.scope === 'window' && e.inherit === 'none' && e.should === 'per-window' && e.knows && !e.fixedWhy).map(e => e.prefix));
    // 顺父窗读（T169 C3，两处共用）：本窗起往上各窗原始值里，每条问主件闸 live(origin, e) 留下来的，[{ origin, raw, keep }]。
    // own＝要不要连本窗一起（arrivals 的量尺读同局各窗）；只读，不写回。
    function inheritedMeta(chatKey, name, suffix = '', live, own = false) {
        const h = memo('meta_history', chatKey, () => historyOf(chatKey)), out = [];
        for (const origin of own ? h.keys : h.keys.slice(1)) {
            const raw = fromJson(origin === chatKey ? getMeta(`${name}:${origin}${suffix}`) : getRawMeta(`${name}:${origin}${suffix}`));
            if (raw != null) out.push({ origin, raw, keep: e => live(h, origin, e) });
        }
        return out;
    }
    function parentMeta(key) {
        const m = /^([a-z_]+):([^:]+)(:.*)?$/.exec(key);
        if (!m || !INHERIT_BY_FLOOR.has(m[1]) || !getChat.get(m[2])?.parent_key) return null;
        // 楼号取 pos（没有取 at；arrived、away_plan 的 at 是那一楼的下一楼，同 validAwayPlan）；at、anchor 是 { pos, fp } 的（事件余响、推演余响）取里面那一楼
        const shift = ['arrived', 'away_plan'].includes(m[1]) ? 1 : 0;
        const ref = e => !e || typeof e !== 'object' || Array.isArray(e) ? null
            : typeof e.fp === 'string' && (Number.isInteger(e.pos) || Number.isInteger(e.at)) ? { pos: Number.isInteger(e.pos) ? e.pos : e.at - shift, fp: e.fp, sid: e.sid ?? null }
            : [e.at, e.anchor].find(x => x && typeof x === 'object' && Number.isInteger(x.pos) && typeof x.fp === 'string') ?? null;
        const floor = e => ref(e)?.pos ?? null;
        const [first] = inheritedMeta(m[2], m[1], m[3] ?? '', (h, origin, e) => (r => h.sees(origin, r.pos, r.fp, r.sid ?? null))(ref(e)));
        if (!first) return null;
        const { raw, keep: live } = first;
        let out = null;
        if (Array.isArray(raw)) { if (raw.length && raw.every(e => floor(e) != null)) out = raw.filter(live); }
        else if (floor(raw) != null) out = live(raw) ? raw : null;
        else if (raw && typeof raw === 'object') {
            // 按人、按编号分键的：每个值是一条，或是一串（promise_told 一个约定几次讲过）
            const vals = Object.values(raw), each = v => Array.isArray(v) ? v.length && v.every(e => floor(e) != null) : floor(v) != null;
            if (vals.length && vals.every(each)) out = Object.fromEntries(Object.entries(raw)
                .map(([k, v]) => [k, Array.isArray(v) ? v.filter(live) : live(v) ? v : null]).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length)));
        }
        const empty = out == null || (Array.isArray(out) ? !out.length : typeof out === 'object' && !Object.keys(out).length);
        return empty ? null : JSON.stringify(out);
    }
    function setMeta(key, value) {
        const access = /^(?:anchors_raw|arrived|arrivals|door_handoffs|auto_execution|auto_came|auto_leave_events|card_choices):([^:]+)$/.exec(key)
            ?? /^(?:settled_contact|ordinary_collision):([^:]+):.+$/.exec(key);
        const dependency = /^(event_source|menu_condition|menu_proof|plan_basis|replan_of):(\d+)$/.exec(key);
        const fresh = key.startsWith('fresh_from:');
        const write = () => {
            // 原始值相同的同步无需递增序号。
            const changed = q('insert into meta(key, value) values (?, ?) on conflict(key) do update set value = excluded.value where meta.value is not excluded.value')
                .run(key, value == null ? null : String(value)).changes;
            if (!changed) return;
            if (access) {
                const chat = /^(arrivals|auto_execution):/.test(key) ? getChat.get(access[1]) : null;
                bumpAuthorization(chat ? `story:${chat.story_id}` : access[1]);
            } else if (dependency) {
                const table = { event_source: 'menu', menu_condition: 'menu', menu_proof: 'menu_log', plan_basis: 'plans', replan_of: 'plans' }[dependency[1]];
                const row = q(`select c.story_id from ${table} t join chats c on c.key = t.chat_key where t.id = ?`).get(Number(dependency[2]));
                if (row) bumpAuthorization(`story:${row.story_id}`);
            } else if (fresh) for (const row of q('select story_id from messages where fp = ?').all(key.slice(11))) bumpAuthorization(`story:${row.story_id}`);
        };
        if ((access || dependency || fresh) && !db.isTransaction) tx(write); else write();
    }

    // ---------- 规划与菜单（M6）：跟着消息走 ----------
    // 要规划、进口袋、用掉、沉底，每一步都记在"当时这个窗口的最后一条消息"上。
    // 窗口认不认一步＝那条消息还在不在它的序列里：删到那条之前＝没发生过（规划撤回，菜单项退回上一步）。
    // 分支只带上一个窗口里、分叉点之前就已经生效的（那条消息之后还有共有的消息）；分叉点上刚要的、分叉后才发生的都不带。

    // 分支和上一个窗口共有的前缀条数（第一次同步时量，量过就不变）。
    function branchLen(chat, fps = null) {
        if (chat.branch_len != null) return chat.branch_len;
        const own = fps ?? q('select fp from chat_seq where chat_key = ? order by pos').all(chat.key).map(r => r.fp);
        if (!own.length) return 0;
        const parent = q('select fp from chat_seq where chat_key = ? order by pos').all(chat.parent_key).map(r => r.fp);
        let n = 0;
        while (n < own.length && n < parent.length && own[n] === parent[n]) n++;
        q('update chats set branch_len = ? where key = ?').run(n, chat.key);
        cutProgress(chat.key, n, own);
        return n;
    }

    // 这个窗口的来历：自己＋一路往上的窗口，各自只算到分叉处。
    // 去复读换过几句的那条（后台自己改的，意思没变）：改后的指纹记一笔"原来是哪条"，挂在原来那条上的东西（兴头、规划的一步）照认。
    // 试玩 9/30：去复读几乎每条都改，挂在刚写完那条上的兴头全被当成作废了。用户自己改稿、左滑出来的新消息不在这里，照旧作废。
    // 此刻的样子（core/state.mjs）：每一笔挂在写到它的那条消息上；读出来时按这个窗口此刻的序列排（去复读改过的那条照认）。
    // 场次摘要（N-284）：存的是一段消息的经过，读的时候按这个窗口此刻的消息核一遍（liveEpisodes）。
    function putEpisodes(storyId, list, model = null) {
        const ins = q('insert into episodes(story_id, from_pos, to_pos, span, place, present, text, model, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)');
        tx(() => { for (const e of list) ins.run(storyId, e.from, e.to, e.span, e.place ?? '', JSON.stringify(e.present ?? []), e.story, model, now()); });
    }
    function episodesOf(chatKey) {
        const chat = requireChat(chatKey);
        const rows = q('select * from episodes where story_id = ?').all(chat.story_id).map(r => ({ ...r, present: JSON.parse(r.present ?? '[]') }));
        return liveEpisodes(rows, currentMessages(chatKey).map(m => m.fp));
    }
    function editEpisode(storyId, id, text) {
        return q('update episodes set text = ?, edited = 1 where id = ? and story_id = ?').run(String(text).slice(0, 1200), id, storyId).changes > 0;
    }
    function putStateNotes(storyId, items) {
        const ins = q('insert into state_notes(story_id, fp, who, aspect, text, created_at) values (?, ?, ?, ?, ?, ?)');
        for (const x of items) ins.run(storyId, x.fp, x.who, x.aspect, x.text, now());
    }
    function stateNotesOf(chatKey) { return memo('notes', chatKey, () => readStateNotes(chatKey), copyArr); }
    function readStateNotes(chatKey) {
        const chat = requireChat(chatKey);
        const rows = q('select id, fp, who, aspect, text from state_notes where story_id = ?').all(chat.story_id);
        const status = q('select pos, status_notes from chat_seq where chat_key = ? and status_notes is not null').all(chatKey);
        if (!rows.length && !status.length) return [];
        const byFp = new Map();
        for (const r of rows) byFp.set(r.fp, [...(byFp.get(r.fp) ?? []), r]);
        const byPos = new Map(status.map(r => [r.pos, fromJson(r.status_notes)]));
        const scale = status.length ? scaleOf(setupOf(setupKeyOf(chatKey))?.data) : null;
        const out = [];
        for (const m of currentMessages(chatKey)) {
            const reports = byPos.get(m.pos) ?? [];
            const hasStatusPlace = reports.some(n => n.aspect === '地方');
            for (const fp of freshChain(m.fp, p => getMeta(`fresh_from:${p}`)))
                for (const r of byFp.get(fp) ?? []) {
                    if (hasStatusPlace && r.who === HERE && r.aspect === '地方') continue;
                    out.push({ ...r, pos: m.pos });
                }
            for (const { statusSleep, ...n } of reports) {
                // 旧库的睡醒标记只能保留同楼时段，具体跳时仍由原记下的数字提供。
                if (statusSleep && n.statusCross === 'advance') {
                    n.statusCross = null;
                    if (!n.statusPart) continue;
                }
                if (n.statusPart === '凌晨') {
                    n.statusPart = '深夜';
                    n.text = n.text.replace(/凌晨$/, '深夜');
                }
                const text = n.statusOvernight ? [`过了1${scale.word}`, n.statusPart].filter(Boolean).join('·') : n.text;
                out.push({ ...n, text, fp: m.fp, pos: m.pos });
            }
        }
        return out;
    }
    // 这一局玩家用过的名字：历史消息、各窗口当前人设、已确认规划人设。
    // 第三十二封：规划人设按设定归属读。已分开的窗只认自己那份；没分开的（含父窗、旧窗）只认原局那份——
    // 不再把别的已分开窗单独确认的人设合进来。玩家历史名／曾用名（T051：消息里玩家用过的名字、各窗 persona）照旧整局收。
    // 不给 chatKey（旧调用）时等于"没分开的那一份"。
    function playerNames(storyId, chatKey = null) {
        const names = q('select distinct name from messages where story_id = ? and is_user = 1 and name is not null').all(storyId).map(r => r.name);
        for (const chat of q('select key from chats where story_id = ?').all(storyId)) {
            try { names.push(JSON.parse(getMeta(`persona:${chat.key}`) ?? 'null')?.name); } catch {}
        }
        const split = chatKey != null && getRawMeta(`setup_split:${chatKey}`);
        names.push(getMeta(`plan_persona:${split ? chatKey : storyId}`));
        return [...new Set(names.filter(n => typeof n === 'string').map(n => n.trim()).filter(Boolean))];
    }
    function markFreshened(newFp, oldFp) { if (newFp && oldFp && newFp !== oldFp) setMeta(`fresh_from:${newFp}`, oldFp); }
    // 同一楼的旧读法（楼号加指纹再走改稿链）只在主件 extension/source-valid.mjs 一处（T168）
    const freshPrevious = p => getMeta(`fresh_from:${p}`);
    function sameMessage(currentFp, anchorFp) {
        return legacySame(currentFp, anchorFp, freshPrevious);
    }
    function historyOf(chatKey) {
        const rows = q('select fp, sid, swipes from chat_seq where chat_key = ? order by pos').all(chatKey), seq = rows.map(r => r.fp);
        const limits = new Map();
        let chat = getChat.get(chatKey), limit = Infinity;
        while (chat && !limits.has(chat.key)) {
            limits.set(chat.key, limit);
            if (!chat.parent_key) break;
            limit = Math.min(limit, branchLen(chat));
            chat = getChat.get(chat.parent_key);
        }
        // origin 窗口里记在第 pos 条（指纹 fp）上的一步，这个窗口认不认：问主件（T168）
        const view = sourceView({ chatKey, fps: seq, limits, previous: freshPrevious, ids: rows.map(r => r.sid), swipes: rows.map(r => fromJson(r.swipes)) });
        // sidFor：新记录挂的那一楼的编号；记录挂楼还是挂版由调用方按状态登记表给 anchor
        return { last: view.last, lastFp: view.lastFp, sidFor: view.sidFor, keys: view.keys, limits, sees: view.sees, state: view.state, where: view.where, sameSource: view.sameSource, sameText: view.sameText };
    }
    // 不许把三态混进布尔读口，'unknown' 是 truthy（ASK-004；三态只走 sourceStateFor）
    const independentEventEcho = '玩家交代跳过的这段时间里，那边照常办了';
    const skippedEventStep = row => {
        const proof = fromJson(getMeta(`menu_proof:${row.id}`));
        return proof?.eventSkip === true || row.why === independentEventEcho;
    };
    function noticeBasisLive(chatKey, id, basis, history, through = Infinity) {
        const moves = fromJson(getMeta('event_moves:' + chatKey)) ?? [];
        const move = moves.findLast(row => row.id === id && row.at?.pos <= through
            && history.where({ ...row.at, origin: chatKey, anchor: 'text' }) != null && basisLive(chatKey, row.at.pos, row.basisDay));
        if (move ? !sameSource(move.at, basis.move) || move.to !== basis.day : basis.move != null) return false;
        const context = requestSourceContext(api, chatKey, through, { historical: true });
        const live = (ref, player) => {
            const m = locateNoticeFloor(context, ref.legacy ? { ...ref.at, legacy: true } : ref.at);
            if (!m || player && !m.is_user) return false;
            if (confirmedDayOf && confirmedDayOf(chatKey, m.pos) !== ref.day) return false;
            if (ref.part && confirmedPointOf && confirmedPointOf(chatKey, m.pos)?.part !== ref.part) return false;
            if (ref.record && !recordEvidenceLive(chatKey, ref.record, { through, excludeNoticeEchoes: true })) return false;
            return (!ref.original || live(ref.original, false)) && m;
        };
        return basis.pairs.some(({ receipt, decision, lead, owner }) => {
            const notice = live(receipt, false), turn = live(decision, true);
            return notice && turn && turn.pos > notice.pos && !noticeDisapproves(getRawMeta, context, id, lead, notice.pos, owner);
        });
    }
    function eventEchoStep(chatKey, id, { through = Infinity, history = historyOf(chatKey) } = {}) {
        const rows = q(`select * from menu_log where item_id = ? and status in ('waiting', 'shown', 'used', 'expired', 'void')
            and chat_key in (${history.keys.map(() => '?').join(',')}) order by id desc`).all(id, ...history.keys);
        for (const row of rows) {
            const pos = history.where({ origin: row.chat_key, pos: row.pos, fp: row.fp, sid: row.sid, anchor: 'floor' });
            if (pos == null || pos > through || !basisLive(chatKey, pos, row.story_day, row.basis_part)) continue;
            if (row.status !== 'expired') return null;
            const proof = fromJson(getMeta(`menu_proof:${row.id}`));
            if (skippedEventStep(row) || proof?.noticeBasis && noticeBasisLive(chatKey, id, proof.noticeBasis, history, through)) return row;
        }
        return null;
    }
    function sourceReader(chatKey, { through = Infinity, excludeRefusalProjection = false, checkPlanEchoes = true, excludeNoticeEchoes = false } = {}) {
        const history = historyOf(chatKey), currentFps = currentMessages(chatKey).map(m => m.fp), days = new Map();
        const echoValidity = new Map();
        let confirmed;
        const dayLive = (pos, day, part = null) => part != null ? basisLive(chatKey, pos, day, part)
            : !Number.isFinite(day) || !confirmedDayOf || (Number.isInteger(pos) && (days.has(pos) ? days.get(pos) : (days.set(pos, (confirmed ??= confirmedDaysOf?.(chatKey) ?? null) ? confirmed(pos) : confirmedDayOf(chatKey, pos)), days.get(pos))) >= day);
        return source => {
        if (source?.kind === 'arrival') return sourceProjection(db, chatKey).evaluate(source, { through }).state === 'live';
        if (source.pos > through) return false;
        if (!history.sees(chatKey, source.pos, source.fp) || !dayLive(source.pos, source.day, source.part)) return false;
        const current = currentFps[source.pos];
        if (source.exact && current !== source.fp) return false;
        if (source.timeBasis && !timeProofLive(chatKey, source.timeBasis)) return false;
        if (source.menuStatus) {
            // 菜单到期只关机会。普通清理及旧版只凭露面的经历不证明玩家错过。
            if (source.noticeStep != null) {
                if (excludeNoticeEchoes || eventEchoStep(chatKey, source.menu, { through, history })?.id !== source.noticeStep) return false;
            } else {
                const legacyEcho = history.keys.some(origin => {
                    const e = fromJson(getRawMeta('event_echo:' + origin))?.[source.menu];
                    return e && sameSource(e.at, source) && history.where({ ...e.at, origin, anchor: 'floor' }) != null;
                });
                if (legacyEcho) {
                    const step = eventEchoStep(chatKey, source.menu, { through, history });
                    if (!step || !skippedEventStep(step)) return false;
                }
            }
            const hasStep = q(`select chat_key, pos, fp, story_day, basis_part from menu_log where chat_key in (${history.keys.map(() => '?').join(',')}) and item_id = ? and status = ? and pos = ?`).all(...history.keys, source.menu, source.menuStatus, source.pos)
                .some(row => history.sees(row.chat_key, row.pos, row.fp) && sameMessage(current, row.fp) && dayLive(source.pos, row.story_day, row.basis_part));
            if (!hasStep || !checkPlanEchoes) return hasStep;
            if (!echoValidity.has(source.menu)) {
                const sources = candidateEchoSources(source.menu);
                // 程序按候选生成的经历不能反过来为该候选的拒绝取证。
                echoValidity.set(source.menu, !sources.length || (!excludeRefusalProjection && menuEchoSourcesLive(chatKey, sources, { through, history })));
            }
            return echoValidity.get(source.menu);
        }
        return true;
        };
    }
    const sourceLive = (chatKey, source) => memo('source_reader', chatKey, () => sourceReader(chatKey))(source);

    // basis：因为哪条消息上的判定（转向、弄断、局面变了）要的这份规划——那条删了、改了，这份也不算（用户 10/4）
    const basisOf = p => { try { return JSON.parse(getMeta(`plan_basis:${p.id}`) ?? 'null'); } catch { return null; } };
    // 规划挂楼（T168，状态登记表）：要它的那一楼、因为哪条消息要的（basis）都按「同一楼」认，改稿、左滑换版都不撤
    const planSeen = (h, p, b = basisOf(p)) => h.sees(p.chat_key, p.anchor_pos, p.anchor_fp, p.anchor_sid, 'floor') && (!b || h.sees(p.chat_key, b.pos, b.fp, b.sid, 'floor'));
    function plansOf(chatKey, h = historyOf(chatKey)) {
        return q(`select * from plans where chat_key in (${h.keys.map(() => '?').join(', ')}) and status != 'withdrawn' order by id`).all(...h.keys)
            .filter(p => planSeen(h, p) && (p.status !== 'requested' || stageRequestLive(p, chatKey)))
            .sort((a, b) => (a.anchor_pos ?? -1) - (b.anchor_pos ?? -1) || a.id - b.id);
    }
    function lastPlan(chatKey) { return plansOf(chatKey).at(-1) ?? null; }
    const planWithin = (plan, history, through) => {
        if (through === Infinity) return true;
        const basis = basisOf(plan);
        const at = (pos, fp, sid) => history.where({ origin: plan.chat_key, pos, fp, sid, anchor: 'floor' });
        return at(plan.anchor_pos, plan.anchor_fp, plan.anchor_sid) <= through && (!basis || at(basis.pos, basis.fp, basis.sid) <= through);
    };
    function lastReadyPlan(chatKey, options) { return readyPlans(chatKey, options).at(-1) ?? null; }
    function readyPlans(chatKey, { through = Infinity } = {}) {
        const history = historyOf(chatKey);
        return plansOf(chatKey, history).filter(p => p.status === 'ready' && planWithin(p, history, through));
    }
    function planById(id) { return q('select * from plans where id = ?').get(id) ?? null; }
    const responseInputOf = plan => fromJson(plan?.response_input);
    const briefDigest = brief => createHash('sha256').update(String(brief ?? '')).digest('hex');
    const planSchedule = (plan, rerollOf = Number(getMeta(`replan_of:${plan.id}`)) || null) =>
        briefDigest(JSON.stringify([plan.chat_key, plan.reason, plan.anchor_pos, plan.anchor_fp, plan.anchor_sid, rerollOf]));
    const planInputVersion = (id, brief) => ({ schedule: planSchedule(planById(id)), digest: briefDigest(brief) });
    const planResponseBasis = id => responseInputOf(planById(id))?.basis ?? null;
    const stageRequestLive = (plan, chatKey) => {
        const basis = responseInputOf(plan)?.basis;
        return stageVerdictLive(api, chatKey, basis?.stageVerdict, basis?.through);
    };
    function planResponseCutoff(plan) {
        const origin = plan.chat_key;
        return historyOf(origin).where({ origin, pos: plan.anchor_pos, fp: plan.anchor_fp, sid: plan.anchor_sid, anchor: 'floor' });
    }
    function responseStillLive(records, chatKey, basis) {
        if (basis == null) return true;
        if (!stageVerdictLive(api, chatKey, basis.stageVerdict, basis.through)
            || basis.historyStageVerdicts?.some(verdict => !stageVerdictLive(api, chatKey, verdict, basis.through))
            || !responseBasisLive(api, records, chatKey, basis)) return false;
        const stage = basis.stageReceipt;
        if (!stage) return true;
        const messages = currentMessages(chatKey).filter(m => m.pos <= basis.through);
        const prior = readyPlans(chatKey, { through: basis.through }).find(p => p.id === stage.planId);
        return effectivePlanNode(api, chatKey, prior, { messages })?.[STAGE_RECEIPT]?.basis === stage.conditions;
    }
    const samePlanResponseBasis = (before, after) => JSON.stringify(before ?? null) === JSON.stringify(after ?? null);
    const lateResponseInput = () => Object.assign(new Error('plan_late：回应依据已改变，请用当前外援包或重新规划'), { status: 409, responseLate: true });
    function setPlanBrief(id, brief, responseBasis) {
        const input = responseInputOf(planById(id));
        const basis = responseBasis === undefined ? input?.basis ?? null : responseBasis;
        const first = input?.first ?? null;
        q('update plans set brief = ?, response_input = ? where id = ?').run(brief,
            basis == null && first == null ? null : JSON.stringify({ basis, first, firstVersion: input?.firstVersion ?? null }), id);
    }
    function planDirectInput(id) {
        const plan = planById(id), input = responseInputOf(plan);
        const row = q("select payload from handoffs where kind = 'plan' and key = ? and chat_key = ? order by id limit 1").get(String(id), plan.chat_key);
        const packet = fromJson(row?.payload);
        // 旧工具只交规划号，按首发外援包核对。尚未出包时看初次请求的依据。
        const responseBasis = packet ? packet.meta?.responseBasis ?? null : input?.first ?? null;
        const version = packet ? packet.meta?.inputVersion ?? null : input?.firstVersion ?? null;
        const brief = packet?.user ?? plan.brief;
        if (!samePlanResponseBasis(responseBasis, input?.basis)
            || (version && (version.schedule !== planSchedule(plan) || version.digest !== briefDigest(brief)))) throw lateResponseInput();
        return { brief, responseBasis, version };
    }
    function requireLegacyPlanResponse(plan, records, readBasis) {
        const through = planResponseCutoff(plan);
        const facts = readResponseFacts(api, records, plan.chat_key, { through: through ?? Infinity });
        const answered = [...facts.values()].filter(fact => fact.accepted || fact.refused
            || fact.choices.length || fact.parts?.some(part => part.accepted || part.refused));
        if (!answered.length) return;
        // 只用新简报找相交范围。未绑定的旧答案不能取得新简报的依据。
        const basis = readBasis(through);
        if (!basis || answered.some(fact => basis.menuIds.includes(fact.menu))) throw lateResponseInput();
    }
    // 还在等人写的；要它的那段已经删掉了的，顺手撤回。
    function stillWanted(plan) {
        const h = historyOf(plan.chat_key), b = basisOf(plan);
        if (planSeen(h, plan, b) && stageRequestLive(plan, plan.chat_key)) return true;
        q("update plans set status = 'withdrawn', ready_at = ? where id = ?").run(now(), plan.id);
        return false;
    }
    function pendingPlans() {
        return q("select * from plans where status = 'requested' order by id").all().filter(stillWanted)
            .map(({ id, chat_key, reason, story_day, provider, created_at }) => ({ id, chat_key, reason, story_day, provider, created_at }));
    }
    function requestPlan({ chatKey, storyDay, reason, provider, brief, responseBasis = null, basis = null, anchor = null, rerollOf = null }) {
        const h = historyOf(chatKey);
        const pos = anchor?.pos ?? h.last, fp = anchor?.fp ?? h.lastFp, sid = h.sidFor(pos, fp);
        const firstVersion = responseBasis == null ? null : {
            schedule: planSchedule({ chat_key: chatKey, reason, anchor_pos: pos, anchor_fp: fp, anchor_sid: sid }, rerollOf),
            digest: briefDigest(brief),
        };
        const id = Number(q("insert into plans(chat_key, status, reason, story_day, provider, brief, anchor_pos, anchor_fp, anchor_sid, created_at, response_input) values (?, 'requested', ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .run(chatKey, reason, storyDay, provider, brief, pos, fp, sid, now(),
                responseBasis == null ? null : JSON.stringify({ basis: responseBasis, first: responseBasis, firstVersion })).lastInsertRowid);
        if (basis && Number.isInteger(basis.pos) && basis.fp) setMeta(`plan_basis:${id}`, JSON.stringify({ pos: basis.pos, fp: basis.fp, sid: h.sidFor(basis.pos, basis.fp) ?? undefined }));
        if (rerollOf != null) setMeta(`replan_of:${id}`, String(rerollOf));
        return id;
    }
    function failPlan(id, error) { q("update plans set status = 'failed', error = ?, ready_at = ? where id = ?").run(String(error).slice(0, 1000), now(), id); }
    // 按"本窗口能看见的"编号（N-441/D-260）：数这个窗口历史里、锚点还在的计划（requested/failed/withdrawn 都数，
    // 只要它的 anchor 和 basis 那条消息还在本窗口），按锚点位置排；别把别的窗口、别的局占用的数据库 ID 当成第几份。
    function planNumber(id, chatKey = null) {
        if (!id) return null;
        const key = chatKey ?? planById(id)?.chat_key;
        if (!key) return null;
        const h = historyOf(key);
        const plans = q(`select * from plans where chat_key in (${h.keys.map(() => '?').join(', ')}) order by id`).all(...h.keys)
            .filter(p => planSeen(h, p))
            .sort((a, b) => (a.anchor_pos ?? -1) - (b.anchor_pos ?? -1) || a.id - b.id);
        const idx = plans.findIndex(p => p.id === id);
        return idx >= 0 ? idx + 1 : null;
    }
    function setPlanSource(id, source) { setMeta(`plan_source:${id}`, safePlanSource(source)); }
    function abandonPlan(chatKey, id, source = 'panel-abandon') {
        const plan = lastPlan(chatKey);
        if (!plan || plan.id !== id || plan.status !== 'requested') throw Object.assign(new Error('这份规划已经不再挂着，请刷新后查看'), { status: 409 });
        if (activePlanAttempt(chatKey, id)) throw Object.assign(new Error('正在规划，不能放弃'), { status: 409 });
        tx(() => {
            q("update plans set status='withdrawn', error='用户放弃', ready_at=? where id=?").run(now(), id);
            q('update plan_attempts set repairable=0 where plan_id=?').run(id);
            const wait = fromJson(getMeta(`plan_persona_wait:${chatKey}`));
            if (wait?.id === id) setMeta(`plan_persona_wait:${chatKey}`, null);
            setMeta(`plan_abandon:${id}`, 'panel-abandon');
            log(chatKey, 'plan_abandoned', { planId: id, source: safePlanSource(source) ?? 'panel-abandon' });
        });
        return true;
    }
    // 一个节点一次只跑一个逻辑尝试，备料也算进行中；长时间等外援不占调用登记。
    const planFlights = new Map();
    const nodeOf = id => { let next = Number(id), seen = new Set(); while (!seen.has(next)) { seen.add(next); const parent = Number(getMeta(`replan_of:${next}`)); if (!parent) break; next = parent; } return next; };
    const flightKey = (chatKey, id) => `${chatKey}:${nodeOf(id)}`;
    function activePlanAttempt(chatKey, id) { return planFlights.get(flightKey(chatKey, id)) ?? null; }
    function beginPlanAttempt(planId, { entry = 'auto', source = null, model = null, thinks = false, briefChars = 0, supplement = false, chatKey = null } = {}) {
        const plan = planById(planId);
        if (!plan || (supplement ? !chatKey || plan.status !== 'ready' || lastReadyPlan(chatKey)?.id !== plan.id : !stillWanted(plan) || plan.status !== 'requested' || lastPlan(plan.chat_key)?.id !== plan.id)) return null;
        const owner = supplement ? chatKey : plan.chat_key;
        const key = flightKey(owner, plan.id);
        if (planFlights.has(key)) return null;
        const id = randomUUID();
        // 外援和旧直交先核实它拿的是哪份题，通过后才结束已有的修格式入口。
        if (entry !== 'handoff') clearPlanRepair(plan.id);
        q("insert into plan_attempts(id,plan_id,node_id,chat_key,entry,source,model,thinks,brief_chars,stage,status,started_at) values (?,?,?,?,?,?,?,?,?,'发出','running',?)")
            .run(id, plan.id, nodeOf(plan.id), owner, ['auto','button','supplement','handoff','repair'].includes(entry) ? entry : 'auto', safePlanSource(source) ?? (['handoff','repair','supplement'].includes(entry) ? entry : safePlanSource(getMeta(`plan_source:${plan.id}`))) ?? safePlanSource(entry) ?? 'auto', typeof model === 'string' ? model.slice(0, 200) : null, thinks ? 1 : 0, Math.max(0, Number(briefChars) || 0), now());
        planFlights.set(key, { id, planId: plan.id, supplement, started: Date.now() });
        return id;
    }
    function ownsPlanAttempt(id) {
        const attempt = q('select * from plan_attempts where id = ?').get(id);
        if (!attempt || attempt.status !== 'running') return false;
        const flight = activePlanAttempt(attempt.chat_key, attempt.plan_id), plan = planById(attempt.plan_id);
        return flight?.id === id && !!plan && (flight.supplement ? plan.status === 'ready' && lastReadyPlan(attempt.chat_key)?.id === plan.id : stillWanted(plan) && plan.status === 'requested' && lastPlan(plan.chat_key)?.id === plan.id);
    }
    const clearPlanRepair = id => q('update plan_attempts set repairable = 0 where plan_id = ?').run(id);
    const planAttemptInput = id => fromJson(q('select response_input from plan_attempts where id = ?').get(id)?.response_input);
    function bindPlanAttemptInput(id, brief, responseBasis, original = null, version = null) {
        const planId = q('select plan_id from plan_attempts where id = ?').get(id)?.plan_id;
        if (planId == null) return;
        const input = original ?? { basis: responseBasis ?? null, ...(version ?? planInputVersion(planId, brief)) };
        q("update plan_attempts set response_input = ? where id = ? and status = 'running' and response_input is null")
            .run(JSON.stringify(input), id);
    }
    function planInputLive(attempt, records, brief) {
        const input = fromJson(attempt.response_input);
        return (!input?.digest || brief === undefined || input.digest === briefDigest(brief))
            && (!input?.schedule || input.schedule === planSchedule(planById(attempt.plan_id)))
            && responseStillLive(records, attempt.chat_key, input?.basis);
    }
    function requirePlanAttemptInput(id, records, brief) {
        if (!ownsPlanAttempt(id)) throw Object.assign(new Error('plan_late：迟到作废'), { status: 409 });
        const attempt = q('select chat_key, plan_id, response_input from plan_attempts where id = ?').get(id);
        if (!planInputLive(attempt, records, brief)) throw lateResponseInput();
    }
    function updatePlanAttempt(id, meta = {}) {
        const columns = { stage: 'stage', outputChars: 'output_chars', internalRetries: 'internal_retries', finishReason: 'finish_reason', briefChars: 'brief_chars', repairable: 'repairable', repairError: 'repair_error', repaired: 'repaired' };
        const values = [];
        if (Array.isArray(meta.requestTimings)) values.push(['request_timings', JSON.stringify(safePlanTimings(meta.requestTimings))]);
        for (const [key, col] of Object.entries(columns)) if (Object.hasOwn(meta, key)) {
            let value = meta[key];
            if (['outputChars','internalRetries','briefChars'].includes(key)) { if (!Number.isFinite(value) || value < 0) continue; value = Math.floor(value); }
            else if (['repairable','repaired'].includes(key)) value = value ? 1 : 0;
            else if (key === 'repairError') value = typeof value === 'string' ? value.slice(0, 500) : null;
            else if (key === 'stage') { if (!['发出','备料','流式中','流中断','解析','落账','等外援','续写','修格式'].includes(value)) continue; }
            else value = typeof value === 'string' ? value.slice(0, 80) : null;
            values.push([col, value]);
        }
        if (values.length) q(`update plan_attempts set ${values.map(([k]) => `${k} = ?`).join(',')} where id = ? and status = 'running'`).run(...values.map(([,v]) => v), id);
    }
    function planAttemptTimings(id) {
        const raw = q('select request_timings from plan_attempts where id = ?').get(id)?.request_timings;
        try { return safePlanTimings(JSON.parse(raw ?? '[]')); } catch { return []; }
    }
    // 正文只留数据库，不随状态列表发送；两段合计至多二十万字。
    function savePlanPartial(id, { partial = '', continuation = '', kind = 'limit' } = {}) {
        const first = String(partial).slice(0, 200000), rest = String(continuation).slice(0, 200000 - first.length);
        q("update plan_attempts set partial = ?, continuation = ?, partial_kind = ? where id = ? and status = 'running'").run(first, rest, ['thinking','limit','format','cut'].includes(kind) ? kind : 'limit', id);
    }
    function planAttemptText(chatKey, id) {
        const row = q('select * from plan_attempts where chat_key = ? and id = ?').get(chatKey, id);
        return row ? { attemptId: row.id, planId: row.plan_id, partial: row.partial ?? '', continuation: row.continuation ?? '', kind: row.partial_kind } : null;
    }
    function planRepairCandidate(chatKey, liveWithRecords) {
        const plan = lastPlan(chatKey);
        if (!plan || plan.status !== 'requested') return null;
        const row = q('select * from plan_attempts where chat_key = ? and plan_id = ? and repairable = 1 order by rowid desc limit 1').get(chatKey, plan.id);
        if (!row || (liveWithRecords !== undefined && !planInputLive(row, liveWithRecords, plan.brief))) return null;
        return { ...planAttemptText(chatKey, row.id), reason: row.repair_error };
    }
    function finishPlanAttempt(id, { status = 'done', failure = null, ...meta } = {}) {
        updatePlanAttempt(id, meta);
        const row = q('select * from plan_attempts where id = ?').get(id);
        if (!row || row.status !== 'running') return;
        const key = flightKey(row.chat_key, row.plan_id), flight = planFlights.get(key);
        const safeFailure = ['timeout','connection','truncated','bad_answer','empty','filtered','overloaded','unavailable','late'].includes(failure) ? failure : null;
        q('update plan_attempts set status = ?, failure = ?, finished_at = ?, elapsed_ms = ? where id = ?').run(['done','failed','late','queued'].includes(status) ? status : 'failed', safeFailure, now(), Math.max(0, Date.now() - (flight?.started ?? Date.parse(row.started_at))), id);
        if (flight?.id === id) planFlights.delete(key);
        if (status === 'late') log(row.chat_key, 'plan_late', { attemptId: id, planId: row.plan_id, why: '迟到作废' });
    }
    function planAttempts(chatKey, limit = 20) {
        return q('select * from plan_attempts where chat_key = ? order by rowid desc limit ?').all(chatKey, Math.min(20, Math.max(1, limit)))
            .map(r => ({ attemptId: r.id, planId: r.plan_id, nodeId: r.node_id, entry: r.entry, actionSource: getMeta('plan_abandon:'+r.plan_id) === 'panel-abandon' ? 'panel-abandon' : null, source: safePlanSource(r.source), model: r.model, thinks: !!r.thinks, briefChars: r.brief_chars, outputChars: r.output_chars, internalRetries: r.internal_retries, stage: r.stage, finishReason: r.finish_reason, failure: r.failure, status: r.status, startedAt: r.started_at, finishedAt: r.finished_at, ms: r.elapsed_ms ?? Math.max(0, Date.now() - Date.parse(r.started_at)), hasPartial: !!(r.partial || r.continuation), partialKind: r.partial_kind, repaired: !!r.repaired, requestTimings: planAttemptTimings(r.id) }));
    }
    function planningState(chatKey) {
        const plan = lastPlan(chatKey), attempts = planAttempts(chatKey), latest = attempts.find(a => a.planId === plan?.id);
        const running = plan && activePlanAttempt(chatKey, plan.id);
        const external = !!plan && plan.status === 'requested' && !!pendingHandoff('plan', String(plan.id));
        const pending = plan?.status === 'requested', ready = lastReadyPlan(chatKey), readyNumber = planNumber(ready?.id, chatKey);
        const failure = (pending || plan?.status === 'failed') && latest?.status === 'failed' ? latest.failure : null;
        const labels = { timeout: '上游超时', connection: '连接断了', bad_answer: '格式坏了', empty: '模型没返回正文', filtered: '内容被上游拦了', overloaded: '上游过载', truncated: '写一半断了', unavailable: '线路未配置或到了花费上限' };
        const autoRetry = getMeta(`handoff_autoretry:${chatKey}`) === '1';
        const persona = pending && fromJson(getMeta(`plan_persona_wait:${chatKey}`))?.id === plan.id;
        const activeText = readyNumber ? `第 ${readyNumber} 份生效中` : '暂时没有规划';
        const samePlan = attempts.filter(a => a.planId === plan?.id), recent = [];
        for (const a of samePlan) {
            if (a.status !== 'failed' || !['empty','truncated','timeout','connection'].includes(a.failure) || a.ms < 60000) break;
            recent.push(a); if (recent.length === 3) break;
        }
        const repeated = recent.length >= 3 && Math.max(...recent.map(a => a.ms)) - Math.min(...recent.map(a => a.ms)) <= 10000;
        const timingHint = failure && repeated ? `连着几次都在约 ${(recent.reduce((n,a) => n+a.ms,0)/recent.length/60000).toFixed(1)} 分钟断开，可能是中转限时，换一条线或调低思考档试试。` : '';
        const message = [failure && `规划没成功（${labels[failure] ?? '连接断了'}）；${external && autoRetry ? '后台会再试' : '可以点“再试一次”或交外援'}`, external && '规划交给外援了', running && (plan?.reason === 'reroll' ? '正在重新规划' : '正在规划'), timingHint].filter(Boolean).join('。');
        const summary = running ? '在规划……' : pending ? `${activeText}；${persona ? '等你确认人设' : external ? '新的一份没成功，交给外援了' : failure ? '新的一份没成功' : '新的一份暂未开始，等待处理'}` : activeText;
        const repair = !running && planRepairCandidate(chatKey);
        const { beatWait = null } = evaluationState({ getMeta }, chatKey);
        return { planId: plan?.id ?? null, planNumber: planNumber(plan?.id, chatKey), readyId: ready?.id ?? null, readyNumber, reason: plan?.reason ?? null, pending, canAbandon: !!pending && !running, running: !!running, external, failure, autoRetry, summary, timingHint, message, repairAvailable: !!repair, repairReason: repair?.reason ?? null, attempts, beatWait, funnel: planFunnel(chatKey, ready, readyNumber) };
    }
    // 面板调试规划栏那一行（T173）：生效那一份写了几件、收下几件、没收的按原因各几件、规整记了几笔、接手时没作答的旧件几件。
    // 只读现成的 plan_dropped／plan_warnings／plan_chain_dropped 事件和 menu、menu_log，不新建表；没有 written 的旧规划不出这一行
    function planFunnel(chatKey, plan, number) {
        if (!plan) return null;
        const rows = q("select kind, detail from events where chat_key = ? and kind in ('plan_dropped', 'plan_warnings', 'plan_chain_dropped') order by id").all(chatKey)
            .map(r => ({ kind: r.kind, d: fromJson(r.detail) })).filter(r => r.d?.plan === plan.id);
        const written = rows.map(r => r.d.written).find(Number.isSafeInteger);
        if (written == null) return null;
        const kind = reason => {
            const s = String(reason ?? '');
            if (/^前提为空/.test(s)) return '前提为空';
            if (/同一拍子/.test(s)) return '和旧件同一拍子';
            if (/留的旧件已有/.test(s)) return '留的旧件已有';
            const field = s.match(/^(缺键|空值非法|类型非法|不认识的值|到现场缺内容)：[^；]*/);
            if (field) return field[0];
            return s.replace(/^「[^」]*」/, '').split(/[：（；]/)[0].trim() || '其他';
        };
        const reasons = new Map();
        const add = r => reasons.set(kind(r), (reasons.get(kind(r)) ?? 0) + 1);
        for (const { kind: k, d } of rows) {
            if (k === 'plan_dropped') (Array.isArray(d.notKept) ? d.notKept : Array.isArray(d.items) && d.written == null ? d.items : []).forEach(add);
            if (k === 'plan_chain_dropped') add(`前件链不成立：${d.reason ?? ''}`);
        }
        const warnings = rows.filter(r => r.kind === 'plan_warnings').reduce((n, r) => n + (Array.isArray(r.d.warnings) ? r.d.warnings.filter(w => /原写|入戏依据无效/.test(String(w))).length : 0), 0);
        const kept = q('select count(*) n from menu where plan_id = ? and anchor_pos is null').get(plan.id).n;
        const handover = q('select count(*) n from menu_log where chat_key = ? and status = ? and by_plan = ?').get(chatKey, HANDOVER, plan.id).n;
        // 核验否决（1b）：这一份的件里，眼下读出来是否决的有几件（读时现算，和菜单一致；veto 步只是留痕，删楼后可能不准，不拿它数）
        const vetoed = menuOf(chatKey, { all: true }).filter(m => m.plan_id === plan.id && isVerifyVeto(m.verification?.state)).length;
        return { planId: plan.id, planNumber: number, written, kept, reasons: [...reasons], warnings, handover, vetoed };
    }
    function intimateEvents(table, chatKey) {
        const h = historyOf(chatKey), plans = new Set(readyPlans(chatKey).map(p => p.id));
        return q(`select * from ${table} where chat_key in (${h.keys.map(() => '?').join(',')}) order by id desc`).all(...h.keys)
            .filter(r => h.sees(r.chat_key, r.pos, r.fp, null, 'version') && (r.plan_id == null || plans.has(r.plan_id)))   // 亲密进度挂版（从正文推出，T168 登记照旧）
            .map(r => ({ ...r, people: JSON.parse(r.people) }));
    }
    function intimateProgressOf(chatKey) {
        return intimateEvents('intimate_progress', chatKey).map(r => ({ 谁和谁: r.people, 现在: r.current_text, 依据: r.basis, day: r.story_day, pos: r.pos, source: r.source }));
    }
    function putIntimateProgress(chatKey, progress, { planId = null, storyDay = 0, source = 'planner', at = null } = {}) {
        const h = historyOf(chatKey), anchor = at ?? { pos: h.last, fp: h.lastFp };
        const ins = q('insert into intimate_progress(chat_key,plan_id,people,current_text,basis,story_day,pos,fp,source) values (?,?,?,?,?,?,?,?,?)');
        for (const row of progress ?? []) ins.run(chatKey, planId, JSON.stringify(row['谁和谁']), row.现在, row.依据, storyDay, anchor.pos, anchor.fp, source);
    }
    function logIntimateStop(chatKey, people, scene) {
        const h = historyOf(chatKey);
        for (const pair of people) q('insert into intimate_stops(chat_key,people,story_day,place,part,pos,fp) values (?,?,?,?,?,?,?)').run(chatKey, JSON.stringify(pair), scene.day, scene.place, scene.part, h.last, h.lastFp);
    }
    const intimateStopsOf = chatKey => intimateEvents('intimate_stops', chatKey);
    function submitPlan(id, args, { attempt = null, records = null, brief } = {}) {
        if (attempt != null) {
            if (q('select plan_id from plan_attempts where id = ?').get(attempt)?.plan_id !== id) throw lateResponseInput();
            requirePlanAttemptInput(attempt, records, brief);
        }
        const rerollOf = Number(getMeta(`replan_of:${id}`)) || null;
        return rerollOf ? tx(() => submitPlanCore(id, args, rerollOf, brief)) : submitPlanCore(id, args, null, brief);
    }
    // 只认当前窗口仍看得见、没有被改掉的事实。菜单结果另查真正落下的「碰上的事」，
    // 单靠 shown/used 的菜单步骤不能证明那件事已有结果。
    function menuEvidenceRecords(chatKey, { through = Infinity, excludeRefusalProjection = false, promiseProof = false, excludeNoticeEchoes = false } = {}) {
        externalVersion();
        // store 也供不启用记账的宿主使用；不在读口建表。
        if (!q("select 1 from sqlite_master where type = 'table' and name = 'records'").get()) return [];
        return memo('menu_evidence', `${chatKey}|${through}|${excludeRefusalProjection}|${promiseProof}|${excludeNoticeEchoes}`, () => {
            const messages = currentMessages(chatKey).filter(m => m.pos <= through), check = sourceReader(chatKey, { through, excludeRefusalProjection, excludeNoticeEchoes });
            const { rows: candidates, refusalLinked } = sourceRows(db, chatKey, { through, excludeRefusalProjection });
            const rows = candidates.map(({ receipt_claim, ...r }) => ({ ...r, quotes: fromJson(r.quotes) ?? [], audience: fromJson(r.audience) ?? [],
                    known: fromJson(r.known) ?? [], matter: fromJson(r.matter), life: fromJson(r.life), promise: fromJson(r.promise) }));
            const copies = legacyMenuCopies(db, chatKey);
            const visible = rows.filter(r => !copies.has(r.id) && (!r.source_basis || check(r.source_basis)) && !r.known.some(k => k?.basis && !check(k.basis)));
            const audienceFor = memo('record_audience', chatKey, () => recordAudienceFor(db, chatKey, setupKeyOf));
            for (const r of visible) r.audience = audienceFor(r);
            const links = q(`select l.* from record_links l join chats c on c.story_id = l.story_id where c.key = ?`).all(chatKey)
                .filter(l => !refusalLinked?.has(l.from_id));
            const live = currentMenuRecords({ visible, messages, links, through });
            if (!promiseProof) return live;
            const ids = new Set(live.map(r => r.id));
            const byId = new Map(live.map(r => [r.id, r]));
            const scoped = links.filter(l => ids.has(l.from_id) && ids.has(l.to_id));
            const outgoing = Map.groupBy(scoped, l => l.from_id);
            const refusals = Map.groupBy(scoped.filter(l => l.kind === '推掉'), l => l.to_id);
            return live.map(r => ({ ...r, keys: fromJson(r.keys) ?? [], clock: fromJson(r.clock),
                record_links: outgoing.get(r.id)?.map(l => ({ to: l.to_id, kind: l.kind })),
                refused_by: refusals.get(r.id)?.map(l => {
                    const source = byId.get(l.from_id);
                    return { id: source.id, pos: source.pos, kind: l.kind, holder: source.holder, holder_name: source.holder_name };
                }) }));
        });
    }
    // 用同一确认时间线读取涉及原约的历史依据，输入提前截到所查窗口。
    function fulfillmentClock(chatKey, through, rows, messages = currentMessages(chatKey).filter(m => m.pos <= through)) {
        return timelineFor({ requireChat, setupOf, setupKeyOf,
            stateNotesOf: key => stateNotesOf(key).filter(n => n.pos <= through),
            absences: key => absences(key).filter(a => a.from_pos < through) }, {
            visible: () => rows,
            isDone: (storyId, fp) => !!q('select 1 from extract_done where story_id = ? and fp = ?').get(storyId, fp),
        }, chatKey, messages);
    }
    function receiptRosterOf(chatKey) {
        const chat = requireChat(chatKey);
        const members = fromJson(chat.members) ?? [];
        const cast = getCast(setupKeyOf(chatKey));
        return activeRoster([...new Map([...cast, ...members].map(person => [person.avatar, person])).values()]);
    }
    function fulfillmentContext(chatKey, through) {
        return memo('plan_fulfillment', `${chatKey}|${through}`, () => {
            const messages = currentMessages(chatKey).filter(m => m.pos <= through);
            const rows = promiseRefusalView(api, { visible: key => menuEvidenceRecords(key, { through, promiseProof: true }) },
                chatKey, menuEvidenceRecords(chatKey, { through, promiseProof: true }), through);
            const byId = new Map(rows.map(r => [r.id, r]));
            const readers = new Map(), chat = requireChat(chatKey);
            const player = messages.findLast(m => m.is_user);
            const cards = activeRoster(fromJson(chat.members) ?? []);
            const relation = relationsOf(setupKeyOf(chatKey));
            const { same } = nameFinder(relation ? normalizeRelations(relation) : null, cards.map(m => m.name));
            let clock;
            const receiptRows = recordReceiptRows(db, chatKey, through);
            const receiptRoster = () => receiptRosterOf(chatKey);
            const readProof = promiseProofReader({ rows, messages, same, receiptRows, receiptRoster,
                clock: () => clock ??= fulfillmentClock(chatKey, through, rows, messages),
            });
            const knows = (id, name, avatar) => {
                if (!avatar) avatar = !name || name === player?.name ? 'user' : resolveIdentity(cards, { name }).person?.avatar;
                if (avatar === 'user') name = player?.name;
                if (!name || !avatar || !byId.has(id)) return false;
                const key = JSON.stringify([avatar, name]);
                if (!readers.has(key)) readers.set(key, recordKnowledgeFor({ chatKey, avatar, kind: memberReaderKind(avatar) },
                    { speakerName: name, through, projected: true, same }));
                return readers.get(key)(byId.get(id)).allow;
            };
            return { readProof, knows };
        });
    }
    function stageReceiptOf(chatKey, dependency, through) {
        const { basis: { id }, promiseVersion: version } = dependency;
        const rows = recordReceiptRows(db, chatKey, through);
        const current = rows?.find(r => r[ARRANGEMENT_RECEIPT]?.ids.slice(0, -1).includes(id));
        if (!current) return null;
        const { name, avatar, ids, changes } = current[ARRANGEMENT_RECEIPT];
        const byId = new Map(rows.map(r => [r.id, r]));
        const original = byId.get(id), later = changes.slice(ids.indexOf(id));
        if (promiseVersion(original) !== version || later.some(change =>
            !change.receipt || change.evidenceIds.some(id => !byId.has(id)))) return null;
        let previous = original;
        const accepted = [];
        for (const change of later) {
            const revised = byId.get(change.currentId);
            const prior = { basis: { id: previous.id }, promiseVersion: promiseVersion(previous) };
            const receipt = fulfillmentContext(chatKey, revised.pos - 1).readProof(prior);
            if (receipt) return { ...accepted.at(-1), accepted, receipt: menuRecordVersion(receipt) };
            accepted.push({ name: change.receipt.name, avatar: change.receipt.avatar, version: promiseVersion(revised),
                confirmation: change.confirmation, records: change.evidenceIds.map(id => menuRecordVersion(byId.get(id))) });
            previous = revised;
        }
        const receipt = fulfillmentContext(chatKey, through).readProof(dependency);
        return { name, avatar, accepted, receipt: receipt ? menuRecordVersion(receipt) : null };
    }
    function menuFulfillmentKnown(chatKey, item, { through = Infinity, speaker, avatar } = {}) {
        const proof = item[PLAN_FULFILLMENT]?.proof;
        return !proof || fulfillmentContext(chatKey, through).knows(proof, speaker, avatar);
    }
    function causeFor(chatKey, cause, options) {
        if (!cause || !['record', 'menu_result'].includes(cause.type) || !Number.isSafeInteger(cause.id) || cause.id <= 0) return null;
        const rows = menuEvidenceRecords(chatKey, options);
        if (cause.type === 'record') return rows.find(r => r.id === cause.id) ?? null;
        const happened = new Set(rows.filter(r => r.type === '做' && r.matter?.menu === cause.id && !r.matter?.kind).map(r => r.id));
        return rows.find(r => r.type === '了结' && r.outcome && happened.has(r.idea_ref)) ?? null;
    }
    function responsePartsForWrite(item) {
        const parts = item[PARSED_RESPONSE_PARTS];
        return parts && fullResponse(parts) === item.respond ? parts : null;
    }
    function menuOwnerAtWrite(chatKey) {
        const storedMembers = fromJson(requireChat(chatKey).members);
        const members = Array.isArray(storedMembers) ? storedMembers.filter(m => isCard({ avatar: m?.avatar })) : [];
        const choices = fromJson(getMeta(`card_choices:${chatKey}`)) ?? {};
        const byAvatar = new Map(getCast(setupKeyOf(chatKey)).map(person => [person.avatar, person]));
        for (const member of members) {
            const old = byAvatar.get(member.avatar);
            byAvatar.set(member.avatar, { ...old, ...member, role: old?.role ?? member.role });
        }
        const roster = activeRoster([...byAvatar.values()], { choices }).filter(person => isCard({ avatar: person.avatar }));
        return item => {
            const ref = { name: item[PARSED_RESPONSE_INITIATOR] ?? item.who };
            const local = resolveIdentity(roster, ref, { members, identityChoices: choices });
            const owner = local.status === 'unmatched' ? resolveIdentity(roster, ref, { identityChoices: choices }) : local;
            return owner.person?.avatar ?? null;
        };
    }
    function putMenuContract(id, item, responseParts, responseOwner, echoes = null, echoWrite = null) {
        const body = item.contract === 1 || item.access || responseParts || promiseDependency(item) ? { version: 1, conditions: item.conditions ?? [] } : {};
        setMeta(`menu_contract:${id}`, JSON.stringify({ ...body, responseOwner,
            ...(item.contract !== 1 ? { legacy: true } : {}), ...(item.access ? { access: item.access } : {}),
            ...(Object.hasOwn(item, 'travelContact') ? { travelContact: item.travelContact } : {}),
            ...(item[OPTIONAL_WAIT]?.claim ? { optionalWait: item[OPTIONAL_WAIT].claim } : {}),
            ...(responseParts ? { responseParts } : {}), ...(echoes?.length ? { echoes } : {}), ...echoWrite }));
    }
    function readMenuContract(m, { responsePartsOnly = false, responseHistory = false } = {}) {
        const contract = fromJson(getMeta(`menu_contract:${m.id}`));
        if (responseHistory && contract && Object.hasOwn(contract, 'responseOwner')) m.responseOwner = contract.responseOwner;
        const responseParts = contract?.version === 1 && Array.isArray(contract.responseParts);
        if (contract?.version !== 1 || (responsePartsOnly && !responseParts)) return false;
        if (promiseDependency(contract)) m.conditions = contract.conditions;
        if (!contract.legacy) {
            m.contract = 1;
            m.conditions = contract.conditions;
            if (Object.hasOwn(contract, 'travelContact')) m.travelContact = contract.travelContact;
        }
        if (contract.access?.onlyPlayer === true || contract.access?.actionUnverified === true) m.access = contract.access;
        if (responseParts) bindResponsePartsVersion(m, contract.responseParts);
        return responseParts;
    }
    // 私有读取。未存身份的旧主管证据与明确未决的规划分开处理。
    function menuResponseOwner(id) {
        return fromJson(getMeta('menu_contract:' + id))?.responseOwner;
    }
    function menuResponseParts(menu) {
        const contract = fromJson(getMeta(`menu_contract:${menu.id}`));
        const parts = contract?.version === 1 ? contract.responseParts : null;
        return Array.isArray(parts) && matchesResponsePartsVersion(menu, parts) ? parts : null;
    }
    function recordEvidenceLive(chatKey, record, options) {
        const current = menuEvidenceRecords(chatKey, options).find(r => r.id === record?.id);
        return !!current && current.text === record.text && sameText(current.fp, record.fp)
            && (!record.version || menuRecordVersion(current) === record.version);
    }
    // 交回的菜单落账。旧菜单里还没放出来的由新菜单接手（见 menuOf），口袋里那一样留着。
    // crew、romance、gaps（章程 K1）：规划交回的"主角团""感情线""口子"，存进 node（node.主角团、node.感情线、node.口子；没写的不加这一格）
    // keyPeople（用户 10/12，M 数据约定第 2 条）：规划交回的"要紧的人"（主角团以外有自己打算的，带心思），存进 node.要紧的人；没写的不加这一格
    function submitPlanCore(id, args, rerollOf = null, brief = null) {
        const { answerCheck = null, ideaAnswers = [], goal, node: planNode = null, items: offeredItems, bringNext, raw, dropped = [], olds = [], warnings = [], crew = [], keyPeople = [], romance = '', gaps = [], intimateProgress = [] } = args;
        const node = planNode ? identifyNode({ ...planNode, ...(crew?.length ? { 主角团: crew } : {}), ...(keyPeople?.length ? { 要紧的人: keyPeople } : {}), ...(romance ? { 感情线: romance } : {}), ...(gaps?.length ? { 口子: gaps } : {}) }, id) : null;
        const plan = planById(id);
        if (!plan) throw new Error('no_such_plan');
        if (plan.status !== 'requested' || !stillWanted(plan)) throw Object.assign(new Error('plan_withdrawn'), { status: 409 });
        // 规划者交回来、没过核对的那几件（缺六格、写到用不上的人……）：记一句，排查时看得见退了哪件、缺什么
        // written：这一份写了几件；notKept：真没收下的那几件的原因（面板那一行按它分类，T173）；超过 48 条照截，total 记实数
        const written = Number.isSafeInteger(args.written) ? { written: args.written } : {};
        const notKept = dropped.filter(d => d?.item && !d.kept).map(d => d.reason ?? String(d));
        if (dropped?.length) log(plan.chat_key, 'plan_dropped', { plan: id, items: dropped.map(d => d.reason ?? String(d)).slice(0, 48), ...(dropped.length > 48 ? { total: dropped.length } : {}), ...written, notKept: notKept.slice(0, 48) });
        // 只提醒、不退件的（头一格太密……，章程 H5）；格式规整的每一笔也记在这里（T173）
        if (warnings?.length) log(plan.chat_key, 'plan_warnings', { plan: id, warnings: warnings.slice(0, 48), ...(warnings.length > 48 ? { total: warnings.length } : {}), ...written });
        const nameOf = x => String(x ?? '').trim();
        // 题带了人名前缀（"某人「题」"）的，拿「」里那几个字对
        const bare = x => { const s = nameOf(x); return s.match(/「([^」]+)」/)?.[1].trim() || s; };
        const near = (x, y) => x.length >= 2 && y.length >= 2 && (x.includes(y) || y.includes(x));
        // 规划者对旧件的回答（章程 H3）：留／撤／换，按题对上此刻还排着、在口袋里的旧件（同题的几件一起）。
        // 换：接替它的那件（"换成"）这一份里收下了才算——没收下（缺格退了、没写）当没答，照下面 F1 的规矩
        if (rerollOf && lastReadyPlan(plan.chat_key)?.id !== rerollOf) throw Object.assign(new Error('plan_superseded'), { status: 409 });
        const chain = rerollOf ? rerollChain(rerollOf, new Set(readyPlans(plan.chat_key).map(p => p.id))) : new Set();
        // 先按“这串已被替换”还原旧件，才判新回答与重复；不要拿被替换者的留撤结果继续筛。
        const view = rerollOf ? { replacing: rerollOf } : {};
        const before = menuOf(plan.chat_key, view);
        const rerolled = rerollOf ? menuOf(plan.chat_key, { ...view, all: true }).filter(m => chain.has(m.plan_id) && ['waiting','pocket'].includes(m.status)) : [];
        const open = before.filter(m => !chain.has(m.plan_id) && m.plan_id !== id && (m.status === 'waiting' || m.status === 'pocket'));
        const missed = missedScenes(before.filter(m => !chain.has(m.plan_id)), lastReadyPlan(plan.chat_key), plan.anchor_pos);
        const offeredTitle = t => { const hits = offeredItems.filter(n => typeof t === 'string' && t.trim() && n.title === t); return hits.length === 1 ? hits[0] : null; };
        const answer = new Map();   // 旧件 id → { how, by }
        const unmatched = [];
        for (const o of olds ?? []) {
            const candidates = o.how === '留' ? open : [...open, ...missed];
            const hits = candidates.filter(m => Number.isSafeInteger(o.id) ? m.id === o.id : bare(m.title) === bare(o.title));
            if (!hits.length) { unmatched.push(`「${o.title}」（${o.how}）`); continue; }
            const by = o.how === '换' ? offeredTitle(o.to) : null;
            if (o.how === '换' && !by) { unmatched.push(`「${o.title}」换成「${o.to}」，那件没收下`); continue; }
            for (const m of hits) if (!answer.has(m.id)) answer.set(m.id, { how: o.how, by });
        }
        if (unmatched.length) log(plan.chat_key, 'plan_olds_unmatched', { plan: id, olds: unmatched.slice(0, 24) });
        // 重复不收（章程 F1，试玩 10/10：规划重算三回，同一拍子写了三回）：新件和还活着的旧件同线、同用意、题相近——
        // 旧件还在口袋里的，新件不收；旧件还排着的（局势排的后续，换了规划也留着），留一件：新规划的这件替换旧件。
        // 旧件已经拿出来了、沉了的不算活着：新件接着写，照收。没写用意的旧件认不出是不是同一拍子，交给下面那条（同一个人同一条线排了后续）
        const follow = m => m.motif === '后续' || m.motif === '后续·当下';
        const retire = RETIRES_POCKET.has(plan.reason);
        const stays = m => follow(m) || m.kept_pos != null || answer.get(m.id)?.how === '留';   // 换了规划也留着的：局势排的后续、规划者留下的
        const alive = before.filter(m => !fulfillmentWithdraws(m) && !chain.has(m.plan_id) && ((m.status === 'pocket' && (stays(m) || !retire)) || (m.status === 'waiting' && stays(m))));
        const items = [];
        for (const n of offeredItems) {
            // 撤了、换了的旧件不算活着（换的那件就是接替它的，照收）；答了留的，新件和它同一拍子就不收（说了留，又写了一遍）
            const old = alive.find(o => sameBeat(o, n) && !['撤', '换'].includes(answer.get(o.id)?.how));
            if (old) { log(plan.chat_key, 'plan_dropped', { plan: id, items: [`「${n.title}」和${old.status === 'pocket' ? '口袋里' : '留下'}的「${old.title}」是同一拍子（${old.line}／${old.purpose}），不收`] }); continue; }
            // 答了留的旧件，新件和它同题、或题互相包含又是同一个人牵头（章程 H5：说了留，又换条线、换个用意重写一遍）：新件不收
            const keptOld = open.find(o => !fulfillmentWithdraws(o) && answer.get(o.id)?.how === '留'
                && (bare(o.title) === bare(n.title) || (near(bare(o.title), bare(n.title)) && nameOf(o.who) === nameOf(n.who))));
            if (keptOld) { log(plan.chat_key, 'plan_dropped', { plan: id, items: [`「${n.title}」留的旧件已有（「${keptOld.title}」），不收`] }); continue; }
            items.push(n);
        }
        const removedTitles = [...offeredItems.filter(m => !items.includes(m)).map(m => m.title),
            ...dropped.filter(d => !d.kept).map(d => d.item?.title ?? d.item?.['题']).filter(Boolean)];
        // 按新规划生效后的 menuOf 可见性核验：普通旧 waiting 不再可见；有答复的旧件会留着或变为 void。
        // 留／撤／换只在有锚点时落账；其余沿用 readMenuOf 的后续、已留和口袋退场口径。
        const existing = before.filter(m => !chain.has(m.plan_id) && (
            (plan.anchor_pos != null && answer.has(m.id))
            || ((follow(m) || m.kept_pos != null) && (m.status === 'waiting' || m.status === 'pocket'))
            || (m.status !== 'waiting' && !(retire && m.status === 'pocket'))));
        // 换：接替件若只是再次等同一次邀约的答复，这次替换不生效——旧件留下，新件不收；后续件按原前件规则处理。
        const waits = plan.anchor_pos != null && [...answer.values()].some(a => a.how === '换' && a.by[OPTIONAL_WAIT]?.claim)
            ? optionalWaitReader(plan.chat_key, plan.anchor_pos) : null;
        for (const { how, by } of waits ? answer.values() : []) {
            if (how !== '换' || !items.includes(by) || !by[OPTIONAL_WAIT]?.claim || !waits(by, by[OPTIONAL_WAIT].claim)) continue;
            items.splice(items.indexOf(by), 1);
            removedTitles.push(by.title);
            log(plan.chat_key, 'plan_dropped', { plan: id, items: [`「${by.title}」只是再次等同一次邀约的答复，不收`] });
        }
        const checked = acceptMenuChains(plan.chat_key, id, items, existing, removedTitles);
        items.splice(0, items.length, ...checked);
        // 新规划给同一个人、同一条线（或题互相包含的）排了后续：旧的那件还没放出来、还在口袋里的收掉（场记章程第 11 条，试玩 10/10：
        // "推完以后的读数"排上了，"三天后的读数"还挂在门上）。这一步记在要这份规划的那条消息上：那条删了，规划退了，旧件也回来
        // 只看新规划落账以后还留着的旧件（旧规划没放出来的本来就由新规划接手，见 menuOf；这里收的是还挂着的口袋、局势排的后续）
        // 规划者答过的旧件照它的答办，不再按这条猜
        // 候选资料的回答（WZ05）：旧件留撤换、去重、链检查都办完了，才核"落在"指的那件这一份里有没有收下。
        // 按外援包交回的，认那个包里存的那批备料；没按包的认 plan_prep。brief 是交回的那份规划看到的简报
        const packet = q("select payload from handoffs where kind = 'plan' and key = ? and chat_key = ? order by id desc").all(String(id), plan.chat_key)
            .map(row => fromJson(row.payload)).find(p => p?.user === brief);
        const memo = packet?.meta && 'prep' in packet.meta ? packet.meta.prep : getMeta(`plan_prep:${id}`);
        const note = line => log(plan.chat_key, 'plan_warnings', { plan: id, warnings: [`候选资料${line}`] });
        if (node && memo && !answerCheck) note('核对函数没带来，这次不记回答');   // 漏传要看得见
        const ideas = node && answerCheck?.({ answers: ideaAnswers, memo: memo ?? null, brief, note,
            landing: [...items.map(n => n.title), ...open.filter(m => answer.get(m.id)?.how === '留').map(m => m.title)],
            lines: [...new Set([...(Array.isArray(node.线) ? node.线.map(l => l.名) : []), ...items.map(n => n.line)].filter(Boolean))],
        });
        // 读的时候按同一算法重算：截止楼以前的正文改过、删过、藏过，这一份的候选就不再带进下一次备料
        if (ideas) Object.assign(node, { 候选: ideas, 候选来源: sourceVersion(api, plan.chat_key, plan.anchor_pos, { rowsOnly: true }) });
        (rerollOf ? (fn => fn()) : tx)(() => {
            const ownerOf = menuOwnerAtWrite(plan.chat_key);
            const ins = q(`insert into menu(plan_id, chat_key, who, title, surface, respond, sink, fit, weight, know, line, after_title, motif, promise_ref, offscreen, ready_day, updated_at, entry, place, goer, errand, origin, signpost, cause_ref, entry_basis, ${CELL_COLS}) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${CELL_MARKS})`);
            for (const m of items) {
                const parts = responsePartsForWrite(m);
                const itemId = ins.run(id, plan.chat_key, m.who, m.title, m.surface, parts ? publicResponse(parts) : m.respond, m.sink || null, m.fit || null, m.weight || null, m.know || null, m.line || null, m.after || null, m.motif || null, m.promiseRef ?? null, m.offscreen ? 1 : 0, plan.story_day + m.afterDays, now(), m.entry ?? null, m.place || null, m.goer || null, m.errand || null, m.origin || null, m.signpost || null, causeFor(plan.chat_key, m.cause) ? JSON.stringify(m.cause) : null, m.entryBasis ? JSON.stringify(m.entryBasis) : null, ...cellValues(m)).lastInsertRowid;
                if (m.showCondition) setMeta(`menu_condition:${itemId}`, String(m.showCondition).slice(0, 120));
                putMenuContract(itemId, m, parts, ownerOf(m));
            }
            q("update plans set status = 'ready', goal = ?, node = ?, bring_next = ?, raw = ?, ready_at = ? where id = ?").run(goal ?? null, node ? JSON.stringify(node) : null, JSON.stringify(bringNext ?? []), raw ?? null, now(), id);
            q('update notes set used_in_plan = ? where chat_key = ? and kind = ? and used_in_plan is null').run(id, plan.chat_key, '聊');
            if (items.length) putIntimateProgress(plan.chat_key, intimateProgress, { planId: id, storyDay: plan.story_day });
        });
        // 照规划者的答办：撤 → 撤下；换 → 旧件撤下（接替它的那件上面照收了）；留 → 不动——旧规划里还排着的本来由新规划接手（menuOf），
        // 答了留的记一步"留下"，换了规划也接着排。都记在要这份规划的那条消息上：那条删了，规划退了，这几步也跟着不算
        const at = { pos: plan.anchor_pos, fp: plan.anchor_fp };
        for (const [oldId, { how, by }] of plan.anchor_pos == null ? [] : answer) {
            const old = open.find(m => m.id === oldId) ?? missed.find(m => m.id === oldId);
            if (how === '留') { updateMenu(plan.chat_key, oldId, { status: KEPT, by: '规划', byPlan: id, why: '规划者留下的', at }); continue; }
            if (how === '换' && !items.includes(by)) { updateMenu(plan.chat_key, oldId, { status: KEPT, by: '规划', byPlan: id, why: `规划者要换成「${by.title}」，那件没收下，旧的留着`, at }); continue; }
            const why = how === '撤' ? '规划者撤的' : `规划者换成了「${by.title}」`;
            updateMenu(plan.chat_key, oldId, { status: 'void', by: '规划', byPlan: id, why, at });
            log(plan.chat_key, 'menu_void', { id: oldId, title: old?.title ?? '', plan: id, why });
        }
        if (rerollOf) {
            for (const old of rerolled) updateMenu(plan.chat_key, old.id, { status: 'void', by: '规划', byPlan: id, why: '被重新规划替换', at: { pos: plan.anchor_pos, fp: plan.anchor_fp } });
            setMeta(`plan_revision:${plan.chat_key}`, String(Number(getMeta(`plan_revision:${plan.chat_key}`) ?? 0) + 1));
        }
        // 新规划接手（T173 留痕）：旧规划里还排着（转向、弄断、局面变了的连口袋里的）、规划者没答留／撤／换、又不是局势后续或留下的，
        // 新规划生效后 menuOf 就不再给它——逐件记一步，带原因。只记、不改去留；记在要这份规划的那条消息上，删了跟着不算
        for (const m of open) {
            if ((plan.anchor_pos != null && answer.has(m.id)) || follow(m) || m.kept_pos != null) continue;
            if (m.status === 'waiting' || (retire && m.status === 'pocket'))
                updateMenu(plan.chat_key, m.id, { status: HANDOVER, by: '规划', byPlan: id, why: HANDOVER_WHY, ...(plan.anchor_pos != null ? { at } : {}) });
        }
        if (rerollOf || activePlanAttempt(plan.chat_key, id)) setMeta(`notice:${plan.chat_key}`, JSON.stringify({ id: `plan-ready-${id}`, text: '新规划已生效' }));
        return menuOf(plan.chat_key);
    }
    // 给眼下这份规划补几件（角色起的新念头，D-107）：挂在 at 那条消息上；从 storyDay 起算第几天后。
    function appendMenu(planId, items, { chatKey, storyDay, at, intimateProgress = [], source = null, removedTitles = [], echoSources = null, echoThrough = at?.pos ?? Infinity }) {
        if (typeof chatKey !== 'string' || !chatKey) throw new Error('chat_key_required');
        const plan = planById(planId);
        if (!plan || plan.status !== 'ready') throw Object.assign(new Error('plan_not_ready'), { status: 409 });
        if (lastReadyPlan(chatKey)?.id !== planId) throw Object.assign(new Error('plan_not_current'), { status: 409 });
        const h = historyOf(chatKey);
        if (!at || !Number.isInteger(at.pos) || at.pos > h.last || at.pos < -1 || (at.pos === -1 && (h.last !== -1 || at.fp != null)) || !h.sees(chatKey, at.pos, at.fp, h.sidFor(at.pos, at.fp), 'version')) throw new Error('invalid_menu_anchor');
        items = acceptMenuChains(chatKey, planId, items, menuOf(chatKey), removedTitles);
        const refs = items.flatMap(item => echoSources?.get(item) ?? []);
        tx(() => {
            const echoLive = menuEchoReader(chatKey, refs, echoThrough);
            if (refs.some(ref => !echoLive(ref))) throw new Error('plan_late：短拍回响依据已变');
            const refusalEcho = ref => echoLive(ref)?.refusal_aftermath?.length > 0;
            const echoWrite = refs.some(refusalEcho) ? { echoEventFloor: planEchoEventFloor() } : null;
            if (echoWrite && !h.sidFor(at.pos, at.fp)) {
                const anchor = q('select sent_at, sw from chat_seq where chat_key = ? and pos = ?').get(chatKey, at.pos);
                echoWrite.echoAnchor = { sentAt: anchor?.sent_at ?? null, sw: anchor?.sw ?? null };
            }
            const ownerOf = menuOwnerAtWrite(chatKey);
            const ins = q(`insert into menu(plan_id, chat_key, who, title, surface, respond, sink, fit, weight, know, line, after_title, motif, promise_ref, offscreen, ready_day, anchor_pos, anchor_fp, anchor_sid, updated_at, entry, place, goer, errand, origin, signpost, cause_ref, entry_basis, ${CELL_COLS}) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${CELL_MARKS})`);
            for (const m of items) {
                const parts = responsePartsForWrite(m);
                const id = ins.run(planId, chatKey, m.who, m.title, m.surface, parts ? publicResponse(parts) : m.respond, m.sink || null, m.fit || null, m.weight || null, m.know || null, m.line || null, m.after || null, m.motif || null, m.promiseRef ?? null, m.offscreen ? 1 : 0, storyDay + m.afterDays, at.pos, at.fp, h.sidFor(at.pos, at.fp), now(), m.entry ?? null, m.place || null, m.goer || null, m.errand || null, m.origin || null, m.signpost || null, causeFor(chatKey, m.cause) ? JSON.stringify(m.cause) : null, m.entryBasis ? JSON.stringify(m.entryBasis) : null, ...cellValues(m)).lastInsertRowid;
                if (source) setMeta(`event_source:${id}`, JSON.stringify(source));
                if (m.showCondition) setMeta(`menu_condition:${id}`, String(m.showCondition).slice(0, 120));
                const echoes = echoSources?.get(m);
                putMenuContract(id, m, parts, ownerOf(m), echoes, echoes?.some(refusalEcho) ? echoWrite : null);
            }
            if (items.length) putIntimateProgress(chatKey, intimateProgress, { planId, storyDay, at });
        });
        return menuOf(chatKey);
    }
    // 所有筛选和截断之后才查链；只拒本次新件，不改运行中旧件的状态或 after。
    function acceptMenuChains(chatKey, planId, items, existing, removedTitles = []) {
        const fresh = items.map(item => ({ item, title: item.title, after_title: item.after, plan_id: planId }));
        const nodes = [...existing, ...fresh];
        const removed = new Set(removedTitles), memoized = new Map(), newNodes = new Set(fresh);
        const invalid = (node, path = []) => {
            const loop = path.indexOf(node);
            if (loop >= 0) return path.slice(loop).some(n => newNodes.has(n)) ? '前件成环' : null;
            if (memoized.has(node)) return memoized.get(node);
            if (!node.after_title) return null;
            const same = nodes.filter(n => n.plan_id === node.plan_id && n.title === node.after_title);
            const lost = newNodes.has(node) && removed.has(node.after_title) && !fresh.some(n => n.title === node.after_title);
            const prior = lost ? [] : same.length ? same : nodes.filter(n => n.plan_id < node.plan_id && n.title === node.after_title);
            let reason;
            if (prior.length !== 1) reason = prior.length ? '前件不唯一' : '前件不存在或已退件';
            else if (prior[0] === node) reason = '自己指向自己';
            else reason = invalid(prior[0], [...path, node]);
            // 旧链本来悬空、退过件等不能推翻旧件的实际结果；本次新增造成的环仍拒收。
            if (!newNodes.has(node) && reason !== '前件成环') reason = null;
            memoized.set(node, reason);
            return reason;
        };
        const kept = [];
        for (const node of fresh) {
            const reason = invalid(node);
            if (reason) log(chatKey, 'plan_chain_dropped', { plan: planId, title: node.title, after: node.after_title, reason });
            else kept.push(node.item);
        }
        return kept;
    }
    // 这个窗口此刻的菜单：它认得的规划里的菜单项，状态按它认得的那几步重放。
    // 交给某人那一格里的一步（pending）挂在它真正落到纸面上的那条（方案 删消息等于没发生过，10/9）：被回的那条后面紧跟着的就是他这条回复，
    // 这一步才算数；回复删了、换成了别人在这条后面开口，这一步就撤，那件回到之前那一步。还没回（被回的那条就是最后一条）照算——他正在写；
    // speaker 给了（组那一格时）：在同一条上换了个人开口，别人那一步不算。settledOnly：还没回的不算（对账用）。logUpTo：只认到这一步为止（对账用）
    // 这个窗口认得的、没被重新规划替换掉的规划（早的在前）
    // 前几份规划的候选与回答（WZ06）：不算被替换掉的、replacing 这一串、来源那一段已经变过的
    function pastIdeas(chatKey, { through = Infinity, replacing = null, max = 2 } = {}) {
        const gone = replacing ? rerollChain(replacing, new Set(readyPlans(chatKey).map(p => p.id))) : new Set();
        return unreplacedPlans(chatKey, { through }).filter(p => !gone.has(p.id)).slice(-max).map(p => {
            const node = fromJson(p.node);
            return node?.候选来源 === sourceVersion(api, chatKey, p.anchor_pos, { rowsOnly: true }) ? node.候选 ?? [] : [];
        });
    }
    function unreplacedPlans(chatKey, options) {
        const plans = readyPlans(chatKey, options), live = new Set(plans.map(p => p.id)), replaced = new Set();
        for (const p of plans) for (const old of rerollChain(Number(getMeta(`replan_of:${p.id}`)), live)) replaced.add(old);
        return plans.filter(p => !replaced.has(p.id));
    }
    function rerollChain(id, live) {
        const chain = new Set();
        while (live.has(id) && !chain.has(id)) { chain.add(id); id = Number(getMeta(`replan_of:${id}`)); }
        return chain;
    }
    // 来源步骤与菜单折叠共用同一份日志存续判断，不递归读取 menuOf/visible。"新规划接手"那一步只留痕，不参与回放（T173）。
    function sourceMenuSteps(chatKey, items, plans, { speaker = null, settledOnly = false, logUpTo = null, rawBasis = false, through = Infinity, responseHistory = false } = {}, h = historyOf(chatKey), live = new Set(plans.map(p => p.id)), replaced = new Set()) {
        const info = q(`select s.pos, m.is_user, m.speaker, m.name from chat_seq s join chats c on c.key = s.chat_key
                         join messages m on m.story_id = c.story_id and m.fp = s.fp where s.chat_key = ? order by s.pos`).all(chatKey);
        const his = hisReply;
        const atFloor = s => h.where({ origin: s.chat_key, pos: s.pos, fp: s.fp, sid: s.sid, anchor: 'floor' });
        const replied = s => {
            if (!s.pending) return true;
            const pos = responseHistory ? atFloor(s) : s.pos;
            const next = pos == null ? null : info[pos + 1];
            if (responseHistory && next?.pos > through) return false;
            if (!next) return !settledOnly && (!speaker || speaker === s.by_name);
            return his(next, s.by_name);
        };
        const ids = plans.map(p => p.id), marks = ids.map(() => '?').join(', ');
        const messages = currentMessages(chatKey);
        const rows = q(`select l.* from menu_log l join menu m on m.id = l.item_id where m.plan_id in (${marks}) and l.status not in (${TRACE_ONLY}) order by l.id`).all(...ids);
        // 先按共同历史里的实际楼位截日志，后续逐条回放仍走原有来源守卫。
        const logs = through === Infinity ? rows : rows.filter(s => {
            const pos = h.where({ origin: s.chat_key, pos: s.pos, fp: s.fp, sid: s.sid, anchor: 'floor' });
            return pos != null && pos <= through;
        });
        const proofs = new Map(logs.map(s => [s.id, fromJson(getMeta(`menu_proof:${s.id}`))]));
        const baseLive = s => (s.by_plan == null || (live.has(s.by_plan) && !replaced.has(s.by_plan))) && (logUpTo == null || s.id <= logUpTo) && h.sees(s.chat_key, s.pos, s.fp, s.sid, 'floor') && (rawBasis || (proofs.get(s.id)?.timeBasis ? timeProofLive(chatKey, proofs.get(s.id).timeBasis) : basisLive(chatKey, s.pos, s.story_day, s.basis_part))) && replied(s);
        const shownLive = (s, p) => shownMenuProofLive(items.find(m => m.id === s.item_id), s, p, messages);
        const noticeResults = new Set();
        const steps = logs.filter(s => {
            if (!baseLive(s)) return false;
            const proof = proofs.get(s.id);
            if (proof?.noticeBasis) {
                if (!noticeBasisLive(chatKey, s.item_id, proof.noticeBasis, h, through)) return false;
                noticeResults.add(s.item_id);
            }
            if (proof?.noticeGap && noticeResults.has(s.item_id)) return false;
            if (!proof || (!Object.hasOwn(proof, 'condition') && !proof.conditionStep)) return true;
            if (Object.hasOwn(proof, 'condition')) return shownLive(s, proof);
            const parent = logs.find(p => p.id === proof.conditionStep && p.item_id === s.item_id && p.id < s.id);
            return !!parent && baseLive(parent) && shownLive(parent, proofs.get(parent.id));
        });
        return { steps, logs, proofs };
    }
    let readPlanEchoes = null;
    const setPlanEchoReader = reader => { readPlanEchoes = reader; memoStore.clear(); };
    const menuEchoContract = id => fromJson(getMeta(`menu_contract:${id}`));
    const echoKey = ({ origin, id, version }) => JSON.stringify([origin, id, version]);
    const planEchoEventFloor = () => q('select coalesce(max(id), 0) id from events').get().id;
    const planEchoBounds = (chatKey, history) => memo('plan_echo_bounds', chatKey, () => situationReceiptBounds(db, history.limits));

    function commitPlanEchoConsumptions(chatKey, rows, writeEvaluation) {
        return tx(() => {
            const key = `situation_echo_consumptions:${chatKey}`;
            const previous = JSON.parse(getRawMeta(key) ?? '[]');
            const keyOf = ({ echo, at }) => JSON.stringify([echoKey(echo), at.sid ?? [at.pos, at.fp, at.sentAt, at.sw]]);
            const seen = new Set(previous.map(keyOf));
            const fresh = rows.filter(row => !seen.has(keyOf(row)));
            if (fresh.length) {
                const eventFloor = planEchoEventFloor();
                setMeta(key, JSON.stringify([...previous, ...fresh.map(row => ({ ...row, eventFloor }))]));
            }
            return writeEvaluation();
        });
    }

    function planEchoConsumptions(chatKey, { through = Infinity, messages = currentMessages(chatKey) } = {}) {
        const history = historyOf(chatKey), bounds = planEchoBounds(chatKey, history);
        const byPos = new Map(messages.map(message => [message.pos, message]));
        let exactHistory;
        return history.keys.flatMap(consumer => {
            const rows = fromJson(getRawMeta(`situation_echo_consumptions:${consumer}`));
            if (!Array.isArray(rows)) return [];
            return rows.flatMap(({ echo, at, eventFloor }) => {
                if (!echo || !at || !Number.isSafeInteger(eventFloor) || eventFloor < 0 || eventFloor >= (bounds.get(consumer) ?? Infinity)) return [];
                let pos;
                if (at.sid) pos = history.where({ origin: consumer, ...at, anchor: 'floor' });
                else if (consumer === chatKey) pos = messageIn(messages, at)?.pos;
                else if (at.sentAt) {
                    exactHistory ??= situationReceiptIndex({ messages, limits: history.limits, bounds });
                    pos = situationReceiptMessage(exactHistory, { ...at, chatKey: consumer, eventFloor }, through)?.pos;
                }
                const message = byPos.get(pos);
                return message && !message.hidden && pos <= through ? [{ echo, pos }] : [];
            });
        });
    }

    function menuEchoReader(chatKey, refs, through) {
        const live = new Map();
        for (const [origin, group] of Map.groupBy(refs, ref => ref.origin)) {
            for (const echo of readPlanEchoes?.(chatKey, { origin, through, ids: new Set(group.map(ref => ref.id)), includeUsed: true }) ?? [])
                live.set(echoKey(echo), echo);
        }
        return ref => live.get(echoKey(ref));
    }
    function candidateEchoSources(id) {
        const source = fromJson(getMeta(`event_source:${id}`));
        const ids = [id, ...(source?.menuStatus ? [source.menu] : [])];
        return ids.flatMap(id => {
            const refs = menuEchoContract(id)?.echoes;
            return refs?.length ? [{ id, refs }] : [];
        });
    }
    function menuFloor(item, history) {
        return item.anchor_pos == null ? -1 : history.where({ origin: item.chat_key, pos: item.anchor_pos,
            fp: item.anchor_fp, sid: item.anchor_sid, anchor: 'floor' });
    }
    function menuEchoSourcesLive(chatKey, sources, { through, history = historyOf(chatKey), live = null }) {
        const floorsLive = sources.every(({ id }) => {
            const item = q('select id, plan_id, chat_key, anchor_pos, anchor_fp, anchor_sid from menu where id = ?').get(id);
            const plan = item && planById(item.plan_id);
            if (plan?.status !== 'ready' || !planSeen(history, plan) || !planWithin(plan, history, through)) return false;
            const pos = menuFloor(item, history);
            if (pos == null || pos > through) return false;
            const { echoEventFloor, echoAnchor } = menuEchoContract(id) ?? {};
            if (echoEventFloor === undefined) return true;
            const bounds = planEchoBounds(chatKey, history);
            if (!Number.isSafeInteger(echoEventFloor) || echoEventFloor < 0
                || echoEventFloor >= (bounds.get(item.chat_key) ?? Infinity)) return false;
            if (item.chat_key === chatKey || item.anchor_sid) return true;
            if (!echoAnchor?.sentAt) return false;
            const index = memo('plan_echo_receipt_index', chatKey, () => situationReceiptIndex({
                messages: memo('messages', chatKey, () => readMessages(chatKey)).rows, limits: history.limits, bounds,
            }));
            return !!situationReceiptMessage(index, { ...echoAnchor, chatKey: item.chat_key, eventFloor: echoEventFloor,
                pos: item.anchor_pos, fp: item.anchor_fp }, through);
        });
        if (!floorsLive) return false;
        live ??= menuEchoReader(chatKey, sources.flatMap(source => source.refs), through);
        return sources.every(({ refs }) => refs.every(live));
    }
    function filterMenuEchoes(chatKey, items, through, history = historyOf(chatKey)) {
        const bound = new Map();
        for (const item of items) {
            const sources = candidateEchoSources(item.id);
            if (sources.length) bound.set(item.id, sources);
        }
        if (!bound.size) return items;
        const live = menuEchoReader(chatKey, [...bound.values()].flatMap(sources => sources.flatMap(source => source.refs)), through);
        return items.filter(item => {
            const sources = bound.get(item.id);
            if (!sources) return true;
            const pos = menuFloor(item, history);
            return pos != null && pos <= through && menuEchoSourcesLive(chatKey, sources, { through, history, live });
        });
    }
    const planEchoMenuVersion = menu => menu.filter(item => candidateEchoSources(item.id).length).map(item => item.id).join(',');

    function menuOf(chatKey, { speaker = null, settledOnly = false, logUpTo = null, all = false, replacing = null, readOnly = false, through = Infinity } = {}) {
        externalVersion();
        const opts = { speaker, settledOnly, logUpTo, all, replacing, readOnly, through };
        const key = `${chatKey}|${speaker ?? ''}|${settledOnly ? 1 : 0}|${logUpTo ?? ''}|${all ? 1 : 0}|${replacing ?? ''}|${readOnly ? 1 : 0}|${through}`;
        return memo('menu', key, () => readMenuOf(chatKey, opts), list => list.map(m => ({
            ...m, ...(!all && (candidateBlocked(m) || m[PLAN_FULFILLMENT]?.errandWithheld) ? { errand: null } : {}),
        })));
    }
    function menuAppearances(chatKey, { logUpTo = null, through = Infinity } = {}) {
        return readMenuOf(chatKey, { logUpTo, through, settledOnly: true, appearances: true });
    }
    function responseMenuHistory(chatKey, { through = Infinity, menuIds = null, includeStaged = false, excludeRefusalProjection = false } = {}) {
        return readMenuOf(chatKey, { all: true, readOnly: true, settledOnly: true, responseHistory: true, through, menuIds, includeStaged, excludeRefusalProjection });
    }

    function responseStagedSteps(history, through) {
        const branchTime = q("select at from events where kind = 'branch' and chat_key = ? order by id limit 1");
        const read = q("select item_id, pos, fp, sid, why, created_at from menu_log where status = 'response_given' and chat_key = ? order by id");
        let until = null;
        const stage = [];
        for (const origin of history.keys) {
            for (const step of read.all(origin)) {
                if (until != null && step.created_at >= until || !step.sid || !step.fp) continue;
                const pos = history.where({ origin, pos: step.pos, fp: step.fp, sid: step.sid, anchor: 'text' });
                if (pos != null && pos <= through) stage.push({ ...step, pos });
            }
            const cut = branchTime.get(origin)?.at;
            if (!cut) break;
            if (until == null || cut < until) until = cut;
        }
        return Map.groupBy(stage, step => step.item_id);
    }
    // 可选邀约证据随原件版本回读，检查结果写回现有菜单核验记录。
    // 回读菜单有两条路径：excludeOptionalWait 读法，以及在判让位之前就返回的 responseHistory 读法（optionalWaitSources、应答事实用它）。两条都不进入 optionalWaitReader，所以不会递归，也不写菜单缓存。
    function optionalWaitContext(chatKey, through) {
        externalVersion();
        return memo('optional_wait', `${chatKey}|${through}`, () => readOptionalWait(chatKey, through));
    }
    function readOptionalWait(chatKey, through) {
        const listed = readMenuOf(chatKey, { all: true, readOnly: true, through, excludeOptionalWait: true });
        // store 也供不启用记账的宿主使用：缺表时没有来源，保留原安排。
        if (q("select count(*) n from sqlite_master where type = 'table' and name in ('records', 'record_links', 'extract_done')").get().n < 3) return { menu: listed, sources: [] };
        // 没有露过面的件、也没有定日场次时不可能有送达，不必建时间线。
        if (!listed.some(m => ['shown', 'used'].includes(m.status) || (m.entry === '到现场' && m.lead))) return { menu: listed, sources: [] };
        const messages = currentMessages(chatKey).filter(m => m.pos <= through);
        const evidence = menuEvidenceRecords(chatKey, { through });
        const clock = fulfillmentClock(chatKey, through, evidence, messages);
        const parts = new Map(clock.firmRows.map(row => [row.pos, row.part]));
        const dayOf = clock.firmDayOf;
        const moves = fromJson(getMeta('event_moves:' + chatKey)) ?? [];
        const menu = listed.map(m => {
            const plan = planById(m.plan_id), at = m.anchor_pos ?? plan?.anchor_pos;
            const said = at == null ? null : dayOf(at + 0.5);
            const move = Array.isArray(moves) ? moves.findLast(row => row.id === m.id && messageIn(messages, row.at)
                && basisLive(chatKey, row.at.pos, row.basisDay)) : null;
            const shift = m.anchor_pos == null && said != null ? said - plan.story_day : 0;
            return { ...m, said_day: said, ready_day: move?.to ?? m.ready_day + shift, ...(move ? { moved: move } : {}) };
        });
        const sources = optionalWaitSources(api, chatKey, { through, menu, evidence, clock: { ...clock, partAt: pos => parts.get(pos) },
            context: requestSourceContext(api, chatKey, through, { historical: true }) });
        return { menu, sources };
    }

    function optionalWaitMaterial(chatKey, through = Infinity) {
        const { menu, sources } = optionalWaitContext(chatKey, through);
        return boundedOptionalWaitMaterial(sources, menu.flatMap(m => {
            const claim = menuEchoContract(m.id)?.optionalWait;
            return claim && ['waiting', 'pocket'].includes(m.status) ? [claim] : [];
        }));
    }

    function optionalWaitReader(chatKey, through) {
        const { sources } = optionalWaitContext(chatKey, through);
        const byId = new Map(sources.map(row => [row.编号, row]));
        let responses;
        return (own, claim) => {
            const id = own.id;
            const receipt = byId.get(claim.receipt);
            if (!receipt || receipt.前事 !== claim.prior || !claim.basis.every(ref => byId.get(ref.id)?.原文 === ref.quote)
                || !optionalWaitFits(sources, claim, own)) return null;
            responses ??= new Map();
            const relevant = [...new Set([claim.prior, receipt.引子, id].filter(Number.isSafeInteger))];
            for (const key of relevant) if (!responses.has(key)) {
                const visible = () => menuEvidenceRecords(chatKey, { through });
                responses.set(key, readResponseFacts(api, { visible }, chatKey, { through, menuIds: [key] }).get(key));
            }
            if (relevant.some(key => responses.get(key)?.refused)) return '同一邀约已有有效拒绝';
            // 玩家已经接受：「仅待回应」不再成立，保留原资格。
            if (relevant.some(key => responses.get(key)?.accepted)) return null;
            // 恢复只看变化事实本身：该记录在本窗本截止内仍有效、编号和原文一致。
            const updated = id != null && historyOf(chatKey).keys.some(origin => {
                const checks = fromJson(getRawMeta('menu_checks:' + origin + ':' + id));
                return Array.isArray(checks) && checks.some(check => {
                    const change = check?.optionalWaitChange;
                    return change?.receipt === claim.receipt && byId.get(change.fact?.编号)?.原文 === change.fact?.原文;
                });
            });
            return updated ? null : '同一次可选邀约只待玩家回应';
        };
    }

    function commitOptionalWaitChange(chatKey, through, change) {
        const { item, claim, fact, dimension } = change;
        if (JSON.stringify(menuEchoContract(item)?.optionalWait) !== JSON.stringify(claim)) return false;
        const material = optionalWaitContext(chatKey, through);
        if (!material.sources.some(row => row.编号 === fact.编号 && row.原文 === fact.原文)
            || !material.sources.some(row => row.编号 === claim.receipt)
            || !material.menu.some(m => m.id === item && ['waiting', 'pocket'].includes(m.status))) return false;
        const key = 'menu_checks:' + chatKey + ':' + item, raw = getRawMeta(key);
        const previous = raw == null ? [] : fromJson(raw);
        if (!Array.isArray(previous)) return false;
        const row = { state: '邀约复核', evidence: [], records: [], facts: [], through,
            optionalWaitChange: { receipt: claim.receipt, fact, dimension } };
        if (!previous.some(old => JSON.stringify(old) === JSON.stringify(row)))
            setMeta(key, JSON.stringify([...previous, row]));
        return true;
    }

    function readMenuOf(chatKey, { speaker = null, settledOnly = false, logUpTo = null, all = false, replacing = null, appearances = false, readOnly = false, through = Infinity, responseHistory = false, menuIds = null, includeStaged = false, excludeRefusalProjection = false, excludeOptionalWait = false } = {}) {
        const h = historyOf(chatKey);
        const plans = plansOf(chatKey, h).filter(p => p.status === 'ready' && planWithin(p, h, through));
        if (!plans.length) return appearances ? { used: [], shown: [] } : [];
        const live = new Set(plans.map(p => p.id)), replaced = new Set();
        for (const p of plans) for (const old of rerollChain(Number(getMeta(`replan_of:${p.id}`)), live)) replaced.add(old);
        // replacing 只供已校验替换目标的落账预读；真实读法仅认锚点/basis 仍有效的 ready 规划。
        if (replacing != null) for (const old of rerollChain(replacing, live)) replaced.add(old);
        const ids = plans.map(p => p.id), marks = ids.map(() => '?').join(', ');
        const requested = menuIds == null ? null : new Set(menuIds);
        const checkSource = sourceReader(chatKey, { through, excludeRefusalProjection, checkPlanEchoes: excludeRefusalProjection });
        const catalog = q(`select * from menu where plan_id in (${marks}) order by id`).all(...ids);
        const candidates = catalog.filter(m => (!requested || requested.has(m.id)) && menuItemLive(chatKey, m, h, checkSource));
        const items = excludeRefusalProjection ? candidates : filterMenuEchoes(chatKey, candidates, through, h);
        const liveIds = new Set(items.map(item => item.id));
        const hiddenEchoMenus = new Set(candidates.filter(item => !liveIds.has(item.id)).map(item => item.id));
        if (!excludeRefusalProjection) for (const item of catalog) {
            if (liveIds.has(item.id) || !candidateEchoSources(item.id).length) continue;
            const pos = menuFloor(item, h) ?? item.anchor_pos;
            const limit = h.limits.get(item.chat_key);
            if (limit != null && pos <= through && pos < limit) hiddenEchoMenus.add(item.id);
        }
        const byTitle = hiddenEchoMenus.size ? Map.groupBy(catalog.filter(item => {
            if (!hiddenEchoMenus.has(item.id)) return false;
            // 分叉后才写入的父窗追加从未进入本窗，不能占住这里的同题前件。
            const floor = menuEchoContract(item.id)?.echoEventFloor;
            return floor === undefined || floor < (planEchoBounds(chatKey, h).get(item.chat_key) ?? Infinity);
        }), item => item.title) : null;
        for (const item of items) {
            if (byTitle?.get(item.after_title)?.some(prior => prior.plan_id === item.plan_id && prior.id < item.id))
                item[ECHO_PREDECESSOR_MISSING] = true;
        }
        const historyMessages = responseHistory ? currentMessages(chatKey) : null;
        for (const m of items) {
            const plan = plans.find(p => p.id === m.plan_id);
            readMenuCondition(chatKey, m, plan);
            if (responseHistory) {
                const anchor = m.anchor_pos == null ? plan : m;
                const pos = h.where({ origin: anchor.chat_key, pos: anchor.anchor_pos, fp: anchor.anchor_fp,
                    sid: anchor.anchor_sid, anchor: 'floor' });
                const here = historyMessages[pos];
                if (here) {
                    m.anchorAt = { pos, fp: here.fp };
                    // 历史稿沿用当时落账的版本位置；正文和截止仍查原编号现在所在的楼。
                    if (m.showCondition) bindHistoricalMenuSource(m, anchor.anchor_pos, m.anchorAt);
                }
            }
            readCells(m);
            readMenuContract(m, { responseHistory });
            const cause = fromJson(m.cause_ref);
            m.cause = causeFor(chatKey, cause, { through, excludeRefusalProjection }) ? cause : null;
            m.entryBasis = fromJson(m.entry_basis);
        }
        const { steps, logs, proofs } = sourceMenuSteps(chatKey, items, plans, { speaker, settledOnly, logUpTo, through, responseHistory }, h, live, replaced);
        if (responseHistory) {
            const messages = historyMessages.filter(m => m.pos <= through);
            const resolve = step => h.where({ origin: step.chat_key, pos: step.pos, fp: step.fp, sid: step.sid, anchor: 'floor' });
            const byItem = Map.groupBy(steps, step => step.item_id);
            const stage = includeStaged ? responseStagedSteps(h, through) : null;
            const liveMenus = items.filter(m => {
                const source = menuSource(m);
                return source && source.pos <= through;
            });
            for (const m of liveMenus) {
                m.version = menuEvidenceVersion(m);
                if (stage) m.responseStageSteps = stage.get(m.id) ?? [];
                const itemSteps = (byItem.get(m.id) ?? []).filter(s => !s.pending || resolve(s) < through);
                const isSettled = s => ['shown', 'used', 'sunk', 'void', 'expired'].includes(s.status);
                // 重排会结束旧件的调度。实际作废仍按共同历史中的有效步骤。
                const rerolled = s => s.by_plan != null && rerollChain(Number(getMeta(`replan_of:${s.by_plan}`)), live).has(m.plan_id);
                const last = itemSteps.findLast(s => s.status !== 'offered' && s.status !== KEPT && !rerolled(s));
                m.requestWithdrawn = last?.status === 'void';
                const cycle = itemSteps.slice(itemSteps.findLastIndex(s => s.status === 'waiting') + 1);
                const first = cycle.find(isSettled);
                m.legacyPresentedAt = first && cycle.some(s => ['shown', 'used'].includes(s.status)) ? resolve(first) : null;
                m.shownProofs = itemSteps.flatMap(s => {
                    const proof = proofs.get(s.id);
                    return shownMenuProofLive(m, s, proof, messages) ? [proof] : [];
                });
            }
            return liveMenus;
        }
        const replyMessages = items.some(m => m.access?.onlyPlayer) ? currentMessages(chatKey) : [];
        if (appearances) {
            const uses = new Map(), shown = new Map();
            for (const s of steps) {
                if (hiddenEchoMenus.has(s.item_id)) continue;
                if (s.status === 'waiting') { uses.delete(s.item_id); shown.delete(s.item_id); }
                const target = s.status === 'used' ? uses : s.status === 'shown' ? shown : null;
                if (!target || target.has(s.item_id)) continue;
                const pos = h.where({ origin: s.chat_key, pos: s.pos, fp: s.fp, sid: s.sid, anchor: 'floor' });
                if (pos != null) target.set(s.item_id, { id: s.item_id, pos: pos + Number(!!s.pending) });
            }
            return { used: [...uses.values()], shown: [...shown.values()] };
        }
        const active = plans.filter(p => !replaced.has(p.id)).at(-1);
        const current = active?.id;
        // 转向、弄断、局面变了以后的新规划：旧节点里还在口袋里的也撤下（新规划里要用的已经重写进去了）
        const retire = RETIRES_POCKET.has(active?.reason);
        // 局势后续和明确留下的旧件，换了规划仍按原状态保留。
        const follow = m => m.motif === '后续' || m.motif === '后续·当下';
        const included = m => m.plan_id === current || ((follow(m) || m.kept_pos != null) && (m.status === 'waiting' || m.status === 'pocket')) || (m.status !== 'waiting' && !(retire && m.status === 'pocket'));
        // 仅推导当前材料版本，仍与会保存该版本的普通读口按同一口径核验。
        const bounded = through < Infinity;
        const verify = createMenuVerifier({
            getMeta, setMeta: readOnly ? () => {} : setMeta, requireChat, setupOf,
            currentMessages: bounded ? key => currentMessages(key).filter(m => m.pos <= through) : currentMessages,
            menuEvidenceRecords: bounded ? key => menuEvidenceRecords(key, { through }) : menuEvidenceRecords,
            recordEvidenceLive: bounded ? (key, r) => recordEvidenceLive(key, r, { through }) : recordEvidenceLive,
            readyPlans: bounded ? key => readyPlans(key, { through }) : readyPlans,
            lastReadyPlan: bounded ? key => lastReadyPlan(key, { through }) : lastReadyPlan,
        }, chatKey);
        let fulfillment, waitReader;
        for (const m of items) {
            if (m.showCondition || logs.some(s => s.item_id === m.id && Object.hasOwn(proofs.get(s.id) ?? {}, 'condition')))
                m.conditionSteps = steps.filter(s => s.item_id === m.id && Object.hasOwn(proofs.get(s.id) ?? {}, 'condition')).map(s => s.id);
            if (all) { const stopped = steps.filter(s => s.item_id === m.id && s.why?.startsWith('/停：')).at(-1); if (stopped) m.intimate_stop = { pos: stopped.pos, fp: stopped.fp }; }
            Object.assign(m, { status: 'waiting', pocket_day: null, pocket_pos: null, pocket_step: null, pocket_by: null, settled_pos: null, settled_step: null, settled_by: null, settled_day: null, held_by: null, held_pos: null, why: null, early_why: null });
            // settled_pos：有了结果（拿出来了、用上了、沉了、撤了）的那一步在哪条消息上——局势推演按它找"刚有了结果的事"
            // offered：这一件递给了谁（N-277），不改它在哪一步
            // pocket_by：谁把它放进口袋的（"引子"＝活动快到了替它挂上门的；门上按它判引子自己到点没，T073）
            const itemSteps = steps.filter(s => s.item_id === m.id);
            const unshown = !itemSteps.some(s => s.status === 'shown' || s.status === 'used');
            // 时效核验撤回原证据时，过期与那份核验一起撤回。
            const expiryVerdict = itemSteps.some(s => s.status === 'expired' && s.by_name === EXPIRY_REVIEW)
                ? verify(m, { checkPossession: unshown }) : null;
            const settled = itemSteps.filter(s => s.status !== 'expired' || s.by_name !== EXPIRY_REVIEW || expiryVerdict?.state === '前提没了');
            for (const s of settled) if (s.status === 'offered') {
                Object.assign(m, { held_by: s.by_name, held_pos: s.pos });
                if (m.access?.onlyPlayer) {
                    const reply = replyMessages[s.pos + 1];
                    if (s.pending && reply && !reply.hidden && hisReply(reply, s.by_name))
                        m.held_reply = { pos: reply.pos, fp: reply.fp, offerPos: s.pos };
                }
            }
            else if (s.status === KEPT) m.kept_pos = s.pos;
            else Object.assign(m, { status: s.status, why: s.why ?? null, conditionStep: s.status === 'shown' && Object.hasOwn(proofs.get(s.id) ?? {}, 'condition') ? s.id : null }, s.status === 'waiting' ? { pocket_day: null, pocket_pos: null, pocket_step: null, pocket_by: null, held_by: null, held_pos: null, ...(m.held_reply ? { held_reply: null } : {}), settled_step: null, settled_pos: null, settled_by: null, settled_day: null, early_why: null } : {}, s.status === 'pocket' ? { pocket_day: s.story_day, pocket_pos: s.pos, pocket_step: s.id, pocket_by: s.by_name ?? null, early_why: s.by_name === '兴头' ? s.why ?? null : m.early_why } : {}, m.settled_pos == null && ['shown', 'used', 'sunk', 'void', 'expired'].includes(s.status) ? { settled_pos: s.pos, settled_step: s.id, settled_by: s.by_name ?? null, settled_day: s.story_day } : {});
            // offered_n（T077）：递出过几次——按不同消息位置去重（同一楼换人开口、左滑重来只算一次）；没递过的件不加这个字段
            // 退回 waiting 的那一步（/停 撤回、重新规划）把这件重新算起：撤掉的递送没成，不计
            const offeredAt = new Set();
            for (const s of settled) { if (s.status === 'waiting') offeredAt.clear(); else if (s.status === 'offered') offeredAt.add(s.pos); }
            if (offeredAt.size) m.offered_n = offeredAt.size;
            // 没有核验日志就不可能改变状态；其余旧件仍先核验，完成/演过可能使它重新进入返回集。
            if (!all && !included(m) && !getMeta(`menu_checks:${chatKey}:${m.id}`)) continue;
            m.verification = expiryVerdict ?? verify(m, { checkPossession: unshown && ['waiting', 'pocket'].includes(m.status) });
            const verdict = m.verification.state;
            if (['办完了', '前提没了'].includes(verdict) && !(m.status === 'expired' && expiryVerdict?.state === '前提没了')) { m.beforeVerification = m.status; m.status = 'void'; }
            else if (m.verification.state === '演过了' && ['waiting', 'pocket'].includes(m.status)) m.status = 'shown';
            const dependency = unshown && promiseDependency(m);
            const reroll = dependency?.relation === '只为办成' && m.status === 'void' && m.why === '被重新规划替换'
                ? settled.findLast(s => s.status === 'void' && s.why === '被重新规划替换') : null;
            const rerollAt = reroll ? h.where({ origin: reroll.chat_key, pos: reroll.pos, fp: reroll.fp, sid: reroll.sid, anchor: 'floor' }) : null;
            if (dependency && !excludeRefusalProjection && (['waiting', 'pocket'].includes(m.status) || rerollAt != null)) {
                const context = rerollAt == null ? (fulfillment ??= fulfillmentContext(chatKey, through)) : fulfillmentContext(chatKey, rerollAt);
                const proof = context.readProof(dependency);
                if (dependency.relation === '只为办成') {
                    if (proof) m[PLAN_FULFILLMENT] = { relation: '只为办成', blocked: '约定已办成，原安排无须再选' };
                } else {
                    const owner = menuResponseOwner(m.id);
                    const ready = proof && owner !== null && context.knows(proof.id, m.who, owner);
                    m[PLAN_FULFILLMENT] = ready
                        ? { proof: proof.id, proofVersion: menuRecordVersion(proof),
                            errandWithheld: !!m.goer && m.goer !== m.who && !context.knows(proof.id, m.goer) }
                        : { relation: '办成后', blocked: '等约定办成或牵头人得知' };
                }
            }
            if (!excludeOptionalWait && !excludeRefusalProjection && unshown && ['waiting', 'pocket'].includes(m.status)) {
                const claim = menuEchoContract(m.id)?.optionalWait;
                if (claim) {
                    waitReader ??= optionalWaitReader(chatKey, through);
                    m[OPTIONAL_WAIT] = { claim, blocked: waitReader(m, claim) };
                }
            }
            if (!fulfillmentWithdraws(m) && mainScene(m) && ['expired', 'void'].includes(m.status) && verdict !== '办完了' && verdict !== '演过了'
                && !settled.some(s => s.status === 'shown' || s.status === 'used')) {
                const exit = settled.findLast(s => s.status === 'expired' || s.status === 'void');
                if (m.lead && m.entry === '到现场' && exit?.status === 'expired' && m.status === 'expired'
                    && !skippedEventStep(exit) && !proofs.get(exit.id)?.noticeBasis) continue;
                const proof = verdict === '前提没了' ? m.verification.proofs?.find(p => !p.possessionBases) : null;
                const pos = exit ? h.where({ origin: exit.chat_key, pos: exit.pos, fp: exit.fp, sid: exit.sid, anchor: 'floor' }) : proof?.through;
                if (Number.isInteger(pos)) m.missed = { pos, byPlan: exit?.by_plan, why: exit?.why || (proof && supplyVerdict(m).reason) || '前提不成立' };
            }
        }
        return all ? items : items.filter(included);
    }
    // 这几份规划里排过的事，不管后来到了哪一步、有没有被新规划接手（menuOf 只留眼下还算数的）——简报数最近两份各类别排了几件用（章程 J1）。
    // 后来补进来的几件照样看它挂的那条消息还在不在
    function menuItemLive(chatKey, m, h = historyOf(chatKey), check = source => sourceLive(chatKey, source)) {
        const source = getMeta(`event_source:${m.id}`);
        const basis = fromJson(source) ?? sourceProjection(db, chatKey).legacyMenus.get(m.id);
        if (basis?.kind === 'arrival') return check(basis);
        return (m.anchor_pos == null || h.sees(m.chat_key, m.anchor_pos, m.anchor_fp, m.anchor_sid, 'floor')) && (!source || check(basis));
    }
    function readMenuCondition(chatKey, m, plan) {
        const condition = getMeta(`menu_condition:${m.id}`);
        const pos = m.anchor_pos ?? plan?.anchor_pos;
        // 补件用自己的锚点；普通件用规划锚点。继承关系仍由原来的 menuItemLive/plansOf 管。
        const current = currentMessages(chatKey).find(x => x.pos === pos);
        const at = pos === -1 ? { pos: -1, fp: null } : current ? { pos, fp: current.fp } : null;
        // anchorAt 只在读时派生、不落库：证据只拿它核"在放出以后"和锚点还在；锚点只改了字不换件版本（件还活着由上面那两处判）。
        m.anchorAt = at;
        if (!condition) return;
        // 带露面条件的件照旧绑当时那一版（条件按那一版的字核过）
        m.showCondition = condition;
        m.sourceAt = at;
    }
    function planItems(chatKey, planIds = []) {
        const ids = planIds.filter(Number.isInteger);
        if (!ids.length) return [];
        const h = historyOf(chatKey);
        const items = q(`select * from menu where plan_id in (${ids.map(() => '?').join(', ')}) order by id`).all(...ids)
            .filter(m => menuItemLive(chatKey, m, h));
        return filterMenuEchoes(chatKey, items, Infinity)
            .map(m => { readCells(m); readMenuCondition(chatKey, m, planById(m.plan_id)); m.entryBasis = fromJson(m.entry_basis); return m; });
    }
    // 菜单日志走到哪了；某一步之后拿出来、交出去过的那几件（碰上的事从启用那一刻起算，旧的不补，matters.mjs）
    // 菜单项改挂到另一条消息上（landing.relinkArrivals：进场时顺带排的那件挂到他那条回复上）。返回动了几件
    function missedScenes(menu, plan, through) {
        if (!plan) return [];
        return menu.filter(m => m.missed && (through == null || m.missed.pos <= through)
            && m.missed.byPlan !== plan.id && (m.plan_id === plan.id || m.missed.pos > plan.anchor_pos));
    }
    // 用上一份规划还有效的接手留痕和没演成的大戏，用于下一份简报。
    function menuHandovers(chatKey, planId, through = null) {
        const h = historyOf(chatKey);
        const rows = q(`select l.chat_key as log_chat_key, l.pos as log_pos, l.fp as log_fp, l.sid as log_sid, m.* from menu_log l
                        join menu m on m.id = l.item_id where l.by_plan = ? and l.status = ? order by l.id`).all(planId, HANDOVER);
        const plans = new Set(plansOf(chatKey, h).filter(p => p.status === 'ready').map(p => p.id));
        if (!plans.has(planId)) return [];
        const items = new Map();
        for (const m of filterMenuEchoes(chatKey, rows, through ?? Infinity)) {
            const pos = h.where({ origin: m.log_chat_key, pos: m.log_pos, fp: m.log_fp, sid: m.log_sid, anchor: 'floor' });
            if (pos == null || (through != null && pos > through) || !plans.has(m.plan_id) || !menuItemLive(chatKey, m, h)) continue;
            items.set(m.id, { id: m.id, title: m.title });
        }
        const logUpTo = through == null ? null : q(`select coalesce(max(id), 0) id from menu_log where chat_key = ? and pos <= ? and status not in (${TRACE_ONLY})`).get(chatKey, through).id;
        for (const m of missedScenes(menuOf(chatKey, { logUpTo }), planById(planId), through))
            items.set(m.id, { id: m.id, title: m.title, missed: m.missed.why, ...(m.plan_id === planId && m.twist ? { twist: m.twist } : {}) });
        return [...items.values()];
    }

    // 当前生效规划的事件集合（R16014，逐件核对在 plan-usage.mjs）：本规划接纳的全部事件（含补件，不论现在什么状态），
    // 加上它生效那一刻仍会递出的旧件（待玩家回应的、还在口袋里的、局势后续、明确留下的）。那一刻的状态按菜单日志回放到
    // 本规划交回为止取得（拿不准就把旧件算进来）；carried 之外的旧件只在作为前事或回音原件时用到。
    // links 是回音与原件。
    function planUsageSet(chatKey, { through = Infinity } = {}) {
        const empty = { anchor: -1, members: [], links: [] };
        // store 也供不启用记账的宿主使用：缺表时没有处置依据，按空集合。
        if (q("select count(*) n from sqlite_master where type = 'table' and name in ('records', 'record_links', 'extract_done')").get().n < 3) return empty;
        // 当前规划还在稳定截止之后（手动要的规划锚在最后一楼）时，不能退回去数上一份。
        const plan = lastReadyPlan(chatKey);
        if (!plan || plan.id !== lastReadyPlan(chatKey, { through })?.id) return empty;
        const view = { all: true, readOnly: true, through };
        // 生效那一刻的状态；没有旧件时不必回放。和规划交回同一毫秒的步骤分不清先后：分别按“只算更早的”和
        // “同刻里落在规划锚点楼以内的也算”各回放一次，任一次还会递出就算进集合。
        const upTo = (where, ...more) => q(`select coalesce(max(id), 0) id from menu_log where ${where} or by_plan = ?`).get(...more, plan.id).id;
        let cuts;
        const atStart = () => cuts ??= [...new Set([upTo('created_at < ?', plan.ready_at), upTo('created_at < ? or (created_at = ? and pos <= ?)', plan.ready_at, plan.ready_at, plan.anchor_pos ?? -1)])]
            .map(logUpTo => new Map(menuOf(chatKey, { ...view, logUpTo }).map(m => [m.id, m])));
        const retire = RETIRES_POCKET.has(plan.reason);
        const anchor = plan.anchor_pos ?? -1;
        const stillOffered = m => {
            // 生效前就核成办完、前提没了的已经结束；生效以后才核出来的，按核验之前的状态算它原本还在。
            if (m?.beforeVerification && m.verification.proofs?.every(p => p.through <= anchor)) return false;
            const status = m?.beforeVerification ?? m?.status;
            if (status === 'shown') return true;
            const stays = m?.motif === '后续' || m?.motif === '后续·当下' || m?.kept_pos != null;
            return status === 'pocket' ? stays || !retire : status === 'waiting' && stays;
        };
        const links = [];
        const members = menuOf(chatKey, view).map(item => {
            const source = fromJson(getMeta(`event_source:${item.id}`));
            const echoOf = source?.menuStatus ? source.menu : null;
            if (echoOf != null) links.push([item.id, echoOf]);
            const current = item.plan_id === plan.id;
            // 只有此刻仍按 T257 暂停的邀约才与声明中的前事是同一次机会。
            return { item, current, carried: !current && atStart().some(then => stillOffered(then.get(item.id))), echoOf,
                pausedFor: optionalWaitBlocked(item) ? item[OPTIONAL_WAIT].claim.prior : null };
        });
        return { anchor, members, links };
    }
    function moveMenu({ ids = [], pos, fp }) {
        let n = 0;
        const move = q('update menu set anchor_pos = ?, anchor_fp = ? where id = ? and (anchor_fp is not ? or anchor_pos is not ?)');
        for (const id of ids) if (Number.isInteger(id)) n += Number(move.run(pos, fp, id, fp, pos).changes);
        return n;
    }
    function menuLogMax() { return q('select coalesce(max(id), 0) n from menu_log').get().n; }
    function settledSince(logId) { return new Set(q("select distinct item_id from menu_log where id > ? and status in ('shown', 'used')").all(logId).map(r => r.item_id)); }
    function updateMenu(chatKey, id, patch) {
        if (!patch?.status) return;
        const h = historyOf(chatKey);
        const at = patch.at ?? { pos: h.last, fp: h.lastFp };
        // 递出（offered）幂等（T080）：这一件最近一步就是同一处（pos+fp）、同一个人递的，不再写第二行；
        // 左滑重来（同一楼新版）、换人、中间有过别的步，照写；「同一处」＝同一楼同一版的字（主件 text）
        if (patch.status === 'offered') {
            const last = q(`select status, pos, fp, sid, by_name from menu_log where chat_key = ? and item_id = ? and status not in (${TRACE_ONLY}) order by id desc limit 1`).get(chatKey, id);
            if (last && last.status === 'offered' && h.where({ origin: chatKey, pos: last.pos, fp: last.fp, sid: last.sid, anchor: 'text' }) === at.pos && sameText(last.fp, at.fp) && (last.by_name ?? null) === (patch.by ?? null)) return;
        }
        // pending：交给某人那一格里的一步，等他那条回复（见 menuOf）；只有写了是谁的才等
        const write = () => {
            const sid = h.sidFor(at.pos, at.fp);   // 口袋那一步挂楼（T168）：记下那一楼的编号
            const stepId = q('insert into menu_log(chat_key, item_id, status, story_day, basis_part, pos, fp, by_name, pending, why, created_at, by_plan, sid) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                .run(chatKey, id, patch.status, patch.pocket_day ?? patch.basisDay ?? null, patch.basisPart ?? null, at.pos, at.fp, patch.by ?? null, patch.pending && patch.by ? 1 : 0, patch.why ? String(patch.why).slice(0, 200) : null, now(), Number.isSafeInteger(patch.byPlan) && patch.byPlan > 0 ? patch.byPlan : null, sid).lastInsertRowid;
            if (patch.conditionProof) {
                const proof = patch.conditionProof;
                const context = proof.boundary === '露面' && !Object.hasOwn(proof, 'noticeSource')
                    ? requestSourceContext(api, chatKey, at.pos, { historical: true }) : null;
                const optionalAt = context && noticeFloor(context, context.byPos.get(at.pos), chatKey);
                setMeta(`menu_proof:${stepId}`, JSON.stringify(optionalAt ? { ...proof, optionalAt } : proof));
            }
            else if (patch.conditionStep) setMeta(`menu_proof:${stepId}`, JSON.stringify({ conditionStep: patch.conditionStep }));
            if (patch.timeBasis) { const prior = fromJson(getMeta(`menu_proof:${stepId}`)) ?? {}; setMeta(`menu_proof:${stepId}`, JSON.stringify({ ...prior, timeBasis: patch.timeBasis })); }
            if (patch.noticeBasis) setMeta(`menu_proof:${stepId}`, JSON.stringify({ noticeBasis: patch.noticeBasis }));
            if (patch.noticeGap) setMeta(`menu_proof:${stepId}`, JSON.stringify({ noticeGap: true }));
            if (patch.eventSkip) setMeta(`menu_proof:${stepId}`, JSON.stringify({ eventSkip: true }));
            return Number(stepId);
        };
        // 重排落账已经在事务里；沿用它，避免另开嵌套事务。
        return db.isTransaction ? write() : tx(write);
    }

    // ---------- 外援（API 没响应时交给桌面应用里的 AI 窗口做的活） ----------
    const handoffRow = r => r && { ...r, payload: JSON.parse(r.payload), result: r.result ? JSON.parse(r.result) : null };
    function addHandoff({ kind, key = null, chatKey = null, payload }) {
        return Number(q('insert into handoffs(kind, key, chat_key, payload, created_at) values (?, ?, ?, ?, ?)').run(kind, key, chatKey, JSON.stringify(payload), now()).lastInsertRowid);
    }
    function handoffById(id) { return handoffRow(q('select * from handoffs where id = ?').get(id)) ?? null; }
    function pendingHandoff(kind, key) { return handoffRow(q("select * from handoffs where kind = ? and key is ? and status = 'pending' order by id desc limit 1").get(kind, key)) ?? null; }
    function pendingHandoffs() { return q("select * from handoffs where status = 'pending' order by id").all().map(handoffRow); }
    function closeHandoff(id, status, result = null) { q('update handoffs set status = ?, result = ?, closed_at = ? where id = ?').run(status, result == null ? null : JSON.stringify(result), now(), id); }

    // ---------- 人物关系表（按局存，一局一份，改了就换） ----------
    function relationsOf(storyId) {
        const r = q('select data from relations where story_id = ?').get(storyId);
        return r ? JSON.parse(r.data) : null;
    }
    function putRelations(storyId, data, { by = 'user' } = {}) {
        q('insert into relations(story_id, data, set_by, updated_at) values (?, ?, ?, ?) on conflict(story_id) do update set data = excluded.data, set_by = excluded.set_by, updated_at = excluded.updated_at')
            .run(storyId, JSON.stringify(data), by, now());
    }

    // ---------- 开局单（按局存；确认过的才算数，改一次存一版） ----------
    const setupRow = r => r && { ...r, data: r.data ? JSON.parse(r.data) : null, unchecked: r.unchecked ? JSON.parse(r.unchecked) : [] };
    function setupOf(storyId) { return setupRow(q("select * from setups where story_id = ? and status = 'confirmed' order by id desc limit 1").get(storyId)) ?? null; }
    // 某个时刻生效的那一版：确认一次就插一行 confirmed、旧的也留着 confirmed；superseded 是放弃的草稿，不算（T052 停单）
    function setupAt(storyId, at) { return setupRow(q("select * from setups where story_id = ? and status = 'confirmed' and created_at <= ? order by created_at desc, id desc limit 1").get(storyId, at)) ?? null; }
    // 还没确认的那一份（正在分格／分好了等核对／没分成），比最近一次确认的新才算。
    function setupDraft(storyId) {
        const done = setupOf(storyId)?.id ?? 0;
        return setupRow(q("select * from setups where story_id = ? and status in ('working', 'handoff', 'draft', 'failed') and id > ? order by id desc limit 1").get(storyId, done)) ?? null;
    }
    function startSetup({ storyId, source }) {
        return Number(q("insert into setups(story_id, status, source, created_at, updated_at) values (?, 'working', ?, ?, ?)").run(storyId, source, now(), now()).lastInsertRowid);
    }
    function finishSetup(id, { data, unchecked = [], costUsd = null }) {
        q("update setups set status = 'draft', data = ?, unchecked = ?, cost = ?, updated_at = ? where id = ?").run(JSON.stringify(data), JSON.stringify(unchecked), costUsd, now(), id);
    }
    function markSetupHandoff(id, handoffId) { q("update setups set status = 'handoff', error = ?, updated_at = ? where id = ?").run(`已交给外援 #${handoffId}`, now(), id); }
    function failSetup(id, error) { q("update setups set status = 'failed', error = ?, updated_at = ? where id = ?").run(String(error).slice(0, 500), now(), id); }
    function saveSetupDraft({ storyId, data }) {
        const draft = setupDraft(storyId);
        if (draft && !['working', 'handoff'].includes(draft.status)) q("update setups set status = 'draft', data = ?, updated_at = ? where id = ?").run(JSON.stringify(data), now(), draft.id);
        else q("insert into setups(story_id, status, data, created_at, updated_at) values (?, 'draft', ?, ?, ?)").run(storyId, JSON.stringify(data), now(), now());
    }
    function confirmSetup({ storyId, data }) {
        const source = setupDraft(storyId)?.source ?? setupOf(storyId)?.source ?? null;
        q("update setups set status = 'superseded', updated_at = ? where story_id = ? and status in ('draft', 'failed')").run(now(), storyId);
        q("insert into setups(story_id, status, data, source, created_at, updated_at) values (?, 'confirmed', ?, ?, ?, ?)").run(storyId, JSON.stringify(data), source, now(), now());
        return setupOf(storyId);
    }
    // 确认后程序补的东西（前史检索词）直接写回那一版，不算用户新改了一版。
    function updateSetupData(id, data) { q('update setups set data = ?, updated_at = ? where id = ?').run(JSON.stringify(data), now(), id); }
    function discardSetupDraft(storyId) { q("update setups set status = 'superseded', updated_at = ? where story_id = ? and status in ('draft', 'failed')").run(now(), storyId); }

    // ---------- /写 /玩 /聊 ----------
    function addNote({ chatKey, kind, text, storyDay = null, pos = null }) {
        if (kind !== '聊') q('update notes set cleared = 1 where chat_key = ? and kind = ? and cleared = 0').run(chatKey, kind);   // 同类只留最新一条
        return Number(q('insert into notes(chat_key, kind, text, story_day, pos, created_at) values (?, ?, ?, ?, ?, ?)').run(chatKey, kind, text, storyDay, pos, now()).lastInsertRowid);
    }
    // ST 世界书条目谁知道（lore.mjs）：ekey＝书名|条目编号；verdict＝{all, who, why}；source＝model（判的）｜user（玩家定的）。
    // 新条目、内容改了的（玩家没定过的）清掉判断、等重判；玩家定过的内容改了也照旧算。
    function seeLore(storyId, entries) {
        const get = q('select hash, source from lore where story_id = ? and ekey = ?');
        const put = q(`insert into lore(story_id, ekey, hash, world, title, text, verdict, source, updated_at) values (?, ?, ?, ?, ?, ?, null, null, ?)
                      on conflict(story_id, ekey) do update set hash = excluded.hash, world = excluded.world, title = excluded.title, text = excluded.text,
                      verdict = case when lore.source = 'user' then lore.verdict else null end, source = case when lore.source = 'user' then 'user' else null end, updated_at = excluded.updated_at`);
        let fresh = 0;
        tx(() => { for (const e of entries) { const old = get.get(storyId, e.key); if (old?.hash === e.hash) continue; put.run(storyId, e.key, e.hash, e.world ?? null, e.title ?? null, e.text ?? null, now()); fresh++; } });
        return fresh;
    }
    function loreOf(storyId) {
        return q('select ekey key, hash, world, title, text, verdict, source from lore where story_id = ? order by world, title').all(storyId)
            .map(r => ({ ...r, verdict: r.verdict ? JSON.parse(r.verdict) : null }));
    }
    function setLore(storyId, key, verdict, source) {
        q('update lore set verdict = ?, source = ?, updated_at = ? where story_id = ? and ekey = ?').run(JSON.stringify(verdict), source, now(), storyId, key);
    }

    function clearNotes(chatKey, kind) { q('update notes set cleared = 1 where chat_key = ? and kind = ? and cleared = 0').run(chatKey, kind); }
    function notesOf(chatKey) { return q('select * from notes where chat_key = ? and cleared = 0 order by id').all(chatKey); }

    function status({ chatKey }) {
        const chat = requireChat(chatKey);
        const rows = q(`select m.is_user, m.speaker, count(*) n from chat_seq s join messages m
                        on m.story_id = ? and m.fp = s.fp where s.chat_key = ? group by m.is_user, m.speaker`)
            .all(chat.story_id, chatKey);
        const total = rows.reduce((sum, r) => sum + r.n, 0);
        const events = q('select at, kind, detail from events where chat_key = ? order by id desc limit 8').all(chatKey)
            .map(e => ({ at: e.at, kind: e.kind, detail: JSON.parse(e.detail) }));
        return {
            chatKey, storyId: chat.story_id, parentKey: chat.parent_key, label: chat.label,
            enabled: !!chat.enabled, testSlot: !!chat.test_slot, extract: !!chat.extract, syncedAt: chat.synced_at,
            total, adopted: Math.max(0, total - 1),
            speakers: Object.fromEntries(rows.map(r => [r.is_user ? 'user' : r.speaker, r.n])),
            events,
        };
    }

    let readRefusalState = null;
    const setRefusalState = fn => { readRefusalState = fn; memoStore.clear(); };
    const sourceContext = chatKey => ({ limits: historyOf(chatKey).limits,
        refusalState: ({ through }) => {
            if (!readRefusalState) return null;
            externalVersion();
            return memo('refusal_state', `${chatKey}|${through}`, () => readRefusalState(chatKey, { through }));
        },
        dependencies: (basis, options) => memo('arrival_dependencies', JSON.stringify([chatKey, basis, options.rawBasis ?? false, options.through ?? null]), () => arrivalDependencies(chatKey, basis, options)) });
    setSourceContext(db, sourceContext);
    setRecordCallContexts(db, callContextsFor, fulfillmentClock);
    const api = { authorizationVersion, authorizationEpoch, externalVersion, changeVersion: () => changesQ.get().n, commitSlot: tx, prepareSlotRollback, declarationsOf: readDeclarations, cachedDeclarations, putDeclarations, awayTailCutRevision,
        eventEchoStep,
        memberNameIndex, recordKnowledgeFor, heardBy, arrivalsAt, menuAppearances, setPlanEchoReader, planEchoMenuVersion, commitPlanEchoConsumptions, planEchoConsumptions,
        responseBasisLive: responseStillLive, samePlanResponseBasis, planResponseBasis, planResponseCutoff, planInputVersion, planDirectInput, requireLegacyPlanResponse, planAttemptInput, bindPlanAttemptInput, requirePlanAttemptInput, clearPlanRepair,
        optionalWaitMaterial, commitOptionalWaitChange,
        deriveReader, setRefusalState, receiptRosterOf, stageReceiptOf, arrivalBasis: (chatKey, input) => arrivalBasis({ currentMessages }, chatKey, input), menuEvidenceRecords, recordEvidenceLive, setConfirmedDayOf, confirmedDayAt: (chatKey, pos) => confirmedDayOf?.(chatKey, pos) ?? null, basisLive, sourceLive, sourceReader, knockLive, knockLiveFor, sourceStateFor, getRawMeta, responseMenuHistory, setupKeyOf, setupIdMap, progressKeyOf, setAbsenceMode, planAttemptTimings, planNumber, setPlanSource, abandonPlan, savePlanPartial, planAttemptText, planRepairCandidate, intimateProgressOf, putIntimateProgress, logIntimateStop, intimateStopsOf, beginPlanAttempt, activePlanAttempt, ownsPlanAttempt, updatePlanAttempt, finishPlanAttempt, planAttempts, planningState, moveMenu, putSnapshot, snapshotOf, logEvent: log, menuLogMax, settledSince, putGiven, seeLore, loreOf, setLore, db, markFreshened, sameMessage, historyOf, inheritedMeta, playerNames, putEpisodes, episodesOf, editEpisode, putStateNotes, stateNotesOf, join, open, autoExtract, setEnabled, setOptions, putMessages, sync, syncRevision, alignCastToGroup: (storyId, members, chatKey = null) => tx(() => alignCastToGroup(storyId, members, chatKey)), currentMessages, playerDmFloors, getSlot, getSlotParts, putSlot, recentSlotIds, putCarry, carryBefore, contactOffers, putContactOffer, getCast, putCast, profileOf, putProfile, putCardText, setInterests, absences, putAbsence, markAbsenceSeen, setAbsenceStory, setAbsenceDays, getMeta, setMeta, lastPlan, lastReadyPlan, readyPlans, unreplacedPlans, pastIdeas, planById, setPlanBrief, pendingPlans, requestPlan, failPlan, submitPlan, appendMenu, menuOf, menuFulfillmentKnown, menuResponseOwner, menuResponseParts, menuHandovers, planUsageSet, planItems, updateMenu, addHandoff, handoffById, pendingHandoff, pendingHandoffs, closeHandoff, relationsOf, putRelations, setupOf, setupAt, setupDraft, startSetup, finishSetup, markSetupHandoff, failSetup, saveSetupDraft, confirmSetup, updateSetupData, discardSetupDraft, addNote, clearNotes, notesOf, status, requireChat, close: () => db.close() };
    return api;
}
