import { signalEvaluation } from './planner.mjs';
import { secretCandidates } from './held.mjs';
// 本机后台的 HTTP 接口。只听 127.0.0.1；浏览器不直接连它，经 ST 里的转发插件过来（plugin/）。
import http from 'node:http';
import { createHash } from 'node:crypto';
import { requestTrace, withTrace, traceView, measure } from './request-timing.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { playModeOf, playStop, planPersonaOf, awaitingPlanPersona, confirmPlanPersona, buildSlot, prefetchDraft, composeSlot, closenessTable, allRecords, storyContext, planBrief, requestPlanNow, relationsNow, noteAbsence, firstToSpeak, absenceModeOf, timelineFor, timeStateFor, menuDays, scaleFor, renderEntry, clockFor, cameraCardPrompt, uptoAnchor, advance, intimatePlanOptions, stopIntimate, intimateStopped } from './slot.mjs';
import { labelsOf, sinceWord, dateIn, dayNumber, timelineLabel } from './timeline.mjs';
import { validMark, validSwipeEvidence, planFailure } from './store.mjs';
import { visibilityTag, activeRoster, inUse } from '../extension/sync.mjs';
import { contactTroubleOf } from './contact-verdict.mjs';
import { digests } from './digest.mjs';
import { parsePlan, nearPlace, verifiedPlanSourceIds } from './planner.mjs';
import { guideFor, markShown, recordPick } from './guide.mjs';
import { snapshot, applyPreset } from './presets.mjs';
import { readOpeningPack, installPack, backupStFiles, findOpeningPacks, openingSources, httpsPackUrl, findMaterialPacks, materialPackSource, checkPack } from './pack-import.mjs';   // 一键导入开局包（_dev/开局包格式-20261017.md）
import { profileHash } from './profile.mjs';
import { toText, fromText, advisorContext, parseSetup, SETUP_SYSTEM, setupPrompt, KEYS_SYSTEM, keysPrompt, parseBackstoryKeys, withKeys, formMerge, formMissing, receiptLines, formRows, formUnshown, splitSource, mustCastOf, checkIntimate, intimateRows } from './setup.mjs';
import { ensureOpening } from './opening.mjs';
import { cancelArrival, bindArrivalReceipts } from './landing.mjs';
import { findChatBackup } from './st-backup.mjs';
import { snapshot as snapshotRewind, checkRewind } from './rewind.mjs';
import { isTransient, renderPrompt } from './handoff.mjs';
import { storyYear } from './world.mjs';
import { planYearFlags, yearFlagText } from './years.mjs';
import { rankByOverlap } from './recall.mjs';
import { moneyLines, balances, balanceText, namedParties } from './money.mjs';
import { talksMoney } from './pricing.mjs';
import { buildLedger } from './money.mjs';
import { autoRoster, mentionedIn, ROLES, addFaces, promotionCandidates, cardMeta } from './cast.mjs';
import { sameName } from './setup.mjs';
import { CAST_PROMOTION_DEFAULTS, MODEL_GROUPS, VOICE_GUIDANCE } from './config.mjs';
import { voiceLibrary, voiceName } from './fresh.mjs';
import { planRoster, normalizeRelations, toText as relationsText, fromText as relationsFromText, currentLines, personOf } from './relations.mjs';
import { boardFor } from './board.mjs';
import { executionResult } from './auto.mjs';
import { pendingFor, playerView } from './pending.mjs';
import { doorFor, capFresh, receiveDoorHandoff, narratorHandoff, syncDoorHandoffs } from './door.mjs';
import { occasionOf, WHY as OCCASION_WHY } from './occasion.mjs';
import { cameraShouldSpeak } from './camera-turn.mjs';
import { promptOptionsFor, promptEnvironmentFor, allowedTiers, slotTable, setGlobalPromptPack, DEFAULT_PACK } from './prompt-slots.mjs';
import { planSystem, withIntimate, intimatePair } from './planner.mjs';
import { withTaste, tasteFor } from './taste.mjs';
import { intimateSetup, paceFor, withdrawIntimateForTier, intimateProgressFor, supplyAtNow, pulsePanel } from './slot.mjs';
import { paceCap } from './tempo.mjs';
import { readRequestEvidence } from './request-evidence.mjs';
import { recordRequestChoice, requestChoicesFor, requestChoiceSourcesBeforeSync, retireMissingRequestChoices } from './request-choice.mjs';
import { numberedRequestSourcesBeforeSync, trackRequestSources } from './request-source.mjs';
import { renderPronouns, playerContext } from './pronoun.mjs';
import { setupKeyFor, setupKeyOfChat, metaSetupKey, progressKeyOfChat } from './setup-key.mjs';
import { recordMissedCalls } from './offstage.mjs';

export const VERSION = '0.3.0';
const BODY_LIMIT = 16 * 1024 * 1024;

class BadRequest extends Error { constructor(message) { super(message); this.status = 400; } }
const bad = message => { throw new BadRequest(message); };
const str = (v, name, { optional = false, max = 4096 } = {}) => {
    if (v === undefined || v === null) { if (optional) return null; bad(`${name} required`); }
    if (typeof v !== 'string' || v.length > max) bad(`${name} invalid`);
    return v;
};
const isFp = v => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);
const strings = (v, maxItems, maxLength) => Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, maxItems).map(x => x.slice(-maxLength)) : [];
// 那一格跟着 ST 的上下文走（N-288）：扩展传来这一次能发多长、上一次实际发了多长；只收正数
const roomOf = v => { if (!v || typeof v !== 'object') return null; const n = x => (Number.isFinite(Number(x)) && Number(x) > 0 ? Math.min(Number(x), 5e6) : null); const r = { tokens: n(v.tokens), lastChars: n(v.lastChars), lastTokens: n(v.lastTokens), lastOurs: n(v.lastOurs) }; return r.tokens ? r : null; };

function readSeq(seq) {
    if (!Array.isArray(seq)) bad('seq invalid');
    const v1 = seq[0]?.visVersion === 1;
    return seq.map(x => {
        if (!x || !isFp(x.f) || !validSwipeEvidence(x)) bad('seq entry invalid');
        // k：用户在这条上点的剧情日期（day｜same｜d:N，N-265）
        return {
            f: x.f, h: !!x.h, d: typeof x.d === 'string' ? x.d.slice(0, 64) : null,
            ...(Number.isInteger(x.w) && x.w >= 0 && x.w < 10000 ? { w: x.w } : {}),
            ...(Object.hasOwn(x, 'swipes') ? { swipes: x.swipes } : {}), ...(validMark(x.k) ? { k: x.k } : {}),
            ...(typeof x.b === 'string' && x.b.length <= 4000 ? { b: x.b } : {}),
            ...(typeof x.status?.raw === 'string' && x.status.raw.length <= 220 ? { status: { raw: x.status.raw, fp: x.status.fp } } : {}),
            ...(v1 ? { v: Object.hasOwn(x, 'v') ? visibilityTag(x.v) : false } : {}),
            // i：这一楼的 rpeSourceId（T168，「来源有效」主件按它认楼；版号就是 w）
            ...(typeof x.i === 'string' && x.i.trim() && x.i.length <= 128 ? { i: x.i } : {}),
        };
    });
}

function readMessages(messages) {
    if (!Array.isArray(messages)) bad('messages invalid');
    return messages.map(m => {
        if (!m || !isFp(m.f) || typeof m.t !== 'string' || typeof m.s !== 'string') bad('message invalid');
        // l：生成这条时酒馆真触发的世界书条目（"书|uid"），记账时这几条给全文
        const l = Array.isArray(m.l) ? m.l.filter(k => typeof k === 'string' && k.length <= 300).slice(0, 60) : null;
        // v：谁看得见（extra.rp_vis，{ from, way, to? }；visibility.mjs）
        const v = visibilityTag(m.v);
        return { f: m.f, u: !!m.u, s: m.s, n: typeof m.n === 'string' ? m.n : null, t: m.t, ...(l?.length ? { l } : {}), ...(v !== null ? { v } : {}), ...(m.x ? { x: 1 } : {}) };
    });
}

