// rp_emergence 的 ST 前端扩展：
// ① 接入的窗口里，消息一有变化就把"当前序列"增量同步给后台（只传指纹，后台缺哪条正文才补传哪条）；
// ② 每次某个角色要发言前，向后台要"只给他的那一格"，临时塞进这次请求，用完即清；
// ③ 设置面板里的开关与状态。后台连不上时什么都不做，ST 照常。
import { visibleTo, filterVisible, knockHtml, autoDoorHtml, guideHtml, guideStaleOn, guideClosed, freshDoorNotices, soloDoorToast, createArrivalBatcher, sealArrival, sealedHolds, unsealArrival, sortArrivals, arrivalToastLines, unmutedMembers, autoTurnEnabled, playerTyping, automodeHintDue, applyLeaveEvent, classify, openSegment, closeSegment, residentFromStart, ensureCameraPresence, repairResidentSegment, restoreSegment, runLeaveAttempt, leaveRetryView } from './sync.mjs';   // 自动进离场与调度（1c）：谁看得见、候着那一行
import { removedMembers, speakerOf, fingerprintMessage, buildSequence, batches, keepRecentRounds, olderReplies, filterLore, planPlacement, SLOT_MACROS, CAMERA_FLAG, cameraPromptPlan, cameraBookPlan, cardNamedInGroup, isCamera, setCamera, loreHash, narratorSaysI, namedIn, doorMark, captureDoorHandoff, doorHandoffs, doorHtml, cameraJoinPoint, addedMembers, arriveOpts, personaPayload, createPersonaWatch } from './sync.mjs';
import { observeManualLeaveCommand, visibilityTag, inUse, activeRoster, CALL_AUDIENCES, presetSlots, statusPrompt, captureStatusBoard } from './sync.mjs';
import { cutByPresence, storyTimeAt, windowAnchors, registerBoardOverlay, registerPreparationOverlay, ledgerFrozen, cutFuture, claimBranch, unclaimedBranch, presenceAt, presentAt, openingSpeakers } from './presence.mjs';
import { importLegacyPresence } from './presence-import.mjs';
import { confirmedSync, presentAvatars, historyAnchors as pickHistoryAnchors, writeManual, verifyManual, muteAlignment, groupMuteAlignment, confirmedFloor, confirmFloorCheck, previewRows, confirmPanelModel, confirmLineHtml, writeConfirm, captureConfirm, verifyConfirm, revertConfirm } from './presence-confirm.mjs';
import { captureSegmentOpen, dropEnterEvent, manualLeaveCardMatches, segmentOpenArrivalFailure, segmentOpenFailure, writeEnterEvent, writeLeaveEvent, writePreparationOpen, writeSegmentOpen, writeVerdictLeave } from './presence-write.mjs';
import { frozenBoardAvatars, readBoardMarks, boardDecision, boardOverlayInput, boardRecordMatches, boardRemoteWay, choiceHere, sequenceRevision } from './sync.mjs';
import { failureView, setStage, stageHtml, cardChoiceHtml, choiceMessageBody } from './lifecycle.mjs';
import { captureRequestChoiceReply, requestChoiceRowMatches, callNotice, callsOn, dmNoteText, dmNotice, showNotice, dmPeerOf, quietLine, setSeen, giveShare, markSeen, keepSeen, liveShare, captureProxy, waitingReplies, dueReplies, rollReply, PROXY_PROMPT, followThreads, followNext, followStop, followSpan, followPrompt, partsBetween, draftRequest, cleanDraft, presetText } from './sync.mjs';
import { createContactPanel } from './contact-panel.mjs';
import { createRequestChoicePanel, mountRequestChoicePanel } from './request-choice-panel.mjs';
import { mountEventCorrections } from './event-corrections.mjs';
import { fillIds, needsIds, uniqueIds, sameText, sourceIn } from './source-valid.mjs';

const MODULE = 'rp_emergence';
const KEYS = { rule: 'rp_emergence_rule', slot: 'rp_emergence_slot', mid: 'rp_emergence_mid', recall: 'rp_emergence_recall', world: 'rp_emergence_world', status: 'rp_emergence_status', call: 'rp_emergence_call' };
const INJECT_TYPES = new Set(['normal', 'swipe', 'regenerate', 'continue']);
const hostWrites = new Set(['saveChat', 'saveMetadata', 'saveChatConditional', 'saveChatDebounced', 'saveMetadataDebounced', 'saveGroupChat']);
function writeST(apply, group) {
    return (group ? groupById(group.id) === group : localTarget()) ? apply() : Promise.resolve();
}
const ctx = () => new Proxy(SillyTavern.getContext(), { get(target, name) {
    const value = target[name];
    if (name === 'editGroup' && typeof value === 'function') return (...args) => { const group = groupById(args[0], target); if (group) return writeST(() => value.apply(target, args), group); };
    if (hostWrites.has(name) && typeof value === 'function') return (...args) => writeST(() => value.apply(target, args));
    if (name === 'executeSlashCommandsWithOptions' && typeof value === 'function') return (cmd, ...args) =>
        /^\s*\/(?:member-|trigger(?=\s|$|\|))/.test(cmd) ? writeST(() => value.call(target, cmd, ...args)) : value.call(target, cmd, ...args);
    return value;
} });

// ---------- 那一格的几块在提示词里放哪（D-116） ----------
// 后台材料的宏在每次生成前由拦截器填、生成完就清；状态板从当前窗口直接取。
// 用户把写着这些宏的条目放进 ST 的"提示词管理"（面板上一键加），就能像别的条目一样拖拽、改深度、在外面加自己的话；
// 当前预设里没有的那几块，按面板"提示词位置"里设的位置用扩展提示放。
const live = Object.fromEntries(SLOT_MACROS.map(k => [k, '']));
const readMacro = k => k === 'status' ? () => statusContent(ctx()) : () => live[k] && state.livePermission?.() ? live[k] : '';
for (const k of SLOT_MACROS) { try { ctx().registerMacro?.(`rpe_${k}`, readMacro(k), '后台那一格（RP：幕后）'); } catch { /* 兼容旧版 ST */ } }
// {{rpe_soft}}：展开成空。开：身体决定权与防贬低提醒；关：只按本人状态照常相处；无标记：兼容开。
try { ctx().registerMacro?.('rpe_soft', () => '', '记号：收着点开时提醒身体决定权与防贬低；关时照常相处；无标记兼容开（RP：幕后）'); } catch { /* 老版本 ST 没有宏 */ }
// ST 自己的提示词管理（只在对话补全类的 API 下有）：动态取，取不到就只用扩展提示
let stPrompts = null;
let stWorldInfo = null;
import('../../../openai.js').then(m => { stPrompts = m; restoreCameraPrompts(); }).catch(() => {});
import('../../../world-info.js').then(m => { stWorldInfo = m; restoreCameraPrompts(); }).catch(() => {});
const promptManagerNow = () => stPrompts?.promptManager ?? null;
// ST 提示词管理里自带条目的中文叫法（面板上列次序用）
const ST_NAMES = { main: '主提示词', worldInfoBefore: '世界书（前）', worldInfoAfter: '世界书（后）', charDescription: '角色描述', charPersonality: '角色性格',
    scenario: '情景', personaDescription: '人设描述', dialogueExamples: '对话示例', chatHistory: '聊天记录', enhanceDefinitions: '增强定义', nsfw: '辅助提示词', jailbreak: '后历史指令' };
// 用户 10/5（照 ST 文档）：单纯的背景放在角色定义之前（跟在主提示词后面）；影响他怎么做的底子、想起的记忆放在角色定义之后、聊天记录之前（before）；
// 口袋和这一轮插在聊天里。
export const BLOCKS = [
    { id: 'rpe_world', name: 'RP：幕后·背景', content: '{{rpe_world}}', position: 0, anchor: 'main', help: '单纯的背景：这阵子外面的事、各方的账、听说的、世界的底色（放在角色定义之前）' },
    { id: 'rpe_base', name: 'RP：幕后·底子', content: '{{rpe_rule}}\n{{rpe_base}}', position: 0, before: 'chatHistory', help: '他在这一局里一直算数的、影响他怎么做的：说好的规矩、开局单里的口径和前事、地盘、和在场的人的关系、心里还没过去的（放在角色定义之后、聊天记录之前）' },
    { id: 'rpe_recall', name: 'RP：幕后·想起的', content: '{{rpe_recall}}', position: 0, before: 'chatHistory', help: '和眼下有关、想起来的：那几场经过、旧事、现状、惦记着的、眼下让他想起的以前那一回、行情和账（放在聊天记录之前）' },
    { id: 'rpe_mid', name: 'RP：幕后·口袋', content: '{{rpe_mid}}', position: 1, depth: 4, help: '后台排的、由他挑时候的事（幕后口袋）：放在最近两轮之前' },
    { id: 'rpe_now', name: 'RP：幕后·这一轮', content: '{{rpe_now}}', position: 1, depth: 4, help: '这一轮的事：今天说好的、玩家伸手接了的、兴头、有人来找、回来那一段、怎么接的提醒' },
    { id: 'rpe_status', name: 'RP：幕后·状态板', content: '{{rpe_status}}', position: 1, depth: 0, help: '让模型在正文末尾报时段、玩家地点、睡醒和跳时，供幕后更新日期与镜头' },
];
// 当前预设里开着的、写着我们的宏的条目 → 哪几块交给预设
function coveredByPreset(identifiers = false) {
    const m = promptManagerNow(), out = new Set();
    if (!m?.serviceSettings || !m.activeCharacter) return out;
    const order = m.getPromptOrderForCharacter(m.activeCharacter);
    for (const p of m.serviceSettings.prompts ?? []) {
        const found = presetSlots(p.content);
        if (!found.length || !order.some(e => e.identifier === p.identifier && e.enabled)) continue;
        if (identifiers) out.add(p.identifier);
        else for (const x of found) out.add(x);
    }
    return out;
}

// 预设里写着 {{rpe_soft}} 的条目：任一启用＝开（身体决定权与防贬低提醒）；都关闭＝关（只按本人状态照常相处）；无标记＝null，兼容开。
function softFlag() {
    const m = promptManagerNow();
    if (!m?.serviceSettings || !m.activeCharacter) return null;
    const order = m.getPromptOrderForCharacter(m.activeCharacter);
    const marked = (m.serviceSettings.prompts ?? []).filter(p => String(p.content ?? '').includes('{{rpe_soft}}'));
    if (!marked.length) return null;
    return marked.some(p => order.some(e => e.identifier === p.identifier && e.enabled));
}

function settings() {
    const all = ctx().extensionSettings;
    all[MODULE] ??= {};
    all[MODULE].enabled ??= true;
    all[MODULE].cameraKeep ??= [];
    all[MODULE].cameraBooks ??= {};
    // 新开的窗口：ask＝问一次（默认），auto＝直接接入，off＝不管。旧设置里关掉过自动接入的按 off 算。
    all[MODULE].newChats ??= all[MODULE].autoJoinNew === false ? 'off' : 'ask';
    all[MODULE].cameraJoin ??= true;   // 有卡的人在场时旁白也接没卡的人的戏（场记章程 #7）
    all[MODULE].speakFirst ??= true;   // 离开很久回来时，由在场最亲近的角色先开口
    all[MODULE].digestOld ??= true;    // 发给前台时，较早的角色回复换成大意（N-231，治照抄上文）
    all[MODULE].digestKeep ??= 8;      // 最近这么多条角色回复照原文
    all[MODULE].loreFilter ??= true;   // ST 的世界书按开口的人筛（他不该知道的条目拿掉，N-252）
    all[MODULE].dmReplyOdds ??= 50;    // 混写私信时对方这一回就回的概率（%）；100＝每次都回
    return all[MODULE];
}

// 保存恢复表时带上预设和角色，切聊天后也不能把开关还给另一个人的表。
let cameraOrder = null;
let cameraSavePending = false;
function restoreCameraPrompts() {
    const saved = settings().cameraRestore;
    if (!saved) return;
    const m = promptManagerNow();
    let order = cameraOrder;
    if (!order && m?.serviceSettings && saved.preset === m.serviceSettings.preset_settings_openai) {
        order = m.serviceSettings.prompt_order?.find(e => String(e.character_id) === String(saved.characterId))?.order;
    }
    const selected = stWorldInfo?.selected_world_info;
    if (Array.isArray(saved.books) && !Array.isArray(selected)) return;
    if (Array.isArray(selected) && Array.isArray(saved.books)) for (const name of saved.books) if (!selected.includes(name)) selected.push(name);
    if (saved.groupNudge !== undefined && !stPrompts?.oai_settings) return;
    if (saved.groupNudge !== undefined && stPrompts?.oai_settings) stPrompts.oai_settings.group_nudge_prompt = saved.groupNudge;
    if (!order) return;
    for (const e of order) if (Object.hasOwn(saved.enabled ?? {}, e.identifier)) e.enabled = saved.enabled[e.identifier];
    cameraOrder = null;
    delete settings().cameraRestore;
    if (cameraSavePending) { cameraSavePending = false; saveExtensionSettings(); }
}
function isolateCameraPrompts(character) {
    const m = promptManagerNow();
    if (!m?.activeCharacter || settings().cameraRestore) return;
    const order = m.getPromptOrderForCharacter(m.activeCharacter);
    const { disable } = cameraPromptPlan(order, { keep: settings().cameraKeep, covered: coveredByPreset(true),
        hasPhi: !!character.data?.post_history_instructions?.trim() });
    const selected = stWorldInfo?.selected_world_info;
    const books = Array.isArray(selected) ? cameraBookPlan(selected, Object.entries(settings().cameraBooks ?? {}).map(([name, keep]) => ({ name, keep }))) : [];
    const groupNudge = stPrompts?.oai_settings?.group_nudge_prompt;
    settings().cameraRestore = { preset: m.serviceSettings.preset_settings_openai, characterId: m.activeCharacter.id,
        enabled: Object.fromEntries(order.map(e => [e.identifier, e.enabled])), books,
        ...(groupNudge !== undefined ? { groupNudge } : {}) };
    cameraOrder = order;
    for (const e of order) if (disable.includes(e.identifier)) e.enabled = false;
    if (Array.isArray(selected) && books.length) for (let i = selected.length - 1; i >= 0; i--) if (books.includes(String(selected[i]))) selected.splice(i, 1);
    if (stPrompts?.oai_settings && groupNudge !== undefined) stPrompts.oai_settings.group_nudge_prompt = '';
    // 这里不保存 ST 设置，否则临时关掉的预设也会跟着落盘。
}
function saveExtensionSettings() {
    if (cameraOrder) { cameraSavePending = true; return; }
    ctx().saveSettingsDebounced();
}

// 卡的正文（读卡写"兴趣和习惯"用，D-109）和它的指纹：正文变了才重读。指纹算法和后台 core/profile.mjs 的 cardHash 一致。
// 读卡用的正文：描述、性格、场景、对话示例，加卡里自带的角色书条目（往事多半写在那里，D-112）
const cardText = ch => [ch.description, ch.personality, ch.scenario, ch.mes_example,
    ...(ch.data?.character_book?.entries ?? []).filter(e => e && e.enabled !== false && typeof e.content === 'string').map(e => e.content)]
    .filter(x => typeof x === 'string' && x.trim()).join('\n\n');
function cardHash(text) {
    let h = 5381;
    const s = String(text ?? '');
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return `${s.length}:${(h >>> 0).toString(36)}`;
}

const API_TIMEOUT = 30000;
const AUTO_TURN_TIMEOUT = 240000;
async function api(route, body, timeout = 30000, { background = false, keep, origin, prepare, observeIf = () => true } = {}) {
    const confirmation = route === 'presence-check', requestEpoch = route === 'status' && state.epoch;
    const t0 = performance.now();
    let ok = false;
    const changesCast = route === 'cast' && (Array.isArray(body?.cards) || Array.isArray(body?.set))
        || route === 'sync' && Array.isArray(body?.members) && body.members.length > 0
        || route === 'preset' && body?.apply !== undefined
        || route === 'plan-submit' || route === 'extract-run'
        || route === 'handoff' && body?.action === 'submit'
        || route === 'handoff-ui' && ['submit', 'retry'].includes(body?.action);
    let editing = false;
    try {
        if (prepare && sameEdit(origin)) await prepare();
        if (origin && !sameEdit(origin)) throw windowRejected('这份编辑来自上一个聊天');
        if (route === 'handoff-ui' && body.id != null && (body.chatKey ?? body.sourceChatKey) == null) body = { ...body, sourceChatKey: state.chatKey };
        const admission = route === 'open' || route === 'join';
        const bound = admission || (body.chatKey ?? body.sourceChatKey) != null, window = bound ? state.loadedWindow?.ids : null;
        if (bound && (!window || (admission && !localTarget()))) throw windowRejected();
        if (bound) body = { ...body, ...(admission ? window : {}), window };
        const options = { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) };
        // 名册按故事共享，修改发出即改变版本，回包失败也不回退。
        if (changesCast) {
            state.rosterMutation++;
            state.rosterPending++;
            editing = true;
        }
        const response = await fetch(`/api/plugins/rp-emergence/${route}`, options).catch(error => { throw Object.assign(error, { kind: 'network' }); });
        const data = await response.json().catch(error => {
            if (options.signal.aborted) throw Object.assign(error, { kind: 'network' });
            if (response.ok) throw new Error('后台响应不是有效 JSON');
            return {};
        });
        if (response.status === 409 && data.error === 'window-mismatch') throw windowRejected('本页聊天和后台登记不符，请重新打开聊天', 409);
        const reason = response.status === 503 && data.error === 'core_unavailable' ? data.reason : undefined;
        if (!confirmation && reason !== 'forward_timeout' && observeIf()) backendConnection.observe(response.status === 404 && data.error === 'unknown_chat' ? 200 : response.status);
        if (!response.ok) throw Object.assign(new Error(data.error || String(response.status)), { status: response.status, code: data.error === 'window-mismatch' ? undefined : data.error, reason });
        if (route === 'status' && data.enabled === false && requestEpoch === state.epoch && body.chatKey === state.chatKey) {
            invalidatePermission();
            if (state.autoRecovery) invalidateAutoRecovery();
        }
        ok = true;
        return data;
    } catch (error) {
        const original = error.code === 'window-mismatch' && (typeof keep === 'function' ? keep() : keep);
        if (original) await copyTextPopup('原文可复制', original, error.message);
        if (error.kind === 'network' && !background && !confirmation && observeIf()) backendConnection.observe(0);
        throw error;
    }
    finally {
        if (editing) state.rosterPending--;
        if (!confirmation) tick(`后台:${route}`, performance.now() - t0, ok ? '' : '失败');
    }
}

const state = { epoch: 0, chatKey: null, syncing: false, dirty: false, timer: null, status: null, plan: null, planTimer: null, collapsed: null, note: '', door: { items: [], lit: null }, guide: { open: false, items: [] }, remote: null, entering: new Map() };
Object.assign(state, { rosterMutation: 0, rosterPending: 0 });

// ---------- T070 新加的数值（用户 10/25：决定过的数值要报；回执"新加的数值"一节逐条列） ----------
// 单聊门上"某人该来了"那条提示停留多久（毫秒）。话比较长（带怎么转群聊），比现有 8000 稍长
const SOLO_DOOR_TOAST_MS = 10000;
// 单聊门上弹过的提示记几件（聊天元数据 rpeDoorNoticed）：只留最近这么多，免得元数据越攒越大；超出的最早那几件万一又挂上门会再弹一次
const DOOR_NOTICE_KEEP = 200;
// 拉人进群攒一小会儿再一起处理（毫秒）：玩家在群面板连着点好几个人，ST 每点一次发一次 GROUP_UPDATED；最后一次点完这么久没再点才处理
const ARRIVAL_BATCH_MS = 1500;
// 拉人进群／取消静音那条合并提示停留多久（毫秒）：好几行（谁在场、谁静音、各自看不见几条），比现有 8000 稍长
const ARRIVAL_TOAST_MS = 12000;

// 不依赖打开聊天：短暂启动失败先等两分钟，404 则直接告诉玩家插件没加载。
export function createBackendConnection({ request, now = Date.now, schedule = setTimeout, cancel = clearTimeout, changed = () => {} }) {
    let kind = 'starting', since = null, timer = null, probe = null, revision = 0;
    const view = () => ({ kind, backendDown: kind === 'missing' || kind === 'down' });
    const stop = () => { if (timer !== null) cancel(timer); timer = null; };
    const observe = status => {
        if (status >= 200 && status < 500 && status !== 404) { revision++; kind = 'healthy'; since = null; stop(); }
        else if (status === 404) { revision++; kind = 'missing'; since = null; stop(); }
        else {
            revision++; since ??= now(); kind = now() - since >= 120000 ? 'down' : 'starting';
            if (kind === 'down') stop();
            else if (timer === null) timer = schedule(() => { timer = null; void check(); }, 5000);
        }
        changed(view()); return view();
    };
    const check = async (reset = false, current = () => true) => {
        if (!probe) {
            if (reset) { stop(); since = null; kind = 'starting'; changed(view()); }
            probe = {
                revision,
                result: (async () => {
                    try { return await request(); }
                    catch { return 0; }
                })().finally(() => { probe = null; }),
            };
        }
        const pending = probe, status = await pending.result;
        if (current() && pending.revision === revision) observe(status === 404 || status >= 200 && status < 300 ? status : 0);
        return status;
    };
    return { observe, check, view, stop };
}
const backendConnection = createBackendConnection({
    request: async () => (await fetch('/api/plugins/rp-emergence/health', { cache: 'no-store', signal: AbortSignal.timeout(6000) })).status,
    changed: status => backendChanged(status),
});

function backendChanged(status) {
    const previous = state.backendStatus;
    state.backendStatus = status.kind; state.backendDown = status.backendDown;
    setStage(state, 'connection', status.kind === 'healthy' ? '成功' : status.kind === 'starting' ? '检查中' : '不可用');
    if (status.kind === 'healthy') state.backendRestart = false;
    if (previous !== 'healthy' && status.kind === 'healthy' && state.manualReconnect?.epoch !== state.epoch
        && state.openEpoch === state.epoch && !state.opened && ctx().chatMetadata?.rp_emergence?.chatKey) {
        if(state.openFlight?.epoch===state.epoch)state.recoveryRequested=state.epoch;
        else void reconnect();
    }
    render();
}

const escapeHtml = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------- 耗时（方案 自动进离场与调度 第四节"先量再改"；用户 10/16："扩展加载、拉人进、叩门等都很慢"）----------
// 每一步花了多久都记一笔（最近 300 笔）：后台请求按路由、同步、生成、拉人、开区间、那一格。面板"这一轮各步耗时"看；window.rpeTimings 也能读
const timings = [];
globalThis.rpeTimings = timings;
function tick(what, ms, note = '') {
    timings.push({ at: Date.now(), what, ms: Math.round(ms), note: String(note ?? '').slice(0, 60) });
    if (timings.length > 300) timings.splice(0, timings.length - 300);
}
async function showTimings() {
    let server = null;
    try { server = await api('timings', {}); } catch {}
    const rows = timings.slice(-60).reverse();
    const sum = new Map();
    for (const t of timings) { const s = sum.get(t.what) ?? { n: 0, ms: 0, max: 0 }; s.n++; s.ms += t.ms; s.max = Math.max(s.max, t.ms); sum.set(t.what, s); }
    const fmt = ms => (ms >= 1000 ? (ms / 1000).toFixed(1) + ' 秒' : Math.round(ms) + ' 毫秒');
    const html = `<h3>这一轮各步耗时</h3>
        <p><small>扩展这边：每一步从发起到拿到结果（含后台算的时间和等前面请求的时间）。后台那边：每个请求后台自己算了多久。两边一比就知道慢在算、还是慢在排队。</small></p>
        <h4>扩展：按步汇总</h4><table class="responsiveTable"><tr><th>步</th><th>次数</th><th>平均</th><th>最慢</th></tr>
        ${[...sum.entries()].sort((a, b) => b[1].ms - a[1].ms).map(([k, s]) => `<tr><td>${escapeHtml(k)}</td><td>${s.n}</td><td>${fmt(s.ms / s.n)}</td><td>${fmt(s.max)}</td></tr>`).join('')}</table>
        <h4>后台：按请求汇总</h4><table class="responsiveTable"><tr><th>请求</th><th>次数</th><th>平均</th><th>最慢</th></tr>
        ${(server?.byRoute ?? []).map(r => `<tr><td>${escapeHtml(r.route)}</td><td>${r.n}</td><td>${fmt(r.avg)}</td><td>${fmt(r.max)}</td></tr>`).join('') || '<tr><td colspan="4">后台没答</td></tr>'}</table>
        <h4>扩展：最近 60 笔</h4><table class="responsiveTable"><tr><th>时间</th><th>步</th><th>耗时</th><th>备注</th></tr>
        ${rows.map(t => `<tr><td>${new Date(t.at).toLocaleTimeString()}</td><td>${escapeHtml(t.what)}</td><td>${fmt(t.ms)}</td><td>${escapeHtml(t.note)}</td></tr>`).join('')}</table>`;
    await ctx().callGenericPopup(html, ctx().POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true });
}

// 记账进度：开着且还有待记的，就隔一会儿刷新一次。
async function refreshPlan() {
    clearTimeout(state.planTimer);
    if (!state.chatKey) return;
    const epoch = state.epoch;
    const choiceCheck = requestChoiceForExtractPlan();
    try {
        const plan = await api('extract-plan', { chatKey: state.chatKey });
        if (epoch !== state.epoch) return;
        state.plan = plan; state.dailyBudget = plan.dailyBudgetUsd;
        if (choiceCheck) void refreshRequestChoicesAfterExtract(choiceCheck, plan);
        if (plan.enabled && plan.pendingMessages > 0) state.planTimer = setTimeout(refreshPlan, 10000);
    } catch { state.plan = null; }
    render();
}

// 单聊（T070）：不管自动进离场开没开都取门——单聊里不叩门，到时候了的人只能挂在门上、弹一次提示；群聊照旧（自动进离场开着时不取）
async function refreshDoor(valid) {
    const solo = !currentGroup(ctx());
    if (!state.chatKey || !settings().enabled || (!solo && auto.on !== false)) { state.door = { items: [], lit: null }; render(); return; }
    const c = ctx(), present = presentNames(c).filter(n => n !== c.name1);
    const recentUser = [...(c.chat ?? [])].reverse().find(m => m.is_user && !(m.is_system || m.extra?.rp_dm || m.extra?.rp_dm_unseen))?.mes ?? '';
    const chatKey = state.chatKey;
    try {
        const r = await api('door', { chatKey: state.chatKey, present, recentUser });
        if (typeof valid === 'function' && !valid()) return;
        if (state.chatKey) { state.door = r; if (solo && state.chatKey === chatKey) noticeSoloDoor(r.items ?? [], r.lit); }
    } catch { if (typeof valid === 'function' && !valid()) return;
        state.door = { items: [], lit: null }; }
    render();
}
// 单聊门上某人第一次到时候了：弹一次提示；同一件只弹一次，记在聊天元数据里（换页面不重复弹）
function noticeSoloDoor(items, lit) {
    const c = ctx(), meta = c.chatMetadata;
    if (!meta || currentGroup(c) || !lit?.who) return;
    const seen = Array.isArray(meta.rpeDoorNoticed) ? meta.rpeDoorNoticed : [];
    const fresh = freshDoorNotices(items.filter(item => item.who === lit.who), seen);
    if (!fresh.length) return;
    meta.rpeDoorNoticed = [...seen, ...fresh.map(x => x.key)].slice(-DOOR_NOTICE_KEEP);
    c.saveMetadata?.()?.catch?.(() => {});
    for (const { item } of fresh) globalThis.toastr?.info(soloDoorToast(item), 'RP：幕后', { timeOut: SOLO_DOOR_TOAST_MS });
}

// ---------- 「接下来」路标卡（T074）：停住时自动弹一次，输入框旁常驻按钮随时点开。卡不是聊天消息，不写进 chat、不进提示词 ----------
// 点一条只把那句填进输入框（括号包着，玩家能改），不自动发送；顺手记一笔玩家选了什么
async function askGuide(manual) {
    if (!state.chatKey || !settings().enabled) { state.guide = { open: false, items: [] }; render(); return; }
    const chatKey = state.chatKey, epoch = state.epoch;
    const present = presentNames(ctx()).filter(n => n !== ctx().name1);
    try {
        const r = await api('guide', { chatKey, present, manual: !!manual });
        if (epoch !== state.epoch || state.chatKey !== chatKey) return;
        if (manual) state.guide = { open: true, items: r.items ?? [] };
        else if (r.show) state.guide = { open: true, items: r.items ?? [] };
    } catch { if (manual) globalThis.toastr?.info('后台暂时连不上，路标卡拿不到。', 'RP：幕后'); }
    render();
}
function guidePick(button) {
    const box = document.querySelector('#send_textarea');
    if (box) { box.value = button.dataset.fill ?? ''; box.dispatchEvent(new Event('input', { bubbles: true })); box.focus(); }
    const offered = (state.guide.items ?? []).map(i => i.text);
    if (state.chatKey) api('guide-pick', { chatKey: state.chatKey, picked: button.dataset.text ?? '', offered, kind: button.dataset.kind === 'skip' ? 'skip' : 'sign' }).catch(() => {});
    state.guide = { open: false, items: [] }; render();
}
function guideWrite() {
    if (state.chatKey) api('guide-pick', { chatKey: state.chatKey, picked: '', offered: (state.guide.items ?? []).map(i => i.text), kind: 'write' }).catch(() => {});
    state.guide = { open: false, items: [] }; render();
    document.querySelector('#send_textarea')?.focus();
}

const TYPE_ORDER = ['改变', '想法', '了结', '钱', '关系', '说', '心里', '做', '时间'];
async function showRecords(rejected = false) {
    const { records } = await api('records', { chatKey: state.chatKey, rejected });
    const rows = records.map(r => {
        // 对账：被后面的账改掉的划线（以后不算数）；问了、要了有答复的标"已答"
        const gone = r.superseded_by ? `〔第 ${r.superseded_by.pos} 条改掉了〕` : '';
        const extra = [r.lasting && '一直算数', r.duration && `持续：${r.duration}`, r.elapsed && `过了：${r.elapsed}`, r.tense, r.todo && (r.closed_by ? `待办（第 ${r.closed_by.pos} 条答了）` : '待办'), r.fabricated && '对外编的说法', r.reason && `被拦原因：${r.reason}`].filter(Boolean).join(' · ');
        return `<div style="margin:.6em 0;padding:.4em .6em;border-left:3px solid var(--SmartThemeQuoteColor,#888)${gone ? ';opacity:.6' : ''}">
            <div><b>#${r.pos}</b> 〔${escapeHtml(r.type)}〕${gone ? `<s>${escapeHtml(r.text)}</s> ${gone}` : escapeHtml(r.text)}</div>
            <div style="opacity:.85">${r.quotes.map(q => `「${escapeHtml(q)}」`).join(' ')}</div>
            <small style="opacity:.7">${escapeHtml(r.holder_name ?? r.holder)}的说法 · 在场：${escapeHtml(r.audience.join('、'))}${extra ? ' · ' + escapeHtml(extra) : ''}</small></div>`;
    });
    const counts = TYPE_ORDER.map(t => `${t} ${records.filter(r => r.type === t).length}`).join(' · ');
    const html = `<h3>${rejected ? '被拦下的记录' : '后台记住了什么'}（${records.length} 条）</h3><p><small>${counts}</small></p>${rows.join('') || '<p>还没有。</p>'}`;
    await ctx().callGenericPopup(html, ctx().POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true });
}

// 场次摘要（N-284）：一场一段经过，以后被问起"那天都干了什么"照这个说，只给当时在场的人。能改；还没写到的可以现在补写（便宜模型，一场一两美分以内）。
async function showEpisodes(run = false) {
    const c = ctx();
    const origin = editOrigin();
    const r = await api('episodes', { chatKey: state.chatKey, ...(run ? { run: true } : {}) }, run ? 300000 : 30000);
    const box = document.createElement('div');
    const upto = r.episodes.length ? r.episodes.at(-1).to + 1 : 0;
    box.innerHTML = `<h3>剧情总览（${r.episodes.length} 场）</h3>
        <p><small>后台照原文分场写的经过：以后角色被问起"昨晚""那天"干了什么，就照这个说；只给当时在场的人。那段里删了、改了哪条，这一场作废、重写。
        你改了点"保存"，那几条消息不变就一直用你改的。写到第 ${upto} 条，共 ${r.total} 条（最近几条等一场收尾再写）。</small></p>
        ${r.ran ? `<p><small>${r.ran.off ? '场次摘要没开，或者"兴头（看场面）"那一档没配钥匙。' : `刚补写了 ${r.ran.written} 场。`}</small></p>` : ''}`
        + (r.episodes.map(e => `<div style="margin:.7em 0" data-ep="${e.id}">
            <div><b>#${e.from}～#${e.to}</b> ${escapeHtml(e.when)}${e.place ? ` · ${escapeHtml(e.place)}` : ''} <small style="opacity:.75">在场：${escapeHtml(e.present.join('、'))}${e.edited ? ' · 你改过' : ''}</small></div>
            <textarea class="text_pole" rows="4" style="width:100%" data-old="${escapeHtml(e.text)}">${escapeHtml(e.text)}</textarea></div>`).join('') || '<p>还没有。</p>');
    const res = await c.callGenericPopup(box, c.POPUP_TYPE.CONFIRM, '', { wide: true, large: true, allowVerticalScrolling: true, okButton: '保存', cancelButton: '关闭',
        customButtons: [{ text: '现在补写', result: c.POPUP_RESULT.CUSTOM1 }] });
    if (res === c.POPUP_RESULT.CUSTOM1 && !sameEdit(origin)) return;
    if (res === c.POPUP_RESULT.CUSTOM1) { globalThis.toastr?.info('在补写，大概几十秒。', 'RP：幕后'); return showEpisodes(true); }
    if (!res) return;
    const changed = [...box.querySelectorAll('[data-ep]')].map(d => ({ id: Number(d.dataset.ep), el: d.querySelector('textarea') })).filter(x => x.el.value.trim() && x.el.value !== x.el.dataset.old);
    for (const [i, x] of changed.entries())
        await api('episode-edit', { chatKey: origin.chatKey, id: x.id, text: x.el.value.trim() }, undefined,
            { origin, keep: () => changed.slice(i).map(({ id, el }) => '#' + id + '\n' + el.value).join('\n\n') });
    if (changed.length) globalThis.toastr?.success(`改了 ${changed.length} 场。`, 'RP：幕后');
}

// 名册：这个局里每个人算哪一档，还没出场的人什么情况下会找上门（钩子）。
const ROLE_NOTES = { 主要: '一直在场；你不在的日子里照样过', 常联系: '会主动关心、有事会来找', 路过: '只在被找时回应，不主动关心', 新面孔: '没有卡、这一局里新长出来的人（规划要用的，或每条总结里反复出现的）：能牵头、会来找、有亲疏', 可能登场: '还没出场；写了钩子才会找上门', 不用: '不属于这个故事，或是旧版本' };
async function editCast() {
    const chatKey = state.chatKey, { roles, cast } = await api('cast', { chatKey });
    const box = document.createElement('div');
    const order = r => roles.indexOf(r.role);
    const near = e => e.closeness ? `${e.closeness.level} ${e.closeness.score}` : '';
    const row = e => `
        <div style="display:flex;flex-wrap:wrap;gap:.5em;align-items:center;margin:.35em 0" data-avatar="${escapeHtml(e.avatar)}">
          <span style="flex:0 0 11em;overflow-wrap:anywhere">${escapeHtml(e.name)}</span>
          <select class="text_pole" data-field="role" style="flex:0 0 7em">${roles.map(r => `<option${r === e.role ? ' selected' : ''}>${r}</option>`).join('')}</select>
          <select class="text_pole" data-field="gender" title="性别">${['', '男', '女'].map(g => `<option value="${g}"${(e.gender ?? '') === g ? ' selected' : ''}>${g || '不写'}</option>`).join('')}</select>
          <select class="text_pole" data-field="bond" style="flex:0 0 4.5em" title="基础亲疏">${['', 0, 1, 2, 3, 4, 5].map(v => `<option value="${v}"${String(e.bond ?? '') === String(v) ? ' selected' : ''}>${v === '' ? '默认' : v}</option>`).join('')}</select>
          <small style="flex:0 0 6em;opacity:.8">${escapeHtml(near(e))}</small>
          <input class="text_pole" data-field="hook" style="flex:1" placeholder="钩子（可空）：什么情况下会来找" value="${escapeHtml(e.hook ?? '')}">
          <label style="flex:0 0 auto"><input type="checkbox" data-field="priority"${e.priority ? ' checked' : ''}> 优先</label>
          ${String(e.avatar).startsWith('face:') ? `<label><input type="checkbox" data-field="group"${e.群体 ? ' checked' : ''}> 一群人</label>` : ''}
          ${e.promote ? `<small data-promotion>戏份多了，要不要给 TA 建张卡？ <button type="button" class="menu_button" data-dismiss-promotion="${escapeHtml(e.avatar)}" title="忽略这次建卡提示，建议确认不需要再点。">不用</button></small>` : ''}
        </div>
        <div style="margin:0 0 .6em 11.5em" data-interests="${escapeHtml(e.avatar)}">
          <textarea class="text_pole" data-field="interests" rows="2" style="width:100%;font-size:.9em" placeholder="兴趣和习惯（读卡写的，可改；空着＝还没读或卡里没写）">${escapeHtml(e.interests ?? '')}</textarea>
        </div>`;
    const sorted = [...cast].sort((a, b) => order(a) - order(b) || (b.closeness?.score ?? 0) - (a.closeness?.score ?? 0) || a.name.localeCompare(b.name));
    const groups = rosterGroups(sorted);
    box.innerHTML = '<h3>名册</h3><details><summary>档位与亲疏说明</summary>' + roles.map(r => '<p><b>' + r + '</b>：' + (ROLE_NOTES[r] ?? '') + '</p>').join('') + '<small>基础亲疏加上聊天里的来往和关系变化，每次打开现算。</small></details>'
        + '<h4>有卡的</h4>' + (groups.cards.map(row).join('') || '<small>没有</small>')
        + '<h4>没卡的（旁白演）</h4>' + (groups.faces.map(row).join('') || '<small>没有</small>')
        + '<details><summary>其他卡 · ' + groups.other.length + '（不在这一局，默认不用）</summary><small>不列进场面纠正、不会被规划叫出来；改档位就拉进这一局。</small>' + groups.other.map(row).join('') + '</details>';
    box.addEventListener('click', async event => {
        const button = event.target.closest('[data-dismiss-promotion]');
        if (!button) return;
        try { await api('cast', { chatKey: state.chatKey, dismissPromotion: button.dataset.dismissPromotion }); button.closest('[data-promotion]').remove(); }
        catch (error) { globalThis.toastr?.error(error.message); }
    });
    const ok = await ctx().callGenericPopup(box, ctx().POPUP_TYPE.CONFIRM, '', { wide: true, large: true, allowVerticalScrolling: true, okButton: '保存', cancelButton: '取消' });
    if (!ok) return;
    const interestsOf = avatar => [...box.querySelectorAll('[data-interests]')].find(x => x.dataset.interests === avatar)?.querySelector('textarea')?.value ?? '';
    const set = [...box.querySelectorAll('[data-avatar]')].map(row => ({
        avatar: row.dataset.avatar, gender: row.querySelector('[data-field="gender"]').value, role: row.querySelector('[data-field="role"]').value, hook: row.querySelector('[data-field="hook"]').value,
        priority: row.querySelector('[data-field="priority"]').checked, bond: row.querySelector('[data-field="bond"]').value,
        群体: row.querySelector('[data-field="group"]')?.checked,
    })).map(e => { const old = cast.find(c => c.avatar === e.avatar); const text = interestsOf(e.avatar); return old && text.trim() !== (old.interests ?? '').trim() ? { ...e, interests: text } : e; })
        .filter(e => { const old = cast.find(c => c.avatar === e.avatar); return old && ('interests' in e || (old.gender ?? '') !== e.gender || old.role !== e.role || (old.hook ?? '') !== e.hook || !!old.priority !== e.priority || !!old.群体 !== !!e.群体 || String(old.bond ?? '') !== e.bond); });
    if (set.length) await api('cast', { chatKey, set }, undefined, { keep: () => set.map(({ avatar, interests, hook, ...fields }) => [avatar, JSON.stringify(fields), hook, interests].join('\n')).join('\n\n') });
}

// 账本：谁欠谁、按期给的、谈着的价、最近的进出（只算记录里写明金额的）。
async function showLedger() {
    const l = await api('ledger', { chatKey: state.chatKey });
    const money = n => `${Number(n).toLocaleString('en-US')}${l.currency ? ' ' + escapeHtml(l.currency) : ''}`;
    const who = r => `${escapeHtml(r.from)} → ${escapeHtml(r.to)}`;
    const block = (title, rows, line) => rows.length ? `<h4>${title}</h4>${rows.map(r => `<div style="margin:.3em 0"><b>${line(r)}</b> <small style="opacity:.75">#${r.pos} ${escapeHtml(r.text)}</small></div>`).join('')}` : '';
    const html = `<h3>账本</h3><p><small>只算记录里写明金额的；报价不算成交，说定不算付了。</small></p>`
        + ((l.left ?? []).length ? `<h4>手上还剩多少</h4>${l.left.map(t => `<div style="margin:.3em 0">${escapeHtml(t)}</div>`).join('')}` : '<p><small>开局单"钱"那一格写上开场时谁手上有多少，这里就能算出现在还剩多少。</small></p>')
        + block('欠着的', l.debts, r => `${who(r)} ${money(r.left ?? r.amount)}`)
        + block('说定了的（含按期给的）', l.deals, r => `${who(r)} ${money(r.amount)}${r.every ? ' · ' + escapeHtml(r.every) : ''}`)
        + block('开过价、还没成的', l.quotes, r => `${who(r)} ${money(r.amount)}`)
        + block('进出', l.moves.slice(-12).reverse(), r => `${who(r)} ${money(r.amount)} · ${escapeHtml(r.stage)}`)
        + (l.debts.length + l.deals.length + l.quotes.length + l.moves.length ? '' : '<p>还没有写明金额的钱的事。</p>');
    await ctx().callGenericPopup(html, ctx().POPUP_TYPE.TEXT, '', { wide: true, allowVerticalScrolling: true });
}

async function showEventCorrections() {
    const c = ctx(), origin = editOrigin(), { epoch } = state;
    const current = () => epoch === state.epoch && sameEdit(origin) && localHead(c) && statusActive(c) && !state.leaveWindow?.changes;
    if (!current() || state.eventCorrectionsPanel) return;
    const root = document.createElement('div');
    root.id = 'rpe-event-corrections';
    const panel = mountEventCorrections(root, {
        current,
        ready: () => panelMessageIdle() && requestChoiceSynced(ctx()),
        revision: () => state.panelMessageChange ?? 0,
        request: eventCorrection => api('records', { chatKey: origin.chatKey, eventCorrection }, undefined, { origin, observeIf: current }),
    });
    state.eventCorrectionsPanel = panel;
    try {
        void panel.refresh();
        await c.callGenericPopup(root, c.POPUP_TYPE.TEXT, '', { wide: true, allowVerticalScrolling: true, okButton: '关闭' });
    } finally {
        panel.dispose();
        state.eventCorrectionsPanel = null;
    }
}

function pendingResultHtml(result) {
    if (!result) return '';
    const floor = pos => Number.isSafeInteger(pos) && pos >= 0 ? ` #${pos} 楼` : '';
    const schedule = [
        result.stagedAt != null ? `场记有递出痕迹${floor(result.stagedAt)}` : '',
        result.markedUsed ? '调度标为已用' : '',
        result.responseStagedAt != null ? `应答分项有场记痕迹${floor(result.responseStagedAt)}` : '',
    ].filter(Boolean).join(' · ');
    const choices = (result.choices ?? []).map(c => {
        const decision = c.choice === 'accept' ? '同意了' : c.choice === 'reject' ? '拒绝了' : '';
        const request = c.requestPos == null ? '该' : `${floor(c.requestPos)}的`;
        const order = Number.isSafeInteger(c.order) && c.order > 0 ? `第 ${c.order} 项` : '';
        return decision ? `${decision}${request}${order}请求${c.pos == null ? '' : `（回应在${floor(c.pos)}）`}` : '';
    });
    const legacyRefusals = (result.legacyRefusals ?? []).map(r => {
        // 仍可读取只返回拒绝楼位的较早后台版本。
        const pos = floor(r?.pos ?? r);
        if (r?.requestPos == null) return `有旧记录拒绝关联事项${pos}`;
        const order = r.order == null ? '' : `第 ${r.order} 项`;
        return `有旧记录拒绝了${floor(r.requestPos)}的${order}请求${pos ? `（回应在${pos}）` : ''}`;
    });
    const responses = [
        choices.length || legacyRefusals.length ? '' : ({ accepted: '已同意请求', refused: '已拒绝请求' })[result.response],
        ...choices,
        ...legacyRefusals,
    ].filter(Boolean).join(' · ');
    const lines = [
        ['调度', schedule],
        ['正文呈现', result.shown ? `已核实呈现${floor(result.shown.pos)}` : ''],
        ['明确回应', responses],
        ['实际结果', result.completed ? `已办完${floor(result.completed.pos)}` : ''],
    ];
    return lines.filter(([, text]) => text).map(([label, text]) =>
        `<br><small><b>${label}</b> ${escapeHtml(text)}</small>`).join('');
}

async function showPending() {
    const origin = editOrigin(), { epoch } = state;
    const r = await api('pending', { chatKey: origin.chatKey });
    if (state.epoch !== epoch || !sameEdit(origin)) return;
    const order = ['排着', '到了', '过了时候', '等着', '递过', '用上了', '办了', '改了', '黄了', '过去了', '沉了', '过期了', '撤了', '失效'];
    const groups = new Map(order.map(status => [status, []]));
    for (const item of r.items ?? []) (groups.get(item.status) ?? groups.get('排着')).push(item);
    const labelOf = status => ({ 递过: '场记递出记录', 用上了: '已处理的候选', 撤了: '已撤出调度' })[status] ?? status;
    const html = `<h3>约定历史</h3>${order.map(status => {
        const rows = groups.get(status);
        if (!rows.length) return '';
        const label = labelOf(status);
        const body = rows.map(x => `<div style="margin:.35em 0"><b>${escapeHtml(x.kind)} · ${escapeHtml(labelOf(x.status))} @第${escapeHtml(x.statusAt ?? x.since)}条</b> ${escapeHtml(x.text)}${x.why ? ` <small style="opacity:.75">${escapeHtml(x.why)}</small>` : ''}${pendingResultHtml(x.eventResult)}</div>`).join('');
        return ['办了', '改了', '黄了', '过去了', '沉了', '过期了', '撤了', '失效'].includes(status) ? `<details><summary>${label}（${rows.length}）</summary>${body}</details>` : `<h4>${label}</h4>${body}`;
    }).join('') || '<p>还没有。</p>'}`;
    await ctx().callGenericPopup(html, ctx().POPUP_TYPE.TEXT, '', { wide: true, allowVerticalScrolling: true });
}

export function glanceHtml(glance) {
    const groups = [['concern', '牵挂着'], ['open', '没了结'], ['changed', '最近变了']];
    const sections = groups.map(([key, title]) => {
        const rows = glance?.[key] ?? [];
        if (!rows.length) return '';
        return `<section><h4>${title}</h4>${rows.map(r => `<div style="margin:.4em 0">${r.rumor ? '（听说）' : `<b>${escapeHtml(r.kind)} · ${escapeHtml(r.status)}</b> `}${escapeHtml(r.text)}${r.when ? ` <small>${escapeHtml(r.when)}</small>` : ''}</div>`).join('')}</section>`;
    }).join('');
    return `<small>只列你知道的；没记下的不显示。</small>${sections || '<p>还没有记下能看的。</p>'}`;
}

// 后台给的一句不剧透的提示（比如剧情转向、重新规划了）：蓝色轻提示，每条只提示一次（记在本机，刷新页面也不重复）。
// 规划那一栏的一行（T173）：生效那一份写了几件、收下几件、没收的按原因各几件；数据是后台 planning.funnel
export function planFunnelLine(f, esc) {
    if (!f) return '';
    const dropped = (f.reasons ?? []).reduce((n, [, c]) => n + c, 0);
    const parts = [`第 ${esc(String(f.planNumber ?? '？'))} 份：写了 ${f.written} 件，收下 ${f.kept} 件`];
    if (dropped) parts[0] += `，没收 ${dropped} 件（${f.reasons.map(([why, c]) => `${esc(why)} ${c} 件`).join('、')}）`;
    if (f.warnings) parts.push(`规整记了 ${f.warnings} 笔`);
    if (f.handover) parts.push(`新规划接手、未作答的旧件 ${f.handover} 件`);
    if (f.vetoed) parts.push(`核验否决 ${f.vetoed} 件`);
    return `<p data-role="plan-funnel">${parts.join('；')}</p>`;
}
export function planAttemptsHtml(planning, esc) {
    const entries = { auto: '自动', button: '按钮', supplement: '补规划', handoff: '外援交回', repair: '修格式' };
    const sources = { auto: '自动触发', 'auto-retry': '外援自动重试', 'behind-reroll': '幕后：重新规划', 'pending-reroll': '待处理：重新规划', 'next-node': '要下一个节点的规划', 'panel-repair': '修格式按钮', 'handoff-retry': '外援：再试一次', handoff: '外援交回', button: '旧按钮记录（来源未细分）', repair: '修格式', supplement: '补规划' };
    const failures = { timeout: '上游超时', connection: '连接断了', empty: '模型没返回正文', filtered: '内容被上游拦了', overloaded: '上游过载', truncated: '写一半断了', bad_answer: '格式坏了', unavailable: '线路未配置或到了花费上限', late: '迟到作废' };
    const kinds = { thinking: '想的吃光了', limit: '写到上限还没写完', format: '格式待修', cut: '写一半断了' };
    const timings = a => (a.requestTimings ?? []).map((r, i) => {
        const seconds = at => Number.isFinite(at) && Number.isFinite(r.sentAt) ? ((at - r.sentAt) / 1000).toFixed(1) + ' 秒' : '未收到';
        const why = { complete: '正常读完', error: '出错', retry: '内部重发' };
        return '<div><small>请求 ' + (i + 1) + ' · 发出 ' + esc(new Date(r.sentAt).toISOString()) + '<br>响应头 ' + seconds(r.headersAt) + ' · 首数据 ' + seconds(r.firstDataAt) + ' · 首字 ' + seconds(r.firstTextAt) + '<br>末数据 ' + seconds(r.lastDataAt) + ' · ' + (r.endReason === 'error' ? '断在 ' : '结束 ') + (r.endedAt === null ? '进行中' : seconds(r.endedAt)) + ' · 原因 ' + esc([r.errorCode ?? why[r.endReason] ?? '进行中', r.httpStatus ? 'HTTP ' + r.httpStatus : '', r.finishReason].filter(Boolean).join(' / ')) + ' · 收到 ' + (Number(r.receivedBytes) || 0) + ' 字节</small></div>';
    }).join('') || '旧记录无时间点';
    const rows = (planning?.attempts ?? []).map(a => `<tr><td>${esc(a.attemptId)}<br>规划 ${esc(String(a.planId))}</td><td>${esc(sources[a.source] ?? entries[a.entry] ?? a.entry)}</td><td>${esc(a.model ?? '未知')}<br>思考${a.thinks ? '开' : '关'}</td><td>${a.briefChars} / ${a.outputChars}</td><td>${(a.ms / 1000).toFixed(1)} 秒</td><td>${esc(a.stage)}<br>${esc(a.actionSource === 'panel-abandon' ? a.status + '（放弃按钮已放弃）' : a.status)}</td><td>${esc(a.finishReason ?? '未知')}</td><td>${esc(failures[a.failure] ?? a.failure ?? '无')}</td><td>${a.internalRetries}</td><td>${timings(a)}</td><td>${esc(kinds[a.partialKind] ?? '')}${a.hasPartial ? `<button type="button" class="menu_button" data-plan-partial="${esc(a.attemptId)}" title="只读查看已保存半截，建议规划失败时查。">看半截全文</button>` : ''}${a.repaired ? ' · 自动修过格式' : ''}</td></tr>`).join('');
    const beatWait = planning?.beatWait ? `<p>补拍等待（${esc(planning.beatWait)}）</p>` : '';
    return `<h3>最近 20 次规划尝试</h3>${(planning?.funnelHtml ?? '')}${beatWait}<p><small>每行是一次逻辑尝试，内部重发另计次数；正文只在本机数据库里；有半截的可以点开看。</small></p><table><thead><tr><th>尝试 / 规划</th><th>入口</th><th>型号 / 思考</th><th>简报 / 输出字数</th><th>耗时</th><th>阶段 / 状态</th><th>结束原因</th><th>失败类别</th><th>内部重发</th><th>请求时间线</th><th>半截与格式</th></tr></thead><tbody>${rows || '<tr><td colspan="11">还没有记录</td></tr>'}</tbody></table>`;
}
export function planStatusText(ps, planning) {
    if (!ps) return '';
    if (ps.playReason) return ps.playReason + '，规划已停';
    if (ps.provider === 'off') return '规划关着';
    return [planning?.summary ?? '暂时没有规划', `口袋 ${ps.counts?.pocket ?? 0} 件`, `等着 ${ps.counts?.waiting ?? 0} 件`, planning?.message, planning?.repairAvailable ? planning.repairReason : ''].filter(Boolean).join(' · ');
}
export function planSupplyHtml(rows, esc) {
    const wording = { 未核: '还缺出场所需的信息', 未到: '还没到出场的时候', 不适用: '眼下这个场面用不上',
        让路: '先等别的事过去', 可用: '等合适的时候带进戏里', 待应答: '已经露面，在等回应', 退出: '这件事已经排不上了' };
    return (rows ?? []).map(row => `<li>${esc(row.title)} · ${esc(row.reason ?? wording[row.kind])}</li>`).join('');
}
export function planRevealHtml(p, esc, start = null) {
    const ended = new Set(['void','expired','sunk','sunk_told','used']);
    const current = (p.menu ?? []).filter(m => !ended.has(m.status)), old = (p.menu ?? []).filter(m => ended.has(m.status));
    const statuses = { waiting: '还没放出来', pocket: '在口袋里', shown: '拿出来了', kept: '留下了', used: '用上了', sunk: '沉底了', sunk_told: '沉底了', void: '不成立了，撤了', expired: '没赶上，过期了' };
    const opening = /^(\d{1,5})-(\d{1,2})-(\d{1,2})$/.exec(start?.日期?.trim());
    const unit = start?.尺度?.单位;
    const dateAt = offset => {
        if (!opening || !Number.isInteger(offset)) return '';
        const [, y, month, d] = opening.map(Number);
        if (month < 1 || month > 12 || d < 1 || d > 31) return '';
        if (unit === '年') return `${y + offset}年`;
        if (unit === '月') {
            const monthIndex = y * 12 + month - 1 + offset;
            return `${Math.floor(monthIndex / 12)}年${((monthIndex % 12) + 12) % 12 + 1}月`;
        }
        const days = unit === '小时' ? Math.floor(offset / 24) : offset;
        if (start.纪年?.length) {
            const serial = (y * 12 + month - 1) * 30 + Math.min(d, 30) - 1 + days;
            return `${Math.floor(serial / 360)}年${((Math.floor(serial / 30) % 12) + 12) % 12 + 1}月${((serial % 30) + 30) % 30 + 1}日`;
        }
        const date = new Date(0);
        date.setUTCFullYear(y, month - 1, d);
        if (date.getUTCMonth() !== month - 1) return '';
        date.setUTCDate(d + days);
        return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
    };
    const ordinal = raw => {
        const value = raw.normalize('NFKC').replaceAll('〇', '零').replaceAll('两', '二');
        if (/^\d+$/.test(value)) return Number(value);
        const digits = '零一二三四五六七八九';
        const units = { 十: 10, 百: 100, 千: 1000 };
        let total = 0, section = 0, digit = 0;
        for (const c of value) {
            if (digits.includes(c)) digit = digits.indexOf(c);
            else if (c === '万') { total += (section + digit || 1) * 10000; section = 0; digit = 0; }
            else { section += (digit || 1) * units[c]; digit = 0; }
        }
        return total + section + digit;
    };
    const when = m => {
        const date = dateAt(m.ready_day);
        if (!date) return `第 ${m.ready_day + 1} 天起`;
        const base = Number.isInteger(start.第几天) && start.第几天 > 0 ? start.第几天 : 1;
        const trigger = String(m.trigger?.time ?? '').replace(/第\s*([\d０-９]+|[零〇一二两三四五六七八九十百千万]+)\s*天(?![后以之])/g, (_, n) => dateAt(ordinal(n) - base));
        if (!trigger) return `${date}起`;
        const sameDay = trigger.startsWith(date) ? trigger.slice(date.length).trim() : trigger;
        if (!sameDay || /^(?:早上|上午|中午|下午|傍晚|晚上|深夜|凌晨)$/.test(sameDay)) return `${date}${sameDay}起`;
        return `${date}起，触发时间 ${trigger}`;
    };
    const row = m => `<div style="margin:.5em 0"><b>${esc(m.who)}「${esc(m.title)}」</b> <small>（第 ${esc(String(m.planNumber ?? '？'))} 份${m.currentPlan ? '，当前生效' : ''}；${esc(statuses[m.status] ?? m.status)}，${esc(when(m))}${m.after_title ? `，在「${esc(m.after_title)}」之后` : ''}）</small><br>露面：${esc(m.surface)}<br>应答：${esc(m.respond)}<br>沉底：${esc(m.sink ?? '')}${m.know ? `<br><small>知情：${esc(m.know)}</small>` : ''}</div>`;
    const lines = [...new Set(current.map(m => m.line ?? ''))];
    const rows = lines.map(l => `${l ? `<h4>${esc(l)}</h4>` : ''}${current.filter(m => (m.line ?? '') === l).map(row).join('')}`).join('');
    const n = p.node, head = n ? [n.局面 && `<p><b>局面</b>：${esc(n.局面)}</p>`, `<p><b>这个节点</b>：${esc(n.目标 || p.goal || '')}${n.跨度 ? `（大概${esc(n.跨度)}）` : ''}</p>`, (n.算成 || n.落空) && `<p><small>算成：${esc(n.算成 || '—')}；落空：${esc(n.落空 || '—')}</small></p>`, n.线?.length && `<p>${n.线.map(l => `<b>${esc(l.名)}</b>：${esc(l.走向)}`).join('<br>')}</p>`, n.往后?.length && `<p><small>往后：${n.往后.map(esc).join('；')}</small></p>`].filter(Boolean).join('') : `<p>${esc(p.goal ?? '（还没有）')}</p>`;
    const answer = c => !c.处理 ? '没有回答' : `${c.处理}${c.处理 === '不用' || c.是否落实 ? '' : '（采用未落实）'}${c.落在 ? `，落在：${c.落在}` : ''}${c.说明 ? `。${c.说明}` : ''}`;
    const ideas = n?.候选?.length ? `<details><summary>候选资料（${n.候选.length} 条）</summary>${n.候选.map(c => `<div style="margin:.5em 0"><b>${esc(String(c.编号))}. ${esc((c.人物 ?? []).join('、'))}</b><br>设想：${esc(c.设想)}<br>依据：${esc(c.依据)}${c.出处 ? `（出处：${esc(c.出处)}）` : ''}<br>经过：${esc(c.经过)}<br><small>处理：${esc(answer(c))}</small></div>`).join('')}</details>` : '';
    return `<h3>幕后规划</h3><h4>当前</h4>${head}${rows || '<p>当前没有待用的件。</p>'}${ideas}<details><summary>已结束的旧件（${old.length} 件）</summary>${old.map(row).join('')}</details>`;
}
function noticeStory(chatKey, notice, scope = '') {
    if (!notice?.id || !notice.text) return;
    const seenKey = scope ? `${chatKey}:${scope}` : chatKey;
    const key = `rp_emergence_notice:${seenKey}`;
    let seen = null;
    try { seen = globalThis.localStorage?.getItem(key); } catch {}
    if (seen === notice.id || state.noticeSeen?.[seenKey] === notice.id) return;
    state.noticeSeen = { ...(state.noticeSeen ?? {}), [seenKey]: notice.id };
    try { globalThis.localStorage?.setItem(key, notice.id); } catch {}
    globalThis.toastr?.info(notice.text, '', { timeOut: 8000 });
    if (scope === 'secret') state.secretLeakHint = notice.text;
}

// 离开很久回来：后台记下这次离开、推各人这些天做了什么（一两分钟），好了由在场最亲近的角色先开口。
// 每次离开只做一次（开口之后后台就不再当它是"刚回来"）；这期间窗口换了、或者用户自己先发了话，就不抢。
function returnOrigin(c, candidate) {
    const gate = state.leaveWindow, group = currentGroup(c);
    const roster = group ? [[...group.members], [...(group.disabled_members ?? [])]] : fallbackAvatar(c);
    return { candidate, metadata: c.chatMetadata, roster, gate, change: gate?.change };
}
function sameReturnRoster(c, roster) {
    const group = currentGroup(c);
    if (!group) return fallbackAvatar(c) === roster;
    const same = (saved, now) => saved.length === now.length && saved.every((avatar, i) => avatar === now[i]);
    return Array.isArray(roster) && same(roster[0], group.members) && same(roster[1], group.disabled_members ?? []);
}
function returnWindow(c, { candidate: { chatKey, epoch, window }, gate, change }, checkTarget = true) {
    return settings().enabled && state.opened && state.openedWindow === window && state.status?.enabled !== false
        && gate && state.leaveWindow === gate && !gate.changes && gate.change === change
        && chatKey === state.chatKey && epoch === state.epoch && (!checkTarget || localTarget(c, window));
}
function currentReturn(c, origin) {
    const { candidate, metadata, roster } = origin;
    // 聊天载入实例由同次完整核对里的 samePermission 检查。
    return returnWindow(c, origin, false) && !state.collapsed && state.pendingSyncEpoch !== candidate.epoch
        && c.chatMetadata === metadata && candidate.clock === permissionClock() && sameReturnRoster(c, roster)
        && samePermission(c, candidate);
}
function consumeReturn(origin, ticket = state.confirmed) {
    if (state.returnIntent !== origin || !origin.answer) return;
    const c = ctx();
    if (!currentReturn(c, origin)) return settleReturn(origin);
    if (ticket !== state.confirmed || !canAdopt(ticket)) return;
    settleReturn(origin);
    const { id, avatar } = origin.answer, { chatKey, window } = origin.candidate;
    if (!settings().speakFirst || state.returnIssued?.get(chatKey) === id) return;
    if (c.characters?.filter(card => card?.avatar === avatar).length !== 1) return;
    const group = currentGroup(c), at = group?.members.indexOf(avatar);
    if (c.groupId != null
        ? !group || at < 0 || at !== group.members.lastIndexOf(avatar) || group.disabled_members?.includes(avatar)
        : fallbackAvatar(c) !== avatar || window.avatar !== avatar) return;
    (state.returnIssued ??= new Map()).set(chatKey, id);
    return c.executeSlashCommandsWithOptions(group ? `/trigger await=true ${at}` : '/trigger await=true');
}
function settleReturn(origin) {
    if (origin && state.returnIntent === origin) state.returnIntent = null;
}
function sameReturnSource(a, b) {
    if (!a || !b) return false;
    const x = a.candidate, y = b.candidate;
    return x.epoch === y.epoch && x.chatKey === y.chatKey && x.window === y.window && x.clock === y.clock && x.view === y.view
        && a.metadata === b.metadata && a.gate === b.gate && a.change === b.change && JSON.stringify(a.roster) === JSON.stringify(b.roster)
        && x.rows.length === y.rows.length && x.rows.every((row, i) => row === y.rows[i]);
}
async function checkReturn(origin, eligible) {
    if (!origin) return;
    if (eligible && origin.late && state.syncOwner === origin.late) state.returnIntent ??= origin;
    if (eligible && sameReturnSource(state.returnIntent, origin)) origin = state.returnIntent;
    if (state.returnIntent !== origin || origin.started) return queryReturn(origin, false);
    origin.started = true;
    return queryReturn(origin, eligible).finally(() => {
        if (!origin.answer) settleReturn(origin);
    });
}
async function queryReturn(origin, eligible) {
    const { candidate } = origin, { chatKey } = candidate;
    const current = () => state.returnIntent === origin && currentReturn(ctx(), origin);
    const adopt = eligible && current();
    if (!adopt && !returnWindow(ctx(), origin)) return;
    let r;
    try { r = await api('return', { chatKey }); } catch { return; }
    if (!r?.away || !adopt || !current() || !r.id) return;
    const { id } = r, avatar = r.first?.avatar;
    const who = r.first?.name ?? '角色';
    const told = `离开了 ${r.days} 天。后台在推这些天身边的人做了什么`;
    globalThis.toastr?.info(settings().speakFirst ? `${told}，好了由${who}先开口。` : `${told}。`, '', { timeOut: 10000 });
    if (r.status === 'working' && !current()) return;
    for (let i = 0; i < 80 && r.status === 'working'; i++) {   // 至多等五分多钟（中转慢的时候推演要两三分钟）
        await new Promise(resolve => setTimeout(resolve, 4000));
        if (!current()) return;
        try { r = await api('return', { chatKey }); } catch { return; }
        if (!r?.away || !current() || r.id !== id || (avatar && r.first?.avatar !== avatar)) return;
    }
    if (!settings().speakFirst || !avatar) return;
    origin.answer = { id, avatar };
    await consumeReturn(origin);
}

// 删回去以后后台自己对账（方案 删消息等于没发生过）：重算的和那条当时的样子对不上，亮出来（后台日志里也有）
function driftHtml(d) {
    if (!d?.lines?.length) return '';
    return `<div style="color:var(--warning,#d33)">删回到第 ${d.at} 条以后，后台算出来的和那条当时的样子有 ${d.lines.length} 处对不上（多半是哪一环没跟着撤）：`
        + d.lines.map(l => `<div style="margin-left:.8em">· ${escapeHtml(l)}</div>`).join('')
        + ` <button class="menu_button" type="button" data-action="drift-clear" title="清除变化预览，建议核对后再用。">知道了</button></div>`;
}

// 外援队列件数变多了：轻提示一次（后台调模型没响应，活已经写成外援包等 AI 窗口接手）。
async function refreshHandoffs() {
    try { state.handoffUi = await api('handoff-ui', { action: 'list', chatKey: state.chatKey }); } catch { state.handoffUi = null; }
    if (state.relationsDraft?.status === 'handoff') void refreshRelationsDraft();
    render();
}
function noticeHandoffs(n = 0) {
    if (n) refreshHandoffs();
    if (n > (state.handoffs ?? 0)) globalThis.toastr?.warning(`后台有 ${n} 件活调模型没响应，放进了外援队列。打开“此刻 → 外援”，复制题目贴给任何一个 AI（网页版也行），把它的回答贴回来点“交回”。`, 'RP：幕后', { timeOut: 12000 });
    state.handoffs = n;
}

// ---------- 跟后台说话（N-104，白皮书 §3.4） ----------
// 一个对话框：问记下的事、指出哪条记错了、商量方向。不进聊天记录，角色看不到。后台答完（调一次模型）会把要改的东西
// 先说成"我理解为……"，每条下面"记／不记"，点了"记"才写。对话存在后台，下次打开接着聊。
async function openTalk(first = '') {
    const c = ctx(), chatKey = state.chatKey;
    if (!chatKey) return;
    let v;
    try { v = await api('talk', first.trim() ? { chatKey, text: first.trim() } : { chatKey }, undefined, { keep: first }); }
    catch (error) { if (error.code === 'window-mismatch') throw error; globalThis.toastr?.warning(error.status === 400 ? '后台版本旧了，先在面板上更新。' : '后台暂时连不上。'); return false; }
    let timer = null, dlg = null;
    const bubble = t => `<div style="margin:.5em 0;text-align:right"><span style="display:inline-block;padding:.3em .6em;border-radius:8px;border:1px solid var(--SmartThemeBorderColor,#666);max-width:85%;text-align:left;white-space:pre-wrap">${escapeHtml(t.text)}</span></div>`;
    const card = (t, ti) => `<div style="margin:.5em 0"><div style="white-space:pre-wrap">${escapeHtml(t.text)}</div>${(t.proposals ?? []).map((p, i) => `<div style="margin:.35em 0;padding:.3em .5em;border-left:3px solid var(--SmartThemeQuoteColor,#e88)"><div>${escapeHtml(p.say)}</div>${p.status === 'proposed'
        ? `<div class="flex-container" style="gap:4px;margin-top:.2em"><div class="menu_button" data-talk-apply="${ti}:${i}" style="width:auto;white-space:nowrap" title="写入这项提议，建议逐条核对。">记</div><div class="menu_button" data-talk-skip="${ti}:${i}" style="width:auto;white-space:nowrap" title="拒绝这项提议，建议不合适时点。">不记</div></div>`
        : `<small style="opacity:.7">${p.status === 'done' ? '已记' : '没记'}</small>`}</div>`).join('')}</div>`;
    const draw = () => {
        if (!dlg) return;
        const log = dlg.querySelector('[data-role="talk-log"]');
        log.innerHTML = (v.turns.length ? v.turns.map((t, ti) => (t.role === 'user' ? bubble(t) : card(t, ti))).join('') : '<small style="opacity:.7">还没说过话。</small>')
            + (v.pending ? '<div style="opacity:.7;margin:.4em 0">后台在想……（一般半分钟到一分钟）</div>' : '')
            + (v.error ? `<div style="color:var(--warning,orange);margin:.4em 0">没答上：${escapeHtml(v.error)}</div>` : '');
        log.scrollTop = log.scrollHeight;
        dlg.querySelector('[data-role="talk-send"]').classList.toggle('disabled', !!v.pending);
    };
    const poll = () => {
        clearTimeout(timer);
        if (v.pending && dlg) timer = setTimeout(async () => { try { v = await api('talk', { chatKey }); } catch {} draw(); poll(); }, 2500);
    };
    const html = `<h3>任意调整</h3><p><small>不进聊天记录，角色看不到。它看不到幕后排着的事，不剧透；提议的改动要你点“记”才写。每说一句会调模型。</small></p><ul><li>问已经记下的事，比如某人知道那封信是谁写的吗。</li><li>指出某条总结记错了，提议改掉或作废。</li><li>定一件以后每轮都算数的事，避免前台总写反。</li><li>说想让剧情往哪走，规划会据此重排一次。</li><li>说这阵子想怎么玩、什么口味。</li></ul>
        <div data-role="talk-log" style="max-height:50vh;overflow-y:auto;text-align:left;border:1px solid var(--SmartThemeBorderColor,#555);border-radius:6px;padding:.4em .6em;margin:.4em 0"></div>
        <textarea class="text_pole" data-role="talk-input" rows="3" style="width:100%" placeholder="比如：第 230 条那里记错了，那天没去码头"></textarea>
        <div class="flex-container" style="justify-content:flex-end;gap:4px"><div class="menu_button" data-role="talk-clear" style="width:auto;white-space:nowrap" title="清空调整对话，建议保留重要结果。">清空对话</div><div class="menu_button" data-role="talk-send" style="width:auto;white-space:nowrap;padding:0 1.2em" title="向后台提问或提议，会调模型，按需用。">说</div></div>`;
    await c.callGenericPopup(html, c.POPUP_TYPE.TEXT, '', {
        okButton: '关闭', wide: true, allowVerticalScrolling: true, leftAlign: true,
        onOpen: popup => {
            dlg = popup.dlg;
            dlg.addEventListener('click', async e => {
                const a = e.target.closest('[data-talk-apply],[data-talk-skip],[data-role="talk-send"],[data-role="talk-clear"]');
                if (!a || a.classList.contains('disabled')) return;
                e.preventDefault();
                try {
                    if (a.dataset.role === 'talk-send') {
                        const box = dlg.querySelector('[data-role="talk-input"]'), t = box.value.trim();
                        if (!t) return;
                        const original = box.value;
                        a.classList.toggle('disabled', true);
                        v = await api('talk', { chatKey, text: t }, undefined, { keep: () => dlg && box.value === original ? '' : original });
                        if (box.value === original) box.value = '';
                    } else if (a.dataset.role === 'talk-clear') v = await api('talk', { chatKey, clear: true });
                    else {
                        const [turn, i] = String(a.dataset.talkApply ?? a.dataset.talkSkip).split(':').map(Number);
                        v = await api('talk', { chatKey, apply: { turn, i, skip: a.dataset.talkSkip != null } });
                        if (a.dataset.talkApply != null) { refreshPlanStatus(); scheduleSync(0); }
                    }
                } catch (error) { globalThis.toastr?.warning(error.message || '后台暂时连不上。'); }
                draw(); poll();
            });
            draw(); poll();
        },
        onClose: () => { clearTimeout(timer); dlg = null; },
    });
    return true;
}

// ---------- 人物关系声明 ----------
const DECLARATION_TYPE = '同一人不同经历';
let declarationEditor, refreshDeclarationsPanel = () => {};
function declarationContext() {
    const origin = editOrigin(), { storyId: story, epoch } = state;
    const here = () => state.opened && state.openedWindow === origin.window && state.storyId === story
        && state.epoch === epoch && ctx().chatMetadata?.rp_emergence?.chatKey === origin.chatKey && localEdit(origin);
    return story && origin.chatKey && here() ? { story, chatKey: origin.chatKey, here } : null;
}
function declarationCards(c) {
    const cards = new Map((c.characters ?? []).filter(ch => ch?.avatar && ch.name && !isCamera(ch)).map(ch => [ch.avatar, ch.name]));
    const order = currentGroup(c)?.members ?? [c.characters?.[c.characterId]?.avatar];
    return new Map([...order, ...cards.keys()].filter(id => cards.has(id)).map(id => [id, cards.get(id)]));
}
const declarationCardLabel = (cards, id) => cards.has(id) ? cards.get(id) + '（' + id + '）' : id + '（待重选）';
function declarationPanelHtml(cards, groups) {
    if (!groups.length) return '无声明';
    return groups.map(g => `<p><b>${escapeHtml(g.类型)}</b> · ${escapeHtml(g.卡.map(id => declarationCardLabel(cards, id)).join('、'))}</p>`).join('')
        + '<p>新组格时，声明卡“当时记下的余波”和程序列出的旧事、原话，只给能认定是这张卡自己的账。模型组装不成或等不及时，程序给的旧事也按这条处理。旁白替人物回忆的知情块已隐藏。'
        + '<br>仍可能串知：模型组装的旧事和原话、逐卡预跑、近期聊天、配词和向量、地点和场次、场面、人物关系和其他背景，以及规划、后台总结和外援使用的材料。声明前已经生成或正在生成的格子也可能保留旧文。有些原本听过的事、后台补记的事，目前会少显示。</p>';
}
function declarationGroupHtml(cards, selected = []) {
    const choices = [...new Set([...selected, ...cards.keys()])].map(id =>
        `<label class="checkbox_label"><input type="checkbox" value="${escapeHtml(id)}"${selected.includes(id) ? ' checked' : ''}> ${escapeHtml(declarationCardLabel(cards, id))}</label>`);
    return `<fieldset data-declaration-group><legend>${DECLARATION_TYPE}</legend>
        <button type="button" class="menu_button" data-declaration-remove title="保存后撤销这组声明">移除这组</button>
        <div style="max-height:14em;overflow:auto">${choices.join('')}</div></fieldset>`;
}
async function openDeclarations({ story, chatKey, here }) {
    const c = ctx(), ticket = declarationEditor = Symbol();
    let active = true, data;
    const current = () => active && declarationEditor === ticket && here();
    try { data = await api('declarations', { chatKey, story }); }
    catch (error) { if (current()) globalThis.toastr?.error(error.message); return; }
    if (!current()) return;
    const cards = declarationCards(c);
    const html = `<h3>人物关系声明</h3><p>每组勾两张或更多卡。</p>
        <div data-declaration-groups>${data.groups.map(g => declarationGroupHtml(cards, g.卡)).join('')}</div>
        <button type="button" class="menu_button" data-declaration-add title="添加一组可以勾选的卡">添加一组</button>
        <button type="button" class="menu_button" data-declaration-save title="保存本局的人物关系声明">保存</button><p role="status" data-declaration-status></p>`;
    await c.callGenericPopup(html, c.POPUP_TYPE.TEXT, '', {
        okButton: false, cancelButton: '关闭', wide: true, allowVerticalScrolling: true,
        onClosing: () => { active = false; return true; },
        onOpen: ({ dlg }) => {
            const rows = dlg.querySelector('[data-declaration-groups]'), save = dlg.querySelector('[data-declaration-save]');
            const status = dlg.querySelector('[data-declaration-status]');
            dlg.addEventListener('click', event => {
                if (!rows.inert && event.target.closest('[data-declaration-add]')) rows.insertAdjacentHTML('beforeend', declarationGroupHtml(cards));
                event.target.closest('[data-declaration-remove]')?.closest('[data-declaration-group]')?.remove();
            });
            save.onclick = async () => {
                if (!current() || !dlg.isConnected || save.disabled) return;
                const groups = [...rows.querySelectorAll('[data-declaration-group]')].map(group => ({
                    类型: DECLARATION_TYPE, 卡: [...group.querySelectorAll('input:checked')].map(input => input.value),
                }));
                save.disabled = rows.inert = true;
                status.textContent = '正在保存……';
                try {
                    const saved = await api('declarations-save', { chatKey, story, groups, version: data.version });
                    if (!current()) return;
                    data = saved;
                    status.textContent = '已保存';
                    void refreshDeclarationsPanel();
                } catch (error) {
                    if (!current()) return;
                    status.textContent = error.message;
                    if (error.status === 409) return;
                }
                save.disabled = rows.inert = false;
            };
        },
    });
}

// ---------- 开局单 ----------
// 填写大纲 → 后台分格（一两分钟，好了会提醒）→ 你核对、改、确认；确认后从现在起生效，随时能改。按局存，不写进卡和书。

async function textPopup(title, note, value, { ok, cancel, extra = null, rows = 22 }) {
    const c = ctx();
    let text = value;
    const html = `<h3>${title}</h3><p><small>${note}</small></p><textarea class="text_pole" data-role="setup-text" rows="${rows}" style="width:100%;font-family:inherit;line-height:1.5">${escapeHtml(value)}</textarea>`;
    const result = await c.callGenericPopup(html, c.POPUP_TYPE.TEXT, '', {
        okButton: ok, cancelButton: cancel, wide: true, large: true, allowVerticalScrolling: true,
        customButtons: extra ? [{ text: extra, result: c.POPUP_RESULT.CUSTOM1 }] : null,
        onClosing: popup => { text = popup.dlg.querySelector('[data-role="setup-text"]')?.value ?? text; return true; },
    });
    return { result, text };
}

const copyTextPopup = (title, text, reason = '') => ctx().callGenericPopup(`<h3>${title}</h3><p>${escapeHtml(reason)}</p><textarea data-role="handoff-copy-text" readonly rows="16" style="width:100%"></textarea>`, ctx().POPUP_TYPE.TEXT, '', {
    wide: true, onOpen: popup => { const box = popup.dlg.querySelector('[data-role="handoff-copy-text"]'); box.value = text; box.focus(); box.select(); },
});
// 开局单的四个口（开局单设计稿 §四）：填表（必填只有基调和剧情类别）；填写大纲让后台分格；编辑全文；上传素材。
async function openSetup() {
    const c = ctx(), chatKey = state.chatKey;
    const declaration = declarationContext();
    const s = await api('setup', { chatKey });
    if (s.draft?.status === 'working') { globalThis.toastr?.info('还在分格，好了会提醒。'); watchSetup(chatKey); return; }
    if (s.draft?.status === 'handoff') { globalThis.toastr?.warning(`调模型分格没响应，${s.draft.error}。打开“此刻 → 外援”，复制题目贴给任何一个 AI（网页版也行），把回答贴回来点“交回”，然后再核对开局单。`); watchSetup(chatKey); return; }
    if (s.draft?.status === 'failed') globalThis.toastr?.warning(`上次没分成：${s.draft.error}`);
    const draft = !!s.draft?.text, has = draft || !!s.confirmed?.text;
    const status = draft ? `后台分好的草稿还没核对${s.draft.unchecked ? `（${s.draft.unchecked} 条在原文里没找到对应的话）` : ''}。`
        : s.confirmed ? `现在生效的是 ${new Date(s.confirmed.at).toLocaleString()} 确认的那份${s.confirmed.data?.节奏 ? `（故事节奏：${s.confirmed.data.节奏}）` : ''}。` : '这一局还没有开局单。';
    const html = `<h3>开局单</h3><p>${status}</p>${(s.intimateWarnings ?? []).map(w => `<p><small>${escapeHtml(w)}</small></p>`).join('')}<p><small>填写表单：必填只有基调和剧情类别，其余都能空着。填写大纲：大纲、开场稿都行，后台替你分到各格、你再核对。上传素材：txt、md、json、csv，后台看一眼说该当开局单、关系表还是参考资料，你点头才处理。</small></p>`;
    const declarationResult = c.POPUP_RESULT.CUSTOM5 ?? c.POPUP_RESULT.CUSTOM4 + 1;
    const r = await c.callGenericPopup(html, c.POPUP_TYPE.TEXT, '', {
        okButton: false, cancelButton: '关闭',
        customButtons: [...(has ? [{ text: draft ? '核对草稿' : '编辑全文', result: c.POPUP_RESULT.CUSTOM1 }] : []),
            { text: '填写表单', result: c.POPUP_RESULT.CUSTOM2 }, { text: '填写大纲', result: c.POPUP_RESULT.CUSTOM3 }, { text: '上传素材', result: c.POPUP_RESULT.CUSTOM4 },
            ...(declaration?.here() ? [{ text: '人物关系声明', result: declarationResult }] : [])],
    });
    if (r === declarationResult) {
        if (declaration?.here()) await openDeclarations(declaration);
        return 'declarations';
    }
    if (r === c.POPUP_RESULT.CUSTOM1) return openSetupText(s);
    if (r === c.POPUP_RESULT.CUSTOM2) return openSetupForm(s);
    if (r === c.POPUP_RESULT.CUSTOM3) return pasteSetup(chatKey);
    if (r === c.POPUP_RESULT.CUSTOM4) return openMaterials();
}

// 确认后的回执：各段去了哪（谁看得到、什么时候用）
async function showReceipt(lines) {
    void refreshRelationsDraft();
    if (!lines?.length) { globalThis.toastr?.success('开局单已生效。'); return; }
    await ctx().callGenericPopup(`<h3>开局单已生效</h3><p><small>从现在起算数，随时能改。各段去了哪：</small></p><ul style="text-align:left">${lines.map(l => `<li>${escapeHtml(l)}</li>`).join('')}</ul>`, ctx().POPUP_TYPE.TEXT, '', { allowVerticalScrolling: true });
}

async function relationCardsFor(chatKey) {
    const { cast } = await api('cast', { chatKey });
    const chars = new Map((ctx().characters ?? []).map(c => [c.avatar, c]));
    let room = 120000;
    return activeRoster(cast).filter(c => !String(c.avatar).startsWith('face:')).sort((a,b) => Number(b.role === '主要')-Number(a.role === '主要')).flatMap(person => {
        const c = chars.get(person.avatar); if (!c) return [];
        const raw = [c.description, c.personality, c.scenario].filter(x => typeof x === 'string' && x.trim()).join('\n');
        const cap = Math.min(3000, room), marker = '（后面略）';
        const text = raw.length > cap ? (cap >= marker.length ? raw.slice(0, cap-marker.length)+marker : '') : raw;
        room -= text.length;
        return [{ avatar: person.avatar, text, sourceChars: raw.length }];
    });
}

async function refreshRelationsDraft() {
    clearTimeout(state.relationsTimer);
    const chatKey = state.chatKey, epoch = state.epoch;
    if (!chatKey) return;
    try {
        const r = await api('relations', { chatKey });
        if (chatKey !== state.chatKey || epoch !== state.epoch) return;
        state.relationsDraft = r.draft ?? null; render();
        if (['working', 'handoff'].includes(r.draft?.status)) state.relationsTimer = setTimeout(refreshRelationsDraft, r.draft.status === 'working' ? 2000 : 10000);
    } catch { /* 下次打开窗口或同步时再查，不影响聊天。 */ }
}

export function relationsDraftHtml(d, escape = s => s) {
    if (!d) return '';
    const date = d.oldSetupAt ? new Date(d.oldSetupAt) : null;
    const at = date && Number.isFinite(date.getTime()) ? `${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')} ${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}` : '';
    const note = at ? `<small>这份是按 ${at} 那版开局单起草的。</small>` : '';
    const restart = ['drafted', 'failed'].includes(d.status) ? '<button class="menu_button" type="button" data-action="relations-redraft" title="用当前开局单重新起草，先确认费用。">按新开局单重新起草</button>' : '';
    if (d.status === 'drafted') return `<button class="menu_button" type="button" data-action="relations-draft" title="核对自动草稿，保存后才生效。">关系表草稿好了（${d.people} 人），点开核对</button><small>这次起草花了约 $${Number(d.costUsd ?? 0).toFixed(4)}${d.via === 'handoff' ? '（不含外援费用）' : ''}${d.truncatedChars ? `；输入截短了 ${d.truncatedChars} 字` : ''}</small>${note}${restart}`;
    if (d.status === 'working') return '<small>关系表正在起草，核对保存才生效。</small>';
    if (d.status === 'handoff') return '<small>关系表起草没响应，已放进外援；交回后仍要核对保存。</small>';
    return `<small>${escape(d.reason ?? '关系表还没起好，可手写或从素材整理')}</small>${note}${restart}`;
}

async function redraftRelations() {
    const chatKey = state.chatKey, c = ctx(), relationCards = await relationCardsFor(chatKey);
    const { estimate } = await api('relations-redraft', { chatKey, relationCards });
    const price = estimate.costUsd == null ? '当前没有价格，无法估算费用' : `预计约 $${estimate.costUsd.toFixed(4)}（按输入和输出上限粗估）`;
    const yes = await c.callGenericPopup(`用开局单那档模型 ${escapeHtml(estimate.model)}，按当前开局单和名册重新起草关系表，${price}。新草稿会覆盖旧草稿，核对保存后才生效。继续吗？`, c.POPUP_TYPE.CONFIRM);
    if (!yes || state.chatKey !== chatKey) return;
    await api('relations-redraft', { chatKey, relationCards: await relationCardsFor(chatKey), confirm: true });
    await refreshRelationsDraft();
}

// 故事节奏（章程 H2）：快／中／慢，选了旁边小字说这一档是什么样
const PACE_HINT = { 慢: '一格时间排一件左右，留白多，一场戏只叠一件，事情放得久才沉。', 中: '默认：一格时间两三件。', 快: '一格时间排四五件，事接着事。快档跳过时间会掉一堆事。' };
const CATEGORIES = ['爱情', '友情', '亲情', '群像', '热血', '日常', '冒险', '悬疑', '喜剧', '悲剧', '成长', '单人'];
// 人物开场状态（用户 10/9）：每行 谁｜哪一类｜是什么｜还有谁知道。住处、家里、衣服、东西归生活现状，钱归钱（后台分到各格）
const OPEN_ROW_KINDS = [['在哪', '在哪、在干什么'], ['身体', '身体'], ['心事', '心事、情绪'], ['手头的事', '手头的事'], ['约定', '开场前的约定'], ['欠账', '欠账'], ['名声', '名声'],
    ['住处', '住处'], ['家里', '家里的样子'], ['衣服', '衣服'], ['东西', '东西（车、资产）'], ['钱', '手上的钱']];
const OPEN_ROW_HINT = { 在哪: '角色甲开场在地点乙值夜班', 身体: '左手旧伤没好，靠药撑着', 心事: '刚吵过一架，还在气头上', 手头的事: '在替人查一笔账，等对方回话', 约定: '答应周五陪角色丙去地点乙',
    欠账: '欠角色丙两千', 名声: '在某个圈子里出了名的不好惹', 住处: '城东一间单身公寓', 家里: '双人床、坏了的暖气', 衣服: '一件旧皮夹克', 东西: '一辆修了一半的车，停在楼下', 钱: '五千' };
function openRowHtml(r = {}) {
    const kind = OPEN_ROW_KINDS.some(([k]) => k === r.类) ? r.类 : '在哪';
    const knows = Array.isArray(r.谁知道) ? r.谁知道.join('、') : String(r.谁知道 ?? '');
    return `<div data-row style="display:flex;flex-wrap:wrap;gap:.3em;align-items:center;margin:.2em 0" data-orig="${escapeHtml(r.原来 ? JSON.stringify(r.原来) : '')}">
        ${r.warning ? '<small>⚠ 原文未对上，请核对</small>' : ''}<input class="text_pole" data-r="谁" placeholder="谁" style="flex:0 0 7em" value="${escapeHtml(r.谁 ?? '')}">
        <select class="text_pole" data-r="类" style="flex:0 0 auto;width:auto">${OPEN_ROW_KINDS.map(([k, label]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${label}</option>`).join('')}</select>
        <input class="text_pole" data-r="是" placeholder="${escapeHtml(OPEN_ROW_HINT[kind])}" style="flex:1 1 12em" value="${escapeHtml(r.是 ?? '')}">
        <input class="text_pole" data-r="谁知道" placeholder="还有谁知道（、分隔；不写只有他自己）" style="flex:1 1 10em" value="${escapeHtml(knows)}">
        <div class="menu_button" data-role="row-del" title="删此行设定，建议核对后再删。" style="flex:0 0 auto">✕</div></div>`;
}
// 开局单填表里挑人（用户 10/12：主要聚焦角色、全剧情必要角色都能从角色卡列表里勾，没建卡的直接填）：
// 你自己的角色、群里的人、别的卡依次列（旁白卡不列）；列表里没有的写在下面那一格，用、隔开
const MUST_CAST_HEAD = '这一局必须有的角色：';
function mustCastFrom(d) {
    const line = (d?.原则 ?? []).map(x => String(x?.条 ?? '')).find(t => t.startsWith(MUST_CAST_HEAD));
    return line ? line.slice(MUST_CAST_HEAD.length).split(/[、,，]/).map(x => x.trim()).filter(Boolean) : [];
}
function castChoices(c) {
    const cards = (c.characters ?? []).filter(ch => ch?.name && !isCamera(ch)).map(ch => ch.name);
    return [...new Set([c.name1, ...members(c).map(m => m.name), ...cards].filter(Boolean))];
}
function castPicker(c, key, label, picked, hint) {
    const choices = castChoices(c), known = new Set(choices), mine = picked ?? [];
    const own = mine.filter(n => !known.has(n));
    return `<label style="display:block;margin:.5em 0 .1em"><b>${label}</b>（${hint}）</label>
        <div style="display:flex;flex-wrap:wrap;gap:.2em .8em;max-height:8em;overflow:auto">${choices.map(n => `<label class="checkbox_label"><input type="checkbox" data-pick="${key}" value="${escapeHtml(n)}" ${mine.includes(n) ? 'checked' : ''}> ${escapeHtml(n)}${n === c.name1 ? '（你）' : ''}</label>`).join('')}</div>
        <input class="text_pole" data-f="${key}自填" style="width:100%" placeholder="列表里没有的（还没建卡的）直接填，用、隔开" value="${escapeHtml(own.join('、'))}">`;
}
function castPicked(root, key) {
    const ticked = [...root.querySelectorAll(`[data-pick="${key}"]`)].filter(x => x.checked && !x.disabled).map(x => x.value);
    const typed = String(root.querySelector(`[data-f="${key}自填"]`)?.value ?? '').split(/[、,，/]/).map(x => x.trim()).filter(Boolean);
    return [...new Set([...ticked, ...typed])];
}
export function setupRolesHtml({ names, crew, must, intimate, player, tier }) {
    const known = new Set(names), own = intimate.filter(r => r.谁.includes(player));
    return `<details data-role="setup-roles" style="margin:.5em 0"><summary><b>角色选择</b><small data-role="role-summary" style="display:block"></small></summary>
        <input class="text_pole" data-role="role-search" aria-label="搜索角色名字" placeholder="搜索角色名字" style="width:100%">
        <div style="max-height:14em;overflow:auto">${names.map(n => {
            const main = crew.includes(n), required = must.includes(n), pair = own.find(r => r.谁.includes(n));
            return `<div data-role-name="${escapeHtml(n)}" style="display:flex;flex-wrap:wrap;align-items:center;gap:.3em .7em;padding:.2em 0"><span style="flex:1 1 10em">${escapeHtml(n)}${n === player ? '（你）' : ''}</span>
                <label class="checkbox_label"><input type="checkbox" data-pick="主角团" value="${escapeHtml(n)}"${main ? ' checked' : ''}> 主角</label>
                <label class="checkbox_label"><input type="checkbox" data-pick="必要角色" data-explicit="${required}" value="${escapeHtml(n)}"${main || required ? ' checked' : ''}${main ? ' disabled' : ''}> 必要</label>
                ${tier !== 'SFW' && n !== player ? `<div data-intimate-own="${escapeHtml(n)}" style="display:flex;gap:.4em"><label class="checkbox_label"><input type="checkbox" data-intimate-pick${pair ? ' checked' : ''}> 亲密</label><label class="checkbox_label" data-role="adult-label"${pair ? '' : ' style="display:none"'}><input type="checkbox" data-intimate-adult${!pair || pair.成年 ? ' checked' : ''}> 已成年</label></div>` : ''}</div>`;
        }).join('')}</div>
        <label>列表里没有的（还没建卡的）<input class="text_pole" data-f="必要角色自填" style="width:100%" placeholder="填进去的算必要，用、隔开" value="${escapeHtml(must.filter(n => !known.has(n)).join('、'))}"></label>
        <label>主角团里没建卡的<input class="text_pole" data-f="主角团自填" style="width:100%" placeholder="用、隔开" value="${escapeHtml(crew.filter(n => !known.has(n)).join('、'))}"></label>
        ${setupIntimateHtml(intimate, names, player, tier)}</details>`;
}
export function refreshSetupPickers(root) {
    const split = value => String(value ?? '').split(/[、,，/]/).map(s => s.trim()).filter(Boolean);
    const cats = [...root.querySelectorAll('[data-cat]')].filter(x => x.checked).map(x => x.dataset.cat);
    const catSummary = root.querySelector('[data-role="category-summary"]');
    if (catSummary) { const chosen = [...new Set([...cats, ...split(root.querySelector('[data-f="自填"]')?.value)])]; catSummary.textContent = chosen.length ? `已选：${chosen.join('、')}` : '还没选'; }
    const search = root.querySelector('[data-role="role-search"]')?.value.trim().toLocaleLowerCase() ?? '';
    for (const row of root.querySelectorAll('[data-role-name]')) {
        const main = row.querySelector('[data-pick="主角团"]'), must = row.querySelector('[data-pick="必要角色"]');
        must.checked = main.checked || must.dataset.explicit === 'true'; must.disabled = main.checked;
        row.hidden = !row.dataset.roleName.toLocaleLowerCase().includes(search);
        row.style.display = row.hidden ? 'none' : 'flex';
        const adult = row.querySelector('[data-role="adult-label"]');
        if (adult) adult.style.display = row.querySelector('[data-intimate-pick]').checked ? '' : 'none';
    }
    const summary = root.querySelector('[data-role="role-summary"]');
    if (summary) {
        const crew = castPicked(root, '主角团');
        const must = castPicked(root, '必要角色').filter(n => !crew.includes(n));
        const intimate = [...root.querySelectorAll('[data-intimate-own]')].filter(el => el.querySelector('[data-intimate-pick]').checked).map(el => el.dataset.intimateOwn);
        intimate.push(...[...root.querySelectorAll('[data-intimate-other]')].map(el => [...el.querySelectorAll('[data-intimate-person]')].map(x => x.value).filter(Boolean).join('和')).filter(Boolean));
        summary.textContent = [`主角团：${crew.join('、') || '未选'}`, `必要：${must.join('、') || '未选'}`, ...(root.querySelector('[data-role="intimate-form"]') ? [`亲密线：${intimate.join('、') || '未选'}`] : [])].join('｜');
    }
}
export function setupFormSnapshot(root) {
    return JSON.stringify([...root.querySelectorAll('input,select,textarea')].filter(el => el.dataset.role !== 'role-search').map(el => [el.value, el.type === 'checkbox' ? el.checked : null]));
}
export function setupStoryRowHtml(row = {}, split = false) {
    const value = row.名 ? `${row.名}：${row.内容 ?? ''}` : row.内容 ?? '';
    return `<div data-story-row data-name="${escapeHtml(row.名 ?? '')}" data-original="${escapeHtml(row.内容 ?? '')}" data-seed="${escapeHtml(split ? JSON.stringify(row) : '')}" style="display:flex;gap:.3em;margin:.3em 0">${row.ok === false ? '<small>⚠ 原文未对上，请核对</small>' : ''}<input class="text_pole" data-story-value style="flex:1" value="${escapeHtml(value)}"><button type="button" class="menu_button" data-story-delete title="删掉此条，确认表单后生效。">✕</button></div>`;
}
export function setupStoryPicked(root, key) {
    return [...root.querySelectorAll(`[data-story="${key}"] [data-story-row]`)].map(el => {
        const value = el.querySelector('[data-story-value]').value.trim(), at = el.dataset.name || !el.dataset.original ? value.indexOf('：') : -1;
        return { 名: at > 0 ? value.slice(0, at) : '', 内容: at > 0 ? value.slice(at + 1) : value, 原来: el.dataset.original, ...(el.dataset.seed ? { 拆分原格: JSON.parse(el.dataset.seed) } : {}) };
    }).filter(x => x.内容);
}
export function setupBackstoryHtml(row = {}, names = []) {
    const list = (role, selected, all) => `<details><summary data-back-summary="${role}"></summary><div style="max-height:9em;overflow:auto">${[all, ...new Set([...names, ...selected])].map(n => `<label class="checkbox_label"><input type="checkbox" data-back-${role} value="${escapeHtml(n)}"${selected.includes(n) || role === 'known' && !selected.length && n === '所有人' ? ' checked' : ''}> ${n === '除知道的人以外' ? '除了知道的人，全部' : escapeHtml(n)}</label>`).join('')}</div></details>`;
    return `<div data-backstory-row data-seed="${escapeHtml(row.拆分原格 ? JSON.stringify(row.拆分原格) : '')}" style="border:1px solid var(--SmartThemeBorderColor);padding:.5em;margin:.4em 0">${row.ok === false ? '<small>⚠ 原文未对上，请核对</small>' : ''}
        <label>事<textarea class="text_pole" data-back="事" rows="2" style="width:100%">${escapeHtml(row.事 ?? '')}</textarea></label>
        <label>谁知道${list('known', row.谁知道 ?? [], '所有人')}</label>
        <label>层<select class="text_pole" data-back="层">${['原作', '本局私设', '某人记得的版本'].map(n => `<option${(row.层 ?? '本局私设') === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
        <label data-back-whose${row.层 === '某人记得的版本' ? '' : ' style="display:none"'}>谁的<input class="text_pole" data-back="谁的版本" value="${escapeHtml(row.谁的版本 ?? '')}"></label>
        <label class="checkbox_label"><input type="checkbox" data-back="秘密"${row.不让谁知道?.length ? ' checked' : ''}> 秘密</label>
        <div data-back-hidden${row.不让谁知道?.length ? '' : ' style="display:none"'}>不让谁知道${list('hidden', row.不让谁知道 ?? [], '除知道的人以外')}</div>
        <button type="button" class="menu_button" data-back-delete title="删除这一条前史，确认表格后生效。">删此条</button></div>`;
}
export function setupBackstoryNames(root, base = []) {
    return [...new Set([...base, ...castPicked(root, '主角团'), ...castPicked(root, '必要角色')].filter(Boolean))];
}
export function refreshBackstories(root, base = []) {
    const names = setupBackstoryNames(root, base), rows = [...root.querySelectorAll('[data-backstory-row]')];
    const title = root.querySelector('[data-role="backstory-summary"]');
    if (title) title.textContent = `前史 ${rows.length} 条，其中秘密 ${rows.filter(r => r.querySelector('[data-back="秘密"]').checked).length} 条`;
    for (const row of rows) {
        row.querySelector('[data-back-hidden]').style.display = row.querySelector('[data-back="秘密"]').checked ? '' : 'none';
        row.querySelector('[data-back-whose]').style.display = row.querySelector('[data-back="层"]').value === '某人记得的版本' ? '' : 'none';
        for (const role of ['known', 'hidden']) {
            const all = role === 'known' ? '所有人' : '除知道的人以外';
            const summary = row.querySelector(`[data-back-summary="${role}"]`), box = summary.nextElementSibling;
            const picked = [...box.querySelectorAll('input')].filter(x => x.checked).map(x => x.value);
            // 新勾的本局角色可立即选择；旧值保留，不枚举酒馆里其余卡。
            const choices = [...new Set([all, ...names, ...picked])];
            box.innerHTML = choices.map(n => `<label class="checkbox_label"><input type="checkbox" data-back-${role} value="${escapeHtml(n)}"${picked.includes(n) ? ' checked' : ''}> ${n === '除知道的人以外' ? '除了知道的人，全部' : escapeHtml(n)}</label>`).join('');
            summary.textContent = picked.includes(all) ? all === '所有人' ? '所有人' : '除了知道的人，全部' : picked.join('、') || '还没选';
        }
    }
}
export function setupBackstoryPicked(root) {
    return [...root.querySelectorAll('[data-backstory-row]')].map(row => {
        const value = k => row.querySelector(`[data-back="${k}"]`).value;
        const selected = role => [...row.querySelectorAll(`[data-back-${role}]`)].filter(x => x.checked).map(x => x.value);
        const known = selected('known'), hidden = selected('hidden');
        return { 事: value('事'), 层: value('层'), 谁的版本: value('谁的版本'), 谁知道: known.includes('所有人') ? [] : known, 秘密: row.querySelector('[data-back="秘密"]').checked, 不让谁知道: hidden.includes('除知道的人以外') ? ['除知道的人以外'] : hidden, ...(row.dataset.seed ? { 拆分原格: JSON.parse(row.dataset.seed) } : {}) };
    });
}
export function setupPersonaHtml(name, escape = escapeHtml) {
    return `<p>这一局你演的是：<b>${escape(name || '当前未知')}</b>（当前人设）。点错了先去切人设再确认。</p>`;
}
export function setupIntimateRows(data, crew, cardNames, player) {
    if (Array.isArray(data) && data.length) return data.map(r => ({ 谁: [...r.谁], 成年: r.成年 === true }));
    const first = crew.find(n => n !== player && cardNames.includes(n));
    return first && player ? [{ 谁: [player, first], 成年: true }] : [];
}
export function setupIntimateHtml(rows, names, player, tier) {
    if (tier === 'SFW') return '<small>档位是 SFW，不用亲密线；要用先在\'这一局\'改档位。</small>';
    return `<div data-role="intimate-form"><p>别的两人之间（可选）</p><div data-role="intimate-others">${rows.filter(r => !r.谁.includes(player)).map(r => setupIntimateOtherHtml(r, names)).join('')}</div>
        <button type="button" class="menu_button" style="width:auto;white-space:nowrap" data-role="intimate-add" title="添加一条两人之间的亲密线。">加一行</button><small>提交就表示你确认这些人都已成年；有未成年的，取消勾选或删掉那一条。</small></div>`;
}
export function setupIntimateOtherHtml(row = { 谁: [], 成年: true }, names = []) {
    return `<div data-intimate-other style="display:flex;flex-wrap:wrap;gap:.3em">${[0, 1].map(i => `<select class="text_pole" data-intimate-person><option value="">选人</option>${[...new Set([...names, ...row.谁])].map(n => `<option value="${escapeHtml(n)}"${row.谁[i] === n ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}</select>`).join('')}<label class="checkbox_label"><input type="checkbox" data-intimate-adult${row.成年 ? ' checked' : ''}> 两人都已成年</label><button type="button" class="menu_button" data-role="intimate-del" title="删掉这条亲密线，确认后生效。">✕</button></div>`;
}
export function setupIntimatePicked(root, player) {
    return [...[...root.querySelectorAll('[data-intimate-own]')].filter(el => el.querySelector('[data-intimate-pick]').checked).map(el => ({ 谁: [player, el.dataset.intimateOwn], 成年: el.querySelector('[data-intimate-adult]').checked })),
        ...[...root.querySelectorAll('[data-intimate-other]')].map(el => ({ 谁: [...el.querySelectorAll('[data-intimate-person]')].map(x => x.value), 成年: el.querySelector('[data-intimate-adult]').checked }))];
}
async function openSetupForm(s) {
    const c = ctx(), chatKey = state.chatKey, setupPersona = String(c.name1 ?? '').trim();
    const origin = editOrigin();
    const storyCast = (await api('cast', { chatKey })).cast ?? [];
    const d = s.formData ?? s.confirmed?.data ?? {};
    const t = d.时间 ?? {};
    const own = (d.类别 ?? []).filter(x => !CATEGORIES.includes(x));
    const field = (label, key, rows = 2, ph = '') => `<label style="display:block;margin:.5em 0 .1em">${label}</label><textarea class="text_pole" data-f="${key}" rows="${rows}" style="width:100%" placeholder="${escapeHtml(ph)}"></textarea>`;
    const rows = Array.isArray(s.rows) ? s.rows : [];
    const crew = Array.isArray(s.crew) ? s.crew : Array.isArray(d.主角团) ? d.主角团 : [];
    const mustCast = Array.isArray(s.mustCast) ? s.mustCast : mustCastFrom(d);
    const intimate = setupIntimateRows(s.intimate ?? d.亲密线, crew, (c.characters ?? []).filter(ch => !isCamera(ch)).map(ch => ch.name), setupPersona);
    const intimateNames = [...new Set([setupPersona, ...castChoices(c), ...(s.names ?? []), ...intimate.flatMap(r => r.谁)].filter(Boolean))];
    const tier = s.content?.tier ?? state.content?.tier ?? 'SFW';
    const backstoryNames = [...new Set([setupPersona, ...members(c).map(m => m.name), ...crew, ...mustCast, ...activeRoster(storyCast).filter(p => (String(p.avatar).startsWith('face:') || !(c.characters ?? []).some(ch => ch.avatar === p.avatar))).map(p => p.name)].filter(Boolean))];
    const storyList = (label, key, items) => `<label>${label}</label><div data-story="${key}">${items.map(row => setupStoryRowHtml(row)).join('')}</div><button type="button" class="menu_button" style="display:inline-block;width:auto;min-width:8em;white-space:nowrap" data-story-add="${key}" title="增加一条，确认表单后生效。">加一条${label}</button>`;
    const html = `<h3>开局单 · 填写表单</h3>${setupPersonaHtml(setupPersona)}<p><small>带 * 的必填，其余都能空着。表上列的是现有的，在这儿改、删、加都算数；没在表上的去“编辑全文”。</small></p>
      <div style="text-align:left">
        <label style="display:block;margin:.5em 0 .1em"><b>基调 *</b>（一两句：整体什么氛围、这一局最看重什么）</label>
        <textarea class="text_pole" data-f="基调" rows="2" style="width:100%">${escapeHtml(d.基调 ?? '')}</textarea>
        <label>开场<textarea class="text_pole" data-f="开场" rows="2" style="width:100%">${escapeHtml(d.开场 ?? '')}</textarea></label><small data-split-hint="开场"></small><small data-split-hint="基调"></small>
        <details data-role="setup-categories"><summary><b>剧情类别 *</b>（多选，也能自己填）<small data-role="category-summary" style="display:block"></small></summary>
        <div style="display:flex;flex-direction:column;gap:.2em;max-height:10em;overflow:auto">${CATEGORIES.map(k => `<label class="checkbox_label"><input type="checkbox" data-cat="${k}" ${(d.类别 ?? []).includes(k) ? 'checked' : ''}> ${k}</label>`).join('')}</div>
        <input class="text_pole" data-f="自填" style="width:100%" placeholder="自己填，用、隔开" value="${escapeHtml(own.join('、'))}"></details>
        <label style="display:block;margin:.5em 0 .1em"><b>故事节奏</b>（选填，不选就是中）</label>
        <div style="display:flex;flex-wrap:wrap;gap:.3em;align-items:center">
            <select class="text_pole" data-f="节奏" style="flex:0 0 auto;width:auto">${[['中', '中（默认）'], ['慢', '慢'], ['快', '快']].map(([v, label]) => `<option value="${v}" ${(d.节奏 ?? '中') === v ? 'selected' : ''}>${label}</option>`).join('')}</select>
            <small data-role="pace-hint" style="flex:1 1 12em">${escapeHtml(PACE_HINT[d.节奏 ?? '中'] ?? '')}</small>
        </div>
        ${setupRolesHtml({ names: intimateNames, crew, must: mustCast, intimate, player: setupPersona, tier })}
        <label>玩家性别 <select class="text_pole" data-f="玩家性别">${['', '男', '女', '其他'].map(g => `<option value="${g}"${(d.玩家性别 ?? '') === g ? ' selected' : ''}>${g || '不写'}</option>`).join('')}</select></label>
        <details style="margin:.5em 0"><summary>开场时间（选填）</summary>
          <div style="display:flex;flex-wrap:wrap;gap:.3em">
            <input class="text_pole" data-t="日期" placeholder="日期 2000-01-31" style="flex:1 1 9em" value="${escapeHtml(t.日期 ?? '')}">
            <select class="text_pole" data-t="时段" style="flex:0 0 auto;width:auto">${['', ...(t.尺度?.时段?.length ? t.尺度.时段 : ['早上', '上午', '中午', '下午', '傍晚', '晚上', '深夜', '凌晨'])].map(p => `<option value="${escapeHtml(p)}" ${t.时段 === p ? 'selected' : ''}>${escapeHtml(p) || '时段'}</option>`).join('')}</select>
            <input class="text_pole" data-t="从哪天算" placeholder="从哪天算第一天（选填）" style="flex:1 1 9em" value="${escapeHtml(t.从哪天算 ?? '')}">
            <input class="text_pole" data-t="第几天" placeholder="开场是第几天" style="flex:0 0 7em" value="${t.第几天 ?? ''}">
            <input class="text_pole" data-t="天气" placeholder="天气：小雨 3 ｜ 阴 2 ｜ 晴 2" style="flex:1 1 100%" value="${escapeHtml((t.天气 ?? []).map(x => `${x.种} ${x.份}`).join(' ｜ '))}">
            <input class="text_pole" data-t="气温" placeholder="气温（一句话）" style="flex:1 1 100%" value="${escapeHtml(t.气温 ?? '')}">
            <small style="flex:1 1 100%">时间尺度（选填）：这一局一格时间按什么走。一跳几个月、几年的局（远行、几代人）选月或年，"第几天"就成了第几年；不选就是按天、一天八段。时间尺度也决定局势每隔多久推一次。</small>
            <select class="text_pole" data-t="尺度单位" style="flex:0 0 auto;width:auto">${['', '小时', '天', '月', '年'].map(u => `<option value="${u}" ${(t.尺度?.单位 ?? '') === u ? 'selected' : ''}>${u ? `按${u}` : '按天（默认）'}</option>`).join('')}</select>
            <input class="text_pole" data-t="尺度时段" placeholder="一格里分哪几段，用、隔开（按年常写：春、夏、秋、冬；不填用默认）" style="flex:1 1 14em" value="${escapeHtml((t.尺度?.时段 ?? []).join('、'))}">
          </div></details>
        <details style="margin:.5em 0" ${rows.length ? 'open' : ''}><summary>人物开场状态（选填，多条，可自己加行）</summary>
          <small style="display:block;margin:.2em 0">开场那一刻这个人怎么样，之后跟着剧情变：在哪（开场不在场的人，镜头不写他、门上不挂他）、身体（每次都带着，好了、加重了跟着改）、心事（开场那场戏里带着，慢慢淡）、手头的事（时间到了替他推进）、约定（到日子给当事人）、欠账（还了才减）、名声（那个圈子的人照着待他）；住处、家当、车、手上的钱也在这儿填。</small>
          <div data-role="rows">${rows.map(openRowHtml).join('')}</div>
          <div class="menu_button" data-role="row-add" style="display:inline-block;margin-top:.3em" title="增加一行设定，建议只填确认的事实。">加一行</div>
        </details>
        <details data-role="backstories" style="margin:.5em 0"><summary data-role="backstory-summary">前史 0 条，其中秘密 0 条</summary><div data-role="backstory-rows">${(d.前史 ?? []).map(row => setupBackstoryHtml(row, backstoryNames)).join('')}</div><button type="button" class="menu_button" data-back-add title="增加一条本局前史。">加前史</button></details>
        ${storyList('核心主线', '主线', d.主线 ?? [])}
        ${storyList('必要剧情', '必要剧情', (d.储备线 ?? []).filter(x => x.可选 === false))}
        <label>其他<textarea class="text_pole" data-f="其他" rows="3" style="width:100%">${escapeHtml(d.其他 ?? '')}</textarea></label>
        <button type="button" class="menu_button" style="display:inline-block;width:auto;min-width:7em;white-space:nowrap" data-split-other title="用开局单模型分格，只回填表单，核对后确认才生效。">拆进各格</button><small data-split-state>${s.splitReady ? '拆完先核对；取消表单不保存，但已发生的模型费用不会退回。' : '要先配开局单那档的模型'}</small>
        <small data-unshown>${s.unshown?.length ? `还有：${escapeHtml(s.unshown.join('、'))}——在“编辑全文”里改。` : ''}</small>
      </div>`;
    let form = null, initialForm = null, splitChanged = false, splitting = false;
    let confirmedForm;
    const extraAccepted = [];
    const result = await c.callGenericPopup(html, c.POPUP_TYPE.TEXT, '', {
        okButton: '确认生效', cancelButton: '取消', wide: true, allowVerticalScrolling: true,
        customButtons: [{ text: '先存草稿', result: c.POPUP_RESULT.CUSTOM1 }],
        onOpen: popup => {
            refreshSetupPickers(popup.dlg);
            refreshBackstories(popup.dlg, backstoryNames);
            initialForm = setupFormSnapshot(popup.dlg);
            const splitButton = popup.dlg.querySelector('[data-split-other]'), other = popup.dlg.querySelector('[data-f="其他"]');
            const refreshSplit = () => { splitButton.disabled = splitting || !s.splitReady || !other.value.trim(); };
            refreshSplit();
            popup.dlg.addEventListener('input', e => { if (e.target?.type !== 'checkbox') refreshSetupPickers(popup.dlg); refreshSplit(); });
            const box = popup.dlg.querySelector('[data-role="rows"]');
            popup.dlg.addEventListener('click', async e => {
                const addStory = e.target?.closest?.('[data-story-add]');
                if (addStory) popup.dlg.querySelector(`[data-story="${addStory.dataset.storyAdd}"]`).insertAdjacentHTML('beforeend', setupStoryRowHtml());
                e.target?.closest?.('[data-story-delete]')?.closest('[data-story-row]')?.remove();
                if (e.target?.closest?.('[data-split-other]') && !splitButton.disabled) {
                    splitting = true; refreshSplit();
                    try {
                        const source = other.value, estimate = await api('setup-split', { chatKey, source, estimate: true });
                        const price = estimate.usd == null ? '单价未配，无法估算费用' : `按输出上限粗估约 $${estimate.usd.toFixed(3)}`;
                        const yes = await c.callGenericPopup(`用开局单那档模型 ${escapeHtml(estimate.model)} 拆这段“其他”，预计约 ${estimate.calls} 次调用，${price}；长段或重试可能增加调用。拆完只回填表单，核对后点“确认生效”才保存；取消表单不保存，已发生的费用不会退回。继续吗？`, c.POPUP_TYPE.CONFIRM);
                        if (yes !== c.POPUP_RESULT.AFFIRMATIVE) return;
                        const r = await api('setup-split', { chatKey, source, confirm: true }, 1800000);
                        if (!popup.dlg.isConnected) return;
                        if (!r.ok) throw new Error(r.error);
                        for (const [key, items] of [['主线', r.data.主线 ?? []], ['必要剧情', (r.data.储备线 ?? []).filter(x => x.可选 === false)]]) for (const row of items) popup.dlg.querySelector(`[data-story="${key}"]`).insertAdjacentHTML('beforeend', setupStoryRowHtml(row, true));
                        for (const row of r.data.前史 ?? []) popup.dlg.querySelector('[data-role="backstory-rows"]').insertAdjacentHTML('beforeend', setupBackstoryHtml({ ...row, 秘密: !!row.不让谁知道?.length, 拆分原格: row }, setupBackstoryNames(popup.dlg, backstoryNames)));
                        for (const row of r.rows ?? []) box.insertAdjacentHTML('beforeend', openRowHtml(row));
                        for (const key of ['基调', '开场']) if (r.data[key]) popup.dlg.querySelector(`[data-split-hint="${key}"]`).textContent = `拆出来的${key}是：${r.data[key]}；要用就自己替换。`;
                        if (Object.values(r.extra ?? {}).some(rows => rows.length)) {
                            const take = await c.callGenericPopup(`<p>这些放进开局单吗（在“编辑全文”里能看到）？确认表单前仍不会保存。</p><pre style="white-space:pre-wrap">${escapeHtml(r.extraText)}</pre>`, c.POPUP_TYPE.CONFIRM);
                            if (take === c.POPUP_RESULT.AFFIRMATIVE) extraAccepted.push(r.extra);
                            else r.data.其他 = [r.data.其他, r.extraText].filter(Boolean).join('\n');
                        }
                        other.value = r.data.其他 ?? ''; splitChanged = true;
                        refreshBackstories(popup.dlg, backstoryNames);
                        popup.dlg.querySelector('[data-split-state]').textContent = `已回填，${r.unchecked?.length ?? 0} 条原文未对上（⚠），请核对；确认生效才保存。`;
                    } catch (error) { globalThis.toastr?.warning(error.message || '没拆成，稍后再试'); }
                    finally { splitting = false; refreshSplit(); }
                }
                if (e.target?.closest?.('[data-back-add]')) popup.dlg.querySelector('[data-role="backstory-rows"]').insertAdjacentHTML('beforeend', setupBackstoryHtml({}, setupBackstoryNames(popup.dlg, backstoryNames)));
                e.target?.closest?.('[data-back-delete]')?.closest('[data-backstory-row]')?.remove();
                if (e.target?.closest?.('[data-back-add],[data-back-delete]')) refreshBackstories(popup.dlg, backstoryNames);
                if (e.target?.closest?.('[data-role="row-add"]')) box.insertAdjacentHTML('beforeend', openRowHtml());
                const del = e.target?.closest?.('[data-role="row-del"]');
                if (del) del.closest('[data-row]')?.remove();
                if (e.target?.closest?.('[data-role="intimate-add"]')) popup.dlg.querySelector('[data-role="intimate-others"]').insertAdjacentHTML('beforeend', setupIntimateOtherHtml(undefined, intimateNames));
                e.target?.closest?.('[data-role="intimate-del"]')?.closest('[data-intimate-other]')?.remove();
            });
            // 换了哪一类，"是什么"的示例跟着换；换了节奏，旁边的小字跟着换
            popup.dlg.addEventListener('change', e => {
                if (e.target?.matches?.('[data-back-known]') && e.target.checked) {
                    const row = e.target.closest('[data-backstory-row]');
                    for (const input of row.querySelectorAll('[data-back-known]')) if (input !== e.target && (e.target.value === '所有人' || input.value === '所有人')) input.checked = false;
                }
                if (e.target?.dataset?.pick === '必要角色') e.target.dataset.explicit = String(e.target.checked);
                refreshSetupPickers(popup.dlg);
                refreshBackstories(popup.dlg, backstoryNames);
                if (e.target?.dataset?.f === '节奏') { const hint = popup.dlg.querySelector('[data-role="pace-hint"]'); if (hint) hint.textContent = PACE_HINT[e.target.value] ?? ''; return; }
                if (e.target?.dataset?.r !== '类') return;
                const input = e.target.closest('[data-row]')?.querySelector('[data-r="是"]');
                if (input) input.placeholder = OPEN_ROW_HINT[e.target.value] ?? '';
            });
        },
        onClosing: popup => {
            if (splitting && [c.POPUP_RESULT.AFFIRMATIVE, c.POPUP_RESULT.CUSTOM1].includes(popup.result)) { globalThis.toastr?.warning('还在拆分，请等结果回来再确认；也可以取消表单。'); return false; }
            const q = sel => popup.dlg.querySelector(sel);
            const time = Object.fromEntries([...popup.dlg.querySelectorAll('[data-t]')].map(x => [x.dataset.t, x.value.trim()]));
            // 时间尺度（章程 G2）：两小格并成"尺度"那一格；都空着就是按天
            if (time.尺度单位 || time.尺度时段) time.尺度 = { 单位: time.尺度单位 || '天', 时段: time.尺度时段 };
            delete time.尺度单位; delete time.尺度时段;
            const orig = el => { try { return el.dataset.orig ? JSON.parse(el.dataset.orig) : null; } catch { return null; } };
            form = {
                基调: q('[data-f="基调"]').value, 开场: q('[data-f="开场"]').value, 主线: setupStoryPicked(popup.dlg, '主线'), 必要剧情: setupStoryPicked(popup.dlg, '必要剧情'), 拆分补充: extraAccepted,
                必要角色: castPicked(popup.dlg, '必要角色').filter(n => !castPicked(popup.dlg, '主角团').includes(n)), 玩家性别: q('[data-f="玩家性别"]').value, 主角团: castPicked(popup.dlg, '主角团'), 其他: q('[data-f="其他"]').value,
                ...(tier !== 'SFW' ? { 亲密线: setupIntimatePicked(popup.dlg, setupPersona) } : {}),
                节奏: q('[data-f="节奏"]')?.value ?? '中',
                类别: [...[...popup.dlg.querySelectorAll('[data-cat]')].filter(x => x.checked).map(x => x.dataset.cat), ...q('[data-f="自填"]').value.split(/[、,，/]/).map(x => x.trim()).filter(Boolean)],
                时间: time,
                前史: setupBackstoryPicked(popup.dlg),
                // 后台不认这几行（旧版）就不带，免得把原有的几格当成删光了
                人物: Array.isArray(s.rows) ? [...popup.dlg.querySelectorAll('[data-row]')].map(el => ({ 谁: el.querySelector('[data-r="谁"]').value.trim(), 类: el.querySelector('[data-r="类"]').value,
                    是: el.querySelector('[data-r="是"]').value.trim(), 谁知道: el.querySelector('[data-r="谁知道"]').value.trim(), 原来: orig(el) })).filter(r => r.谁 || r.是) : undefined,
            };
            // 没改任何设定时沿用原字段与顺序；搜索、展开和收起不算修改。
            if (!splitChanged && s.confirmed && (!intimate.length || d.亲密线?.length) && setupFormSnapshot(popup.dlg) === initialForm) confirmedForm = form = { 基调: d.基调, 类别: d.类别 };
            const half = (form.人物 ?? []).filter(r => !r.谁 || !r.是);
            if (popup.result !== c.POPUP_RESULT.NEGATIVE && popup.result !== c.POPUP_RESULT.CANCELLED && (form.亲密线 ?? []).some(r => r.谁.length !== 2 || r.谁.some(n => !n) || r.谁[0] === r.谁[1])) {
                globalThis.toastr?.warning('亲密线每条要选两个不同的人；不要的点 ✕ 删掉');
                return false;
            }
            if (popup.result !== c.POPUP_RESULT.NEGATIVE && popup.result !== c.POPUP_RESULT.CANCELLED && half.length) {
                globalThis.toastr?.warning(`人物开场状态有 ${half.length} 行没填全（谁、是什么都要写；不要的点 ✕ 删掉）`);
                return false;
            }
            if (popup.result === c.POPUP_RESULT.AFFIRMATIVE && (!form.基调.trim() || !form.类别.length)) {
                globalThis.toastr?.warning(`还没填：${[!form.基调.trim() && '基调', !form.类别.length && '剧情类别'].filter(Boolean).join('、')}`);
                return false;
            }
            return true;
        },
    });
    if (result !== c.POPUP_RESULT.AFFIRMATIVE && result !== c.POPUP_RESULT.CUSTOM1) return;
    try {
        const r = await submitSetup(origin, { chatKey, form, confirm: result === c.POPUP_RESULT.AFFIRMATIVE }, setupPersona, form === confirmedForm ? undefined : () => JSON.stringify(form, null, 2));
        if (result === c.POPUP_RESULT.AFFIRMATIVE) { await applyOpeningAbsent(r, chatKey, origin.window); await showReceipt(r.receipt); }
        else globalThis.toastr?.info('存成草稿了，下次点"开局单 → 核对草稿"接着改。');
    } catch (error) { globalThis.toastr?.warning(error.message || '后台暂时连不上。'); }
}

async function applyOpeningAbsent(reply, chatKey, window) {
    const c = ctx(), group = currentGroup(c);
    if (state.chatKey !== chatKey || !localTarget(c, window) || !group || c.chat?.some(m => m.is_user) || !Array.isArray(reply?.openingAbsent)) return;
    const camera = cameraOf(c)?.avatar, disabled = new Set(group.disabled_members ?? []), added = [], addedAvatars = [];
    const metadata = (c.chatMetadata.rp_emergence ??= {});
    metadata.openingMuted ??= [];
    const handled = new Set(metadata.openingMuted), before = handled.size;
    const openingAvatars = new Set((c.chat ?? []).filter(m => !m.is_user && !m.is_system && !m.extra?.rp_vis).map(m => m.original_avatar).filter(Boolean));
    for (const avatar of new Set(reply.openingAbsent)) {
        if (openingAvatars.has(avatar)) continue;
        const card = c.characters.find(x => x.avatar === avatar);
        if (!card || avatar === camera || card.name === c.name1 || !group.members.includes(avatar) || handled.has(avatar)) continue;
        handled.add(avatar);
        if (disabled.has(avatar)) continue;
        disabled.add(avatar); added.push(card.name); addedAvatars.push(avatar);
    }
    if (added.length) {
        await changeMembers([...disabled].filter(a => !group.disabled_members?.includes(a)), async () => {
            group.disabled_members = [...disabled];
            await stGroups.editGroup(group.id, true, false);
        });
        if (typeof markSysMuted === 'function' && currentGroup(ctx()) === group) await markSysMuted(group, addedAvatars.filter(a => group.disabled_members?.includes(a)), true);   // T154h：开局单静音的人归系统
    }
    if (!localTarget(c, window)) return;
    if (handled.size !== before) {
        (ctx().chatMetadata.rp_emergence ??= {}).openingMuted = [...handled];
        await c.saveMetadata();
    }
    if (!added.length) return;
    await syncNow(true);
    globalThis.toastr?.info(`开场不在场的 ${added.join('、')} 已静音，到时候会自己来。想让他在场，手动取消静音就行。`);
}

const submitSetup = (origin, body, persona, keep) => api('setup', body, undefined, { origin, keep, prepare: body.confirm && (async () => {
    await sendPersona(origin.chatKey);
    if (sameEdit(origin) && String(ctx().name1 ?? '').trim() !== persona) throw Error('人设变了，请重新打开开局单核对');
    if (sameEdit(origin)) Object.assign(body, { planPersona: persona, relationCards: await relationCardsFor(origin.chatKey) });
}) });
async function openSetupText(s) {
    const c = ctx(), chatKey = state.chatKey, setupPersona = String(c.name1 ?? '').trim();
    const origin = editOrigin();
    const current = s.draft?.text ?? s.confirmed?.text ?? null;
    if (!current) return pasteSetup(chatKey);
    const note = s.draft?.text
        ? `后台分好的草稿，还没生效。${s.draft.unchecked ? `带 ⚠ 的 ${s.draft.unchecked} 条在你的原文里没找到对应的话，请看一眼。` : ''}改完点"确认"，从现在起生效${s.confirmed ? '，替换现在那一版' : ''}。`
        : `现在生效的开局单（${new Date(s.confirmed.at).toLocaleString()} 确认）。改完点"确认"就换成新的一版。`;
    const { result, text } = await textPopup('开局单', [setupPersonaHtml(setupPersona), note, ...(s.intimateWarnings ?? [])].join('\n'), current, { ok: '确认', cancel: s.draft?.text ? '先放着' : '关闭', extra: '重新填写大纲' });
    if (result === c.POPUP_RESULT.AFFIRMATIVE) {
        const r = await submitSetup(origin, { chatKey, text, confirm: true }, setupPersona, s.draft?.text || text !== current ? text : '').catch(error => { if (error.code !== 'window-mismatch') throw error; globalThis.toastr?.warning(error.message); });
        if (r) { await applyOpeningAbsent(r, chatKey, origin.window); await showReceipt(r.receipt); }
    }
    else if (result === c.POPUP_RESULT.CUSTOM1) await pasteSetup(chatKey);
    else if (s.draft?.text && text !== current) await api('setup', { chatKey, text }, undefined, { origin, keep: text });   // 草稿改过的先存着
}

// ---------- 人物关系表 ----------
// 这一局的人各是谁、地盘、和谁什么关系、故事开始时知道什么、外人眼里什么样。规划者读全表；每个角色开口前只拿他自己那几行。
async function openRelations(append = '', draftId = null) {
    const c = ctx(), chatKey = state.chatKey;
    const r = await api('relations', { chatKey });
    if (draftId && (r.draft?.id !== draftId || r.people)) { globalThis.toastr?.warning('关系表或草稿变了，请重新打开核对。'); await refreshRelationsDraft(); return false; }
    const blank = '【说明】\n【公开】（谁都知道的）\n【备注】\n【不在了】（规划不排）\n【人】\n\n## 人名\n又名：\n现在：\n地盘：\n关系：\n· 某人：怎样\n开局知道：\n· \n开局不知道：\n· \n';
    const note = r.text
        ? `这一局的关系表，${r.people} 人。${r.unsure.length ? `有待核或待定的：${r.unsure.join('、')}。` : ''}"开局不知道"只给规划者看，不会递给角色。改完点"保存"，下一轮起生效。`
        : '这一局还没有关系表。照下面的格子写（一人一段，"## 人名"开头），保存后下一轮起生效。';
    // 开场之后的变化（按账本和规划自动更新，跟着删消息、改稿、分支走）：只给看，不在这里改。
    const later = r.now?.length ? `<br><b>开场之后变了的（自动，跟着剧情走）：</b><br>${r.now.map(escapeHtml).join('<br>')}` : '';
    const start = append ? `${r.text ?? ''}\n\n${append}`.trim() + '\n' : r.text ?? blank;
    const { result, text } = await textPopup('人物关系表', (append ? '<b>最后面接着的是从素材整理出来的，核对、删改后保存。</b><br>' : '') + note + later, start, { ok: '保存', cancel: '关闭' });
    if (result === c.POPUP_RESULT.AFFIRMATIVE && text !== (r.text ?? blank)) {
        const saved = await api('relations', { chatKey, text, ...(draftId ? { draftId } : {}) }, undefined, { keep: text });
        await refreshRelationsDraft();
        globalThis.toastr?.success(`关系表已保存（${saved.people} 人）。`);
        return true;
    }
    return false;
}

// ---------- 剧情素材（开局单设计稿 §四） ----------
// 传上来 → 后台看一眼提用法（开局单／关系表／参考资料，几分钱）→ 你点哪种就按哪种处理：
// 开局单＝分到各格进草稿；关系表＝整理成格子接在原表后面让你核对；参考资料＝存进这一局的资料夹，参谋按问题翻相关的几段。
async function openMaterials() {
    const c = ctx(), chatKey = state.chatKey;
    let items = (await api('material', { chatKey })).items ?? [];
    let dlg = null, timer = null;
    const STATUS = { looking: '后台在看……', ready: '', working: '在整理……', drafted: '整理好了', applied: '已处理' };
    const draw = () => {
        if (!dlg) return;
        dlg.querySelector('[data-role="mat-list"]').innerHTML = items.length ? items.map(x => `<div style="margin:.5em 0;padding:.3em .5em;border-left:3px solid var(--SmartThemeQuoteColor,#e88)">
            <b>${escapeHtml(x.name)}</b> <small style="opacity:.7">${x.chars} 字 · ${STATUS[x.status] ?? x.status}${x.status === 'applied' ? `（当${escapeHtml(x.kind ?? '')}）` : ''}</small>
            ${x.summary ? `<div><small>${escapeHtml(x.summary)}</small></div>` : ''}
            ${x.kind && x.status === 'ready' ? `<div><small>后台建议：当<b>${escapeHtml(x.kind)}</b>${x.why ? `（${escapeHtml(x.why)}）` : ''}</small></div>` : ''}
            ${x.error ? `<div><small style="color:var(--warning,orange)">没整理成：${escapeHtml(x.error)}</small></div>` : ''}
            <div class="flex-container" style="gap:4px;margin-top:.2em">${x.status === 'drafted' ? `<div class="menu_button" style="width:auto" data-mat-open="${escapeHtml(x.name)}" title="核对关系表草稿，建议确认后生效。">打开关系表核对</div>` : ''}
              ${['ready', 'drafted'].includes(x.status) ? ['开局单', '关系表', '参考资料'].map(k => `<div class="menu_button" style="width:auto${k === x.kind ? ';font-weight:bold' : ''}" data-mat-use="${escapeHtml(x.name)}" data-kind="${k}" title="指定素材用途，会调模型，建议先核对。">当${k}</div>`).join('') : ''}
              <div class="menu_button" style="width:auto" data-mat-remove="${escapeHtml(x.name)}" title="删除本局素材，建议先留备份。">删</div></div></div>`).join('') : '<small style="opacity:.7">还没传过素材。</small>';
    };
    const poll = () => { clearTimeout(timer); if (dlg && items.some(x => x.status === 'looking' || x.status === 'working')) timer = setTimeout(async () => { try { items = (await api('material', { chatKey })).items ?? items; } catch {} draw(); poll(); }, 3000); };
    const html = `<h3>剧情素材</h3><p><small>txt、md、json、csv 都行（可以一次选几份）。传上来后台先看一眼、说该当什么用，你点了才处理：当开局单会分到各格进草稿；当关系表会整理成格子接在原表后面给你核对（调用一次“每条总结”环节的模型）；当参考资料就存着，参谋按问题翻相关的几段。</small></p>
        <input type="file" data-role="mat-file" multiple accept=".txt,.md,.markdown,.json,.csv">
        <div data-role="mat-list" style="text-align:left;max-height:55vh;overflow-y:auto;margin-top:.4em"></div>`;
    await c.callGenericPopup(html, c.POPUP_TYPE.TEXT, '', {
        okButton: '关闭', wide: true, allowVerticalScrolling: true,
        onOpen: popup => {
            dlg = popup.dlg;
            dlg.querySelector('[data-role="mat-file"]').addEventListener('change', async e => {
                const files = [...(e.target.files ?? [])];
                if (!files.length) return;
                try {
                    const read = await Promise.all(files.map(f => f.text().then(text => ({ name: f.name, text }))));
                    items = (await api('material', { chatKey, files: read }, 60000)).items ?? items;
                    globalThis.toastr?.info(`传上去了 ${files.length} 份，后台在看。`);
                } catch (error) { globalThis.toastr?.warning(error.message || '没传上去。'); }
                e.target.value = '';
                draw(); poll();
            });
            dlg.addEventListener('click', async e => {
                const a = e.target.closest('[data-mat-use],[data-mat-remove],[data-mat-open]');
                if (!a) return;
                try {
                    if (a.dataset.matRemove) items = (await api('material', { chatKey, remove: a.dataset.matRemove })).items ?? items;
                    else if (a.dataset.matOpen) {
                        const r = await api('material', { chatKey, use: { name: a.dataset.matOpen, kind: '关系表' } });
                        if (r.draft && await openRelations(r.draft)) items = (await api('material', { chatKey, done: a.dataset.matOpen })).items ?? items;
                    } else {
                        const r = await api('material', { chatKey, use: { name: a.dataset.matUse, kind: a.dataset.kind } });
                        items = r.items ?? items;
                        if (r.started === 'setup') { globalThis.toastr?.info('在分到开局单各格，一两分钟，好了会提醒。'); watchSetup(chatKey); }
                        if (r.started === 'relations') globalThis.toastr?.info('在整理成关系表的格子，好了这里会出"打开关系表核对"。');
                    }
                } catch (error) { globalThis.toastr?.warning(error.message || '后台暂时连不上。'); }
                draw(); poll();
            });
            draw(); poll();
        },
        onClose: () => { clearTimeout(timer); dlg = null; },
    });
}

// 左下角魔棒菜单里的"开局单"：从哪个窗口点开就是哪个窗口；还没接入的先问一句接不接。
function addWand() {
    const menu = document.querySelector('#extensionsMenu');
    if (!menu) { setTimeout(addWand, 1000); return; }
    if (menu.querySelector('#rpe_wand_setup')) return;
    const item = document.createElement('div');
    item.id = 'rpe_wand_setup';
    item.className = 'list-group-item flex-container flexGap5';
    item.innerHTML = '<div class="fa-solid fa-scroll extensionsMenuExtensionButton"></div><span>开局单（RP：幕后）</span>';
    item.addEventListener('click', () => wandSetup().catch(() => {}));
    menu.append(item);
}
async function wandSetup() {
    const c = ctx();
    if (!settings().enabled) { globalThis.toastr?.info('RP：幕后没开（扩展面板里的总开关）。'); return; }
    if (!state.chatKey) {
        if (!chatIds(c).stChatId) { globalThis.toastr?.info('先打开一个聊天窗口。'); return; }
        if (!(await c.callGenericPopup('这个窗口还没接入 RP：幕后。现在接入，再填开局单？', c.POPUP_TYPE.CONFIRM))) return;
        await join();
    }
    if (state.chatKey) await openSetup();
}

// 局预设（收口计划第 5 件）：把这一局的开局单、名册、关系表、素材包、离开时怎么算存成一份；新局一键套上；导出、导入成文件（别的副本用）。
async function openPresets() {
    const c = ctx(), chatKey = state.chatKey;
    const box = document.createElement('div');
    box.style.textAlign = 'left';
    let list = (await api('preset', { chatKey })).presets;
    const draw = () => {
        box.innerHTML = `<h3>局预设</h3>
            <p><small>把这一局的开局单、名册、关系表、素材包选择、离开时怎么算存成一份；开新局时一键套上，套完照样能改，和原来那一局互不影响。不带记住的事和规划。预置的无卡人物会保留，剧情里长出来的新面孔保存时可选择带上。不花钱。</small></p>
            <div style="display:flex;gap:.4em;flex-wrap:wrap;margin:.4em 0">
              <input class="text_pole" data-f="name" placeholder="起个名字" style="flex:1 1 12em">
              <button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-p="save" type="button" title="保存本局起跑设定，建议新局确认后存。">把这一局存成预设</button>
              <button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-p="import" type="button" title="导入局预设文件，建议核对后再套。">从文件导入</button>
              <input type="file" accept=".json,application/json" data-f="file" hidden>
            </div>
            ${list.map(p => `<div data-name="${escapeHtml(p.name)}" style="margin:.4em 0;padding:.3em .6em;border-left:3px solid var(--SmartThemeQuoteColor,#888)">
              <b>${escapeHtml(p.name)}</b> <small style="opacity:.8">${escapeHtml(new Date(p.savedAt).toLocaleString())} · ${p.setup ? '有开局单' : '没有开局单'} · 名册 ${p.people} 人 · 关系表 ${p.relations} 人 · 素材包：${escapeHtml(p.pack ?? '不用')}</small>
              <div style="display:flex;gap:.4em;flex-wrap:wrap;margin-top:.3em">
                <button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-p="apply" type="button" title="替换本局起跑设定，建议新局使用。">套到这一局</button>
                <button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-p="export" type="button" title="导出这份预设，建议分享前查私有内容。">导出成文件</button>
                <button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-p="remove" type="button" title="移除此项，建议确认有备份再点。">删</button>
              </div></div>`).join('') || '<p><small>还没有预设。</small></p>'}`;
    };
    const reload = () => Promise.all([api('pack', { chatKey }).then(p => { state.pack = p; }), api('absence', { chatKey }).then(a => { state.absence = a; })]).catch(() => {}).then(() => render());
    box.addEventListener('click', async event => {
        const act = event.target?.dataset?.p;
        if (!act) return;
        const name = event.target.closest('[data-name]')?.dataset.name;
        try {
            if (act === 'save') {
                const keep = box.querySelector('[data-f="name"]').value, n = keep.trim();
                if (!n) { globalThis.toastr?.warning('先起个名字。'); return; }
                if (list.some(p => p.name === n) && !(await c.callGenericPopup(`已经有一份叫"${escapeHtml(n)}"的预设，换成这一局现在的样子？`, c.POPUP_TYPE.CONFIRM))) return;
                const { cast } = await api('cast', { chatKey }, undefined, { keep });
                const grown = cast.filter(e => String(e.avatar).startsWith('face:') && e.role === '新面孔' && e.set_by !== 'user').length;
                const includeGrownFaces = grown > 0 && !!(await c.callGenericPopup(`要不要把这一局长出来的 ${grown} 个新面孔一起存`, c.POPUP_TYPE.CONFIRM));
                list = (await api('preset', { chatKey, save: n, includeGrownFaces }, undefined, { keep })).presets;
                globalThis.toastr?.success('存好了。');
            }
            // 先 return：后面的 draw() 会把这个隐藏的文件框换掉，选完文件的 change 落在已经不在页面上的旧框上，就没反应了（用户 10/22）
            if (act === 'import') { box.querySelector('[data-f="file"]').click(); return; }
            if (act === 'apply') {
                const { window } = editOrigin();
                const ok = await c.callGenericPopup(`把"${escapeHtml(name)}"套到这一局？这一局现在的开局单、名册、关系表、素材包、离开时怎么算会换成预设里的（原来的样子后台另存了一份）。`, c.POPUP_TYPE.CONFIRM);
                if (!ok) return;
                const r = await api('preset', { chatKey, apply: name });
                await applyOpeningAbsent(r, chatKey, window);
                list = r.presets;
                for (const warning of r.applied.warnings ?? []) globalThis.toastr?.warning(warning);
                globalThis.toastr?.success(`套好了：名册 ${r.applied.people} 人${r.applied.setup ? '、开局单' : ''}${r.applied.relations ? '、关系表' : ''}${r.applied.pack ? `、素材包"${r.applied.pack}"` : ''}。`);
                await reload();
            }
            if (act === 'export') {
                const { preset } = await api('preset', { export: name });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(new Blob([JSON.stringify(preset, null, 1)], { type: 'application/json' }));
                a.download = `局预设-${name}.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 5000);
            }
            if (act === 'remove') {
                if (!(await c.callGenericPopup(`删掉预设"${escapeHtml(name)}"？已经套过它的局不受影响。`, c.POPUP_TYPE.CONFIRM))) return;
                list = (await api('preset', { remove: name })).presets;
            }
        } catch (error) { globalThis.toastr?.error(error.message); }
        draw();
    });
    box.addEventListener('change', async event => {
        if (event.target?.dataset?.f !== 'file' || !event.target.files?.[0]) return;
        try {
            const data = JSON.parse(await event.target.files[0].text());
            list = (await api('preset', { import: data })).presets;
            globalThis.toastr?.success(`导入了"${data.name}"。`);
        } catch (error) { globalThis.toastr?.error(`导入不了：${error.message}`); }
        draw();
    });
    draw();
    await c.callGenericPopup(box, c.POPUP_TYPE.TEXT, '', { wide: true, allowVerticalScrolling: true, okButton: '关闭' });
}

// 提示词位置（D-116）：当前预设的条目按次序列出来（灰的，只能在 ST 的提示词管理里改），后台那几块标在它们该在的位置；
// 一键把那几块加进当前预设（之后在 ST 的提示词管理里拖拽、改深度），或者移除；预设里没有的按这里设的深度放。
async function openPlaces() {
    const c = ctx();
    const box = document.createElement('div');
    box.style.textAlign = 'left';
    let preview = null;
    const window = state.loadedWindow;
    const draw = () => {
        const m = promptManagerNow();
        const covered = coveredByPreset();
        const places = settings().places ?? {};
        const presetName = c.chatCompletionSettings?.preset_settings_openai ?? '（不明）';
        const previewText = preview?.();
        const ours = id => BLOCKS.some(b => b.id === id);
        const cameraRows = m?.activeCharacter ? m.getPromptOrderForCharacter(m.activeCharacter).map(e => { const q = m.serviceSettings.prompts.find(p => p.identifier === e.identifier) ?? { name: e.identifier }; return `<label style="display:block"><input type="checkbox" data-camera-keep="${escapeHtml(e.identifier)}" ${settings().cameraKeep.includes(e.identifier) ? 'checked' : ''}> 旁白也用：${escapeHtml(ST_NAMES[e.identifier] ?? q.name ?? e.identifier)}</label>`; }).join('') : '<small>提示词管理还没载好。</small>';
        const selectedBooks = Array.isArray(stWorldInfo?.selected_world_info) ? stWorldInfo.selected_world_info : [];
        const cameraBookRows = selectedBooks.map(name => `<label style="display:block"><input type="checkbox" data-camera-book="${escapeHtml(name)}" ${settings().cameraBooks?.[name] !== false ? 'checked' : ''}> 旁白也用这本书：${escapeHtml(name)}</label>`).join('') || '<small>当前没有选中的全局世界书。</small>';
        let listHtml = '<p><small>眼下用的不是对话补全类的接口（或者提示词管理还没载好），只能按下面设的位置放。</small></p>';
        if (m?.activeCharacter) {
            const order = m.getPromptOrderForCharacter(m.activeCharacter).filter(e => e.enabled);
            const byId = id => m.serviceSettings.prompts.find(p => p.identifier === id) ?? { identifier: id, name: id };
            const rows = order.map(e => byId(e.identifier));
            // 预设里没有的后台块，按面板设的位置标出来（虚线）
            const virtual = BLOCKS.filter(b => !covered.has(b.id.slice(4))).map(b => ({ identifier: b.id, name: b.name, injection_position: b.position, injection_depth: Number.isInteger(places[b.id.slice(4)]) ? places[b.id.slice(4)] : b.depth, virtual: true }));
            const relative = rows.filter(p => (p.injection_position ?? 0) !== 1);
            // 预设里没有的、不插进聊天的几块：ST 只能放在主提示词后面
            const vRel = virtual.filter(v => v.injection_position === 0);
            if (vRel.length) relative.splice(Math.max(0, relative.findIndex(p => p.identifier === 'main')) + 1, 0, ...vRel);
            const inChat = [...rows.filter(p => p.injection_position === 1), ...virtual.filter(v => v.injection_position === 1)].sort((a, b) => (b.injection_depth ?? 4) - (a.injection_depth ?? 4));
            const line = (p, extra = '') => `<div style="padding:.15em .4em;margin:.1em 0;${ours(p.identifier) ? `border-left:3px ${p.virtual ? 'dashed' : 'solid'} var(--SmartThemeQuoteColor,#e88);font-weight:bold` : 'opacity:.55'}">${escapeHtml(ST_NAMES[p.identifier] ?? p.name ?? p.identifier)}${p.virtual ? '<small style="font-weight:normal">（预设里没有，按面板设的放）</small>' : ''}${extra}</div>`;
            listHtml = `<h4>当前预设「${escapeHtml(presetName)}」里，发给模型的次序</h4>
              <p><small>灰的是预设自己的条目，只能在 ST 的提示词管理里拖（左上第一个图标 → 最下面的提示词列表）；带色的是后台那几块（实线＝在预设里，虚线＝预设里没有、按面板设的放）。世界书条目、作者注释、角色备注按它们自己的设置插进聊天，这里不列。</small></p>
              ${relative.map(p => line(p)).join('')}
              ${inChat.length ? `<div style="margin:.4em 0 .1em"><small>插进聊天记录里的（倒数第几条之前；0＝所有消息之后）：</small></div>${inChat.map(p => line(p, `<small style="font-weight:normal">　倒数第 ${p.injection_depth ?? 4} 条</small>`)).join('')}` : ''}`;
        }
        const fallback = BLOCKS.filter(b => !covered.has(b.id.slice(4)));
        box.innerHTML = `<h3>提示词位置</h3>
            <p><small>把幕后提示词加进预设以后，可以在 ST 的提示词管理里拖拽定次序、改深度和角色，也可以在宏的前后加自己的话。每个预设各存各的；换了没加过的预设，就按下面设的位置放。</small></p>
            ${listHtml}
            <h4>旁白</h4>
            <p><small>旁白这一轮默认只保留聊天记录、世界书和后台场记。下面勾选的预设条目也会保留。</small></p>
            ${cameraRows}
            <p><small>全局世界书（默认都给旁白；取消勾选规则书后只在角色回合使用）。</small></p>
            ${cameraBookRows}
            <p><small>如果 ST 关闭了“优先角色提示词／优先角色后历史指令”，或预设条目勾选了“禁止覆盖”，卡里的镜头定义不能替掉预设主提示词。</small></p>
            <div style="display:flex;gap:.4em;flex-wrap:wrap;margin:.5em 0"><button class="menu_button" data-p="camera-fill" type="button" title="补旁白主提示词，建议先备份原卡。">旁白卡补主提示词</button><button class="menu_button" data-p="camera-last" type="button" title="查看旁白请求，建议排错时用。">看旁白这一轮发了什么</button></div>
            <h4>幕后提示词</h4>
            ${BLOCKS.map(b => {
                const inPreset = covered.has(b.id.slice(4));
                const d = places[b.id.slice(4)];
                return `<div style="margin:.4em 0;padding:.2em .5em;border-left:3px solid var(--SmartThemeQuoteColor,#888)">
                  <b>${escapeHtml(b.name)}</b> <small style="opacity:.8">${escapeHtml(b.help)}</small><br>
                  ${inPreset ? '<small>在当前预设里：位置照预设（去 ST 的提示词管理里改）</small>'
                    : b.position === 0 ? `<small>预设里没有：跟在主提示词后面${b.before ? '（加进预设后放在聊天记录之前）' : ''}</small>`
                    : `<small>预设里没有：插在倒数第</small> <input class="text_pole" data-place="${b.id.slice(4)}" type="number" min="0" max="50" value="${Number.isInteger(d) ? d : ''}" placeholder="${b.depth}" style="width:4em;display:inline-block"> <small>条之前（0＝最后；空着＝默认 ${b.depth}）</small>`}
                </div>`;
            }).join('')}
            <div style="display:flex;gap:.4em;flex-wrap:wrap;margin:.6em 0">
              ${m?.activeCharacter && fallback.length ? '<button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-p="add" type="button" title="补场记位置，建议先检查当前预设。">把几块加进当前预设</button>' : ''}
              ${m?.activeCharacter && covered.size ? '<button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-p="remove" type="button" title="移除此项，建议确认有备份再点。">从当前预设里移除这几块</button>' : ''}
              ${state.chatKey ? '<button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-p="preview" type="button" title="查看本轮供料，建议排错时用。">看这一轮每块的内容</button>' : ''}
            </div>
            <p><small>加进预设以后要永久存进预设文件，在 ST 的预设那里点"更新当前预设"；不存的话换预设就没了。</small></p>
            ${previewText ? `<div style="white-space:pre-wrap;font-size:.9em;opacity:.9;max-height:40vh;overflow:auto;
                border:1px solid var(--SmartThemeBorderColor,#555);padding:.4em">${escapeHtml(previewText)}</div>` : ''}`;
    };
    box.addEventListener('change', event => {
        const cameraKeep = event.target?.dataset?.cameraKeep;
        if (cameraKeep) { const set = new Set(settings().cameraKeep); event.target.checked ? set.add(cameraKeep) : set.delete(cameraKeep); settings().cameraKeep = [...set]; saveExtensionSettings(); return; }
        const cameraBook = event.target?.dataset?.cameraBook;
        if (cameraBook) { settings().cameraBooks = { ...(settings().cameraBooks ?? {}), [cameraBook]: event.target.checked }; saveExtensionSettings(); return; }
        const k = event.target?.dataset?.place;
        if (!k) return;
        const v = event.target.value === '' ? null : Math.max(0, Math.min(50, parseInt(event.target.value, 10)));
        settings().places = { ...(settings().places ?? {}), [k]: Number.isInteger(v) ? v : undefined };
        saveExtensionSettings();
    });
    box.addEventListener('click', async event => {
        const act = event.target?.dataset?.p;
        if (!act) return;
        const m = promptManagerNow();
        try {
            if (act === 'camera-last') {
                const rows = (state.lastCameraPrompt ?? []).map(x => `<p><b>${escapeHtml(x.role ?? '')}</b><br>${escapeHtml(String(x.content ?? '').slice(0, 300))}</p>`).join('') || '<p>还没有记录。</p>';
                await c.callGenericPopup(rows, c.POPUP_TYPE.TEXT, '旁白这一轮', { wide: true, large: true, allowVerticalScrolling: true }); return;
            }
            if (act === 'camera-fill') {
                const cam = cameraOf(c); if (!cam) { globalThis.toastr?.warning('还没有旁白卡。'); return; }
                const prompt = await api('camera-card', {});
                const r = await fetch('/api/characters/merge-attributes', { method: 'POST', headers: { ...c.getRequestHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ avatar: cam.avatar, data: { system_prompt: prompt.system, post_history_instructions: prompt.phi } }) });
                if (!r.ok) throw new Error(`补写失败（${r.status}）`);
                await c.getCharacters(); globalThis.toastr?.success('旁白卡的主提示词和后历史指令已补好。'); return;
            }
            if (act === 'add' && m?.activeCharacter) {
                const addable = BLOCKS.filter(b => b.id !== 'rpe_status' || !covered.has('status'));
                const ok = await c.callGenericPopup(`在当前预设里加这些条目（已经有的不重复加）：${addable.map(b => `「${escapeHtml(b.name)}」`).join('、')}。背景放在主提示词后面，底子、想起的放在聊天记录之前，口袋、这一轮插在倒数第 4 条之前，状态板放在聊天记录之后。加完可以在 ST 的提示词管理里调整。`, c.POPUP_TYPE.CONFIRM);
                if (!ok) return;
                const order = m.getPromptOrderForCharacter(m.activeCharacter);
                let after = null;   // 插在聊天里的三块依次排在聊天记录后面
                for (const b of addable) {
                    if (!m.serviceSettings.prompts.some(p => p.identifier === b.id)) {
                        m.addPrompt({ name: b.name, role: 'system', content: b.content, injection_position: b.position, injection_depth: b.depth ?? 4, injection_order: 100, forbid_overrides: false }, b.id);
                    }
                    const have = order.find(e => e.identifier === b.id);
                    if (have) { have.enabled = true; continue; }
                    // 放在某一条之前（底子、想起的：聊天记录之前，按 BLOCKS 的次序排）
                    if (b.before) { const at = order.findIndex(e => e.identifier === b.before); order.splice(at >= 0 ? at : order.length, 0, { identifier: b.id, enabled: true }); continue; }
                    const anchor = order.findIndex(e => e.identifier === (b.anchor ?? after ?? 'chatHistory'));
                    order.splice(anchor >= 0 ? anchor + 1 : order.length, 0, { identifier: b.id, enabled: true });
                    if (!b.anchor) after = b.id;
                }
                await m.saveServiceSettings();
                m.render?.(false);
                globalThis.toastr?.success('加好了。去 ST 的提示词管理里看、拖；要永久存，点"更新当前预设"。');
            }
            if (act === 'remove' && m) {
                const ok = await c.callGenericPopup('从当前预设里移除这几个条目？移除以后按面板设的位置放。', c.POPUP_TYPE.CONFIRM);
                if (!ok) return;
                const ids = new Set(BLOCKS.map(b => b.id));
                m.serviceSettings.prompts = m.serviceSettings.prompts.filter(p => !ids.has(p.identifier));
                for (const list of m.serviceSettings.prompt_order ?? []) list.order = (list.order ?? []).filter(e => !ids.has(e.identifier));
                await m.saveServiceSettings();
                m.render?.(false);
            }
            if (act === 'preview') {
                const who = document.querySelector('#rp_emergence_panel [data-role="preview-who"]');
                preview = await previewMaterial(c, window, who).catch(() => null);
            }
        } catch (error) { globalThis.toastr?.error(error.message); }
        draw();
    });
    draw();
    await c.callGenericPopup(box, c.POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true, okButton: '关闭' });
}

// 跟着正本（D-117）：这个 ST 用的系统代码是正本的一份发布用拷贝，只跟已推送的最新版走。ST 每次启动自动跟上；
// 这里看有没有新版本、一键更新（后台会重启几秒；改到扩展的刷新网页，改到转发插件的要重启 ST）。开发副本不走这一套。
async function checkRelease() {
    try { state.release = await api('update', {}, 60000); } catch { state.release = null; }
    render();
    return state.release;
}
setTimeout(() => { checkRelease().catch(() => {}); }, 8000);
// 更新说明：按版本列，最新在上；超过 3 版，后面的折叠起来。拿不到说明就什么都不显示。
function updateNotesHtml(notes) {
    const list = Array.isArray(notes) ? notes.filter(n => n && typeof n.notes === 'string') : [];
    if (!list.length) return '';
    const item = n => `<li style="margin-bottom:.4em"><b>${n.label ? `v${escapeHtml(n.label)}` : `第 ${escapeHtml(n.version)} 版`}</b><br><span style="white-space:pre-wrap">${escapeHtml(n.notes)}</span></li>`;
    const rest = list.slice(3);
    return `<ul style="text-align:left;list-style:none;padding-left:0">${list.slice(0, 3).map(item).join('')}</ul>`
        + (rest.length ? `<details style="text-align:left"><summary>更早的 ${rest.length} 版</summary><ul style="list-style:none;padding-left:0">${rest.map(item).join('')}</ul></details>` : '');
}
async function openUpdate() {
    const c = ctx();
    const r = await checkRelease();
    if (!r) { globalThis.toastr?.warning('后台暂时连不上。'); return; }
    if (!r.release) {
        await c.callGenericPopup('<h3>检查更新</h3><p>这个 ST 用的是开发中的代码（开发副本），不走更新：代码改了就是改了。</p>', c.POPUP_TYPE.TEXT);
        return;
    }
    if (!r.ok) { await c.callGenericPopup(`<h3>检查更新</h3><p>没查成：${escapeHtml(r.error ?? '')}</p>`, c.POPUP_TYPE.TEXT); return; }
    const currentVersion = r.label ? `v${r.label}` : r.head, targetVersion = r.targetLabel ? `v${r.targetLabel}` : r.target;
    if (!r.behind && !r.stale) {
        const html = typeof updateNotesHtml === 'function' ? updateNotesHtml(r.notes) : '';
        if (html) await c.callGenericPopup(`<h3>已经是最新（${escapeHtml(currentVersion)}）</h3><p>这一版：</p>${html}`, c.POPUP_TYPE.TEXT);
        else globalThis.toastr?.success(`已经是最新（${currentVersion}）。`);
        return;
    }
    // 代码已经是新的、后台跑的还是旧的（D-163）：只要重启后台
    const ok = await c.callGenericPopup(!r.behind ? `<h3>后台该重启了</h3>
        <p>代码已经是 ${escapeHtml(currentVersion)}，后台还在用启动时的 ${escapeHtml(r.running ?? '旧版本')}——重启一下才用上。</p>
        <p><small>后台重启几秒，别在角色正生成时点。这一局的数据、调过的参数都不动。</small></p>` : `<h3>有新版本</h3>
        <p>眼下 ${escapeHtml(currentVersion)}，新版本 ${escapeHtml(targetVersion)}${(typeof updateNotesHtml === 'function' ? updateNotesHtml(r.notes) : '') ? '，这几版改了：' : `，差 ${r.behind} 个提交：`}</p>
        ${(typeof updateNotesHtml === 'function' ? updateNotesHtml(r.notes) : '') || `<ul style="text-align:left">${(r.log ?? []).map(l => `<li><small>${escapeHtml(l)}</small></li>`).join('')}${r.behind > (r.log ?? []).length ? '<li><small>……</small></li>' : ''}</ul>`}
        <p><small>更新时后台重启几秒，别在角色正生成时点。你在面板上调过的参数、这一局的数据都不动；卡、书、预设也不动。${r.needsStRestart ? '<b>这次改到了转发插件：更新完关掉 ST 再开一次。</b>' : ''}</small></p>`,
        c.POPUP_TYPE.CONFIRM, '', { okButton: r.behind ? '更新' : '重启后台', cancelButton: '先不' });
    if (!ok) return;
    let done;
    try { done = await api('update', { apply: true }, 90000); } catch (error) { globalThis.toastr?.error(`没更新成：${error.message}`); return; }
    if (!done.ok) { globalThis.toastr?.error(`没更新成：${done.error ?? ''}`); return; }
    globalThis.toastr?.info('更新好了，后台在重启……');
    for (let i = 0; i < 30; i++) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        try { await api('update', {}, 60000); break; } catch { /* 还在重启 */ }
    }
    await checkRelease();
    const extensionNote = done.extensionWarning ? `<p>${escapeHtml(done.extensionWarning)}。重启酒馆或运行一次安装器也能补上。</p>` : '';
    if (done.needsStRestart) await c.callGenericPopup(`<p>更新好了。这次改到了转发插件：关掉酒馆再开一次才用上。</p>${extensionNote}`, c.POPUP_TYPE.TEXT);
    else if (await c.callGenericPopup(`<p>更新好了。刷新一下网页用上新的扩展？</p>${extensionNote}`, c.POPUP_TYPE.CONFIRM, '', { okButton: '刷新', cancelButton: '等会儿' })) location.reload();
}

// 调参（D-116）：后台的开关和数字，分组列出来，改了立刻存（下一轮就生效）；每项可以恢复默认。
async function openTuning() {
    const c = ctx();
    const box = document.createElement('div');
    box.style.textAlign = 'left';
    let v = await api('tuning', {});
    const draw = () => {
        const groups = [...new Set(v.knobs.map(k => k.group))];
        const input = k => k.type === 'bool'
            ? `<label class="checkbox_label" style="display:inline-flex"><input type="checkbox" data-k="${escapeHtml(k.path)}" ${k.value ? 'checked' : ''}> 开</label>`
            : k.type === 'enum'
                ? `<select class="text_pole" data-k="${escapeHtml(k.path)}" style="width:auto;display:inline-block">${k.options.map(([x, l]) => `<option value="${escapeHtml(x)}"${x === k.value ? ' selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select>`
                : `<input class="text_pole" data-k="${escapeHtml(k.path)}" type="number" step="${k.type === 'int' ? 1 : 'any'}" min="${k.min}" max="${k.max}" value="${k.value ?? ''}" style="width:7em;display:inline-block">`;
        box.innerHTML = `<h3>调参</h3>
            <p><small>后台的开关和数字。改了立刻存，下一轮就用新的；带"改过"的可以点"默认"恢复。钥匙和型号在"各环节的模型"里。</small></p>
            ${groups.map(g => `<h4>${escapeHtml(g)}</h4>${v.knobs.filter(k => k.group === g).map(k => `<div style="display:flex;gap:.5em;align-items:center;flex-wrap:wrap;margin:.3em 0">
                <span style="flex:1 1 12em">${escapeHtml(k.label)}${k.own ? ' <small style="color:var(--SmartThemeQuoteColor,#e88)">改过</small>' : ''}${k.help ? `<br><small style="opacity:.75">${escapeHtml(k.help)}</small>` : ''}${k.note?`<br><small>${escapeHtml(k.note)}</small>`:''}</span>
                ${input(k)}
                ${k.own ? `<button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-reset="${escapeHtml(k.path)}" type="button" title="恢复此项默认，建议不确定时用。">默认</button>` : ''}
              </div>`).join('')}`).join('')}`;
    };
    box.addEventListener('change', async event => {
        const path = event.target?.dataset?.k;
        if (!path) return;
        const k = v.knobs.find(x => x.path === path);
        const value = k.type === 'bool' ? event.target.checked : k.type === 'enum' ? event.target.value : event.target.value === '' ? null : Number(event.target.value);
        try { v = await api('tuning', { set: path, value }); globalThis.toastr?.success(`${k.label}：改好了，下一轮生效。`); }
        catch (error) { globalThis.toastr?.error(error.message); }
        draw();
    });
    box.addEventListener('click', async event => {
        const path = event.target?.dataset?.reset;
        if (!path) return;
        try { v = await api('tuning', { set: path, reset: true }); } catch (error) { globalThis.toastr?.error(error.message); }
        draw();
    });
    draw();
    await c.callGenericPopup(box, c.POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true, okButton: '关闭' });
}

// 各环节的模型（D-106）：钥匙簿（存几把钥匙，只显示末四位）；每个环节用哪把钥匙、哪个型号、单价、思考档；今天调了几次、花了多少。
// 改了立刻生效（后台每次用配置时现读）。钥匙填进来只存在后台，不进 ST 的设置，也不会再显示出来。
export function stageGroupState(stages, ids) {
    const rows = ids.map(id => stages.find(s => s.id === id)).filter(Boolean);
    const same = rows.length > 0 && rows.every(s => (s.key ?? '') === (rows[0].key ?? '') && (s.model ?? '') === (rows[0].model ?? ''));
    return { same, key: same ? rows[0].key ?? '' : '', model: same ? rows[0].model ?? '' : '', rows };
}
export async function saveStageGroup(ids, selection, send) {
    let value;
    if (typeof selection.model !== 'string' || selection.model.trim().length > 200) throw new Error('型号不对');
    for (const id of ids) value = await send('stages', { set: { id, key: selection.key, model: selection.model.trim() } });
    return value;
}
export function matchListedModel(name, list) {
    if (typeof name !== 'string') return null;
    if (list.includes(name)) return name;
    const normalize = s => s.toLowerCase().replace(/[._ ]/g, '-');
    const exact = list.filter(s => normalize(s) === normalize(name));
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) return null;
    const bare = s => normalize(s).replace(/^[^/]+\//, '');
    const hits = list.filter(s => bare(s) === bare(name));
    return hits.length === 1 ? hits[0] : null;
}
export function modelPickerHtml(model, result = {}, recommended = '', group = false) {
    const list = result.models ?? [], hit = matchListedModel(recommended, list);
    const ordered = hit ? [hit, ...list.filter(m => m !== hit)] : list;
    const missing = model && !list.includes(model);
    return `<span data-model-picker style="flex:1 1 14em;min-width:12em"><input class="text_pole" data-model-search placeholder="搜索型号" aria-label="搜索型号"${list.length ? '' : ' hidden'}>
      <select class="text_pole" data-model-select aria-label="选择型号"${list.length ? '' : ' hidden'}><option value="">选择型号</option>${ordered.map(m=>`<option value="${escapeHtml(m)}"${m===model?' selected':''}>${escapeHtml(m)}${m===hit?' · 推荐':''}</option>`).join('')}${missing?`<option value="${escapeHtml(model)}" selected>${escapeHtml(model)}（列表里没有）</option>`:''}<option value="__manual__">手填……</option></select>
      <input class="text_pole" ${group?'data-group-model':'data-f="model"'} data-model-input aria-label="手填型号" value="${escapeHtml(model ?? '')}"${list.length?' hidden':''}>
      <small data-model-error>${escapeHtml(result.error ?? (list.length ? '' : '还没有型号列表，可先手填。'))}</small><span data-model-suggestion></span>
      <button class="menu_button" style="width:auto;white-space:nowrap" type="button" data-model-refresh title="重新读取渠道型号，拉不到仍可手填。">刷新列表</button></span>`;
}
function stageTestHtml() {
    return `<button class="menu_button" style="width:auto;white-space:nowrap" type="button" data-stage-test title="真发一句最短的话测钥匙，花一点点钱">测一下</button>
      <small data-stage-test-result role="status" style="overflow-wrap:anywhere"></small>`;
}
export function stageGroupsHtml(value, lists = {}) {
    return (value.groups ?? []).map(group => {
        const selected = stageGroupState(value.stages, group.ids);
        return `<section data-model-group="${group.id}" style="margin:.6em 0;padding-bottom:.6em;border-bottom:1px solid var(--SmartThemeBorderColor)"><h4>${escapeHtml(group.name)}</h4><small style="display:block">${escapeHtml(group.help)}</small>
          ${selected.same ? '' : `<small style="display:block">各不相同：${selected.rows.map(s=>`${escapeHtml(s.name)}：${escapeHtml(s.key ?? '原配置')}／${escapeHtml(s.model ?? '未配')}`).join('；')}</small>`}
          <div style="display:flex;gap:.4em;flex-wrap:wrap;margin-top:.3em"><select style="flex:0 0 8em" data-group-key aria-label="${group.name}钥匙"><option value="">跟原配置</option>${value.keys.map(k=>`<option value="${escapeHtml(k.name)}"${k.name===selected.key?' selected':''}>${escapeHtml(k.name)}</option>`).join('')}</select>
          ${modelPickerHtml(selected.model,lists[group.ids[0]],value.stages.find(s=>s.id===group.ids[0])?.recommended,true)}
          <button class="menu_button" type="button" style="width:auto;white-space:nowrap;flex:0 0 auto" data-group-save="${group.id}" title="同时保存本组钥匙型号，建议先核对。">保存这一组</button></div>
          ${group.ids.includes('extract')?`<label>每几条总结一次 <input class="text_pole" data-summary-batch type="number" min="1" max="8" step="1" value="${value.batch??1}" style="width:5em;display:inline-block"></label><small style="display:block">攒几条一起总结，省一点钱；后台记住的事会晚几条。</small><small style="display:block">攒不够的话，最早那条等满 30 分钟也会总结；已设等待时间的照原值。</small>`:''}
          ${group.id==='fast'?`<label><input type="checkbox" data-advisor-enabled${value.advisorEnabled?' checked':''}> 参谋</label><small style="display:block">给原作知识不强的规划模型补原作世界观：翻这一局素材包里的原作资料。同人局用；原创世界、没装素材包的局可以关。</small>`:''}</section>`;
    }).join('');
}
async function openFreshSettings() {
    const c=ctx(),chatKey=state.chatKey,box=document.createElement('div');
    let value=await api('fresh-config',{chatKey});
    const draw=()=>{box.innerHTML=`<h3>去复读（全局）</h3>
      <label><input type="checkbox" data-fresh-switch="fresh.dropEchoes"${value.dropEchoes?' checked':''}>第一档：去掉复述开头</label><small>程序去复述半句，不花钱，建议保持开启。</small>
      <label><input type="checkbox" data-fresh-switch="fresh.enabled"${value.enabled?' checked':''}>第二档：按角色改口吻</label><small>${escapeHtml(value.guidance)}</small><small>只改已绑定角色，会调用模型，建议按需开。旧配置开着但没语料时只走第一档。</small>
      <p>当前窗口名册里有卡的人：<select data-fresh-person>${value.cast.map(a=>`<option value="${escapeHtml(a.avatar)}">${escapeHtml(a.name)}</option>`).join('')}</select></p>
      ${chatKey?'':'<small>先打开并接入聊天，才能选择本局角色。</small>'}
      <textarea class="text_pole" data-fresh-text rows="8" placeholder="粘贴角色台词，只用于学习口吻，不会改角色卡。"></textarea><input data-fresh-file type="file" accept=".md,.txt">
      <button class="menu_button" type="button" style="width:auto;white-space:nowrap" data-voice-act="save" title="绑定所选角色语料，建议挑代表台词。">保存绑定</button>
      <p data-fresh-warning>${escapeHtml(value.warning??'')}</p><h4>本局已绑定</h4>
      ${value.cast.filter(a=>a.bound).map(a=>`<p>${escapeHtml(a.name)}（${a.chars}字）<button class="menu_button" type="button" style="width:auto;white-space:nowrap" data-voice-act="read" data-avatar="${escapeHtml(a.avatar)}" title="查看并可替换语料，建议先核对。">看／换</button><button class="menu_button" type="button" style="width:auto;white-space:nowrap" data-voice-act="remove" data-avatar="${escapeHtml(a.avatar)}" title="解除语料绑定，建议确认不再使用。">删</button></p>`).join('')||'<small>还没有绑定；没有语料的角色不调第二档模型。</small>'}`;};
    draw();
    box.addEventListener('change',async event=>{try{
        if(event.target.dataset.freshSwitch){await api('tuning',{set:event.target.dataset.freshSwitch,value:event.target.checked});value=await api('fresh-config',{chatKey});}
        if(event.target.matches('[data-fresh-file]')){const file=event.target.files?.[0];if(file){if(!/\.(md|txt)$/i.test(file.name))throw Error('请选择md或txt文件');box.querySelector('[data-fresh-text]').value=await file.text();}}
    }catch(e){globalThis.toastr?.error(e.message);}});
    box.addEventListener('click',async event=>{const action=event.target.dataset.voiceAct;if(!action)return;try{
        const avatar=event.target.dataset.avatar??box.querySelector('[data-fresh-person]').value;
        if(action==='read'){const result=await api('fresh-config',{chatKey,action,avatar});box.querySelector('[data-fresh-person]').value=avatar;box.querySelector('[data-fresh-text]').value=result.text;return;}
        if(action==='remove'&&!await c.callGenericPopup('删除该角色的口吻语料？第二档将不再改这个角色。',c.POPUP_TYPE.CONFIRM))return;
        value=await api('fresh-config',{chatKey,action,avatar,text:action==='save'?box.querySelector('[data-fresh-text]').value:undefined});draw();if(value.warning)globalThis.toastr?.warning(value.warning);
    }catch(e){globalThis.toastr?.error(e.message);}});
    await c.callGenericPopup(box,c.POPUP_TYPE.TEXT,'',{wide:true,okButton:'关上'});
}

async function openStages() {
    const box = document.createElement('div');
    box.style.textAlign = 'left';
    let v = await api('stages', {});
    const lists = {};   // 拉到的型号列表：环节 → [型号]
    const hydrate = async () => { await Promise.all(v.stages.map(async s => { lists[s.id] = await api('stage-models', { stage:s.id }); })); };
    await hydrate();
    let fitted = null;   // 只有一个名字时比过的结果：{ models, missing }
    const money = n => `$${Number(n).toFixed(n >= 1 ? 2 : 3)}`;
    const draw = () => {
        const keyOpts = cur => ['<option value="">跟着原配置</option>', ...v.keys.map(k => `<option value="${escapeHtml(k.name)}"${k.name === cur ? ' selected' : ''}>${escapeHtml(k.name)}</option>`)].join('');
        const effortOpts = s => ['<option value="">默认档</option>', ...v.efforts.map(e => `<option${e === s.effort ? ' selected' : ''}>${e}</option>`)].join('');
        const effortNote = s => (s.effortOk === true ? '' : s.effortOk === 'output_config' ? '（按 Anthropic 的写法传）' : s.effortOk === false ? '（这条线传不过去，用默认档）' : '（没测过）');
        box.innerHTML = `<h3>各环节的模型</h3>
            <p><small>每个环节用哪把钥匙、哪个型号、按什么单价计费。不选就跟着原来的配置走。改了下一次调用就生效。思考档要先"测一次"（真调一两次极短的，几分钱），传得过去才会发；开了会更慢、更费钱（想的部分按输出算），检索词、检查、去复读这类要快的短活一般别开。</small></p>
            <h4>钥匙簿</h4>
            ${!v.keys.length ? '<p><small>先存一把钥匙。只有一把，各环节就都用它；有一把调 Claude、一把调 Gemini 的，名字照写"Claude""Gemini"，各环节照推荐的分。</small></p>' : ''}
            ${v.alone ? `<div style="margin:.3em 0"><small>钥匙簿只有「${escapeHtml(v.alone)}」这条线路：各环节都用它当前的钥匙，型号照推荐的。如果这把钥匙调不了某些推荐型号，可以比一比再一键换。</small>
              <button class="menu_button" style="white-space:nowrap" data-st="fit" type="button" title="核对线路可用型号，建议换线路后查。">看看它调得了推荐的型号吗（不花钱）</button>
              ${fitted ? (fitted.missing.length ? `<div style="margin:.3em 0"><small>这几格的型号它调不了：${fitted.missing.map(x => `${escapeHtml(x.name)}（${escapeHtml(x.model)}）`).join('、')}。</small>
                <div style="display:flex;gap:.4em;flex-wrap:wrap;align-items:center"><select class="text_pole" data-f="fitmodel" style="flex:1 1 14em">${fitted.models.map(m => `<option>${escapeHtml(m)}</option>`).join('')}</select>
                <button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-st="use-model" type="button" title="统一选用此型号，建议确认适合各环节。">调不了的这几格都换成它</button></div></div>` : '<div><small>推荐的型号它都调得了。</small></div>') : ''}</div>` : ''}
            ${v.keyGroups.map(({ name, entries }) => {
                const model = v.stages.find(s => s.id !== 'embed' && s.key === name && s.model)?.model ?? '';
                return `<div style="margin:.4em 0"><b>${escapeHtml(name)}</b>
              ${entries.map((k, index) => `<div data-stage-test-key="${escapeHtml(name)}" data-key-index="${index + 1}" data-key-id="${k.id}" style="display:flex;gap:.5em;align-items:center;flex-wrap:wrap;margin:.25em 0 .25em 1em">
                <small style="flex:1;overflow-wrap:anywhere">${escapeHtml(k.baseUrl)} · ${escapeHtml(k.tail)}${k.active ? ' · 在用' : ''}</small>
                <input class="text_pole" data-stage-test-model aria-label="测试型号" placeholder="测试型号" maxlength="200" style="flex:0 1 12em" value="${escapeHtml(model)}">
                ${stageTestHtml()}
                <button class="menu_button" style="width:auto;white-space:nowrap" data-st="use-key" data-name="${escapeHtml(name)}" data-key-id="${k.id}" title="让用这条线路的环节改用这把钥匙。" type="button"${k.active ? ' disabled' : ''}>用这把</button>
                <button class="menu_button" style="width:auto;white-space:nowrap" data-st="remove-key" data-name="${escapeHtml(name)}" data-key-id="${k.id}" data-tail="${escapeHtml(k.tail)}" title="从钥匙簿删除这把钥匙。" type="button">删</button>
              </div>`).join('')}</div>`;
            }).join('') || '<p><small>还没有。原来配置里的钥匙照样在用（"跟着原配置"）。</small></p>'}
            ${v.wanted?.length ? `<p style="color:var(--warning,orange)"><small>还缺这几把钥匙：${v.wanted.map(n => `「${escapeHtml(n)}」`).join('、')}。照这个名字存进钥匙簿，用到它的环节就通了。</small></p>` : ''}
            <small>同名再存一把会加进来并设为在用，旧的留着可切回。</small>
            <div style="display:flex;gap:.4em;flex-wrap:wrap;margin:.4em 0">
              <input class="text_pole" data-f="kname" placeholder="名字" style="flex:0 0 7em">
              <input class="text_pole" data-f="kurl" placeholder="地址 https://…/v1" style="flex:1 1 14em">
              <input class="text_pole" data-f="kkey" type="password" autocomplete="off" placeholder="钥匙（只改在用钥匙的地址时可空）" style="flex:1 1 14em">
              <button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-st="save-key" type="button" title="保存这把钥匙，建议核对地址后存。">存</button>
            </div>
            ${stageGroupsHtml(v, lists)}<details><summary>逐项调（进阶）</summary><h4>各环节</h4>
            ${v.stages.map(s => `<div data-stage="${s.id}" style="margin:.5em 0;padding:.4em .6em;border-left:3px solid var(--SmartThemeQuoteColor,#888)">
              <div><b>${escapeHtml(s.name)}</b><small data-stage-help="${s.id}">${escapeHtml(stageHelp(s.id))}</small>${s.id==='situation'?'<small>各方在镜头外的动向、消息怎么传开。按开局单的时间尺度：一跳几十年的局，把时间尺度设成“年”。一次跳很久最多补推三次。</small>':''} <small style="opacity:.8">今天 ${s.today.calls} 次，约 ${money(s.today.usd)}${s.chosen ? '' : ` · 没另选（跟着${escapeHtml(s.follows)}）`} · 此刻：${s.off ? '关着' : s.waits ? `${escapeHtml(s.model ?? '（没配）')}，等钥匙「${escapeHtml(s.waits)}」` : `${escapeHtml(s.model ?? '（没配）')}，${escapeHtml(s.auto ? `自动用了"${s.auto}"` : s.key ?? '原配置')} ${escapeHtml(s.tail)}`}</small></div>
              <div style="display:flex;gap:.4em;flex-wrap:wrap;align-items:center;margin-top:.3em">
                <select class="text_pole" data-f="key" style="flex:0 0 9em">${keyOpts(s.key)}</select>
                ${modelPickerHtml(s.model,lists[s.id],s.recommended)}
                ${stageTestHtml()}
                <label><small>入</small> <input class="text_pole" data-f="in" value="${s.priceInPerM}" style="width:4.5em;display:inline-block"></label>
                <label><small>出</small> <input class="text_pole" data-f="out" value="${s.priceOutPerM}" style="width:4.5em;display:inline-block"></label>
                <small>美元／百万</small>
              </div>
              <div style="display:flex;gap:.4em;flex-wrap:wrap;align-items:center;margin-top:.3em">
                <select class="text_pole" data-f="effort" style="flex:0 0 7em"${s.effortOk === true || s.effortOk === 'output_config' ? '' : ' disabled'}>${effortOpts(s)}</select>
                <small style="opacity:.8">${effortNote(s)}</small>
                <button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-st="probe" type="button" title="实调一次测思考档，会收费，按需测。">测一次思考档</button>
                <button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-st="save" type="button" title="保存本格选择，建议先核对型号。">改</button>
                ${s.chosen ? '<button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-st="reset" type="button" title="恢复默认跟随，建议不单独配时用。">恢复成跟着原配置</button>' : ''}
                ${s.id === 'embed' ? `<button class="menu_button" style="flex:0 0 auto;white-space:nowrap" data-st="${s.off ? 'embed-on' : 'embed-off'}" type="button" title="切换向量检索，建议有嵌入模型再开。">${s.off ? '打开向量' : '关掉向量（照旧配检索词）'}</button>` : ''}
              </div>
            </div>`).join('')}</details>`;
    };
    const pickerRow = target => target.closest('[data-model-group], [data-stage]');
    const pickerStage = row => row.dataset.stage ?? v.groups.find(g=>g.id===row.dataset.modelGroup).ids[0];
    const pickerKey = row => row.querySelector('[data-group-key], [data-f="key"]')?.value || null;
    const testRow = target => target.closest('[data-stage-test-key], [data-stage]');
    const clearTest = target => {
        const result = testRow(target)?.querySelector('[data-stage-test-result]');
        if (result) result.textContent = '';
    };
    const testConnection = async button => {
        const row = testRow(button), result = row.querySelector('[data-stage-test-result]');
        const { stageTestKey, keyIndex, keyId, stage } = row.dataset;
        const model = row.querySelector('[data-stage-test-model], [data-model-input]').value.trim();
        if (!model) { result.textContent = '先填一个要测的型号'; return; }
        const body = stageTestKey ? { key: stageTestKey, keyIndex: Number(keyIndex), keyId, model }
            : { stage, key: pickerKey(row), model };
        button.disabled = true;
        const waiting = '在测，等渠道回应……';
        result.textContent = waiting;
        try {
            const r = await api('stage-test', body);
            if (result.textContent !== waiting) return;
            const modelLabel = r.embeddingModel ? `，向量型号 ${r.embeddingModel}` : r.served ? `，回应型号 ${r.served}` : '';
            result.textContent = r.ok ? `通了，${(r.ms / 1000).toFixed(1)} 秒${modelLabel}`
                : `不通：${r.reason}${r.status ? `（${r.status}）` : ''}`;
        } catch (error) {
            if (result.textContent === waiting) result.textContent = error.name === 'TimeoutError' ? '不通：等待后台超时' : '不通：后台没能完成连接测试';
        } finally { button.disabled = false; }
    };
    const suggest = picker => {
        const row=pickerRow(picker), list=lists[pickerStage(row)]?.models??[], input=picker.querySelector('[data-model-input]');
        const hit=list.includes(input.value)?null:matchListedModel(input.value,list), note=picker.querySelector('[data-model-suggestion]');
        note.innerHTML=hit?`<small>这个渠道里写作 ${escapeHtml(hit)}，要换成它吗？</small><button class="menu_button" style="width:auto;white-space:nowrap" type="button" data-model-use="${escapeHtml(hit)}" title="换成渠道返回的原名。">换成它</button>`:'';
    };
    const refreshPicker = async (row, refresh=false) => {
        const id=pickerStage(row), selectedKey=pickerKey(row), picker=row.querySelector('[data-model-picker]'), model=picker.querySelector('[data-model-input]').value;
        const result=await api('stage-models',{stage:id,key:selectedKey,refresh});
        if(!row.isConnected || pickerKey(row)!==selectedKey)return;
        lists[id]=result;
        picker.outerHTML=modelPickerHtml(model,result,v.stages.find(s=>s.id===id)?.recommended,!!row.dataset.modelGroup);
    };
    box.addEventListener('input',event=>{
        if (event.target.matches('[data-stage-test-model], [data-model-input]')) clearTest(event.target);
        const picker=event.target.closest('[data-model-picker]');if(!picker)return;
        if(event.target.matches('[data-model-search]'))for(const option of picker.querySelector('[data-model-select]').options)option.hidden=!!option.value&&option.value!=='__manual__'&&!option.textContent.toLowerCase().includes(event.target.value.toLowerCase());
        if(event.target.matches('[data-model-input]'))suggest(picker);
    });
    box.addEventListener('change', async event => { try {
        if (event.target.matches('[data-model-select], [data-f="key"]')) clearTest(event.target);
        if(event.target.matches('[data-model-select]')){const picker=event.target.closest('[data-model-picker]'),input=picker.querySelector('[data-model-input]');input.hidden=event.target.value!=='__manual__';if(input.hidden)input.value=event.target.value;suggest(picker);}
        if(event.target.matches('[data-group-key], [data-f="key"]'))await refreshPicker(pickerRow(event.target));
        if(event.target.matches('[data-summary-batch]')){await api('tuning',{set:'extractor.batch',value:event.target.value===''?null:Number(event.target.value)});v=await api('stages',{});event.target.value=v.batch;}
        if(event.target.matches('[data-advisor-enabled]')) { await api('tuning',{set:'advisor.enabled',value:event.target.checked});v=await api('stages',{});draw(); }
    }catch(e){globalThis.toastr?.error(e.message);} });
    box.addEventListener('click', async event => {
        if (event.target.hasAttribute('data-stage-test')) { await testConnection(event.target); return; }
        if(event.target.hasAttribute('data-model-refresh')){try{await refreshPicker(pickerRow(event.target),true);}catch(e){globalThis.toastr?.error(e.message);}return;}
        if(event.target.dataset.modelUse){clearTest(event.target);const picker=event.target.closest('[data-model-picker]');picker.querySelector('[data-model-input]').value=event.target.dataset.modelUse;const select=picker.querySelector('[data-model-select]');select.value=event.target.dataset.modelUse;picker.querySelector('[data-model-input]').hidden=true;suggest(picker);return;}
        const groupId=event.target.dataset.groupSave;
        if(groupId){const group=v.groups.find(g=>g.id===groupId),row=event.target.closest('[data-model-group]');try{v=await saveStageGroup(group.ids,{key:row.querySelector('[data-group-key]').value,model:row.querySelector('[data-group-model]').value},api);draw();}catch(e){v=await api('stages',{});draw();globalThis.toastr?.error('本组未全部保存：'+e.message);}return;}
        const act = event.target?.dataset?.st;
        if (!act) return;
        const row = event.target.closest('[data-stage]');
        const id = row?.dataset.stage;
        const f = name => (row ?? box).querySelector(`[data-f="${name}"]`)?.value ?? '';
        event.target.disabled = true;
        try {
            if (act === 'save-key' || act === 'use-key' || act === 'remove-key') {
                const { name, keyId, tail } = event.target.dataset;
                if (act === 'remove-key' && !await ctx().callGenericPopup(`删掉「${escapeHtml(name)}」${escapeHtml(tail)} 这把钥匙？删完同名最后一把后，相关环节会跟着原配置。`, ctx().POPUP_TYPE.CONFIRM)) {
                    event.target.disabled = false;
                    return;
                }
                if (act === 'save-key') v = await api('stages', { saveKey: { name: f('kname'), baseUrl: f('kurl'), apiKey: f('kkey') } });
                else v = await api('stages', { [act === 'use-key' ? 'useKey' : 'removeKey']: { name, id: keyId } });
                fitted = null;
                await hydrate();
                if (act === 'save-key') globalThis.toastr?.success('钥匙存好了。');
            }
            if (act === 'fit') {
                const r = await api('stages-fit', {});
                if (r.error) globalThis.toastr?.warning(`没比成：${r.error}`);
                else fitted = r;
            }
            if (act === 'use-model') {
                v = await api('stages-fit', { useModel: f('fitmodel') });
                globalThis.toastr?.success(`换了 ${v.changed} 格。单价按这个型号的常见价算，不认识的按贵的估，可以在下面各环节里改。`);
                fitted = null;
            }
            if (act === 'models') {
                const r = await api('stage-models', { stage: id, key: f('key') || null, refresh:true });
                lists[id] = r;
                if (r.error || !r.models.length) globalThis.toastr?.warning(`没拉到型号列表${r.error ? `：${r.error}` : ''}，手填型号就行。`);
                else globalThis.toastr?.info(`拉到 ${r.models.length} 个型号，点型号那一栏选。`);
            }
            if (act === 'save') {
                // 换了型号、单价没动：单价交给后台按型号定（认识的给常见价，不认识的按贵的估），免得沿用上一个型号的价
                const s = v.stages.find(x => x.id === id);
                const keep = f('model') !== (s.model ?? '') && f('in') === String(s.priceInPerM) && f('out') === String(s.priceOutPerM);
                v = await api('stages', { set: { id, key: f('key') || null, model: f('model'), priceInPerM: keep ? null : f('in'), priceOutPerM: keep ? null : f('out'), effort: f('effort') } });
                globalThis.toastr?.success('改好了，下一次调用就用它。');
            }
            if (act === 'reset') v = await api('stages', { reset: id });
            if (act === 'embed-off' || act === 'embed-on') v = await api('stages', { set: { id, off: act === 'embed-off' } });
            if (act === 'probe') {
                globalThis.toastr?.info('在测，慢的型号要一两分钟。');
                const r = await api('stage-probe', { stage: id }, 230000);
                v = r;
                globalThis.toastr?.[r.ok ? 'success' : 'warning'](r.ok === true ? `${r.model} 传得过去思考档。` : r.ok === false ? `${r.model} 经这条线传不过去思考档，就用默认档。` : `这次没测成（${r.status}），线路本身可能不通，过会儿再测。`);
            }
        } catch (error) { globalThis.toastr?.error(error.message); }
        draw();
    });
    draw();
    await ctx().callGenericPopup(box, ctx().POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true, okButton: '关闭' });
}

async function pasteSetup(chatKey) {
    const c = ctx();
    const { result, text } = await textPopup('开局单：填写大纲',
        '大纲、开场稿、设定都行，不用先拆。后台分到各格（基调、类别、生活现状、原则、前史、原作走向、称呼口径、主线、储备线、意向），你再核对。会调一次模型（几毛钱），一两分钟。',
        '', { ok: '让系统分格', cancel: '取消', rows: 16 });
    if (result !== c.POPUP_RESULT.AFFIRMATIVE || !text.trim()) return;
    await api('setup', { chatKey, source: text }, undefined, { keep: text });
    globalThis.toastr?.info('在分格，一两分钟，好了会提醒。');
    watchSetup(chatKey);
}

function watchSetup(chatKey, tries = 0) {
    clearTimeout(state.setupTimer);
    state.setupTimer = setTimeout(async () => {
        try {
            const s = await api('setup', { chatKey });
            if (s.draft?.status === 'working' || s.draft?.status === 'handoff') {
                if (s.draft.status === 'handoff' && !state.setupHandoffTold) { state.setupHandoffTold = true; globalThis.toastr?.warning(`调模型分格没响应，${s.draft.error}。打开“此刻 → 外援”，复制题目给任何一个 AI，把回答贴回来点“交回”。`); }
                if (tries < 720) watchSetup(chatKey, tries + 1);
                return;
            }
            state.setupHandoffTold = false;
            if (s.draft?.status === 'draft') globalThis.toastr?.success('开局单分好了，点面板里的"开局单"核对。', 'RP：幕后', { timeOut: 15000 });
            else if (s.draft?.status === 'failed') globalThis.toastr?.warning(`开局单没分成：${s.draft.error}`);
        } catch { if (tries < 80) watchSetup(chatKey, tries + 1); }
    }, 5000);
}

function chatIds(c) {
    return { stChatId: c.chatId ?? c.getCurrentChatId?.() ?? null, groupId: c.groupId ?? null };
}
// 这一楼该用的编号：已有且本窗唯一就用它；没有或重号（复制件后到）就给新号（同 fillIds 口径）
const floorId = (chat, pos) => uniqueIds(chat.map(m => m?.extra?.rpeSourceId))[pos] ?? crypto.randomUUID();
// T168 补号（U-347 ①）：每次同步前给本窗没号的楼和旧版本补 rpeSourceId，写进聊天文件。只写这一个字段，正文、send_date、swipes 都不动。
// 补之前先确认 ST 自带的聊天备份里有现在这份（ST 每存一次聊天就留一份）；找不到就不补，不挡同步，面板提示一句。
// 不挡这一次同步：同步时排一步（稍后、同一时刻只跑一份）；补了就存档，下一次同步自然把编号带给后台（不另发同步）。
const IDS_DELAY = 2000;
function fillChatIds(c, here) {
    if (state.idsFlight || !needsIds(c.chat) || activeGeneration({ readOnly: true }) || !localHead(c)) return;
    state.idsFlight = (async () => {
        const ids = chatIds(c), last = c.chat.at(-1), count = c.chat.length;
        const name = ids.groupId != null ? ids.stChatId : c.characters?.[c.characterId]?.avatar?.replace(/\.png$/i, '');
        const backup = await api('chat-backup', { chatKey: state.chatKey, name, count, lastDate: last?.send_date ?? null, integrity: c.chatMetadata?.integrity ?? null })
            .catch(() => ({ found: false }));
        if (!here() || !localHead(c) || c.chat.length !== count || c.chat.at(-1) !== last || activeGeneration({ readOnly: true })) return;
        if (!backup?.found) { state.idsHint = '这个窗还有消息没补隐藏编号：没找到酒馆自带的这份聊天备份，先不补。酒馆下次存档留了备份后会自动补上。'; return; }
        state.idsHint = null;
        if (fillIds(c.chat, () => crypto.randomUUID())) await c.saveChat?.();
    })().catch(error => console.warn('[RP：幕后] 补隐藏编号没做完', error?.message)).finally(() => { state.idsFlight = null; });
}
const groupById = (id, c = ctx()) => id == null ? null : c.groups?.find(g => g.id == id) ?? null;
function currentGroup(c) {
    return groupById(c.groupId, c);
}
const windowRejected = (message = '无法确认酒馆写入目标，请用酒馆重新打开这个聊天', status) => Object.assign(Error(message), { code: 'window-mismatch', status });
const editOrigin = () => ({ chatKey: state.chatKey, window: state.loadedWindow }), sameEdit = ({ chatKey, window }) => chatKey === state.chatKey && window === state.loadedWindow;
const localEdit = origin => sameEdit(origin) && localTarget();
const localHead = c => localTarget(c) && c.chatMetadata === ctx().chatMetadata;
function localTarget(c, window = state.loadedWindow, { requireHead = false } = {}) {
    const now = ctx(), ids = chatIds(now);
    return window && window === state.loadedWindow && now.chat === window.chat && (!c || c.chat === now.chat) && (!requireHead || now.chat.length || now.chatMetadata?.rp_emergence?.chatKey)
        && ids.stChatId === window.ids.stChatId && (ids.groupId == null ? null : String(ids.groupId)) === window.ids.groupId
        && (ids.groupId == null ? now.characters?.[now.characterId]?.avatar === window.avatar : currentGroup(now)?.chat_id === ids.stChatId);
}
function statusActive(c) {
    return !!state.chatKey && settings().enabled && state.opened && state.openedWindow === state.loadedWindow && state.status?.enabled !== false && localTarget(c);
}
// JR09 的可选项只显示后台的安全投影。查询和发送都钉在本窗及其当前采用稿。
const requestChoice = { offers: [], choices: [], choiceRead: 0 };
let requestChoiceRead = 0;
const requestTextbox = () => document.querySelector?.('#send_textarea');
const requestChoiceActive = c => statusActive(c) && !state.backendDown && !state.absence?.paused && !state.leaveWindow?.changes;
const requestChoiceGenerating = () => activeGeneration({ readOnly: true }) || stGroups?.is_group_generating === true;

function requestChoiceGroupBatch(task) {
    const batch = stGroups?.group_generation_id;
    return task.groupId != null && stGroups?.is_group_generating === true && String(stGroups.selected_group) === task.groupId
        && Number.isFinite(batch) && batch !== task.groupBefore ? batch : null;
}

function requestChoiceOrigin(c = ctx()) {
    const origin = editOrigin(), { epoch } = state;
    const local = () => epoch === state.epoch && localEdit(origin) && localHead(c);
    return { ...origin, chat: c.chat, local, current: () => local() && requestChoiceActive(c) };
}

function requestChoiceTail(chat) {
    const from = chat.findLastIndex(row => row.is_user && !row.is_system) + 1;
    const rows = chat.slice(from);
    const stamp = row => JSON.stringify([row.mes, row.swipe_id, row.send_date, row.hidden, row.is_system]);
    const adopted = rows.map(stamp);
    return { current: () => chat.length === from + rows.length && rows.every((row, i) => row === chat[from + i] && adopted[i] === stamp(row)) };
}

function requestChoiceSynced(c) {
    const seq = state.synced?.seq;
    const avatar = fallbackAvatar(c);
    return !!seq && state.synced.epoch === state.epoch && state.synced.chatKey === state.chatKey && !state.collapsed
        && seq.length === c.chat.length && c.chat.every((row, i) => sameText(seq[i].f, fingerprintMessage(row, speakerOf(row, avatar)))
            && seq[i].w === (row.swipe_id ?? 0) && (seq[i].i ?? null) === (row.extra?.rpeSourceId ?? null) && seq[i].h === !!row.is_system);
}

function requestChoiceReplyCurrent(task) {
    return !!(task?.reply && task.origin.local() && requestChoiceRowMatches(task.origin.chat, task.reply)
        && (task.revision > 0 || task.origin.chat.findLastIndex(message => message.is_user && !message.is_system) === task.reply.pos));
}

function cleanRequestChoiceReply() {
    if (requestChoice.retry && !requestChoiceReplyCurrent(requestChoice.retry)) requestChoice.retry = null;
    const task = requestChoice.busy;
    if (task?.reply && !requestChoiceReplyCurrent(task)) {
        clearTimeout(task.timer);
        requestChoice.busy = null;
    }
}

const requestChoicePanel = createRequestChoicePanel({
    document, requestChoice, ctx, requestChoiceActive, requestTextbox, escapeHtml, cleanRequestChoiceReply,
    requestChoiceOrigin, requestChoiceGenerating, startRequestChoice, settleRequestChoice,
});

function renderRequestChoice() {
    requestChoicePanel.render();
}

function stopRequestChoiceSend(task, restore = true) {
    if (!task || requestChoice.busy !== task || task.reply) return;
    clearTimeout(task.timer);
    task.stopWatching?.();
    requestChoice.busy = null;
    if (restore && task.send && task.origin.local() && requestTextbox() === task.input
        && (task.input.value === task.body || task.cleared && !task.input.value)) {
        task.input.value = task.draft;
        task.input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    renderRequestChoice();
}

function invalidateRequestOffers() {
    clearTimeout(requestChoice.timer);
    requestChoice.query = null;
    requestChoice.offers = [];
    requestChoice.tail = null;
}

function resetRequestChoice() {
    stopRequestChoiceSend(requestChoice.busy);
    invalidateRequestOffers();
    Object.assign(requestChoice, { busy: null, choices: [], change: null, retry: null, collapsed: null, loaded: null,
        renderedRole: null, afterExtract: null });
    renderRequestChoice();
}

async function fetchRequestChoices(origin, current) {
    const read = ++requestChoiceRead;
    const data = await api('request-choices', { chatKey: origin.chatKey }, 2500, { background: true, origin, observeIf: current });
    return { data, read };
}

function updateRequestChoiceProjection(data, origin, tail, read = ++requestChoiceRead) {
    if (data?.chatKey !== origin.chatKey || !Array.isArray(data.offers) || !Array.isArray(data.choices)) return false;
    if (read > requestChoice.choiceRead) {
        const { choices } = data;
        requestChoice.choiceRead = read;
        requestChoice.choices = choices;
        const { change } = requestChoice;
        if (change && !choices.some(item => item.token === change.token && item.revision === change.revision))
            requestChoice.change = null;
    }
    if (tail) {
        const offers = data.offers.filter(offer => {
            const source = origin.chat[offer.pos];
            return source && !source.hidden && !source.is_system && !source.is_user;
        });
        Object.assign(requestChoice, { offers, tail });
    }
    renderRequestChoice();
    return true;
}

function requestChoiceForExtractPlan() {
    const check = requestChoice.afterExtract;
    return check?.current() && requestChoiceSynced(ctx()) ? check : null;
}

async function refreshRequestChoicesAfterExtract(check, plan) {
    if (check !== requestChoiceForExtractPlan() || check.reading) return;
    // 普通记账的原轮询在这楼仍待核时继续等，不额外发起同步或定时请求。
    const outside = Number.isInteger(plan.pendingFrom) && Number.isInteger(plan.pendingTo)
        && (check.pos < plan.pendingFrom || check.pos > plan.pendingTo);
    if (plan.pendingMessages > 0 && !outside) return;
    check.reading = true;
    const tail = requestChoiceTail(check.origin.chat);
    const current = () => check === requestChoiceForExtractPlan() && tail.current();
    try {
        const { data, read } = await fetchRequestChoices(check.origin, current);
        if (current() && updateRequestChoiceProjection(data, check.origin, null, read))
            requestChoice.afterExtract = null;
    } catch { /* 等已有同步或记账进度再次刷新。 */ }
    finally { check.reading = false; }
}

function rememberRequestChoiceAfterSend(c, id) {
    const role = requestChoice.renderedRole;
    requestChoice.renderedRole = null;
    if (requestChoice.afterExtract?.current()) return;
    requestChoice.afterExtract = null;
    const reply = c.chat[id];
    if (role?.pos === Number(id) - 1 && role.current() && reply === c.chat.at(-1) && reply?.is_user && !reply.is_system)
        requestChoice.afterExtract = role;
}

// 新角色采用稿才有一组有限重查。打开旧聊天、改删楼只刷新已经登记的选项。
function refreshRequestChoices(row = null) {
    const origin = requestChoiceOrigin();
    if (document.querySelector?.('#rp-request-choices')?.id !== 'rp-request-choices' || !origin.current()) return;
    clearTimeout(requestChoice.timer);
    const query = requestChoice.query = {};
    const current = () => requestChoice.query === query && origin.current()
        && (!row || origin.chat.at(-1) === row);
    const delays = row ? [0, 250, 650, 1300, 2400, 4000, 6000] : [0];
    let savedDraft;
    const poll = async index => {
        if (!current()) return;
        const again = () => { if (current() && index + 1 < delays.length) requestChoice.timer = setTimeout(() => poll(index + 1), delays[index + 1]); };
        if (row && requestChoiceGenerating()) return again();
        const tail = requestChoiceTail(origin.chat);
        try {
            // 流式输出会在 ST 的最后一次保存之前发出 CHARACTER_MESSAGE_RENDERED。
            if (row && !savedDraft?.current()) {
                const c = ctx(), avatar = fallbackAvatar(c), pos = c.chat.length - 1;
                const disk = (await readRequestChoiceChat(c))[pos];
                if (!current() || !tail.current() || !disk || disk.is_user || disk.is_system || disk.hidden
                    || disk.mes !== row.mes || disk.send_date !== row.send_date || (disk.swipe_id ?? 0) !== (row.swipe_id ?? 0)
                    || speakerOf(disk, avatar) !== speakerOf(row, avatar)) return again();
                savedDraft = tail;
            }
            if (!requestChoiceSynced(ctx())) await syncNow(false, true);
            if (!current() || !tail.current() || !requestChoiceSynced(ctx())) return again();
            const { data, read } = await fetchRequestChoices(origin, () => current() && tail.current());
            if (!current() || !tail.current()) return again();
            if (!updateRequestChoiceProjection(data, origin, row ? tail : null, read)) return;
            // 尚可能有同楼或稍早一楼的另一项核验正在完成。
            again();
        } catch { again(); }
    };
    requestChoice.timer = setTimeout(() => poll(0), delays[0]);
}

async function startRequestChoice(token, choice) {
    const c = ctx(), origin = requestChoiceOrigin(c), input = requestTextbox(), button = document.querySelector('#send_but');
    const item = requestChoice.offers.find(offer => offer.token === token);
    const tail = requestChoice.tail, groupId = c.groupId == null ? null : String(c.groupId);
    const ready = () => origin.current() && tail?.current() && !requestChoice.collapsed?.current()
        && !requestChoiceGenerating() && ctx().onlineStatus !== 'no_connection'
        && (groupId == null || stGroups && String(stGroups.selected_group) === groupId)
        && (c.swipe?.state?.() ?? 'none') === 'none'
        && input === requestTextbox() && button?.isConnected && button.getClientRects().length
        && button.disabled !== true && !button.matches?.(':disabled, [disabled], [aria-disabled="true" i]');
    cleanRequestChoiceReply();
    if (!item || !input || !ready() || requestChoice.busy || requestChoice.retry) return;
    const draft = input.value, body = choiceMessageBody(draft, choice);
    if (body === null) { globalThis.toastr?.info('输入框里的斜线命令可以用酒馆原来的发送按钮。'); return; }
    const task = requestChoice.busy = { origin, input, draft, body, token, choice, revision: 0 };
    renderRequestChoice();
    try {
        const current = () => requestChoice.busy === task && ready() && input.value === draft;
        const { data, read } = await fetchRequestChoices(origin, current);
        if (!current()) return;
        if (!updateRequestChoiceProjection(data, origin, tail, read)) throw Error('请求投影格式无效');
        if (!requestChoice.offers.some(offer => offer.token === token)) {
            globalThis.toastr?.info('这项请求已不可选，输入框里的正文可以照常发送。');
            return;
        }
        const started = (type, options, dryRun) => requestChoiceStarted(task, type, options, dryRun);
        const name = eventTypes.GENERATION_STARTED;
        if (!name || typeof eventSource.makeFirst !== 'function' || typeof eventSource.removeListener !== 'function') return;
        eventSource.makeFirst(name, started);
        Object.assign(task, { before: c.chat.slice(), groupId, groupBefore: stGroups?.group_generation_id, send: true,
            stopWatching: () => eventSource.removeListener(name, started) });
        task.timer = setTimeout(() => stopRequestChoiceSend(task), 8000);
        input.value = body;
        // 只点宿主这一个按钮，经它自己的防重、消息处理、附件、群回复和存盘路径。
        task.buttonClick = true;
        task.launching = true;
        try { button.click(); } finally { task.buttonClick = false; }
        // ST 的互斥发送同步进入 Generate；已载入会话会从它第一个 await 回来时先发 STARTED。
        // 防护让点击直接返回时，同一次事件循环就复原草稿，不把选择留给下一次普通发送。
        queueMicrotask(() => {
            task.launching = false;
            if (!task.started) stopRequestChoiceSend(task);
        });
    } catch {
        if (origin.current()) globalThis.toastr?.warning('暂时无法核对请求。你仍可用酒馆发送正文。');
    } finally {
        if (!task.send) stopRequestChoiceSend(task);
    }
}

function requestChoiceStarted(task, type, options, dryRun) {
    if (dryRun || requestChoice.busy !== task) return;
    if (!task.reply && task.send && type === 'normal' && !options?.automatic_trigger && task.origin.current()
        && task.input === requestTextbox() && task.input.value === task.body && (task.launching && !task.started || task.memberDrafted)) {
        task.started = true;
        task.memberDrafted = false;
        task.commandsDone = false;
    } else stopRequestChoiceSend(task);
}

function requestChoiceInput(e, box) {
    const task = requestChoice.busy;
    if (e?.isTrusted) stopRequestChoiceSend(task, false);
    else if (task?.input === box && task.commandsDone && task.send && !task.reply && task.origin.current() && !box.value) task.cleared = true;
    renderRequestChoice();
}

function requestChoiceSent(id) {
    const task = requestChoice.busy, c = ctx();
    rememberRequestChoiceAfterSend(c, id);
    invalidateRequestOffers();
    requestChoice.change = null;
    requestChoice.retry = null;
    if (task?.send && !task.reply && task.origin.current()) {
        const batch = requestChoiceGroupBatch(task);
        const nativeDraft = task.cleared || batch != null && task.commandsDone && !task.groupWrapped
            && task.input === requestTextbox() && task.input.value === task.body;
        if (nativeDraft && (task.groupId == null || batch != null)) {
            try { task.reply = captureRequestChoiceReply(c.chat, task.before, id, () => crypto.randomUUID()); } catch { /* 原生发送继续。 */ }
            if (task.reply) {
                task.groupBatch = batch;
                task.stopWatching?.();
                clearTimeout(task.timer);
                // 有的宿主分支不会开始角色生成；仍只用已经渲染且通过存盘回读的原楼。
                task.timer = setTimeout(() => {
                    if (task.rendered) void settleRequestChoice(task);
                    else if (requestChoice.busy === task) { requestChoice.busy = null; renderRequestChoice(); }
                }, 8000);
                return renderRequestChoice();
            }
        }
    }
    stopRequestChoiceSend(task, false);
    renderRequestChoice();
}

async function readRequestChoiceChat(c) {
    const avatar = fallbackAvatar(c), { stChatId } = chatIds(c), group = currentGroup(c);
    const rows = group ? await stJson('/api/chats/group/get', { id: group.chat_id }, 2500)
        : await stJson('/api/chats/get', { avatar_url: avatar, file_name: stChatId }, 2500);
    if (!Array.isArray(rows)) return [];
    return rows[0] && !Object.hasOwn(rows[0], 'mes') ? rows.slice(1) : rows;
}

function settleRequestChoice(task, preparing = null) {
    if (!task?.reply || !task.rendered || requestChoice.busy !== task) return;
    if (task.flight) return task.flight;
    clearTimeout(task.timer);
    const { origin, reply, token, choice, revision } = task, { row, ...source } = reply;
    const current = () => requestChoice.busy === task && origin.current() && requestChoiceReplyCurrent(task);
    task.flight = (async () => {
        let retry = true, committed = false;
        try {
            if (!current()) return;
            task.diskPending = true;
            const disk = await readRequestChoiceChat(ctx());
            if (!current() || !requestChoiceRowMatches(disk, source)) return;
            task.diskPending = false;
            const synced = () => state.synced?.chatKey === origin.chatKey && state.synced.epoch === state.epoch
                && sourceIn(state.synced.seq.map(({ i, f }, pos) => ({ pos, sid: i, fp: f })), source, 'text') === reply.pos;
            if (!synced()) await Promise.race([syncNow(false, true, preparing), sleep(2000)]);
            if (!current() || !synced()) return;
            const result = await api('request-choice', { chatKey: origin.chatKey, token, ...source, choice, revision }, 3000, { origin, observeIf: current });
            if (!current()) return;
            retry = false;
            committed = result.ok === true && result.token === token && result.sid === reply.sid && result.pos === reply.pos
                && result.choice === choice && result.revision === revision + 1;
            if (!committed) globalThis.toastr?.warning('这个选项已无法确认。');
            if (committed) {
                const item = { token, sid: reply.sid, pos: reply.pos, choice, revision: result.revision };
                requestChoice.choiceRead = ++requestChoiceRead;
                requestChoice.choices = [...requestChoice.choices.filter(old => old.token !== token), item];
                requestChoice.change = null;
            }
        } catch { /* 可对同一已发送楼补确认。 */ }
        finally {
            if (requestChoice.busy === task) {
                requestChoice.retry = retry && current() ? task : null;
                requestChoice.busy = null;
                task.flight = null;
                renderRequestChoice();
                if (!retry) refreshRequestChoices();
            }
        }
        return committed;
    })();
    return task.flight;
}

function statusContent(c) {
    // ST 的旧宏引擎可能先展开 user，再读扩展宏。这里直接用 ST 的当前玩家名。
    return statusPrompt({ active: statusActive(c), user: c.name1 });
}
export function importCurrentPresence({ through, materials } = {}) {
    const c = ctx(), window = state.loadedWindow;
    if (!localTarget(c, window)) return null;
    const chatKey = state.opened && state.openedWindow === window ? state.chatKey : null;
    return importLegacyPresence({
        chat: c.chat, through, roster: state.boardCast?.length ? state.boardCast : c.characters ?? [], fallbackAvatar: fallbackAvatar(c),
        generating: activeGeneration({ readOnly: true }), openingSnapshot: state.firstMemberSnapshot,
        localWindow: { ...window.ids, avatar: window.avatar }, chatKey, chatMetadata: c.chatMetadata, materials,
    });
}
// T150b：本窗点过确认（状态 active）才返回 { floor, anchors, present(头像集合) }；none / reverted / stale 一律 null，调用方照旧读法。
function confirmedView(c = ctx()) {
    try {
        if (!Array.isArray(c.chat) || !c.chatMetadata) return null;
        const roster = state.boardCast?.length ? state.boardCast : c.characters ?? [];
        const done = confirmedSync({ chat: c.chat, roster, metadata: c.chatMetadata, chatKey: state.chatKey, fallbackAvatar: fallbackAvatar(c),
            generating: activeGeneration({ readOnly: true }), anchors: anchorMap(c) });
        return done.state === 'active' ? { floor: done.floor, anchors: done.anchors, present: presentAvatars(done.view), roster, view: done.view } : null;
    } catch { return null; }
}
// T150d：确认楼之后她手动做的事，除了旧原件照写，再记一条 manual 新记录（写在最后一楼）。
// 没有确认楼 / 开着第三方隔离扩展 / 已经是这个状态：什么都不做。写失败不阻断，旧原件早已写好；记一笔日志、提示一次。
async function recordManual(ch, want) {
    if (typeof confirmedView !== 'function' || typeof writeManual !== 'function' || !ch?.avatar) return null;
    const c = ctx();
    if (!c.chatMetadata?.rpeConfirmHint && !(Array.isArray(c.chat) && c.chat.some(m => m?.extra && Object.hasOwn(m.extra, 'rpeConfirm')))) return null;
    return recordManualNow(ch, want, c);
}
async function recordManualNow(ch, want, c) {
    const chatKey = state.chatKey, epoch = state.epoch, chat = c.chat;
    let failure = null;
    try {
        const view = confirmedView(c);
        if (!view || (typeof oldIsolationActive === 'function' && oldIsolationActive(c))) return null;
        const wantState = want === 'absent' ? 'absent' : want;
        if (view.view?.byAvatar?.[ch.avatar]?.changes.at(-1)?.state === wantState) return null;
        const result = writeManual({ chat, metadata: c.chatMetadata, roster: view.roster, generating: activeGeneration({ readOnly: true }), chatKey },
            ch.avatar, want, { newId: () => c.uuidv4?.() ?? crypto.randomUUID() });
        if (result.status !== 'attached') failure = result.reason;
        else {
            const same = () => state.chatKey === chatKey && state.epoch === epoch && ctx().chat === chat;
            await c.saveChat?.();
            const group = currentGroup(c);
            const checked = group && same() ? await verifyManual(result.receipt, { current: same, read: () => readOpeningChat(group) }) : null;
            if (checked && checked.status !== 'saved') console.warn('[RP：幕后] 手动纠正的新记录读盘复核没过', ch.name, checked.reason);
            if (same()) scheduleSync(0);
            return result;
        }
    } catch (error) { failure = error?.message ?? 'write-failed'; }
    console.warn('[RP：幕后] 手动纠正的新记录没写上，旧记录照常', ch.name, failure);
    globalThis.toastr?.warning(`${ch.name}这一步的新记录没写上（旧记录已照常写好），可重新同步后再试。`, 'RP：幕后');
    return null;
}
// T150d：谁能开口。确认楼为 active 时，把 ST 群的静音表对齐到新读法；没有确认楼、开着第三方隔离扩展的窗一字不改。
async function alignMutes(c = ctx()) {
    if (typeof unclaimedBranch === 'function' && unclaimedBranch(c)) return;   // T158：先认领、后写
    if (typeof confirmedView !== 'function' || typeof muteAlignment !== 'function' || !c.chatMetadata) return;
    if (!c.chatMetadata.rpeConfirmHint && !(Array.isArray(c.chat) && c.chat.some(m => m?.extra && Object.hasOwn(m.extra, 'rpeConfirm')))) return;
    const view = confirmedView(c);
    if (!view?.view || (typeof oldIsolationActive === 'function' && oldIsolationActive(c))) return;
    const group = currentGroup(c), chatKey = state.chatKey, epoch = state.epoch, chat = c.chat;
    if (!group || !Array.isArray(group.members) || !Array.isArray(group.disabled_members) || !localTarget(c)) return;
    const preparing = Object.values(c.chatMetadata.rpeExecution ?? {}).filter(e => e?.preparation).map(e => e.avatar);
    // 归属表：拿不到就是 null＝没有归属证据，不解除任何人（只静音）
    let sysMuted = null;
    if (typeof state !== 'undefined' && state.sysMuteTrack && group.id != null) {
        try { const listed = await api('sys-muted', { groupId: String(group.id) }); if (Array.isArray(listed?.avatars)) sysMuted = listed.avatars; } catch {}
    }
    if (state.chatKey !== chatKey || state.epoch !== epoch || ctx().chat !== chat) return;
    const plan = muteAlignment(view.view, { members: group.members, disabled: group.disabled_members, manualMuted: c.chatMetadata.rpeManualMuted ?? {},
        camera: cameraOf(c)?.avatar ?? null, skip: [...state.entering.keys(), ...preparing], sysMuted });
    const same = () => state.chatKey === chatKey && state.epoch === epoch && ctx().chat === chat && currentGroup(ctx()) === group;
    for (const [list, disabled] of [[plan.mute, true], [plan.unmute, false]]) {
        for (const avatar of list) {
            if (!same() || state.entering.has(avatar) || c.chatMetadata.rpeManualMuted?.[avatar]) continue;
            await setMemberMuted(avatar, disabled);
        }
    }
}
// T154h（E7）：后台按群记"当前仍归系统负责的静音"（sys_muted:<群>）。写失败只记一笔：没记上就当不归系统，偏保守。
async function markSysMuted(group, avatars, owned) {
    const list=[...new Set(avatars)].filter(Boolean);
    if(!state.sysMuteTrack||group?.id==null||!list.length)return;   // 窗口接入后才记；没接入时一字不动
    try{await api('sys-muted',{groupId:String(group.id),[owned?'add':'remove']:list},undefined,{background:true});}
    catch(error){console.warn('[RP：幕后] 静音归属没记上',error?.message);}
}
// T154h（E7）：切窗、开新聊天（以及重新接入）同步完以后，让群静音名单对上当前这个窗此刻的场面。
// 只动：场面说不在、还没静音的 → 静音（并记归属）；群里静音着、又归系统的 → 在场/远程或新聊天时解除。她手动静音的、来历不明的旧静音不碰。
// 确认楼那一路（alignMutes）生效的窗交给它，这里不重复动。场面或归属表拿不到：不改。
function confirmAlignActive(c) {
    if (typeof confirmedView !== 'function' || !c?.chatMetadata) return false;
    if (!c.chatMetadata.rpeConfirmHint && !(Array.isArray(c.chat) && c.chat.some(m => m?.extra && Object.hasOwn(m.extra, 'rpeConfirm')))) return false;
    return !!confirmedView(c)?.view && !(typeof oldIsolationActive === 'function' && oldIsolationActive(c));
}
// 新聊天的判据：后台说这是这个窗的第一次同步（此前没有已同步序列、不是分支），并且玩家还没说过话。后台没给（旧后台、没带）＝不是新聊天，按场面逐个处理。
async function alignGroupMutes(c = ctx(), { epoch = state.epoch, chatKey = state.chatKey, firstSync = false } = {}) {
    if (typeof groupMuteAlignment !== 'function' || !chatKey || !c.chatMetadata || !Array.isArray(c.chat) || confirmAlignActive(c)) return;
    const group = currentGroup(c);
    if (!group || !Array.isArray(group.members) || !Array.isArray(group.disabled_members) || !localTarget(c)) return;
    const same = () => state.chatKey === chatKey && state.epoch === epoch && ctx().chat === c.chat && currentGroup(ctx()) === group;
    const board = await api('board', { chatKey });
    if (!same()) return;
    const listed = await api('sys-muted', { groupId: String(group.id) });
    if (!same() || !Array.isArray(listed?.avatars)) return;
    const preparing = Object.values(c.chatMetadata.rpeExecution ?? {}).filter(e => e?.preparation).map(e => e.avatar);
    const plan = groupMuteAlignment({ people: board?.people, members: group.members, disabled: group.disabled_members, sysMuted: listed.avatars,
        manualMuted: c.chatMetadata.rpeManualMuted ?? {}, camera: cameraOf(c)?.avatar ?? null, skip: [...state.entering.keys(), ...preparing],
        fresh: firstSync === true && !c.chat.some(m => m?.is_user), openingMuted: c.chatMetadata.rp_emergence?.openingMuted ?? [] });
    if (plan.release.length) await markSysMuted(group, plan.release, false);
    for (const [list, disabled] of [[plan.unmute, false], [plan.mute, true]]) {
        for (const avatar of list) {
            if (!same() || state.entering.has(avatar) || c.chatMetadata.rpeManualMuted?.[avatar]) continue;
            await setMemberMuted(avatar, disabled);
        }
    }
}
// T150e：面板上"从这一楼起按新记法"那一行。没有当前聊天、没接入时不显示；开着第三方隔离扩展时不给点，只说明原因。
// D-403（主窗第十四封）：按钮先不露出，等 T154 总账定旧窗的过渡做成什么样。已经确认过的窗（状态不是「没点过」）照常显示状态和「退回旧读法」，免得收不回来。
const CONFIRM_BUTTON_OPEN = false;
function confirmModel(c = ctx(), enabled = settings().enabled) {
    try {
        const openChat = chatIds(c).stChatId;
        const joined = !!state.chatKey && !!enabled, hasChat = openChat != null && openChat !== '' && Array.isArray(c.chat);
        if (!joined || !hasChat) return { kind: 'hidden' };
        const found = confirmedFloor(c.chat, { metadata: c.chatMetadata ?? {}, generating: activeGeneration({ readOnly: true }), fallbackAvatar: fallbackAvatar(c), chatKey: state.chatKey });
        if (!(typeof CONFIRM_BUTTON_OPEN !== 'undefined' && CONFIRM_BUTTON_OPEN) && (found?.state ?? 'none') === 'none') return { kind: 'hidden' };
        return confirmPanelModel({ found, thirdParty: oldIsolationActive(c), joined, hasChat, branch: !!c.chatMetadata?.rpeBranchClaim });
    } catch { return { kind: 'hidden' }; }
}
// 点"从这一楼起按新记法"：末楼合格才弹名单；底稿是 /v1/board 此刻给的；她改完点确认才写，写完读盘复核，再同步一次。
async function pickConfirm() {
    const c = ctx(), chatKey = state.chatKey, epoch = state.epoch, chat = c.chat;
    if (!chatKey || !settings().enabled || !Array.isArray(chat)) return;
    if (oldIsolationActive(c)) { globalThis.toastr?.warning('这个窗开着另一个隔离扩展，这一版先不支持从这一楼起按新记法', 'RP：幕后'); return; }
    const gone = () => state.chatKey !== chatKey || state.epoch !== epoch || ctx().chat !== chat;
    const generating = () => activeGeneration({ readOnly: true });
    if (confirmFloorCheck({ chat, generating: generating() })) { globalThis.toastr?.info('等这一楼定下来再点', 'RP：幕后'); return; }
    const floor = chat.length - 1, capture = captureConfirm({ chat }, floor);
    const board = await api('board', { chatKey });
    if (gone()) return;
    let cast = state.boardCast;
    if (!cast?.length) { cast = (await api('cast', { chatKey })).cast ?? []; if (gone()) return; }
    const rows = previewRows(board, cast, {});
    if (!rows.length) { globalThis.toastr?.info('这一局还没有有卡的人，没有可确认的名单', 'RP：幕后'); return; }
    const radio = (avatar, value, text, on) => `<label style="white-space:nowrap"><input type="radio" name="rpe-pc-${escapeHtml(avatar)}" value="${value}"${on ? ' checked' : ''}> ${text}</label>`;
    const html = `<h3>从第 ${floor} 楼起按新记法</h3><p><small>下面是面板此刻显示的场面，可以改；点确认后，第 ${floor} 楼起谁在场按这份算，第 ${floor} 楼之前仍按旧读法。</small></p><div style="text-align:left;max-height:40vh;overflow-y:auto">`
        + rows.map(r => `<div style="padding:.35em 0;border-bottom:1px solid currentColor"><div>${escapeHtml(r.name)} <small>${escapeHtml(r.avatar)}</small></div><div style="display:flex;gap:.8em;margin-top:.2em">`
            + radio(r.avatar, 'present', '在场', r.state === 'present') + radio(r.avatar, 'remote', '远程', r.state === 'remote') + radio(r.avatar, 'absent', '不在', r.state === 'absent') + '</div></div>').join('') + '</div>';
    let list = null;
    const ok = await c.callGenericPopup(html, c.POPUP_TYPE.CONFIRM, '', { okButton: '确认', cancelButton: '关闭',
        onClosing: popup => { list = rows.map(r => ({ avatar: r.avatar, state: popup.dlg.querySelector(`input[name="rpe-pc-${CSS.escape(r.avatar)}"]:checked`)?.value ?? r.state })); return true; } });
    if (!ok || !list) return;
    if (gone()) throw Error('聊天已切换，请重新点');
    const result = writeConfirm({ chat, metadata: c.chatMetadata, roster: cast, generating: generating(), chatKey }, floor, list,
        { newId: () => c.uuidv4?.() ?? crypto.randomUUID(), capture });
    if (result.status !== 'attached') { globalThis.toastr?.warning(`没能写上（${result.reason}），请等这一楼定下来再点`, 'RP：幕后'); return; }
    await c.saveChat?.();
    await c.saveMetadata?.();
    const group = currentGroup(c);
    const checked = group && !gone() ? await verifyConfirm(result.receipt, { current: () => !gone(), read: () => readOpeningChat(group) }).catch(() => null) : null;
    if (group && checked?.status !== 'saved') globalThis.toastr?.warning(`写进去了，但读盘复核没通过（${checked?.reason ?? '没读到'}），请再看一眼面板`, 'RP：幕后');
    if (gone()) return;
    await syncNow(true);
    render();
}
// 退回旧读法：只写聊天元数据里的退回标记，旧原件本来就一直在写。
async function revertNow() {
    const c = ctx(), chatKey = state.chatKey;
    if (!chatKey || !Array.isArray(c.chat) || !c.chatMetadata) return;
    const done = revertConfirm(c.chat, c.chatMetadata, { generating: activeGeneration({ readOnly: true }), fallbackAvatar: fallbackAvatar(c), chatKey });
    if (done.status !== 'reverted') { globalThis.toastr?.warning(`没能退回（${done.reason}）`, 'RP：幕后'); return; }
    await c.saveMetadata?.();
    if (state.chatKey !== chatKey) return;
    await syncNow(true);
    render();
}
// 单聊里旧消息可能没记 original_avatar，缺的就算这张卡的。
function fallbackAvatar(c) {
    return c.groupId ? null : c.characters?.[c.characterId]?.avatar ?? null;
}
// 旁白卡（N-276）：只是载体，不算群里的人——不进名册、不算在场
function cameraOf(c) {
    const group = typeof currentGroup === 'function' ? currentGroup(c) : null;
    const candidates = (c.characters ?? []).filter(isCamera).filter(ch => !group || group.members.includes(ch.avatar));
    const cam = candidates.length === 1 ? candidates[0] : null;
    setCamera(cam?.avatar);
    return cam;
}
const CAMERA_PICK = '__rpe_camera__';   // 面板预览里"旁白（镜头）"那一项
function members(c) {
    const group = currentGroup(c);
    if (group) {
        const cam = cameraOf(c)?.avatar;
        return group.members.filter(avatar => avatar !== cam).map(avatar => ({
            avatar, name: c.characters.find(x => x.avatar === avatar)?.name ?? null,
            disabled: !!group.disabled_members?.includes(avatar),
        }));
    }
    const character = c.characters?.[c.characterId];
    return character ? [{ avatar: character.avatar, name: character.name, disabled: false }] : [];
}

function clearPrompts() {
    state.restoreHistoryMemory?.(); state.restoreHistoryMemory = null;
    restoreCameraPrompts();
    state.cameraGenerating = false;
    const prompts = ctx().extensionPrompts;
    if (prompts) for (const key of Object.values(KEYS)) delete prompts[key];
    for (const k of SLOT_MACROS) live[k] = '';
}

// ---------- 同步 ----------

const permissionClock = () => (state.panelMessageChange ?? 0) + (state.permissionChanges ?? 0);
const sameCollapse = (collapsed, synced) => JSON.stringify([collapsed, synced]) === JSON.stringify([state.collapsed, state.synced]);
function invalidatePermission(revoked = true) {
    state.confirmed = null;
    state.permissionChanges = (state.permissionChanges ?? 0) + 1;
    if (revoked) state.cameraPermission = Symbol();
}
function permissionView(c, select = value => value) {
    const fallback = fallbackAvatar(c), meta = c.chatMetadata;
    const rows = c.chat.map(m => [speakerOf(m, fallback), !!m.is_user, m.name, String(m.mes ?? ''), m.send_date?.toString(),
        !!m.is_system, !!m.hidden, m.swipe_id ?? 0, m.swipes, visibilityTag(m.extra?.rp_vis), m.extra?.rp_board,
        m.extra?.rp_day, m.extra?.rp_door, m.extra?.rpeArrival, m.extra?.rp_call_audience, m.extra?.rp_status]);
    const cast = c.chat.some(m => m.extra?.rp_door) ? (state.boardCast ?? []).map(({ avatar, name, role }) => [avatar, name, role]) : null;
    return JSON.stringify(select([rows, members(c), cast, anchorMap(c), meta?.rpeBoardApplied]), (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
}
function samePermission(c, p) {
    return !!p && p.epoch === state.epoch && p.chatKey === state.chatKey && localTarget(c, p.window)
        && p.clock === permissionClock() && p.rows.length === c.chat.length && p.rows.every((m, i) => m === c.chat[i])
        && p.view === permissionView(c);
}
function permissionSkipReason(c) {
    const pending = state.collapsed || state.pendingSyncEpoch === state.epoch;
    return state.syncFlight || state.dirty ? '同步中' : pending ? '待确认' : projectionGap(c) ? '权限投影不全' : '未确认';
}
function confirmedPermission(c = ctx(), p = state.confirmed, generation = null) {
    const ready = settings().enabled && state.opened !== false && state.status?.enabled !== false && !state.leaveWindow?.changes;
    if (p && p === state.confirmed && (!ready || !samePermission(c, p))) invalidatePermission(!ready);
    const reason = permissionSkipReason(c);
    const prepared = generation && generation === state.generation && p === generation.permission
        && generation.message === c.chat.at(-1) && samePermission(c, p);
    if (reason === '未确认' && ready && p && (p === state.confirmed || prepared)) return p;
    const counts = state.materialSkips ??= {};
    counts[reason] = (counts[reason] ?? 0) + 1;
}
function canAdopt(p) { return !!p && !!confirmedPermission(ctx(), p); }
function anchorMap(c) {
    const anchors = c.chatMetadata?.contextIsolation?.anchors;
    const record = value => value && Object.getPrototypeOf(value) === Object.prototype;
    const validSegment = s => s && Number.isInteger(s.from) && s.from >= 0 && (s.to == null || Number.isInteger(s.to) && s.to >= s.from);
    if (!(record(anchors) && Object.values(anchors).every(a => record(a) && Array.isArray(a.segments) && a.segments.every(validSegment)))) return null;
    return typeof windowAnchors === 'function' ? windowAnchors(c) : anchors;   // T169：窗口读口（区间＋消息上的手动离场），后台收叠好的
}
function anchorsUnknown(c) {
    // T158 第四轮：分支窗还没认领＝在场资料还没同步好，和下面的「后台没认得」同一个状态（生成时按看不见处理）；不另立读法
    if (typeof unclaimedBranch === 'function' && unclaimedBranch(c)) return true;
    if (anchorMap(c)) return false;
    if (!c.chatMetadata || c.chatMetadata.contextIsolation !== undefined) return true;
    if (!state.chatKey || !settings().enabled || state.opened === false || state.status?.enabled === false) return false;
    const { synced } = state;
    return synced?.epoch !== state.epoch
        || synced.chatKey !== state.chatKey || synced.hasAnchorProjection !== false;
}
const projectionGap = c => anchorsUnknown(c) || c.chat.length !== state.synced?.seq.length || c.chat.some(m => m.hidden && !m.is_system);

function scheduleSync(delay = 1500) {
    if (!state.chatKey || !settings().enabled) return;
    clearTimeout(state.timer);
    state.timer = setTimeout(() => syncNow(), delay);
}

function activeGeneration({ readOnly = false } = {}) {
    if (globalThis.document?.body?.dataset?.generating !== 'true' && !ctx().is_group_generating) { if (!readOnly) state.generation = null; return null; }
    const g = state.generation;
    return g?.epoch === state.epoch && g.chatKey === state.chatKey ? g : { active: true };
}
if (globalThis.MutationObserver && globalThis.document?.body) new globalThis.MutationObserver(() => {
    if (globalThis.document.body.dataset.generating !== 'true' && !ctx().is_group_generating && (state.generation?.epoch === state.epoch || state.pendingSyncEpoch === state.epoch)) {
        state.generation = null;
        scheduleSync(0);
    }
}).observe(globalThis.document.body, { attributes: true, attributeFilter: ['data-generating'] });

// light＝只等"后台认得这些消息"（sync 提交）；状态、门、日期、世界书、规划这些刷新放到后面跑，不挡调用的人（T080 返工：生成前的同步用）。
function trackIsolateLeave() {
    const c = ctx(), chatKey = state.chatKey, epoch = state.epoch;
    observeManualLeaveCommand(c, {
        enabled: () => !!chatKey && settings().enabled && state.chatKey === chatKey && state.epoch === epoch,
        speaker: message => speakerOf(message, fallbackAvatar(c)),
        onLeave: async source => {
            if (!await syncNow(true)) throw Error('离场已记录，后台尚未同步，请重试同步');
            if (state.chatKey !== chatKey || state.epoch !== epoch) return;
            await api('leave', { chatKey, ...source, manual: true }, 240000);
        },
    });
}
function syncNow(force = false, light = false, preparing = null, confirmation = null) {
    if (!state.chatKey || !settings().enabled) return Promise.resolve(false);
    if (state.openEpoch === state.epoch && state.opened === false) return Promise.resolve(false);
    // 调度必须等正在同步的那次连同撤销一起做完，不能只记 dirty 就拿旧场面排人。
    if (!light && state.syncFlight?.epoch === state.epoch) state.syncFlight.full = true;
    const running = state.syncFlight;
    if (running?.epoch === state.epoch) {
        if (preparing) running.preparing = preparing;
        if (!preparing || running.packetReady) state.dirty = true;
        return running.promise;
    }
    state.confirmed = null;
    if (state.generation) state.generation.permission = null;
    const flight = state.syncOwner = { epoch: state.epoch, promise: null, full: !light, preparing, confirmation };
    state.syncFlight = flight;
    flight.promise = syncOnce(force, light);
    void flight.promise.finally(() => { if (state.syncFlight === flight) state.syncFlight = null; }).catch(() => {});
    return flight.promise;
}

async function syncOnce(force = false, light = false) {
    state.syncing = true;
    clearTimeout(state.timer);   // 这就同步了：排着的那一次不用再来（一轮里同步四次，一半是重复的）
    const { epoch, chatKey, loadedWindow: window, syncFlight: flight } = state, active = () => epoch === state.epoch && settings().enabled;
    const here = () => active() && chatKey === state.chatKey && window === state.loadedWindow && flight === state.syncFlight;
    let candidate, generatingForSlot;
    const tStart = performance.now();
    let changed = force;
    setStage(state, 'sync', '进行中', '核对人设与撤销');
    try {
        do {
            state.dirty = false;
            flight.packetReady = false;
            const c = ctx();
            if (c.SlashCommandParser?.commands?.['isolate-leave']) trackIsolateLeave();
            if (flight.confirmation) personaWatch.check();
            while (flight.confirmation && state.personaFlight && active()) await state.personaFlight;
            if (flight.confirmation && !active()) return false;
            await sendPersona();
            if (!active()) return false;
            // 有她亲手的纠正时，聊天大幅缩短要先问她（T169 ①：纠正账不再写，看消息上带编号的标记；旧账照旧算）
            const owned = !force && (Object.values(c.chatMetadata?.rpeBoardApplied ?? {}).some(r => r.decision || r.takesOver)
                || c.chat.some(m => Object.values(m?.extra?.rp_board?.people ?? {}).some(v => v?.rpeDecision)));
            const before = owned && (state.synced?.epoch === epoch ? state.synced.seq.length : (await api('status', { chatKey: state.chatKey })).total);
            if (!active()) return false;
            const after = c.chat.length;
            if (before >= 20 && after < before * 0.5 && before - after >= 10) {
                state.collapsed = { before, after }; setStage(state, 'sync', '等待', '聊天缩短，等待确认'); return false;
            }
            if (typeof tailCut === 'function') tailCut(c, { force, here });
            const pendingMutes = c.chatMetadata?.rp_emergence?.cutMutes;
            const settle = pendingMutes && pendingMutes.chatKey === chatKey;
            if (settle) {
                await c.saveMetadata();
                if (!here()) return false;
            }
            if (typeof restoreWindowManualMutes === 'function' && state.groupAlignEpoch !== epoch
                && !unclaimedBranch(c) && localHead(c)) await restoreWindowManualMutes(c, here);
            if (!here()) return false;
            if (typeof reconcileBoardState === 'function') await reconcileBoardState();
            if (typeof fillChatIds === 'function' && here()) setTimeout(() => { if (here()) fillChatIds(c, here); }, IDS_DELAY);
            if (settle && typeof settleCutMutes === 'function' && here() && localHead(c))
                await settleCutMutes(c, pendingMutes, here);
            if (!active()) return false;
            if (typeof alignMutes === 'function') await alignMutes(c).catch(error => console.warn('[RP：幕后] 静音表对齐没做完', error?.message));
            if (!active()) return false;
            if (force && flight.confirmation?.current() === false) { changed = force = false; flight.confirmation = null; state.dirty = true; continue; }
            cameraOf(c);   // 旁白卡写的记 narrator：先认出它再算指纹
            const tb = performance.now();
            flight.packetReady = true;
            const preparing = flight.preparing && flight.preparing === state.generation;
            const generating = preparing ? { ...flight.preparing, preparing: true } : activeGeneration();
            const reviews = Object.values(c.chatMetadata?.rpeBoardApplied ?? {}).filter(r => {
                const row = c.chat[r.pos], mark = row?.extra?.rp_board?.people?.[r.review?.markKey];
                return mark && boardRecordMatches({ status: mark.status ?? mark, decision: mark.rpeDecision?.id }, r)
                    && (mark.rpeDecision?.sid ? mark.rpeDecision.sid === row.extra?.rpeSourceId
                        : sameText(fingerprintMessage(row, speakerOf(row, fallbackAvatar(c))), r.fp));
            });
            const ignoredMarks = new Map([...Map.groupBy(reviews, r => r.pos)].map(([pos, records]) => [pos, new Set(records.map(r => r.review.markKey))]));
            // T169 ①：旧账撤不动的人（读口同法不叠他身上没带编号的旧标记），同步包里也扣掉，后台和读口说同一件事
            const frozen = typeof ledgerFrozen === 'function' ? ledgerFrozen(c) : new Set();
            if (frozen.size) for (const m of readBoardMarks(c, state, currentGroup(c) ?? { members: [] }, fallbackAvatar(c)).values())
                if (frozen.has(m.avatar) && !m.decision) (ignoredMarks.get(m.pos) ?? ignoredMarks.set(m.pos, new Set()).get(m.pos)).add(m.markKey);
            const fallback = fallbackAvatar(c), roster = state.boardCast ?? [];
            let rows = c.chat;
            // 左滑和续写只为取当前场记借用已提交的旧稿，保持楼数，不提交空稿或半稿。
            const last = rows.at(-1), previous = state.synced, saved = previous?.seq.at(-1);
            if (preparing && ['swipe', 'continue'].includes(generating.type) && last && !last.is_user && !last.is_system
                && last === generating.message && last === state.syncedTail?.row && previous?.seq === state.syncedTail.seq
                && previous.epoch === epoch && previous.chatKey === chatKey
                && previous.seq.length === rows.length && buildSequence([last], fallback, generating).pending) {
                const mes = last.swipes?.[saved.w], swipes = saved.swipes && last.swipes?.slice(0, saved.swipes.length);
                if (typeof mes === 'string' && mes.trim()) {
                    rows = [...rows.slice(0, -1), { ...last, mes, swipe_id: saved.w, swipes }];
                }
            }
            const { seq, bodies, pending, doorHandoffs } = buildSequence(rows, fallback, generating, roster, ignoredMarks);
            const slotOnly = rows !== c.chat;
            generatingForSlot = slotOnly ? flight.preparing : null;
            tick('同步:算指纹', performance.now() - tb, `${seq.length} 条`);
            if (pending || slotOnly && JSON.stringify(seq.at(-1)) !== JSON.stringify(saved)) {
                state.pendingSyncEpoch = epoch; setStage(state, 'sync', '等待', '消息或生成状态尚未稳定'); return false;
            }
            const confirmed = typeof confirmedView === 'function' ? confirmedView(c) : null;
            const payload = {
                chatKey: state.chatKey, seq, force, members: members(c),
                anchors: confirmed ? confirmed.anchors : anchorMap(c) ?? undefined,
                ...(confirmed ? { confirmFloor: confirmed.floor } : {}),
                // 历史交接稿本也同步；执行亮门仍使用后台原有四楼窗口。
                doorHandoffs: c.chat.flatMap((_, pos) => (buildSequence([rows[pos]], fallback, null, roster).doorHandoffs ?? []).map(d => ({ ...d, pos }))),
                arrivalReceipts: c.chat.flatMap((m, pos) => m.extra?.rpeArrival ? [{ ...m.extra.rpeArrival, pos }] : []),
            };
            const intent = state.cameraIntent;
            candidate = { epoch, chatKey, window, clock: permissionClock(), rows: c.chat.slice(), view: permissionView(c), packet: JSON.stringify(payload), slotOnly };
            if (state.returnIntent && here() && !currentReturn(c, state.returnIntent)) settleReturn(state.returnIntent);
            if (!slotOnly && window && state.openedWindow === window) candidate.returning = returnOrigin(c, candidate);
            setStage(state, 'sync', '进行中', '提交消息');
            let result = await api('sync', JSON.parse(candidate.packet));
            if (result.need?.length) {
                for (const batch of batches(result.need.map(f => bodies.get(f)).filter(Boolean))) {
                    if (!here()) return false;
                    await api('messages', { chatKey: state.chatKey, messages: batch });
                }
                if (!here()) return false;
                if (window && !samePermission(c, candidate)) { state.dirty = true; continue; }
                result = await api('sync', JSON.parse(candidate.packet));
            }
            if (!here()) return false;
            state.collapsed = result.collapsed ?? null;
            if (result.committed !== true || result.need?.length || state.collapsed) { setStage(state, 'sync', '等待', '后台提交待确认'); return false; }
            // T154e：分支窗首次同步，后台量出共有前缀 k；前端元数据按这个 k 截一次（不用此刻的楼数）
            let claimed = false;
            if (typeof cutBranchMetadata === 'function' && Number.isInteger(result.branchCut?.k) && ctx().chat === c.chat && ctx().chatMetadata === c.chatMetadata
                && cutBranchMetadata(c, { k: result.branchCut.k, chatKey: state.chatKey })) {
                if (typeof c.saveMetadata === 'function') await c.saveMetadata();
                claimed = state.dirty = true;
            } else if (typeof cutBranchMetadata === 'function' && !Number.isInteger(result.branchCut?.k) && ctx().chat === c.chat && ctx().chatMetadata === c.chatMetadata
                && cutBranchMetadata(c, { chatKey: state.chatKey, shared: Number.isInteger(result.branchLen) ? result.branchLen : null, noParent: result.branchLen === undefined })) {
                // T158：从父窗最后一楼切出的分支没有 branchCut.k（没有未来可截）：用后台已确认的共有前缀 branchLen 认领；后台说这个窗没有父窗（没有 branchLen 字段）就只盖章
                if (typeof c.saveMetadata === 'function') await c.saveMetadata();
                claimed = state.dirty = true;
            }
            if (intent && state.cameraIntent === intent && flight.confirmation?.handoff !== intent) state.cameraIntent = null;
            if (state.pendingSyncEpoch === epoch) state.pendingSyncEpoch = null;
            // 记下后台这次认得的序列：生成前用它判断锚点那条是不是已经同步过（anchorCovered）
            state.coreDown = false;
            state.synced = { chatKey, epoch, seq, hasAnchorProjection: result.hasAnchorProjection };
            state.syncedTail = { seq, row: seq.length === candidate.rows.length ? candidate.rows.at(-1) : null };
            if (!slotOnly) {
                const projection = candidate;
                state.callAudience = { chat: c.chat, rows: new Map(result.callAudience ?? []), current: now => samePermission(now, projection) };
            }
            // 首次接入或截断后用已提交的场面对齐群静音。
            if (result.added || result.removed || result.edited || result.repaired) changed = true;
            if (claimed) { force = false; continue; }
            if (typeof alignGroupMutes === 'function' && (state.groupAlignEpoch !== epoch || settle)) {
                state.groupAlignEpoch = epoch;
                if (typeof applyStepOut === 'function') await applyStepOut(c);
                await alignGroupMutes(c, { epoch, chatKey, firstSync: result.firstSync === true }).catch(error => console.warn('[RP：幕后] 群静音对齐没做完', error?.message));
                if (!here()) return false;
            }
            if (settle) {
                if (!localHead(c)) return false;
                const mark = c.chatMetadata.rp_emergence;
                delete mark.cutMutes;
                try { await c.saveMetadata(); }
                catch (error) { mark.cutMutes ??= pendingMutes; throw error; }
                if (!here()) return false;
                // 群名单若变了，先重提当前权限，才能用这一轮去认领后台的撤销事件。
                if (!samePermission(c, candidate)) { state.dirty = true; force = light = false; continue; }
            }
            // 删改、换稿后不等下一句排队：沿现有事件账落实 undo，不认新离场、不叫人说话。
            // 撤销开回的区间和取消静音后的名单也同步回后台，之后的场面才是新状态。
            // light 且没有删改换稿时，undo 这趟只是顺手补做（上次没落实的重试），放到后面跑，不挡生成。
            const synced = state.synced;
            const source = candidate.returning;
            const round = () => state.syncOwner === flight && state.synced === synced && (samePermission(c, candidate)
                || !!(light && source?.candidate === candidate && sameReturnSource(state.returnIntent, source) && settleReturn(state.returnIntent)));
            light &&= !flight.full;
            if (light && !(result.removed || result.edited || result.repaired)) {
                void autoPeek({ onlyUndo: true, round }).then(done => { if (done && window === state.loadedWindow) return syncNow(); }).catch(() => {});
            } else if (await autoPeek({ onlyUndo: true, round })) state.dirty = true;
            if (!active()) return false;
            force = false;
            state.note = '';
        } while (state.dirty && epoch === state.epoch);
        if (epoch !== state.epoch) return false;
        setStage(state, 'sync', '成功');
        if (typeof refreshRequestChoices === 'function' && requestChoice.loaded !== window && requestChoiceActive(ctx())) {
            requestChoice.loaded = window;
            if (!requestChoice.query) refreshRequestChoices();
        }
        const waiting = state.returnIntent;
        const returning = waiting && !currentReturn(ctx(), waiting) ? settleReturn(waiting) : candidate?.returning;
        if (candidate?.returning) delete candidate.returning;
        flight.returnReady = true;
        if (returning && !state.returnIntent && here() && state.castSent === chatKey) returning.late = flight;
        if (returning && !state.returnIntent && here() && !returning.late) state.returnIntent = returning;
        const tail = async () => {
            if (epoch !== state.epoch) return;
            const returnEligible = returning && currentReturn(ctx(), returning);
            const status = await api('status', { chatKey: state.chatKey });
            if (!active()) return;
            state.status = status;
            noticeHandoffs(state.status.handoffs);
            noticeStory(state.chatKey, state.status.notice);
            noticeStory(state.chatKey, state.status.secretNotice, 'secret');
            // 门、日期标签、世界书、记账进度：聊天有变化、或者隔了一阵才刷（同一轮里重复的同步不再跟一串请求）
            const stale = Date.now() - (state.fanAt ?? 0) > 8000;
            if (changed || stale) {
                state.fanAt = Date.now();
                await refreshDoor();
                if (!active()) return;
                void refreshDays();
                refreshLore();
                refreshPlan();
            }
            void sendPersona().catch(() => {});
            // 打开窗口后第一次同步完：把 ST 里现有的卡交给后台补名册（新卡给默认档，用户改过的不动）。
            if (state.castSent !== state.chatKey) {
                state.castSent = state.chatKey;
                const chars = ctx().characters ?? [];
                const chatKeyNow = state.chatKey;
                api('cast', { chatKey: chatKeyNow, cards: chars.map(ch => ({ avatar: ch.avatar, name: ch.name, gender: ch.gender ?? ch.data?.gender, hash: cardHash(cardText(ch)) })) })
                    .then(r => {
                        // 这一局用得上、后台还没读过（或卡改过）的卡：把正文交过去，后台写"兴趣和习惯"
                        const texts = (r.need ?? []).map(a => chars.find(ch => ch.avatar === a)).filter(Boolean)
                            .map(ch => ({ avatar: ch.avatar, name: ch.name, gender: ch.gender ?? ch.data?.gender, hash: cardHash(cardText(ch)), text: cardText(ch) })).filter(t => t.text.trim());
                        if (texts.length && active()) return api('cast', { chatKey: chatKeyNow, texts });
                    }).catch(() => {});
                api('absence', { chatKey: state.chatKey }).then(a => { state.absence = a; render(); }).catch(() => {});
                checkReturn(returning, returnEligible);
                refreshPlanStatus();
                api('pack', { chatKey: state.chatKey }).then(p => { state.pack = p; render(); }).catch(() => {});
                void refreshRelationsDraft();
            }
        };
        if (light) void tail().catch(() => {}); else await tail();
        if (here() && state.dirty) scheduleSync(0);
        if (flight.full && here() && !state.leaveWindow?.changes && state.status?.enabled !== false
            && !state.dirty && !projectionGap(ctx()) && samePermission(ctx(), candidate)) {
            if (candidate.slotOnly) {
                if (generatingForSlot && generatingForSlot === state.generation) generatingForSlot.permission = candidate;
                return true;
            }
            state.confirmed = candidate;
            const resume = state.resumeAuto;
            const confirmation = flight.confirmation;
            if (resume || confirmation) void flight.promise.then(ok => {
                if (ok === true && !state.syncFlight && state.confirmed === candidate && confirmation?.current()
                    && active() && !state.dirty && samePermission(ctx(), candidate)) confirmation.candidate = candidate;
                if ((state.resumeAuto ?? null) !== (resume ?? null)) return;
                const intent = confirmation?.candidate === candidate ? confirmation.handoff : null;
                const handoff = intent && state.cameraIntent === intent && intent.valid() ? intent : null;
                if (handoff) state.cameraIntent = null;
                if (!resume) return handoff?.resume(candidate);
                state.resumeAuto = null;
                if (handoff) return resume(candidate, handoff);
                return resume(candidate);
            }).catch(() => {});
            const returnIntent = state.returnIntent;
            if (returnIntent) void flight.promise.then(ok => {
                if (ok === true) return consumeReturn(returnIntent, candidate);
            }).catch(() => {});
        }
        return epoch === state.epoch;
    } catch (error) {
        if (active()) {
            if (typeof refreshContent === 'function') void refreshContent().catch(() => {});
            const failure = failureView(error, '消息同步 / 对账');
            state.coreDown = typeof coreDown === 'function' && coreDown(error);
            state.note = error.code === 'LEAVE_APPLY_FAILED' ? `离场撤销尚未落实：${String(error.message).slice(0, 100)}` : failure.text;
            setStage(state, 'sync', '失败', state.note);
            if (typeof autoSyncFailed === 'function') autoSyncFailed(error);
            if (failure.kind === 'unknown') { state.opened = false; state.openUnknown = true; }
            else scheduleSync(30000);
        }
        return false;
    } finally {
        const returnIntent = state.syncOwner === flight && state.confirmed !== candidate && state.returnIntent;
        if (returnIntent && (!flight.returnReady || (flight.full && !state.dirty) || !here()
            || projectionGap(ctx()) || !currentReturn(ctx(), returnIntent))) settleReturn(returnIntent);
        else if (returnIntent && flight.full) void flight.promise.then(ok => { if (!ok) settleReturn(returnIntent); }, () => settleReturn(returnIntent));
        if (epoch === state.epoch) state.syncing = false;
        tick('同步:整个', performance.now() - tStart);
        render();
    }
}

// 玩家的人设交给后台（N-368）：接入、切窗口、每次同步完都看一眼，名字和描述跟上次发的一样就不发；拿不到就不发，发不出去下次再试，不报错
async function sendPersona(chatKey = state.chatKey) {
    const epoch = state.epoch;
    personaWatch.check();
    if (state.personaFlight) await state.personaFlight;
    if (epoch !== state.epoch) return;
    let p = null;
    try { if (chatKey === ctx().chatMetadata?.rp_emergence?.chatKey) p = personaPayload(ctx(), chatKey); } catch {}
    if (!p || state.personaSent === p.key) return;
    const flight = api('persona', p.body).then(() => { state.personaSent = p.key; });
    state.personaFlight = flight;
    try { await flight; } finally { if (state.personaFlight === flight) state.personaFlight = null; }
}

const personaWatch = createPersonaWatch({
    current: () => {
        const c = ctx(), mark = c.chatMetadata?.rp_emergence?.chatKey;
        // ST 重新打开空聊天时，后台 open 尚未返回，state.chatKey 会暂时空着；
        // 聊天自己的标记和 ST 身份仍在，不能因此把同窗切人设误当首次读到。
        if (!settings().enabled || !mark || (state.chatKey === mark && state.status?.enabled === false)) return null;
        return { key: chatIds(c).stChatId, name: String(c.name1 ?? '').trim() };
    },
    onChange: (from, to) => {
        globalThis.toastr?.info(`人设换了：${from} → ${to}。之后的规划会按 ${to}；要是点错了，现在切回去。`, 'RP：幕后');
        void sendPersona().then(() => refreshPlanStatus()).catch(() => {});
    },
});

async function confirmPersonaNow(chatKey, name) {
    await sendPersona(chatKey);
    if (ctx().chatMetadata?.rp_emergence?.chatKey !== chatKey || String(ctx().name1 ?? '').trim() !== name) throw new Error('人设变了，请重新核对');
    await api('plan-persona', { chatKey, confirm: true, name });
    refreshPlanStatus();
}

async function askPlanPersona(wait) {
    if (!wait || state.personaPromptBusy) return;
    const c = ctx(), chatKey = state.chatKey, name = wait.current || String(c.name1 ?? '').trim();
    const key = `${chatKey}:${wait.id}:${name}`;
    state.personaPrompted ??= new Set();
    if (state.personaPrompted.has(key)) return;
    state.personaPrompted.add(key); state.personaPromptBusy = true;
    try {
        const continuing = state.personaFallback?.chatKey === chatKey && state.personaFallback.name !== name;
        const html = continuing ? `<h3>用「${escapeHtml(name)}」继续规划吗？</h3>` : `<h3>确认规划人设</h3><p>这一局的规划要按人设「${escapeHtml(name || '当前未知')}」来排（${wait.previous ? `上次是「${escapeHtml(wait.previous)}」` : '这是第一份规划'}）。</p>`;
        const result = await c.callGenericPopup(html, c.POPUP_TYPE.CONFIRM, '', { okButton: continuing ? '继续' : '确认用此人设', cancelButton: '更改人设' });
        if (state.chatKey !== chatKey) return;
        if (result === c.POPUP_RESULT.AFFIRMATIVE) { await confirmPersonaNow(chatKey, name); state.personaFallback = null; return; }
        if (result !== c.POPUP_RESULT.NEGATIVE) return;
        const choices = Object.entries(stPowerUser?.power_user?.personas ?? c.powerUserSettings?.personas ?? {}).filter(([,n]) => typeof n === 'string' && n.trim());
        let selected = null;
        if (choices.length && typeof c.executeSlashCommandsWithOptions === 'function') {
            const pick = await c.callGenericPopup(`<h3>更改人设</h3><select class="text_pole" data-role="plan-persona-choice">${choices.map(([avatar,n]) => `<option value="${escapeHtml(avatar)}">${escapeHtml(n)}</option>`).join('')}</select>`, c.POPUP_TYPE.CONFIRM, '', { okButton: '用这个并继续', cancelButton: '先放着', onClosing: popup => { selected = popup.dlg.querySelector('[data-role="plan-persona-choice"]')?.value; return true; } });
            if (pick !== c.POPUP_RESULT.AFFIRMATIVE || state.chatKey !== chatKey) return;
            const target = choices.find(([a]) => a === selected);
            try {
                if (!target || /["\\\r\n|]/.test(target[0])) throw new Error('人设标识无法安全传给命令');
                await c.executeSlashCommandsWithOptions(`/persona-set mode=lookup "${target[0]}"`);
                if (ctx().chatMetadata?.rp_emergence?.chatKey !== chatKey || String(ctx().name1 ?? '').trim() !== target[1]) throw new Error('人设没有换过去');
                await confirmPersonaNow(chatKey, target[1]); state.personaFallback = null; return;
            } catch { /* 老酒馆命令不可用时留给人设页切换。 */ }
        }
        state.personaFallback = { chatKey, name };
        globalThis.toastr?.info('去用户设置页切到正确的人设，切好以后会自动继续', 'RP：幕后');
    } catch (error) { globalThis.toastr?.warning(error.message || '人设确认没成功，规划仍在等'); }
    finally { state.personaPromptBusy = false; }
}

// ---------- 窗口接入 ----------

async function onChatChanged() {
    const samePersonaWindow = state.personaWindow === chatIds(ctx()).stChatId;
    personaWatch.pause();
    if (!samePersonaWindow) { state.personaPrompted = new Set(); state.personaFallback = null; }
    state.personaWindow = chatIds(ctx()).stChatId;
    const cardTask = state.cardFlight;
    const epoch = ++state.epoch;
    invalidateAutoRecovery();
    void cardTask?.cancel?.();
    state.openEpoch = epoch; state.opened = false; state.openUnknown = false; state.openFlight = null; state.cardFlight = null; state.recoveryRequested = null;
    state.stages = { connection: state.stages?.connection };
    state.boardsStale = false;
    state.boardReconcile = null;
    state.lastCameraPrompt = null;
    state.generation = null;
    state.pendingSyncEpoch = null;
    state.lastPrompt = null;   // 换了窗口：上一次量的长度（别的卡、别的聊天）不作数
    clearTimeout(state.timer);
    clearTimeout(state.planTimer);
    clearTimeout(state.relationsTimer);
    state.relationsDraft = null;
    clearPrompts();
    Object.assign(state, { chatKey: null, storyId: null, sysMuteTrack: false, status: null, plan: null, collapsed: null, note: '', door: { items: [], lit: null }, remote: null, callAudience: null });
    Object.assign(auto, { blocked:null,executionStatus:null,hideSavedStatus:false,on: null, unavailable: false, turnEnabled: null, buttons: true, jobs: new Map(), driving: new Set(), waiting: null, lastTurn: null, noRepeat: null, pending: new Map(), closed: new Set(), remote: new Map(), handed: false, stRound: false, sent: null, automodeTold: null });
    state.memberBase = memberSnapshot();
    watchMembers(undefined, true);   // 群名单沿用上一个窗；本窗有归属的手动静音在同步时恢复
    state.firstMemberSnapshot = state.memberBase && !(ctx().chat??[]).some(m=>m.is_user) ? {...state.memberBase,at:0} : null;   // 开局第一次群快照
    // 换了窗口：群成员名单的基线重记（不触发），不拿上一个窗口的名单比
    arrivals.cancel();   // 拉进群攒着的那批（T070 二）作废
    dayLabels = []; boardLabels = []; state.boardCast = [];
    drawDays();
    if (typeof resetRequestChoice === 'function') resetRequestChoice();
    render();
    if (!settings().enabled) {
        try { await autoStrategy(false); }
        catch (error) { state.note = `群回复方式尚未恢复：${error.message}`; render(); }
        return;
    }
    const c = ctx();
    cameraOf(c);
    const { stChatId, groupId } = chatIds(c);
    if (!stChatId) return;
    const mark = c.chatMetadata?.rp_emergence;
    if (!mark?.chatKey) {
        // 新开的窗口（只有开场白或空的）问一次要不要接；老窗口要用户点名才接（白皮书 §9.1-10）。
        if (freshChat(c) && !mark?.declined) await offerJoin(epoch);
        return;
    }
    await reconnect();
}

async function reconnectFromPanel() {
    const c = ctx(), { epoch, loadedWindow } = state, mark = c.chatMetadata?.rp_emergence;
    if (!settings().enabled || !mark?.chatKey || !localTarget(c, loadedWindow)) return false;
    invalidateAutoRecovery();
    const click = state.manualReconnect = { epoch };
    const current = () => state.manualReconnect === click && epoch === state.epoch && settings().enabled
        && localTarget(c, loadedWindow) && ctx().chatMetadata === c.chatMetadata && c.chatMetadata.rp_emergence === mark;
    try {
        const status = await backendConnection.check(false, current);
        if (!current()) return false;
        if (!(status >= 200 && status < 300)) {
            if (status === 404 && state.backendStatus !== 'missing') backendConnection.observe(404);
            state.backendRestart = status !== 404;
            render();
            return false;
        }
        if (state.backendStatus !== 'healthy' || state.backendRestart) backendConnection.observe(status);
        return await reconnect(true);
    } finally {
        if (state.manualReconnect === click) state.manualReconnect = null;
    }
}

// 自动恢复与手动重试共用同一任务；所有等待之后都核对原窗口。
function reconnect(manual = false) {
    const c = ctx(), epoch = state.epoch, mark = c.chatMetadata?.rp_emergence;
    if (!settings().enabled || !mark?.chatKey) return Promise.resolve(false);
    if (state.openFlight?.epoch === epoch) return state.openFlight.promise;
    const flight = { epoch, promise: null };
    state.openFlight = flight;
    flight.promise = Promise.resolve().then(() => openCurrent(c, epoch, mark, manual)).finally(() => {
        if (state.openFlight === flight) {
            state.openFlight = null;
            if(state.recoveryRequested===epoch){
                state.recoveryRequested=null;
                if(!state.opened&&!state.openUnknown&&state.backendStatus==='healthy')void reconnect();
            }
        }
    });
    return flight.promise;
}

// 只有同一次接入已确认过的原样前缀，才能证明删的是尾楼。
function tailCut(c, { force, here }) {
    const previous = state.synced, k = c.chat.length;
    if (!previous || previous.seq.length <= k || previous.chatKey !== state.chatKey || previous.epoch !== state.epoch
        || !k || !here() || typeof cutFuture !== 'function' || !localHead(c) || unclaimedBranch(c)) return false;
    if (!force && previous.seq.length >= 20 && k < previous.seq.length * 0.5 && previous.seq.length - k >= 10) return false;
    cameraOf(c);
    const { seq, pending } = buildSequence(c.chat, fallbackAvatar(c), activeGeneration());
    if (pending || seq.length !== k || JSON.stringify(seq) !== JSON.stringify(previous.seq.slice(0, k))) return false;
    const saved = c.chatMetadata.rp_emergence?.cutMutes;
    if (saved?.chatKey === previous.chatKey && saved.tail === k) return false;
    return cutFuture(c, k, { chatKey: previous.chatKey, tail: true }) != null;
}

// 分支接入时认领一次；旧分支用本窗切点标记按日期取证。
function cutBranchMetadata(c, opts = {}) {
    const meta = c?.chatMetadata, k = opts?.k, chatKey = opts?.chatKey ?? null;
    if (!meta || !meta.main_chat || !Array.isArray(c.chat) || chatKey == null) return false;
    const cutGiven = Number.isInteger(k) && k >= 0;
    if (!cutGiven && !(Number.isInteger(opts?.shared) && opts.shared >= 0) && !opts?.noParent) return false;
    if (meta.rpeBranchClaim?.chatKey === chatKey) return false;   // 认领过了：幂等
    const claimNow = o => claimBranch(c, { ...o, chatKey });
    const self = c.chatId ?? c.getCurrentChatId?.() ?? null, done = meta.rpeBranchCut;
    if (done != null) {
        const mine = done.chatKey != null ? done.chatKey === chatKey : done.from === meta.main_chat && (done.chat == null || self == null || done.chat === self);
        if (mine) return Number.isSafeInteger(done.at) && done.at >= 0 ? claimNow({ k: done.at, legacy: true }) : claimNow({ standalone: true });
    }
    if (!cutGiven) return opts?.noParent ? claimNow({ standalone: true }) : claimNow({ k: opts.shared });
    claimNow({ k });
    meta.rpeBranchCut = { from: meta.main_chat, at: k, chatKey };   // 记在分支窗自己的元数据里；父窗那份不动
    return true;
}

async function openCurrent(c, epoch, mark, manual) {
    const window = state.loadedWindow;
    const here = () => epoch === state.epoch && ctx().chat === c.chat && ctx().chatMetadata?.rp_emergence?.chatKey === mark.chatKey;
    if (!here()) return false;
    const { stChatId, groupId } = chatIds(c);
    const gate = state.leaveWindow = { changes: 0 };
    state.openEpoch = epoch; state.opened = false; state.confirmed = null;
    setStage(state, 'open', '进行中'); render();
    try {
        let result;
        try {
            result = await api('open', {
                chatKey: mark.chatKey, stChatId, groupId,
                siblings: currentGroup(c)?.chats ?? null, mainChat: c.chatMetadata?.main_chat ?? null,
            });
        } catch(error) {
            if(!manual||failureView(error).kind!=='unknown')throw error;
            result={status:'unknown'};
        }
        if (!here()) return false;
        if (result.status === 'unknown' && manual) {
            result = await api('join', { stChatId, groupId });
            if (!here()) return false;
        }
        if (result.status === 'unknown') throw Object.assign(new Error('unknown_chat'), { code: 'unknown_chat' });
        if (!result.chatKey) throw new Error('接入响应缺少窗口标记');
        if (result.chatKey !== mark.chatKey) {
            if (!localHead(c)) throw windowRejected();
            c.chatMetadata.rp_emergence = { chatKey: result.chatKey };
            await c.saveMetadata();
            if (epoch !== state.epoch || ctx().chat !== c.chat) return false;
        }
        const ids = chatIds(ctx());
        if (state.leaveWindow === gate && ids.stChatId === stChatId && ids.groupId === groupId && ctx().chatMetadata === c.chatMetadata) {
            Object.assign(gate, { stChatId, groupId, chat: c.chat, metadata: c.chatMetadata });
        }
        state.chatKey = result.chatKey;
        state.storyId = result.storyId;
        state.openedWindow = window;
        state.opened = true; state.openUnknown = false; auto.unavailable = false; state.note = ''; state.sysMuteTrack = true;
        setStage(state, 'open', '成功');
        personaWatch.check();
        scheduleSync(0);
        const recoveryRevision = state.autoRecoveryRevision;
        setTimeout(() => { if (epoch === state.epoch && recoveryRevision === state.autoRecoveryRevision) autoPeek().catch(() => {}); }, 2500);
        return true;
    } catch (error) {
        if (epoch === state.epoch && ctx().chat === c.chat) {
            const failure = failureView(error, '接入');
            state.storyId = null;
            state.chatKey = mark.chatKey; auto.unavailable = true; state.note = failure.text;
            state.openUnknown = failure.kind === 'unknown';
            setStage(state, 'open', '失败', failure.text);
        }
        return false;
    } finally {
        render();
    }
}

function changeChat() {
    state.leaveWindow = null;
    // T273：换窗口时电话按钮的状态和来电提示不带过去
    state.holdTurn = false; state.contactBusy = false; if (typeof auto === 'object') auto.ringing = null;
    return onChatChanged();
}

// 新窗口＝用户还没说过话、只有开场白（群聊里每个成员各一条开场白，T-22 实测：两人的新群一开就是两条，以前只认"至多一条"，从来不问）。
const freshChat = c => !(c.chat ?? []).some(m => m.is_user) && (c.chat ?? []).length <= Math.max(1, members(c).length);

// 新窗口问一次：接入／这次不用／这个窗口别再问（"别再问"记在聊天自己的元数据里，跟着聊天文件走）。
// 只开个窗玩几十轮短线的，不必过系统（开局单 §四）。
const asked = new Set();
// ST 欢迎页的助手（默认那张，或用户在"更多"里指定的）开的聊天不是 RP，不问。
function isWelcomeAssistant(c) {
    const avatar = c.groupId ? null : c.characters?.[c.characterId]?.avatar;
    return !!avatar && avatar === (c.accountStorage?.getItem?.('assistant') ?? 'default_Assistant.png');
}
async function offerJoin(epoch) {
    const mode = settings().newChats;
    if (mode === 'off' || state.importingPack) return;   // 导入开局包时那边自己接入，不弹
    // 切聊天时 ST 会先发一次"聊天还空着"的切换事件、载完再发一次：等它稳下来，确认真是新窗口再说。
    await new Promise(resolve => setTimeout(resolve, 800));
    const c = ctx();
    if (epoch !== state.epoch) return;
    if (c.chatMetadata?.rp_emergence?.chatKey) return changeChat();   // 载完才看到标记：按已接入的窗口打开
    if (!freshChat(c) || c.chatMetadata?.rp_emergence || isWelcomeAssistant(c)) return;
    if (mode === 'auto') return join(epoch);
    const { stChatId, groupId } = chatIds(c);
    const key = `${groupId ?? ''}/${stChatId}`;
    if (asked.has(key) || !c.callGenericPopup) return;
    asked.add(key);
    const label = currentGroup(c)?.name ?? c.characters?.[c.characterId]?.name ?? '这个窗口';
    const answer = await c.callGenericPopup(
        `<h3>「${escapeHtml(label)}」这个新窗口接入 RP：幕后吗？</h3><p>接入后，后台记住这个窗口里发生的事，每个角色发言前拿到他该知道的那一格；离开、有人来找、规划这些也跟着这一局走。</p><p>只是开个窗玩一小段的，可以不接。以后想接，到扩展面板“设置”里勾选“本窗口接入”。</p>`,
        c.POPUP_TYPE.TEXT, '', { okButton: '接入', cancelButton: '这次不用', customButtons: [{ text: '这个窗口别再问', result: c.POPUP_RESULT.CUSTOM1 }] });
    if (epoch !== state.epoch) return;
    if (answer === c.POPUP_RESULT.AFFIRMATIVE) return join(epoch);
    if (answer === c.POPUP_RESULT.CUSTOM1) {
        if (!localHead(c)) return globalThis.toastr?.warning('无法确认当前聊天的保存目标');
        c.chatMetadata.rp_emergence = { declined: true };
        await c.saveMetadata();
    }
}

// 同一个聊天同一时刻只接入一次（新建聊天时 ST 会连发切换事件）。
const joining = new Map();
async function join(epoch = state.epoch) {
    const c = ctx(), window = state.loadedWindow;
    const { stChatId, groupId } = chatIds(c);
    if (!stChatId) return;
    const label = currentGroup(c)?.name ?? c.characters?.[c.characterId]?.name ?? null;
    const key = `${groupId ?? ''}/${stChatId}`;
    if (!joining.has(key)) joining.set(key, api('join', { stChatId, groupId, label }).finally(() => joining.delete(key)));
    const gate = state.leaveWindow = { changes: 0 };
    const result = await joining.get(key);
    if (epoch !== state.epoch) return;
    if (!localHead(c)) throw windowRejected();
    c.chatMetadata.rp_emergence = { chatKey: result.chatKey };
    await c.saveMetadata();
    if (epoch !== state.epoch || ctx().chat !== c.chat) return;
    if (state.leaveWindow === gate) Object.assign(gate, { stChatId, groupId, chat: c.chat, metadata: c.chatMetadata });
    state.chatKey = result.chatKey;
    state.storyId = result.storyId;
    state.openedWindow = window;
    state.opened = true; state.openUnknown = false; auto.unavailable = false; state.sysMuteTrack = true;
    setStage(state, 'open', '成功');
    scheduleSync(0);
    const recoveryRevision = state.autoRecoveryRevision;
    setTimeout(() => { if (epoch === state.epoch && recoveryRevision === state.autoRecoveryRevision) autoPeek().catch(() => {}); }, 2500);   // 自动进离场开没开：开了就把群改成手动策略
}

// ---------- 发言前注入 ----------

// 锚点那条（连同它前面的）后台上次同步已经认得：逐条核指纹和左滑版本，一条对不上就当没同步（从严）。
function anchorSynced(rows, c) {
    const s = state.synced;
    if (!s || s.chatKey !== state.chatKey || s.epoch !== state.epoch || state.syncFlight || state.dirty) return false;
    if (state.confirmed && rows.every((row, i) => row === state.confirmed.rows[i])) return true;
    const { seq, pending } = buildSequence(rows, fallbackAvatar(c), activeGeneration());
    if (pending || seq.length !== rows.length || s.seq.length < seq.length) return false;
    return seq.every((x, i) => x.f === s.seq[i].f && x.w === s.seq[i].w);
}

function currentBoardDecision(c, avatar, through) {
    // T169 ①：认领不再从旧账里撤出「确知缺席」标记后，明确记着空区间的人同样按确知没在场处理（发给后台的近几句也按裁剪后的算）
    if ((!c.chat?.some(m => m.extra?.rp_board?.people) && !Object.values(c.chatMetadata?.contextIsolation?.anchors ?? {}).some(a => a?.rpeBoardClosed || Array.isArray(a?.segments) && !a.segments.length)) || !localTarget(c)) return null;
    const group = currentGroup(c), imported = group && importCurrentPresence({ through, materials: state.presenceMaterials });
    const hist = typeof historyAnchors === 'function' ? historyAnchors(c) : { anchors: c.chatMetadata?.contextIsolation?.anchors, floor: null };
    return group ? boardDecision(c, state, group, avatar, fallbackAvatar(c), { through, imported, presence: presenceOptions(c) ?? {}, ...(hist.floor == null ? { anchors: hist.anchors } : { confirm: hist }) }) : null;
}
// T165：主件 presenceAt 在本窗的参数（口径 B，D-415）：开场前开过口的人、单聊那一位。旁白不算人（场面表同样不列它）
// 系统在这个窗管不管在场（接入、扩展开着、窗口没关）：不管就不给参数，cutByPresence 照没接入的老样子不动（N-40）
function presenceOptions(c) {
    if (!state.chatKey || !settings().enabled || state.opened === false || state.status?.enabled === false) return null;
    const cam = typeof cameraOf === 'function' ? cameraOf(c)?.avatar : null;
    const group = currentGroup(c);
    return { opening: openingSpeakers(c.chat, m => (m.original_avatar && m.original_avatar !== cam ? m.original_avatar : null)),
        solo: group ? null : c.characters?.[c.characterId]?.avatar ?? null };
}
function oldIsolationActive(c) {
    return typeof globalThis.contextIsolationInterceptor === 'function'
        && !c.extensionSettings?.disabledExtensions?.includes('third-party/context-isolation');
}
// T150c：角色看得到的历史读哪一份 anchors：本窗有确认楼（active）且没开第三方隔离扩展，读 composeAnchors 合成的那份；否则就是原来的 contextIsolation.anchors。
// 先用一遍便宜的扫描挡掉没有确认记录的窗，不去算场面。
function historyAnchors(c = ctx()) {
    const orig = typeof windowAnchors === 'function' ? windowAnchors(c) : c.chatMetadata?.contextIsolation?.anchors;   // T158：分支窗读按切点折算的本窗区间
    const marked = !!c.chatMetadata?.rpeConfirmHint || (Array.isArray(c.chat) && c.chat.some(m => m?.extra && Object.hasOwn(m.extra, 'rpeConfirm')));
    if (!marked) return { anchors: orig, floor: null };
    return pickHistoryAnchors({ anchors: orig, view: marked ? confirmedView(c) : null, thirdParty: marked && oldIsolationActive(c) });
}

globalThis.rpEmergenceIntercept = async (_chat, _contextSize, _abort, type) => {
    clearPrompts();
    const c = ctx();
    const character = c.characters?.[c.characterId];
    const camera = character && isCamera(character);
    const characterHistory = c.groupId && character && !camera && type !== 'quiet' && type !== 'impersonate';
    const through = () => c.chat.length - (['swipe', 'continue'].includes(type) && !c.chat.at(-1)?.is_user
        && speakerOf(c.chat.at(-1) ?? {}, fallbackAvatar(c)) === character?.avatar ? 2 : 1);
    const decide = () => typeof currentBoardDecision === 'function' && settings().enabled && characterHistory
        ? currentBoardDecision(c, character.avatar, through()) : null;
    let decision = decide();
    const origins = new WeakMap(), history = new WeakMap();
    const { epoch, chatKey, loadedWindow } = state, { chat } = c, avatar = character?.avatar;
    const wantsSlot = settings().enabled && chatKey && INJECT_TYPES.has(type ?? 'normal');
    const generation = state.generation, slotStart = performance.now(), floor = chat.at(-1) ?? chat;
    const draft = floor.swipe_id ?? 0;
    const slotSkipText = '这一条没拿到后台的料，角色只看聊天记录写。';
    const skipSlot = note => {
        tick('那一格:跳过', performance.now() - slotStart, note);
        const notices = state.slotSkipNotices ??= new WeakMap();
        if (!notices.has(floor)) notices.set(floor, new Set());
        const shown = notices.get(floor), key = JSON.stringify([draft, avatar]);
        if (shown.has(key)) return;
        shown.add(key);
        globalThis.toastr?.warning(slotSkipText, 'RP：幕后', { timeOut: 6000 });
    };
    const rowKey = m => JSON.stringify([m.mes, m.send_date?.toString(), m.name, m.original_avatar, !!m.is_user, m.swipe_id ?? 0]);
    const originals = Map.groupBy(chat, rowKey);
    for (const row of _chat) {
        const key = rowKey(row), matches = originals.get(key), exact = matches?.filter(m => m === row || row.extra && m.extra === row.extra);
        history.set(row, { sources: exact?.length === 1 ? exact : matches, key });
    }
    const callReader = now => {
        if (!settings().enabled || !state.chatKey) return () => undefined;
        const saved = state.callAudience;
        const exact = saved?.chat === chat && saved.current(now);
        // 尚未收到本轮的投影时，旧外放不继续授权。未核实的私密标记先遮住之后的玩家正文。
        const privateAt = exact ? -1 : chat.findIndex((m, i) => {
            const marks = m.extra?.rp_call_audience;
            if (chat[i - 1]?.extra?.rpePresenceOpen?.some(e => e?.opKey?.startsWith('dial:private:'))) return true;
            return Array.isArray(marks) && marks.some(a => a?.mode === '私密');
        });
        if ((!exact || !saved.rows.size) && privateAt < 0) return () => undefined;
        const positions = new Map(chat.map((row, pos) => [row, pos]));
        return row => {
            const sources = history.get(row)?.sources;
            const pos = positions.get(row) ?? origins.get(row) ?? (sources?.length === 1 ? positions.get(sources[0]) : null);
            if (exact) return saved.rows.get(pos);
            if (row.is_user && (pos == null || pos >= privateAt)) return { room: null, calls: [{ mode: '私密' }] };
            return undefined;
        };
    };
    const windowChanged = () => epoch !== state.epoch || chatKey !== state.chatKey || loadedWindow !== state.loadedWindow || ctx().chat !== chat;
    const reader = () => ctx().characters?.[ctx().characterId];
    const readAnchors = () => { const h = typeof historyAnchors === 'function' ? historyAnchors(ctx()) : { anchors: ctx().chatMetadata?.contextIsolation?.anchors, floor: null }; return JSON.stringify(h.floor == null ? ctx().chatMetadata?.contextIsolation : [ctx().chatMetadata?.contextIsolation, h.anchors]); };
    let anchors = readAnchors();
    // 发给他的私信、给他看过的楼（T275、T276）：不管他当时在不在场，按在场、按轮数裁历史时都留着
    // 读者的给看记号只认发起楼还在的（liveShares）
    const shares = row => typeof liveShare === 'function' && row.extra?.rp_vis?.seen ? liveShare(row, new Set(chat.map(m => m.extra?.rpeSourceId))) : row;
    const seenOn = (row, viewer) => !!shares(row).extra?.rp_vis?.seen?.[viewer?.avatar]?.on;
    const granted = viewer => row => !row.is_system && !row.extra?.rp_dm_unseen
        && (seenOn(row, viewer) || !!(row.is_user && row.extra?.rp_dm) && visibleTo(row, viewer, ctx().name1, ctx().characters));
    const visibleNow = () => {
        const now = ctx(), who = reader(), viewer = isCamera(who ?? {}) ? '旁白' : who ?? {};
        const restrict = now.groupId && who && viewer === who && type !== 'quiet' && type !== 'impersonate';
        if (restrict && anchorsUnknown(now)) return new Set();
        const current = chat.filter(m => !m.is_system);
        if (restrict && (who.avatar !== avatar || anchors !== readAnchors()))
            cutByPresence(current, (typeof historyAnchors === 'function' ? historyAnchors(now).anchors : now.chatMetadata?.contextIsolation?.anchors)?.[who?.avatar], { full: chat,
                avatar: who?.avatar, presence: presenceOptions(now), granted: granted(who) });
        const contextOf = callReader(now);
        return new Set(current.filter(m => !m.hidden && visibleTo(shares(m), viewer, now.name1, now.characters, contextOf(m))));
    };
    const lost = ({ sources, key }, visible) => sources?.some(m => !visible.has(m) || rowKey(m) !== key);
    const recut = () => {
        if (windowChanged()) { _chat.length = 0; return; }
        const visible = visibleNow();
        for (let i = _chat.length - 1; i >= 0; i--) {
            const copy = history.get(_chat[i]);
            if (copy && lost(copy, visible)) _chat.splice(i, 1);
        }
    };
    // 删改、撤回复后的 undo 和重投影必须先落实；生成数组只按最新区间裁剪。
    if (wantsSlot && !(generation && confirmedPermission(c))) {
        await syncNow(false, false, generation);
        if (windowChanged() || reader()?.avatar !== avatar) {
            recut(); if (decision) _abort?.(true);
            return skipSlot(windowChanged() ? '窗口变了' : '开口人变了');
        }
    }
    // ST 在进入拦截器前已等待这条玩家消息的正式保存。场记在选择登记之后请求。
    if (wantsSlot && (type == null || type === 'normal') && typeof settleRequestChoice === 'function' && requestChoice.busy?.reply) {
        await settleRequestChoice(requestChoice.busy, generation);
        if (windowChanged() || reader()?.avatar !== avatar) {
            recut(); if (decision) _abort?.(true);
            return skipSlot(windowChanged() ? '窗口变了' : '开口人变了');
        }
    }
    anchors = readAnchors();
    decision = decide();
    const other = oldIsolationActive(c) && globalThis.contextIsolationInterceptor;
    const ceiling = decision ? _chat.slice() : _chat;
    if (characterHistory && !other) {
        const rec = (typeof historyAnchors === 'function' ? historyAnchors(c).anchors : c.chatMetadata?.contextIsolation?.anchors)?.[character.avatar];
        cutByPresence(ceiling, rec, { full: c.chat, storyTimeAt: (index, back) => storyTimeAt(c.chat ?? [], index, back),
            avatar: character.avatar, presence: presenceOptions(c), granted: granted(character) });
    }
    if (decision) {
        const protectedCut = (rows, ceiling) => {
            const contextOf = callReader(ctx());
            return cutByPresence(rows, decision, { full: c.chat, protectedView: {
                ceiling, through: through(), origins, thirdParty: !!other,
                visible: row => visibleTo(shares(row), character, c.name1, c.characters, contextOf(row)),
                granted: granted(character),
                privateTo: row => !visibleTo(row, {}, c.name1, c.characters, contextOf(row)),
            } });
        };
        if (other) {
            const late = other.rpeFinal ?? new WeakMap();
            if (!other.rpeFinal) {
                const wrapped = async (rows, ...args) => {
                    const finish = late.get(rows), ceiling = finish && rows.map(row => ({ ...row }));
                    late.delete(rows);
                    try { return await other(rows, ...args); } finally { finish?.(rows, ceiling); }
                };
                (globalThis.contextIsolationInterceptor = wrapped).rpeFinal = late;
            }
            late.set(_chat, (rows, ceiling) => {
                if (windowChanged() || reader()?.avatar !== avatar || decide()?.version !== decision.version) {
                    rows.length = 0; _abort?.(true); return; }
                protectedCut(rows, ceiling);
                recut();
            });
        }
        if (!other && state.chatKey && INJECT_TYPES.has(type ?? 'normal')) keepRecentRounds(ceiling, Number(settings().historyRounds) || 0, character && granted(character));
        protectedCut(_chat, ceiling);
        const conflict = decision.ownFragments.find(p => !c.chat[p.at]?.extra?.rp_vis && decision.ranges.some(r => r.channel && r.from <= p.at && p.at < r.to));
        if (conflict) globalThis.toastr?.warning(character.name + '（' + character.avatar + '）第 ' + conflict.at + ' 楼：本人当面原句与远程标记冲突，保留已核原句。');
        const memory = c.extensionPrompts?.['1_memory'];
        if (memory) {
            const filter = memory.filter;
            const hide = memory.filter = () => false;
            state.restoreHistoryMemory = () => { if (memory.filter === hide) memory.filter = filter; };
        }
    }
    // T273：挂断、未接通给在场角色的一句；后台断联时给接电话的人一句（正常时场记里有，不重复）
    if (settings().enabled && c.groupId && character && !camera && INJECT_TYPES.has(type ?? 'normal') && typeof callNotice === 'function') {
        const notice = [state.dialNotice?.avatar === character.avatar ? state.dialNotice.text : '', callNotice(c.chat, through(), character.avatar, c.name1, typeof inRoom === 'function' ? inRoom(c) : undefined),
        typeof dmNotice === 'function' && typeof inRoom === 'function' ? dmNotice(c.chat, through(), character.avatar, c.name1, inRoom(c)) : '',
        typeof dmProxyAsk === 'function' ? dmProxyAsk(c, character) : '',
        typeof showHint === 'function' && typeof inRoom === 'function' ? showHint(c, character, through()) : '',
        ...[(typeof coveredDue !== 'function' || coveredDue(c, character)) && c.chat.filter(m => m.extra?.rp_vis?.seen?.[character.avatar]?.on === false && !visibleTo(m, character, c.name1, c.characters)).length].filter(Boolean).map(n => `（给你看的消息里有${n > 1 ? ` ${n} ` : '一'}条被挡住了，你没看见。）`),
        state.followNotice?.avatar === character.avatar ? state.followNotice.text : ''].filter(Boolean).join('\n');
        if (notice) c.setExtensionPrompt?.(KEYS.call, notice, 1, 0, false, 0, () => !windowChanged());
    }
    if (!settings().enabled || !state.chatKey || decision && state.opened === false || !INJECT_TYPES.has(type ?? 'normal')) {
        recut(); if (wantsSlot) skipSlot('未确认'); return;
    }
    keepRecentRounds(_chat, Number(settings().historyRounds) || 0, character && !camera && granted(character));
    const speaker = camera ? 'narrator' : character?.avatar;
    const replacesTail = ['swipe', 'continue'].includes(type) && !floor.is_user && speakerOf(floor, fallbackAvatar(c)) === speaker;
    const prepared = replacesTail && generation?.type === type ? generation.permission : undefined;
    const p = confirmedPermission(c, prepared ?? undefined, generation), viewer = camera ? '旁白' : character;
    const stillHere = () => (p?.slotOnly ? confirmedPermission(ctx(), p, generation) : canAdopt(p)) && reader()?.avatar === avatar && !windowChanged();
    const skipPermission = () => skipSlot(windowChanged() ? '窗口变了' : reader()?.avatar !== avatar ? '开口人变了' : permissionSkipReason(ctx()));
    const original = (text, copy) => !windowChanged() && copy?.sources && !lost(copy, visibleNow()) ? text : '';
    if (p && !decision && settings().digestOld) await digestOld(_chat, p, history, stillHere, original).catch(() => {});
    recut();
    if (!character) return skipSlot('没有开口人');
    cameraOf(c);
    filterVisible(_chat, viewer, c.name1, c.characters,
        () => globalThis.toastr?.warning('有旧私信的身份未能唯一确认，已暂时隔离。请按卡文件核对发送者或收件人。'), callReader(c), c.chat);
    if (camera) {
        setCamera(character.avatar);
        isolateCameraPrompts(character);
        state.cameraGenerating = true;
    }
    if (state.openedWindow && state.openedWindow === loadedWindow) {
        const { puts } = planPlacement({ status: statusContent(c), covered: coveredByPreset(), places: settings().places ?? {} });
        for (const [key, text, position, depth] of puts) {
            c.setExtensionPrompt(KEYS[key], text, position, depth, false, 0, () => !windowChanged() && statusActive(ctx()) && !coveredByPreset().has('status'));
        }
    }
    // 组格前先让后台认得锚点那条（T080）：anchor 是你刚发的那句的指纹，后台不认得它就只能退回上一条，
    // "接住"这类交给谁的判定会记在上一轮的回复上，那句同步进来以后判定就失效。
    // 返工：锚点那条（连同它前面的）后台上次同步已经认得时不同步（左滑、续写、同一句下的第二个人）；
    // 左滑重生成/续写时，被替换的那条不算上文 ⇒ 和第一次生成拿到同一格。
    let rows = c.chat;
    const last = rows.at(-1);
    if ((type === 'swipe' || type === 'continue') && last && !last.is_user && speakerOf(last, fallbackAvatar(c)) === speaker) rows = rows.slice(0, -1);
    const source = row => rows[origins.get(row)];
    const visibleEnd = decision ? Math.max(-1, ..._chat.map(row => source(row)?.mes === row.mes ? origins.get(row) : -1)) : rows.length - 1;
    const at = rows.length - 1;
    let remoteWithoutHistory = false;
    if (!other && visibleEnd < 0 && decision?.isPresent(at)) {
        const confirmed = typeof confirmedView === 'function' ? confirmedView(c) : null;
        if (confirmed && at >= confirmed.floor) {
            const change = confirmed.view.byAvatar?.[avatar]?.changes.findLast(entry => entry.at + Number(entry.boundary === 'after') <= at);
            remoteWithoutHistory = change?.state === 'remote';
        } else {
            remoteWithoutHistory = decision.ranges.some(r => r.channel && r.from <= at && at < r.to);
        }
    }
    // 远程角色没有完整原文时，仍以 start 请求本人的场记。场记读口不取没有可见锚点的近期正文。
    const slotDecision = remoteWithoutHistory ? null : decision;
    if (remoteWithoutHistory) {
        // 移除裁剪生成的当面进场说明，仍保留角色获准阅读的原文节选。
        for (let i = _chat.length - 1; i >= 0; i--) if (!origins.has(_chat[i])) _chat.splice(i, 1);
    }
    const before = rows[visibleEnd];
    const anchor = before ? `${visibleEnd + 1}:${fingerprintMessage(before, speakerOf(before, fallbackAvatar(c)))}` : 'start';
    const tip = rows.at(-1);
    const callAnchor = decision && tip && tip !== before ? `${rows.length}:${fingerprintMessage(tip, speakerOf(tip, fallbackAvatar(c)))}` : undefined;
    if (!stillHere()) return skipPermission();
    if (!p?.slotOnly) {
        if (!anchorSynced(rows, c)) await syncNow(false, true).catch(() => {});
    }
    const tSlot = performance.now();
    const stale = () => (decision || decide()) && (epoch !== state.epoch || chatKey !== state.chatKey || ctx().chat !== c.chat
        || ctx().characters?.[ctx().characterId]?.avatar !== speaker || decide()?.version !== decision?.version);
    const stop = () => { if (!stale()) return false; _abort?.(true); return true; };
    if (stop()) { recut(); return skipSlot('场面已变'); }
    if (!stillHere()) { recut(); return skipPermission(); }
    // 最近几句正文（后台拿来找相关的旧事；你刚发的那句可能还没同步过去）和此刻在场的人。
    const recentBase = rows.slice(-3), user = rows.slice(-6).findLast(m => m.is_user && !(m.is_system || m.extra?.rp_dm || m.extra?.rp_dm_unseen)), eligible = other ? [] : _chat;
    const recent = (decision ? eligible.filter(m => recentBase.includes(source(m))) : recentBase.filter(m => !(m.is_system || m.extra?.rp_dm || m.extra?.rp_dm_unseen))).map(m => String(m.mes ?? ''));
    const recentUser = String((decision ? eligible.find(m => user && source(m) === user) : user)?.mes ?? '');
    const present = presentNames(c);
    // 保护裁剪已经核过整楼原文；节选和待第三方裁剪的历史照裁剪结果发送。
    if (decision && !other && settings().digestOld) {
        const materials = state.presenceMaterials;
        await digestOld(_chat, p, history, () => stillHere() && state.presenceMaterials === materials,
            () => '', row => source(row)?.mes === row.mes).catch(() => {});
        if (stop()) { recut(); return skipSlot('场面已变'); }
        if (!stillHere()) { recut(); return skipPermission(); }
    }
    // 开了叙事组装时后台要先调一次模型（它自己 40 秒超时就退回纯程序那一格），这里多等一会儿。
    let slot, usable;
    // 这一次能发多长（ST 给的：上下文减回复长度）、上一次实际发了多长（N-288）：后台照这个放宽或收窄"想起的"
    const room = { tokens: Number(_contextSize) || null, ...(state.lastPrompt ?? {}) };
    // 要不到就隔一秒半再要一次（试玩 10/11：左滑正撞上导入规划，后台那一下没答上，这一条什么料都没拿到，只能照聊天记录往下写）
    const ask = decision => api('slot', { chatKey, speaker, speakerName: camera ? '旁白' : character.name, anchor, ...(callAnchor && { callAnchor }), recent, recentUser, present, room, gapOnly: Boolean(decision && (other || visibleEnd < 0)), soft: softFlag(), frontModel: stPrompts?.getChatCompletionModel?.() ?? null }, 60000);
    try { slot = await ask(slotDecision); }
    catch (error) {
        if (stop()) return skipSlot('场面已变');
        if (error?.name === 'TimeoutError') return skipSlot('请求超时');
        if (error?.code === 'window-mismatch' || epoch !== state.epoch) return skipSlot('窗口变了');
        await new Promise(resolve => setTimeout(resolve, 1500));
        if (stop()) return skipSlot('场面已变');
        if (!stillHere()) return skipPermission();
        try { slot = await ask(slotDecision); } catch (retryError) {
            if (stop()) return skipSlot('场面已变');
            if (retryError?.name === 'TimeoutError') return skipSlot('请求超时');
            if (retryError?.code === 'window-mismatch') return skipSlot('窗口变了');
            return skipSlot('请求失败');
        }
    } finally { usable = stillHere(); if (!usable) recut(); }
    if (stop()) return skipSlot('场面已变');
    if (!usable) return skipPermission();
    if (!slot) return skipSlot('场记为空');
    if (!remoteWithoutHistory) {
        if (decision && visibleEnd < 0 && !slot.callGap) return skipSlot('无可见锚点');
        if (decision && (other || visibleEnd < 0)) slot = { rule: slot.rule, text: slot.callGap };
    }
    // 当前预设里有条目的几块交给宏（位置由预设定）；没有的按面板设的位置放：0＝跟在主提示词后面，1＝插进聊天里、倒数第几条之前。
    // 调度排的第二个人起（noRepeat）：这一格末尾带一句，前一条已经答了的不重复、只接自己的那一截
    if (auto.noRepeat && auto.noRepeat === character.avatar && !camera) {
        const line = '（这一句之前已经有人答过了：答过的意思不再答一遍，只接你自己的那一截、你自己的看法。）';
        if (slot.parts) slot.parts = { ...slot.parts, now: slot.parts.now ? `${slot.parts.now}\n${line}` : line };
        slot.text = slot.text ? `${slot.text}\n${line}` : line;
    }
    auto.noRepeat = null;
    const plan = planPlacement({ rule: slot.rule, text: slot.text, parts: slot.parts ?? null, covered: coveredByPreset(), places: settings().places ?? {}, depths: slot.depths ?? {} });
    Object.assign(live, plan.live);
    state.livePermission = stillHere;
    for (const [key, text, position, depth] of plan.puts) c.setExtensionPrompt(KEYS[key], text, position, depth, false, 0, stillHere);
    tick('那一格:到放好', performance.now() - tSlot, character.name);
    // 这一次后台放进去多少字，等 ST 拼好提示词时一起量（下面 CHAT_COMPLETION_PROMPT_READY）
    state.oursChars = [...plan.puts.map(p => p[1]), ...Object.values(plan.live)].reduce((n, t) => n + String(t ?? '').length, 0);
    state.measuring = true;
    // 这一轮递了"不在场的人来联系"：人在不在群里由你定，轻轻提醒一下。
    if (slot.contact && !camera) globalThis.toastr?.info(`${slot.contact} 这轮可能会来联系。要是写成上门，要不要把${slot.contact}拉进群？`, 'RP：幕后', { timeOut: 8000 });
    // 有卡的人进场（N-292）：镜头这一段写他出现，写完了问你让不让他进场
};

// 早些的回复换成大意（N-231）：前台照着上文的样子写，上文里攒的原文越多越像。最近几条角色回复照原文，
// 更早的换成后台记账记下的那几件事（事还在，句子和节奏不在了）。只改这一次发出去的那份，不动聊天记录；后台没回就原样发。
async function digestOld(rows, p, history, stillHere, original, eligible = () => true) {
    const c = ctx(), idx = olderReplies(rows, Number(settings().digestKeep) || 8).filter(i => eligible(rows[i]));
    if (!idx.length || !state.chatKey) return;
    const byFp = Map.groupBy(JSON.parse(p.packet).seq, row => row.f);
    const fps = idx.map(i => fingerprintMessage(rows[i], speakerOf(rows[i], fallbackAvatar(c))));
    const safe = new Set(fps.filter(f => byFp.get(f)?.length === 1 && [null, '上门'].includes(byFp.get(f)[0].v?.way ?? byFp.get(f)[0].v)
        && !byFp.get(f)[0].h));
    if (!safe.size || !stillHere()) return;
    const r = await api('digest', { chatKey: p.chatKey, fps: [...safe] }, 5000);
    const summaries = new Map(idx.map((i, k) => [i, safe.has(fps[k]) && r?.items?.[fps[k]]]).filter(([, text]) => text));
    if (summaries.size && stillHere()) rows.forEach((row, i) => {
        const copy = history.get(row);
        if (!copy?.sources) return;
        let text = row.mes, summary = summaries.get(i);
        const guarded = {
            ...row,
            get mes() { return stillHere() ? summary ?? text : original(text, copy); },
            set mes(value) { text = value; summary = undefined; },
        };
        history.set(rows[i] = guarded, copy);
    });
}
async function previewMaterial(c, window, who, userLimit = c.chat.length) {
    const p = confirmedPermission(c), selected = who?.value;
    const member = selected === CAMERA_PICK && currentGroup(c)?.members.includes(cameraOf(c)?.avatar)
        ? { avatar: 'narrator', name: '旁白' } : members(c).find(m => m.avatar === selected && m.name && !m.disabled);
    if (!member || !p || p.window !== window) return;
    const reader = () => ctx().characters?.[ctx().characterId]?.avatar, avatar = reader(), selection = state.previewSelection;
    const r = await api('slot-preview', { chatKey: p.chatKey, speaker: member.avatar, speakerName: member.name, recent: c.chat.slice(-3).map(m => m.mes),
        recentUser: String(c.chat.slice(-userLimit).findLast(m => m.is_user && !(m.is_system || m.extra?.rp_dm || m.extra?.rp_dm_unseen))?.mes ?? ''), present: presentNames(c), soft: softFlag() });
    return () => {
        if (who?.value !== selected || reader() !== avatar || selection !== state.previewSelection || !canAdopt(p)) return (who = null);
        return r.text || '（空：没有他知道的、和眼下有关的事）';
    };
}

// ---------- 面板 ----------

let render = () => {};
export function releaseLabel(info) {
    if (!info) return '';
    const edition = info.release ? (info.edition ?? (info.follow === 'origin/release' ? '正式版' : info.follow === 'origin/main' ? '开发版（跟 main）' : '更新分支未取得')) : '开发副本';
    const version = edition === '正式版' && Number.isSafeInteger(info.version) && info.version > 0 ? ` v${typeof info.label === 'string' && /^\d+(\.\d+)?$/.test(info.label) ? info.label : info.version}` : '';
    return `${edition}${version} · ${info.running ?? info.head ?? '版本未取得'}${info.release ? info.ok === false || info.fetchFailed ? ' · 新版检查失败' : info.behind > 0 ? ' · 有新版本' : ' · 发布分支无新版' : ''}`;
}
export function installationHint({backendDown,backendStatus,backendRestart,localRelease,backendRelease}={}) {
    const retry = '<button class="menu_button" type="button" data-action="health-retry" title="重新检查后台，建议修好连接后点。">再查一次</button>';
    if(backendStatus==='missing')return '<p>后台插件还没装上（只装了面板）。要在运行酒馆的那台机器上跑一次安装器：Windows 双击 安装.bat；手机 Termux、Mac、Linux、云服务器运行 install.sh；然后重启酒馆。用 Docker 或者云服务器部署的，看说明里“云服务器／Docker”一节。 <a href="https://github.com/lmy-1219/st-rp-backstage#安装" target="_blank" rel="noopener noreferrer">查看安装说明</a></p><small>酒馆的“安装扩展”只能装面板这一半；报“Directory already exists”是面板已经装过了，不用再装。</small>'+retry;
    if(backendRestart)return '<p>后台没回应，重启一次酒馆试试。还不行，把 data/rp-emergence/后台日志.txt 最后几十行发到群里或 Issues。</p>'+retry;
    if(backendStatus==='starting')return '<p role="status">后台正在启动……</p>';
    if(backendStatus==='down'||backendDown)return '<p>插件装好了，但后台没起来。重启一次酒馆试试；还不行，把 data/rp-emergence/后台日志.txt 最后几十行发到群里或 Issues。</p>'+retry;
    if(localRelease?.layout===2&&Number.isSafeInteger(localRelease.version)&&Number.isSafeInteger(backendRelease?.version)&&localRelease.version!==backendRelease.version)return '<p>扩展和后台版本还没对上：点下面“检查更新”同步一下，完成后刷新网页（或重启一次酒馆）。</p><button class="menu_button" type="button" data-action="update" title="同步扩展与后台版本，完成后刷新网页。">检查更新</button>';
    return '';
}
async function loadExtensionRelease() {
    try {
        const response=await fetch(new URL('./release.json',import.meta.url));
        if(response.ok){const value=await response.json();if(value.layout===2&&Number.isSafeInteger(value.version))state.localRelease=value;}
    } catch { /* 开发安装没有发布清单，沿用开发流程。 */ }
    render();
}
export function playNoticeHtml(reason) {
    return reason === '要先开每条总结' ? '<p role="status"><b>规划停了：这一局没开每条总结</b></p><button class="menu_button" type="button" data-action="play-extract-enable" title="打开本局总结，建议先核对调用估算。">打开每条总结</button>' : reason ? '<p role="status">这一局是只记忆，规划和推演已停。</p>' : '';
}
export function contentControlsHtml(content) {
    return !content ? '' : `<label>玩法：<select data-content="play"><option value=""${content.ownPlay ? '' : ' selected'}>跟全局（当前 ${content.globalPlay === 'memory' ? '只记忆' : '完整'}）</option>${['完整','只记忆'].map(v=>`<option${content.ownPlay === v ? ' selected' : ''}>${v}</option>`).join('')}</select></label><small>${escapeHtml(content.playReason ?? '')}</small><b>口味</b>
            ${content.tiers.length > 1 ? `<label>档位：<select data-content="tier"><option value=""${content.ownTier ? '' : ' selected'}>跟全局默认（当前 ${escapeHtml(content.tier)}）</option>${content.tiers.map(t => `<option${content.ownTier === t ? ' selected' : ''}>${escapeHtml(t)}</option>`).join('')}</select></label>` : ''}
            <div class="rpe-pace" role="group" aria-label="节奏">${['快', '中', '慢'].map(p => `<button type="button" class="menu_button" title="调整事件疏密，建议先用中档。" data-pace="${p}" aria-pressed="${content.pace === p}">${p}</button>`).join('')}</div>
            ${content.tier === 'SFW' ? '<p>SFW 档不用亲密线</p>' : ''}
            ${content.tier !== 'SFW' && !content.intimate.some(r => r.adult && !r.error) ? '<small>没有生效的亲密线：后台不会安排亲密情节（剧情向和纯NSFW 都一样）。在开局单里加。</small>' : ''}
            ${content.pureNoPack && !content.pureIntimateInactive ? '<small>纯NSFW 的口味文字在单独的口味包里：在“高级 → 口味 → 看／改口味包”里导入，再选它。没导入时和剧情向一样。</small>' : ''}
            ${content.intimate.map(r => `<label class="checkbox_label"><input type="checkbox" data-content-adult="${r.index}"${r.adult ? ' checked' : ''}${content.tier === 'SFW' ? ' disabled' : ''}> 这一条里的人都已成年：${escapeHtml(r.people.join('、'))}<small>确认本线均成年，建议逐人核对。</small></label>${r.error && content.tier !== 'SFW' ? `<small>${escapeHtml(r.error)}</small>` : ''}${r.progress ? `<p>现在：${escapeHtml(r.progress.current)}${r.progress.day != null ? `（第${r.progress.day + 1}天更新）` : '（开局原文）'} <label>改回：<select data-intimate-progress="${r.index}">${r.progress.choices.map(v => `<option value="${escapeHtml(v)}"${v === r.progress.current ? ' selected' : ''}>${escapeHtml(v)}</option>`).join('')}</select></label></p>` : ''}`).join('')}`;
}


async function refreshContent() {
    const chatKey = state.chatKey;
    if (!chatKey) { state.content = null; return; }
    const value = await api('content', { chatKey });
    if (state.chatKey === chatKey) { state.content = { ...value, chatKey }; render(); }
}
async function writePromptPack(body, keep, chatKey = state.chatKey) {
    let value = await api('content', { chatKey, ...body }, undefined, { keep });
    if (value.conflict) {
        const c = ctx(); let mode = 'copy';
        const ok = await c.callGenericPopup(`<h3>已有同名口味包</h3><p>${escapeHtml(value.name)}</p><select class="text_pole" data-role="prompt-conflict"><option value="copy">另存一份</option><option value="overwrite">覆盖同名包</option></select>`, c.POPUP_TYPE.CONFIRM, '', {
            onClosing: popup => { mode = popup.dlg.querySelector('[data-role="prompt-conflict"]').value; return true; },
        });
        if (!ok || state.chatKey !== chatKey) return null;
        value = await api('content', { chatKey, ...body, mode }, undefined, { keep });
    }
    if (value.warnings?.length) globalThis.toastr?.warning(value.warnings.join('\n'));
    if (state.chatKey !== chatKey) return null;
    state.content = { ...value, chatKey }; render(); return value;
}
async function openPromptPack() {
    await refreshContent();
    const c = ctx(), chatKey = state.chatKey, box = document.createElement('div');
    box.style.textAlign = 'left';
    const draw = () => {
        const value = state.content;
        box.innerHTML = `<h3>口味包</h3><p>${escapeHtml(value.packs.find(p => p.id === value.pack)?.manifest.名字 ?? '系统默认')} · ${escapeHtml(value.tier)}</p>
            <p><small>默认文字随系统保留；要改先另存一份。固定格式和边界不能改。纯NSFW 的默认文字暂同剧情向，可另存自己的口味。</small></p>
            <button class="menu_button" type="button" data-prompt-action="export" title="导出口味包，建议修改前先备份。">导出包</button><button class="menu_button" type="button" data-prompt-action="import" title="导入口味包，建议核对来源再用。">导入包</button>
            <input type="file" accept=".json,application/json" data-role="prompt-file" hidden>
            ${value.slots.map(s => `<div style="padding:.4em;border-bottom:1px solid var(--SmartThemeQuoteColor,#888)"><button class="menu_button" type="button" data-prompt-slot="${escapeHtml(s.id)}" title="查看或编辑口味片段，建议先备份。">${s.editable && s.active ? '看／改' : '查看'}</button> <code>${escapeHtml(s.id)}</code> · ${escapeHtml(s.stage)} <small>${s.editable ? '可改' : '固定，不可改'}${s.active ? '' : '；当前档位不用'}</small></div>`).join('')}`;
    };
    draw();
    box.addEventListener('click', async event => {
        try {
            const id = event.target?.dataset?.promptSlot, action = event.target?.dataset?.promptAction;
            if (action === 'import') { box.querySelector('[data-role="prompt-file"]').click(); return; }
            if (action === 'export') {
                const { bundle } = await api('content', { chatKey, action: 'export', id: state.content.pack });
                const a = document.createElement('a'), url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }));
                a.href = url; a.download = `口味包-${bundle.清单.名字}.json`; a.click(); URL.revokeObjectURL(url); return;
            }
            if (!id) return;
            let slot = state.content.slots.find(s => s.id === id);
            if (!slot.editable || !slot.active) {
                await c.callGenericPopup(`<h3>${escapeHtml(slot.stage)}</h3><p>${slot.active ? '固定段位，口味包不能覆盖。' : '当前档位不用这段。'}</p><textarea readonly rows="12" style="width:100%">${escapeHtml(slot.text)}</textarea>`, c.POPUP_TYPE.TEXT); return;
            }
            if (state.content.pack === 'default') {
                const name = await c.callGenericPopup('先另存成自己的口味包。包名：', c.POPUP_TYPE.INPUT, '我的口味');
                if (!name) return;
                if (!await writePromptPack({ action: 'copy', id: 'default', name }, name, chatKey)) return;
                slot = state.content.slots.find(s => s.id === id); draw();
            }
            const pack = state.content.packs.find(p => p.id === state.content.pack);
            let text = slot.text, restore = false;
            const ok = await c.callGenericPopup(`<h3>${escapeHtml(slot.stage)}</h3><p><code>${escapeHtml(id)}</code></p>${slot.contracts.length ? `<p><small>这段里有固定格式，保存时会核对：${slot.contracts.map(escapeHtml).join('；')}</small></p>` : ''}
                <textarea class="text_pole" data-role="prompt-text" rows="16" style="width:100%">${escapeHtml(text)}</textarea><button type="button" class="menu_button" data-role="prompt-reset" title="还原默认口味，建议放弃自改时用。">恢复默认</button>`, c.POPUP_TYPE.CONFIRM, '', {
                okButton: '保存', cancelButton: '取消', wide: true,
                onOpen: popup => {
                    const input = popup.dlg.querySelector('[data-role="prompt-text"]');
                    input.addEventListener('input', () => { restore = false; });
                    popup.dlg.querySelector('[data-role="prompt-reset"]').addEventListener('click', () => { input.value = slot.defaultText; restore = true; });
                },
                onClosing: popup => { text = popup.dlg.querySelector('[data-role="prompt-text"]').value; return true; },
            });
            if (!ok) return;
            const paragraphs = { ...pack.paragraphs };
            if (restore) delete paragraphs[id]; else paragraphs[id] = text;
            if (await writePromptPack({ action: 'save', id: pack.id, bundle: { 清单: pack.manifest, 段落: paragraphs } }, restore || text === slot.text ? '' : text, chatKey)) draw();
        } catch (error) { globalThis.toastr?.error(error.message); }
    });
    box.addEventListener('change', async event => {
        if (!event.target.matches('[data-role="prompt-file"]')) return;
        const file = event.target.files?.[0]; if (!file) return;
        try { const bundle = JSON.parse(await file.text()); await writePromptPack({ action: 'import', bundle, select: true }); draw(); }
        catch (error) { globalThis.toastr?.error(error.message); }
    });
    await c.callGenericPopup(box, c.POPUP_TYPE.TEXT, '', { wide: true });
}

export function panelTab(value) {
    return ['now', 'story', 'ledger', 'settings', 'advanced'].includes(value) ? value : 'now';
}
export function readPanelTab(read) {
    try { return panelTab(read()); } catch { return 'now'; }
}
export function savePanelTab(value, write) {
    const tab = panelTab(value);
    try { write(tab); return tab; } catch { return 'now'; }
}
export function pendingTasks({ status = null, release = null, planStatus = null } = {}) {
    const rows = [], ex = status?.extract;
    if (status?.leaveUnjudged > 0) rows.push({ kind: 'leave', text: `有 ${status.leaveUnjudged} 人离场待判`, action: 'board-edit', label: '看场面 ›', note: '下一次同步时后台会再看一眼' });
    if (ex?.failing > 0 || ex?.skipped?.length) rows.push({ kind: 'extract', text: ex.failing > 0 ? '每条总结没成功' : `有 ${ex.skipped.length} 条总结被跳过`, action: ex.failing > 0 ? 'extract-retry' : 'extract-retry-skipped', label: '重记 ›' });
    const planning = status?.planning ?? planStatus?.planning;
    if (planStatus?.last?.status !== 'ready' && (planning?.failure || planStatus?.last?.status === 'failed')) rows.push({ kind: 'plan', text: planning?.message || '规划没成功', action: 'plan-reroll', label: '重新规划 ›' });
    if (status?.handoffs > 0) rows.push({ kind: 'handoff', text: `有 ${status.handoffs} 份外援待处理`, action: 'handoffs-open', label: '处理外援 ›' });
    if (release?.release && (release.behind > 0 || release.stale)) rows.push({ kind: 'update', text: '有新版本待更新', action: 'update', label: '更新 ›' });
    return rows;
}
export function pendingTasksHtml(rows) {
    return rows.map(r => `<div class="rpe-task"><span>${escapeHtml(r.text)}${r.note ? `<small>${escapeHtml(r.note)}</small>` : ''}</span><button type="button" class="menu_button" data-action="${escapeHtml(r.action)}"${r.action === 'plan-reroll' ? ' data-source="pending-reroll"' : ''} title="打开这项待办，建议看清原因再处理。">${escapeHtml(r.label)}</button></div>`).join('');
}
export function sceneCardHtml(board, roster = [], date = null, stale = false, timeHint = date?.statusHint) {
    if (!board) return '<p>场面尚未读取，请查看接入与读取状态。</p>';
    const labels = (date?.full || date?.label || '').split(' · ').filter(Boolean);
    // 有日历的标签依次是日期、日序、时段和天气，场面卡只显示日期、时段和天气。
    if (/年(?:$|[\d\s正腊一二三四五六七八九十])/.test(labels[0] ?? '') && /第\s*\d+\s*(?:天|个月|年|个小时)$/.test(labels[1] ?? '')) labels.splice(1, 1);
    if (!labels.length && board.time?.day != null) labels.push(`第 ${board.time.day + 1} 天`);
    if (board.time?.part && !labels.includes(board.time.part)) labels.push(board.time.part);
    const time = labels.join(' · ');
    const people = (board.people ?? []).filter(p => ['present', 'remote'].includes(p.status)).map(p => {
        const live = activeRoster(roster);
        const entry = p.avatar ? live.find(e => e.avatar === p.avatar) : live.filter(e=>e.name===p.name).length===1 ? live.find(e=>e.name===p.name) : null;
        const tag = entry?.群体 ? '（一群人）' : String(entry?.avatar ?? '').startsWith('face:') ? '（没卡）' : '';
        const call = p.status === 'remote' && p.way === '电话' ? p.call : null;
        const controls = call && !stale ? `<span role="group" aria-label="通话听法">${CALL_AUDIENCES.map(mode => {
            const selected = mode === call.mode;
            const action = 'call-audience-' + (selected ? 'current-' : '') + mode;
            return `<button type="button" class="menu_button" data-action="call-audience-${mode}" data-avatar="${escapeHtml(p.avatar)}" data-mode="${mode}" aria-pressed="${selected}" title="${panelHelp(action)}"${selected ? ' disabled' : ''}>${mode}</button>`;
        }).join('')}</span>` : '';
        const callNote = call?.source === 'text' ? (call.mode === '私密' ? '（正文里出去接了）' : '（正文里开了免提）') : '';
        const channel = call ? ` · 电话 · ${escapeHtml(call.mode)}${callNote}` : p.status === 'remote' ? ' · 远程' : '';
        return `<span class="rpe-person rpe-${p.status}">${escapeHtml(p.name)}${tag}${channel}${controls || ''}</span>`;
    }).join('');
    // T166 前端破例（主窗批准）：后台场面表带 pending（正在进场／在门口／正在离开，区间还没写进去）时只显示一句说明；只读、只显示，不参与任何在场判断
    const PENDING_NOTE = { enter: '正在进场', door: '在门口等着', leave: '正在离开' };
    const notes = (board.people ?? []).filter(p => PENDING_NOTE[p.pending?.kind]).map(p => `${escapeHtml(p.name)}${PENDING_NOTE[p.pending.kind]}`).join('；');
    const hint = timeHint ? `<small class="rpe-pending">${escapeHtml(timeHint)}</small>` : '';
    return `${stale ? '<small>可能不是最新：场面读取失败，保留上次快照。</small>' : ''}<div class="rpe-scene-head"><b>镜头：${escapeHtml(board.place ?? '？')}</b><small>${escapeHtml(time)}</small></div>${hint}<div class="rpe-people">${people || '<small>没有在场的人</small>'}</div>${notes ? `<small class="rpe-pending">${notes}（还没落定）</small>` : ''}`;
}
async function chooseCallAudience(avatar, mode) {
    if (!CALL_AUDIENCES.includes(mode)) return;
    const c = ctx(), origin = editOrigin();
    const findCall = saved => saved.rows.get(c.chat.length - 1)?.calls.find(call => call.avatar === avatar);
    const saved = state.callAudience;
    const current = saved?.current(c);
    let call = current ? findCall(saved) : null;
    if (call?.mode === mode) return;
    if (!localEdit(origin) || activeGeneration({ readOnly: true })) throw Error('等当前回复结束再切换听法。');
    if (!current) {
        await syncNow(false, true);
        if (!localEdit(origin) || activeGeneration({ readOnly: true })) return;
        const refreshed = state.callAudience;
        call = refreshed?.current(c) ? findCall(refreshed) : null;
        if (call?.mode === mode) return;
    }
    const m = c.chat.at(-1);
    if (!call || !m || m.is_system || m.hidden) throw Error('没找到还接通的电话，请刷新场面再试。');
    const previous = m.extra;
    const marks = Array.isArray(previous?.rp_call_audience) ? previous.rp_call_audience : [];
    const fp = fingerprintMessage(m, speakerOf(m, fallbackAvatar(c)));
    const extra = m.extra = { ...previous, rp_call_audience: [...marks.filter(mark => mark?.avatar !== avatar), { avatar, mode, fp }] };
    try { await c.saveChat(); }
    catch (error) { if (m.extra === extra) m.extra = previous; throw error; }
    if (!localEdit(origin)) return;
    await syncNow(false, false);
    if (typeof applyStepOut === 'function') await applyStepOut(c);
}
export function boardLabelText(board, marked = false) {
    const present = (board.people ?? []).filter(p => p.status === 'present').map(p => p.name);
    const remote = (board.people ?? []).filter(p => p.status === 'remote').map(p => `${p.name}${p.way ? `（${p.way}来）` : ''}`);
    return `镜头：${board.place ?? '？'} · 在场：${present.join('、') || '无'}${remote.length ? ` · 远程：${remote.join('、')}` : ''}${marked ? ' ✎' : ''}`;
}
export function boardPeopleAfterEdit(previous = {}, selected = {}, clear = false) {
    const people = clear ? {} : { ...previous };
    for (const [name, value] of Object.entries(selected)) {
        if (['远程＋电话', '远程＋消息'].includes(value)) {
            const way = value.slice('远程＋'.length);
            if (people[name]?.status !== '远程' || people[name].way !== way) people[name] = { status: '远程', way };
        } else if (['在场', '远程', '不在'].includes(value) && (people[name]?.status ?? people[name]) !== value) people[name] = value;
        else if (value === '' && (clear || (typeof previous[name] === 'object' ? previous[name]?.status : previous[name]) !== '外头')) delete people[name];
    }
    return people;
}
export function rosterGroups(cast) {
    const live = activeRoster(cast);
    return { cards: live.filter(e => !String(e.avatar).startsWith('face:')),
        faces: live.filter(e => String(e.avatar).startsWith('face:')), other: cast.filter(e => !inUse(e)) };
}
export function handoffLabel(h) {
    return h.kind === 'extract' ? '每条总结（从一小段对话里记下事实）' : h.title;
}
export function panelHelp(key) {
    const callHelp = {
        'call-audience-外放': '开外放，让同场的人听见整段通话。',
        'call-audience-只听这头': '让同场的人只听见你这边。',
        'call-audience-私密': '让同场的人听不见这段通话。',
        'call-audience-current-外放': '当前就是外放',
        'call-audience-current-只听这头': '当前就是只听这头',
        'call-audience-current-私密': '当前就是私密',
    };
    if (Object.hasOwn(callHelp, key)) return callHelp[key];
    return ({playMode:'选择全局默认玩法，每局可以单独改。',dmReplyOdds:'没马上回时回复下方有按钮可叫他回。',"fresh-settings":"分两档去重复，建议先用免费第一档。","drift-clear":"清除变化预览，建议核对后再用。","extract-retry":"重试失败总结，建议先检查错误。","extract-retry-skipped":"补回跳过消息，建议核对后用。","handoff-cancel":"收起未交回答，建议暂不交时用。","handoff-copy":"复制完整题目，建议交给其他AI。","handoff-paste":"粘贴AI回答，建议核对后交回。","handoff-retry":"重调原模型，建议先检查连接。","handoff-submit":"提交并核对回答，建议保留完整内容。","pending-tab":"打开待办详情，建议按需查看。",'board-edit':'改正谁在哪，识别有误时用。','camera-now':'让旁白接一段，建议需要时用。','plan-reroll':'重排未用候选，建议失败或跑偏时用。','plan-reveal':'查看已排事件，介意剧透别打开。',setup:'填写本局设定，建议开局先核对。',cast:'管理本局人物，建议开局核对。',relations:'管理初始关系，建议开局核对。',presets:'保存或套用局设定，建议新局用。','opening-pack':'整套导入并建新群，建议先预览。',lore:'修改世界书知情，建议判错时用。',records:'看每条总结的来源，建议疑错时查。','event-corrections':'按委托看原引、核对并纠正记录。',ledger:'查看钱与家当，建议涉及交易时查。',pending:'查看约定的进展，建议按需查。',episodes:'按场回看经过，建议回顾时用。',talk:'问事或提改动，点记才写入。',stages:'选择钥匙和型号，建议先配好。',advanced:'打开更多选项，建议需要时再改。','advanced-back':'回到常用设置，建议平时用。','prompt-pack':'调整口味文字，建议先导出备份。','prompt-preview':'查看规划题目，建议先核对。',camera:'配置旁白载体，建议群聊需要时用。','plan-request':'请求下一份规划，建议确有需要再用。',places:'调整场记位置，建议先用默认。',tuning:'调整开关和参数，建议先用默认。',extract:'控制每条总结，建议保持开启。',backfill:'补总结接入前消息，建议先看估算。',sync:'同步当前采用稿，建议状态落后时用。',update:'检查代码版本，建议提示更新时用。',preview:'查看角色拿到的场记，建议排错时用。',timings:'查看本轮耗时，建议卡顿时用。','plan-attempts':'查看规划尝试，建议失败时查。',rejected:'查看被拦的内容，建议排错时查。',confirm:'确认大量删稿，建议核对后再点。',absencePaused:'暂停离开计时，建议离线不推进时开。',windowConnected:'让本窗口使用系统，建议按局开。',dailyBudget:'设置后台预算，建议先设上限。',pack:'选择本局素材，建议没有就留空。',awayMode:'选择离开怎么算，建议按玩法选。',speakFirst:'回来让角色先说，建议按需开。',cameraJoin:'让旁白接没卡人物，建议群聊开。',historyRounds:'限制送出的历史，建议先用默认。',digestOld:'把旧回复换成大意，建议按需开。',digestKeep:'保留近期原文，建议先用默认。',loreFilter:'按人物筛世界书，建议需要隔离时开。',newChats:'设置新窗口接入方式，建议先问。',testSlot:'检查注入接线，建议平时关闭。',enabled:'控制系统供料，建议按需启用。'})[key] ?? '';
}
export function contactTroubleText(trouble) {
    const names = [['line', '线路没响应'], ['setup', '没配好'], ['format', '回答格式不对'], ['quote', '引文对不上'], ['unique', '一句话里有两个人'], ['unsure', '模型自己拿不准']];
    const shown = names.filter(([k]) => trouble?.byKind?.[k] > 0), total = shown.reduce((s, [k]) => s + trouble.byKind[k], 0);
    if (!total) return '';
    const setup = trouble.byKind.setup > 0, others = shown.some(([k]) => k !== 'setup');
    const advice = [...(others ? ['多了就换线路或换型号'] : []), ...(setup ? ['预算或路线没设好，去设置里看看'] : [])].join('；');
    return `最近有 ${total} 次联系没判定成功（${shown.map(([k, label]) => `${label} ${trouble.byKind[k]} 次`).join('、')}），${advice}`;
}
export function stageHelp(id) {
    return ({extract:'逐条总结事实与知情，推荐可靠模型。',keys:'为旧事配检索词，推荐快速模型。',assemble:'把旧事串成回忆，建议按需开启。',judge:'判断转向、节点，以及玩家是否在联系某人，推荐快速可靠模型。',plan:'安排下个节点，推荐较强创作模型。',away:'推离开后的动向，推荐较强模型。',advisor:'查资料作参谋，推荐阅读可靠模型。',setup:'拆分开局大纲，推荐长文可靠模型。',talk:'问事或提改动，推荐可靠模型。',setupKeys:'给前史配词，推荐快速模型。',fresh:'换掉重复写法，推荐快速模型。',profile:'读角色资料，推荐阅读可靠模型。',scene:'看场面起头，推荐快速模型。',prep:'整理规划备料，推荐阅读可靠模型。',lore:'判断世界书知情，推荐可靠模型。',situation:'推各方动向，有资料再启用。',embed:'按含义找旧事，需要嵌入模型。'})[id] ?? '';
}
export function onboardingHtml({ hasChat = false, joined = false } = {}) {
    if (joined) return '';
    const steps = ['先到“设置 → 钥匙和模型”填好钥匙。','在酒馆新建群聊并加入角色，单聊也可以。','打开聊天，若弹出接入确认就点“接入”；没弹时到“设置”勾选“本窗口接入”。','三选一：有局预设就套上；没有就填开局单或贴大纲、核对后确认生效；有整套开局包就点“导入开局包”，它会自动建群、接入和套设定，可跳过前面的第2～4步。','发第一句话开玩。第一份规划等开局单确认生效、或你发了第一句才开始，需几分钟、约一两美元；规划好之前角色照常说话。'];
    const start = hasChat ? 3 : 1;
    return `<section class="rpe-card" data-guide-start="${start}"><h4>开一局的顺序</h4><ol start="${start}">${steps.slice(start-1).map(s=>`<li>${s}</li>`).join('')}</ol></section>`;
}
export function panelPageHtml(page) {
    const button = (action, text) => `<button class="menu_button" data-action="${action}" type="button" title="${panelHelp(action)}">${text}</button>`;
    const card = (title, html) => `<section class="rpe-card"><h4>${title}</h4>${html}</section>`;
    if (page === 'now') return `<div data-role="start-guide"></div><div data-joined>${card('此刻的场面', '<div data-role="board-row"></div><div data-role="presence-confirm"></div><div data-role="schedule-status"></div><div class="rpe-grid">' + button('board-edit', '纠正场面') + button('camera-now', '旁白来一段') + '</div>')}
        <details class="rpe-card" data-role="glance"><summary>眼下</summary><div data-role="glance-body"></div></details>
        <section class="rpe-card" data-role="tasks-card" hidden><h4>待处理</h4><div data-role="tasks"></div></section>
        ${card('幕后', '<p data-role="plan"></p><ul data-role="plan-supply" hidden></ul><small data-role="secret-hint"></small><div data-role="plan-row" class="rpe-grid">' + button('plan-reroll', '重新规划') + '<button class="menu_button" type="button" data-action="plan-repair" hidden title="只修已保存规划的格式，建议先看失败原因。">修格式</button><button class="menu_button" type="button" data-action="plan-abandon" hidden title="放弃挂着的规划，继续用已生效那份。">放弃这次重抽</button>' + button('plan-reveal', '看幕后（剧透）') + '</div>')}
        <details class="rpe-card" data-role="pulse-card" hidden><summary>走势</summary><div data-role="pulse"></div></details>
        <details class="rpe-card" data-role="handoff-details"><summary>外援</summary><small>把未完成任务交给其他AI，建议按题目交回。</small><div data-role="handoffs" hidden></div><div data-role="extract-alert"></div></details></div>`;
    if (page === 'story') return `<div data-joined><div data-role="relations-draft"></div>${card('这一局', '<p><small>有局预设：套上就行。没有：用“填写表单”编辑，或“填写大纲”让后台拆，核对确认后可保存、导出为局预设。开局包是作者用 skill 生成的整套卡、书和设定，点“导入开局包”会新建群。</small></p><div data-role="content-controls"></div><label class="checkbox_label"><input type="checkbox" data-opt="absencePaused"> 暂停离开计时</label>')}
        <div class="rpe-grid">${button('setup', '开局单')}${button('cast', '名册')}${button('relations', '关系表')}${button('presets', '局预设')}${button('opening-pack', '导入开局包')}</div>
        <details class="rpe-card" data-role="declarations"><summary>人物关系声明 · 当前生效</summary><div data-role="declaration-body"></div></details></div>`;
    if (page === 'ledger') return `<div data-joined class="rpe-stack">${button('records', '总结详情')}${button('event-corrections', '按组查阅与纠正记录')}${button('ledger', '账本')}${button('pending', '约定历史')}${button('episodes', '剧情总览')}${button('talk', '任意调整 <small>几美分一句</small>')}</div>`;
    if (page === 'settings') return `${card('设置', '<label>玩法（全局默认）：<select data-opt="playMode"><option value="full">完整</option><option value="memory">只记忆</option></select></label><small>只记忆：只留记性（总结、召回、不串知），不排剧情、不推演，省钱；角色主动性会弱一些。</small><label class="checkbox_label"><input type="checkbox" data-opt="windowConnected"> 本窗口接入</label><div data-role="contact-buttons"><small>输入框旁的按钮（只对这个聊天）：改名留空用默认名；隐藏后来电、挂断、来信照常。</small>' + ['phone', 'message'].map(k => `<label class="checkbox_label">${k === 'phone' ? '电话' : '消息'}按钮名 <input class="text_pole" type="text" maxlength="12" data-contact-name="${k}" style="width:8em"> <input type="checkbox" data-contact-hide="${k}"> 隐藏</label>`).join('') + '</div><label>每天最多花（美元）<input class="text_pole" type="number" min="0" max="500" step="0.1" data-opt="dailyBudget" aria-label="每天最多花（美元）"></label>' + button('stages', '钥匙和模型') + '<small data-role="edition"></small><a data-role="release" data-action="update" hidden href="#">检查更新</a>')}${card('去复读', '<small>先用免费第一档；第二档只改绑定角色。</small>' + button('fresh-settings', '去复读两档与口吻语料'))}${button('advanced', '高级（创作者用）›')}`;
    if (page !== 'advanced') return '';
    return `${button('advanced-back', '‹ 返回设置')}
        ${card('口味', '<div data-role="prompt-pack-controls"></div>' + button('prompt-pack', '看／改口味包 · 导入／导出') + button('prompt-preview', '预览规划题目（不花钱）'))}
        ${card('这一局的细节', '<label data-role="pack-row">素材包：<select data-opt="pack"></select> <button class="menu_button" type="button" data-action="material-pack" title="导入参考资料，建议先核对预览。">导入素材包</button></label><label data-role="away-row">离开时这一局：<select data-opt="awayMode"><option value="">跟着默认</option><option value="real">照现实过</option><option value="pause">世界等你</option></select></label><label class="checkbox_label"><input type="checkbox" data-opt="speakFirst"> 离开回来时由角色先开口</label><label class="checkbox_label"><input type="checkbox" data-opt="cameraJoin"> 有卡的人在场时旁白也接没卡的人的戏</label>' + button('camera', '一个人时的旁白') + button('plan-request', '要下一个节点的规划（约一两美元）') + button('lore', '世界书谁知道') + '<small>后台自动判每条世界书谁该知道（要打开“世界书按开口的人筛”）；判错了在这里改。一般不用动。</small>')}
        ${card('送给前台的', '<label>每轮只送最近：<select data-opt="historyRounds"><option value="0">不限（ST 默认）</option><option value="10">10 轮</option><option value="15">15 轮</option><option value="20">20 轮</option><option value="30">30 轮</option></select> 聊天</label><label>私信里混着现场话时，对方马上回的机会：<select data-opt="dmReplyOdds"><option value="100">每次都回</option><option value="75">四分之三</option><option value="50">一半</option><option value="25">四分之一</option></select></label><label class="checkbox_label"><input type="checkbox" data-opt="digestOld"> 较早的回复换成大意，最近 <select data-opt="digestKeep"><option>4</option><option>6</option><option>8</option><option>12</option><option>20</option></select> 条照原文</label><label class="checkbox_label"><input type="checkbox" data-opt="loreFilter"> 世界书按开口的人筛</label><small data-role="old-isolation-hint" style="opacity:.65" hidden>谁在场的截取已由本扩展负责；旧的上下文隔离扩展可以关掉了（它和本扩展读同一份记录，关掉不丢东西）。</small>' + button('places', '提示词位置'))}
        ${card('后台', '<p data-role="ledger"></p><div class="rpe-grid">' + button('stages', '各环节的模型') + button('tuning', '调参') + button('extract', '暂停每条总结') + button('backfill', '补记接入以前的消息') + button('sync', '立即同步') + button('update', '检查更新') + '</div><label>新开的窗口：<select data-opt="newChats"><option value="ask">问我</option><option value="auto">直接接入</option><option value="off">不接入</option></select></label>')}
        <details class="rpe-card"><summary>排查用（平时不用开）</summary><p data-role="status"></p><span data-role="leave-retries"></span><small data-role="waiting"></small><p data-role="warn" hidden></p>${button('confirm', '确认，是我删的')}
        <div data-role="preview-row"><select class="text_pole" data-role="preview-who"></select>${button('preview', '预览所选角色此刻的场记')}</div><div class="rpe-grid">${button('timings', '这一轮各步耗时')}${button('plan-attempts', '最近 20 次规划尝试')}${button('rejected', '被拦下的')}</div><label class="checkbox_label"><input type="checkbox" data-opt="testSlot"> 接线测试（仅测试用）</label><label class="checkbox_label"><input type="checkbox" data-opt="enabled"> 总开关</label></details>`;
}

export function pulseHtml(pulse) {
    if (!pulse) return '';
    const evidence = row => row.hidden ? '有一格' : `[${escapeHtml(row.id)}] ${escapeHtml(row.text)}`;
    const stamp = row => row.hidden ? '<span>● 有一格 </span>'
        : `<details><summary aria-label="展开一格的记录">●</summary><div>${evidence(row)}</div></details>`;
    const empties = (size, stamped) => '○'.repeat(Math.max(0, size - stamped));
    const cards = pulse.lines.map(line => `<section class="rpe-card"><strong>${line.kind === '整局' ? '整局走势' : `${line.kind === '关系' ? '关系线' : '事线'} · ${escapeHtml(line.name)}`}</strong>
        <div class="rpe-pulse-slots">${line.stamps.map(stamp).join('')}${empties(line.size, line.stamps.length)}</div>
        <small>${line.filled ? '已满；' : ''}上一次拐弯：${line.lastTurn ? evidence(line.lastTurn) : '还没拐过'}${line.overflow ? `；溢出 ${line.overflow} 格` : ''}</small>
        ${line.yielded.length ? `<details><summary>两次绕开</summary>${line.yielded.map(row => `<div>${evidence(row)}</div>`).join('')}</details>` : ''}</section>`);
    const b = pulse.breathing;
    if (b) cards.push(`<section class="rpe-card"><strong>松紧 · ${b.tight ? '紧' : '松'}了 ${b.count} 个时段</strong>
        <div class="rpe-pulse-slots">${b.stamps.map(p => `<details><summary aria-label="展开一个时段的记录">●</summary><div>${escapeHtml(p.part)}${p.evidence.map(row => `<div>${evidence(row)}</div>`).join('')}</div></details>`).join('')}${empties(b.size, b.stamps.length)}</div></section>`);
    const theme = pulse.theme;
    if (theme) cards.push(`<section class="rpe-card">
        <strong>${escapeHtml(theme.name)} · ${escapeHtml(theme.stage)}（第 ${theme.rank + 1} 档，共 ${theme.totalRanks} 档）</strong>
        ${theme.basis.length ? `<small>上档依据</small><div class="rpe-pulse-slots">${theme.basis.map(stamp).join('')}</div>` : ''}
        ${theme.ladder.size ? `<small>升档 ${theme.ladder.stamps.length}／${theme.ladder.size} 格</small>
        <div class="rpe-pulse-slots">${theme.ladder.stamps.map(stamp).join('')}</div>` : '<small>已到最高档</small>'}
        <strong>${escapeHtml(theme.clock.name)} · ${theme.clock.stamps.length}／${theme.clock.size} 格</strong>
        <div class="rpe-pulse-slots">${theme.clock.stamps.map(stamp).join('')}</div></section>`);
    return cards.join('');
}
export function panelShellHtml() {
    return `<style>
    #rp_emergence_panel [hidden]{display:none!important}#rp_emergence_panel{color:var(--SmartThemeBodyColor);overflow-wrap:anywhere}
    #rp_emergence_panel .rpe-topbar{display:flex;align-items:center;gap:.5em;flex-wrap:wrap;width:100%}#rp_emergence_panel .rpe-topbar b{flex:1}
    #rp_emergence_panel .rpe-dot{width:.65em;height:.65em;border-radius:50%;display:inline-block;background:var(--SmartThemeBorderColor,#888)}#rp_emergence_panel .rpe-dot[data-state=on]{background:var(--success,#3a6)}#rp_emergence_panel .rpe-dot[data-state=error]{background:var(--error,#d55)}
    #rp_emergence_panel .rpe-tabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:3px;margin:.5em 0}#rp_emergence_panel .rpe-tabs button{min-width:0;padding:.3em}
    #rp_emergence_panel .rpe-card{background:var(--SmartThemeBlurTintColor);border:1px solid var(--SmartThemeBorderColor);border-radius:.65em;padding:.65em;margin:.5em 0}#rp_emergence_panel h4{margin:0 0 .5em}
    #rp_emergence_panel .menu_button{min-height:40px;white-space:normal;min-width:0;width:auto;margin:0;cursor:pointer}#rp_emergence_panel .rpe-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.4em}
    #rp_emergence_panel .rpe-stack{display:grid;gap:.5em}#rp_emergence_panel .rpe-stack button{width:100%;text-align:left}#rp_emergence_panel small{display:block;opacity:.8}
    #rp_emergence_panel label{display:block;margin:.5em 0}#rp_emergence_panel .rpe-task,#rp_emergence_panel .rpe-scene-head{display:flex;align-items:center;justify-content:space-between;gap:.5em;margin:.4em 0}
    #rp_emergence_panel .rpe-people{display:flex;gap:.3em;flex-wrap:wrap;margin:.6em 0}#rp_emergence_panel .rpe-person{border:1px solid var(--SmartThemeBorderColor);border-radius:1em;padding:.2em .55em}#rp_emergence_panel .rpe-remote{border-style:dashed;color:var(--SmartThemeQuoteColor)}
    #rp_emergence_panel .rpe-pace{display:flex;gap:.3em;margin:.5em 0}#rp_emergence_panel [aria-pressed=true],#rp_emergence_panel [aria-selected=true]{border-color:var(--SmartThemeQuoteColor);box-shadow:inset 0 -2px var(--SmartThemeQuoteColor)}
    #rp_emergence_panel summary{cursor:pointer;min-height:40px}#rp_emergence_panel input[type=number]{width:100%}
    #rp_emergence_panel .rpe-pulse-slots{display:flex;align-items:flex-start;flex-wrap:wrap;gap:.4em}
    #rp_emergence_panel .rpe-pulse-slots summary{list-style:none;min-height:1.5em}
    @media(max-width:420px){#rp_emergence_panel .rpe-grid{grid-template-columns:1fr}#rp_emergence_panel .rpe-task{flex-wrap:wrap}}
    </style><div class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><div class="rpe-topbar"><span class="rpe-dot" data-role="connection-dot" aria-label="未接入"></span><b>RP：幕后</b><small data-role="spend"></small><button class="menu_button" type="button" data-action="pending-tab" data-role="pending-badge" hidden title="打开待办详情，建议按需查看。"></button></div><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div>
    <div class="inline-drawer-content"><div data-role="installation-hint" role="status" hidden></div><nav class="rpe-tabs" role="tablist" aria-label="RP：幕后">${[['now','此刻'],['story','这一局'],['ledger','剧情现状'],['settings','设置']].map(([id,text])=>`<button type="button" class="menu_button" role="tab" data-tab="${id}" aria-controls="rpe-page-${id}" title="切换面板栏目，建议按需要查看。">${text}</button>`).join('')}</nav>${['now','story','ledger','settings','advanced'].map(id=>`<div id="rpe-page-${id}" data-page="${id}" role="tabpanel">${panelPageHtml(id)}</div>`).join('')}<small data-role="note"></small><button type="button" class="menu_button" data-action="reconnect" title="先测后台通不通，通了就重新接入、恢复自动进离场">重新接入</button><div data-role="stages"></div><details><summary>认卡状态与重试</summary><div data-role="card-choices"></div></details></div></div>`;
}

async function changeWindowEnabled(enabled, setEnabled, readStatus) {
    const { chatKey, epoch, leaveWindow: gate } = state, change = Symbol();
    const here = () => state.epoch === epoch && state.chatKey === chatKey && state.leaveWindow === gate;
    if (gate) {
        gate.changes++;
        gate.change = change;
    }
    if (!enabled) {
        state.eventCorrectionsPanel?.dispose('当前窗口已停用，请关闭后重新打开。');
        if (typeof resetRequestChoice === 'function') resetRequestChoice();
        invalidatePermission();
        if (state.autoRecovery) invalidateAutoRecovery();
    }
    try {
        await setEnabled({ chatKey, enabled });
        if (!here() || gate && gate.change !== change) return;
        clearPrompts();
        const status = await readStatus({ chatKey });
        if (!here() || gate && gate.change !== change) return;
        state.status = status;
    } finally {
        if (gate) gate.changes--;
        if (enabled && here() && typeof refreshRequestChoices === 'function') refreshRequestChoices();
    }
}

function mountPanel() {
    const host = document.querySelector('#extensions_settings2') || document.querySelector('#extensions_settings');
    if (!host) { setTimeout(mountPanel, 500); return; }
    const panel = document.createElement('div');
    panel.id = 'rp_emergence_panel';
    panel.innerHTML = panelShellHtml();
    const $ = sel => panel.querySelector(sel);
    const drawer = $('.inline-drawer-content');
    const glance = $('[data-role="glance"]');
    let glanceChatKey = null;
    let glanceRequest = 0;
    glance.addEventListener('toggle', async () => {
        const request = ++glanceRequest;
        if (!glance.open || !state.chatKey || !settings().enabled) return;
        const chatKey = state.chatKey;
        const body = $('[data-role="glance-body"]');
        body.textContent = '正在读取……';
        try {
            const result = await api('glance', { chatKey });
            if (request === glanceRequest && glance.open && state.chatKey === chatKey) body.innerHTML = glanceHtml(result);
        } catch {
            if (request === glanceRequest && glance.open && state.chatKey === chatKey) body.textContent = '这次没读到，请收起再打开。';
        }
    });
    panel.addEventListener('change', event => {
        const { contactName: name, contactHide: hide } = event.target?.dataset ?? {};
        if (name || hide) setContactButton(name || hide, name ? { label: event.target.value } : { hidden: event.target.checked }).catch(error => globalThis.toastr?.warning(error.message, 'RP：幕后'));
    });
    const declarations = $('[data-role="declarations"]'), declarationBody = $('[data-role="declaration-body"]');
    let declarationOrigin, declarationRequest = 0;
    refreshDeclarationsPanel = async () => {
        const request = ++declarationRequest, origin = declarationContext();
        if (!origin) declarationBody.textContent = '';
        if (!declarations.open || !origin) return;
        const current = () => declarations.open && request === declarationRequest && origin.here();
        declarationBody.textContent = '正在读取……';
        try {
            const { groups } = await api('declarations', { chatKey: origin.chatKey, story: origin.story });
            if (current()) declarationBody.innerHTML = declarationPanelHtml(declarationCards(ctx()), groups);
        } catch (error) { if (current()) declarationBody.textContent = '人物关系声明读取失败：' + error.message; }
    };
    declarations.addEventListener('toggle', refreshDeclarationsPanel);
    let currentTab = readPanelTab(() => settings().panelTab);
    const showPage = (next, save = false) => {
        currentTab = panelTab(next);
        if (save) currentTab = savePanelTab(currentTab, tab => { settings().panelTab = tab; saveExtensionSettings(); });
        for (const page of panel.querySelectorAll('[data-page]')) page.hidden = page.dataset.page !== currentTab;
        for (const tab of panel.querySelectorAll('[data-tab]')) tab.setAttribute('aria-selected', String(tab.dataset.tab === (currentTab === 'advanced' ? 'settings' : currentTab)));
    };
    $('[data-role="pending-badge"]').addEventListener('click', event => {
        event.stopPropagation(); showPage('now', true);
        drawer.style.display = 'block';
    });
    render = () => {
        state.eventCorrectionsPanel?.recheck();
        const s = settings(), st = state.status;
        declarations.hidden = !declarationContext();
        if (declarationOrigin?.window !== state.loadedWindow || declarationOrigin?.story !== state.storyId) {
            declarationOrigin = { window: state.loadedWindow, story: state.storyId };
            declarationRequest++;
            declarations.open = false;
            declarationBody.textContent = '';
        }
        if (glanceChatKey !== state.chatKey) {
            glanceChatKey = state.chatKey;
            glanceRequest++;
            glance.open = false;
            $('[data-role="glance-body"]').textContent = '';
        }
        $('[data-role="relations-draft"]').innerHTML = relationsDraftHtml(state.relationsDraft, escapeHtml);
        const hint=$('[data-role="installation-hint"]');
        hint.innerHTML=installationHint({backendDown:state.backendDown,backendStatus:state.backendStatus,backendRestart:state.backendRestart,localRelease:state.localRelease,backendRelease:state.release});hint.hidden=!hint.innerHTML;
        renderRequestChoice();
        if (typeof contactPanel === 'object') contactPanel?.render();
        const buttons = ctx().chatMetadata?.rp_emergence?.buttons ?? {};
        for (const input of panel.querySelectorAll?.('[data-contact-name],[data-contact-hide]') ?? []) {
            if (input.dataset.contactHide) input.checked = !!buttons[input.dataset.contactHide]?.hidden;
            else if (document.activeElement !== input) input.value = buttons[input.dataset.contactName]?.label ?? '';
        }
        const guide = document.querySelector('#rpe_guide');
        if (guide) { guide.innerHTML = state.chatKey && s.enabled ? guideHtml(state.guide, escapeHtml) : ''; guide.hidden = !guide.innerHTML; }
        const door = document.querySelector('#rpe_door');
        if (door) {
            door.innerHTML = state.chatKey && s.enabled ? autoDoorHtml({...auto,items:state.door?.items??[],lit:state.door?.lit,solo:!currentGroup(ctx())},escapeHtml) : '';
            door.hidden = !door.innerHTML;
        }
        $('[data-opt="enabled"]').checked = s.enabled;
        $('[data-opt="newChats"]').value = s.newChats;
        $('[data-opt="historyRounds"]').value = String(Number(s.historyRounds) || 0);
        $('[data-opt="dmReplyOdds"]').value = String(Number(s.dmReplyOdds) || 50);
        $('[data-role="old-isolation-hint"]').hidden = !oldIsolationActive(ctx());
        $('[data-opt="digestOld"]').checked = !!s.digestOld;
        $('[data-opt="loreFilter"]').checked = !!s.loreFilter;
        $('[data-opt="digestKeep"]').value = String(Number(s.digestKeep) || 8);
        $('[data-opt="testSlot"]').checked = !!st?.testSlot;
        $('[data-opt="testSlot"]').disabled = !state.chatKey;
        $('[data-opt="absencePaused"]').checked = !!state.absence?.paused;
        $('[data-role="away-row"]').hidden = !state.chatKey || !state.absence?.mode;
        if (state.absence?.mode) $('[data-opt="awayMode"]').value = state.absence.mode.own;
        $('[data-opt="speakFirst"]').checked = s.speakFirst !== false;
        $('[data-opt="cameraJoin"]').checked = s.cameraJoin !== false;
        const ps = state.planStatus;
        $('[data-role="secret-hint"]').textContent = [state.secretLeakHint ?? '', st?.secretCheckReason ?? ''].filter(Boolean).join('；');
        for (const button of panel.querySelectorAll('[data-action="plan-reroll"]')) button.disabled = !state.chatKey || ps?.provider === 'off';
        $('[data-role="plan-row"]').hidden = !state.chatKey;
        const planning = st?.planning ?? ps?.planning;
        $('[data-action="plan-repair"]').hidden = !planning?.repairAvailable;
        $('[data-action="plan-repair"]').disabled = !!planning?.running || !!ps?.playReason;
        $('[data-action="plan-abandon"]').hidden = !planning?.canAbandon;
        $('[data-action="plan-abandon"]').textContent = planning?.readyId ? '放弃这次重抽' : '放弃这次规划';
        $('[data-role="plan"]').textContent = !state.chatKey ? '' : planStatusText(ps, planning);
        const supply = $('[data-role="plan-supply"]');
        supply.innerHTML = state.chatKey && state.planSupply?.chatKey === state.chatKey && state.planSupply.epoch === state.epoch
            ? planSupplyHtml(state.planSupply.rows, escapeHtml) : '';
        supply.hidden = !supply.innerHTML;
        const trajectory = $('[data-role="pulse"]');
        const pulse = state.pulse?.chatKey === state.chatKey && state.pulse?.epoch === state.epoch ? state.pulse.cards : null;
        const html = pulseHtml(pulse);
        if (trajectory.renderedPulse !== html) {
            trajectory.innerHTML = html;
            trajectory.renderedPulse = html;
        }
        $('[data-role="pulse-card"]').hidden = !html;
        $('[data-opt="windowConnected"]').checked = !!state.chatKey && st?.enabled !== false;
        $('[data-opt="windowConnected"]').disabled = !s.enabled;
        const daily = $('[data-opt="dailyBudget"]');
        if (document.activeElement !== daily) daily.value = state.dailyBudget ?? state.plan?.dailyBudgetUsd ?? '';
        const tasks = pendingTasks({ status: st, release: state.release, planStatus: ps });
        $('[data-role="tasks-card"]').hidden = !state.chatKey || !tasks.length;
        $('[data-role="tasks"]').innerHTML = pendingTasksHtml(tasks);
        const badge = $('[data-role="pending-badge"]'); badge.hidden = !tasks.length; badge.textContent = tasks.length + ' 件待处理';
        const dot = $('[data-role="connection-dot"]');
        dot.dataset.state = state.backendDown ? 'error' : state.backendStatus === 'starting' ? 'off' : state.chatKey ? (st?.enabled !== false && s.enabled ? 'on' : 'off') : state.backendStatus === 'healthy' ? 'on' : 'off';
        dot.setAttribute('aria-label', state.backendDown ? '后台连不上' : state.backendStatus === 'starting' ? '后台正在启动' : dot.dataset.state === 'on' ? (state.chatKey ? '已接入' : '后台已连接，窗口未接入') : '未接入或暂停');
        $('[data-action="sync"]').hidden = !state.chatKey;
        $('[data-action="confirm"]').hidden = !state.collapsed;
        const warn = $('[data-role="warn"]');
        warn.hidden = !state.collapsed && !state.idsHint;
        if (state.collapsed) warn.textContent = `这次读到的聊天只有 ${state.collapsed.after} 条，比后台记的 ${state.collapsed.before} 条少了很多。可能是聊天文件出了问题，后台先没跟着删。如果确实是你删的，点"确认"。`;
        else if (state.idsHint) warn.textContent = state.idsHint;
        $('[data-role="status"]').textContent = !s.enabled ? '已关闭。'
            : !state.chatKey ? '这个窗口没有接入。'
            : !st ? (state.syncing ? '同步中……' : '已接入。')
            : `已接入${st.enabled ? '' : '（已暂停）'}。后台记着这个窗口的 ${st.total} 条消息${st.syncedAt ? `，最近同步 ${new Date(st.syncedAt).toLocaleTimeString()}` : ''}。`;
        if(s.enabled && state.chatKey && st?.leaveUnjudged>0) $('[data-role="status"]').textContent += ` ${st.leaveUnjudged} 人离场待判`;
        const leaveRetry=leaveRetryView(ctx().chatMetadata?.rpeLeaveRetries,escapeHtml);
        const residentIssues=presenceResidentIssues(ctx());
        if(s.enabled && state.chatKey && leaveRetry.message) $('[data-role="status"]').textContent += ` ${leaveRetry.message}`;
        if (s.enabled && state.chatKey && st?.planning?.message) $('[data-role="status"]').textContent += ` ${st.planning.message}`;
        $('[data-role="leave-retries"]').innerHTML=s.enabled&&state.chatKey&&(leaveRetry.html||residentIssues.length)?'<button type="button" class="menu_button rpe-presence-check" title="核对并修正在场，建议先看预览。">核对在场</button>':'';
        $('[data-role="note"]').textContent = state.note;
        $('[data-action="reconnect"]').hidden = !ctx().chatMetadata?.rp_emergence?.chatKey;
        $('[data-action="reconnect"]').disabled = state.openFlight?.epoch === state.epoch;
        $('[data-role="stages"]').innerHTML = stageHtml(state.stages, escapeHtml);
        $('[data-role="card-choices"]').innerHTML = cardChoiceHtml(ctx().chatMetadata?.rpeCardChoices?.[state.chatKey], escapeHtml);
        const joinedNow = !!state.chatKey && s.enabled;
        const openChat = chatIds(ctx()).stChatId;
        $('[data-role="start-guide"]').innerHTML = onboardingHtml({hasChat:openChat != null && openChat !== '',joined:!!state.chatKey});
        for(const input of panel.querySelectorAll('[data-opt]')){
            const help=panelHelp(input.dataset.opt),label=input.closest('label');
            if(help&&label&&!label.querySelector('[data-help-opt="'+input.dataset.opt+'"]')){const small=document.createElement('small');small.dataset.helpOpt=input.dataset.opt;small.textContent=help;label.append(small);}
        }
        const content = state.content?.chatKey === state.chatKey ? state.content : null;
        $('[data-role="content-controls"]').innerHTML = contentControlsHtml(joinedNow ? content : null) || (joinedNow ? '<small>玩法设置暂未读取。</small>' : '');
        $('[data-role="prompt-pack-controls"]').innerHTML = !joinedNow || !content ? '' : `<label>这一局的包：<select data-content="pack"><option value=""${content.ownPack ? '' : ' selected'}>跟全局默认</option>${content.packs.map(p => `<option value="${escapeHtml(p.id)}"${content.ownPack === p.id ? ' selected' : ''}>${escapeHtml(p.manifest.名字)}</option>`).join('')}</select></label>
            <label>全局默认包：<select data-content="global-pack">${content.packs.map(p => `<option value="${escapeHtml(p.id)}"${content.globalPack === p.id ? ' selected' : ''}>${escapeHtml(p.manifest.名字)}</option>`).join('')}</select></label><small>${escapeHtml(content.warning)}</small>`;
        for (const section of panel.querySelectorAll('[data-joined]')) section.hidden = !joinedNow;
        $('[data-role="spend"]').textContent = state.plan ? '$' + Number(state.plan.spentTodayUsd || 0).toFixed(2) + ' / $' + state.plan.dailyBudgetUsd : '';
        const rel = $('[data-role="release"]');
        $('[data-role="edition"]').textContent = releaseLabel(state.release);
        rel.hidden = !(state.release?.release && (state.release.behind > 0 || state.release.stale));
        if (!rel.hidden) rel.textContent = state.release.behind > 0 ? `有新版本（${state.release.behind} 个提交），点这里更新` : '后台还在用旧代码，点这里重启';
        const pendingNow = state.status?.handoffs ?? 0;
        const cut = state.status?.cut;
        $('[data-role="waiting"]').textContent = [
            state.status?.intimateStopped ? '亲密线停着（换场景后恢复）' : '',
            pendingNow ? `有 ${pendingNow} 件等你处理（在"幕后"里）` : '',
            // 后台的回答写到上限或被中转掐断（用户 9/30：不许静默截断）：放大重来写完的也说一声，没写完的按失败算、会再试
            cut?.gaveUp ? `后台有 ${cut.gaveUp} 次回答没写完（写到上限或被中转掐断，按失败算、会再试；最近一次：${cut.last?.model ?? ''}）` : '',
            cut?.stretched ? `${cut.stretched} 次写到上限，放大重来写完了` : '',
            contactTroubleText(state.status?.contactTrouble),
        ].filter(Boolean).join('；');
        const waiting = state.status?.handoffs ?? 0;
        const hu = state.handoffUi;
        const others = hu?.others ?? [];
        const othersN = others.reduce((s, g) => s + (g.n ?? 0), 0);
        const row = h => `<div style="margin:.2em 0">· ${escapeHtml(handoffLabel(h))}<small style="opacity:.8">（${escapeHtml(h.why)}）</small>${h.retry
            ? ` <button class="menu_button" type="button" data-action="handoff-retry" data-id="${h.id}" ${h.busy ? 'disabled' : ''} title="重调原模型，建议先检查连接。">${h.busy ? '正在重试…' : h.kind === 'plan' ? '再试一次（调规划模型写一整个节点，约一两美元）' : '再试一次'}</button>` : ''}
            <button class="menu_button" type="button" data-action="handoff-copy" data-id="${h.id}" title="复制完整题目，建议交给其他AI。">复制题目（约 ${h.chars ?? '?'} 字）</button>
            <button class="menu_button" type="button" data-action="handoff-paste" data-id="${h.id}" title="粘贴AI回答，建议核对后交回。">贴回答</button>
            <button class="menu_button" type="button" data-action="handoff-drop" data-id="${h.id}" title="放弃这一件，不再等它。">放弃</button>
            ${state.handoffDrafts?.[h.id] ? `<div><textarea data-handoff-answer="${h.id}" rows="8" style="width:100%" aria-label="外援回答">${escapeHtml(state.handoffDrafts[h.id].text)}</textarea><button class="menu_button" type="button" data-action="handoff-submit" data-id="${h.id}" title="提交并核对回答，建议保留完整内容。">交回</button><button class="menu_button" type="button" data-action="handoff-cancel" data-id="${h.id}" title="收起未交回答，建议暂不交时用。">取消</button><div role="status">${escapeHtml(state.handoffDrafts[h.id].why ?? '')}</div></div>` : ''}</div>`;
        const othersLine = othersN ? `<details class="rpe-others"><summary>别的窗口还有 ${othersN} 份外援（${escapeHtml(others.map(g => g.label).join('、'))}）</summary>${others.map(g => `<div><small style="opacity:.7">${escapeHtml(g.label)}</small>${g.items.map(row).join('')}</div>`).join('')}</details>` : '';
        const autoLine = `<label class="checkbox_label"><input type="checkbox" data-opt="handoffAuto" ${hu?.auto ? 'checked' : ''}> 这个窗口的外援每 5 分钟自动再试，直到成了<small>重试未完成的任务，建议先检查模型连接。</small></label>`;
        $('[data-role="handoffs"]').hidden = !(waiting > 0 || othersN > 0);
        $('[data-role="handoffs"]').innerHTML = !(waiting > 0 || othersN > 0) ? '' : [
            waiting > 0 ? `外援队列：${waiting} 件等着。复制题目贴给任何一个 AI（网页版也行），把回答贴回来点“交回”；也可以重试 API。` : '',
            waiting > 0 ? (hu?.pending ?? []).map(row).join('') : '',
            waiting > 0 ? autoLine : '',
            othersLine,
            '<small>能跑命令的 AI 窗口也可以说“处理外援”。</small>',
        ].filter(Boolean).join('');
        // 记账是一切的上游（D-174 第 5 步）：连败就亮红、能一键再试；判了"跳过"的能重记；落后几条也说一声
        const ex = st?.extract;
        const pendingNotice = !ex?.pendingMessages ? '' : (() => {
            const n = ex.pendingMessages, from = ex.pendingFrom ?? '?', to = ex.pendingTo ?? '?';
            if (ex.running) return `后台正在补记第 ${from}～${to} 条（${n} 条），补完会自动消失；不会跳过。`;
            if (ex.handoffBudget || ex.spentTodayUsd >= ex.dailyBudgetUsd) return `今天花费到上限了，第 ${from} 条起的 ${n} 条还没记；有余量后后台会接着补，不会跳过。`;
            if (ex.handoffWaiting) return `第 ${from} 条起的 ${n} 条在等外援交回，或点“再试一次”重走 API；不会跳过，交回或重试后会一次补上。`;
            const waited = ex.oldestPendingAt ? (Date.now() - Date.parse(ex.oldestPendingAt)) / 60000 : Infinity;
            if (n < ex.batch && waited < ex.batchWaitMin) return `后台正在攒消息：攒够 ${ex.batch} 条或最早那条等满 ${ex.batchWaitMin} 分钟就记；这 ${n} 条不会跳过。`;
            return `后台将补记第 ${from}～${to} 条（${n} 条），补完会自动消失；不会跳过。`;
        })();
        $('[data-role="extract-alert"]').innerHTML = !ex ? '' : [
            ex.failing >= 2 ? `<div style="color:var(--warning,#d33)">每条总结连败 ${ex.failing} 次（最后一次：${escapeHtml(ex.lastError ?? '没说原因')}）；下游的检查、局势、口袋都在等它。 <button class="menu_button" type="button" data-action="extract-retry" title="重试失败总结，建议先检查错误。">再试一次</button></div>` : '',
            ex.skipped?.length ? `<div style="color:var(--SmartThemeQuoteColor,#888)">第 ${ex.skipped.join('、')} 条消息连续失败到上限，已单独跳过。 <button class="menu_button" type="button" data-action="extract-retry-skipped" title="补回跳过消息，建议核对后用。">重记它们</button></div>` : '',
            pendingNotice ? `<div style="color:var(--SmartThemeQuoteColor,#888)">${escapeHtml(pendingNotice)}</div>` : '',
        ].filter(Boolean).join('') + driftHtml(st?.drift);
        const playReason = state.planStatus?.playReason ?? state.content?.playReason ?? '';
        $('[data-role="content-controls"]').insertAdjacentHTML('beforeend', playNoticeHtml(playReason));
        const playSelect=$('[data-opt="playMode"]'); if(playSelect) playSelect.value=state.globalPlay ?? state.content?.globalPlay ?? 'full';
        for(const el of panel.querySelectorAll('[data-action="plan-request"], [data-action="plan-reroll"], [data-opt="awayMode"], [data-opt="speakFirst"]')) { el.disabled=!!playReason; el.title=playReason || '按需使用'; }
        const plan = state.plan, joined = !!state.chatKey && s.enabled;
        for (const sel of ['[data-role="ledger"]', '[data-action="extract"]', '[data-action="backfill"]', '[data-action="records"]', '[data-action="rejected"]', '[data-action="ledger"]']) $(sel).hidden = !joined || !plan;
        for (const sel of ['[data-action="cast"]', '[data-action="setup"]', '[data-action="relations"]', '[data-action="presets"]']) $(sel).hidden = !joined;
        if (joined && plan) {
            const cost = `约 ${plan.estimate.calls} 次调用、约 $${plan.estimate.usd.toFixed(2)}`;
            $('[data-role="ledger"]').textContent = !plan.configured ? '后台每条总结：还没配置模型（在后台的 config.json 里填）。'
                : plan.enabled ? `后台每条总结：开着（${plan.model}）。${plan.pendingMessages ? `还有 ${plan.pendingMessages} 条待记，${cost}。` : '都记完了。'}今天已花约 $${plan.spentTodayUsd.toFixed(2)} / 上限 $${plan.dailyBudgetUsd}。${plan.lastError ? ` 上次出错：${plan.lastError}` : ''}`
                : `后台每条总结：关着。这个窗口有 ${plan.pendingMessages} 条待记，全记一遍${cost}（${plan.model}）。`;
            $('[data-action="extract"]').textContent = plan.enabled ? '暂停每条总结' : '开始每条总结（会花钱）';
            $('[data-action="extract"]').disabled = !plan.configured;
            // 接入时自动开的记账只记接入以后的（D-100）；以前的旧消息要不要补记，给个估价由你点。
            const older = plan.olderMessages ?? 0;
            $('[data-action="backfill"]').hidden = !older || !plan.configured;
            if (older) $('[data-action="backfill"]').textContent = `补记接入以前的 ${older} 条（约 ${plan.olderEstimate.usd.toFixed(2)}）`;
        }
        const packRow = $('[data-role="pack-row"]');
        packRow.hidden = !joined || !state.pack;
        if (joined && state.pack) {
            const sel = packRow.querySelector('select');
            sel.innerHTML = ['<option value="">不用素材包</option>', ...state.pack.packs.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`)].join('');
            sel.value = state.pack.pack ?? '';
        }
        $('[data-role="preview-row"]').hidden = !joined;
        if (joined) {
            const who = $('[data-role="preview-who"]'), keep = who.value;
            const list = members(ctx()).filter(m => !m.disabled);
            // 旁白（镜头那张卡）在群里本来就静音着，也列上（用户 10/9：一个人的时候面板里看不到旁白的场记）
            const cam = cameraOf(ctx()), camIn = !!cam && !!currentGroup(ctx())?.members.includes(cam.avatar);
            who.innerHTML = [...list.map(m => `<option value="${escapeHtml(m.avatar)}">${escapeHtml(m.name)}</option>`), ...(camIn ? [`<option value="${CAMERA_PICK}">旁白（镜头）</option>`] : [])].join('');
            if (list.some(m => m.avatar === keep) || (camIn && keep === CAMERA_PICK)) who.value = keep;
        }
        $('[data-role="board-row"]').innerHTML = sceneCardHtml(boardLabels.at(-1), state.boardCast ?? [], dayLabels.at(-1), state.boardsStale, dayLabels.findLast(l => l.statusHint)?.statusHint);
        const confirmRow = panel.querySelector('[data-role="presence-confirm"]');
        if (confirmRow && typeof confirmModel === 'function' && typeof confirmLineHtml === 'function') confirmRow.innerHTML = confirmLineHtml(confirmModel(ctx(), s.enabled), escapeHtml);
        $('[data-role="schedule-status"]').innerHTML = scheduledStatusHtml();
        showPage(currentTab);
    };
    panel.addEventListener('input', event => {
        const id = event.target?.dataset?.handoffAnswer;
        if (id && state.handoffDrafts?.[id]) state.handoffDrafts[id].text = event.target.value;
    });
    panel.addEventListener('click', async event => {
        const target = event.target.closest('button,a');
        if(target?.dataset.action==='schedule-retry'){
            const click=auto.retryClick=Symbol(), origin=editOrigin(), {chatMetadata}=ctx(), {epoch}=state, previous=auto.executionStatus;
            const source=()=>permissionView(ctx(),([rows])=>rows), before=source();
            const current=()=>auto.retryClick===click&&epoch===state.epoch&&localEdit(origin)&&ctx().chatMetadata===chatMetadata&&source()===before;
            try{
                const r=await retryScheduled(()=>auto.retryClick===click&&localEdit(origin));
                if(!(r?.pendingConfirmation||r?.started)||!current()||auto.on===false||auto.executionStatus||auto.driving?.size)return;
                const {id,source}=r.execution??{}, e=chatMetadata.rpeExecution?.[id], owned=e?.chatKey===origin.chatKey;
                if(id&&(!owned||e.q?.execution?.source!==source||!['queued','running'].includes(e.result)))return;
                const who=e?.q?.who, step=r.started?'已到启动步骤，尚未发令':'本次未发令';
                auto.executionStatus={id,who,result:e?'unconfirmed':'idle',reason:[who,step,e?'请重新核对':''].filter(Boolean).join('，')};
                render();
            }catch(error){if(current()&&auto.executionStatus===previous){state.note=error.message;render();}}
            return;
        }
        if (target?.dataset.tab) {
            showPage(target.dataset.tab, true);
            if (target.dataset.tab === 'settings') try { const t = await api('tuning', {}); state.dailyBudget = t.knobs.find(k => k.path === 'extractor.dailyBudgetUsd')?.value; state.globalPlay = t.knobs.find(k => k.path === 'play.mode')?.value ?? 'full'; render(); } catch {}
            return;
        }
        if (target?.dataset.pace) {
            const chatKey = state.chatKey;
            try { const value = await api('content', { chatKey, action: 'settings', pace: target.dataset.pace }); if (state.chatKey === chatKey) { state.content = { ...value, chatKey }; render(); refreshPlanStatus(); } } catch (error) { globalThis.toastr?.error(error.message); }
            return;
        }
        const action = target?.dataset?.action;
        if (!action) return;
        if (action === 'advanced' || action === 'advanced-back') { showPage(action === 'advanced' ? 'advanced' : 'settings', true); return; }
        if (action === 'presence-confirm') { await pickConfirm().catch(error => globalThis.toastr?.warning(error.message, '按新记法')); return; }
        if (action === 'presence-revert') { await revertNow().catch(error => globalThis.toastr?.warning(error.message, '按新记法')); return; }
        if (action === 'board-edit') { await pickBoard((ctx().chat?.length ?? 0) - 1).catch(() => {}); return; }
        if (action.startsWith('call-audience-')) { await chooseCallAudience(target.dataset.avatar, target.dataset.mode).catch(error => globalThis.toastr?.warning(error.message, '通话听法')); return; }
        if (action === 'camera-now') { await ctx().executeSlashCommandsWithOptions('/旁白'); return; }
        if (action === 'handoffs-open') { const d = $('[data-role="handoff-details"]'); d.open = true; d.scrollIntoView({ block: 'nearest' }); return; }
        try {
            if (action === 'board-abandon') await abandonBoardCorrection(target.dataset.boardId);
            if (action === 'prompt-pack') { await openPromptPack(); return; }
            if (action === 'prompt-preview') {
                const value = await api('content', { chatKey: state.chatKey, action: 'preview' });
                await ctx().callGenericPopup(`<h3>规划题目 · 系统提示词</h3><textarea readonly rows="22" style="width:100%">${escapeHtml(value.system)}</textarea>`, ctx().POPUP_TYPE.TEXT, '', { wide: true }); return;
            }
            const hid = Number(event.target.dataset.id);
            if (action === 'handoff-copy') {
                const r = await api('handoff-ui', { action: 'prompt', id: hid });
                if (r.ok === false) {
                    globalThis.toastr?.warning(r.why);
                    if (['handoff_closed', 'handoff_stale'].includes(r.error)) { delete state.handoffDrafts?.[hid]; await refreshHandoffs(); render(); }
                    return;
                }
                try {
                    await navigator.clipboard.writeText(r.prompt);
                    globalThis.toastr?.success('已复制，贴给任一个 AI');
                } catch {
                    await copyTextPopup('复制题目', r.prompt);
                }
                return;
            }
            if (action === 'handoff-paste') {
                state.handoffDrafts ??= {};
                state.handoffDrafts[hid] ??= { text: '', why: '' };
            }
            if (action === 'handoff-cancel') delete state.handoffDrafts?.[hid];
            if (action === 'handoff-submit') {
                const draft = state.handoffDrafts[hid];
                try {
                    const r = await api('handoff-ui', { action: 'submit', id: hid, text: draft.text });
                    if (!r.ok) {
                        draft.why = r.why;
                        if (['handoff_closed', 'handoff_stale'].includes(r.error)) { globalThis.toastr?.warning(r.why); delete state.handoffDrafts[hid]; await refreshHandoffs(); }
                    }
                    else {
                        delete state.handoffDrafts[hid];
                        globalThis.toastr?.success('交上了');
                        await refreshHandoffs();
                        state.status = await api('status', { chatKey: state.chatKey });
                    }
                } catch { draft.why = '后台暂时连不上，回答已保留，可以再交一次。'; }
            }
            if (action === 'join') await join();
            if (action === 'handoff-retry') {
                const packet = [...(state.handoffUi?.pending ?? []), ...(state.handoffUi?.others ?? []).flatMap(g => g.items ?? [])].find(h => h.id === Number(event.target.dataset.id));
                state.handoffUi = await api('handoff-ui', { action: 'retry', id: Number(event.target.dataset.id) });
                if (packet?.kind === 'extract' && state.handoffUi.retryResult?.status === 'started') globalThis.toastr?.info(`已重新开始，后台正在补 ${state.handoffUi.retryResult.pendingMessages} 条，约需一两分钟。`);
                else if (packet?.kind === 'extract' && state.handoffUi.retryResult?.status === 'failed') globalThis.toastr?.warning(`每条总结还没重新开始：${state.handoffUi.retryResult.error}`);
                else globalThis.toastr?.info('在重试（走 API）。成了会从这里消失；没成就还在，可以再点。');
                for (const wait of [5000, 20000, 60000, 180000]) setTimeout(() => api('status', { chatKey: state.chatKey }).then(st => { state.status = st; noticeHandoffs(st.handoffs); render(); }).catch(() => {}), wait);
            }
            if (action === 'handoff-drop') {
                const c = ctx(), chatKey = state.chatKey, id = Number(event.target.dataset.id);
                const hu = state.handoffUi ?? {};
                const item = [...(hu.pending ?? []), ...(hu.others ?? []).flatMap(g => g.items ?? [])].find(h => h.id === id);
                const ask = item?.kind === 'plan' ? '放弃这份规划外援？那一份规划会一起撤掉，继续用已生效那份。' : '放弃这一件外援？';
                const answer = await c.callGenericPopup(ask, c.POPUP_TYPE.CONFIRM);
                if (answer !== c.POPUP_RESULT.AFFIRMATIVE || state.chatKey !== chatKey) return;
                const result = await api('handoff-ui', { action: 'drop', id, chatKey });
                if (result?.ok === false) globalThis.toastr?.warning(result.why ?? '没能放弃这一件。');
                else if (result?.note) globalThis.toastr?.info('规划那份已经不挂着了，只收掉了外援');
                else globalThis.toastr?.info('已放弃这一件。');
                await refreshHandoffs();
                state.status = await api('status', { chatKey: state.chatKey });
            }
            if (action === 'sync') await syncNow();
            if (action === 'reconnect') await reconnectFromPanel();
            if (action === 'card-retry') await resolveCastChoices([event.target.closest('[data-name]').dataset.name]);
            if (action === 'confirm') {
                const { collapsed, epoch, loadedWindow: window, synced } = state, c = ctx();
                if (!collapsed || state.panelConfirmation?.epoch === epoch) return;
                const rows = c.chat.slice(), view = chat => JSON.stringify(chat.map(m => [m.mes, m.swipe_id, m.swipes, m.name, m.original_avatar,
                    m.send_date, m.is_user, m.is_system, m.hidden]));
                const history = view(rows), current = () => localTarget(c, window) && c.chat.every((m, i) => m === rows[i]) && view(c.chat) === history;
                const intent = state.cameraIntent;
                const confirmation = state.panelConfirmation = { epoch, current, handoff: intent?.pending() ? intent : undefined };
                try {
                    while (settings().enabled && state.syncFlight?.epoch === epoch && current()) await state.syncFlight.promise.catch(() => false);
                    if (epoch === state.epoch && current() && sameCollapse(collapsed, synced)) {
                        if (!confirmation.handoff?.pending()) confirmation.handoff = undefined;
                        await syncNow(true, false, null, confirmation);
                    }
                } finally { if (state.panelConfirmation === confirmation) state.panelConfirmation = null; }
            }
            if (action === 'drift-clear') {
                try { await api('drift-clear', { chatKey: state.chatKey }); state.status = { ...(state.status ?? {}), drift: null }; render(); } catch {}
                return;
            }
            if (action === 'extract-retry') {
                await api('extract-run', { chatKey: state.chatKey, maxWindows: 1 });
                await refreshPlan();
                state.status = await api('status', { chatKey: state.chatKey });
            }
            if (action === 'extract-retry-skipped') {
                await api('extract-retry-skipped', { chatKey: state.chatKey });
                await refreshPlan();
                state.status = await api('status', { chatKey: state.chatKey });
            }
            if ((action === 'extract' || action === 'play-extract-enable') && state.plan) {
                const turningOn = action === 'play-extract-enable' || !state.plan.enabled, c = ctx();
                let fromNow = false;
                if (turningOn && state.plan.pendingMessages) {
                    const p = state.plan;
                    // 默认"从现在开始"：已有的不补、不花钱；要全补是另一个按钮，写清次数和钱
                    const pick = await c.callGenericPopup(`这个窗口已经有 ${p.pendingMessages} 条消息没总结过。<br><b>从现在开始</b>：只总结以后的新消息，旧的不补，不花钱；以后想补，点"补记接入以前的消息"。<br><b>全补</b>：用 ${escapeHtml(p.model)} 把这 ${p.pendingMessages} 条都总结一遍，预计约 ${p.estimate.calls} 次调用、约 $${p.estimate.usd.toFixed(2)}（按配置里的单价估）；今天的花费上限是 $${p.dailyBudgetUsd}，到了会自动停。`, c.POPUP_TYPE.TEXT, '', { okButton: '从现在开始', cancelButton: '取消', customButtons: [{ text: '全补', result: c.POPUP_RESULT.CUSTOM1 }] });
                    if (pick === c.POPUP_RESULT.AFFIRMATIVE) fromNow = true;
                    else if (pick !== c.POPUP_RESULT.CUSTOM1) return;
                }
                await api('extract-enable', { chatKey: state.chatKey, enabled: turningOn, ...(fromNow ? { fromNow: true } : {}) });
                await refreshPlan();
                await refreshPlanStatus();
                await refreshContent();
            }
            if (action === 'backfill' && state.plan?.olderMessages) {
                const p = state.plan, c = ctx();
                const ok = await c.callGenericPopup(`接入以前的 ${p.olderMessages} 条消息还没每条总结。用 ${escapeHtml(p.model)} 补记一遍预计约 ${p.olderEstimate.calls} 次调用、约 ${p.olderEstimate.usd.toFixed(2)}（按配置里的单价估）。今天的花费上限是 ${p.dailyBudgetUsd}，到了会自动停、第二天接着记。补记吗？`, c.POPUP_TYPE.CONFIRM);
                if (ok !== c.POPUP_RESULT.AFFIRMATIVE) return;
                await api('extract-enable', { chatKey: state.chatKey, enabled: true, backfill: true });
                await refreshPlan();
            }
            if (action === 'preview') {
                const c = ctx(), who = panel.querySelector('[data-role="preview-who"]');
                const preview = await previewMaterial(c, state.loadedWindow, who, 6), text = preview?.();
                if (text) await c.callGenericPopup(`<h3>所选角色此刻会拿到的场记</h3><pre style="white-space:pre-wrap">${escapeHtml(text)}</pre>`,
                    c.POPUP_TYPE.TEXT, '', { wide: true, allowVerticalScrolling: true });
            }
            if (action === 'records') await showRecords(false);
            if (action === 'timings') await showTimings();
            if (action === 'episodes') await showEpisodes();
            if (action === 'rejected') await showRecords(true);
            if (action === 'ledger') await showLedger();
            if (action === 'event-corrections') await showEventCorrections();
            if (action === 'pending') await showPending();
            if (action === 'talk') await openTalk();
            if (action === 'lore') await openLore();
            if (action === 'cast') await editCast();
            if (action === 'setup' && await openSetup() !== 'declarations') await refreshContent().catch(() => {});
            if (action === 'relations') await openRelations();
            if (action === 'relations-draft' && state.relationsDraft?.status === 'drafted') await openRelations(state.relationsDraft.text, state.relationsDraft.id);
            if (action === 'relations-redraft') await redraftRelations();
            if (action === 'presets') await openPresets();
            if (action === 'opening-pack') await openOpeningPack();
            if (action === 'health-retry') await backendConnection.check(true);
            if (action === 'material-pack') await openMaterialPack();
            if (action === 'camera') await setUpCamera();
            if (action === 'fresh-settings') await openFreshSettings();
            if (action === 'stages') await openStages();
            if (action === 'places') await openPlaces();
            if (action === 'tuning') await openTuning();
            if (action === 'plan-attempts') {
                const chatKey = state.chatKey, result = await api('status', { chatKey });
                if (state.chatKey !== chatKey) return;
                await ctx().callGenericPopup(planAttemptsHtml({ ...result.planning, funnelHtml: planFunnelLine(result.planning?.funnel, escapeHtml) }, escapeHtml), ctx().POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true, onOpen: popup => {
                    popup.dlg.addEventListener('click', async event => {
                        const attemptId = event.target.closest('[data-plan-partial]')?.dataset.planPartial;
                        if (!attemptId) return;
                        try {
                            const part = await api('plan-attempt', { chatKey: state.chatKey, attemptId });
                            const text = part.partial + (part.continuation ? '\n\n【续写原文】\n' + part.continuation : '');
                            await ctx().callGenericPopup('<h3>规划半截原文（只读）</h3><textarea readonly rows="20" style="width:100%">' + escapeHtml(text) + '</textarea>', ctx().POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true });
                        } catch (error) { globalThis.toastr?.warning(error.message); }
                    });
                } });
            }
            if (action === 'update') await openUpdate();
            if (action === 'plan-repair') { await api('plan-repair', { chatKey: state.chatKey, source: 'panel-repair' }); refreshPlanStatus(); }
            if (action === 'plan-request') { state.planStatus = await api('plan', { chatKey: state.chatKey, request: true, source: 'next-node' }); refreshPlanStatus(); }
            if (action === 'plan-abandon') {
                const chatKey = state.chatKey, planning = state.status?.planning ?? state.planStatus?.planning;
                if (!planning?.canAbandon) return;
                const text = planning.readyNumber ? `放弃以后照用第 ${planning.readyNumber} 份，挂着的外援也撤掉。` : '放弃以后暂时没有规划，挂着的外援也撤掉。';
                const answer = await ctx().callGenericPopup(text, ctx().POPUP_TYPE.CONFIRM);
                if (answer !== ctx().POPUP_RESULT.AFFIRMATIVE || state.chatKey !== chatKey) return;
                state.planStatus = await api('plan', { chatKey, abandon: true, planId: planning.planId, source: 'panel-abandon' });
                await refreshHandoffs(); refreshPlanStatus();
            }
            if (action === 'plan-reroll') {
                const c = ctx(), chatKey = state.chatKey;
                const current = await api('status', { chatKey });
                if (state.chatKey !== chatKey) return;
                if (current.planning?.running) { globalThis.toastr?.info(current.planning?.reason === 'reroll' ? '正在重新规划' : '正在规划'); return; }
                const answer = await c.callGenericPopup('重抽这一份规划？抽成功以前，现在这份照常用。', c.POPUP_TYPE.CONFIRM);
                if (answer !== c.POPUP_RESULT.AFFIRMATIVE || state.chatKey !== chatKey) return;
                const result = await api('plan', { chatKey, reroll: true, source: target.dataset.source === 'pending-reroll' ? 'pending-reroll' : 'behind-reroll' });
                if (state.chatKey !== chatKey) return;
                state.planStatus = result;
                const status = await api('status', { chatKey });
                if (state.chatKey !== chatKey) return;
                state.status = status;
                render();
                refreshPlanStatus();
            }
            if (action === 'plan-reveal') {
                if (!(await ctx().callGenericPopup('幕后规划会剧透：接下来排着什么事、谁会来。确定要看？', ctx().POPUP_TYPE.CONFIRM))) return;
                const chatKey = state.chatKey;
                const [p, setup] = await Promise.all([api('plan', { chatKey, reveal: true }), api('setup', { chatKey }).catch(() => null)]);
                if (state.chatKey !== chatKey) return;
                await ctx().callGenericPopup(planRevealHtml(p, escapeHtml, setup?.confirmed?.data?.时间), ctx().POPUP_TYPE.TEXT, '', { wide: true, allowVerticalScrolling: true });
            }
            if (action === 'toggle' && state.status) {
                await changeWindowEnabled(!state.status.enabled, body => api('enabled', body), body => api('status', body));
            }
        } catch (error) { state.note = failureView(error, '面板操作').text; }
        render();
    });
    panel.addEventListener('change', async event => {
        if (event.target?.dataset?.role === 'preview-who') state.previewSelection = (state.previewSelection ?? 0) + 1;
        const progressIndex = event.target?.dataset?.intimateProgress;
        if (progressIndex !== undefined) {
            const chatKey = state.chatKey;
            try {
                const value = await api('content', { chatKey, action: 'progress', index: Number(progressIndex), value: event.target.value });
                if (state.chatKey !== chatKey) return;
                state.content = { ...value, chatKey }; render(); refreshPlanStatus();
            } catch (error) { globalThis.toastr?.error(error.message); await refreshContent().catch(() => {}); }
            return;
        }
        const contentOpt = event.target?.dataset?.content, adultIndex = event.target?.dataset?.contentAdult;
        if (contentOpt || adultIndex !== undefined) {
            const chatKey = state.chatKey;
            try {
                const body = contentOpt === 'pack' || contentOpt === 'global-pack' ? { action: 'select', id: event.target.value, global: contentOpt === 'global-pack' }
                    : { action: 'settings', ...(adultIndex !== undefined ? { adult: { index: Number(adultIndex), value: event.target.checked } } : { [contentOpt]: event.target.value }) };
                const value = await api('content', { chatKey, ...body });
                if (state.chatKey !== chatKey) return;
                state.content = { ...value, chatKey }; render(); refreshPlanStatus();
            } catch (error) { globalThis.toastr?.error(error.message); await refreshContent().catch(() => {}); }
            return;
        }
        const opt = event.target?.dataset?.opt;
        if (!opt) return;
        if (opt === 'playMode') {
            try { const t=await api('tuning',{set:'play.mode',value:event.target.value}); state.globalPlay=t.knobs.find(k=>k.path==='play.mode')?.value; await refreshContent(); await refreshPlanStatus(); render(); }
            catch(error){globalThis.toastr?.error(error.message);render();} return;
        }
        if (opt === 'windowConnected') {
            try {
                if (!state.chatKey) { if (event.target.checked) await join(); }
                else await changeWindowEnabled(event.target.checked, body => api('enabled', body), body => api('status', body));
            } catch (error) { state.note = failureView(error, '面板操作').text; }
            render(); return;
        }
        if (opt === 'dailyBudget') {
            try { const t = await api('tuning', { set: 'extractor.dailyBudgetUsd', value: Number(event.target.value) }); state.dailyBudget = t.knobs.find(k => k.path === 'extractor.dailyBudgetUsd')?.value; if (state.chatKey) await refreshPlan(); }
            catch (error) { globalThis.toastr?.error(error.message); }
            render(); return;
        }
        if (opt === 'pack') {
            try { state.pack = await api('pack', { chatKey: state.chatKey, set: event.target.value }); } catch (error) { state.note = failureView(error, '设置保存').text; }
            render();
            return;
        }
        if (opt === 'handoffAuto') {
            try { state.handoffUi = await api('handoff-ui', { action: 'auto', on: event.target.checked, chatKey: state.chatKey }); }
            catch (error) { state.note = failureView(error, '设置保存').text; }
        } else if (opt === 'awayMode') {
            try { state.absence = await api('absence', { chatKey: state.chatKey, mode: event.target.value }); }
            catch (error) { state.note = failureView(error, '设置保存').text; }
        } else if (opt === 'absencePaused') {
            if (event.target.checked) resetRequestChoice();
            try {
                state.absence = await api('absence', { chatKey: state.chatKey, paused: event.target.checked });
                if (!state.absence?.paused) refreshRequestChoices();
            }
            catch (error) { state.note = failureView(error, '设置保存').text; }
        } else if (opt === 'testSlot') {
            try {
                await api('options', { chatKey: state.chatKey, testSlot: event.target.checked });
                state.status = await api('status', { chatKey: state.chatKey });
            } catch (error) { state.note = failureView(error, '设置保存').text; }
        } else {
            settings()[opt] = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
            saveExtensionSettings();
            if (opt === 'enabled') { clearPrompts(); changeChat(); }
        }
        render();
    });
    host.append(panel);
    if (typeof MutationObserver === 'function') watchAutoRecoveryDrawer(drawer, host.closest('.drawer-content'));
    const form = document.querySelector('#form_sheld');
    if (form && !document.querySelector('#rpe_door')) {
        const door = document.createElement('div');
        door.id = 'rpe_door';
        door.style.cssText = 'margin:.25em 0;overflow-wrap:anywhere;';
        const style = document.createElement('style');
        // 门那一行（D-175）：一人一条，名字和理由一行（亮着的那条全显示，其余超长截断），按钮横排、窄屏自动换行
        style.textContent = '#rpe_door{font-size:.9em}#rpe_door .rpe-door-title{opacity:.8;margin-bottom:.15em}#rpe_door .rpe-door-reason{margin-left:.5em;color:var(--SmartThemeQuoteColor,#f90);font-weight:bold}#rpe_door .rpe-door-list{display:flex;flex-direction:column;gap:.2em}#rpe_door .rpe-door-item{display:flex;flex-wrap:wrap;align-items:center;gap:.25em;padding:.15em .35em;opacity:.7;border:1px solid var(--SmartThemeBorderColor,#888);border-radius:.3em}#rpe_door .rpe-door-item.rpe-door-lit{opacity:1;border-color:var(--SmartThemeQuoteColor,#f90)}#rpe_door .rpe-door-who{flex:1 1 12em;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#rpe_door .rpe-door-item.rpe-door-lit .rpe-door-who{white-space:normal}#rpe_door .menu_button.rpe-door-way,#rpe_door .menu_button.rpe-door-cancel{display:inline-flex;width:auto;flex:0 0 auto;margin:0;padding:.1em .5em;font-size:.9em;white-space:nowrap}';
        document.head.append(style);
        form.insertBefore(door, document.querySelector('#send_form') ?? form.firstChild);
    }
    // 路标卡（T074）：和门同一处插入（#send_form 前）、同一套样式类；只多一个小按钮的条
    if (form && !document.querySelector('#rpe_guide')) {
        const guide = document.createElement('div');
        guide.id = 'rpe_guide';
        guide.style.cssText = 'margin:.25em 0;overflow-wrap:anywhere;font-size:.9em;';
        const style = document.createElement('style');
        style.textContent = '#rpe_guide .rpe-guide-bar{display:flex;justify-content:flex-end}#rpe_guide .menu_button{display:inline-flex;width:auto;flex:0 0 auto;margin:0;padding:.1em .6em;font-size:.9em;white-space:nowrap}#rpe_guide .rpe-door-title{opacity:.8;margin-bottom:.15em}#rpe_guide .rpe-door-list{display:flex;flex-direction:column;gap:.2em}#rpe_guide .rpe-door-item{display:flex;flex-wrap:wrap;align-items:center;gap:.25em;padding:.15em .35em;border:1px solid var(--SmartThemeBorderColor,#888);border-radius:.3em;opacity:.8}#rpe_guide .rpe-door-item.rpe-door-lit{opacity:1;border-color:var(--SmartThemeQuoteColor,#f90)}#rpe_guide .rpe-door-who{flex:1 1 12em;min-width:0}';
        document.head.append(style);
        form.insertBefore(guide, document.querySelector('#rpe_door') ?? document.querySelector('#send_form') ?? form.firstChild);
    }
    mountRequestChoicePanel(document);
    contactPanel?.mount();
    render();
}

// ---------- 导入开局包（_dev/开局包格式-20261017.md，用户 10/17：一键导入一整局）----------
// 后台读清单、把卡／书／局预设的文本交过来、素材包复制进它的目录；这里拿着酒馆的请求头把卡和书导进 ST、user 卡建成人设、建群、
// 开群聊留在场的开场白、接入窗口、套局预设、绑窗口书、选 ST 预设。ST 里已有的同名卡和书默认不动（勾了"覆盖"才用包里的，覆盖前后台先备份原件）。
// 每一步失败停在那一步报出来，导进去的留着（重来会跳过已有的）。
let stPersonas = null, stWorldInfoMod = null, stPowerUser = null;
import('../../../personas.js').then(m => { stPersonas = m; }).catch(() => {});
import('../../../world-info.js').then(m => { stWorldInfoMod = m; }).catch(() => {});
import('../../../power-user.js').then(m => { stPowerUser = m; }).catch(() => {});
const stHeaders = () => { const h = { ...ctx().getRequestHeaders() }; delete h['Content-Type']; delete h['content-type']; return h; };
async function stUpload(route, filename, blobOrText, extra = {}) {
    const fd = new FormData();
    fd.append('avatar', blobOrText instanceof Blob ? new File([blobOrText], filename, { type: blobOrText.type || 'image/png' }) : new File([blobOrText], filename, { type: 'application/json' }));
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    const res = await fetch(route, { method: 'POST', headers: stHeaders(), body: fd });
    if (!res.ok) throw new Error(`${route} ${res.status}：${(await res.text()).slice(0, 120)}`);
    return res.json().catch(() => ({}));
}
async function stJson(route, body, timeout) {
    const res = await fetch(route, { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body),
        ...(timeout == null ? {} : { signal: AbortSignal.timeout(timeout) }) });
    if (!res.ok) throw new Error(`${route} ${res.status}：${(await res.text()).slice(0, 120)}`);
    return res.json().catch(() => ({}));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const stWorldNames = () => (Array.isArray(stWorldInfoMod?.world_names) ? stWorldInfoMod.world_names : []);
// 这一包和 ST 里现有的撞了哪些：卡按名字、书按名字
function packConflicts(r) {
    const have = new Set((ctx().characters ?? []).map(ch => ch.name));
    const books = new Set(stWorldNames());
    return { cards: r.cards.filter(x => have.has(x.name)).map(x => x.name), books: r.books.filter(b => books.has(b.name)).map(b => b.name) };
}
export async function uploadOpeningZip(file, send, progress = () => {}) {
    if (!/\.zip$/i.test(file.name)) throw new Error('只认 .zip；rar、7z 请先转成 zip');
    const chunkSize = 4 * 1024 * 1024, total = Math.ceil(file.size / chunkSize), id = crypto.randomUUID();
    if (!total) throw new Error('压缩包是空的');
    try {
        let result;
        for (let index = 0; index < total; index++) {
            const bytes = new Uint8Array(await file.slice(index * chunkSize, (index + 1) * chunkSize).arrayBuffer());
            let binary = ''; for (let at = 0; at < bytes.length; at += 32768) binary += String.fromCharCode(...bytes.subarray(at, at + 32768));
            progress(index + 1, total); result = await send('opening-pack-upload', { id, index, total, name: file.name, data: btoa(binary) }, 180000);
        }
        return result.path;
    } catch (e) { try { await send('opening-pack-upload', { id, abort: true }); } catch {} throw e; }
}
async function openMaterialPack() {
    const c = ctx(), chatKey = state.chatKey;
    if (!chatKey) return;
    const box = document.createElement('div');
    box.style.textAlign = 'left';
    box.innerHTML = `<h3>导入素材包</h3>
        <label><input type="radio" name="rpe-material-source" value="zip" checked>选 zip</label>
        <div><input type="file" data-f="zip" accept=".zip" hidden><button class="menu_button" type="button" data-p="zip" style="width:auto;white-space:nowrap" title="打开系统文件选择器，建议选下载的zip。">选压缩包</button></div>
        <label><input type="radio" name="rpe-material-source" value="git">贴 git 地址</label>
        <div style="display:flex;gap:.4em"><input class="text_pole" data-f="git" placeholder="https://… 仓库地址"><button class="menu_button" type="button" data-p="git" style="width:auto;white-space:nowrap" title="拉取或更新素材，建议核对来源。">拉取／更新</button></div>
        <small>只认 zip 或无账号密码的 HTTPS git 地址。先预览，再确认导入。</small>
        <p data-f="progress" role="status"></p><div data-f="preview"></div>`;
    const preview = box.querySelector('[data-f="preview"]'), progress = box.querySelector('[data-f="progress"]');
    let looked = null, busy = false;
    const lock = value => { busy = value; for (const el of box.querySelectorAll('button,input')) el.disabled = value; };
    const show = async source => {
        looked = null;
        const r = await api('material-pack', { chatKey, path: source });
        if (r.choices) {
            preview.innerHTML = '<p>找到几份素材包，请选一份：</p>' + r.choices.map(x => `<button class="menu_button" type="button" data-p="choose" data-path="${escapeHtml(x.path)}" title="预览这份素材，建议核对内容。">${escapeHtml(x.name)}</button>`).join('');
            return;
        }
        looked = r;
        preview.innerHTML = `<h4>${escapeHtml(r.name)}</h4><ul>${r.checks.map(x => `<li>${escapeHtml(x.file)} ${x.ok === true ? '✓' : x.ok === false ? '✗' : '—'} ${escapeHtml(x.why)}</li>`).join('')}</ul>
            ${r.exists ? '<p>后台已有同名素材包，导入时会再问是否覆盖。</p>' : ''}
            <label><input type="checkbox" data-f="use" checked>给这一局用</label>
            <button class="menu_button" type="button" data-p="go" style="width:auto;white-space:nowrap" title="复制到后台素材目录，建议核对后导入。">导入</button>`;
    };
    const run = async work => {
        if (busy) return;
        lock(true);
        try { await work(); } catch (e) { progress.textContent = e.message; }
        finally { lock(false); }
    };
    box.querySelector('[data-f="zip"]').addEventListener('change', event => {
        const file = event.target.files?.[0]; if (!file) return;
        run(async () => {
            looked = null; preview.innerHTML = ''; box.querySelector('[value="zip"]').checked = true;
            const source = await uploadOpeningZip(file, (_route, data, timeout) => api('material-pack-upload', data, timeout), (i, n) => { progress.textContent = `上传中 ${i}/${n}`; });
            progress.textContent = '上传完成'; await show(source);
        });
        event.target.value = '';
    });
    box.addEventListener('click', event => {
        const action = event.target?.dataset?.p;
        if (!action || busy) return;
        if (action === 'zip') { box.querySelector('[data-f="zip"]').click(); return; }
        run(async () => {
            if (action === 'git') {
                looked = null; preview.innerHTML = ''; box.querySelector('[value="git"]').checked = true;
                progress.textContent = '正在拉取／更新……';
                const r = await api('material-pack-git', { url: box.querySelector('[data-f="git"]').value.trim() }, 190000);
                progress.textContent = r.operation === 'pull' ? '仓库更新完成' : '仓库拉取完成'; await show(r.path);
            }
            if (action === 'choose') await show(event.target.dataset.path);
            if (action === 'go' && looked) {
                if (state.chatKey !== chatKey) throw new Error('当前窗口变了，请回原窗口重新导入');
                const use = !!box.querySelector('[data-f="use"]').checked;
                const send = overwrite => api('material-pack', { chatKey, path: looked.path, go: true, use, overwrite });
                let r = await send(false);
                if (r.needsOverwrite) {
                    if (!(await c.callGenericPopup(`素材包「${escapeHtml(r.name)}」已经有了，覆盖吗？`, c.POPUP_TYPE.CONFIRM))) { progress.textContent = '没有覆盖'; return; }
                    r = await send(true);
                }
                if (state.chatKey === chatKey) { state.pack = { packs: r.packs, pack: r.pack }; render(); }
                looked = null; preview.innerHTML = ''; progress.textContent = `素材包「${r.name}」导入了${r.pack === r.name ? '，这一局已选用' : ''}。`;
            }
        });
    });
    await c.callGenericPopup(box, c.POPUP_TYPE.TEXT, '', { wide: true, allowVerticalScrolling: true, okButton: '关闭' });
}
async function openOpeningPack() {
    const c = ctx();
    const box = document.createElement('div');
    box.style.textAlign = 'left';
    box.innerHTML = `<h3>导入开局包</h3>
        <p><small>先选来源，再看一眼、核对并导入；会新建群、接入并套局预设，原窗口不套。</small></p>
        <label><input type="radio" name="rpe-opening-source" value="zip" checked>选压缩包（推荐）</label>
        <div><input type="file" data-f="zip" accept=".zip" hidden><button class="menu_button" data-p="zip" type="button" style="width:auto;white-space:nowrap" title="打开系统文件选择器，建议选下载的zip。">选压缩包</button><small style="display:block">QQ、微信里收到的，先点“保存到手机”或“用其他应用打开”存到下载里再选。只认 .zip；rar、7z 请先转成 zip。</small></div>
        <label><input type="radio" name="rpe-opening-source" value="git">贴 git 地址</label>
        <div style="display:flex;gap:.4em"><input class="text_pole" data-f="git" placeholder="https://… 仓库地址" style="flex:1"><button class="menu_button" data-p="git" type="button" style="width:auto;white-space:nowrap" title="拉取或更新仓库，建议先核对来源。">拉取／更新</button></div>
        <details><summary>本机文件夹（电脑进阶）</summary><label><input type="radio" name="rpe-opening-source" value="folder">本机文件夹</label><div style="display:flex;gap:.4em"><input class="text_pole" data-f="path" placeholder="局包所在的文件夹" style="flex:1" value="${escapeHtml(settings().lastOpeningPack ?? '')}"><button class="menu_button" data-p="check" type="button" style="white-space:nowrap" title="预览开局包资源，建议导入前先核对。">看一眼</button></div></details>
        <small data-f="source-progress"></small>
        <div data-f="preview" style="margin-top:.6em"></div>`;
    const preview = box.querySelector('[data-f="preview"]');
    let looked = null, pathIn = '';
    box.querySelector('[data-f="zip"]').addEventListener('change', async event => {
        const file = event.target.files?.[0]; if (!file) return;
        box.querySelector('[value="zip"]').checked = true; looked = null; preview.innerHTML = '';
        try { pathIn = await uploadOpeningZip(file, api, (i,n) => { box.querySelector('[data-f="source-progress"]').textContent = `上传中 ${i}/${n}`; }); box.querySelector('[data-f="source-progress"]').textContent = '上传完成'; box.querySelector('[data-p="check"]').click(); }
        catch(e) { preview.textContent = e.message; }
    });
    box.addEventListener('click', async event => {
        const act = event.target?.dataset?.p;
        if (!act) return;
        try {
            if (act === 'zip') { box.querySelector('[data-f="zip"]').click(); return; }
            if (act === 'git') {
                box.querySelector('[value="git"]').checked = true; looked = null; preview.innerHTML = '';
                box.querySelector('[data-f="source-progress"]').textContent = '正在拉取／更新……';
                const source = await api('opening-pack-git', { url: box.querySelector('[data-f="git"]').value.trim() }, 190000);
                pathIn = source.path; box.querySelector('[data-f="source-progress"]').textContent = source.operation === 'pull' ? '仓库更新完成' : '仓库拉取完成';
            }
            if (act === 'choose') pathIn = event.target.dataset.path;
            if (['check', 'git', 'choose'].includes(act)) {
                if (act === 'check' && box.querySelector('[name="rpe-opening-source"]:checked').value === 'folder') pathIn = box.querySelector('[data-f="path"]').value.trim();
                looked = null;
                preview.innerHTML = '<small>在看……</small>';
                looked = await api('opening-pack', { path: pathIn }, 60000);
                if (looked.choices) { preview.innerHTML = '<p>包里有多份开局包，请选一份：</p>' + looked.choices.map(x=>`<button class="menu_button" type="button" data-p="choose" data-path="${escapeHtml(x.path)}" title="选择这份开局包，建议核对名称。">${escapeHtml(x.name)}</button>`).join(''); looked = null; return; }
                if (box.querySelector('[name="rpe-opening-source"]:checked').value === 'folder') { settings().lastOpeningPack = pathIn; saveExtensionSettings(); }
                const clash = packConflicts(looked);
                const li = s => `<li>${s}</li>`;
                preview.innerHTML = `<p><b>${escapeHtml(looked.manifest.名)}</b>（群名：${escapeHtml(looked.manifest.群名)}）</p><ul>
                    ${li(`卡 ${looked.cards.length} 张${looked.user ? `；user 卡「${escapeHtml(looked.user.name)}」建成人设、不进群` : '；没有 user 卡（用你现在的人设）'}`)}
                    ${li(`开场白 ${looked.manifest.开场在场.length} 段（按这个顺序拼成开场）：${escapeHtml(looked.manifest.开场在场.join('、'))}`)}
                    ${li(`开场时和你在同一处的（只有这几位不静音；后台把没静音的当成在场。别处那几段开场白他们看不见）：<br>${looked.manifest.开场在场.map(n => `<label class="checkbox_label" style="display:inline-flex;margin-right:.8em"><input type="checkbox" data-together="${escapeHtml(n)}"${(looked.manifest.同场写了 ? looked.manifest.同场.includes(n) : true) ? ' checked' : ''}> ${escapeHtml(n)}</label>`).join('')}${looked.manifest.同场写了 ? '' : '<br><small>包里没写同场：默认全勾，只留跟你在一处的</small>'}`)}
                    ${li(`世界书 ${looked.books.length} 本：${looked.books.map(b => `${escapeHtml(b.name)}（${b.entries} 条，绑${b.bind}）`).join('；') || '无'}`)}
                    ${li(looked.preset ? `局预设「${escapeHtml(looked.preset.name)}」：名册 ${looked.preset.people} 人${looked.preset.setup ? '、开局单' : ''}${looked.preset.relations ? '、关系表' : ''}${looked.preset.pack ? `、素材包 ${escapeHtml(looked.preset.pack)}` : ''}` : '没有局预设')}
                    ${li(looked.pack ? `素材包「${escapeHtml(looked.pack.name)}」：${looked.pack.checks.map(x => `${escapeHtml(x.file)} ${x.ok === true ? '✓' : x.ok === false ? '✗' : '—'}${x.why ? ` ${escapeHtml(x.why)}` : ''}`).join('；')}` : '没有素材包')}
                    ${li(looked.stPreset ? `ST 预设：${escapeHtml(looked.stPreset.name)}` : 'ST 预设：用当前的')}</ul>
                    ${clash.cards.length || clash.books.length ? `<p>你的 ST 里已经有同名的：${clash.cards.length ? `卡 ${clash.cards.map(escapeHtml).join('、')}` : ''}${clash.cards.length && clash.books.length ? '；' : ''}${clash.books.length ? `书 ${clash.books.map(escapeHtml).join('、')}` : ''}。默认用你 ST 里现在那份，不动。</p>
                        <label class="checkbox_label"><input type="checkbox" data-f="overwrite"> 用包里的覆盖这几份（原件先备份到后台的 backups）</label>` : ''}
                    ${looked.warnings.length ? `<p style="color:var(--SmartThemeQuoteColor,#f90)">${looked.warnings.map(escapeHtml).join('<br>')}</p>` : ''}
                    <small>局预设文件夹里的“窗口书”“剧情种子书”“开场.txt”是给没装本系统的人用的，导入时不读。</small>
                    <button class="menu_button" data-p="go" type="button" style="width:auto;white-space:nowrap" title="导资源并建新群，建议确认清单后点。">就这样，导进来并开局</button>`;
            }
            if (act === 'go') {
                if (!looked) return;
                event.target.disabled = true;
                const overwrite = !!box.querySelector('[data-f="overwrite"]')?.checked;
                const together = [...box.querySelectorAll('[data-together]')].filter(x => x.checked).map(x => x.dataset.together);
                preview.insertAdjacentHTML('beforeend', '<div data-f="log" style="margin-top:.5em;font-family:monospace;white-space:pre-wrap"></div>');
                const logEl = preview.querySelector('[data-f="log"]');
                const say = s => { logEl.textContent += `${s}\n`; };
                await importOpeningPack(pathIn, say, { overwrite, together });
            }
        } catch (error) { preview.insertAdjacentHTML('beforeend', `<p style="color:#e55">${escapeHtml(error.message)}</p>`); }
    });
    await c.callGenericPopup(box, c.POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true, okButton: '关闭' });
}
// user 卡 → 人设（不经 ST 的"卡转人设"：那条路描述里有 {{user}} 会弹窗问要不要对调）。已有同名人设就只选中，不改描述
async function personaFrom(cardText, say) {
    const j = JSON.parse(cardText), d = j?.data ?? j;
    const name = String(d?.name ?? j?.name ?? '').trim(), description = String(d?.description ?? j?.description ?? '');
    const pu = stPowerUser?.power_user;
    if (!name || !pu || !stPersonas?.setUserAvatar) { say(`user 卡：没建成人设（${!name ? '卡没有名字' : '页面拿不到人设模块'}），你在人设管理里自己建`); return null; }
    const key = `${name} (Persona).png`;
    if (pu.personas?.[key]) say(`user 卡：人设「${name}」已经有了，选中它（描述没动）`);
    else {
        const img = await fetch('img/user-default.png').then(r => r.blob());
        await stUpload('/api/avatars/upload', 'avatar.png', img, { overwrite_name: key });
        pu.personas[key] = name;
        pu.persona_descriptions[key] = { description, position: 0, depth: 2, role: 0, lorebook: '', title: '' };
        ctx().saveSettingsDebounced();
        await stPersonas.getUserAvatars?.(true, key);
        say(`user 卡：建成人设「${name}」`);
    }
    await stPersonas.setUserAvatar(key, { toastPersonaNameChange: false });
    return key;
}
const OPENING_SAVE_ERROR = '聊天没存上（ST 说完整性校验失败）。群已经建了，卡和书没动。请关掉这个群重新导一次，或者告诉 Claude。';
function openingMessageStamp(messages) {
    return JSON.stringify(messages.map(m => [!!m.is_user, !!m.is_system, m.name ?? '', m.mes ?? '', m.original_avatar ?? '', m.send_date ?? '']));
}
function openingGroupIsCurrent(group) {
    const c = ctx();
    return String(c.groupId) === String(group.id) && String(c.chatId) === String(group.chat_id);
}
function openingDiagnosticHash(value) {
    let hash = 2166136261;
    for (const ch of String(value ?? '')) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
    return (hash >>> 0).toString(16).padStart(8, '0');
}
function openingSaveFailure(code, details = {}) {
    const error = new Error(OPENING_SAVE_ERROR);
    error.openingDiagnostic = `${code} ${JSON.stringify(details)}`;
    console.warn('开局保存核验', error.openingDiagnostic);
    return error;
}
// ST getGroupChat 在所有开场白追加、首次 saveGroupChat 和元数据安装之后发 CHAT_CHANGED。
// 先订阅再开窗/重载，不拿“已经有三条”当成 24 人群初始化完成。
async function openingChatReady(group, open) {
    const c = ctx(), event = c.eventTypes.CHAT_CHANGED;
    let handler, timer;
    try {
        const ready = new Promise((resolve, reject) => {
            handler = () => { if (openingGroupIsCurrent(group)) resolve(); };
            c.eventSource.on(event, handler);
            timer = setTimeout(() => reject(new Error(OPENING_SAVE_ERROR)), 60000);
        });
        await Promise.all([ready, Promise.resolve().then(open)]);
    } finally {
        clearTimeout(timer);
        c.eventSource.removeListener(event, handler);
    }
}
async function readOpeningChat(group) {
    if (!openingGroupIsCurrent(group)) throw openingSaveFailure('WINDOW_MISMATCH');
    let rows;
    try { rows = await stJson('/api/chats/group/get', { id: group.chat_id }); }
    catch { throw openingSaveFailure('READ_FAILED'); }
    if (!Array.isArray(rows) || !rows[0]?.chat_metadata) throw openingSaveFailure('READ_FORMAT');
    return { metadata: rows[0].chat_metadata, messages: rows.slice(1) };
}
async function verifyOpeningChat(group, expected, { metadata = true, allowMissingIntegrity = false } = {}) {
    const disk = await readOpeningChat(group);
    if (!openingGroupIsCurrent(group)) throw openingSaveFailure('WINDOW_MISMATCH');
    const diskStamp = openingMessageStamp(disk.messages), memoryStamp = openingMessageStamp(ctx().chat);
    if (diskStamp !== expected || memoryStamp !== expected) throw openingSaveFailure('MESSAGE_MISMATCH', { diskCount: disk.messages.length, memoryCount: ctx().chat.length, disk: openingDiagnosticHash(diskStamp), memory: openingDiagnosticHash(memoryStamp), expected: openingDiagnosticHash(expected) });
    const integrityMatches = (allowMissingIntegrity && !disk.metadata.integrity) || disk.metadata.integrity === ctx().chatMetadata?.integrity;
    if (metadata && !integrityMatches) throw openingSaveFailure('INTEGRITY_MISMATCH', { disk: openingDiagnosticHash(disk.metadata.integrity), memory: openingDiagnosticHash(ctx().chatMetadata?.integrity) });
    if (metadata && disk.metadata.rp_emergence?.chatKey !== ctx().chatMetadata?.rp_emergence?.chatKey) throw openingSaveFailure('CHAT_KEY_MISMATCH', { disk: openingDiagnosticHash(disk.metadata.rp_emergence?.chatKey), memory: openingDiagnosticHash(ctx().chatMetadata?.rp_emergence?.chatKey) });
    return disk;
}
async function prepareOpeningChat(group, present, open) {
    await openingChatReady(group, open);
    // 完成事件保证首次保存已返回；再核对静止的一整份消息，处理事件订阅者继续追加的情况。
    let stable = '', since = Date.now();
    const deadline = Date.now() + 60000;
    for (;;) {
        if (!openingGroupIsCurrent(group) || Date.now() >= deadline) throw new Error(OPENING_SAVE_ERROR);
        const stamp = openingMessageStamp(ctx().chat);
        if (stamp !== stable || stGroups?.is_group_generating) { stable = stamp; since = Date.now(); }
        if (Date.now() - since >= 400) break;
        await sleep(100);
    }
    await verifyOpeningChat(group, stable, { metadata: false });
    // ST 1.16 首次保存发生在 updateChatMetadata 前；用官方重载安装磁盘元数据，绝不改 slug 或 force。
    await openingChatReady(group, () => ctx().reloadCurrentChat());
    await verifyOpeningChat(group, stable, { allowMissingIntegrity: true });
    const keep = new Set(present), now = ctx();
    if (!openingGroupIsCurrent(group) || !localTarget(now)) throw windowRejected();
    const kept = now.chat.filter(m => m.is_user || keep.has(m.name));
    now.chat.splice(0, now.chat.length, ...kept);
    const expected = openingMessageStamp(kept);
    await now.saveChat();
    await verifyOpeningChat(group, expected);
    await openingChatReady(group, () => ctx().reloadCurrentChat());
    await verifyOpeningChat(group, expected);
    return kept;
}
async function importOpeningPack(pathIn, say, { overwrite = false, together = null } = {}) {
    const c = ctx();
    state.importingPack = true;
    try {
        const peek = await api('opening-pack', { path: pathIn }, 60000);
        const clash = packConflicts(peek);
        const byNameNow = new Map((c.characters ?? []).map(ch => [ch.name, ch]));
        const backup = overwrite ? { cards: clash.cards.map(n => byNameNow.get(n)?.avatar).filter(Boolean), books: clash.books } : null;
        const r = await api('opening-pack', { path: pathIn, go: true, ...(backup ? { backup } : {}) }, 180000);
        say(`读到：${r.manifest.名}；${r.pack ? (r.pack.installed?.skipped ? `素材包「${r.pack.name}」后台已经有，没动` : `素材包复制到后台「${r.pack.name}」`) : '没有素材包'}${r.backedUp ? `；覆盖前备份在 ${r.backedUp}` : ''}`);
        // 1. 卡：已有同名的默认跳过；勾了覆盖就按原文件名盖掉（ST 的 preserved_name）
        let imported = 0, replaced = 0;
        const skipped = [];
        for (const card of r.cards) {
            const old = byNameNow.get(card.name);
            if (old && !overwrite) { skipped.push(card.name); continue; }
            await stUpload('/api/characters/import', card.file, card.text, { file_type: 'json', ...(old ? { preserved_name: old.avatar } : {}) });
            if (old) replaced++; else imported++;
        }
        await c.getCharacters();
        say(`卡：新导 ${imported} 张${replaced ? `，覆盖 ${replaced} 张` : ''}${skipped.length ? `，已有的没动 ${skipped.length} 张（${skipped.slice(0, 6).join('、')}${skipped.length > 6 ? '…' : ''}）` : ''}`);
        const have = () => new Map((ctx().characters ?? []).map(ch => [ch.name, ch]));
        const byName = have();
        const missing = r.cards.filter(x => !byName.has(x.name)).map(x => x.name);
        if (missing.length) throw new Error(`这几张卡导完 ST 里找不到：${missing.join('、')}`);
        // 2. 世界书：已有同名的默认跳过
        const booksHave = new Set(stWorldNames());
        let booksIn = 0;
        for (const b of r.books) { if (booksHave.has(b.name) && !overwrite) continue; await stUpload('/api/worldinfo/import', b.file, b.text); booksIn++; }
        try { await stWorldInfoMod?.updateWorldInfoList?.(); } catch {}
        if (r.books.length) say(`世界书：导了 ${booksIn} 本${r.books.length - booksIn ? `，已有的没动 ${r.books.length - booksIn} 本` : ''}`);
        // 3. user 卡 → 人设
        const personaKey = r.user ? await personaFrom(r.user.text, say) : null;
        // 4. 建群：开场白那几位按顺序排前面（ST 按成员顺序放开场白），其余在后；只有同场的不静音（自动进离场开着时，接入后扩展会把回复方式改成手动）
        const present = r.manifest.开场在场.filter(n => byName.has(n));
        const others = r.cards.map(x => x.name).filter(n => !present.includes(n) && byName.has(n));
        const members = [...present, ...others].map(n => byName.get(n).avatar);
        const near = (Array.isArray(together) ? together : r.manifest.同场写了 ? r.manifest.同场 : present).filter(n => byName.has(n));
        const disabled = [...present, ...others].filter(n => !near.includes(n)).map(n => byName.get(n).avatar);
        const group = await stJson('/api/groups/create', { name: r.manifest.群名, members, disabled_members: disabled, activation_strategy: 0, generation_mode: 0, allow_self_responses: false });
        await c.getCharacters();
        await sleep(600);
        say(`群「${r.manifest.群名}」建好：${members.length} 人；同场不静音 ${near.length} 人（${near.join('、')}），其余 ${disabled.length} 人静音`);
        // 5. 开群聊：ST 按成员顺序放每张卡的开场白；不在场的（还有在场名单外的）那几条删掉
        const el = document.querySelector(`.group_select[data-grid="${group.id}"]`);
        if (!el) throw new Error('群建好了但列表里还没出现：刷新页面后点进群、在面板里接入、再套局预设');
        const kept = await prepareOpeningChat(group, present, () => el.click());
        say(`开场白：留了 ${kept.length} 条（${[...new Set(kept.map(m => m.name))].join('、')}）`);
        // 同场的人从同场那几段开场白起才看得见（别处那几段——春和堂、客院——他们不在）：上下文隔离扩展记的在场区间
        const firstNear = kept.findIndex(m => near.includes(m.name));
        const isolateNear = async () => { for (const n of near) { const ch=byName.get(n); if(ch) await writeST(() => { if (!openingGroupIsCurrent(group)) throw windowRejected(); return openSegment(ctx(),{avatar:ch.avatar,name:ch.name,at:firstNear}); }); } };
        const isolated = () => near.every(n => { const av = byName.get(n)?.avatar; return (ctx().chatMetadata?.contextIsolation?.anchors?.[av]?.segments??[]).some(s=>s.from===firstNear&&s.to==null); });
        if (firstNear > 0 && near.length) {
            await isolateNear();
            await ctx().saveMetadata();
            await verifyOpeningChat(group, openingMessageStamp(kept));
            say(`在场区间：${near.join('、')} 从第 ${firstNear} 条起`);
        }
        if (personaKey) {
            try { await stPersonas.setUserAvatar(personaKey, { toastPersonaNameChange: false }); await writeST(() => { if (openingGroupIsCurrent(group)) return stPersonas.setPersonaLockState?.(true, 'chat'); }); } catch {}
            await ctx().saveMetadata();
        }
        await verifyOpeningChat(group, openingMessageStamp(kept));
        // 6. 接入这个窗口；局预设、窗口书、ST 预设
        await join();
        for (let i = 0; i < 20 && !state.chatKey; i++) await sleep(300);
        if (!state.chatKey) throw new Error('接入没成：在面板“设置”勾选“本窗口接入”，再在“局预设”里套上');
        await verifyOpeningChat(group, openingMessageStamp(kept));
        if (r.preset) {
            await api('preset', { import: r.preset.data });
            const a = await api('preset', { chatKey: state.chatKey, apply: r.preset.name });
            for (const warning of a.applied.warnings ?? []) say(warning);
            say(`局预设「${r.preset.name}」套上了：名册 ${a.applied.people} 人${a.applied.setup ? '、开局单' : ''}${a.applied.relations ? '、关系表' : ''}${a.applied.pack ? `、素材包 ${a.applied.pack}` : ''}`);
        }
        const chatBook = r.books.find(b => b.bind === '窗口');
        if (chatBook && openingGroupIsCurrent(group) && localTarget()) { ctx().chatMetadata.world_info = chatBook.name; await ctx().saveMetadata(); await verifyOpeningChat(group, openingMessageStamp(kept)); say(`窗口书：绑了「${chatBook.name}」`); }
        for (const b of r.books.filter(x => x.bind === '全局')) { try { await ctx().executeSlashCommandsWithOptions(`/world ${b.name}`); say(`全局书：开了「${b.name}」`); } catch {} }
        if (r.stPreset) { try { await stJson('/api/presets/save', { name: r.stPreset.name, preset: JSON.parse(r.stPreset.text), apiId: 'openai' }); await ctx().executeSlashCommandsWithOptions(`/preset ${r.stPreset.name}`); say(`ST 预设：${r.stPreset.name}`); } catch (error) { say(`ST 预设没选上：${error.message}`); } }
        // 在场区间再核一遍（中间几次存元数据有没有把它盖掉）：没有就补记
        if (firstNear > 0 && near.length && !isolated()) {
            await isolateNear();
            await ctx().saveMetadata();
            say(isolated() ? '在场区间：补记上了' : '在场区间：没记上，请点核对在场');
        }
        await verifyOpeningChat(group, openingMessageStamp(kept));
        await syncNow(true).catch(() => {});
        await autoPeek().catch(() => {});
        await Promise.all([api('pack', { chatKey: state.chatKey }).then(p => { state.pack = p; }), api('absence', { chatKey: state.chatKey }).then(a => { state.absence = a; })]).catch(() => {});
        render();
        await verifyOpeningChat(group, openingMessageStamp(kept));
        say(`进离场：${auto.on===true?'已开启':auto.on===false?'后台关着':'尚未确认'}；群回复方式：${Number(currentGroup(ctx())?.activation_strategy)===MANUAL_STRATEGY?'手动':'未改成手动'}。`);
        say('开局好了：第一份规划后台自动排。你说第一句。');
        globalThis.toastr?.success('开局包导好了，你说第一句。', 'RP：幕后', { timeOut: 10000 });
    } catch (error) {
        if (error.openingDiagnostic) say(`保存核验诊断：${error.openingDiagnostic}`);
        throw error;
    } finally { state.importingPack = false; }
}

// ---------- 自动进离场与调度（方案 自动进离场与调度，D-201；后台 core/auto.mjs，1c）----------
// 后台的"自动进离场"开着（面板调参那一组）：① 这个群的回复方式改成"手动"——ST 自己不叫人，原来的记下、关了改回去；
// ② 你发一句、某人答完，问后台"谁接"，按单子一次叫一个（叫完群聊收尾又问一次，直到没人该说）；③ 后台说该叩门了：拉进群、开区间、
// 让他自己写那一条（发消息、打电话的带 rp_vis，同屋人看不见）；④ 候着的那一个画快捷按钮（接／让他进来／不理）；⑤ 谁走了、谁作废了：关区间、静音。
// 关着就全照旧：门那一行、点进场离场、旁白接一手。
let stScript = null, stRegex = null, stTime = null;
import('../../regex/engine.js').then(m => { stRegex = m; }).catch(() => {});
import('../../../RossAscends-mods.js').then(m => { stTime = m; }).catch(() => {});
import('../../../../script.js').then(m => { stScript = m; }).catch(() => {});
let stGroups = null;
import('../../../group-chats.js').then(m => { stGroups = m; }).catch(() => {});
const MANUAL_STRATEGY = 2;   // ST 群的 activation_strategy：0 自然 1 列表 2 手动 3 池
const auto = { on: null, unavailable: false, turnEnabled: null, buttons: true, jobs: new Map(), driving: new Set(), waiting: null, lastTurn: null, noRepeat: null, pending: new Map(), closed: new Set(), remote: new Map(), handed: false, stRound: false, sent: null, automodeTold: null };
// T165：此刻谁在场只问主件（presence.mjs presentAt）；静音只管能不能叫他发言（口径 4），在名单出口另滤。确认楼视图照旧优先。
function presentNames(c) {
    const confirmed = typeof confirmedView === 'function' ? confirmedView(c) : null;
    if (confirmed) return [c.name1, ...confirmed.roster.filter(p => confirmed.present.has(p.avatar)).map(p => p.name)].filter(Boolean);
    return [c.name1, ...members(c).filter(m => !knownAwayAt(c, m.avatar)).filter(m => !m.disabled).map(m => m.name)].filter(Boolean);
}
// 发言资格按在场区间和面板纠正判断，接受当面与远程参与。requirePresence 保留旧签名。
function knownAwayAt(c, avatar, at = c.chat.length, requirePresence = false) {
    const decision = typeof currentBoardDecision === 'function' ? currentBoardDecision(c, avatar) : null;
    if (decision) return !decision.isPresent(at);
    const anchors = typeof windowAnchors === 'function' ? windowAnchors(c) : c.chatMetadata?.contextIsolation?.anchors;
    return !presentAt(anchors, avatar, at, presenceOptions(c) ?? {});
}
// 群的回复方式：开了改成手动（记下原来的），关了改回去。改的是 ST 的群设置，记在搬迁清单
async function autoStrategy(enable, valid = () => true) {
    const c=ctx(),current=currentGroup(c),saved=settings().autoStrategy??={};
    const groups=!enable&&!settings().enabled?(c.groups??(current?[current]:[])):(current?[current]:[]);
    for(const g of groups){
        if (groupById(g.id) !== g) continue;
        const now=Number(g.activation_strategy??0);
        if(enable&&now!==MANUAL_STRATEGY){
            if(!stGroups?.editGroup)throw Error('群设置尚未准备好');
            saved[g.id]=now;saveExtensionSettings();g.activation_strategy=MANUAL_STRATEGY;
            try{await stGroups.editGroup(g.id,true,false);if(Number(g.activation_strategy)!==MANUAL_STRATEGY)throw Error('群回复方式保存后核实失败');}
            catch (error) { if (!valid()) return;
                g.activation_strategy = now;
                throw error; }
            if (!valid()) return;
            globalThis.toastr?.info('这个群的回复方式改成了"手动"：你发一句 ST 不叫人，谁接话由后台排。关掉"谁接话"或"自动进离场"会改回原来的。','RP：幕后',{timeOut:10000});
        }else if(!enable&&Object.hasOwn(saved,g.id)){
            if(now===MANUAL_STRATEGY){
                if(!stGroups?.editGroup)throw Error('群设置尚未准备好');
                g.activation_strategy=Number(saved[g.id]);
                try{await stGroups.editGroup(g.id,true,false);if(Number(g.activation_strategy)!==Number(saved[g.id]))throw Error('群回复方式恢复后核实失败');}
                catch (error) { if (!valid()) return;
                    g.activation_strategy = now;
                    throw error; }
                if (!valid()) return;
            }
            delete saved[g.id];saveExtensionSettings();
            globalThis.toastr?.info('群回复方式已核对，系统接管已关闭。','RP：幕后',{timeOut:6000});
        }
    }
}
// ST 群面板的“自动模式”开着：ST 每隔几秒自己随便叫一个人，和后台排的谁接话抢。只提醒，不替玩家关（T071）；每个群每次打开窗口至多一次
function automodeHint() {
    const g = currentGroup(ctx());
    if (!automodeHintDue({ turnEnabled: auto.turnEnabled, automode: stGroups?.is_group_automode_enabled, groupId: g?.id, told: auto.automodeTold })) return;
    auto.automodeTold = g.id;
    globalThis.toastr?.warning('这个群开着 ST 自带的“自动模式”：ST 会每隔几秒自己随便叫一个人说话，和后台排的谁接话抢。建议在群设置里关掉“自动模式”。', 'RP：幕后', { timeOut: 15000 });
}
function stopAutoRecovery() {
    if (!state.autoRecovery) return;
    clearTimeout(state.autoRecovery.timer);
    state.autoRecovery = null;
}

function invalidateAutoRecovery() {
    state.autoRecoveryRevision = (state.autoRecoveryRevision ?? 0) + 1;
    stopAutoRecovery();
}

function watchAutoRecoveryDrawer(drawer, extensionsDrawer) {
    const visible = () => getComputedStyle(drawer).display !== 'none'
        && !extensionsDrawer?.classList.contains('closedDrawer');
    let wasVisible = visible();
    const observer = new MutationObserver(() => {
        const open = visible();
        if (wasVisible && !open) stopAutoRecovery();
        wasVisible = open;
    });
    observer.observe(drawer, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
    if (extensionsDrawer) observer.observe(extensionsDrawer, { attributes: true, attributeFilter: ['class'] });
}

function scheduleAutoRecovery() {
    if (state.autoRecovery || !state.opened || state.status?.enabled === false || state.manualReconnect?.epoch === state.epoch) return;
    const { epoch } = state, origin = editOrigin();
    const task = state.autoRecovery = { timer: null, delay: 5000 };
    const current = () => state.autoRecovery === task && epoch === state.epoch && localEdit(origin)
        && settings().enabled && state.opened && state.status?.enabled !== false;
    const busy = () => state.openFlight?.epoch === epoch || state.syncFlight?.epoch === epoch || state.syncing || state.leaveWindow?.changes;
    const schedule = () => { task.timer = setTimeout(run, task.delay); };
    async function run() {
        task.timer = null;
        if (current() && auto.unavailable && !busy()) {
            task.delay = Math.min(task.delay * 2, 30000);
            const { syncOwner } = state;
            try { await autoPeek({ recovery: () => current() && !busy() && state.syncOwner === syncOwner }); }
            catch (error) {
                if (current()) console.warn('[RP：幕后] 恢复进离场未完成', error.message);
                if (state.autoRecovery === task) stopAutoRecovery();
                return;
            }
        }
        if (current() && auto.unavailable) schedule();
        else if (state.autoRecovery === task) stopAutoRecovery();
    }
    schedule();
}

// 后台确实不可用（T271）：接管着的群把回复方式还给 ST；玩家刚发的那句还没人接，就用 ST 自己的触发叫一次，叫谁由 ST 定
async function autoHandBack() {
    const c=ctx(),group=currentGroup(c),{epoch,loadedWindow}=state;
    // 改回的过程一开始群就不是手动了，同时到的第二次失败停在这里，不会把还没保存成功的原设定删掉
    if (!group || Number(group.activation_strategy)!==MANUAL_STRATEGY || !Object.hasOwn(settings().autoStrategy??{},group.id)) return;
    try {
        await autoStrategy(false);
        const now=ctx(),last=now.chat?.at(-1);
        if (Number(group.activation_strategy)===MANUAL_STRATEGY || state.epoch!==epoch || state.loadedWindow!==loadedWindow || currentGroup(now)!==group) return;
        auto.handed = true;
        // 只接玩家刚发出、还没人答过的那句（删掉回复露出来的旧话不算）
        // 框里有字不触发：ST 的触发会把它清掉；玩家发出去时 ST 自己会叫人
        if (!auto.unavailable || !last || auto.sent !== last || stGroups?.is_group_generating || state.holdTurn || globalThis.document?.querySelector('#send_textarea')?.value.trim()) return;
        auto.sent = null;
        // 等它说完：从发出触发到这一轮结束都不让后台排人
        auto.stRound = true;
        try { await now.executeSlashCommandsWithOptions('/trigger await=true'); }
        finally { auto.stRound = false; }
    } catch (error) { state.note = `群回复方式尚未恢复：${error.message}`; render(); }
}

// 后台不可用（连不上、超时、转发插件答后台没开），同 autoRequestFailed 的分类；后台答了拒绝的不算
function coreDown(error) { return error?.kind === 'network' || error?.name === 'TimeoutError' || error?.status === 503 && error.code === 'core_unavailable'; }

// 后台不可用时手动进出场事件用的名册
function offlineCast(c) {
    if (!auto.unavailable && !state.coreDown) return null;
    if (state.boardCast?.length) return state.boardCast;
    return (c.characters ?? []).filter(ch => !isCamera(ch)).map(ch => ({ avatar: ch.avatar, name: ch.name, role: '' }));
}

function autoRequestFailed(error) {
    const again = auto.unavailable;
    auto.unavailable = true;
    const handBack = () => { if (typeof autoHandBack === 'function') void autoHandBack(); };
    if (error.status === 503 && error.code === 'core_unavailable' && error.reason === 'core_offline') {
        state.backendRestart = true;
        stopAutoRecovery();
        handBack();
    } else if (error.kind === 'network' || error.name === 'TimeoutError' || error.status === 503 && error.code === 'core_unavailable') {
        scheduleAutoRecovery();
        // 单次超时先只重试；上一次失败后还没成功过又失败，才算确实不可用
        if (again) handBack();
    } else {
        stopAutoRecovery();
    }
    render();
}

// 后台整个停掉时先失败的是同步，这一轮发不出"谁接"（T271）：接管着的群按同一套分类处理
function autoSyncFailed(error) {
    // 已经记为不可用时不再计：同步里那次 peek 的失败还会经过这里，不能一次超时算成两次
    if (!auto.unavailable && (error.kind === 'network' || error.code === 'core_unavailable')
        && Object.hasOwn(settings().autoStrategy ?? {}, currentGroup(ctx())?.id)) autoRequestFailed(error);
}

// 开没开、谁候着、谁刚作废：打开窗口时问一次；关着时每条之后也问一下（便宜，纯程序），开了就立刻跟上
async function autoPeek({ onlyUndo = false, returnReply = false, round, drive = false, recovery } = {}) {
    if (!state.chatKey || !settings().enabled) return false;
    const { chatKey, epoch, synced, autoRecoveryRevision } = state, origin = editOrigin(), clock = permissionClock();
    const ticket = state.autoTicket = (state.autoTicket ?? 0) + 1;
    const current = () => autoRecoveryRevision === state.autoRecoveryRevision && epoch === state.epoch && (!recovery || recovery());
    const valid = () => current() && settings().enabled && ticket >= (state.autoAdopted?.ticket ?? 0)
        && (round ? round() : localEdit(origin) && clock === permissionClock() && synced === state.synced);
    let r = null;
    try { r = await api('turn', { chatKey, peek: true }, API_TIMEOUT, { observeIf: () => current() && localEdit(origin) }); }
    catch (error) { if (!valid()) return drive ? 'expired' : false;
        autoRequestFailed(error);
        if (onlyUndo) throw error;
        return false; }
    if (!valid()) return drive ? 'expired' : false;
    state.autoAdopted = { ticket, enabled: !!r?.enabled, synced };
    if (onlyUndo) {
        const c = ctx(), frozen = frozenBoardAvatars(c.chatMetadata);
        const undo = (r?.left ?? []).filter(l => l.action === 'undo' && (!frozen.size || !frozen.has(l.avatar || cardNamed(c, l.who)?.avatar)));
        if (!undo.length && !(r?.enabled === false && auto.on !== false)) return false;
        if (await autoApply({ ...r, left: undo, lapsed: [] }, valid) === false) {
            const error = new Error('离场撤销尚未落实');
            error.code = 'LEAVE_APPLY_FAILED';
            throw error;
        }
        return undo.length > 0;
    }
    const applied=await autoApply(r, valid);
    if (!valid()) return drive ? 'expired' : false;
    if (returnReply || applied === false) return returnReply ? r : false;
    return !!r.enabled || (drive ? { off: valid } : false);
}
// 后台答的里头：开没开（变了就改群策略）、候着的那一个（画按钮）、谁作废了（关区间、静音）
async function autoApply(r, valid = () => true) {
    const enableTurn=autoTurnEnabled(r);
    await autoStrategy(enableTurn, valid);
    if (!valid()) return 'expired';
    if (enableTurn) auto.handed = false;   // 重新接管，ST 不再自己叫人
    const was=auto.on;
    auto.on = !!r?.enabled;
    if (r?.enabled === false) {
        if (auto.executionStatus?.source !== 'camera') auto.executionStatus = null;
        auto.hideSavedStatus = true;
        auto.blocked = null;
        auto.lastTurn = null;
    }
    auto.unavailable=false;
    if (state.autoRecovery?.timer != null) stopAutoRecovery();
    auto.turnEnabled=enableTurn;
    automodeHint();
    auto.buttons=r?.buttons!==false;
    if (typeof recoverOpeningMuted === 'function') await recoverOpeningMuted(valid);
    if (!valid()) return 'expired';
    auto.waiting = r?.waiting ?? null;
    auto.ringing = r?.ringing ?? null;
    if (Array.isArray(r?.remote)) auto.remote = new Map(r.remote.map(x => [x.avatar ?? x.who, { who: x.who, way: x.way }]));
    if (auto.on===false && was!==false) refreshDoor(valid).catch(() => {});
    let applied = true;
    const handled=new Set();
    for (const l of [...(r?.left??[]),...(r?.lapsed??[])]) {
        const key=l.id?`${l.id}:${l.version}:${l.action}`:null;
        if(key&&handled.has(key))continue;if(key)handled.add(key);
        // 连败三次的事件已在面板暂停并可手动再试；不挡其他事件和接话。
        try { await autoClose(l,l.id&&!l.id.startsWith('lapsed:')?'走了':'作废',valid); }
        catch (error) { applied = false;
            if (valid()) console.warn('[RP：幕后] 离场未落实，将重试', l.who, error); }
        if (!valid()) return 'expired';
    }
    render();
    return applied;
}
// 你发一句、某人答完：问后台谁接；该叩门就叩；谁走了关区间
async function autoDrive(type, handoff, ready) {
    // T273：拨号中，对方开口以前不让别人接话
    if (state.holdTurn) return false;
    if (!settings().enabled || !state.chatKey) return 'off';
    if (type && type !== 'normal') return false;
    const c = ctx(), group = currentGroup(c);
    // auto.stRound：断联交还给 ST 以后，ST 正在叫人的那一轮（T271）。平时一直是空的
    if (!group || c.is_group_generating || auto.stRound) return false;
    const last = c.chat?.at(-1);
    if (!last) return false;
    // 角色说完这条（最后一条不是玩家的）、玩家在打字：不问后台、不叫人，停着等玩家下一句（T071）；玩家刚发的那条照旧走
    const afterReply = !last.is_user;
    if (afterReply && typingNow()) { console.log('[RP：幕后] 玩家在打字，先停'); return false; }
    // 同一条之后只问一次：叫的人没生成成（断网、被拒）群聊收尾又会走到这里，别一直重叫
    const sourceKey=()=>`${ctx().chat.length}:${fingerprintMessage({mes:JSON.stringify(ctx().chat.map(m=>
        [fingerprintMessage(m,speakerOf(m,fallbackAvatar(ctx()))),!!m.is_system,m.extra?.rp_board??null,m.extra?.rp_door??null,m.swipe_id??0]))},'')}`;
    const key = sourceKey();
    const version = () => JSON.stringify([ctx().chat?.map(m=>[fingerprintMessage(m,speakerOf(m,fallbackAvatar(ctx()))),!!m.is_system,m.extra?.rp_board??null,m.extra?.rp_door??null,m.swipe_id??0]),state.boardCast?.map(p=>[p.avatar,p.role]),currentGroup(ctx())?.members,currentGroup(ctx())?.disabled_members,typeof windowAnchors==='function'?windowAnchors(ctx()):ctx().chatMetadata?.contextIsolation?.anchors]);   // T169 ③：在场取窗口读口（自动准备的答案只在内存，读口才看得见）
    let localVersion = version();
    if (auto.blocked?.key === key && auto.blocked.version === localVersion) return false;
    const { chatKey, epoch, loadedWindow, autoRecoveryRevision } = state, length = c.chat.length;
    const driving = auto.driving ??= new Set(), claim = `${chatKey}:${epoch}:${key}`;
    const withdrawn=Object.values(c.chatMetadata?.rpeExecution??{}).some(e=>e.chatKey===chatKey&&e.result==='delivered'
        &&e.q?.execution?.through===length-1&&!c.chat.slice(e.at).some(m=>!m.is_user&&!m.is_system
            &&speakerOf(m,fallbackAvatar(c))===e.avatar));
    if (driving.has(claim) || auto.lastTurn === key&&!withdrawn) return false;
    driving.add(claim); // 第一个 await 之前占住，peek、同步、落实期间的重入也不能再排。
    const current = () => {
        const now = ctx(), tip = now.chat?.at(-1);
        return state.autoRecoveryRevision === autoRecoveryRevision && state.epoch === epoch && state.chatKey === chatKey && loadedWindow === state.loadedWindow && now.chat === c.chat
            && now.chat.length === length && !now.is_group_generating && !auto.stRound && tip === last && sourceKey() === key;
    };
    handoff?.captureSource?.(current);
    state.resumeAuto = null;
    const resume = (permission, intent) => {
        const previous = handoff?.valid ? undefined : handoff;
        if (!intent) return current() && autoDrive(type, previous, permission).then(previous);
        if (!current()) return intent.resume(permission);
        return autoDrive(type, intent, permission).then(intent);
    };
    const pending = prior => {
        const next = prior && current() && confirmedPermission(ctx());
        if (next && next !== prior && next.clock <= prior.clock + 1 && next.view === prior.view) void Promise.resolve(next).then(resume).catch(() => {});
        else if (current()) state.resumeAuto = resume;
        return 'pending-confirmation';
    };
    const off = valid => ({ off: () => current() && valid() && !state.leaveWindow?.changes
        && !state.collapsed && state.pendingSyncEpoch !== epoch, source: valid });
    try {
        // ST 分支会复制元数据。跨窗或无法确认归属的记录只在本窗核对消息。
        const journal=c.chatMetadata?.rpeExecution??{};
        let journalChanged=false;
        for(const [id,e] of Object.entries(journal)){
            if(e.chatKey===chatKey||!['running','unconfirmed','cancelled','error','waiting','queued','muted'].includes(e.result))continue;
            const replied=Number.isInteger(e.at)&&e.at>=0&&c.chat.slice(e.at).some(m=>!m.is_user&&!m.is_system&&String(m.mes??'').trim()
                &&speakerOf(m,fallbackAvatar(c))===(e.avatar??e.q?.avatar??(e.q?.who==='旁白'?'narrator':null)));
            if(replied){e.result='delivered';e.reason='已核实本人消息，无需重发';}
            else delete journal[id];
            journalChanged=true;
        }
        if(journalChanged){await c.saveMetadata();if(!current())return false;}
        const peek = ready || (auto.on && !auto.unavailable) ? true : await autoPeek({ drive: true });
        if (peek?.off) return off(peek.off);
        if (peek !== true && peek !== 'expired') return current() ? peek : false;
        // 同步会重放系统区间，执行基线取同步之后；正文、裁决和人工静音仍须保持。
        const inputs=()=>JSON.stringify([ctx().chat.map(m=>[fingerprintMessage(m,speakerOf(m,fallbackAvatar(ctx()))),!!m.is_system,m.extra?.rp_board??null,m.extra?.rp_door??null,m.swipe_id??0]),
            state.boardCast?.map(p=>[p.avatar,p.name,p.role]),currentGroup(ctx())?.members,ctx().chatMetadata?.rpeManualMuted??null,
            Object.entries(ctx().chatMetadata?.contextIsolation?.anchors??{}).filter(([,r])=>r.rpeManualRevision!=null)
                .map(([avatar,r])=>[avatar,r.rpeManualRevision])]);
        const sourceInputs=inputs();
        for(let pass=0;pass<3;pass++){
            if (state.collapsed?.before > length) return pending();
            if (!current() || ((!ready || pass) && await syncNow() === false) || !current()) return pending();
            if(inputs()!==sourceInputs)return false;
            const permission = confirmedPermission(ctx());
            if (!permission || (!pass && ready && permission !== ready)) return pending();
            const ticket = state.autoTicket = (state.autoTicket ?? 0) + 1;
            const adopt = () => autoRecoveryRevision === state.autoRecoveryRevision && ticket >= (state.autoAdopted?.ticket ?? 0) && canAdopt(permission);
            const { leaveWindow: gate, syncOwner, synced, panelMessageChange, permissionChanges: clock } = state, change = gate?.change, meta = c.chatMetadata;
            const still = original => ticket === state.autoTicket && state.leaveWindow === gate && gate?.change === change && !gate?.changes
                && settings().enabled && state.opened !== false && state.status?.enabled !== false && !state.syncFlight && !state.dirty && !state.collapsed
                && state.pendingSyncEpoch !== epoch && state.syncOwner === syncOwner && state.synced === synced && currentGroup(ctx()) === group
                && state.panelMessageChange === panelMessageChange && state.epoch === epoch && localTarget(c, loadedWindow) && ctx().chatMetadata === meta
                && (!original || state.permissionChanges === clock && permission.rows.every((row, i) => c.chat[i] === row) && permissionView(c) === view);
            const enabled = state.autoAdopted?.synced === state.synced ? state.autoAdopted?.enabled : undefined;
            if (!pass && (ready || peek === 'expired') && enabled === false) return off(adopt);
            if (!pass && peek === 'expired' && enabled !== true) return pending();
            localVersion=version();
            let r = null, view = typeof permissionView === 'function' && permissionView(c);
            try {
                r = await api('turn', { chatKey, present: presentNames(ctx()), recentUser: [...ctx().chat].reverse().find(m => m.is_user && !(m.is_system || m.extra?.rp_dm || m.extra?.rp_dm_unseen))?.mes ?? '',
                    timeoutMs: AUTO_TURN_TIMEOUT }, AUTO_TURN_TIMEOUT, { observeIf: current });
            }
            catch (error) { if (!adopt() || !current()) return false;
                autoRequestFailed(error);
                return false; }
            const adopted = adopt(), sameInputs = current() && inputs() === sourceInputs;
            if (sameInputs && version() !== localVersion) continue;
            if (!adopted || !sameInputs) return pending(sameInputs && permission);
            if ((r.knock?.execution || r.queue?.[0]?.execution) && !still(false)) return {started:false,pendingConfirmation:true};
            state.autoAdopted = { ticket, enabled: !!r?.enabled, synced: state.synced };
            console.log('[RP：幕后] 谁接', JSON.stringify({ queue: r.queue, knock: r.knock, waiting: r.waiting, left: r.left, lapsed: r.lapsed, why: r.why }));
            const applied = await autoApply(r, adopt);
            if (applied === 'expired' && current() && inputs() === sourceInputs && version() !== localVersion) continue;
            if (!adopt()) return pending(current() && inputs() === sourceInputs && permission);
            if (applied === false || !current()) return false;
            if (!auto.on) return off(adopt);
            const complete = async work => {
                let ok = false;
                try { ok = await work(); }
                catch (error) { auto.executionStatus = { result:'error', reason:error.message }; }
                if (ok?.pendingConfirmation || ok?.started) return ok;
                if (ok) { auto.lastTurn = key; auto.blocked = null; }
                else { auto.blocked = { key, version:version(), reason:auto.executionStatus?.reason??'未落消息，请核对后重试' }; }
                render(); return ok;
            };
            if (r.knock) {
                const ok=await complete(()=>autoKnock(r.knock,still));
                if(ok||auto.executionStatus?.result!=='replan')return ok;
                auto.blocked=null;continue;
            }
            if (!auto.turnEnabled) return off(adopt);
            // T273：玩家最近那一楼点了挂断的人不接这一句（那一楼他还听得见，后台会排到他）
            const hung = typeof callsOn === 'function' ? callsOn([...c.chat].reverse().find(m => m.is_user)).findLast(x => x.type === 'hangup')?.avatar : null;
            const out = typeof stepOutMembers === 'function' ? stepOutMembers(c) : [];
            if (out.length) r = { ...r, queue: (r.queue ?? []).filter(q => !out.includes(q.avatar)) };
            const callee = out.length && last.is_user && !r.queue.length ? c.characters.find(x => x.avatar === c.chatMetadata.rp_emergence.stepOut.avatar && group.members.includes(x.avatar)) : null;
            if (callee) r = { ...r, queue: [{ who: callee.name, avatar: callee.avatar, role: '接' }] };
            const next = (r.queue ?? []).find(q => !hung || q.avatar !== hung);
            // 问回来这会儿玩家开始打字了：不叫下一个（叩门在上面已经照旧让他写那一条）
            if (next && afterReply && typingNow()) { auto.executionStatus={result:'waiting',reason:'你在输入，接话停在这里'}; render(); return false; }
            if (!next) {
                if(r.complete===true){auto.lastTurn=key;auto.blocked=null;}
                else auto.blocked={key,version:version(),reason:r.why||'在场或身份需要核对，请纠正后重试'};
                auto.executionStatus={result:r.complete===true?'idle':'paused',reason:r.why||'等你下一句'};render();return false;
            }
            const ok=await complete(()=>autoSpeak(next,still));
            if(ok||auto.executionStatus?.result!=='replan')return ok;
            auto.blocked=null;
        }
        auto.executionStatus={result:'waiting',reason:'系统在重新核对在场，稍后接上'};render();return false;
    } finally { driving.delete(claim); }
}
async function runScheduled(q, prepare, still) {
    const c=ctx(),chatKey=state.chatKey,epoch=state.epoch,chat=c.chat;
    if (!localTarget(c)) return false;
    const journal=c.chatMetadata.rpeExecution??={};
    const prior=Object.entries(journal).find(([,e])=>e.chatKey===chatKey&&e.q?.execution&&q.execution
        && e.avatar===(q.avatar??null)&&e.q.execution.through===q.execution.through
        && (!e.q.execution.source?.startsWith('v2:')||!q.execution.source?.startsWith('v2:')||e.q.execution.source===q.execution.source)
        && (e.result!=='delivered'||chat.slice(e.at).some(m=>!m.is_user&&!m.is_system&&speakerOf(m,fallbackAvatar(c))===e.avatar))
        && ['running','unconfirmed','cancelled','error','waiting','delivered'].includes(e.result));
    if(prior)q={...q,execution:{...prior[1].q.execution}};
    const id=q.execution?.id??`${q.avatar??'narrator'}:${chat.length}:${fingerprintMessage(chat.at(-1),speakerOf(chat.at(-1),fallbackAvatar(c)))}`;
    const owned=()=>{
        const entry=journal[id];
        return entry&&entry.chatKey===chatKey&&entry.result!=='superseded'?entry:undefined;
    };
    const length=owned()?.at??chat.length;
    const snapshot=()=>JSON.stringify(chat.slice(0,length).map(m=>[fingerprintMessage(m,speakerOf(m,fallbackAvatar(c))),!!m.is_system,m.extra?.rp_board??null,m.extra?.rp_door??null,m.swipe_id??0]));
    const prefix=snapshot();
    // 展示数据会随消息刷新；执行只固定卡身份、档位和本局实际选中的卡，空认卡条目等同未选择。
    const roleSnapshot=()=>JSON.stringify([(state.boardCast??[]).map(p=>[p.avatar,p.name,p.role]),
        Object.entries(c.chatMetadata.rpeCardChoices?.[chatKey]??{}).filter(([,choice])=>choice?.avatar).map(([name,choice])=>[name,choice.avatar]).sort(([a],[b])=>a.localeCompare(b))]);
    let roles;
    const guard=()=>{
        if(!issued&&!reporting&&!fresh())throw Error('执行来源已失效，请重新确认');
        if(!settings().enabled||state.chatKey!==chatKey||state.epoch!==epoch||!localTarget(c)||snapshot()!==prefix)throw Error('来源或聊天已改变，请重新核对');
        if(roles!==undefined&&roleSnapshot()!==roles)throw Error('卡身份或档位已改变，请重新核对');
        if(still&&prepared&&!issued&&!reporting)checkPreparation?.();
    };
    const landed=()=>{const m=chat[length];return m&&!m.is_user&&!m.is_system&&String(m.mes??'').trim()&&(q.avatar?speakerOf(m,fallbackAvatar(c))===q.avatar:m.name===q.who)?m:null;};
    const report=async(result,reason)=>{
        reporting=true;
        guard();auto.executionStatus={who:q.who,result,reason,id};
        const saved = result === 'delivered' ? landed() : null;
        const reply = saved ? { pos: length, fp: fingerprintMessage(saved, speakerOf(saved, fallbackAvatar(c))), sw: saved.swipe_id ?? 0, sentAt: saved.send_date ?? null } : null;
        if (saved && q.execution?.arrivalId) {
            (saved.extra ??= {}).rpeArrival = { ...reply, id: q.execution.arrivalId, avatar: q.avatar, execution: q.execution.id };
            await c.saveChat?.(); guard();
        }

        journal[id]={...owned(),chatKey,result,reason,avatar:q.avatar,at:length,q};
        await c.saveMetadata();guard();
        if(q.execution){
            if(await syncNow(true)===false)throw Error('执行结果尚未同步，请先核对消息');guard();
            const r=await api('turn-result',{chatKey,id:q.execution.id,result,reason,reply});guard();
            if(!r.ok)throw Error(r.why||'执行回执未确认');
        }
        render();
    };
    let prepared,issued=false,previousAttempt=['running','unconfirmed','cancelled','error','waiting','delivered'].includes(owned()?.result);
    let checkPreparation, preparationInvalid, sourceChanged, recordPreparation, started=false, revoked=false, reporting=false;
    const choiceReady=()=>{const choice=c.chatMetadata.rpeCardChoices?.[chatKey]?.[q.who];return !choice?.avatar||choice.synced;};
    const fresh=(checkSource=false)=>!still||!revoked&&(roles===undefined||choiceReady())&&still(!checkPreparation)&&!(checkSource&&sourceChanged?.());
    const gate=state.leaveWindow, change=gate?.change, window=state.loadedWindow;
    const preparationStopped=()=>!settings().enabled||state.opened===false||state.status?.enabled===false||state.leaveWindow!==gate
        ||gate?.changes||gate?.change!==change||state.epoch!==epoch||state.chatKey!==chatKey||!localTarget(c,window);
    const preparation=(avatar=q.who==='旁白'||q.role==='旁白'?cameraOf(c)?.avatar:q.avatar??cardNamed(c,q.who)?.avatar)=>{
        if(still)guard();
        const group=currentGroup(c), meta=c.chatMetadata, rows=chat.slice();
        const read=()=>permissionView(c,([messages,roster,,anchors,decisions])=>({
            messages,decisions:decisions??{},roles:roleSnapshot(),members:group?.members??[],
                camera:cameraOf(c)?.avatar, present:presentNames(c).filter(n=>n!==c.characters?.find(ch=>ch.avatar===avatar)?.name),
                card:c.characters?.filter(ch=>ch.avatar===avatar).map(ch=>[ch.name,isCamera(ch)]),
                disabled:!!group?.disabled_members?.includes(avatar), opening:!!meta.rp_emergence?.openingMuted?.includes(avatar),
            anchors:anchors?anchors[avatar]??{}:anchorsUnknown(c)?false:null, manual:!!meta.rpeManualMuted?.[avatar],
        }));
        const expected=JSON.parse(read());
        sourceChanged=()=>chat.length===rows.length&&permissionView(c,([messages])=>messages)!==JSON.stringify(expected.messages);
        const check=checkPreparation=(key,resolved=avatar)=>{
            if(!fresh())throw Error('执行来源已失效，请重新确认');
            if(key&&!(still&&key==='members'&&expected.members.includes(avatar)))expected[key]=key==='members'?[...expected.members,avatar]:false;
            const actual=!preparationInvalid&&!preparationStopped()&&resolved===avatar&&ctx().chatMetadata===meta&&currentGroup(ctx())===group
                &&chat.length===rows.length&&rows.every((m,i)=>chat[i]===m)&&expected.anchors!==false&&read();
            if(actual===JSON.stringify(expected))return;
            // 叩门解除静音时群通知可能已替他补开一段（他从这一楼起在场）：照原来认这一段，不当成改了在场
            if(actual&&key==='disabled'&&q.execution?.kind==='knock'&&expected.anchors?.segments?.every(s=>s.to!=null)!==false){
                const seen=JSON.parse(actual).anchors,added=seen?.segments?.filter(s=>!expected.anchors?.segments?.some(o=>JSON.stringify(o)===JSON.stringify(s)));
                if(added?.length===1&&added[0].from===length&&added[0].to==null)expected.anchors=seen;
            }
            if(actual===JSON.stringify(expected))return;
            // 只有目标区间重投影时，交给发令前的在场检查处理。
            if(started&&!issued&&actual&&expected.anchors?.segments){
                const projected=JSON.parse(actual),spans=projected.anchors?.segments;
                if(spans&&JSON.stringify({...projected,anchors:{...projected.anchors,segments:expected.anchors.segments}})===JSON.stringify(expected)){
                    if(spans.some(s=>s.from<=length&&(s.to==null||s.to>length)))return;
                    if(owned()?.result==='running')(auto.unissuedProjection??=new WeakSet()).add(owned());
                }
            }
            if(still&&(started||actual&&JSON.stringify(JSON.parse(actual).messages)!==JSON.stringify(expected.messages)))revoked=true;
            throw preparationInvalid??=Error('准备期间在场权限或聊天已改变，请重新核对');
        };
        // T169 ③：自动准备不开段，在触发楼挂一条进场记录；写上以后按窗口读口重取在场那一项（记录不在 permissionView 的楼字段里，只改读口）
        const opening=()=>({id,capture:()=>{expected.anchors=JSON.parse(read()).anchors;if(still)recordPreparation();}});
        return {check,opening,stopped:()=>!fresh(true)||preparationInvalid&&preparationStopped()};
    };
    try{
        guard();
        if(!prior&&!owned()&&Number.isInteger(q.execution?.through)&&chat.slice(q.execution.through+1).some(m=>!m.is_user&&!m.is_system&&String(m.mes??'').trim()
            &&speakerOf(m,fallbackAvatar(c))===(q.avatar??(q.who==='旁白'?'narrator':null))))return true;
        // 冷缓存先读名册并完成当前目标的认卡，再取执行基线；等待真实请求而非定时延迟。
        if(!state.boardCast?.length){const r=await api('cast',{chatKey});guard();state.boardCast=r.cast??[];}
        if(q.role!=='旁白'&&q.who!=='旁白')await resolveCard(q.who,q.avatar,{interactive:false});
        roles=roleSnapshot();guard();
        if(landed()){await report('delivered',`${q.who}的消息已落下`);return true;}
        const savedResult=owned()?.result;
        if(still&&savedResult==='running'&&auto.unissuedProjection?.has(owned())){
            await report('muted','系统在重新核对在场，稍后接上');auto.executionStatus.result='replan';return false;
        }
        if(['running','unconfirmed','cancelled','error','waiting','delivered'].includes(savedResult)){
            previousAttempt=true;
            throw Object.assign(Error('这次生成已发出或已停止，请核对消息后点重试'),{result:savedResult==='cancelled'?'cancelled':'unconfirmed'});
        }
        if(q.execution){
            let r=await api('turn-result',{chatKey,id:q.execution.id,result:'check'});guard();if(!r.ok)throw Error(r.why);
            if(r.execution?.state==='delivered')return true;
            if(r.execution?.state==='muted'&&!currentGroup(ctx())?.disabled_members?.includes(q.avatar)){r=await api('turn-result',{chatKey,id:q.execution.id,result:'retry'});guard();}
            if(!r.ok||r.execution?.state!=='queued'){
                previousAttempt ||= !!r.execution && r.execution.state!=='queued';
                throw Object.assign(Error(r.execution?.reason||'上次生成仍需核对，请点重试'),{result:'unconfirmed'});
            }
        }
        const avatar=q.avatar,ownsPreparation=avatar&&q.execution?.preparation;
        const wasDisabled=!!currentGroup(c)?.disabled_members?.includes(avatar);
        const openingMuted=!!c.chatMetadata.rp_emergence?.openingMuted?.includes(avatar);
        // 后来的合法自动准备即使无需再次解静音，也共同持有这次系统解除（这一刻后台答不算的不算，答案只在内存）
        const muteOwners=ownsPreparation&&!wasDisabled&&!c.chatMetadata.rpeManualMuted?.[avatar]
            ?Object.entries(journal).filter(([k,e])=>e.avatar===avatar&&e.preparation?.muteOwned&&!e.preparation.muteRelinquished&&state.prepAnswers?.byId?.get(k)!==null).map(([,e])=>e):[];
        if(auto.executionStatus?.result==='replan')auto.executionStatus=null;
        // T169 ③：执行账上只记这次自动准备挂了进场记录（open）、解没解系统静音（muteOwned）；不记段指纹、不记来源所有权
        recordPreparation=()=>{
            if(ownsPreparation&&state.chatKey===chatKey&&state.epoch===epoch&&localTarget(c,undefined,{requireHead:true})){
                const previous=owned()?.preparation,disabledAfter=!!currentGroup(c)?.disabled_members?.includes(avatar);
                const open=chat.some(m=>(m?.extra?.rpePresenceOpen??[]).some?.(ev=>ev?.opKey?.startsWith(`prep:${id}|`)&&ev.avatar===avatar));
                const muteOwned=!disabledAfter&&(wasDisabled||muteOwners.length>0);
                const save=open||wasDisabled!==disabledAfter||muteOwned;   // 同原来：自己挂了记录（原来是自己开了段）就要存账
                if(save)journal[id]={...owned(),chatKey,q,avatar,at:length,preparation:{...previous,open,muteOwned,   // 旧格式字段（owner／segments）遗留只读，原样留着
                    openingMuted:openingMuted||muteOwners.some(e=>e.preparation.openingMuted)}};
                return save;
            }
        };
        try{if(preparationStopped())return false;prepared=await prepare(preparation);guard();if(!still){checkPreparation?.();checkPreparation=null;}}
        finally{if(fresh(!prepared)&&recordPreparation()){await c.saveMetadata();guard();}}
        const target=prepared.avatar??q.avatar??currentGroup(ctx())?.members?.[prepared.at];
        const presence=()=>JSON.stringify([windowAnchors(ctx())?.[target]?.segments??[],ctx().chatMetadata.rpeManualMuted?.[target]??null]);   // T169 ③：系统重投影也包括读口里叠出来的（自动准备的答案只在内存）
        const preparedPresence=presence();
        const manual=()=>JSON.stringify([ctx().chatMetadata.rpeManualMuted?.[target]??null,
            ctx().chatMetadata.contextIsolation?.anchors?.[target]?.rpeManualRevision??null]);
        const preparedManual=manual();
        if(chat.length!==length)throw Error('已有新消息，停下重新核对');
        if(still)guard();started=!!q.execution;
        if(q.execution){const r=await api('turn-result',{chatKey,id:q.execution.id,result:'start'});guard();if(!r.ok)throw Object.assign(Error(r.why),{result:r.replan?'replan':'unconfirmed'});if(r.execution?.state==='delivered')return true;}
        journal[id]={...owned(),chatKey,result:'running',avatar:q.avatar,at:length,q,reason:`正在叫${q.who}`};await c.saveMetadata();guard();
        auto.executionStatus={who:q.who,result:'running',reason:`正在叫${q.who}`,id};render();
        // 最后一次 await 之后按当前群重新找文件与下标，检查期间不再让出执行权。
        guard();
        const now=ctx(),group=currentGroup(now),camera=q.role==='旁白'||q.who==='旁白';
        const at=group?.members?.indexOf(target)??-1;
        if(at<0||!(now.characters??[]).some(ch=>ch.avatar===target)||q.avatar&&target!==q.avatar)throw Error('发令前目标成员已改变，请重新核对');
        const userChanged=manual()!==preparedManual;
        const systemProjection=presence()!==preparedPresence&&!userChanged;
        if(!camera&&(group.disabled_members?.includes(target)||now.chatMetadata.rpeManualMuted?.[target])){
            const replan=systemProjection&&!now.chatMetadata.rpeManualMuted?.[target];
            throw Object.assign(Error(replan?'系统在重新核对在场，稍后接上':'发令前角色已静音，接话停下'),{result:replan?'replan':'muted'});
        }
        if(userChanged)throw Error('发令前在场设置被手动修改，请重新核对');
        if (!camera && knownAwayAt(now, target, length, systemProjection))
            throw Object.assign(Error(systemProjection ? '系统在重新核对在场，稍后接上' : '发令前角色已离场，接话停下'),
                { result: systemProjection ? 'replan' : 'muted' });
        if(chat.length!==length||now.is_group_generating)throw Error('发令前已有新消息或生成，请重新核对');
        if(!chat.at(-1)?.is_user&&q.execution?.kind!=='knock'&&typeof typingNow==='function'&&typingNow())throw Object.assign(Error('你在输入，接话停在这里'),{result:'waiting'});
        issued=true;
        await c.executeSlashCommandsWithOptions(`/trigger await=true ${at}`);guard();
        if(landed()){await report('delivered',`${q.who}的消息已落下`);return true;}
        await report('unconfirmed',`${q.who}的生成已返回，但没找到本人新消息，请核对后重试`);return false;
    }catch(error){
        if(!issued&&!fresh(true)){
            if(started||!still(false))return {started,pendingConfirmation:!started};
            const reason=`${previousAttempt?'':'尚未发出生成命令；'}${error.message}`;
            if(q.execution)journal[id]??={chatKey,q,avatar:q.avatar,at:length,result:'unconfirmed',reason};
            auto.executionStatus={who:q.who,result:'unconfirmed',reason,id};globalThis.toastr?.warning(reason,'接话已停下');
            render();return {started,pendingConfirmation:true};
        }
        if(checkPreparation&&preparationStopped())return false;
        if(state.chatKey!==chatKey||state.epoch!==epoch||!localTarget(c))return false;
        if(error.result==='replan'&&!issued&&!previousAttempt){
            // 本地明确尚未发令才可自动重排；已发出、取消或未确认的生成仍走原有人工核实。
            await report('muted',error.message);auto.executionStatus.result='replan';render();return false;
        }
        const delivered=!!landed(),result=delivered?'delivered':error.result??(/abort|cancel|取消/i.test(error.message)?'cancelled':issued?'error':'muted');
        if(!delivered&&result!=='unconfirmed')try{await prepared?.rollback?.(preparationInvalid);}catch(e){error.message+=`；恢复待处理：${e.message}`;}
        if(preparationInvalid){state.note=error.message;return false;}
        const failureReason=(...messages)=>[...new Set([...(issued||previousAttempt?[]:['尚未发出生成命令']),...messages.flatMap(message=>message.split('；'))])].join('；');
        try{await report(result,failureReason(error.message));}catch(reportError){
            if (!localTarget(c, undefined, { requireHead: true })) return false;
            auto.executionStatus={result:'unconfirmed',who:q.who,reason:failureReason(error.message,reportError.message),id};
            journal[id]={...owned(),chatKey,result:'unconfirmed',reason:auto.executionStatus.reason,avatar:q.avatar,at:length,q};
            try{await c.saveMetadata();}catch{state.note=auto.executionStatus.reason;}
        }
        globalThis.toastr?.warning(auto.executionStatus.reason,'接话已停下');render();return delivered;
    }
}
function scheduledStatusHtml() {
    const c=ctx(),off=auto.on===false;
    const saved=off||auto.hideSavedStatus?null:Object.entries(c.chatMetadata?.rpeExecution??{}).filter(([,e])=>e.chatKey===state.chatKey&&e.q&&e.result!=='superseded').at(-1);
    const status=off&&auto.executionStatus?.source!=='camera'?null:auto.executionStatus??(saved?{...saved[1],id:saved[0]}:null);
    // T169（待排 12/04「502 后卡在正在叫」）：「正在叫」只在真有生成或调度在跑时成立；报错、取消、或记着 running 却已没有生成的，都说这次没叫成，按钮让她再叫一次
    const failed=status&&(['error','cancelled'].includes(status.result)||status.result==='running'&&!activeGeneration({readOnly:true})&&![...(auto.driving??[])].some(k=>k.startsWith(`${state.chatKey}:`)));   // 只看本窗在 drive 的（key＝窗:epoch:源）
    const lines=[failed?`这次没叫成${status.who??status.q?.who??''}${status.result==='running'?'（没等到生成结果）':`（${status.reason}）`}`:status?.reason];
    const review = state.boardReconcile ? '<div style="color:var(--warning,#d33)">' + escapeHtml(state.boardReconcile)
        + Object.entries(c.chatMetadata?.rpeBoardApplied ?? {}).filter(([id, r], _, entries) => r.review
            && !entries.some(([, next]) => next.applied && !next.undone && next.takesOver?.includes(id))).map(([id, r]) =>
            ` <span>${escapeHtml(r.name)} · 第 ${escapeHtml(r.pos)} 楼 </span><button type="button" class="menu_button" data-action="board-abandon" data-board-id="${escapeHtml(id)}" title="保留当前在场区间，停止自动撤回。">放弃这条纠正</button>`).join('') + '</div>' : '';
    const board=boardLabels.at(-1);
    for(const p of board?.people??[])if(['present','remote'].includes(p.status)&&currentGroup(c)?.disabled_members?.includes(p.avatar))lines.push(`${p.name}在场，${c.chatMetadata?.rp_emergence?.openingMuted?.includes(p.avatar)?'系统静音待核对':'手动静音，暂停发言'}`);
    return review+lines.filter(Boolean).map(line=>`<div>${escapeHtml(line)}</div>`).join('')+(!off&&status&&['muted','error','cancelled','unconfirmed','running','waiting','paused'].includes(status.result)?'<button class="menu_button" data-action="schedule-retry" title="先核对是否已有本人消息，再重试">'+(failed?'再叫一次':'核对后重试接话')+'</button>':'');
}
async function retryScheduled(latest = () => true) {
    if(auto.on===false)return false;
    const c=ctx(),chatKey=state.chatKey,epoch=state.epoch;
    if(auto.executionStatus?.result==='paused'){auto.blocked=null;return autoDrive('normal');}
    const here=()=>chatKey===state.chatKey&&epoch===state.epoch&&ctx().chat===c.chat&&latest();
    const requeue=async execution=>{auto.blocked=null;auto.lastTurn=null;auto.executionStatus=null;render();
        const r=await autoDrive('normal');return r?.pendingConfirmation||r?.started?{...r,execution}:r;
    };
    const entries=Object.entries(c.chatMetadata.rpeExecution??{}).filter(([,e])=>e.chatKey===chatKey&&e.q&&e.result!=='superseded');
    const entry=entries.find(([id])=>id===auto.executionStatus?.id)??entries.at(-1);
    if(!entry)return requeue();
    const [id,e]=entry;
    const metadata=c.chatMetadata, previous=auto.executionStatus;
    const confirmed=async()=>{
        e.result='delivered';e.reason='已核实本人消息，无需重发';
        await c.saveMetadata();
        if(here()&&auto.on!==false&&ctx().chatMetadata===metadata&&auto.executionStatus===previous){
            auto.executionStatus={id,who:e.q.who,result:'delivered',reason:e.reason};
            render();
        }
        return true;
    };
    if(activeGeneration())throw Error('生成还在进行，请先停止或等它完成');
    if(await syncNow(true)===false)throw Error('消息还没核对完成');
    if(!here())return false;
    if(e.q.execution){
        const r=await api('turn-result',{chatKey,id,result:'retry',previous:e.q.execution});
        if(!here())return false;
        if(!r.ok){
            const stale=['unknown_execution','source_prefix_changed','eligibility_changed'].includes(r.reasonCode)
                ||r.why==='来源版本已失效'||r.why==='在场或成员资格已改变，请重新排队';
            if(!stale)throw Error(r.why);
            e.result='superseded';
            await c.saveMetadata();
            return here()?requeue():false;
        }
        if(r.execution.state==='delivered')return confirmed();
        if(r.item){
            e.result='superseded';
            c.chatMetadata.rpeExecution[r.execution.id]={chatKey,result:'queued',avatar:r.item.avatar,at:c.chat.length,q:r.item};
        }else {e.result='queued';delete e.reason;e.q.execution=r.execution;}
        await c.saveMetadata();return here()?requeue(r.execution):false;
    }else if(c.chat.slice(e.at).some(m=>!m.is_user&&!m.is_system&&String(m.mes??'').trim()
        &&speakerOf(m,fallbackAvatar(c))===e.avatar))return confirmed();
    if(!e.q.execution)delete c.chatMetadata.rpeExecution[id];
    await c.saveMetadata();return here()?requeue():false;
}
// 叫一个人说：旁白走旁白卡；静音着的（这会儿不在场）不叫
async function autoSpeak(q) {
    const still = arguments[1];
    return runScheduled(q,async preparation=>{
        const c=ctx(),group=currentGroup(c);
        if(!group)throw Error('当前群不存在');
        const camera=q.role==='旁白'||q.who==='旁白';
        const {check,opening}=preparation();
        const ch=camera?cameraOf(c):await resolveCard(q.who,q.avatar,{interactive:false});
        if(!ch || q.avatar&&ch.avatar!==q.avatar)throw Error(`${q.who}的卡未能唯一匹配，请确认卡文件`);
        check(undefined,ch.avatar);
        if(q.enter&&!group.members.includes(ch.avatar))await changeMembers([ch.avatar],()=>run(`/member-add ${ch.avatar}`),undefined,
            still&&(()=>check('members',ch.avatar)))
            .then(()=>check('members',ch.avatar));
        const at=group.members.indexOf(ch.avatar);
        if(at<0)throw Error(`${q.who}不在当前群里，请先核对成员`);
        if(!camera&&group.disabled_members?.includes(ch.avatar)){
            const manual=c.chatMetadata.rpeManualMuted?.[ch.avatar];
            const owned=!manual&&c.chatMetadata.rp_emergence?.openingMuted?.includes(ch.avatar);
            if(manual||!owned&&!q.back&&!q.enter)throw Error(`${q.who}现在手动静音中，要发言请解除静音后重试`);
            if(still)await setMemberMuted(ch.avatar,false,undefined,undefined,()=>check('disabled')).then(()=>check('disabled',ch.avatar));
            else await setMemberMuted(ch.avatar,false).then(()=>check('disabled',ch.avatar));
            if(currentGroup(ctx()).disabled_members?.includes(ch.avatar))throw Error(`${q.who}解除静音后核实失败`);
            if(owned){c.chatMetadata.rp_emergence.openingMuted=c.chatMetadata.rp_emergence.openingMuted.filter(a=>a!==ch.avatar);
                check('opening',ch.avatar);await c.saveMetadata();check();}
        }
        if(q.back||q.enter){await openPreparation(ch,q.enter?.at,opening());check();}
        auto.noRepeat=q.noRepeat?ch.avatar:null;
        return {at,avatar:ch.avatar};
    },still);
}
// 后台说该叩门了：拉进群、取消静音、从这条起在场（区间）、让他自己写那一条；他那条落下时 MESSAGE_RECEIVED 给它记号
// T273：拉人进群以前，这一窗还没有在场层就先建个空的——拉人引发的同步才不会被后台当成「系统不管、没静音的都在场」，
// 把进场前那几楼记到他头上。电话按钮拨号和叩门共用。返回撤销函数（本来就有层＝null）
async function addPresenceLayer(c) {
    if (c.chatMetadata.contextIsolation?.anchors) return null;
    const had = !!c.chatMetadata.contextIsolation;
    (c.chatMetadata.contextIsolation ??= {}).anchors = {};
    await c.saveMetadata();
    return async () => {
        const layer = c.chatMetadata.contextIsolation;
        if (!layer?.anchors || Object.keys(layer.anchors).length) return;   // 别人已经记进来了，留着
        if (had) delete layer.anchors; else delete c.chatMetadata.contextIsolation;
        await c.saveMetadata();
    };
}
async function autoKnock(k) {
    const still = arguments[1];
    const ok = await runScheduled(k,async preparation=>{
        const {check,opening,stopped}=preparation();
        const c=ctx(),group=currentGroup(c),ch=await resolveCard(k.who,k.avatar,{interactive:false});
        if(!group||!ch||k.avatar&&ch.avatar!==k.avatar)throw Error(`${k.who}的卡身份未对上`);
        check(undefined,ch.avatar);
        if(group.disabled_members?.includes(ch.avatar)&&c.chatMetadata.rpeManualMuted?.[ch.avatar])throw Error(`${k.who}现在手动静音中，要发言请解除静音后重试`);
        const wasDisabled=group.disabled_members?.includes(ch.avatar);
        let opened=null,dropLayer=null;
        // 叩门没走完：摘掉这次刚挂的进场记录（只退自己这一步，同手动进场 dropEnterEvent），系统解的静音还原
        const rollback=async(persist=false)=>{
            const remove=opened?.status==='attached'&&dropEnterEvent(c.chat,opened);
            const owned=c.chatMetadata.rpeExecution?.[k.execution?.id]?.preparation;
            if(owned&&remove){owned.open=false;owned.muteOwned=false;}
            if((remove||persist&&owned)&&localTarget(c,undefined,{requireHead:true})){if(remove)await c.saveChat?.();await c.saveMetadata();}
            if(still&&stopped())return;
            const liveGroup=currentGroup(ctx()),restoreMute=wasDisabled&&liveGroup&&liveGroup.id==group.id&&!liveGroup.disabled_members?.includes(ch.avatar)&&localTarget(c);
            if(restoreMute&&!localTarget(c,undefined,{requireHead:true})){(liveGroup.disabled_members??=[]).push(ch.avatar);followBase();}
            else if(restoreMute){await setMemberMuted(ch.avatar,true);const restored=currentGroup(ctx());if(restored?.id!=group.id||!restored?.disabled_members?.includes(ch.avatar))throw Error('叩门静音恢复核实失败');}
            auto.pending.delete(ch.avatar);
            // 记过进场的（openPreparation 本来就要建层）留着；没走到那一步才撤掉这次先建的空层
            if(dropLayer&&!opened&&localTarget(c))await dropLayer();
        };
        const release=acquireMemberChange(ch.avatar);
        try{
            // 从开场就在的人不记进场、也不建层（同 openPreparation）。层建好后让准备基线按它重取
            if(typeof addPresenceLayer==='function'&&!residentFromStart(c,{avatar:ch.avatar,name:ch.name,firstSnapshot:state.firstMemberSnapshot})){
                dropLayer=await addPresenceLayer(c);
                if(dropLayer)opening().capture();
            }
            if(!group.members.includes(ch.avatar)){await run(`/member-add ${ch.avatar}`);check('members',ch.avatar);}
            const at=group.members.indexOf(ch.avatar);if(at<0)throw Error('叩门角色没有加入群');
            if(wasDisabled){await setMemberMuted(ch.avatar,false,undefined,undefined,still&&(()=>check('disabled',ch.avatar)));check('disabled',ch.avatar);}
            if(group.disabled_members?.includes(ch.avatar))throw Error('叩门解除静音未落实');
            // T165：发消息、打电话来的带上方式（way），在场主件据此答「远程」；上门的照旧是当面。T169 ③：记在消息上，不开段
            opened=await openPreparation(ch,null,opening(),k.way,!!k.answered);
            if(still&&stopped())check();
            auto.pending.set(ch.avatar,{who:ch.name,way:k.way});
            return {at,avatar:ch.avatar,rollback};
        }catch(error){if(!stopped())await rollback();throw error;}
        finally{release();followBase();}
    },still);
    // LX04：发消息来的，送到就结束
    if (ok && k.way === '消息' && typeof messageDelivered === 'function') await messageDelivered(k.avatar, k.who);
    return ok;
}
// 他走了（后台已经记了去向）、这次叩门作废了（他没进过场）：关区间、静音，不移出群
const ackLeave=(chatKey,receipt)=>api('leave-ack',{chatKey,receipts:[receipt]});
async function autoClose(l, why, valid = () => true) {
    const chatKey=state.chatKey, jobs=auto.jobs, key=l.id??`${l.who}:${l.at}`;
    if(jobs.has(key)) return jobs.get(key);
    if (!localTarget()) throw windowRejected();
    const c=ctx(),failures=c.chatMetadata.rpeLeaveRetries??={};
    // 旧版在没有落实记录的撤销回执处读 rec.status 失败；升级后让这一种旧暂停自动重试。
    if(l.action==='undo' && failures[key]?.count>=3 && !c.chatMetadata.rpeLeaveEvents?.[key]
        && failures[key].reason==="Cannot read properties of undefined (reading 'status')") delete failures[key];
    if(l.action!=='undo'&&failures[key]?.count>=3){
        const ch=cardNamed(c,l.who,l.avatar),segs=(typeof windowAnchors==='function'?windowAnchors(c):c.chatMetadata?.contextIsolation?.anchors)?.[ch?.avatar]?.segments;
        const decision=classify({kind:'close',segments:segs??[],at:l.at,disabled:!!currentGroup(c)?.disabled_members?.includes(ch?.avatar),resident:ch?residentFromStart(c,{avatar:ch.avatar,name:ch.name,firstSnapshot:state.firstMemberSnapshot}):false});
        if(decision.status==='superseded'||decision.status==='achieved'&&!decision.needsMute)delete failures[key];
    }
    const retries = { [key]: failures[key] };
    const task = runLeaveAttempt({ failures: retries, key, event: l, attempt: () => applyAutoClose(l, why, chatKey, valid), save: async () => {
        if (!valid() || state.chatKey !== chatKey || ctx().chat !== c.chat) return;
        if (retries[key]) failures[key] = retries[key];
        else delete failures[key];
        await c.saveMetadata();
    } });
    jobs.set(key,task);
    try {return await task;} finally {jobs.delete(key);}
}
async function applyAutoClose(l,why,chatKey,valid = () => true) {
    const c=ctx(),group=currentGroup(c),ch=cardNamed(c,l.who,l.avatar);
    if(!group || !ch) throw new Error('找不到离场角色');
    if(l.avatar && ch.avatar!==l.avatar) throw new Error('离场角色的卡身份未对上，请确认卡文件');
    const at=l.id?l.at:(l.lapsed?.pos??l.at);
    const key=l.id??`lapsed:${ch.avatar}:${at}`;
    const epoch=state.epoch;
    const guard = (fresh = true) => {
        if (state.chatKey !== chatKey || state.epoch !== epoch || !localTarget(c) || fresh && !valid()) throw windowRejected();
    };
    // T169 第 2 组②：自动离场只在推出它的那一楼记一条 message-verdict 离场（挂版，opKey＝后台事件编号），读时由窗口读口盖上去；
    // 后台判它失效（undo）时同一条链上再记一版 undo。不存区间快照、不封区间、不撤区间。旧回执 rpeLeaveEvents 遗留只读，不再写。
    const legacy=c.chatMetadata.rpeLeaveEvents?.[key];
    const segs=()=>(windowAnchors(c)?.[ch.avatar]?.segments)??[];
    const write=action=>{
        const r=writeVerdictLeave({chat:c.chat,avatar:ch.avatar},at,{opKey:key,action,generating:activeGeneration({readOnly:true}),newId:()=>c.uuidv4?.()??crypto.randomUUID()});
        if(r.status==='uncovered')throw Error('离场记录写不上：'+r.reason);
        return r;
    };
    const save=async()=>{guard(false);await c.saveChat?.();await c.saveMetadata();};
    let result='applied';
    guard();
    if(l.action!=='undo') {
        if(!Number.isInteger(at)||!c.chat[at]) throw Error('来源条号无效');
        if(l.id&&!sameText(fingerprintMessage(c.chat[at],speakerOf(c.chat[at],fallbackAvatar(c))),l.fp)) throw Error('来源消息已改变');
        const resident=residentFromStart(c,{avatar:ch.avatar,name:ch.name,firstSnapshot:state.firstMemberSnapshot}),disabled=!!group.disabled_members?.includes(ch.avatar);
        const decision=classify({kind:'close',segments:segs(),at,disabled,resident});
        if(decision.status==='correction') throw Error(decision.reason);
        if(decision.status==='superseded') { guard();
            if(l.id) await ackLeave(chatKey,{id:l.id,version:l.version,action:l.action,result:'superseded'});
            return; }
        if(decision.status==='achieved') result='achieved';
        else if(decision.resident) { await closeSegment(c,{avatar:ch.avatar,name:ch.name,at,resident,disabled}); guard(false); }   // 常驻没区间：旧路补段（没有可盖的段）
        else { if(write('leave').status==='attached') await save();
            if(presentAt(windowAnchors(c),ch.avatar,at+1)) throw Error('离场记录写上后仍在场'); }
        guard();
        const i=group.members.indexOf(ch.avatar);
        if(i>=0&&!group.disabled_members?.includes(ch.avatar)) await setMemberMuted(ch.avatar,true,cmd=>c.executeSlashCommandsWithOptions(cmd));
        guard(false);
        if(i>=0&&!currentGroup(ctx())?.disabled_members?.includes(ch.avatar)) throw new Error('角色未静音');
    } else {
        const r=write('undo');
        if(r.status==='attached') await save();
        // 旧回执（遗留只读）：那时封进区间的段照旧按回执还原一次，之后这类账不再新生
        if(legacy?.closed&&!legacy.undone){ await restoreSegment(c,{avatar:ch.avatar,after:legacy.after,before:legacy.before}); legacy.undone=true; await save(); }
        guard();
        // 静音跟着读口走：撤掉以后此刻在场、静音归系统（sys_muted）才解除；她手动静音的不碰
        const g=currentGroup(ctx()),i=g?.members.indexOf(ch.avatar)??-1;
        if(i>=0&&g.disabled_members?.includes(ch.avatar)&&!c.chatMetadata.rpeManualMuted?.[ch.avatar]&&presentAt(windowAnchors(c),ch.avatar,c.chat.length)){
            let owned=!!(legacy?.muted||legacy?.muting)&&!legacy?.wasDisabled;
            if(!owned&&state.sysMuteTrack&&g.id!=null)try{const s=await api('sys-muted',{groupId:String(g.id)});owned=!!s?.avatars?.includes(ch.avatar);}catch{}
            guard();
            if(owned) await setMemberMuted(ch.avatar,false,cmd=>c.executeSlashCommandsWithOptions(cmd));
        }
    }
    guard();
    if(l.id) await ackLeave(chatKey,{id:l.id,version:l.version,action:l.action,result});
    if (valid() && l.action !== 'undo') { if (state.remote?.avatar === ch.avatar) state.remote = null;
        auto.remote.delete(ch.avatar); }
}
// 快捷按钮：接／让他进来＝进场，不理＝作废（后台定，这里只传信号）
async function autoAnswer(who, answer, avatar = null) {
    const chatKey = state.chatKey;
    const ringing = auto.ringing?.avatar === avatar ? auto.ringing : null;
    if (ringing && answer === '接') {
        if (!contactIdle()) return;
        const c = ctx();
        for (const call of phoneCalls(c)) if (!await contactHangup(call)) return;
        auto.ringing = null; render();
        if (await syncNow(true) === false) return;
    }
    const r = await api('knock-answer', { chatKey, who, avatar, answer }, answer === '接' && ringing ? 240000 : undefined);
    if (answer === '转消息') { auto.ringing = null; render(); contactPanel?.write(avatar); await autoPeek(); return; }
    if (ringing) {
        if (!r?.ok) { globalThis.toastr?.warning(r?.why ?? `${who}的来电没接上。`, 'RP：幕后'); await autoPeek(); return; }
        auto.ringing = null; render();
        if (r.knock) await keepDraft(() => autoKnock(r.knock));
        await autoPeek();
        return;
    }
    if (!r?.ok) { globalThis.toastr?.warning(`${who}没有候着的叩门。`, 'RP：幕后'); return; }
    await autoPeek();
    globalThis.toastr?.info(r.forced === '作废' ? `${who}这次没进场。` : `${who}进场了：你写一句${who}就接。`, 'RP：幕后', { timeOut: 6000 });
}

function presenceResidentIssues(c) {
    return (c.characters??[]).filter(ch=>{
        const seg=c.chatMetadata?.contextIsolation?.anchors?.[ch.avatar]?.segments?.[0];
        return seg?.from>0&&residentFromStart(c,{avatar:ch.avatar,name:ch.name,firstSnapshot:state.firstMemberSnapshot});
    });
}
function presenceWords(segments=[]) {
    if(!segments.length)return '从头在场（未另记区间）';
    return segments.map(s=>s.from===0?(s.to==null?'从头在场':'从头在场，至第 '+s.to+' 条'):s.to==null?'第 '+s.from+' 条起在场':'第 '+s.from+'–'+s.to+' 条在场').join('、');
}
async function pickPresence() {
    const c=ctx(),chatKey=state.chatKey,epoch=state.epoch;
    const pending=await autoPeek({returnReply:true}); // 已达成或被后来取代的旧待办先自动结清。
    if(!pending||state.chatKey!==chatKey||state.epoch!==epoch||ctx().chat!==c.chat)return;
    const residents=presenceResidentIssues(c);
    const issues=Object.entries(c.chatMetadata?.rpeLeaveRetries??{}).filter(([,r])=>r?.count>=3).map(([key,r])=>{
        const event=(pending?.left??[]).find(e=>e.id===key);
        const ch=(c.characters??[]).find(x=>x.avatar===event?.avatar)||null;
        const segs=c.chatMetadata?.contextIsolation?.anchors?.[ch?.avatar]?.segments??[];
        return event&&ch?{key,event,ch,segs:structuredClone(segs),candidate:segs.filter(x=>x?.to!=null&&x.to>x.from).at(-1)??null}:null;
    }).filter(Boolean);
    const rows=[
        ...residents.map(ch=>{
            const before=c.chatMetadata.contextIsolation.anchors[ch.avatar].segments;
            return '<tr><td>'+escapeHtml(ch.name)+'</td><td>'+escapeHtml(presenceWords(before))+'</td><td>'+escapeHtml(presenceWords([{...before[0],from:0},...before.slice(1)]))+'</td></tr>';
        }),
        ...issues.map((x,i)=>{
            const after=x.candidate?'确认最后一段已封（'+presenceWords([x.candidate])+'），补静音并结清':'补一段从头到指定离场条号的在场区间，静音并结清';
            return '<tr><td>'+escapeHtml(x.ch.name)+'</td><td>'+escapeHtml(presenceWords(x.segs))+'</td><td>'+escapeHtml(after)+'<br>离场条号 <input type="number" min="0" max="'+(c.chat.length-1)+'" value="'+x.event.at+'" data-presence-index="'+i+'"></td></tr>';
        })
    ];
    if(!rows.length){render();return;}
    const html='<h3>核对在场</h3><table><thead><tr><th>名字</th><th>现在</th><th>建议改成</th></tr></thead><tbody>'+rows.join('')+'</tbody></table><p>核对条号和区间后再确认；后续段保留。</p>';
    const chosen=new Map();
    const ok=await c.callGenericPopup(html,c.POPUP_TYPE.CONFIRM,'',{okButton:'照这样改',cancelButton:'关闭',
        onClosing:popup=>{for(const input of popup.dlg.querySelectorAll('[data-presence-index]'))chosen.set(Number(input.dataset.presenceIndex),Number(input.value));return true;}});
    const guard=()=>{if(state.chatKey!==chatKey||state.epoch!==epoch||ctx().chat!==c.chat)throw Error('聊天已切换');};
    if(!ok)return;
    guard();
    for(const ch of residents){
        guard();const rec=c.chatMetadata?.contextIsolation?.anchors?.[ch.avatar];if(rec)rec.rpeManualRevision=crypto.randomUUID();
        await repairResidentSegment(c,{avatar:ch.avatar,name:ch.name,firstSnapshot:state.firstMemberSnapshot});
    }
    for(let i=0;i<issues.length;i++){
        guard();
        const x=issues[i],at=chosen.get(i),source=x.event;
        if(!Number.isInteger(at)||at<0||at>=c.chat.length)throw Error('离场条号无效');
        if(!sameText(fingerprintMessage(c.chat[source.at],speakerOf(c.chat[source.at],fallbackAvatar(c))),source.fp))throw Error('来源消息已改变');
        const now=c.chatMetadata?.contextIsolation?.anchors?.[x.ch.avatar]?.segments??[];
        if(JSON.stringify(now)!==JSON.stringify(x.segs))throw Error('在场区间已改变，请重新核对');
        const anchor=c.chatMetadata?.contextIsolation?.anchors?.[x.ch.avatar];if(anchor)anchor.rpeManualRevision=crypto.randomUUID();
        const g=currentGroup(c),member=g?.members.indexOf(x.ch.avatar)??-1,wasDisabled=!!g?.disabled_members?.includes(x.ch.avatar);
        // T169 第 2 组②：她选定的那一楼记一条离场（同自动离场，不记回执）；记不上（那楼不能挂）照旧补一段封上
        let status='achieved';
        if(!x.candidate){status='applied';
            const w=writeVerdictLeave({chat:c.chat,avatar:x.ch.avatar},at,{opKey:x.key,generating:activeGeneration({readOnly:true}),newId:()=>c.uuidv4?.()??crypto.randomUUID()});
            if(w.status==='attached'){await c.saveChat?.();await c.saveMetadata();}
            else if(w.status!=='replay')await closeSegment(c,{avatar:x.ch.avatar,name:x.ch.name,at,resident:true,disabled:wasDisabled});}
        if(member>=0&&!currentGroup(c)?.disabled_members?.includes(x.ch.avatar)){
            await setMemberMuted(x.ch.avatar,true,cmd=>c.executeSlashCommandsWithOptions(cmd));
            if(!currentGroup(c)?.disabled_members?.includes(x.ch.avatar))throw Error('角色未静音');
        }
        if(await syncNow(true)===false)throw Error('在场区间未同步');
        await ackLeave(chatKey,{id:source.id,version:source.version,action:source.action,result:status});
        delete (c.chatMetadata.rpeLeaveRetries??{})[x.key];await c.saveMetadata();
    }
    await syncNow(true);
    render();
}
// ---------- 事件 ----------

async function stripReplyMarks(id, event = 'read') {
    const c = ctx(), m = c.chat?.[id];
    if (!m || m.is_user || !localTarget(c)) return;
    const speaker = speakerOf(m, fallbackAvatar(c));
    // 代回行在前、状态行在后：两行从末尾各读各的，代回写坏不影响时段地点
    if (typeof keepSeen === 'function' && keepSeen(m)) ctx().saveChat?.();
    const proxy = typeof captureProxy === 'function' && captureProxy(m);
    const status = captureStatusBoard(m, speaker, event, statusActive(c));
    const proxyAfter = typeof captureProxy === 'function' && captureProxy(m);
    const door = captureDoorHandoff(m, speaker, event);
    if (!door && !status && !proxy && !proxyAfter) return;
    const draft = m.extra?.rp_status?.[m.swipe_id ?? 0];
    if (door && status && draft) draft.fp = fingerprintMessage(m, speaker);
    c.updateMessageBlock(id, m);
    await c.saveChat();
}


const { eventSource, eventTypes } = ctx();
const on = (name, fn) => { if (eventTypes[name]) eventSource.on(eventTypes[name], fn); };

document.addEventListener('click', event => {
    if(event.target?.closest?.('.rpe-presence-check')) { pickPresence().catch(e=>globalThis.toastr?.warning(e.message,'核对在场')); return; }
    const guideOpen = event.target?.closest?.('.rpe-guide-open'), guidePicked = event.target?.closest?.('.rpe-guide-pick'), guideWritten = event.target?.closest?.('.rpe-guide-write');
    if (guideOpen) { if (state.guide.open) { state.guide = { open: false, items: [] }; render(); } else askGuide(true); return; }
    if (guidePicked) { guidePick(guidePicked); return; }
    if (guideWritten) { guideWrite(); return; }
    const way = event.target?.closest?.('.rpe-door-way');
    const cancel = event.target?.closest?.('.rpe-door-cancel');
    const knockAnswer = event.target?.closest?.('.rpe-knock-answer');
    if (knockAnswer && state.chatKey) { autoAnswer(knockAnswer.dataset.who, knockAnswer.dataset.answer, knockAnswer.dataset.avatar || null).catch(() => {}); return; }
    if (way) {
        const w = way.dataset.way;
        const mode = w === '去找他' ? 'go' : w === '消息' || w === '电话' ? 'remote' : 'come';
        const { who, avatar = '' } = way.dataset;
        const bucket = ['他过来', '电话', '消息'].includes(w) ? w : '其他';
        const counts = doorOpenCounts[bucket] ??= { clicks: 0, attached: 0, reasons: {} };
        counts.clicks++;
        let door;
        try { door = doorOpenOperation(who, avatar || null, bucket, mode, counts); }
        catch { settleDoorOpen(counts, 'intent-error'); }
        const entered = enterChar(who, avatar || null, { mode, ...(mode === 'remote' ? { way: w } : {}) }, door);
        entered.then(refreshDoor).catch(() => {});
        if (door) void entered.then(door.finish, () => door.finish(false)).catch(() => {});
    } else if (cancel && state.chatKey) {
        api('arrival-request', { chatKey: state.chatKey, who: cancel.dataset.who, cancel: true }).then(refreshDoor).catch(() => {});
    }
}, true);
const countPanelMessageChange = () => {
    state.panelMessageChange = (state.panelMessageChange ?? 0) + 1;
};
eventSource.makeFirst?.(eventTypes.CHAT_CHANGED, stChatId => {
    countPanelMessageChange();
    const c = ctx(), { groupId } = c, avatar = fallbackAvatar(c);
    const identified = groupId === null ? avatar : currentGroup(c)?.chat_id === stChatId;
    state.epoch++;
    state.loadedWindow = typeof stChatId === 'string' && stChatId.trim() && identified ? { ids: { stChatId, groupId: groupId === null ? null : String(groupId) }, chat: c.chat, avatar } : null;
    void refreshDeclarationsPanel();
});
const panelMessageEvents = ['CHAT_CHANGED', 'MESSAGE_SENT', 'MESSAGE_RECEIVED', 'MESSAGE_EDITED',
    'MESSAGE_DELETED', 'MESSAGE_SWIPED', 'MESSAGE_UPDATED'];
const panelMessageIdle = () => (state.panelMessageChange ?? 0) === (state.panelMessageChangeEnd ?? 0);
for (const event of panelMessageEvents) {
    if (!eventSource.makeFirst) on(event, countPanelMessageChange);
    else if (event !== 'CHAT_CHANGED' && eventTypes[event]) eventSource.makeFirst(eventTypes[event], countPanelMessageChange);
}
on('CHAT_CHANGED', id => {
    if (state.loadedWindow && id !== state.loadedWindow.ids.stChatId) return;
    state.eventCorrectionsPanel?.recheck();
    if (state.guide.open) {
        state.guide = guideClosed();
        render();
    }
    changeChat();
});
for (const event of ['PERSONA_CHANGED', 'SETTINGS_UPDATED']) on(event, () => { personaWatch.check(); void sendPersona().catch(() => {}); });
for (const name of ['MESSAGE_SENT', 'MESSAGE_RECEIVED', 'MESSAGE_EDITED', 'MESSAGE_DELETED', 'MESSAGE_SWIPED', 'MESSAGE_UPDATED', 'GROUP_UPDATED']) {
    on(name, (id) => {
        if (guideStaleOn(name) && state.guide.open) {
            state.guide = guideClosed();
            render();
        }
        if (name === 'MESSAGE_EDITED' || name === 'MESSAGE_SWIPED' || name === 'MESSAGE_RECEIVED') {
            stripReplyMarks(id, name === 'MESSAGE_EDITED' ? 'edit' : 'read').catch(() => {});
        }
        if (name === 'GROUP_UPDATED') { state.permissionChanges = (state.permissionChanges ?? 0) + 1; watchMembers(); }
        scheduleSync();
        if (typeof applyStepOut === 'function' && name !== 'GROUP_UPDATED') void applyStepOut().catch(() => {});   // 后台断联时删改楼也能恢复
        if (name !== 'MESSAGE_SENT') refreshDoor();
        if (name === 'MESSAGE_RECEIVED') askGuide(false).catch(() => {});
    });
}
on('OAI_PRESET_CHANGED_AFTER', restoreCameraPrompts);
for (const name of ['GENERATION_ENDED', 'GENERATION_STOPPED']) on(name, () => {
    clearPrompts();
    if (state.generation?.epoch === state.epoch || state.pendingSyncEpoch === state.epoch) { state.generation = null; scheduleSync(0); }
});
// 旁白那一段写完了（N-292、D-169）：叙述用了"我"就提醒你重写；这一段递过"谁要露面"、末尾也点了他的名，就先在后台把他进场那份理好，再问你。
// 没点名：这次不问（后台下一段旁白再带一回，还没写到这个时段就不再递）。发消息、打电话来的人每说完一条，轻轻问一句要不要让他回去忙。
on('MESSAGE_RECEIVED', () => {
    const c = ctx(), last = c.chat?.at(-1);
    if (!last || last.is_user || !state.chatKey) return;
    const who = speakerOf(last, fallbackAvatar(c));
    // 叩门那条（autoKnock 叫他写的）：发消息、打电话来的带上记号，同屋别的有卡的人看不见；上门的不带
    const at = c.chat.length - 1;
    // T272：本段里玩家最近一次手动选择优先（和场面表、远程名单同一个 markCovers）。选了电话、消息按所选补；选了在场就不补，之前留下的远程记号也不算
    let manualRemote = null, faced = false;
    if (c.chat.some(m => m.extra?.rp_board?.people)) {
        const anchors = typeof historyAnchors === 'function' ? historyAnchors(c).anchors : anchorMap(c);
        const choice = choiceHere(c, state, currentGroup(c), who, fallbackAvatar(c), at, { anchors, presence: presenceOptions(c) ?? {} });
        faced = choice?.status === '在场';
        if (choice?.way) manualRemote = { who: last.name, way: choice.way };
    }
    if (faced) auto.pending.delete(who);
    const knock = faced ? null : manualRemote ?? auto.pending.get(who) ?? auto.remote?.get(who) ?? (typeof dialedWay === 'function' ? dialedWay(c, who, at) : null);
    if (knock && localTarget(c)) {
        auto.pending.delete(who);
        if (['消息', '电话'].includes(knock.way) && !last.extra?.rp_vis) { last.extra = { ...(last.extra ?? {}), rp_vis: { from: knock.who, fromAvatar: who, way: knock.way } }; c.saveChat().catch(() => {}); }
    }
    const r = state.remote;
    if (r && r.chatKey === state.chatKey && who === r.avatar) {
        // 先问后台他是不是还在外头：两人当面碰上了（试玩 10/7：她走到他等着的那条街），就不再提醒、不再当远程
        syncNow(true).catch(() => {}).then(() => api('board', { chatKey: r.chatKey })).then(b => {
            const p = (b?.people ?? []).find(x => r.avatar ? x.avatar === r.avatar : x.name === r.who && b.people.filter(p=>p.name===r.who).length===1);
            if (p && p.status !== 'remote') { if (state.remote === r) state.remote = null; return; }
            globalThis.toastr?.info(`${r.who}人还在外头，这是${r.how}。聊完了点这里让${r.who}回去忙（离场）。`, 'RP：幕后', { timeOut: 12000, onclick: () => { leaveChar(r.who).catch(() => {}); } });
        }).catch(() => {});
    }
    if (who !== 'narrator') return;
    // 同步部分在第一个 await 之前完成；第一人称提醒也不能让内部记号漏进正文。
    stripReplyMarks(c.chat.length - 1).catch(() => {});
    if (narratorSaysI(last.mes)) {
        globalThis.toastr?.warning('旁白这段的叙述用了"我"，写成了某个人的口吻。点这里重写这一段（原来那段留在左边）。', 'RP：幕后', { timeOut: 20000, onclick: () => writeST(() => $('#chat .last_mes .swipe_right').first().trigger('click')) });
        return;
    }
    // 交接随现有 sync 提交，autoDrive 的现有同步屏障之后才计算候选。
    // 不读可能过时的门名单，不另发亮门/准备请求；关闭自动时仍留着依据待重试。
});
// 这一次实际发出去多长（N-288）：字数现量，token 数用 ST 自己的算法（它就按这个砍聊天记录），算好了下一轮带给后台。
// 只量我们注入过的那次生成；不等它算完（不拖慢发送）。
on('CHAT_COMPLETION_PROMPT_READY', (e = {}) => {
    if (!e.dryRun && state.cameraGenerating) state.lastCameraPrompt = structuredClone(e.chat ?? []);
    if (e.dryRun || !state.measuring || state.drafting) return;
    state.measuring = false;
    const text = (e.chat ?? []).map(m => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map(x => x?.text ?? '').join('') : '')).join('\n');
    const last = { lastChars: text.length, lastOurs: state.oursChars ?? 0 };
    state.lastPrompt = last;
    const count = ctx().getTokenCountAsync;
    if (typeof count === 'function') Promise.resolve().then(() => count(text)).then(t => { if (state.lastPrompt === last && t > 0) last.lastTokens = t; }).catch(() => {});
});
// 断联交还给 ST 用的三样内存记号（T271）：刚发出的那句有没有人答、ST 这一轮在不在叫人（静默生成不算）
on('MESSAGE_SENT', () => { auto.sent = ctx().chat?.at(-1) ?? null; });
for (const eventName of ['MESSAGE_RECEIVED', 'MESSAGE_DELETED']) on(eventName, () => { auto.sent = null; });
on('GROUP_WRAPPER_STARTED', ({ type } = {}) => { if (auto.handed && type !== 'quiet') auto.stRound = true; });
on('GROUP_WRAPPER_FINISHED', () => { auto.stRound = false; });
// 放在原有处理器后面，写法区别开：既有测试按原处理器的开头一行截取
on('GROUP_WRAPPER_FINISHED', function askFollow(e) { if (!e?.type || e.type === 'normal') setTimeout(() => followUp().catch(error => console.warn('[RP：幕后] 追加消息没叫成', error?.message)), 800); });
// 一个人的时候（N-276）：群里的人都静音了、玩家这句没人接——旁白卡在这个群里就让它写周围的动静
// 有卡的人在场时（场记章程 #7、B4）：他们答完以后问后台一次，玩家这句是冲着没卡的人的，旁白接一手（cameraJoin）
on('GROUP_WRAPPER_FINISHED', (e = {}) => {
    const origin = editOrigin(), epoch = state.epoch, chat = ctx().chat, last = chat?.at(-1), type = e.type;
    const order = state.cameraSourceOrder = (state.cameraSourceOrder ?? 0) + 1, draft = last?.mes, swipe = last?.swipe_id;
    const here = () => settings().enabled && state.opened !== false && state.status?.enabled !== false
        && state.epoch === epoch && localEdit(origin) && ctx().chat === chat && chat?.at(-1) === last;
    let awaitingConfirmation = false;
    let current;
    const permission = state.cameraPermission;
    const cameraAvailable = () => {
        if (settings().camera === false) return false;
        const c = ctx(), group = currentGroup(c), cam = group && cameraOf(c);
        return cam && group.members.includes(cam.avatar);
    };
    const valid = () => here() && permission === state.cameraPermission
        && last?.mes === draft && last?.swipe_id === swipe && !state.leaveWindow?.changes && current?.() && cameraAvailable();
    const register = () => {
        const { collapsed, synced, cameraIntent: prior } = state;
        if (!(collapsed?.before > chat.length) || !valid() || prior?.order >= order) return;
        const intent = result => handoff(result, true);
        intent.pending = () => valid() && sameCollapse(collapsed, synced);
        intent.resume = candidate => valid() && autoDrive(type, intent, candidate).then(intent);
        if (prior && prior === state.panelConfirmation?.handoff && prior.pending()) state.panelConfirmation.handoff = intent;
        state.cameraIntent = Object.assign(intent, { order, valid });
    };
    const handoff = async (result, confirmed = false) => {
        if (!confirmed && result === 'pending-confirmation' && state.collapsed) { awaitingConfirmation = true; register(); }
        const off = result?.off;
        const eligible = confirmed ? valid : here;
        if ((!confirmed && awaitingConfirmation) || !eligible() || typeof off !== 'function') return;
        let p = confirmedPermission(ctx());
        if (!off()) { if (!confirmed && state.collapsed && result.source?.()) register(); return; }
        const prior = state.cameraAttempt;
        if (prior?.window === origin.window && prior.epoch === epoch && prior.last === last && prior.active()) return;
        let currentOff = off;
        const active = () => eligible() && currentOff() && (!p || canAdopt(p));
        const attempt = state.cameraAttempt = { window: origin.window, epoch, last, active };
        const owned = () => state.cameraAttempt === attempt && eligible();
        // 冷确认可换票；进入镜头后，问答只认进入时的票和凭据。
        const consume = (off, confirmed) => owned() && canAdopt(p = confirmed) && typeof off === 'function' && (currentOff = off)()
            && cameraTurn(type, { here: owned, off, p });
        return confirm(off, p, consume).finally(() => {
            if (state.cameraAttempt === attempt) state.cameraAttempt = null;
        });
    };
    handoff.captureSource = check => { current ??= check; };
    const confirm = async (off, p, consume) => {
        if (p) return consume(off, p);
        if (!cameraAvailable()) return;
        const clock = permissionClock(), flight = state.syncFlight, collapsed = state.collapsed;
        if (flight?.epoch === epoch && await flight.promise === false && state.syncOwner === flight && state.collapsed !== collapsed) register();
        if (!here() || permissionClock() !== clock || (flight?.epoch === epoch && !cameraAvailable())) return;
        p = confirmedPermission(ctx());
        if (!p && !flight?.full) {
            if (await syncNow() === false) { if (state.collapsed !== collapsed) register(); return; }
            p = confirmedPermission(ctx());
        }
        if (!here() || permissionClock() !== clock || !p) return;
        if (off()) return consume(off, p);
        // 本轮同步已正式确认，按新凭据重查开关；不给后续确认登记镜头交接。
        return autoDrive(type, undefined, p).then(result => consume(result?.off, p));
    };
    setTimeout(() => {
        if ((type && type !== 'normal') || !here() || !last) return;
        if (state.confirmed) confirmedPermission(ctx());
        return autoDrive(type, handoff).then(handoff).catch(() => {});
    }, 50);
});
async function cameraTurn(type, { force = false, here, off, p } = {}) {
    if (!settings().enabled || !state.chatKey || settings().camera === false) return false;
    if (type && type !== 'normal') return false;
    const c = ctx(), group = currentGroup(c), cam = cameraOf(c);
    if (!group || !cam || !group.members.includes(cam.avatar)) return false;
    const avatar = cam.avatar, originalAt = group.members.indexOf(avatar);
    const valid = () => here?.() && canAdopt(p) && off() && settings().camera !== false
        && !activeGeneration({ readOnly: true }) && (ctx().chat.at(-1)?.is_user || !typingNow())
        && currentGroup(ctx()) === group && group.members[originalAt] === avatar && group.members.lastIndexOf(avatar) === originalAt
        && cameraOf(ctx())?.avatar === avatar;
    const playerAt = c.chat.findLastIndex(m => m?.is_user), player = c.chat[playerAt];
    const key = player && `${playerAt}:${fingerprintMessage(player, 'user')}`;
    if (state.cameraDone?.window !== state.loadedWindow || state.cameraDone?.epoch !== state.epoch)
        state.cameraDone = { window: state.loadedWindow, epoch: state.epoch, rows: new WeakMap(), asked: new WeakMap() };
    const { rows, asked } = state.cameraDone, done = () => rows.get(player) === key;
    const mark = () => { if (player) rows.set(player, key); };
    const trigger = (allowed = valid) => cameraTrigger(c, group, avatar, mark, () => force || (allowed() && !done()));
    if (!force) {
        if (!valid()) return false;
        let board;
        try {
            board = await api('board', { chatKey: state.chatKey });
            if (!valid()) return false;
            if (!Array.isArray(board?.people) || board.people.some(p => typeof p?.card !== 'boolean' || !p.name || typeof p.name !== 'string'
                || !['present', 'remote', 'unknown', 'absent', 'away', 'never'].includes(p.status))) throw Error('在场状态尚未确认，请核对后重试');
        } catch (error) {
            if (!valid()) return false;
            auto.executionStatus = { source: 'camera', result: 'error', reason: error.message };
            globalThis.toastr?.warning(error.message, 'RP：幕后'); render(); return false;
        }
        const cards = board.people.filter(p => p.card && p.name !== '旁白');
        const active = cards.filter(p => ['present', 'remote'].includes(p.status));
        const open = members(c).filter(m => !m.disabled);
        if (cards.some(p => p.status === 'unknown') || active.some(p => !open.some(m => m.avatar === p.avatar))) {
            const reason = '有卡的人的在场状态或静音需要核对，请解除静音或纠正在场后重试接话';
            auto.executionStatus = { source: 'camera', result: 'muted', reason };
            globalThis.toastr?.warning(reason, 'RP：幕后'); render(); return false;
        }
        if (active.length) return cameraJoin(c, { valid, done, asked, trigger, playerAt, player, key });
    }
    if (!force && !c.chat?.at(-1)?.is_user) return false;
    return trigger();
}
async function cameraTrigger(c, group, avatar, mark, allowed) {
    if (!allowed()) return false;
    const at = group.members.indexOf(avatar);
    if (at < 0) return false;
    mark();
    await c.executeSlashCommandsWithOptions(`/trigger await=true ${at}`);
    return true;
}
// 有卡的人在场、他们这一轮答完了：问后台这一句旁白要不要接（玩家点名了在场的没卡的人、或者接着跟上一条旁白里开口的人说话）。
async function cameraJoin(c, { valid, done, asked, trigger, playerAt, player, key }) {
    const speaker = m => speakerOf(m, fallbackAvatar(c));
    const allowed = () => valid() && settings().cameraJoin !== false && !done()
        && c.chat[playerAt] === player && cameraJoinPoint(c.chat, { speaker })?.key === key;
    if (asked.get(player) === key || !allowed()) return false;
    const present = presentNames(c);
    const r = await api('camera-turn', { chatKey: state.chatKey, recentUser: String(player.mes ?? ''), present }).catch(() => null);
    if (asked.get(player) === key || !allowed()) return false;
    // 合法结算覆盖上一稿的问答记录，空场仍按实际发令记录裁定。
    asked.set(player, key);
    if (r?.speak === true) return trigger(allowed);
    if (r?.speak !== false) globalThis.toastr?.warning('旁白接话未确认。', 'RP：幕后');
    return false;
}
// 有卡的人进场、离场（N-292，用户 10/6）：静音只表示"这会儿不说话"；在不在场由进场、离场记（用你的上下文隔离扩展记在场区间，
// 后台跟着它算谁听见了什么）。进场：拉进群（在群里静音着就取消静音）→ 记从这一条起在场 → 后台替他理一次怎么来的、为什么来、
// 到场看见什么 → 让他先开口。
const hasCommand = name => !!ctx().SlashCommandParser?.commands?.[name];
const run = cmd => ctx().executeSlashCommandsWithOptions(cmd).catch(() => null);
// 系统名单归属按角色计数；嵌套和交叠调用各自释放，最后一个结束才放开。
function acquireMemberChange(avatar) {
    const entering=state.entering;
    entering.set(avatar,(entering.get(avatar)??0)+1);
    let held=true;
    return () => {
        if(!held)return;
        held=false;
        const count=entering.get(avatar);
        if(count>1)entering.set(avatar,count-1);else entering.delete(avatar);
    };
}
async function changeMembers(avatars, apply, beforeSave, still) {
    const c=ctx(),group=currentGroup(c),releases=[...new Set(avatars)].map(acquireMemberChange);
    try { return await apply(); }
    finally {
        // ST 没发 GROUP_UPDATED 或命令部分成功后报错时，也让基线跟上。
        try { if(ctx().chat===c.chat&&currentGroup(ctx())===group&&(still?.()??true)){watchMembers(beforeSave);followBase();} }
        finally { for(const release of releases)release(); }
    }
}
// 系统改静音统一从这里走；直接保存名单也使用同一个 changeMembers。
async function setMemberMuted(avatar, disabled, execute = run, beforeSave, still) {
    const group=currentGroup(ctx()),at=group?.members.indexOf(avatar)??-1;
    if(at<0)return;
    if(!disabled&&typeof stepOutMembers==='function'&&stepOutMembers(ctx()).includes(avatar))return;   // T274
    const was=!!group.disabled_members?.includes(avatar);   // T154h：改之前群里是不是已经静音
    const result=await changeMembers([avatar],()=>execute(`/member-${disabled?'disable':'enable'} ${at}`),beforeSave,still);
    // T154h：只在系统这次真把状态翻转了才记归属（静音）/交还（解除）；本来就是目标状态的不记不还（已是静音不能证明是系统刚静音的）
    if(typeof markSysMuted==='function'){const now=currentGroup(ctx());if(now&&now.id==group.id&&was!==!!disabled&&!!now.disabled_members?.includes(avatar)===!!disabled&&!(disabled&&ctx().chatMetadata?.rpeManualMuted?.[avatar]))await markSysMuted(group,[avatar],!!disabled);}
    return result;
}
function cardNamed(c, who, avatar = null) {
    const group=currentGroup(c),members=group?.members??[c.characters?.[c.characterId]?.avatar].filter(Boolean);
    return cardNamedInGroup(c.characters??[], members, who, avatar, c.chatMetadata?.rpeCardChoices?.[state.chatKey]);
}
async function resolveCard(who, avatar = null, { interactive = true, retry = false } = {}) {
    const c=ctx(),chatKey=state.chatKey,epoch=state.epoch,group=currentGroup(c),cards=c.characters??[];
    const here=()=>chatKey===state.chatKey&&epoch===state.epoch&&ctx().chat===c.chat;
    if (String(avatar??'').startsWith('face:')) return null;
    if (!group) return cardNamed(c,who,avatar??cards[c.characterId]?.avatar);
    const choices=(c.chatMetadata.rpeCardChoices??={})[chatKey]??={};
    const remember=async (ch,fill=true)=>{
        if(!ch||!here())return null;
        if(choices[who]?.avatar===ch.avatar&&!choices[who].synced){
            const choice=choices[who];
            const previousStatus=choice.status;
            choice.status='unsaved';
            try {
                const r=await api('card-choice',{chatKey,name:who,avatar:ch.avatar,...(fill?{mode:'fill'}:{})});
                if(!here()||choices[who]!==choice)return null;
                if(!r.ok&&r.reason==='choice-changed'){if(!choice.synced&&choice.status==='unsaved')choice.status=previousStatus;return null;}
                if(!r.ok)throw Error(r.why||'认卡选择尚未保存');
                choice.synced=true;choice.status='confirmed';await c.saveMetadata();
            } catch(error) { if(here()){choice.synced=false;choice.status='unsaved';state.note=`认卡后台未保存：${String(error.message).slice(0,100)}；可以重新认卡。`;await c.saveMetadata();render();}throw error; }
        }
        return here()?ch:null;
    };
    const resolved=cardNamed(c,who,avatar??choices[who]?.avatar);
    if(resolved&&!retry)return remember(resolved);
    if(avatar&&!retry)return null;
    // 自动动作只记录待确认，不弹窗；被动刷新根本不进入这里。
    if(!interactive){
        if(!choices[who]||choices[who].asked&&!choices[who].avatar){choices[who]={status:'pending',avatar:null};await c.saveMetadata();}
        if(here())render();return null;
    }
    if(state.cardFlight?.epoch===epoch)return null;
    const task={epoch,chatKey};state.cardFlight=task;
    const previous=choices[who];
    choices[who]={...previous,status:'pending'};
    try {
        await c.saveMetadata();if(!here())return null;render();
        const inside=cards.filter(ch=>group.members.includes(ch.avatar)&&ch.name===who);
        const candidates=inside.length?inside:cards.filter(ch=>!isCamera(ch));
        let picked='';
        const html=`<p>${escapeHtml(who)}：请选择本局使用的卡文件。</p><select class="text_pole rpe-card-choice"><option value="">暂不选择</option>${candidates.map(ch=>`<option value="${escapeHtml(ch.avatar)}">${escapeHtml(ch.name)} · ${escapeHtml(ch.avatar)}</option>`).join('')}</select>`;
        const answer=await c.callGenericPopup(html,c.POPUP_TYPE.CONFIRM,'',{
            onOpen:popup=>{task.cancel=()=>popup.complete(c.POPUP_RESULT.CANCELLED);if(!here())void task.cancel();},
            onClosing:popup=>{picked=popup.dlg.querySelector('.rpe-card-choice')?.value??'';return true;},
        });
        if(!here())return null;
        if(typeof answer==='string')picked=answer;
        const ch=answer?candidates.find(ch=>ch.avatar===picked):null;
        // 取消一次选择不抹掉先前确认的身份；没有确认过的保持可重试。
        choices[who]=ch?{status:'unsaved',avatar:ch.avatar,synced:false}:previous?.avatar?{...previous,status:'cancelled'}:{status:'cancelled',avatar:null};
        await c.saveMetadata();if(!here())return null;
        return remember(ch,false);
    } finally { if(state.cardFlight===task)state.cardFlight=null;if(here())render(); }
}
async function resolveCastChoices(names = []) {
    const chatKey=state.chatKey,epoch=state.epoch,chat=ctx().chat;
    for(const who of new Set(names)) {
        if(chatKey!==state.chatKey||epoch!==state.epoch||chat!==ctx().chat)return;
        await resolveCard(who,null,{retry:true});
    }
}
const validAvatar = id => !id.includes('..') && (id.startsWith('face:') ? !!id.slice(5).trim() && !/[/\\]/.test(id)
    : /^[^<>:"/\\|?*\x00-\x1f]+\.(png|webp|jpe?g|gif)$/i.test(id));
const memberFiles = list => Array.isArray(list) && Array.from(list).every(id => typeof id === 'string' && /^[^<>:"/\\|?*\x00-\x1f]+\.png$/.test(id));
const doorOpenCounts = {};
function settleDoorOpen(counts, reason) {
    if (reason) counts.reasons[reason] = (counts.reasons[reason] ?? 0) + 1;
    else counts.attached++;
}
function doorOpenOperation(who, requested, bucket, mode, counts) {
    const c = ctx(), origin = editOrigin(), group = currentGroup(c), { chat, chatMetadata: metadata } = c;
    const { chatKey } = origin, { epoch, leaveWindow: gate } = state;
    const { groupId, stChatId } = chatIds(c);
    const newId = () => c.uuidv4?.() ?? crypto.randomUUID(), opKey = newId();
    const way = bucket === '他过来' ? '当面' : bucket;
    const card = bucket !== '其他' && group && cardNamed(c, who, requested), avatar = card?.avatar, name = card?.name;
    const active = ({ members, disabled_members: muted }) => memberFiles(members) && members.filter(id => id === avatar).length === 1
        && (muted === undefined || memberFiles(muted) && !muted.includes(avatar));
    const sameWindow = (now = ctx(), ids = chatIds(now)) => group && chatKey && sameEdit(origin) && epoch === state.epoch
        && groupId === ids.groupId && stChatId === ids.stChatId && currentGroup(now) === group
        && localTarget({ chat }, origin.window, { requireHead: true }) && now.chatMetadata === metadata && metadata?.rp_emergence?.chatKey === chatKey;
    const cardFailure = (now = ctx()) => {
        if (!manualLeaveEnabled() || state.leaveWindow !== gate || gate.chat !== chat || gate.metadata !== metadata) return 'disabled';
        if (typeof name !== 'string' || !requested && name !== who || !avatar || avatar.startsWith('face:')
            || card.name !== name || isCamera(card) || card.avatar !== avatar || cardNamed(now, who, requested) !== card
            || now.characters.filter(ch => ch.avatar === avatar || !requested && ch.name === who && group.members.includes(ch.avatar)).length !== 1)
            return 'card-ineligible';
    };
    const eligibility = () => sameWindow() ? cardFailure() : 'window-changed';
    let failure = bucket === '其他' ? 'way-invalid' : eligibility(), capture, result, arrival = 'arrive-unconfirmed', finished;
    return {
        card(ch) { if (ch !== card) failure ??= 'card-changed'; },
        capture(anchor, seg, message) {
            failure ??= eligibility();
            if (!failure) capture = captureSegmentOpen({ chat, metadata, chatKey, avatar, opKey, way }, anchor, seg, message, { generating: activeGeneration({ readOnly: true }), newId });
        },
        opened(value) { result = value; },
        arrival(got, remote) { arrival = segmentOpenArrivalFailure(got, remote, { avatar, chatKey, mode, way, bucket }); },
        async finish(ok) {
            if (finished) return;
            finished = true;
            let reason;
            try {
                reason = failure ?? capture?.reason ?? (ok !== true ? 'old-flow-failed' : arrival ?? eligibility()
                    ?? (active(group) ? null : 'card-disabled') ?? segmentOpenFailure(capture, result, activeGeneration({ readOnly: true })));
                if (reason) return;
                const roster = await confirmManualLeave(chatKey, () => 'confirmation-timeout');
                reason = !sameWindow() ? 'window-changed' : Array.isArray(roster) ? null : roster ?? 'eligibility-unconfirmed';
                if (reason) return;
                const publicationFailure = () => {
                    const [match, duplicate] = roster.filter(ch => ch.avatar === avatar || !requested && ch.name === who);
                    if (!match || duplicate || match.avatar !== avatar || match.name !== name || !inUse(match)
                        || !roster.every(ch => validAvatar(ch.avatar) && Object.hasOwn(ROLE_NOTES, ch.role))) return 'eligibility-unconfirmed';
                    return cardFailure() ?? (active(group) ? null : 'card-disabled');
                };
                reason = writeSegmentOpen(capture, { result, roster, generating: activeGeneration({ readOnly: true }), publicationFailure }).reason;
            } catch { reason = 'prepare-failed'; }
            finally { settleDoorOpen(counts, reason); }
        },
    };
}
async function enterChar(who, avatar = null, opts = {}, door = null) {
    const c = ctx(), group = currentGroup(c);
    if (!group) { globalThis.toastr?.warning('进场只在群聊里用。', 'RP：幕后'); return false; }
    const chatKey=state.chatKey,epoch=state.epoch,chat=c.chat;
    const here=()=>state.chatKey===chatKey&&state.epoch===epoch&&ctx().chat===chat;
    const ch = await resolveCard(who, avatar); door?.card(ch);
    if(!here())return false;
    if (!ch) { globalThis.toastr?.warning(`找不到「${who}」的卡。`, 'RP：幕后'); return false; }
    // 这是扩展自己拉进群的：群名单变了别当成玩家手动拉人（watchMembers），进场就走这一遍
    const copy=x=>x==null?null:structuredClone(x);
    const anchor=()=>c.chatMetadata.contextIsolation?.anchors?.[ch.avatar]??null;
    const before=copy(anchor()),wasMember=group.members.includes(ch.avatar),wasDisabled=!!group.disabled_members?.includes(ch.avatar);
    const manualMute=copy(c.chatMetadata.rpeManualMuted?.[ch.avatar]),length=chat.length;
    let prepared=null,preparedMute=null,arrivalId=null,failed=true,written=null;
    const dropLayer = opts.dialed && typeof addPresenceLayer === 'function' ? await addPresenceLayer(c) : null;
    if(!here())return false;
    const release=acquireMemberChange(ch.avatar);
    try {
        if (!group.members.includes(ch.avatar)) await run(`/member-add ${ch.avatar}`);
        if(!here())return false;
        let g = currentGroup(ctx()), at = g?.members.indexOf(ch.avatar) ?? -1;
        if (at < 0) { globalThis.toastr?.warning(`没能把${ch.name}加进群。`, 'RP：幕后'); return false; }
        if (g.disabled_members?.includes(ch.avatar)) await setMemberMuted(ch.avatar,false);
        if(!here())return false;
        // 从这一条起在场：之前这里说的话他没听见（没装上下文隔离扩展时，后台只能当他一直在）
        // T169 第 2 组（二）：手动进场先只在当时最后一楼记一条进场事件（不开段）；写不上照旧开段兜底。门那条照旧开段（门的影子依赖开段结果，第 4 组再收）
        const way = opts.mode === 'remote' && ['消息', '电话'].includes(opts.way) ? opts.way : null;
        if (opts.dialed) { state.coreDown = false; await syncNow(true); }
        if(!here())return false;
        if(auto.ringing?.avatar===ch.avatar){auto.ringing=null;render();}
        written = !door && typeof writeEnterFirst === 'function' ? await writeEnterFirst(c, group, ch, way ?? '当面', opts.out ? 'private' : !!opts.dialed) : null;
        if(!here())return false;
        if (!written) await openPresence(ch, null, door, way, opts.out ? 'private' : !!opts.dialed);
        if(!here())return false;
        prepared=copy(anchor());preparedMute=!!currentGroup(c)?.disabled_members?.includes(ch.avatar);
        const synced=await syncNow(true)!==false;
        const offline=!!(opts.dialed||opts.reply);   // 断联时也要叫得到：电话按钮、收件人回信
        let down=offline&&!synced&&!!(auto.unavailable||state.coreDown);
        if(!synced&&!down)throw Error('消息同步或撤销核验未完成，请重新同步后再进场');
        if(!here())return false;
        globalThis.toastr?.info(`${ch.name}进场中……`, 'RP：幕后', { timeOut: 6000 });
        const arrived=down?null:await arriveNow(ch, opts, door);
        if(!here())return false;
        down=down||offline&&!!arrived?.down;
        if(!down&&(!arrived||arrived.ok===false))throw Error(arrived?.why||'后台未确认进场，请重新核对身份与来源后重试');
        arrivalId=down?null:arrived.source_basis?.id??null;
        g = currentGroup(ctx()); at = g?.members.indexOf(ch.avatar) ?? -1;
        if(down&&opts.dialed)state.dialNotice={avatar:ch.avatar,text:`（这是一通电话：${c.name1}打给你的，对方还没说话，你不知道来意，由你先开口。你只听得见声音。）`};
        state.holdTurn=false;
        const speak=async()=>{ await run(`/trigger await=true ${at}`); };
        if(opts.dialed&&at>=0)auto.pending.set(ch.avatar,{who:ch.name,way});
        if(opts.out&&at>=0){
            const here=inRoom(c),camera=cameraOf(c)?.avatar,g=currentGroup(ctx());
            (c.chatMetadata.rp_emergence??={}).stepOut={avatar:ch.avatar,from:length,members:g.members.filter(a=>a!==ch.avatar&&a!==camera&&!g.disabled_members?.includes(a)&&here(a,chat.length))};
            await c.saveMetadata();await applyStepOut(c);
        }
        try { if (at >= 0) await (offline ? keepDraft(speak) : speak()); } finally { if(down)state.dialNotice=null; }
        if (here() && arrivalId) {
            const m = chat[length];
            if (!m || m.is_user || m.is_system || !String(m.mes??'').trim() || speakerOf(m, fallbackAvatar(c)) !== ch.avatar) throw Error('没有保存本次本人回复，请重新核对后再试');
            (m.extra ??= {}).rpeArrival = { id: arrivalId, avatar: ch.avatar,
                fp: fingerprintMessage(m, ch.avatar), sw: m.swipe_id ?? 0, sentAt: m.send_date ?? null };
            await c.saveChat?.();
            await syncNow(true);
        }
        failed=false;
        return true;
    } catch(error) {
        if(here()){state.note=`进场未完成：${String(error.message).slice(0,120)}；可重新认卡或同步后再试。`;globalThis.toastr?.warning(state.note,'RP：幕后');render();}
        if(here()&&arrivalId)try { await api('arrive',{chatKey,cancel:arrivalId}); } catch(cancelError) { console.warn('进场准备撤销未确认',cancelError); }
        return false;
    } finally {
        // 区间和消息仍属本次准备时才能撤回；静音只比较当前结果与准备结果。
        try { if(failed&&here()&&chat.length===length&&(written||prepared&&JSON.stringify(anchor())===JSON.stringify(prepared))){
            const anchors=c.chatMetadata.contextIsolation?.anchors;
            if(anchors&&!written){if(before)anchors[ch.avatar]=before;else delete anchors[ch.avatar];await c.saveMetadata();}
            // 进场事件同理：这次进场没走完，摘掉刚挂的那条（进场本身没发生，不是撤回已发生的操作，不记账）
            if(written&&here()&&dropEnterEvent(chat,written))await c.saveChat?.();
            const g=currentGroup(c),at=g?.members.indexOf(ch.avatar)??-1;
            if(here()&&at>=0){
                const currentMute=!!g.disabled_members?.includes(ch.avatar),unchanged=currentMute===preparedMute,rollbackMute=wasDisabled||!wasMember;
                if(unchanged&&currentMute!==rollbackMute)await setMemberMuted(ch.avatar,rollbackMute);
                // 结果不同就保留当前静音和已有标记；仍静音却丢了旧手动标记时补回。
                if(here()&&currentGroup(c)?.disabled_members?.includes(ch.avatar)&&manualMute!=null&&(unchanged||c.chatMetadata.rpeManualMuted?.[ch.avatar]==null)){
                    (c.chatMetadata.rpeManualMuted??={})[ch.avatar]=manualMute;
                    await c.saveMetadata();
                }
            }
            if(here())scheduleSync(0);
        }
        if(failed&&here()&&opts.dialed&&!wasMember&&currentGroup(c)?.members.includes(ch.avatar)){await setMemberMuted(ch.avatar,false);await run(`/member-remove ${currentGroup(c).members.indexOf(ch.avatar)}`);}
        if(failed&&here()&&dropLayer&&!state.synced?.hasAnchorProjection)await dropLayer();
        if(failed&&here()&&opts.out){delete c.chatMetadata.rp_emergence?.stepOut;await c.saveMetadata();await applyStepOut(c);} } finally { if(opts.dialed)auto.pending.delete(ch.avatar); release(); }
        // 名单基线跟上（群名单变了没发事件时，下一次比的时候别把他当成新拉进来的）
        const snap = memberSnapshot();
        if (snap && state.memberBase?.key === snap.key) state.memberBase = snap;
    }
}
// 后台替他理一次怎么来的、为什么来（main.arrive）；发消息、打电话来的记成远程
async function arriveNow(ch, opts = {}, door = null) {
    let got = null;
    const chatKey=state.chatKey,epoch=state.epoch;
    try { got = await api('arrive', { chatKey, who: ch.name, avatar: ch.avatar, mode: opts.mode ?? 'come', ...(opts.way ? { way: opts.way } : {}), ...(opts.dialed ? { dialed: true } : {}) }, 240000); }
    catch(error) { return {ok:false,why:failureView(error,'进场').text,down:coreDown(error)}; }
    if(chatKey!==state.chatKey||epoch!==state.epoch||got?.ok===false)return got;
    const remote = state.remote = /电话|消息/.test(got?.how ?? '') ? { who: ch.name, avatar: ch.avatar, how: /电话/.test(got.how) ? '打电话' : '发消息', chatKey: state.chatKey } : null;
    try { door?.arrival(got, remote); } catch { /* 观察失败只影响影子。 */ }
    return got;
}
// 玩家在群面板里直接把卡移出群（不是静音）：区间没关，后台会一直当他在场。和上一次看到的名单比，少了的有卡的人当作离场。
// 页面刚打开、切换聊天时只记名单，不触发；静音不算（名单没变）。disabled：静音名单（T070 三，比出玩家手动取消静音的人）
function memberSnapshot() {
    const c=ctx(),group=currentGroup(c),ids=chatIds(c);
    // 切窗期间群对象可能仍是旧的，名单也可能尚未装好，不能拿缺省空名单清标记。
    if(!group||ids.groupId==null||String(group.id)!==String(ids.groupId)||ids.stChatId==null||String(group.chat_id??'')!==String(ids.stChatId)||!Array.isArray(group.members)||!Array.isArray(group.disabled_members))return null;
    return group ? { key: `${group.id}|${group.chat_id ?? ''}`, members: [...(group.members ?? [])], disabled: [...(group.disabled_members ?? [])] } : null;
}
function watchMembers(beforeSave, preserveManual = false) {
    const c = ctx(), base = state.memberBase, snap = memberSnapshot();
    if(!snap)return;
    if (!localTarget(c)) return;
    const origin = editOrigin();
    state.memberBase = snap;
    if (!settings().enabled) return;
    const manual=c.chatMetadata.rpeManualMuted??={};
    const save=()=>c.saveMetadata().catch(error=>{state.note=`静音归属尚未保存：${error.message}`;render();});
    let cleaned=false;
    // 切窗时群名单可能来自别窗。保留明确归本窗的标记；同窗内手动解除仍清标记。
    const owner = c.chatMetadata.rp_emergence?.chatKey;
    for(const avatar of Object.keys(manual))if(!snap.disabled.includes(avatar)){
        if (owner && c.chatMetadata.rpeManualMutedBy?.[avatar] === owner
            && (preserveManual || state.restoringManualEpoch === state.epoch && !base?.disabled.includes(avatar))) continue;
        delete manual[avatar];if(c.chatMetadata.rpeManualMutedAt)delete c.chatMetadata.rpeManualMutedAt[avatar];if(c.chatMetadata.rpeManualMutedBy)delete c.chatMetadata.rpeManualMutedBy[avatar];cleaned=true;
    }
    if (!base || base.key !== snap.key) { if(cleaned)save();return; }
    const now = snap.members;
    const sources = state.panelArrivalSources ??= new WeakMap();
    const retired = card => !now.includes(card.avatar) || snap.disabled.includes(card.avatar);
    for (const card of c.characters ?? []) if (sources.has(card) && retired(card)) sources.delete(card);
    const source = (card, item, ticket = Symbol()) => {
        const { avatar, name } = card, { chat, chatMetadata: metadata } = c;
        const group = currentGroup(c), { epoch, leaveWindow } = state;
        if (!group) return null;
        const current = () => {
            const live = ctx(), { members, disabled_members: disabled } = group;
            return sources.get(card) === ticket && epoch === state.epoch && sameEdit(origin) && localTarget({ chat }, origin.window, { requireHead: true })
                && currentGroup(live) === group && live.chatMetadata === metadata
                && state.leaveWindow === leaveWindow && manualLeaveEnabled() && leaveWindow.chat === chat && leaveWindow.metadata === metadata
                && origin.chatKey && metadata?.rp_emergence?.chatKey === origin.chatKey
                && memberFiles(members) && memberFiles(disabled) && members.filter(a => a === avatar).length === 1 && !disabled.includes(avatar)
                && card.avatar === avatar && card.name === name && live.characters.filter(ch => ch.avatar === avatar).length === 1
                && cardNamed(live, name, avatar) === card && !isCamera(card);
        };
        const shadow = { card, avatar, name, chat, metadata, chatKey: origin.chatKey, current,
            capture(anchor, segment, message) {
                shadow.change = panelMessageIdle() ? (state.panelMessageChange ??= 0) : null;
                if (shadow.change === null || !message || message.hidden || message.is_system
                    || segment.from !== chat.length) return;
                Object.assign(shadow, {
                    anchor, segment, message, revision: anchor.rpeManualRevision,
                    doorRevision: doorHandoffs([message], fallbackAvatar(c))[0]?.revision,
                    slot: message.swipe_id, sentAt: message.send_date,
                    fp: fingerprintMessage(message, speakerOf(message)),
                    text: message.mes, swipe: message.swipes?.[message.swipe_id ?? 0],
                    door: JSON.stringify(message.extra?.rp_door),
                });
            },
            opened(result) { shadow.result = result; },
        };
        if (item && !panelArrivalIdentity(shadow, item, item.who)) return null;
        sources.set(card, ticket);
        return shadow;
    };
    for(const avatar of new Set([...base.disabled,...snap.disabled])){
        if(base.disabled.includes(avatar)===snap.disabled.includes(avatar))continue;
        if(state.entering.has(avatar))continue;
        for(const e of Object.values(c.chatMetadata.rpeExecution??{}))if(e.avatar===avatar&&e.preparation)e.preparation.muteRelinquished=true;
        const call=c.chatMetadata.rp_emergence?.stepOut;if(call)call.members=call.members.filter(a=>a!==avatar);
        // T154h：她手动静音或手动解除（不是系统在改）＝接管，这一声不再归系统
        if(typeof markSysMuted==='function')void markSysMuted(currentGroup(c),[avatar],false);
    }
    for(const avatar of snap.disabled.filter(a=>!base.disabled.includes(a)&&now.includes(a)&&!state.entering.has(a))){
        manual[avatar]=true;(c.chatMetadata.rpeManualMutedAt??={})[avatar]=(c.chat??[]).length;
        (c.chatMetadata.rpeManualMutedBy??={})[avatar]=c.chatMetadata.rp_emergence?.chatKey??state.chatKey;   // T154e2：记归属，截分支时认
        const owned=c.chatMetadata.rp_emergence?.openingMuted;
        if(owned)c.chatMetadata.rp_emergence.openingMuted=owned.filter(a=>a!==avatar);
    }
    beforeSave?.();
    save();
    for (const avatar of removedMembers(base.members, now, { camera: cameraOf(c)?.avatar ?? null })) {
        const ch = (c.characters ?? []).find(x => x.avatar === avatar);
        if (!ch || isCamera(ch)) continue;
        (async () => {
            await closeCurrentPresence(ch);
            if (!localEdit(origin)) return;
            if (state.remote?.avatar === avatar) state.remote = null;
            api('leave', { chatKey: state.chatKey, who: ch.name, avatar, manual: true }, 240000).catch(() => {});
            globalThis.toastr?.info(`${ch.name}被移出了群，已按离场处理：从这条起${ch.name}不在场。`, 'RP：幕后', { timeOut: 8000 });
        })().catch(() => {});
    }
    // 玩家在群面板里直接把卡拉进群（场记章程 B1）：和点门一样走进场——从这条起在场、后台替他理怎么来的（门上有他那一项就按那项的方式）。
    // 扩展自己拉进来的（enterChar）不算；不自动让他开口，玩家自己点谁说话
    for (const avatar of addedMembers(base.members, now, { camera: cameraOf(c)?.avatar ?? null, skip: [...state.entering.keys()] })) {
        const ch = (c.characters ?? []).find(x => x.avatar === avatar);
        if (!ch || isCamera(ch)) continue;
        // 拉进来就静音着的（用户 10/16：全员常驻群，静音＝此刻不在场）：只是放进群，不算进场；取消静音、点门、叩门时才进
        if (currentGroup(c)?.disabled_members?.includes(avatar)) continue;
        // 门上他那一项先拿着：进场以后他就不在门上了
        const doorItem = (state.door?.items ?? []).find(i => i.avatar === avatar || i.who === ch.name) ?? null;
        // 自动进离场开着（T070 二）：不逐个立刻进场，攒一小会儿和同一批拉进来的一起按场面判；和玩家同名的卡照现状
        if (auto.on === true && ch.name !== c.name1) { arrivals.add(`${state.epoch}|${snap.key}`, { avatar, name: ch.name, count: c.chat?.length ?? 0, doorItem, shadow: source(ch, doorItem) }); continue; }
        enterAsBefore(ch, doorItem);
    }
    // 玩家在群面板里手动取消静音（T070 三）：只在自动进离场开着时算进场；关着照旧什么都不做
    if (auto.on !== true) return;
    const unmuted = unmutedMembers(base, snap, { camera: cameraOf(c)?.avatar ?? null, skip: [...state.entering.keys()] })
        .map(avatar => (c.characters ?? []).find(x => x.avatar === avatar)).filter(ch => ch && !isCamera(ch) && ch.name !== c.name1);
    if (unmuted.length) admitUnmuted(unmuted, source);
}
// 现状的拉人进场（自动进离场关着、或者按场面判不成时）：从这条起在场、后台替他理怎么来的，一人一条提示
function enterAsBefore(ch, doorItem) {
    const avatar = ch.avatar;
    const release=acquireMemberChange(avatar);
    (async () => {
        try {
            await openPresence(ch);
            await syncNow(true).catch(() => {});
            let item = doorItem;
            if (!item) { await refreshDoor().catch(() => {}); item = (state.door?.items ?? []).find(i => i.avatar === avatar || i.who === ch.name) ?? null; }
            const opts = arriveOpts(item);
            { const manual = typeof recordManual === 'function' ? recordManual(ch, opts.mode === 'remote' ? 'remote' : 'present') : null; if (manual) await manual; }
            globalThis.toastr?.info(`${ch.name}被拉进了群，已按进场处理：从这条起${ch.name}在场，之前的事${ch.name}没听见${opts.mode === 'remote' ? `（${ch.name}是${opts.way === '电话' ? '打电话' : '发消息'}来的）` : ''}。要${ch.name}说话就点${ch.name}。`, 'RP：幕后', { timeOut: 8000 });
            await arriveNow(ch, opts);
        } finally {
            release();
            refreshDoor().catch(() => {});
        }
    })().catch(e => globalThis.toastr?.warning(e.message,'在场没落实'));
}
// 进场那一步（拉进群判在场、手动取消静音共用）：开区间（since 有就从那条起；早于他上一段在场的末尾就不追，从此刻开），
// 读回他这一段从第几条起、之前有没有真在场过（零长度的封段不算）。没装上下文隔离扩展：什么都不开，from 为空
async function openPresence(ch, since = null, door = null, way = null, dialed = false) {
    const c=ctx(),segs=()=>(typeof windowAnchors==='function'?windowAnchors(c):c.chatMetadata?.contextIsolation?.anchors)?.[ch.avatar]?.segments??[];
    const real=s=>s&&s.to!=null&&s.to>s.from;
    const floor=Math.max(0,...segs().filter(real).map(s=>s.to));
    const at=Number.isInteger(since)&&since>=floor?since:c.chat.length;
    const resident=residentFromStart(c,{avatar:ch.avatar,name:ch.name,firstSnapshot:state.firstMemberSnapshot});
    const result = await openSegment(c,{avatar:ch.avatar,name:ch.name,at,resident,way,dialed,...(door ? { onOpen: door.capture } : {})});
    door?.opened(result);
    const now=segs(),open=now.find(s=>s?.to==null);
    const from=Number.isInteger(open?.from)?open.from:resident&&now.length===0?0:null;
    return{from,since:at===since?since:null,earlier:from!=null&&now.some(s=>real(s)&&s.from<from)};
}
async function closeCurrentPresence(ch, onClose) {
    const c=ctx(),at=c.chat?.length-1;
    if(at<0)return{status:'achieved'};
    const rec=c.chatMetadata?.contextIsolation?.anchors?.[ch.avatar];if(rec)rec.rpeManualRevision=crypto.randomUUID();
    return closeSegment(c,{avatar:ch.avatar,name:ch.name,at,onClose,
        resident:residentFromStart(c,{avatar:ch.avatar,name:ch.name,firstSnapshot:state.firstMemberSnapshot}),
        disabled:!!currentGroup(c)?.disabled_members?.includes(ch.avatar)});
}
const arrivalHow = opts => opts.mode === 'remote' ? (opts.way === '电话' ? '打电话' : '发消息') : null;
// T169 ③：自动准备只记发生了什么——在触发楼挂一条 segment-open（opKey＝「prep:执行编号|起点差」，挂版），不开段。
// 写不上（承载楼隐藏、改稿未定等）就停下这次接话，不退回开段（开出来的段没有主人，来源撤了也收不回）。
async function openPreparation(ch, since, prep, way = null, answered = false) {
    const c = ctx(), segs = (windowAnchors(c)?.[ch.avatar]?.segments) ?? [];
    const floor = Math.max(0, ...segs.filter(s => s && s.to != null && s.to > s.from).map(s => s.to));
    const at = Number.isInteger(since) && since >= floor ? since : c.chat.length;
    // 同原来 openSegment：从开场就在（常驻）又没有区间的，不另记（原来 classify 答 achieved，不开段）
    if (!segs.length && residentFromStart(c, { avatar: ch.avatar, name: ch.name, firstSnapshot: state.firstMemberSnapshot })) { prep.capture(); return { status: 'achieved' }; }
    // 窗口读口只在已有在场层时叠记录：这一窗还没有就建一个空的（只声明「系统管」，不写区间，同面板纠正）
    if (!c.chatMetadata.contextIsolation?.anchors) { (c.chatMetadata.contextIsolation ??= {}).anchors ??= {}; await c.saveMetadata(); }
    // 他此刻已经在场也照记：读时这条被前面的在场盖住；前面那次的来源撤了，这条就接上（叩门的远程不会跟着当面准备一起没了）
    // 挂在触发楼（发令这一刻的最后一楼）；起点和它差几楼写在 opKey 尾巴上（接话进场的起点可以早于触发楼），不新造字段
    const carrier = c.chat.length - 1;
    const r = writePreparationOpen({ chat: c.chat, avatar: ch.avatar, way: ['消息', '电话'].includes(way) ? way : '当面' }, carrier,
        { opKey: `prep:${prep.id}|${answered ? 'answered|' : ''}${at - carrier}`, generating: activeGeneration({ readOnly: true }), newId: () => c.uuidv4?.() ?? crypto.randomUUID() });
    if (r.status !== 'attached' && r.status !== 'replay') throw Error(`${ch.name}的进场记录写不上（${r.reason}），接话停下`);
    if (r.status === 'attached') await c.saveChat?.();
    prep.capture();
    return r;
}
const showArrivalToast = lines => { if (lines.length) globalThis.toastr?.info(lines.map(l => escapeHtml(l)).join('<br>'), 'RP：幕后', { timeOut: ARRIVAL_TOAST_MS, escapeHtml: false }); };
const arrivals = createArrivalBatcher({ wait: ARRIVAL_BATCH_MS, run: (key, list) => { settleArrivals(key, list).catch(e => console.warn('[RP：幕后] 拉进群按场面判没走完', e)); } });
// 一批拉进群的（T070 二）：隔离扩展当场给他们开了一段区间——先就地封成零长度（写盘、读回核实），问一次场面（在场名单去掉这批人），
// 明确在这儿（present）／在联系（remote）的进场（场面本来就记他在场的从那条起），其余静音、不开区间、不叫后台理进场。
// 封不上的、同步或场面问不到的：封上的还原，照现状逐个进场（不静音），console 记一笔
async function settleArrivals(key, list) {
    const c = ctx(), group = currentGroup(c), snap = memberSnapshot();
    if (!group || !snap || key !== `${state.epoch}|${snap.key}` || !state.chatKey || !settings().enabled) return;
    const chatKey = state.chatKey, epoch = state.epoch;
    const here = () => state.epoch === epoch && state.chatKey === chatKey && memberSnapshot()?.key === snap.key;
    // 等的这一会儿里又被移出、被静音的不算
    const people = list.filter(p => group.members.includes(p.avatar) && !group.disabled_members?.includes(p.avatar));
    if (!people.length) return;
    // 等的这一会儿里自动进离场关了：照现状逐个进场
    if (auto.on !== true) { for (const p of people) { const ch = cardNamed(c, p.name, p.avatar); if (ch) enterAsBefore(ch, p.doorItem); } return; }
    const legacy = [], shadows = [];
    const releases=people.map(p=>acquireMemberChange(p.avatar));
    try {
        const batch = people.map(p => p.avatar), sealed = [];
        for (const p of people) {
            const r = sealArrival(c, { avatar: p.avatar, count: p.count, batch });   // r.before：封之前那两项的原样
            if (r.ok) sealed.push({ ...p, sealed: r.sealed, before: r.before });
            else { console.log('[RP：幕后] 拉进群：没封区间，照现状进场', p.name, r.why); legacy.push(p); }
        }
        let ok = [];
        if (sealed.length) {
            let saved = true;
            try { await c.saveMetadata(); } catch (e) { saved = false; console.warn('[RP：幕后] 拉进群：封区间没写上，照现状进场', e); }
            const live = ctx();
            ok = saved ? sealed.filter(s => sealedHolds(live, s)) : [];
            const bad = sealed.filter(s => !ok.includes(s));
            if (bad.length) {
                for (const s of bad) { unsealArrival(c, s); legacy.push(s); console.warn('[RP：幕后] 拉进群：封区间读回没对上，照现状进场', s.name); }
                try { await c.saveMetadata(); } catch {}
            }
        }
        if (ok.length) {
            let board = null, why = null;
            try {
                if (await syncNow(true) === false) why = '同步没成';
                else if (here()) board = await api('board', { chatKey, present: presentNames(ctx()).filter(n => !people.some(p => p.name === n)), recentUser: [...(ctx().chat ?? [])].reverse().find(m => m.is_user && !(m.is_system || m.extra?.rp_dm || m.extra?.rp_dm_unseen))?.mes ?? '' });
            } catch (e) { why = String(e?.message ?? e); }
            if (!here()) { console.warn('[RP：幕后] 拉进群：处理当中换了窗口，这批不再处理', people.map(p => p.name)); legacy.length = 0; return; }
            const sorted = why ? null : sortArrivals(ok, board);
            if (!sorted) {
                console.warn('[RP：幕后] 拉进群：场面没问到，封上的区间还原，照现状进场', why ?? '场面没答上来');
                for (const s of ok) unsealArrival(ctx(), s);
                try { await ctx().saveMetadata(); } catch {}
                legacy.push(...ok);
            } else await placeArrivals(sorted, here, shadows, board.people);
        }
    } finally {
        for (const release of releases) release();
        followBase();
    }
    if (!here()) return;
    for (const p of legacy) { const ch = cardNamed(ctx(), p.name, p.avatar); if (ch) enterAsBefore(ch, p.doorItem); }
    if (shadows.length) void publishPanelArrivals(shadows);
}
// 分拣好了：不在场的静音，在场的开区间；一条合并提示；然后逐个让后台理怎么来的（门上那项照旧取方式）
async function placeArrivals({ enter, mute }, here, shadows, board) {
    for (const e of enter) {
        const matches = board.filter(row => row?.avatar === e.avatar);
        const [row, duplicate] = matches.length ? matches : board.filter(row => row?.name === e.name);
        if (!row || duplicate || !panelArrivalIdentity(e.shadow, row, row.name)) e.shadow = null;
    }
    for (const m of mute) {
        const at = currentGroup(ctx())?.members.indexOf(m.avatar) ?? -1;
        if (at >= 0) await setMemberMuted(m.avatar,true);
        if (!currentGroup(ctx())?.disabled_members?.includes(m.avatar)) console.warn('[RP：幕后] 拉进群：判不在场但没静音上', m.name);
    }
    await admit(enter, here, { all: [...enter, ...mute].map(p => p.name), muted: mute.map(p => p.name), shadows });
}
// 进场（拉进群判在场、手动取消静音共用，T070 二、三）：开区间 → 同步 → 门上那项取方式 → 一条提示（一人一行） → 后台逐个理怎么来的
function panelArrivalIdentity(shadow, item, name) {
    if (!shadow || !item) return !!shadow;
    const live = ctx(), members = currentGroup(live)?.members;
    if (item.avatar) return item.avatar === shadow.avatar && live.characters.filter(ch => ch.avatar === item.avatar).length === 1;
    const [card, duplicate] = live.characters.filter(ch => ch.name === name && members?.includes(ch.avatar));
    if (name !== shadow.name || card !== shadow.card || duplicate) return false;
    shadow.named = true;
    return true;
}
async function admit(people, here, { all = [], muted = [], shadows } = {}) {
    const entered = [];
    let firstMessageChange;
    for (const e of people) {
        const ch = cardNamed(ctx(), e.name, e.avatar);
        if (!ch || !here()) continue;
        const shadow = e.shadow?.card === ch ? e.shadow : null;
        entered.push({ ch, item: e.doorItem ?? null, shadow, entry: e, ...await openPresence(ch, e.since ?? null, shadow) });
        // null 表示开段时有消息事件尚未结束，后续同批开段不能覆盖。
        if (firstMessageChange === undefined) firstMessageChange = shadow?.change;
    }
    const synced = await syncNow(true).catch(() => {});
    if (!here()) return;
    if (entered.some(x => !x.item)) await refreshDoor().catch(() => {});
    for (const x of entered) {
        const item = x.item ?? (state.door?.items ?? []).find(i => i.avatar === x.ch.avatar || i.who === x.ch.name) ?? null;
        if (!x.item && !panelArrivalIdentity(x.shadow, item, item?.who)) x.shadow = null;
        x.opts = arriveOpts(item);
    }
    showArrivalToast(arrivalToastLines({
        all,
        entered: entered.map(x => ({ who: x.ch.name, from: x.from, since: x.since, earlier: x.earlier, how: arrivalHow(x.opts) })),
        muted,
    }));
    for (const x of entered) {
        if (!here()) continue;
        const { shadow, opts, entry } = x;
        await arriveNow(x.ch, opts, synced === true && shadow ? { arrival(got, remote) {
            const { avatar, name, chatKey } = shadow, way = opts.mode === 'come' ? '当面' : opts.way;
            if (firstMessageChange !== state.panelMessageChange) return;
            if (got?.ok !== true || got.prepared || 'avatar' in got && got.avatar !== avatar || 'who' in got && got.who !== name
                || segmentOpenArrivalFailure(got, remote, { avatar, chatKey, mode: opts.mode, way, bucket: '他过来' })) return;
            if (entry.status && (entry.status !== (way === '当面' ? 'present' : 'remote')
                || entry.way != null && entry.way !== way && !(way === '当面' && entry.way === '上门'))) return;
            shadow.way = way;
            shadow.ack = got;
            shadows.push(shadow);
        } } : null);
    }
    refreshDoor().catch(() => {});
}
// 玩家在群面板里手动取消静音（T070 三，自动进离场开着）：＝进场，和拉进群判在场走同一个 admit。
// 扩展自己取消的（叩门、点门、叫回来、撤销离场）在 state.entering 里、名单基线也跟上了，不算。
// 他本来就有开着的区间（静音时没关区间，隔离扩展还当他在场）：照旧不管，console 记一笔——不重开、不重理进场
function admitUnmuted(list, source) {
    const c = ctx(), snap = memberSnapshot();
    if (!snap) return;
    const chatKey = state.chatKey, epoch = state.epoch;
    const here = () => state.epoch === epoch && state.chatKey === chatKey && memberSnapshot()?.key === snap.key;
    const people = [];
    for (const ch of list) {
        if (((typeof windowAnchors === 'function' ? windowAnchors(c) : c.chatMetadata?.contextIsolation?.anchors)?.[ch.avatar]?.segments ?? []).some(s => s && s.to == null)) { console.log('[RP：幕后] 取消静音：区间本来就开着，不当新进场', ch.name); continue; }
        const doorItem = (state.door?.items ?? []).find(i => i.avatar === ch.avatar || i.who === ch.name) ?? null;
        people.push({ avatar: ch.avatar, name: ch.name, doorItem, shadow: source?.(ch, doorItem) });
    }
    if (!people.length) return;
    const releases=people.map(p=>acquireMemberChange(p.avatar));
    const shadows = [];
    admit(people, here, { shadows }).catch(e => console.warn('[RP：幕后] 取消静音进场没走完', e))
        .finally(() => { for (const release of releases) release(); followBase(); })
        .then(() => { if (shadows.length) void publishPanelArrivals(shadows); });
}
// 开段时锁定原楼，发资格请求前捕获，回包后沿用这次捕获终验。
async function publishPanelArrivals(shadows) {
    try {
        const atTip = s => s.message && s.result?.status === 'applied' && s.result.segment === s.segment
            && s.segment.from === s.chat.length && s.chat.at(-1) === s.message
            && s.change === state.panelMessageChange && panelMessageIdle() && s.current()
            && s.message.mes === s.text && s.message.swipe_id === s.slot
            && s.message.swipes?.[s.slot ?? 0] === s.swipe && JSON.stringify(s.message.extra?.rp_door) === s.door
            && doorHandoffs([s.message], fallbackAvatar(ctx()))[0]?.revision === s.doorRevision;
        const ready = [];
        const newId = () => ctx().uuidv4?.() ?? crypto.randomUUID();
        for (const s of shadows) try {
            if (!atTip(s) || s.anchor.rpeManualRevision !== s.revision
                || s.message.send_date !== s.sentAt
                || !sameText(fingerprintMessage(s.message, speakerOf(s.message)), s.fp)) continue;
            const { anchor, segment, message, ack, chatKey, chat, metadata, avatar, way } = s;
            const trigger = ack.source_basis?.trigger, at = chat.length - 1;
            if (trigger?.revision !== s.doorRevision) continue;
            if (ack.at != null && ack.at !== at + 1 || ack.fp != null && !sameText(ack.fp, s.fp)
                || trigger && (trigger.pos != null && trigger.pos !== at || trigger.fp != null && !sameText(trigger.fp, s.fp)
                    || trigger.sw != null && trigger.sw !== (s.slot ?? 0)
                    || trigger.sentAt != null && trigger.sentAt !== String(message.send_date ?? ''))) continue;
            const generating = activeGeneration({ readOnly: true });
            const capture = captureSegmentOpen({ chat, metadata, chatKey, avatar, way, opKey: newId() }, anchor, segment, message, { generating, newId });
            if (capture?.event) ready.push({ s, capture });
        } catch { /* 单卡异常只影响该卡的影子。 */ }
        if (!ready.length) return;
        const roster = await confirmManualLeave(ready[0].s.chatKey);
        if (!roster?.every(ch => validAvatar(ch.avatar) && Object.hasOwn(ROLE_NOTES, ch.role))) return;
        for (const { s, capture } of ready) try {
            const [match, duplicate] = roster.filter(ch => ch.avatar === s.avatar || s.named && ch.name === s.name);
            if (!match || duplicate || match.avatar !== s.avatar || match.name !== s.name || !inUse(match) || !atTip(s)) continue;
            const generating = activeGeneration({ readOnly: true });
            writeSegmentOpen(capture, { result: s.result, roster, generating, publicationFailure: () => atTip(s) ? null : 'card-ineligible' });
        } catch { /* 单卡异常只影响该卡的影子。 */ }
    } catch { /* 影子确认不影响旧流程。 */ }
}
// 扩展自己改了群名单／静音以后：名单基线跟上，别把自己做的当成玩家做的
function followBase() {
    const snap = memberSnapshot();
    if (snap && state.memberBase?.key === snap.key) state.memberBase = snap;
}
function manualLeaveEnabled() {
    const gate = state.leaveWindow;
    return !!gate && settings().enabled && !gate.changes
        && state.opened && state.openEpoch === state.epoch;
}

const LEAVE_CONFIRM_MS = 300;
async function confirmManualLeave(chatKey = state.chatKey, timedOut = () => null) {
    const deadline = performance.now() + LEAVE_CONFIRM_MS;
    try {
        const result = await api('presence-check', { chatKey }, LEAVE_CONFIRM_MS);
        if (performance.now() >= deadline) return timedOut();
        if (result?.chatKey !== chatKey || result.enabled !== true
            || !Array.isArray(result.cast) || !result.cast.every(card => typeof card?.avatar === 'string'
                && typeof card.name === 'string' && typeof card.role === 'string')) return null;
        return result.cast;
    } catch (error) { return error?.name === 'TimeoutError' || performance.now() >= deadline ? timedOut() : null; }
}
// T169 第 1 组：手动离场只记发生了什么——在当时最后一楼挂一条 manual-leave 事件（挂楼），不改存下来的区间。
// 写得上就到此为止；写不上（后台名册没回、卡对不上、这楼不能挂、他本来没有开着的区间……）返回 null，调用方照旧封区间兜底。
async function writeLeaveFirst(c, group, ch, who) {
    if (!manualLeaveEnabled() || typeof unclaimedBranch === 'function' && unclaimedBranch(c)) return null;
    const chatKey = state.chatKey, epoch = state.epoch, chat = c.chat, at = chat.length - 1, { rosterMutation, leaveWindow } = state;
    const report = (reason, extra = {}) => { console.debug('[RP：幕后] 手动离场', { avatar: ch.avatar, at, status: reason === 'saved' ? 'saved' : 'uncovered', reason, ...extra }); return null; };
    let roster = await confirmManualLeave(chatKey);
    if (!roster && typeof offlineCast === 'function') roster = offlineCast(c);
    if (state.chatKey !== chatKey || state.epoch !== epoch || ctx().chat !== chat || chat.length - 1 !== at || at < 0) return report('window-changed');
    if (!Array.isArray(roster) || !manualLeaveEnabled() || state.leaveWindow !== leaveWindow || state.rosterPending || state.rosterMutation !== rosterMutation
        || !manualLeaveCardMatches({ characters: ctx().characters, members: group.members, roster, card: ch, who, resolved: cardNamed(ctx(), who) })) return report('ineligible');
    const v = classify({ kind: 'close', segments: windowAnchors(c)?.[ch.avatar]?.segments ?? [], at, disabled: !!group.disabled_members?.includes(ch.avatar),
        resident: residentFromStart(c, { avatar: ch.avatar, name: ch.name, firstSnapshot: state.firstMemberSnapshot }) });
    if (v.status !== 'apply' || !v.segment) return report('no-open-segment');   // 没有开着的那段（常驻补段、已封、被取代）：交给旧路
    let result;
    try { result = writeLeaveEvent({ chat, avatar: ch.avatar }, at, { roster, generating: activeGeneration({ readOnly: true }), newId: () => c.uuidv4?.() ?? crypto.randomUUID() }); }
    catch { return report('writer-failed'); }
    if (!result.event) return report(result.reason);
    try { await c.saveChat?.(); } catch { return report('save-failed'); }   // 事件留在消息上，旧路再封一次区间，两边说的是同一件事
    if (presentAt(windowAnchors(c), ch.avatar, at + 1, presenceOptions(c) ?? {})) return report('presence-unchanged');
    report('saved', { opKey: result.event.opKey, replay: result.replay });
    return result;
}
// T169 第 2 组（二）：手动进场同法——在当时最后一楼挂一条 segment-open 进场事件，不开段；写不上（名册没回、卡不对、他已在场、楼不能挂、保存失败）返回 null，调用方照旧开段
async function writeEnterFirst(c, group, ch, way, dialed = false) {
    if (!manualLeaveEnabled() || unclaimedBranch(c)) return null;
    const chatKey = state.chatKey, epoch = state.epoch, chat = c.chat, at = chat.length - 1, { rosterMutation, leaveWindow } = state;
    const report = reason => { console.debug('[RP：幕后] 手动进场', { avatar: ch.avatar, at, reason }); return null; };
    if (at < 0 || presentAt(windowAnchors(c), ch.avatar, at + 1, presenceOptions(c) ?? {})) return report('already-present');
    let roster = await confirmManualLeave(chatKey);
    if (!roster && typeof offlineCast === 'function') roster = offlineCast(c);
    if (state.chatKey !== chatKey || state.epoch !== epoch || ctx().chat !== chat || chat.length - 1 !== at) return report('window-changed');
    if (!Array.isArray(roster) || state.leaveWindow !== leaveWindow || state.rosterPending || state.rosterMutation !== rosterMutation
        || roster.filter(p => p?.avatar === ch.avatar).length !== 1 || !inUse(roster.find(p => p.avatar === ch.avatar))) return report('ineligible');
    let result;
    try { result = writeEnterEvent({ chat, avatar: ch.avatar, way, dialed }, { roster, generating: activeGeneration({ readOnly: true }), newId: () => c.uuidv4?.() ?? crypto.randomUUID() }); }
    catch { return report('writer-failed'); }
    if (result.status !== 'attached') return report(result.reason);
    try { await c.saveChat?.(); } catch { dropEnterEvent(chat, result); return report('save-failed'); }
    if (!presentAt(windowAnchors(c), ch.avatar, at + 1, presenceOptions(c) ?? {})) { dropEnterEvent(chat, result); await c.saveChat?.().catch(() => {}); return report('presence-unchanged'); }
    return result;
}
async function leaveChar(who, explicit = false, hangup = false, avatar = null) {
    const c = ctx(), group = currentGroup(c);
    const origin = editOrigin();
    const ch = cardNamed(c, who, avatar);
    if (!group || !ch || !group.members.includes(ch.avatar)) { globalThis.toastr?.warning(`群里没有「${who}」。`, 'RP：幕后'); return false; }
    if (!localEdit(origin)) return false;
    const written = explicit ? await writeLeaveFirst(c, group, ch, who) : null;
    if (!localEdit(origin)) return false;
    if (!written) await closeCurrentPresence(ch);
    if (!localEdit(origin)) return false;
    if (!group.disabled_members?.includes(ch.avatar)) await setMemberMuted(ch.avatar,true,run);
    if (typeof recordManual === 'function') await recordManual(ch, 'absent');
    await syncNow(true).catch(() => {});
    if (!localEdit(origin)) return false;
    if (state.remote?.avatar === ch.avatar) state.remote = null;
    // hangup 为 'sent'：他只是发了条消息（LX04），没有离开哪里，不问去向、不提示
    if (hangup === 'sent') return true;
    // 他走前说了去哪、办什么：后台记下去向，回来的时机照它（D-169；在后台跑，不等）
    const rejected = reason => console.warn('[RP：幕后] 离场记录被拒绝', ch.name, reason || '后台拒绝了离场请求');
    api('leave', { chatKey: state.chatKey, who: ch.name, avatar: ch.avatar, manual: true }, 240000).then(reply => { if (reply?.ok === false) rejected(reply.why ?? reply.error); },
        error => { if (error?.status === 409) rejected(error.message); });
    globalThis.toastr?.success(hangup ? `和${ch.name}的电话挂了：从下一条起${ch.name}听不见这里。` : `${ch.name}离场了：从这条起${ch.name}不在场，之后的事${ch.name}不知道。${ch.name}办完手上的事，旁白会带${ch.name}回来；要${ch.name}现在来：/进场 ${ch.name}`, 'RP：幕后', { timeOut: 8000 });
    return true;
}
// T273：第 at 楼谁当面在场（提示给谁用）
function inRoom(c) {
    const anchors = windowAnchors(c), opts = presenceOptions(c) ?? {};
    return (avatar, at) => presenceAt(anchors, avatar, at, opts).status === 'present';
}
// /trigger 会清空输入框：等对方开口那会儿新打的字保住
async function keepDraft(work) {
    const box = document.querySelector('#send_textarea'), held = String(box?.value ?? '');
    try { return await work(); }
    finally {
        if (held && !String(box.value).startsWith(held)) { box.value = held + box.value; box.dispatchEvent(new Event('input', { bubbles: true })); }
    }
}
// T274：按钮拨出、还没挂断的电话，按本窗区间认（断联时后台给不了远程名单）
function dialedWay(c, avatar, at) {
    if (typeof presenceAt !== 'function' || !avatar) return null;
    const segment = presenceAt(windowAnchors(c), avatar, at, presenceOptions(c) ?? {}).segment;
    return segment?.dialed || segment?.answered ? { who: c.chat[at]?.name, way: segment.way } : null;
}
// T274 出去打：此刻还静着的这一批（这通电话仍在、且仍是「私密」听法），否则空
function stepOutMembers(c = ctx()) {
    const call = c.chatMetadata?.rp_emergence?.stepOut;
    if (!call || !Array.isArray(c.chat)) return [];
    const here = presenceAt(windowAnchors(c), call.avatar, c.chat.length, presenceOptions(c) ?? {});
    if (here.since !== call.from || here.segment?.way !== '电话') return [];
    // 听法用后台按现有口径算好的那份；还没有这份（断联、刚刷新）按拨号时定下的私密
    const rows = state.callAudience?.chat === c.chat ? [...state.callAudience.rows.values()] : [];
    const mode = rows.flatMap(row => row.calls).findLast(x => x.avatar === call.avatar && x.since === call.from)?.mode;
    return (mode ?? '私密') === '私密' ? call.members : [];
}
// 群静音是同群各聊天共用的：系统为出去打静了谁记在扩展设置里（按群），本聊天这会儿不需要的就解除，需要的就静上
async function applyStepOut(c = ctx()) {
    const group = currentGroup(c);
    if (!group || group.id == null) return;
    const all = settings().stepOutMuted ?? {}, held = all[group.id] ?? [], muted = a => !!currentGroup(ctx())?.disabled_members?.includes(a);
    const next = stepOutMembers(c).filter(a => group.members.includes(a) && !c.chatMetadata.rpeManualMuted?.[a]);
    const call = c.chatMetadata.rp_emergence?.stepOut, mine = new Set([...held, ...(call?.muted ? call.members : [])]);
    for (const avatar of next) if (!muted(avatar)) await setMemberMuted(avatar, true);
    for (const avatar of mine) if (!next.includes(avatar) && muted(avatar) && !c.chatMetadata.rpeManualMuted?.[avatar]) await setMemberMuted(avatar, false);
    if (call && !!call.muted !== !!next.length) { call.muted = !!next.length; await c.saveMetadata(); }
    if (next.join() !== held.join()) { (settings().stepOutMuted ??= {})[group.id] = next; c.saveSettingsDebounced?.(); }
}
// T273 电话按钮。通话中＝此刻远程参与、方式是电话的人
function phoneCalls(c = ctx()) {
    const group = currentGroup(c);
    if (!group || !Array.isArray(c.chat)) return [];
    const anchors = windowAnchors(c), opts = presenceOptions(c) ?? {};
    // 场面纠正手动选的「远程＋电话」只记在消息上，和回复补记号同一个来源（choiceHere）
    const marked = c.chat.some(m => m.extra?.rp_board?.people);
    return group.members.flatMap(avatar => {
        const here = presenceAt(anchors, avatar, c.chat.length, opts);
        const choice = marked ? choiceHere(c, state, group, avatar, fallbackAvatar(c), c.chat.length - 1, { anchors, presence: opts }) : null;
        const way = choice ? choice.way : here.segment?.way ?? auto.remote.get(avatar)?.way;
        if (!['present', 'remote'].includes(here.status) || way !== '电话') return [];
        const name = c.characters?.find(ch => ch.avatar === avatar)?.name;
        return name ? [{ avatar, name }] : [];
    });
}
// 输入框里有字：先作为现场内容发出。/send 只落消息，不叫任何人接话
async function sendSceneText() {
    const box = document.querySelector('#send_textarea'), text = String(box?.value ?? '');
    if (!text.trim()) return true;
    if (!stScript?.sendMessageAsUser) { globalThis.toastr?.warning('发送接口还没载入，刷新页面后再打电话。', 'RP：幕后'); return false; }
    const set = value => { box.value = value; box.dispatchEvent(new Event('input', { bubbles: true })); };
    const length = ctx().chat.length;
    set('');
    await stScript.sendMessageAsUser(text, '');
    if (ctx().chat.length > length) return true;
    set(text);
    return false;
}
async function markCall(c, type, person) {
    const message = c.chat.at(-1);
    if (!message) return;
    message.extra = { ...message.extra, rp_calls: [...(message.extra?.rp_calls ?? []), { type, avatar: person.avatar, name: person.name }] };
    await c.saveChat?.();
}
// 这一轮让在场的人照常接话
async function continueScene(absent = null) {
    const c = ctx(), length = c.chat.length;
    auto.sent = null;   // 这一句由这里叫人，后台断联时不再同时交给 ST 叫一遍
    if (!auto.on || !auto.turnEnabled) return keepDraft(() => run('/trigger await=true'));   // 后台不接管时没人接，交给 ST
    auto.lastTurn = null; auto.blocked = null;
    await keepDraft(() => autoDrive('normal'));
    if (!absent || c.chat.length > length || ctx().chat !== c.chat) return;
    // 未接通而后台这一轮没排出人：叫一位当面在场的（最近说过话的优先）
    const group = currentGroup(c), here = inRoom(c), camera = cameraOf(c)?.avatar;
    const ready = group.members.filter(a => a !== absent && a !== camera && !group.disabled_members?.includes(a) && here(a, c.chat.length));
    const next = [...c.chat].reverse().map(m => m.original_avatar).find(a => ready.includes(a)) ?? ready[0];
    if (next) { state.resumeAuto = null; await keepDraft(() => run(`/trigger await=true ${group.members.indexOf(next)}`)); }
}
async function contactHangup(call) {
    const c = ctx();
    if (!await leaveChar(call.name, true, true, call.avatar)) return false;
    auto.remote.delete(call.avatar);
    auto.pending.delete(call.avatar);
    await markCall(c, 'hangup', call);
    if (typeof applyStepOut === 'function') await applyStepOut(c);
    await syncNow(true).catch(() => {});
    return true;
}
// T275：发私信。一次发送落成两条玩家消息：私信在前，现场在后（占位句由程序写）。
// 先把要等的做完、核对还在同一个聊天，然后连着放进两条、不再等待，渲染后只保存一次——要么都在，要么都不在。
// 消息的样子照 ST 的 sendMessageAsUser（正则、宏、时间戳、事件）
// parts：[{ avatar, words }] 一人一段；show：这次给谁看（头像）；quiet：悄悄；unseen：只有玩家看得见的动作
async function sendDm(parts, { show = [], quiet = false, unseen = '' } = {}) {
    const c = ctx(), group = currentGroup(c);
    const list = parts.map(p => ({ ch: c.characters?.find(x => x.avatar === p.avatar), words: String(p.words ?? '').trim() })).filter(p => p.words);
    if (!group || !list.length || list.some(p => !p.ch) || !contactIdle()) return false;
    if (!stScript?.addOneMessage || !stRegex || !stTime) { globalThis.toastr?.warning('发送接口还没载入，刷新页面后再发。', 'RP：幕后'); return false; }
    const box = document.querySelector('#send_textarea'), scene = String(box?.value ?? '').trim();
    const set = value => { box.value = value; box.dispatchEvent(new Event('input', { bubbles: true })); };
    const make = (text, extra) => ({ name: c.name1, is_user: true, is_system: false, send_date: stTime.getMessageTimeStamp(),
        mes: stScript.substituteParams(stRegex.getRegexedString(text, stRegex.regex_placement.USER_INPUT)), extra: { isSmallSys: false, ...extra },
        ...(stScript.user_avatar && stPowerUser?.power_user?.personas?.[stScript.user_avatar] ? { force_avatar: c.getThumbnailUrl?.('persona', stScript.user_avatar) } : {}) });
    const id = c.uuidv4();
    // 收件人就在现场、或正在和玩家通话：不掷骰、不走回信，照常接话
    const away = ch => !(typeof inRoom === 'function' && inRoom(c)(ch.avatar, c.chat.length) || phoneCalls(c).some(x => x.avatar === ch.avatar));
    const viewers = show.map(a => c.characters.find(x => x.avatar === a)).filter(Boolean).map(x => ({ avatar: x.avatar, name: x.name }));
    const rows = list.map(({ ch, words }) => make(words, { rpeSourceId: c.uuidv4(), rp_vis: { from: c.name1, way: '消息', to: ch.name, toAvatar: ch.avatar, ...(quiet ? { quiet: true } : {}) },
        rp_dm: { id, ...(away(ch) ? { roll: scene ? rollReply(Number(settings().dmReplyOdds)) : true } : { done: true }) } }));
    if (typeof markSeen === 'function') for (const row of rows) markSeen([...c.chat, ...rows], row, c.chatMetadata?.rp_emergence?.sharing, avatar => typeof inRoom === 'function' && inRoom(c)(avatar, c.chat.length), () => c.uuidv4());
    // 只有玩家看得见的动作：一楼隐藏楼，和私信同批
    if (unseen.trim()) rows.push({ ...make(unseen.trim(), { rpeSourceId: c.uuidv4(), rp_dm_unseen: { id } }), is_system: true });
    // 现场楼：玩家自己写的现场内容前面加一句占位。整条都是私信时不落现场楼，只给在场的人一句提示
    const names = list.map(p => p.ch.name), here = viewers.map(p => p.name);
    if (scene) rows.push(make(`${dmNoteText(names, { shown: quiet ? [] : here, quiet })}${scene}`, { rp_dm_note: { id, avatar: list[0].ch.avatar, name: list[0].ch.name, ...(list.length > 1 ? { to: list.map(p => ({ avatar: p.ch.avatar, name: p.ch.name })) } : {}), ...(quiet ? { quiet: true } : {}) } }));
    if (ctx().chat !== c.chat) return false;
    state.holdTurn = true;
    const first = c.chat.length, held = box.value;
    try {
        if (scene) set('');
        for (const row of rows) c.chat.push(row);
        for (const [i, row] of rows.entries()) {
            await eventSource.emit(eventTypes.MESSAGE_SENT, first + i);
            stScript.addOneMessage(row);
            await eventSource.emit(eventTypes.USER_MESSAGE_RENDERED, first + i);
        }
        auto.sent = null;   // 这几楼由下面叫人，后台断联时不交给酒馆
        await c.saveChat?.();
    } catch (error) {
        // 放进去以后出错：撤掉这几条、还原输入框。尾部不是这几条（聊天切走了）就什么都不动
        if (ctx().chat === c.chat && c.chat.length === first + rows.length && rows.every((row, i) => c.chat[first + i] === row)) {
            c.chat.length = first;
            rows.forEach((_, i) => document.querySelector(`#chat .mes[mesid="${first + i}"]`)?.remove());
            if (scene) set(held + box.value);
            await eventSource.emit(eventTypes.MESSAGE_DELETED, first);
            await c.saveChat?.();   // 中途有别的监听存过盘的话，盘上也撤掉
        }
        throw error;
    } finally { state.holdTurn = false; }
    if (viewers.length) {
        const meta = (c.chatMetadata.rp_emergence ??= {}), since = rows.findLast(r => !r.is_system).extra.rpeSourceId ??= c.uuidv4();
        for (const { ch } of list) for (const v of viewers) {
            giveShare(c.chat, ch.avatar, v, { since, newId: () => c.uuidv4(), fresh: rows.filter(r => dmPeerOf(r) === ch.avatar) });
            shareWith(meta, ch.avatar, { ...v, by: since }, true);
        }
        meta.shareHint = { at: since, to: viewers, peer: names.join('、'), quiet, noted: !!scene && !quiet };
        await c.saveChat?.();
    }
    if (c.chatMetadata) { (c.chatMetadata.rp_emergence ??= {}).lastDm = list[0].ch.avatar; await c.saveMetadata?.()?.catch?.(() => {}); }   // 发成了才记，下次选人排最前
    await syncNow(true).catch(() => {});
    // 混写：在场的人先接话，收件人最后回；整条私信给不在的人：直接叫他回。断联时用酒馆的触发
    const near = list.filter(p => !away(p.ch));
    const turns = scene ? [] : near.map(p => currentGroup(ctx())?.members.indexOf(p.ch.avatar) ?? -1).filter(at => at >= 0);
    for (const at of turns) await keepDraft(() => run(`/trigger await=true ${at}`));   // 别人读不到内容，接不上：由收件人逐个接
    if (!turns.length && (scene || near.length)) await (auto.unavailable ? keepDraft(() => run('/trigger await=true')) : continueScene());
    // 私信这时已经发出去了，叫人出错不能报成“没发出去”
    await replyDue()?.catch(error => globalThis.toastr?.warning(`对方回信没叫成：${String(error.message).slice(0, 100)}`, 'RP：幕后'));
    return true;
}
// 给看的开关：{ 收件人头像: [正在看的读者] }
function shareWith(meta, peer, viewer, on) {
    meta.sharing = { ...meta.sharing, [peer]: [...(meta.sharing?.[peer] ?? []).filter(x => x.avatar !== viewer.avatar), ...(on ? [viewer] : [])] };
}
// 私信、来信楼下面的按钮：给在场的某人看；停止给看；遮住或放开某一条（value＝读者头像|楼编号）
async function dmShow(pos, action, value = null) {
    const c = ctx(), row = c.chat[pos], peer = row && dmPeerOf(row);
    if (!peer || !contactIdle()) return false;
    const meta = (c.chatMetadata.rp_emergence ??= {});
    if (action === 'give') {
        const ch = c.characters.find(x => x.avatar === value);
        if (!ch) return false;
        const viewer = { avatar: ch.avatar, name: ch.name }, last = c.chat.findLast(m => m.is_user && !m.is_system) ?? row;
        const since = (last.extra ??= {}).rpeSourceId ??= c.uuidv4();
        const by = row.extra.rpeSourceId ??= c.uuidv4();   // 发起楼＝被点的那条，删掉它就撤回
        giveShare(c.chat, peer, viewer, { since, by, newId: () => c.uuidv4() });
        if (!row.extra.rp_vis.seen?.[viewer.avatar]) setSeen(row, viewer.avatar, { name: viewer.name, on: !quietLine(c.chat, row), since, by });
        shareWith(meta, peer, { ...viewer, by }, true);
        // 2. 提示从点的这一刻算：末尾楼（没编号当场写）
        const tail = c.chat.at(-1), at = (tail.extra ??= {}).rpeSourceId ??= c.uuidv4();
        meta.shareHint = { at, to: meta.sharing[peer], peer: row.is_user ? row.extra.rp_vis.to : row.extra.rp_vis.from, quiet: quietLine(c.chat, row) };
    } else if (action === 'stop') {
        meta.sharing = { ...meta.sharing, [peer]: (meta.sharing?.[peer] ?? []).filter(x => value && x.avatar !== value) };
        delete meta.shareHint;
    } else {
        const cut = String(value).indexOf('|'), avatar = String(value).slice(0, cut), line = c.chat.find(m => m.extra?.rpeSourceId === String(value).slice(cut + 1));
        const entry = line?.extra?.rp_vis?.seen?.[avatar];
        if (!entry) return false;
        setSeen(line, avatar, { ...entry, on: !entry.on });
    }
    await c.saveChat?.();
    await syncNow(true).catch(() => {});
    contactPanel?.render();
    return true;
}
// 点给看以后在场的人下一次接话时得到一句；悄悄给看、现场已经写明的，只给被给看的人
function showHint(c, character, through) {
    const hint = c.chatMetadata?.rp_emergence?.shareHint, from = hint ? c.chat.findIndex(m => m.extra?.rpeSourceId === hint.at) : -1;
    if (from < 0 || from > through) return '';
    const mine = hint.to.some(p => p.avatar === character.avatar);
    if (!mine && (hint.quiet || hint.noted) || !inRoom(c)(character.avatar, through + 1)
        || c.chat.slice(from + 1, through + 1).some(m => !m.is_user && !m.is_system && m.original_avatar === character.avatar)) return '';
    return showNotice(hint.to.map(p => p.name), mine ? character.name : null, c.name1, hint.peer);
}
// 给看后他还没回过话：只有这一次带“被挡住”的提示
function coveredDue(c, character) {
    const by = c.chat.findLastIndex(m => Object.hasOwn(m.extra?.rp_vis?.seen ?? {}, character.avatar) && m.extra.rp_vis.seen[character.avatar].since);
    const from = c.chat.findIndex(m => m.extra?.rpeSourceId === c.chat[by]?.extra.rp_vis.seen[character.avatar].since);
    return from >= 0 && !c.chat.slice(from + 1, -1).some(m => !m.is_user && !m.is_system && m.original_avatar === character.avatar);
}
// 私信、来信楼下面要画的东西：没在看的在场者给“给甲看”；这段往来最后一条下面另有状态、遮住、停止
function dmShowView() {
    const c = ctx();
    if (!settings().enabled || !state.chatKey || !currentGroup(c) || typeof inRoom !== 'function') return [];
    const here = inRoom(c), people = (c.characters ?? []).filter(ch => !isCamera(ch) && currentGroup(c).members.includes(ch.avatar) && here(ch.avatar, c.chat.length)).map(ch => ({ avatar: ch.avatar, name: ch.name }));
    const latest = new Map(c.chat.flatMap((m, pos) => !m.is_system && dmPeerOf(m) ? [[dmPeerOf(m), pos]] : []));
    return c.chat.flatMap((m, pos) => {
        const peer = m.is_system ? null : dmPeerOf(m);
        if (!peer) return [];
        const active = (c.chatMetadata?.rp_emergence?.sharing?.[peer] ?? []).filter(v => !v.by || c.chat.some(x => x.extra?.rpeSourceId === v.by)), last = latest.get(peer) === pos && active.length > 0;
        const items = !last ? [] : active.flatMap(v => c.chat.filter(x => dmPeerOf(x) === peer && x.extra.rp_vis.seen?.[v.avatar]).map(x =>
            ({ id: `${v.avatar}|${x.extra.rpeSourceId}`, text: (active.length > 1 ? `${v.name}：` : '') + String(x.mes ?? '').slice(0, 24), hidden: !x.extra.rp_vis.seen[v.avatar].on })));
        return [{ pos, give: people.filter(p => p.avatar !== peer && !active.some(v => v.avatar === p.avatar)), watchers: last ? active : [], shown: last ? active.map(v => v.name) : [], open: last, items }];
    });
}
// 该回信的逐个叫：拉进群、开口、回退都用进场那一套（enterChar）。他回完就不在场，玩家点“消息”回他之前不接话
async function replyDue() {
    const c = ctx();
    for (const item of dueReplies(waitingReplies(c.chat, { expectProxy: statusActive(c) }))) {
        if (ctx().chat !== c.chat || state.holdTurn || activeGeneration({ readOnly: true })) return;
        auto.sent = null;
        if (!await enterChar(item.name, item.avatar, { mode: 'remote', way: '消息', reply: true })) continue;
        // 叫进来了却没写出回信：收回去，小字还在
        if (!await messageDelivered(item.avatar, item.name, item.row.extra.rp_dm.id)) await leaveChar(item.name, true, 'sent', item.avatar);
    }
}
// T277：对方等久了追加一条。提示给前台模型，走收件人回信那条路；他决定打住就撤掉这一楼
async function followUp() {
    const c = ctx(), group = currentGroup(c), last = c.chat?.at(-1);
    // 只在一轮说完以后（最后一条是角色回复）；刚发出的两条还没落稳、正在生成、正在拨号时不追加
    if (!settings().enabled || !state.chatKey || !group || !last || last.is_user || last.is_system
        || state.holdTurn || state.contactBusy || state.following || c.is_group_generating || activeGeneration({ readOnly: true })) return;
    state.following = true;
    try {
        if (!followThreads(c.chat).length) return;
        let rows = [], scale = null;   // 读不到剧情时段（断联）就只按条数
        try { const r = await api('timeline', { chatKey: state.chatKey }); rows = r.rows ?? []; scale = r.scale ?? null; } catch {}
        if (ctx().chat !== c.chat || c.chat.at(-1) !== last) return;
        const rowAt = pos => rows.findLast(r => r.pos <= pos) ?? null;
        const busy = new Set([typeof auto === 'object' ? auto.ringing?.avatar : null, ...phoneCalls(c).map(x => x.avatar), ...dueReplies(waitingReplies(c.chat)).map(x => x.avatar)]);
        const next = followNext(c.chat, x => { const a = rowAt(x.at), b = rowAt(c.chat.length - 1); return a && b ? partsBetween(a, b, scale?.parts ?? []) : 0; },
            x => busy.has(x.avatar) || !group.members.includes(x.avatar) || !!c.chatMetadata.rpeManualMuted?.[x.avatar] || inRoom(c)(x.avatar, c.chat.length));
        if (!next) return;
        const prompt = followPrompt({ userName: c.name1, span: followSpan(rowAt(next.at), rowAt(c.chat.length - 1), scale), last: c.chat[next.at].mes });
        const length = c.chat.length;
        state.followNotice = { avatar: next.avatar, text: prompt };
        try { if (!await enterChar(next.name, next.avatar, { mode: 'remote', way: '消息', reply: true })) return; }
        finally { state.followNotice = null; }
        const row = c.chat[length];
        if (row && !row.is_user && followStop(row.mes)) {
            // 打住：撤掉这一楼，记在他上一条之后的最后一楼上
            await run(`/cut ${length}`);
            const own = c.chat[next.at];   // 记在他自己那条上：末尾楼左滑换稿会丢
            own.extra = { ...own.extra, rp_follow_stop: [...(own.extra?.rp_follow_stop ?? []), next.avatar] };
            await c.saveChat?.();
            await leaveChar(next.name, true, 'sent', next.avatar);
        } else if (row && !row.is_user && String(row.mes ?? '').trim()) {
            row.extra = { ...row.extra, rp_follow: true, ...(next.quiet ? { rp_vis: { from: next.name, fromAvatar: next.avatar, way: '消息', quiet: true } } : {}) };
            await messageDelivered(next.avatar, next.name);
        } else await leaveChar(next.name, true, 'sent', next.avatar);   // 空内容不落楼
    } finally { state.following = false; render(); }
}
// 消息送到就算这次来访结束（LX04）：他发来的、回给玩家的都走这里。玩家点“消息”回他之前，他不接话、不算在场、读不到现场
async function messageDelivered(avatar, name, replyTo = null) {
    const c = ctx(), last = c.chat.at(-1);
    if (!last || last.is_user || speakerOf(last, fallbackAvatar(c)) !== avatar) return false;
    last.extra = { ...last.extra, rp_vis: last.extra?.rp_vis ?? { from: name, fromAvatar: avatar, way: '消息' }, ...(replyTo ? { rp_dm_reply: replyTo } : {}) };
    if (typeof markSeen === 'function') markSeen(c.chat, last, c.chatMetadata?.rp_emergence?.sharing, a => typeof inRoom === 'function' && inRoom(c)(a, c.chat.length - 1), () => c.uuidv4());
    await c.saveChat?.();
    auto.remote?.delete(avatar);
    // 按现有的离场收掉区间。走手动离场那条路，不记“没人理”
    await leaveChar(name, true, 'sent', avatar);
    await syncNow(true).catch(() => {});
    return true;
}
// 代回那一行只加给知道这条私信的在场角色（发送时就在场的）
function dmProxyAsk(c, character) {
    if (!statusActive(c)) return '';
    const names = waitingReplies(c.chat).filter(x => !x.quiet && x.avatar !== character.avatar && inRoom(c)(character.avatar, x.at)).map(x => x.name);
    return names.length ? PROXY_PROMPT(names).replace('{{user}}', () => c.name1) : '';
}
// T277：点掉「你还没有回复」只收起小字，不算回应
async function dismissUnread(pos) {
    const c = ctx(), row = c.chat[pos];
    if (!row) return;
    row.extra = { ...row.extra, rp_follow_seen: true };
    await c.saveChat?.();
}
// T278 拟稿：只要一段字，不落楼、不接话、不同步。返回 null＝没成（框里恢复原样由面板做）
async function draftDm(avatar, name, hint = '') {
    const c = ctx();
    if (state.drafting || activeGeneration({ readOnly: true })) { globalThis.toastr?.warning('等当前生成结束再拟稿。', 'RP：幕后'); return null; }
    const { chatKey, epoch } = state;
    state.drafting = true;
    try {
        const out = cleanDraft(await c.generateRaw(draftRequest({ chat: c.chat, peer: avatar, name, userName: c.name1, persona: c.powerUserSettings?.persona_description ?? '',
            outside: String(document.querySelector('#send_textarea')?.value ?? ''), hint,
            preset: c.mainApi === 'openai' ? presetText(c.chatCompletionSettings, c.substituteParams) : '' })));
        if (state.chatKey !== chatKey || state.epoch !== epoch || ctx().chat !== c.chat) { globalThis.toastr?.warning('聊天切换了，这次拟稿没用上。', 'RP：幕后'); return null; }
        if (!out) { globalThis.toastr?.warning('拟稿没有内容，再点一次试试。', 'RP：幕后'); return null; }
        return out;
    } catch (error) {
        globalThis.toastr?.warning(`拟稿没成：${String(error.message ?? error).slice(0, 100)}`, 'RP：幕后');
        return null;
    } finally { state.drafting = false; }
}
// T278 按钮改名和隐藏：只影响按钮上的字和显不显示，记在这个聊天的元数据里
async function setContactButton(kind, change) {
    const c = ctx(), all = ((c.chatMetadata.rp_emergence ??= {}).buttons ??= {}), next = { ...all[kind], ...change };
    next.label = String(next.label ?? '').trim().slice(0, 12);
    if (!next.label) delete next.label;
    if (!next.hidden) delete next.hidden;
    all[kind] = next;
    await c.saveMetadata();
    render();
}
// 小字上的两个按钮
async function dmAnswer(avatar, how) {
    const c = ctx(), item = waitingReplies(c.chat).find(x => x.avatar === avatar);
    if (!item || !contactIdle()) return;
    item.row.extra.rp_dm = { ...item.row.extra.rp_dm, ...(how === 'done' ? { done: true } : { asked: true }) };
    await c.saveChat?.();
    if (how !== 'done') await replyDue();
}
// 一次发送的几条里删了一条：问要不要一起删。按 id 找，改稿、左滑换了指纹也认得
const dmBatch = m => m.extra?.rp_dm?.id ?? m.extra?.rp_dm_note?.id ?? m.extra?.rp_dm_unseen?.id ?? null;
function dmPairs(c = ctx()) {
    const count = new Map();
    for (const m of c.chat ?? []) { const id = dmBatch(m); if (id) count.set(id, (count.get(id) ?? 0) + 1); }
    return new Map(count);
}
async function dmPairDeleted() {
    if (state.dmDeleting) return;
    const c = ctx(), before = state.dmPairs ?? new Map();
    state.dmPairs = dmPairs(c);
    for (const [id, had] of before) {
        const left = state.dmPairs.get(id) ?? 0;
        if (had < 2 || left >= had || !left || !c.callGenericPopup || !c.deleteMessage) continue;
        if (!await c.callGenericPopup('刚删掉的这条是和别的几条一起发的。其余的也一起删吗？', c.POPUP_TYPE?.CONFIRM ?? 2)) continue;
        state.dmPairs.delete(id);
        state.dmDeleting = true;
        try { for (let at = c.chat.length - 1; at >= 0; at--) if (dmBatch(c.chat[at]) === id) await c.deleteMessage(at); }
        finally { state.dmDeleting = false; state.dmPairs = dmPairs(c); }
    }
}
on('MESSAGE_DELETED', () => dmPairDeleted().catch(() => {}));
for (const name of ['CHAT_CHANGED', 'MESSAGE_SENT', 'USER_MESSAGE_RENDERED', 'MORE_MESSAGES_LOADED']) on(name, () => { state.dmPairs = dmPairs(); });

function contactIdle() {
    if (!state.contactBusy && !activeGeneration({ readOnly: true })) return true;
    globalThis.toastr?.warning('等当前回复结束再操作电话。', 'RP：幕后');
    return false;
}
// kind：answer 接通 | missed 未接通
async function contactDial(avatar, kind) {
    const c = ctx(), group = currentGroup(c), ch = c.characters?.find(x => x.avatar === avatar);
    if (!group || !ch || !contactIdle()) return;
    // 打给正在响铃的人：和点来电提示一样（不发输入框里的字，免得这句算进「没理」把来电先作废）
    if (auto.ringing?.avatar === avatar) return keepDraft(() => autoAnswer(ch.name, kind !== 'missed' ? '接' : '不接', avatar));
    state.contactBusy = true;
    state.holdTurn = true;
    state.resumeAuto = null;
    try {
        const calls = phoneCalls();
        if (calls.some(x => x.avatar === avatar)) { globalThis.toastr?.info(`正在和${ch.name}通话。`, 'RP：幕后'); return; }
        const here = presentAt(windowAnchors(c), avatar, c.chat.length, { ...(presenceOptions(c) ?? {}), remote: false });
        if (here) { globalThis.toastr?.info(`${ch.name}就在这儿，不用打电话。`, 'RP：幕后'); return; }
        (c.chatMetadata.rp_emergence ??= {}).lastCall = avatar;
        await c.saveMetadata();
        if (!await sendSceneText()) return;
        if (kind === 'missed') {
            await markCall(c, 'missed', { avatar, name: ch.name });
            await syncNow(true).catch(() => {});
            state.holdTurn = false;
            await continueScene(avatar);
            return;
        }
        for (const call of calls) if (!await contactHangup(call)) return;
        await enterChar(ch.name, avatar, { mode: 'remote', way: '电话', dialed: true, ...(kind === 'out' ? { out: true } : {}) });
    } finally { auto.sent = null; state.contactBusy = false; state.holdTurn = false; render(); }
}
// send：「发送并挂断」带上输入框里的话；回复下面的「挂断」不动输入框
async function contactSendHangup(avatar, send = false) {
    const call = phoneCalls().find(x => x.avatar === avatar);
    if (!call || !contactIdle()) return;
    state.contactBusy = true;
    state.holdTurn = true;
    state.resumeAuto = null;
    try {
        const sent = send && !!String(document.querySelector('#send_textarea')?.value ?? '').trim();
        if ((!send || await sendSceneText()) && await contactHangup(call) && sent) {
            state.holdTurn = false;
            await continueScene(call.avatar);
        }
    } finally { auto.sent = null; state.contactBusy = false; state.holdTurn = false; render(); }
}
// 按钮要画的东西；不是群聊、没接入＝不画
function contactView() {
    const c = ctx(), group = currentGroup(c);
    if (!settings().enabled || !state.chatKey || !group || !Array.isArray(c.chat)) return null;
    // 只列群成员和名册里在用的卡；名册里标了「不用」的一律不列
    const cast = new Map((state.boardCast ?? []).map(p => [p.avatar, p])), members = new Set(group.members);
    const last = c.chatMetadata?.rp_emergence?.lastCall;
    const people = (c.characters ?? []).filter(ch => !isCamera(ch) && ch.name !== c.name1
        && (cast.has(ch.avatar) ? inUse(cast.get(ch.avatar)) : members.has(ch.avatar)))
        .map(ch => ({ avatar: ch.avatar, name: ch.name })).sort((a, b) => Number(b.avatar === last) - Number(a.avatar === last));
    const calls = phoneCalls(c), tail = c.chat.at(-1);
    const reply = tail && !tail.is_user && !tail.is_system ? calls.find(x => x.avatar === speakerOf(tail, fallbackAvatar(c))) ?? null : null;
    const owed = typeof waitingReplies === 'function' ? waitingReplies(c.chat, { expectProxy: statusActive(c) }) : [];
    const unread = typeof followThreads === 'function' ? followThreads(c.chat).filter(x => !x.stopped && !x.seen) : [];
    const near = typeof inRoom === 'function' ? people.filter(p => group.members.includes(p.avatar) && inRoom(c)(p.avatar, c.chat.length)) : [];
    const lastDm = c.chatMetadata?.rp_emergence?.lastDm;
    return { here: near, people, names: c.chatMetadata?.rp_emergence?.buttons ?? {}, messageOrder: [...people].sort((a, b) => Number(b.avatar === lastDm) - Number(a.avatar === lastDm)).map(p => p.avatar),
        call: calls.at(-1) ?? null, reply, replyAt: c.chat.length - 1, owed: owed.map(x => ({ avatar: x.avatar, name: x.name, unsure: x.unsure })),
        unread: unread.map(x => ({ avatar: x.avatar, name: x.name, pos: x.at })) };
}
const contactPanel = typeof createContactPanel === 'function' ? createContactPanel({ document: globalThis.document, view: contactView, dial: contactDial, hangup: contactSendHangup, send: sendDm, draft: draftDm, stopDraft: () => ctx().stopGeneration?.(), answer: dmAnswer, dismiss: dismissUnread, shows: dmShowView, share: dmShow, escapeHtml }) : null;

// 镜头写完了：问让不让他进场
async function setUpCamera() {
    const c = ctx(), group = currentGroup(c);
    const origin = editOrigin(), here = () => localEdit(origin);
    if (!group) { globalThis.toastr?.warning('旁白只在群聊里用：一个人的时候把群里的人都静音就行。'); return; }
    let cam = cameraOf(c);
    const steps = [cam ? null : '在你的角色列表里新建一张卡「旁白」（自带镜头主提示词和后历史指令；卡里带一个标记，系统认得它是镜头）', `把它加进这个群「${escapeHtml(group.name ?? '')}」，并且静音`].filter(Boolean);
    const ok = await c.callGenericPopup(`<h3>一个人时的旁白</h3><p>要做的：</p><ul>${steps.map(x => `<li>${x}</li>`).join('')}</ul><p><small>以后你一个人的时候（群里的人都离场或静音了），你说完一句没人接，旁白就写周围：天气、这地方的样子、近处远处的动静，和没有卡的人——路人、店里的人、来搭话的生人，可以一来一回接着演。有卡的人在场时，你这句是冲着没卡的人说的，有卡的人答完旁白也接一手（"这一局"那块里能关）。有卡的角色由各自的卡说话；要角色来，旁白只写到角色出现（门被推开、终端响了），然后按名字问你让不让进场。它不替你说话、不替你拿主意；后台不把它当人，不记它的账、不排它的关系。随时可以用 /旁白 叫它写一段；/离场 名字、/进场 名字 让有卡的人走、来。删卡或者移出群就不用了。</small></p>`, c.POPUP_TYPE.CONFIRM, '', { okButton: '好', cancelButton: '算了' });
    if (!ok || !here()) return;
    if (!cam) {
        const prompt = await api('camera-card', {});
        if (!here()) return;
        const fd = new FormData();
        for (const [k, v] of Object.entries({ system_prompt: prompt.system, post_history_instructions: prompt.phi, ch_name: '旁白', description: '', personality: '', scenario: '', first_mes: '', mes_example: '', tags: '', fav: 'false',
            creator_notes: 'RP：幕后建的镜头：玩家一个人的时候写周围的动静。后台不把它当人。', extensions: JSON.stringify({ [CAMERA_FLAG]: true }) })) fd.append(k, v);
        const headers = { ...c.getRequestHeaders() };
        delete headers['Content-Type'];
        const r = await fetch('/api/characters/create', { method: 'POST', headers, body: fd });
        if (!r.ok) { globalThis.toastr?.error(`建卡没成（${r.status}）`, 'RP：幕后'); return; }
        await c.getCharacters();
        if (!here()) return;
        cam = cameraOf(ctx());
        if (!cam) { globalThis.toastr?.error('卡建好了但没认出来，刷新一下页面再点一次。', 'RP：幕后'); return; }
    }
    if (!group.members.includes(cam.avatar)) await changeMembers([cam.avatar],()=>c.executeSlashCommandsWithOptions(`/member-add ${cam.avatar}`));
    if (!here()) return;
    const now = currentGroup(ctx());
    const at = now?.members.indexOf(cam.avatar) ?? -1;
    if (at >= 0 && !now.disabled_members?.includes(cam.avatar)) await setMemberMuted(cam.avatar,true,cmd=>c.executeSlashCommandsWithOptions(cmd));
    // 旁白是你的眼睛，看得见你看得见的全部：上下文隔离扩展别因为它刚加进群就只给它加进来以后的那几条（N-292，D 副本实测）
    // 光清掉不够：它头一回开口时隔离扩展会照"名册里新来的"再记一次进场——直接记成从第 0 条起就在
    if (!here()) return;
    await ensureCameraPresence(ctx(),{avatar:cam.avatar,name:cam.name});
    if (!here()) return;
    globalThis.toastr?.success('旁白在这个群里了（静音）。你一个人的时候它会接；想让它现在写一段，用 /旁白。', 'RP：幕后');
    render();
}
// 消息重新画过（新消息、往上翻加载更多、改稿）：日历按钮补上，标签按手上的重画
for (const name of ['CHARACTER_MESSAGE_RENDERED', 'USER_MESSAGE_RENDERED', 'MORE_MESSAGES_LOADED', 'CHAT_CHANGED']) on(name, () => setTimeout(() => { addDayButtons(); drawDays(); if (typeof contactPanel === 'object') contactPanel?.render(); }, 0));

// 打字时预跑（D-100：前台速度）：停下来 2.5 秒，把草稿递给后台先配词、替在场的人组装；发出去的和草稿一样，轮到谁开口时就不用等。
// 斜杠命令不算；后台一轮至多预跑两份草稿。
let draftTimer = null;
// 玩家在打字（T071）：只记真按键（ST 发送后自己派一个 input 清空框，那个不算），有没有字和时长的判法在 sync.playerTyping
let lastKeyAt = 0;
function typingNow() { return playerTyping(document.querySelector('#send_textarea')?.value, lastKeyAt, Date.now()); }
function watchDraft() {
    const box = document.querySelector('#send_textarea');
    if (!box || box.dataset.rpDraft) return;
    box.dataset.rpDraft = '1';
    box.addEventListener('input', e => {
        if (e?.isTrusted) lastKeyAt = Date.now();
        if (typeof requestChoiceInput === 'function') requestChoiceInput(e, box);
        clearTimeout(draftTimer);
        const window = state.loadedWindow, epoch = state.epoch;
        draftTimer = setTimeout(() => {
            if (!settings().enabled || !state.chatKey) return;
            const draft = box.value.trim();
            if (!draft || draft.startsWith('/')) return;
            const c = ctx();
            if (epoch !== state.epoch || window !== state.loadedWindow || !confirmedPermission(c)) return;
            const recent = [...(c.chat ?? []).slice(-2).map(m => String(m.mes ?? '')), draft];
            const present = presentNames(c);
            api('prefetch', { chatKey: state.chatKey, draft, recent, present }, 5000, { background: true }).catch(() => {});
        }, 2500);
    });
}
// 去复读（core/fresh.mjs，质量窗 Q-4）：角色这条生成完，后台把和他前几条重样的说法换成新的；换了就改进这条消息，
// 原文留在 extra.rp_fresh（可以撤回）。上文里攒不起复读，前台下一轮就少了照抄的样子。后台没开就原样返回，这里什么也不做。
async function freshen(id, type) {
    const c = ctx();
    const m = c.chat?.[id];
    if (!settings().enabled || !state.chatKey || !m || m.is_user || m.is_system || ['first_message', 'impersonate', 'quiet'].includes(type)) return;
    const text = m.mes;
    let r;
    // before：这条前面那条。左滑重来、"继续"时后台库里这一格还是上一版，只拿 before 为止的来比
    const before = id > 0 ? String(c.chat[id - 1]?.mes ?? '') : null;
    try { r = await api('fresh', { chatKey: state.chatKey, speaker: speakerOf(m, fallbackAvatar(c)), text, before, lore: Array.isArray(m.extra?.rp_lore) ? m.extra.rp_lore : null }, 230000); } catch { return; }
    const now = ctx();
    if (!r?.changes?.length || now.chat?.[id] !== m || m.mes !== text || !localTarget(now)) return;   // 这期间换了窗口、改了稿、左滑了：不动
    m.extra = { ...(m.extra ?? {}), rp_fresh: { original: text, changes: r.changes } };
    m.mes = r.text;
    if (Array.isArray(m.swipes) && m.swipes[m.swipe_id ?? 0] === text) m.swipes[m.swipe_id ?? 0] = r.text;
    now.updateMessageBlock(id, m);
    await now.saveChat();
    scheduleSync();
    markFreshButtons();
    // 和前文、设定对不上的硬事实改过来了（N-279）：说一声改了什么，原文留着能撤回
    const fixes = r.changes.filter(x => x.fix);
    if (fixes.length) globalThis.toastr?.info(`这条有 ${fixes.length} 处和写过的对不上，按写过的改了：${fixes.map(x => `「${escapeHtml(String(x.from).replace(/<#[0-9.]+#>/g, "").slice(0, 24))}」→「${escapeHtml(String(x.to).slice(0, 24))}」${x.why ? `（${escapeHtml(x.why)}）` : ''}`).join('；')}。想撤回：点这条消息"…"菜单里的撤回按钮。`, 'RP：幕后', { timeOut: 12000, escapeHtml: false });
}
// 这一轮酒馆真触发了哪几条世界书（质量窗 10/2）：记在接下来那条回复上（extra.rp_lore，跟着聊天文件走），同步时交给后台；
// 记账时这几条给全文（以前靠字面挑，会漏会撞）。条目正文也交给后台认得——没开"按开口的人筛"时只认、不花钱判谁知道。
// 别的扩展在后台悄悄生成（quiet）时触发的不算。换一套卡、书、预设也一样：这是酒馆自己的事件，不认书名、不认条目写法。
on('GENERATION_STARTED', async (type, _options, dryRun) => {
    if (dryRun) return;
    state.genType = type ?? 'normal'; state.genAt = performance.now();
    const c = ctx();
    state.generation = { epoch: state.epoch, chatKey: state.chatKey, message: ['swipe', 'continue'].includes(type) ? c.chat?.at(-1) : null, active: true, type };
    await sendPersona();
});
on('WORLD_INFO_ACTIVATED', entries => {
    if (!settings().enabled || !state.chatKey || !Array.isArray(entries) || state.genType === 'quiet') return;
    const list = entries.filter(e => e && e.uid != null).slice(0, 60).map(e => ({ key: `${e.world ?? ''}|${e.uid}`, hash: loreHash(e.content), world: e.world ?? '',
        title: e.comment || (Array.isArray(e.key) ? e.key.join('、') : ''), text: String(e.content ?? '') }));
    state.fired = { keys: list.map(e => e.key), at: Date.now(), chatKey: state.chatKey };
    if (list.length) api('lore', { chatKey: state.chatKey, entries: list, judge: !!settings().loreFilter }).catch(() => {});
});
on('MESSAGE_RECEIVED', (id, type) => {
    const f = state.fired, m = ctx().chat?.[id];
    state.fired = null;
    if (!f || !m || m.is_user || f.chatKey !== state.chatKey || Date.now() - f.at > 10 * 60000 || ['quiet', 'impersonate'].includes(type)) return;
    m.extra = { ...(m.extra ?? {}), rp_lore: f.keys };
});
on('MESSAGE_RECEIVED', (id, type) => { if (state.genAt) { tick('生成', performance.now() - state.genAt, ctx().chat?.[id]?.name ?? ''); state.genAt = null; } freshen(id, type).catch(() => {}); });

// ---------- ST 的世界书按开口的人筛（§5.4、N-252） ----------
// 后台判过"谁知道"的条目（core/lore.mjs），开口的人不在名单里就从这一轮拿掉；没判过的照给，顺手交给后台判（几分钱一批）。
// 只拿掉、不加：ST 自己的角色过滤照旧先生效。面板"这一局 → 世界书谁知道"能看、能改。
let loreTimer = null;
const loreQueue = new Map();
async function refreshLore(entries = null) {
    if (!settings().enabled || !state.chatKey) return;
    const chatKey = state.chatKey;
    try {
        const r = await api('lore', entries ? { chatKey, entries } : { chatKey });
        if (chatKey === state.chatKey) state.lore = r;
    } catch {}
}
function queueLore(unknown) {
    for (const e of unknown) loreQueue.set(e.key, e);
    clearTimeout(loreTimer);
    loreTimer = setTimeout(() => { const list = [...loreQueue.values()]; loreQueue.clear(); refreshLore(list); }, 3000);
}
on('WORLDINFO_ENTRIES_LOADED', data => {
    if (!settings().enabled || !state.chatKey || !settings().loreFilter || !data) return;
    const c = ctx();
    const me = c.characters?.[c.characterId]?.name ?? '';
    const { unknown, removed } = filterLore([data.globalLore, data.characterLore, data.chatLore, data.personaLore], state.lore?.verdicts ?? {}, me);
    if (unknown.length) queueLore(unknown);
    if (removed) console.debug(`[rp_emergence] 世界书：${me} 不知道的 ${removed} 条这一轮没给`);
});
async function openLore() {
    const c = ctx();
    const origin = editOrigin();
    await refreshLore();
    const rows = state.lore?.rows ?? [];
    if (!rows.length) { globalThis.toastr?.info('后台还没见过这一局的世界书条目（开口生成一次就会收到）。'); return; }
    const line = r => `- 〔${r.world}〕${r.title || r.key} ｜ ${r.verdict ? (r.verdict.all !== false ? '所有人' : r.verdict.who.join('、')) : '所有人'} ｜ ${r.source === 'user' ? '你定的' : r.source === 'model' ? '判的' : '还没判'}`;
    const note = `后台自动判每条世界书谁该知道（要打开“世界书按开口的人筛”）；判错了在这里改。一般不用动。每条：书 · 条目 ｜ 谁知道（所有人，或者名字用、隔开） ｜ 是判的还是你定的。开口的人不在名单里，这一条这一轮就不给他。改了第二段点"保存"，你改的算数。${state.lore?.pending ? `还有 ${state.lore.pending} 条在等判。` : ''}`;
    const { result, text } = await textPopup('世界书谁知道', note, rows.map(line).join('\n'), { ok: '保存', cancel: '关闭' });
    if (result !== c.POPUP_RESULT.AFFIRMATIVE) return;
    const set = [];
    for (const m of text.split(/\r?\n/).map(l => l.match(/^\s*-\s*〔([^〕]*)〕(.*?)\s*｜\s*([^｜]*?)\s*(?:｜.*)?$/)).filter(Boolean)) {
        const r = rows.find(x => x.world === m[1] && (x.title || x.key) === m[2].trim());
        if (!r) continue;
        const names = m[3].split(/[、,，/]/).map(s => s.trim()).filter(Boolean);
        const all = !names.length || names.includes('所有人');
        const before = r.verdict && r.verdict.all === false ? r.verdict.who.join('、') : '所有人';
        if ((all ? '所有人' : names.join('、')) !== before) set.push({ key: r.key, all, who: all ? [] : names });
    }
    if (!set.length) return;
    try { const saved = await api('lore', { chatKey: origin.chatKey, set }, undefined, { origin, keep: text }); if (sameEdit(origin)) state.lore = saved; globalThis.toastr?.success(`改了 ${set.length} 条。`); }
    catch { globalThis.toastr?.warning('后台暂时连不上。'); }
}

// ---------- 剧情日期（N-265，白皮书 §5.6） ----------
// 消息名字旁边一个小标签：开场、跨天的那条写"第几天 · 几月几号 星期几 · 时段"，时段变了只写时段，拿不准的写"？"。只是界面装饰，不改正文。
// 消息"…"菜单里一个日历按钮（点标签也一样）：从这条起算新的一天／这里没有跨天。点的存在这条消息的 extra.rp_day 里，
// 跟着聊天文件走（备份、分支都带着），同步时交给后台，盖过系统自己认的。
let dayLabels = [], daySince = '', dayScale = null;   // dayScale：这一局的时间尺度（后台给的 { unit, word, ord, parts }）
let boardLabels = [];
const DAY_BUTTON = '<div title="剧情日期：改这条是第几天、什么时段" class="mes_button rpe_day fa-solid fa-calendar-day"></div>';
function addDayButtons() {
    const tpl = document.querySelector('#message_template .extraMesButtons');
    if (tpl && !tpl.querySelector('.rpe_day')) tpl.insertAdjacentHTML('afterbegin', DAY_BUTTON);
    if (tpl && !tpl.querySelector('.rpe_fresh')) tpl.insertAdjacentHTML('afterbegin', FRESH_BUTTON);
    for (const box of document.querySelectorAll('#chat .mes .extraMesButtons')) {
        if (!box.querySelector('.rpe_day')) box.insertAdjacentHTML('afterbegin', DAY_BUTTON);
        if (!box.querySelector('.rpe_fresh')) box.insertAdjacentHTML('afterbegin', FRESH_BUTTON);
    }
    markFreshButtons();
}

// ---------- 后台改过的消息：看改了哪几处、撤回（用户 10/3：弹窗说"能撤回"，面板上却没地方撤） ----------
// 消息"…"菜单里一个按钮，只在后台改过的消息上出现（去复读、核对硬事实，原文在 extra.rp_fresh）。
// 一处处勾着撤，或者整条还原成原文。撤完同步给后台，后台按改稿重记这条。
const FRESH_BUTTON = '<div title="后台改过这条：看改了哪几处、撤回" class="mes_button rpe_fresh fa-solid fa-clock-rotate-left" style="display:none"></div>';
function markFreshButtons() {
    const c = ctx();
    for (const el of document.querySelectorAll('#chat .mes .rpe_fresh')) {
        const id = Number(el.closest('.mes')?.getAttribute('mesid'));
        el.style.display = c.chat?.[id]?.extra?.rp_fresh ? '' : 'none';
    }
}
// 在正文里找一段（老记录里存的是不带停顿标记的新句子，正文里标记夹在中间）：返回起止，找不到 null
function findLoose(text, s) {
    const t = String(text), want = String(s ?? '');
    if (!want) return null;
    const k = t.indexOf(want);
    if (k >= 0) return { start: k, end: k + want.length };
    const esc = c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const gap = '(?:\\s*<#[0-9.]+#>)*\\s*';
    const chars = [...want.replace(/<#[0-9.]+#>/g, '').replace(/\s+/g, '')];
    if (!chars.length) return null;
    const m = new RegExp(chars.map(esc).join(gap)).exec(t);
    return m ? { start: m.index, end: m.index + m[0].length } : null;
}
function freshWhere(text, x) {
    if (x.to) return findLoose(text, x.put ?? x.to) ?? (x.put ? findLoose(text, x.to) : null);
    if (typeof x.before !== 'string') return null;   // 老记录里删掉的那句不知道在哪：只能整条还原
    const k = String(text).indexOf(x.before);
    return k >= 0 && !String(text).includes(x.from) ? { start: k + x.before.length, end: k + x.before.length } : null;
}
async function undoFresh(id) {
    const c = ctx();
    const m = c.chat?.[id];
    const f = m?.extra?.rp_fresh;
    if (!m || !f) { globalThis.toastr?.info('这条后台没改过。'); return; }
    const plain = s => escapeHtml(String(s ?? '').replace(/<#[0-9.]+#>/g, '').trim());
    const rows = (f.changes ?? []).map((x, i) => {
        const live = !!freshWhere(m.mes, x);
        const kind = x.fix ? `改事实${x.why ? `（${escapeHtml(x.why)}）` : ''}` : x.to ? '换了说法' : '删掉了';
        return `<label style="display:flex;gap:.5em;align-items:flex-start;text-align:left;margin:.4em 0;${live ? '' : 'opacity:.5'}">
            <input type="checkbox" data-i="${i}" ${live ? '' : 'disabled'} style="margin-top:.3em">
            <span><small>${kind}${live ? '' : ' · 正文里已经找不到了'}</small><br>原来：${plain(x.from)}<br>${x.to ? `现在：${plain(x.to)}` : ''}</span></label>`;
    }).join('');
    let picked = [];
    const result = await c.callGenericPopup(`<h3>后台改过这条</h3><p><small>勾上想撤回的，或者整条还原成原文。撤完后台会按改稿重记这条。</small></p>${rows || '<p>没有记下改了哪几处。</p>'}`, c.POPUP_TYPE.TEXT, '', {
        okButton: false, cancelButton: '关闭', wide: true, allowVerticalScrolling: true,
        customButtons: [{ text: '撤回勾选的', result: c.POPUP_RESULT.CUSTOM1 }, { text: '整条还原成原文', result: c.POPUP_RESULT.CUSTOM2 }],
        onClosing: popup => { picked = [...popup.dlg.querySelectorAll('input[data-i]:checked')].map(el => Number(el.dataset.i)); return true; },
    });
    if (result !== c.POPUP_RESULT.CUSTOM1 && result !== c.POPUP_RESULT.CUSTOM2) return;
    if (ctx().chat?.[id] !== m || m.extra?.rp_fresh !== f) return;
    if (!localTarget(c)) return;
    let text = m.mes, left = [];
    if (result === c.POPUP_RESULT.CUSTOM2) text = f.original;
    else {
        if (!picked.length) { globalThis.toastr?.info('没勾哪一处。'); return; }
        // 从后往前撤：后改的先撤，前面记的位置不受影响
        for (const [i, x] of [...(f.changes ?? []).entries()].reverse()) {
            const at = picked.includes(i) ? freshWhere(text, x) : null;
            if (!at) { left.unshift(x); continue; }
            text = `${text.slice(0, at.start)}${x.from}${text.slice(at.end)}`;
        }
    }
    const old = m.mes;
    m.mes = text;
    if (Array.isArray(m.swipes) && m.swipes[m.swipe_id ?? 0] === old) m.swipes[m.swipe_id ?? 0] = text;
    const extra = { ...(m.extra ?? {}) };
    if (left.length) extra.rp_fresh = { ...f, changes: left }; else delete extra.rp_fresh;
    m.extra = extra;
    ctx().updateMessageBlock(id, m);
    await ctx().saveChat();
    scheduleSync();
    markFreshButtons();
    globalThis.toastr?.success(result === c.POPUP_RESULT.CUSTOM2 ? '还原成原文了。' : `撤回了 ${(f.changes ?? []).length - left.length} 处。`);
}
document.addEventListener('click', event => {
    const el = event.target?.closest?.('.rpe_fresh');
    const id = Number(el?.closest('.mes')?.getAttribute('mesid'));
    if (!el || !Number.isInteger(id)) return;
    event.stopPropagation();
    undoFresh(id).catch(() => {});
}, true);
let timeWatch = null;
function watchTime(chatKey, epoch, version, status) {
    if (timeWatch?.chatKey === chatKey && timeWatch?.epoch === epoch) return;
    const watch = { chatKey, epoch }; timeWatch = watch;
    const current = () => timeWatch === watch && state.chatKey === chatKey && state.epoch === epoch && settings().enabled;
    void (async () => {
        try {
            while (current()) {
                const next = await api('time-watch', { chatKey, version, status, budgetMs: API_TIMEOUT }, undefined, { background: true });
                if (!current()) return;
                if (version !== next.version || status !== next.status) { version = next.version; status = next.status; await refreshDays(); }
            }
        } catch (error) { if (current()) state.note = failureView(error, '时间确认通知').text; }
        finally { if (timeWatch === watch) timeWatch = null; }
    })();
}
async function refreshDays() {
    if (!settings().enabled || !state.chatKey) { dayLabels = []; boardLabels = []; drawDays(); drawBoards(); return; }
    const chatKey = state.chatKey, epoch = state.epoch;
    const here = () => chatKey === state.chatKey && epoch === state.epoch;
    let timeRead = false;
    // 日历失败也继续读场面；展示不等待名册，更不等待认卡弹窗。
    try { const r = await api('timeline', { chatKey }); if (here()) { timeRead = true; dayLabels = r.labels ?? []; daySince = r.since ?? ''; dayScale = r.scale ?? null; drawDays(); if (r.time) watchTime(chatKey, epoch, r.time.version, r.time.status); } } catch(error) { if(here())state.note=failureView(error,'日期读取').text; }
    if(!here())return;
    setStage(state, 'boards', '进行中');render();
    try {
        const r = await api('boards', { chatKey });
        if(!here())return;
        if(!Array.isArray(r.boards))throw Error('场面响应缺少快照');
        boardLabels = r.boards;state.boardsStale=false;setStage(state,'boards','成功');
    } catch(error) {
        if(!here())return;
        state.boardsStale=true;setStage(state,'boards','失败',failureView(error,'场面读取').text);
    }
    if(!here())return;
    drawDays();drawBoards();render();
    try { const r = await api('cast', { chatKey }); if(here()) { state.boardCast=r.cast??[];drawBoards();render(); } }
    catch(error) { if(here())state.note=failureView(error,'名册读取').text; }
    return timeRead && here();
}

function drawDays() {
    for (const el of document.querySelectorAll('#chat .rpe_daylabel')) el.remove();
    const c = ctx();
    for (const l of dayLabels) {
        const m = c.chat?.[l.pos];
        const at = document.querySelector(`#chat .mes[mesid="${l.pos}"] .timestamp`);
        if (!m || !at || !sameText(fingerprintMessage(m, speakerOf(m, fallbackAvatar(c))), l.fp)) continue;   // 还没同步过去的、对不上的不标
        const tag = document.createElement('small');
        tag.className = 'rpe_daylabel';
        tag.textContent = `${l.label}${l.mark ? ' ✎' : ''}`;
        tag.title = [l.statusHint, l.unsure ? `拿不准：${l.unsure}` : '', l.full && l.full !== l.label ? l.full : '', l.mark ? '你点过这条' : '', '点一下改'].filter(Boolean).join('\n');
        tag.style.cssText = `margin-left:.6em;opacity:${l.kind === 'plain' ? '.5' : '.85'};cursor:pointer;white-space:nowrap;${l.unsure ? 'color:var(--warning,orange);font-weight:bold' : l.kind === 'day' ? 'font-weight:bold' : ''}`;
        at.after(tag);
    }
}
function drawBoards() {
    for (const el of document.querySelectorAll('#chat .rpe_boardlabel')) el.remove();
    const c = ctx();
    // 面板"这一局"里的一行：最新那条的场面
    const row = document.querySelector('[data-role="board-row"]');
    if (row) {
        row.innerHTML = sceneCardHtml(boardLabels.at(-1), state.boardCast ?? [], dayLabels.at(-1), state.boardsStale, dayLabels.findLast(l => l.statusHint)?.statusHint);
    }
    for (const l of boardLabels) {
        const m = c.chat?.[l.pos];
        const at = document.querySelector(`#chat .mes[mesid="${l.pos}"] .timestamp`);
        if (!m || !at || !sameText(fingerprintMessage(m, speakerOf(m, fallbackAvatar(c))), l.fp)) continue;
        const tag = document.createElement('small');
        tag.className = 'rpe_boardlabel';
        tag.textContent = boardLabelText(l, !!m.extra?.rp_board);
        tag.title = '后台以为这一刻镜头在哪、谁在场；错了点这里改，你定的算数';
        tag.style.cssText = 'margin-left:.6em;opacity:.85;white-space:nowrap;';
        at.after(tag);
    }
}
// 纠正这一条上的场面（第 1 步丙，用户 10/6："错了你看得见、点一下就对"）：镜头在哪、谁在不在。存在这条消息的 extra.rp_board 里
// （{ place, people: { 名字: 在场|远程|外头|不在 } }），跟着聊天文件走，同步时交给后台，排在所有来源前面；之后的移动、进场离场再接管。
const BOARD_STATES = ['在场', '远程＋电话', '远程＋消息', '不在'];
function boardRosterNames(cast, characters = []) {
    return [...new Set(activeRoster(cast).filter(e => e?.name && e.name !== '旁白' && e.avatar !== 'narrator' && !characters.some(ch => ch.avatar === e.avatar && isCamera(ch))).map(e => e.name))];
}
async function pickBoard(id) {
    const c = ctx(), m = c.chat?.[id];
    if (!m) return;
    if (!state.chatKey || !settings().enabled) { globalThis.toastr?.warning('这个窗口还没接入 RP：幕后。'); return; }
    const originalMark = m.extra?.rp_board, current = originalMark ?? {};
    const l = boardLabels.find(x => x.pos === id);
    const known = [...new Set(boardLabels.map(x => x.place).filter(Boolean))].slice(-6);
    const chatKey = state.chatKey;
    const { cast } = await api('cast', { chatKey });
    if (state.chatKey !== chatKey || ctx().chat?.[id] !== m) return;
    const names = boardRosterNames(cast, c.characters ?? []);
    const cards = activeRoster(cast).filter(e => names.includes(e.name));
    const ambiguous = Object.keys(current.people ?? {}).filter(name => cards.filter(p=>p.name===name).length>1);
    if (ambiguous.length) globalThis.toastr?.warning(`旧场面纠正有同名身份待确认：${ambiguous.join('、')}。请按卡文件选择。`);
    const now = avatar => l?.people?.find(p => p.avatar === avatar)?.status ?? null;
    const legacyValue = name => ambiguous.includes(name) || current.people?.[name]?.rpeDecision ? null : current.people?.[name];
    const statusValue = ({ avatar, name }) => {
        const value = current.people?.[avatar] ?? legacyValue(name);
        const way = boardRemoteWay(value);
        return way ? `远程＋${way}` : value?.status ?? value;
    };
    const nowWord = s => ({ present: '在场', remote: '远程', away: '不在眼前', absent: '不在', never: '没来过' })[s] ?? '？';
    const row = card => { const name=card.name, avatar=card.avatar, value=statusValue(card); return `<div style="padding:.35em 0;border-bottom:1px solid currentColor">` +
        `<div>${escapeHtml(name)} <small>${escapeHtml(avatar)}（系统认的：${nowWord(now(avatar))}）</small></div>` +
        `<div style="display:flex;flex-wrap:wrap;column-gap:.7em;row-gap:.2em;margin-top:.2em">` +
        `<label style="white-space:nowrap"><input type="radio" name="rpe-bp-${escapeHtml(avatar)}" value=""${value == null || value === '外头' ? ' checked' : ''}> 不改</label>` +
        (value === '远程' ? [...BOARD_STATES, '远程'] : BOARD_STATES).map(v => `<label style="white-space:nowrap"><input type="radio" name="rpe-bp-${escapeHtml(avatar)}" value="${v}"${value === v ? ' checked' : ''}> ${v === '远程' ? '远程（未指定方式）' : v}</label>`).join('') + '</div></div>'; };
    const html = `<h3>场面纠正</h3><p>系统现在认的：镜头在 ${escapeHtml(l?.place ?? '？')}${l?.home ? `（${escapeHtml(l.home)}的家）` : ''}</p>
        <div style="text-align:left">
          <b>镜头在哪</b>（留空＝不纠正）<br><input class="text_pole" data-role="rpe-board-place" value="${escapeHtml(current.place ?? '')}" placeholder="比如：楼下便利店、他的公寓">
          ${known.length ? `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:.3em;margin:.3em 0"><small>认得的地方：</small>${known.map(p => `<button type="button" class="menu_button" data-role="rpe-board-pick" style="white-space:nowrap;width:auto;flex:none;margin:0;padding:.1em .5em" title="选择已知地点，建议核对实际场面。">${escapeHtml(p)}</button>`).join('')}</div>` : ''}
          <b>谁在不在</b><div style="max-height:36vh;overflow-y:auto;margin-top:.3em">${cards.map(row).join('')}</div>
        </div>
        <button type="button" class="menu_button" data-role="rpe-board-reset" title="撤销本条纠正，建议确认识别无误再用。">清除此条场面纠正</button>
        <p><small>你定的算数，排在后台自己认的前面；从这条往后，直到之后又有人走了、来了、换了地方。存在这条消息里，跟着聊天文件走，也同步给后台。</small></p>`;
    const epoch = state.epoch, fp = c.groupId && fingerprintMessage(m, speakerOf(m)), sw = m.swipe_id ?? 0;
    // 纠正挂这一楼的编号（T168）：这一楼没号或和别楼重号就照补号的口径补上，和纠正一起存（只写 extra.rpeSourceId）
    const sid = fp ? floorId(c.chat, id) : null;
    const touched = new Set();
    let picked = null, clear = false;
    const ok = await c.callGenericPopup(html, c.POPUP_TYPE.CONFIRM, '', {
        okButton: '保存', cancelButton: '关闭',
        onOpen: popup => { popup.dlg.addEventListener('click', e => {
            const radio = e.target?.closest?.('input[type="radio"]');
            if (radio?.name.startsWith('rpe-bp-')) touched.add(radio.name.slice(7));
            const b = e.target?.closest?.('[data-role="rpe-board-pick"]');
            if (b) { const i = popup.dlg.querySelector('[data-role="rpe-board-place"]'); if (i) i.value = b.textContent; }
            if (e.target?.closest?.('[data-role="rpe-board-reset"]')) { clear = true; popup.dlg.querySelector('[data-role="rpe-board-place"]').value = ''; for (const radio of popup.dlg.querySelectorAll('input[type="radio"]')) radio.checked = false; }
        }); },
        onClosing: popup => {
            const dlg = popup.dlg;
            const selected = {};
            for (const card of cards) { const v = dlg.querySelector(`input[name="rpe-bp-${CSS.escape(card.avatar)}"]:checked`)?.value; if (v !== undefined) selected[card.avatar] = v; }
            const previous = { ...(current.people ?? {}) };
            for (const { avatar, name } of cards) if (avatar !== name && legacyValue(name) != null) {
                const value = previous[name];
                previous[avatar] ??= { ...(typeof value === 'object' ? value : {}), name, status: value?.status ?? value };
                delete previous[name];
            }
            const people = boardPeopleAfterEdit(previous, selected, clear);
            for (const { avatar, name } of cards) {
                const value = people[avatar];
                if (typeof value === 'string') people[avatar] = { name, status: value };
                else if (value && !value.name) people[avatar] = { ...value, name };
            }
            for (const card of cards) {
                const { avatar } = card, value = people[avatar];
                if (fp && value && (touched.has(avatar) || selected[avatar] && selected[avatar] !== statusValue(card)))
                    people[avatar] = { ...value, rpeDecision: { id: crypto.randomUUID(), fp, sw, ...(sid ? { sid } : {}), window: JSON.stringify(state.loadedWindow.ids) } };
            }
            picked = { place: dlg.querySelector('[data-role="rpe-board-place"]')?.value?.trim() ?? '', people };
            return true;
        },
    });
    if (!ok || !picked || ctx().chat?.[id] !== m || !localTarget(c)) return;
    if (state.epoch !== epoch || m.extra?.rp_board !== originalMark
        || fp && !sameText(fingerprintMessage(m, speakerOf(m)), fp) || (m.swipe_id ?? 0) !== sw) return;
    const previous = m.extra, extra = { ...previous, ...(sid ? { rpeSourceId: sid } : {}) };
    const mark = { ...(picked.place ? { place: picked.place } : {}), ...(Object.keys(picked.people).length ? { people: picked.people } : {}) };
    if (Object.keys(mark).length) extra.rp_board = mark; else delete extra.rp_board;
    state.permissionChanges = (state.permissionChanges ?? 0) + 1;
    m.extra = extra;
    ctx().updateMessageBlock(id, m);
    try { await c.saveChat(); }
    catch (error) { if (localTarget(c) && m.extra === extra) { m.extra = previous; c.updateMessageBlock(id, m); } throw error; }
    // T169 ①：纠正读时叠，不再由对账建在场记录；这一窗还没有在场层时，在她点纠正这一刻建一个空的（只声明「这窗的在场由系统管」，不写任何区间）
    if (localTarget(c) && c.chatMetadata && c.chatMetadata.contextIsolation === undefined) { c.chatMetadata.contextIsolation = { anchors: {} }; await c.saveMetadata(); }
    const savedHere = () => localTarget(c) && state.epoch === epoch && c.chat[id] === m && m.extra === extra;
    if (!savedHere()) return;
    const disk = fp && await readOpeningChat(currentGroup(c));
    if (fp && !savedHere()) return;
    if (disk && JSON.stringify(disk.messages[id]?.extra?.rp_board ?? {}) !== JSON.stringify(mark)) throw Error('原楼纠正尚未保存');
    if (!fp) await reconcileBoardState();
    if (await syncNow() === false) throw Error('纠正已保存，静音或隔离对账尚未完成，请查看面板');
    if (!localTarget(c) || state.epoch !== epoch) return;
    const resume=!!auto.blocked||['paused','muted','waiting'].includes(auto.executionStatus?.result);
    auto.blocked = null;
    await refreshDays();
    if (state.epoch === epoch && localTarget(c)) globalThis.toastr?.success(Object.keys(mark).length
        ? '本次选择已保存，请查看场面。' : '这条跟着系统认的了。', 'RP：幕后');
    if(resume&&state.epoch===epoch&&localTarget(c))await autoDrive('normal');
}
async function abandonBoardCorrection(id) {
    const c = ctx(), epoch = state.epoch, journal = c.chatMetadata?.rpeBoardApplied, record = journal?.[id];
    const here = () => state.epoch === epoch && localHead(c);
    if (!record?.review || !here()) return;
    if (!await c.callGenericPopup('放弃这条纠正？这条纠正以后不再自动撤回，在场按现在看到的算。', c.POPUP_TYPE.CONFIRM, '', { okButton: '放弃这条纠正', cancelButton: '取消' })) return;
    if (state.syncFlight?.epoch === epoch) await state.syncFlight.promise;
    if (!here() || c.chatMetadata?.rpeBoardApplied !== journal || journal[id] !== record) return;
    const group = currentGroup(c), m = c.chat[record.pos], extra = m?.extra, mark = extra?.rp_board;
    const current = group && readBoardMarks(c, state, group, fallbackAvatar(c), [record.pos]).get(id);
    if (current?.avatar === record.avatar && sameText(current.fp, record.fp) && current.status === record.status) {
        const key = current.markKey;
        const { people, ...remaining } = mark, others = { ...people }; delete others[key];
        if (Object.keys(others).length) remaining.people = others;
        m.extra = { ...extra }; if (Object.keys(remaining).length) m.extra.rp_board = remaining; else delete m.extra.rp_board;
    }
    delete journal[id];
    try { await c.saveMetadata(); }
    catch (error) { journal[id] = record; if (m) m.extra = extra; throw error; }
    if (here()) await syncNow();
}
async function restoreWindowManualMutes(c, here) {
    const group = currentGroup(c), { chatKey, epoch } = state;
    state.restoringManualEpoch = epoch;
    try {
        for (const avatar of group?.members ?? []) {
            if (!here() || !localHead(c)) return;
            if (c.chatMetadata?.rpeManualMuted?.[avatar] && c.chatMetadata.rpeManualMutedBy?.[avatar] === chatKey
                && !group.disabled_members?.includes(avatar)) {
                await setMemberMuted(avatar, true);
                if (!group.disabled_members?.includes(avatar)) throw Error('本窗手动静音恢复核实失败');
            }
        }
    } finally { if (state.restoringManualEpoch === epoch) state.restoringManualEpoch = null; }
}

// 待结算名单在对账前已保存。按重放后的在场情况结算；失败时保留名单，重试只补未到目标的群设置。
async function settleCutMutes(c, pending, here) {
    const group = currentGroup(c);
    if (pending.avatars.length && c.groupId != null && (!Array.isArray(group?.members) || !Array.isArray(group.disabled_members)))
        throw Error('群名单尚未准备好，截断静音待结算');
    for (const avatar of pending.avatars) {
        if (!here() || !localHead(c)) return;
        if (!group?.members?.includes(avatar)) continue;
        const mute = !!c.chatMetadata.rpeManualMuted?.[avatar] || knownAwayAt(c, avatar) || (typeof stepOutMembers === 'function' ? stepOutMembers(c) : []).includes(avatar);
        if (!!group.disabled_members?.includes(avatar) !== mute) await setMemberMuted(avatar, mute);
        if (!!group.disabled_members?.includes(avatar) !== mute) throw Error('截断后的静音核实失败');
    }
}

async function reconcileBoardState() {
    const c=ctx(),chatKey=state.chatKey,epoch=state.epoch,group=currentGroup(c);
    if(!group||!chatKey)return;
    if(typeof unclaimedBranch==='function'&&unclaimedBranch(c))return;   // T158：分支窗还没认领，先不写区间（认领后下一轮同步再对账）
    if (!localTarget(c)) return;
    const metadata = c.chatMetadata;
    const guard=()=>{if(state.chatKey!==chatKey||state.epoch!==epoch)throw Error('聊天已切换');
        if(!localTarget(c)||ctx().chatMetadata!==metadata)throw windowRejected('聊天头已改变');};
    const save=async()=>{guard();await c.saveMetadata();guard();};
    // T169 ③：自动准备挂在消息上（segment-open，opKey＝「prep:执行编号|起点差」，挂在触发楼）。这里只问后台它还算不算、不算的话从哪一楼起（他后来自己开口、后来的进场），
    // 答案放进内存（state.prepAnswers），窗口读口经 registerPreparationOverlay 读；不改区间、不记段指纹。触发楼删了，记录跟着没了，不用撤。
    // 旧记录（preparation.owner／segments，遗留只读）不再对账：它们开的段留在存下来的区间里，原样照读。
    const automatic=[],answers=new Map();
    const sequence=c.chat.map((m,pos)=>({pos,fp:fingerprintMessage(m,speakerOf(m,fallbackAvatar(c))),hidden:!!m.is_system,boardMark:m.extra?.rp_board??null}));
    for(const [id,e] of Object.entries(c.chatMetadata.rpeExecution??{})){
        const r=e.preparation;if(!r?.open)continue;   // 旧格式（owner／segments）遗留只读，不再对账（D-418 旧数据不迁移）
        let opKey,carrierAt=-1;const keys=[];
        c.chat.forEach((m,pos)=>{for(const ev of m?.extra?.rpePresenceOpen??[])if(ev?.opKey?.startsWith(`prep:${id}|`)&&ev.avatar===e.avatar){keys.push(ev.opKey);if(carrierAt<0){carrierAt=pos;opKey=ev.opKey;}}});
        if(carrierAt<0){
            // 触发楼删了：记录跟着没了，不用问后台；它解过的系统静音照旧要结算（同原来来源失效撤段后还原静音）
            if(r.muteOwned&&!r.muteRelinquished)automatic.push({e,r,id,at:null});
            continue;
        }
        const ownReplies=c.chat.flatMap((m,pos)=>!m.is_user&&!m.is_system&&String(m.mes??'').trim()
            &&speakerOf(m,fallbackAvatar(c))===e.avatar?[{pos,fp:sequence[pos].fp,text:m.mes,extra:{rp_vis:m.extra?.rp_vis}}]:[]);
        const check=await api('turn-result',{chatKey,id,result:'reconcile',previous:e.q.execution,sequence,ownReplies});guard();
        if(!check.ok)throw Error(check.why||'自动准备的来源尚未核实');
        const start=carrierAt+Number(opKey.slice(opKey.lastIndexOf('|')+1)),lo=start>carrierAt?start:start+1;   // 起点那一楼本身（接话进场的来源）不算「后来」
        const later=(list,pos)=>pos>=lo&&list.some(s=>s.pos===pos&&sameText(s.fp,sequence[pos].fp));
        const evidence=[c.chat.findIndex((m,pos)=>!m.is_user&&!m.is_system&&speakerOf(m,fallbackAvatar(c))===e.avatar&&later(check.ownReplies??[],pos)),
            c.chat.findIndex((m,pos)=>!m.is_system&&later(check.laterCame??[],pos))].filter(pos=>pos>=0);
        const at=check.preparationLive?start:evidence.length?Math.min(...evidence):null;
        // 同一次执行重试时挂过几条（起点不同）：来源失效就一起不算，还算的各按自己的起点读（挂版照核）
        for(const k of keys)answers.set(k,check.preparationLive?{at:carrierAt+Number(k.slice(k.lastIndexOf('|')+1)),pinned:true}:{at,pinned:false});automatic.push({e,r,id,at});
    }
    state.prepAnswers={chat:c.chat,length:c.chat.length,key:JSON.stringify(c.chat.map(m=>[m?.mes,m?.swipe_id,!!m?.is_system,m?.extra?.rpeSourceId])),map:answers,byId:new Map(automatic.map(x=>[x.id,x.at]))};
    // T169 ①：面板纠正不再投影到区间、不再记纠正账（rpeBoardApplied 遗留只读），读时由窗口读口 windowAnchors 叠。旧账里卡在「待核对」的人照旧不动。
    const journal=c.chatMetadata.rpeBoardApplied??{},blocked=frozenBoardAvatars(c.chatMetadata);
    // 有面板标记的人，静音由标记管（同原来「有纠正链时自动准备不动静音」）
    const marks=[...readBoardMarks(c,state,group,fallbackAvatar(c)).values()],marked=new Set(marks.map(m=>m.avatar));
    const covered=id=>Object.values(journal).some(r=>r.applied&&!r.undone&&r.takesOver?.includes(id));
    try{
        // 系统为自动准备解过的静音：叠好以后此刻不在、这次准备也不算了（没别的准备还撑着）就还原；此刻在场就解除。她手动静音的、旧账冻住的不碰
        const anchorsNow=windowAnchors(c),optsNow=presenceOptions(c)??{},outside=typeof stepOutMembers === 'function' ? stepOutMembers(c) : [];
        for(const {e,r,at} of automatic){
            if(outside.includes(e.avatar)||blocked.has(e.avatar)||!r.muteOwned||r.muteRelinquished||c.chatMetadata.rpeManualMuted?.[e.avatar]||group.members.indexOf(e.avatar)<0)continue;
            const present=presentAt(anchorsNow,e.avatar,c.chat.length,optsNow),disabled=!!group.disabled_members?.includes(e.avatar);
            if(!present&&at==null&&!disabled&&!automatic.some(x=>x.e.avatar===e.avatar&&x.at!=null&&x.r.muteOwned&&!x.r.muteRelinquished)){
                await setMemberMuted(e.avatar,true);
                guard();if(!group.disabled_members?.includes(e.avatar))throw Error('自动准备的静音撤回核实失败');
                if(r.openingMuted){const own=(c.chatMetadata.rp_emergence??={}).openingMuted??=[];if(!own.includes(e.avatar))own.push(e.avatar);}
                await save();
            }else if(present&&disabled){
                await setMemberMuted(e.avatar,false);
                guard();if(group.disabled_members?.includes(e.avatar))throw Error('自动准备的静音推导核实失败');
                if(r.openingMuted)c.chatMetadata.rp_emergence.openingMuted=(c.chatMetadata.rp_emergence.openingMuted??[]).filter(a=>a!==e.avatar);
                await save();
            }
        }
        // 静音跟着叠好的在场走：有标记的人按窗口读口此刻在不在推静音（标记是她亲手的，在场就解除）；标记撤掉以后，系统静音过（sys_muted）的人此刻在场才解除。
        // 她手动静音的、正在进场的不碰；标记撤掉以后还在管着他的自动准备照旧管。
        const seen=state.boardMarked?.chatKey===chatKey?state.boardMarked.avatars:new Set();
        state.boardMarked={chatKey,avatars:marked};
        const touched=[...new Set([...marked,...seen])].filter(a=>group.members.includes(a)&&!c.chatMetadata.rpeManualMuted?.[a]&&!state.entering?.has(a)
            &&!outside.includes(a)&&!blocked.has(a)&&(marked.has(a)||!automatic.some(x=>x.e.avatar===a&&x.at!=null)));
        if(touched.length){
            let sysMuted=[];
            if(state.sysMuteTrack&&group.id!=null)try{const l=await api('sys-muted',{groupId:String(group.id)});if(Array.isArray(l?.avatars))sysMuted=l.avatars;}catch{}
            guard();
            const anchors=typeof windowAnchors==='function'?windowAnchors(c):c.chatMetadata.contextIsolation?.anchors,opts=(typeof presenceOptions==='function'?presenceOptions(c):null)??{};
            for(const avatar of touched){
                const mute=!presentAt(anchors,avatar,c.chat.length,opts),now=!!group.disabled_members?.includes(avatar),last=marks.findLast(m=>m.avatar===avatar);
                // 同原来「后面还有边界就不动静音」：这条标记管到此刻（叠出来的段从它开着，或它之后再没有边界）才推
                const later=last&&(anchors?.[avatar]?.segments??[]).some(s=>!(s.from===last.pos&&s.to==null)&&(s.from>last.pos||s.to!=null&&s.to>last.pos));
                if(mute===now||later||!mute&&!marked.has(avatar)&&!sysMuted.includes(avatar))continue;
                await setMemberMuted(avatar,mute);
                guard();if(!!group.disabled_members?.includes(avatar)!==mute)throw Error('纠正静音状态核实失败');
            }
        }
        // T150d：确认楼之后她在面板里手动纠正的，再记一条新记录
        // 只给这个人最后一条标记记，且新读法里这条标记之后他还没有任何变化（记过一次以后变化落在最后一楼，下一轮就不再记；拿不准不记）
        const confirmed=typeof confirmedView==='function'&&typeof recordManual==='function'?confirmedView(c):null;
        if(Number.isInteger(confirmed?.floor))for(const w of marks){
            const wantState=({'在场':'present','远程':'remote','不在':'absent','外头':'absent'})[w.status];
            // 这条标记以后已经记过一条（不管眼下有效没有，改稿会让它暂时失效）就不再记，同原来「纠正账里有这条就不重记」
            // T272：远程标记以后他已经离场（挂断）也不再补记——电话改消息不写新记录，不拦的话挂断以后又被记回远程
            if(!wantState||w.pos<confirmed.floor||marks.some(m=>m.avatar===w.avatar&&m.pos>w.pos)
                ||wantState==='remote'&&confirmed.view?.byAvatar?.[w.avatar]?.changes.some(x=>x.at>w.pos&&x.state==='absent')
                ||c.chat.slice(w.pos).some(m=>(m?.extra?.rpePresence??[]).some?.(e=>e?.source==='manual'&&e.avatar===w.avatar)))continue;
            await recordManual({avatar:w.avatar,name:w.name},wantState);
        }
        const pending=Object.entries(journal).find(([id,r])=>r.review&&!covered(id))?.[1].review;
        state.boardReconcile=pending?`场面纠正待落实：${pending.reason}`:null;followBase();
    }catch(error){guard();state.boardReconcile=`场面纠正待落实：${error.message}`;throw error;}
}
// T169 ①：窗口读口的面板纠正钩子（presence.mjs registerBoardOverlay）。认人、佐证在这里，叠在 windowAnchors 里统一做。
// 只答当前载入的这个窗（认人用的是这一窗的名册、群名单）；别的聊天对象（读盘副本等）不叠，照存下来的读。
// 佐证（importCurrentPresence）很重：按楼的稿位、隐藏、篇幅和消息上的在场事件记一个版本，没变就复用。
function boardOverlayHook(c) {
    const now = ctx();
    if (!c || c.chat !== now.chat || c.chatMetadata !== now.chatMetadata) return null;
    const group = currentGroup(c);
    const imported = () => {
        const key = JSON.stringify(c.chat.map(m => [m?.swipe_id, !!m?.is_system, !!m?.hidden, m?.mes, m?.send_date, m?.extra?.rpePresence, m?.extra?.rpePresenceOpen]));
        const memo = state.boardEvidence;
        if (memo?.chat === c.chat && memo.key === key) return memo.value;
        const value = importCurrentPresence();
        state.boardEvidence = { chat: c.chat, key, value };
        return value;
    };
    return boardOverlayInput(c, state, group, fallbackAvatar(c), { firstSnapshot: state.firstMemberSnapshot, imported });
}
if (typeof registerBoardOverlay === 'function') registerBoardOverlay(boardOverlayHook);
// T169 ③：自动准备记录的答案（对账时后台回的，只在内存）。只答当前载入的窗，而且楼没变过（删楼、改稿以后等下一轮对账；没答＝按挂版核对）
function preparationOverlayHook(c) {
    const memo = state.prepAnswers;
    // 答案只对那一轮对账时的楼有效：前面的楼没变（只在后面加了楼）照用；删楼、改稿以后等下一轮对账，没答＝按挂版核对
    if (!memo || !c || c.chat !== memo.chat || JSON.stringify(c.chat.slice(0, memo.length).map(m => [m?.mes, m?.swipe_id, !!m?.is_system, m?.extra?.rpeSourceId])) !== memo.key) return null;
    return memo.map;
}
if (typeof registerPreparationOverlay === 'function') registerPreparationOverlay(preparationOverlayHook);
async function recoverOpeningMuted(valid = () => true) {
    const c=ctx(),group=currentGroup(c),chatKey=state.chatKey,epoch=state.epoch;
    const owned=c.chatMetadata.rp_emergence?.openingMuted??[];
    if(!group||!owned.length)return;
    const board=await api('board',{chatKey});
    if(!valid()||state.chatKey!==chatKey||state.epoch!==epoch||ctx().chat!==c.chat)return;
    const recovered=c.chatMetadata.rpeMuteRecovery??={};
    const frozen=frozenBoardAvatars(c.chatMetadata);
    for(const avatar of [...owned]){
        if(frozen.has(avatar)||(typeof stepOutMembers === 'function' ? stepOutMembers(c) : []).includes(avatar))continue;
        const p=board.people?.find(p=>p.avatar===avatar);
        if(!p||!['present','remote'].includes(p.status)||c.chatMetadata.rpeManualMuted?.[avatar])continue;
        const at=group.members.indexOf(avatar);if(at<0)continue;
        try{
            if(group.disabled_members?.includes(avatar))await setMemberMuted(avatar,false);
            if(!valid())return;
            if(group.disabled_members?.includes(avatar))throw Error(`${p.name}的系统静音恢复核实失败`);
            recovered[avatar]={sourceVersion:board.sourceVersion,disabled:false,at:Date.now()};
            c.chatMetadata.rp_emergence.openingMuted=owned.filter(a=>!recovered[a]);await c.saveMetadata();
            if(!valid())return;
            auto.blocked=null;globalThis.toastr?.info(`${p.name}已恢复发言，已核实群里解除静音；原因为系统开局静音与当前在场证据冲突。`);
        } catch (error) { if (!valid()) return;
            state.boardReconcile = `系统静音待恢复：${error.message}`;
            render();
            throw error;
        } finally { if (state.epoch === epoch && ctx().chat === c.chat) followBase(); }
    }
}
document.addEventListener('click', event => {
    const el = event.target?.closest?.('.rpe_boardlabel');
    const id = Number(el?.closest('.mes')?.getAttribute('mesid'));
    if (!el || !Number.isInteger(id)) return;
    event.stopPropagation();
    pickBoard(id).catch(error=>{state.note=`场面纠正待落实：${error.message}`;render();globalThis.toastr?.warning(state.note);});
}, true);
const DAY_PARTS = ['早上', '上午', '中午', '下午', '傍晚', '晚上', '深夜', '凌晨'];
// 改这一条的剧情日期（10/3 用户：每条都显示、能手动改、改了同步到后台）：天（从这条起算新的一天／这里没有跨天／这条是第几天）和时段分开选，
// 存在这条消息的 extra.rp_day 里（"天@时段"，比如 "d:5@下午"、"@晚上"），跟着聊天文件走，同步时交给后台，盖过系统自己认的。
// 手标成功必须有 ST 文件和后台的同源回读；保存 Promise 返回本身不作证。
async function saveDayMark({ c, m, id, mark, picked, chatKey, epoch, fingerprint }) {
    const ids = chatIds(c), oldMark = m.extra?.rp_day;
    let stage = '消息来源', persisted = false, applied = false;
    const guard = () => {
        const now = ctx();
        if (state.chatKey !== chatKey || state.epoch !== epoch || now.chat !== c.chat || now.chat?.[id] !== m
            || !localTarget(c) || JSON.stringify(chatIds(now)) !== JSON.stringify(ids)
            || fingerprintMessage(m, speakerOf(m, fallbackAvatar(c))) !== fingerprint
            || (applied && String(m.extra?.rp_day ?? '') !== mark)) throw Error('聊天、楼号或正文已变化');
    };
    try {
        guard();
        stage = 'ST 保存';
        m.extra = { ...(m.extra ?? {}) };
        if (mark) m.extra.rp_day = mark; else delete m.extra.rp_day;
        applied = true;
        await c.saveChat(); guard();
        stage = 'ST 持久化回读';
        const group = currentGroup(c), avatar = fallbackAvatar(c);
        const rows = group ? await stJson('/api/chats/group/get', { id: group.chat_id })
            : await stJson('/api/chats/get', { avatar_url: avatar, file_name: ids.stChatId });
        guard();
        if (!Array.isArray(rows)) throw Error('聊天读取格式不正确');
        const messages = rows[0] && !Object.hasOwn(rows[0], 'mes') ? rows.slice(1) : rows;
        const disk = messages[id];
        if (!disk || fingerprintMessage(disk, speakerOf(disk, avatar)) !== fingerprint || String(disk.extra?.rp_day ?? '') !== mark) throw Error('文件中未核到这条标记');
        persisted = true;
        stage = '后台同步';
        if (await syncNow() !== true) throw Error('同步未明确成功');
        guard();
        stage = '后台同源回读';
        const read = await api('timeline', { chatKey }); guard();
        const row = read.rows?.find(r => r.pos === id && sameText(r.fp, fingerprint));
        if (read.chatKey !== chatKey || !row || String(row.mark ?? '') !== mark) throw Error('后台未核到同一楼的精确标记');
        stage = '结构化时间核验';
        if (!Number.isInteger(row.day) || row.ordinal !== row.day + read.baseDay) throw Error('后台日值无效');
        if (picked.day === 'd' && row.ordinal !== picked.n) throw Error('第几天与输入不一致');
        if (picked.day === 'day' && row.day !== row.previousDay + 1) throw Error('新一天尚未生效');
        if (picked.day === 'same' && row.day !== row.previousDay) throw Error('不跨天尚未生效');
        if (picked.part && row.part !== picked.part) throw Error('时段与输入不一致');
        stage = '标签刷新';
        if (await refreshDays() !== true) throw Error('时间标签刷新未完成');
        guard();
        globalThis.toastr?.success(mark ? '改好了，从这条往后照它算。' : '这条跟着系统认的了。', 'RP：幕后');
        return { ok: true };
    } catch (error) {
        if (!persisted && state.epoch === epoch && state.chatKey === chatKey && ctx().chat?.[id] === m && fingerprintMessage(m, speakerOf(m, fallbackAvatar(c))) === fingerprint && String(m.extra?.rp_day ?? '') === mark) {
            if (oldMark == null) delete m.extra.rp_day; else m.extra.rp_day = oldMark;
        }
        globalThis.toastr?.error(`${stage}：${error.message}`, 'RP：幕后');
        return { ok: false, stage };
    }
}
async function pickDay(id) {
    const c = ctx();
    const m = c.chat?.[id];
    if (!m) return;
    if (!state.chatKey || !settings().enabled) { globalThis.toastr?.warning('这个窗口还没接入 RP：幕后。'); return; }
    const chatKey = state.chatKey, epoch = state.epoch;
    const fingerprint = fingerprintMessage(m, speakerOf(m, fallbackAvatar(c)));
    const l = dayLabels.find(x => x.pos === id);
    const [myDay = '', myPart = ''] = String(m.extra?.rp_day ?? '').split('@');
    const seen = l ? `系统现在认的：${escapeHtml(l.full ?? l.label)}${l.unsure ? `<br><small>拿不准：${escapeHtml(l.unsure)}</small>` : ''}${l.statusHint ? `<br><small>${escapeHtml(l.statusHint)}</small>` : ''}` : '这条还没同步到后台。';
    const dayNo = /^d:(\d+)$/.exec(myDay)?.[1] ?? '';
    // 按年、按月走的局：说"新的一年"、时段是开局单写的那几段（章程 G2）
    const byDay = !dayScale || dayScale.unit === '天';
    const w = byDay ? '天' : dayScale.word, ord = byDay ? '天' : dayScale.ord;
    const parts = dayScale?.parts ?? DAY_PARTS;
    const radio = (v, text) => `<label style="display:block;margin:.2em 0"><input type="radio" name="rpe-day" value="${v}"${(v === 'd' ? /^d:/.test(myDay) : myDay === v) ? ' checked' : ''}> ${text}</label>`;
    const html = `<h3>剧情日期</h3><p>${seen}</p>
        <div style="text-align:left;display:inline-block">
          <b>这一${w}</b>
          ${radio('', '跟着系统认的')}${radio('day', `从这条起算新的一${w}`)}${radio('same', byDay ? '这里没有跨天' : `这里没有跨到下一${w}`)}
          <label style="display:block;margin:.2em 0"><input type="radio" name="rpe-day" value="d"${/^d:/.test(myDay) ? ' checked' : ''}> 这条是${escapeHtml(daySince)}第 <input type="number" min="1" max="9999" data-role="rpe-dayno" class="text_pole" style="width:5em;display:inline-block" value="${dayNo}"> ${ord}</label>
          <small>跟着系统不指定天数；输入第几天会选中并采用这个数字。</small><br>
          <b>时段</b>
          <select data-role="rpe-part" class="text_pole" style="width:auto;display:inline-block;margin-left:.5em"><option value="">跟着系统认的</option>${parts.map(p => `<option${p === myPart ? ' selected' : ''}>${escapeHtml(p)}</option>`).join('')}</select>
        </div>
        <p><small>你定的算数，盖过系统自己认的，从这条往后都照它接着走；存在这条消息里，跟着聊天文件走，也同步给后台。</small></p>`;
    let picked = null;
    const ok = await c.callGenericPopup(html, c.POPUP_TYPE.CONFIRM, '', {
        okButton: '保存', cancelButton: '关闭',
        onOpen: popup => { popup.dlg.querySelector('[data-role="rpe-dayno"]')?.addEventListener('input', () => { const radio = popup.dlg.querySelector('input[name="rpe-day"][value="d"]'); if (radio) radio.checked = true; }); },
        onClosing: popup => {
            const dlg = popup.dlg;
            const day = dlg.querySelector('input[name="rpe-day"]:checked')?.value ?? '';
            const n = Number(dlg.querySelector('[data-role="rpe-dayno"]')?.value ?? '');
            picked = { day, n, part: dlg.querySelector('[data-role="rpe-part"]')?.value ?? '' };
            return true;
        },
    });
    if (!ok || !picked) return;
    if (picked.day === 'd' && !(Number.isInteger(picked.n) && picked.n >= 1 && picked.n <= 9999)) { globalThis.toastr?.error(`消息来源：填这条是第几${dayScale && dayScale.unit !== '天' ? dayScale.ord : '天'}。`); return; }
    const day = picked.day === 'd' ? `d:${picked.n}` : picked.day;
    const mark = `${day}${picked.part ? `@${picked.part}` : ''}`;
    await saveDayMark({ c, m, id, mark, picked, chatKey, epoch, fingerprint });
}
document.addEventListener('click', event => {
    const el = event.target?.closest?.('.rpe_day, .rpe_daylabel');
    const id = Number(el?.closest('.mes')?.getAttribute('mesid'));
    if (!el || !Number.isInteger(id)) return;
    event.stopPropagation();
    pickDay(id).catch(() => {});
}, true);

// ---------- 斜杠命令：不发给前台模型、不进聊天记录（白皮书 §3.4） ----------
function registerCommands() {
    const c = ctx();
    trackIsolateLeave();
    if (typeof c.registerSlashCommand !== 'function') return;
    const need = () => { if (!state.chatKey) { globalThis.toastr?.warning('这个窗口还没接入 RP：幕后。'); return false; } return true; };
    c.registerSlashCommand('账', async (_named, text) => {
        if (!need()) return '';
        const r = await api('ask', { chatKey: state.chatKey, q: String(text ?? '') });
        await ctx().callGenericPopup(`<h3>账</h3><pre style="white-space:pre-wrap">${escapeHtml(r.lines.join('\n'))}</pre>`, ctx().POPUP_TYPE.TEXT, '', { wide: true, allowVerticalScrolling: true });
        return '';
    }, ['rp-ask'], '查后台记下的事和账（剧情现状；程序查，不进聊天记录）。例：/账 那笔欠款后来怎样了；只写 /账 看总览');
    const note = (kind, done) => async (_named, text, options) => {
        const t = String(text ?? '').trim();
        if (!t || ((!options?.origin || sameEdit(options.origin)) && !need())) return '';
        const clear = t === '清';
        await api('note', { chatKey: state.chatKey, kind, ...(clear ? { clear: true } : { text: t }) }, undefined, options);
        globalThis.toastr?.info(clear ? `已收回 /${kind}` : `${done}：${t}`, 'RP：幕后');
        refreshPlanStatus();
        return '';
    };
    c.registerSlashCommand('写', note('写', '这阵子按这个写（场面换了就退场）'), ['rp-write'], '这阵子想要的写法，原话转给角色，换个场面自动退场。例：/写 多写动作和受击反应；/写 清');
    c.registerSlashCommand('玩', note('玩', '这阵子这么玩（也会告诉规划者）'), ['rp-play'], '这阵子想怎么玩，原话转给角色和规划者。例：/玩 日常打屁；/玩 清');
    c.registerSlashCommand('停', async () => {
        if (!need()) return '';
        await api('intimate-stop', { chatKey: state.chatKey, present: presentNames(ctx()) });
        state.status = await api('status', { chatKey: state.chatKey });
        render();
        globalThis.toastr?.info('亲密线停着（换场景后恢复）', 'RP：幕后');
        return '';
    }, ['rp-stop'], '停下这一场的亲密线，收回还没用的亲密口袋；换地方或时段后恢复，其他口袋照常。');
    // /旁白（N-276）：现在就让旁白写一段（有人在场时也行）
    c.registerSlashCommand('旁白', async () => {
        if (!need()) return '';
        if (!currentGroup(ctx()) || !cameraOf(ctx()) || !currentGroup(ctx()).members.includes(cameraOf(ctx()).avatar)) { await setUpCamera(); return ''; }
        await cameraTurn('normal', { force: true });
        return '';
    }, ['rp-narrate'], '让旁白写一段：周围的动静、这地方的样子、没有卡的人（路人、来搭话的生人）。有卡的角色由各自的卡说话，要角色来用 /进场 名字。这个群里还没有旁白时先帮你建。');
    // /聊：打开"跟后台说话"、把这句发过去（后台复述它的理解，你点"记"才算）；后台旧了、连不上就照老样子直接留给规划
    // /进场 名字：下一段旁白写他出现，写完问你让不让他进场；群里没有旁白就直接进场（N-292）
    c.registerSlashCommand('进场', async (_named, text) => {
        if (!need()) return '';
        const who = String(text ?? '').trim();
        if (!who) { globalThis.toastr?.warning('用法：/进场 名字', 'RP：幕后'); return ''; }
        const now = ctx(), cam = cameraOf(now), group = currentGroup(now), ch = cardNamed(now, who);
        if (!ch) { globalThis.toastr?.warning(`找不到「${who}」的卡。`, 'RP：幕后'); return ''; }
        if (cam && group?.members.includes(cam.avatar)) {
            await api('arrival-request', { chatKey: state.chatKey, who: ch.name, avatar: ch.avatar }).catch(() => {});
            await cameraTurn('normal', { force: true });
        } else await enterChar(ch.name, ch.avatar);
        return '';
    }, ['rp-enter'], '让一个有卡的角色进场：旁白写到指定名字的角色出现（门被推开、终端响了），写完问你；进场后由该角色先开口，知道怎么来的、看见了什么。');
    // /离场 名字：从这条起他不在场（之后的事他不知道），并静音
    c.registerSlashCommand('离场', async (_named, text) => {
        if (!need()) return '';
        const who = String(text ?? '').trim();
        if (!who) { globalThis.toastr?.warning('用法：/离场 名字', 'RP：幕后'); return ''; }
        await leaveChar(who, true);
        return '';
    }, ['rp-leave'], '让指定名字的角色离场：从这条起不在场、听不见之后的事，并静音；要回来用 /进场 名字。');
    const oneWay = note('聊', '记下了，下次规划会带上');
    c.registerSlashCommand('聊', async (named, text) => {
        if (!need()) return '';
        const origin = editOrigin(), original = String(text ?? '');
        try { if (await openTalk(original) === false) await oneWay(named, text, { origin, keep: original }); }
        catch (error) { if (error.code !== 'window-mismatch') throw error; if (!original) globalThis.toastr?.warning(error.message); }
        return '';
    }, ['rp-talk'], '任意调整：问记下的事、指出记错的、商量方向（不给角色看）。例：/聊 这几天想轻松点，别总围着伤病转');
}

function refreshPlanStatus() {
    if (!state.chatKey) return;
    const chatKey = state.chatKey, epoch = state.epoch;
    clearTimeout(state.planningTimer);
    refreshContent().catch(() => {});
    Promise.all([api('plan', { chatKey, reveal: true, pulse: true }), api('status', { chatKey })]).then(([p, st]) => {
        if (state.chatKey !== chatKey || state.epoch !== epoch) return;
        const { supply, goal, node, menu, pulse, ...summary } = p;
        state.planSupply = { chatKey, epoch, rows: supply };
        state.pulse = { chatKey, epoch, cards: pulse };
        state.planStatus = summary; state.status = st;
        noticeStory(chatKey, st.notice); noticeStory(chatKey, st.secretNotice, 'secret'); render();
        if (p.awaitingPersona) void askPlanPersona(p.awaitingPersona);
        // 长规划在后台完成，玩家不发消息也要能看到失败和生效；只在有待完成规划时读状态。
        if (p.last?.status === 'requested' || st.planning?.running) state.planningTimer = setTimeout(refreshPlanStatus, 5000);
    }).catch(() => {
        if (state.chatKey === chatKey && state.epoch === epoch) state.planningTimer = setTimeout(refreshPlanStatus, 10000);
    });
}

for (const event of panelMessageEvents) {
    if (!eventTypes[event]) continue;
    (eventSource.makeLast ?? eventSource.on).call(eventSource, eventTypes[event], () => {
        state.panelMessageChangeEnd = (state.panelMessageChangeEnd ?? 0) + 1;
    });
}
// 选择只认这一趟宿主发送。普通点击、快捷键和后续输入使尚未捕获的操作失效。
document.addEventListener('click', event => {
    const choice = requestChoice.busy, target = event.target;
    if (target?.closest?.('#send_but, #option_regenerate, #option_continue, #mes_continue, #mes_impersonate')) {
        if (!choice?.buttonClick) {
            stopRequestChoiceSend(choice);
            invalidateRequestOffers();
            renderRequestChoice();
        }
        return;
    }
    requestChoicePanel.click(target);
}, true);

on('ONLINE_STATUS_CHANGED', status => { if (status === 'no_connection') stopRequestChoiceSend(requestChoice.busy); });
const requestChoiceFirst = (name, fn) => {
    if (typeof eventSource !== 'undefined' && eventSource.makeFirst && eventTypes[name]) eventSource.makeFirst(eventTypes[name], fn);
    else on(name, fn);
};
on('GENERATION_AFTER_COMMANDS', (type, options, dryRun) => {
    const task = requestChoice.busy;
    if (!dryRun && task?.started && !task.reply && type === 'normal' && !options?.automatic_trigger && task.origin.current())
        task.commandsDone = task.input === requestTextbox() && task.input.value === task.body;
});
on('GROUP_MEMBER_DRAFTED', () => {
    const task = requestChoice.busy;
    if (task?.groupId != null && task.groupWrapped && !task.reply) task.memberDrafted = true;
});
on('GROUP_WRAPPER_STARTED', ({ selected_group, type } = {}) => {
    const task = requestChoice.busy;
    if (task?.groupId == null || task.groupId !== String(selected_group) || type !== 'normal') return;
    const batch = requestChoiceGroupBatch(task);
    if (batch == null) return;
    task.groupWrapped = true;
    // 群里无人接话时，宿主在同一群批次抵达这个节点前已经等过玩家楼的保存。
    if (task.reply && task.groupBatch === batch && !task.cleared) void settleRequestChoice(task);
});
requestChoiceFirst('MESSAGE_SENT', requestChoiceSent);
on('USER_MESSAGE_RENDERED', id => {
    const task = requestChoice.busy;
    if (task?.reply && id === task.reply.pos && task.origin.current() && requestChoiceRowMatches(ctx().chat, task.reply))
        task.rendered = true;
});
for (const eventName of ['GENERATION_ENDED', 'GENERATION_STOPPED', 'GROUP_WRAPPER_FINISHED']) on(eventName, () => {
    const task = requestChoice.busy;
    if (task?.reply) void settleRequestChoice(task);
    else stopRequestChoiceSend(task);
});
on('CHARACTER_MESSAGE_RENDERED', (id, type) => {
    const c = ctx(), row = c.chat?.[id];
    if (row && row === c.chat.at(-1) && !row.is_user && !row.is_system && !['first_message', 'impersonate', 'quiet', 'swipe'].includes(type)) {
        const origin = requestChoiceOrigin(c), pos = Number(id);
        requestChoice.renderedRole = { origin, pos, current: () => origin.current() && origin.chat[pos] === row
            && requestChoice.choices.some(item => requestChoiceRowMatches(origin.chat, item)) };
        invalidateRequestOffers();
        renderRequestChoice();
        refreshRequestChoices(row);
    }
});
for (const eventName of ['MESSAGE_DELETED', 'MESSAGE_EDITED', 'MESSAGE_SWIPED']) on(eventName, () => {
    stopRequestChoiceSend(requestChoice.busy);
    invalidateRequestOffers();
    requestChoice.choices = [];
    requestChoice.renderedRole = null;
    requestChoice.afterExtract = null;
    renderRequestChoice();
    refreshRequestChoices();
});
on('MORE_MESSAGES_LOADED', renderRequestChoice);
mountPanel();
void backendConnection.check();
loadExtensionRelease();
addDayButtons();
addWand();
registerCommands();
watchDraft();
changeChat();