// settings()＝每次现读的设置；packOf(chatKey)＝这一局的素材包（价表、时事、年表），没选包就是空的（D-104）。
// withPack：把这一局的价表和时事并进给那一格的设置。
export function createRoutes(store, { log = () => {}, worker = null, records = null, assembler = null, keyMaker = null, advisor = null, setupMaker = null, keysMaker = null, handoffs = null, settings = () => ({}) } = {}) {
    let sourceManager = null;
    const sources = () => {
        const backups = settings().backupsDir;
        if (!backups) bad('开局包数据目录未配置');
        const root = path.resolve(backups, '..', '开局包');
        if (!sourceManager || sourceManager.root !== root) sourceManager = openingSources(root);
        return sourceManager;
    };
    const sourceTimer = setInterval(() => { try { sourceManager?.cleanup(); } catch {} }, 60000); sourceTimer.unref();
    let materialManager = null;
    const materialSources = () => {
        const backups = settings().backupsDir;
        if (!backups) bad('素材包数据目录未配置');
        const root = path.resolve(backups, '..', '素材包来源');
        if (!materialManager || materialManager.root !== root) materialManager = openingSources(root);
        return materialManager;
    };
    const materialTimer = setInterval(() => { try { materialManager?.cleanup(); } catch {} }, 60000); materialTimer.unref();
    const contentView = chatKey => {
        const options = promptOptionsFor(store, chatKey), env = promptEnvironmentFor(store);
        const rows = intimateRows(options.setup, { names: setupNames(setupKeyFor(store, chatKey)) });
        const progress = intimateProgressFor(store, records, chatKey);
        return { playMode: playModeOf(store, chatKey, options.config), globalPlay: options.config.play?.mode ?? 'full', ownPlay: options.setup.玩法 ?? '', playReason: playStop(store, chatKey, options.config)?.reason ?? '', tier: options.tier, tiers: allowedTiers(options.config), ownTier: options.setup.档位 ?? '', pace: options.setup.节奏 ?? '中',
            selected: options.selected, pack: options.pack, globalPack: options.config.content?.pack ?? DEFAULT_PACK, warning: options.warning,
            ownPack: store.getMeta(`prompt_pack:${setupKeyFor(store, chatKey)}`) ?? '', packs: env?.packs?.list() ?? [], slots: slotTable(options),
            pureIntimateInactive: options.tier === '纯NSFW' && !rows.some(r => r.ok),
            // 纯NSFW 的口味文字在单独的口味包里（D-228）：这一局用的包没给这一段，就和剧情向一样
            pureNoPack: options.tier === '纯NSFW' && typeof options.paragraphs?.['plan.intimate'] !== 'string',
            intimate: rows.map((r, index) => {
                const current = progress.find(p => intimatePair(p.people) === intimatePair(r.谁));
                return { index, people: [...r.谁, ...r.可加入], adult: r.成年, error: options.tier === 'SFW' ? 'SFW 档不用亲密线' : r.error ?? '',
                    ...(current ? { progress: { current: current.current, day: current.day,
                        choices: [...new Set([r.现在, ...r.阶梯.slice(0, r.阶梯.indexOf(current.current) + 1)])] } } : {}) };
            }) };
    };
    // 第三十三封：开局单的名单和本窗规划认同一份已确认人设。setupKey 已分开存时就是那个窗的 chatKey（setup_split 标记在它身上），
    // 把它当 chatKey 传给 playerNames；没分开的（setupKey＝story_id）照旧读原局那份。历史名／曾用名照旧整局收。
    const setupNames = setupKey => {
        const storyId = store.db.prepare('select story_id from chats where key = ?').get(setupKey)?.story_id ?? setupKey;
        const chatKey = setupKey !== storyId && store.getRawMeta?.(`setup_split:${setupKey}`) ? setupKey : null;
        return [...activeRoster(store.getCast(setupKey)).map(e => e.name), ...(store.playerNames?.(storyId, chatKey) ?? [])];
    };
    const withPack = chatKey => { const base = settings?.() ?? {}; const p = base.packOf?.(chatKey) ?? null; return { ...base, economy: { table: p?.table ?? null }, world: { seeds: p?.seeds ?? null, anchors: p?.anchors ?? null, facts: p?.facts ?? null }, factions: { net: p?.factions ?? null } }; };
    const timeListeners = new Map();
    const timeChanged = chatKey => { for (const resolve of [...(timeListeners.get(chatKey) ?? [])]) resolve(); };
    worker?.setOnCommitted?.(async chatKey => { timeChanged(chatKey); await advance(store, records, chatKey, withPack(chatKey)); });
    const draftRelations = (chat, cards) => {
        const service = settings().relationsDrafts;
        if (service) void service.start({ chatKey: chat.key, cards: Array.isArray(cards) ? cards : [] }).catch(() => {});
    };
    const confirmSetupPersona = (chatKey, expected) => {
        if (expected != null || planPersonaOf(store, chatKey).current) {
            const wait = confirmPlanPersona(store, chatKey, expected ?? null);
            if (wait) queueMicrotask(() => { if (!playStop(store, chatKey)) settings().planner?.resumePersona?.(wait); });
        }
    };
    // 开局单分格 API 没响应 ⇒ 整份稿子写成外援包交给窗口；交回的和模型答的走同一套核对，进草稿等用户核对。
    handoffs?.register('setup', {
        stale: meta => store.setupDraft(metaSetupKey(meta))?.id !== meta.setupId,
        dropped: (meta, h) => {
            const draft = store.setupDraft(metaSetupKey(meta));
            if (draft?.id === meta.setupId && draft.status === 'handoff')
                store.failSetup(draft.id, `${h.payload.why || draft.error || '开局单分格未完成'}；外援已丢弃`);
        },
        retry: async meta => {
            if (!setupMaker) throw new Error('setup_no_model');
            const d = store.setupDraft(metaSetupKey(meta));
            const names = activeRoster(store.getCast(metaSetupKey(meta))).map(e => e.name);
            store.finishSetup(d.id, await setupMaker({ source: d.source, names }));
            return 'done';
        },
        apply: (text, meta) => {
            const d = store.setupDraft(metaSetupKey(meta));
            const parsed = parseSetup(text, { source: d.source, names: setupNames(metaSetupKey(meta)) });
            store.finishSetup(d.id, parsed);
            return { unchecked: parsed.unchecked.length };
        },
    });
    // 确认了一版开局单 ⇒ 给前史配检索词（便宜模型一次）；调不通交给外援。检索词写回那一版，用户不用管。
    handoffs?.register('keys', {
        stale: meta => store.setupOf(metaSetupKey(meta))?.id !== meta.setupId,
        retry: async meta => {
            if (!keysMaker) throw new Error('keys_no_model');
            const c = store.setupOf(metaSetupKey(meta));
            store.updateSetupData(c.id, withKeys(c.data, await keysMaker(c.data)));
            return 'done';
        },
        apply: (text, meta) => {
            const c = store.setupOf(metaSetupKey(meta));
            store.updateSetupData(c.id, withKeys(c.data, parseBackstoryKeys(text, c.data.前史.length)));
            return { entries: c.data.前史.length };
        },
    });
    // 确认了一版开局单 ⇒ 人物开场状态里要记成记录的那几类当场落到这个窗口的第一条消息上（别的窗口下次同步时补）
    const seedOpening = chatKey => { if (records) try { ensureOpening(store, records, chatKey); } catch {} };
    const openingAbsent = chat => {
        const config = promptOptionsFor(store, chat.key).config;
        if (!chat.group_id || config.auto?.enabled !== true || store.currentMessages(chat.key).some(m => m.is_user)) return [];
        const members = JSON.parse(chat.members ?? '[]'), players = store.playerNames(chat.story_id, chat.key);
        return boardFor(store, records, chat.key).people
            .filter(p => (p.status === 'absent' || (p.status === 'away' && !p.plan?.seed)) && p.card && p.name !== '旁白' && !players.includes(p.name) && members.some(m => m.avatar === p.avatar))
            .map(p => p.avatar);
    };
    const keysFor = (storyId, chatKey) => {
        const c = store.setupOf(storyId);
        if (!c?.data?.前史?.length) return;
        const packet = why => handoffs?.request({
            kind: 'keys', key: String(c.id), chatKey, why, system: KEYS_SYSTEM, user: keysPrompt(c.data),
            task: '当配检索词的模型：给【输入】里每一条配检索词，只输出它要的那个 JSON', checks: '按编号对上每一条',
            meta: { storyId, setupKey: storyId, setupId: c.id },
        });
        if (!keysMaker) return void packet('给开局单的前史配检索词（这里没接模型）');
        keysMaker(c.data, { chatKey }).then(
            keys => { if (store.setupOf(storyId)?.id === c.id) store.updateSetupData(c.id, withKeys(c.data, keys)); },
            e => (handoffs && isTransient(e) ? packet(`给前史配检索词时模型没响应（${e.message}）`) : null),
        );
    };
    const setupPacket = ({ storyId, id, source, names, chatKey, why }) => {
        const handoffId = handoffs.request({
            kind: 'setup', key: String(id), chatKey, why, system: SETUP_SYSTEM, user: setupPrompt({ source, names }),
            task: '当分格的模型：把【输入】里用户的开局稿按【系统提示】分到各格，只输出它要的那个 JSON',
            checks: '每条的原文片段在用户稿里逐字核对，找不到的标出来请用户看',
            meta: { storyId, setupKey: storyId, setupId: id },
        });
        store.markSetupHandoff(id, handoffId);
        return handoffId;
    };
    // 一整段交给后台分格（贴的、上传的素材里当开局单用的）：后台跑，好了进草稿等用户核对；模型没响应写成外援包。
    const startDraft = (chat, source) => {
        const storyId = setupKeyOfChat(store, chat);
        const id = store.startSetup({ storyId, source });
        const names = activeRoster(store.getCast(storyId)).map(e => e.name);
        setupMaker({ source, names, chatKey: chat.key }).then(r => store.finishSetup(id, r), e => {
            if (handoffs && isTransient(e)) setupPacket({ storyId, id, source, names, chatKey: chat.key, why: `调模型分格没响应（${e.message}）` });
            else store.failSetup(id, e.message);
        });
        return id;
    };
    const needWorker = () => worker ?? bad('extraction unavailable');
    return {
        // code：这个进程是用哪个版本的代码起来的（插件开 ST 时拿它和磁盘上的比，D-163）
        'GET /v1/health': () => ({ ok: true, version: VERSION, code: settings().code ?? null }),
        // 带 chatKey：按这个窗的设定归属键（分开存的新分支＝自己那份）；不带 chatKey 的本机工具调用：照旧按 story 值，动的是没分开的那份（T154g1）。
        'POST /v1/declarations': b => store.declarationsOf(b.chatKey != null ? setupKeyFor(store, str(b.chatKey, 'chatKey')) : b.story),
        'POST /v1/declarations-save': b => store.putDeclarations(b.chatKey != null ? setupKeyFor(store, str(b.chatKey, 'chatKey')) : b.story, b.groups, b.version),
        'POST /v1/camera-card': () => cameraCardPrompt(),
        'POST /v1/join': b => {
            const r = store.join({
                stChatId: str(b.stChatId, 'stChatId'), groupId: str(b.groupId, 'groupId', { optional: true }), label: str(b.label, 'label', { optional: true }),
            });
            // 新接入的窗口默认开记账（D-100：不用手动维护记忆）；带着旧聊天接入的，第一次同步时定下只记接入以后的。
            if (r.status === 'joined' && records && settings?.().extract?.auto) { records.setExtract(r.chatKey, true); store.autoExtract(r.chatKey); }
            return r;
        },
        'POST /v1/open': b => store.open({
            chatKey: str(b.chatKey, 'chatKey'), stChatId: str(b.stChatId, 'stChatId'), groupId: str(b.groupId, 'groupId', { optional: true }),
            siblings: Array.isArray(b.siblings) ? b.siblings.filter(x => typeof x === 'string') : null,
            mainChat: str(b.mainChat, 'mainChat', { optional: true }),
        }),
        'POST /v1/enabled': b => store.setEnabled({ chatKey: str(b.chatKey, 'chatKey'), enabled: !!b.enabled }),
        'POST /v1/options': b => store.setOptions({ chatKey: str(b.chatKey, 'chatKey'), testSlot: b.testSlot }),
        'POST /v1/messages': b => store.putMessages({ chatKey: str(b.chatKey, 'chatKey'), messages: readMessages(b.messages) }),
        // T168：补号前核对 ST 自带的聊天备份里有没有这个窗现在这份（后台和 ST 同机，只读 ST 的备份目录）
        'POST /v1/chat-backup': b => findChatBackup({ stRoot: settings().stRoot ?? null, name: str(b.name, 'name'),
            count: b.count, lastDate: b.lastDate == null ? null : String(b.lastDate), integrity: typeof b.integrity === 'string' ? b.integrity : null }),
        'POST /v1/sync': b => {
            const chatKey = str(b.chatKey, 'chatKey'), seq = measure('sync.decode', () => readSeq(b.seq));
            // 同步前：给眼下的最后一条记一份快照（它当最后一条时最后的样子）；删回到它时拿来对账（rewind.mjs）
            if (records) try { measure('snapshot', () => { if (store.currentMessages(chatKey).length) snapshotRewind(store, records, chatKey); }); } catch {}
            const priorRequestSources = numberedRequestSourcesBeforeSync(store, chatKey, seq);
            let removedChoices = [];
            try { removedChoices = requestChoiceSourcesBeforeSync(store, chatKey, seq); }
            catch (error) { log('request_choice_sync_failed', { chatKey, message: error.message }); }
            const result = measure('store.sync', () => store.sync({
                chatKey, seq, force: !!b.force,
                members: Array.isArray(b.members) ? b.members : null,
                anchors: b.anchors && typeof b.anchors === 'object' ? b.anchors : null,
                confirmFloor: Number.isSafeInteger(b.confirmFloor) && b.confirmFloor >= 0 ? b.confirmFloor : null,
            }));
            if (result.statusChanged?.length) try {
                const changed = new Set(result.statusChanged);
                const clock = timelineFor(store, records, chatKey);
                for (const row of clock.rows) if (changed.has(row.pos) && row.statusRollover) {
                    store.logEvent(chatKey, 'status_part_rollover', { pos: row.pos, ...row.statusRollover });
                }
            } catch (error) { log('status_part_check_failed', { chatKey, message: error.message }); }
            if (result.committed) try { trackRequestSources(store, chatKey, seq, priorRequestSources); }
            catch (error) { log('request_source_sync_failed', { chatKey, message: error.message }); }
            if (result.committed) try { retireMissingRequestChoices(store, chatKey, removedChoices); }
            catch (error) { log('request_choice_sync_failed', { chatKey, message: error.message }); }
            if (result.committed) syncDoorHandoffs(store, records, chatKey, b.doorHandoffs);
            // 开局单"人物开场状态"里要记成记录的那几类（约定、欠账、名声、手头的事）落到第一条消息上；开局单没变就不动（opening.mjs）
            if (result.committed && records) try { ensureOpening(store, records, b.chatKey); } catch {}
            // T273：点了「未接通」的楼，补记给对方本人（断联时记在楼上，恢复后随同步补）
            if (result.committed && records) try { recordMissedCalls(store, records, chatKey); } catch (error) { log('missed_call_record_failed', { chatKey, message: error.message }); }
            // 只接实际保存消息的精确回执；不搬动共享记录。
            const arrivalsBound = result.committed ? bindArrivalReceipts(store, records, chatKey, b.arrivalReceipts) : 0;
            // 删回去了：重算的和那条当时的快照比，对不上的面板上亮一行（rewind.mjs）
            if (result.committed && records) try { checkRewind(store, records, b.chatKey, result); } catch {}
            // 同步提交了就折一次：不等有人开口，世界也往前走（到日子的传开、口袋进沉、几种检查）
            if (result.committed && records) measure('advance', () => advance(store, records, b.chatKey, withPack(b.chatKey))).catch(() => {});
            if (result.committed && (result.added || arrivalsBound)) worker?.kick();
            // 看一眼（glance）：此刻的样子＋兴头并成一次；面板关了合并就各调各的
            if (result.committed) settings().glance?.run?.({ chatKey: b.chatKey }).catch(() => {});
            if (result.committed) settings().episodes?.run?.({ chatKey: b.chatKey }).catch(() => {});
            if (result.committed) settings().closeCheck?.run?.({ chatKey: b.chatKey }).catch(() => {});
            if (result.committed) settings().drift?.run?.({ chatKey: b.chatKey })?.catch?.(() => {});
            // 自动进离场（方案 自动进离场与调度 1b）：候着的那条写出来了没有、每次叩门走到哪一步、谁走了
            if (result.committed) settings().auto?.run?.({ chatKey: b.chatKey })?.catch?.(() => {});
            if (result.committed) timeChanged(b.chatKey);
            if (result.committed) {
                const audience = store.currentMessages(chatKey).flatMap(m => m.callContext ? [[m.pos, m.callContext]] : []);
                if (audience.length) result.callAudience = audience;
            }
            return result;
        },
        'POST /v1/request-choices': b => requestChoicesFor(store, records, str(b.chatKey, 'chatKey')),
        'POST /v1/request-choice': b => {
            const chatKey = str(b.chatKey, 'chatKey'), token = str(b.token, 'token', { max: 64 }), sid = str(b.sid, 'sid', { max: 128 });
            if (!/^[0-9a-f]{64}$/.test(token) || !sid.trim() || !isFp(b.fp) || !Number.isSafeInteger(b.pos) || b.pos < 0
                || !Number.isSafeInteger(b.revision) || b.revision < 0 || !['accept', 'reject'].includes(b.choice)) bad('request choice invalid');
            return recordRequestChoice(store, records, { chatKey, token, sid, pos: b.pos, fp: b.fp, choice: b.choice, revision: b.revision });
        },
        'POST /v1/extract-plan': b => needWorker().plan({ chatKey: str(b.chatKey, 'chatKey') }),
        'POST /v1/extract-enable': b => needWorker().setEnabled({ chatKey: str(b.chatKey, 'chatKey'), enabled: !!b.enabled, backfill: b.backfill === true, fromNow: b.fromNow === true }),
        'POST /v1/extract-run': b => needWorker().run({ chatKey: str(b.chatKey, 'chatKey'), maxWindows: Math.min(200, Math.max(1, Number(b.maxWindows) || 1)) }),
        'POST /v1/extract-retry-skipped': b => needWorker().retrySkipped({ chatKey: str(b.chatKey, 'chatKey') }),
        'POST /v1/records': b => {
            if (!records) bad('records unavailable');
            const chatKey = str(b.chatKey, 'chatKey'), chat = store.requireChat(chatKey);
            if (Object.hasOwn(b, 'eventCorrection')) {
                const edit = b.eventCorrection;
                if (!edit || typeof edit !== 'object' || Array.isArray(edit)
                    || Object.keys(b).some(key => !['chatKey', 'window', 'eventCorrection'].includes(key))) {
                    bad('按组纠正须单独提交纠正操作。');
                }
                const { action, version, groupId, recordId, field, value } = edit;
                if (!['view', 'correct', 'undo'].includes(action)) bad('请选择查看、纠正或撤销。');
                const keys = ['action'];
                if (action !== 'view') keys.push('version', 'groupId', 'recordId', 'field');
                if (action === 'correct') keys.push('value');
                if (Object.keys(edit).some(key => !keys.includes(key))) bad('请求包含无法核对的纠正字段。');
                if (!chat.enabled) throw Object.assign(new Error('当前窗口未启用。'), { status: 409 });
                if (!records.eventCorrections || !records.correctEvent) throw Object.assign(new Error('后台暂不支持按组纠正记录。'), { status: 503 });
                if (action === 'view') return records.eventCorrections(chatKey);
                const tokens = action === 'correct' ? [version, groupId, field, value] : [version, groupId, field];
                if (tokens.some(token => typeof token !== 'string' || !token.trim()) || !Number.isSafeInteger(recordId) || recordId <= 0) {
                    bad('请选择有效的记录和纠正值。');
                }
                return records.correctEvent(chatKey, { action, version, groupId, recordId, field, ...(action === 'correct' ? { value } : {}) });
            }
            // 面板上连被改掉的一起给（带 superseded_by／closed_by，划线显示）
            return { records: records.visible(chatKey, { status: b.rejected ? 'rejected' : 'ok', type: str(b.type, 'type', { optional: true }), all: true, includePrivate: true }) };
        },
        'POST /v1/content': b => {
            const chatKey = str(b.chatKey, 'chatKey'), setupKey = setupKeyFor(store, chatKey);
            const options = promptOptionsFor(store, chatKey), env = promptEnvironmentFor(store), packs = env?.packs;
            if (b.action === 'progress') {
                const rows = intimateRows(options.setup, { names: setupNames(setupKey) });
                const line = Number.isInteger(b.index) ? rows[b.index] : null;
                const current = contentView(chatKey).intimate.find(r => r.index === b.index)?.progress;
                if (!line || !current || !current.choices.includes(b.value)) bad('只能改回这一条已走过的阶梯或开局原文');
                store.putIntimateProgress(chatKey, [{ 谁和谁: line.谁, 现在: b.value, 依据: '用户手动修改' }], { storyDay: storyContext(store, records, chatKey).today, source: 'user' });
            } else if (b.action === 'settings') {
                if (b.play !== undefined && !['', '完整', '只记忆'].includes(b.play)) bad('玩法要选完整或只记忆');
                if (b.tier !== undefined && b.tier !== '' && !allowedTiers(options.config).includes(b.tier)) bad('系统没有开放这个档位');
                if (b.pace !== undefined && !['快', '中', '慢'].includes(b.pace)) bad('节奏要选快、中或慢');
                const current = store.setupOf(setupKey);
                if (!current && store.setupDraft(setupKey)) bad('请先保存开局单，再改这一局的口味');
                const form = { ...(b.play !== undefined ? { 玩法: b.play } : {}), ...(b.tier !== undefined ? { 档位: b.tier } : {}), ...(b.pace !== undefined ? { 节奏: b.pace } : {}) };
                const data = formMerge(current?.data, form);
                if (b.adult !== undefined) {
                    if (!Number.isInteger(b.adult?.index) || typeof b.adult?.value !== 'boolean' || !data.亲密线?.[b.adult.index]) bad('没有这条亲密线');
                    data.亲密线 = data.亲密线.map((r, i) => {
                        if (i !== b.adult.index) return r;
                        const row = { ...r, 成年: b.adult.value };
                        if (row.error === '未确认成年，不生效' || row.error === 'SFW 档不用亲密线') { delete row.ok; delete row.error; }
                        return row;
                    });
                }
                // 只改快捷设置对应的格，不确认或覆盖用户还没交的草稿。
                if (current) store.updateSetupData(current.id, data); else store.confirmSetup({ storyId: setupKey, data });
                withdrawIntimateForTier(store, chatKey);
            } else if (b.action === 'select') {
                if (b.id !== '') { if (!packs) bad('口味包目录还没接好'); packs.read(str(b.id, 'id', { max: 64 })); }
                if (b.global === true) setGlobalPromptPack(store, b.id || DEFAULT_PACK);
                else store.setMeta(`prompt_pack:${setupKey}`, b.id || null);
            } else if (b.action === 'export') {
                if (!packs) bad('口味包目录还没接好');
                return { bundle: packs.exportPack(b.id || options.pack) };
            } else if (b.action === 'save' || b.action === 'import' || b.action === 'copy') {
                if (!packs) bad('口味包目录还没接好');
                let bundle = b.bundle;
                if (b.action === 'copy') {
                    bundle = packs.exportPack(b.id || options.pack);
                    bundle.清单 = { ...bundle.清单, 名字: str(b.name, 'name', { max: 80 }), 适用档位: [options.tier] };
                }
                const result = packs.write(bundle, { id: b.action === 'save' ? str(b.id, 'id', { max: 64 }) : null, mode: ['overwrite', 'copy'].includes(b.mode) ? b.mode : null });
                if (result.conflict) return result;
                if (b.action === 'copy' || b.select === true) store.setMeta(`prompt_pack:${setupKey}`, result.id);
                settings().refreshPlanPackets?.();
                return { ...contentView(chatKey), saved: result.id, warnings: result.warnings ?? [] };
            } else if (b.action === 'preview') {
                const config = options.config, model = config.stages?.plan?.model ?? config.planner?.model ?? null;
                return { system: renderPronouns(withIntimate(withTaste(paceCap(planSystem({ ...options, accessContract: true }), paceFor(store, chatKey)), { ...options, kind: 'plan', model }), intimateSetup(store, chatKey), options), playerContext(store, chatKey)) };
            } else if (b.action && b.action !== 'view') bad('没有这个口味操作');
            if (b.action === 'settings' || b.action === 'select' || b.action === 'progress') settings().refreshPlanPackets?.();
            return contentView(chatKey);
        },
        'POST /v1/slot': async b => {
            const result = await buildSlot(store, {
            chatKey: str(b.chatKey, 'chatKey'), speaker: str(b.speaker, 'speaker'),
            speakerName: str(b.speakerName, 'speakerName', { optional: true }), anchor: str(b.anchor, 'anchor', { max: 64 }),
            callAnchor: str(b.callAnchor, 'callAnchor', { optional: true, max: 64 }),
            recent: strings(b.recent, 5, 4000), recentUser: typeof b.recentUser === 'string' ? b.recentUser.slice(-4000) : '', present: strings(b.present, 30, 200),
            room: roomOf(b.room), gapOnly: b.gapOnly === true, soft: b.soft === false ? false : undefined,   // 严格 false 才关；无标记时兼容开
            }, records, { assembler, keyMaker, ...withPack(b.chatKey) });
            const options = promptOptionsFor(store, b.chatKey);
            const patch = tasteFor({ ...options, kind: b.speaker === 'narrator' ? 'camera' : 'act', model: typeof b.frontModel === 'string' ? b.frontModel.slice(0, 200) : null });
            return patch ? { ...result, rule: [result.rule, patch.text].filter(Boolean).join('\n\n') } : result;
        },
        // 场面表只读接口：面板排查时看同一条消息上的镜头、在场和时间；判断仍由 boardFor 统一完成。
        'POST /v1/board': b => {
            if (!records) bad('records unavailable');
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            const anchor = str(b.anchor, 'anchor', { optional: true, max: 128 });
            const messages = anchor ? uptoAnchor(store.currentMessages(chatKey), anchor) : store.currentMessages(chatKey);
            return boardFor(store, records, chatKey, {
                anchor,
                present: strings(b.present, 60, 200),
                recentUser: typeof b.recentUser === 'string' ? b.recentUser.slice(-4000) : '',
                timeline: timelineFor(store, records, chatKey, messages),
            });
        },
        'POST /v1/pending': b => {
            if (!records) bad('records unavailable');
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            const messages = store.currentMessages(chatKey);
            const { items } = pendingFor(store, records, chatKey, { timeline: timelineFor(store, records, chatKey, messages), management: true });
            return { items: items.map(({ id, kind, text, owner, who, with: with_, status, statusAt, why, since, place, entry, eventResult }) => ({
                id, kind, text, owner, who, with: with_, status, statusAt, why, since, place, entry,
                ...(eventResult ? { eventResult } : {}),
            })) };
        },
        'POST /v1/glance': b => {
            if (!records) bad('records unavailable');
            const chatKey = str(b.chatKey, 'chatKey');
            return playerView(store, records, chatKey);
        },
        'POST /v1/door': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            const messages = store.currentMessages(chatKey);
            const last = messages.at(-1);
            let mark = null;
            try { const v = JSON.parse(store.getMeta(`door_lit:${chatKey}`) ?? 'null'); if (v && (last?.pos ?? 0) - v.pos <= 4 && store.historyOf(chatKey).sees(chatKey, v.pos, v.fp, v.sid, 'text')) mark = v; } catch {}
            const handoff = narratorHandoff(store, chatKey);
            const items = capFresh(store, records, chatKey, { present: strings(b.present, 60, 200), recentUser: typeof b.recentUser === 'string' ? b.recentUser.slice(-4000) : '', timeline: timelineFor(store, records, chatKey, messages), litWho: mark?.by === 'named' ? mark.who : null, litPerson: handoff && !handoff.reason ? handoff : null });
            const chat = store.requireChat(chatKey);
            const occasion = occasionOf(messages, { roster: store.getCast(setupKeyOfChat(store, chat)), relations: store.relationsOf?.(setupKeyOfChat(store, chat)) }), holdReason = occasion ? `场合不合适：${OCCASION_WHY[occasion]}` : null;
            let lit = null;
            if (mark && !mark.consumed && !handoff?.reason && (!holdReason || mark.by !== 'program') && items.some(i => mark.avatar ? i.avatar === mark.avatar : i.who === mark.who && items.filter(x => x.who === mark.who).length === 1)) lit = mark;
            if (!lit && !handoff && !holdReason) { const first = items.find(i => i.ready && i.known); if (first) lit = { who: first.who, way: first.ways[0] ?? '他过来', by: 'program' }; }
            // 由头（reason，后台排的那件的原话）、他递过的那条的应答（sent）留在后台给进场那份用，扩展只要 label、ways
            return { items: items.map(({ reason, sent, ...item }) => item), lit, holdReason, handoff };
        },
        // 停住时的「接下来」路标卡（T074，core/guide.mjs）。manual＝手动按钮（随时能看，不看停住、不看场面）；否则是自动弹那次问（看停住、看场面，弹了就记一笔）。
        // 卡不是聊天消息：这里只算要给玩家看的几行，不写进 chat、不进任何提示词。
        'POST /v1/guide': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            const present = strings(b.present, 60, 200), manual = b.manual === true;
            const g = guideFor(store, records, chatKey, { present, config: settings().guide ?? null, nearPlace, slot: { timelineFor, menuDays, scaleFor, renderEntry } });
            if (!manual && g.show) markShown(store, chatKey, g.lastMessage);
            const refilled = false;
            if (!manual && (g.refill || g.stall) && g.last)
                signalEvaluation(store, chatKey, { kind: 'stall', planId: g.last.id, at: g.lastMessage });
            // 沉浸挡着、停得够久时弹的轻卡：只有"跳到下一件事"，不放路标
            const items = [...(g.light && !manual ? [] : g.items.map(({ id, kind, text, fill }) => ({ id, kind, text, fill }))), ...(g.skip ? [g.skip] : [])];
            return { show: manual ? true : g.show, items, refilled, stuck: g.stuck, scene: g.scene, light: !manual && !!g.light };
        },
        'POST /v1/guide-pick': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            const kind = ['sign', 'skip', 'write'].includes(b.kind) ? b.kind : 'sign';
            recordPick(store, chatKey, { picked: str(b.picked ?? '', 'picked', { max: 200 }), offered: strings(b.offered, 8, 200), kind }, store.currentMessages(chatKey).at(-1));
            return { ok: true };
        },
        'POST /v1/door-lit': b => {
            const chatKey = str(b.chatKey, 'chatKey'), who = str(b.who, 'who', { max: 80 }), way = str(b.way ?? '', 'way', { max: 20 }), by = str(b.by ?? 'named', 'by', { max: 20 });
            if (!['narrator', 'named', 'program'].includes(by)) bad('by invalid');
            if (by === 'narrator' && Number.isInteger(b.pos) && isFp(b.fp)) return receiveDoorHandoff(store, records, chatKey, { who, way, avatar: b.avatar, pos: b.pos, fp: b.fp, revision: b.revision });
            if (by === 'narrator') return receiveDoorHandoff(store, records, chatKey, { who, way });
            const messages = store.currentMessages(chatKey), last = messages.at(-1);
            const items = doorFor(store, records, chatKey, { present: [], recentUser: '', timeline: timelineFor(store, records, chatKey, messages) }).items;
            if (!items.some(i => i.who === who) && !activeRoster(store.getCast?.(setupKeyFor(store, chatKey)) ?? []).some(e => e.name === who)) bad('who invalid');
            store.setMeta(`door_lit:${chatKey}`, JSON.stringify({ who, way, by, pos: last?.pos ?? 0, fp: last?.fp ?? null }));
            return { ok: true };
        },
        // 有卡的人在场时旁白要不要接一手（场记章程 #7、B4）：有卡的人答完以后扩展问一次；纯程序判，不花钱
        'POST /v1/camera-turn': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            const chat = store.requireChat(chatKey);
            const messages = store.currentMessages(chatKey);
            const present = strings(b.present, 60, 200), recentUser = typeof b.recentUser === 'string' ? b.recentUser.slice(-4000) : null;
            let board = null;
            try { board = boardFor(store, records, chatKey, { present, recentUser: recentUser ?? '', timeline: timelineFor(store, records, chatKey, messages) }); } catch {}
            return cameraShouldSpeak({ messages, recentUser, present, roster: store.getCast?.(setupKeyOfChat(store, chat)) ?? [], board, stateNotes: store.stateNotesOf?.(chatKey) ?? [], relations: store.relationsOf?.(setupKeyOfChat(store, chat)) ?? null });
        },
        // 有卡的人进场（N-292）：玩家点名要谁来（/进场），下一段旁白写他出现；cancel＝玩家说先不（递过的、点过的都清掉）
        'POST /v1/arrival-request': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            if (b.cancel === true) {
                // 玩家说了"先不"：这个时段里不再递他（D-169）
                let offer = null, holds = [];
                try { offer = JSON.parse(store.getMeta(`arrival_offer:${chatKey}`) ?? 'null'); holds = JSON.parse(store.getMeta(`arrival_hold:${chatKey}`) ?? '[]') ?? []; } catch {}
                if (offer?.who || typeof b.who === 'string') {
                    const target = offer?.who ?? str(b.who, 'who', { max: 80 });
                    const messages = store.currentMessages(chatKey), last = messages.at(-1);
                    // 门上点的"先不"（D-175）：没有旧的 offer，看门的名单里他那一项是不是结算写的联系
                    let from = offer?.from ?? 'user';
                    if (!offer) try { from = doorFor(store, records, chatKey, { timeline: timelineFor(store, records, chatKey, messages) }).items.find(i => i.who === target)?.source?.type === 'contact' ? 'settle' : 'user'; } catch {}
                    // 结算写的联系被"先不"了两回（两个时段）：这条联系用掉，他那边记一笔没人理（D-174 第 4 步乙）
                    const twice = from === 'settle' && holds.some(h => h.who === target && h.from === 'settle');
                    store.setMeta(`arrival_hold:${chatKey}`, JSON.stringify([...holds.slice(-9), { who: target, at: last?.pos ?? 0, from }]));
                    if (twice) {
                        try { const chat = store.requireChat(chatKey), at = cardMeta(store.getMeta, 'settled_contact', chat, target, null, store.getCast(setupKeyOfChat(store, chat))), c = JSON.parse(at.value ?? 'null'); if (c) store.setMeta(`settled_contact:${chatKey}:${at.id}`, JSON.stringify({ ...c, used: true, ...(last ? { usedAt: { pos: last.pos, fp: last.fp } } : {}) })); } catch {}
                        const chat = store.requireChat(chatKey);
                        if (last && records?.addDerived) records.addDerived({ storyId: chat.story_id, fp: last.fp, type: '心里', text: `${target}联系过，没人理。`, holder: `name:${target}`, holderName: target, audience: [target], about: target });
                    }
                }
                store.setMeta(`arrival_request:${chatKey}`, null); store.setMeta(`arrival_offer:${chatKey}`, null); store.setMeta(`door_lit:${chatKey}`, null); store.setMeta(`arrival_brief:${chatKey}`, null);
                return { ok: true };
            }
            const who = str(b.who, 'who', { max: 80 });
            const avatar = typeof b.avatar === 'string' && b.avatar.trim() ? b.avatar.trim().slice(0, 200) : null;
            const last = store.currentMessages(chatKey).at(-1);
            store.setMeta(`arrival_request:${chatKey}`, JSON.stringify({ who, avatar, at: last?.pos ?? 0, fp: last?.fp ?? null }));
            return { ok: true };
        },
        // 进场：玩家点了"进场"，替他理一次怎么来的、为什么来、到场那一刻看得见什么（调一次便宜模型）
        'POST /v1/arrive': async b => {
            if (typeof b.cancel === 'string') return { ok: cancelArrival(store, str(b.chatKey, 'chatKey'), b.cancel) };
            const arrive = settings().arrive;
            if (!arrive) bad('arrive_unavailable');
            return arrive({ chatKey: str(b.chatKey, 'chatKey'), who: str(b.who, 'who', { max: 80 }), mode: ['go','come','remote'].includes(b.mode) ? b.mode : 'come', way: typeof b.way === 'string' ? b.way : '', avatar: typeof b.avatar === 'string' ? b.avatar.slice(0, 200) : null, prepare: b.prepare === true, dialed: b.dialed === true });
        },
        // 离场（D-169）：照他走前那几句记下去向（要去办的事、大概多久、怎么回来），回来的时机照它（调一次便宜模型）
        'POST /v1/leave': async b => {
            const leave = settings().leave;
            if (!leave) bad('leave_unavailable');
            return leave({ chatKey: str(b.chatKey, 'chatKey'), who: str(b.who, 'who', { max: 80 }), avatar: typeof b.avatar === 'string' ? b.avatar.slice(0, 200) : null, manual: true });
        },
        // 谁接话（方案 自动进离场与调度 第二节第 5 条）：玩家发了一句、某人答完一条，扩展问一次——按顺序的几个人（答／接／插／旁白）；
        // 顺带：这会儿该叩门就把候着的一条给扩展叫他写（knock）、候着的那一个（waiting，画快捷按钮）、谁走了（left，扩展关区间、静音）
        'POST /v1/turn': async b => {
            const auto = settings().auto;
            if (!auto?.turn) bad('auto_unavailable');
            return measure('compose', () => auto.turn({ chatKey: str(b.chatKey, 'chatKey'), present: strings(b.present, 60, 200), recentUser: typeof b.recentUser === 'string' ? b.recentUser.slice(-4000) : '', peek: b.peek === true }));
        },
        'POST /v1/turn-result': b => {
            const chatKey = str(b.chatKey, 'chatKey'); store.requireChat(chatKey);
            const id = str(b.id, 'id', { max: 1000 }), result = str(b.result, 'result', { max: 30 });
            const value = executionResult(store, chatKey, { id, result, reason: String(b.reason ?? '').slice(0,300),
                reply: b.reply && typeof b.reply === 'object' ? b.reply : null,
                previous: b.previous && typeof b.previous==='object' ? b.previous : null,
                ownReplies: Array.isArray(b.ownReplies) ? b.ownReplies.map(m=>({pos:m.pos,fp:m.fp,text:String(m.text??''),extra:{rp_vis:m.extra?.rp_vis}})) : [],
                sequence: Array.isArray(b.sequence) ? b.sequence.map(m=>({pos:m.pos,fp:m.fp,hidden:!!m.hidden,boardMark:m.boardMark??null})) : null }, {records,config:settings()});
            if (value.ok === false) {
                const shortId = createHash('sha256').update(id).digest('hex').slice(0,8);
                const action = ['check','start','retry','reconcile','delivered','muted','cancelled','error','unconfirmed','waiting','new_attempt']
                    .includes(result) ? result : 'unknown';
                log(`turn-result rejected chat=${chatKey.slice(0,8)} id=${shortId} result=${action} kind=${value.kind??'-'} state=${value.state??'-'} code=${value.reasonCode} why=${value.why}`);
            }
            return value;
        },
        'POST /v1/card-choice': b => {
            const chatKey = str(b.chatKey, 'chatKey'), name = str(b.name, 'name'), avatar = str(b.avatar, 'avatar'), fill = b.mode === 'fill';
            return store.commitSlot(() => {
                const { story_id } = store.requireChat(chatKey), key = `card_choices:${chatKey}`;
                let choices = {};
                try { choices = JSON.parse(store.getMeta(key) ?? '{}'); }
                catch { if (fill) return { ok: false, reason: 'choice-invalid' }; }
                if (fill && (!choices || typeof choices !== 'object' || Array.isArray(choices))) return { ok: false, reason: 'choice-invalid' };
                const current = fill && Object.hasOwn(choices, name) ? choices[name] : undefined;
                if (current !== undefined && current !== '' && current !== avatar) return { ok: false, reason: 'choice-changed' };
                if (!store.getCast(setupKeyFor(store, chatKey)).some(p => p.avatar === avatar && inUse(p))) return { ok: false, why: '所选卡不在本局名册，请先核对名册' };
                if (current === avatar) return { ok: true };
                Object.defineProperty(choices, name, { value: avatar, enumerable: true, configurable: true, writable: true });
                store.setMeta(key, JSON.stringify(choices));
                return { ok: true };
            });
        },
        // 快捷按钮：接／让他进来＝进场，不理＝作废
        'POST /v1/leave-ack': b => {
            const chatKey=str(b.chatKey,'chatKey'); store.requireChat(chatKey);
            if(!Array.isArray(b.receipts)||b.receipts.length>100) bad('bad_receipts');
            if(!b.receipts.every(r=>r&&Number.isInteger(r.version)&&r.version>0&&['leave','undo'].includes(r.action))) bad('bad_receipt');
            return settings().auto.acknowledge({chatKey,receipts:b.receipts.map(r=>({id:str(r.id,'id',{max:500}),version:r.version,action:r.action}))});
        },
        'POST /v1/knock-answer': async b => {
            const auto = settings().auto;
            if (!auto?.answer) bad('auto_unavailable');
            return auto.answer({ chatKey: str(b.chatKey, 'chatKey'), who: str(b.who, 'who', { max: 80 }), avatar: b.avatar ? str(b.avatar, 'avatar', { max: 300 }) : null, answer: str(b.answer ?? '接', 'answer', { max: 10 }) });
        },
        // 打字时预跑（D-100）：草稿先配词、替在场的人组装，发出去和草稿一样就直接用上。立刻返回，不等。
        'POST /v1/prefetch': b => {
            const chatKey = str(b.chatKey, 'chatKey'), draft = typeof b.draft === 'string' ? b.draft.slice(-4000) : '', present = strings(b.present, 30, 200);
            // 自动进离场开着：按调度认出这句之后谁会开口，只替他们预跑（以前替在场的人都预跑，试玩三天里预跑占了组装调用的八成）
            let only = null;
            try { only = settings().auto?.predict?.({ chatKey, present, recentUser: draft }) ?? null; } catch {}
            return prefetchDraft(store, records, { assembler, keyMaker }, { chatKey, draft, recent: strings(b.recent, 5, 4000), present, only });
        },
        // 看某个角色此刻会拿到什么，不钉住。默认只看纯程序那一格；assemble: true 才真调模型组装（花钱）。
        'POST /v1/slot-preview': async b => {
            const { text: whole, mode, parts = null } = await composeSlot(store, records, {
                chatKey: str(b.chatKey, 'chatKey'), speaker: str(b.speaker, 'speaker'), speakerName: str(b.speakerName, 'speakerName', { optional: true }),
                recent: strings(b.recent, 5, 4000), recentUser: typeof b.recentUser === 'string' ? b.recentUser.slice(-4000) : '', present: strings(b.present, 30, 200), soft: b.soft === false ? false : undefined,
            }, { ...(b.assemble === true ? { assembler, keyMaker } : {}), economy: withPack(b.chatKey).economy, contacts: { ...settings().contacts, record: false }, absence: { ...settings().absence, record: false }, world: { ...withPack(b.chatKey).world, record: false }, planner: { ...(settings().planner ?? {}), record: false }, mood: settings().mood, vectors: settings().vectors,
                slot: settings().slot, pace: settings().pace, factions: withPack(b.chatKey).factions, situation: settings().situation ? { ...settings().situation, record: false } : null });
            // 分块放时，预览里标出每一块放在提示词的哪儿
            const s = settings().slot ?? {};
            const where = { world: '开头：角色定义之前（这阵子外面的背景）', base: '角色定义之后、聊天记录之前（底子，后面跟着他心里、手上还挂着的）', mid: `中段：倒数第 ${s.midDepth ?? 4} 条消息之前（口袋）`, recall: (s.recallDepth ?? -1) >= 0 ? `倒数第 ${s.recallDepth} 条消息之前（想起的）` : '聊天记录之前（想起的）', now: `倒数第 ${s.nowDepth ?? 4} 条消息之前（这一轮）` };
            const text = !parts ? whole : ['world', 'base', 'recall', 'mid', 'now'].filter(k => parts[k]).map(k => `〔${where[k]}〕\n${parts[k]}`).join('\n\n');
            return { text, mode, parts };
        },
        // 账本（全窗口，不分谁知道）：面板上看。
        'POST /v1/ledger': b => {
            if (!records) bad('records unavailable');
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            const messages = store.currentMessages(chatKey);
            const userName = messages.findLast(m => m.is_user)?.name ?? null;
            const storyId = setupKeyFor(store, chatKey);
            const cast = store.getCast?.(storyId) ?? [];
            const identity = { roster: cast.map(e => e.name), cast, relation: normalizeRelations(store.relationsOf?.(storyId)), history: store.historyOf?.(chatKey) };
            const ledger = buildLedger(records.visible(chatKey, { includePrivate: true }), { named: namedParties(cast, userName), messages, ...identity });
            const row = r => ({ pos: r.pos, text: r.text, ...r.money, left: r.left ?? null });
            const currency = withPack(chatKey).economy.table?.currency ?? '';
            const left = balances(records.visible(chatKey, { includePrivate: true }), { start: store.setupOf?.(setupKeyFor(store, chatKey))?.data?.钱 ?? [], people: [userName], messages, ...identity }).map(x => balanceText(x, currency)).filter(Boolean);
            return { currency, left, debts: ledger.debts.map(row), deals: ledger.deals.map(row), quotes: ledger.quotes.map(row), moves: ledger.moves.map(row) };
        },
        'POST /v1/presence-check': b => {
            const chat = store.requireChat(str(b.chatKey, 'chatKey'));
            const cast = store.getCast(setupKeyOfChat(store, chat)).map(({ avatar, name, role }) => ({ avatar, name, role }));
            return { chatKey: chat.key, enabled: chat.enabled === 1, cast };
        },
        // 名册：cards＝ST 里现有的卡（扩展打开窗口时带来，补默认档）；set＝用户改的档位与钩子。
        'POST /v1/cast': b => {
            const chat = store.requireChat(str(b.chatKey, 'chatKey'));
            let need = [];
            if (typeof b.dismissPromotion === 'string' && store.getCast(setupKeyOfChat(store, chat)).some(e => e.avatar === b.dismissPromotion && String(e.avatar).startsWith('face:'))) store.setMeta(`cast_promotion_dismissed:${setupKeyOfChat(store, chat)}:${b.dismissPromotion}`, '1');
            if (Array.isArray(b.cards)) {
                const cards = b.cards.filter(c => c && typeof c.avatar === 'string' && typeof c.name === 'string').slice(0, 2000)
                    .map(c => ({ avatar: c.avatar.slice(0, 300), name: c.name.slice(0, 100), ...(typeof c.gender === 'string' ? { gender: c.gender } : {}), hash: typeof c.hash === 'string' ? c.hash.slice(0, 64) : null }));
                const members = chat.members ? JSON.parse(chat.members) : [];
                const messages = store.currentMessages(chat.key);
                const speakers = new Set(messages.filter(m => !m.is_user && m.name).map(m => m.name));
                // 这一局认得的名字：聊天里、开局单里、关系表里出现过的
                const known = [messages.map(m => m.text).join(' '), JSON.stringify(store.setupOf(setupKeyOfChat(store, chat))?.data ?? ''), JSON.stringify(store.relationsOf?.(setupKeyOfChat(store, chat)) ?? '')].join(' ');
                const SK = setupKeyOfChat(store, chat);
                const listed = store.getMeta(`roster_listed:${SK}`) === '1'
                    || store.db.prepare('select set_by from relations where story_id = ?').get(SK)?.set_by === 'preset';
                store.putCast(SK, autoRoster({ cards, members, speakers, mentioned: mentionedIn(known), listed }));
                // 这一局用得上的人里，卡还没读过、或者卡改过了的：请扩展把正文交来（D-109）
                const used = new Set(activeRoster(store.getCast(setupKeyOfChat(store, chat))).map(e => e.avatar));
                need = cards.filter(c => c.hash && used.has(c.avatar) && store.profileOf(c.avatar)?.card_hash !== c.hash).map(c => c.avatar);
            }
            if (Array.isArray(b.texts)) {
                const make = settings().profile?.make;
                for (const t of b.texts.slice(0, 50)) {
                    if (!t || typeof t.avatar !== 'string' || typeof t.text !== 'string' || typeof t.hash !== 'string') continue;
                    const card = { avatar: t.avatar.slice(0, 300), name: String(t.name ?? '').slice(0, 100), hash: t.hash.slice(0, 64), text: t.text.slice(0, 20000) };
                    store.putCardText(card.avatar, card.name, card.hash, card.text);
                    if (make && store.profileOf(card.avatar)?.hash !== profileHash(card.hash)) make(card).catch(() => {});
                }
            }
            if (Array.isArray(b.set)) {
                const known = new Map(store.getCast(setupKeyOfChat(store, chat)).map(e => [e.avatar, e]));
                const set = b.set.filter(e => e && known.has(e.avatar) && ROLES.includes(e.role))
                    .map(e => ({ avatar: e.avatar, name: known.get(e.avatar).name, ...(typeof e.gender === 'string' ? { gender: e.gender } : {}), role: e.role, hook: typeof e.hook === 'string' && e.hook.trim() ? e.hook.trim().slice(0, 500) : null,
                        priority: e.priority == null ? null : !!e.priority, bond: 'bond' in e ? (e.bond === '' || e.bond == null ? null : Number(e.bond)) : undefined, ...(typeof e.群体 === 'boolean' ? { 群体: e.群体 } : {}) }));
                store.putCast(setupKeyOfChat(store, chat), set, { byUser: true });
                for (const e of b.set) if (e && known.has(e.avatar) && 'interests' in e) store.setInterests(setupKeyOfChat(store, chat), e.avatar, typeof e.interests === 'string' ? e.interests : null);
            }
            const near = records ? closenessTable(store, records, chat.key) : new Map();
            const roster = store.getCast(setupKeyOfChat(store, chat)), names = roster.map(e => e.name), rawRel = store.relationsOf(setupKeyOfChat(store, chat));
            const rel = rawRel ? normalizeRelations(rawRel) : null;
            const same = (a, c) => !!a && !!c && (sameName(a, c, names) || (rel && personOf(rel, a, names) && personOf(rel, a, names) === personOf(rel, c, names)));
            const player = [...store.currentMessages(chat.key)].reverse().find(m => m.is_user)?.name;
            const thresholds = { ...CAST_PROMOTION_DEFAULTS, ...settings().cast };
            const leaves = (store.readyPlans?.(chat.key) ?? []).flatMap(p => { try { return JSON.parse(p.node ?? 'null')?.留下 ?? []; } catch { return []; } });
            const promotions = records ? new Set(promotionCandidates({ roster, records: records.visible(chat.key), leaves, menu: store.menuOf?.(chat.key) ?? [], player, same, recordThreshold: thresholds.promoteRecords, weightThreshold: thresholds.promoteWeight })) : new Set();
            return { roles: ROLES, need, cast: roster.map(e => ({ ...e, closeness: near.get(e.avatar) ?? null, ...(promotions.has(e.avatar) && store.getMeta(`cast_promotion_dismissed:${setupKeyOfChat(store, chat)}:${e.avatar}`) !== '1' ? { promote: true } : {}) })) };
        },
        // 暂停离开计时（全局）：忙一段时间时勾上，世界等你；取消的那一刻起重新计。
        'POST /v1/absence': b => {
            if (typeof b.paused === 'boolean') {
                const was = store.getMeta('absence_paused') === '1';
                store.setMeta('absence_paused', b.paused ? '1' : '0');
                if (was && !b.paused) store.setMeta('absence_resumed_at', Date.now());
            }
            // 这一局离开时怎么过（按局设）：mode＝real｜pause｜''（空＝跟着配置）
            let mode = null;
            if (typeof b.chatKey === 'string' && b.chatKey) {
                const chat = store.requireChat(b.chatKey);
                if (b.mode !== undefined) store.setAbsenceMode(b.chatKey, b.mode === 'pause' || b.mode === 'real' ? b.mode : null);
                mode = { own: store.getMeta(`absence_mode:${progressKeyOfChat(store, chat)}`) || '', now: absenceModeOf(store, b.chatKey, settings().absence) };
            }
            return { paused: store.getMeta('absence_paused') === '1', resumedAt: Number(store.getMeta('absence_resumed_at')) || null, mode };
        },
        // T154h（E7）：群里哪些静音仍归系统负责。按群记（群的静音名单本来就是整群一份、跨窗），值是头像列表。
        // add：系统刚静音的；remove：系统解除、或她手动接管的；都不给＝只读。
        'POST /v1/sys-muted': b => {
            const groupId = str(b.groupId, 'groupId', { max: 200 }), key = `sys_muted:${groupId}`;
            let list = []; try { const v = JSON.parse(store.getMeta(key) ?? '[]'); if (Array.isArray(v)) list = v.filter(x => typeof x === 'string'); } catch {}
            const add = strings(b.add, 200, 300), remove = new Set(strings(b.remove, 200, 300));
            if (add.length || remove.size) {
                const next = [...new Set([...list.filter(x => !remove.has(x)), ...add])];
                if (JSON.stringify(next) !== JSON.stringify(list)) store.setMeta(key, next.length ? JSON.stringify(next) : null);
                list = next;
            }
            return { groupId, avatars: list };
        },
        // /写 /玩 /聊：用户临时的要求（原话），不进聊天记录。clear＝收回这一类。
        'POST /v1/note': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            const kind = ['写', '玩', '聊'].includes(b.kind) ? b.kind : bad('kind invalid');
            if (b.clear) store.clearNotes(chatKey, kind);
            else {
                const s = storyContext(store, records, chatKey);
                store.addNote({ chatKey, kind, text: str(b.text, 'text', { max: 1000 }), storyDay: s.today, pos: s.lastPos });
                const planner = settings().planner;
                // /聊 是跟规划者商量方向（N-88：改方向才重新规划）；/玩 只影响当天的供料，不叫规划者。
                if (kind === '聊' && planner) requestPlanNow(store, records, chatKey, planner, { reason: 'notes', source: 'direct-chat' });
            }
            return { notes: store.notesOf(chatKey) };
        },
        'POST /v1/intimate-stop': b => stopIntimate(store, records, str(b.chatKey, 'chatKey'), { present: strings(b.present, 30, 200) }),
        // 早些的回复换成大意（N-231）：扩展发给前台前，把较早的角色回复换成记账记下的那几件事。
        'POST /v1/digest': b => {
            if (!records) bad('records unavailable');
            const chatKey = str(b.chatKey, 'chatKey');
            const fps = Array.isArray(b.fps) ? b.fps.filter(isFp).slice(0, 2000) : bad('fps invalid');
            return { items: digests(records, { storyId: store.requireChat(chatKey).story_id, chatKey, fps }) };
        },
        // 场次摘要（N-284）：面板上看这个窗口此刻还算数的每一场（哪天什么时候、在哪、谁在场、经过），能改；run＝现在就补写（花几美分）。
        'POST /v1/episodes': async b => {
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            const ran = b.run === true ? await settings().episodes?.run?.({ chatKey, force: true }) ?? { written: 0, off: true } : null;
            const tl = timelineFor(store, records, chatKey);
            const list = (store.episodesOf?.(chatKey) ?? []).map(e => ({ id: e.id, from: e.from_pos, to: e.to_pos, when: timelineLabel(tl, e.from_pos), place: e.place, present: e.present, text: e.text, edited: !!e.edited }));
            return { episodes: list, total: store.currentMessages(chatKey).length, ...(ran ? { ran } : {}) };
        },
        'POST /v1/episode-edit': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            const id = Number(b.id);
            if (!Number.isInteger(id)) bad('id invalid');
            const ok = store.editEpisode(store.requireChat(chatKey).story_id, id, str(b.text, 'text', { max: 1200 }));
            if (!ok) bad('no such episode');
            return { ok: true };
        },
        // 剧情日期的小标签（N-265）：每条都有——日期、从哪天算的第几天、时段、当天天气；拿不准的、用户点过的另标。只是界面装饰，扩展挂在消息名字旁边。
        'POST /v1/time-watch': async b => {
            const chatKey = str(b.chatKey, 'chatKey');
            const current = () => timeStateFor(store, records, chatKey);
            if (b.version === current().version && (b.status == null || b.status === current().status)) await new Promise(resolve => {
                const listeners = timeListeners.get(chatKey) ?? new Set(); timeListeners.set(chatKey, listeners);
                let timer;
                const done = () => { clearTimeout(timer); listeners.delete(done); if (!listeners.size) timeListeners.delete(chatKey); resolve(); };
                listeners.add(done);
                const configured = Math.max(0, Number(settings().assemblyBudget?.budgetMs || settings().assemblyBudget?.timeoutMs) || 0);
                const requestBudget = Number(b.budgetMs);
                timer = setTimeout(done, Number.isFinite(requestBudget) && requestBudget > 0 ? Math.min(configured, requestBudget / 2) : configured);
            });
            return current();
        },
        'POST /v1/timeline': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            const seenTimeline = timelineFor(store, records, chatKey, store.currentMessages(chatKey), { seen: true });
            // 尺度（章程 G2）：扩展改日期的那个小窗按这一局的单位和时段写（"从这条起算新的一年"、时段选春夏秋冬）
            return { chatKey, baseDay: dayNumber(seenTimeline.start, 0), rows: seenTimeline.rows.map(r => ({ ...r, ordinal: dayNumber(seenTimeline.start, r.day), previousDay: seenTimeline.dayOf(r.pos - 1), firmDay: seenTimeline.firmDayOf(r.pos) })), time: timeStateFor(store, records, chatKey), labels: labelsOf(seenTimeline, seenTimeline.start, { seed: seenTimeline.seed, notes: store.stateNotesOf?.(chatKey) ?? [] }), today: seenTimeline.today, hasDate: !!seenTimeline.start?.日期, since: sinceWord(seenTimeline.start),
                scale: { unit: seenTimeline.scale.unit, word: seenTimeline.scale.word, ord: seenTimeline.scale.ord, parts: [...seenTimeline.scale.parts] } };
        },
        'POST /v1/boards': b => measure('compose', () => {
            const chatKey = str(b.chatKey, 'chatKey');
            const all = store.currentMessages(chatKey);
            const from = Number.isInteger(Number(b.from)) ? Math.max(0, Number(b.from)) : Math.max(0, all.length - 20);
            const to = Number.isInteger(Number(b.to)) ? Math.min(all.length, Number(b.to)) : all.length;
            const tl = timelineFor(store, records, chatKey, all);
            return { boards: all.slice(from, to).map(message => {
                const board = boardFor(store, records, chatKey, { anchor: `${message.pos + 1}:${message.fp}`, timeline: tl });
                return { pos: message.pos, fp: message.fp, place: board.camera.place, from: board.camera.from, home: board.camera.home,
                    people: board.people.map(person => {
                        const call = message.callContext?.calls.find(c => c.avatar === person.avatar);
                        return { name: person.name, avatar: person.avatar, status: person.status, way: person.way, ...(call && { call }) };
                    }),
                    identityWarnings: board.identityWarnings,
                    sourceVersion: board.sourceVersion,
                    time: { day: board.time.day, part: board.time.part } };
            }) };
        }),
        // ST 世界书谁知道（§5.4、N-252）：entries＝扩展这回加载到、后台还没见过的条目（带内容）；set＝玩家改的 [{key, all, who}]。
        // 回给扩展每条的判断（按内容指纹认），扩展据此把开口的人不该知道的条目拿掉。
        'POST /v1/lore': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            const storyId = setupKeyFor(store, chatKey);
            if (Array.isArray(b.entries)) {
                const entries = b.entries.slice(0, 2000).filter(e => e && typeof e.key === 'string' && typeof e.hash === 'string')
                    .map(e => ({ key: e.key.slice(0, 300), hash: e.hash.slice(0, 64), world: str(e.world ?? '', 'world', { optional: true, max: 300 }), title: String(e.title ?? '').slice(0, 300), text: String(e.text ?? '').slice(0, 20000) }));
                // judge=false：只是让后台认得这几条（记账的【已知的】要用），没开"按开口的人筛"就不花钱判谁知道
                if (store.seeLore(storyId, entries) && b.judge !== false) settings().lore?.run?.({ chatKey }).catch(() => {});
            }
            if (Array.isArray(b.set)) for (const x of b.set) {
                if (!x || typeof x.key !== 'string') continue;
                const who = Array.isArray(x.who) ? x.who.filter(n => typeof n === 'string' && n.trim()).map(n => n.trim().slice(0, 60)) : [];
                store.setLore(storyId, x.key, x.all || !who.length ? { all: true, who: [] } : { all: false, who, why: '玩家定的' }, 'user');
            }
            const rows = store.loreOf(storyId);
            return { verdicts: Object.fromEntries(rows.filter(r => r.verdict).map(r => [r.key, { hash: r.hash, all: r.verdict.all !== false, who: r.verdict.who ?? [], source: r.source }])),
                rows: rows.map(({ text, ...r }) => r), pending: rows.filter(r => !r.verdict).length };
        },
        // 补认约定（N-268）：早先记下的打算、答应补上约定那一格；run 为真才调模型，不然只给预览（几条、大概多少钱）。
        'POST /v1/promises-recheck': async b => {
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            const fn = settings().recheckPromises;
            if (!fn) bad('recheck unavailable');
            return fn({ chatKey, run: b.run === true });
        },
        // 跟后台说话（N-104）：text＝说一句（后台调模型，好了再来取）；apply＝{turn, i, skip} 记或不记一条提议；clear＝清空；什么都不带＝看现在的。
        'POST /v1/talk': async b => {
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            const talk = settings().talk;
            if (!talk) bad('talk unavailable');
            if (b.clear) return talk.clear(chatKey);
            if (b.apply && typeof b.apply === 'object') return talk.apply(chatKey, { turn: Number(b.apply.turn), i: Number(b.apply.i), skip: !!b.apply.skip });
            if (typeof b.text === 'string' && b.text.trim()) talk.send(chatKey, str(b.text, 'text', { max: 2000 }).trim());
            return talk.view(chatKey);
        },
        // /账：查已经确立的事（程序查，不调模型；不给幕后的菜单）。
        'POST /v1/ask': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            const q = str(b.q, 'q', { optional: true, max: 500 }) ?? '';
            const s = storyContext(store, allRecords(records, chatKey), chatKey);
            const line = r => `${s.when(r)} · ${r.holder_name ?? r.holder}：${r.text}（第 ${r.pos} 条）`;
            let clock = null;
            try { clock = clockFor(store, records, chatKey); } catch {}
            const lines = [`现在是剧情${s.ts.nth(s.today + 1)}（从这个窗口开头算）${clock?.now ? `：${clock.now}` : ''}${clock?.weather ? `；${s.ts.this}的天气：${clock.weather}` : ''}，共 ${s.lastPos + 1} 条消息。`];
            if (q.trim()) {
                const hits = rankByOverlap(s.visible.filter(r => r.type !== '时间'), q, { textToo: true }).slice(0, 12).map(x => x.r).sort((a, c) => a.pos - c.pos);
                lines.push(hits.length ? '跟这个有关的记录：' : '没找到跟这个有关的记录。', ...hits.map(r => `· ${line(r)}`));
            } else {
                const open = s.visible.filter(r => r.type === '想法' && s.openIdeaIds.has(r.id)).slice(-12);
                if (open.length) lines.push('还开着的想法：', ...open.map(r => `· ${line(r)}`));
                const away = s.people();
                if (away.length) lines.push('不在场、有事挂着的人：', ...away.map(p => `· ${p.person}（${p.role}，${s.closenessOf(p.person).level}）${p.lastPos < 0 ? '还没出场' : `上次露面${s.when({ pos: p.lastPos })}`}`));
            }
            const table = withPack(chatKey).economy.table;
            if (!q.trim() || talksMoney(q, table)) {
                const identity = { roster: s.roster.map(e => e.name), cast: s.roster, relation: normalizeRelations(store.relationsOf?.(setupKeyOfChat(store, s.chat))), history: store.historyOf?.(chatKey) };
                const left = balances(s.visible, { start: store.setupOf?.(setupKeyOfChat(store, s.chat))?.data?.钱 ?? [], people: [s.userName], messages: s.messages, ...identity }).map(x => balanceText(x, table?.currency ?? '')).filter(Boolean);
                if (left.length) lines.push('手上的钱（按记下的进出算）：', ...left.map(l => `· ${l}`));
                lines.push(...moneyLines(buildLedger(s.visible, { named: namedParties(s.roster, s.userName), messages: s.messages, ...identity }), { name: '账上', when: s.when, currency: table?.currency ?? '', max: 10, ...identity }));
            }
            return { lines };
        },
        // 各环节的钥匙和模型（D-106）：看；存钥匙、删钥匙；换某个环节的钥匙、型号、单价、思考档；恢复成跟着原配置。钥匙本身从不回给浏览器。
        'POST /v1/stages': b => {
            const s = settings().stages;
            if (!s) bad('stages_unavailable');
            const view = value => ({ ...value, groups: MODEL_GROUPS, advisorEnabled: settings().tuning?.view().controls?.advisorEnabled ?? false });
            if (b.saveKey) return view(s.saveKey({ name: b.saveKey.name, baseUrl: b.saveKey.baseUrl, apiKey: b.saveKey.apiKey ?? null }));
            if (b.useKey !== undefined) return view(s.useKey({ name: str(b.useKey?.name, 'name', { max: 40 }), id: str(b.useKey?.id, 'id', { max: 12 }) }));
            if (b.removeKey && typeof b.removeKey === 'object') {
                const { name, id } = b.removeKey;
                return view(s.removeKey({ name: str(name, 'name', { max: 40 }), id: id === undefined ? id : str(id, 'id', { max: 12 }) }));
            }
            if (b.removeKey !== undefined) return view(s.removeKey(str(b.removeKey, 'removeKey', { max: 40 })));
            if (b.set) return view(s.setStage(str(b.set.id, 'id', { max: 40 }), b.set));
            if (b.reset !== undefined) return view(s.resetStage(str(b.reset, 'reset', { max: 40 })));
            return view(s.view());
        },
        // 只有一把钥匙时：它调得了推荐的型号吗（拉型号列表比一比，不花钱）；调不了的几格一键换成同一个它调得了的
        'POST /v1/stages-fit': async b => {
            const s = settings().stages;
            if (!s) bad('stages_unavailable');
            if (b.useModel !== undefined) return s.useModel(str(b.useModel, 'useModel', { max: 200 }));
            return s.fit();
        },
        // 某把钥匙（或某个环节此刻那把）在那个地址上能用哪些型号
        'POST /v1/stage-models': async b => {
            const s = settings().stages;
            if (!s) bad('stages_unavailable');
            return s.models({ stage: str(b.stage, 'stage', { optional: true, max: 40 }), key: str(b.key, 'key', { optional: true, max: 40 }), refresh: b.refresh === true });
        },
        'POST /v1/stage-test': b => {
            const s = settings().stages;
            if (!s) bad('stages_unavailable');
            return s.test({
                stage: str(b.stage, 'stage', { optional: true, max: 40 }), key: str(b.key, 'key', { optional: true, max: 40 }),
                model: str(b.model, 'model', { optional: true, max: 200 }), keyIndex: b.keyIndex ?? null,
                keyId: str(b.keyId, 'keyId', { optional: true, max: 12 }),
            });
        },
        // 测这一环节此刻的型号经这条线传不传得过去思考档（真调一两次极短的，几分钱）
        'POST /v1/stage-probe': async b => {
            const s = settings().stages;
            if (!s) bad('stages_unavailable');
            return s.probe(str(b.stage, 'stage', { max: 40 }));
        },
        // 跟着正本（D-117）：check＝看有没有新版本（会先拉一下正本）；apply＝更新并重启后台。开发副本（没带 --follow）答 release: false。
        'POST /v1/update': async b => {
            const r = settings().release;
            if (!r) return { release: false, head: settings().code?.slice(0, 7) ?? null };
            return { release: true, ...(b.apply === true ? await r.apply() : await r.check()) };
        },
        // 调参（面板"设置 → 调参"）：看此刻各项的值；set＝改一项（reset: true＝恢复默认）。只收 core/tuning.mjs 那张表里的项。
        'POST /v1/tuning': b => {
            const t = settings().tuning;
            if (!t) bad('tuning_unavailable');
            if (b.set !== undefined) { const view = t.set(str(b.set, 'set', { max: 80 }), b.reset === true ? undefined : b.value); settings().refreshPlanPackets?.(); return view; }
            return t.view();
        },
        // 这一局的素材包（D-104）：看有哪些、这一局用哪个；set＝选一个（空＝不用包）。
        'POST /v1/pack': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            const chat = store.requireChat(chatKey);
            const packs = settings().listPacks?.() ?? [];
            if (b.set !== undefined) {
                const name = typeof b.set === 'string' ? b.set.trim() : '';
                if (name && !packs.includes(name)) bad('没有这个素材包');
                store.setMeta(`pack:${setupKeyOfChat(store, chat)}`, name || null);
            }
            return { packs, pack: store.getMeta(`pack:${setupKeyOfChat(store, chat)}`) || null };
        },
        // 规划：看状态；request＝现在就叫规划者；reveal＝看幕后菜单（会剧透）。
        'POST /v1/plan-persona': b => {
            const chatKey = str(b.chatKey, 'chatKey'); store.requireChat(chatKey);
            if (b.confirm === true) {
                // 当前名字未知时允许面板把正在核对的名字一起交来；已知时不接受旧弹窗盖掉新名字。
                if (!planPersonaOf(store, chatKey).current && b.name) store.setMeta(`persona:${chatKey}`, JSON.stringify({ name: str(b.name, 'name', { max: 200 }).trim(), text: '', at: new Date().toISOString() }));
                const wait = confirmPlanPersona(store, chatKey, b.name ?? null);
                if (wait && !playStop(store, chatKey)) settings().planner?.resumePersona?.(wait);
            }
            return { ...planPersonaOf(store, chatKey), awaitingPersona: awaitingPlanPersona(store, chatKey) };
        },
        'POST /v1/plan-attempt': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            return store.planAttemptText(chatKey, str(b.attemptId, 'attemptId')) ?? bad('没有这次规划尝试');
        },
        'POST /v1/plan-repair': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            const stopped = playStop(store, chatKey); if (stopped) return stopped;
            const candidate = store.planRepairCandidate(chatKey), repair = settings().planner?.repair;
            if (!candidate || !repair) bad('没有可修格式的规划');
            if (store.activePlanAttempt(chatKey, candidate.planId)) bad('正在重新规划');
            void repair(chatKey, { source: 'panel-repair' }).catch(() => {}); // 结果落在尝试记录，页面沿用规划状态轮询。
            return { started: true };
        },
        'POST /v1/plan': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            const planner = settings().planner;
            if (b.abandon === true) {
                if (b.reroll || b.request) bad('放弃和新请求不能同时提交');
                const id = Number(b.planId), packets = store.pendingHandoffs().filter(h => h.kind === 'plan' && h.key === String(id));
                store.abandonPlan(chatKey, id, 'panel-abandon');
                for (const h of packets) { if (handoffs?.drop) handoffs.drop(h.id, 'plan_abandoned'); else store.closeHandoff(h.id, 'dropped', { reason: 'plan_abandoned' }); }
            }
            const stopped = playStop(store, chatKey);
            if ((b.request || b.reroll) && stopped) return { ...stopped, message: stopped.reason + '，规划已停' };
            // provider: 'queue'：这一次只出外援包、不调 API（本机工具把写好的规划交回来用；转发插件不传这个）
            if (b.reroll && !planner) bad('规划目前关闭');
            if (b.reroll && planner) requestPlanNow(store, records, chatKey, planner, { reason: 'reroll', source: ['behind-reroll','pending-reroll'].includes(b.source) ? b.source : 'button' });
            if (!b.reroll && b.request && planner) requestPlanNow(store, records, chatKey, planner, { reason: 'user', entry: 'button', source: b.source === 'next-node' ? b.source : 'button', ...(b.provider === 'queue' ? { force: 'queue' } : {}) });
            const last = store.lastPlan(chatKey);
            const menu = store.menuOf(chatKey);
            const count = st => menu.filter(m => m.status === st).length;
            return {
                playMode: playModeOf(store,chatKey), playReason: playStop(store,chatKey)?.reason ?? '', planning: store.planningState(chatKey), awaitingPersona: playStop(store,chatKey) ? null : awaitingPlanPersona(store,chatKey),
                provider: planner?.provider ?? 'off', last: last ? { id: last.id, status: last.status, reason: last.reason, createdAt: last.created_at, readyAt: last.ready_at } : null,
                counts: { waiting: count('waiting'), pocket: count('pocket'), used: count('used'), sunk: count('sunk') + count('sunk_told'), void: count('void'), expired: count('expired') },
                ...(b.reveal ? (ready => ({ goal: ready?.goal ?? null, node: ready?.node ? JSON.parse(ready.node) : null, menu: menu.map(m => ({ ...m, planNumber: store.planNumber(m.plan_id, chatKey), currentPlan: m.plan_id === ready?.id })) }))(store.lastReadyPlan(chatKey)) : {}),
                ...(b.reveal ? { supply: supplyAtNow(store, records, chatKey, menu) } : {}),
                ...(b.reveal ? { requestEvidence: readRequestEvidence(store, records, chatKey,
                    { through: Number.isSafeInteger(b.through) ? b.through : Infinity }) } : {}),
                ...(b.pulse === true && records ? { pulse: pulsePanel(store, records, chatKey) } : {}),
            };
        },
        // 交回菜单（本机工具用；转发插件也会转过来（要先过 ST 登录））。
        'POST /v1/plan-submit': b => {
            const plan = store.planById(Number(b.id)) ?? bad('no such plan');
            const attempt = store.beginPlanAttempt(plan.id, { entry: 'handoff', model: 'window', briefChars: plan.brief?.length ?? 0 });
            if (!attempt) throw Object.assign(new Error(store.activePlanAttempt(plan.chat_key, plan.id) ? '正在重新规划' : 'plan_late：迟到作废'), { status: 409 });
            try {
            const { brief, responseBasis, version } = store.planDirectInput(plan.id);
            if (!responseBasis) store.requireLegacyPlanResponse(plan, records, through => {
                let basis;
                const planner = settings().planner;
                planBrief(store, records, plan.chat_key, { through, reason: plan.reason,
                    rerollOf: Number(store.getMeta(`replan_of:${plan.id}`)) || null,
                    budget: planner?.briefChars, factionNet: planner?.factionNet?.(plan.chat_key), sit: planner?.situation,
                    prices: planner?.prices?.(plan.chat_key), facts: planner?.facts?.(plan.chat_key),
                    onResponseBasis: value => { basis = value; } });
                return basis;
            });
            store.bindPlanAttemptInput(attempt, brief, responseBasis, null, version);
            store.requirePlanAttemptInput(attempt, records, brief);
            store.clearPlanRepair(plan.id);
            store.updatePlanAttempt(attempt, { stage: '解析', outputChars: typeof b.text === 'string' ? b.text.length : 0 });
            const chat = store.requireChat(plan.chat_key);
            const parsed = parsePlan(str(b.text, 'text', { max: 100000 }), { ...intimatePlanOptions(store, plan.chat_key, planRoster(store, setupKeyOfChat(store, chat), { chatKey: plan.chat_key })), sourceIds: verifiedPlanSourceIds(store, records, plan.chat_key, brief, responseBasis?.through ?? plan.anchor_pos) });
            if (!parsed.items.length) bad(`菜单一条都没过：${parsed.dropped.map(d => d.reason).join('；')}`);
            const anchors = withPack(plan.chat_key).world.anchors;
            const years = anchors ? (setup => planYearFlags(parsed, anchors, storyYear(setup), { setup }))(store.setupOf(setupKeyOfChat(store, chat))?.data).map(yearFlagText) : [];
            if (years.length) bad(`年份和年表对不上，改了再交：${years.join('；')}`);
            if (!store.ownsPlanAttempt(attempt)) throw Object.assign(new Error('plan_late：迟到作废'), { status: 409 });
            store.updatePlanAttempt(attempt, { stage: '落账' });
            const menu = store.submitPlan(plan.id, { ...parsed, raw: b.text }, { attempt, records, brief });
            addFaces(store, setupKeyOfChat(store, chat), parsed.faces);
            handoffs?.settle('plan', String(plan.id));
            // 只提醒、不退件的（章程 H5：头一格太密）和退了的一起回给交的人
            store.finishPlanAttempt(attempt);
            return { goal: parsed.goal, items: parsed.items.length, dropped: [...parsed.dropped, ...(parsed.warnings ?? []).map(reason => ({ reason, kept: true }))], menu };
            } catch (error) {
                const failure = planFailure(error);
                store.finishPlanAttempt(attempt, { status: failure === 'late' ? 'late' : 'failed', failure });
                if (error.responseLate) settings().refreshPlanPackets?.(plan.id);
                throw error;
            }
        },
        // 问参谋（本机工具用；转发插件也会转过来（要先过 ST 登录））：规划者碰到原作／世界层面的问题时。备忘是候选，不是事实。
        'POST /v1/advise': async b => {
            if (!advisor) bad('参谋没接上');
            const plan = b.planId != null ? store.planById(Number(b.planId)) ?? bad('no such plan') : null;
            const chatKey = plan?.chat_key ?? (b.chatKey ? str(b.chatKey, 'chatKey') : null);
            // 这一局的开局单（原则、走向、前史）自动当本局前提带上，问的人只补眼下这一问的前提。
            const setup = chatKey ? store.setupOf(setupKeyFor(store, chatKey))?.data : null;
            const context = [advisorContext(setup), b.context ? str(b.context, 'context', { max: 4000 }) : ''].filter(Boolean).join('\n');
            const roster = chatKey ? store.getCast(setupKeyFor(store, chatKey)).map(e => e.name) : [];
            return advisor.ask({ question: str(b.question, 'question', { max: 2000 }), context, chatKey, roster, year: storyYear(setup) });
        },
        'POST /v1/setup-split': async b => {
            const chat = store.requireChat(str(b.chatKey, 'chatKey'));
            const source = str(b.source, 'source', { max: 100000 });
            const info = settings().setupSplit ?? {};
            if (!setupMaker || info.ready === false) bad('要先配开局单那档的模型');
            if (!source.trim()) bad('其他还是空的');
            if (b.estimate === true) {
                const calls = Math.max(1, splitSource(source).length);
                const usd = Number.isFinite(info.priceInPerM) && Number.isFinite(info.priceOutPerM) ? calls * ((source.length * 2 + 1500) / 1.5 * info.priceInPerM + 16000 * info.priceOutPerM) / 1e6 : null;
                return { model: info.model ?? '开局单那档', calls, usd };
            }
            if (b.confirm !== true) bad('先确认分格费用');
            try {
                const parsed = await setupMaker({ source, names: setupNames(setupKeyOfChat(store, chat)), chatKey: chat.key });
                const data = parsed.data;
                const extra = Object.fromEntries(['原则', '口径', '走向', '意向'].map(k => [k, data[k] ?? []]));
                extra.储备线 = (data.储备线 ?? []).filter(x => x.可选 !== false);
                return { ok: true, data, rows: formRows(data).map(row => ({ ...row, warning: [...(data.开场状态 ?? []), ...(data.生活现状 ?? []), ...(data.钱 ?? [])].some(x => x.ok === false && x.谁 === row.谁 && (x.是 === row.是 || String(x.多少) === row.是)) })), extra, extraText: Object.entries(extra).filter(([, rows]) => rows.length).map(([key, rows]) => key + '：\n' + rows.map(x => (x.ok === false ? '⚠ ' : '') + Object.entries(x).filter(([k]) => k !== 'ok').map(([, v]) => Array.isArray(v) ? v.join('、') : String(v)).filter(Boolean).join(' ｜ ')).join('\n')).join('\n\n'), unchecked: parsed.unchecked };
            } catch { return { ok: false, error: '没拆成，稍后再试；已发生的模型费用不会退回。' }; }
        },
        // 开局单：看；source＝贴一整段让后台分格（后台跑，隔一会儿再来看）；text＝改过的全文（confirm＝确认生效）；discard＝丢掉草稿。
        'POST /v1/setup': b => {
            const chat = store.requireChat(str(b.chatKey, 'chatKey'));
            const storyId = setupKeyOfChat(store, chat);
            let receipt = null;
            const view = () => {
                const c = store.setupOf(storyId), d = store.setupDraft(storyId);
                const checked = data => checkIntimate(data, { names: setupNames(storyId) });
                // 填表时"人物开场状态"那几行的初值：和表交上来时并进的是同一份（有草稿就是草稿）
                const base = checked(d?.status === 'draft' ? d.data : c?.data);
                return {
                    ready: !!setupMaker, receipt, ...(receipt ? { openingAbsent: openingAbsent(chat) } : {}),
                    intimateWarnings: intimateRows(base).filter(x => x.error).map(x => `${x.谁.join('、')}：${x.error}`),
                    confirmed: c ? { text: toText(checked(c.data)), at: c.created_at, data: checked(c.data) } : null,
                    draft: d ? { status: d.status, text: d.data ? toText(checked(d.data)) : null, unchecked: d.unchecked.length, error: d.error, at: d.updated_at } : null,
                    rows: formRows(base), formData: base, unshown: formUnshown(base), splitReady: !!setupMaker && settings().setupSplit?.ready !== false,
                    intimate: base?.亲密线 ?? [], names: setupNames(storyId), content: { tier: contentView(chat.key).tier },
                    // 填表时预先填上的（章程 K1）：全剧情必要角色（原则里那条读回的名字）、主角团
                    mustCast: mustCastOf(base), crew: base?.主角团 ?? [],
                };
            };
            if (b.source != null) {
                if (!setupMaker) bad('开局单分格没接上');
                if (['working', 'handoff'].includes(store.setupDraft(storyId)?.status)) return view();
                const source = str(b.source, 'source', { max: 100000 });
                if (source.trim().length < 20) bad('贴的内容太短');
                startDraft(chat, source);
            } else if (b.form && typeof b.form === 'object') {
                // 表格填的（开局单设计稿 §四）：并进现有那份；确认时基调和类别必填
                const missing = formMissing(b.form);
                if (b.confirm === true && missing.length) bad(`还没填：${missing.join('、')}`);
                const base = store.setupDraft(storyId)?.status === 'draft' ? store.setupDraft(storyId).data : store.setupOf(storyId)?.data;
                const data = checkIntimate(formMerge(base, b.form), { names: setupNames(storyId) });
                if (b.confirm === true) { confirmSetupPersona(chat.key, b.planPersona); store.confirmSetup({ storyId, data }); keysFor(storyId, chat.key); seedOpening(chat.key); draftRelations(chat, b.relationCards); receipt = receiptLines(data); } else store.saveSetupDraft({ storyId, data });
            } else if (b.draft != null) {
                // 别处分好的（测试期中转卡住时由 Claude 子代理分）：同样逐条核对原文，进草稿等用户核对。
                const d = store.setupDraft(storyId);
                if (!d?.source) bad('先贴一段');
                const parsed = parseSetup(str(b.draft, 'draft', { max: 300000 }), { source: d.source, names: setupNames(storyId) });
                store.finishSetup(d.status === 'working' ? store.startSetup({ storyId, source: d.source }) : d.id, parsed);
                handoffs?.settle('setup', String(d.id));
            } else if (b.text != null) {
                const data = fromText(str(b.text, 'text', { max: 200000 }), { names: setupNames(storyId) });
                if (b.confirm === true) { confirmSetupPersona(chat.key, b.planPersona); store.confirmSetup({ storyId, data }); keysFor(storyId, chat.key); seedOpening(chat.key); draftRelations(chat, b.relationCards); receipt = receiptLines(data); } else store.saveSetupDraft({ storyId, data });
            } else if (b.discard === true) store.discardSetupDraft(storyId);
            else if (b.keys === true) keysFor(storyId, chat.key);
            return view();
        },
        // 上传的剧情素材（materials.mjs）：files＝[{name, text}] 传上来（后台看一眼提用法）；use＝{name, kind} 照这个用法处理；remove＝删。
        'POST /v1/material': b => {
            const chat = store.requireChat(str(b.chatKey, 'chatKey'));
            const m = settings().materials;
            if (!m) bad('materials unavailable');
            let started = null;
            if (Array.isArray(b.files) && b.files.length) {
                m.add(chat.story_id, b.files.slice(0, 20).map(f => ({ name: String(f?.name ?? ''), text: String(f?.text ?? '') })));
                m.look({ chatKey: chat.key }).catch(() => {});
            } else if (b.use && typeof b.use === 'object') {
                const name = str(b.use.name, 'name', { max: 200 }), kind = str(b.use.kind, 'kind', { max: 20 });
                const item = m.list(chat.story_id).find(x => x.name === name) ?? bad('没有这份素材');
                if (kind === '开局单') {
                    if (!setupMaker) bad('开局单分格没接上');
                    if (['working', 'handoff'].includes(store.setupDraft(setupKeyOfChat(store, chat))?.status)) bad('开局单还在分上一份，等它好了再来');
                    startDraft(chat, m.text(chat.story_id, name).slice(0, 100000));
                    m.update(chat.story_id, name, { kind, status: 'applied' });
                    started = 'setup';
                } else if (kind === '关系表') {
                    if (item.status === 'drafted' && item.draft) return { items: m.list(chat.story_id), draft: item.draft };
                    m.update(chat.story_id, name, { kind, status: 'working', error: null });
                    m.relations({ chatKey: chat.key, name }).catch(() => {});
                    started = 'relations';
                } else if (kind === '参考资料') m.update(chat.story_id, name, { kind, status: 'applied', where: '参考' });
                else bad('kind invalid');
            } else if (typeof b.done === 'string') m.update(chat.story_id, b.done, { status: 'applied' });
            else if (typeof b.remove === 'string') m.remove(chat.story_id, b.remove);
            return { items: m.list(chat.story_id).map(({ draft, ...x }) => ({ ...x, hasDraft: !!draft })), started };
        },
        // 局预设（收口计划第 5 件）：看有哪些；save＝把这一局存成一份；apply＝套到这一局（套之前原来的样子另存一份）；
        // remove＝删；export＝拿整份（面板导出成文件）；import＝导入整份（别的副本导出来的）。
        'POST /v1/preset': b => {
            const p = settings().presets;
            if (!p) bad('presets_unavailable');
            if (b.remove !== undefined) { p.remove(str(b.remove, 'remove', { max: 80 })); return { presets: p.list() }; }
            if (b.export !== undefined) { const one = p.get(str(b.export, 'export', { max: 80 })); if (!one) bad('没有这份预设'); return { preset: one }; }
            if (b.import !== undefined) {
                if (!b.import || typeof b.import !== 'object') bad('import invalid');
                return { saved: p.put(b.import), presets: p.list() };
            }
            const chat = b.chatKey ? store.requireChat(str(b.chatKey, 'chatKey')) : null;
            if (b.save !== undefined) {
                if (!chat) bad('chatKey required');
                const s = snapshot(store, setupKeyOfChat(store, chat), { progressKey: progressKeyOfChat(store, chat), name: str(b.save, 'save', { max: 80 }), includeGrownFaces: b.includeGrownFaces === true });
                if (!s.setup && !s.cast.length && !s.relations) bad('这一局还没有开局单、名册、关系表，没什么可存的');
                return { saved: p.put(s), presets: p.list() };
            }
            if (b.apply !== undefined) {
                if (!chat) bad('chatKey required');
                const one = p.get(str(b.apply, 'apply', { max: 80 }));
                if (!one) bad('没有这份预设');
                p.backup(snapshot(store, setupKeyOfChat(store, chat), { name: `套用前-${chat.story_id}`, progressKey: progressKeyOfChat(store, chat) }));
                const applied = applyPreset(store, setupKeyOfChat(store, chat), one, { progressKey: progressKeyOfChat(store, chat), chatKey: chat.key });
                if (one.pack && !(settings().listPacks?.() ?? []).includes(one.pack)) applied.warnings = [...(applied.warnings ?? []), `素材包 ${one.pack} 还没导入，点'导入素材包'`];
                store.setMeta(`roster_listed:${setupKeyOfChat(store, chat)}`, '1');
                // 前史还没配检索词的（预设是没配完就存的）补一次
                if (one.setup?.前史?.some(x => !x.keys?.length)) keysFor(setupKeyOfChat(store, chat), chat.key);
                return { applied, presets: p.list(), openingAbsent: openingAbsent(chat) };
            }
            return { presets: p.list() };
        },
        // 三种来源汇入现有预览／导入：新素材进数据目录，卡书预设交给扩展往 ST 导。
        'POST /v1/material-pack-upload': b => materialSources().upload(b),
        'POST /v1/material-pack-git': async b => materialSources().pull(httpsPackUrl(str(b.url, 'url', { max: 2000 }))),
        'POST /v1/material-pack': b => {
            const chat = store.requireChat(str(b.chatKey, 'chatKey'));
            const source = materialPackSource(str(b.path, 'path', { max: 500 }), materialSources().root);
            const options = findMaterialPacks(source);
            if (options.length > 1) {
                if (b.go === true) bad('请先选择一份素材包');
                return { choices: options.map(dir => ({ path: dir, name: path.relative(source, dir) })) };
            }
            const dir = options[0], name = path.basename(dir), checks = checkPack(dir);
            const packsDir = settings().packsDir?.();
            if (!packsDir) bad('没有素材包目录');
            const exists = fs.existsSync(path.join(packsDir, name));
            const r = { name, path: dir, checks, exists };
            if (b.go === true) {
                if (exists && b.overwrite !== true) return { ...r, needsOverwrite: true };
                r.installed = installPack(dir, packsDir, { overwrite: b.overwrite === true });
                if (!store.getMeta(`pack:${setupKeyOfChat(store, chat)}`) || b.use === true) store.setMeta(`pack:${setupKeyOfChat(store, chat)}`, name);
                r.packs = settings().listPacks?.() ?? [];
                r.pack = store.getMeta(`pack:${setupKeyOfChat(store, chat)}`) || null;
            }
            return r;
        },
        'POST /v1/opening-pack-upload': b => sources().upload(b),
        'POST /v1/opening-pack-git': async b => sources().pull(httpsPackUrl(str(b.url, 'url', { max: 2000 }))),
        'POST /v1/opening-pack': b => {
            const p = str(b.path, 'path', { max: 500 });
            const go = b.go === true;
            const options = findOpeningPacks(p);
            if (options.length > 1) {
                if (go) bad('请先选择一份开局包');
                return { choices: options.map(dir => ({ path: dir, name: path.relative(p, dir) })) };
            }
            const root = options[0];
            const managed = settings().backupsDir ? sources().root : null;
            const inManaged = managed && (path.resolve(root) === managed || path.resolve(root).startsWith(managed + path.sep));
            const boundary = inManaged ? path.join(managed, path.relative(managed, path.resolve(root)).split(path.sep)[0]) : null;
            const r = readOpeningPack(root, { full: go, ...(boundary ? { boundary } : {}) });
            if (go && r.pack) r.pack.installed = installPack(r.pack.dir, settings().packsDir?.() ?? null, { overwrite: b.overwrite === true });
            // 扩展要覆盖 ST 里的同名卡、书：先备份原件
            if (go && b.backup && typeof b.backup === 'object') r.backedUp = backupStFiles(settings().stRoot ?? null, settings().backupsDir ?? null, { cards: strings(b.backup.cards, 200, 300), books: strings(b.backup.books, 50, 300) });
            return r;
        },
        'POST /v1/relations-redraft': b => {
            const chatKey = str(b.chatKey, 'chatKey'), service = settings().relationsDrafts;
            if (!service) bad('关系表起草没接上');
            const cards = Array.isArray(b.relationCards) ? b.relationCards : [];
            const estimate = service.estimate({ chatKey, cards });
            if (b.confirm !== true) return { estimate };
            void service.start({ chatKey, cards, restart: true }).catch(() => {});
            return { draft: service.view(setupKeyFor(store, chatKey)) };
        },
        // 人物关系表（按局存）：看；text＝面板里改过的全文；data＝整份导入（本机工具用）。
        'POST /v1/relations': b => {
            const chat = store.requireChat(str(b.chatKey, 'chatKey'));
            const drafts = settings().relationsDrafts;
            if (b.draftId && (drafts?.view(setupKeyOfChat(store, chat))?.id !== b.draftId || store.relationsOf(setupKeyOfChat(store, chat))?.人?.length)) bad('关系表或草稿变了，请重新打开核对');
            if (b.text != null) store.putRelations(setupKeyOfChat(store, chat), relationsFromText(str(b.text, 'text', { max: 300000 })));
            else if (b.data != null) store.putRelations(setupKeyOfChat(store, chat), normalizeRelations(b.data), { by: 'import' });
            if (b.text != null || b.data != null) drafts?.clear(setupKeyOfChat(store, chat));
            const data = store.relationsOf(setupKeyOfChat(store, chat));
            const d = data ? normalizeRelations(data) : null;
            const now = d && records ? currentLines(relationsNow(store, chat.key, d, records.visible(chat.key), store.getCast(setupKeyOfChat(store, chat)).map(e => e.name))) : [];
            return { text: d ? relationsText(d) : null, people: d?.人.length ?? 0, unsure: d?.人.filter(p => p.待核.length || /待定/.test(p.能用)).map(p => p.名) ?? [], now, ...(drafts ? { draft: drafts.view(chat.story_id) } : {}) };
        },
        // 打开窗口时问一声：用户是不是离开很久刚回来。是就记下这次离开、开始推各人这些天（后台跑），并说由谁先开口。
        // 再问一次拿推演的进度（working｜ready｜failed）。离开记在离开前最后那条上：那之后已经有新消息了，就不算"刚回来"。
        // 去复读：他刚说完的这条里和前几条重样的说法换成新的（core/fresh.mjs）。没开就原样返回。
        'POST /v1/fresh-config': b => {
            const cfg = settings().fresh;
            if (!cfg?.dir) bad('fresh_unavailable');
            const lib = voiceLibrary(cfg.dir);
            const cast = b.chatKey ? store.getCast(setupKeyFor(store, str(b.chatKey, 'chatKey'))).filter(e => inUse(e) && e.avatar && !e.avatar.startsWith('face:')) : [];
            let warning = '';
            if (b.action) {
                const actor = cast.find(e => e.avatar === b.avatar);
                if (!actor) bad('只能选这一局名册里有卡的人');
                if (cast.filter(e => voiceName(e.name).toLowerCase() === voiceName(actor.name).toLowerCase()).length !== 1) bad('同名口吻无法区分，请先核对名册');
                try {
                    if (b.action === 'save') warning = lib.write(actor.name, str(b.text, 'text', { max: 500000 })).warning;
                    else if (b.action === 'remove') lib.remove(actor.name);
                    else if (b.action === 'read') return { text: lib.read(actor.name) };
                    else bad('没有这个口吻操作');
                } catch (e) { bad(e.message); }
            }
            return { enabled: !!cfg.enabled, dropEchoes: cfg.dropEchoes !== false, guidance: VOICE_GUIDANCE, warning,
                cast: cast.map(e => { let text = ''; try { text = lib.read(e.name); } catch {} return { avatar: e.avatar, name: e.name, bound: !!text.trim(), chars: [...text].length }; }) };
        },
        'POST /v1/fresh': async b => {
            const chatKey = str(b.chatKey, 'chatKey'), speaker = str(b.speaker, 'speaker');
            const text = typeof b.text === 'string' ? b.text.slice(0, 20000) : bad('text');
            store.requireChat(chatKey);
            const fresh = settings?.().fresh;
            // lore：生成这条时酒馆真触发的世界书（"书|uid"），核对硬事实用（N-279）
            const lore = Array.isArray(b.lore) ? b.lore.filter(k => typeof k === 'string' && k.length <= 300).slice(0, 60) : null;
            return fresh?.run ? fresh.run({ chatKey, speaker, text, before: typeof b.before === 'string' ? b.before : null, lore }) : { text, changes: [] };
        },
        'POST /v1/return': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            const absence = settings().absence ?? {};
            if (playStop(store,chatKey)) { noteAbsence(store,chatKey,absence); return {away:false,...playStop(store,chatKey)}; }
            if (absenceModeOf(store, chatKey, absence) === 'pause') return { away: false };
            noteAbsence(store, chatKey, absence);
            const lastPos = store.currentMessages(chatKey).at(-1)?.pos;
            const latest = store.absences(chatKey).at(-1);
            if (!latest || latest.from_pos !== lastPos || latest.seen.length) return { away: false };
            if (!latest.story_status && absence.think) absence.think({ chatKey, absenceId: latest.id }).catch(() => {});
            return { away: true, id: latest.id, days: latest.days, status: store.absences(chatKey).at(-1).story_status ?? 'working', first: records ? firstToSpeak(store, records, chatKey) : null };
        },
        // 删回去对账亮出来的那几行：看过了收起（rewind.mjs）
        // 玩家的人设（用户 10/12，N-368；数据约定第 1 条）：扩展把 ST 里眼下这个窗口用的人设（名字＋描述原文）交来，规划攒简报时读它，
        // 好知道玩家的角色是什么脾气、喜欢什么。存 meta persona:<chatKey>；名字和描述都没变就不动（at 记的是最后一次变的时候）
        'POST /v1/persona': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            store.requireChat(chatKey);
            const name = str(b.name ?? '', 'name', { max: 200 }).trim();
            const text = str(b.text ?? '', 'text', { max: 64000 }).trim().slice(0, 4000);
            if (!name) return { ok: true, changed: false };
            let old = null;
            try { old = JSON.parse(store.getMeta(`persona:${chatKey}`) ?? 'null'); } catch {}
            if (old && old.name === name && old.text === text) return { ok: true, changed: false };
            store.setMeta(`persona:${chatKey}`, JSON.stringify({ name, text, at: new Date().toISOString() }));
            return { ok: true, changed: true };
        },
        'POST /v1/drift-clear': b => { const chatKey = str(b.chatKey, 'chatKey'); store.requireChat(chatKey); store.setMeta(`drift:${chatKey}`, null); return { ok: true }; },
        'POST /v1/status': b => {
            const chatKey = str(b.chatKey, 'chatKey');
            const extract = worker ? worker.plan({ chatKey }) : null;
            return { ...store.status({ chatKey }), playMode:playModeOf(store,chatKey), playReason:playStop(store,chatKey)?.reason ?? '', planning: store.planningState(chatKey), intimateStopped: intimateStopped(store, records, chatKey), secretNotice: JSON.parse(store.getMeta(`secret_notice:${chatKey}`) ?? 'null'), secretCheckReason: secretCandidates(store, chatKey, records).length ? settings().secretCheckReason ?? (!settings().planner ? '规划没开，暂不检测秘密是否漏了' : null) : null, extract, leaveUnjudged: settings?.().auto?.unjudged?.({ chatKey }) ?? 0, handoffs: handoffs?.list({ chatKey })?.pending?.length ?? 0, notice: JSON.parse(store.getMeta(`notice:${chatKey}`) ?? 'null'), drift: JSON.parse(store.getMeta(`drift:${chatKey}`) ?? 'null'), cut: settings?.().modelTally?.() ?? null, contactTrouble: contactTroubleOf(store, chatKey) };
        },
        // 外援队列面板：复制题目、贴回答案、再试 API、自动重试开关。列表和开关按窗口（N-441/D-260）。
        'POST /v1/handoff-ui': async b => {
            const chatKey = str(b.chatKey, 'chatKey', { optional: true });
            const actingKey = chatKey ?? str(b.sourceChatKey, 'sourceChatKey', { optional: true });   // T154i：处理包的窗（面板交回/放弃/再试带的是 chatKey 或 sourceChatKey）
            if (b.action === 'prompt' || b.action === 'submit') {
                try {
                    if (!handoffs) throw new Error('no_such_handoff');
                    if (b.action === 'submit') return { ok: true, result: await handoffs.submit(Number(b.id), str(b.text, 'text', { max: 500000 }), { chatKey: actingKey }) };
                    const h = store.handoffById(Number(b.id));
                    if (!h) throw new Error('no_such_handoff');
                    if (h.status !== 'pending') throw new Error('handoff_closed');
                    handoffs.own(h, actingKey);   // T154i：先校本窗归属（别窗/无归属抛 handoff_window_mismatch），不触发别窗的过期清理
                    const scoped = handoffs.list(actingKey != null ? { chatKey: actingKey } : {});
                    const listed = (Array.isArray(scoped) ? scoped : scoped.pending).find(x => x.id === h.id);
                    if (!listed) throw new Error('handoff_stale');
                    const prompt = renderPrompt(h);
                    return { id: h.id, kind: h.kind, title: listed.title, prompt, chars: prompt.length };
                } catch (e) {
                    const errors = {
                        no_json_array: '回答里没找到要的那种列表（JSON 数组）。让它只输出 JSON 再试。',
                        not_array: '回答里没找到要的那种列表（JSON 数组）。让它只输出 JSON 再试。',
                        setup_bad_json: '回答里的 JSON 有语法错误。让它只输出 JSON 再试。',
                        keys_bad_json: '回答里的 JSON 有语法错误。让它只输出 JSON 再试。',
                        model_bad_json: '回答里的 JSON 有语法错误。让它只输出 JSON 再试。',
                        messages_changed: '这件活已经不需要了（那几条消息改过、删过，或者已经做完）。',
                        handoff_stale: '这件活后来已经做完了或者不需要了（比如重新规划成功了），不用再交。',
                        handoff_closed: '这件活后来已经做完了或者不需要了（比如重新规划成功了），不用再交。',
                        no_such_handoff: '没有这一件。',
                        handoff_window_mismatch: '这份外援属于别的窗口，请切到那个窗口再处理。',
                    };
                    return { ok: false, error: e.message, why: errors[e.message] ?? `格式不对：${e.message}` };
                }
            }
            if (!handoffs) return { pending: [], others: [], auto: false };
            let retryResult = null;
            if (b.action === 'retry') {
                const h = store.handoffById(Number(b.id));
                if (h) { try { handoffs.own(h, actingKey); } catch (e) { return { ok: false, error: e.message, why: '这份外援属于别的窗口，请切到那个窗口再处理。' }; } }
                if (h?.kind === 'extract') {
                    const pendingMessages = worker?.plan({ chatKey: h.chat_key }).pendingMessages ?? 0;
                    retryResult = { ...await handoffs.retry(Number(b.id)), pendingMessages };
                }
                else handoffs.retry(Number(b.id)).catch(() => {});
            }
            let dropped = null;
            if (b.action === 'drop') {
                const id = Number(b.id), h = store.handoffById(id);
                if (h && h.status === 'pending') {
                    try { handoffs.own(h, actingKey); } catch (e) { return { ok: false, error: e.message, why: '这份外援属于别的窗口，请切到那个窗口再处理。' }; }
                    const rawPlanId = h.kind === 'plan' ? (h.payload?.meta?.planId ?? h.key) : null;
                    const planId = rawPlanId == null || rawPlanId === '' ? NaN : Number(rawPlanId);
                    if (Number.isInteger(planId) && planId > 0) {
                        // 正在跑的那份不放：整件都不收，等它跑完。
                        if (store.activePlanAttempt(h.chat_key, planId)) return { ok: false, why: '正在规划，等它跑完再放弃' };
                        // 规划外援的放弃走"幕后 → 放弃这次重抽"同一条路；那份已不挂着（不是该窗口最新、已不是 requested）时 abandon 失败不拦收外援。
                        let note;
                        try { store.abandonPlan(h.chat_key, planId, 'panel-abandon'); } catch (e) { note = e.message; }
                        for (const p of store.pendingHandoffs().filter(p => p.kind === 'plan' && p.key === String(planId))) handoffs.drop(p.id, 'plan_abandoned');
                        dropped = { ok: true, ...(note ? { note } : {}) };
                    } else {
                        handoffs.drop(id, 'panel_gave_up', { chatKey: actingKey });
                        dropped = { ok: true };
                    }
                }
            }
            if (b.action === 'auto' && chatKey) store.setMeta(`handoff_autoretry:${chatKey}`, b.on ? '1' : '0');
            const { pending } = chatKey ? (handoffs.list({ chatKey }) ?? { pending: [] }) : { pending: handoffs.list() };
            const withChars = h => ({ ...h, chars: renderPrompt(store.handoffById(h.id)).length });
            return {
                ...(dropped ?? {}),
                ...(retryResult ? { retryResult } : {}),
                pending: pending.map(({ file, ...h }) => withChars(h)),
                others: [],   // 面板不显示别的窗口的外援（T154i 第四十二封）
                auto: chatKey ? store.getMeta(`handoff_autoretry:${chatKey}`) === '1' : false,
            };
        },
        // 外援队列（本机工具用；转发插件也会转过来（要先过 ST 登录））：list 看等着的；submit 交回；drop 放弃（那一步以后照常再试）。
        'POST /v1/handoff': async b => {
            if (!handoffs) bad('外援队列没接上');
            if (b.action === 'submit') return { result: await handoffs.submit(Number(b.id), str(b.text, 'text', { max: 500000 })) };
            if (b.action === 'drop') return { dropped: handoffs.drop(Number(b.id), 'window_gave_up') };
            return { pending: handoffs.list() };
        },
    };
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        let size = 0; const chunks = [];
        req.on('data', chunk => {
            size += chunk.length;
            if (size > BODY_LIMIT) { reject(Object.assign(new Error('too_large'), { status: 413 })); req.destroy(); return; }
            chunks.push(chunk);
        });
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}

const globalRoutes = new Set([
    'health', 'timings', 'camera-card', 'stages', 'stages-fit', 'stage-models', 'stage-test', 'stage-probe', 'update', 'tuning',
    'material-pack-upload', 'material-pack-git', 'opening-pack-upload', 'opening-pack-git', 'opening-pack', 'sys-muted',
]);
const mismatch = () => { throw Object.assign(new Error('window-mismatch'), { status: 409 }); };
const windowId = value => typeof value === 'string' && value.trim() !== '';

export function dispatchRequest(store, routes, name, body, headers = {}) {
    const route = Object.hasOwn(routes, name) ? routes[name] : null;
    if (!route) throw Object.assign(new Error('not_found'), { status: 404 });
    const operation = name.split('/').at(-1);
    // 插件只转发 JSON；显式选键或按任务 ID 工作的本机工具另带来源头。
    const tool = headers['x-rpe-source'] === 'tool', window = body.window;
    if (operation === 'open' || operation === 'join') {
        if (!windowId(body.stChatId)) mismatch();
        if (Object.hasOwn(body, 'window')) {
            if (!window || typeof window !== 'object' || Array.isArray(window)
                || window.stChatId !== body.stChatId || window.groupId !== body.groupId
                || (body.groupId !== null && !windowId(body.groupId))) mismatch();
        } else if (!windowId(body.groupId) && !(tool && body.groupId == null)) mismatch();
        return route(body);
    }
    const key = body.chatKey ?? body.sourceChatKey;
    if (key != null && window?.groupId === false) mismatch();
    if (operation === 'absence' && body.mode !== undefined && body.chatKey == null) mismatch();
    const declaration = operation === 'declarations' || operation === 'declarations-save';
    const eventCorrection = operation === 'records' && Object.hasOwn(body, 'eventCorrection');
    if ((tool && !declaration && !eventCorrection) || globalRoutes.has(operation)) return route(body);
    if (operation === 'handoff' || operation === 'plan-submit' || (operation === 'advise' && body.planId != null)) mismatch();
    if (key == null && (
        (operation === 'preset' && body.apply === undefined && body.save === undefined)
        || operation === 'advise' || (operation === 'fresh-config' && !body.action)
        || (operation === 'absence' && body.mode === undefined)
    )) return route(body);
    // 面板可以选别窗的包，核对发起窗；包的状态和有效性仍由原处理器核对。
    if (operation === 'handoff-ui' && key == null) mismatch();
    const chat = store.requireChat(str(operation === 'handoff-ui' ? key : body.chatKey, 'chatKey'));
    if (!window || typeof window !== 'object' || Array.isArray(window) || typeof window.stChatId !== 'string' || !window.stChatId
        || window.stChatId !== chat.st_chat_id || window.groupId !== (chat.group_id || null)) mismatch();
    if (declaration && body.story !== chat.story_id && body.story !== setupKeyOfChat(store, chat)) mismatch();
    return route(body);
}

export function createServer(store, { log = () => {}, worker = null, records = null, assembler = null, keyMaker = null, advisor = null, setupMaker = null, keysMaker = null, handoffs = null, settings = () => ({}) } = {}) {
    const routes = createRoutes(store, { log, worker, records, assembler, keyMaker, advisor, setupMaker, keysMaker, handoffs, settings });
    // 耗时（先量再改）：每个请求后台算了多久，最近 400 笔；超过一秒半的记进日志。GET /v1/timings 给面板
    const timings = [];
    routes['POST /v1/timings'] = () => {
        const by = new Map();
        for (const t of timings) { const s = by.get(t.route) ?? { route: t.route, n: 0, ms: 0, max: 0 }; s.n++; s.ms += t.ms; s.max = Math.max(s.max, t.ms); by.set(t.route, s); }
        return { last: timings.slice(-100), byRoute: [...by.values()].map(s => ({ route: s.route, n: s.n, avg: Math.round(s.ms / s.n), max: s.max })).sort((a, b) => b.avg * b.n - a.avg * a.n) };
    };
    return http.createServer(async (req, res) => {
        const trace = requestTrace();
        const name = `${req.method} ${new URL(req.url, 'http://x').pathname}`;
        const confirmation = name === 'POST /v1/presence-check';
        const heavy = ['POST /v1/sync', 'POST /v1/slot', 'POST /v1/turn', 'POST /v1/boards'].includes(name);
        const send = (status, value) => {
            trace.ended = performance.now();
            const stages = traceView(trace), ms = Math.round(stages.total);
            const failed = status >= 400 || value?.ok === false;
            if (!confirmation && name !== 'POST /v1/timings') {
                timings.push({ at: Date.now(), route: name, status, ms, failed, stages });
                if (timings.length > 400) timings.splice(0, timings.length - 400);
            }
            // 不输出错误原文、请求体、查询参数；失败阶段只取程序内固定标签。
            if (!confirmation && (failed || ms > 1500 || heavy)) log(`${failed ? 'failed' : ms > 1500 ? 'slow' : 'request'} ${name}: status=${status} stage=${stages.stage} ${ms} ms${heavy ? ` phases=${JSON.stringify(stages)}` : ''}`);
            res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
            res.end(JSON.stringify(heavy && value && typeof value === 'object' ? { ...value, timings: stages } : value));
        };
        await withTrace(trace, async () => {
            try {
                const route = routes[name];
                if (!route) return send(404, { error: 'not_found' });
                let body = {};
                if (req.method === 'POST') {
                    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(415, { error: 'json_only' });
                    const text = await readBody(req);
                    try { body = text ? JSON.parse(text) : {}; } catch { bad('bad json'); }
                    if (!body || typeof body !== 'object' || Array.isArray(body)) bad('body must be an object');
                }
                trace.stage = 'route';
                const value = await dispatchRequest(store, routes, name, body, req.headers);
                trace.failedStage = null;
                trace.stage = value?.ok === false ? 'business' : 'complete';
                send(200, value);
            } catch (error) {
                send(error.status ?? 500, { error: error.message });
            }
        });
    });
}
