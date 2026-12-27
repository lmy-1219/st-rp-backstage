import { playModeOf, playStop } from './play-mode.mjs';
import { measure } from './request-timing.mjs';
import { assembleSlot, classifySlotParts } from './slot-assembly.mjs';
import { deliverSlotParts, saveSlotDelivery } from './slot-delivery.mjs';
import { travelContactFor } from './travel-contact.mjs';
import { dedupEventLines, eventGroupVersion, eventSlotVariants, planEvents, slotEventContext, slotEventsFromContext, slotCandidateArrangementFromContext } from './slot-events.mjs';
import { arrangementCandidate, arrangementLines, arrangementRecord, materialForArrival, materialForDoor, supersededArrangements } from './arrangement-delivery.mjs';
import { arrangementSupplyRows } from './arrangement-material.mjs';
import { pendingRecallSkips, refusalParts, takeSlotMaterial } from './slot-material.mjs';
import { chooseSlotCandidates, menuDeliveryKey, NEAR_POCKET_KIND, rankSlotCandidates } from './slot-schedule.mjs';
import { choiceMaterial, recordChoiceMaterial, turnRequestChoice } from './choice-material.mjs';
import { requestMaterialTraceKey } from './request-choice.mjs';
import { sourceMessage } from './source-basis.mjs';
import { choseBeforeMissed, readRefusalAftermath, refusalState } from './refusal-dependencies.mjs';
import { readResponseFacts, responseBasis as responseBasisFor } from './response-facts.mjs';
import { planUsedUp } from './plan-usage.mjs';
import { TEXT_PARTS, partsText, partsSources, recordParts, materialSources, sliceParts, knowsByName, knownIn, knowsSetupRow } from './records.mjs';
import { personWord, renderPronouns, playerWord, playerContext } from './pronoun.mjs';
import { registerPromptDefaults, promptText, promptOptionsFor, DEFAULT_TIER, DEFAULT_PACK } from './prompt-slots.mjs';
// 发言前给当前角色的那一格材料。
// 同一窗口、同一角色、同一段上文 ⇒ 同一格（钉住），这样左滑重生成、换模型对比时材料不变（白皮书 §9.1-3）。
// 内容：程序按这个角色知道的记录挑材料（recall.mjs）；开了叙事组装就让模型把相关旧事串成线（assemble.mjs），
// 组装失败或超时退回纯程序那一格，且不钉住（下次再试）。"接线测试"开着时换成一句测试话。
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { selectMaterial, renderPlain, finish, relativeDay, expiredTodo, placeRecall, faceRecall, rankByOverlap } from './recall.mjs';
import { callAudienceOf, isPrivate, visibleTo, visOf, dmTo } from './visibility.mjs';
import { declarationGroupsOf, memberReaderKind, TRACE_ONLY } from './store.mjs';
import { renderNarrative } from './assemble.mjs';
import { matchPrices, priceLines, talksMoney, talksJobs, tiersNamed, tierPrice, standingLines, scopeOf, planPriceLines, matchHousing, housingLines } from './pricing.mjs';
import { buildLedger, moneyLines, amountsIn, balanceLines, balances, namedParties } from './money.mjs';
import { absentPeople, pickContact, contactLines } from './contacts.mjs';
import { detectGap, attemptsDuring, returnLines, returnCarry, phoneCarry, dueReturn } from './absence.mjs';
import { awayLines, awayBrief, awayCarry } from './away.mjs';
import { rollDice, motifLedger } from './dice.mjs';
import { PULSE_HEADING, pulseWindow, selectTurn, projectPulse, pulseLines } from './pulse.mjs';
import { carryParts, lingerLines, afterLines, cueLine, pocketCarry, dedupHistoryLines, withHistoryContext } from './mood.mjs';
import { impulseLines, IN_PLACE, movedTo, looseEnds, STAY_STATES, stillThere } from './scene.mjs';
import { profileParts } from './profile.mjs';
import { senseScores, textKey } from './vectors.mjs';
import { onwardLine, absentAskLine, takenLine, moldOf, varyLine, lastEchoes, scopeLine, bodyHarping, choreLoop, restHarping, choreLine } from './pace.mjs';
import { bodyGate, bodyGuard, candidateBodyFilter } from './body.mjs';
import { crewOf, crewEntry, latestNode, crewLines, pushedText, crewPushDue, pushedMeta, keyPersonEntry, mindLine, effectiveNode, liveMindRevisions } from './crew.mjs';
import { warmWords } from './tone.mjs';
import { keepWay, wayOnly } from './fresh.mjs';
import { factionLedger, factionSlotLines, factionBrief, nameResolver, samePerson } from './factions.mjs';
import { situationReader, situationNow, dueEchoes, moveLive, situationPrompt, deliverDue, situationSlotLines, situationBrief, repLines, situationAftermathCheck, situationRecipients } from './situation.mjs';
import { closeness, roleOf, BOND_DEFAULT, mentionedIn, resolveIdentity, sameIdentity, messageIsPerson } from './cast.mjs';
import { slotLines, sameName, reserveOpen, toText as setupText, splitReserve, reserveLabel, backstoryText, staleBackstory, heldBackstory, activeIntimate, checkIntimate } from './setup.mjs';
import { heldLines, activeLeaks, withSecretLeaks, secretLeakLines, effectivePlanNode, nodeContext, nodeProjection, correctionRev } from './held.mjs';
import { STAGE_RECEIPT } from './stage-receipt.mjs';
import { openingLines, bodyRows, OPEN_SCENE, SEED } from './opening.mjs';
// 规划简报里的主角团、还没下文的口子（章程 K1）
import { crewTies } from './relations.mjs';
import { openGaps, CLOSE_UNITS, intimatePair, responseResultLine, responseSummary, hasScopedResponse, knownNote, planEventLines, mindCells, withoutTwist } from './planner.mjs';
import { sharedNote } from './prep.mjs';
import { toText as relationsText, planRoster } from './relations.mjs';
import { normalizeRelations, slotLines as relationLines, leaderOf, followersOf, personOf, givesWork, giverLine, mentionLines, currentRelations } from './relations.mjs';
import { pickSeed, seedLines, storyYear } from './world.mjs';
import { verificationSnapshot, selectVerification, deliveryVerified, retryKnob, evaluationState, saveEvaluation, signalEvaluation, planningDecision, beatsInPeriod, evaluationBasis, commitVerification, verificationAgenda, firstVerificationDue, verificationMaterial, exhaustedSupply, askableAgenda, classifySupply, supplyVerdict, verificationSpent, EXPIRY_REVIEW, expiryNeedsVerification } from './planner.mjs';
import { hasOnlyExclusiveResponse, OFFER_HOLD_SPAN } from './menu-evidence.mjs';
import { picksOf } from './guide.mjs';
import { SIGN_PICKS_MAX, NOW_MOTIF, placesIn, buildBrief, needsPlan, stepPocket, stackedHere, reachedFor, awaitingExtract, AWAIT_SPAN, pocketLines, respondLines, shownLines, priorIntentNote, knowLine, knownOnly, sinkLines, storyDigest, WORLD, OFFSCREEN_FIT, entryOf, nearPlace, atEventPlace, timePassed, offscreenLines, errandLines, entryProjection, ifSunkOf, expiredPocket, premiseGone, storyLayers, layerNote, briefBlocks, briefPrep, BRIEF_CHARS, BRIEF_SHARES, UNSQUEEZED, categoryCounts, draggingLines, overdueAhead, LOOKBACK_PLANS } from './planner.mjs';
import { foldState, stateLines, herOwnOnly, stateCleared, stateRead } from './state.mjs';
import { clockNow, dateIn, dayNumber, narrationOf, weekdayIndex, PARTS, timeTag, historyTime } from './timeline.mjs';
import { confirmedDayFor as sharedConfirmedDayFor, nameFinder, promiseDependency, scaleFor, timeMarksFor, timelineFor as sharedTimelineFor } from './plan-fulfillment.mjs';
import { OPTIONAL_WAIT, OPTIONAL_WAIT_CHARS, optionalWaitWithin, setOptionalWaitNotices, setOptionalWaitRank, withOptionalWait } from './optional-wait.mjs';
import { noticeEvidenceFor } from './notice-evidence.mjs';
import { leadOf } from './notice-claim.mjs';
import { PLAN_FULFILLMENT, candidateBlocked, optionalWaitBlocked, fulfillmentBlocked, fulfillmentWithdraws } from './plan-supply.mjs';
export { nameFinder, scaleFor, timeMarksFor } from './plan-fulfillment.mjs';
export { settledBy } from './promises.mjs';
import { scaleOf, DAY } from './timescale.mjs';
import { paceOf, paceNote } from './tempo.mjs';
import { promiseOf, promiseProgress, promiseRefusalView, timingStageOf, promiseLines, relatedTo, retime, partyOf, LAPSED, promiseOutcomes, dueOf, HANDOFF, HANDED_OVER, EXPECTED_HANDOFF, termObjects } from './promises.mjs';
import { offstageFacts, reachDeliveries, informCandidates, asksAway, askIdentityOptions, readOffstageReply, replyLines, missedCalls } from './offstage.mjs';
import { matchFacts, factLines, planFactLines } from './facts.mjs';
import { driftItems, longGive, activeLong } from './drift.mjs';
import { episodeLines, asksPast, EPISODE_CHARS } from './episodes.mjs';
import { lifeSheet, lifeLines, homeLines, ownHomeLines, seedOf } from './life.mjs';
import { arrivedLines, isRemote, remoteLine, playerThereLines, validAwayPlan, readRemoteAt, lastLeave, awaySpan } from './arrival.mjs';
import { boardFor, boardLoader, movement, departureSource } from './board.mjs';
import { pendingFor } from './pending.mjs';
import { doorFor, doorLines } from './door.mjs';
import { stepWaits, dropTry } from './waiting.mjs';
import { enteredSince, emptySegment, confirmFloorOf, presenceOpts, presentIn } from './landing.mjs';
import { arrivalState, sourceProjection } from './landing.mjs';
import { settleMatters, mattersFor, sharedMatter, matterLines, matterBrief, PURSUE, closeLed, closeIntents, handOf, stageLines, LEAD, INTENT, closeDue, lapseMatters, gapSteps } from './matters.mjs';
import { optionsFor } from './options.mjs';
import { findSkip, liveSkips, settleSkip, skipDays, skipPromptLines, firstAfterSkip, skipLines, SKIP_MISSED, skipEvents, skipSize, sceneSkip, sceneSkipLines, SKIP_WINDOW } from './skip.mjs';
import { applyMoves, movesOf, eventStep, leadNotice, markLeadGiven, moveEvent, echoEvent, markEchoed, availableWays } from './eventlead.mjs';
import { bareText } from './records.mjs';
import { pairImpressions } from './impressions.mjs';
import { readDrive } from './drive.mjs';
import { focusLine } from './eventlead.mjs';
import { eventMaterialState, foldPending } from './pending.mjs';
import { hasPocketAccess, menuOrder, eventScene, relayAt, pocketAvailability, pocketGate, ttlOf, triggerTimeReady, afterBlocked, planSystem, withIntimate } from './planner.mjs';
import { contactEntryContext } from './player-entry.mjs';
import { paceCap } from './tempo.mjs';
import { withTaste } from './taste.mjs';
import { datedEvent } from './eventlead.mjs';
import { setupKeyFor, setupKeyOfChat, progressKeyFor, progressKeyOfChat } from './setup-key.mjs';
import { activeRoster, inUse, isCard } from '../extension/sync.mjs';
import { sameText, messageIn, sameSource } from '../extension/source-valid.mjs';
import { stageProof, stageProofLive, stageVerdictRef, stageVerdictLive, requireStageVerdict } from './stage-evidence.mjs';
export { stageVerdictRef };
export const sofarStage = verdict => verdict?.evidence ? { result: verdict.result, ref: stageVerdictRef(verdict) } : null;

export function timelineFor(store, records, chatKey, messages = store.currentMessages(chatKey), { seen = false } = {}) {
    return sharedTimelineFor(store, records, chatKey, messages, { seen });
}

export function confirmedDayFor(store, records, chatKey, messages = store.currentMessages(chatKey)) {
    return sharedConfirmedDayFor(store, records, chatKey, messages, timelineFor);
}

// 测试里按函数名拆 core 源码运行的宿主，依赖表是把 slot.mjs 的导出整个展开；这两个跟着导出，宿主才拿得到（T154g1）
export { setupKeyFor, setupKeyOfChat };
export { playModeOf, playStop };
export { menuDeliveryKey };

// 钉住的那一格只在同一版后台代码里算数（试玩 10/1：删回去重新生成，拿到的是几小时前旧代码钉住的那一格——没有约定、口袋还在最后）。
// 代码指纹＝core 下各 .mjs 的内容；更新以后左滑重来会重新组一格（开了叙事组装就多一次组装的钱）。
export const SLOT_CODE = (() => {
    try {
        const dir = new URL('.', import.meta.url), h = createHash('sha256');
        for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.mjs')).sort()) h.update(fs.readFileSync(new URL(f, dir)));
        return h.digest('hex').slice(0, 12);
    } catch { return 'dev'; }
})();

// 放在提示词开头的系统块里，告诉前台模型怎么读那一格（J-42：读法句进开头，格子放末尾）：READING_RULE、SPLIT_RULE 见下。
export function wrap(text) {
    return `【场记】${text}`;
}

// 那一格分几块、各放哪（9/29 体检，用户：有些该靠近末尾，有些该在开头交代；10/1 用户：背景放聊天之前，口袋放最近两轮之前；
// 10/2 用户：想起的、这一轮也放到最近四条之前——放在玩家那句后面时，前台读完它就回头接上一下的场面，不接玩家的问话）：
//   base   开头——这一局里他的底子（说好的规矩、开局单里他的口径和知道的前事、地盘、和在场的人的关系），
//          后面跟着这阵子的背景（back：势力账、听说的、世界的底色、没过去的心事）：跟在主提示词后面、聊天之前；
//   mid    中段——幕后口袋（后台排的、由他挑时候的事）：插在倒数第四条之前（最近两轮之前）；
//   recall 也在倒数第四条之前——和眼下这句话有关、想起来的（旧事、现状、行情、说到的人）；
//   now    也在倒数第四条之前——这一轮的事（今天说好的、回来、玩家伸手接了的、兴头、有人来找、玩家这阵子想要的、怎么接的提醒）。
// 原来整格都在最后：背景和旧事排在玩家那句话后面、占着最显眼的位置，前台容易每件都去碰，真要紧的那几行反被冲淡；
// 口袋放在最后时前台拿到就用（试玩 10/1：说好去老维那儿的早上，口袋里的中介、房东先进了场）。
export const PLACES = ['world', 'base', 'mid', 'recall', 'now'];
// 场记是素材，不是提纲（用户 10/1：角色不是报幕的主持人；他有自己的选择，可以瞒、可以说谎，但有后果）
const MATERIAL_NOT_SCRIPT = '这些是他手边的素材，不是要他照着念、照着办的提纲：他按自己的性子、处境和眼前的场面取舍——可以不提、晚点提、只说一半、瞒着不说，甚至说假话（那也是他做过的事，会被记下，往后有后果）。别把场记里的事一件件转述给对方，也别替对方安排下一步。';
// 能编的和不能动的（N-279，用户 10/2：补全、瞎编要用在临时的小事、环境、姿态、念头、对已有的事的个人解读上，不是把写过的改得前后矛盾——
// 试玩：开自己的车来的转头成了"叫了那辆烂皮卡的车台"，设定"将近半年陆续划走"嘴里成了"半个月抽空"）。和上面"可以说假话"分开：说假话得是他有理由瞒。
const FACTS_FIXED = '分清能编的和不能动的：前文写过的、场记和设定里写明的人和事——谁、什么时候、多少、什么东西、在哪——照原样；能放开编的是临时冒出来的小事、环境和天气的变化、姿态动作、一闪而过的念头，和他对已有的事有自己的看法。前文没交代过的细节可以补，补了就算定下了。他要瞒、要说假话，得是他有理由瞒，不是顺嘴把数目、时间、东西说岔。被问到、说起以前发生过的事：场记和上文里有的照着说；都没有的那部分（谁说了哪句、名字、数目、在哪），他记不清——可以说记不清、反问、只说个大概，别编出来。';
export const READING_RULE = `对话里偶尔会出现以【场记】开头的一段：那是只给当前发言角色看的背景材料，不是任何人说出口的话。用得上就自然地用，用不上就当没看见。${MATERIAL_NOT_SCRIPT}${FACTS_FIXED}不要复述它，也不要回应它。`;
export const SPLIT_RULE = `对话前后会出现几段以【场记】开头的文字：都是只给当前发言角色看的材料，不是任何人说出口的话。写着"底子"的一直算数；别的用得上就自然地用，用不上就当没看见。${MATERIAL_NOT_SCRIPT}${FACTS_FIXED}都不要复述，也不要回应。`;
export const BASE_CHARS = 900;
// 想起的那一块（旧事，加上放在那里的几行）：平常／玩家在问以前的事时（不含场次经过——那块另算，见 episodes.EPISODE_CHARS）
export const RECALL_CHARS = 1200, RECALL_CHARS_ASKED = 3000;
// 那一格跟着 ST 的上下文走（N-288，用户 10/5："随ST内设置的模型最大上下文按比例动态分配……常驻的不变，缩小召回的范围"）。
// room＝扩展传来的：tokens（这一次能发多长＝上下文减回复长度，ST 给的）；lastChars／lastTokens（上一次实际发出去的总长，字数和 token 数）、
// lastOurs（其中后台这几块的字数）。有完整测量时按剩余容量分配场记总池，否则按参考容量估计。
export const REF_ROOM = 28000;   // 以前那几个长度是照这么大定的（32k 上下文、回复留 4k）
const SCALE_MIN = 0.5, SCALE_MAX = 4, GROWTH = 3000, KEEP = 0.92;
export function roomFit(room) {
    const tokens = Number(room?.tokens);
    if (!(tokens > 0) || !Number.isFinite(tokens)) return { s: 1, spare: null };
    const s = Math.round(Math.min(SCALE_MAX, Math.max(SCALE_MIN, tokens / REF_ROOM)) * 100) / 100;
    const chars = Number(room.lastChars), used = Number(room.lastTokens), measuredOurs = Number(room.lastOurs ?? 0);
    const perToken = chars / used;
    const invalidOurs = !Number.isFinite(measuredOurs) || measuredOurs < 0 || measuredOurs > chars;
    const anomaly = invalidOurs ? 'lastOurs' : chars > 0 && used > 0 && (perToken < 0.6 || perToken > 3) ? 'density' : null;
    if (!Number.isFinite(chars) || !Number.isFinite(used) || !(chars > 0 && used > 0) || !Number.isFinite(perToken) || perToken > 3)
        return { s, spare: null, ...(anomaly && { anomaly }) };
    // 密度偏高时保留测得的较小值，避免高估安全容量。
    const spare = Math.max(0, Math.floor(tokens * perToken * KEEP - (chars - (invalidOurs ? 0 : measuredOurs)) - GROWTH));
    return { s, spare, pool: Math.floor(Math.min(spare * 0.5, tokens * perToken * 0.25)), perToken, ...(anomaly && { anomaly }) };
}
function episodeCountFor(room, scale) {
    const chars = Number(room?.lastChars), used = Number(room?.lastTokens);
    if (Number.isFinite(Number(room?.tokens)) && Number(room.tokens) > 0 && chars > 0 && used > 0) {
        const ours = Math.max(0, Number(room.lastOurs) || 0);
        const density = Math.min(3, Math.max(0.6, chars / used));
        const spare = Math.round(Number(room.tokens) * density * KEEP - (chars - ours) - GROWTH);
        // 按事项取场沿用原有剩余篇幅系数，摘要实际篇幅仍由动态总池分配。
        scale = Math.min(scale, Math.round(Math.max(SCALE_MIN, (spare - BASE_CHARS - SLOT_CHARS) / (RECALL_CHARS_ASKED + EPISODE_CHARS)) * 100) / 100);
    }
    return Math.min(5, Math.max(1, Math.round(2 * scale)));
}
const slotLength = (text, parts) => !text ? 0 : parts
    ? SPLIT_RULE.length + (parts.base ? 1 : 0) + Object.values(parts).reduce((length, part) => length + part.length, 0)
    : READING_RULE.length + wrap(text).length;
const displayLength = (result, gapOnly, callGap) => gapOnly && result.text
    ? (result.parts ? SPLIT_RULE : READING_RULE).length + callGap.length
    : slotLength(result.text, result.parts);
function capacityExit(store, chatKey, fit, required, record) {
    if (record) store.logEvent?.(chatKey, 'slot_capacity', { available: fit.spare, required });
    return { ...staleSlot(), mode: 'capacity', room: fit };
}
const HEADS = {
    base: name => `【场记】这一局里${name}的底子（一直算数，不用特意提起）：`,
    // 单纯的背景（这阵子外面的事、各方的账、世界的底色）放在角色定义之前；他心里、手上还挂着的跟着底子（用户 10/5，照 ST 文档：影响角色怎么做的放在角色定义之后，单纯的背景放在之前）
    world: name => `【场记】这阵子外面的背景（${name}知道的；单纯是背景，对不上眼下的场面就当没看见）：`,
    back: name => `【场记】${name}这阵子心里、手上还挂着的（对不上眼下的场面就当没看见）：`,
    mid: name => `【场记】${name}手边备着的事（只给${personWord(name)}；不是任何人说出口的话）：`,
    now: name => `【场记】眼下这一轮（只给${name}）：`,
};

// 镜头（N-276，用户 10/2）：玩家一个人的时候（群里的人都静音了），系统建的"旁白"卡开口写周围的动静。
// 那张卡只是让酒馆能生成的载体：扩展把它写的消息记成 narrator（和 /sys 旁白一样），后台不把它当人——不读卡、不记它的账、不排它的关系。
// 它照玩家的眼睛看：玩家知道的旧事、此刻的样子、今天说好的事、口袋里没人在场牵头的事、不在场的人来联系；不写玩家心里想什么，不替玩家说话拿主意。
export const CAMERA = 'narrator';
export const CAMERA_NAME = '旁白';
// others：用 /旁白 时身边还有人——他们的话和动作是他们自己的，镜头不替他们写
// 有卡的人在场时旁白也接一手（场记章程 #7、B4，camera-turn.mjs 判要不要接）：这一轮只写没卡的人和周围，有卡的人刚说的不重复、不替他们接
// 用户 10/6（N-292）：镜头只管环境、场面和没卡的人（路人、店里的人、来搭话的生人），这些人它可以一来一回接着演；
// 有卡的人不归它——要来就只写到他出现为止（门被推开、终端响了），由他自己的卡进场接戏。cards：名册里有卡的人
// D-169（用户 10/6："旁白应该是第三人称写环境和 NPC"；选了叙述里对玩家用"你"）：旁白卡是空的，以前这些只在聊天中间一段提醒里，
// 上文全是各人用"我"写的，旁白照着写成了某个人的"我"。现在这是旁白的定义，放在"角色定义之后"那块（对旁白就相当于它的卡），
// 聊天中间只留一句短的（cameraNudge）。称呼旁白用"旁白"，免得和"正文里称玩家为'你'"混在一起。
export const cameraRule = (name, others = [], { cards = [], remote = [] } = {}) => [
    `【场记】旁白是谁（一直算数）：旁白是这场戏的镜头，不是戏里的哪个人，跟着${name}的眼睛看。${others.length ? `${name}身边有${others.join('、')}——他们的话和动作由他们自己来，旁白不替他们写。这一轮只写没卡的人的回应和周围的动静，有卡的人刚说的话不重复、不替他们接。` : `${name}这会儿身边没有别人。`}`,
    `· 写什么：${name}周围看得见、听得见的——天气和光线、这地方的样子、近处远处的动静；这里没有卡的人：路人、店里的人、来搭话的生人、找上门的陌生人、捎来的话和消息（按这个世界说得通的方式）。没卡的人由旁白来演，说什么、做什么都可以写，可以一来一回接着往下演，同一个人前后一致（长相、说话的样子、前面说过的话）。他们是这地方的一部分，也各有各的心思和处境，回应从这些和眼前的事里来。旁白一轮给一两句、一个动作，不发长篇，不一口气把场面往前推；${name}问起时，别为了控制篇幅故意挤牙膏。`,
    `· 怎么写：叙述放在括号里。正文里称${name}为"你"；别的人、这地方用第三人称。旁白没有"我"——叙述里不出现"我"，不用谁的口吻、不从谁的眼睛里写。没卡的人开口，话放在引号里，写清是谁说的。聊天记录里各人用"我"写的是他们自己的视角，旁白别跟着学。`,
    `· 不写什么：${cards.length ? `有自己卡的人（${cards.join('、')}）` : '有自己卡的人'}的话和动作，一个字都不替他们写；他们要来，写到他出现之前就停；消息或电话可以写抬头、来电显示上的名字，正文由他自己说。${name}的话、心思和决定是${name}自己的：不替${name}说话，不写${name}心里想什么，不替${name}拿主意、动手；旁白写的是这个世界和这些人对它的回应。`,
    ...remote.map(p => `${p.name}隔着${p.way || '消息／电话'}联系，人不在身边。`),
    `· 要紧的事不编：有名有姓的新人、具体的地址和门路、价钱、哪个势力在干什么、谁在找谁——场记里没给的别造。${name}问起场记里没有的，让人答得含糊（"认识个人，回头给你地方"）或者答不上，后面自会有安排。能编的只是眼前的小东西：光、声音、一个路人、一句搭腔。`,
    `· 写到哪停：写到${name}能接话的地方就停；篇幅跟着${name}走——${name}写两句，旁白三五句就够，不比${name}写得多。抓${name}这句里的事回应，别顺着自己上一条往下铺；没卡的人答了就停，不替${name}总结局面、不抒情。没什么事就写一小段安静的此刻，不凭空造要紧的事。`,
    '样子（只看写法，内容照眼下的场面）：',
    '（雨顺着窗缝往下淌。楼道里有人拖着箱子走过，轮子磕在门槛上，停了一下，又走远了。你屋里只剩那台机器低低地响。）',
    '（门外响了两下。）"送东西的，"门外那人隔着门喊，"签个字。"',
].join('\n');
// 后台没递东西的那一轮给旁白的许可（T149c）：只给许可和动机；名字、数目、谁在找谁这类账面事实仍照上面"要紧的事不编"
export const NO_SUPPLY_LEAVE = '· 这一轮后台没有递来要写的事。不必干等：可以顺着前文里已经露出的苗头和人物各自的处境，自己往前走一小步，让该出现的人或事自然出现——故事不该因为没人递东西就停住。';
export const cameraNudge = name => `（旁白：叙述用第三人称，正文里称${name}为"你"，不出现"我"；有卡的人不替他写。）`;
// 卡里这份不随场面变化；在场名单仍由每轮的 cameraRule 给。
export const cameraCardPrompt = () => ({
    system: [
        '你是这场戏的镜头（旁白），不是戏里的人，跟着玩家的眼睛看。',
        '写玩家周围看得见、听得见的：天气和光线、这地方的样子、近处远处的动静、捎来的话和消息。没有卡的人由旁白来演，可以一来一回接着往下演，同一个人前后一致；他们是这地方的一部分，也各有各的心思和处境，回应从这些和眼前的事里来。旁白一轮给一两句、一个动作，不发长篇，不一口气把场面往前推；玩家问起时，别为了控制篇幅故意挤牙膏。',
        '叙述放在括号里，正文里称玩家为"你"，别的人和这地方用第三人称。旁白没有"我"，不沿用聊天记录里各人的第一人称视角。没卡的人开口，话放在引号里，写清是谁说的。',
        '有自己卡的人的话和动作不替他们写；他们要来，只写到他出现为止。不替玩家说话、想心事、拿主意或动手，只写周围对玩家的回应。',
        '要紧的事不编：有名有姓的新人、具体的地址和门路、价钱、势力的动向、谁在找谁，场记里没给的别造；玩家问起没有的，让人答得含糊或答不上。能编的只是眼前的小东西。',
        '写到玩家能接话的地方就停；篇幅跟着玩家走，玩家写两句，旁白三五句就够。抓玩家这句里的事回应，别顺着自己上一条往下铺。没什么事就写一小段安静的此刻，别硬造事。',
    ].join('\n'),
    phi: '（旁白：叙述用第三人称，正文里称玩家为"你"，不出现"我"；有卡的人不替他写。）',
});
// 旁白"别碰这些人"那张单子：这局出现过的有卡的人，加门的名单里的（D-175：不再把十几个从没出场的人都摆上）
function cameraCards(store, records, { chatKey, storyId, anchor, present, recentUser, contacts, planner }) {
    const SK = setupKeyFor(store, chatKey);
    const cards = (store.getCast?.(SK) ?? []).filter(e => isCard(e) && e.name !== CAMERA_NAME);
    let seen = null, door = [];
    try { seen = boardFor(store, records, chatKey, { anchor, present }).people; } catch {}
    try { door = doorFor(store, records, chatKey, { anchor, present, recentUser, contacts, planner }).items.map(i => i.who); } catch {}
    return (seen ? cards.filter(e => door.includes(e.name) || seen.some(p => p.name === e.name && p.status !== 'never')) : cards).map(e => e.name);
}
// 进场的事在镜头那一格里留多久、进场的人头几回开口带着来由（条）
const ARRIVAL_SPAN = 8;
function confirmedScenePlace(messages, notes, lastPos, userName) {
    const marks = messages.filter(m => m.pos <= lastPos).flatMap(m => {
        try { const mark = typeof m.boardMark === 'string' ? JSON.parse(m.boardMark) : m.boardMark; return mark?.place ? [{ pos: m.pos, place: mark.place, rank: 2 }] : []; } catch { return []; }
    });
    const states = foldState(notes.filter(n => n.pos <= lastPos && ((n.who === '此地' && n.aspect === '地方') || (n.who === userName && n.aspect === '位置'))))
        .filter(n => String(n.text ?? '').trim()).map(n => ({ pos: n.pos, place: n.text, rank: 1 }));
    return [...states, ...marks].sort((a, b) => a.pos - b.pos || a.rank - b.rank).at(-1)?.place ?? '';
}
// 按本次读口截过的采用稿取证。同楼场面表（含纠正和清除）优先于玩家位置。行程字样不写进地点史。
export function routePlaces(store, records, chatKey, finder, messages) {
    let history;
    const routeHistory = () => {
        if (history) return history;
        const boardAt = lazyBoardAt(store, records, chatKey);
        const player = messages.findLast(m => m.is_user && !m.hidden)?.name;
        const notes = new Map();
        for (const n of store.stateNotesOf?.(chatKey) ?? []) {
            if (!['地方', '位置'].includes(n.aspect)) continue;
            if (!notes.has(n.pos)) notes.set(n.pos, []);
            notes.get(n.pos).push(n);
        }
        history = [];
        for (const m of messages) {
            if (m.hidden) continue;
            const rows = notes.get(m.pos);
            const camera = (m.boardMark || rows) && boardAt(m.pos)?.camera;
            const position = rows && confirmedScenePlace([], rows, m.pos, player);
            let place;
            if (camera?.since === m.pos) place = camera.place ?? '';
            else if (position) place = position;
            if (place !== undefined) history.push({ pos: m.pos, place });
        }
        return history;
    };
    const pendingMove = () => {
        const latest = messages.findLast(m => m.is_user && !m.hidden);
        const confirmed = routeHistory().at(-1);
        if (!latest || !confirmed?.place || latest.pos <= confirmed.pos) return null;
        // 只读最新玩家叙述。现有移动读口漏掉无地名的行程，补一个弱提示，误报最多晚一轮。
        const narration = narrationOf(latest.text);
        if (!movement(latest.text) && !movedTo(narration) && !/回家|到家|上车|开车|出发|车停进/.test(narration)) return null;
        // 上轮已经等过且没有新地点时，这轮即使又命中也放行。只核采用稿身份，不读上轮正文。
        const waited = evaluationState(store, chatKey).routeWait;
        const previous = messages.findLast(m => m.pos < latest.pos && m.is_user && !m.hidden);
        if (waited && previous?.pos > confirmed.pos && sameSource(waited, previous)) return null;
        return { pos: latest.pos, fp: latest.fp, sid: latest.sid };
    };
    return { ...finder, routeHistory, pendingMove, routeStart: m => m.anchor_pos ?? store.planById?.(m.plan_id)?.anchor_pos ?? -1 };
}
// 待确认只延后首次当场露面。已递出的事、已成立的传话和原有到场资格都不变。
function waitForSite(m, place, sites) {
    if (!m.trigger?.route || m.status !== 'pocket' || m.offered_n > 1) return null;
    const wait = sites.pendingMove();
    // offered 按楼去重，同楼改稿或左滑仍是首次，不能用旧稿的提供记录放行。
    if (!wait || (m.offered_n && m.held_pos !== wait.pos)) return null;
    return atEventPlace(m, place, sites) && !relayAt(m, place, sites) ? wait : null;
}
function pocketScenePlace(store, chatKey, board, messages) {
    const location = board?.camera;
    // 场面表的清除也有来源位置，不能跨过去拾回旧地点。
    if (location?.place || location?.since != null) return location.place ?? '';
    const userName = messages.findLast(m => m.is_user)?.name ?? null;
    return confirmedScenePlace(messages, store.stateNotesOf?.(chatKey) ?? [], messages.at(-1)?.pos ?? -1, userName);
}
// 每轮检查顺带看的"这一轮各人做的、说的"（D-170）：会不会在外头发酵
const ACTS = new Set(['做', '说', '钱', '改变']);

function testContent({ speakerName, total }) {
    return `（接线测试）这一格只给「${speakerName}」。后台已收到这个窗口的 ${total} 条消息。`;
}

// 同一窗口、同一角色、同一句用户的话 ⇒ 组装一次就够（一轮里别人先开口、上文变了，旧事还是那些）。
// 第一个角色要格子时，就替在场的其他角色也先组装上，轮到他们时现成（组装一次十几秒，挨个等太慢）。
// 用户那句话的检索词也是一轮一份，所有角色共用。
const ahead = new Map();
const AHEAD_TTL_MS = 15 * 60 * 1000;
// 用户那句去掉首尾空白再比（打字时预跑用的草稿和发出去的那条，ST 会修掉首尾空白）。
const aheadKey = (store, chatKey, speaker, recentUser, rev = correctionRev(store, chatKey), timeKey = '') => JSON.stringify([storeId(store), chatKey, speaker, String(recentUser ?? '').trim(), rev, timeKey]);
// 显式传递请求内缓存，避免全局缓存漏掉供料变化。store 的消息数组是浅拷贝，
// 因此同一 total_changes 快照只取一次；记账、手标、撤回等任一落库写入都换快照。
// 版本戳只管计算复用，不进入 ahead 键；前缀数组在 WeakMap 中独立计算，不能借全历史依据。
function recallSnapshot(store, chatKey, cache) {
    // 无落库版本戳的内存供料保持实时计算，不猜它是否仍是同一快照。
    if (!store.db?.prepare) return { messages: store.currentMessages(chatKey), bases: null };
    const changes = `${store.db.prepare('select total_changes() n').get().n}:${store.externalVersion?.()}`;
    if (!cache.messages || cache.changes !== changes) {
        cache.changes = changes;
        cache.messages = store.currentMessages(chatKey);
        cache.bases = new WeakMap();
    }
    return cache;
}
// 召回只按时间供料变化失效；确认状态由 stateBlock / refreshPinned 现贴，不进入组装缓存。
function recallBasisFor(store, records, chatKey, messages = store.currentMessages(chatKey), bases = null) {
    if (bases?.has(messages)) return bases.get(messages);
    const last = messages.at(-1);
    if (!last) return null;
    // seen 计算本来就先折确认视图；直接读取它保留的 firm 投影，两个视图都参与依据。
    const tl = timelineFor(store, records, chatKey, messages, { seen: true });
    const supply = (rows, today, part, coarsePart) => {
        const changes = [];
        let previous = null;
        for (const r of rows) {
            const value = [r.day, r.part, r.coarsePart, r.mark];
            const key = JSON.stringify(value);
            if (key !== previous || r.mark) changes.push([r.pos, r.fp, r.sentAt, ...value]);
            previous = key;
        }
        return [tl.start, changes, today, part, coarsePart];
    };
    const basis = { pos: last.pos, fp: last.fp, sentAt: last.sent_at ?? null,
        version: createHash('sha1').update(JSON.stringify([
            supply(tl.firmRows, tl.firmToday, tl.firmPart, tl.firmRows.at(-1).coarsePart),
            supply(tl.rows, tl.today, tl.part, tl.coarsePart),
            ...(records?.eventArrangementWithdrawals?.(chatKey, { through: last.pos }) ?? []),
        ])).digest('hex') };
    bases?.set(messages, basis);
    return basis;
}
// 时间供料和消息实例随预跑一起捕获，迟到结果只进入原来的键。
const recallTimeKey = (store, records, chatKey, cache = {}) => {
    const { messages, bases } = recallSnapshot(store, chatKey, cache);
    const basis = recallBasisFor(store, records, chatKey, messages, bases);
    return JSON.stringify([basis?.version, basis?.pos, basis?.fp, basis?.sentAt]);
};
// 草稿只承接紧接原历史的同句用户发送；首次承接后绑定该发送实例。
function recallKeyFor(store, records, chatKey, speaker, recentUser, rev, timeKey, cache, input) {
    const auth = captureAccess(store, chatKey, { reader: speaker });
    const key = aheadKey(store, chatKey, speaker, recentUser, rev, [timeKey, auth.stamp, auth.epoch, auth.external, input]);
    if (ahead.has(key)) return key;
    const { messages, bases } = recallSnapshot(store, chatKey, cache), last = messages.at(-1);
    const basis = recallBasisFor(store, records, chatKey, messages, bases);
    for (const entry of ahead.values()) {
        const d = entry.draft;
        if (!d || d.store !== (store.baseStore ?? store) || d.chatKey !== chatKey || d.speaker !== speaker || d.rev !== rev
            || d.input !== input || !d.access.valid() || d.text !== String(recentUser ?? '').trim() || Date.now() - entry.at > AHEAD_TTL_MS
            || messages.length !== d.messages.length + 1 || !last?.is_user || !last.sent_at
            || String(last.text ?? '').trim() !== d.text || basis?.version !== d.basis?.version
            || !d.basis?.sentAt || messageIn(messages, d.basis)?.sent_at !== d.basis.sentAt
            || recallBasisFor(store, records, chatKey, messages.slice(0, d.messages.length), bases)?.version !== d.basis.version
            || !d.messages.every((m, i) => sameText(m.fp, messages[i]?.fp) && m.sent_at === messages[i]?.sent_at)) continue;
        const instance = JSON.stringify([last.pos, last.fp, last.sent_at]);
        if (d.sent && d.sent !== instance) continue;
        d.sent = instance;
        ahead.set(key, entry);
        break;
    }
    return key;
}
const KEYS = '\u0002keys';
async function whileAuthorized(valid, run) {
    if (!valid()) throw Error('slot authorization changed');
    const result = await run();
    if (!valid()) throw Error('slot authorization changed');
    return result;
}
function once(key, start) {
    const now = Date.now();
    for (const [k, v] of ahead) if (now - v.at > AHEAD_TTL_MS) ahead.delete(k);
    if (!ahead.has(key)) {
        const promise = Promise.resolve().then(start);
        const entry = { at: now, promise };
        ahead.set(key, entry);
        // 正式发送可给预跑挂别名；失败时只清仍指向本 entry 的键，让同实例下次能重试。
        promise.catch(() => { for (const [k, v] of ahead) if (v === entry) ahead.delete(k); });
    }
    return ahead.get(key).promise;
}

function memberList(store, chatKey) {
    try { return JSON.parse(store.requireChat(chatKey).members ?? '[]').filter(m => m?.avatar); } catch { return []; }
}

function turnSources(store, chatKey, speaker, anchor) {
    const messages = store.currentMessages(chatKey, { includePrivate: true });   // T275：下面按开口的人筛；前端送来的私信原话也靠它认出来清掉
    const match = /^(\d+):(.+)$/.exec(anchor ?? '');
    const end = match ? Number(match[1]) - 1 : Infinity;
    const upto = anchor === 'start' ? [] : messages.filter(m => m.pos <= end);
    const confirmed = !anchor || upto.at(-1)?.pos === end && sameText(upto.at(-1)?.fp, match?.[2]);
    const roster = [...new Map([...(store.getCast?.(setupKeyFor(store, chatKey)) ?? []), ...memberList(store, chatKey)].map(m => [m.avatar, m])).values()];
    // T276：给看从点的那一刻起算——按更早的那一楼组场记时，当时还没给看
    const asOf = message => {
        const late = new Set(message.shownTo?.filter(x => x.from > end).map(x => x.avatar));
        return late.size ? { ...message, extra: { ...message.extra, rp_vis: { ...message.extra.rp_vis, seen: Object.fromEntries(Object.entries(message.extra.rp_vis.seen).filter(([a]) => !late.has(a))) } } } : message;
    };
    const sees = message => !message.hidden && visibleTo({ message: asOf(message), viewer: speaker === CAMERA ? CAMERA : { avatar: speaker }, roster });
    return { messages, end, upto, confirmed, roster, sees };
}

function turnInput(store, chatKey, speaker, anchor, recentUser = '', recent = [], draft = false) {
    const { messages, end, upto, confirmed, sees } = turnSources(store, chatKey, speaker, anchor);
    const matches = m => String(m.text ?? '').slice(-4000).trim() === recentUser.trim();
    if (recentUser && messages.some(m => matches(m) && (m.pos > end || anchor === 'start' || !sees(m)))) recentUser = '';
    const tail = upto.slice(draft ? -2 : -3);
    const visible = tail.filter(sees).map(m => String(m.text ?? '').slice(-4000));
    const supplied = (Array.isArray(recent) ? recent : [recent].filter(Boolean))
        .filter(text => text === recentUser || visible.includes(text) || !store.db);
    const rebuild = confirmed && tail.some(isPrivate);
    if (rebuild && draft && recentUser) visible.push(recentUser);
    return { recent: rebuild ? visible : supplied, recentUser, through: upto.at(-1)?.pos ?? -1 };
}

function workSources(store, chat, { chatKey, speaker, anchor }, limit) {
    const { upto, confirmed, roster, sees: canSee } = turnSources(store, chatKey, speaker, anchor);
    const from = chat.extract_from ?? 0;
    const near = chat.enabled && chat.extract && from >= 0 && confirmed
        ? upto.slice(-limit).filter(m => m.pos >= from && m.text && canSee(m)
            && store.sourceLive?.(chatKey, { ...m, exact: true })) : [];
    const userName = upto.findLast(m => m.is_user)?.name;
    const player = userName ? { name: userName, avatar: 'user' } : null;
    return { near, roster: activeRoster(player ? [...roster, player] : roster), player };
}

// 用户那句话的检索词（没配模型、没有用户的话、出错都返回 []）。
async function queryKeysFor(store, keyMaker, { chatKey, recent, recentUser, present, through }) {
    if (!keyMaker || !recentUser?.trim()) return [];
    // 只有"嗯""好""（点头）"这种：配不出词（T-22 实测模型回一段"我需要更多信息"，被当成检索词），不调，旧事按上文挑。
    if (recentUser.replace(/[（(][^）)]*[）)]/g, '').replace(/[\s\p{P}]/gu, '').length < 3) return [];
    const names = [...new Set([...present, ...memberList(store, chatKey).map(m => m.name)].filter(Boolean))];
    const access = captureAccess(store, chatKey, { reader: KEYS, through });
    try { return (await once(aheadKey(store, chatKey, KEYS, recentUser, undefined, [access.stamp, access.epoch, access.external, recent, names]),
        () => whileAuthorized(access.valid, () => keyMaker({ chatKey, recent, recentUser, names }, access.valid)))) ?? []; }
    catch { return []; }
}

// 她的身子她说了算（用户 10/12，方案 叙事节奏与防棘轮 第四节；body.mjs）：她一病，角色就开始照顾、说她身子弱，记账把这些记成他的态度和规矩，
// 下一轮他带着这些料开口，关心得更重，逐轮叠加永远好不了。一格的守门在这里搭一次：看玩家最近几条自己写的话（玩家刚发、还没同步过来的那句也算），
// 想起的旧事、规矩、心里没过去的、生活现状里记账记的身体、此刻的样子里她的身体、碰上了／口袋、来意、关系后半句、前几次开口的余波、离开回来那一段（顺带来联系那几行、兴头）都经它过——
// 记录按记录判（knower 知道的那些里留最新的；镜头不传，照玩家），成句的按句判。开局单用户亲手写的、他自己和别人的伤病不经它。
// speaker（头像）：给了就把他的余波、回来那一段也算进 open 的两条里（absence、camera、carry 跟组格时一样）
export function bodyGuardFor(store, records, chatKey, { anchor = null, recentUser = '', knower = null, userName = null, speaker = null, absence = null, camera = false, carry = true } = {}) {
    const all = store.currentMessages(chatKey);
    const messages = uptoAnchor(all, anchor);
    const user = userName ?? [...messages].reverse().find(m => m.is_user)?.name ?? null;
    if (!user) return { ...bodyGuard({}), candidate: item => item };
    const said = String(recentUser ?? '').trim();
    const lastUser = [...messages].reverse().find(m => m.is_user);
    const gate = bodyGate({ messages: said && String(lastUser?.text ?? '').trim() !== said ? [...messages, { is_user: true, name: user, text: said }] : messages, userName: user });
    const storyId = store.requireChat(chatKey).story_id; const SK = setupKeyFor(store, chatKey);
    const cast = store.getCast?.(SK) ?? [];
    const rosterNames = cast.map(e => e.name);
    const rawRel = store.relationsOf?.(SK);
    const rel = rawRel ? normalizeRelations(rawRel) : null;
    const her = rel ? personOf(rel, user, rosterNames) : null;
    const same = (a, b) => a === b || sameName(a, b, rosterNames) || (!!rel && !!personOf(rel, a, rosterNames) && personOf(rel, a, rosterNames) === personOf(rel, b, rosterNames));
    const upto = messages.at(-1)?.pos ?? null;
    const notes = foldState((store.stateNotesOf?.(chatKey) ?? []).filter(n => upto == null || n.pos <= upto), same, { lastPos: upto });
    const who = knower ?? user;   // 没说是谁（镜头）：照玩家知道的
    const knows = r => knowsByName(r, who, same);
    // 他的余波（前几格留下的，挂在那一格的条数上）、回来那一段（挂在离开那一条之后）
    const derived = [];
    if (speaker && knower && !camera && gate.mode === 'open') {
        try {
            const back = awayDue(store, chatKey, { speaker, name: knower, userName: user, absence, same });
            back?.away.forEach((text, i) => derived.push({ key: `a:${back.fresh.id}:${i}`, pos: (back.fresh.from_pos ?? upto ?? 0) + 0.5, text }));
        } catch {}
        if (carry) for (const slot of store.carryBefore?.({ chatKey, speaker, anchor }) ?? []) for (const c of slot.carry ?? []) if (c?.text) derived.push({ key: `c:${c.key}`, pos: (slot.n ?? 0) - 1, text: c.text });
    }
    const anchorRef = /^(\d+):(.+)$/.exec(anchor ?? '');
    const matched = anchorRef && messageIn(all, { pos: Number(anchorRef[1]) - 1, fp: anchorRef[2] });
    const basis = matched ? all.filter(m => m.pos <= matched.pos) : anchor === 'start' || anchorRef ? [] : messages;
    const guard = bodyGuard({ setup: store.setupOf?.(SK)?.data ?? null, gate, userName: user, aliases: her ? [her.名, ...(her.又名 ?? [])].filter(Boolean) : [], same, records: records?.visible?.(chatKey) ?? [], notes, knows,
        towardHer: key => String(key).split(/[\u0001\u0002]/).some(n => same(n, user)), derived, speaker: camera ? null : knower });
    const candidate = candidateProjection({ messages: basis, userName: user, roster: cast, rel });
    return { ...guard, candidate };
}

export function candidateProjection({ messages, userName, roster, rel }) {
    const names = activeRoster(roster).map(e => e.name);
    const { same } = nameFinder(rel, names);
    const user = rel && personOf(rel, userName, names);
    const identities = [...names.map(n => [n, n]), ...(rel?.人 ?? []).flatMap(p => [p.名, ...(p.又名 ?? [])].filter(n => n === p.名 || String(n).length >= 2).map(n => [n, p.名])),
        ...messages.filter(m => !m.hidden && m.name).map(m => [m.name, m.name])];
    return candidateBodyFilter({ messages, userName, aliases: [user?.名, ...(user?.又名 ?? [])], identities, same });
}

// 按位置取那会儿的场面表，惰性：第一次真要判才装料（一次组格至多装 1 次；没有候选记录要判就是 0 次）。装不了就返回 null，判定退回前两条结构。
export function lazyBoardAt(store, records, chatKey) {
    let loader;
    return pos => {
        try { loader ??= boardLoader(store, records, chatKey, { present: [], recentUser: '', timeline: null }); return loader.atPos(pos); } catch { return null; }
    };
}
// T166 第 3、4 组：某人某一楼在不在问主件（口径 B）；返回 (avatar, pos) => 布尔。anchors 为 null（这个窗从没送过区间、系统不管）返回 null，调用方照老样子（N-40）
function presenceReader(store, chat, messages) {
    let anchors = null, arrivals = [], members = [];
    try { anchors = JSON.parse(chat.anchors ?? 'null'); } catch {}
    if (anchors == null) return null;
    try { arrivals = JSON.parse(store.getMeta?.(`arrivals:${chat.key}`) ?? '[]') ?? []; } catch {}
    try { members = JSON.parse(chat.members ?? '[]') ?? []; } catch {}
    const opts = presenceOpts(messages, { arrivals, group: !!chat.group_id, members });
    return (avatar, pos) => presentIn(anchors, avatar, pos, opts);
}
// 场记亲历 inSight：那一楼他看不看得见
function sawAtFor(store, chat, messages, avatar) {
    const read = avatar ? presenceReader(store, chat, messages) : null;
    return read && (pos => read(avatar, pos));
}
// 此刻（最后一楼）这位成员在不在场；系统不管的窗照老样子没静音＝在（N-40）
function presentNowFor(store, chat, messages) {
    const read = presenceReader(store, chat, messages), pos = messages.at(-1)?.pos ?? 0;
    return read ? m => read(m.avatar, pos) : m => m.disabled !== true;
}

function slotKnows(store, { chatKey, speaker, name, through }) {
    const kind = memberReaderKind(speaker);
    if (!['card', 'name'].includes(kind) || !store.recordKnowledgeFor) return undefined;
    let decide;
    return r => {
        decide ??= store.recordKnowledgeFor({ chatKey, avatar: speaker, kind }, { speakerName: name, through, projected: true });
        return decide(r).allow;
    };
}

function arrangementSupply(records, chatKey, through, rows, readOriginal = null) {
    const withdrawals = records?.eventArrangementWithdrawals?.(chatKey, { through }) ?? [];
    if (!withdrawals.length) return rows;
    const originals = readOriginal ? records.visible(chatKey, { all: true, through })
        .filter(r => !r.source_unknown && readOriginal(r)) : [];
    return arrangementSupplyRows(rows, withdrawals, originals);
}

function materialFor(store, records, { chatKey, speaker, name, anchor = null, recent, recentUser, present, queryKeys = [], pool, sense = null, skipOpen = null, scale = 1, plainScale = scale, guard = null, boardAt = null }) {
    const chat = store.requireChat(chatKey);
    const messages = store.currentMessages(chatKey);
    const through = anchor === 'start' ? -1 : Number(/^(\d+):.+$/.exec(anchor ?? '')?.[1] ?? Infinity) - 1;
    const knows = slotKnows(store, { chatKey, speaker, name, through });
    const knowsRecord = memberReaderKind(speaker) === 'card' ? knows : undefined;
    // 她的伤病那几条按守门过（预跑别人那一格时也一样：组装好的会被留着直接用）
    const keep = (guard ?? bodyGuardFor(store, records, chatKey, { anchor, recentUser, knower: name, speaker })).keep;
    const historical = supersededArrangements(records, chatKey, through);
    const supply = arrangementSupply(records, chatKey, through, records.visible(chatKey, { through }), knowsRecord);
    const visible = promiseRefusalView(store, records, chatKey, supply.filter(r => !historical.has(r.id) && keep(r)), through);
    const refusalRoster = () => activeRoster([...new Map([...(store.getCast?.(setupKeyOfChat(store, chat)) ?? []),
        ...memberList(store, chatKey)].map(m => [m.avatar, m])).values()]);
    const recallOptions = () => ({
        name, avatar: speaker, present, messages, knowsRecord,
        openIdeaIds: new Set(records.openIdeas(chatKey).map(r => r.id)), recent, recentUser, queryKeys, queryWide: queryKeys.wide ?? [], sense,
        recalled: store.recentSlotIds?.({ chatKey, speaker, anchor }) ?? new Map(),
        timeMarks: timeMarksFor(store, records, chatKey), timeRecs: records.visible(chatKey).filter(r => r.type === '时间'),
        anchors: chat.anchors ? JSON.parse(chat.anchors) : null, sawAt: sawAtFor(store, chat, messages, speaker), pool, skipOpen, more: asksPast(recentUser, scaleFor(store, chatKey)), scale, plainScale, timeScale: scaleFor(store, chatKey), boardAt, timeStart: store.setupOf?.(setupKeyOfChat(store, chat))?.data?.时间, dayOf: timelineFor(store, records, chatKey).dayOf,
        tag: (n, today) => timeTag(n, { start: store.setupOf?.(setupKeyOfChat(store, chat))?.data?.时间 ?? null, today, timeScale: scaleFor(store, chatKey) }),
    });
    const readHistoryTime = () => {
        const historyTimeline = timelineFor(store, records, chatKey, messages, { seen: true });
        return pos => historyTime(historyTimeline, pos);
    };
    return takeSlotMaterial({ visible, through, knows, refusalRoster, recallOptions, readHistoryTime },
        { selectMaterial, renderPlain, recordParts, partsText, materialSources, TEXT_PARTS });
}

// 按角色组装（不钉住）。records 模块缺席时（老测试）返回空。
// 返回 { text, final, mode, ids }：final＝可以钉住（纯程序结果、或组装成功）；组装失败的回退结果 final=false。
// economy＝{ table }（价表）；contacts＝{ enabled, minGap }（不在场的人来联系）。
// T012：用户指定原文，修改措辞须由用户确认；逐字回归锁定。
export const POCKET_INTIMATE = '这一件由你发起：直接做，照你的性子带着对方往下走。不拿出来问要不要、想不想，也不停下来等对方点头；害羞、犹豫写在动作和神态里，不写成征求同意的话，别客气成温吞。两个人都愿意是这段关系的前提，不用每一步再确认。';

registerPromptDefaults({ 'pocket.intimate': POCKET_INTIMATE });
const pocketIntimateFor = (store, chatKey) => promptText('pocket.intimate', promptOptionsFor(store, chatKey));
export function intimateSetup(store, chatKey) {
    const storyId = store.requireChat(chatKey).story_id; const SK = setupKeyFor(store, chatKey);
    const roster = activeRoster((store.getCast?.(SK) ?? [])).map(x => x.name);
    const data = store.setupOf?.(SK)?.data ?? null;
    if (promptOptionsFor(store, chatKey).tier === 'SFW') return data ? { ...data, 档位: 'SFW', 亲密线: [] } : data;
    return checkIntimate(data, { names: [...roster, ...(store.playerNames?.(storyId, chatKey) ?? [])] });
}
export function intimatePlanOptions(store, chatKey, base) {
    const roster = store.getCast?.(setupKeyFor(store, chatKey)) ?? [];
    const intimate = activeIntimate(intimateSetup(store, chatKey));
    const rel = normalizeRelations(store.relationsOf?.(setupKeyFor(store, chatKey)));
    const resolvePerson = name => {
        const exact = String(name ?? '').trim();
        const hits = (base.names ?? []).filter(n => n === exact || (rel?.人 ?? []).some(p => p.名 === n && [p.名, ...(p.又名 ?? [])].includes(exact)));
        return hits.length === 1 ? hits[0] : null;
    };
    return { ...base, resolvePerson, intimate, intimateProgress: currentIntimateProgress(store, chatKey, intimate), carded: n => roster.some(e => isCard(e) && e.name === n), pace: paceFor(store, chatKey) };
}
export function currentIntimateProgress(store, chatKey, lines = activeIntimate(intimateSetup(store, chatKey)), through = Infinity) {
    const saved = (store.intimateProgressOf?.(chatKey) ?? []).filter(r => r.pos == null || r.pos <= through);
    return lines.map(line => saved.find(r => intimatePair(r['谁和谁']) === intimatePair(line.谁) && [line.现在, ...line.阶梯].includes(r.现在))
        ?? { 谁和谁: line.谁, 现在: line.现在, 依据: '开局原文', day: null, pos: null, source: 'setup' });
}
export function intimateProgressFor(store, records, chatKey, context = null, { items, responses } = {}) {
    const lines = activeIntimate(intimateSetup(store, chatKey));
    if (!lines.length) return [];
    const s = context ?? storyContext(store, records ?? { visible: () => [], openIdeas: () => [] }, chatKey);
    const through = s.messages.at(-1)?.pos ?? -1;
    const current = currentIntimateProgress(store, chatKey, lines, through);
    items ??= store.menuOf(chatKey, { all: true, settledOnly: true, through }).filter(m => m.purpose === '亲密' && m.intimate);
    responses ??= readResponseFacts(store, records, chatKey, { through, menuIds: items.map(m => m.id) });
    const stops = store.intimateStopsOf(chatKey).filter(r => messageIn(s.messages, r));
    const byId = new Map(s.visible.map(r => [r.id, r]));
    const player = { avatar: 'user', name: s.userName };
    const roster = activeRoster([...new Map([...memberList(store, chatKey), ...s.roster, player]
        .map(p => [p.avatar, p])).values()]);
    const presentAt = presenceReader(store, s.chat, s.messages);
    return lines.map((line, i) => {
        const key = intimatePair(line.谁), now = current[i];
        const ownStops = stops.filter(r => intimatePair(r.people) === key);
        const readers = line.谁.map(name => {
            const person = resolveIdentity(roster, name).person;
            if (!person?.avatar) return null;
            const { avatar } = person, kind = memberReaderKind(avatar);
            const read = store.recordKnowledgeFor?.({ chatKey, avatar, kind }, { speakerName: name, through, projected: true });
            return { person, kind, read };
        });
        const samePlayer = (name, person) => sameIdentity(resolveIdentity(roster, name).person, person, roster);
        const known = source => {
            if (source.receiptParticipants) return readers.every(reader => reader && source.receiptParticipants.some(participant =>
                sameIdentity(participant, reader.person, roster) && (reader.kind !== 'user' || samePlayer(participant.name, reader.person))));
            const record = byId.get(source.recordId), message = record && messageIn(s.messages, source);
            return !!message && readers.every(reader => {
                const knowledge = reader?.read?.(record);
                if (!knowledge?.allow) return false;
                const { person, kind } = reader;
                if (!visibleTo({ message, viewer: person, userName: s.userName, roster })) return false;
                if (kind === 'user') return !message.is_user || samePlayer(message.name, person);
                // 旧稿没有卡身份时，按原楼的在场或确切的接收来源核知情。
                const authored = memberReaderKind(message.speaker) === 'card' && messageIsPerson(message, person, roster);
                const recipient = isPrivate(message) && (visOf(message)?.toAvatar ?? (message.is_user ? callAudienceOf(message)?.avatar : null));
                return authored || presentAt?.(person.avatar, message.pos) === true || knowledge.reason === 'offstage-exchange'
                    || !!recipient && sameIdentity({ avatar: recipient }, person, roster);
            });
        };
        const history = items.filter(m => line.谁.includes(m.who) && lines.filter(x => x.谁.includes(m.who)).length === 1)
            .flatMap(m => {
                const response = responses.get(m.id);
                const stopped = m.intimate_stop && ownStops.find(r => messageIn(s.messages, m.intimate_stop) === messageIn(s.messages, r));
                const completed = response?.completedSources?.findLast(known);
                const shown = response?.shownSources?.findLast(known);
                const missed = ['sunk', 'sunk_told'].includes(m.status) && !response?.choices.length;
                if (!stopped && !completed && !shown && !missed) return [];
                const proved = completed ?? shown;
                const sourceRecord = completed && byId.get(completed.recordId);
                const quotes = sourceRecord?.quotes ?? [];
                const evidenced = text => text && quotes.some(q => q.includes(text)) ? text : '';
                const pos = proved?.pos ?? stopped?.pos ?? m.settled_pos;
                const responseText = shown ? responseSummary({ ...response, completed: !!completed })
                    : completed ? responseSummary({ completed: true, choices: [] }) : '';
                const result = [shown && '拿出来了', responseText, stopped && '玩家喊停', missed && '沉底了'].filter(Boolean).join('；');
                return [{ id: m.id, title: m.title, pos: pos ?? -1, day: pos != null ? s.dayOf(pos + 0.5) : m.ready_day,
                    completed: !!completed, play: evidenced(m.intimate.玩法), place: evidenced(m.place),
                    reached: evidenced(m.intimate.走到哪) || quotes.join('、').slice(0, 120), left: evidenced(m.intimate.留下什么), result }];
            })
            .sort((a, b) => a.pos - b.pos || a.id - b.id).slice(-8);
        const pushes = new Set(), refusals = new Set();
        for (const r of s.visible) {
            const source = s.messages.find(m => sameText(m.fp, r.fp));
            if (!source?.is_user || !line.谁.includes(source.name) || r.fabricated || r.superseded_by || r.closed_by || !['现在','过去'].includes(r.tense)) continue;
            const other = line.谁.find(n => n !== source.name), text = String(r.text).replace(/[“”「」"']/g, '');
            // 两个完整名字和已发生的动作必须明确；不把拒绝别的事、假设或否定句算进来。
            if (/[？?]|如果|要是|假如|打算|想要|没有|并未|不曾/.test(text + '\n' + source.text)) continue;
            if (r.type === '做' && [`${source.name}推开了${other}`, `${source.name}推开${other}`].some(t => text.includes(t)) && source.text.includes('推开') && source.text.includes(other)) pushes.add(r.fp);
            if (r.type === '说' && [`${source.name}对${other}明确说不`, `${source.name}向${other}明确说不`].some(t => text.includes(t)) && /说[“「"']?不/.test(source.text) && source.text.includes(other)) refusals.add(r.fp);
        }
        return { people: line.谁, current: now.现在, basis: now.依据, source: now.source,
            day: now.pos != null ? s.dayOf(now.pos + 0.5) : now.day, history,
            stops: ownStops.slice(0,3).reverse().map(r => ({ day: r.pos != null ? s.dayOf(r.pos + 0.5) : r.story_day, place: r.place, part: r.part })), pushes: pushes.size, refusals: refusals.size };
    });
}
function intimateScene(store, records, chatKey, present = []) {
    const tl = timelineFor(store, records, chatKey);
    const board = boardFor(store, records, chatKey, { present, timeline: tl });
    return { place: board?.camera?.place || '', day: tl.today, part: tl.part ?? null };
}
export function intimateStopped(store, records, chatKey, { present = [], record = false } = {}) {
    const raw = store.getMeta?.(`intimate_stop:${chatKey}`);
    if (!raw) return false;
    let stop;
    try { stop = JSON.parse(raw); } catch { return true; }
    const now = intimateScene(store, records, chatKey, present);
    // 不明的地方、时段不能当作换场；换日也算换了时间。
    const changed = (stop.place && now.place && stop.place !== now.place) || (stop.part && now.part && stop.part !== now.part) || now.day !== stop.day;
    if (changed && record) store.setMeta(`intimate_stop:${chatKey}`, null);
    return !changed;
}
export function stopIntimate(store, records, chatKey, { present = [] } = {}) {
    const scene = intimateScene(store, records, chatKey, present);
    store.setMeta(`intimate_stop:${chatKey}`, JSON.stringify(scene));
    store.logIntimateStop(chatKey, activeIntimate(intimateSetup(store, chatKey)).map(r => r.谁), scene);
    const settled = new Map((store.menuOf?.(chatKey, { settledOnly: true }) ?? []).map(m => [m.id, m]));
    let withdrawn = 0;
    for (const m of store.menuOf?.(chatKey) ?? []) if (m.purpose === '亲密' && (m.status === 'pocket' || (m.status === 'used' && ['waiting', 'pocket'].includes(settled.get(m.id)?.status)))) {
        store.updateMenu(chatKey, m.id, { status: 'waiting', by: '玩家', why: '/停：这一场暂停，换场后恢复' });
        withdrawn++;
    }
    return { stopped: true, withdrawn };
}
export function intimateAllowed(store, records, chatKey, { present = [], record = false } = {}) {
    if (intimateStopped(store, records, chatKey, { present, record })) return () => false;
    const rows = activeIntimate(intimateSetup(store, chatKey));
    return m => rows.some(x => x.谁.includes(m.who));
}
export function withdrawIntimateForTier(store, chatKey) {
    if (promptOptionsFor(store, chatKey).tier !== 'SFW') return 0;
    const settled = new Map((store.menuOf?.(chatKey, { settledOnly: true }) ?? []).map(item => [item.id, item]));
    let withdrawn = 0;
    for (const item of store.menuOf?.(chatKey) ?? []) if (item.purpose === '亲密' && (item.status === 'pocket' || (item.status === 'used' && ['waiting', 'pocket'].includes(settled.get(item.id)?.status)))) {
        store.updateMenu(chatKey, item.id, { status: 'waiting', by: '系统', why: 'SFW 档不用亲密线' }); withdrawn++;
    }
    return withdrawn;
}
// 递给牵头人的那一句（T013）：有哪格写哪格；旧件没有玩法、存的是"新在哪"，照旧写它
export const intimateDetail = m => {
    const x = m.intimate;
    if (!x) return '';
    return [x.名目 && `${m.who}此刻出手，是因为${x.名目}`, x.玩法 ? `这一件玩的是${x.玩法}` : x.新在哪, x.怎么带 && `怎么带：${x.怎么带}`,
        x.加入?.length && `${x.加入.join('、')}会加进来`, x.走到哪 && `这一件${x.走到哪}`].filter(Boolean).join('；');
};
const intimateSlotVersion = (store, chatKey, timeVersion = '') => {
    const data = store.setupOf?.(setupKeyFor(store, chatKey))?.data?.亲密线;
    const stop = store.getMeta?.(`intimate_stop:${chatKey}`);
    const prompt = promptOptionsFor(store, chatKey);
    const revision = store.getMeta?.(`plan_revision:${chatKey}`);
    const base = prompt.tier === DEFAULT_TIER && prompt.pack === DEFAULT_PACK
        ? (data?.length || stop ? `${SLOT_CODE}:${createHash('sha256').update(JSON.stringify([data, stop])).digest('hex').slice(0, 16)}` : SLOT_CODE)
        : `${SLOT_CODE}:${createHash('sha256').update(JSON.stringify([data, stop, prompt.version])).digest('hex').slice(0, 16)}`;
    const timed = `${base}${timeVersion}`;
    return revision ? `${timed}:plan-${revision}` : timed;
};

function playOptions(store, chatKey, opts) {
    return playModeOf(store, chatKey) === 'memory' ? { ...opts, contacts: { enabled: false }, absence: { ...opts.absence, mode: 'pause' }, planner: { record: false }, situation: null, drift: { prices: false, long: false } } : opts;
}
const fullPlay = (store, chatKey) => playModeOf(store, chatKey) === 'full';
const declaredCard = (groups, speaker) => speaker !== CAMERA && groups.some(g => g.卡.includes(speaker));
function stripNul(out) {
    const clean = text => text.replaceAll('\0', '');
    out.text = clean(out.text);
    for (const key of Object.keys(out.parts ?? {})) out.parts[key] = clean(out.parts[key]);
}
const canWitness = stance => !stance || stance.status === 'present';
const staleSlot = () => ({ text: '', mode: 'stale', final: false });
function captureAccess(store, chatKey, scope = {}) {
    const external = store.externalVersion?.();
    let changes = store.changeVersion?.();
    const read = () => store.authorizationVersion ? store.authorizationVersion(chatKey, scope, external) : '';
    const epoch = store.authorizationEpoch?.(chatKey, external), stamp = read();
    const valid = () => {
        if (stamp === null || store.externalVersion?.() !== external) return false;
        const current = store.changeVersion?.();
        if (current !== undefined && current === changes && !store.db?.isTransaction) return true;
        if (store.authorizationEpoch?.(chatKey, external) !== epoch || read() !== stamp) return false;
        if (!store.db?.isTransaction) changes = current;
        return true;
    };
    valid.commit = store.commitSlot;
    return { stamp, epoch, external, valid };
}
function slotComposer(prepare, finish) {
    return async (store, records, args, opts = {}, valid = null, deliver = null) => {
        if (args.speaker !== CAMERA) {
            const own = readerView(store, records, args.chatKey, args.speaker, args.speakerName);
            if (own.store !== store) opts = { ...opts, recallCache: {} };
            ({ store, records } = own);
        }
        if (valid) return prepare(store, records, args, opts, valid, deliver, finish);
        const capture = () => captureAccess(store, args.chatKey, { reader: args.speaker });
        const result = await prepare(store, records, args, opts, capture().valid, out => ({ out, access: capture() }), finish);
        return result?.access.valid() ? result.out : staleSlot();
    };
}
const CALL_GAP_TEXT = {
    private: '（刚才〔玩家〕走开去和人通话，说了什么你没听见。）',
    oneSide: '（那一头刚回了话，具体说了什么你没听清。）',
};

function callGapLine(messages, avatar, userName) {
    const viewer = { avatar };
    const lastReply = messages.findLastIndex(m => !m.hidden && !m.is_user && m.speaker === avatar);
    const after = messages.slice(lastReply + 1);
    const unseen = m => !m.hidden && m.callContext?.room.includes(avatar) && !visibleTo({ message: m, viewer, userName });
    const closedPrivate = after.some((m, i) => {
        const before = (i ? after[i - 1] : messages[lastReply])?.callContext;
        return before?.room.includes(avatar) && before.calls.some(call => call.mode === '私密'
            && !m.callContext?.calls.some(next => next.avatar === call.avatar && next.since === call.since));
    });
    if (closedPrivate || after.some(m => callAudienceOf(m)?.mode === '私密' && unseen(m)))
        return renderPronouns(CALL_GAP_TEXT.private, { name: userName });
    const latestReply = after.findLast(m => !m.is_user && !m.hidden && callAudienceOf(m));
    if (latestReply && callAudienceOf(latestReply).mode === '只听这头' && unseen(latestReply))
        return renderPronouns(CALL_GAP_TEXT.oneSide);
    return '';
}

function slotCallGap(messages, { anchor, callAnchor }, scene, userName) {
    if (!scene.person?.avatar || scene.row?.status !== 'present' || !messages.some(m => m.callContext)) return '';
    const match = /^(\d+):(.+)$/.exec(callAnchor ?? '');
    const tip = match && messages[Number(match[1]) - 1];
    const scope = tip && sameText(tip.fp, match[2]) ? messages.slice(0, tip.pos + 1)
        : anchor === 'start' ? [] : uptoAnchor(messages, anchor);
    return callGapLine(scope, scene.person.avatar, userName);
}

const offerHeldAt = (item, speaker, pos) => Number.isInteger(pos) && item.held_pos === pos && item.held_by === speaker;

// 纯专属件首次碰到题面仍竞争露面。同一格重算时只复用该格原先实际递出的一件。
function isFirstExclusiveOffer(pocket, speaker, pos, selection) {
    const replaysFirstOffer = pocket.offered_n === 1 && offerHeldAt(pocket, speaker, pos)
        && (selection?.near === menuDeliveryKey(pocket.id) || selection?.main === menuDeliveryKey(pocket.id));
    return pocket.status === 'pocket' && hasOnlyExclusiveResponse(pocket) && (!pocket.offered_n || replaysFirstOffer);
}

function retainedAnchorPocket(pocket, candidates, store, records, args, opts, messages) {
    if (!pocket) return null;
    const { chatKey, anchor, present, speakerName, speaker } = args;
    const scoped = uptoAnchor(messages, anchor);
    const contact = travelContactFor(store, records, chatKey, {
        menu: [pocket], messages: scoped, anchor, board: args.board,
        reader: speaker, camera: speaker === CAMERA,
        readerName: speaker === CAMERA ? scoped.findLast(m => m.is_user)?.name : speakerName || speaker,
    });
    if (!contact(pocket)) return null;
    if (entryOf(pocket) === '到现场') {
        const place = pocketScenePlace(store, chatKey, args.board, uptoAnchor(messages, anchor));
        const roster = activeRoster(store.getCast?.(setupKeyFor(store, chatKey)) ?? []);
        const names = nameFinder(normalizeRelations(store.relationsOf?.(setupKeyFor(store, chatKey))), roster.map(person => person.name));
        if (!atEventPlace(pocket, place, routePlaces(store, records, chatKey, names, uptoAnchor(messages, anchor)))) return null;
    }
    if (hasPocketAccess(pocket)) {
        const availability = pocketAvailabilityFor(store, records, chatKey, {
            messages: uptoAnchor(messages, anchor), present, speaker: speakerName || speaker, planner: opts.planner,
        });
        if (availability.get(pocket.id)?.allowed !== true) return null;
    }
    if (['void', 'expired', 'sunk', 'sunk_told'].includes(pocket.status)
        && candidates.some(p => p.candidate.contactFollowup)) return null;
    return pocket;
}

setOptionalWaitNotices({ noticeEvidenceFor, leadOf });
setOptionalWaitRank(rankByOverlap);

export const composeSlot = slotComposer(
async function prepareSlot(store, records, args, opts, valid, deliver, finishSlot) {
    const settle = finish => {
        const write = () => valid() && (opts.canDeliver?.() ?? true) ? deliver(finish()) : null;
        return store.commitSlot ? store.commitSlot(write) : write();
    };
    const { chatKey, speaker, speakerName } = args;
    opts = playOptions(store, chatKey, opts);
    const chat = store.requireChat(chatKey);
    const fit = roomFit(args.room);
    if (fit.anomaly && opts.recordReplay) store.logEvent?.(chatKey, 'slot_room_anomaly', { measure: fit.anomaly });
    if (chat.test_slot || !records) return settle(() => {
        const text = chat.test_slot ? testContent({ speakerName: speakerName || speaker, total: store.status({ chatKey }).total }) : '';
        const required = displayLength({ text }, args.gapOnly, opts.callGap ?? '');
        return fit.spare != null && (fit.spare === 0 || required > fit.spare)
            ? capacityExit(store, chatKey, fit, required, opts.recordReplay)
            : { text, final: true, mode: chat.test_slot ? 'test' : 'none' };
    });
    // 离开记一笔、世界往前走的那些写，都在折那一步（advance，buildSlot 组格前、同步后各跑一次）；这里只读
    const messages = store.currentMessages(chatKey);
    args = { ...args, ...turnInput(store, chatKey, speaker, args.anchor, args.recentUser, args.recent) };
    // 镜头（N-276）：照玩家的眼睛看——旧事、此刻的样子、约定按玩家拿；口袋按镜头递
    const camera = speaker === CAMERA;
    // 玩家的名字：新窗口头一句可能还没同步过来，镜头就用扩展传来的在场名单的头一个（就是玩家）
    const userName = [...messages].reverse().find(m => m.is_user)?.name ?? (camera ? args.present?.[0] : undefined);
    const eyes = camera ? { ...args, speakerName: userName ?? '玩家', present: args.present?.length ? args.present : [userName].filter(Boolean), camera: true } : args;
    const pending = camera ? false : await awaitAway(store, chatKey, args.speaker, opts.absence);
    if (!valid()) return null;
    const pendingLedger = slotPending(store, records, { ...eyes, speakerName }, messages);
    // 约定（N-268）：先算好——"今天说好的"那一块给了的，"惦记着"里不再重复
    let promised = null;
    try { promised = promisesFor(store, records, eyes); } catch {}
    const asked = asksPast(args.recentUser, scaleFor(store, chatKey));
    const reference = asked ? RECALL_CHARS_ASKED : RECALL_CHARS;
    const current = opts.slot?.maxChars ?? SLOT_CHARS;
    const pool = fit.pool ?? (Number(args.room?.tokens) > 0 && Number.isFinite(Number(args.room.tokens))
        ? Math.round((BASE_CHARS + current + reference + EPISODE_CHARS) * fit.s) : null);
    // 她的身子她说了算（bodyGuardFor）：镜头照玩家的眼睛看，按玩家知道的
    const guard = bodyGuardFor(store, records, chatKey, { anchor: args.anchor ?? null, recentUser: args.recentUser ?? '', knower: camera ? userName : speakerName || speaker, userName,
        speaker: args.speaker, absence: opts.absence ?? null, camera, carry: (opts.mood ?? {}).carry !== false });
    const scene = slotScene(store, records, args);
    const beforeAssembly = store.changeVersion?.();
    const groups = store.cachedDeclarations ? declarationGroupsOf(store, setupKeyOfChat(store, chat)) : [];
    const withoutKnowledge = camera && groups.length ? {} : null;
    const protectAfter = groups.length === 0 ? false : declaredCard(groups, speaker);
    const plainScale = fit.pool == null ? fit.s : Math.max(fit.s, pool / reference);
    // 模型候选范围沿用原来的容量比例与剩余容量收缩，程序回忆独立按总池放宽。
    const scale = fit.spare == null ? fit.s : Math.min(fit.s, Math.round(Math.max(SCALE_MIN,
        (fit.spare - BASE_CHARS - SLOT_CHARS) / (RECALL_CHARS_ASKED + EPISODE_CHARS)) * 100) / 100);
    const recallBasis = JSON.stringify([args.recentUser, args.recent, args.present, correctionRev(store, chatKey), recallTimeKey(store, records, chatKey, opts.recallCache)]);
    const previousRecall = opts.reuseAssembly && opts.previousRecall?.basis === recallBasis ? opts.previousRecall : null;
    const base = await memorySlot(store, records, eyes, { ...opts, previousSense: previousRecall?.sense, skipOpen: promised?.shownIds ?? null, pendingLedger, scale, plainScale, episodes: store.episodesOf?.(chatKey) ?? [], guard, valid }, withoutKnowledge);
    if (!base || !valid()) return null;
    const backstory = opts.reuseAssembly
        ? previousRecall?.backstory && new Map(previousRecall.backstory)
        : await backstoryScores(store, chatKey, args.recentUser, opts.vectors);
    const backstoryPick = backstoryMatches(backstory);
    return settle(() => {
        const changed = beforeAssembly !== store.changeVersion?.();
        const termsLedger = changed && !camera ? slotPending(store, records, eyes) : pendingLedger;
        const earlierTerms = !camera && termsLedger ? earlierTermsFor(store, records, eyes, guard, termsLedger, promised) : null;
        const result = finishSlot(store, records, args, { ...opts, earlierTerms }, { chat, messages, camera, eyes, userName, pending, pendingLedger, promised, fit, pool, reference, current, guard, scene, protectAfter, base, backstoryPick, withoutKnowledge });
        if (result.replay && (base.sense || backstory))
            result.replay.recall = { basis: recallBasis, sense: base.sense && [...base.sense], backstory: backstory && [...backstory] };
        return result;
    });
},
function finishSlot(store, records, args, opts, { chat, messages, camera, eyes, userName, pending, pendingLedger, promised, fit, pool, reference, current, guard, scene, protectAfter, base, backstoryPick, withoutKnowledge }) {
    const { chatKey, speaker, speakerName } = args;
    const eventContext = eventsForSlot(store, records, args, { camera, chat, scene, guard, base });
    const arrangementOf = candidateArrangements(store, records, args, eventContext);
    const { lines: extra, blocks = null, contact, carry = [], linger = [], dayOf: seenDayOf = null, historyTimeline, stance = null, promiseReplay = null } = extrasFor(store, records, eyes, { ...opts, pendingAway: pending, pendingLedger, backstoryPick, promised, guard, scene, protectAfter, arrangementOf }, base);
    const name = camera ? CAMERA_NAME : speakerName || speaker;
    // 隔着消息、电话的人没"进门"：旧事那段开头那句换成人不在这儿（试玩 10/13：他发消息来，场记写他刚到场、进门之前的事没看见）
    const arrival = stance && !['present', 'arrived'].includes(stance.status)
        ? text => text.split('\n').map(l => l.startsWith(`${name}刚到场。`) ? stance.status === 'remote' ? `${name}这会儿隔着${stance.way || '消息／电话'}，人不在这儿；这里之前发生的事、说过的话，${name}没看见也没听见，除非有人告诉过${name}。` : `${name}人不在这儿；在场情况没有确认。` : l).join('\n') : null;
    let allowed = null;
    if (!base.render && arrival && base.text) base.text = arrival(base.text);
    if (base.render && protectAfter && base.mode !== 'narrative') {
        const { plainHits, hits, state, open, lessons = [] } = base.material;
        const rows = [...(plainHits ?? hits), ...state, ...open, ...lessons];
        allowed = new Set(rows.filter(r => ownRecord(r, speaker)));
    }
    const recall = cap => {
        if (!base.render) return base;
        const projection = allowed && { allowed, arrival };
        const ids = [];
        const text = base.render({ cap, ids }, projection);
        return { ...base, text: !projection && arrival ? arrival(text) : text, ids, approved: projection?.text };
    };
    // 情绪余波（mood.mjs）：前几格给过、他心里还没过去的，接着给他之后的开口；平常戏里持续几天的"改变"也在这里。
    const mood = opts.mood ?? {};
    const on = mood.carry !== false;
    const prior = on && store.carryBefore ? store.carryBefore({ chatKey, speaker, anchor: args.anchor ?? null }) : [];
    const at = parseInt(args.anchor ?? '', 10);
    // 那一格有个总长度（9/27 审计：一般 830 字、长的两三千字，前台一次读太多就每件都去碰）：超了就按次序让位——
    // 底色和顺带一提先让，再是别人的口袋，再是他自己牵头的；眼下正在说的、玩家伸了手的不让。让掉的口袋还在口袋里，下回再给。
    // 离开期间的推演按玩家说的改过了：前几格留下的余波换成改过的那一份（改过后没了的那一项就不再给）。
    const revised = (store.absences?.(chatKey) ?? []).filter(a => a.story_status === 'ready' && a.story?.已按玩家改);
    const byId = new Map();   // 前几格记的推演编号（原来那条、或另存前的那条）→ 改过的每一项
    for (const a of revised) {
        const texts = new Map(awayCarry(a.story, { name, userName: userName ?? '对方', same: samePerson, id: a.id, days: a.days }).map(c => [c.key.split(':').slice(2).join(':'), c.text]));
        for (const id of [a.id, a.story.改自].filter(x => x != null)) byId.set(String(id), texts);
    }
    // 玩家交代其实没空白（实际 0 天，质量窗 10/3）：这次离开留下的余波都撤（回来那一段、电话、推演出来的那几股劲）
    const voided = new Set((store.absences?.(chatKey) ?? []).filter(a => a.days === 0).flatMap(a => [a.id, a.story?.改自].filter(x => x != null).map(String)));
    let carryMenu, carryAvailability, carryRefusals, carryContact;
    const pocketOf = key => {
        carryMenu ??= new Map((store.menuOf?.(chatKey) ?? []).map(m => [m.id, m]));
        return carryMenu.get(Number(/^pocket:(\d+)$/.exec(key)?.[1]));
    };
    const resolve = key => {
        if (/^pocket:\d+$/.test(key ?? '')) {
            const m = pocketOf(key);
            carryRefusals ??= refusalState(store, records, chatKey, { through: uptoAnchor(messages, args.anchor).at(-1)?.pos ?? -1 });
            if (m && (carryRefusals.hold(m.id) || arrangementOf(m))) return null;
            carryContact ??= travelContactFor(store, records, chatKey, {
                menu: [...carryMenu.values()], messages: uptoAnchor(messages, args.anchor), anchor: args.anchor,
                board: scene.board, reader: speaker, readerName: name, camera,
            });
            if (m && !carryContact(m)) return null;
            if (m?.purpose === '亲密' && (camera || m.who !== (speakerName || speaker) || !intimateAllowed(store, records, chatKey, { present: args.present })(m))) return null;
            if (hasPocketAccess(m)) {
                carryAvailability ??= pocketAvailabilityFor(store, records, chatKey, { messages: uptoAnchor(messages, args.anchor), present: args.present });
                if (carryAvailability.get(m.id)?.allowed !== true) return null;
            }
        }
        const v = /^(?:away|return|phone):(\d+)/.exec(key ?? '');
        if (v && voided.has(v[1])) return null;
        const m = /^away:(\d+):(.*)$/.exec(key ?? ''); const texts = m && byId.get(m[1]); return texts ? texts.get(m[2]) ?? null : undefined;
    };
    // 余波里说她伤病的那一截按守门切（"以为她伤得重、药还没送来"不跨几轮一直带着；她提了身子才算进那两条）
    const carried = carryParts(prior, { name, userName: userName ?? '对方', now: Number.isFinite(at) ? at : messages.length, current: carry, dayOf: seenDayOf, resolve, timeScale: scaleFor(store, chatKey),
        cut: c => /^pocket:\d+$/.test(c.key) ? cutPocketCarry(c, guard.candidate, pocketOf(c.key)?.who ?? name) : guard.carry(c),
        sourcePos: c => {
            const id = /^(?:away|return|phone):(\d+)/.exec(c.key ?? '')?.[1];
            const absence = id ? (store.absences?.(chatKey) ?? []).find(a => String(a.id) === id) : null;
            return absence?.from_pos == null ? null : absence.from_pos + 0.5;
        },
        tag: (day, today, pos) => historyTime(historyTimeline, pos, { day, today }) });
    const scopedBlocks = (blocks ?? []).filter(p => !camera || p.scope !== 'person');
    const proposed = [...(camera ? scopedBlocks : (blocks ?? [{ tier: 0, lines: extra, scope: 'person' }])),
        { tier: 0, lines: carried.near, scope: 'person' }, { tier: 1, lines: carried.later, place: 'back', scope: 'person' },
        { tier: 2, lines: on ? linger : [], place: 'back', scope: 'person' }].filter(p => !camera || p.scope !== 'person');
    const ranked = rankSlotCandidates(proposed);
    // offered 已挂在这个锚点时，重组仍选同一件；计数变化不能把下一件顶上来。
    // menuOf 只重放本窗口有效的步骤，删改或分叉撤回后不会锁住旧件。
    // anchor 的数字是消息条数；updateMenu 写入的 at.pos 是末条消息的零起始位置，所以对齐 at - 1。
    const givenPockets = opts.planner?.record === false || !Number.isFinite(at) ? []
        : (store.menuOf?.(chatKey, { speaker: speakerName || speaker }) ?? []).filter(m => offerHeldAt(m, speakerName || speaker, at - 1));
    const givenPocket = retainedAnchorPocket(givenPockets.find(m => entryOf(m) !== '眼前'), ranked.candidates, store, records, { ...args, board: scene.board }, opts, messages);
    const givenNear = givenPockets.find(m => entryOf(m) === '眼前');
    const { chosen, chosenNear } = chooseSlotCandidates(ranked, { selection: opts.selection, givenPocket, givenNear });
    const all = proposed.filter(p => !p.candidate || p.candidate.carry || p === chosen || p === chosenNear);
    protectSelectedContact(chosen);
    protectSelectedContact(chosenNear);
    const displayLines = new Map(all.map(p => [p, dedupHistoryLines(p.lines)]));
    const events = args.gapOnly ? [] : eventSlotVariants(slotEventsFromContext(eventContext));
    pool ??= events.length ? Math.round((BASE_CHARS + current + reference + EPISODE_CHARS) * fit.s) : null;
    const split = opts.slot?.split !== false;
    const episodeArgs = {
        name, speaker, person: scene.person, text: args.recentUser, hits: episodeHits(base.material), messages,
        roster: (store.getCast?.(setupKeyOfChat(store, chat)) ?? []).map(e => e.name),
        count: episodeCountFor(args.room, fit.s),
    };
    const episodes = camera || opts.episodes === false ? null :
        episodeBlock(store, records, chatKey, { ...episodeArgs, candidates: pool != null, cap: Math.round(EPISODE_CHARS * fit.s) });
    const category = p => p.place === 'recall' ? 2 : ['base', 'back', 'world'].includes(p.place) ? 0 : 1;
    const budget = classifySlotParts(all, [BASE_CHARS, current, reference, EPISODE_CHARS], category);
    // 整组原行独立参与试排，不进入普通分块与逐行整理。
    for (const part of events.flat()) {
        all.push(part);
        displayLines.set(part, part.lines);
    }
    const token = opts.recordReplay || protectAfter ? crypto.randomUUID() : null;
    const render = (kept, base, episode) => {
    const aftermath = protectAfter && all.find(p => p.aftermath && kept.has(p))?.aftermath;
    // 与回放标记共用成品位置：3 为禁行，4 为标题，5 为放行。
    const afterKinds = aftermath && [4, ...aftermath.indices.map(i => ownRecord(aftermath.selected[i - 1], speaker) ? 5 : 3)];
    const mark = (line, kind) => line && token && (kind >= 3 && kind <= 5 || opts.recordReplay) ? line.replace(/^(· |)/gm, (_, bullet) => bullet + token + kind) : line;
    const eventLines = dedupEventLines(kept, base.text, displayLines, p => p === chosen || p === chosenNear);
    const partsFor = p => eventLines?.get(p) ?? displayLines.get(p);
    const rowsOf = blocks => blocks.flatMap(p => {
        const lines = partsFor(p);
        if (afterKinds && p.aftermath) return lines.map((line, i) => mark(line, afterKinds[i]));
        if (p.scope?.description) return lines.map(line => mark(line, 0));
        return p === promiseReplay?.block ? lines.map(line => mark(line, 6)) : lines;
    });
    const more = rowsOf(all.filter(p => kept.has(p)));
    const out = { ...base, contact: chosen?.candidate.kind === 'contact' && kept.has(chosen) ? contact : null, carry, room: fit, blocks: all.filter(p => kept.has(p)).map(p => ({ tier: p.tier, lines: partsFor(p), place: p.place, scope: p.scope?.description ?? p.scope })), text: !more.length ? base.text : base.text ? `${base.text}\n${more.join('\n')}` : finish(base.material.name, more, token ? text => stripReplayMarks(text, token).length : undefined, null, Infinity) };
    if (episode) out.text = out.text ? `${out.text}\n${episode}` : episode;
    const tail = [];   // 末尾那几句提醒（分块放时进"眼下这一轮"）
    const say = line => { if (line) { tail.push(line); out.text = out.text ? `${out.text}\n${line}` : line; } };
    // 她提了身子（照她写的来，关心一句就够）、说已经好了（按好了写）：那几块之后一句，一格只一次
    say(guard.note({ soft: args.soft !== false }));
    // 材料里提到用户用的是第三人称（"她""他"），前台会跟着在正文里改口：末尾提醒一句，人称照它一直以来的写法。
    // 镜头不是哪个人（试玩 10/6：旁白卡是空的，上文全是别人用"我"写的，旁白跟着用他的口吻写了一整段）
    if (out.text && userName && !camera) say(`（${split ? '场记里' : '上面'}用第三人称提到${userName}，只是材料的写法；正文里对${userName}的称呼和人称，照你一直以来的写法。）`);
    // 群聊里别人括号里写的心里话也在上文里，前台会当成听见了（实测：别人心里算的账，刚进门的人张口就说了）。
    // 他不知道的别让前台自己补上、猜中（试玩 9/30）
    if (out.text) say(renderPronouns("（别人括号里写的心里话，你听不见也看不见；你只知道他们说出口的话和看得见的动作。场记和聊天里都没有的别人的内情、底细、秘密，〔当事人〕不知道，别替〔当事人〕补全，也别让〔当事人〕猜中。）", { person: name }));
    if (!camera) say(slotCallGap(messages, args, scene, userName));
    const cameraDef = camera ? cameraRule(userName ?? '玩家', scene.people.filter(p => p.status === 'present' && p.name !== userName).map(p => p.name), { remote: scene.people.filter(p => p.status === 'remote'), cards: cameraCards(store, records, { chatKey, storyId: chat.story_id, anchor: args.anchor, present: args.present ?? [], recentUser: args.recentUser ?? '', contacts: opts.contacts, planner: opts.planner }) }) : '';
    if (camera && split) say(cameraNudge(userName ?? '玩家'));
    // 给前台的那一句口味：这一轮对用户这句话怎么接，由前台当场定。
    say(mood.cue && !camera ? cueLine({ name, userName: userName ?? '对方', recentUser: args.recentUser }) : null);
    // 他用滥的路数、最近两条的模子、上一条的复述开头，合成一句（varyFor）
    say(mark(varyFor(store, { chatKey, speaker, name, userName, messages: uptoAnchor(messages, args.anchor), fresh: opts.fresh, pace: opts.pace }), 1));
    // 往下接（pace.mjs）：用户只应了一声，别把上一段再演一遍；他上一段问了不在场的人话，别干等。
    if (opts.pace?.enabled !== false && !camera) {
        const names = (store.getCast?.(setupKeyOfChat(store, chat)) ?? []).map(e => e.name);
        const upto = uptoAnchor(messages, args.anchor);
        say(onwardLine({ messages, speaker, name, userName: userName ?? '对方' }));
        say(absentAskLine({ messages, speaker, name, names, present: args.present ?? [] }));
        const taken = { messages: upto, speaker, name, userName: userName ?? '对方', remote: stance?.status === 'remote' };
        if (taken.remote || canWitness(stance)) {
            const sees = taken.remote ? undefined : turnSources(store, chatKey, speaker, args.anchor).sees;
            say(takenLine({ ...taken, sees }));
        }
    }
    // 这一条的范围（用户 10/2，横向生长）：只写眼前这几分钟，停在对方能接的地方；对方没动，场面不挪、时间不跳。放在最末。
    if (opts.pace?.scope !== false && opts.pace?.lateral !== false && !camera) say(mark(scopeLine({ userName: userName ?? '对方' }), 2));
    if (camera) out.text = out.text ? `${cameraDef}\n${out.text}` : cameraDef;   // 整格（预览、不分块时）也带定义
    if (out.text) out.text = soften(out.text);
    if (split && out.text) {
        const linesOf = place => rowsOf(all.filter(p => kept.has(p) && (p.place ?? 'now') === place));
        const block = (place, lines) => (lines.length ? soften([HEADS[place](name), ...lines].join('\n')) : '');
        const recall = [base.text, ...linesOf('recall')].filter(Boolean);
        out.parts = {
            world: block('world', linesOf('world')),
            base: [cameraDef, block('base', linesOf('base')), block('back', linesOf('back'))].filter(Boolean).join('\n\n'), mid: block('mid', linesOf('mid')),
            recall: [episode, !recall.length ? '' : soften(wrap(base.text ? recall.join('\n') : finish(name, recall, undefined, null, Infinity)))].filter(Boolean).join('\n\n'),
            now: block('now', [...linesOf('now'), ...tail]),
        };
    }
    const afterMark = afterKinds && afterMarkPattern(token);
    const history = text => withHistoryContext(text, userName, afterMark ? (hint, line) => {
        const kind = afterMark.exec(line)?.[1];
        return kind ? mark(hint, kind) : hint;
    } : null);
    out.text = history(out.text);
    let partsChecked = 0;
    if (out.parts) {
        let added = false;
        for (const key of Object.keys(out.parts)) {
            if (added) break;
            const text = history(out.parts[key]);
            partsChecked++;
            added = text !== out.parts[key]; out.parts[key] = text;
        }
    }
    const measureText = text => token ? stripReplayMarks(text, token) : text;
    out.budgetLength = slotLength(measureText(out.text), out.parts && Object.fromEntries(Object.entries(out.parts).map(([key, text]) => [key, measureText(text)])));
    cutCameraKnowledge(out, withoutKnowledge?.text, base.text, cameraDef, userName, partsChecked);
    if (base.approved != null && base.approved !== base.text) {
        out.text = replacePlainBase(out.text, base.text, base.approved, history);
        if (out.parts) {
            const format = recallHistory(out.parts, partsChecked, history);
            out.parts.recall = replacePlainBase(out.parts.recall, base.text, base.approved, format, episode);
        }
    }
    if (afterKinds) {
        const index = all.filter(p => kept.has(p)).findIndex(p => p.aftermath);
        if (afterKinds.includes(5)) out.blocks[index].lines = out.blocks[index].lines.filter((_, i) => afterKinds[i] !== 3);
        else out.blocks.splice(index, 1);
        out.text = cutAftermath(out.text, token);
        if (out.parts) out.parts.now = cutAftermath(out.parts.now, token);
    }
    // SQLite TEXT 在 NUL 处截断。声明卡定稿时先清理，再按同一份正文记录回放位置。
    if (protectAfter) stripNul(out);
    if (opts.recordReplay) out.replay = {
        text: takeReplayMarks(out, token), now: out.parts?.now ? takeReplayMarks(out.parts, token) : null,
        ...(promiseReplay && (!promiseReplay.block || kept.has(promiseReplay.block)) ? { promise: promiseReplay.basis } : {}),
        ...(protectAfter ? { clean: true } : {}),
    };
    if (pending) out.final = false;   // 推演还没回来：这一格先不钉住，左滑重来时能用上推好的
    return out;
    };
    const noCapacity = required => capacityExit(store, chatKey, fit, required, opts.recordReplay);
    const { kept, out, capacity, minimumMisses } = assembleSlot({
        all, episodes, events, fit, pool, gapOnly: args.gapOnly, asked: reference === RECALL_CHARS_ASKED, budget,
    }, {
        recall, render, slotLength, fitParts, capacityExit: noCapacity,
        legacyBase: parts => parts.filter(p => p.place === 'base'),
        legacyCurrent: () => all.filter(p => p.place !== 'base' && p.place !== 'recall'),
        legacyEpisode: () => soften(episodes?.join('\n') ?? ''),
        emptyEpisode: '',
        used: result => Math.max(slotLength(result.text, result.parts), result.budgetLength)
            + (result.mode === 'narrative' ? 0 : base.material.cutChars ?? 0),
        renderFrame: () => render(new Set(), { ...base, text: '', ids: [] }, ''),
        episodeText: count => episodes?.rows && count
            ? soften([episodes.head, ...episodes.rows.filter((_, i) => !episodes.order.slice(0, -count).includes(i))].join('\n')) : '',
        priority: p => p.scope === 'reply' || p === chosen || p === chosenNear,
    });
    return capacity ?? deliverSlotParts({ all, kept, out, chosen, chosenNear, fit, gapOnly: args.gapOnly, minimumMisses, opts }, {
        displayGapLength: result => displayLength(result, true, opts.callGap ?? ''),
        capacityExit: noCapacity,
    });
});

function eventsForSlot(store, records, args, { camera, chat, scene, guard, base }) {
    const { chatKey, speaker, anchor, through } = args;
    const groups = records.eventGroups?.(chatKey, { through });
    if (!groups?.length) return null;
    const turn = turnSources(store, chatKey, speaker, anchor);
    const raw = store.relationsOf?.(setupKeyOfChat(store, chat));
    const relation = raw ? normalizeRelations(raw) : null;
    const { same } = nameFinder(relation, turn.roster.map(p => p.name));
    return slotEventContext({ ...args, store, records, groups, relation, same, readStates: eventMaterialState, queryKeys: base.queryKeys, sense: base.sense }, {
        camera, turn, scene, guard, memberReaderKind, heardAt: presenceReader(store, chat, turn.upto),
        faces: () => cameraFaces({ roster: turn.roster, board: scene.board, rel: relation, statuses: ['present', 'remote'] }),
        timeline: messages => timelineFor(store, records, chatKey, messages),
        recall: text => asksPast(text, scaleFor(store, chatKey)),
        visible: through => promiseRefusalView(store, records, chatKey, records.visible(chatKey, { through }), through),
    });
}

function candidateArrangements(store, records, { chatKey, through }, eventContext) {
    let superseded, plans, byCandidate, byRecord, groups, objects;
    const fromRecord = recordId => {
        if (!superseded.has(recordId)) return null;
        byRecord ??= new Map();
        if (!byRecord.has(recordId)) byRecord.set(recordId, slotCandidateArrangementFromContext(eventContext, { recordId })
            ?? { superseded: true, historical: false, material: null });
        return byRecord.get(recordId);
    };
    return (candidate, directRecordId = null) => {
        superseded ??= supersededArrangements(records, chatKey, through);
        if (!superseded.size) return null;
        if (directRecordId != null) return fromRecord(directRecordId);
        if (!candidate) return null;
        plans ??= new Map();
        byCandidate ??= new Map();
        if (byCandidate.has(candidate.id)) return byCandidate.get(candidate.id);
        if (!plans.has(candidate.plan_id)) plans.set(candidate.plan_id, store.planById?.(candidate.plan_id));
        const plan = plans.get(candidate.plan_id);
        const recordId = arrangementRecord(candidate, superseded, plan?.brief, (supplied, matches) => {
            const owner = store.menuResponseOwner?.(candidate.id);
            if (!owner || !Number.isInteger(plan?.anchor_pos)) return null;
            groups ??= new Map((records.eventGroups?.(chatKey, { through }) ?? []).map(group => [group.id, group]));
            objects ??= new Map([...groups.values()].flatMap(group => group.members.map(row => [row.recordId, group.object])));
            const matching = records.visible(chatKey, { type: '说', through: plan.anchor_pos })
                .filter(row => supplied.has(row.id) && !row.source_unknown && row.promise
                    && matches(row, owner, groups.get(superseded.get(row.id)?.groupId)?.object ?? objects.get(row.id)));
            return matching.length === 1 && superseded.has(matching[0].id) ? matching[0].id : null;
        });
        const arrangement = fromRecord(recordId);
        const cause = arrangement && candidate.cause?.type === 'record'
            && eventContext?.material.visible.find(row => row.id === candidate.cause.id);
        const independent = cause?.type === '做' && !cause.guess && !cause.fabricated && cause.pos <= plan.anchor_pos
            && cause.id !== recordId && !arrangement.historicalIds?.includes(cause.id) && !arrangement.material?.ids.includes(cause.id);
        const result = independent ? { ...arrangement, independent: text => text?.trim() === cause.text.trim() } : arrangement;
        byCandidate.set(candidate.id, result);
        return result;
    };
}

function slotPending(store, records, { chatKey, speaker, speakerName, anchor, present, recentUser }, messages = store.currentMessages(chatKey)) {
    try {
        const upto = anchor ? uptoAnchor(messages, anchor) : messages;
        const knowsRefusal = slotKnows(store, { chatKey, speaker, name: speakerName, through: upto.at(-1)?.pos ?? -1 }) ?? (() => false);
        return pendingFor(store, records, chatKey, { anchor: anchor ?? null, present: present ?? [], recentUser: recentUser ?? '', timeline: timelineFor(store, records, chatKey, upto), knowsRefusal });
    } catch { return null; }
}

function recallHistory(parts, partsChecked, history) {
    return partsChecked > Object.keys(parts).indexOf('recall') ? history : text => text;
}

// 沿基线完成让位和历史提示选择后，按底文的位置替换。
function replacePlainBase(text, before, after, history, episode = null) {
    const show = base => soften(episode === null ? base : [episode, base && wrap(base)].filter(Boolean).join('\n\n'));
    const original = show(before), formatted = history(original);
    const rest = text.slice(formatted.length + 1);
    const kept = formatted === original ? show(after) : history(show(after));
    if (episode !== null && !after && rest) return [kept, wrap(rest)].filter(Boolean).join('\n\n');
    return [kept, rest].filter(Boolean).join('\n');
}

function ownRecord(r, speaker) {
    if (r.holder !== speaker || r.job_id == null || r.idea_ref != null || r.source_basis != null
        || !r.raw_text?.trim() || r.text !== r.raw_text) return false;
    const [part, ...rest] = recordParts(r);
    return !rest.length && part?.text === r.raw_text && part.sources.length === 1 && part.sources[0] === r;
}

const afterMarkPattern = token => new RegExp(token + '([345])');
// 排版已完成：标记覆盖每条的续行及附在组件上的历史提示。
function cutAftermath(text, token) {
    const rows = text.split('\n');
    const keepHead = rows.some(row => row.includes(token + '5'));
    return rows.filter(row => !row.includes(token + '3') && (keepHead || !row.includes(token + '4')))
        .join('\n').replace(new RegExp(token + '[45]', 'g'), '');
}

// 按基线完成排版后再切掉知情块，落在块内的历史提示随块一起去掉。
function cutCameraKnowledge(out, keptBase, baseText, cameraDef, userName, partsChecked) {
    if (keptBase == null || keptBase === baseText) return;
    const history = text => withHistoryContext(text, userName);
    const cut = (text, before, through, format) => {
        const prefix = text.slice(0, format(soften(before)).length);
        const rest = text.slice(format(soften(through)).length + 1);
        return [prefix, rest].filter(Boolean).join('\n');
    };
    out.text = cut(out.text, [cameraDef, keptBase].filter(Boolean).join('\n'), `${cameraDef}\n${baseText}`, history);
    if (out.parts) {
        const format = recallHistory(out.parts, partsChecked, history);
        const recall = cut(out.parts.recall, keptBase ? wrap(keptBase) : '', wrap(baseText), format);
        out.parts.recall = keptBase || !recall ? recall : wrap(recall);
    }
}

// 按事挑那几场经过时，旧账的先后：用户那句里在说以前的那一句（"之前……的时候""你说过"），它最对得上的那条在最前；
// 再是别的每一句最对得上的；再按相关度（试玩 10/5：一句里先说了个地名、后说到"之前在某处分别的时候"，挑中的是那个地名的两场）。
export function episodeHits(material) {
    if (!material?.hits?.length) return [];
    const rel = id => material.relevance?.get(id) ?? 0;
    const direct = material.hits.filter(r => material.direct?.has?.(r.id)).sort((a, b) => rel(b.id) - rel(a.id));
    const leads = (material.leads ?? []).map(l => ({ ...l, r: direct.find(r => r.id === l.id) })).filter(l => l.r)
        .sort((a, b) => (asksPast(b.piece) ? 1 : 0) - (asksPast(a.piece) ? 1 : 0) || rel(b.id) - rel(a.id)).map(l => l.r);
    return [...new Set([...leads, ...direct])];
}

// 给开口的人的那几场经过（episodes.mjs）：剧情日、时段按这个窗口此刻的日子算（用户后来改了哪天，跟着改）；最近 30 条以内前台自己看得见，按事挑时不重复给。
const EPISODE_RECENT = 30;
// 他那时在不在场：问主件（presenceAt，口径 B，D-415；T166 第 3 组）——to 那一楼他在不在；没区间的只认开场开口、单聊那位，空段＝没进过场。
// anchors 为 null（这个窗从没送过区间、系统不管）照老样子不拦（N-40）。摘要模型写"在场"偶尔把刚走、只被提到的人也算进去
function witnessed(store, chatKey, { name, speaker, person }) {
    const chat = store.requireChat(chatKey), messages = store.currentMessages(chatKey);
    const presentAt = presenceReader(store, chat, messages);
    if (!presentAt) return () => true;

    const cast = store.getCast?.(setupKeyOfChat(store, chat)) ?? [];
    // 窗口成员补足名册遗漏的卡，已登记的角色设置以名册为准。
    const members = activeRoster([...new Map([...memberList(store, chatKey), ...cast].map(m => [m.avatar, m])).values()]);
    const avatar = speaker && !speaker.startsWith('name:') ? speaker : null;
    const identity = avatar && person ? { person } : resolveIdentity(members, { name, avatar });
    const card = identity.person;
    if (!card?.avatar) return () => !avatar && identity.status !== 'ambiguous';

    let arrivals = [];
    try { arrivals = JSON.parse(store.getMeta?.(`arrivals:${chatKey}`) ?? '[]') ?? []; } catch {}
    // 场次摘要要求当面参加。远程方式按头像读取，姓名只用于摘要人物范围。
    let remote;
    return to => {
        if (!presentAt(card.avatar, to)) return false;
        remote ??= readRemoteAt({ knockLive: store.knockLiveFor?.(chatKey), confirmFloor: confirmFloorOf(store, chatKey),
            arrivals, anchors: JSON.parse(chat.anchors), members, messages, notes: store.stateNotesOf?.(chatKey) ?? [] });
        return !remote(to).some(row => row.avatar === card.avatar);
    };
}
export function episodeBlock(store, records, chatKey, { name, speaker, person, text = '', hits = [], messages = store.currentMessages(chatKey), roster = [], cap = EPISODE_CHARS, count = 2, candidates = false }) {
    const episodes = store.episodesOf?.(chatKey) ?? [];
    if (!episodes.length) return [];
    const seenTimeline = timelineFor(store, records, chatKey, messages, { seen: true });
    const seenPartBy = new Map(seenTimeline.rows.map(r => [r.pos, r.part]));
    let sawAt;
    return episodeLines(episodes, {
        name, text, dayOf: seenTimeline.dayOf, partAt: p => seenPartBy.get(p) ?? null, today: seenTimeline.today,
        knows: e => e.present.some(p => sameName(p, name, roster)) && (sawAt ??= witnessed(store, chatKey, { name, speaker, person }))(e.to_pos),
        hitPos: hits.map(r => r.pos), recentFrom: (messages.at(-1)?.pos ?? 0) - EPISODE_RECENT,
        when: d => timeTag(seenTimeline.today - d, { start: seenTimeline.start, today: seenTimeline.today, timeScale: seenTimeline.scale }), timeScale: seenTimeline.scale, cap, count, candidates,
    });
}

// 别人讲到一半停下的、他在场听了的（N-124，白皮书 §5.7 W2.3 ②）：最近 150 条以内、还没讲完的，至多两条。
const ASK_WINDOW = 150;
export function askLines(visible, { name, openIds, lastPos = 0, when = () => '' }) {
    const rows = visible.filter(r => r.type === '说' && r.unfinished && openIds.has(r.id) && r.holder_name && r.holder_name !== name
        && knownIn(r.audience, name) && lastPos - r.pos <= ASK_WINDOW).slice(-2);
    return rows.length ? [`${name}还想知道的（别人上回没讲完；有空当可以追问、对一对自己知道的，正说到别的要紧事就先放着）：`, ...rows.map(r => `· ${r.text}（${when(r)}）`)] : [];
}

// 群像里不在群里的人（N-274，用户 10/2：营地、帮派、酒吧的群像，前台只写有卡在场的那几个，旁边那一圈人像不存在）：
// 最近几条正文里写到的、名册或关系表里有的、不在这个群里开口的人，至少两个时提一句——他们要是就在这儿，写群像时也带一笔；
// 附上关系表里他现在是谁、和开口的人什么关系，免得写走样。只是被提起、人不在这儿的，前台自己分得清。
const CROWD_WINDOW = 3, CROWD_MIN = 2, CROWD_MAX = 6;
export function crowdLines({ messages = [], present = [], name, userName = null, player = [], rel = null, rosterNames = [], board = null }) {
    const { names, same } = nameFinder(rel, rosterNames);
    const boardHere = board?.people?.filter(p => p.status === 'present' || p.status === 'remote').map(p => p.name) ?? [];
    const here = [...(board ? boardHere : present), name, userName, ...player].filter(Boolean);
    const seen = names(messages.slice(-CROWD_WINDOW).map(m => m.text).join('\n')).filter(n => !here.some(h => same(h, n))).slice(0, CROWD_MAX);
    if (seen.length < CROWD_MIN) return [];
    const who = seen.join('、'), cut = (t, k) => (String(t ?? '').length > k ? `${String(t).slice(0, k)}…` : String(t ?? ''));
    return [`最近几条还提到了${who}（他们不在这个群里）；是否就在眼前照当前场面，未在场的只有已有资料。群像的分量照眼前的戏，不替${userName ?? '玩家'}说话。`,
        ...seen.map(n => {
            // 外人眼里的样子（写了的照它；没写的多半是街面上的人，"现在"就是谁都看得见的那面）；关系照开口的人自己那一侧。
            // 试玩 10/13：给开口的人的是另一个人那格"现在"的实情，那是只有两三个人知道的事
            const p = rel ? personOf(rel, n, rosterNames) : null;
            const me = rel ? personOf(rel, name, rosterNames) : null;
            const tie = me?.关系?.find(r => same(r.对, n))?.是;
            const look = p?.外人眼里 || p?.现在;
            const bits = [look ? cut(look, 40) : '', tie ? `${name}和${n}：${cut(tie, 30)}` : ''].filter(Boolean);
            return bits.length ? `· ${n}：${bits.join('；')}` : null;
        }).filter(Boolean)];
}

// 说好的（质量窗 9/29，用户：V 明说了不喜欢被叫"大传奇"，该永久记住、开口前就知道，也可能成为聊天的养分）：
// 记账标了"说好的"——两人之间以后一直照着做的规矩（怎么称呼、别再做什么）——他知道的，每次开口都带一行。
// 只说"照着做、不用提起"：每轮都给的东西前台容易当成每轮都要处理的事（旧事里那条医嘱让人几十轮围着它转），所以不写成要他回应的样子。
// 同一件事前后说得不一样（后来又说"还是那么叫吧"），两条都给，以后说的为准。至多 4 条，新的优先。
const AGREED_MAX = 4;
export function agreedLines(records, { name, dayOf = () => 0, today = 0, when = relativeDay, closed = new Set() }) {
    // 拼上去的每一句（答、同一句里还说的）单独过"他知不知道"（场记章程第 1 条，试玩 10/10：玩家独自对别人说的话，
    // 被当成他那条要求的"答"拼给了他）——他不知道的就不拼，只给主句
    const knowsIt = r => knowsByName(r, name);
    const known = records.filter(r => r.standing && knowsIt(r))
        .filter(r => !closed.has(r.id))
        .sort((a, b) => b.pos - a.pos).slice(0, AGREED_MAX).sort((a, b) => a.pos - b.pos);
    if (!known.length) return [];
    // 分清是谁立的（试玩 10/3：他要求她"再躲起来先给个信"，她没答应，被写成"说好了的"，前台拿它训她）：
    // 别人跟他定下的，他照着做；他自己说的——立给自己的照着做，要别人照着做的，对方没答应前只是他提过的要求。
    // 规矩和对它的回答放一处（用户 10/8："他认下这条规矩"和她立的那条分开给，前台看不出认的是哪条）：
    // 立规矩的那条后面跟着谁怎么答的；答的那条不再单列
    const byId = new Map(records.map(r => [r.id, r]));
    const answerOf = r => { const a = r.closed_by?.kind === '回答' ? byId.get(r.closed_by.id) ?? null : null; return knowsIt(a) ? a : null; };
    const answers = new Set(known.map(answerOf).filter(Boolean).map(a => a.id));
    // 规矩只剩一句原话、看不出要照着做什么的（"她说「我在乎你就得在乎」"）：带上她同一条消息里说的别的话
    const thin = r => bareText(r.text).replace(new RegExp(`^${(r.holder_name ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), '').replace(/^(说|称|要求|让|对[^，。]{1,8}说)/, '').replace(/「[^」]*」/g, '').replace(/[，。,.；;：:\s]/g, '').length < 6;
    const sibling = r => records.find(x => x.id !== r.id && x.pos === r.pos && x.holder_name === r.holder_name && x.type === '说' && !x.standing && knowsIt(x));
    const line = r => {
        const a = answerOf(r), s = thin(r) ? sibling(r) : null;
        const said = t => bareText(t).replace(/[。．.]+$/, '');
        const answered = a ? said(a.text).replace(new RegExp(`^${(a.holder_name ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), '').replace(/^(说|答|称|回)/, '') : '';
        if (!a && !s) return `· ${bareText(r.text)}（${when(today - dayOf(r.pos))}）`;
        return `· ${said(r.text)}${s ? `（同一句里还说：${said(s.text)}）` : ''}${a ? `——${a.holder_name ?? ''}答：${answered}`: ''}（${when(today - dayOf(r.pos))}）`;
    };
    const fromOthers = known.filter(r => r.holder_name !== name && !answers.has(r.id)), fromHim = known.filter(r => r.holder_name === name && !answers.has(r.id));
    return [
        ...(fromOthers.length ? [`${name}和身边的人之间说好了的（别人跟${personWord(name)}定下的规矩，一直照着做就行，不用特意提起；前后说得不一样的，以后说的为准）：`, ...fromOthers.map(line)] : []),
        ...(fromHim.length ? [`${name}自己说过的规矩（${personWord(name)}立给自己的、答应别人的，${personWord(name)}照着做；${personWord(name)}要别人照着做的，对方没答应之前只是${personWord(name)}提过的要求，照不照做由对方，别当成对方欠${personWord(name)}的）：`, ...fromHim.map(line)] : []),
    ];
}

// 直白的性词换成"亲密"一类的说法（9/29 Q 副本实测：那一格里一句记账"甲和乙发生了性关系"，加上上文里别的叫法，
// 前台 Gemini 连着三次整条拒收"prompt contains sensitive words"；只换这一句就过了）。记账提示词也改了，这里兜住旧记录和组装的原话。
const SOFTEN = [[/发生了?性关系/g, '有了亲密关系'], [/性关系/g, '亲密关系'], [/做爱|性交|性爱/g, '亲热']];
export const soften = text => SOFTEN.reduce((t, [re, to]) => t.replace(re, to), String(text));

// 那一格的总长度和让位（tier：0 不让——眼下正在说的、玩家伸了手的、回来那一段、这场戏里的余波；1 他自己牵头的和过了这场戏的余波；2 和在场的人的关系（常备的底子）、别人的口袋、来联系、平常戏里还没过去的；3 底色和顺带一提）。
// 同一档里后加的先让（关系在前、口袋在后：别人的口袋先让，关系后让）。
export const SLOT_CHARS = 1600;
// relations.slotLines 给的几行里，"X和在场的人："那一段（标题＋底下的 · 行）单拿出来，其余照旧。
export function splitTies(lines, name) {
    const ties = [], rest = [];
    let inTies = false;
    for (const l of lines ?? []) {
        if (String(l) === `${name}和在场的人：`) { inTies = true; ties.push(l); continue; }
        if (inTies && (String(l).startsWith('· ') || String(l).startsWith('  '))) { ties.push(l); continue; }   // 缩进的是那一行下面的"这一路"（relations.pathLines），跟着那一行不让
        inTies = false;
        rest.push(l);
    }
    return { ties, rest };
}
export function fitParts(baseLen, parts, cap = SLOT_CHARS) {
    const size = p => p.lines.reduce((s, l) => s + String(l).length + 1, 0);
    let total = baseLen + parts.reduce((s, p) => s + size(p), 0);
    const keep = parts.map(p => p.lines.length > 0);
    for (const tier of [3, 2, 1]) for (let i = parts.length - 1; i >= 0 && total > cap; i--)
        if (keep[i] && parts[i].tier === tier) { keep[i] = false; total -= size(parts[i]); }
    return parts.filter((_, i) => keep[i]);
}
export const fitSlot = (baseLen, parts, cap = SLOT_CHARS) => fitParts(baseLen, parts, cap).flatMap(p => p.lines);

// 开局单的前事里哪几条和眼下的话有关：向量能用就按意思挑——和记录召回一样，只留比别的条目明显更贴近的，一条都不突出就不给
// （试玩 9/30：字面撞词撞上"东西""年前""墨西哥"，把不相干的前事递了上去）。前事每条转一次向量存着；玩家这句话的向量召回旧事时已经转过，这里复用。
// 还没转完、或者调不通：返回 null，退回字面比对（setup.rankBackstory）。
export async function backstorySense(store, chatKey, recentUser, vectors) {
    return backstoryMatches(await backstoryScores(store, chatKey, recentUser, vectors));
}
async function backstoryScores(store, chatKey, recentUser, vectors) {
    if (!vectors?.ready?.() || !vectors.ensureTexts || !String(recentUser ?? '').trim()) return null;
    const items = store.setupOf?.(setupKeyFor(store, chatKey))?.data?.前史 ?? [];
    if (!items.length) return null;
    const texts = items.map(backstoryText);
    vectors.ensureTexts(texts, `backstory:${chatKey}`).catch(() => {});
    const vecs = vectors.vectorsOfTexts(texts);
    if (vecs.length < new Set(texts).size * 0.8) return null;
    try { return senseScores(await vectors.query(recentUser), vecs, { top: 4 }); } catch { return null; }
}
const backstoryMatches = scores => scores
    ? cands => cands.map(c => ({ r: c, score: scores.get(textKey(backstoryText(c.x))) ?? 0 })).filter(h => h.score > 0).sort((a, b) => b.score - a.score)
    : null;

function cameraFaces({ roster, board, rel = null, statuses = ['present'] }) {
    const names = roster.map(e => e.name);
    const person = n => rel ? personOf(rel, n, names) : null;
    const same = (a, b) => !!a && !!b && (sameName(a, b, names) || (!!person(a) && person(a) === person(b)));
    return roster.filter(e => String(e.avatar).startsWith('face:') && inUse(e) && e.name !== CAMERA_NAME
        && board?.people?.some(p => statuses.includes(p.status) && (p.avatar ? p.avatar === e.avatar : same(p.name, e.name))))
        .sort((a, b) => (b.bond ?? BOND_DEFAULT[b.role] ?? 1) - (a.bond ?? BOND_DEFAULT[a.role] ?? 1)).slice(0, 8);
}

// 旁白眼前没卡的人：只带性子、这一侧对玩家的态度和用户定的称呼，不带知情。
export function cameraFaceLines({ roster, board, messages = [], player = null, rel = null, setup = null, current = new Map() }) {
    const names = roster.map(e => e.name), call = strangerCall(roster, messages);
    const person = n => rel ? personOf(rel, n, names) : null;
    const same = (a, b) => sameName(a, b, names) || (!!person(a) && person(a) === person(b));
    const canonical = n => person(n)?.名 ?? n;
    const rows = cameraFaces({ roster, board, rel })
        .map(e => {
            const mine = player ? current.dir?.get(`${canonical(e.name)}\u0002${canonical(player)}`)?.text : null;
            const attitude = mine || (player ? person(e.name)?.关系?.find(r => same(r.对, player))?.是 : null);
            const tone = player ? setup?.口径?.find(r => same(r.谁, e.name) && same(r.对谁, player))?.怎么 : null;
            const bits = [String(e.hook ?? '').slice(0, 60), attitude && `对玩家：${String(attitude).slice(0, 60)}`, tone && `怎么叫玩家：${tone}`].filter(Boolean);
            return { bond: e.bond ?? BOND_DEFAULT[e.role] ?? 1, text: `· ${e.群体 ? e.call || e.name : call(e.name) || e.name}${e.群体 ? '（一群人）' : ''}：${bits.join('｜')}` };
        }).sort((a, b) => b.bond - a.bond).slice(0, 8);
    const render = () => rows.length ? ['这里没卡的人：', ...rows.map(r => r.text)].join('\n') : '';
    while (rows.length && render().length > 500) rows.pop();
    return render();
}

export function cameraKnowledgeLines({ roster, board, visible = [], rel = null, player = null, when = () => '之前', lastPos = Infinity, messages = [] }) {
    const names = roster.map(e => e.name);
    const person = n => rel ? personOf(rel, n, names) : null;
    const same = (a, b) => !!a && !!b && (sameName(a, b, names) || (!!person(a) && person(a) === person(b)));
    const call = strangerCall(roster, messages);
    const present = cameraFaces({ roster, board, rel }), remote = cameraFaces({ roster, board, rel, statuses: ['remote'] });
    const selected = new Set([...present, ...remote].map(e => e.avatar));
    const mentioned = roster.filter(e => String(e.avatar).startsWith('face:') && inUse(e) && e.name !== CAMERA_NAME && !selected.has(e.avatar)
        && messages.slice(-2).some(m => mentionedIn(m.text)(e.name)))
        .sort((a, b) => (b.bond ?? BOND_DEFAULT[b.role] ?? 1) - (a.bond ?? BOND_DEFAULT[a.role] ?? 1));
    const entries = [...present.map(e => ({ e, scope: 'present' })), ...remote.map(e => ({ e, scope: 'remote' })), ...mentioned.map(e => ({ e, scope: 'mentioned' }))].slice(0, 8);
    const rows = entries.map(({ e, scope }) => {
        const source = scope === 'mentioned' ? visible.filter(r => !['心里', '余波'].includes(r.type) && knowsByName(r, player, same)) : visible;
        const picked = faceRecall({ visible: source, name: e.name, same, lastPos, max: scope === 'mentioned' ? 3 : 4 });
        const lines = picked.map(r => {
            const head = `· ${String(when(r)).slice(0, 30)}：`, tail = knowsByName(r, player, same) ? '' : '（玩家不知道）';
            return `${head}${String(r.text || r.about || '').replace(/[。．.]+$/, '').slice(0, Math.max(0, 80 - head.length - tail.length))}${tail}`;
        });
        const label = e.群体 ? e.call || e.name : call(e.name) || e.name;
        return !lines.length ? '' : scope === 'mentioned' ? `${label}和玩家打过的交道：\n${lines.join('\n')}`
            : `${scope === 'remote' ? '（不在眼前，电话或消息里）' : ''}${label}知道的（只有标了"玩家不知道"的那几条，别让旁人替他说出来；他自己说不说，照他的性子和此刻的场面）：\n${lines.join('\n')}`;
    }).filter(Boolean);
    while (rows.length && rows.join('\n').length > 900) rows.pop();
    return rows.join('\n');
}

// 叙事组装限时（D-100：前台速度是用户的硬要求；实测配检索词＋组装一般 16 秒、慢时近 30 秒）：从这里起至多等 assembler.budgetMs，
// 到点先给纯程序那一格、不钉住；配词和组装照旧在后台跑完，结果留在 ahead 里，左滑重来时直接用上。
// 后开口的人多半已经提前组装好（prefetchOthers），不用等。
async function memorySlot(store, records, { chatKey, speaker, speakerName, anchor = null, recent = [], recentUser = '', present = [], camera = false }, { assembler = null, keyMaker = null, vectors = null, skipOpen = null, pendingLedger = null, scale = 1, plainScale = scale, episodes = [], guard = null, recallCache = {}, reuseAssembly = false, previousSense = null, valid }, withoutKnowledge = null) {
    const name = speakerName || speaker;
    // 异步配词、组装期间玩家可能纠正；迟到的结果只留在开始时的版本里。
    const recallKey = recallKeyFor(store, records, chatKey, speaker, recentUser, correctionRev(store, chatKey), recallTimeKey(store, records, chatKey, recallCache), recallCache, JSON.stringify([recent, present]));
    if (camera) {
        // 旁白的旧事按地方和眼前没卡的人来，不走玩家的关键词召回（召回来的是她的衣服鞋子）
        const messages = store.currentMessages(chatKey);
        const seenTimeline = timelineFor(store, records, chatKey, messages, { seen: true });
        let board = null;
        try { board = boardFor(store, records, chatKey, { anchor, present, recentUser, timeline: seenTimeline }); } catch {}
        const visible = records?.visible?.(chatKey) ?? [];
        const when = r => timeTag(seenTimeline.dayOf(r.pos ?? r.from_pos ?? 0), { start: seenTimeline.start, today: seenTimeline.today, timeScale: seenTimeline.scale });
        const storyId = store.requireChat(chatKey).story_id; const SK = setupKeyFor(store, chatKey);
        const roster = store.getCast(SK), rawRel = store.relationsOf(SK);
        const rel = rawRel ? normalizeRelations(rawRel) : null;
        const names = roster.map(e => e.name), person = n => rel ? personOf(rel, n, names) : null;
        const same = (a, b) => !!a && !!b && (sameName(a, b, names) || (!!person(a) && person(a) === person(b)));
        const faces = cameraFaces({ roster, board, rel });
        const player = [...messages].reverse().find(m => m.is_user)?.name ?? null;
        const through = uptoAnchor(messages, anchor).at(-1)?.pos ?? -1;
        const historical = supersededArrangements(records, chatKey, through);
        const old = arrangementSupply(records, chatKey, through, visible).filter(r => !historical.has(r.id) && (!guard || guard.keep(r)));
        const privateAt = r => messages.some(m => isPrivate(m) && (sameText(m.fp, r.fp) || m.pos === r.pos));
        // 地点兜底只放共同可用的公开记录；私信/心里/余波留在各人的格里。
        const publicRows = old.filter(r => [player, ...faces.map(e => e.name)].every(n => knowsByName(r, n, same))
            && !['心里', '余波'].includes(r.type) && !privateAt(r));
        const publicEpisodes = episodes.filter(e => player && (e.present ?? []).some(n => same(n, player)) && faces.every(f => (e.present ?? []).some(n => same(n, f.name)))
            && !messages.some(m => isPrivate(m) && m.pos >= e.from_pos && m.pos <= e.to_pos));
        const knowledge = cameraKnowledgeLines({ roster, board, visible: old, rel, player, when, lastPos: messages.at(-1)?.pos ?? Infinity, messages });
        const rows = placeRecall({ visible: publicRows, episodes: publicEpisodes, board, when, max: knowledge ? 2 : 4, lastPos: messages.at(-1)?.pos ?? Infinity, userName: player }).slice(0, knowledge ? 2 : undefined);
        const recallText = rows.length ? ['上次在这儿：', ...rows].join('\n') : '';
        const people = cameraFaceLines({ roster, board, messages, player, rel, setup: store.setupOf(SK)?.data, current: relationsNow(store, chatKey, rel, visible, roster.map(e => e.name)) });
        const text = [recallText, people, knowledge].filter(Boolean).join('\n');
        // 先照基线选地点并占预算，交付时整块省去人物知情。
        if (withoutKnowledge) withoutKnowledge.text = [recallText, people].filter(Boolean).join('\n');
        return { text, final: true, mode: 'place', ids: [], material: { name, hits: [], state: [], open: [], pool: [], lessons: [], when, who: () => '' }, queryKeys: [] };
    }
    const allSkip = pendingRecallSkips(pendingLedger, skipOpen, { camera: speaker === CAMERA });
    const boardAt = lazyBoardAt(store, records, chatKey);
    const pick = (queryKeys, pool, sense = null) => materialFor(store, records, { chatKey, speaker, name, anchor, recent, recentUser, present, queryKeys, pool, sense, skipOpen: allSkip, scale, plainScale, guard, boardAt });
    // 按意思找旧事（向量，D-109 第 4 步）：能用就不再先让模型配检索词（那一步两三秒）；这一局的记录还没转完、或者调不通，就照旧配词。
    const senseFor = async () => {
        if (!vectors?.ready?.() || !recentUser?.trim()) return null;
        const recs = records.visible(chatKey).filter(r => r.type !== '时间');
        vectors.ensure(recs, chatKey).catch(() => {});
        const items = vectors.vectorsOf(recs);
        if (!items.length || items.length < recs.length * 0.8) return null;
        try { return (senseUsed = senseScores(await vectors.query(recentUser), items)); } catch { return null; }
    };
    // 按意思算出来的分也交出去：碰上的事那一块拿它认玩家这句是不是在说那件（matters.mjs）
    let senseUsed = null;
    const out = (material, queryKeys, render, final, mode) => ({ render, final, mode, material, queryKeys, sense: senseUsed });
    const plain = (material, queryKeys, final, mode) => out(material, queryKeys, (budget, projection) => renderPlain(material, projection, budget), final, mode);
    const cached = reuseAssembly && ahead.get(recallKey);
    if (reuseAssembly) senseUsed = cached?.sense ?? (previousSense && new Map(previousSense));
    if (!assembler || (reuseAssembly && !cached)) {
        const sense = reuseAssembly ? senseUsed : await senseFor();
        return plain(pick([], false, sense).material, [], true, 'plain');
    }

    let keysSoFar = [], senseSoFar = null;
    const full = (async () => {
        const sense = cached ? senseUsed : await senseFor();
        if (!valid()) return null;
        senseSoFar = sense;
        const queryKeys = cached ? cached.queryKeys ?? [] : sense ? [] : await queryKeysFor(store, keyMaker, { chatKey, recent, recentUser, present, through: ahead.get(recallKey)?.draft?.basis.pos });
        if (!valid()) return null;
        keysSoFar = queryKeys;
        const { material, messageText } = pick(queryKeys, true, sense);
        // 程序连一条相关的都没挑出来，就不花钱请模型了。
        if (!cached && (!material.hits.length || !material.pool.length)) return plain(material, queryKeys, true, 'plain');
        try {
            const assembly = cached?.promise ?? once(recallKey,
                () => whileAuthorized(valid, () => assembler({ chatKey, speaker, anchor, name, present, recent, recentUser, material, messageText }, valid)));
            const entry = ahead.get(recallKey);
            if (entry && !cached) Object.assign(entry, { queryKeys, sense });
            const r = await assembly;
            if (r && (r.lines.length || r.none)) return out(material, queryKeys, budget => renderNarrative(material, r.lines, budget), true, 'narrative');
            // 模型给了东西却一句都没过核对：多半是格式乱了，用纯程序的，钉住（免得左滑一次花一次）。
            if (r) return plain(material, queryKeys, true, 'plain_after_rejected');
            return plain(material, queryKeys, true, 'plain');
        } catch {
            return plain(material, queryKeys, false, 'plain_fallback');
        }
    })();
    const budget = Number(assembler.budgetMs?.() ?? 0);
    if (!(budget > 0)) return full;
    let timer;
    const done = await Promise.race([full, new Promise(r => { timer = setTimeout(() => r(null), budget); })]);
    clearTimeout(timer);
    if (done || !valid()) return done;
    // 到点了：检索词已经配好就用上，没好就只用程序的字组召回。
    return plain(pick(keysSoFar, false, senseSoFar).material, keysSoFar, false, 'plain_budget');
}

// 用户回来了没有：离开够久就记一笔（剧情里也过去这么多天）。"世界等我"模式、预览都不记。
// 面板上"暂停离开计时"勾着就不记；取消暂停的那一刻起重新计（暂停期间不算离开）。
// 离开是离开这一局：同一局的别的窗口（分支）里最近还在玩，就不算离开。
export function absencePaused(store) { return store.getMeta?.('absence_paused') === '1'; }
// 离开时剧情照现实过还是世界等你：按局设（9/27 审计：一局停在打斗中途、一局是慢生活，全局一个设置只能二选一）。
// 这一局在面板上选过就按它；没选跟着配置的 absence.mode（默认照现实过）。
export function absenceModeOf(store, chatKey, absence) {
    const storyId = store.requireChat?.(chatKey)?.story_id;
    const own = storyId ? store.getMeta?.(`absence_mode:${progressKeyFor(store, chatKey)}`) : null;
    return own === 'pause' || own === 'real' ? own : absence?.mode === 'pause' ? 'pause' : 'real';
}
const awayOff = (store, chatKey, absence) => absenceModeOf(store, chatKey, absence) === 'pause' || absencePaused(store);
export function noteAbsence(store, chatKey, absence) {
    if (playModeOf(store, chatKey) === 'memory') {
        // 复用暂停计时的基点：恢复完整后不补算只记忆期间的离开。
        // 键是 absence_resumed_at:<局>（记忆模式的基点）；全局键 absence_resumed_at（无后缀）是"暂停离开计时"的基点，
        // 由 server.mjs 的暂停开关读写、下面第 832 行读取，两者各管各的，不是同一件事。
        store.setMeta?.('absence_resumed_at:' + progressKeyFor(store, chatKey), String(Date.now()));
        return null;
    }
    if (!store.putAbsence || absence?.record === false || awayOff(store, chatKey, absence)) return null;
    const memoryKey='absence_resumed_at:' + progressKeyFor(store, chatKey);
    const wasMemory=store.getMeta?.(memoryKey)!=null;
    if(wasMemory) { store.setMeta?.(memoryKey,null); store.setMeta?.('act:'+chatKey,JSON.stringify({last:Date.now()})); store.setMeta?.('gap:'+chatKey,null); return null; }
    const resumed = Number(store.getMeta?.('absence_resumed_at'));
    // 这个窗口里删掉的消息上玩过的时间也算（10/3：删回去重来以后，删掉的那几条上玩过的时间被忘了，一下算出离开了 27.9 小时）
    const goneSent = Number(store.getMeta?.(`gone_sent:${chatKey}`));
    // 离开按窗口算（A1/D-260）：不再用同一局别的窗口的动静抵消这个窗口的离开。
    const since = Math.max(Number.isFinite(resumed) && resumed > 0 ? resumed : -Infinity, Number.isFinite(goneSent) && goneSent > 0 ? goneSent : -Infinity);
    const minHours = absence?.minHours ?? 24, maxDays = absence?.maxDays ?? 30;
    const messages = store.currentMessages(chatKey), now = Date.now();
    // 离开＝这个窗口多久没有任何动静（10/3 用户：没输入、没删、没改）。同步时记下的"没动静"那一段（store.touch），
    // 或者此刻离上一次动静已经够久（玩家刚回来、新的那句还没同步过来）；组这一格本身也算一次动静。
    let act = null, quiet = null;
    try { act = JSON.parse(store.getMeta?.(`act:${chatKey}`) ?? 'null'); quiet = JSON.parse(store.getMeta?.(`gap:${chatKey}`) ?? 'null'); } catch {}
    if (act?.last) {
        if (!quiet || quiet.used) quiet = now - act.last >= minHours * HOUR_MS ? { from: act.last, to: now, fromFp: messages.at(-1)?.fp ?? null } : null;
        store.setMeta(`act:${chatKey}`, JSON.stringify({ last: now }));
        if (!quiet) return null;
        store.setMeta(`gap:${chatKey}`, JSON.stringify({ ...quiet, used: true }));
        const from = Math.max(quiet.from, Number.isFinite(resumed) && resumed > 0 ? resumed : -Infinity);
        const hours = (quiet.to - from) / HOUR_MS;
        if (hours < minHours || !quiet.fromFp) return null;
        return store.putAbsence({ chatKey, fromFp: quiet.fromFp, toFp: null, startedAt: new Date(from).toISOString(), endedAt: new Date(quiet.to).toISOString(),
            hours: Math.round(hours * 10) / 10, days: Math.min(maxDays, Math.max(1, Math.round(hours / 24))) });
    }
    // 还没记过动静的窗口（刚接入、老数据）：按消息时间算一次，从此刻起记动静。
    store.setMeta?.(`act:${chatKey}`, JSON.stringify({ last: now }));
    // 分支刚开出来：分叉前继承的旧消息可能很久以前，起点不能早于开分支那一刻（joined_at），否则把继承来的旧消息当成离开的起点。
    // 只对分支（有 parent_key）生效；新接入的独立局照旧按消息时间算（lead 拍板：A1 只要求别的窗口不抵消本窗口的离开）。
    const chat = store.requireChat(chatKey);
    const branchFloor = chat?.parent_key ? Date.parse(chat.joined_at ?? '') : -Infinity;
    const floor = Math.max(Number.isFinite(since) ? since : -Infinity, Number.isFinite(branchFloor) ? branchFloor : -Infinity);
    const gap = detectGap(messages, now, { minHours, maxDays, since: Number.isFinite(floor) ? floor : null });
    return gap ? store.putAbsence({ chatKey, ...gap }) : null;
}
const HOUR_MS = 3600000;

// 回来后第一次开口前：离开期间的推演（absence.think，模型推各人这些天）还没好就等一会儿（至多 90 秒），好了再给那一格；
// 等不到就照旧给程序那几行。只等该拿回来那一段的人。
// 至多等 AWAY_WAIT：前台速度要紧（D-100），推演要一两分钟，用户先开口时多半等不到；等不到就先不带推演、不钉住。返回 true＝还没推好。
const AWAY_WAIT = 10000;
async function awaitAway(store, chatKey, speaker, absence) {
    if (!absence?.think || awayOff(store, chatKey, absence)) return false;
    const messages = store.currentMessages(chatKey);
    const due = dueReturn(store.absences?.(chatKey) ?? [], { speaker, lastPos: messages.at(-1)?.pos ?? 0 });
    if (!due || due.story_status === 'ready' || due.story_status === 'failed') return false;
    let timer;
    const done = await Promise.race([
        absence.think({ chatKey, absenceId: due.id }).then(() => true, () => true),
        new Promise(r => { timer = setTimeout(() => r(false), absence.waitMs ?? AWAY_WAIT); }),
    ]);
    clearTimeout(timer);
    return !done;
}

// 回来后的第一轮该给他的那段推演（extrasFor 给、守门先算额度都用这一份，两处行号对得上）：没到时候是 null
function awayDue(store, chatKey, { speaker, name, userName = null, camera = false, absence = null, same = (a, b) => a === b }) {
    const lastPos = store.currentMessages(chatKey).at(-1)?.pos ?? 0;
    const due = camera || awayOff(store, chatKey, absence) ? null : dueReturn(store.absences?.(chatKey) ?? [], { speaker, lastPos });
    if (!due) return null;
    const fresh = (store.absences?.(chatKey) ?? []).find(a => a.id === due.id) ?? due;   // 推演可能刚写好
    const opening = lastPos === fresh.from_pos;
    return { due, fresh, opening, away: awayLines(fresh.story, { name, userName: userName ?? '对方', same, opening }) };
}

// 结算认"他在 pos 这条之后进场"的那份进场记录。T150f：只问"他来过、怎么来的"，不问"他在不在"，确认楼不挡（挡了结算里 arrivedAt 恒为空，当面进场的来意记不下来）
export function arrivalAtPos(arrivals, messages, pos, who, rosterNames, knockLive) {
    return (Array.isArray(arrivals) ? arrivals : []).findLast(x => x && Number(x.at) === pos + 1 && !!messageIn(messages, { pos, fp: x.fp }) && sameName(x.who, who, rosterNames) && knockLive?.(x, { phase: 'prepare' }) !== false && (arrivalState(x, messages, arrivals, null, knockLive, 'fact', null) === 'live')) ?? null;
}

// 场记的参与口径只从当前锚点的同一身份投影取得；旧进场不能替未知场面补成在场。
export function slotScene(store, records, { chatKey, speaker, speakerName, anchor = null, present = [], recentUser = '', timeline = null }) {
    const chat = store.requireChat(chatKey);
    const roster = activeRoster((store.getCast?.(setupKeyOfChat(store, chat)) ?? []));
    const person = resolveIdentity(roster, { name: speakerName, ...(speaker && !speaker.startsWith('name:') && speaker !== CAMERA ? { avatar: speaker } : {}) }).person;
    const messages = uptoAnchor(store.currentMessages(chatKey), anchor);
    let board = null, entries = [], meta = null, anchors = null;
    try { board = boardFor(store, records, chatKey, { anchor, present, recentUser, timeline: timeline ?? timelineFor(store, records, chatKey, messages) }); } catch {}
    try {
        entries = JSON.parse(store.getMeta?.(`arrivals:${chatKey}`) ?? '[]');
        meta = JSON.parse(store.getMeta?.(`arrived:${chatKey}`) ?? 'null');
        anchors = JSON.parse(chat.anchors ?? 'null');
    } catch {}
    const same = x => !!person && sameIdentity(x, person, roster);
    const row = person ? board?.people?.find(same) ?? null : null;
    // T150f：确认楼起的进场记录不再有资格说"他在场"，但他怎么来的、来意只记在它上面：新记录说他从这一楼起在场（面板那行的 since 就是它），这条照常取
    const floor = confirmFloorOf(store, chatKey);
    const valid = e => same(e) && store.knockLiveFor?.(chatKey)?.(e, { phase: 'prepare' }) !== false
        && ((arrivalState(e, messages, entries, anchors, store.knockLiveFor?.(chatKey), 'prepare', floor) === 'live')
            || (floor != null && ['present', 'remote'].includes(row?.status) && Number(e.at) === Number(row.since) && (arrivalState(e, messages, entries, anchors, store.knockLiveFor?.(chatKey), 'prepare', null) === 'live')));
    const arrival = [...entries, ...(meta ? [meta] : [])].filter(valid).sort((a,b) => a.at - b.at).at(-1) ?? null;
    const arr = arrival ? { ...arrival, ...arrival.brief } : null;
    const spoke = arr && person ? messages.filter(m => m.pos >= arr.at && messageIsPerson(m, person, roster)).length : 0;
    const metNow = row?.status === 'present' && !!arr && isRemote(arr.how);
    const justCame = row?.status === 'present' && !!arr && !isRemote(arr.how) && (messages.at(-1)?.pos ?? 0) - arr.at <= ARRIVAL_SPAN && spoke < 2;
    // 正被叫上来的这一位（场面表带「正在进场」，ASK-004 握手：区间还没写到这一楼）：以他进场的方式开口，远程的隔着电话、消息，当面的刚到
    const coming = row && !['present', 'remote'].includes(row.status) && row.pending?.kind === 'enter' ? row.pending : null;
    const status = row?.status === 'remote' || coming?.way ? 'remote' : justCame || coming ? 'arrived' : row?.status === 'present' ? 'present' : 'absent';
    const stance = { status, way: status === 'remote' ? row.way || coming?.way || (arr && isRemote(arr.how) ? arr.how : '') : '' };
    const people = (board?.people ?? []).filter(p => resolveIdentity(roster, p).person);
    return { board, person, row, arr, spoke, metNow, justCame, stance, people };
}

// 旧事之外的几块，都是程序算的：聊到钱时的行情与他知道的账；用户离开后回来的第一轮；
// 平时轮到这一轮第一个开口的人时，看要不要递一个"不在场的人来联系"。
// camera（N-276）：镜头开口——name 是玩家（照玩家的眼睛看），不给"回来那一段"、关系、追问这些属于某个人的
const recipientRemote = (board, name, same) => board?.people?.some(p => same(p.name, name) && p.status === 'remote');
function staleMindReasons(store, planId) {
    if (!planId) return [];
    try {
        const stale = JSON.parse(store.getMeta(`mind_stale:${planId}`) ?? '[]');
        return Array.isArray(stale) ? stale : [];
    } catch { return []; }
}
// D-294/D-297（T149f）：跳时间以后，每个有卡的人头一次开口，程序给一两句头，不调模型、不等后台。
// 给前台的自然语言，只报时间事实（用这一局的单位），不写"隔得久=情绪重"这类定性；
// 让前台从这些事实推出角色的心理、化成表现，别复述。旁白不拿（旁白跳后只拿玩家能知道的）。
export function skipOpenLines({ name = '', span = '', parted = '', leaving = '' } = {}) {
    const who = String(name ?? '').trim() || '这个人';
    const facts = [span ? `这一别过了${span}` : '', parted ? `上一回分开是${parted}` : '', leaving ? `走前：${leaving}` : ''].filter(Boolean).join('，');
    return [`（${who}跳时间后头一回开口。${facts}${facts ? '。' : ''}结合${who}的性子和这世界里这段时间算长算短，推${who}此刻的心思，化成表现；别把上面这些时间再复述一遍。）`];
}
// 定日引子照旧核对原目录关系。明确要等玩家发起的件走普通口袋交付，约定或已经呈现的件沿用原路。
function regularLeadMenu(menu, hold, refusalHold) {
    return menu.map(m => refusalHold(m.id) || (hasPocketAccess(m) && ['waiting', 'pocket'].includes(m.status)
        && !(m.promise_ref != null && hold?.related(m))) ? { ...m, status: 'void' } : m);
}

function menuKnowledge(store, m, avatar) {
    const owner = m.know && store.menuResponseOwner?.(m.id);
    return !owner || owner === avatar ? m.know : null;
}

function stagedCandidate(m, projected, project, arrangement = null) {
    const clean = arrangementCandidate(project({ ...m, ...projected, entry: entryOf(m) ?? m.entry }), arrangement);
    return clean && (clean.surface || (!m.surface && clean.title) || (clean.status === 'shown' && clean.respond)) ? [warmItem(clean)] : [];
}
const stageWithoutEmptyTitle = line => line.replace(/^· 「」：/, '· ');

function extrasFor(store, records, { chatKey, speaker, speakerName, anchor = null, recent = [], recentUser = '', present = [], camera = false }, { economy = null, contacts = null, absence = null, planner = null, world = null, factions = null, situation = null, pendingAway = false, pendingLedger = null, slot = null, backstoryPick = null, drift = null, promised = null, pace = null, mood = null, guard: given = null, scene = null, protectAfter = false, earlierTerms = null, selection = null, arrangementOf = () => null }, base) {
    const drama = fullPlay(store, chatKey);
    const ts = scaleFor(store, chatKey);   // 这一局的时间尺度（章程 G2）
    // 她的身子她说了算（bodyGuardFor）：记账来的几块（规矩、心里没过去的、生活现状、碰上了／来意、还想知道的）拿 fed，不拿 visible
    const guard = given ?? bodyGuardFor(store, records, chatKey, { anchor, recentUser, knower: camera ? null : speakerName || speaker });
    const name = speakerName || speaker;
    scene ??= slotScene(store, records, { chatKey, speaker, speakerName, anchor, present, recentUser });
    const board = scene.board;
    const { material, queryKeys = [] } = base;
    const lines = [], blocks = [];
    const add = (tier, arr, place = 'now', scope = 'person', candidate = null, delivery = null, arrangementIds = null) => {
        if (arr?.length) {
            blocks.push({ tier, lines: arr, place, scope, candidate, delivery, arrangementIds });
            lines.push(...arr);
        }
    };
    let contact = null;
    let promiseReplay = null;
    const table = economy?.table ?? null;
    // 上一条：最近一条不是用户这句的消息（先开口的人可能正在问价）。
    const last = [...recent].reverse().find(t => t && t !== recentUser) ?? '';
    const talk = [recentUser, last].join('\n');
    const through = uptoAnchor(store.currentMessages(chatKey), anchor).at(-1)?.pos ?? -1;
    const visible = records.visible(chatKey, { through }) ?? [];
    const refusalHold = refusalState(store, records, chatKey, { through }).hold;
    const fed = arrangementSupply(records, chatKey, through, visible).filter(guard.keep);
    const storyId = store.requireChat(chatKey).story_id; const SK = setupKeyFor(store, chatKey);
    const roster = store.getCast?.(SK) ?? [];
    const active = activeRoster(roster);
    const rosterNames = active.map(e => e.name);
    const scenePerson = who => !camera && who === name ? scene.person : resolveIdentity(active, who).person;
    const boardPerson = who => {
        if (!camera && who === name) return scene.row;
        const person = scenePerson(who);
        return person ? scene.people.find(p => sameIdentity(p, person, active)) ?? null : null;
    };
    const rawRel = store.relationsOf?.(SK);
    const rel = rawRel ? normalizeRelations(rawRel) : null;
    const me = rel ? personOf(rel, name, rosterNames) : null;
    const priceOf = tiers => tierPrice(table, tiers);
    let prices = matchPrices(table, talk, queryKeys);
    // 物价按周小幅波动（drift.mjs）：给的价码按这一周的行情改
    if (prices.items.length && drift?.prices !== false) {
        const msgs = store.currentMessages(chatKey), lp = msgs.at(-1)?.pos ?? 0;
        const day = confirmedDayFor(store, { ...records, visible: () => visible.filter(r => r.type === '时间') }, chatKey, msgs)(lp + 0.5);
        prices = { ...prices, items: driftItems(prices.items, { seed: storyId, day, timeScale: ts }) };
    }
    // 真在聊钱才给：用户这句提到钱或活儿；或者上一条提到钱、又对得上某个价码。只是字面碰上某个价目的检索词（"急救"）不算。
    const moneyTalk = talksMoney(recentUser, table) || talksJobs(recentUser)
        || ((talksMoney(last, table) || talksJobs(last)) && (prices.items.length || prices.jobs.length || prices.gear.length));
    const front = slot?.front ?? { prices: false, fixers: false, seeds: true };
    if (moneyTalk) {
      // 他自己的账（谁欠谁、他知道的那几笔）照给；这个世界的行情和看人要价是事实类的，开关打开、或者开口的是派活的人才给
      if (front.prices || givesWork(me)) {
        // 用户这句明说了这单开价多少（只认活儿相关的话里、最大的那个数）
        const offered = talksJobs(recentUser) ? Math.max(0, ...amountsIn(recentUser)) || null : null;
        // 活儿的单价、抽成、到手多少只给派活的人（试玩 9/30）。开口的是派活的人、聊的是活又没点到哪一档：只给他派的那几档（关系表"派活"），不是全表。
        const giving = givesWork(me);
        const own = giving && !prices.jobs.length && talksJobs(talk) ? tiersNamed(table, me.派活) : [];
        const seen = giving ? (own.length ? { ...prices, jobs: own } : prices) : { ...prices, jobs: [] };
        add(0, priceLines(table, seen, { showJobs: giving && talksJobs(talk), offer: giving ? offered : null, giver: giving }), 'recall', 'person');
        // 卖家看人要价（用户 9/30）：在场的人（含开口的人和玩家）关系表里写了身价的，对上价表的那一档；只在他的身价管得着的那类买卖上说
        const who = [...new Set([name, ...present])].map(n => ({ name: n, text: rel ? personOf(rel, n, rosterNames)?.身价 : '' })).filter(p => p.text);
        // 地下的买卖（价表 standing.underground 的词：情报、武器、装备、黑客软件……）说到了，没对上价目也算
        const shady = (table?.standing?.underground ?? []).some(k => k && talk.includes(k)) ? [{ name: '地下的买卖', scope: '地下' }] : [];
        const goods = [...prices.items.map(e => ({ ...e, scope: scopeOf(e) })), ...prices.gear.map(e => ({ ...e, scope: scopeOf(e, 'gear') })), ...shady];
        add(0, standingLines(table, who, { jobs: giving && talksJobs(talk), items: goods }), 'recall', 'person');
      }
        const messages = store.currentMessages(chatKey);
        const asOf = visible.at(-1)?.pos ?? -1;
        const identity = { roster: rosterNames, cast: active, relation: rel, history: store.historyOf?.(chatKey) };
        const ledger = buildLedger(visible, { knower: name, named: namedParties(roster, messages.findLast(m => m.is_user && m.pos <= asOf)?.name), messages, ...identity });
        add(0, moneyLines(ledger, { name, when: material.when, currency: table?.currency ?? '', involves: present, ...identity }), 'recall', 'person');
        // 手上还剩多少（N-266）：他自己的；开局单写了他知道谁开场有多少的，那个人的（按他知道的进出算）
        const left = balanceLines(visible, { name, start: store.setupOf?.(setupKeyFor(store, chatKey))?.data?.钱 ?? [], currency: table?.currency ?? '', messages, ...identity });
        if (left.length) add(0, ['手上的钱（按记下的进出算的大概数）：', ...left], 'recall', 'person');
    }

    // 住处（用户 10/1）：聊到租房、买房、住处时给要找的那一档（不受"行情给不给前台"那个开关管：用户要前台拿到这一档）
    if (table) add(0, housingLines(table, matchHousing(table, talk, queryKeys)), 'recall', 'person');
    // 素材包的常识（facts.mjs）：说到了才给那一两条
    if (world?.facts?.length) add(1, factLines(matchFacts(world.facts, [talk, ...queryKeys].join('\n'))), 'recall', 'person');

    const messages = store.currentMessages(chatKey);
    const lastPos = messages.at(-1)?.pos ?? 0;
    const absences = store.absences?.(chatKey) ?? [];
    const timeRecs = visible.filter(r => r.type === '时间'), marks = timeMarksFor(store, records, chatKey, messages);
    const historyTimeline = timelineFor(store, records, chatKey, messages, { seen: true });
    const seenDayOf = historyTimeline.dayOf;
    // 玩家回来后按玩家说的重推离开期间：在折那一步（advanceWorld）
    // 记下的日子（不算还没记账的那几条里临时认的跳转）：回不来的事——口袋沉底、节点检查——只按它来（9/27 审计：临时认错了一天，那件沉了就回不来）。
    const dayOf = confirmedDayFor(store, records, chatKey, messages);
    const userName = [...messages].reverse().find(m => m.is_user)?.name ?? null;
    const openIdeaIds = new Set(records.openIdeas(chatKey).map(r => r.id));
    const closenessOf = (person, entry = roleOf(roster, person)) => closeness({ name: person, userName, entry, records: visible, dayOf, lastPos, openIdeaIds });
    const boardPresent = board?.people?.filter(p => p.status === 'present' || p.status === 'remote').map(p => p.name) ?? null;
    const people = (rows = visible) => absentPeople({ records: rows, messages, present: boardPresent ?? present, userName, roster, openIdeaIds, closenessOf, dayOf, timeScale: ts, history: store.historyOf?.(chatKey) });

    // 用户用 /写 /玩 说的这阵子想要的（原话）：同一个剧情日、30 条以内有效，换了一天或过了就退场。
    const seenToday = seenDayOf(lastPos + 0.5);   // 离开记在最后那条之后半格：回来由角色先开口时，今天已经是离开之后
    const today = dayOf(lastPos + 0.5);
    // 场记里说"哪天"都用这一种写法（timeline.timeTag，用户 10/14：别再昨天前天乱记）：tagDay(第几格)、ago(几格以前)
    const timeStart = store.setupOf?.(setupKeyFor(store, chatKey))?.data?.时间 ?? null;
    const tagDay = n => timeTag(n, { start: timeStart, today: seenToday, timeScale: ts }), ago = d => tagDay(seenToday - d);
    // 平常戏里还没过去的（mood.mjs）：记账的"改变"里持续几天、几周的；这一格已经当旧事、现状给了的不重复。
    const linger = lingerLines(fed, { name, userName, dayOf: seenDayOf, today: seenToday, lastPos, timeScale: ts, when: (d, r) => historyTime(historyTimeline, r.pos), skip: new Set([...material.hits, ...material.state].map(r => r.id)) });
    const notes = store.notesOf?.(chatKey) ?? [];
    const live = notes.filter(n => n.kind !== '聊' && n.story_day === today && lastPos - (n.pos ?? lastPos) <= NOTE_WINDOW);
    if (live.length) add(0, [`${userName ?? '玩家'}这阵子想要的（原话，场面换了就不用管）：`, ...live.map(n => `· ${n.kind === '写' ? '写法' : '玩法'}：${n.text}`)], 'now', 'reply');
    const closedRules = new Set((pendingLedger?.items ?? []).filter(x => x.kind === '规矩' && ['失效', '办了'].includes(x.status)).map(x => x.source?.id).filter(x => x != null));
    add(0, agreedLines(fed, { name, dayOf: seenDayOf, today: seenToday, closed: closedRules, when: ago }), 'base', 'person');
    // 他刚进场的那一份（进场、发消息打电话来的）：生活现状和下面的进场那几行都要看
    const remote = scene.stance.status === 'remote';
    // 旧实体 brief 不能越过当前远程投影；方式变了，旧感官描述也不再适用。
    const sameArrivalWay = scene.arr && isRemote(scene.arr.how)
        && /电话|来电/.test(scene.arr.how) === /电话|来电/.test(scene.stance.way);
    const arr = remote && scene.arr ? { ...scene.arr, how: scene.stance.way,
        saw: sameArrivalWay ? scene.arr.saw : '', where: sameArrivalWay ? scene.arr.where : '', meanwhile: sameArrivalWay ? scene.arr.meanwhile : '' } : scene.arr;
    const arrLive = !!arr;
    const here = ['present', 'arrived'].includes(scene.stance.status);
    // 他那头：接通以后他那几条里写到的他自己的位置（此刻的样子读出来的；用户 10/8：他在他那头走动，不在镜头这间屋里）
    const uptoPos = anchor ? (uptoAnchor(store.currentMessages(chatKey), anchor).at(-1)?.pos ?? lastPos) : lastPos;
    const hisNow = remote ? (foldState((store.stateNotesOf?.(chatKey) ?? []).filter(n => n.pos >= (arr?.at ?? 0) && n.pos <= uptoPos)).find(n => n.aspect === '位置' && sameName(n.who, name, rosterNames))?.text ?? '') : '';
    // 生活现状（N-288）：他知道的住处、衣服、身边的东西每次都带；家里的样子镜头在那儿才给。换掉的就不在表里，不会越攒越多。
    // 开局单写了开场时的样子就先铺上（他是那人、或在"还有谁知道"里），聊天里的变化往上改。名字照关系表认（开局单写"甲"、聊天里叫"甲某"）
    // 开局单"人物开场状态"里的身体那几条（opening.mjs）也铺在底下：好了、加重了，记账跟着改
    const lifeData = store.setupOf?.(setupKeyFor(store, chatKey))?.data ?? null;
    const asUser = x => ({ ...x, 谁: String(x.谁).replace(/\{\{user\}\}/g, userName ?? '玩家'), 谁知道: (x.谁知道 ?? []).map(k => String(k).replace(/\{\{user\}\}/g, userName ?? '玩家')) });
    const lifeRows = [...(lifeData?.生活现状 ?? []), ...bodyRows(lifeData)].map(asUser);
    if (!camera) {
        const same = (a, b) => sameName(a, b, rosterNames) || (!!rel && !!personOf(rel, a, rosterNames) && personOf(rel, a, rosterNames) === personOf(rel, b, rosterNames));
        const seed = seedOf(lifeRows, x => knowsSetupRow(x, name, same));
        const sheet = lifeSheet(fed.filter(r => knowsByName(r, name)), { same, names: [...rosterNames, userName].filter(Boolean), seed });
        // 住处取料只认场面表里的结构化镜头地点。
        const scene = board?.camera?.place ?? '';
        // 他是发消息、打电话来的：人不在那处住处，家里的样子不给（试玩 10/6：他在摊子上发短讯，那一格写着"这处住处现在的样子，镜头就在这儿"）
        add(0, lifeLines(sheet, { name, present: here ? present : [], scene: here ? scene : '', same, names: [...rosterNames, userName].filter(Boolean), board: here ? board : null }), 'base', 'person');
        // 他在他自己住的地方发消息、打电话（用户 10/8：他屋里添了什么没给他，前文买的被褥被写成了别的料子）：那处的样子给他，镜头不在那儿
        if (remote) add(0, ownHomeLines(sheet, { name, where: [arr?.where, hisNow].filter(Boolean).join('；'), same, names: [...rosterNames, userName].filter(Boolean) }), 'base', 'person');
    } else {
        // 旁白：这处住处现在的样子是这地方的事（镜头在屋里就得知道新门、新面板），按全部记录折，不按谁知道
        const same = (a, b) => sameName(a, b, rosterNames) || (!!rel && !!personOf(rel, a, rosterNames) && personOf(rel, a, rosterNames) === personOf(rel, b, rosterNames));
        const seed = seedOf(lifeRows.filter(x => x.类 !== '身体'));
        const sheet = lifeSheet(visible, { same, names: [...rosterNames, userName].filter(Boolean), seed });
        const scene = board?.camera?.place ?? '';
        add(0, homeLines(sheet, { present, scene, same, names: [...rosterNames, userName].filter(Boolean), board }), 'base', 'scene');
        // 在场的人身上一直带着的（没好的旧伤、靠药撑着……）：照玩家知道的（用户 10/9，开局单"人物开场状态"的身体）
        if (userName) {
            const known = lifeSheet(fed.filter(r => knowsByName(r, userName)), { same, names: [...rosterNames, userName], seed: seedOf(lifeRows, x => knowsSetupRow(x, userName, same)) });
            add(0, lifeLines(known, { name: userName, present, same, names: [...rosterNames, userName], only: '身体' }), 'base', 'scene');
        }
    }
    // 刚进场的有卡的人（N-292）：进场时理好的怎么来的、为什么来、到场那一刻看得见什么——他进场后头两回开口带着
    let stance = null;
    if (!camera) {
        const { spoke, metNow, justCame } = scene;
        const live = remote;
        // 发消息、打电话来、又已经当面碰上了的：进场那份（人不在这儿）不再给，换一句他就在这儿

        // 镜头外求证的回话（offstage.mjs，用户 10/8）：他隔着消息、电话问过不在场的人，后台替那人回了——他开口时带上，直到他开过口
        let rp = null;
        try {
            const saved = readOffstageReply(store, store.requireChat(chatKey), scene.person, active,
                () => store.getMeta?.(`offstage_reply:${chatKey}:${scene.person.name}`));
            rp = JSON.parse(saved?.value ?? 'null');
        } catch {}
        // 他在回话写下之后开过口，就不再带——按眼下的消息认，他那条删了又带上（不看存下的 used，方案 删消息等于没发生过）
        if (rp && messageIn(messages, rp) && !messages.some(m => m.pos > (rp.at ?? rp.pos) && messageIsPerson(m, scene.person, active))) add(0, replyLines(rp, { name }), 'now', 'moment');
        // "此刻能做的"（options.mjs）要知道他是隔着电话、消息，刚到，还是就在这儿：场面表认的为准，没有就看他这次进场
        stance = scene.stance;
        // 三选一：已经当面碰上了／刚接通、刚到（头两回）／人不在这儿（之后每回）
        if (metNow) add(0, [`（${name}刚才还在外头发消息、打电话，眼下已经和${userName ?? '对方'}当面碰上了：人就在这儿，看得见、碰得着。）`], 'now', 'moment');
        else if (arrLive && (remote || justCame) && lastPos - arr.at <= ARRIVAL_SPAN && spoke < 2) {
            const { arrival, arrangement } = materialForArrival(arr, arrangementOf,
                id => store.menuOf?.(chatKey, { all: true, through }).find(m => m.id === id));
            const content = arrivedLines({ ...arrival, now: hisNow, userName: userName ?? '对方' });
            add(0, arrangementLines(content, arrangement), 'now', 'moment', null, null, arrangement?.material?.ids);
        }
        else if (remote) add(0, [arr ? remoteLine({ ...arr, how: stance.way, now: hisNow, userName: userName ?? '对方' }) : `${name}隔着${stance.way || '消息／电话'}，人不在这儿。`], 'now', 'scene');
        else if (!here) add(0, [`${name}人不在这儿；在场情况没有确认。`], 'now', 'scene');
        // 打电话来的人：玩家此刻实际在哪、什么样子（用户 10/7："要不让他收到我位置和状态的场记"）——是镜头知道的，不是他知道的；
        // 给了他就不会照上回的印象替玩家编出一辆车来。发消息来的不给：他看不见也听不见，给了他就照着写（用户 10/9："他是发消息，场景不该是吧台边"）
        if (live && /电话|来电/.test(stance.way ?? '') && userName) {
            const upto = anchor ? (uptoAnchor(store.currentMessages(chatKey), anchor).at(-1)?.pos ?? lastPos) : lastPos;
            const mineNow = foldState((store.stateNotesOf?.(chatKey) ?? []).filter(n => n.pos <= upto)).filter(n => sameName(n.who, userName, rosterNames) && ['位置', '穿着'].includes(n.aspect)).map(n => n.text);
            add(0, playerThereLines({ who: name, userName, place: board?.camera?.place ?? '', now: mineNow }), 'now', 'scene');
        }
    }

    // 持续几周的事（drift.mjs，N-93）：不每轮都念——镜头此刻在它的地段、玩家这句提到了它、或这个剧情日还没给过他，才给他会知道的那一件（同时只一件）；
    // 走完了给一次"过去了"。给过的记在 long_told 里，挂在当时最后那条消息上：那条删了就当没给过，同一条上重来（重新生成）照样再给。
    if (drift?.long !== false) {
        let events = [];
        try { events = JSON.parse(store.getMeta?.(`long_events:${progressKeyFor(store, chatKey)}`) ?? '[]'); } catch {}
        if (events.length) {
            const who = camera ? '(旁白)' : name;
            const fpAt = new Map(messages.map(m => [m.pos, m.fp]));
            let told = [];
            try { told = JSON.parse(store.getMeta?.(`long_told:${progressKeyFor(store, chatKey)}`) ?? '[]'); } catch {}
            const rawTold = told;
            told = liveLongTold(told, fpAt, (pos, day) => store.basisLive?.(chatKey, pos, day) !== false);
            const earlier = told.filter(t => t.who === who && t.pos < lastPos);
            const give = longGive(events, { day: today, lastPos, timeScale: ts, name: camera ? userName ?? name : name, sameName: (a, b) => sameName(a, b, rosterNames), when: tagDay,
                place: remote ? '' : board?.camera?.place ?? '', talk: recentUser ?? '',
                heard: (kind, k) => earlier.some(t => t.kind === kind && t.k === k && (kind === '过去了' || t.day === today)) });
            const at = messages.at(-1);
            const fresh = give.told.filter(g => !told.some(t => t.who === who && t.pos === lastPos && t.kind === g.kind && t.k === g.k));
            add(2, give.lines, 'world', 'scene', null, () => {
                if (planner?.record !== false && at && fresh.length) store.setMeta?.(`long_told:${progressKeyFor(store, chatKey)}`, JSON.stringify([...rawTold, ...fresh.map(g => ({ ...g, who, day: today, basisDay: today, pos: at.pos, fp: at.fp }))].slice(-300)));
            });
        }
    }
    // 别人讲到一半停下的（N-124）：他在场听了一半，过后还惦记着——有空当可以追问，讲完了（记账"了结"）就不再给。
    // 群像里不在群里的人（N-274）：最近几条写到的、至少两个，提一句带一笔
    if (!camera) add(2, crowdLines({ messages, present, name, userName, rel, rosterNames, board,
        player: rel && userName ? (p => (p ? [p.名, ...p.又名] : []))(personOf(rel, userName, rosterNames)) : [] }), 'now', 'moment');
    if (!camera) add(1, askLines(fed, { name, openIds: new Set(records.openIdeas(chatKey).map(r => r.id)), lastPos: messages.at(-1)?.pos ?? 0, when: material.when }), 'recall', 'person');
    // 他眼里眼前这几个人（和玩家这句说到的人）之间是什么样（用户 10/9："这个关系只当做当事人视角的观察，影响该角色判断"）：
    // 只从他亲眼看见过的两人互动里来，只说样子，不说事
    if (!camera) {
        const sameP = (a, b) => sameName(a, b, rosterNames) || (!!rel && !!personOf(rel, a, rosterNames) && personOf(rel, a, rosterNames) === personOf(rel, b, rosterNames));
        const talked = rosterNames.filter(n => n && n !== CAMERA_NAME && String(recentUser ?? '').includes(n));
        add(1, pairImpressions(visible, { viewer: name, people: [...present, userName, ...talked].filter(Boolean), same: sameP, aliases: n => [n, ...(rel ? personOf(rel, n, rosterNames)?.又名 ?? [] : [])] }), 'base', 'person');
    }
    // 开局单：他对眼前的人的称呼和态度；他知道的前事里和眼下的话有关的（只给他知道的那一版）。
    const leaks = activeLeaks(store, records, chatKey);
    const setup = staleBackstory(withSecretLeaks(store.setupOf?.(setupKeyFor(store, chatKey))?.data, leaks), visible, userName);
    add(0, leaks.filter(x => x.source === 'plan' && sameName(x.谁知道了, name, rosterNames)).map(x => `· ${x.事}`), 'recall', 'person');
    if (setup) {
        if (setup.玩家性别 === '其他') add(0, ["玩家的角色不用'他''她'称呼，直接叫名字。"], 'base', 'person');
        const sl = { name, present, talk: [talk, ...queryKeys].join('\n'), roster: roster.map(e => e.name), pick: backstoryPick };
        add(0, slotLines(setup, { ...sl, only: 'base' }), 'base', 'person');
        // 和眼下的话有关才挑上来的前事是想起来的，不是一直挂着的：放在想起的那一块（方案"场记的分量与连续性"：开局单的细节靠召回）
        add(0, slotLines(setup, { ...sl, only: 'recall' }), 'recall', 'person');
    }
    // 人物开场状态（opening.mjs，用户 10/9）：开场那天各人在哪、在干什么，开场时心里带着的——他自己和知道的人带着（旁白照玩家知道的）。
    // 那人开场以后进过场、走开过，或者开场那场戏过去了他一直在场，他"开场在哪"就不再给
    if (setup?.开场状态?.length) {
        const gone = who => {
            const bp = boardPerson(who);
            if (!bp && resolveIdentity(active, who).status === 'ambiguous') return true;
            if (!bp) return lastPos >= OPEN_SCENE;
            if (bp.status === 'away') return !bp.plan?.seed;
            if (bp.status === 'present' || bp.status === 'remote') return (bp.since ?? 0) > 1 || lastPos >= OPEN_SCENE;
            return false;
        };
        add(0, openingLines(setup, { knower: camera ? userName : name, same: (a, b) => sameName(a, b, rosterNames), today: seenToday, startDay: seenDayOf(0), lastPos, gone, userName }), 'base', camera ? 'scene' : 'person');
    }

    // 人物关系表：他的地盘；他和在场的人的关系（口径已经写了的不重复）；这一局第一次开口时，故事开始时他知道的、眼前的人在他眼里的样子；
    // 聊天里说到的派活的人（点了名，或聊活儿时点到他管的那一片）——原来写在世界书里、从没触发过的那一类，改由这里按需递。
    if (rel && !camera) {
        const covered = to => !!setup?.口径?.some(x => sameName(x.谁, name, rosterNames) && sameName(x.对谁, to, rosterNames));
        const firstTime = !messages.some(m => !m.is_user && m.name === name);
        // 他和在场的人的关系是他怎么对待眼前这个人的底子（边界、分寸都在这一行）：不让。
        // 试玩 10/4：那一格一超长，这一段（连同"不强行介入"）整段被让掉，从早上起一直没给到前台。地盘本事、第一次见面的介绍照旧可以让。
        // 关系那一行"后来："之后的那段（规划、记账写的）：说她伤病的那一截拿掉，其余照留（bodyGuardFor）
        // 这一路（relations.pathLines，方案"场记的分量与连续性"第 1 步）：他和眼前的人一路的转折——记账的"关系"记录（他知道的）＋以前几份规划写的他那一侧。
        // 日子和"现在"那一行同一本日历（timelineFor），写成几月几日（第几天），不写昨天前天（用户 10/14："最大程度避免事件发生的时间错乱"）
        let path = null;
        try {
            const seenTimeline = timelineFor(store, records, chatKey, messages, { seen: true });
            const label = pos => timeTag(seenTimeline.dayOf(pos), { start: seenTimeline.start, today: seenTimeline.today, timeScale: seenTimeline.scale });
            const canonOf = n => personOf(rel, n, rosterNames)?.名 ?? String(n ?? '').trim();
            const meC = canonOf(name);
            const relRecs = visible.filter(r => r.type === '关系' && r.relation?.with && knowsByName(r, name));
            const snaps = (drama ? store.readyPlans?.(chatKey) ?? [] : []).flatMap(p => { const n = effectivePlanNode(store, chatKey, p); return (n?.关系 ?? []).filter(x => canonOf(x.谁) === meC && x.现在).map(x => ({ pos: p.anchor_pos ?? -1, text: x.现在, from: '规划', with: canonOf(x.对谁) })); });
            // 规划交的"这一段留下的"（第 4 步）：那一步走出来了，带分量；3 是转折，一直留着
            const lefts = (drama ? store.readyPlans?.(chatKey) ?? [] : []).flatMap(p => { const n = effectivePlanNode(store, chatKey, p); return (n?.留下 ?? []).filter(x => canonOf(x.谁) === meC && x.留下的).map(x => ({ pos: (p.anchor_pos ?? 0) - 0.5, text: x.留下的, from: '规划留下', weight: x.分量, with: canonOf(x.对谁) })); });
            const clean = es => es.filter(e => guard.lines([e.text]).length);   // 她的身子她说了算：说她伤病的那几步不给（body.mjs）
            path = { label, entriesFor: other => clean([
                ...relRecs.filter(r => { const a = canonOf(r.holder_name ?? r.holder), b = canonOf(r.relation.with); return (a === meC && b === other) || (a === other && b === meC); })
                    .map(r => ({ pos: r.pos, text: bareText(r.text), from: '记账' })),
                ...snaps.filter(x => x.with === other), ...lefts.filter(x => x.with === other)]) };
        } catch { path = null; }
        const relAll = relationLines(rel, { name, present, roster: rosterNames, firstTime, sees: stance?.status !== 'remote', covered, current: guard.relations(relationsNow(store, chatKey, rel, visible, rosterNames)), lastPos: messages.at(-1)?.pos ?? null, path });
        const { ties, rest } = splitTies(relAll, name);
        add(0, ties, 'base', 'person');
        add(2, rest, 'base', 'person');
        if (front.fixers) add(0, mentionLines(rel, { talk, jobTalk: talksJobs(talk), present: [...present, name], roster: rosterNames, priceOf: givesWork(me) ? priceOf : undefined }), 'recall', 'person');
    }
    // 势力账（factions.mjs，Q-8）：他知道的约定、暗线、各方关系；他自己是一方、还没了结的约定一直给，别的只在眼下沾边时给。
    const resolve = nameResolver(factions?.net ?? null);
    const ledger = factionLedger(visible, { view: name, resolve, dayOf: seenDayOf });
    // 他是哪家的：关系表里他"现在"那一格写到的势力（势力网里的名字，或账里当过一方的）。
    const sideNames = [...new Set([...(factions?.net?.nodes ?? []).map(n => n.name), ...ledger.deals.flatMap(d => d.parties)])].filter(n => n && n.length >= 2 && !rosterNames.includes(n));
    const homes = me?.现在 ? sideNames.filter(n => me.现在.includes(n)) : [];
    // 他自己是一方的约定跟他自己牵头的事同一档让位
    add(1, factionSlotLines({ ledger, name, present, talk: [talk, ...queryKeys].join('\n'), homes, today: seenToday, relDay: ago }), 'world', 'person');

    // 主角团的打算（用户 10/12，N-363／N-365："角色是活的，有问题自己找办法……角色没有自己想干的事、没有驱动，和没后台的时候一样"）：
    // 轮到主角团里的人开口（不是玩家、不是旁白），带上最新一份规划给他写的想办成什么（具体步骤不给，到点办过了才由镜头外那句带来，T073）；
    // 团里两人这一段之间的关系材料，对方此刻在场才给；镜头外他按打算办到哪也带着（crew.mjs）。
    // 放在"他这阵子心里、手上还挂着的"那一层（back），长度算进那一格；他自己的打算不让位（让掉了就又是没有驱动），团里那句跟他牵头的事同一档
    if (drama && !camera && userName && !sameName(name, userName, rosterNames)) {
        try {
            const sameP = (a, b) => sameName(a, b, rosterNames) || (!!rel && !!personOf(rel, a, rosterNames) && personOf(rel, a, rosterNames) === personOf(rel, b, rosterNames));
            const { plan, node: originalNode } = latestNode(store, chatKey);
            const node = originalNode;
            const entry = node ? crewEntry(node, name, sameP) : null;
            const inCrew = !!entry && crewOf(store.setupOf?.(SK)?.data ?? null, node, userName).some(n => sameP(n, name));
            // 要紧的人（不在主角团里、规划另写了心思的）：他开口时只给他那句心里的打算（N-368），别的主角团那几句没有
            const key = !inCrew && node ? keyPersonEntry(node, name, sameP) : null;
            const keyMind = key ? mindLine(key.心思, { keep: l => guard.lines([l]).length > 0 }) : null;
            if (keyMind) add(0, [keyMind], 'back', 'person');
            if (inCrew) {
                const { own, team } = crewLines({ name, userName, entry, present, same: sameP, keep: l => guard.lines([l]).length > 0,
                    pushed: pushedText(visible, { name, same: sameP, since: plan?.anchor_pos ?? -1 }) });
                add(0, own, 'back', 'person');
                add(1, team, 'back', 'person');
            }
        } catch {}
    }
    // 心里压着的事（held.mjs，用户 10/16）：他知道、压着不说的——最新一份规划写给他的（规划之后他自己说出口了的不算），加开局单前史里他压着的（记账标了过时＝说开了，不算）。
    // 给的是"此刻的处置"，不是"他知道 X"：只给 X，前台当场就说出口，误会和心事就没了分量。放在"他这阵子心里、手上还挂着的"那一层，不让位
    if (!camera && !(userName && sameName(name, userName, rosterNames))) {
        try {
            const sameP = (a, b) => sameName(a, b, rosterNames) || (!!rel && !!personOf(rel, a, rosterNames) && personOf(rel, a, rosterNames) === personOf(rel, b, rosterNames));
            const { plan, node } = latestNode(store, chatKey);
            const fromPlan = (drama ? node?.心事 ?? [] : []).filter(x => sameP(x.谁, name));
            const fromSetup = heldBackstory(setup, { name, present, roster: rosterNames });
            const held = heldLines({ name, items: [...fromPlan, ...fromSetup] });
            const kept = held.slice(1).filter(l => guard.lines([l]).length);   // 说她伤病的那一条照"她的身子"那道筛子去掉
            if (kept.length) add(0, [held[0], ...kept], 'back', 'person');
        } catch {}
    }

    // 回来后的第一轮：每个在场角色第一次开口时给；这几天找过来的只给第一个开口的。
    const same = (a, b) => sameName(a, b, rosterNames) || (rel && personOf(rel, a, rosterNames) && personOf(rel, a, rosterNames) === personOf(rel, b, rosterNames));
    const back = awayDue(store, chatKey, { speaker, name, userName, camera, absence, same });
    if (back) {
        const { due, fresh, opening, away } = back;
        const first = !due.seen.length;
        const attempts = first ? attemptsDuring(fresh, people(), { closenessOf }) : [];
        // 说她伤病的那一截切掉（bodyGuardFor：她这阵子没提身子时，"以为她伤得重、药还没送来"不跟着回来那一段一起给）
        const continuation = [...(away.length ? awayCarry(fresh.story, { name, userName: userName ?? '对方', same, id: fresh.id, days: fresh.days })
            : returnCarry({ name, userName: userName ?? '对方', absence: fresh, level: closenessOf(name).level })),
            ...(opening ? phoneCarry({ userName: userName ?? '对方', absence: fresh, attempts }) : [])];
        const carry = [];
        add(0, [...guard.away(returnLines({ name, userName: userName ?? '对方', absence: fresh, open: material.open, attempts, first, level: away.length ? null : closenessOf(name).level, reasoned: away.length > 0, opening })), ...guard.away(away, fresh.id)], 'now', 'person', null, () => {
            if (absence?.record !== false && !pendingAway) store.markAbsenceSeen(due.id, speaker, chatKey);
            carry.push(...continuation);
        });
        return { lines, blocks, contact, carry, linger, dayOf: seenDayOf, historyTimeline };
    }

    // 有卡的人谁能来、什么时候来：不再由这一格挑（D-175）——门的名单（door.mjs）列人选，旁白看时机留记号，玩家点了才进场。
    // 这里只认"不在场的有卡的人"：他牵头的口袋、来联系挑中的他，镜头都不替他演
    const cardOf = who => (e => e && isCard(e) && e.name !== CAMERA_NAME ? e : null)(scenePerson(who));
    const absentCard = who => {
        if (!cardOf(who)) return false;
        const bp = boardPerson(who);
        return bp ? !['present', 'remote'].includes(bp.status) : !present.some(p => sameName(p, who, rosterNames));
    };
    // 刚回来的那几条里不另递（这几天找过来的已经说过了）。
    const justBack = absences.at(-1)?.from_pos != null && lastPos - absences.at(-1).from_pos <= 8;
    if (contacts?.enabled !== false && recentUser && store.contactOffers && !justBack) {
        const offers = store.contactOffers(chatKey);
        const round = String(recentUser).slice(-300);
        const already = offers.find(o => o.round === round);
        if (!already || already.speaker === speaker) {
            // 有规划者在管：没出场过的人第一次露面只走菜单（规划者读得到名册和钩子，会排时候）；这里只递出场过的人，免得两边都往里引人。
            // 只跟着别人出现的人不单独联系人（关系表的"跟着"）。
            // 出场过的人得有由头才递：他和玩家之间有一件碰上了、还没下文的事（场记章程 #2），不再随机挑人
            const sameWho = (a, b) => sameName(a, b, rosterNames) || (!!rel && !!personOf(rel, a, rosterNames) && personOf(rel, a, rosterNames) === personOf(rel, b, rosterNames));
            const knower = camera ? userName : name;
            const contactRecords = visible.filter(r => !refusalHold(r.matter?.menu));
            const list = people(contactRecords).filter(p => (!planner?.provider || p.lastPos >= 0) && !(rel && leaderOf(rel, p.person, rosterNames)))
                .flatMap(p => { const reason = sharedMatter(contactRecords, { person: p.person, userName, same: sameWho }); return p.lastPos < 0 || reason ? [{ ...p, reason: reason ?? p.reason }] : []; });
            const pick = already ? list.find(p => p.person === already.person)
                : pickContact({ people: list, dayOf, lastPos, offers, minGap: contacts?.minGap ?? 16,
                    periodAt: offers.length ? pocketTime(historyTimeline).periodAt : null });
            if (pick && camera && cardOf(pick.person)) {
                // 镜头不替有卡的人演：他进门的名单（door.mjs 的"可能来联系"），这一格不写他
            } else if (pick) {
                const withHim = rel ? followersOf(rel, pick.person, rosterNames) : [];
                const giver = rel ? personOf(rel, pick.person, rosterNames) : null;
                const way = availableWays(store, chatKey, pick.person, userName, messages.filter(m => m.pos <= uptoPos), rosterNames)[0] ?? '';
                const contactBody = contactLines(pick, { when: material.when, lastSeen: tagDay(seenDayOf(pick.lastPos)), knower, same: sameWho, way });
                if (contactBody.length) {
                const contactRecent = recentPlayerCause({ cause: pick.reason?.id ? { type: 'record', id: pick.reason.id } : null },
                    { visible, lastPos, players: [userName, ...(store.playerNames?.(storyId, chatKey) ?? [])].filter(Boolean), names: rosterNames, span: paceFor(store, chatKey).sinkMsgs });
                add(2, guard.lines([...contactBody,
                    ...(withHim.length ? [`  （${withHim.join('、')}一直跟着${pick.person}）`] : []),
                    ...(givesWork(giver) ? [`  （${personWord(giver.名)}是派活的：${giverLine(giver, priceOf)}）`] : [])]), 'now', 'scene',
                    { kind: 'contact', recent: contactRecent, sourceKey: `contact:${pick.person}:${pick.reason?.id ?? ''}`,
                        rank: [1, contactRecent ? 0 : 1, -1, offers.filter(o => o.person === pick.person).length, 0],
                        commit: () => { if (!already && contacts?.record !== false && planner?.record !== false) store.putContactOffer({ chatKey, person: pick.person, day: today, at: lastPos, round, speaker }); } });
                contact = pick.person;
                }
            }
        }
    }

    // 兴头（D-109 第 2 步，scene.mjs）：看场面冒出来的念头、邀约、街上的事，交给合适的人开口时用；给一次就算用过。
    if (store.getMeta && planner?.record !== false) {
        let imp = null;
        try { imp = JSON.parse(store.getMeta(`impulse:${chatKey}`) ?? 'null'); } catch {}
        // 用过了没有：交给谁那一下挂在被回的那条上，他那条回复还在才算用过（方案 删消息等于没发生过）——删了、换了别人开口，兴头回来；
        // 老数据只有 used: true，照旧算用过
        const impAnchor = (anchor ? uptoAnchor(messages, anchor) : messages).at(-1) ?? null;
        const spent = !!imp?.used && (typeof imp.usedAt !== 'object' || !imp.usedAt ? true
            : sameText(messages[imp.usedAt.pos]?.fp, imp.usedAt.fp) && !!messages[imp.usedAt.pos + 1] && !messages[imp.usedAt.pos + 1].is_user && (imp.usedByAvatar ? messages[imp.usedAt.pos + 1].speaker === imp.usedByAvatar : sameName(messages[imp.usedAt.pos + 1].name, imp.usedBy, rosterNames)));
        // 兴头挂在那一楼上（旧读法含改稿链：去复读换过字照认），问主件 version
        const alive = imp && !spent && !!imp.at && (store.historyOf?.(chatKey).sees(chatKey, imp.at.pos, imp.at.fp, imp.at.sid) ?? messages.some(m => m.pos === imp.at.pos && sameText(m.fp, imp.at.fp))) && lastPos - imp.at.pos <= IMPULSE_LIFE;
        // 念头和就地的（冒一句、问你、斗嘴、顺手、亲近）只给起头的那个人；来邀、街上的事给哪个开口的都行
        const own = imp && (imp.kind === '念头' || IN_PLACE.has(imp.kind));
        // 发消息、打电话来的人不拿兴头：那是给在这儿的人的（试玩 10/7："往干燥暖和的后座里挤"给了在路口打电话的人，他就自己钻进了车里）
        // 是不是起头那个人：兴头带了卡就按卡比（T170 批 5，同名两张卡不互拿）；旧的没带卡照名字（旧档只读）
        const isHim = imp && (imp.avatar && !camera ? imp.avatar === speaker : sameName(imp.who, name, rosterNames) || imp.who === name);
        const mine = alive && !remote && (own ? isHim : true) && (imp.kind !== '不乐意' || (!camera && imp.avatar));
        if (mine) {
            // 念头、就地的是起头那个人的；来邀、街头的事是这地方的（旁白也拿）
            const looseNow = imp.kind === '顺手' && imp.loose?.id && visible.some(r => r.id === imp.loose.id && r.pos >= lastPos - 1);
            const recent = imp.loose?.id ? recentPlayerCause({ cause: { type: 'record', id: imp.loose.id } },
                { visible, lastPos, players: [userName, ...(store.playerNames?.(storyId, chatKey) ?? [])].filter(Boolean), names: rosterNames, span: paceFor(store, chatKey).sinkMsgs }) : false;
            const commit = () => {
                if (planner?.record === false || (imp.used && imp.usedByAvatar === (camera ? null : speaker)
                    && sameSource(imp.usedAt, impAnchor))) return;
                store.setMeta(`impulse:${chatKey}`, JSON.stringify({ ...imp, used: true, usedBy: name, usedByAvatar: camera ? null : speaker, usedAt: impAnchor ? { pos: impAnchor.pos, fp: impAnchor.fp } : null }));
                traceGivenImpulse(store, chatKey, imp, impAnchor, camera ? CAMERA : speaker);
                // 交出去的往事算讲过了：同一件一局只讲一回（D-112）
                if (imp.kind === '冒一句' && imp.tale?.text) {
                    let told = [];
                    try { told = JSON.parse(store.getMeta(`told:${progressKeyFor(store, chatKey)}`) ?? '[]'); } catch {}
                    store.setMeta(`told:${progressKeyFor(store, chatKey)}`, JSON.stringify([...told, { who: imp.who, n: imp.tale.n, text: imp.tale.text, at: lastPos, fp: messages.at(-1)?.fp }].slice(-80)));
                }
            };
            add(own ? 1 : 2, guard.lines(impulseLines(imp, { userName: userName ?? '玩家', knownWhy: !camera && isHim ? imp.knownWhy : '' })), 'now', own ? 'person' : 'scene',
                { kind: 'impulse', recent, carry: !!looseNow, sourceKey: `impulse:${imp.at?.pos}:${imp.who}:${imp.kind}`,
                    rank: [1, recent ? 0 : 1, own ? 1 : 2, 0, 0], commit });
        }
    }

    // 余波（方案"场记的分量与连续性"D 层）：他心里还没过去的那股劲，紧挨此刻的样子之前；和刚递到手上的同一档，不让位
    if (!camera && mood?.carry !== false) {
        const selected = protectAfter ? [] : null;
        const after = afterLines(fed, { name, dayOf: seenDayOf, today: seenToday, lastPos, timeScale: ts, tag: (day, today, pos) => historyTime(historyTimeline, pos, { day, today }), selected });
        add(0, after, 'now', 'person');
        if (selected?.length) {
            after.keptIndices = [];
            blocks.at(-1).aftermath = { selected, indices: after.keptIndices };
        }
    }
    // 此刻的样子（用户 9/30）：聊天里写到过的穿着、位置、天气……只给在场的人（开口的人、玩家）；每轮都带，没写到就没有
    add(0, stateBlock(store, { chatKey, speaker, name, present, userName, rosterNames, rel, dayOf: seenDayOf, today: seenToday, records, anchor, scene, keepNote: guard.keepNote, holdState: slot?.holdState }), 'now', Symbol('moment'));
    // 此刻能做的（场记章程第二节第 5 条、B3）：隔着电话／消息、刚到、就在这儿，各几样可以做的，由他挑——不写该做什么、不写对方会怎样。只给有卡的人，旁白不给
    if (!camera && stance && stance.status !== 'absent') {
        const same = (a, b) => sameName(a, b, rosterNames) || (!!rel && !!personOf(rel, a, rosterNames) && personOf(rel, a, rosterNames) === personOf(rel, b, rosterNames));
        const hand = handOf(visible, { name, same });
        add(0, optionsFor({ ...stance, intent: hand.intent, matters: hand.matters, userName: userName ?? '对方', name }), 'now', 'person');
    }

    // 约定（N-268、D-140）：今天说好的、过了时候还没见办的、明天的……只给在场的当事人（场面 > 约定 > 口袋：后台排的事给今天的让路，见 menuFor）。
    // 只提一次的提过就记下；过了好几天没人再提的，记一笔"就这么过去了"（了结，结果"过去了"）——往后旧事、规划里都看得见，谁在意由各人。
    if (promised) {
        // 玩家眼下累着、难受（看场面那一步判的，近几条内）：说好的事"先放着"，别催（用户 10/2）
        let us = null;
        try { us = JSON.parse(store.getMeta?.(`user_state:${chatKey}`) ?? 'null'); } catch {}
        const lateral = pace?.lateral !== false;
        // 判的那条还在（删回去以后，被删那段里判的"累着"不算）
        const tired = lateral && !!us && STAY_STATES.has(us.state) && stillThere(us, messages, (a, b) => !!store.sameMessage?.(a, b)) && lastPos - us.pos <= 3;
        const hold = tired ? (pace?.holdDrop ? 'drop' : true) : false;   // pace.holdDrop：累着时约定那几行干脆不给（Q 对比用）
        // 今天的、过了时候的那几行不每轮都给：同一件给过两回以后，隔六条再给（他心里本就有数，一轮轮提醒只会让他催）
        let given = {};
        try { given = JSON.parse(store.getMeta?.(`promise_given:${chatKey}`) ?? '{}'); } catch {}
        // 删回去以后，被删那段里提过的不算（位置比眼下还靠后的那几回）
        const liveGiven = givenHere(given, messages, lastPos, (a, b) => a === b || store.sameMessage?.(a, b), (pos, day) => store.basisLive?.(chatKey, pos, day) !== false);
        const NUDGE = new Set(['today', 'late', 'overdue']);
        const closedPromises = new Set((pendingLedger?.items ?? []).filter(x => x.kind === '约定' && ['办了', '改了', '黄了', '失效'].includes(x.status)).map(x => String(x.source?.id)).filter(Boolean));
        const eligible = ({ p, stage }) => !closedPromises.has(String(p.r?.id ?? p.id)) && !(stage === 'lapse' && p.due?.soon) && !(lateral && NUDGE.has(stage) && (liveGiven[p.id] ?? []).length >= 2 && lastPos - (givenPos(liveGiven[p.id].at(-1)) ?? -Infinity) < 6);
        const dueFilter = row => eligible(row) && !earlierTerms?.held.has(row.p.id);
        const plan = hold ? null : earlierTerms;
        const seenDue = promised.seenStages.filter(row => dueFilter(row) && !plan?.shown?.has(row.p.id));
        const promiseStyle = { name, userName: userName ?? '对方', seenToday, when: ago, same: promised.same, hold, earlierTerms: plan?.line };
        const promises = promiseLines(seenDue, promiseStyle);
        const at = messages.at(-1);
        add(0, promises, 'now', 'person', null, () => {
            if (planner?.record === false) return;
            const shown = new Set(promises.filter(line => line.startsWith('· ')));
            const provided = new Set(seenDue.filter(row => shown.delete(promiseLines([row], { ...promiseStyle, earlierTerms: null }).at(-1)))
                .map(({ p, stage }) => `${p.id}:${stage}`));
            let marked = false, changed = false;
            for (const { p, stage } of promised.stages) {
                if (!provided.has(`${p.id}:${stage}`) || !dueFilter({ p, stage }) || !partyOf(p, name, promised.same)) continue;
                if (NUDGE.has(stage) && !(given[p.id] ?? []).some(entry => sameSource(entry, at))) {
                    given[p.id] = [...(given[p.id] ?? []), { pos: lastPos, fp: at?.fp, basisDay: today }].slice(-8);
                    marked = true;
                }
                if (promised.once(p)(stage)) {
                    (promised.told[p.id] ??= []).push({ tag: `${stage}@${at?.fp ?? ''}`, stage, fp: at?.fp ?? null, pos: at?.pos ?? null, basisDay: today });
                    promised.told[p.id] = promised.told[p.id].slice(-8);
                    changed = true;
                }
            }
            if (marked) store.setMeta?.(`promise_given:${chatKey}`, JSON.stringify(given));
            if (changed) store.setMeta?.(`promise_told:${chatKey}`, JSON.stringify(promised.told));
        });
        if (earlierTerms) promiseReplay = { block: promises.length ? blocks.at(-1) : null, basis: {
            stages: promised.seenStages.filter(eligible).map(({ p, stage }) => [p.id, stage]),
            held: [...earlierTerms.held], shown: [...(plan?.shown ?? [])], hold, seenToday,
        } };
        if (planner?.record !== false) {
            // 到期结算与提醒是否提供是独立的。
            for (const { p, stage } of promised.stages) {
                if (stage === 'lapse' && at && records.addDerived && promiseProgress(p, { today, timeScale: ts }).day != null) records.addDerived({ storyId, fp: at.fp, type: '了结', ideaRef: p.id, outcome: LAPSED, holder: p.r.holder, holderName: p.r.holder_name,
                    audience: [...new Set([...p.doers, ...p.with])], known: [{ basis: { pos: at.pos, fp: at.fp, day: today } }], text: `说好的事${p.due?.soon ? '当时没办' : '到日子没办'}，也没人再提，就这么过去了：${String(p.r.text).slice(0, 120)}` });
            }
        }
    }

    // 菜单：口袋按剧情日走；玩家伸手就给全；放久了沉底。都只给该给的那个人。
    const carry = [];
    // 事账里口袋和约定互相记着的编号：只用来**扩**"今天有约定"时的关联（哪件口袋和那件约定是一回事），不另起让路——
    // 没有今天的约定就不让路（10/5 口袋冻住那回就是让路让过了头）。只认还开着的约定对上的口袋
    const OPEN_PROMISE = new Set(['排着', '到了', '过了时候']);
    const pendingPocketRelated = new Set((pendingLedger?.items ?? []).filter(x => x.kind === '约定' && OPEN_PROMISE.has(x.status)).flatMap(x => x.with ?? []).map(String));
    // 那件约定的当事人才拿得到它的内容（镜头照玩家的眼睛）
    const holdWho = camera ? userName : name;
    const pendingHold = pendingPocketRelated.size ? { related: m => pendingPocketRelated.has(`pocket:${m.id}`), label: m => (x => (x && [...(x.who ?? []), ...(x.with ?? [])].some(w => sameName(w, holdWho, rosterNames)) ? x.text : ''))(pendingLedger.items.find(x => x.kind === '约定' && OPEN_PROMISE.has(x.status) && (x.with ?? []).includes(`pocket:${m.id}`))).slice(0, 40) } : null;
    const menuMessages = uptoAnchor(messages, anchor);
    const scenePlace = pocketScenePlace(store, chatKey, board, menuMessages);
    const skipNotices = new Set();
    let skipBlock = null;
    // T283：为某件事登门、还没开过口（左滑重写时他那条不算）——进场记录上记着是哪件
    const visitFirst = !camera && scene.arr?.visitItem != null && !scene.spoke && !isRemote(scene.arr.how) && lastPos - scene.arr.at <= ARRIVAL_SPAN ? scene.arr.visitItem : null;
    const menuLines = () => drama && store.menuOf ? menuFor(store, chatKey, { records, isCarded: who => !!cardOf(who), speaker: camera ? CAMERA_NAME : name, camera, present, recentUser, userName, today, start: historyTimeline.start, dayOf, firm: { today, dayOf }, at: lastPos, passive: passiveUser(messages), record: planner?.record !== false, carry, followers: who => (rel ? followersOf(rel, who, rosterNames) : []), face: who => roleOf(roster, who)?.role === '新面孔', stranger: strangerCall(roster, messages),
        faceCard: who => (e => !!e && String(e.avatar).startsWith('face:') && inUse(e))(roleOf(roster, who)),
        giver: who => (p => (givesWork(p) ? giverLine(p, priceOf) : null))(rel ? personOf(rel, who, rosterNames) : null),
        player: [userName, ...(rel && userName ? (p => (p ? [p.名, ...p.又名] : []))(personOf(rel, userName, rosterNames)) : [])].filter(Boolean), hold: promised?.hold ? { related: m => promised.hold.related(m) || !!pendingHold?.related(m), label: m => (promised.hold.party?.(m, holdWho) ? promised.hold.label(m) : '') || pendingHold?.label(m) || '', today: m => !!promised.hold.strong?.(m) && !!promised.hold.party?.(m, holdWho) } : null, keep: m => !!(pendingHold?.related(m) || promised?.keeps?.(m)),
        // 口袋怎么进场（质量窗 10/5 方案）：到现场的看眼下在哪，镜头外的看时间过没过
        scene: scenePlace, agreed: promised?.agreed,
        partAt: (parts => pos => parts.get(pos) ?? null)(new Map(timelineFor(store, records, chatKey, messages).rows.map(r => [r.pos, r.part]))),
        awaySince: pos => absences.some(a => a.days > 0 && a.from_pos != null && a.from_pos >= pos),
        ...(({ names, same }) => ({ named: names, same }))(nameFinder(rel, rosterNames)),
        carded: who => absentCard(who), board, speakerRow: scene.row, anchorAt: anchor ? (uptoAnchor(messages, anchor).at(-1)?.pos ?? null) : null,
        // 交给他的那几步挂在被回的那条上、等他这条回复（方案 删消息等于没发生过）：他这条删了、换了别人开口，那一步就撤
        anchorMsg: (anchor ? uptoAnchor(messages, anchor) : messages).at(-1) ?? null,
        selection, speakerAvatar: scene.person?.avatar, anchor,
        upto: menuMessages,
        // 他到日子以后离开过镜头没有：眼下在外头，或者隔离区间里有一段在那天或之后关上（to 是他看不到的第一条）
        wentOff: (who, day) => {
            const card = cardOf(who);
            if (!card || !Number.isFinite(day)) return false;
            if (boardPerson(who)?.status === 'away') return true;
            let anchors = null;
            try { anchors = JSON.parse(store.requireChat(chatKey).anchors ?? 'null'); } catch {}
            // 零长度的封段（拉进来判不在场当场封上，T070）不算走开过（用户 10/15）
            return (anchors?.[card.avatar]?.segments ?? []).some(s => Number.isFinite(s?.to) && s.to <= lastPos && !emptySegment(s) && dayOf(s.to) >= day);
        },
        // 不在场的有卡的人牵头的那件：镜头不替他演，也不在这儿递——它在门的名单里（door.mjs），他来了自己拿出来
        arrive: camera ? () => {} : null,
        visitItem: visitFirst,
        project: guard.candidate, skipNotices, arrangementOf }) : [];
    // 玩家交代跳过的一段（skip.mjs，章程 G1）：空白过后头一个开口的人多一块"这段时间"——纯程序拼，只给这一回（按消息认：他这条删了就再给）。
    // 旁白拿全部；有卡的人只拿他知道的：他自己办到哪儿、他找过没人应的、"世界"那边的、外面看得到的、他有份的约定
    try {
        let skips = [];
        try { skips = liveSkips(JSON.parse(store.getMeta?.(`skips:${chatKey}`) ?? '[]'), messages, dayOf).filter(s => !s.timeBasis || timeBasisLive(store, records, chatKey, s.timeBasis)); } catch {}
        const skip = skips.at(-1);
        const upto = anchor ? uptoAnchor(messages, anchor) : messages;
        if (skip && firstAfterSkip(skip, upto)) {
            const same = (a, b) => sameName(a, b, rosterNames);
            const knows = r => camera || knowsByName(r, name, same);
            const settled = visible.filter(r => r.type === '做' && r.pos >= skip.pos && /这段时间：/.test(r.text ?? '') && knows(r));
            const missed = (store.menuOf?.(chatKey) ?? []).filter(m => !refusalHold(m.id) && /^sunk/.test(m.status) && m.settled_pos === skip.pos && m.why === SKIP_MISSED && (camera || m.who === WORLD || same(m.who, name)))
                .filter(m => !choseBeforeMissed(store, records, chatKey, m.id, skip.pos))
                .map(m => arrangementCandidate(guard.candidate({ ...m, sink: m.sink || ifSunkOf(m) }), arrangementOf(m)))
                .filter(m => m && (m.surface || m.sink));
            const seen = [];
            const results = promiseOutcomes(visible, { dayOf, messages: upto, receiptRoster: () => store.receiptRosterOf?.(chatKey) });
            const overdue = visible.filter(r => r.promise).map(r => promiseOf(r, { dayOf }))
                .filter(p => p?.due && !p.due.soon && p.due.end >= skip.fromDay && p.due.end < skip.toDay
                    && (camera || partyOf(p, name, same)))
                .filter(p => {
                    const result = results.get(p.id);
                    return !result?.done && !explicitPromiseEnd(result);
                })
                .map(p => ({ text: p.r.text, when: p.when }));
            const lines = skipLines(skip, { userName: userName ?? '玩家', settled, missed, seen, overdue });
            const shown = new Set(lines.slice(1));
            for (const r of settled) shown.delete(skipLines(skip, { settled: [r] })[1]);
            for (const m of missed) if (shown.delete(skipLines(skip, { userName: userName ?? '玩家', missed: [m] })[1])) skipNotices.add(m.id);
            const at = upto.at(-1);
            const arrangements = [...new Set(missed.filter(m => skipNotices.has(m.id)).map(m => arrangementOf(m)?.material).filter(Boolean))];
            skipBlock = { lines: [...lines, ...arrangements.flatMap(m => m.lines)], ids: arrangements.flatMap(m => m.ids), deliver: () => {
                if (planner?.record === false || !at) return;
                for (const m of missed) if (m.status === 'sunk' && skipNotices.has(m.id))
                    store.updateMenu(chatKey, m.id, { status: 'sunk_told', why: m.why, by: camera ? CAMERA_NAME : name, pending: true, basisDay: today, timeBasis: skip.timeBasis, at: { pos: at.pos, fp: at.fp } });
            } };
        }
    } catch {}
    const menuMaterial = menuLines();
    for (const b of menuMaterial.blocks ?? []) add(b.tier, b.lines, b.place, b.directReply ? 'reply' : MENU_SCENE_SCOPE, b.candidate, b.delivery, b.arrangementIds);
    if (menuMaterial.choice) {
        const { line, deliver, arrangement, minimumSource } = menuMaterial.choice;
        add(1, arrangementLines([line], arrangement), 'now', 'reply', null, out => {
            if ((out.parts?.now ?? out.text).includes(soften(line))) deliver?.();
        }, arrangement?.material?.ids);
        Object.assign(blocks.at(-1), { minimumDelivery: true, minimumNeed: CURRENT_ACTION_MINIMUM, minimumSource });
    }
    if (skipBlock) add(0, skipBlock.lines, 'now', camera ? 'scene' : 'person', null, skipBlock.deliver, skipBlock.ids);
    // 跳时间的头（D-294/D-297，T149f）：跳时间以后，每个有卡的人头一次开口给一两句头（隔了多久、上回怎么分开），
    // 纯程序、不调模型。第二次开口不再给：看他在跳时间那一楼之后有没有有效回复（删掉那条就重给，不新建记号）。
    // 一格以内（skipSize 为 none）不给；小跳、大跳都给，措辞一样只报事实（不定性）。旁白不拿这一块。
    try {
        let skips = [];
        try { skips = liveSkips(JSON.parse(store.getMeta?.(`skips:${chatKey}`) ?? '[]'), messages, dayOf).filter(s => !s.timeBasis || timeBasisLive(store, records, chatKey, s.timeBasis)); } catch {}
        let skip = skips.at(-1);
        // 未记账那一楼当场也要认得出（D-294）：skips 元数据还没写时，用 seen 时间线（含临时认的跨天）现算
        if (!skip) try { skip = findSkip({ messages, timeRecs, marks, dayOf: historyTimeline.dayOf }); } catch {}
        if (skip && skipSize(skip, ts) !== 'none' && !camera && cardOf(name)) {
            const person = scenePerson(name);
            // 头一次：他本人在跳时间那一楼（skip.pos）之后还没有有效回复
            const already = messages.some(m => !m.is_user && m.pos > skip.pos && messageIsPerson(m, person, roster));
            if (!already) {
                const rows = historyTimeline.rows;
                const rowAt = p => rows.find(r => r.pos === p) ?? null;
                const nowRow = rowAt(lastPos) ?? { day: skip.toDay, part: null };
                let left = null, anchors = {};
                try { anchors = JSON.parse(store.requireChat(chatKey).anchors ?? 'null') ?? {}; } catch {}
                if (person?.avatar) left = lastLeave(anchors, person.avatar, lastPos + 1);
                const beforeRow = left != null ? (rowAt(left - 1) ?? rowAt(left)) : (rowAt(skip.fromPos) ?? rowAt(skip.pos));
                const parted = awaySpan(beforeRow ?? { day: skip.fromDay, part: null }, nowRow, ts);
                const leaving = left != null
                    ? messages.filter(m => m.pos >= left - 2 && m.pos < left && !m.hidden)
                        .map(m => `${m.is_user ? (userName ?? '玩家') : (m.name ?? m.speaker)}：${String(m.text ?? '').replace(/\s+/g, ' ').trim().slice(-120)}`).join(' ／ ')
                    : '';
                add(0, skipOpenLines({ name, span: ts.span(skip.span), parted, leaving }), 'now', 'person');
            }
        }
    } catch {}
    // 碰上的事（matters.mjs，用户 10/7："只要提起了就可以追查/解决/找源头……他可以隐瞒不说但不该不出现在场记里"）：
    // 后台排的事真发生了、还没下文的，知道的人每次开口都带着（这几天的；早的聊到了才带），直到正文里有了着落。
    // 镜头照玩家的眼睛看：玩家这边的；这句在追那件事（问为什么、要去查）时，交给镜头它的来由。不让位：至多四行，只有他知道的那几件聊天里没有，让掉就又"只影响了一轮"
    {
        const same = (a, b) => sameName(a, b, rosterNames) || (!!rel && !!personOf(rel, a, rosterNames) && personOf(rel, a, rosterNames) === personOf(rel, b, rosterNames));
        const who = camera ? userName : name;
        // 场上的事：拿出来了、还没了结、这场戏还没过去的，接着开口的人都带着（用户 10/8）；它们不再在下面"碰上了"那块重复
        // 必需的后续材料与场上事实同时展示。这里先计算展示状态，交付步骤仍由最终材料登记。
        const projected = new Map((menuMaterial.blocks ?? []).flatMap(b => b.candidate?.stage ? [b.candidate.stage] : []));
        const stageRows = playerEntryMenuAt(store, records, chatKey, drama ? store.menuOf?.(chatKey) ?? [] : [], anchor ? uptoAnchor(messages, anchor) : messages);
        const stageMenu = stageRows.flatMap(m => stagedCandidate(m, projected.get(m.id), guard.candidate, arrangementOf(m)));
        const stage = who && store.menuOf ? stageLines({ menu: stageMenu, visible: fed, name, knower: who, speaker: camera ? CAMERA_NAME : name, same, lastPos, dayOf: seenDayOf, today: seenToday, userName: userName ?? '玩家', talk: recentUser, gone: absentCard }) : { lines: [], menus: new Set() };
        const stageMaterials = [...new Set(stageRows.filter(m => stage.menus.has(m.id)).map(m => arrangementOf(m)?.material).filter(Boolean))];
        add(0, [...stage.lines.map(stageWithoutEmptyTitle), ...stageMaterials.flatMap(m => m.lines)], 'now', 'scene',
            null, null, stageMaterials.flatMap(m => m.ids));
        // 过了收期的不再列（用户 10/12，N-362：三天前的小事还挂在"还没下文"里）：折那一步会替它记了结，这里防的是还没折到的那一下
        const lapsed = closeClock(store, chatKey, { messages, dayOf, today });
        const items = (who ? mattersFor(fed, { name: who, same, dayOf, today, talk: recentUser, userName, senseOf: id => base.sense?.get?.(id) ?? 0 }) : []).filter(x => !stage.menus.has(x.r.matter?.menu) || x.r.matter?.kind === LEAD).filter(x => !lapsed(x.r));
        const opts = { name, when: material.when ?? (r => tagDay(seenDayOf(r.pos))), camera, userName: userName ?? '玩家', pursue: PURSUE.test(recentUser), visible: fed, same };
        // 玩家这句说到的放眼下这一轮（对这句的回应要用），别的放想起的那一块；他的来意（只他本人）也放眼下：他手上正拿着的事，不当旧事
        const now = x => x.hit || x.r.matter?.kind === INTENT;
        // 来意是递给本人的私下话：过一道换词（N-368），库里的原文不动
        const warmIntent = x => (x.r.matter?.kind === INTENT ? { ...x, r: { ...x.r, text: warmWords(x.r.text), matter: { ...x.r.matter, title: warmWords(x.r.matter.title ?? '') } } } : x);
        add(0, matterLines(items.filter(now).map(warmIntent), opts), 'now', camera ? 'scene' : 'person');
        add(0, matterLines(items.filter(x => !now(x)).map(warmIntent), opts), 'recall', camera ? 'scene' : 'person');
    }
    // 门（D-175）：外头能来的有卡的人给旁白看，它觉得哪位顺理成章该出现了就写到他出现之前、末尾留记号；扩展认记号亮门，玩家点了才进场
    if (camera) {
        // 门上每人那几句多半是口袋里的题和来意：同样过一道换词（N-368）
        try {
            const doors = doorFor(store, records, chatKey, { anchor, present, recentUser, timeline: timelineFor(store, records, chatKey, messages), contacts, planner }).items;
            const menu = store.menuOf?.(chatKey) ?? [];
            for (const item of doors) {
                const carrying = ['named', 'promise', 'contact', 'errand'].includes(item.source?.type)
                    || !!item.sent || (item.source?.type === 'pocket' && menu.some(m => m.id === item.source.id && m.status === 'shown'));
                const source = item.source?.type === 'pocket' ? menu.find(m => m.id === item.source.id)?.cause
                    : item.source?.type === 'reach' && Number.isSafeInteger(item.source.id) ? { type: 'record', id: item.source.id } : null;
                const recent = recentPlayerCause({ cause: source }, { visible, lastPos, players: [userName, ...(store.playerNames?.(storyId, chatKey) ?? [])].filter(Boolean), names: rosterNames, span: paceFor(store, chatKey).sinkMsgs });
                const { item: shown, arrangement } = materialForDoor(item, arrangementOf, id => menu.find(m => m.id === id), warmWords);
                add(carrying ? 0 : 1, arrangementLines(doorLines([shown]), arrangement), 'now', 'scene', { kind: 'door', recent, ...item.ordering, sourceKey: item.source?.type === 'pocket' ? menuDeliveryKey(item.source.id) : item.source?.type === 'reach' ? `contact:${item.who}:${item.source.id}` : `door:${item.source?.type}:${item.source?.id ?? item.who}`,
                    ...(carrying ? { carry: true } : {}), rank: [1, recent ? 0 : 1, 0, 0, 0] }, null, arrangement?.material?.ids);
            }
            // 后台这一轮没东西可递（门上没人、口袋和来联系都没有）：别连旁白也压住（D-298）——只给许可和动机，不给规矩；不编账面事实的话在上面照旧
            if (drama && !doors.length && !contact && !menuMaterial.length) add(1, [NO_SUPPLY_LEAVE], 'now', 'scene');
        } catch {}
    }
    if (drama && !contact && !menuMaterial.length && store.menuOf && planner?.record !== false) {
        // 玩家只跟着时先让这一刻活一会儿（D-112）：兴头在看场面、最近又没冒过就地的，先等几条再劝时间往后走
        let log = [];
        try { log = JSON.parse(store.getMeta?.(`impulses:${chatKey}`) ?? '[]'); } catch {}
        const watching = store.getMeta?.(`scene_seen:${chatKey}`) != null;
        const lived = log.some(x => IN_PLACE.has(x.kind) && lastPos - (x.at?.pos ?? -Infinity) <= 12);
        const availability = pocketAvailabilityFor(store, records, chatKey, { messages, present, board, planner });
        const idle = idleLine(store, chatKey, { messages, lastPos, today, userName, holdFor: watching && !lived ? IDLE_HOLD : 0, dayOf, availability });
        if (idle) add(3, [idle], 'now', 'moment');
    }

    // 世界的底色：这个窗口的这个剧情日还没轮过，就掷一次骰（两次里一次给），挑这一局没用过的一条；和来联系、口袋同一轮时让位。
    if (front.seeds && world?.seeds?.length && !contact && !menuMaterial.length && store.getMeta) {
        const storyId = store.requireChat(chatKey).story_id; const SK = setupKeyFor(store, chatKey);
        const dayKey = `world_day:${chatKey}`;
        let worldDay = null;
        try { worldDay = JSON.parse(store.getMeta(dayKey)); } catch {}
        if (!worldDay?.timeBasis || !timeBasisLive(store, records, chatKey, worldDay.timeBasis) || worldDay.day !== today) {
            // 用过的世界种子记成 { i, pos, fp }，挂在写它的那条消息上：那条还在本窗口才算用过（分叉前共有所以继承、分叉后各算各的、删回去也撤得掉）。旧格式纯数字照旧算用过。
            const raw = JSON.parse(store.getMeta(`world_used:${progressKeyFor(store, chatKey)}`) ?? '[]');
            const same = (a, b) => !!store.sameMessage?.(a, b);
            const used = raw.filter(u => Number.isInteger(u) ? true : u && stillThere({ pos: u.pos, fp: u.fp }, messages, same)).map(u => Number.isInteger(u) ? u : u.i);
            const current = dateIn(setup?.时间, today, { calendar: true })?.d;
            const year = current?.y ?? storyYear(setup);
            const now = current ?? (year == null ? null : { y: year, m: null, d: null });
            const seed = pickSeed(world.seeds, { key: `${storyId}:${today}`, used, now, elapsed: { today, timeScale: ts } });
            if (world.record !== false)
                store.setMeta(dayKey, JSON.stringify({ day: today, timeBasis: timeBasisFor(store, records, chatKey) }));
            if (seed) add(3, seedLines(seed, { year, start: setup?.时间 }), 'world', 'scene', null, () => {
                if (world.record === false) return;
                store.setMeta(`world_used:${progressKeyFor(store, chatKey)}`, JSON.stringify([...raw, { i: seed.i, pos: lastPos, fp: messages.at(-1)?.fp }]));
            });
        }
    }

    // 叫规划者、节点检查、每轮检查、储备线展开：都在折那一步（advanceWorld），不在组格路上
    // 名声（D-172）：眼下说的、最近几条写的沾上了某个圈子，给一句他们怎么待那个人（写那个圈子里的人时用）
    add(1, repLines(visible, { text: [talk, ...recent].join('\n') }), 'now', 'moment');
    // 局势（situation.mjs，Q-8②）：到日子的传开已经在折那一步补成了记录；这里只读——今天传到主角这边的放"眼下"，别的放背景
    if (situation?.sit) {
        try {
            const now = situationNow(situation.sit, { proofLive: proof => timeBasisLive(store, records, chatKey, proof), storyId, messages, visibleIds: new Set(visible.map(r => r.id)), dayOf, aftermathLive: situationAftermathCheck(store, records, chatKey, through), live: moveLiveCtx(store, chatKey, { records: visible, principal: userName }) });
            const posOf = id => visible.find(r => r.id === id)?.pos;
            const fresh = now.delivered.some(s => userName && s.target === userName && posOf(s.record_id) != null && dayOf(posOf(s.record_id)) >= today);
            const context = { name, speaker, today, records: visible, dayOf, notices: [], principal: userName, lastPos, camera };
            add(fresh && camera ? 1 : 2, situationSlotLines({ ...now, moves: [] }, context), fresh && camera ? 'now' : 'world', 'scene');
        } catch {}
    }
    // 有日子的活动的引子送不到（章程 L1，用户 10/12）：折那一步升级成"下一句"的，这一格最前面一句让她知道（旁白开口也算）；
    // 给了记在被回的那条上，只给一回（左滑重来照给）
    if (drama && store.menuOf) {
        try {
            const anchorMsg = (anchor ? uptoAnchor(messages, anchor) : messages).at(-1) ?? null;
            const part = timelineFor(store, records, chatKey, messages).part;
            const through = anchorMsg?.pos ?? -1;
            const refusals = refusalState(store, records, chatKey, { through });
            const leadMessages = anchor ? uptoAnchor(messages, anchor) : messages;
            const leadMenu = playerEntryMenuAt(store, records, chatKey, store.menuOf(chatKey), leadMessages, camera ? undefined : name,
                { includeHeld: true, avatar: camera ? undefined : scene.person?.avatar });
            const notice = leadNotice(store, chatKey, { menu: regularLeadMenu(menuDays(store, leadMenu, dayOf), promised?.hold, refusals.hold), messages: leadMessages, visible: records.visible(chatKey, { through }), anchorMsg, today, start: historyTimeline.start, part, retime: (t, said) => (Number.isFinite(said) ? retime(t, said, today, ts) : t) });
            const remoteRecipient = recipientRemote(board, name, (a, b) => sameName(a, b, rosterNames));
            const ordering = sceneOrderContext(store, records, chatKey, { messages: leadMessages, visible, here: present, speaker: name,
                names: rosterNames, agreed: promised?.agreed });
            for (const { event, lead } of notice) {
                if (optionalWaitBlocked(event) || optionalWaitBlocked(lead)) continue;
                if (visitFirst != null && lead.id !== visitFirst && resolveIdentity(activeRoster(roster), { name: lead.who }).person?.avatar === scene.person?.avatar) continue;
                if (remoteRecipient && lead.who !== name) continue;
                if (lead.who === WORLD && !camera && !present.some(n => sameName(n, name, rosterNames))) continue;
                if (lead.who !== WORLD && !(camera ? !cardOf(lead.who) && present.some(n => sameName(n, lead.who, rosterNames)) : sameName(name, lead.who, rosterNames))) continue;
                const know = menuKnowledge(store, lead, camera ? null : scene.person?.avatar);
                const arrangement = arrangementOf(lead);
                const clean = arrangementCandidate(guard.candidate({ ...lead, know }), arrangement);
                if (!clean) continue;
                const shown = warmItem(maskName({ ...clean, entry: entryOf(lead) ?? lead.entry, surface: retime(clean.surface, lead.said_day ?? today, today, ts) }, strangerCall(roster, messages)(lead.who)));
                const content = pocketLines(shown, { userName: userName ?? '玩家', speaker: name, camera });
                if (!content.length) continue;
                add(1, arrangementLines(content, arrangement), 'now', 'scene',
                    { kind: 'lead', ...menuOrder(lead, ordering), sourceKey: menuDeliveryKey(lead.id), rank: [1, 0, 0, 0, lead.offered_n ?? 0, lead.id],
                        commit: () => { if (planner?.record !== false && anchorMsg) { store.updateMenu(chatKey, lead.id, { status: 'offered', by: name, pending: true, at: { pos: anchorMsg.pos, fp: anchorMsg.fp } }); markLeadGiven(store, chatKey, lead.id, anchorMsg, messages); } } }, null, arrangement?.material?.ids);
            }
        } catch {}
    }
    return { lines, blocks, contact, carry, linger, dayOf: seenDayOf, historyTimeline, stance, promiseReplay };
}

// 折一次（D-174 第 1 步乙）：没人开口也该发生的事——离开记一笔、按玩家说的重推、口袋进口袋和沉底、叫规划者和几种检查、
function traceGivenImpulse(store, chatKey, imp, anchor, speaker) {
    if (!anchor) return;
    try {
        store.logEvent?.(chatKey, 'impulse_given', { from: imp.at, at: { pos: anchor.pos, fp: anchor.fp },
            who: imp.who, kind: imp.kind, what: imp.what, speaker });
    } catch { /* 量尺失败不挡场记 */ }
}

// 只认同一锚点的下一楼、同一卡、已经记账且原句对得上；重复同步同一稿只记一次。
function traceUsedImpulses(store, records, chatKey, messages) {
    if (!store.db || !records.isDone || messages.length < 2) return;
    const storyId = store.requireChat(chatKey).story_id;
    const events = store.db.prepare("select kind, detail from events where chat_key = ? and kind in ('impulse_given', 'impulse_used') order by id").all(chatKey);
    const traced = new Set(events.filter(e => e.kind === 'impulse_used').map(e => e.detail));
    for (const event of events.filter(e => e.kind === 'impulse_given')) {
        const given = JSON.parse(event.detail);
        const reply = messages[given.at.pos + 1];
        if (!reply || reply.is_user || reply.speaker !== given.speaker || !messageIn(messages, given.at)) continue;
        const what = given.what?.trim().replace(/[。！？.!?]+$/, '');
        if (!what || what.length < 6 || !reply.text.includes(what) || !records.isDone(storyId, reply.fp)) continue;
        const used = { ...given, reply: { pos: reply.pos, fp: reply.fp } };
        const key = JSON.stringify(used);
        if (traced.has(key)) continue;
        store.logEvent(chatKey, 'impulse_used', used);
        traced.add(key);
    }
}

// 到日子的传开和换天那次局势。组格前（buildSlot）和同步提交后（/v1/sync）各调一次。
// 每一项自己就是幂等的（进过口袋的不再进、传到的不再传、检查按记下的编号和天数、规划在等着就不再要），所以不按指纹拦着重跑：
// 判定、记录是在两次开口之间到的（节点检查跑完了、记账追上了），下一次组格就得认。只记一笔"折到哪了"给排查看。
export async function advance(store, records, chatKey, deps = {}, { present = [], speaker = null } = {}) {
    if (!records) return { advanced: false };
    try { noteAbsence(store, chatKey, deps.absence); } catch {}
    const messages = store.currentMessages(chatKey);
    const last = messages.at(-1);
    if (!last) return { advanced: false, pos: null, fp: null };
    try { traceUsedImpulses(store, records, chatKey, messages); } catch { /* 量尺失败不挡步进 */ }
    if (playModeOf(store, chatKey) === 'full') try { advanceWorld(store, records, chatKey, deps, { present, speaker }); } catch {}
    else try { const messages=store.currentMessages(chatKey), chat=store.requireChat(chatKey), tl=timelineFor(store,records,chatKey,messages); promisesNow(store,records,chatKey,{visible:records.visible(chatKey),messages,dayOf:tl.dayOf,today:tl.today,present,rosterNames:(store.getCast?.(setupKeyOfChat(store, chat))??[]).map(x=>x.name),setup:store.setupOf?.(setupKeyOfChat(store, chat))?.data??null}); } catch {}
    const time = timelineFor(store, records, chatKey);
    for (const key of ['world_day', 'situation_ran']) {
        let cached = null;
        try { cached = JSON.parse(store.getMeta?.(`${key}:${chatKey}`) ?? 'null'); } catch {}
        if (cached != null && (!cached.timeBasis || !timeBasisLive(store, records, chatKey, cached.timeBasis))) store.setMeta?.(`${key}:${chatKey}`, null);
    }
    const advanced = { pos: last.pos, fp: last.fp, timeBasis: timeBasisFor(store, records, chatKey) };
    if (time.firmPart != null || time.firmToday > 0) { advanced.day = time.firmToday; advanced.part = time.firmPart; }
    store.setMeta?.(`advanced:${chatKey}`, JSON.stringify(advanced));
    return { advanced: true, pos: last.pos, fp: last.fp };
}

const PLAN_UNSTABLE_MESSAGES = 2;
export const stablePlanEdge = messages => messages.at(-PLAN_UNSTABLE_MESSAGES - 1) ?? null;

function advanceWorld(store, records, chatKey, { planner = null, situation = null, absence = null, settle = null, leave = null, offstage = null } = {}, { present = [], speaker = null } = {}) {
    const messages = store.currentMessages(chatKey);
    const last = messages.at(-1);
    if (!last) return;
    const lastPos = last.pos;
    const refusalHold = refusalState(store, records, chatKey, { through: lastPos }).hold;
    const storyId = store.requireChat(chatKey).story_id; const SK = setupKeyFor(store, chatKey);
    const visible = records.visible(chatKey);
    let leadResponses;
    const mayAutoClose = menuId => {
        if (menuId == null) return true;
        if (refusalHold(menuId)) return false;
        leadResponses ??= readResponseFacts(store, records, chatKey, { through: lastPos,
            menuIds: [...new Set(visible.map(r => r.matter?.menu).filter(Number.isSafeInteger))] });
        const fact = leadResponses.get(menuId);
        return !fact || fact.completed || !(fact.refused || fact.legacyRefusalSources.length || fact.parts.some(part => part.refused));
    };
    const absences = store.absences?.(chatKey) ?? [];
    const timeRecs = visible.filter(r => r.type === '时间'), marks = timeMarksFor(store, records, chatKey, messages);
    const tl = timelineFor(store, records, chatKey, messages);
    const dayOf = confirmedDayFor(store, records, chatKey, messages);
    const today = dayOf(lastPos + 0.5);
    const userName = [...messages].reverse().find(m => m.is_user)?.name ?? null;
    const roster = store.getCast?.(SK) ?? [], rosterNames = roster.map(e => e.name);
    const rawRel = store.relationsOf?.(SK);
    const rel = rawRel ? normalizeRelations(rawRel) : null;
    // 谁在场：扩展带来的名单（组格前那次）；同步后那次没有名单，按场面表
    let board = null;
    try { board = boardFor(store, records, chatKey, { present, recentUser: '', timeline: tl }); } catch {}
    const here = present.length ? present : [...new Set([...(board?.people?.filter(p => p.status === 'present' || p.status === 'remote').map(p => p.name) ?? []), userName].filter(Boolean))];

    // ⑦ 只消费有离场来源的闭段。连续拆段、自动准备重算和未知来源不补成新离场。
    // 跟扩展点"离场"是同一条路（main.leave 自己认重，先到的那次算）。他回来了去向怎么清：走进场那套的 main.arrive 清；
    // 这里不按区间重开清——扩展的"进场"是先开区间、同步、再调进场，这儿一清进场就拿不到结算的结果了。
    // 头一回见到这局（没记过区间）只记下，不动：旧闭段不是刚走的。闭在最近几条之外的也不算刚走。
    try {
        const anchors = JSON.parse(store.requireChat(chatKey).anchors ?? 'null') ?? {};
        const segs = avatar => (anchors[avatar]?.segments ?? []).map(s => ({ from: s.from, to: s.to ?? null }));
        const segmentsRaw = store.getMeta?.(`segments_seen:${chatKey}`) ?? null;
        let seen = null;
        try { seen = segmentsRaw ? JSON.parse(segmentsRaw) : null; } catch {}
        let plans = null;
        try { plans = JSON.parse(store.getMeta?.(`away_plan:${chatKey}`) ?? '{}') ?? {}; } catch {}
        const next = {};
        for (const card of roster.filter(e => e.avatar && isCard(e) && e.name !== CAMERA_NAME)) {
            const now = segs(card.avatar), old = seen?.[card.avatar] ?? [];
            next[card.avatar] = now;
            if (!seen || !plans) continue;
            // 零长度的封段（拉进来判不在场当场封上，T070；拉进来又移出、一句没说）不算刚走（用户 10/15），不替他补去向
            const ended = now.filter(s => s.to != null && s.to >= lastPos - 3 && !emptySegment(s) && !old.some(o => o.from === s.from && o.to === s.to)).sort((a, b) => a.to - b.to).at(-1);
            if (!ended) continue;
            if(now.some(s=>s!==ended&&s.from<=ended.to&&(s.to==null||s.to>ended.to)))continue;
            const source=departureSource(store,chatKey,card.avatar,ended.to);
            if(!source)continue;
            // 他牵头、当面办过了的那几件收起来
            if (!present.some(n => sameName(n, card.name, rosterNames))) try { closeLed({ records, chatKey, storyId, who: card.name, fp: source.fp, mayAutoClose, same: (a, b) => sameName(a, b, rosterNames) }); } catch {}
            // 他这回的来意跟着他离场过去（场记章程 B2）
            if (!present.some(n => sameName(n, card.name, rosterNames))) try { closeIntents({ records, chatKey, storyId, who: card.name, fp: source.fp, same: (a, b) => sameName(a, b, rosterNames) }); } catch {}
            // 区间是在最后一条上关的，场面表在这一条上还把他算在场：只按扩展带来的名单挡（名单里有他就是还在）；
            // 挡下的这回先不记成"见过"，同步那次（没名单）再看一遍
            if (present.some(n => sameName(n, card.name, rosterNames))) { next[card.avatar] = old; continue; }
            const hasPlan = Object.values(plans).some(p => (p?.who === card.name || (card.avatar && p?.avatar === card.avatar)) && !!validAwayPlan(p, messages, source => store.sourceLive?.(chatKey, source) !== false, store.knockLiveFor?.(chatKey)));
            // 自动离场来源是 to - 1；人工纠正来源是裁决所在楼，均由 departureSource 核实。
            // 不能把补记挂在后来的新句上，否则删离场原文撤不掉。
            if (!hasPlan && leave) leave({ chatKey, who: card.name, avatar: card.avatar, anchor: { at: source.at, fp: source.fp }, how:source.how, manual:source.manual })?.catch?.(() => {});
        }
        const nowSeen = JSON.stringify(next);
        if (nowSeen !== segmentsRaw) store.setMeta?.(`segments_seen:${chatKey}`, nowSeen);
    } catch {}

    // ① 玩家回来后说了话：按玩家说的把离开期间的推演重推一遍（main.reviseAway，后台跑，下一轮起用；只改一次）
    if (absence?.revise && absence?.record !== false) for (const a of absences) {
        if (a.story_status === 'ready' && a.story && !a.story.已按玩家改 && a.from_pos != null && lastPos - a.from_pos <= 12 && messages.some(m => m.is_user && m.pos > a.from_pos)) absence.revise({ chatKey, absenceId: a.id })?.catch?.(() => {});
    }
    // ② 约定此刻各在哪一步（让路、关联要用）；"就这么过去了"那一笔还在组格时记（它要先给当事人那一行再关上，第 2 步事账再改）
    let promised = null;
    try { promised = promisesNow(store, records, chatKey, { visible, messages, dayOf, today, present: here, rosterNames, rel, setup: store.setupOf?.(SK)?.data ?? null, tl }); } catch {}
    // ③〇 玩家交代跳过的一段（skip.mjs，章程 G1）：最近一次跨天是玩家那句交代的，记一段空白，挂在玩家那条上（删了就回来）；
    // 口袋里落在空白里的先按空白处理（到现场的过期、找上门的当作来过没人应——沉底、照沉底的后果走），不一下子全算成今天刚到时候。
    // 只按记下的日子认（沉底回不来）；一段空白只处理一次
    let skipNew = null;
    try {
        let kept = [];
        try { kept = liveSkips(JSON.parse(store.getMeta?.(`skips:${chatKey}`) ?? '[]'), messages, dayOf).filter(s => !s.timeBasis || timeBasisLive(store, records, chatKey, s.timeBasis)); } catch {}
        const found = findSkip({ messages, timeRecs, marks, dayOf });
        if (found && !kept.some(s => sameSource(s, found) && s.fromDay === found.fromDay && s.toDay === found.toDay)) {
            skipNew = { ...found, timeBasis: timeBasisFor(store, records, chatKey, messages.filter(m => m.pos <= found.crossPos)), seen: { pos: lastPos, fp: last.fp } };
            if (store.menuOf && planner?.record !== false) {
                const menu = menuDays(store, store.menuOf(chatKey), dayOf);
                const settled = new Set(['used', 'shown', 'sunk', 'sunk_told', 'void', 'expired']);
                const blocked = m => !!m.after_title && menu.some(x => x.id !== m.id && x.plan_id === m.plan_id && x.title === m.after_title && !settled.has(x.status));
                const at = { pos: skipNew.pos, fp: skipNew.fp };
                const isPlayer = n => !!userName && sameName(n, userName, rosterNames);
                // 有日子的现场活动（章程 L1）：主线的改期到跳后第一格（引子算没送到，下面③之后马上再送）；别的照牵头的人在镜头外发生、给回音
                const player = [userName, ...(rel && userName ? (p => (p ? [p.名, ...p.又名] : []))(personOf(rel, userName, rosterNames)) : [])].filter(Boolean);
                const dated = skipEvents(menu.filter(m => !refusalHold(m.id)), skipNew, { node: latestNode(store, chatKey).node });
                for (const m of dated.move) moveEvent(store, records, chatKey, m, { to: skipNew.toDay, at, roster, player, storyId, timeScale: scaleFor(store, chatKey) });
                for (const m of dated.off) echoEvent(store, records, chatKey, m, { at, day: skipNew.toDay, roster, userName, player, storyId, skip: true, why: '玩家交代跳过的这段时间里，那边照常办了' });
                markEchoed(store, chatKey, dated.off.map(m => m.id), at, skipNew.toDay);
                const spare = new Set([...dated.move, ...dated.off].map(m => m.id));
                // 幅度分三档（D-297，skip.skipSize）：一格以内照旧（settleSkip 本来只管两格以上）；小跳照现有按空白处理；大跳当换幕，旧口袋整体作废
                const size = skipSize(skipNew, scaleFor(store, chatKey));
                const changes = size === 'big' ? sceneSkip(menu, skipNew, { keep: promised?.keeps ?? (() => false), spare: m => spare.has(m.id) })
                    : settleSkip(menu, skipNew, { keep: promised?.keeps ?? (() => false), blocked, isPlayer, spare: m => spare.has(m.id) })
                        .filter(change => change.status !== 'sunk' || (!refusalHold(change.id) && !optionalWaitBlocked(menu.find(m => m.id === change.id))));
                for (const c of changes) {
                    const why = c.status === 'sunk' && choseBeforeMissed(store, records, chatKey, c.id, at.pos) ? null : c.why;
                    store.updateMenu(chatKey, c.id, { status: c.status, why, by: '空白', basisDay: skipNew.toDay, timeBasis: skipNew.timeBasis, at });
                    store.logEvent?.(chatKey, c.status === 'expired' ? 'menu_expired' : c.status === 'void' ? 'menu_void' : 'menu_skip', { id: c.id, why });
                }
                // 跳后补（T149a）：小跳、大跳都让规划下一轮能走到补拍（复用现有 beat；只在场面缺料时起作用，补过一次就清）；
                // 挂在玩家交代的那条上，删了就不算；离那条太远（SKIP_WINDOW 的两倍）、换了一份规划也不算
                if (size !== 'none') saveEvaluation(store, chatKey, { refill: { pos: at.pos, fp: at.fp, until: at.pos + SKIP_WINDOW * 2, planId: store.lastReadyPlan?.(chatKey)?.id ?? null } });
                // 大跳：节点检查顺带问原目标还成立否（nodeCheckTaken 带上），不另加触发
                if (size === 'big') store.setMeta?.(`skip_scene:${chatKey}`, JSON.stringify({ planId: store.lastReadyPlan?.(chatKey)?.id ?? null, pos: at.pos, fp: at.fp, span: skipNew.span, said: skipNew.said }));
            }
            kept = [...kept, skipNew].slice(-6);
        }
        store.setMeta?.(`skips:${chatKey}`, JSON.stringify(kept));
    } catch {}
    // ③ 口袋：到日子的进口袋（容量、类别、让路），放久了沉底
    if (store.menuOf && planner?.record !== false) {
        withdrawIntimateForTier(store, chatKey);
        const allowIntimate = intimateAllowed(store, records, chatKey, { present, record: true });
        const menu = menuDays(store, store.menuOf(chatKey), dayOf).filter(m => m.purpose !== '亲密' || allowIntimate(m));
        if (menu.length) {
            const review = planner?.provider && planner.checkTurn ? pocketExpiryReview(store, records, chatKey, planner) : null;
            const gone = pocketGone(store, records, chatKey, { messages, roster, rosterNames, board, here, today, dayOf, review });
            // 这局的节奏（章程 H2）：份数、沉底、一场戏叠几件；此刻这场戏里已经拿出来、还没下文的几件
            let stacked = 0;
            try { stacked = pocketStack(store, records, chatKey, { menu, messages, rosterNames, today, dayOf }); } catch {}
            const contentTier = activeIntimate(intimateSetup(store, chatKey)).length ? promptOptionsFor(store, chatKey).tier : null;
            const scenePlace = pocketScenePlace(store, chatKey, board, messages);
            const placeNames = routePlaces(store, records, chatKey, nameFinder(rel, rosterNames), messages);
            // 核验耗尽的件（T140b 第三项）：不进袋、不占容量；入袋和下面的定日递送共用这一份
            const exhausted = supplyEligibility(store, records, chatKey, planner);
            const visible = records.visible(chatKey);
            const entry = menu.some(hasPocketAccess) ? contactEntryContext(store, chatKey, { messages }) : {};
            for (const c of stepPocket(menu, { ...entry,
                ...sceneOrderContext(store, records, chatKey, { messages, visible, here, speaker, names: rosterNames, agreed: promised?.agreed }),
                refusalHold, verified: !!planner?.checkTurn, exhausted, today, start: tl.start, part: tl.part, dayOf, at: lastPos, timeScale: scaleFor(store, chatKey), pace: paceFor(store, chatKey), contentTier, stacked, firm: { today, dayOf, periodAt: pocketTime(tl).periodAt }, hold: promised?.hold ?? null, keep: promised?.keeps ?? (() => false), gone, visible, messages, notHere: m => !atEventPlace(m, scenePlace, placeNames) })) {
                const answered = c.status === 'sunk' && c.why && choseBeforeMissed(store, records, chatKey, c.id, lastPos);
                const step = answered ? { ...c, why: null, basisDay: c.basisDay, basisPart: c.basisPart }
                    : c.status === 'pocket' ? { ...c, basisDay: today } : c;
                store.updateMenu(chatKey, c.id, step);
                if (c.why && (c.status === 'expired' || c.status === 'void')) store.logEvent?.(chatKey, c.status === 'expired' ? 'menu_expired' : 'menu_void', { id: c.id, why: c.why });
            }
            if (menu.some(m => m.trigger?.route) && placeNames.pendingMove()) {
                for (const item of store.menuOf(chatKey)) {
                    const routeWait = waitForSite(item, scenePlace, placeNames);
                    if (routeWait) { saveEvaluation(store, chatKey, { routeWait }); break; }
                }
            }
            // 有日子的现场活动（eventlead.mjs，章程 L1，用户 10/12：她不知道就直接错过了）：前一格起引子还没送到就升级——
            // 挂到门上（找上门、牵头的人有卡又不在场），或者下一次开口那一格最前面一句；知道了却没去的，牵头的人镜头外照常办了、排一件回音
            try {
                const player = [userName, ...(rel && userName ? (p => (p ? [p.名, ...p.又名] : []))(personOf(rel, userName, rosterNames)) : [])].filter(Boolean);
                const parts = new Map(tl.firmRows.filter(row => !row.unsure && !row.provisional).map(row => [row.pos, row.part]));
                const events = eventStep(store, records, chatKey, { menu: regularLeadMenu(menuDays(store, store.menuOf(chatKey), dayOf).filter(m => deliveryVerified(store, chatKey, m, exhausted)), promised?.hold, refusalHold), messages, today, firmToday: today, start: tl.start, part: tl.part, dayOf, partAt: pos => parts.get(pos), here, roster, userName, player, node: latestNode(store, chatKey).node });
                // 去随机以后，引子可能已由普通入口进袋；仍保留定日活动的原递送身份。
                for (const s of events.steps) if (s.how === 'door' && s.lead.status === 'pocket' && !s.lead.pocket_by)
                    store.updateMenu(chatKey, s.lead.id, { status: 'pocket', pocket_day: today, by: '引子', at: { pos: last.pos, fp: last.fp }, basisDay: today });
            } catch {}
        }
    }
    // ④ 该叫规划者了没有（N-88：一个节点一次；不等结果）。节点算成／落空由便宜模型每个剧情日看一眼（planner.checkNode，后台跑，
    // 判定记在 meta 里，据此叫规划者）。/玩 只影响当天的供料，不叫规划者；/聊 才算改方向。
    // 记账落后时，先用角色正文认出口袋里的事，等正式记账追上后再由后面的结果盖过。
    const recentUnrecorded = typeof records?.isDone === 'function' ? messages.slice(-2).filter(m => !m.is_user && !records.isDone(storyId, m.fp)) : [];
    if (recentUnrecorded.length && store.menuOf) {
        for (const pocket of store.menuOf(chatKey).filter(m => !refusalHold(m.id) && !hasPocketAccess(m) && m.status === 'offered' && m.held_by)) {
            const hit = recentUnrecorded.find(m => reachedFor(pocket, m.text));
            if (hit) store.updateMenu(chatKey, pocket.id, { status: 'shown', by: '程序', at: { pos: hit.pos, fp: hit.fp } });
        }
    }
    // ③乙 碰上的事（matters.mjs）：拿出来了、交出去了的，记成知道的人心里还没下文的一件——谁知道照那条消息时谁在场（场面表），镜头外的只有他自己
    if (store.menuOf && planner?.record !== false) {
        try {
            const tl = timelineFor(store, records, chatKey, messages);
            const boardAtPos = pos => {
                const m = messages.find(x => x.pos === pos);
                try { return boardFor(store, records, chatKey, { anchor: m ? `${pos + 1}:${m.fp}` : null, present: [], recentUser: '', timeline: tl }); } catch { return null; }
            };
            const presentAt = pos => {
                const b = boardAtPos(pos);
                // 场面表认不出在场的（没装隔离扩展、没有区间）：那条前后开过口的人也算在场（隔着电话、消息开口的不算，settleMatters 按 remoteAt 去掉）
                const spoke = messages.filter(x => !x.is_user && x.speaker !== CAMERA && x.name && x.name !== CAMERA_NAME && x.pos >= pos - 3 && x.pos <= pos + 1).map(x => x.name);
                return [...new Set([...(b?.people ?? []).filter(p => p.status === 'present' && p.name !== CAMERA_NAME).map(p => p.name), ...spoke])];
            };
            // 那条时隔着电话、消息的人（场面表 remote）：不算当面碰上（场记章程第 2 条）
            const remoteHere = pos => (boardAtPos(pos)?.people ?? []).filter(p => p.status === 'remote').map(p => p.name);
            const cardOf = who => roster.find(e => isCard(e) && e.name !== CAMERA_NAME && sameName(e.name, who, rosterNames)) ?? null;
            const player = [userName, ...(rel && userName ? (p => (p ? [p.名, ...p.又名] : []))(personOf(rel, userName, rosterNames)) : [])].filter(Boolean);
            const placeAt = pos => { const m = messages.find(x => x.pos === pos); try { return boardFor(store, records, chatKey, { anchor: m ? `${pos + 1}:${m.fp}` : null, present: [], recentUser: '', timeline: tl }).camera?.place ?? null; } catch { return null; } };
            // 选中的进场连同完整来源一起给来意；独立人工区间没有来源依据，仍按原消息契约。
            let arrivals = [];
            try { arrivals = JSON.parse(store.getMeta?.(`arrivals:${chatKey}`) ?? '[]') ?? []; } catch {}
            const arrivedAt = (pos, who) => {
                const e = arrivalAtPos(arrivals, messages, pos, who, rosterNames, store.knockLiveFor?.(chatKey));
                return e ? { how: String(e.how ?? ''), source_basis: sourceProjection(store.db, chatKey).arrivalBasis(e) } : null;
            };
            settleMatters({ store, records, chatKey, storyId, messages, presentAt, remoteAt: remoteHere, placeAt, arrivedAt, holderOf: n => cardOf(n)?.avatar ?? `name:${n}`, userName, player, camera: CAMERA_NAME, refusalHold, same: (a, b) => sameName(a, b, rosterNames) });
        } catch {}
    }
    // ③丁 推出来的东西到期就收（场记章程第 11 条）：他牵头的那几件，他之后当面开过口（记账记下的说、做）就了结——每次折都看，在不在场都看
    // （原来只在他离场那一下看：那时他开口的那几条常还没进账，牵头的那件也可能是离场后才补记的，就一直开着）；
    // 他这回的来意：上一回在场的区间已经关了、人也不在了，那以前记下的跟着过去（离场那一下没赶上的补收）
    if (records.addDerived) {
        let anchors = {};
        try { anchors = JSON.parse(store.requireChat(chatKey).anchors ?? 'null') ?? {}; } catch {}
        const same = (a, b) => sameName(a, b, rosterNames);
        for (const card of roster.filter(e => isCard(e) && e.name !== CAMERA_NAME)) {
            try { closeLed({ records, chatKey, storyId, who: card.name, fp: last.fp, same, wide: false, mayAutoClose }); } catch {}
            if (here.some(n => same(n, card.name))) continue;
            // 零长度的封段（拉进来判不在场当场封上，T070）不算进过场、不算离场（用户 10/15）
            const segs = (card.avatar ? anchors[card.avatar]?.segments ?? [] : []).filter(s => !emptySegment(s));
            if (!segs.length || segs.some(s => s.to == null)) continue;
            const ended = Math.max(...segs.map(s => Number(s.to)).filter(Number.isFinite));
            const source=Number.isFinite(ended)?departureSource(store,chatKey,card.avatar,ended):null;
            if (source) try { closeIntents({ records, chatKey, storyId, who: card.name, fp: source.fp, same, before: ended }); } catch {}
        }
    }
    // ③戊 收期（用户 10/12，N-362：口袋没有结束点，琐事没完没了；剧情要有聚焦）：先照最新一份规划办它对上一份口子的答（收／续），
    // 再替过了收期、正文里没了结、玩家也没追的那几件记一条"就这么过去了"（挂在眼下最后一条上，删回去就回来）。都按记下的日子算（回不来的事只按它）
    if (records.addDerived && planner?.record !== false) {
        try { settleGaps(store, records, chatKey, { storyId, messages, last, refusalHold }); } catch {}
        try {
            const due = closeClock(store, chatKey, { messages, dayOf, today });
            const menuIds = [...new Set(visible.filter(due).map(r => r.matter?.menu).filter(Number.isSafeInteger))];
            const facts = readResponseFacts(store, records, chatKey, { through: last.pos, menuIds });
            const menu = (store.menuOf?.(chatKey) ?? []).map(m => {
                const fact = facts.get(m.id);
                return refusalHold(m.id) || (fact && !fact.completed && !fact.accepted && (fact.refused || hasScopedResponse(fact)))
                    ? { id: m.id, title: m.title } : m;
            });
            lapseMatters({ records, chatKey, storyId, fp: last.fp, menu, due });
        } catch {}
    }
    // ③丙 镜头外的人（offstage.mjs，用户 10/8）：别处交代了他的事他自己知道；送到他那儿的他收到了；在场的人隔着消息、电话问不在场的人，
    // 后台替那人照他知道的回一句（main.askAway，后台跑）。都是程序认，记在原记录那条消息上；原记录没了就跟着没了
    if (offstage?.enabled !== false && records.addDerived) {
        try {
            const key = `offstage_since:${chatKey}`;
            const all = records.visible(chatKey, { all: true });
            // 头一回启用只看最近二十条里记下的（早的多半早在正文里交代过了，补一遍只会把旧事当新事）
            const first = store.getMeta?.(key) == null;
            const since = first ? Math.max(0, ...all.filter(r => r.pos < lastPos - 20).map(r => r.id)) : Number(store.getMeta?.(key) ?? 0) || 0;
            const player = [userName, ...(rel && userName ? (p => (p ? [p.名, ...p.又名] : []))(personOf(rel, userName, rosterNames)) : [])].filter(Boolean);
            const reached = reachDeliveries({ visible: all, since, roster });
            // 带着他的联系经过的那条记录，原话常带来意，不再当"别处交代的事"抄给他（T271）
            const made = [...offstageFacts({ visible: all, since, roster, rel, player, userName })
                .filter(d => !reached.some(x => x.holder === d.holder && x.from.includes(d.source))), ...reached];
            // 没接到、他回过话以前补过的不再补，措辞不同也算一条（T271）；送到的东西照旧按原文分开记
            for (const d of made) if (!all.some(r => sameText(r.fp, d.fp) && r.holder_name === d.holderName
                && (r.text === d.text || d.matter && d.matter.kind !== '收到' && r.matter?.kind === d.matter.kind))) records.addDerived({ storyId, ...d });
            const maxId = Math.max(since, ...all.map(r => r.id));
            if (first || maxId > since) store.setMeta?.(key, String(maxId));
            // 第一次把仍开着的旧约定也看一遍；往后按记录号前进。同一条、同一人只问一次。
            if (typeof offstage?.inform === 'function') {
                const informKey = `inform_since:${chatKey}`;
                const informFirst = store.getMeta?.(informKey) == null;
                const informSince = Number(store.getMeta?.(informKey) ?? 0) || 0;
                const candidates = informCandidates({ visible: all, since: informSince, first: informFirst, roster, rel, player, userName });
                for (let i = 0; i < candidates.length; i += 4) offstage.inform({ chatKey, candidates: candidates.slice(i, i + 4) })?.catch?.(() => {});
                const informMax = Math.max(informSince, ...all.map(r => r.id));
                if (informFirst || informMax > informSince) store.setMeta?.(informKey, String(informMax));
            }
            // 问不在场的人：最近两条里还没看过的（看到哪了连指纹记着，删回去、换分支就重看）
            const chat = store.requireChat(chatKey), active = activeRoster(roster);
            if (typeof offstage?.ask === 'function') {
                const offstageKey = `offstage_seen:${chatKey}`;
                let seen = null;
                try { seen = JSON.parse(store.getMeta?.(offstageKey) ?? 'null'); } catch {}
                const markerValid = !!seen && !!messageIn(messages, seen);
                const fresh = messages.slice(-2).filter(m => !m.is_user && !(markerValid && m.pos <= seen.pos));
                if (fresh.length) {
                    const absent = (name, target) => {
                        const bp = board?.people?.find(p => sameIdentity(p, target, active));
                        if (bp) return !['present', 'remote'].includes(bp.status);
                        return present.length > 0 && resolveIdentity(active, name).person?.avatar === target.avatar
                            && !present.some(n => sameIdentity({ name: n }, target, active));
                    };
                    for (const a of asksAway(fresh, { roster, absent, userName, player, ...askIdentityOptions(store, chat) })) offstage.ask({ chatKey, ...a })?.catch?.(() => {});
                    store.setMeta?.(offstageKey, JSON.stringify({ pos: messages.at(-1).pos, fp: messages.at(-1).fp }));
                }
            }
            // 回话给过了：他在回话写下之后又开过口，就不再带
            for (const e of roster.filter(e => isCard(e) && e.name !== CAMERA_NAME)) {
                const saved = readOffstageReply(store, chat, e, active, () => store.getMeta?.(`offstage_reply:${chatKey}:${e.name}`));
                let rp = null;
                try { rp = JSON.parse(saved?.value ?? 'null'); } catch {}
                if (rp && !rp.used && messageIn(messages, rp) && messages.some(m => m.pos > (rp.at ?? rp.pos) && messageIsPerson(m, e, active))) {
                    store.setMeta?.(`offstage_reply:${chatKey}:${saved.owner}`, JSON.stringify({ ...rp, used: true }));
                }
            }
        } catch {}
    }
    if (store.requestPlan && planner?.provider && planner?.record !== false) {
        evaluatePlanning(store, records, chatKey, planner, { present: here, board, promised, today, dayOf });
    }
    // ⑤ 局势（situation.mjs，Q-8②）：到日子的传开替他补成"听说／消息"（挂在最后一条上）；新的剧情日第一次推一次局势（后台跑，不等）
    if (situation?.sit && situation.record !== false) {
        try {
            const aftermathLive = situationAftermathCheck(store, records, chatKey, last.pos);
            const now = situationNow(situation.sit, { proofLive: proof => timeBasisLive(store, records, chatKey, proof), storyId, messages, visibleIds: new Set(visible.map(r => r.id)), dayOf, aftermathLive });
            deliverDue(situation.sit, now, { today: today, anchor: last, timeBasis: timeBasisFor(store, records, chatKey, messages), storyId, chatKey, addRecord: records.addDerived, principal: userName, withBasis: true, aftermathLive });
            // 认上次跑的那条消息、按现在的天数算（D-170，试玩 10/6：原来记的是"跑过第几天"，天数算法改正过以后它以为第 2 天跑过了，四天没再跑）
            let runMark = null;
            try { runMark = JSON.parse(store.getMeta?.(`situation_ran:${chatKey}`) ?? 'null'); } catch {}
            const ran = runMark?.timeBasis && timeBasisLive(store, records, chatKey, runMark.timeBasis) ? runMark.pos : -1;
            const since = Math.max(now.lastTick?.anchor_pos ?? -1, ran <= lastPos ? ran : -1);
            if (situation.run && today > (since >= 0 ? dayOf(since + 0.5) : -1)) {
                store.setMeta(`situation_ran:${chatKey}`, JSON.stringify({ pos: lastPos, day: today, timeBasis: timeBasisFor(store, records, chatKey) }));
                // 玩家交代跳过的一段：空白几天补几次换天（至多三次，再多就一次），每次带上这是第几天、玩家交代了什么；排队，一次只跑一个
                const runs = skipNew && skipNew.toDay === today ? skipDays(skipNew) : [];
                if (runs.length) for (const r of runs) situation.run({ chatKey, day: r.day, skip: { ...r, said: skipNew.said, fromDay: skipNew.fromDay, toDay: skipNew.toDay, span: skipNew.span } })?.catch?.(() => {});
                else situation.run({ chatKey, day: today }).catch(() => {});
            }
        } catch {}
    }

    // ⑥ 换时段，或玩家刚结束一段离开：只给在外头且有事挂着的有卡角色结算。
    if (settle && board) {
        const time = timelineFor(store, records, chatKey, messages);
        let previous = null;
        try { previous = JSON.parse(store.getMeta?.(`advanced:${chatKey}`) ?? 'null'); } catch {}
        const valid = previous?.timeBasis && timeBasisLive(store, records, chatKey, previous.timeBasis);
        const earlier = valid ? time.firmRows.find(r => r.pos === previous.pos) : null;
        const before = valid ? { day: previous.day ?? earlier?.day ?? time.firmToday, part: previous.part ?? earlier?.part ?? time.firmPart } : time.firmRows.at(-2);
        const changed = before && (before.day !== time.firmToday || before.part !== time.firmPart);
        const returned = absences.some(a => a.ended_at && a.days > 0 && messages.some(m => sameText(m.fp, a.from_fp) && m.pos <= lastPos && (!valid || m.pos > previous.pos)));
        if (changed || returned) {
            const pending = pendingFor(store, records, chatKey, { present, timeline: { ...time, today: time.firmToday, part: time.firmPart, rows: time.firmRows, dayOf: time.firmDayOf } });
            // 主角团的人（用户 10/12，N-363）：最新一份规划里有他的"下一步"、这一格时间还没替他推过，没有待办也结算一次——镜头外接着办（crew.crewPushDue）；
            // 不在场的都算（出门了、走开了、这个窗口还没露过面），每人每格时间至多一次
            const sameP = (a, b) => sameName(a, b, rosterNames) || (!!rel && !!personOf(rel, a, rosterNames) && personOf(rel, a, rosterNames) === personOf(rel, b, rosterNames));
            const { node } = latestNode(store, chatKey);
            const crew = node ? crewOf(store.setupOf?.(SK)?.data ?? null, node, userName) : [];
            const ownDue = p => !!node && crewPushDue({ who: p.name, userName, crew, entry: crewEntry(node, p.name, sameP), pushed: pushedMeta(store, chatKey, p.name), today: time.firmToday, messages, same: sameP });
            for (const p of board.people.filter(p => p.card && p.name !== CAMERA_NAME && ['away', 'absent', 'never'].includes(p.status))) {
                const busy = p.status === 'away' && pending.items.some(i => i.owner === p.name && ((i.kind === '去办' && ['排着', '到了'].includes(i.status)) || (i.kind === '等回音' && i.status === '等着')));
                if (!busy && !ownDue(p)) continue;
                try { settle({ chatKey, who: p.name, avatar: p.avatar, reason: '换时段', backfill: true })?.catch?.(() => {}); } catch {}
            }
        }
    }
    // ⑥乙 门上等着没人接的（waiting.mjs，用户 10/9：一直不回他消息，他是不是该直接找上来）：换了时段、或者隔了十来条还没接，
    // 替他结算一次——再发一条、打电话、找上门、放下、还等。开始等、每回结算都挂在玩家那条上（重生成模型那条不重算），删回去就重新算；调不通这回不算。
    // 从等的那条起他自己进了场（隔离区间、进场记录，landing.enteredSince）：这一回等就结束了
    if (settle && board) {
        try {
            const time = timelineFor(store, records, chatKey, messages);
            const rowAt = pos => time.firmRows.filter(r => r.pos <= pos).at(-1) ?? { day: time.firmToday, part: time.firmPart };
            let prev = {};
            try { prev = JSON.parse(store.getMeta?.(`door_wait:${chatKey}`) ?? '{}') ?? {}; } catch {}
            const door = doorFor(store, records, chatKey, { present, timeline: time }).items;
            let anchors = null, arrivals = [];
            try { anchors = JSON.parse(store.requireChat(chatKey).anchors ?? 'null'); } catch {}
            try { arrivals = JSON.parse((store.getRawMeta ?? store.getMeta)?.(`arrivals:${chatKey}`) ?? '[]') ?? []; } catch {}
            const entered = (who, pos, item) => enteredSince(pos, { who, avatar: item?.avatar ?? null, messages, anchors, arrivals, knockLive: store.knockLiveFor?.(chatKey), confirmFloor: confirmFloorOf(store, chatKey) });
            // T273：未接通的那一通，隔够了他回找一次；沿用同一套等待计数，已经在门上等着的人不另算
            const roster = store.getCast?.(setupKeyFor(store, chatKey)) ?? [];
            const missed = missedCalls(messages).flatMap(call => {
                const who = roster.find(p => p.avatar === call.avatar)?.name;
                const reached = messages.some(m => m.pos > call.pos && dmTo(m, { avatar: call.avatar, name: who }));
                return who && !reached && !door.some(i => i.avatar === call.avatar) ? [{ who, avatar: call.avatar, at: call.pos, source: { type: 'contact' }, dialed: true, maxTries: 1 }] : [];
            });
            const waits = [...door, ...new Map(missed.map(x => [x.who, x])).values()];
            const { next, due } = stepWaits({ prev, door: waits, messages, rowAt, entered, parts: time.parts });
            if (JSON.stringify(next) !== JSON.stringify(prev)) store.setMeta?.(`door_wait:${chatKey}`, JSON.stringify(next));
            for (const d of due) {
                const at = d.at;
                const undo = () => { try { store.setMeta?.(`door_wait:${chatKey}`, JSON.stringify(dropTry(JSON.parse(store.getMeta?.(`door_wait:${chatKey}`) ?? '{}') ?? {}, d.who, at))); } catch {} };
                try { Promise.resolve(settle({ chatKey, who: d.who, avatar: d.avatar, reason: '没人接', unanswered: d })).then(r => { if (r?.ok === false) undo(); }, undo); } catch { undo(); }
            }
        } catch {}
    }
}

function planningSituation(store, records, chatKey, context) {
    if (!store.db?.prepare("select 1 from sqlite_master where name = 'situation_ticks'").get()) return null;
    const { messages, visible, dayOf, chat } = context;
    return situationNow(situationReader(store.db), { proofLive: proof => store.sourceLive(chatKey, { pos: proof.pos, fp: proof.fp, timeBasis: proof }), storyId: chat.story_id, messages, visibleIds: new Set(visible.map(r => r.id)), dayOf,
        aftermathLive: situationAftermathCheck(store, records, chatKey, messages.at(-1)?.pos ?? -1), live: moveLiveCtx(store, chatKey, { records: visible, principal: context.userName }) });
}

function planningWorld(store, records, chatKey, context) {
    const now = planningSituation(store, records, chatKey, context);
    if (!now) return [];
    const { messages, visible } = context;
    const ticks = new Map(now.ticks.map(t => [t.id, t]));
    const rows = [...now.moves.map(m => ({ kind: '动向', row: m, ids: m.why, text: `${m.who}：${m.what}${m.seen ? `；外面看得到：${m.seen}` : ''}` })),
        ...[...now.pending, ...now.delivered].map(s => ({ kind: '传播', row: s, ids: [s.source], text: `${s.target}（${s.channel}，${s.due}到）：${s.heard}` }))];
    return rows.flatMap(({ kind, row, ids, text }) => {
        const tick = ticks.get(row.tick_id), sources = (ids ?? []).map(id => visible.find(r => r.id === id));
        if (!tick || !sources.length || sources.some(r => !r)) return [];
        return [{ worldId: `${kind}:${row.id}`, text, source: { pos: row.pos ?? tick.anchor_pos, fp: messages.find(m => m.pos === (row.pos ?? tick.anchor_pos))?.fp },
            known: sources.flatMap(r => partsSources(recordParts(r)).map(basis => ({ basis }))),
            records: sources.map(r => ({ id: r.id, text: r.raw_text ?? r.text, fp: r.fp })) }];
    });
}
// 门槛是自由文本。地点以外的每项都须有整句相符的客观事实，不能拿计划、提及或部分重合当证明。
function arrivedReserves(setup, scene, snapshot, done) {
    if (!scene.place || !setup?.储备线?.length) return [];
    const clauses = text => String(text ?? '').split(/[，,；;。]/).map(s => s.trim()).filter(Boolean);
    const facts = new Set([...snapshot.facts.map(f => f.text), ...snapshot.evidenceRecords
        .filter(r => !r.closed_by && !r.source_unknown && ['做', '改变', '了结', '结果'].includes(r.type))
        .map(r => partsText(recordParts(r)))].map(t => String(t).trim().replace(/。$/, '')));
    return setup.储备线.flatMap(line => {
        if (line.终局 || !line.名 || !line.内容 || setup.储备线.filter(x => x.名 === line.名).length !== 1) return [];
        const parts = clauses(line.条件);
        const location = parts.flatMap(part => placesIn(part, { whole: true }).map(place => ({ part, place })))
            .find(x => atEventPlace({ place: x.place }, scene.place, scene.placeNames));
        if (!location || ![...parts.filter(s => s !== location.part), ...clauses(line.门槛)].every(s => facts.has(s))) return [];
        const { place } = location;
        if (done.some(x => x.line === line.名 && x.place === place && messageIn(scene.messages, x.at))) return [];
        return [{ line: line.名, place, detail: line }];
    });
}

export function planningInput(store, records, chatKey, { present = null, board = null, promised = null, today = null, dayOf = null, through = null } = {}) {
    records = allRecords(records, chatKey);
    ({ store, records } = planningView(store, records, chatKey, through));
    const context = storyContext(store, records, chatKey, { present });
    const last = store.lastReadyPlan(chatKey), messages = context.messages;
    const snapshot = verificationSnapshot(store, records, chatKey, last?.id);
    const menu = store.menuOf(chatKey);
    const timeline = timelineFor(store, records, chatKey, messages);
    board ??= boardFor(store, records, chatKey, { present: context.present, timeline });
    context.present = [...new Set([context.userName, ...(board?.people ?? []).filter(p => ['present', 'remote'].includes(p.status)).map(p => p.name)].filter(Boolean))];
    today ??= context.today; dayOf ??= context.dayOf;
    promised ??= promisesNow(store, records, chatKey, { visible: context.visible, messages, dayOf, today, present: context.present, rosterNames: context.roster.map(x => x.name), setup: intimateSetup(store, chatKey) });
    const scene = { ...sceneOrderContext(store, records, chatKey, { messages, visible: context.visible, here: context.present,
            names: context.roster.map(p => p.name), agreed: promised?.agreed, node: snapshot.node }),
        today, start: timeline.start, dayOf, part: timeline.part, periodAt: pocketTime(timeline).periodAt,
        allowIntimate: intimateAllowed(store, records, chatKey, { present: context.present }),
        contentTier: activeIntimate(intimateSetup(store, chatKey)).length ? promptOptionsFor(store, chatKey).tier : null,
        place: pocketScenePlace(store, chatKey, board, messages),
        placeNames: routePlaces(store, records, chatKey, nameFinder(normalizeRelations(store.relationsOf?.(setupKeyFor(store, chatKey))), context.roster.map(p => p.name)), messages),
        results: context.visible.filter(r => ['了结', '结果', '改变', '关系', '想法'].includes(r.type)).map(r => [r.id, r.text, r.fp]),
        world: planningWorld(store, records, chatKey, context), here: context.present, echoes: dueEchoes(store, records, chatKey, today), hold: promised?.hold, stacked: pocketStack(store, records, chatKey, { menu, messages, today, dayOf }),
        awaiting: messages.slice(-2).some(m => !m.is_user && records.isDone?.(context.chat.story_id, m.fp) === false),
        at: context.lastPos, pace: paceFor(store, chatKey), visible: context.visible, messages,
        refusalHold: refusalState(store, records, chatKey, { through: messages.at(-1)?.pos ?? -1 }).hold };
    scene.reserves = arrivedReserves(intimateSetup(store, chatKey), scene, snapshot, evaluationState(store, chatKey).placesDone ?? []);
    if (menu.some(hasPocketAccess)) Object.assign(scene, pocketCapacityContext(store, records, chatKey,
        { menu, messages, timeline, board, present: context.present, promised, today, dayOf }));
    const candidates = snapshot.menu.filter(m => !fulfillmentBlocked(m) && expiryNeedsVerification(m));
    if (candidates.length) {
        const gone = pocketGone(store, records, chatKey, { messages, roster: context.roster, rosterNames: context.roster.map(r => r.name),
            board, here: context.present, today: context.firm.today, dayOf: context.firm.dayOf, timeline });
        scene.expiries = menuDays(store, candidates, context.firm.dayOf).flatMap(m => {
            const expiry = gone(m);
            return expiry?.status === 'expired' ? [{ id: m.id, why: expiry.why }] : [];
        });
    }
    return { snapshot, menu, scene, context };
}

export function supplyAtNow(store, records, chatKey, menu) {
    const waiting = menu.filter(m => ['waiting', 'pocket', 'shown'].includes(m.status));
    if (!records || !waiting.length) return [];
    const { scene, context } = planningInput(store, records, chatKey);
    const classified = classifySupply(menuDays(store, menu, context.dayOf, { includeWithheld: true }), { ...scene, timeScale: context.ts });
    const byId = new Map(classified.map(row => [row.id, row]));
    return waiting.map(m => ({ title: m.title, ...byId.get(m.id) }));
}
export function startPlanningBeat(store, chatKey, scene, at) {
    if (!at) return;
    const beatAt = { pos: at.pos, fp: at.fp };
    const { periodBeats } = evaluationState(store, chatKey);
    // 以发起楼为锚。时段不明时保留上次确认时段的记录，并更新楼数兜底的锚点。
    saveEvaluation(store, chatKey, { beatAt, ...(scene.periodAt?.(scene.at)
        ? { periodBeats: [...beatsInPeriod(scene, periodBeats), beatAt] } : {}) });
}
export function completePlanningBeat(store, records, chatKey, input, empty) {
    const state = evaluationState(store, chatKey), done = state.echoesDone ?? [];
    const at = input.context.messages.at(-1);
    const floor = at && { pos: at.pos, fp: at.fp };
    const formal = [];
    const fresh = (input.scene.echoes ?? []).map(e => {
        if (!e.version || !e.origin || !e.id) return { key: JSON.stringify(e), at: floor };
        const row = { echo: { origin: e.origin, id: e.id, version: e.version }, at: at?.sid ? { ...floor, sid: at.sid } : floor };
        if (floor && e.refusal_aftermath?.length)
            formal.push(at.sid ? row : { ...row, at: { ...floor, sentAt: at.sent_at ?? null, sw: at.sw ?? null } });
        return row;
    });
    const seen = new Set(done.map(row => JSON.stringify(row)));
    const writeEvaluation = () => saveEvaluation(store, chatKey, { echoesDone: [...done, ...fresh.filter(row => !seen.has(JSON.stringify(row)))],
        ...(input.reserve && floor ? { placesDone: [...(state.placesDone ?? []).filter(x => messageIn(input.context.messages, x.at)),
            { line: input.reserve.line, place: input.reserve.place, at: floor }] } : {}),
        failures: 0, coolUntil: 0, pending: [], refill: null });
    if (formal.length) store.commitPlanEchoConsumptions(chatKey, formal, writeEvaluation);
    else writeEvaluation();
    const current = planningInput(store, records, chatKey, { through: input.snapshot.through });
    const basis = evaluationBasis(current.snapshot, current.scene);
    // 回空记在发起的时段。计数只认这一时段还在的锚点，换时段从零开始。
    const periodBeats = empty ? beatsInPeriod(input.scene, state.periodBeats)
        .map(mark => sameSource(mark, at) ? { ...mark, empty: true } : mark) : [];
    saveEvaluation(store, chatKey, { empty: empty ? basis : null,
        supplemented: verificationMaterial(current.snapshot, current.scene),
        ...(periodBeats.length ? { periodBeats } : {}),
        ...(empty && state.checked === evaluationBasis(input.snapshot, input.scene) ? { checked: basis } : {}) });
}
export function planningEvaluation(store, records, chatKey, planner = {}, options = {}) {
    const stable = stablePlanEdge(store.currentMessages(chatKey));
    const input = planningInput(store, records, chatKey, { ...options, board: null, promised: null, today: null, dayOf: null, through: stable?.pos ?? -1 }), { snapshot, scene } = input;
    let state = evaluationState(store, chatKey);
    if (state.planId !== snapshot.planId) state = saveEvaluation(store, chatKey, { planId: snapshot.planId, checked: null, checking: null, verification: {}, supplemented: null, failures: 0, coolUntil: 0, empty: null });
    state = { ...state, retryMax: retryKnob(planner.retryMax, 'max'), stuckGap: retryKnob(planner.stuckBeatGap, 'stuckGap') };
    const agenda = verificationAgenda(snapshot, scene, state);
    const exhausted = eligibilityFrom(store, records, chatKey, input, state, planner, agenda);
    const lastPlan = store.lastPlan(chatKey);
    const rawVerdict = lastPlan?.status === 'ready' ? verdictOf(store, chatKey, lastPlan.id, stable?.pos ?? -1) : null;
    const verdict = rawVerdict?.at?.pos <= (stable?.pos ?? -1) ? rawVerdict : null;
    const running = !!store.activePlanAttempt?.(chatKey, lastPlan?.id);
    // 事件实际全部用完排在阶段判词和目标失效之后；已有别的完整规划原因或本来就在等时不必逐件核对。
    // 这里先问一次 needsPlan 只为省掉逐件核对（planningDecision 里按同样参数再问一次定原因）。
    const usedUp = lastPlan?.status === 'ready' && !running && !state.checking
        && !needsPlan({ lastPlan, nodeOver: verdict?.result, target: snapshot.node?.目标状态 })
        && planUsedUp(store, records, chatKey, { through: stable?.pos ?? -1 });
    let decision = planningDecision({ ...input, state, lastPlan, verdict, exhausted, running, usedUp });
    if (decision.kind === 'beat' && decision.reserve) {
        // 稳定楼决定能不能补，最新楼只能否决。离开时不发信号，不进入计数和追加。
        const sites = routePlaces(store, records, chatKey, {}, store.currentMessages(chatKey));
        const latest = sites.routeHistory().at(-1);
        const routeWait = sites.pendingMove();
        if (!latest?.place || !atEventPlace({ place: decision.reserve.place }, latest.place, scene.placeNames))
            decision = { ...decision, kind: 'wait', why: '当前未确认仍在储备线地点' };
        else if (routeWait) decision = { ...decision, kind: 'wait', why: '等待本轮地点确认', routeWait };
    }
    if (decision.kind === 'beat' && !decision.reserve) {
        const view = planningView(store, records, chatKey, stable?.pos ?? -1);
        // 门收的是同一份资格（只读派生），不回调 planningEvaluation
        const ready = doorFor(view.store, view.records, chatKey, { present: scene.here, timeline: timelineFor(view.store, view.records, chatKey), exhausted }).allReady ?? [];
        if (ready.some(i => i.source?.type !== 'pocket')) decision = { ...decision, kind: 'wait', why: '已有其他可用供给' };
    }
    const seen = Number(store.getMeta?.(`turn_checked:${chatKey}`) ?? -1);
    const fresh = (snapshot.recent ?? snapshot.history).filter(r => r.id > seen && r.pos > (lastPlan?.anchor_pos ?? -1));
    const outside = scene.world;
    // 缺料越过核验的补拍（T149a）不再被改回核验：那几件已经核不出结论，再核一遍只是又一次没结论
    // T173 1b：同一内容已核到上限没结论的行也不再拿来改回核验（askableAgenda，"耗尽只管别再问"）
    const askable = askableAgenda(agenda, state.retryMax);
    if (lastPlan?.status === 'ready' && stable && !state.checking && askable.some(x => x.due) && !decision.stuck
        && ((decision.kind === 'beat' && fresh.length) || (firstVerificationDue(askable, state, decision.basis) && outside.length && decision.kind !== 'full'))) decision = { ...decision, kind: 'verify' };
    const selection = selectVerification(snapshot, { scene, state });
    return { input, snapshot, scene, state, lastPlan, verdict, stable, fresh, outside, decision, selection, exhausted };
}
// 供给资格（T140b 第三项，D-300）：和 planningEvaluation 同一份输入、同一份逐项账派生"本依据核验耗尽"；
// 已递给某人、回复还没记账的（awaitingExtract）照旧算待承接，不撤。只读，不写任何账。
function eligibilityFrom(store, records, chatKey, input, state, planner = null, agenda = verificationAgenda(input.snapshot, input.scene, state)) {
    const messages = store.currentMessages(chatKey);
    const isDone = typeof records?.isDone === 'function' ? fp => records.isDone(input.context.chat.story_id, fp) : null;
    return exhaustedSupply(agenda, state, { at: messages.at(-1)?.pos,
        awaiting: m => m.awaiting === true || awaitingExtract(m, { messages, isDone, record: planner?.record !== false }) });
}
// 递送各口（入袋、提前入袋、组格递送、门）用：账里没有任何耗尽项就不建输入，直接全放行。
export function supplyEligibility(store, records, chatKey, planner = null) {
    const none = () => false;
    if (!store.lastReadyPlan || !records) return none;
    let state;
    try { state = evaluationState(store, chatKey); } catch { return none; }
    const retryMax = retryKnob(planner?.retryMax ?? state.retryMax, 'max');
    if (!Object.entries(state.verification ?? {}).some(([k, v]) => k.startsWith('事:') && v?.unknown && (v.failures ?? 0) >= retryMax)) return none;
    try {
        const input = planningInput(store, records, chatKey, { through: stablePlanEdge(store.currentMessages(chatKey))?.pos ?? -1 });
        if (input.snapshot.planId !== state.planId) return none;
        return eligibilityFrom(store, records, chatKey, input, { ...state, retryMax }, planner);
    } catch { return none; }
}
export function planningCheckArgs(store, chatKey, evaluation, { mark = true } = {}) {
    const { input, snapshot, stable, fresh: history, outside, decision } = evaluation, user = input.context.userName;
    const keys = (evaluation.selection ?? selectVerification(snapshot, { scene: input.scene, state: evaluation.state })).allowedKeys;
    if (mark && history.length) store.setMeta(`turn_checked:${chatKey}`, String(Math.max(...history.map(r => r.id))));
    return { chatKey, planId: snapshot.planId, verification: true, at: stable, basis: decision.basis,
        verificationItems: keys,
        ...(input.scene.expiries?.length ? { expiries: input.scene.expiries.filter(m => keys.includes(`事:${m.id}`)) } : {}),
        ideas: history.filter(r => ['想法', '说'].includes(r.type) && r.holder_name === user),
        others: history.filter(r => r.type === '想法' && r.holder_name !== user), changes: history.filter(r => ['关系', '改变'].includes(r.type)),
        acts: history.filter(r => ACTS.has(r.type) && r.type !== '改变' && !(r.holder_name === user && r.type === '说')), outside };
}
export function receivePlanningCheck(store, chatKey, snapshot, result, { at, completed = [], verdict = true, stageCheck = null } = {}) {
    const accepted = commitVerification(store, chatKey, snapshot, result);
    const done = result.done && !!snapshot.node?.算成 && !snapshot.node[STAGE_RECEIPT]?.pending && completed.length > 0;
    if (verdict) writeNodeVerdict(store, chatKey, snapshot.planId, { result: result.turn ? '转向' : result.broke ? '弄断' : done ? '算成' : result.shift ? '变了' : '还没',
        why: done && !result.turn && !result.broke ? result.doneWhy : result.why, thread: result.thread, stageReferences: result.stageReferences }, at, stageReceiptBasis(snapshot.node), stageCheck);
    return accepted;
}
// 退出证据无需重核；材料升版后仍存续的未核候选必须按新投影再核一次。
export function planningCheckBasis(input, committed) {
    const recheck = input.snapshot.nodeBasis !== committed.snapshot.nodeBasis
        && committed.snapshot.menu.some(m => m.verification?.state === '未核');
    const checked = recheck ? input : committed;
    return evaluationBasis(checked.snapshot, checked.scene);
}
// 请求令牌保护新请求；checked 仅保留兼容读口，实际完成与未知由逐项账决定。
export function beginPlanningCheck(store, chatKey, evaluation) {
    const state = evaluationState(store, chatKey), sequence = (state.checkSequence ?? 0) + 1;
    const request = { token: `${evaluation.snapshot.planId}:${sequence}:${evaluation.decision.basis}`, planId: evaluation.snapshot.planId,
        items: (evaluation.selection ?? selectVerification(evaluation.snapshot, { scene: evaluation.scene, state: evaluation.state })).items };
    saveEvaluation(store, chatKey, { checking: request.token, checkSequence: sequence });
    return request;
}
export function finishPlanningCheck(store, chatKey, request, result, planner = {}) {
    const state = evaluationState(store, chatKey);
    if (state.checking !== request.token) return;
    if (state.planId !== request.planId || store.lastPlan(chatKey)?.id !== request.planId) {
        saveEvaluation(store, chatKey, { checking: null });
        return;
    }
    const verification = { ...state.verification }, now = Date.now();
    for (const item of request.items) {
        const conclusion = (result?.accepted ?? []).find(a => (a.item != null ? `事:${a.item}` : a.ref) === item.key);
        const status = conclusion?.state ?? (typeof conclusion?.value === 'object' ? conclusion.value?.状态 : conclusion?.value);
        const known = conclusion && status != null && status !== '拿不准';
        const failures = known ? 0 : (item.previous?.failures ?? 0) + 1;
        // 累计账（T149a）：只认这一行自身内容，内容不变就接着数，不因新来一楼清零；内容一变就从头数
        const tally = item.content ? { tally: { content: item.content, unknown: !known, failures: known ? 0 : (item.tally?.content === item.content ? item.tally.failures ?? 0 : 0) + 1 } } : {};
        // sequence：这一项最近一次是第几次核验问的，邀约声明超出一批时按它轮流。
        verification[item.key] = { basis: item.basis, sequence: state.checkSequence ?? 0, attempted: true, attempts: (item.previous?.attempts ?? 0) + 1,
            conclusion: known ? conclusion : null, unknown: !known, failures, ...tally,
            coolUntil: known ? 0 : now + retryKnob(planner.retryGapMin, 'gapMin') * 60000,
            ...(known ? {} : { failure: result?.error ?? (result?.stale ? '来源已变' : result?.skipped ? '跳过' : '没有有效结论') }) };
    }
    saveEvaluation(store, chatKey, { checking: null, verification,
        ...(result?.accepted?.length && result.checked ? { checked: result.checked } : {}) });
}
export function evaluatePlanning(store, records, chatKey, planner, options = {}) {
    const evaluation = planningEvaluation(store, records, chatKey, planner, options);
    const { input, snapshot, scene, state, lastPlan, verdict, stable, decision } = evaluation;
    if (decision.routeWait) saveEvaluation(store, chatKey, { routeWait: decision.routeWait });
    const dayDue = stable && scene.today > lastPlan?.story_day && store.getMeta?.(`node_checked:${lastPlan?.id}`) !== String(scene.today);
    const posDue = stable && stable.pos - Number(store.getMeta?.(`node_checked_pos:${lastPlan?.id}`) ?? lastPlan?.anchor_pos ?? 0) >= NODE_EVERY;
    if (lastPlan?.status === 'ready' && planner.checkNode && stable && (dayDue || posDue) && !state.checking && (decision.kind !== 'full' || decision.why === 'used_up')) {
        const planId = lastPlan.id;
        if (decision.kind === 'verify') {
            // 分支可能共用一份规划，去重记在规划所属窗口。
            const owner = lastPlan.chat_key;
            const { nodeCheckYieldDays = {} } = owner === chatKey ? state : evaluationState(store, owner);
            const days = nodeCheckYieldDays[planId] ?? [];
            if (!days.includes(scene.today)) {
                store.logEvent(chatKey, 'node_check_yield', { planId, reason: 'verify' });
                saveEvaluation(store, owner, { nodeCheckYieldDays: { ...nodeCheckYieldDays, [planId]: [...days, scene.today] } });
            }
        } else {
            store.setMeta(`node_checked:${planId}`, String(scene.today)); store.setMeta(`node_checked_pos:${planId}`, String(stable.pos));
            saveEvaluation(store, chatKey, { beatWait: decision.beatWait ?? null });
            planner.checkNode({ chatKey, planId, at: stable })?.catch?.(() => {});
            return { ...decision, kind: 'verify', why: '核对节点实际收束' };
        }
    }
    saveEvaluation(store, chatKey, { decision: decision.kind, basis: decision.basis, enforce: !!planner.checkTurn, retryMax: state.retryMax, beatWait: decision.beatWait ?? null });
    const at = stable;
    if (decision.kind === 'verify') {
        if (!planner.checkTurn) return decision;
        const request = beginPlanningCheck(store, chatKey, evaluation);
        let work;
        try { work = planner.checkTurn(planningCheckArgs(store, chatKey, evaluation)); }
        catch (error) { work = Promise.reject(error); }
        Promise.resolve(work)
            .then(result => finishPlanningCheck(store, chatKey, request, result, planner))
            .catch(error => {
                store.logEvent?.(chatKey, 'verification_failed', { error: error.message });
                finishPlanningCheck(store, chatKey, request, { error: error.message }, planner);
            });
    } else if (decision.kind === 'full') {
        const stageResult = { node_done: '算成', node_failed: '落空', turn: '转向', shift: '变了' }[decision.why];
        const stageVerdict = verdict?.result === stageResult ? stageVerdictRef(verdict) : null;
        if (decision.why !== 'first' || store.setupOf?.(setupKeyOfChat(store, input.context.chat)) || store.currentMessages(chatKey).some(m => m.is_user))
            requestPlanNow(store, records, chatKey, planner, { reason: decision.why, present: scene.here, ...(decision.why === 'used_up' ? {} : { verdict: verdict?.why, thread: verdict?.thread, stageVerdict }), ...(decision.why === 'first' ? {} : { anchor: at, basis: at }) });
    } else if (decision.kind === 'beat') {
        // 地点信号只随统一补充入口发出，不能单独调旧的地点回调。
        if (decision.reserve && planner.onBeat) {
            input.reserve = decision.reserve;
            const { line, place } = decision.reserve;
            planner.onPlace?.({ chatKey, planId: snapshot.planId, line, place, at })?.catch?.(() => {});
        }
        planner.onBeat?.({ chatKey, planId: snapshot.planId, at, basis: decision.basis, input })?.catch?.(() => {});
    }
    return decision;
}

export function beatBrief(store, records, chatKey, input = planningInput(store, records, chatKey), onEcho = null) {
    const { snapshot, menu, scene, context } = input, node = snapshot.node;
    const conditions = {};
    if (node?.目标状态 !== false && typeof node?.目标 === 'string' && node.目标.trim()) {
        for (const key of ['算成', '落空']) {
            const value = node[key];
            if (typeof value === 'string' && value.trim()) conditions[key] = value;
        }
    }
    const lines = rows => rows.length ? rows : ['（没有）'];
    const record = r => `[${r.id}] ${JSON.stringify({ 谁: r.holder_name ?? r.holder, 事: partsText(recordParts(r)), 类型: r.type,
        来源: partsSources(recordParts(r)), 谁知道: r.audience ?? [] })}`;
    const facts = snapshot.facts.map(f => JSON.stringify({ 编号: f.id, 原前史序号: f.index, 开局单版本: f.setupVersion, 原文: f.text, 作用范围: f.scope, 谁知道: f.knownBy }));
    const active = activeIntimate(intimateSetup(store, chatKey));
    const intimate = promptOptionsFor(store, chatKey).tier !== 'SFW' && active.length;
    const signals = (evaluationState(store, chatKey).pending ?? []).filter(s => s.kind !== 'place' && (!s.at || !!messageIn(context.messages, s.at)));
    const echoRows = [];
    let echoCount = 0;
    for (const echo of scene.echoes ?? []) {
        if (!echo.version || !echo.origin || !echo.id) {
            echoRows.push(JSON.stringify(echo));
            continue;
        }
        const label = `回响${++echoCount}`;
        onEcho?.(label, { id: echo.id, version: echo.version, origin: echo.origin });
        echoRows.push(JSON.stringify({ 编号: label, 谁: echo.who, 打算: echo.intention, 知情: echo.knowledge }));
    }
    const view = planningView(store, records, chatKey, snapshot.through);
    const { breathing, theme } = pulseFor(view.store, view.records, chatKey, { context });
    const trajectory = pulseLines({ breathing, theme }, promptOptionsFor(store, chatKey));
    const date = dateIn(scene.start, scene.today);
    const now = date ? { 现在: [date.week, scene.part].filter(Boolean).join('，') } : { 现在: scene.part, 剧情日: scene.today };
    return ['【正在演的这一场和刚发生的结果】', JSON.stringify({ 在哪: scene.place, 谁在场: scene.here, ...now }),
        ...(trajectory.length ? [PULSE_HEADING, ...trajectory] : []),
        ...context.messages.slice(-6).map(m => JSON.stringify({ 位置: m.pos, 指纹: m.fp, 谁: m.name, 原文: m.text })),
        ...lines(context.visible.filter(r => ['做', '说', '了结', '改变', '关系', '消息'].includes(r.type)).slice(-16).map(record)), ...lines(facts), ...lines((scene.world ?? []).map(r => JSON.stringify(r))),
        '【眼下这个节点】', ...lines(node ? [JSON.stringify({ 目标: node.目标状态 === false ? null : node.目标, ...conditions, 焦点: node.焦点, 焦点线: node.焦点线,
            线: node.线, 假设: node.假设, 往后: node.往后, 已说出的心事: node.已说出的心事 })] : []),
        ...(intimate ? ['【本节点已排的亲密件与当前进度】', ...lines(menu.filter(m => m.plan_id === snapshot.planId && m.purpose === '亲密').map(m => JSON.stringify(withoutTwist(m)))),
            ...currentIntimateProgress(store, chatKey).map(r => JSON.stringify(r))] : []),
        '【还挂着的事】', ...lines(context.visible.filter(r => !r.closed_by && (r.type === '想法' || r.promise)).slice(-12).map(record)),
        ...lines(menu.filter(m => !fulfillmentWithdraws(m)).map(m => `[事${m.id}] ${JSON.stringify({ 谁: m.who, 题: m.title, 状态: m.status,
            核验: m.verification?.state, 供给: candidateBlocked(m), 前提: m.premise, 收尾: m.closeText, 来源: m.sourceAt })}`)),
        ...lines([...(node?.心事 ?? []), ...(node?.已说出的心事 ?? [])].map(h => JSON.stringify(h))),
        '【相关人物及各自知情】', ...lines(context.roster.filter(p => scene.here.includes(p.name) || menu.some(m => m.who === p.name)).map(p => JSON.stringify({ 谁: p.name, 是谁: p.hook, 档位: p.role }))),
        ...lines(snapshot.history.map(record)), '【本次待评估信号】',
        ...(echoCount ? ['事件依赖下列某条回响时，在该事件的起因写 {"回响":"回响1"}，只引用该事件实际依赖的编号。依赖多条时可写编号数组。回响里的打算仍待发生。'] : []),
        ...(input.reserve ? [`已到${scene.place}。仅补储备线「${input.reserve.line}」，线名逐字照写。仍核条件、门槛、露法和知情，不能成立就交空表。`, JSON.stringify(input.reserve.detail)] : []),
        ...lines([...signals.map(s => JSON.stringify(s)), ...echoRows]),
        ...optionalWaitWithin(store.optionalWaitMaterial?.(chatKey, snapshot.through) ?? [], OPTIONAL_WAIT_CHARS * 4)].join('\n');
}

function closeClock(store, chatKey, { messages, dayOf, today }) {
    const close = paceFor(store, chatKey).close;
    let restart = {};
    try { restart = JSON.parse(store.getMeta?.(`matter_restart:${chatKey}`) ?? '{}') ?? {}; } catch {}
    const at = id => { const x = restart[id]; return x && messageIn(messages, x) ? x.pos : null; };
    return r => closeDue(r, { messages, dayOf, today, close, restart: at(r.id) });
}

// 最新一份规划对上一份口子的答（K 约定第 4、5 条）：收 → 记一条了结（落地那句）；续 → 续的次数＋1（matter_cont，规划简报读）、收期从这份规划起重算；
// 续过一次又写续的当收办，落地用它的收尾。同一份规划同一件只办一次（gaps_done 记着办过的题）。
// 了结挂在要这份规划的那条消息上：那条删了，规划退了，这几步也跟着不算（那条不在了、或者那件是后来才记的，挂眼下最后一条）
function settleGaps(store, records, chatKey, { storyId, messages, last, refusalHold }) {
    const { plan, node } = latestNode(store, chatKey);
    const gaps = Array.isArray(node?.口子) ? node.口子 : [];
    if (!plan || !gaps.length) return [];
    const doneKey = `gaps_done:${chatKey}:${plan.id}`;
    let done = [];
    try { done = JSON.parse(store.getMeta?.(doneKey) ?? '[]') ?? []; } catch {}
    const contKey = id => `matter_cont:${chatKey}:${id}`;
    const contOf = id => Number(store.getMeta?.(contKey(id)) ?? 0) || 0;
    const visible = records.visible(chatKey);
    const steps = gapSteps(gaps, { visible, menu: store.menuOf?.(chatKey) ?? [], done: new Set(done), contOf });
    if (!steps.length) return [];
    const responses = readResponseFacts(store, records, chatKey, {
        through: messages.at(-1)?.pos ?? -1, menuIds: [...new Set(steps.flatMap(st => st.menus))],
    });
    // 规划挂楼（T168）：要它的那一楼按主件找，改稿、左滑换版仍是那一楼
    const anchorAt = store.historyOf?.(chatKey).where({ origin: plan.chat_key ?? chatKey, pos: plan.anchor_pos, fp: plan.anchor_fp, sid: plan.anchor_sid, anchor: 'floor' });
    const anchor = (anchorAt != null && messages.find(m => m.pos === anchorAt)) || last;
    let restart = {};
    try { restart = JSON.parse(store.getMeta?.(`matter_restart:${chatKey}`) ?? '{}') ?? {}; } catch {}
    for (const st of steps) {
        // 同题的记录保留原编号。只凭标题无法把一项拒绝排除后再替其它同题事项办结。
        if (st.menus.some(id => {
            const fact = responses.get(id);
            return refusalHold(id) || (fact && !fact.completed && !fact.accepted && (fact.refused || hasScopedResponse(fact)));
        })) continue;
        if (st.act === '收') for (const id of st.ids) {
            const r = visible.find(x => x.id === id);
            if (!r) continue;
            const at = r.pos <= anchor.pos ? anchor : last;
            records.addDerived({ storyId, fp: at.fp, type: '了结', ideaRef: id, outcome: '做了', text: String(st.text).slice(0, 200), holder: r.holder, holderName: r.holder_name, audience: r.audience ?? [] });
        }
        if (st.act === '续') {
            for (const id of st.menus) store.setMeta?.(contKey(id), String(contOf(id) + 1));
            for (const id of st.ids) restart[id] = { pos: anchor.pos, fp: anchor.fp };
        }
        done.push(st.title);
    }
    store.setMeta?.(doneKey, JSON.stringify(done));
    if (steps.some(st => st.act === '续' && st.ids.length)) store.setMeta?.(`matter_restart:${chatKey}`, JSON.stringify(restart));
    return steps;
}

// 局势动向还作不作数要看的材料（situation.moveLive）：进场记录、隔离区间读库里的，记录和主角由调用的人给
function moveLiveCtx(store, chatKey, { records, principal }) {
    let anchors = null, arrivals = [];
    try { anchors = JSON.parse(store.requireChat(chatKey).anchors ?? 'null'); } catch {}
    try { arrivals = JSON.parse((store.getRawMeta ?? store.getMeta)?.(`arrivals:${chatKey}`) ?? '[]') ?? []; } catch {}
    return { records, principal, anchors, arrivals, knockLive: store.knockLiveFor?.(chatKey), confirmFloor: confirmFloorOf(store, chatKey) };
}

// 局势推演要的材料（main.mjs runSituation）：势力账、上次推演之后记下的事（第一次只看前一天起的）、托出去还没了结的事、
// 上次之后传到的话、还在路上的话、认得的人和势力。上次之后什么都没记下、也没有托出去的事，就返回 null（不调模型）。
// 托出去的事（Q-8③）：主角是一方、还没了结的约定，由对方（出面的人）去办；不在场的人答应过的事。主要角色、在场的人自己演，不替他们结算。
// skip：玩家交代跳过的一段里补跑的那一次（skip.skipDays 的一项＋玩家交代的原话）——上次之后什么都没记下也照跑（这几天各方接着动）；
// 到日子没办的约定按这一天算（一次推好几天的，空白里到日子的都算）
function situationRefusalSources(store, records, chatKey, { through, results, messages, byId }) {
    const aftermath = readRefusalAftermath(store, records, chatKey, { through });
    const actualRefusals = [...aftermath.refusals.values()].filter(r => r.kind === 'legacy');
    const refusalByRecord = Map.groupBy(actualRefusals, r => r.refusalId);
    const resultRefusals = new Map(results.filter(r => r.wholeRefusal).map(r => [r.id, r.wholeRefusal.flatMap(entry =>
        (refusalByRecord.get(entry.recordId) ?? []).filter(refusal => refusal.targetId === entry.targetId && refusal.menu === r.menuId))]));
    const recipient = situationRecipients(store, chatKey, { through, messages });
    const fromRecord = id => {
        const refs = refusalByRecord.get(id);
        if (refs?.length > 1) return null;
        const source = aftermath.actions.get(id) ?? aftermath.products.get(id);
        const record = byId.get(id);
        if (!source && record?.type === '了结' && aftermath.actions.has(record.idea_ref)) return null;
        return refs ?? (source ? [source] : []);
    };
    const spreadAftermath = id => {
        const items = fromRecord(id);
        if (!items) return null;
        const proofs = items.map(item => item.basisFor(item.holder ?? item.actor));
        return proofs.every(Boolean) ? proofs : null;
    };
    const echoAftermath = (source, sourceIds, knowledge) => {
        const refs = resultRefusals.get(source);
        const items = new Set();
        for (const id of sourceIds) {
            const linked = fromRecord(id);
            if (!linked) return null;
            const matching = refs?.filter(refusal => refusal.targetId === id || refusal.refusalId === id) ?? [];
            if (matching.length > 1) return null;
            for (const item of [...linked, ...matching]) items.add(item);
        }
        if (refs && !refs.some(refusal => items.has(refusal))) return null;
        const proofs = [...items].flatMap(item => knowledge.map(k => k.谁 === '世界' ? item.basis : item.basisFor(recipient(k.谁))));
        return proofs.every(Boolean) ? proofs : null;
    };
    return { aftermath, resultRefusals, spreadAftermath, echoAftermath, spreadRecipient: recipient };
}

// 供料仍只列明确了结。推定结果可防止重复托办和逾期误报。
const explicitPromiseEnd = result => result?.kind === 'explicit' ? result.evidence : null;

export function situationMaterial(store, records, sit, chatKey, { day, net = null, loud = null, skip = null }) {
    const s = storyContext(store, records, chatKey);
    const through = s.messages.at(-1)?.pos ?? -1;
    const aftermathLive = situationAftermathCheck(store, records, chatKey, through);
    const now = situationNow(sit, { proofLive: proof => timeBasisLive(store, records, chatKey, proof), storyId: s.chat.story_id, messages: s.messages, visibleIds: new Set(s.visible.map(r => r.id)), dayOf: s.dayOf, aftermathLive, live: moveLiveCtx(store, chatKey, { records: s.visible, principal: s.userName }) });
    const firstOfYesterday = s.messages.find(m => s.dayOf(m.pos) >= day - 1)?.pos ?? 0;
    const from = now.lastTick ? now.lastTick.anchor_pos : firstOfYesterday - 1;
    const DERIVED = new Set(['时间', '听说', '消息', '结果']);
    // 闹大了的那几条（D-170）：每轮的检查判的，哪怕刚好排在上次推演之前也给（换天那次和它前后脚跑）；早先还开着的话头（担心过会传开、会被盯上的）一起给，对得上就照它兑现
    const loudSet = new Set((loud?.ids ?? []).map(Number));
    const fresh = s.visible.filter(r => (r.pos > from || loudSet.has(r.id)) && !DERIVED.has(r.type)).slice(-60);
    const loudIds = [...loudSet].filter(id => fresh.some(r => r.id === id));
    const openIds = new Set(records.openIdeas?.(chatKey)?.map(r => r.id) ?? []);
    const open = s.visible.filter(r => openIds.has(r.id) && r.pos <= from && (r.type === '说' || r.type === '想法') && s.lastPos - r.pos <= 300).slice(-6);
    const anchor = s.messages.at(-1);
    const heardIds = new Set(s.visible.filter(r => (r.type === '听说' || r.type === '消息') && r.pos > from).map(r => r.id));
    const heard = now.delivered.filter(d => heardIds.has(d.record_id));
    const principal = s.userName;
    const mainNames = s.roster.filter(e => e.role === '主要').map(e => e.name);
    const onStage = n => samePerson(n, principal) || mainNames.some(m => samePerson(m, n)) || s.present.some(p => samePerson(p, n));
    const resolve = nameResolver(net);
    const ledger = factionLedger(s.visible, { resolve, dayOf: s.dayOf });
    const done = new Set(now.outcomes.filter(o => o.record_id == null || s.visible.some(r => r.id === o.record_id)).map(o => o.key));
    // 到期那天（试玩 10/12：周日说"周二下午前给尺寸，迟了照标准做"，周一推演就把它当成到了、出了结果）：
    // 约定、待办里写了星期几、明天后天、几天后的，照开局单的日期算出是哪一天；还没到那一天的不交给这一回推演
    const start = store.setupOf?.(setupKeyOfChat(store, s.chat))?.data?.时间 ?? null;
    const weekdayOf = d => weekdayIndex(start, d);
    const notYet = due => !!due && !due.soon && due.day > day;
    const dueWord = due => (due && !due.soon ? `到期：${dateIn(start, due.day)?.week ?? s.ts.ordinal(dayNumber(start, due.day))}${due.part ? due.part : ''}` : '');
    const errands = [];
    for (const d of ledger.deals) {
        if (!['说定', '在办'].includes(d.stage) || !principal || !d.parties.some(p => samePerson(p, principal)) || done.has(d.key)) continue;
        const executor = [...d.via][0] ?? d.parties.find(p => !samePerson(p, principal));
        if (!executor || onStage(executor)) continue;
        const due = dueOf(d.text, { saidDay: d.history[0]?.day ?? s.today, weekdayOf, timeScale: s.ts });
        if (notYet(due)) continue;
        errands.push({ id: d.id, key: d.key, executor, title: d.title, stage: d.stage, when: relativeDay(s.today - (d.history[0]?.day ?? s.today), s.ts), due: dueWord(due), what: `「${d.title}」${d.text}` });
    }
    const todos = s.visible.filter(r => r.todo && !r.closed_by && !r.promise && r.holder_name && !onStage(r.holder_name) && !done.has(`r:${r.id}`) && s.lastPos - r.pos <= 200 && !expiredTodo(r, s.today - s.dayOf(r.pos), s.ts))
        .map(r => ({ r, due: dueOf(r.text, { saidDay: s.dayOf(r.pos), weekdayOf, timeScale: s.ts }) }));
    // 同一个人隔几条又补了个期限（先说"把尺寸发来"，接着"周二下午前，迟了照标准做"）：前面那件跟着后面的期限，还没到就一起不交
    const later = (x, y) => y.r.pos >= x.r.pos && y.r.pos - x.r.pos <= 10 && y.r.holder_name === x.r.holder_name && notYet(y.due);
    for (const { r, due } of todos) {
        if (notYet(due) || todos.some(y => y.r !== r && later({ r }, y))) continue;
        errands.push({ id: r.id, key: `r:${r.id}`, executor: r.holder_name, title: '', stage: '答应了', when: relativeDay(s.today - s.dayOf(r.pos), s.ts), due: dueWord(due), what: r.text });
    }
    // 约定（N-268）：办的人不在场的（他答应了、托给他的），也是托出去的事——到了日子由局势出结果；结果传到主角那边要等消息，记账再关上这件约定。
    const promiseResults = promiseOutcomes(s.visible, { dayOf: s.dayOf, weekdayOf, timeScale: s.ts, messages: s.messages, receiptRoster: () => store.receiptRosterOf?.(chatKey) });
    const closedBy = new Map([...promiseResults].filter(([, result]) => explicitPromiseEnd(result))
        .map(([id, result]) => [id, explicitPromiseEnd(result)]));
    const ended = id => closedBy.has(id) || promiseResults.get(id)?.done;
    const promised = s.visible.filter(r => r.promise).map(r => promiseOf(r, { dayOf: s.dayOf, weekdayOf, timeScale: s.ts })).filter(Boolean);
    for (const p of promised) {
        const executor = p.doers.find(d => !onStage(d));
        if (!executor || ended(p.id) || done.has(`r:${p.id}`) || !['眼前', '定了日子', '有条件'].includes(p.kind)) continue;
        if (notYet(p.due)) continue;
        errands.push({ id: p.id, key: `r:${p.id}`, executor, title: '', stage: '答应了', when: relativeDay(s.today - p.saidDay, s.ts), due: dueWord(p.due), what: `${p.r.text}（约在：${p.when || '没说'}）` });
    }
    // 刚有了结果的事（上次推演之后）：后台排的事拿出来了、用上了、沉了；说好的事有了结果、或者到日子没办而有人在镜头外等着——局势给它们排后续
    const resultMenu = store.menuOf(chatKey).filter(m => m.settled_pos != null && m.settled_pos > from
        && ['shown', 'used', 'sunk', 'sunk_told', 'void'].includes(m.status));
    const responses = readResponseFacts(store, records, chatKey, { through, menuIds: resultMenu.map(m => m.id) });
    const refusalHold = refusalState(store, records, chatKey, { through }).hold;
    const results = [
        ...resultMenu.map(m => {
            const fact = responses.get(m.id);
            const held = refusalHold(m.id);
            const answeredBeforeSinking = /^sunk/.test(m.status) && m.settled_pos <= through
                && choseBeforeMissed(store, records, chatKey, m.id, m.settled_pos);
            const result = responseResultLine({ ...m, answeredBeforeSinking }, fact, { held, situation: true, missed: m.why === SKIP_MISSED ? SKIP_MISSED : '' });
            const scoped = hasScopedResponse(fact);
            const partial = scoped && !fact.accepted;
            const independent = fact?.completed || (!held && !scoped && ['sunk', 'sunk_told', 'void'].includes(m.status) && !answeredBeforeSinking);
            const eligible = independent || (fact?.legacyRefused && fact.refused && !scoped)
                || (!held && fact?.shown && !fact.refused && !partial);
            return {
                id: `事${m.id}`, menuId: m.id, eligible: !!eligible,
                sourceIds: s.visible.filter(r => r.matter?.menu === m.id).flatMap(r => [r.id, r.closed_by?.id]).filter(Number.isSafeInteger),
                wholeRefusal: !held && !fact?.completed && fact?.legacyRefused && fact.refused && !scoped ? fact.legacyRefusalSources : null,
                line: `${m.who}「${m.title}」：${held ? '' : `${m.surface} → `}${result}`,
            };
        }),
        ...promised.filter(p => closedBy.get(p.id)?.pos > from).map(p => ({ id: `约${p.id}`, sourceIds: [p.id, closedBy.get(p.id)?.id].filter(Number.isSafeInteger), line: `${[...new Set([...p.doers, ...p.with])].join('和')}说好的：${p.r.text}（约在：${p.when || '没说'}）→ ${closedBy.get(p.id).outcome}：${closedBy.get(p.id).text}` })),
        ...promised.filter(p => !ended(p.id) && p.due && !p.due.soon && (skip ? p.due.end < day && p.due.end >= day - (skip.lumped ? skip.of : 1) : s.today - p.due.end === 1) && [...p.doers, ...p.with].some(x => !onStage(x)))
            .map(p => ({ id: `约${p.id}`, sourceIds: [p.id, closedBy.get(p.id)?.id].filter(Number.isSafeInteger), line: `${[...new Set([...p.doers, ...p.with])].join('和')}说好的：${p.r.text}（约在：${p.when || '没说'}）→ 到日子没办，${[...p.doers, ...p.with].filter(x => !onStage(x)).join('、')}在镜头外等着` })),
    ].slice(-10);
    if ((!fresh.length && !heard.length && !errands.length && !results.length && !loudIds.length && !skip) || !anchor) return null;
    const rel = (r => (r ? normalizeRelations(r) : null))(store.relationsOf?.(setupKeyOfChat(store, s.chat)));
    const people = [...new Map([...activeRoster(s.roster).map(e => [e.name, { name: e.name, role: e.role }]), ...(rel?.人 ?? []).map(p => [p.名, { name: p.名, role: '' }])]).values()]
        .filter(p => p.name !== principal);
    const factions = [...new Set([...(net?.nodes ?? []).map(n => n.name), ...ledger.deals.flatMap(d => d.parties), ...ledger.stances.flatMap(x => [x.a, x.b]), ...ledger.allegiances.flatMap(a => [a.public, a.real])])]
        .filter(n => n && n.length >= 2 && !people.some(p => p.name === n) && n !== principal);
    const byId = new Map([...fresh, ...open].map(r => [r.id, r]));
    const errandOf = new Map(errands.map(e => [e.id, e]));
    const aware = id => {
        const e = errandOf.get(id);
        if (e && !byId.has(id)) return [e.executor];
        const r = byId.get(id);
        if (!r) return [];
        const f = r.faction ?? {};
        return [...new Set([r.holder_name, ...(r.audience ?? []), ...(f.parties ?? []), ...(f.via ?? []), f.who, principal].filter(Boolean))];
    };
    const { aftermath, resultRefusals, spreadAftermath, echoAftermath, spreadRecipient } = situationRefusalSources(store, records, chatKey,
        { through, results, messages: s.messages, byId });
    return {
        storyId: s.chat.story_id, anchor: { pos: anchor.pos, fp: anchor.fp, sid: anchor.sid, sw: anchor.sw }, errands: errandOf,
        aftermathLive: parts => {
            const check = situationAftermathCheck(store, records, chatKey, through);
            return parts.every(row => check(row));
        },
        retainAftermath: parts => aftermath.retain(parts.flatMap(row => row.refusal_aftermath ?? [])),
        responseBasis: responseBasisFor(store, records, chatKey, { through, facts: responses, menuIds: results.map(r => r.menuId).filter(Number.isSafeInteger) }),
        prompt: situationPrompt({ day, timeScale: s.ts, date: dateIn(start, day)?.week ?? '', firstDay: dayNumber(start, 0), ledgerLines: factionBrief(ledger, { net, today: s.today, relDay: d => relativeDay(d, s.ts) }), records: fresh, heard, pending: now.pending, errands, principal, people, factions, results, loud: loudIds.length ? { ids: loudIds, why: loud?.why ?? '' } : null, open, moves: now.moves.slice(-8), skip: skip ? skipPromptLines(skip, { principal }) : [] }),
        check: { known: [...people.map(p => p.name), ...factions, ...errands.map(e => e.executor)], main: mainNames, ids: new Set([...fresh, ...open].map(r => r.id)), aware, errands: errandOf, principal, results: new Set(results.filter(x => x.eligible !== false).map(x => x.id)),
            resultSources: new Map(results.map(x => [x.id, [...new Set([...x.sourceIds, ...(resultRefusals.get(x.id) ?? []).map(r => r.refusalId)])]])),
            spreadAftermath, echoAftermath, spreadRecipient, loud: new Set(loudIds), liveMoves: new Set(now.moves.slice(-8).map(x => x.id)) },
    };
}

const NOTE_WINDOW = 30;

// 节点检查／转向检查的判定（记在 meta 里，按规划存）：依据的那条消息已经不在这个窗口里（删了、改了、换到没有它的分支）就不算。
// 9/27 实测：删掉"重组武侍"那几条后，转向判定还留着，下一次开口又为一个已经不存在的想法叫了规划者。
export const stageReceiptBasis = node => node?.[STAGE_RECEIPT]?.basis;
function stageAt(store, chatKey, planId, through = Infinity) {
    const messages = store.currentMessages(chatKey).filter(m => m.pos <= through);
    return effectivePlanNode(store, chatKey, store.planById(planId), { messages })?.[STAGE_RECEIPT];
}

function storedNodeVerdict(store, planId) {
    try { return JSON.parse(store.getMeta?.(`node_verdict:${planId}`) ?? 'null'); } catch { return null; }
}

export function verdictOf(store, chatKey, planId, through = Infinity) {
    const stored = storedNodeVerdict(store, planId);
    if (!stored) return null;
    const { branches, ...primary } = stored;
    const owner = store.planById?.(planId)?.chat_key ?? chatKey;
    const history = store.historyOf?.(chatKey);
    for (const origin of history?.keys ?? [chatKey]) {
        const v = origin === owner ? primary : branches?.[origin];
        if (!v?.result && !v?.at) continue;
        if (!v.at) return origin === chatKey ? v : null;
        if (v.at.pos > through || v.stageReceipt !== undefined && stageAt(store, chatKey, planId, v.at.pos)?.basis !== v.stageReceipt) continue;
        if (v.evidence && !stageVerdictLive(store, chatKey, v, through)) continue;
        const cur = store.currentMessages(chatKey)[v.at.pos]?.fp;
        // 原判只由本窗或能看到其依据的子窗读取；旧存档沿规划所属窗的单值。
        if (history ? history.sees(origin, v.at.pos, v.at.fp, v.at.sid) : sameText(cur, v.at.fp) || (cur && store.sameMessage?.(cur, v.at.fp))) return v;
    }
    return null;
}

// 这份规划之后发生的、三天以上、推好了、还没为它重新规划过的那次离开。
function backFrom(store, chatKey, plan) {
    return (store.absences?.(chatKey) ?? []).filter(a => a.days >= 3 && a.story_status === 'ready' && a.from_pos != null
        && a.from_pos >= (plan.anchor_pos ?? -1) && store.getMeta?.(`back_planned:${a.id}`) !== '1').at(-1) ?? null;
}

// 算剧情日用的记号（"时间"记录之外的）：离开那几段，加上还没记账的最近几条里明写的时间跳转（记上之前先按它算）。
// 此刻的样子那几行（core/state.mjs）。ctx 里缺的（钉住的那一格重填时）现算。
// 左滑重来、"继续"时，库里这一格还是被换掉的那一版（它写的此刻的样子、它的台词）：只认到这一格接的那条（anchor 里的指纹）为止
// （试玩 9/30：左滑重写电梯里那一条，此刻的样子却是被换掉那版写到的"已经走出大门"）。
export function uptoAnchor(messages, anchor) {
    const fp = /^\d+:(.+)$/.exec(String(anchor ?? ''))?.[1];
    if (!fp) return messages;
    for (let i = messages.length - 1; i >= 0; i--) if (sameText(messages[i].fp, fp)) return messages.slice(0, i + 1);
    return messages;
}

const CLOTHES_CHANGE = /^(?:我(?:已经|刚刚|刚)?|[ \t]*(?:随手|顺手|直接|又|再|已经|刚刚|刚))?(?:把[^，。！？]{1,24})?(?:换上|换成|换下|脱下|脱掉)[^，。！？]{0,24}(?:衣|裤|裙|鞋|靴|袜|外套|背心|夹克|制服|衬衫|帽子)/u;

function changedClothes(text) {
    return String(text).split(/(?<=[。！？!?])|\n/u).some(sentence => {
        if (/[？?]|想|打算|要是|如果|等会|明天|准备|没有|没换|没脱|不要|别/u.test(sentence)) return false;
        let own = false;
        return sentence.split(/[，；,;]/u).some(part => {
            const clause = part.trim().replace(/^[（(“「]+/u, '');
            if (/^我(?:的|们)/u.test(clause) || /^[你他她]/u.test(clause)) own = false;
            else if (clause.startsWith('我')) own = true;
            return own && CLOTHES_CHANGE.test(clause);
        });
    });
}

// keepNote：她的身体那一笔给不给（bodyGuardFor）
export function stateBlock(store, { chatKey, speaker = null, name, present = [], userName = null, rosterNames = null, rel = undefined, dayOf = null, today = null, records = null, anchor = null, scene = null, keepNote = null, holdState = true }) {
    if (!store.stateNotesOf) return [];
    const chat = store.requireChat(chatKey); const SK = setupKeyFor(store, chatKey);
    const names = rosterNames ?? (store.getCast?.(SK) ?? []).map(e => e.name);
    const table = rel !== undefined ? rel : (r => (r ? normalizeRelations(r) : null))(store.relationsOf?.(SK));
    let day = dayOf, now = today, user = userName;
    const cut = anchor ? uptoAnchor(store.currentMessages(chatKey), anchor) : null;
    const upto = cut?.length ? cut.at(-1).pos : null;
    if (!day || now == null || user == null) {
        const messages = cut ?? store.currentMessages(chatKey);
        const lastPos = messages.at(-1)?.pos ?? 0;
        user ??= [...messages].reverse().find(m => m.is_user)?.name ?? null;
        if (!day || now == null) {
            const visible = records?.visible?.(chatKey) ?? [];
            day = confirmedDayFor(store, records, chatKey, messages);
            now = day(lastPos + 0.5);
        }
    }
    const same = (a, b) => a === b || sameName(a, b, names) || (!!table && !!personOf(table, a, names) && personOf(table, a, names) === personOf(table, b, names));
    // 玩家的角色身上的东西只认玩家自己写的（已经记下的旧笔也照这样筛）
    const userAt = new Set((cut ?? store.currentMessages(chatKey)).filter(m => m.is_user).map(m => m.pos));
    const notes = herOwnOnly(store.stateNotesOf(chatKey).filter(n => (upto == null || n.pos <= upto) && (!keepNote || keepNote(n))), { isUserAt: p => userAt.has(p), isHer: w => !!user && same(w, user) });
    let clock = null;
    try { clock = clockFor(store, records, chatKey, cut ?? store.currentMessages(chatKey)); } catch {}
    const lastPos = upto ?? (cut ?? store.currentMessages(chatKey)).at(-1)?.pos ?? null;
    let moved = null, remote = [];
    try {
        const b = scene?.board ?? boardFor(store, records, chatKey, { anchor, present });
        const cam = b.camera;
        if (cam?.place && cam.from !== 'state') moved = { place: cam.place, pos: cam.since };
        // 发消息、打电话来的人：他那头的样子和这儿分开给（用户 10/8）
        remote = (scene?.people ?? b.people ?? []).filter(p => p.status === 'remote' && (!scene?.person || p.name !== name || sameIdentity(p, scene.person))).map(p => ({ name: p.name, way: p.way ?? '' }));
        if (scene && name !== user && !['present', 'arrived'].includes(scene.stance.status) && !remote.some(p => p.name === name)) remote.push({ name, way: '' });
    } catch {}
    let board = foldState(notes, same, { lastPos });
    if (speaker && holdState && board.some(n => n.aspect === '穿着')) {
        const { near, roster, player } = workSources(store, chat, { chatKey, speaker, anchor }, 4);
        const changes = near.filter(m => changedClothes(m.text));
        if (changes.length) {
            const { seen } = stateRead(store, progressKeyOfChat(store, chat));
            const skipped = new Set(records?.skipped?.(chat.story_id) ?? []);
            const unread = changes.filter(m => !seen.has(m.fp) && !skipped.has(m.fp));
            const sameFloorVersion = store.historyOf(chatKey).sameSource;
            board = board.filter(n => {
                if (n.aspect !== '穿着') return true;
                const owner = resolveIdentity(roster, n.who).person;
                return !owner || !unread.some(m => m.pos >= n.pos && !sameFloorVersion(m, n)
                    && (m.is_user ? sameIdentity(owner, player, roster) : messageIsPerson(m, owner, roster)));
            });
        }
    }
    return stateLines(board, { people: [name, ...present, user].filter(Boolean), same, dayOf: day, today: now, clock, moved, remote, name });
}

// 那一句提醒：去复读第三版（fresh.ways）点出的他最近几条一再用的路数；形状（pace.shape，收口计划 ③）：他最近两条一个模子；
// 上一条台词拿对方原话起头的（用户 9/29）。合成一句。
// 路数记在他那条回复上，只认记在最近几条之一上的；左滑重来时那条已经换掉了，所以也记着它接的是哪一条（after），接的那条还在就照用。
export function varyFor(store, { chatKey, speaker, name, userName = null, messages, fresh = null, pace = null }) {
    let ways = [];
    if (fresh?.enabled === true && fresh?.ways && fresh.bound?.({ chatKey, speaker }) === true) {
        let saved = null;
        try { saved = JSON.parse(store.getMeta?.(`fresh_ways:${chatKey}:${speaker}`) ?? 'null'); } catch {}
        if (saved?.ways?.length && messages.slice(-8).some(m => sameText(m.fp, saved.fp) || sameText(m.fp, saved.after))) ways = saved.ways.map(wayOnly).filter(w => w && keepWay(w));
    }
    // 一个人别一个话头刷屏（用户 10/12，方案 叙事节奏与防棘轮）：他最近三条里有两条以上把话头拐到她的身子上——
    // 和用滥的路数一起点出来，接上"这些意思他已经说过好几回……接眼前新的事"。她说已经好了也一样
    if (pace?.enabled !== false && userName && bodyHarping({ messages, speaker, userName, aliases: herAliases(store, chatKey, userName) })) ways = [...ways, `一再把话头拐到${userName}的身子上`];
    const mold = pace?.enabled !== false && pace?.shape !== false ? moldOf({ messages, speaker }) : null;
    const echoes = pace?.enabled !== false ? lastEchoes({ messages, speaker }) : [];
    const baseLine = varyLine({ name, ways, mold, userName: userName ?? '对方', echoes });
    let fast = null;
    if (pace?.enabled !== false && speaker && speaker !== CAMERA) {
        let names = [];
        try {
            const storyId = store.requireChat(chatKey).story_id; const SK = setupKeyFor(store, chatKey);
            names = (store.getCast?.(SK) ?? []).map(e => e.name);
        } catch {}
        const aliases = userName ? herAliases(store, chatKey, userName) : [];
        const chores = choreLoop({ messages, speaker, names, userName, aliases });
        const rest = restHarping({ messages, speaker, userName });
        fast = choreLine({ name, userName: userName ?? '对方', chores, rest });
    }
    return [baseLine, fast].filter(Boolean).join(' ') || null;
}
function herAliases(store, chatKey, userName) {
    try {
        const storyId = store.requireChat(chatKey).story_id; const SK = setupKeyFor(store, chatKey);
        const rawRel = store.relationsOf?.(SK);
        const p = rawRel ? personOf(normalizeRelations(rawRel), userName, (store.getCast?.(SK) ?? []).map(e => e.name)) : null;
        return p ? [p.名, ...(p.又名 ?? [])].filter(Boolean) : [];
    } catch { return []; }
}
const VARY = /^（.*(一再用到的路数|是一个模子|的原话拎出来再接|这件过渡的小事／这番叮嘱已经交代过了)/;
// 换上去的那一句放回原来那句的位置；原来没有就放在范围那一句（scopeLine，总在最末）之前。
const SCOPE = /^（这一条只写眼前这几分钟/;
function swapVary(text, line) {
    const rows = String(text ?? '').split('\n');
    const at = rows.findIndex(l => VARY.test(l));
    const kept = rows.filter(l => !VARY.test(l));
    if (!line) return kept.join('\n');
    let i = at >= 0 ? at : kept.length;
    if (at < 0 && kept.length && SCOPE.test(kept[kept.length - 1])) i = kept.length - 1;
    return [...kept.slice(0, i), line, ...kept.slice(i)].join('\n');
}

// 左滑重来沿用钉住的那一格（免得滑一次花一次），但"此刻的样子"随时在变、又不花钱：每次按最新的换进去
// （试玩 9/30：钉住的格子是这一块上线前拼的，左滑时一直没有）。末尾那一句提醒也一样按最新的换（试玩 9/30：左滑时一直是钉住时那句，
// 去复读这几次点出来的路数一句也没送到）。
const STATE_HEAD = /^此刻的样子（/;
function swapState(text, lines) {
    const kept = [];
    let inBlock = false;
    for (const l of String(text ?? '').split('\n')) {
        if (STATE_HEAD.test(l)) { inBlock = true; continue; }
        if (inBlock && l.startsWith('· ')) continue;
        inBlock = false;
        kept.push(l);
    }
    return lines.length ? [...kept.filter((l, i) => l || i < kept.length - 1), ...lines].join('\n') : kept.join('\n');
}
const stripReplayMarks = (text, token) => text.replace(new RegExp(token + '[0-6]', 'g'), '');
function takeReplayMarks(target, token, key = Object.hasOwn(target, 'text') ? 'text' : 'now') {
    const rows = target[key].split('\n');
    const has = kind => row => row.includes(token + kind);
    const span = (kind, fallback, start = rows.findIndex(has(kind))) => start < 0 ? [fallback, fallback] : [start, rows.findLastIndex(has(kind)) + 1];
    target[key] = stripReplayMarks(target[key], token);
    const promise = span(6, -1);
    return { state: span(0, 0), vary: span(1, span(2, rows.length)[0]), ...(promise[0] >= 0 ? { promise } : {}) };
}
const validReplayRanges = (text, ranges) => typeof text === 'string' && [ranges?.state, ranges?.vary].every(r => Array.isArray(r) && r.length === 2
    && r.every(i => Number.isSafeInteger(i) && i >= 0 && i <= text.split('\n').length) && r[0] <= r[1]) && ranges.state[1] <= ranges.vary[0];
function swapRecorded(text, ranges, lines, vary, promises) {
    let { state: [start, end], vary: [at, after] } = ranges;
    if (promises) {
        const [from, to] = ranges.promise ?? [at, at];
        text = text.split('\n').toSpliced(from, to - from, ...promises).join('\n');
        const shift = promises.length - (to - from);
        if (start >= to) { start += shift; end += shift; }
        if (at >= to) { at += shift; after += shift; }
    }
    const rows = text.split('\n').toSpliced(start, end - start);
    if (lines.length && rows.at(-1) === '') rows.pop();
    rows.push(...lines);
    const index = at === after && lines.length ? rows.length : at - (end - start);
    return rows.toSpliced(index, after - at, ...(vary ? [vary] : [])).join('\n');
}
function refreshPromiseRead(store, records, args, guard, basis) {
    if (!basis || !records) return null;
    const pending = slotPending(store, records, args);
    const promised = promisesFor(store, records, args);
    if (!pending || !promised) return null;
    const current = earlierTermsFor(store, records, args, guard, pending, promised);
    const plan = basis.hold ? null : current;
    const held = current?.held ?? new Set();
    const shown = plan?.shown ?? new Set();
    const sameIds = (saved, live) => saved.length === live.size && saved.every(id => live.has(id));
    if (sameIds(basis.held, held) && sameIds(basis.shown, shown)) return null;
    const byId = new Map(promised.allStages.map(({ p }) => [p.id, p]));
    const closed = new Set(pending.items.filter(x => x.kind === '约定' && ['办了', '改了', '黄了', '失效'].includes(x.status)).map(x => x.source?.id));
    const stages = basis.stages.flatMap(([id, stage]) => {
        const p = byId.get(id);
        return p && !closed.has(id) && !held.has(id) && !shown.has(id) ? [{ p, stage }] : [];
    });
    const { chatKey, speaker, speakerName } = args;
    const userName = store.currentMessages(chatKey).findLast(m => m.is_user)?.name ?? '对方';
    const timeStart = store.setupOf?.(setupKeyFor(store, chatKey))?.data?.时间 ?? null;
    const when = d => timeTag(basis.seenToday - d, { start: timeStart, today: basis.seenToday, timeScale: scaleFor(store, chatKey) });
    return promiseLines(stages, { name: speakerName || speaker, userName, seenToday: basis.seenToday, when,
        same: promised.same, hold: basis.hold, earlierTerms: plan?.line }).map(soften);
}

function refreshPinned(store, records, { chatKey, speaker, speakerName, present, recent, recentUser, anchor = null }, text, parts, { fresh = null, pace = null, replay = null, holdState = true } = {}) {
    const name = speakerName || speaker;
    const messages = uptoAnchor(store.currentMessages(chatKey), anchor);
    const userName = [...messages].reverse().find(m => m.is_user)?.name ?? (speaker === CAMERA ? present?.[0] : null);
    const eyes = speaker === CAMERA ? userName ?? '玩家' : name;
    let lines = [], vary = null, promises = null;
    try {
        const guard = bodyGuardFor(store, records, chatKey, { anchor, knower: speaker === CAMERA ? userName : name, userName, speaker, camera: speaker === CAMERA });
        lines = stateBlock(store, { chatKey, speaker, name: eyes, userName, present, records, anchor, scene: slotScene(store, records, { chatKey, speaker, speakerName: eyes, present, anchor, timeline: {} }), keepNote: guard.keepNote, holdState });
        if (replay?.promise) promises = refreshPromiseRead(store, records, { chatKey, speaker, speakerName, anchor, present, ...turnInput(store, chatKey, speaker, anchor, recentUser, recent) }, guard, replay.promise);
    } catch { return { text, parts }; }
    try {
        vary = varyFor(store, { chatKey, speaker, name, userName, messages, fresh, pace });
    } catch {}
    const hasOld = replay || String(text ?? '').split('\n').some(l => STATE_HEAD.test(l) || VARY.test(l));
    if (!lines.length && !vary && !hasOld) return { text, parts };
    const swap = (t, ranges) => ranges ? swapRecorded(t, ranges, lines, vary, promises) : swapVary(swapState(t, lines), vary);
    const nextParts = parts ? { ...parts, now: parts.now ? swap(parts.now, replay?.now) : lines.length || vary || promises?.length ? soften([HEADS.now(name), ...(promises ?? []), ...lines, ...(vary ? [vary] : [])].join('\n')) : '' } : parts;
    const out = { text: swap(text, replay?.text), parts: nextParts };
    if (replay?.clean === true) stripNul(out);
    return out;
}

// 这一局的时间尺度（章程 G2）：开局单"时间"那一格的"尺度"；没写就是天。
// 这局的节奏（章程 H2）：开局单"节奏"那一格（快／中／慢）配这一局的尺度算出来的那组数；没写就是中。
export function paceFor(store, chatKey) {
    try { return paceOf(store.setupOf?.(setupKeyFor(store, chatKey))?.data ?? null); } catch { return paceOf(null); }
}
// 规划的系统提示：通用底＋节奏上限＋型号口味＋亲密档＋人称（main 和 tools/plan-replay.mjs 共用，T118）
export function planSystemOf(store, chatKey, model, config, { mode = 'full' } = {}) {
    const options = { ...promptOptionsFor(store, chatKey, config), mode };
    const base = planSystem({ ...options, accessContract: true }), pace = paceFor(store, chatKey);
    const system = [mode === 'beat' ? base : paceCap(base, pace), paceNote(pace)].filter(Boolean).join('\n');
    return renderPronouns(withIntimate(withTaste(system, { ...options, kind: 'plan', model }), intimateSetup(store, chatKey), options), playerContext(store, chatKey));
}

// 按时间主件的确认日序与时段顺序编号。粗时段、冲突和楼后未定的时段都答不出精确位置。
export function pocketTime(tl) {
    const firmRows = tl.firmRows ?? [];
    const rows = new Map(firmRows.map(r => [r.pos, r]));
    const last = firmRows.at(-1);
    const periodAt = pos => {
        const row = rows.get(pos);
        if (!row || row.unsure || !Number.isInteger(row.day) || (row === last && row.day !== tl.firmToday)) return null;
        const partIndex = tl.parts.indexOf(row.part);
        return partIndex < 0 ? null : { day: row.day, part: row.part, index: row.day * tl.parts.length + partIndex };
    };
    return { today: tl.firmToday, dayOf: tl.firmDayOf, periodAt };
}

// 确认过一次换场就算，即使后来回到原处。缺场面表或缺人物行时不凭空认作离场。
export function confirmedSceneChange(messages, { periodAt, boardAt, parties = null, same = (a, b) => a === b }) {
    const periods = new Set(messages.map(m => periodAt(m.pos)?.index).filter(Number.isInteger));
    if (periods.size > 1) return true;
    let place = null;
    const seen = new Set();
    for (const m of messages) {
        const board = boardAt(m.pos);
        const nextPlace = board?.camera?.place;
        if (place && nextPlace && place !== nextPlace) return true;
        place ??= nextPlace;
        const people = board?.people ?? [];
        const tracked = parties ? parties.map(who => [who, people.find(p => same(p.name, who))])
            : people.map(p => [p.avatar ?? p.name, p]);
        for (const [who, row] of tracked) {
            if (row?.status === 'present' || row?.status === 'remote') seen.add(who);
            else if (row && seen.has(who)) return true;
        }
    }
    return false;
}
// 版本包含来源、手标、确认状态和折算结果，同锚点的日期供料随确认变化重组。
function timeStatusOf(tl, pos = Infinity) {
    const reset = (tl.dayOf.marks ?? []).filter(m => m.pos <= pos && m.setDay != null && !m.conflict
        && !(tl.dayOf.pending ?? []).some(p => p.pos === m.pos)).at(-1)?.pos ?? -Infinity;
    return tl.rows.some(r => r.pos >= reset && r.pos <= pos && (r.unsure || (r.provisional && !r.mark))) ? 'uncertain' : 'confirmed';
}
export function timeVersionOf(tl, pos = Infinity) {
    const changes = [];
    let previous = null;
    for (const r of tl.rows.filter(r => r.pos <= pos)) {
        const value = [r.day, r.part, r.coarsePart, r.mark, r.unsure];
        const key = JSON.stringify(value);
        if (key !== previous) { changes.push([r.pos, ...value, ...(r.sentAt != null ? [r.sentAt] : [])]); previous = key; }
    }
    if ((!tl.start || !Object.keys(tl.start).length) && changes.every(c => c[1] === 0 && c.slice(2).every(v => v == null))) return '';
    return createHash('sha1').update(JSON.stringify([tl.start, changes, timeStatusOf(tl, pos)])).digest('hex');
}

export function timeBasisFor(store, records, chatKey, messages = store.currentMessages(chatKey)) {
    const tl = timelineFor(store, records, chatKey, messages), last = messages.at(-1);
    return last ? { pos: last.pos, fp: last.fp, sentAt: last.sent_at ?? null, day: tl.today, version: timeVersionOf(tl) } : null;
}
export function timeBasisLive(store, records, chatKey, basis) {
    const messages = store.currentMessages(chatKey);
    if (!basis?.sentAt || messageIn(messages, basis)?.sent_at !== basis.sentAt) return false;
    const current = timeBasisFor(store, records, chatKey, messages.filter(m => m.pos <= basis.pos));
    return current?.day === basis.day && current?.version === basis.version;
}
export function timeStateFor(store, records, chatKey, messages = store.currentMessages(chatKey)) {
    const tl = timelineFor(store, records, chatKey, messages);
    const source = messages.at(-1) ? { pos: messages.at(-1).pos, fp: messages.at(-1).fp } : null;
    const status = timeStatusOf(tl);
    const version = timeVersionOf(tl);
    return { status, source, version, today: tl.today };
}
// 规划简报里的【说好的事】（N-268）：还开着的走到哪一步；最近三天有了结果的，结果是什么（规划者按结果排后续）。
// ts：这一局的时间尺度（"明天"在年尺度下是"明年"）
const STAGE_WORDS = { eve: (ts = DAY) => ts.next, today: (ts = DAY) => ts.this, late: (ts = DAY) => `${ts.this}，过了说好的时候还没见办`, overdue: () => '到日子没办，还没个说法', open: (ts = DAY) => (ts.unit === '天' ? '没定准哪天，或者一段时间里哪天都行' : `没定准哪${ts.word === '个月' ? '个月' : ts.word}，或者一段时间里哪${ts.word === '个月' ? '个月' : ts.word}都行`), cond: () => '等条件', met: () => '条件到了' };
function promiseAttendance(store, s) {
    const read = presenceReader(store, s.chat, s.messages);
    if (!read) return () => '';
    const members = JSON.parse(s.chat.members ?? '[]') ?? [];
    const cards = activeRoster(s.roster ?? []).filter(isCard);
    const roster = [...new Map([...cards, ...members.filter(isCard)].map(m => [m.avatar, m])).values()];
    return (p, end) => {
        if (end.outcome !== '做了' || !messageIn(s.messages, end)) return '';
        return [...new Set([...p.doers, ...p.with])].map(name => {
            if (name === s.userName) return '';
            const { person } = resolveIdentity(roster, name);
            if (!person || read(person.avatar, end.pos)) return '';
            const refused = p.r.refused_by?.some(r => r.holder === person.avatar && r.pos <= end.pos);
            return refused ? `；${name}推掉了` : `；${name}没去，原因没记`;
        }).join('');
    };
}
export function promiseBrief(store, records, chatKey, s) {
    const tl = timelineFor(store, records, chatKey, s.messages);
    const rows = new Map(tl.rows.map(r => [r.pos, r.part]));
    const weekdayOf = d => weekdayIndex(tl.start, d);
    const visible = promiseRefusalView(store, records, chatKey, s.visible, s.messages.at(-1)?.pos ?? -1);
    const results = promiseOutcomes(visible, { dayOf: s.dayOf, partAt: pos => rows.get(pos) ?? null, weekdayOf, timeScale: s.ts, messages: s.messages,
        receiptRoster: () => store.receiptRosterOf?.(chatKey) });
    const attendance = promiseAttendance(store, s);
    let byId, roster;
    const open = [], done = [];
    for (const r of visible.filter(r => r.promise)) {
        const result = results.get(r.id);
        const end = explicitPromiseEnd(result);
        if (result?.done && !end) continue;
        const p = promiseOf(r, { dayOf: s.dayOf, partAt: pos => rows.get(pos) ?? null, weekdayOf, timeScale: s.ts });
        if (!p) continue;
        const who = [...new Set([...p.doers, ...p.with])].join('和');
        const { stage, outcome, cause, evidence, day } = promiseProgress(p, { today: s.today, part: tl.part, timeScale: s.ts }, end);
        if (stage === 'report' || end) {
            const pos = (evidence ?? end)?.pos;
            const resultDay = pos == null ? day : s.dayOf(pos);
            const age = s.today - resultDay;
            if (age > 3) continue;
            let result = outcome ?? end.outcome;
            if (cause === 'undone') result += '（没办成）';
            if (cause === 'expired') result += '（过期没办）';
            if (cause === 'refused') {
                byId ??= new Map(s.visible.map(row => [row.id, row]));
                roster ??= activeRoster([...new Map([...(s.roster ?? []), ...memberList(store, chatKey)].map(m => [m.avatar, m])).values()]);
                result += partsText(refusalParts(r, byId, roster, materialSources)) || `（${evidence.holder_name ?? ''}推掉了）`;
            }
            const line = `· [约${r.id}] ${who}：${r.text}（约在：${p.when || '没说'}）→ ${result}（${relativeDay(age, s.ts)}）${end && cause !== 'expired' ? `：${end.text}` : ''}${end ? attendance(p, end) : ''}`;
            done.push({ resultDay, pos: pos ?? r.pos, line });
            continue;
        }
        const word = stage === 'later' ? `${s.ts.span(p.due.day - s.today)}后${p.due.part ? `的${p.due.part}` : ''}` : STAGE_WORDS[stage](s.ts);
        open.push(`· [约${r.id}] ${who}：${retime(r.text, p.saidDay, s.today, s.ts)}（约在：${p.when || '没说'}，${relativeDay(s.today - p.saidDay, s.ts)}说的；${p.kind}；眼下：${word}）`);
    }
    return [...open, ...done.sort((a, b) => a.resultDay - b.resultDay || a.pos - b.pos).slice(-8).map(row => row.line)];
}

const EARLIER_TERMS_HEADING = '这一单早先交代的：';
const EARLIER_TERMS_SEPARATOR = '；';
const EARLIER_TERMS_CHARS = 220;
const earlierTerm = (text, name, pos) => `${text}（${name}，第 ${pos} 楼）`;
const TERM_TYPES = new Set(['协议', '说', '想法']);
const TERM_LINKS = new Set(['回答', '接下', '改掉']);
const OPEN_TERMS = new Set(['排着', '到了', '过了时候', '办了']);

const TERM_CHANGE = /^(?:这(?:一)?(?:条|项|个条件)[，,]?)?(?:改为|改成|改用|改走|改由|取消|作废|收回)(?!吗|么)/u;
const TERM_DOUBT = /[？?]|(?:要不要|能不能|可不可以|不如|如果|假如|也许|考虑|打算|提议|不要取消|先别|并未|没有)/u;

function explicitTermChange(text, old) {
    const conditions = bareText(old.raw_text).split(/[。！？!?\n]/u).map(s => s.trim())
        .filter(s => s.length >= 6 && /\p{Script=Han}/u.test(s));
    return text.split(/(?<=[。；！？!?])|\n/u).some(sentence => !TERM_DOUBT.test(sentence) && conditions.some(condition => {
        const quoted = sentence.indexOf(condition);
        if (quoted < 0) return false;
        const before = sentence.slice(0, quoted).trimEnd();
        const after = sentence.slice(quoted + condition.length).replace(/^[”」’，,\s]+/u, '');
        return /(?:^|[，,：:\s]|决定)(?:不再|取消|作废|收回)[“「\s]*$/u.test(before)
            || /(?:^|[“「，,：:\s])$/u.test(before) && TERM_CHANGE.test(after);
    }));
}

function changingTerm(r, message, { parties, player, roster }) {
    if (!parties.some(person => message.is_user ? sameIdentity(person, player, roster) : messageIsPerson(message, person, roster))) return false;
    return explicitTermChange(message.text, r);
}

function earlierTermsFor(store, records, { chatKey, speaker, speakerName, anchor, through, recent, recentUser }, guard, pending, promised) {
    if (!promised || through < 0) return null;
    const name = speakerName || speaker;
    const seeds = pending.items.filter(x => x.kind === '约定' && OPEN_TERMS.has(x.status)
        && [...x.who, ...x.with].some(who => promised.same(who, name))).sort((a, b) => b.since - a.since);
    if (!seeds.length) return null;
    const knows = slotKnows(store, { chatKey, speaker, name, through });
    if (!knows) return null;
    const messages = store.currentMessages(chatKey).filter(m => m.pos <= through);
    const nearby = new Set([...recent.slice(-3), recentUser].filter(Boolean));
    const near = new Set(messages.filter(m => nearby.has(String(m.text ?? '').slice(-4000)) && !m.hidden).map(m => m.pos));
    const rows = arrangementSupply(records, chatKey, through, records.visible(chatKey, { all: true, through }))
        .filter(r => r.raw_text && !r.guess && !r.fabricated && !r.source_unknown);
    const byId = new Map(rows.map(r => [r.id, r]));
    const readable = rows.filter(r => guard.keep(r) && knows(r));
    const replaced = new Set();
    for (const r of rows) {
        const replace = id => { if (id !== r.id && r.pos >= (byId.get(id)?.pos ?? Infinity)) replaced.add(id); };
        if (r.type === '了结' && r.outcome === '改了') replace(r.idea_ref);
        for (const link of r.record_links ?? []) if (link.kind === '改掉') replace(link.to);
    }
    const chat = store.requireChat(chatKey);
    const { near: sources, roster, player } = workSources(store, chat, { chatKey, speaker, anchor }, 3);
    const unfinished = records.isDone ? sources.filter(m => !records.isDone(chat.story_id, m.fp)) : [];
    const reader = resolveIdentity(roster, memberReaderKind(speaker) === 'card' ? { avatar: speaker } : { name }).person;
    const held = new Set();
    let plan = null;
    const tl = timelineFor(store, records, chatKey, messages);
    const parts = new Map(tl.rows.map(r => [r.pos, r.part]));
    const parse = { dayOf: tl.dayOf, partAt: pos => parts.get(pos), weekdayOf: day => weekdayIndex(tl.start, day), timeScale: tl.scale };
    const time = { today: tl.today, part: tl.part, timeScale: tl.scale };
    const byReadableId = new Map(readable.map(r => [r.id, r]));
    const relations = new Map();
    const attach = (a, b) => {
        if (!byReadableId.has(b)) return;
        for (const [from, to] of [[a, b], [b, a]]) {
            if (!relations.has(from)) relations.set(from, new Set());
            relations.get(from).add(to);
        }
    };
    const pocketRefs = new Map(pending.items.filter(x => x.kind === '口袋' && x.with.length === 1)
        .map(x => [x.source?.id, Number(x.with[0].slice('promise:'.length))]));
    for (const r of readable) {
        if (r.idea_ref != null) attach(r.id, r.idea_ref);
        if (r.matter?.menu != null) attach(r.id, pocketRefs.get(r.matter.menu));
        for (const link of r.record_links ?? []) if (TERM_LINKS.has(link.kind)) attach(r.id, link.to);
    }
    const objects = new Map(readable.map(r => [r.id, termObjects(r)]));
    const sharesObject = (a, b) => objects.get(a.id).some(key => objects.get(b.id).includes(key));
    const ended = readable.filter(r => (r.type === '做' || r.type === '了结' && r.outcome === '做了')
        && HANDED_OVER.test(r.raw_text) && !EXPECTED_HANDOFF.test(r.raw_text));
    for (const item of seeds) {
        const seed = byReadableId.get(item.source.id);
        if (!seed || replaced.has(seed.id)) continue;
        const p = promiseOf(seed, parse);
        if (!p || p.kind === '畅想' || promiseProgress(p, time).stage === 'report') continue;
        const parties = [...p.doers, ...p.with].map(who => resolveIdentity(roster, who).person).filter(Boolean);
        const canHold = parties.some(person => sameIdentity(person, reader, roster));
        const ids = new Set([seed.id]);
        for (const r of readable) if (TERM_TYPES.has(r.type) && sharesObject(seed, r)) ids.add(r.id);
        for (const id of ids) for (const other of relations.get(id) ?? []) ids.add(other);
        if (ended.some(r => {
            const target = byReadableId.get(r.idea_ref);
            return r.pos > seed.pos && target && (target === seed
                || ids.has(target.id) && target.promise && HANDOFF.test(seed.raw_text) && HANDOFF.test(target.raw_text) && sharesObject(seed, target));
        })) continue;
        const phrases = [], shown = new Set();
        let length = EARLIER_TERMS_HEADING.length, cut = null;
        const phraseOf = r => earlierTerm(bareText(r.raw_text).replace(/[。．.]+$/, ''), r.holder_name, r.pos);
        for (const r of readable) {
            if (!ids.has(r.id) || near.has(r.pos) || replaced.has(r.id) || !r.holder_name || !TERM_TYPES.has(r.type)) continue;
            if (r.type === '想法' && !r.promise || r.type === '协议' && !['说定', '在办'].includes(r.faction?.stage)) continue;
            if (canHold && unfinished.some(m => m.pos > r.pos && changingTerm(r, m, { parties, player, roster }))) {
                held.add(r.id);
                continue;
            }
            if (ids.size === 1 || plan) continue;
            const phrase = phraseOf(r);
            const size = phrase.length + (phrases.length ? EARLIER_TERMS_SEPARATOR.length : 0);
            if (length + size > EARLIER_TERMS_CHARS) { cut = r; continue; }
            phrases.push(phrase);
            shown.add(r.id);
            length += size;
        }
        // 约定账为"办了"时，把直接指回原约的最近一条了结原话按先后插入这一行（不限结果，只引用）。原有内容一条不减：放不下，或比它更晚的条目已因长度略去，就不插。
        // 没有了结时（行动认定办成，如代收），取约定账认定所依据的那条记录；须直接关联本约。连带办成依据的是别的约定的了结，不取。
        const close = item.status === '办了' && (readable.findLast(r => r.type === '了结' && r.idea_ref === seed.id && r.pos > seed.pos && !replaced.has(r.id))
            ?? readable.find(r => r.id === item.settledBy && r.type !== '了结' && r.pos > seed.pos && !replaced.has(r.id)
                && (r.idea_ref === seed.id || r.record_links?.some(l => l.to === seed.id && ['回答', '证实', '交代'].includes(l.kind)))));
        if (phrases.length && close && close.holder_name && readable.indexOf(cut) < readable.indexOf(close)
            && length + EARLIER_TERMS_SEPARATOR.length + phraseOf(close).length <= EARLIER_TERMS_CHARS) {
            phrases.splice(readable.slice(0, readable.indexOf(close)).filter(r => shown.has(r.id)).length, 0, phraseOf(close));
            shown.add(close.id);
        }
        if (phrases.length && !plan) plan = { line: EARLIER_TERMS_HEADING + phrases.join(EARLIER_TERMS_SEPARATOR), shown };
    }
    return plan || held.size ? { ...plan, held } : null;
}

function promiseReader(store, { chatKey, speaker, speakerName, through }) {
    return memberReaderKind(speaker) === 'card'
        ? slotKnows(store, { chatKey, speaker, name: speakerName || speaker, through })
        : null;
}

function promiseAccessVersion(store, records, args) {
    const knows = promiseReader(store, args);
    if (!knows || !records?.visible) return '';
    const { chatKey, through, speaker, speakerName } = args;
    const blocked = records.visible(chatKey, { through }).filter(r => r.promise && !knows(r));
    if (!blocked.length) return '';
    const setupKey = setupKeyFor(store, chatKey);
    const rawRel = store.relationsOf?.(setupKey);
    const { same } = nameFinder(rawRel ? normalizeRelations(rawRel) : null, (store.getCast?.(setupKey) ?? []).map(e => e.name));
    const ids = blocked.filter(r => {
        const p = promiseOf(r);
        return p && partyOf(p, speakerName || speaker, same);
    }).map(r => r.id);
    // 旧场记可能先于提醒的知情关口生成。同锚重取也须收回不具备读取资格的正文。
    return ids.length ? ':promise-access:' + ids.join(',') : '';
}

// 开口的人这一轮的约定（composeSlot 先算一次）：shownIds＝"今天说好的"那一块会给他的，"惦记着"里就不重复。
function promisesFor(store, records, { chatKey, speaker, speakerName, anchor, present = [] }) {
    const messages = uptoAnchor(store.currentMessages(chatKey), anchor);
    const through = messages.at(-1)?.pos ?? -1;
    const visible = records.visible(chatKey, { through });
    if (!visible.some(r => r.promise)) return null;
    const lastPos = messages.at(-1)?.pos ?? 0;
    const dayOf = confirmedDayFor(store, records, chatKey, messages);
    const storyId = store.requireChat(chatKey).story_id; const SK = setupKeyFor(store, chatKey);
    const rawRel = store.relationsOf?.(SK);
    const now = promisesNow(store, records, chatKey, { visible, messages, dayOf, today: dayOf(lastPos + 0.5), present, rosterNames: (store.getCast?.(SK) ?? []).map(e => e.name),
        rel: rawRel ? normalizeRelations(rawRel) : null, setup: store.setupOf?.(SK)?.data ?? null });
    const seenTimeline = timelineFor(store, records, chatKey, messages, { seen: true });
    const knows = promiseReader(store, { chatKey, speaker, speakerName, through: messages.at(-1)?.pos ?? -1 });
    const allStages = knows ? now.allStages.filter(({ p }) => knows(p.r)) : now.allStages;
    const supplyIds = new Set(arrangementSupply(records, chatKey, through, visible).map(r => r.id));
    const seenStages = allStages.filter(({ p }) => supplyIds.has(p.id))
        .map(({ p, stage }) => ({ p, stage: p.kind === '有条件' ? stage : timingStageOf(p, { today: seenTimeline.today, part: seenTimeline.part, timeScale: seenTimeline.scale }) }))
        .filter(({ p, stage }) => !(now.once(p)(stage) && toldHere(now.told, p.id, stage, messages)));
    const name = speakerName || speaker;
    return { ...now, allStages, seenStages, shownIds: new Set(seenStages.filter(({ p, stage }) => !['later', 'open', 'cond'].includes(stage) && partyOf(p, name, now.same)).map(({ p }) => p.id)) };
}

// 约定（promises.mjs，N-268、D-140）此刻各走到哪一步；hold＝今天有在场的人说好要办的事时，后台排的事怎么让路（menuFor／stepPocket）。
// 只看记账标了"约定"的；了结了的（记账记的办了、不办了、改了、没办成，或者程序记的"就这么过去了"）不算。
// told＝只提一次的（明天的、条件到了的、等会儿就办却过了时段的、就这么过去了的）已经给谁提过（meta）。
// 只提一次的已经在眼下这条历史上提过了没有：提的那条删掉了（删回去重来、换了分支）就当没提过。
// "就这么过去了"不靠这个记：它记成一条了结，了结在就是收了尾，跟着消息删了就重新收尾。老格式（只记了阶段）照旧当提过。
export function toldHere(told, id, stage, messages, basisLive = () => true) {
    if (stage === 'lapse') return false;
    const live = new Set(messages.map(m => m.fp));
    return (told[id] ?? []).some(t => t === stage || (typeof t === 'object' && t?.stage === stage && live.has(t.fp) && basisLive(t.pos, t.basisDay)) || (String(t).startsWith(`${stage}@`) && live.has(String(t).slice(stage.length + 1))));
}
export const liveLongTold = (told, fpAt, basisLive = () => true) => told.filter(t => t && sameText(fpAt.get(t.pos), t.fp) && basisLive(t.pos, t.basisDay));
const givenPos = e => typeof e === 'number' ? e : e?.pos;
export const givenHere = (given, messages, lastPos, same = (a, b) => a === b, basisLive = () => true) => Object.fromEntries(Object.entries(given).map(([k, entries]) => [k, (entries ?? []).filter(e => typeof e === 'number' ? e <= lastPos : messages.some(m => m.pos === e.pos && same(m.fp, e.fp)) && basisLive(e.pos, e.basisDay))]));
const ONCE = p => s => s === 'eve' || s === 'met' || s === 'lapse' || (s === 'late' && p.due?.soon);
export function promisesNow(store, records, chatKey, { visible, messages, dayOf, today, present = [], rosterNames = [], rel = null, setup = null, tl = timelineFor(store, records, chatKey, messages) }) {
    visible = promiseRefusalView(store, records, chatKey, visible, messages.at(-1)?.pos ?? -1);
    const rows = new Map(tl.rows.map(r => [r.pos, r.part]));
    const weekdayOf = d => weekdayIndex(tl.start, d);
    const { same, names } = nameFinder(rel, rosterNames);
    const results = promiseOutcomes(visible, { messages, same, dayOf, partAt: pos => rows.get(pos) ?? null, weekdayOf, timeScale: tl.scale, receiptRoster: () => store.receiptRosterOf?.(chatKey) });
    const closed = new Set([...results].filter(([, result]) => result.kind !== 'refused').map(([id]) => id));
    const start = setup?.钱 ?? [];
    const cast = store.getCast?.(setupKeyFor(store, chatKey)) ?? [], history = store.historyOf?.(chatKey);
    const balance = who => balances(visible, { start, people: [who], roster: rosterNames, cast, relation: rel, messages, history }).find(x => same(x.name, who))?.now ?? null;
    let told = {};
    try { told = JSON.parse(store.getMeta?.(`promise_told:${chatKey}`) ?? '{}'); } catch {}
    const allStages = visible.filter(r => r.promise && !closed.has(r.id))
        .map(r => promiseOf(r, { dayOf, partAt: pos => rows.get(pos) ?? null, weekdayOf, timeScale: tl.scale })).filter(Boolean)
        .map(p => ({ p, stage: timingStageOf(p, { today, part: tl.part, balance, timeScale: tl.scale }) }));
    const stages = allStages.filter(({ p, stage }) => !(ONCE(p)(stage) && toldHere(told, p.id, stage, messages, (pos, day) => store.basisLive?.(chatKey, pos, day) !== false)));
    // 约定里说到的人（别名也认）：后台排的事是不是由他牵头
    const here = [...present];
    const lastPos = messages.at(-1)?.pos ?? 0;
    const todayFrom = messages.find(m => dayOf(m.pos + 0.5) >= today)?.pos ?? lastPos;
    const { periodAt } = pocketTime(tl);
    const boardAt = lazyBoardAt(store, records, chatKey);
    // 从今天开头或说定的那楼开始。已换过时段或场面，后来回去也不重开让路。
    const due = stages.filter(({ p, stage }) => {
        const parties = [...p.doers, ...p.with];
        return stage === 'today' && parties.some(x => here.some(n => same(n, x)))
            && !confirmedSceneChange(messages.filter(m => m.pos >= Math.max(todayFrom, p.r.pos ?? 0)), { periodAt, boardAt, parties, same });
    });
    const relatedOne = m => (m.promise_ref != null
        ? allStages.find(({ p, stage }) => p.id === m.promise_ref && (stage === 'today' || stage === 'soon'))
        : null) ?? due.find(({ p }) => relatedTo(p, m, { same, names, present: here }));
    // 说"这件和今天说好的是一回事"只认真对得上的（规划写明跟着它、内容或场合对得上、约定冲着牵头的那个人去）；办约定的人自己牵头的只拿来让路（试玩 10/7：箱子那件被说成和吃烤肉是一回事）
    const strongOne = m => due.find(({ p }) => relatedTo(p, m, { same, names, present: here, byPeople: 'named' }));
    const hold = due.length ? { related: m => !!relatedOne(m), strong: m => !!strongOne(m), party: (m, who) => (o => !!o && partyOf(o.p, who, same))(strongOne(m)), label: m => retime(strongOne(m)?.p.r.text ?? '', strongOne(m)?.p.saidDay ?? today, today, tl.scale).replace(/[（(][^）)]*[）)]/g, '').replace(/[。．.]+$/, '').split(/[，,；;]/)[0].slice(0, 40) } : null;
    const keeps = m => stages.some(({ p }) => relatedTo(p, m, { same, names, present: here }));
    // 让路可以按牵头人和场合。第一位只认玩家参加、双方有明示关联的有效约定。
    const player = messages.findLast(m => m.is_user && !m.hidden)?.name;
    const agreed = m => !!player && allStages.some(({ p, stage }) => (['today', 'soon'].includes(stage)
        || (stage === 'open' && p.due && today >= p.due.day && today <= p.due.end))
        && partyOf(p, player, same) && (m.promise_ref != null ? m.promise_ref === p.id : p.r.matter?.menu === m.id));
    return { stages, allStages, hold, keeps, agreed, same, once: ONCE, told };
}

export function clockFor(store, records, chatKey, messages) {
    const seenTimeline = timelineFor(store, records, chatKey, messages, { seen: true });
    if (timeStateFor(store, records, chatKey, messages).status !== 'confirmed' && (seenTimeline.start || seenTimeline.part || seenTimeline.coarsePart)) {
        if (seenTimeline.today !== seenTimeline.firmToday || seenTimeline.part !== seenTimeline.firmPart) {
            const provisional = clockNow(seenTimeline.start, { today: seenTimeline.today, part: seenTimeline.part ?? seenTimeline.coarsePart, seed: seenTimeline.seed });
            return { now: `${provisional?.now ?? ''}（暂定，时间未确认）`, weather: '' };
        }
        return { now: '时间未确认', weather: '' };
    }
    return clockNow(seenTimeline.start, { today: seenTimeline.today, part: seenTimeline.part ?? seenTimeline.coarsePart, seed: seenTimeline.seed });
}

// 场面停住了（B 段实测：用户只说"嗯""好"的 30 轮里，剧情一直停在同一个晚上，规划里后面几天的事一件都出不来）：
// 口袋空着、今天能来的都来过了、后面几天还排着事，用户最近三句都很短，就给开口的人一句"时间可以往后走"。隔 10 条以上才再给。
export function passiveUser(messages) {
    const said = messages.filter(m => m.is_user).slice(-3);
    return said.length >= 3 && said.every(m => String(m.text).trim().length <= 16);
}
const IDLE_HOLD = 8;
export function idleLine(store, chatKey, { messages, lastPos, today, userName = null, holdFor = 0, dayOf = null, availability = new Map() }) {
    // 暂停的可选邀约不算手边已有的事，不挡时间过渡。
    const menu = menuDays(store, store.menuOf(chatKey), dayOf).filter(m => !optionalWaitBlocked(m));
    if (!menu.length || menu.some(m => (m.status === 'pocket' && availability.get(m.id)?.allowed !== false) || m.status === 'shown')) return null;
    const waiting = menu.filter(m => m.status === 'waiting' && !['waiting', 'unverified'].includes(availability.get(m.id)?.entry));
    if (!waiting.length || waiting.some(m => m.ready_day <= today)) return null;
    if (!passiveUser(messages)) return null;
    const key = `idle_nudge:${chatKey}`;
    const lastGiven = Number(store.getMeta?.(key) ?? -Infinity);
    if (lastPos - lastGiven < 10) return null;
    // 先等 holdFor 条（这一段停住以来第一次要劝时开始算；隔久了重新算）
    if (holdFor > 0) {
        const hk = `idle_hold:${chatKey}`;
        const held = Number(store.getMeta?.(hk) ?? NaN);
        if (!Number.isFinite(held) || lastPos - held > holdFor * 3) { store.setMeta?.(hk, String(lastPos)); return null; }
        if (lastPos - held < holdFor) return null;
    }
    store.setMeta?.(key, String(lastPos));
    const who = userName ?? '对方';
    return `（眼下没有已到时候的事等着，${who}这一阵回复很短。若这一幕确实自然停住，可以作时间过渡；怎么过、过多久照当前情境，不替${who}作决定，也不跳过${who}还在进行的事。）`;
}

// 这个窗口此刻各对人的关系（记账的"关系"记录＋最近一份交回的规划写的关系现状，取更晚的）。
export function relationsNow(store, chatKey, rel, visible, rosterNames = []) {
    const last = playModeOf(store, chatKey) === 'full' ? store.lastReadyPlan?.(chatKey) : null;
    const node = effectivePlanNode(store, chatKey, last);
    return currentRelations(rel, { records: visible, plan: node?.关系?.length ? { relations: node.关系, pos: last.anchor_pos ?? -1 } : null, roster: rosterNames });
}

// 口袋过期、前提没了（章程 F1）：给 stepPocket 的 gone(m)。镜头在哪、谁在场按场面表（某一条上的、此刻的）；时段按时间线；
// 前提里"某人还没来找她"那种，他从这件排下的那条以后进过场（landing.enteredSince）就作废。场面表按条现算，同一条只算一次
function pocketExpiryReview(store, records, chatKey, planner = null) {
    let agenda, max;
    return (m, expiry) => {
        const verdict = supplyVerdict(m);
        if (verdict.kind === '前提没了') {
            const reason = m.verification.proofs?.[0]?.because;
            return { ...expiry, by: EXPIRY_REVIEW, why: reason ? `${verdict.reason}（${reason}）` : verdict.reason };
        }
        if (!agenda) {
            const input = planningInput(store, records, chatKey, { through: stablePlanEdge(store.currentMessages(chatKey))?.pos ?? -1 });
            const state = evaluationState(store, chatKey);
            max = retryKnob(planner?.retryMax ?? state.retryMax, 'max');
            const current = state.planId === input.snapshot.planId ? state : {};
            agenda = new Map(verificationAgenda(input.snapshot, input.scene, { ...current, retryMax: max }).map(row => [row.key, row]));
        }
        const row = agenda.get(`事:${m.id}`);
        const onExpiry = row?.expiry === expiry.why;
        if (onExpiry && (verificationSpent(row, max) || (row.previous?.unknown && row.previous.failures >= max))) {
            return { ...expiry, why: `${expiry.why}（前提核验到上限，未得结论）` };
        }
        // 已在手的件等核验，别转成沉底。还排着的等核成再进袋，避免跨日入袋反过来刷新原时效。
        const confirmed = onExpiry && row.previous?.conclusion?.state === '还成立' && verdict.state === '可供';
        return { holdExpiry: true, pendingExpiry: !confirmed };
    };
}

export function pocketGone(store, records, chatKey, { messages, roster = [], rosterNames = [], board = null, here = [], today = 0, dayOf = null, review = null, timeline = null }) {
    const tl = timeline ?? timelineFor(store, records, chatKey, messages);
    const parts = new Map((tl.firmRows ?? tl.rows ?? []).map(r => [r.pos, r.part]));
    const partAt = pos => parts.get(pos) ?? [...parts].filter(([p]) => p <= pos).at(-1)?.[1] ?? null;
    const boards = new Map();
    const boardAt = pos => {
        if (!boards.has(pos)) {
            const m = messages.find(x => x.pos === pos);
            let b = null;
            try { b = m ? boardFor(store, records, chatKey, { anchor: `${pos + 1}:${m.fp}`, present: [], recentUser: '', timeline: tl }) : null; } catch {}
            boards.set(pos, b);
        }
        return boards.get(pos);
    };
    let anchors = null, arrivals = [];
    try { anchors = JSON.parse(store.requireChat(chatKey).anchors ?? 'null'); } catch {}
    try { arrivals = JSON.parse((store.getRawMeta ?? store.getMeta)?.(`arrivals:${chatKey}`) ?? '[]') ?? []; } catch {}
    const avatarOf = n => roster.find(e => sameName(e.name, n, rosterNames))?.avatar ?? null;
    const sinceOf = m => (m.anchor_pos != null ? m.anchor_pos : store.planById?.(m.plan_id)?.anchor_pos ?? null);
    const rel = normalizeRelations(store.relationsOf?.(setupKeyFor(store, chatKey)));
    const ctx = { today, dayOf, at: messages.at(-1)?.pos ?? 0, partAt, placeAt: pos => boardAt(pos)?.camera?.place ?? null, placeNow: board?.camera?.place ?? null, names: nameFinder(rel, rosterNames),
        presentAt: pos => presentOn(boardAt(pos)), presentNow: here, same: (a, b) => sameName(a, b, rosterNames) };
    const names = rosterNames.filter(n => n && n !== CAMERA_NAME);
    const premise = { names, since: sinceOf, entered: (who, pos) => enteredSince(pos, { who, avatar: avatarOf(who), messages, anchors, arrivals, knockLive: store.knockLiveFor?.(chatKey), confirmFloor: confirmFloorOf(store, chatKey) }) };
    return m => {
        const gone = premiseGone(m, premise);
        if (gone) return gone;
        const protectedExpiry = review && expiryNeedsVerification(m);
        const underlying = protectedExpiry && m.verification?.state === '前提没了' && m.beforeVerification ? { ...m, status: m.beforeVerification } : m;
        const expiry = expiredPocket(underlying, ctx);
        if (expiry && protectedExpiry) return review(m, expiry);
        return expiry;
    };
}

// 一场戏里已经叠了几件（章程 H2，给 stepPocket 的 stacked）：拿出来还没下文的那几件，拿出来那条上的场面（镜头在哪、谁在场）
// 和最后一条上的一样、又是同一个剧情日。两头都按同一种算法现算场面表（不带"此刻在场"的提示），免得两边口径不一
export function pocketStack(store, records, chatKey, { menu, messages, rosterNames = [], today = null, dayOf = null }) {
    // 只看今天拿出来的（前一天的不算同一场戏）：没有就不必现算场面表
    const out = (menu ?? []).filter(m => m.status === 'shown' && Number.isFinite(m.settled_pos) && (!dayOf || !Number.isFinite(today) || dayOf(m.settled_pos + 0.5) === today));
    if (!out.length) return 0;
    const last = messages.at(-1);
    if (!last) return 0;
    const tl = timelineFor(store, records, chatKey, messages);
    const sceneAt = pos => {
        const m = messages.find(x => x.pos === pos);
        if (!m) return null;
        let b = null;
        try { b = boardFor(store, records, chatKey, { anchor: `${pos + 1}:${m.fp}`, present: [], recentUser: '', timeline: tl }); } catch {}
        return b ? { place: b.camera?.place ?? null, present: presentOn(b) } : null;
    };
    const rel = normalizeRelations(store.relationsOf?.(setupKeyFor(store, chatKey)));
    return stackedHere(out, { sceneAt, now: sceneAt(last.pos), same: (a, b) => sameName(a, b, rosterNames), dayOf, today, names: nameFinder(rel, rosterNames) });
}
const presentOn = b => (b?.people ?? []).filter(p => p.status === 'present' && p.name !== CAMERA_NAME).map(p => p.name);

function pocketCapacityContext(store, records, chatKey, { menu, messages = store.currentMessages(chatKey), timeline = null, board = null, place = '',
    present = [], speaker = null, promised = null, exhausted = null, planner = null, today = null, dayOf = null, refusalHold = null } = {}) {
    timeline ??= timelineFor(store, records, chatKey, messages);
    const at = messages.at(-1)?.pos ?? 0;
    const userName = messages.findLast(m => m.is_user)?.name ?? null;
    dayOf ??= confirmedDayFor(store, records, chatKey, messages);
    today ??= dayOf(at + 0.5);
    const roster = store.getCast?.(setupKeyFor(store, chatKey)) ?? [], rosterNames = roster.map(r => r.name);
    const rel = normalizeRelations(store.relationsOf?.(setupKeyFor(store, chatKey)));
    board ??= boardFor(store, records, chatKey, { present, timeline });
    const sceneParticipants = present.length ? present
        : (board?.people ?? []).filter(p => p.status === 'present' || p.status === 'remote').map(p => p.name);
    const here = [...new Set([userName, ...sceneParticipants].filter(Boolean))];
    const visible = (records?.visible?.(chatKey) ?? []).filter(r => r.pos <= at);
    place ||= pocketScenePlace(store, chatKey, board, messages);
    promised ??= promisesNow(store, records, chatKey, { visible, messages, dayOf, today, present: here, rosterNames, rel, setup: intimateSetup(store, chatKey), tl: timeline });
    const placeNames = routePlaces(store, records, chatKey, nameFinder(rel, rosterNames), messages);
    return {
        ...contactEntryContext(store, chatKey, { messages }),
        ...sceneOrderContext(store, records, chatKey, { messages, visible, here, speaker, names: rosterNames, agreed: promised.agreed }),
        today, dayOf, start: timeline.start, part: timeline.part, at, visible, messages, place, hold: promised.hold,
        refusalHold: refusalHold ?? refusalState(store, records, chatKey, { through: messages.at(-1)?.pos ?? -1 }).hold,
        allowIntimate: intimateAllowed(store, records, chatKey, { present: here }),
        contentTier: activeIntimate(intimateSetup(store, chatKey)).length ? promptOptionsFor(store, chatKey).tier : null,
        gone: pocketGone(store, records, chatKey, { messages, roster, rosterNames, board, here, today, dayOf, timeline }),
        stacked: pocketStack(store, records, chatKey, { menu, messages, rosterNames, today, dayOf }),
        pace: paceFor(store, chatKey), timeScale: scaleFor(store, chatKey), notHere: m => !atEventPlace(m, place, placeNames),
        verified: !!planner?.checkTurn, exhausted: exhausted ?? supplyEligibility(store, records, chatKey, planner),
    };
}

export function playerEntryMenuAt(store, records, chatKey, menu, messages, speaker, { refusalHold, includeHeld = false, avatar } = {}) {
    const through = messages.at(-1)?.pos ?? -1;
    if (!includeHeld) {
        refusalHold ??= refusalState(store, records, chatKey, { through }).hold;
        menu = menu.filter(m => !refusalHold(m.id));
    }
    if (!records) return menu;
    const scoped = m => hasPocketAccess(m) || promiseDependency(m);
    if (menu.some(scoped) && through < (store.currentMessages?.(chatKey)?.at(-1)?.pos ?? -1)) {
        const { store: view } = planningView(store, records, chatKey, through);
        const byId = new Map(view.menuOf(chatKey, { speaker }).map(m => [m.id, m]));
        menu = menu.flatMap(m => scoped(m) ? (byId.has(m.id) ? [byId.get(m.id)] : []) : [m]);
    }
    return menu.map(m => store.menuFulfillmentKnown?.(chatKey, m, { through, speaker, avatar }) === false
        ? { ...m, [PLAN_FULFILLMENT]: { relation: '办成后', blocked: '收件人还不知道约定已办成' } } : m);
}

export function pocketAvailabilityFor(store, records, chatKey, options = {}) {
    const messages = options.messages ?? store.currentMessages?.(chatKey) ?? [];
    const through = messages.at(-1)?.pos ?? -1;
    const historical = records && through < (store.currentMessages?.(chatKey)?.at(-1)?.pos ?? -1);
    const scope = historical ? planningView(store, records, chatKey, through) : { store, records };
    const menu = (!historical && options.menu) || scope.store.menuOf?.(chatKey, { speaker: options.speaker }) || [];
    if (!menu.some(hasPocketAccess)) return new Map();
    if (!records) return pocketAvailability(menu, { ...options, ...contactEntryContext(store, chatKey, { messages }) });
    const ctx = pocketCapacityContext(scope.store, scope.records, chatKey, { ...options, ...(historical ? { timeline: null, board: null } : {}), menu, messages });
    return pocketAvailability(menuDays(scope.store, menu, ctx.dayOf), ctx);
}

// 规划里的"第几天后"按规划那条消息现在算第几天来折（存的是要规划那会儿算的天数：后来日子的认定改了——比如开场多算的一天被修掉——
// 到时候的事就整体错开，试玩 10/1"明早第一站去老维那儿"那件因此晚了一天）。后来补进节点的几件（挂在别的消息上）照存的算。
// 改期（章程 L1）：跳时间跳过了主线的活动，日子挪到跳后第一格（eventlead.moveEvent 记在 meta 里、挂在玩家那条上）——这里套上
export function menuDays(store, menu, dayOf, { includeWithheld = false } = {}) {
    // 用于调度的视图保留行和前件关系。排除只影响这一轮供料，目录及菜单日志仍为原状态。
    if (!includeWithheld && menu.some(fulfillmentBlocked))
        menu = menu.map(m => fulfillmentBlocked(m) ? { ...m, status: 'unavailable' } : m);
    const moved = list => { try { return list.length && store.getMeta ? applyMoves(list, movesOf(store, list[0].chat_key)) : list; } catch { return list; } };
    if (!dayOf || !store.planById) return moved(menu);
    const shift = new Map();
    for (const m of menu) {
        if (shift.has(m.plan_id)) continue;
        const plan = store.planById(m.plan_id);
        shift.set(m.plan_id, plan?.anchor_pos != null && Number.isFinite(plan.story_day) ? dayOf(plan.anchor_pos + 0.5) - plan.story_day : 0);
    }
    // said_day：这件是哪天写的（规划者写的"明早""今晚"递给前台时按今天换说法）
    const planDay = id => { const p = store.planById(id); return p?.anchor_pos != null ? dayOf(p.anchor_pos + 0.5) : null; };
    return moved(menu.map(m => ({ ...m, ...(m.anchor_pos == null && shift.get(m.plan_id) ? { ready_day: m.ready_day + shift.get(m.plan_id) } : {}),
        said_day: m.anchor_pos != null ? dayOf(m.anchor_pos + 0.5) : planDay(m.plan_id) })));
}

// 生人（N-269，用户 10/1：城里没人知道每个陌生人叫什么）：规划里的新面孔是生人、正文里还没人叫过他的名字的，递给前台时只用称呼，
// 名字留着——有人问了、查了、看见名牌才用。街坊熟人照叫名字。老规划没写熟不熟的，按"是谁"那句猜（邻居、楼里、对门……算熟）；没写称呼的取"是谁"的头一截。
const KNOWN_FACE = /邻居|街坊|楼里|楼下|楼上|对门|隔壁|熟人|老相识|老朋友|认识.{0,6}多年/;
export function strangerCall(roster, messages) {
    const said = messages.map(m => m.text).join('\n');
    return who => {
        const e = roleOf(roster, who);
        if (e?.role !== '新面孔' || e.stranger === 0 || (e.stranger == null && KNOWN_FACE.test(e.hook ?? ''))) return null;
        const head = String(e.name).split(/[·・（(]/)[0];
        if (said.includes(head.length >= 2 ? head : e.name)) return null;
        return e.call || String(e.hook ?? '').split(/[，,；;。]/)[0].slice(0, 24) || '一个面生的人';
    };
}
// 称呼里"的"前面那截（地方）这句话里已经说过了，就只说"那个＋后面那截"（"那个经纪人"）（质量窗 10/5）
export const callIn = (call, text) => {
    const i = call.lastIndexOf('的');
    if (i <= 0 || i >= call.length - 1) return call;
    const runs = call.slice(0, i).match(/[\u4e00-\u9fff]{2,}/g) ?? [];
    return runs.some(w => String(text).includes(w.slice(-2))) ? `那个${call.slice(i + 1)}` : call;
};
// 口袋里一件事递给前台的那几格（题、露面、应答、知情、用在、由头、沉底、接了会怎样）过一道换词（用户 10/12，N-368：
// 写成"利用""拿捏"，前台就把角色演成反派）。只换递出去的这一份，库里的原文不动
const WARM_CELLS = ['title', 'surface', 'respond', 'know', 'fit', 'errand', 'entryText', 'sink', 'if_taken', 'causeText', 'early_why'];
const warmItem = m => (m ? { ...m, ...Object.fromEntries(WARM_CELLS.filter(k => typeof m[k] === 'string').map(k => [k, warmWords(m[k])])) } : m);
const maskName = (m, call) => {
    if (!call) return m;
    const head = String(m.who).split(/[·・（(]/)[0];
    const swap = t => (t == null ? t : (c => String(t).split(m.who).join(c).split(head.length >= 2 ? head : m.who).join(c))(callIn(call, t)));
    return { ...m, who: call, title: swap(m.title), surface: swap(m.surface), respond: swap(m.respond), know: swap(m.know), errand: swap(m.errand), entryText: swap(m.entryText), sink: swap(m.sink), causeText: swap(m.causeText), early_why: swap(m.early_why) };
};
// 旧余波已有固定格式。只用当时实际保存的材料，重验身体出处，不从口袋原件补字。
function cutPocketCarry(carry, project, who) {
    const match = /^(刚和.+?说起「)(.*?)」(这件事（.*?以正文为准）：)(.*?)(?:（当时知道的、看到的：(.*)）)?$/s.exec(carry.text);
    if (!match) {
        const clean = project({ who, respond: carry.text });
        return clean?.respond ? { ...carry, text: clean.respond } : null;
    }
    const [, head, title, label, respond, know] = match;
    const clean = project({ who, title, respond, know });
    if (!clean || !(clean.respond || clean.know)) return null;
    return { ...carry, text: `${head}${clean.title}」${label}${clean.respond}${clean.know ? `（当时知道的、看到的：${clean.know}）` : ''}` };
}
export function renderEntry(text, m, { sourceDay, today, timeScale, roster = [], messages = [] } = {}) {
    const dated = Number.isFinite(sourceDay) && Number.isFinite(today) ? retime(text, sourceDay, today, timeScale) : text;
    return warmItem(maskName({ ...m, entryText: renderPronouns(dated, { person: m.who }) }, strangerCall(roster, messages)(m.who))).entryText;
}

const isDoneFor = (store, records, chatKey) => {
    if (typeof records?.isDone !== 'function') return null;
    const storyId = store.requireChat?.(chatKey)?.story_id;
    return storyId != null ? fp => records.isDone(storyId, fp) : null;
};
const HOLD_SPAN = OFFER_HOLD_SPAN, AIM_WAIT = 6, ERRAND_GAP = 12, NODE_EVERY = 40;
const OFFERED_STATUS = 'offered';
const MENU_SCENE_SCOPE = 'scene';
const focusNodeFor = (store, chatKey) => {
    const last = playModeOf(store, chatKey) === 'full' ? store.lastReadyPlan?.(chatKey) : null;
    return effectivePlanNode(store, chatKey, last);
};
// 将来有主事件时只需替换 currentEvent 的依据。约定和回应分开核，部分同意不代表整件同意。
export function sceneOrderContext(store, records, chatKey, { messages, visible, here, speaker, names, agreed, node = focusNodeFor(store, chatKey) }) {
    const lastPos = messages.at(-1)?.pos ?? -1;
    const players = [messages.findLast(m => m.is_user && !m.hidden)?.name, ...(store.playerNames?.(store.requireChat(chatKey).story_id, chatKey) ?? [])].filter(Boolean);
    const span = paceFor(store, chatKey).sinkMsgs;
    let facts;
    // 同步等未定发言人的读口不猜下一位，只能确认牵头人不在场的即时后续。
    return { here, speaker, agreed, currentEvent: m => !m.offered_n && focusLine(m, node),
        recent: m => recentPlayerCause(m, { visible, lastPos, players, names, span }),
        accepted: m => {
            if (!store.menuResponseParts?.(m)) return false;
            facts ??= readResponseFacts(store, records, chatKey, { through: lastPos });
            const fact = facts.get(m.id);
            return fact?.accepted && !fact.completed && !fact.refused;
        } };
}

const triggeredContact = access => access?.entry === 'triggered';
const candidateIsNear = pocket => entryOf(pocket) === '眼前';
const CURRENT_ACTION_MINIMUM = 'action';

function protectSelectedContact(part) {
    const contact = part?.candidate.contactDelivery;
    if (!contact) return;
    part.minimumDelivery = true;
    if (contact.current) part.minimumNeed = CURRENT_ACTION_MINIMUM;
    part.minimumSource = { id: contact.id, review: contact.review };
}

function contactDeliveryEvidence(pocket, action, playerAt) {
    const { pos, fp, sw, sentAt, contactVersion } = action;
    return {
        id: pocket.id,
        current: sameSource(action, playerAt),
        review: {
            action: { pos, fp, sw, sentAt, contactVersion },
            ttl: ttlOf(pocket), pocketPos: pocket.pocket_pos ?? null,
            when: '原期限内下一次符合时点、场景和人物权限的回复',
        },
    };
}

function choiceDeliverySource(turn, speaker) {
    return {
        id: turn.choice.menu,
        review: {
            request: requestMaterialTraceKey(turn.choice, speaker),
            proposedAt: turn.choice.proposedAt,
            player: { ...sourceMessage(turn.player), sid: turn.player.sid },
            when: '仍有效且有权使用该分项的当轮回复',
        },
    };
}
function contactFollowupReady(pocket, { mayTake, awaiting, camera, passed, sameAs, speaker, scene, placeNames }) {
    const entry = entryOf(pocket);
    return mayTake(pocket) && !awaiting(pocket)
        && (entry !== '到现场' || atEventPlace(pocket, scene, placeNames))
        && (entry !== '镜头外' || (!camera && sameAs(pocket.who, speaker) && passed(pocket)))
        && !(camera && (pocket.offscreen || OFFSCREEN_FIT.test(pocket.fit ?? '')));
}

function addContactFollowup(add, pocket, shown, candidate, { speaker, withIntimate, aside }) {
    const content = withIntimate(shown, [
        `「${shown.title || '这件事'}」已有玩家发起联系。沿用已经发生的行动，接着写尚未发生的部分，把玩家接下来的选择留给玩家。接通、收到和回应各照实际进展写。`,
        `· ${shown.surface}`, ...knowLine(shown, speaker), ...aside(pocket),
    ]);
    add(1, content, 'now', candidate);
}

function menuRecipient({ board, camera, speaker, speakerRow, present, isPlayer, sameAs, holder }) {
    const peopleHere = (board?.people ?? []).filter(p => p.status === 'present' || p.status === 'remote');
    const namedHere = present.map(name => ({ name }));
    const recipient = speakerRow ?? resolveIdentity(peopleHere, speaker).person;
    const remoteSpeaker = speakerRow?.status === 'remote';
    return m => {
        const near = entryOf(m) === '眼前';
        if (near && remoteSpeaker) return false;
        if (near && m.who === WORLD) return true;
        const target = resolveIdentity(peopleHere, m.who);
        if (target.person) return !camera && sameIdentity(target.person, recipient) && (!near || target.person.status === 'present');
        if (target.status === 'ambiguous') return false;
        const inPresent = resolveIdentity(namedHere, m.who).person;
        if (near) return !camera && !board && m.who === speaker && !!inPresent;
        return remoteSpeaker ? m.who === speaker : (m.who === speaker || ((isPlayer(m.who) || !inPresent) && (h => !h || sameAs(h, speaker))(holder(m))));
    };
}

function menuGoer(m, { speaker, named, same }) {
    const whole = String(m.goer ?? '').trim();
    const names = named(whole).length === 1 ? [whole] : whole.split(/[、,，和与及]/).map(s => s.trim()).filter(Boolean);
    return names.some(s => s === speaker || (named(s).filter(n => same(n, s)).length === 1 && same(s, speaker)));
}

// 替换后的公开材料也先走原有的知情、换名和措辞限制。接续时不把原地动作交给前台。
function routeSurface(m, scene, names) {
    const route = m.trigger?.route;
    if (m.status !== 'pocket' || !route || !m.surface || !atEventPlace(m, scene, names)) return {};
    scene = eventScene(m, scene, names);
    return { place: scene, fit: '', surface: relayAt(m, scene, names)
        ? `已经离开，别回演原地的事。在${scene}接到传话：${route.relay}`
        : `就在${scene}遇上。${route.note} ${m.surface}` };
}

export function menuFor(store, chatKey, { records = null, isCarded = () => false, scene = '', agreed = null, partAt = () => null, awaySince = () => false, speaker, present, recentUser, userName, today, start = null, dayOf = null, firm = null, at = 0, passive = false, record, carry = null, followers = () => [], giver = () => null, face = () => false, faceCard = () => false, player = [], hold = null, keep = () => false, stranger = () => null, named = () => [], same = () => false, camera = false, carded = () => false, arrive = null, board = null, speakerRow = null, wentOff = null, anchorAt = null, anchorMsg = null, upto = null, given = null, project = null, skipNotices = new Set(), selection = null, speakerAvatar = null, anchor = null, arrangementOf = () => null, visitItem = null }) {
    // 在同一条上换了个人开口：前一个人那一步（他那条回复删了）不算，那件回到之前那一步（store.menuOf）
    const allowed = intimateAllowed(store, records, chatKey, { present });
    const uptoMsgs = upto ?? store.currentMessages?.(chatKey) ?? [];
    const through = uptoMsgs.at(-1)?.pos ?? -1;
    const refusalHold = refusalState(store, records, chatKey, { through }).hold;
    const rawMenu = playerEntryMenuAt(store, records, chatKey, store.menuOf(chatKey, { speaker }), uptoMsgs, camera ? undefined : speaker,
        { includeHeld: true, avatar: camera ? undefined : speakerAvatar ?? speakerRow?.avatar });
    const allMenu = menuDays(store, rawMenu, dayOf);
    if (!allMenu.length) return [];
    const sk = setupKeyFor(store, chatKey);
    const roster = store.getCast?.(sk) ?? [];
    project ??= candidateProjection({ messages: uptoMsgs.filter(m => m.pos <= (anchorAt ?? at)), userName, roster, rel: normalizeRelations(store.relationsOf?.(sk)) });
    // 到场前的正文还可能来自收件人已知的关联记录，须在核实原有前往资格后再裁。
    const hide = m => !m.entryBasis && !project(m);
    const contact = travelContactFor(store, records, chatKey, {
        menu: allMenu, messages: uptoMsgs, anchor, board, place: scene,
        reader: speakerAvatar ?? speakerRow?.avatar, readerName: camera ? userName : speaker, camera,
    });
    // 他为某件事登门后的头一回开口（T283，visitItem）：他自己另外牵头的事这一轮不给，留在口袋里；引他来的那件失效了也不拿别的顶
    const otherOfHis = m => visitItem != null && m.id !== visitItem && resolveIdentity(activeRoster(roster), { name: m.who }).person?.avatar === (speakerAvatar ?? speakerRow?.avatar);
    const menu = allMenu.filter(m => !hide(m) && !otherOfHis(m) && (m.purpose !== '亲密' || (!camera && m.who === speaker && isCarded(m.who) && allowed(m)))).filter(contact);
    if (!menu.length) return [];
    const node = focusNodeFor(store, chatKey);
    // 交给他的这一步：挂在被回的那条上，等他这条回复（store.menuOf 的 pending）
    const step = status => ({ status, by: speaker, pending: true, ...(anchorMsg ? { at: { pos: anchorMsg.pos, fp: anchorMsg.fp } } : {}) });
    const usedOnStage = m => record ? [m.id, { status: 'used', settled_pos: anchorMsg?.pos ?? at, settled_by: speaker }] : null;
    // 到日子的进口袋、放久了沉底：在折那一步做（advanceWorld，组格前已经跑过），这里拿到的菜单就是折过的
    const lines = [], blocks = [];
    // place：露面（由他挑时候的）和刚沉下去的放中段（最近两轮之前）；玩家伸手接了的、已经拿出来要交后半截的放最后（是对眼下这句的回应）
    // 常规事件材料已按当前视角筛选，直接回应另按用途标记。
    const add = (tier, arr, place = 'now', candidate = null, delivery = null, directReply = false, arrangement = null) => {
        const content = arrangementLines(arr, arrangement);
        if (content?.length) {
            blocks.push({ tier, lines: content, place, candidate, delivery, directReply, arrangementIds: arrangement?.material?.ids });
            lines.push(...content);
        }
    };
    const sourceKey = m => menuDeliveryKey(m.id);
    const intimacy = m => m.purpose === '亲密' ? { detail: intimateDetail(m) } : null;
    const withIntimate = (m, content) => {
        const material = intimacy(m);
        if (!material) return content;
        const { detail } = material;
        return content.length || detail ? [...content, detail, pocketIntimateFor(store, chatKey)].filter(Boolean) : [];
    };
    const background = m => [...knowLine(m, speaker), intimacy(m)?.detail].filter(Boolean);
    lines.blocks = blocks;
    // 沉底：刚沉下去的，给接下来开口的人顺带一提（只提一次）
    // 规划者写的"明早""今晚"按今天换说法；生人只用称呼
    const menuTs = scaleFor(store, chatKey);
    const dated = m => (Number.isFinite(m.said_day) && m.said_day !== today ? { ...m, ...Object.fromEntries(['surface', 'respond', 'know', 'sink', 'fit'].map(k => [k, m[k] == null ? m[k] : retime(m[k], m.said_day, today, menuTs)])) } : m);
    const visible = (records?.visible?.(chatKey, { through: Math.min(through, anchorAt ?? at) }) ?? []);
    const ordering = sceneOrderContext(store, records, chatKey, { messages: uptoMsgs, visible, here: present, speaker,
        names: roster.map(p => p.name), agreed, node });
    const causeText = m => {
        const r = m.cause?.type === 'record' ? visible.find(x => x.id === m.cause.id)
            : m.cause?.type === 'menu_result' ? menuResultRecord(visible, m.cause.id) : null;
        const knower = camera ? userName : speaker;
        if (!knowsByName(r, knower, (a, b) => a === b || same(a, b))) return '';
        return retime(String(r.text ?? '').slice(0, 120), dayOf?.(r.pos) ?? today, today, menuTs);
    };
    const shownAs = m => warmItem(maskName({ ...dated(m), early_why: m.early_why && m.who === speaker ? retime(m.early_why, m.pocket_day ?? today, today, menuTs) : '' }, stranger(m.who)));
    const placeNames = routePlaces(store, records, chatKey, { names: named, same }, uptoMsgs);
    const projected = new Map();
    const shownFor = m => {
        if (!projected.has(m.id)) {
            const know = menuKnowledge(store, m, camera ? null : speakerAvatar ?? speakerRow?.avatar);
            const location = routeSurface(m, scene, placeNames);
            const clean = project({ ...m, ...location, know, entry: entryOf(m) ?? m.entry, causeText: causeText(m) });
            projected.set(m.id, clean && arrangementCandidate(shownAs(clean), arrangementOf(m)));
        }
        return projected.get(m.id);
    };
    const exhausted = supplyEligibility(store, records, chatKey, { record });
    const availabilityOptions = { menu: rawMenu, messages: uptoMsgs, present, board, exhausted, place: scene, speaker, refusalHold };
    const availability = pocketAvailabilityFor(store, records, chatKey, availabilityOptions);
    const otherwiseEligible = m => deliveryVerified(store, chatKey, m, exhausted) && !afterBlocked(m, allMenu, x => x.status, { visible, messages: uptoMsgs });
    const eligible = m => !refusalHold(m.id) && (!hasPocketAccess(m) || availability.get(m.id)?.allowed === true) && otherwiseEligible(m);
    // 口袋里可以同时有几件（份数看事态，见 stepPocket）。这一格只给和他有关的：他牵头的，外加至多一两件不在场的人或"世界"牵头的。
    // 玩家牵头的事（规划写成了"V 查账户""V 去找谁"）：没有哪个角色是玩家，交给在场开口的人，从他眼里带出来（试玩 9/30）
    const isPlayer = who => player.includes(who);
    const faceLead = m => camera && m.who !== WORLD && !isPlayer(m.who) && !isCarded(m.who) && faceCard(m.who);
    const sameAs = (a, b) => a === b || same(a, b);
    // 别人牵头的事递给谁（N-277，用户 10/2：在场的卡一多，下一个开口的人拿到同一件、再演一遍；记账认出"写出来了"要攒几条才记）：
    // 递出去就先锁给他；他走了、或者隔了 HOLD_SPAN 条他都没再开口，才放给别人。
    // 冲着某个在场的人来的（路人冲谁嚷嚷）：先等那个人开口；等了 AIM_WAIT 条还没轮到，才给别人，并写明只写自己看见听见的。
    const holder = m => (m.held_by && present.some(n => sameAs(n, m.held_by)) && at - (m.held_pos ?? -Infinity) < HOLD_SPAN ? m.held_by : null);
    const remoteSpeaker = speakerRow?.status === 'remote';
    const mine = menuRecipient({ board, camera, speaker, speakerRow, present, isPlayer, sameAs, holder });
    const nearCandidate = (m, rank, commit) => ({ kind: NEAR_POCKET_KIND, sourceKey: sourceKey(m), rank: [rank, m.offered_n ?? 0, m.id], commit });
    for (const m of menu.filter(m => m.status === 'sunk' && !refusalHold(m.id))) {
        if (skipNotices.has(m.id) || (m.why === SKIP_MISSED && !camera && m.who !== WORLD && m.who !== speaker && !sameAs(m.who, speaker))) continue;
        if (m.settled_pos <= through && choseBeforeMissed(store, records, chatKey, m.id, m.settled_pos)) continue;
        const tell = () => { if (record) store.updateMenu(chatKey, m.id, { ...step('sunk_told'), ...(m.settled_day != null ? { basisDay: today } : {}) }); };
        const shown = shownFor(m);
        if (!shown) continue;
        const arrangement = arrangementOf(m);
        if (entryOf(m) === '眼前') {
            if (mine(m)) add(3, sinkLines(shown), 'now', nearCandidate(m, 2, tell), null, false, arrangement);
        } else {
            add(3, sinkLines(shown), 'mid', null, tell, false, arrangement);
        }
    }
    const forOthers = m => {
        if (m.who === speaker) return null;
        const aimed = present.filter(n => !isPlayer(n) && !sameAs(n, m.who) && named(`${m.title ?? ''}${m.surface ?? ''}`).some(x => sameAs(x, n)));
        return aimed.length && !aimed.some(n => sameAs(n, speaker)) ? aimed : null;
    };
    const waited = m => Number.isFinite(m.pocket_pos) && at - m.pocket_pos >= AIM_WAIT;
    const mayTake = m => !forOthers(m) || waited(m) || (h => !!h && sameAs(h, speaker))(holder(m));
    const aside = m => (who => (who ? [`  （这件冲着${who}来：你只写你看见、听见的和你自己的反应；${who}怎么回、回不回，留给${who}自己）`] : []))(forOthers(m)?.join('、'));
    // 已经拿出来了的（记账认出来的）：交出后半截，然后算用上了。
    // 牵头的是不在场的有卡的人（他发来的消息、他的事）：后半截是他的话，只交给他本人——他从门上进来（发消息、打电话、上门）时拿；
    // 镜头、别的人不替他说（试玩 10/9：他发来的消息拿出来了，后半截交给了先开口的旁白，他本人一直拿不到）
    for (const m of menu.filter(m => m.status === 'shown' && !refusalHold(m.id) && mine(m) && mayTake(m) && !(carded(m.who) && !sameAs(m.who, speaker)))) {
        const shown = shownFor(m);
        if (!shown) continue;
        const use = () => { if (record) store.updateMenu(chatKey, m.id, { ...step('used'), ...(m.conditionStep ? { conditionStep: m.conditionStep } : {}) }); };
        const near = entryOf(m) === '眼前';
        const arrangement = arrangementOf(m);
        if (!shown.respond) {
            add(0, background(shown).length ? background(shown) : null, undefined,
                near && !hasOnlyExclusiveResponse(m) ? nearCandidate(m, 0) : { carry: true, sourceKey: sourceKey(m) }, null, false, arrangement);
            continue;
        }
        const content = withIntimate(shown, shownLines(shown, { userName: userName ?? '玩家', speaker, faceLead: faceLead(m) }));
        add(0, [...content, ...aside(m)], 'now',
            near ? nearCandidate(m, 0, use) : { carry: true, sourceKey: sourceKey(m), commit: use, stage: usedOnStage(m) }, null, false, arrangement);
    }
    // 在这一条上交给他、他这一条又删了重来的（试玩 10/7：#287 删了重新生成，那件挂在 #286 上一直算用过，后面几版都拿不到）：
    // 交的那一步就在眼下这一条上、交给的就是他——这一版照样给他，当它还在口袋里
    // 按这一格的锚点认（试玩 10/7：左滑重来时后台里旧的那一版还在，按最后一条认就对不上，又没给）
    const redo = m => m.status === 'used' && m.settled_pos === (anchorAt ?? at) && !!m.settled_by && sameAs(m.settled_by, speaker);
    const time = { today, start };
    const pocketReady = m => (m.status === 'pocket' || redo(m)) && mine(m) && triggerTimeReady(m, partAt(at), time);
    const pockets = menu.filter(m => pocketReady(m) && eligible(m));
    const offered = [];
    const isDone = isDoneFor(store, records, chatKey);
    const awaiting = m => awaitingExtract(m, { messages: uptoMsgs, isDone, record, same: sameAs });
    // 镜头外：时间真过去了没有；到现场：谁会去那儿（规划写了"谁去"就照它，没写从"用在"里认人名）、上回提他是哪条（隔 12 条才再提）
    // 镜头外的那件给不给他：剧情时间真过去了（跨天、时段跳两档）、玩家离开过，或者他自己到日子以后离开过镜头（离场去办事，试玩 10/7：
    // 他出去办过那件事、回来自己也提了，可那天一直是同一个时段，那件就一直等着）
    const passed = m => timePassed(m, { at, dayOf, partAt, away: Number.isFinite(m.pocket_pos) && awaySince(m.pocket_pos) }) || !!wentOff?.(m.who, m.ready_day);
    // 同意只放行本轮对应的独立分项。普通菜单、候选和余波继续用原来的公开应答。
    const turn = !camera && speakerAvatar && ['present', 'remote'].includes(speakerRow?.status)
        && rawMenu.some(m => store.menuResponseParts?.(m)) && turnRequestChoice(store, records, chatKey, uptoMsgs, anchor, rawMenu.map(m => m.id));
    const chosen = turn && menu.find(m => m.id === turn.choice.menu);
    // 有效选择已按采用稿认定请求者。老件缺身份字段时，沿用同版请求凭据。
    const owner = chosen && store.menuResponseOwner?.(chosen.id);
    const proposal = chosen && uptoMsgs.find(m => m.pos === turn.choice.proposedAt?.pos);
    const chosenForSpeaker = chosen && proposal?.speaker === speakerAvatar && (owner === undefined || owner === speakerAvatar)
        && !sameAs(chosen.who, speaker) ? { ...chosen, who: speaker } : chosen;
    if (chosen && !refusalHold(chosen.id, turn.choice.part) && otherwiseEligible(chosen) && mine(chosenForSpeaker) && mayTake(chosenForSpeaker)
        && !(carded(chosenForSpeaker.who) && !sameAs(chosenForSpeaker.who, speaker))) {
        const chosenAccess = hasPocketAccess(chosen) && refusalHold(chosen.id)
            ? pocketAvailabilityFor(store, records, chatKey, { ...availabilityOptions, refusalHold: id => id !== chosen.id && refusalHold(id) }).get(chosen.id)
            : availability.get(chosen.id);
        if ((!hasPocketAccess(chosen) || chosenAccess?.allowed === true)
            && (['shown', 'used'].includes(chosen.status)
            || (pocketReady(chosenForSpeaker) && !triggeredContact(chosenAccess)
                && (entryOf(chosen) !== '镜头外' || passed(chosen))
                && (entryOf(chosen) !== '到现场' || atEventPlace(chosen, scene, placeNames))))) {
            const sawReply = sawAtFor(store, store.requireChat(chatKey), uptoMsgs, speakerAvatar);
            const knowsReply = reply => visibleTo({ message: reply, viewer: { avatar: speakerAvatar, name: speaker }, userName, roster })
                && (remoteSpeaker ? isPrivate(reply) : (sawReply?.(reply.pos)
                    ?? lazyBoardAt(store, records, chatKey)(reply.pos)?.people.some(p => p.avatar === speakerAvatar && p.status === 'present')));
            const raw = rawMenu.find(m => m.id === chosen.id);
            const content = knownOnly(choiceMaterial(store, { turn, menu: raw, speaker: speakerAvatar, messages: uptoMsgs, knowsReply, refusalHold }));
            if (content) {
                const clean = project({ ...chosen, respond: content });
                const arrangement = arrangementOf(chosen);
                const reply = clean && arrangementCandidate(shownAs(clean), arrangement).respond?.trim();
                if (reply) lines.choice = {
                    arrangement,
                    minimumSource: choiceDeliverySource(turn, speakerAvatar),
                    line: `· ${userName ?? '玩家'}已明确同意这项请求。接这一项时可用：${reply}。怎么说、说到什么份上照自己的性子，接下来的行动留给对方。`,
                    deliver: record && anchorMsg ? () => recordChoiceMaterial(store, chatKey, {
                        choice: turn.choice, avatar: speakerAvatar, speaker, at: anchorMsg,
                    }) : null,
                };
            }
        }
    }
    const errandDue = m => {
        let last = null;
        try { last = JSON.parse(store.getMeta?.(`errand:${chatKey}:${m.id}`) ?? 'null'); } catch {}
        if (Number.isFinite(last)) return at - last >= ERRAND_GAP;
        if (!last || !messageIn(uptoMsgs, last)) return true;
        if (anchorMsg && sameSource(last, anchorMsg)) return true;
        return at - last.pos >= ERRAND_GAP;
    };
    // 本人打算仍走原来的备料名额。改派时调度归领队，开口动机归原卡。
    if (!camera && !remoteSpeaker) for (const m of menu) {
        if (m.status !== 'pocket' || !eligible(m) || (Number.isFinite(m.ready_day) && today < m.ready_day)) continue;
        const owner = store.menuResponseOwner?.(m.id);
        const isOwner = !!owner && owner === (speakerAvatar ?? speakerRow?.avatar) && speakerRow?.status === 'present';
        const beforeSite = entryOf(m) === '到现场' && !atEventPlace(m, scene, placeNames);
        let parts;
        if (beforeSite) {
            if (!errandDue(m) || !menuGoer(m, { speaker, named, same: sameAs })) continue;
            const ownerCard = owner && resolveIdentity(activeRoster(roster), { avatar: owner }).person;
            const self = m.entryBasis?.self;
            const anotherCard = self && owner !== undefined
                && (ownerCard ? sameAs(self, ownerCard.name) && !isOwner : sameAs(self, m.who) || !!owner);
            if (anotherCard) continue;
            const p = entryProjection(m, { viewer: speaker, visible, same: sameAs });
            if (!p || (p.mode === 'records' && !nearPlace(m, p.text, placeNames))) continue;
            parts = p.parts;
        } else {
            if (!isOwner || sameAs(m.who, speaker) || !triggerTimeReady(m, partAt(at), time)) continue;
            parts = [{ text: knownOnly(menuKnowledge(store, m, owner)), day: m.said_day }];
        }
        const arrangement = arrangementOf(m);
        const text = parts.map(({ text, pos, day }) => {
            const part = project({ ...m, entryText: text })?.entryText;
            return part && renderEntry(part, m, { sourceDay: pos != null ? dayOf?.(pos) : day ?? m.said_day, today, timeScale: menuTs, roster, messages: uptoMsgs });
        }).filter(Boolean).join('；');
        if (!text) continue;
        const shown = arrangementCandidate({ who: speaker, entryText: text, know: text }, arrangement);
        const content = beforeSite ? errandLines(shown, { goer: speaker }) : knowLine(shown, speaker);
        add(2, content.length ? content : null, 'back',
            { kind: 'errand', ...menuOrder(m, ordering), sourceKey: sourceKey(m), rank: [1, 0, 2, 0, m.offered_n ?? 0, m.id],
                commit: () => { if (beforeSite && record && anchorMsg) store.setMeta?.(`errand:${chatKey}:${m.id}`, JSON.stringify({ pos: anchorMsg.pos, fp: anchorMsg.fp })); } }, null, false, arrangement);
    }
    const recordOffer = record ? id => store.updateMenu(chatKey, id, step(OFFERED_STATUS)) : () => {};
    const playerAt = uptoMsgs.findLast(m => m.is_user && !m.hidden);
    for (const pocket of pockets) {
        const entry = entryOf(pocket);
        if (waitForSite(pocket, scene, placeNames)) continue;
        if (pocket.trigger?.route && remoteSpeaker && !relayAt(pocket, scene, placeNames)) continue;
        const shown = shownFor(pocket);
        if (!shown) continue;
        const arrangement = arrangementOf(pocket);
        const addPocket = (tier, arr, place, candidate, delivery = null, directReply = false) => add(tier, arr, place, candidate, delivery, directReply, arrangement);
        const access = availability.get(pocket.id);
        if (triggeredContact(access)) {
            if (!shown.surface || !contactFollowupReady(pocket, { mayTake, awaiting, camera, passed, sameAs, speaker, scene, placeNames })) continue;
            if (candidateIsNear(pocket)) {
                const candidate = { ...nearCandidate(pocket, 0, () => recordOffer(pocket.id)),
                    contactDelivery: contactDeliveryEvidence(pocket, access.action, playerAt) };
                addContactFollowup(addPocket, pocket, shown, candidate, { speaker, withIntimate, aside });
            } else offered.push({ pocket, shown, contactFollowup: true, action: access.action });
            continue;
        }
        const reachedByWords = !pocket.trigger?.route && !isFirstExclusiveOffer(pocket, speaker, anchorMsg?.pos, selection) && recentUser
            && (!hasPocketAccess(pocket) || hold?.related(pocket) || redo(pocket)) && reachedFor(pocket, recentUser);
        if (entry === '眼前') {
            const reached = reachedByWords;
            if (reached && shown.respond) {
                const content = withIntimate(shown, respondLines(shown, { userName: userName ?? '玩家', speaker }));
                addPocket(0, [...content, ...aside(pocket)], 'now', nearCandidate(pocket, 0, () => {
                    if (!arrangement) carry?.push(pocketCarry(shown, { userName: userName ?? '玩家', speaker, priorIntent: priorIntentNote(shown) }));
                    if (record && !redo(pocket)) store.updateMenu(chatKey, pocket.id, step('used'));
                }), null, true);
            } else if (mayTake(pocket) && !awaiting(pocket)) {
                if (!shown.surface) {
                    if (!reached) addPocket(1, background(shown), undefined, nearCandidate(pocket, 1));
                    continue;
                }
                if (reached && !pocket.respond) continue;
                const content = withIntimate(shown, pocketLines(shown, { userName: userName ?? '玩家', speaker, camera }));
                addPocket(1, [...content, ...aside(pocket)], 'now', nearCandidate(pocket, 1, () => {
                    if (record) store.updateMenu(chatKey, pocket.id, step('offered'));
                }));
            }
            continue;
        }
        if (entry === '镜头外' && !(reachedByWords && passed(pocket))) {
            // 当场不递（质量窗 10/5：前台在实时场面里替他把镜头外的事做完，"几分钟内跳了个'去找过中介了'"）。
            // 剧情时间真过去了，牵头的人下次开口时给他一句"这段时间你自己碰上过"——他一直守着没走开，就当没发生
            if (!camera && sameAs(pocket.who, speaker) && passed(pocket)) {
                const content = withIntimate(shown, offscreenLines(shown, { userName: userName ?? '玩家' }));
                if (!content.length) continue;
                addPocket(1, content, 'now', null, () => {
                    given?.push(shown);
                    if (record && !redo(pocket)) store.updateMenu(chatKey, pocket.id, step('used'));
                });
            }
            continue;
        }
        if (entry === '到现场' && !atEventPlace(pocket, scene, placeNames)) continue;
        if (reachedByWords) {
            // 玩家伸手了：眼下开口的人接（冲着别人来的照样写明只写自己那份）
            if (!shown.respond) {
                const content = background(shown);
                addPocket(0, content.length ? content : null, undefined, { carry: true, sourceKey: sourceKey(pocket) }, null, true);
                continue;
            }
            const content = withIntimate(shown, respondLines(shown, { userName: userName ?? '玩家', speaker, faceLead: faceLead(pocket) }));
            addPocket(0, [...content, ...aside(pocket)], 'now', {
                carry: true, sourceKey: sourceKey(pocket), stage: usedOnStage(pocket), commit: () => {
                    if (!arrangement) carry?.push(pocketCarry(shown, { userName: userName ?? '玩家', speaker, priorIntent: priorIntentNote(shown) }));
                    if (record && !redo(pocket)) store.updateMenu(chatKey, pocket.id, step('used'));
                },
            }, null, true);
        } else if ((!hold || hold.related(pocket) || pocket.motif === NOW_MOTIF || pocket.id === visitItem) && mayTake(pocket) && !awaiting(pocket) && !(camera && (pocket.offscreen || OFFSCREEN_FIT.test(pocket.fit ?? '')))) offered.push({ pocket, shown });   // 今天有说好的事：和它无关的先放着（N-268）；镜头跟着玩家，玩家不在时发生在别人身上的不归它
    }
    // 一轮只给一件。类别由入袋和提供共用，同类保留牵头、暂管、涉及、次数和原顺序。
    offered.sort((a, b) => (a.pocket.offered_n ?? 0) - (b.pocket.offered_n ?? 0));
    offered.forEach(({ pocket, shown, contactFollowup, action }, order) => {
        // 镜头那一格：不在场的、有卡的人牵头的事，镜头不替他演——改成"这一段让他来"，那件事留在口袋里，等他来了自己拿出来（N-292）
        if (camera && arrive && carded(pocket.who)) { arrive(shown); return; }
        const call = stranger(pocket.who);
        const content = shown.surface ? withIntimate(shown, pocketLines(shown, { userName: userName ?? '玩家', speaker, camera, faceLead: faceLead(pocket) })) : background(shown);
        if (!content.length) return;
        const priority = menuOrder(pocket, ordering, action);
        const ownRank = pocket.who === speaker ? 0 : holder(pocket) && sameAs(holder(pocket), speaker) ? 1
            : named(`${pocket.title ?? ''}${pocket.surface ?? ''}`).some(x => sameAs(x, speaker)) ? 2 : 3;
        const candidate = { kind: 'pocket', sourceKey: sourceKey(pocket), contactFollowup, ...priority,
            rank: [pocket.motif === NOW_MOTIF && (pocket.who === speaker || !present.includes(pocket.who)) ? 0 : 1, priority.recent ? 0 : 1, priority.focus ? 0 : 1, ownRank, priority.offered, order],
            commit: shown.surface ? () => { if (record) store.updateMenu(chatKey, pocket.id, step('offered')); } : null };
        if (pocket.id === visitItem) candidate.firstVisit = true;   // 引他登门的那件排在刚闹出的动静前面（T283）
        const arrangement = arrangementOf(pocket);
        if (contactFollowup) {
            candidate.contactDelivery = contactDeliveryEvidence(pocket, action, playerAt);
            addContactFollowup((tier, arr, place, entry) => add(tier, arr, place, entry, null, false, arrangement),
                pocket, shown, candidate, { speaker, withIntimate, aside });
            return;
        }
        // 一轮就这一件：超长让位时排在背景、关系这些常备的后面才让（试玩 10/1：今天有约、此刻的样子又长，老维那件被长度挤掉了）
        add(pocket.id === visitItem ? 0 : 1, !shown.surface ? content : [...content, ...aside(pocket),
            ...(hold?.related(pocket) && hold.label(pocket) ? [`  （这件和${hold.today?.(pocket) ? '今天' : ''}说好的「${hold.label(pocket)}」是一回事：办那件事的时候用得上）`] : []),
            // "世界"只留给真没人牵头的；新面孔没有卡，由前台把他写出来（D-107：以前这类事都挂"世界"，递成"从新闻、广播里冒出来"，和"房东端来一盘菜"对不上）
            ...(isPlayer(pocket.who) ? [camera ? `  （这是${userName ?? '玩家'}那边的事：别替${userName ?? '玩家'}做、别替${userName ?? '玩家'}说和想；只写眼前确实看得见、听得见的迹象，做不做由${userName ?? '玩家'}）`
                : `  （这是${userName ?? '玩家'}那边的事：只从你确实看得见、听得见的迹象带出；做不做、怎么做，由${userName ?? '玩家'}决定，不替${userName ?? '玩家'}说和想）`]
                : pocket.who === WORLD ? ['  （这件事按写明的迹象来到眼前；眼前能看见、听见多少，就写多少）']
                : pocket.trigger?.route ? []
                : entryOf(pocket) === '到现场' && (call || face(pocket.who) || !present.includes(pocket.who)) ? [`  （${call ?? pocket.who}在${pocket.place || '那儿'}：他们到了那儿会碰上${call || face(pocket.who) ? `——这一局新出现的人，没有卡，由你把${personWord(pocket.who)}写出来` : ''}${call ? `；正文里还没人叫过${personWord(pocket.who)}的名字，就别写名字，只按看得见的样子写；有人问了、查了、看见名牌，${personWord(pocket.who)}叫${pocket.who}` : ''}）`]
                : call ? [`  （${call}是这一局里新出现的人，没有卡：按事件写明的进场动作露面。正文里还没人叫过${personWord(pocket.who)}的名字，就别写名字，只按看得见的样子写；有人问了、查了、看见名牌，${personWord(pocket.who)}叫${pocket.who}）`]
                : face(pocket.who) ? [`  （${pocket.who}是这一局里新出现的人，没有卡：按事件写明的进场动作露面）`]
                : present.includes(pocket.who) ? [] : [`  （${pocket.who}不在场：只照事件写明的方式来到眼前）`]),
            ...(followers(pocket.who).length ? [`  （${followers(pocket.who).join('、')}一直跟着${pocket.who}，一起出现）`] : []),
            // 派活的人来的单子：他管哪片、派哪几档、这几档的价码，程序替前台查好（价码只认价表）。
            ...(giver(pocket.who) ? [`  （${pocket.who}是派活的：${giver(pocket.who)}）`] : []),
            // B 段实测：用户只说"嗯""好"时，角色一直让场面停在原处，口袋里的事"挑时候"挑了二十来条也没拿出来。
            ...(passive && Number.isFinite(pocket.pocket_pos) && at - pocket.pocket_pos >= 10
                ? [`  （这件放了好一阵了，${userName ?? '对方'}这一阵也只是跟着：若写明的进场方式眼下成立，可以让它这一轮冒出来；${personWord(speaker)}怎么对待它，照${personWord(speaker)}的性子。）`] : [])], 'mid', candidate, null, false, arrangement);
    });
    return lines;
}

// 这个窗口此刻的剧情状况（剧情日、谁在场、名册与亲疏、不在场的人）：规划、查账、笔记都用。
// 规划材料共用一个截止视图；其余库状态仍按当前值读取。
// T275：取某个角色本人的材料时用——他收到的私信楼和记在那几楼上的记录照常给他，别人的不给。camera、旁白不是收件人
export function readerView(store, records, chatKey, avatar, name = null) {
    if (!avatar || !store.playerDmFloors?.(chatKey).size) return { store, records };
    const own = (key, options) => key === chatKey ? { ...options, reader: { avatar, name } } : options;
    return {
        store: Object.assign(Object.create(store), { baseStore: store, currentMessages: (key, options) => store.currentMessages(key, key === chatKey ? { ...options, reader: avatar } : options) }),
        records: records && Object.assign(Object.create(records), {
            visible: (key, options) => records.visible(key, own(key, options)),
            openIdeas: (key, options) => records.openIdeas(key, own(key, options)),
            openTodos: (key, options) => records.openTodos(key, own(key, options)),
        }),
    };
}
// 规划是后台不是角色：经记录知道私信里谈成的事（记录带知情人），原文不给。玩家自己提问也用它
export const allRecords = (records, chatKey) => records && Object.assign(Object.create(records), {
    visible: (key, options) => records.visible(key, key === chatKey ? { ...options, includePrivate: true } : options),
    openIdeas: (key, options) => records.openIdeas(key, key === chatKey ? { ...options, includePrivate: true } : options),
});
export function planningView(store, records, chatKey, through = null) {
    if (through == null) return { store, records };
    const within = row => row.pos <= through;
    const plans = () => (store.readyPlans?.(chatKey) ?? []).filter(p => p.anchor_pos == null || p.anchor_pos <= through);
    const planIds = () => new Set(plans().map(p => p.id));
    // 截止视图的日志上限不认留痕步（handover／veto 只留痕，和菜单回放、updateMenu 用同一个 TRACE_ONLY）
    const logUpTo = store.db?.prepare?.(`select max(id) id from menu_log where chat_key = ? and pos <= ? and status not in (${TRACE_ONLY})`).get(chatKey, through)?.id ?? 0;
    return {
        store: Object.assign(Object.create(store), {
            currentMessages: key => store.currentMessages(key).filter(m => key !== chatKey || within(m)),
            readyPlans: key => key === chatKey ? plans() : store.readyPlans(key),
            lastReadyPlan: key => key === chatKey ? plans().at(-1) ?? null : store.lastReadyPlan(key),
            menuOf: (key, opts = {}) => store.menuOf(key, key === chatKey ? { ...opts, through: Math.min(opts.through ?? Infinity, through) } : opts).filter(m => key !== chatKey || (planIds().has(m.plan_id) && (m.anchor_pos == null || m.anchor_pos <= through))),
            menuAppearances: key => store.menuAppearances?.(key, key === chatKey ? { logUpTo, through } : {}),
            notesOf: key => store.notesOf(key).filter(n => key !== chatKey || within(n)),
            stateNotesOf: key => store.stateNotesOf(key).filter(n => key !== chatKey || within(n)),
        }),
        records: Object.assign(Object.create(records), {
            visible: (key, opts) => records.visible(key, key === chatKey ? { ...opts, through } : opts).filter(r => key !== chatKey || within(r)),
            openIdeas: (key, opts) => records.openIdeas(key, key === chatKey ? { ...opts, through } : {}).filter(r => key !== chatKey || within(r)),
            openTodos: (key, opts) => records.openTodos(key, key === chatKey ? { ...opts, through } : opts),
        }),
    };
}

export function storyContext(store, records, chatKey, { present = null, through = null, withOrdinal = true } = {}) {
    ({ store, records } = planningView(store, records, chatKey, through));
    const chat = store.requireChat(chatKey);
    const messages = store.currentMessages(chatKey);
    const cutoff = messages.at(-1)?.pos ?? -1;
    const visible = promiseRefusalView(store, records, chatKey, records.visible(chatKey, { through: cutoff }), cutoff);
    const lastPos = messages.at(-1)?.pos ?? 0;
    const dayOf = confirmedDayFor(store, records, chatKey, messages);
    const today = dayOf(lastPos + 0.5);   // 离开记在最后那条之后半格：回来由角色先开口时，今天已经是离开之后
    const time = timelineFor(store, records, chatKey, messages);
    const userName = [...messages].reverse().find(m => m.is_user)?.name ?? null;
    const members = chat.members ? JSON.parse(chat.members) : [];
    // T166 第 4 组：没传名单时，此刻谁在问主件（presenceAt，口径 B）；静音只管能不能发言，不算进在不在（口径 4）。这个窗从没送过区间（N-40）照老样子
    const nowIn = presentNowFor(store, chat, messages, members);
    const here = present ?? [userName, ...members.filter(nowIn).map(m => m.name)].filter(Boolean);
    const roster = store.getCast?.(setupKeyOfChat(store, chat)) ?? [];
    const openIdeaIds = new Set(records.openIdeas(chatKey).map(r => r.id));
    const closenessOf = (person, entry = roleOf(roster, person)) => closeness({ name: person, userName, entry, records: visible, dayOf, lastPos, openIdeaIds });
    const ts = scaleFor(store, chatKey);
    // 规划者看的材料也用场记那一种说"哪天"的写法（timeline.timeTag）
    const when = r => timeTag(dayOf(r.pos), { start: time.start, today, timeScale: ts, withOrdinal });
    return { chat, visible, messages, lastPos, dayOf, today, timeline: time, firm: { today: time.firmToday, dayOf: time.firmDayOf }, ts, userName, present: here, roster, openIdeaIds, closenessOf, when,
        people: () => absentPeople({ records: visible, messages, present: here, userName, roster, openIdeaIds, closenessOf, dayOf, timeScale: ts, history: store.historyOf?.(chatKey) }) };
}

// 顺逆、松紧所需的现有读口。计划的历史写法由回放工具和产品共用。
export function pulseFor(store, records, chatKey, { context = null, ready = null, focus = null } = {}) {
    const s = context ?? storyContext(store, records, chatKey);
    const planned = ready ?? store.readyPlans?.(chatKey) ?? [];
    const plans = planned.map(plan => ({ plan, node: effectivePlanNode(store, chatKey, plan, { messages: s.messages }) })).filter(p => p.node);
    const setupKey = setupKeyOfChat(store, s.chat);
    const rel = normalizeRelations(store.relationsOf?.(setupKey) ?? {});
    const roster = activeRoster(s.roster);
    const names = [...new Set([...roster.map(r => r.name), ...(rel?.人 ?? []).map(r => r.名), s.userName].filter(Boolean))];
    const canonical = name => personOf(rel, name, names)?.名 ?? resolveIdentity(roster, name).person?.name ?? name;
    const items = store.planItems?.(chatKey, planned.map(p => p.id)) ?? [];
    const periodAt = pocketTime(s.timeline).periodAt;
    const dates = { dayOf: s.dayOf, partAt: pos => periodAt(pos)?.part, weekdayOf: d => weekdayIndex(s.timeline.start, d), timeScale: s.ts };
    const results = promiseOutcomes(s.visible, { ...dates, messages: s.messages, receiptRoster: () => store.receiptRosterOf?.(chatKey) });
    const settled = new Map([...results].map(([id, result]) => [id, explicitPromiseEnd(result)]).filter(([, end]) => end));
    // 推定办成只排除欠办，走势的正向依据仍沿用明确了结。
    const promises = s.visible.filter(r => r.promise && (!results.get(r.id)?.done || settled.has(r.id)))
        .map(r => promiseOf(r, dates)).filter(Boolean);
    const appearances = store.menuAppearances?.(chatKey);
    const used = (appearances?.used ?? []).filter(r => r.pos <= s.lastPos);
    const reached = new Map([...(appearances?.shown ?? []), ...used]
        .filter(r => r.pos <= s.lastPos).sort((a, b) => b.pos - a.pos).map(r => [r.id, r.pos]));
    const live = {
        pace: paceFor(store, chatKey), story: s.chat.story_id, round: planned.length, at: s.lastPos,
        setup: store.setupOf?.(setupKey)?.data, firmDayOf: s.firm.dayOf, firmToday: s.firm.today,
        world: () => planningSituation(store, records, chatKey, s),
        clockReached: (m, r) => r.pos >= reached.get(m.id),
        planRounds: new Map(planned.map((p, i) => [p.id, { round: i, pos: p.anchor_pos }])),
        periodAt, messages: s.messages, dayOf: s.dayOf, menu: items, used,
        promises, settled,
        time: { today: s.today, part: s.timeline.firmPart, timeScale: s.ts },
        planLeftLive: p => !!messageIn(s.messages, { pos: p.anchor_pos, fp: p.anchor_fp, sid: p.anchor_sid }),
        turnVisible: (m, target, result) => target?.type === '做' && !target.matter?.kind
            && target.pos >= reached.get(m.id) && result.pos >= target.pos,
    };
    const pulse = pulseWindow({ plans, records: s.visible, items, names, canonical, live });
    const node = plans.at(-1)?.node;
    const turn = selectTurn(pulse, focus ?? node?.焦点线, names);
    // 感情线是旧的一句话。只有能唯一对上同一对人，才改它的走向提醒。
    const romance = node?.感情线;
    const exactPair = romance && pulse.lines.filter(l => l.people?.every(n => romance.includes(n)));
    const romanceTurn = !!turn && exactPair?.length === 1 && exactPair[0] === turn;
    return { ...pulse, turn, romanceTurn };
}

export function pulsePanel(store, records, chatKey) {
    const s = storyContext(store, records, chatKey);
    const pulse = pulseFor(store, records, chatKey, { context: s });
    const knows = s.userName && store.recordKnowledgeFor?.({ chatKey, avatar: 'user', kind: 'user' }, { speakerName: s.userName, projected: true });
    return projectPulse(pulse, s.visible, r => !!knows && knows(r).allow);
}

// 近期因果只看同一窗口里仍有效的来源记录，以及记录认定的当事人。
// audience/about 表示知情或被提及，不能充当玩家做了这件事的证据。
export function recentPlayerCause(item, { visible = [], lastPos = 0, players = [], names = [], span = 0 } = {}) {
    const source = item?.cause;
    if (!source || !(span > 0)) return false;
    const record = source.type === 'record' ? visible.find(r => r.id === source.id)
        : source.type === 'menu_result' ? menuResultRecord(visible, source.id) : null;
    if (!record || lastPos - record.pos >= span || record.pos > lastPos) return false;
    const holder = record.holder_name || (String(record.holder ?? '').startsWith('name:') ? record.holder.slice(5) : '');
    return !!holder && players.some(p => sameName(holder, p, names));
}

function menuResultRecord(visible, menuId) {
    const happened = new Set(visible.filter(r => r.type === '做' && r.matter?.menu === menuId && !r.matter.kind).map(r => r.id));
    return visible.find(r => r.type === '了结' && r.outcome && happened.has(r.idea_ref)) ?? null;
}

// 现在就叫规划者（发言前按需触发、面板按钮、/聊 都走这里）：攒简报、记一条"等规划"、交给 provider。
const LASTING_CHANGE = new Set(['直到被改变', '永久']);

export function planPersonaOf(store, chatKey) {
    const chat = store.requireChat(chatKey);
    let persona = null;
    try { persona = JSON.parse(store.getMeta(`persona:${chatKey}`) ?? 'null'); } catch {}
    const current = typeof persona?.name === 'string' ? persona.name.trim() : '';
    let previous = store.getMeta(`plan_persona:${setupKeyOfChat(store, chat)}`) || null;
    // 老局已有生效规划：第一次检查只补记当前名字，不打断正在玩的局。
    if (!previous && current && store.lastReadyPlan(chatKey)) {
        previous = current; store.setMeta(`plan_persona:${setupKeyOfChat(store, chat)}`, current);
    }
    return { current, previous };
}

export function holdPlanPersona(store, request) {
    const { current, previous } = planPersonaOf(store, request.chatKey);
    if (current && current === previous) { store.setMeta(`plan_persona_wait:${request.chatKey}`, null); return null; }
    const { id, chatKey, reason = 'user', verdict = null, thread = null, force = null, entry = 'auto', source = null } = request;
    store.setMeta(`plan_persona_wait:${chatKey}`, JSON.stringify({ id, chatKey, reason, verdict, thread, force, entry, source }));
    return { current, previous };
}

export function awaitingPlanPersona(store, chatKey) {
    let wait = null;
    try { wait = JSON.parse(store.getMeta(`plan_persona_wait:${chatKey}`) ?? 'null'); } catch {}
    if (!wait || store.planById(wait.id)?.status !== 'requested') return null;
    const p = planPersonaOf(store, chatKey);
    return { ...p, id: wait.id };
}

export function confirmPlanPersona(store, chatKey, expected = null) {
    const chat = store.requireChat(chatKey), p = planPersonaOf(store, chatKey);
    if (!p.current || (expected != null && p.current !== expected)) throw Object.assign(new Error('人设变了或还没送到后台，请重新核对'), { status: 409 });
    store.setMeta(`plan_persona:${setupKeyOfChat(store, chat)}`, p.current);
    let wait = null;
    try { wait = JSON.parse(store.getMeta(`plan_persona_wait:${chatKey}`) ?? 'null'); } catch {}
    store.setMeta(`plan_persona_wait:${chatKey}`, null);
    return wait && store.planById(wait.id)?.status === 'requested' ? wait : null;
}

export function requestPlanNow(store, records, chatKey, planner, { reason = 'user', present = null, verdict = null, thread = null, stageVerdict = null, basis = null, anchor = null, force = null, entry = 'auto', source = null } = {}) {
    const stopped = playStop(store, chatKey); if (stopped) return stopped;
    const factionNet = planner.factionNet?.(chatKey) ?? null, sit = planner.situation ?? null, prices = planner.prices?.(chatKey) ?? null, facts = planner.facts?.(chatKey) ?? null;
    const last = store.lastPlan(chatKey);
    const reroll = reason === 'reroll', previous = reroll ? store.lastReadyPlan?.(chatKey) : null;
    if (last?.status === 'requested' && (!reroll || store.activePlanAttempt?.(chatKey, last.id))) return last.id;
    if (previous && store.activePlanAttempt?.(chatKey, previous.id)) return previous.id;
    const retry = last?.status === 'requested';
    const through = retry ? last.anchor_pos : anchor?.pos ?? store.currentMessages(chatKey).at(-1)?.pos ?? null;
    const s = storyContext(store, records, chatKey, { present, through });
    const opts = { seeds: planner.seeds?.(chatKey) ?? [], present, reason, verdict, thread, stageVerdict, factionNet, sit, prices, facts, rerollOf: previous?.id ?? null, through, ...(planner.briefChars ? { budget: planner.briefChars } : {}) };
    let responseBasis;
    const brief = planBrief(store, records, chatKey, { ...opts, onResponseBasis: value => { responseBasis = value; } });
    const id = retry ? last.id : store.requestPlan({ chatKey, storyDay: s.today, reason, provider: planner.provider, brief, basis, anchor, rerollOf: previous?.id ?? null, responseBasis });
    store.setPlanSource?.(id, source ?? (reroll ? 'button' : entry));
    if (retry) { store.setPlanBrief(id, brief, responseBasis); if (previous) store.setMeta(`replan_of:${id}`, String(previous.id)); }
    // rebrief：备料、参谋备忘回来以后带上它们按同样的参数重攒（备料也算进预算，章程 H4）
    planner.onRequest?.({ id, chatKey, brief, reason, verdict, thread, source, entry: reroll ? 'button' : entry, responseBasis, rebrief: (prep, onResponseBasis, onPrepNote) => planBrief(store, records, chatKey, { ...opts, prep, onResponseBasis, onPrepNote }), ...(force ? { force } : {}) });
    return id;
}

// 上一份生效规划的三类节奏提醒；只读日志，坏记录跳过。
function rhythmFor(store, chatKey, plan, { timeline, dayOf }) {
    if (!plan || !store.db) return [];
    const day = plan.anchor_pos == null ? plan.story_day : dayOf(plan.anchor_pos + 0.5);
    return store.db.prepare("select detail from events where chat_key = ? and kind = 'plan_warnings' order by id").all(chatKey).flatMap(row => {
        let detail;
        try { detail = JSON.parse(row.detail); } catch { return []; }
        if (detail?.plan !== plan.id || !Array.isArray(detail.warnings)) return [];
        return detail.warnings.filter(w => typeof w === 'string' && (
            // T076：老存档里记过"这一份没有意外"，不再往简报里回填（只认下面两类，那一条字面不在其中）
            /^第 [1-9]\d* 天挤了 /.test(w) || /^(?:今天|第 [1-9]\d* 天)有 (?:[2-9]|[1-9]\d+) 件一整轮的重戏/.test(w)))
            .map(w => w.replace(/^(今天|第 (\d+) 天)/, (label, _, offset) =>
                Number.isInteger(day) ? dateIn(timeline.start, day + Number(offset ?? 0))?.ymd ?? label : label));
    });
}
// 这一局此刻的规划简报（要规划时攒一次；"再试一次"、重启补包时按此刻的账重攒，别拿要规划那会儿的旧简报）。
// prep：规划前备料、参谋备忘（各一段文字），放在设定之后、局面之前
// budget：简报至多多少字（章程 H4，planner.briefChars）；超了按远近压（squeezeBrief），没超一个字不动
export function planBrief(store, records, chatKey, { present = null, reason = null, rerollOf = null, verdict = null, thread = null, stageVerdict = null, factionNet = null, sit = null, prices = null, facts = null, prep = [], budget = BRIEF_CHARS, seeds = [], through = null, onResponseBasis = null, onBase = null, onPrepNote } = {}) {
    const sourceStore = store, sourceRecords = records;
    const pulseOptions = promptOptionsFor(store, chatKey);
    ({ store, records } = planningView(store, allRecords(records, chatKey), chatKey, through));
    const s = storyContext(store, records, chatKey, { present, withOrdinal: false });
    let planningBoard = null;
    try { planningBoard = boardFor(store, records, chatKey, { present: s.present, timeline: timelineFor(store, records, chatKey, s.messages) }); } catch {}
    const personState = name => planningBoard?.people?.find(p => sameName(p.name, name, activeRoster(s.roster).map(e => e.name))) ?? null;
    const replaced = new Set(), ready = store.readyPlans?.(chatKey) ?? [];
    let previous = rerollOf ?? (reason === 'reroll' ? store.lastReadyPlan?.(chatKey)?.id : null);
    while (previous && !replaced.has(Number(previous)) && ready.some(p => p.id === Number(previous))) {
        replaced.add(Number(previous)); previous = Number(store.getMeta?.(`replan_of:${previous}`)) || null;
    }
    const last = replaced.size ? ready.filter(p => !replaced.has(p.id) && p.id < Math.min(...replaced)).at(-1) ?? null : store.lastReadyPlan?.(chatKey) ?? null;
    const notes = store.notesOf?.(chatKey) ?? [];
    const currentMenu = store.menuOf(chatKey);
    const rerolledItems = replaced.size
        ? store.menuOf(chatKey, { all: true }).filter(m => replaced.has(m.plan_id)) : [];
    const handoverItems = last ? store.menuHandovers?.(chatKey, last.id, through) ?? [] : [];
    const intimateItems = activeIntimate(intimateSetup(store, chatKey)).length
        ? store.menuOf(chatKey, { all: true, settledOnly: true }).filter(m => m.purpose === '亲密' && m.intimate) : [];
    const cutoff = s.messages.at(-1)?.pos ?? -1;
    requireStageVerdict(sourceStore, chatKey, stageVerdict, cutoff);
    const lastRequest = reason == null ? store.lastPlan(chatKey) : null;
    const previousStage = lastRequest && store.planResponseBasis?.(lastRequest.id)?.stageVerdict;
    const briefReason = reason ?? (stageVerdictLive(sourceStore, chatKey, previousStage, cutoff) ? lastRequest?.reason : null);
    const menuIds = [...new Set([...currentMenu, ...intimateItems, ...handoverItems, ...rerolledItems].map(m => m.id))];
    const responses = readResponseFacts(sourceStore, sourceRecords, chatKey, { through: cutoff, menuIds });
    const refusalHold = refusalState(sourceStore, sourceRecords, chatKey, { through: cutoff }).hold;
    const hasHistory = m => {
        const fact = responses.get(m.id);
        return fact?.shown || fact?.completed || fact?.refused || hasScopedResponse(fact);
    };
    const unseen = m => replaced.has(m.plan_id) && !hasHistory(m)
        && (['waiting', 'pocket'].includes(m.status) || (m.status === 'void' && m.why === '被重新规划替换'));
    const previousItems = [...new Map([...rerolledItems.filter(hasHistory), ...currentMenu.filter(m => !unseen(m))].map(m => [m.id, m])).values()];
    const handovers = handoverItems.filter(m => m.missed || !previousItems.some(row => row.id === m.id));
    const menu = previousItems.filter(m => !fulfillmentWithdraws(m) && !handovers.some(row => row.missed && row.id === m.id)).map(m => ({
        ...m, twist: m.plan_id === last?.id ? m.twist : null, response: responses.get(m.id), refusalPending: refusalHold(m.id),
        answeredBeforeSinking: /^sunk/.test(m.status) && m.settled_pos <= cutoff
            && choseBeforeMissed(sourceStore, sourceRecords, chatKey, m.id, m.settled_pos),
    }));
    const rerollCandidates = rerolledItems.filter(m => unseen(m) && !refusalHold(m.id));
    const rerollTitles = [...new Set(rerollCandidates.map(m => m.title).filter(Boolean))].slice(0, 20);
    let setupChanges = [];
    // 开局单改动跟这一串里最早那份比（连点几次重排，改动每次都点名）
    const replacing = replaced.size ? ready.find(p => p.id === Math.min(...replaced)) : null;
    const currentSetup = replaced.size ? store.setupOf?.(setupKeyOfChat(store, s.chat)) : null;
    if (replacing && currentSetup?.created_at > replacing.created_at) {
        const old = store.setupAt?.(setupKeyOfChat(store, s.chat), replacing.created_at);
        const before = new Set((old?.data ? setupText(old.data, { omitTheme: true }) : '').replaceAll('\r\n', '\n').split('\n'));
        setupChanges = setupText(currentSetup.data, { omitTheme: true }).replaceAll('\r\n', '\n').split('\n').filter(line => line.trim() && !before.has(line));
    }
    // 这一局到现在：账本要事按剧情日排（取代原先"最近两天的改变"＋"一直有效的改变"两段——一个窗口只跨两三天时，那样切会丢掉大半前情）。
    const byPos = new Map(s.messages.map(m => [m.pos, m]));
    const supply = arrangementSupply(records, chatKey, cutoff, s.visible,
        row => { const source = byPos.get(row.pos); return source && !source.hidden; });
    const digest = storyDigest(supply, { dayOf: s.dayOf, today: s.today, when: d => relativeDay(d, s.ts) });
    const rel = (r => (r ? normalizeRelations(r) : null))(store.relationsOf?.(setupKeyOfChat(store, s.chat)));
    const setup = staleBackstory(withSecretLeaks(intimateSetup(store, chatKey), activeLeaks(store, records, chatKey)), s.visible, s.userName);
    const lastNode = effectivePlanNode(store, chatKey, last, { messages: s.messages });
    // 三样对账（章程 J1，用户 10/12：基调写的轻松热闹，规划连着几份排伤病；开局单写好要来的主线在"往后"里推了六份）：
    // 最近几份交回的规划（新的在前）的节点和事件，交给 planner 里的纯函数数——类别排了几件、拖着的线、该来的还没来
    // （每份排过的事要全的：menuOf 只留眼下还算数的，旧规划里没放出来、被新规划接手的不在里面）
    const recentRows = ready.filter(p => !replaced.has(p.id)).slice(-LOOKBACK_PLANS).reverse();
    const planned = store.planItems?.(chatKey, recentRows.map(p => p.id)) ?? menu;
    const recentPlans = recentRows.map((p, i) => ({ node: effectivePlanNode(store, chatKey, p, { messages: s.messages }), items: planned.filter(m => m.plan_id === p.id) }));
    const castNames = activeRoster(s.roster).map(e => e.name).filter(Boolean);
    // 关系的最新变化（规划写的、记账记下的）：简报的关系表那一段和【主角团】里团里两两的关系都用
    const current = relationsNow(store, chatKey, rel, s.visible, castNames);
    // 主角团（章程 K1）：开局单写的，没写用上一份规划里的＋玩家；每人的底子、上一份写的打算、团里两两眼下的关系
    const players = [s.userName, ...(store.playerNames?.(s.chat.story_id, chatKey) ?? [])].filter(Boolean);
    const isPlayer = n => players.some(p => sameName(n, p, castNames));
    // 名字按关系表的别名归一（试玩 10/12：开局单写简称、聊天里用全名，简报列成两个人；开局单写全名、名册里是短名，底子对不上）：
    // 是玩家的别名就并到玩家名下，名册里有同一个人就用名册里的写法，去重
    const who = n => personOf(rel, n, castNames);
    const crewNames = [...new Set(crewOf(setup, lastNode, s.userName).map(n => {
        const p = who(n);
        if (isPlayer(n) || (p && players.some(u => who(u) === p))) return s.userName ?? n;
        return castNames.find(c => sameName(c, n, castNames) || (p && who(c) === p)) ?? n;
    }))];
    const cast = activeRoster(s.roster).map(e => ({ ...e, level: s.closenessOf(e.name, e).level,
        status: personState(e.name)?.status ?? 'never', place: personState(e.name)?.place ?? null, way: personState(e.name)?.way ?? null }));
    // 还没下文的口子（章程 K1）：收期按节奏表（K2 加的 close；没有就按档），续过几次看 meta matter_cont:<窗口>:<编号>
    const pace = paceOf(setup, s.ts);
    const pulse = pulseFor(store, records, chatKey, { context: s, ready, focus: lastNode?.焦点线 });
    const close = Number.isFinite(pace.close) ? pace.close : CLOSE_UNITS[pace.name] ?? CLOSE_UNITS.中;
    const base = {
        eventGroups: planEvents({ store, records, chatKey, context: s, through: cutoff, nodeStart: last?.anchor_pos,
            relation: rel, same: nameFinder(rel, castNames).same, readStates: eventMaterialState, travelPlace: planningBoard?.camera?.place }),
        secretLeaks: secretLeakLines(activeLeaks(store, records, chatKey)),
        ...(replaced.size ? { reroll: { titles: rerollTitles, changes: setupChanges.slice(0, 40), more: Math.max(0, setupChanges.length - 40) } } : {}),
        ts: s.ts,
        rhythm: rhythmFor(store, chatKey, last, s),
        pulse,
        pulseOptions,
        // 玩家的人设（用户 10/12，M 数据约定第 1 条）：扩展交来的，存在 meta persona:<窗口>；简报里【玩家的角色】那一块，没有就不出
        persona: (() => { try { const p = JSON.parse(store.getMeta?.(`persona:${chatKey}`) ?? 'null'); return p && String(p.text ?? '').trim() ? { name: String(p.name ?? '').trim() || s.userName || '', text: String(p.text) } : null; } catch { return null; } })(),
        // romance：上一份写的感情线（以前只存着，下一份看不到，每份从头排；试玩 10/13）
        crew: crewNames.length ? { names: crewNames, player: crewNames.filter(isPlayer), last: Array.isArray(lastNode?.主角团) ? lastNode.主角团 : [], romance: typeof lastNode?.感情线 === 'string' ? lastNode.感情线 : '', cast,
            ties: crewTies(rel, crewNames, { current, roster: castNames, skip: isPlayer }) } : null,
        minds: [...(lastNode?.主角团 ?? []), ...(lastNode?.要紧的人 ?? [])].filter(p => p?.心思 && !isPlayer(p.谁) && !(who(p.谁) && players.some(u => who(u) === who(p.谁)))).map(p => ({ 谁: p.谁, 心思: p.心思 })),
        gaps: openGaps(menu, s.visible, { refusalHold, dayOf: s.dayOf, today: s.today, close, cont: id => Number(store.getMeta?.(`matter_cont:${chatKey}:${id}`) ?? 0) || 0 }),
        mix: categoryCounts(recentPlans, setup?.类别),
        lineHist: recentPlans,
        dragging: draggingLines(recentPlans, { names: castNames }),
        overdue: overdueAhead(recentPlans, { names: castNames }),
        reason: briefReason ?? null, verdict, thread,
        lastNode, drive: driveMaterial(store, records, chatKey, { seeds, prices, sit, context: s, node: lastNode, planId: last?.id ?? null }),
        pastNodes: replaced.size ? ready.filter(p => !replaced.has(p.id)).slice(0, -1).filter(p => p.node).map(p => ({ id: p.id, 目标: effectivePlanNode(store, chatKey, p)?.目标, verdict: verdictOf(store, chatKey, p.id, cutoff) })).filter(n => n.目标) : pastNodesOf(store, chatKey, cutoff),
        story: digest.days, storyCut: digest.cut,
        dice: rollDice(`${chatKey}:${s.lastPos}:${ready.length}`, 3, { ...pulseOptions, turn: !!pulse.turn }),   // 同一处再要一份（比如弄断后接着要）也换一组骰子
        motifs: motifLedger((store.menuOf?.(chatKey) ?? []).filter(m => !unseen(m) && (m.plan_id === last?.id || m.status !== 'waiting'))),
        day: s.today, ...(() => { try { const tl = s.timeline; return { start: tl.start, part: tl.part ?? null, clock: clockNow(tl.start, { today: tl.today, part: tl.part ?? tl.coarsePart, seed: tl.seed }) }; } catch { return { clock: null }; } })(),
        userName: s.userName, present: [s.userName, ...cast.filter(e => e.status === 'present').map(e => e.name)].filter(Boolean), notes: notes.filter(n => n.kind !== '聊' || n.used_in_plan == null),
        cast,
        // 想法和办事请求一直保留到真正了结；只等答复的待办仍限最近 120 条。
        open: supply.filter(r => (r.type === '想法' && s.openIdeaIds.has(r.id)) || (r.todo && !r.closed_by && (r.todo_kind === 'action' || s.lastPos - r.pos <= 120))).map(r => ({ ...r, when: s.when(r) })),
        // 没着落的改变（用户 10/2）：在场的人弄出来的、还没人收拾的——几天没人碰就该长成后果
        loose: looseEnds(s.visible, { present: s.present, lastPos: s.lastPos, window: 300 }).map(l => ({ ...l, when: s.when({ pos: l.pos }) })),
        // 碰上了、还没下文的事（matters.mjs）：规划给它排后续，来由照它
        matters: matterBrief(supply.filter(r => {
            const response = responses.get(r.matter?.menu);
            return !refusalHold(r.matter?.menu) && !response?.completed && !(response?.refused && hasScopedResponse(response))
                && !response?.legacyRefusalSources?.some(link => link.part != null && link.targetId === r.id);
        }), { when: s.when }),
        money: moneyLines(buildLedger(s.visible, { named: namedParties(s.roster, s.userName), roster: s.roster.map(entry => entry.name).filter(Boolean), cast: s.roster, relation: rel, messages: s.messages, history: store.historyOf?.(chatKey) }), { name: '全局', when: s.when, max: 8, roster: castNames, relation: rel }).slice(1),
        absent: s.people().map(p => ({ ...p, level: s.closenessOf(p.person).level, lastSeen: p.lastPos < 0 ? '（还没出场，never）' : relativeDay(s.today - s.dayOf(p.lastPos), s.ts),
            status: [personState(p.person)?.status ?? (p.lastPos < 0 ? 'never' : '外头'), personState(p.person)?.way, personState(p.person)?.place ? `确知在${personState(p.person).place}` : null].filter(Boolean).join('，') })),
        menu, handovers: handovers.map(m => {
            const missed = m.missed ? previousItems.find(row => row.id === m.id) : null;
            const { entry, fit, contract, lead, signpost } = missed ?? {};
            return { entry, fit, contract, lead, signpost, ...m, response: responses.get(m.id), refusalPending: refusalHold(m.id) };
        }), bringNext: last?.bring_next ? JSON.parse(last.bring_next) : [],
        setup,
        intimateProgress: intimateProgressFor(store, records, chatKey, s, { items: intimateItems, responses }),
        // 储备线平时只给名字和条件（O-22）；转向对得上、手上的线在用、最近聊到了的给全文
        openReserve: reserveOpen(setup, { note: onPrepNote, thread, lines: [...(lastNode?.线 ?? []).map(l => l.名), ...menu.map(m => m.line)],
            text: [...s.messages.slice(-40).map(m => m.text), ...s.visible.filter(r => r.type === '想法' && s.openIdeaIds.has(r.id)).map(r => r.text)].join(' ') }),
        relations: rel,
        promises: (() => { try { return promiseBrief(store, records, chatKey, { ...s, visible: supply }); } catch { return []; } })(),
        signPicks: (() => { try { return picksOf(store, chatKey, s.messages, SIGN_PICKS_MAX); } catch { return []; } })(),
        // 势力账（Q-8）：各方之间、人的明面／实际归属、约定，全给并写明谁知道实情；外加素材包势力网里沾边的原作底子。
        factions: [...factionBrief(factionLedger(supply, { resolve: nameResolver(factionNet), dayOf: s.dayOf }), { net: factionNet, today: s.today, relDay: d => relativeDay(d, s.ts) }),
            ...(sit ? situationBrief(situationNow(sit, { proofLive: proof => timeBasisLive(store, records, chatKey, proof), storyId: s.chat.story_id, messages: s.messages, visibleIds: new Set(s.visible.map(r => r.id)), dayOf: s.dayOf, aftermathLive: situationAftermathCheck(store, records, chatKey, s.lastPos), live: moveLiveCtx(store, chatKey, { records: s.visible, principal: s.userName }) }), { today: s.today, relDay: d => relativeDay(d, s.ts), timeScale: s.ts }) : []),
            ...(() => { try { return activeLong(JSON.parse(store.getMeta?.(`long_events:${progressKeyOfChat(store, s.chat)}`) ?? '[]'), s.today, { lastPos: s.messages.at(-1)?.pos ?? null }); } catch { return []; } })()
                .map(e => `持续的事（${relativeDay(s.today - e.起, s.ts)}起，约 ${s.ts.span(e.天数)}；${e.谁会知道.length ? `${e.谁会知道.join('、')}知道` : '所有人都听说了'}）：${e.名}——${e.一句话}；眼下${e.阶段[e.第几阶段]}${e.阶段.length > e.第几阶段 + 1 ? `；之后：${e.阶段.slice(e.第几阶段 + 1).join(' → ')}` : ''}`)],
        currentRelations: rel ? current : null,
        prices: planPriceLines(prices),
        facts: planFactLines(facts),
        impulses: (() => { try { return JSON.parse(store.getMeta?.(`impulses:${chatKey}`) ?? '[]').slice(-6); } catch { return []; } })(),
        away: (store.absences?.(chatKey) ?? []).filter(a => a.story_status === 'ready' && a.from_pos != null && a.from_pos >= (last?.anchor_pos ?? -1)).flatMap(a => awayBrief(a.story, a.days)),
        // 前台最后几条原文（T-23 实测：卡和书都没写多少的局，账本里只有"说"，规划者看不到谁开店、谁是来客，把两个人的身份整个弄反了）。
        scene: s.messages.filter(m => !m.playerDm).slice(-SCENE_MESSAGES).map(m => `[${m.name ?? m.speaker}] ${String(m.text).replace(/<#[0-9.]+#>/g, '').replace(/\s+/g, ' ').trim().slice(0, SCENE_CHARS)}`),
    };
    // 备料、参谋备忘：点名按现在的开局单认；原规则已给全文的不占名额
    const extras = briefPrep(prep, { setup, open: base.openReserve, half: halfText, note: onPrepNote });
    Object.assign(base, { prep: extras.prep, pointed: extras.pointed });
    if (onBase) return onBase(base, { supply, board: planningBoard, setupKey: setupKeyOfChat(store, s.chat), isPlayer });   // 规划前备料只取材料：不压缩、不记 meta
    let intimateIds = [], historyStageVerdicts = [];
    const brief = withOptionalWait(store.optionalWaitMaterial?.(chatKey, cutoff) ?? [], budget, room => squeezeBrief(store, chatKey, { ...s, visible: supply }, base, { budget: room, last, lastNode, menu, extras,
        onIntimateHistory: onResponseBasis ? ids => { intimateIds = ids; } : undefined,
        onStageHistory: onResponseBasis ? sources => { historyStageVerdicts = sources; } : undefined }));
    if (onResponseBasis) {
        const basis = responseBasisFor(sourceStore, sourceRecords, chatKey, { through: cutoff, facts: responses,
            menuIds: [...new Set([...menu.map(m => m.id), ...handovers.map(m => m.id), ...intimateIds,
                ...rerollCandidates.filter(m => rerollTitles.includes(m.title)).map(m => m.id)])] });
        const conditions = stageReceiptBasis(lastNode);
        if (conditions !== undefined) basis.stageReceipt = { planId: last.id, conditions };
        if (stageVerdict) basis.stageVerdict = stageVerdictRef(stageVerdict);
        if (historyStageVerdicts.length) basis.historyStageVerdicts = historyStageVerdicts;
        onResponseBasis(basis);
    }
    return brief;
}
const SCENE_MESSAGES = 8, SCENE_CHARS = 500;

// 之前的节点（上一个以前的，从早到晚）：每个带编号、目标、结局
export const pastNodesOf = (store, chatKey, through = Infinity) => (store.readyPlans?.(chatKey) ?? []).slice(0, -1).filter(p => p.node)
    .map(p => ({ id: p.id, 目标: effectivePlanNode(store, chatKey, p)?.目标, verdict: verdictOf(store, chatKey, p.id, through) })).filter(n => n.目标);
export const RECENT_NODES = 5;   // 之前的节点压过时，最近几个一行
export const ACTIVE_MESSAGES = 300;   // 名册、关系表压过时：最近多少条消息里露过面、被提到的算活着（条数，不分时间尺度）
// "开局到现在"的大意（main 里便宜那档续写，存 story_sofar:<局>）：{ ids: [盖到的节点编号，从早到晚], text }
export const sofarOf = (store, progressKey) => { try { const v = JSON.parse(store.getMeta?.(`story_sofar:${progressKey}`) ?? 'null'); return v?.text && Array.isArray(v.ids) ? v : null; } catch { return null; } };

export function sofarMatches(store, chatKey, earlier, sofar, through = Infinity) {
    return !!sofar && sofar.ids.length <= earlier.length && sofar.ids.every((id, i) => earlier[i].id === id)
        && (sofar.stages ?? []).every((saved, i) => saved === false || (
            JSON.stringify(saved) === JSON.stringify(sofarStage(earlier[i]?.verdict))
            && stageVerdictLive(store, chatKey, saved?.ref, through)));
}

// 规划简报超了预算（章程 H4，用户 10/11）：按"远的先压"收。压的先后、各块配额见 planner.BRIEF_SHARES 那段注释。
// 没超：原样返回（和以前一字不差）。压过、或者压不下去的块超了：meta brief_cut:<窗口> 记一句，面板顶上提示一回（notice:<窗口>）。
// 备料截后半（参谋备忘、只有背景的备料）
const halfText = p => { const t = String(p); const cut = t.lastIndexOf('\n', Math.ceil(t.length / 2)); return `${t.slice(0, cut > 0 ? cut : Math.ceil(t.length / 2))}\n（太长，后半截略去了）`; };
function squeezeBrief(store, chatKey, s, base, { budget, last, lastNode, menu, extras, onIntimateHistory, onStageHistory }) {
    const stageSources = (nodes, earlier = []) => onStageHistory?.([...earlier, ...nodes.map(node => stageVerdictRef(node.verdict)).filter(Boolean)]);
    let openEvidenceBlock;
    const full = buildBrief(base, { onIntimateHistory, onOpenEvidence: block => { openEvidenceBlock = block; } });
    const metaKey = `brief_cut:${chatKey}`;
    let prev = null;
    try { prev = JSON.parse(store.getMeta?.(metaKey) ?? 'null'); } catch {}
    if (!(budget > 0) || full.length <= budget) {
        if (prev) store.setMeta?.(metaKey, 'null');
        stageSources(base.pastNodes);
        return full;
    }
    // 活着的人：开局单点了名的（主要、常联系）、在场的、玩家；最近 ACTIVE_MESSAGES 条或上一个节点开始以来露过面、被提到的；上一个节点里排过事、写过关系的
    const since = Math.min(s.lastPos - ACTIVE_MESSAGES, last?.anchor_pos ?? Infinity);
    const msgs = s.messages.filter(m => m.pos > since);
    const speakers = new Set(msgs.map(m => m.name).filter(Boolean));
    const blob = msgs.map(m => String(m.text ?? '')).join('\n');
    const named = new Set(s.roster.filter(e => e.role === '主要' || e.role === '常联系').map(e => e.name));
    const inNode = new Set([...menu.filter(m => last && m.plan_id === last.id).map(m => m.who), ...(lastNode?.关系 ?? []).flatMap(r => [r.谁, r.对谁])]);
    const crew = new Set(base.crew?.names ?? []);   // 主角团（章程 K1）一直算活着
    const same = nameFinder(base.relations, s.roster.map(e => e.name)).same;   // 备料候选写到的人按名册和关系表认，也算活着
    const alive = name => !!name && (extras.people.some(n => same(n, name) || same(n.replace(/\s*[（(][^（()）]*[）)]$/, ''), name)) || named.has(name) || crew.has(name) || s.present.includes(name) || name === s.userName || inNode.has(name) || speakers.has(name) || (name.length >= 2 && blob.includes(name)));
    const castView = { cast: base.cast.filter(e => alive(e.name)), castQuiet: base.cast.filter(e => !alive(e.name)), relKeep: p => [p.名, ...(p.又名 ?? [])].some(alive) };
    // 这一局到现在：最近 R 格逐条（R 从节奏表取，格＝这一局的单位），再往前到上一个节点开始按场次
    const recentMax = paceOf(store.setupOf?.(setupKeyOfChat(store, s.chat))?.data ?? null, s.ts).recent;
    const nodeStart = last?.anchor_pos != null ? s.dayOf(last.anchor_pos) : -Infinity;
    const episodes = store.episodesOf?.(chatKey) ?? [];
    const storyView = R => { const L = storyLayers(s.visible, { dayOf: s.dayOf, today: s.today, when: d => relativeDay(d, s.ts), recent: R, nodeStart, episodes }); return { story: L.days, storyCut: 0, lasting: L.lasting, storyLayer: layerNote(R, s.ts, { node: nodeStart > -Infinity }) }; };
    // 之前的节点：最近 RECENT_NODES 个一行，更早的用写好的大意（盖到的节点对得上才用；没写成就照旧一行一个）
    const earlier = base.pastNodes.slice(0, -RECENT_NODES);
    const sofar = sofarOf(store, progressKeyOfChat(store, s.chat));
    const sofarOk = earlier.length > 0 && sofarMatches(store, chatKey, earlier, sofar, s.lastPos);
    const pastView = sofarOk ? { pastSofar: { text: sofar.text, count: sofar.ids.length }, pastNodes: base.pastNodes.slice(sofar.ids.length) } : {};
    const lv = { cast: 0, story: 0, past: 0, prep: 0 };
    const render = () => buildBrief({ ...base, ...(lv.cast ? castView : {}), ...(lv.story ? storyView(recentMax - lv.story + 1) : {}), ...(lv.past ? pastView : {}), ...(lv.prep ? { prep: extras.slim } : {}) }, { onIntimateHistory });
    const steps = [
        { blocks: ['名册', '关系表'], go: () => !lv.cast && (lv.cast = 1) },
        ...Array.from({ length: recentMax }, (_, i) => ({ blocks: ['这一局到现在'], go: () => lv.story === i && (lv.story = i + 1) })),
        { blocks: ['之前的节点'], go: () => !lv.past && sofarOk && (lv.past = 1) },
        { blocks: ['备料'], go: () => !lv.prep && base.prep.length > 0 && (lv.prep = 1) },
    ];
    let text = full;
    // 头一轮只压超了自己配额的块；还超就第二轮不看配额接着压
    for (const round of [1, 2]) for (const st of steps) {
        if (text.length <= budget) break;
        if (round === 1) { const sz = briefBlocks(text); if (st.blocks.reduce((n, b) => n + sz[b], 0) <= st.blocks.reduce((n, b) => n + BRIEF_SHARES[b] * budget, 0)) continue; }
        if (st.go()) text = render();
    }
    if (lv.past) stageSources(pastView.pastNodes, (sofar.stages ?? []).flatMap(saved => saved?.ref ? [saved.ref] : []));
    else stageSources(base.pastNodes);
    const sizes = briefBlocks(text);
    const over = UNSQUEEZED.filter(b => sizes[b] > BRIEF_SHARES[b] * budget);
    const excess = Math.max(0, text.length - budget);
    const affected = excess ? Object.keys(BRIEF_SHARES).filter(b =>
        b === openEvidenceBlock || sizes[b] > BRIEF_SHARES[b] * budget) : [];
    const done = [
        lv.cast && '名册、关系表只给最近露过面的人，其余只列名字',
        lv.story && `这一局到现在只有最近 ${recentMax - lv.story + 1} ${s.ts.word}逐条，再往前按场次经过`,
        lv.past && `之前的节点只有最近 ${RECENT_NODES} 个一行，更早的并成一段大意`,
        lv.prep && extras.dropped && '备料省去背景说明',
        lv.prep && extras.halved && '备料截了一半',
    ].filter(Boolean);
    const info = { at: s.lastPos, before: full.length, after: text.length, budget, steps: done, over, excess, affected,
        text: `规划简报 ${full.length} 字，超了预算 ${budget}：${done.length ? `${done.join('；')}，压到 ${text.length} 字` : '能压的都没压下去'}${over.length ? `；${over.join('、')}超了配额，不压，照给` : ''}` };
    store.setMeta?.(metaKey, JSON.stringify(info));
    // 压法变了才提示一回（同一局每次重攒都一样就不再弹）
    if (JSON.stringify([prev?.steps, prev?.over]) !== JSON.stringify([done, over]))
        store.setMeta?.(`notice:${chatKey}`, JSON.stringify({ id: `brief-cut:${s.lastPos}:${done.length}`, text: done.length ? '规划简报按远近压过了' : '规划简报超了预算（设定、上一个节点、开着的事不压，照给了）' }));
    return text;
}

// 节点检查那一问的材料：规划之后记下的事（至多 60 条，太长的截断）。
export function nodeCheckLines(store, records, chatKey, planId, through = null, { withSources = false } = {}) {
    const s = storyContext(store, records, chatKey, { through });
    const plan = store.planById(planId);
    const since = plan?.anchor_pos ?? -1;
    return s.visible.filter(r => r.pos > since && r.type !== '时间').slice(-60).map(r => {
        const heading = `· ${s.when(r)} ${r.holder_name ?? r.holder}：`;
        if (!withSources) return heading + String(r.text).slice(0, 200);
        const parts = sliceParts(recordParts(r), 200);
        return { ...r, text: heading + partsText(parts), [TEXT_PARTS]: parts };
    });
}
// 节点检查顺带看的（章程 K1，替换 F2 的"接了的有没有后续"）：这一份规划"口子"里答了续的那几件——原来那件 → 接着它的那件（这一份里同题的那件到了哪一步）；
// 和眼下还排着的事。不再挑"接了却没后续的"（每件事只往下长、收不住）
const STEP_WORDS = { waiting: '还排着', pocket: '在口袋里', shown: '拿出来了', used: '用上了', sunk: '沉底了', sunk_told: '沉底了', void: '撤了', expired: '过期了' };
export function nodeCheckTaken(store, records, chatKey, planId) {
    const plan = store.planById(planId);
    let node = null;
    node = effectivePlanNode(store, chatKey, plan);
    const refusalHold = refusalState(store, records, chatKey, { through: store.currentMessages(chatKey).at(-1)?.pos ?? -1 }).hold;
    const menu = store.menuOf(chatKey).filter(m => !fulfillmentWithdraws(m));
    const bare = t => String(t ?? '').trim();
    const continued = (Array.isArray(node?.口子) ? node.口子 : []).filter(g => g?.处理 === '续' && bare(g.题)).slice(0, 12).map(g => {
        const next = bare(g.续成) ? menu.find(m => m.plan_id === planId && bare(m.title) === bare(g.续成)) ?? null : null;
        return `· 「${bare(g.题)}」→「${bare(g.续成) || '（没写接着它的那件）'}」${next && !refusalHold(next.id) ? `：${next.who}，${STEP_WORDS[next.status] ?? next.status}；${String(next.surface ?? '').slice(0, 80)}` : ''}`;
    });
    const queued = menu.filter(m => !refusalHold(m.id) && ['waiting', 'pocket'].includes(m.status)).slice(0, 20).map(m => `· ${m.line ? `〔${m.line}〕` : ''}${m.who}「${m.title}」：${String(m.surface ?? '').slice(0, 80)}`);
    // 大跳当换幕（D-297，T149a）：这一份规划是跳之前排的、交代跳的那条还在，就顺带问原目标还成立否（不另加触发）
    let jump = null;
    try { jump = JSON.parse(store.getMeta?.(`skip_scene:${chatKey}`) ?? 'null'); } catch {}
    // 交代跳的那条从正文推出，挂版且原字不变（主件 text）
    const live = jump && jump.planId === planId && !!store.historyOf?.(chatKey).sees(chatKey, jump.pos, jump.fp, jump.sid, 'text');
    return { continued, queued, ...(live ? { sceneSkip: sceneSkipLines(jump, scaleFor(store, chatKey)) } : {}) };
}

// 离开期间推演（away.mjs）要的材料：这一局此刻的账，外加最后那一幕的原文、程序按亲疏算的"谁找过用户"。
// 规划前备料的材料（prep.mjs）：选题依据、全部在用人物、整张卡（主要、常联系、新面孔在前）、关系表、开局单、账本（新的在前）、最近 40 条原文、兴头。
// planId：这次要规划的那一条（原因、判断依据、重排都从它来）。记录和认人都用规划简报那一份。
export function prepMaterial(store, records, chatKey, { library = [], through = null, planId = null } = {}) {
    const plan = planId == null ? null : store.planById(planId), sourceStore = store;
    let v = null;
    try { v = JSON.parse(store.getMeta?.(`plan_verdict:${planId}`) ?? 'null'); } catch {}
    const { base, supply, board, setupKey, isPlayer } = planBrief(store, records, chatKey, { reason: plan?.reason ?? null, rerollOf: Number(store.getMeta?.(`replan_of:${planId}`)) || null, through,
        onBase: (base, more) => ({ base, ...more }) });
    ({ store, records } = planningView(store, allRecords(records, chatKey), chatKey, through));
    const s = storyContext(store, records, chatKey);
    const order = { 主要: 0, 常联系: 1, 新面孔: 2, 可能登场: 3, 路过: 4 };
    const inPlay = s.roster.filter(inUse).sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9));
    const rel = base.relations, names = inPlay.map(e => e.name);
    const row = name => personOf(rel, name, names);
    const person = e => ({ name: e.name, role: e.role, now: row(e.name)?.现在 || '', hook: e.hook ?? '', when: row(e.name)?.何时来 || '' });
    const cards = inPlay.map(e => {
        const card = store.profileOf?.(e.avatar)?.card_text ?? '';
        const text = [card.slice(0, 6000), e.hook && `是谁：${e.hook}`, e.interests && `兴趣和习惯：\n${e.interests}`].filter(Boolean).join('\n');
        return text ? { name: e.name, role: e.role, text } : null;
    }).filter(Boolean);
    const setup = store.setupOf?.(setupKey)?.data;
    const split = setup ? splitReserve(setup, { omitTheme: true }) : { rest: '', reserve: '' };
    // 进没进过场看实际记录（场面表、开过口、账本里玩家知道的他说的做的；开局单预置的不算），不看档位。同名分不清是哪张卡的不算
    const state = new Map((board?.people ?? []).map(p => [p.avatar, p]));
    const here = e => state.get(e.avatar)?.status === 'present';
    const entered = e => (p => ['present', 'remote', 'away'].includes(p?.status) || p?.status === 'absent' && !p.plan?.seed)(state.get(e.avatar)) || s.messages.some(m => !m.is_user && m.speaker === e.avatar)
        || supply.some(r => (r.type === '说' || r.type === '做') && !r.known?.some(k => String(k?.key ?? '').startsWith(SEED))
            && resolveIdentity(inPlay, r.holder_name).person === e && knownIn(r.audience, s.userName ?? '玩家', (a, b) => a === b || isPlayer(a)));   // 玩家还没发言时认不出名字，按默认称呼认
    const node = base.lastNode;
    const byId = new Map(records.visible(chatKey, { all: true, through: s.messages.at(-1)?.pos ?? -1 }).map(r => [r.id, r]));   // 合成条目引到的旧记录也要查得到
    const basis = {
        reason: plan?.reason ?? null, verdict: v?.verdict ?? null, thread: v?.thread ?? null,
        past: sourceStore.pastIdeas?.(chatKey, { through: through ?? Infinity, replacing: Number(store.getMeta?.(`replan_of:${planId}`)) || null }) ?? [],
        notes: base.notes.map(n => ({ kind: n.kind, text: n.text })),
        foreign: planRoster(store, setupKey, { chatKey }).foreign,
        place: board?.camera?.place ?? null,
        categories: setup?.类别 ?? [],
        lines: [...new Set([...(node?.线 ?? []).map(l => l.名), ...base.menu.map(m => m.line)].filter(Boolean))],
        reserves: (setup?.储备线 ?? []).map(reserveLabel),
        wishes: [...(node?.主角团 ?? []), ...(node?.要紧的人 ?? [])].filter(p => p?.谁 && !isPlayer(p.谁))
            .map(p => ({ name: p.谁, text: [p.想干 && `想干：${p.想干}`, p.下一步 && `下一步：${p.下一步}`, ...mindCells(p.心思, ['想要', '出发点', '打算'])].filter(Boolean).join('；') })).filter(w => w.text),
        crew: (base.crew?.names ?? []).map(n => ({ name: n, turf: row(n)?.地盘, skill: row(n)?.本事 })).filter(c => c.turf || c.skill),
        open: [...base.open.map(r => ({ text: `${r.when} ${r.holder_name ?? r.holder}：${r.text}`, note: knownNote(r) })),
            ...(base.eventGroups?.open ?? []).map(item => ({ text: planEventLines([item])[0].slice(2), note: sharedNote(item.ids.map(id => byId.get(id))) }))],
        close: inPlay.filter(e => !isPlayer(e.name) && (here(e) || e.role === '主要' || e.role === '常联系'))
            .map(e => ({ name: e.name, role: e.role, here: here(e), hook: e.hook, likes: profileParts(e.interests)['兴趣和习惯'].join('；') })),
        never: inPlay.filter(e => !isPlayer(e.name) && !entered(e)).map(person),
    };
    let impulses = [];
    try { impulses = JSON.parse(store.getMeta?.(`impulses:${chatKey}`) ?? '[]').filter(x => stillThere(x.at, s.messages, (a, b) => !!store.sameMessage?.(a, b))).slice(-6); } catch {}   // 先滤掉截止以后冒的，再取最近几条
    return {
        userName: s.userName ?? '玩家', persona: base.persona, basis, people: inPlay.map(person), cards, library, impulses,
        relations: rel ? relationsText(rel) : '',
        setup: split.rest, reserve: split.reserve, reserves: setup?.储备线 ?? [],
        story: [...supply].reverse().map(r => `· ${s.when(r)} ${r.holder_name ?? r.holder}〔${r.type}〕：${r.text}${knownNote(r)}`),
        scene: s.messages.filter(m => !m.hidden && !m.playerDm).slice(-40).map(m => `[${m.name ?? m.speaker}] ${String(m.text).replace(/<#[0-9.]+#>/g, '').trim().slice(0, 800)}`),
    };
}

// 兴头那一问的材料（scene.mjs）：最后几条原文、在场的人各自的底子（兴趣和习惯、往事、嘴上、亲近）和跟玩家眼下的关系、
// 不在场的熟人、排着的事、最近冒过的兴头、这一局讲过的往事、玩家这阵是不是只跟着。
export const IMPULSE_LIFE = 6;
const goalOf = m => { try { return (typeof m?.trig === 'string' ? JSON.parse(m.trig) : m?.trig)?.goal || ''; } catch { return ''; } };
export function earlyEligible(m, menu, { node = null, players = [], names = [] } = {}) {
    if (!m || m.status !== 'waiting' || candidateBlocked(m)) return false;
    const ttl = ttlOf(m);
    let trigger = m.trigger ?? m.trig;
    try { if (typeof trigger === 'string') trigger = JSON.parse(trigger); } catch { return false; }
    if (!ttl || ttl.follow === '时间' || ttl.kind === '当天' || trigger?.time || trigger?.goal || m.promise_ref != null || m.promiseRef != null || datedEvent(m, { node })) return false;
    if (entryOf(m) === '到现场') {
        const goers = String(m.goer ?? '').split(/[、,，和与及]/).map(n => n.trim()).filter(Boolean);
        if (!goers.length || goers.some(n => /^(?:玩家|主角)/.test(n) || players.some(p => sameName(n, p, names)))) return false;
    }
    return true;
}

// 两路检查在请求前固定同一快照；迟回包只按当时的锚点写，不能挂到后来消息上。
export function writeNodeVerdict(store, chatKey, planId, verdict, at, stageReceipt, stageCheck = null) {
    const priority = { 转向: 4, 弄断: 4, 算成: 3, 落空: 3, 变了: 2 };
    if (!priority[verdict?.result] || !String(verdict.why ?? '').trim()) return false;
    if (store.lastReadyPlan(chatKey)?.id !== planId || store.lastPlan(chatKey)?.id !== planId) return false;
    const messages = store.currentMessages(chatKey);
    const live = a => a?.fp && Number.isInteger(a.pos) && !!messageIn(messages, a);
    if (!live(at)) return false;
    const evidence = stageProof(stageCheck, verdict.stageWhy ?? verdict.why, verdict.stageReferences);
    if (evidence === null || evidence && !stageProofLive(store, chatKey, evidence, at.pos)) return false;
    if (stageReceipt !== undefined) {
        const condition = stageAt(store, chatKey, planId, at.pos);
        if (condition?.basis !== stageReceipt || verdict.result === '算成' && condition.pending) return false;
    }
    const old = verdictOf(store, chatKey, planId);
    if (old && live(old.at) && (old.at.pos > at.pos || (old.at.pos === at.pos && (priority[old.result] ?? 0) >= priority[verdict.result]))) return false;
    const next = { result: verdict.result, why: verdict.why, ...(verdict.thread ? { thread: verdict.thread } : {}), at: { pos: at.pos, fp: at.fp, ...(evidence && at.sid ? { sid: at.sid } : {}) }, stageReceipt,
        ...(evidence ? { origin: chatKey, evidence } : {}) };
    const owner = store.planById?.(planId)?.chat_key ?? chatKey;
    const stored = storedNodeVerdict(store, planId), branches = stored?.branches;
    store.setMeta(`node_verdict:${planId}`, JSON.stringify(owner === chatKey
        ? { ...next, ...(branches ? { branches } : {}) }
        : { ...stored, branches: { ...branches, [chatKey]: next } }));
    return true;
}

// 写入前重新取菜单、约定、叠场和过期状态，拒绝已经变化的回包。
export function advanceImpulse(store, records, chatKey, id, at, { expected = null, knownWhy = '' } = {}) {
    const s = storyContext(store, records, chatKey);
    if (!at?.fp || !messageIn(s.messages, at)) return null;
    if (expected) {
        if (store.lastReadyPlan(chatKey)?.id !== expected.planId || store.lastPlan(chatKey)?.id !== expected.planId) return null;
        if (JSON.stringify(s.messages.map(m => [m.pos, m.fp])) !== JSON.stringify(expected.messages)) return null;
        if (JSON.stringify(s.present) !== JSON.stringify(expected.present)) return null;
    }
    const menu = menuDays(store, store.menuOf(chatKey), s.firm.dayOf), item = menu.find(m => m.id === id);
    const { node } = latestNode(store, chatKey), names = activeRoster(s.roster).map(p => p.name);
    const players = [s.userName, ...(store.playerNames?.(s.chat.story_id, chatKey) ?? [])].filter(Boolean);
    if (!earlyEligible(item, menu, { node, players, names })) return null;
    const rel = store.relationsOf?.(setupKeyOfChat(store, s.chat));
    const promised = promisesNow(store, records, chatKey, { ...s, present: s.present, rosterNames: names, rel: rel ? normalizeRelations(rel) : null, setup: store.setupOf?.(setupKeyOfChat(store, s.chat))?.data });
    const board = boardFor(store, records, chatKey, { present: s.present, recentUser: '', timeline: timelineFor(store, records, chatKey, s.messages) });
    const gone = pocketGone(store, records, chatKey, { ...s, today: s.firm.today, dayOf: s.firm.dayOf, rosterNames: names, board, here: s.present });
    const stacked = pocketStack(store, records, chatKey, { ...s, menu, rosterNames: names });
    const contentTier = activeIntimate(intimateSetup(store, chatKey)).length ? promptOptionsFor(store, chatKey).tier : null;
    const scenePlace = pocketScenePlace(store, chatKey, board, s.messages);
    const placeNames = routePlaces(store, records, chatKey, nameFinder(rel ? normalizeRelations(rel) : null, names), s.messages);
    const refusalHold = refusalState(store, records, chatKey, { through: s.messages.at(-1)?.pos ?? -1 }).hold;
    const ctx = { refusalHold, today: s.firm.today, start: s.timeline.start, part: s.timeline.part, at: s.lastPos, hold: promised.hold, gone, stacked, exhausted: supplyEligibility(store, records, chatKey), pace: paceFor(store, chatKey), timeScale: s.ts, contentTier, visible: s.visible, messages: s.messages, notHere: m => !atEventPlace(m, scenePlace, placeNames) };
    const entry = menu.some(hasPocketAccess) ? contactEntryContext(store, chatKey, { messages: s.messages }) : {};
    const gate = pocketGate(menu, { ...ctx, ...entry, ...sceneOrderContext(store, records, chatKey, {
        messages: s.messages, visible: s.visible, here: s.present, names, agreed: promised.agreed, node }) });
    // 普通待选件仍等普通步进。已核入口里当前合格的竞争者才先计入本轮。
    for (const candidate of gate.ready) {
        if (candidate.id !== id && hasPocketAccess(candidate) && gate.canEnter(candidate.id)) gate.take(candidate);
    }
    if (!gate.canEnter(id, { ignoreReadyDay: true })) return null;
    store.updateMenu(chatKey, id, { status: 'pocket', pocket_day: s.firm.today, at, by: '兴头', ...(knownWhy && item.who ? { why: knownWhy } : {}) });
    return item;
}
// 来源由现有调用方带入；这里只读已有结果，不补跑任何推演。
export function driveMaterial(store, records, chatKey, { seeds = [], prices = null, sit = null, context = null, node = undefined, planId = undefined, availability = null } = {}) {
    const s = context ?? storyContext(store, records, chatKey);
    const plan = planId === undefined ? (node === undefined ? store.lastReadyPlan?.(chatKey) : null) : store.planById?.(planId);
    if (node === undefined) node = effectivePlanNode(store, chatKey, plan, { messages: s.messages });
    else node = effectiveNode(node, staleMindReasons(store, plan?.id), { ...nodeContext(store, chatKey), messages: s.messages });
    const meta = (key, fallback) => { try { return JSON.parse(store.getMeta?.(key) ?? 'null') ?? fallback; } catch { return fallback; } };
    const menu = menuDays(store, store.menuOf(chatKey), s.dayOf);
    const names = activeRoster(s.roster).map(p => p.name), rows = [];
    const add = (from, ref, who, text, extra = {}) => { if (text) rows.push({ from, ref, who: [...new Set(who.filter(Boolean))], text, kind: '事实', ...extra }); };
    const linksOf = r => [r?.matter?.menu != null ? `menu:${r.matter.menu}` : null].filter(Boolean);
    const owner = r => [r.holder_name ?? s.roster.find(p => p.avatar === r.holder)?.name].filter(Boolean);
    const live = s.visible.filter(r => !r.superseded_by && !r.closed_by);
    const selected = meta(`world_used:${progressKeyOfChat(store, s.chat)}`, []).filter(r => typeof r === 'object' && !!messageIn(s.messages, r) && s.dayOf(r.pos) === s.today).at(-1);
    const seed = selected && seeds?.find(e => e.i === selected.i);
    if (seed) add('环境', `seed:${seed.i}`, [], seed.text, { kind: '底色', pos: selected.pos });
    for (const e of activeLong(meta(`long_events:${progressKeyOfChat(store, s.chat)}`, []), s.today, { lastPos: s.lastPos }))
        add('环境', `long:${e.起}:${e.名}`, e.谁会知道, `${e.名}：${e.一句话}；眼下${e.阶段[e.第几阶段]}`, { pos: e.起_pos });
    if (prices?.items?.length) driftItems(prices.items, { seed: s.chat.story_id, day: s.today, timeScale: s.ts }).forEach((e, i) => {
        if (e !== prices.items[i]) add('环境', `price:${e.name}`, [], `${e.name}：${e.note}`, { kind: '底色', pos: s.lastPos });
    });
    const weather = (store.stateNotesOf?.(chatKey) ?? []).filter(n => n.aspect === '天气' && s.dayOf(n.pos) === s.today && n.pos <= s.lastPos).at(-1);
    if (weather) add('环境', `weather:${weather.pos}`, [], weather.text, { kind: '底色', pos: weather.pos });
    const ledger = factionLedger(live, { dayOf: s.dayOf });
    for (const r of [...ledger.deals, ...ledger.allegiances, ...ledger.stances])
        add('环境', `record:${r.id}`, [...r.knownBy], r.text, { pos: r.pos });
    if (sit) {
        const now = situationNow(sit, { proofLive: proof => timeBasisLive(store, records, chatKey, proof), storyId: s.chat.story_id, messages: s.messages, visibleIds: new Set(s.visible.map(r => r.id)), dayOf: s.dayOf, aftermathLive: situationAftermathCheck(store, records, chatKey, s.lastPos) });
        for (const o of now.outcomes) {
            const r = live.find(r => r.id === o.record_id);
            if (r) add('环境', `record:${r.id}`, owner(r), r.text, { pos: r.pos, links: linksOf(r) });
        }
    }
    for (const [i, h] of (node?.心事 ?? []).entries())
        add('人', h.编号 ?? `held:${plan?.id}:${i}`, [h.谁], [h.处置, h.开口条件, h.事, h.说的场合].filter(Boolean).join('；'), { kind: '候选', pos: plan?.anchor_pos });
    for (const p of [...(node?.主角团 ?? []), ...(node?.要紧的人 ?? [])]) {
        const mind = p.心思 ? Object.entries(p.心思).filter(([, v]) => typeof v === 'string').map(([k, v]) => `${k}：${v}`).join('；') : '';
        add('人', `mind:${plan?.id}:${p.谁}`, [p.谁], [p.想干, p.下一步, mind].filter(Boolean).join('；'), { kind: '候选', pos: plan?.anchor_pos });
    }
    const recentRelations = new Set([...currentRelations(null, { records: live, roster: names }).dir.values()].map(r => r.id));
    const moneyMoves = new Set(buildLedger(live, { roster: names, cast: s.roster, relation: normalizeRelations(store.relationsOf?.(setupKeyOfChat(store, s.chat))), messages: s.messages, history: store.historyOf?.(chatKey) }).moves.map(r => r.id));
    for (const r of live) {
        const who = owner(r);
        if (r.type === '余波' && afterLines([r], { name: who[0], dayOf: s.dayOf, today: s.today, lastPos: s.lastPos + 1, recent: 0, timeScale: s.ts }).length)
            add('人', `record:${r.id}`, who, `${r.text}${r.relation?.until ? `；等到${r.relation.until}才过去` : ''}`, { pos: r.pos, links: linksOf(r) });
        if (r.type === '关系' && recentRelations.has(r.id) && s.lastPos - r.pos <= ACTIVE_MESSAGES)
            add('人', `record:${r.id}`, who, r.text, { pos: r.pos, links: linksOf(r) });
        if (s.lastPos - r.pos <= ACTIVE_MESSAGES && (moneyMoves.has(r.id) || (r.type === '做' && r.matter?.menu != null)))
            add('人', `record:${r.id}`, who, r.text, { pos: r.pos, links: linksOf(r) });
    }
    // 用现成事账判是否仍有效；归并仅接受明确 promise_ref / matter.menu，不采用文字相似度。
    const tl = s.timeline ?? timelineFor(store, records, chatKey, s.messages);
    const pending = foldPending({ records: live, messages: s.messages, menu, timeline: tl, rosterNames: names,
        receiptRoster: () => store.receiptRosterOf?.(chatKey),
        relation: normalizeRelations(store.relationsOf?.(setupKeyOfChat(store, s.chat))), named: namedParties(s.roster, s.userName) });
    const byRecord = new Map(live.map(r => [r.id, r]));
    for (const p of pending.items.filter(p => ['约定', '钱'].includes(p.kind) && ['排着', '等着', '到了'].includes(p.status))) {
        const r = byRecord.get(p.source.id);
        if (!r) continue;
        const due = p.when ?? dueOf(r.money?.every || r.text, { saidDay: s.dayOf(r.pos), timeScale: s.ts });
        if (!due || !Number.isFinite(due.day)) continue;
        // T275：记在私信楼上的事，收件人也知情（别的记录照旧只标持有人）
        const dmAt = store.playerDmFloors?.(chatKey).get(r.fp)?.own;   // 几位收件人时逐个记上
        add('事', `record:${r.id}`, dmAt ? [...new Set([...owner(r), ...dmAt.map(to => to.name ?? s.roster.find(p => p.avatar === to.avatar)?.name)])] : owner(r), `${r.text}；时间：${r.promise?.when || r.money?.every || s.when({ pos: r.pos })}`, { pos: r.pos, links: linksOf(r) });
    }
    availability ??= pocketAvailabilityFor(store, records, chatKey, { menu, messages: s.messages, timeline: s.timeline, present: s.present });
    const complete = m => !m.after_title || menu.some(p => p.id !== m.id && p.plan_id === m.plan_id && p.title === m.after_title && ['shown', 'used'].includes(p.status));
    const refusalHold = refusalState(store, records, chatKey, { through: s.messages.at(-1)?.pos ?? -1 }).hold;
    const next = menu.filter(m => !refusalHold(m.id) && !optionalWaitBlocked(m) && ['waiting', 'pocket'].includes(m.status) && focusLine(m, node) && complete(m) && !goalOf(m)
        && (!hasPocketAccess(m) || availability?.get(m.id)?.allowed !== false))
        .sort((a, b) => a.ready_day - b.ready_day || a.id - b.id)[0];
    if (next) {
        const promise = byRecord.get(next.promise_ref);
        add('事', `menu:${next.id}`, promise ? owner(promise) : [next.who], `${next.title}：${next.surface}`, { kind: '候选', line: next.line, pos: next.anchor_pos ?? plan?.anchor_pos,
            links: next.promise_ref != null ? [`record:${next.promise_ref}`] : [] });
    }
    const lines = (node?.线 ?? []).map(l => ({ name: l.名, refs: menu.filter(m => m.line === l.名).flatMap(m => [`menu:${m.id}`, ...(m.promise_ref != null ? [`record:${m.promise_ref}`] : [])]) }));
    return readDrive(rows, { focus: node?.焦点线 ?? lines.find(l => focusLine({ line: l.name }, node))?.name, lines, names: s.present });
}

export function sceneMaterial(store, records, chatKey, sources = {}) {
    const s = storyContext(store, records, chatKey);
    const seen = new Set();
    const uniq = list => list.filter(e => !seen.has(e.name) && seen.add(e.name));
    const rosterNames = s.roster.map(e => e.name);
    const setupKey = setupKeyOfChat(store, s.chat);
    const setup = store.setupOf?.(setupKey)?.data ?? null;
    const rel = (r => (r ? normalizeRelations(r) : null))(store.relationsOf?.(setupKey));
    const now = rel ? relationsNow(store, chatKey, rel, s.visible, rosterNames) : new Map();
    const same = (a, b) => a === b || sameName(a, b, rosterNames) || (!!rel && !!personOf(rel, a, rosterNames) && personOf(rel, a, rosterNames) === personOf(rel, b, rosterNames));
    const routes = new Map();
    const routeFor = name => { if (!routes.has(name)) routes.set(name, availableWays(store, chatKey, name, s.userName, s.messages, rosterNames)); return routes.get(name); };
    // 他和玩家眼下的关系：后来的变化（记账、规划）优先，没有就用关系表里开场时的
    const withUser = name => {
        if (!s.userName) return null;
        for (const [k, v] of now) { const [a, b] = k.split('\u0001'); if ((same(a, name) && same(b, s.userName)) || (same(b, name) && same(a, s.userName))) return v.text; }
        return (rel ? personOf(rel, name, rosterNames) : null)?.关系?.find(r => same(r.对, s.userName))?.是 ?? null;
    };
    const tl = s.timeline, members = memberList(store, chatKey).filter(isCard);
    const due = s.visible.some(r => r.promise) ? promisesNow(store, records, chatKey, { ...s, rosterNames, rel, setup, tl }).allStages
        .filter(({ p, stage }) => stage === 'today' && !p.r.superseded_by) : [];
    const menu = store.menuOf?.(chatKey) ?? [], last = s.messages.at(-1);
    const refusalHold = refusalState(store, records, chatKey, { through: last?.pos ?? -1 }).hold;
    const availability = pocketAvailabilityFor(store, records, chatKey, { menu, messages: s.messages, timeline: tl, present: s.present });
    const offered = menu.filter(m => !candidateBlocked(m) && !refusalHold(m.id) && ['pocket', 'shown'].includes(m.status) && availability.get(m.id)?.allowed !== false && m.held_pos === last?.pos - 1);
    const present = uniq(s.present.filter(n => n && n !== s.userName).map(n => ({ name: n, entry: roleOf(s.roster, n) })))
        .map(({ name, entry }) => {
            const card = members.length ? resolveIdentity(members, name).person : entry;
            const avatar = card && isCard(card) ? card.avatar : null;
            const knows = due.length && avatar ? store.recordKnowledgeFor?.({ chatKey, avatar, kind: 'card' }, { speakerName: name, projected: true }) : null;
            const duePromises = due.filter(({ p }) => knows?.(p.r).allow && !p.r.refused_by?.some(r => r.holder === avatar))
                .map(({ p }) => retime(p.r.raw_text ?? p.r.text, p.saidDay, s.today, s.ts));
            const recentOffers = avatar && last?.speaker === avatar ? offered.filter(m => m.held_by === name).map(m => m.surface) : [];
            return { name, ...(avatar ? { avatar } : {}), level: s.closenessOf(name, entry).level, parts: profileParts(entry?.interests), withUser: withUser(name), duePromises, recentOffers };
        });
    const offstage = uniq(s.roster.filter(e => ['常联系', '新面孔', '可能登场'].includes(e.role) && !s.present.includes(e.name) && (e.interests || e.hook || routeFor(e.name).length)))
        .map(e => ({ ...e, c: s.closenessOf(e.name, e) })).sort((a, b) => (b.c.score ?? 0) - (a.c.score ?? 0)).slice(0, 6)
        .map(({ c, ...e }) => ({ name: e.name, role: e.role, level: c.level, parts: profileParts(e.interests), hook: e.hook, route: routeFor(e.name) }));
    let recent = [], told = [];
    try { recent = JSON.parse(store.getMeta?.(`impulses:${chatKey}`) ?? '[]'); } catch {}
    // 删回去以后，被删那段里冒过的兴头不算"刚冒过"（不然位置比眼下还靠后，隔多久都算没隔够，就地的一个也出不来）
    recent = recent.filter(x => stillThere(x.at, s.messages, (a, b) => !!store.sameMessage?.(a, b)));
    try { told = JSON.parse(store.getMeta?.(`told:${progressKeyOfChat(store, s.chat)}`) ?? '[]'); } catch {}
    // 讲过的往事挂在写它的那条消息上：那条还在本窗口才算讲过（分叉前共有的 fp 相同所以继承，分叉后各自不同所以不串，删回去也撤得掉）。旧数据只有 at 没有 fp，stillThere 按位置算。
    told = told.filter(t => t && stillThere({ pos: t.at, fp: t.fp }, s.messages, (a, b) => !!store.sameMessage?.(a, b)));
    const { plan, node: originalNode } = latestNode(store, chatKey);
    const node = originalNode;
    const drive = driveMaterial(store, records, chatKey, { ...sources, context: s, node, planId: plan?.id ?? null, availability }).filter(r => !r.ref.startsWith('weather:'));
    const weatherNote = (store.stateNotesOf?.(chatKey) ?? []).findLast(n => n.aspect === '天气' && n.pos <= s.lastPos);
    const weather = stateCleared(weatherNote?.text) ? '' : weatherNote && s.dayOf(weatherNote.pos) === s.today
        ? weatherNote.text : clockNow(tl.start, { today: tl.today, part: tl.part ?? tl.coarsePart, seed: tl.seed })?.weather;
    return {
        drive, focus: node?.焦点线 ?? null, goal: node?.目标 ?? '', weather,
        userName: s.userName ?? '玩家', today: s.today, setup: staleBackstory(setup, s.visible, s.userName), present, offstage, recent, told,
        passive: passiveUser(s.messages), storyId: s.chat.story_id,
        // 手边的事：在场的人留下的、还没着落的改变（弄坏、弄乱、借了），给"顺手"当候选（用户 10/2）
        loose: looseEnds(s.visible, { present: s.present, lastPos: s.messages.at(-1)?.pos ?? 0, same }),
        // 写了前提（触发里的 goal）的不给提前：它写的"谁知道什么"是按前提发生过写的（试玩 10/14：一件写着"饭桌上听来的"的事，
        // 饭局没发生就被提前，那人就知道了饭桌上才会听到的事）
        menu: menu.filter(m => !refusalHold(m.id) && !optionalWaitBlocked(m) && !goalOf(m) && (m.status === 'waiting' ? !['waiting', 'unverified'].includes(availability.get(m.id)?.entry)
            : m.status === 'pocket' && availability.get(m.id)?.allowed !== false))
            .sort((a, b) => Number(focusLine(b, node)) - Number(focusLine(a, node))).slice(0, 12).map(withoutTwist),
        lastScene: s.messages.filter(m => !m.playerDm).slice(-SCENE_MESSAGES).map(m => `[${m.name ?? m.speaker}] ${String(m.text).replace(/<#[0-9.]+#>/g, '').replace(/\s+/g, ' ').trim().slice(0, SCENE_CHARS)}`),
        messages: s.messages,
    };
}

export function awayMaterial(store, records, chatKey, absence) {
    const s = storyContext(store, records, chatKey);
    const rel = (r => (r ? normalizeRelations(r) : null))(store.relationsOf?.(setupKeyOfChat(store, s.chat)));
    const rosterNames = s.roster.map(e => e.name);
    const near = s.roster.filter(e => e.role === '主要' || e.role === '常联系').map(e => e.name);
    const who = [...new Set([...s.present, ...near])];
    const rows = rel ? rel.人.filter(p => who.some(n => personOf(rel, n, rosterNames) === p)).map(p =>
        `· ${p.名}：${[p.现在, p.关系.length && `关系（开场时）：${p.关系.map(r => `${r.对}——${r.是}`).join('；')}`].filter(Boolean).join('｜')}`) : [];
    const now = rel ? relationsNow(store, chatKey, rel, s.visible, rosterNames) : new Map();
    const digest = storyDigest(s.visible, { dayOf: s.dayOf, today: s.today, when: d => relativeDay(d, s.ts), max: 140 }).days
        .flatMap(d => [`${s.ts.nth(d.day + 1)}（${d.when}）`, ...d.items.map(r => `· ${r.holder_name ?? r.holder}：${r.text}`)]);
    return {
        userName: s.userName ?? '玩家', days: absence.days, hours: absence.hours, present: s.present,
        cast: activeRoster(s.roster).map(e => ({ ...e, c: s.closenessOf(e.name, e) })).sort((x, y) => (y.c.score ?? 0) - (x.c.score ?? 0)).map(({ c, ...e }) => ({ ...e, level: c.level })),
        relations: [...rows, ...(now.size ? ['关系的最新变化：', ...[...now].map(([k, v]) => `· ${k.split('\u0001').join(' 与 ')}：${v.text}`)] : [])],
        digest, lastScene: s.messages.slice(-6).map(m => `[${m.name ?? m.speaker}] ${String(m.text).replace(/<#[0-9.]+#>/g, '').slice(0, 700)}`),
        open: s.visible.filter(r => r.type === '想法' && s.openIdeaIds.has(r.id)).map(r => `· ${r.holder_name ?? r.holder}：${r.text}`),
        attempts: attemptsDuring(absence, s.people(), { closenessOf: s.closenessOf }),
        setup: staleBackstory(store.setupOf?.(setupKeyOfChat(store, s.chat))?.data ?? null, s.visible, s.userName),
        names: rel ? rel.人.map(p => p.名) : [],
    };
}

// 回来时谁先开口：在场的成员里和用户最近的那个（主要角色优先）。
export function firstToSpeak(store, records, chatKey) {
    const s = storyContext(store, records, chatKey);
    const all = s.chat.members ? JSON.parse(s.chat.members) : [];
    const nowIn = presentNowFor(store, s.chat, store.currentMessages(chatKey));   // T166 第 4 组：在场的成员问主件（口径 B）；静音的不先开口（静音只管能不能发言，口径 4）
    const members = all.filter(m => m.name && m.disabled !== true && nowIn(m));
    const scored = members.map(m => ({ m, main: roleOf(s.roster, m.name)?.role === '主要' ? 1 : 0, c: s.closenessOf(m.name).score ?? 0 }))
        .sort((a, b) => b.main - a.main || b.c - a.c);
    return scored[0] ? { avatar: scored[0].m.avatar, name: scored[0].m.name } : null;
}

// 名册上每个人此刻和用户的亲疏（面板排序用；每次现算，日常 RP 里跟着变）。
export function closenessTable(store, records, chatKey) {
    const chat = store.requireChat(chatKey);
    const visible = records.visible(chatKey);
    const messages = store.currentMessages(chatKey);
    const lastPos = messages.at(-1)?.pos ?? 0;
    const dayOf = confirmedDayFor(store, records, chatKey, messages);
    const userName = [...messages].reverse().find(m => m.is_user)?.name ?? null;
    const openIdeaIds = new Set(records.openIdeas(chatKey).map(r => r.id));
    return new Map(store.getCast(setupKeyOfChat(store, chat)).map(e => [e.avatar, closeness({ name: e.name, userName, entry: e, records: visible, dayOf, lastPos, openIdeaIds })]));
}

// 替在场的其他角色先组装（不等结果、不钉住；轮到他们时 composeSlot 会拿到同一份）。
// 打字时预跑（D-100：前台速度）：用户停下来一会儿，扩展把草稿递过来，先替在场的每个人配词、组装；发出去的那句和草稿一样，
// 轮到谁开口时直接用上。一轮（最后一条消息不变）至多预跑两份草稿，免得边打边改花冤枉钱。
const drafts = new Map();
// only（调度式预跑，方案 自动进离场与调度 第四节）：后台按调度认出接下来谁开口，只替他们预跑；不给（自动进离场关着）照旧替在场的人都预跑
export function prefetchDraft(store, records, deps, { chatKey, draft, recent = [], present = [], only = null }) {
    const text = String(draft ?? '').trim();
    if (!store.requireChat(chatKey).enabled) return { ok: true, skipped: 'off' };
    // 只承接的一句（"嗯""好"）也预跑：组装主要靠上文，一轮至多两份草稿兜着花费。
    if (!deps.assembler || !records || !text) return { ok: true, skipped: 'empty' };
    const recallCache = {};
    const access = captureAccess(store, chatKey);
    const base = JSON.stringify([access.stamp, access.epoch, recallTimeKey(store, records, chatKey, recallCache)]);
    const seen = drafts.get(chatKey);
    const round = seen?.base === base ? seen : { base, count: 0, last: null };
    if (round.last === text) return { ok: true, skipped: 'same' };
    if (round.count >= 2) return { ok: true, skipped: 'limit' };
    drafts.set(chatKey, { base, count: round.count + 1, last: text });
    const { messages, bases } = recallSnapshot(store, chatKey, recallCache);
    const draftBasis = { messages, basis: recallBasisFor(store, records, chatKey, messages, bases) };
    prefetchOthers(store, records, deps, { chatKey, speaker: null, recent, recentUser: text, present, only, draftBasis, recallCache }).catch(() => {});
    return { ok: true, started: true, ...(Array.isArray(only) ? { only: only.length } : {}) };
}

// 调度定了接下来谁说（main.autoTurn）：就替他预跑这一句（草稿和发出去的不一样时草稿那份用不上，这里补一份）
export function prefetchFor(store, records, deps, { chatKey, recentUser, present = [], only }) {
    if (!deps?.assembler || !records || !recentUser || !Array.isArray(only) || !only.length) return;
    const recent = store.currentMessages(chatKey).filter(m => !m.hidden).slice(-3).map(m => String(m.text ?? ''));
    prefetchOthers(store, records, deps, { chatKey, speaker: null, recent, recentUser, present, only }).catch(() => {});
}

async function prefetchOthers(store, records, { assembler, keyMaker }, { chatKey, speaker, anchor, recent: supplied, recentUser, present, only = null, draftBasis = null, recallCache = {} }) {
    if (!assembler || !records || !recentUser) return;
    const rev = correctionRev(store, chatKey);
    const timeKey = recallTimeKey(store, records, chatKey, recallCache);
    const picked = Array.isArray(only) ? new Set(only.filter(Boolean)) : null;
    const others = memberList(store, chatKey).filter(m => !m.disabled && m.avatar !== speaker
        && (!picked || picked.has(m.avatar) || picked.has(m.name)));
    const boardAt = lazyBoardAt(store, records, chatKey);
    await Promise.all(others.map(async m => {
        const view = readerView(store, records, chatKey, m.avatar, m.name);
        const { recent, recentUser: said, through } = turnInput(store, chatKey, m.avatar, anchor, recentUser, supplied, !!draftBasis);
        const input = JSON.stringify([recent, present]);
        const key = recallKeyFor(store, records, chatKey, m.avatar, said, rev, timeKey, recallCache, input);
        if (ahead.has(key)) return;
        const access = captureAccess(store, chatKey, { reader: m.avatar, through });
        const draft = speaker && ahead.get(recallKeyFor(store, records, chatKey, speaker, said, rev, timeKey, recallCache, input))?.draft;
        const queryKeys = await queryKeysFor(store, keyMaker, { chatKey, recent, recentUser: said, through: draft?.basis.pos ?? through, present });
        if (!access.valid() || ahead.has(key)) return;
        const name = m.name || m.avatar;
        const { material, messageText } = materialFor(view.store, view.records, { chatKey, speaker: m.avatar, name, anchor, recent, recentUser: said, present, queryKeys, pool: true, boardAt });
        if (!material.hits.length || !material.pool.length) return;
        once(key,
            () => whileAuthorized(access.valid, () => assembler({ chatKey, speaker: m.avatar, anchor: 'ahead', name, present, recent, recentUser: said, material, messageText }, access.valid))).catch(() => {});
        if (draftBasis) ahead.get(key).draft = { ...draftBasis, access, input, store, chatKey, speaker: m.avatar, rev, text: said.trim() };
    }));
}

// 同一格同时被要了两次（比如扩展重复触发）只组装一次。
const inflight = new Map(), storeIds = new WeakMap();
let nextStoreId = 0;
function storeId(store) {
    if (!storeIds.has(store)) storeIds.set(store, ++nextStoreId);
    return storeIds.get(store);
}

function slotSiteVersion(store, records, chatKey, { menu, messages, scene, present, speaker, speakerName, refusalHold, allocation }) {
    const camera = speaker === CAMERA;
    const name = camera ? CAMERA_NAME : speakerName || speaker;
    const at = messages.at(-1)?.pos;
    const candidates = menu.filter(m => entryOf(m) === '到现场'
        && (m.status === 'pocket' || (m.status === 'used' && m.settled_pos === at && m.settled_by === name))
        && !refusalHold(m.id) && (!hasPocketAccess(m) || allocation.get(m.id)?.allowed)
        && deliveryVerified(store, chatKey, m));
    if (!candidates.length) return '';
    const place = pocketScenePlace(store, chatKey, scene.board, messages);
    if (!place && !candidates.some(m => m.trigger?.route)) return '';
    const roster = activeRoster(store.getCast?.(setupKeyFor(store, chatKey)) ?? []);
    const { names, same } = nameFinder(normalizeRelations(store.relationsOf?.(setupKeyFor(store, chatKey))), roster.map(p => p.name));
    const userName = messages.findLast(m => m.is_user)?.name;
    const mine = menuRecipient({ board: scene.board, camera, speaker: name, speakerRow: scene.row, present, isPlayer: who => same(who, userName), sameAs: same,
        holder: m => m.held_by && present.some(n => same(n, m.held_by)) && at - (m.held_pos ?? -Infinity) < HOLD_SPAN ? m.held_by : null });
    const placeNames = routePlaces(store, records, chatKey, { names, same }, messages);
    const ids = candidates.filter(m => atEventPlace(m, place, placeNames) && !waitForSite(m, place, placeNames) && (mine(m)
        || (!camera && scene.row?.status !== 'remote' && (menuGoer(m, { speaker: name, named: names, same })
            || scene.person?.avatar === store.menuResponseOwner?.(m.id))))).map(m => m.trigger?.route ? JSON.stringify([m.id, eventScene(m, place, placeNames)]) : m.id);
    return ids.length ? ':site:' + ids.join(',') : '';
}

export async function buildSlot(store, { chatKey, speaker, speakerName, anchor, callAnchor, recent = [], recentUser = '', present = [], room = null, soft = true, gapOnly = false }, records = null, { assembler = null, keyMaker = null, economy = null, contacts = null, absence = null, planner = null, world = null, mood = null, fresh = null, slot = null, vectors = null, pace = null, factions = null, situation = null, drift = null } = {}) {
    const chat = store.requireChat(chatKey);
    if (!chat.enabled) return { text: '', rule: '' };
    // 先折一次（世界往前走的那些写），再组格（只读）；预览（slot-preview）走 composeSlot，不经这里，什么都不写
    const advancing = measure('advance', () => advance(store, records, chatKey, { planner, situation, absence }, { present, speaker: speakerName || speaker }));
    const access = captureAccess(store, chatKey, { reader: speaker, anchor });
    await advancing;
    // 分块放（slot.split）：各块的文字和中段、"玩家最后一句之前"各插在倒数第几条；扩展不认分块时照旧用 text 整格放最后
    const split = slot?.split !== false;
    const depths = { mid: slot?.midDepth ?? 4, recall: slot?.recallDepth ?? -1, now: slot?.nowDepth ?? 4 };
    const shape = (text, parts) => ({ text: text ? wrap(text) : '', rule: !text ? '' : split && parts ? SPLIT_RULE : READING_RULE, ...(text && split && parts ? { parts, depths } : {}) });
    let callGap = '';
    const versionNow = () => {
        const leaks = activeLeaks(store, records, chatKey);
        let tracked = false;
        try {
            const raw = store.getRawMeta ?? store.getMeta;
            const arrived = JSON.parse(raw?.(`arrived:${chatKey}`) ?? 'null');
            const arrivals = JSON.parse(raw?.(`arrivals:${chatKey}`) ?? '[]');
            tracked = [arrived, ...(Array.isArray(arrivals) ? arrivals : [])].some(e => e && (Number.isFinite(e.basisDay) || e.sourceStep || e.source_basis));
        } catch {}
        // 旧格的版本照旧；新进场供料的有效集合变了才重组。
        const arrivalsVersion = tracked ? `:arrival:${createHash('sha1').update(JSON.stringify([store.getMeta?.(`arrived:${chatKey}`), store.getMeta?.(`arrivals:${chatKey}`)])).digest('hex').slice(0, 16)}` : '';
        const menu = store.menuOf?.(chatKey) ?? [];
        const echoMenus = store.planEchoMenuVersion?.(menu);
        const echoVersion = echoMenus ? ':echo:' + echoMenus : '';
        const conditions = menu.filter(m => m.showCondition || m.conditionSteps).map(m => [m.id, m.sourceAt, m.conditionSteps ?? []]);
        const conditionVersion = conditions.length ? ':condition:' + createHash('sha1').update(JSON.stringify(conditions)).digest('hex').slice(0, 16) : '';
        const checks = menu.filter(m => (store.getRawMeta ?? store.getMeta)?.(`menu_checks:${chatKey}:${m.id}`)).map(m => [m.id, m.verification?.state ?? '未核']);
        const checkVersion = checks.length ? ':checked:' + createHash('sha1').update(JSON.stringify(checks)).digest('hex').slice(0, 16) : '';
        const dependent = menu.filter(m => m.after_title);
        const proof = dependent.length ? { visible: records?.visible?.(chatKey) ?? [], messages: store.currentMessages(chatKey) } : null;
        const causalVersion = dependent.length ? ':after:' + createHash('sha1').update(dependent.map(m => `${m.id}:${afterBlocked(m, menu, x => x.status, proof) ? 0 : 1}`).join('|')).digest('hex').slice(0, 16) : '';
        const repair = Number((store.getRawMeta ?? store.getMeta)?.(`swipe_repair_rev:${chatKey}`)) || 0;
        const correction = correctionRev(store, chatKey);
        const plan = store.lastReadyPlan?.(chatKey);
        const mindVersion = plan ? ':mind:' + createHash('sha1').update(nodeProjection(effectivePlanNode(store, chatKey, plan))).digest('hex').slice(0, 16) : '';
        const messages = store.currentMessages(chatKey), scopedMessages = uptoAnchor(messages, anchor), instance = scopedMessages.at(-1)?.sent_at;
        const groupThrough = anchor === 'start' ? -1 : scopedMessages.at(-1)?.pos ?? -1;
        const dependencies = menu.filter(promiseDependency);
        const fulfillmentRows = dependencies.length ? playerEntryMenuAt(store, records, chatKey, dependencies, scopedMessages,
            speaker === CAMERA ? undefined : speakerName, { includeHeld: true, avatar: speaker === CAMERA ? undefined : speaker }) : [];
        const optionalRows = menu.filter(m => m[OPTIONAL_WAIT]?.claim).map(m => [m.id, m[OPTIONAL_WAIT].blocked ?? null]);
        const inviteVersion = optionalRows.length ? ':optional:' + createHash('sha1').update(JSON.stringify(optionalRows)).digest('hex').slice(0, 16) : '';
        const fulfillmentVersion = fulfillmentRows.length ? ':fulfillment:' + createHash('sha1').update(JSON.stringify(fulfillmentRows
            .map(m => [m.id, m[PLAN_FULFILLMENT] ?? null]))).digest('hex').slice(0, 16) : '';
        const scopedGroups = records?.eventGroups?.(chatKey, { through: groupThrough });
        const arrangements = records?.eventArrangements?.(chatKey, { through: groupThrough });
        const withdrawals = records?.eventArrangementWithdrawals?.(chatKey, { through: groupThrough });
        const eventVersion = eventGroupVersion(scopedGroups, recentUser, recent, present, arrangements, withdrawals);
        const promiseVersion = promiseAccessVersion(store, records, { chatKey, speaker, speakerName, through: scopedMessages.at(-1)?.pos ?? -1 });
        const refusals = refusalState(store, records, chatKey, { through: scopedMessages.at(-1)?.pos ?? -1 });
        const refusalVersion = refusals.blockedRecords.size || refusals.liveRecords.size ? ':refusal:' + refusals.signature : '';
        const choice = speaker !== CAMERA && fullPlay(store, chatKey) && menu.some(m => store.menuResponseParts?.(m))
            && turnRequestChoice(store, records, chatKey, scopedMessages, anchor, menu.map(m => m.id))?.choice;
        const choiceVersion = choice ? ':choice:' + createHash('sha1').update(JSON.stringify(choice)).digest('hex').slice(0, 16) : '';
        const allocation = menu.some(hasPocketAccess)
            ? pocketAvailabilityFor(store, records, chatKey, { messages: scopedMessages, present, planner }) : new Map();
        const accessRows = [...allocation.values()].filter(({ item }) => hasPocketAccess(item))
            .map(({ item, allowed, reason, entry, action }) => [item.id, item.access, allowed, reason, entry, action?.pos, action?.fp]);
        const entryVersion = accessRows.length ? ':entry:' + createHash('sha1').update(JSON.stringify(accessRows)).digest('hex').slice(0, 16) : '';
        // 版本只读参与投影；时段仍由已有 timeState 版本覆盖，不再为缓存核验重复折时间线。
        const scene = slotScene(store, records, { chatKey, speaker, speakerName, present, anchor, recentUser, timeline: {} });
        const siteVersion = records && fullPlay(store, chatKey)
            ? slotSiteVersion(store, records, chatKey, { menu, messages: scopedMessages, scene, present, speaker, speakerName, refusalHold: refusals.hold, allocation }) : '';
        callGap = speaker === CAMERA ? '' : slotCallGap(messages, { anchor, callAnchor }, scene, messages.findLast(m => m.is_user)?.name);
        const sceneVersion = ':scene-v2:' + createHash('sha1').update(JSON.stringify([scene.person, scene.people.map(p => [p.avatar, p.status, p.way, p.since]), scene.arr,
            ...(scopedGroups?.some(g => g.members.some(m => m.travel)) ? [scene.board?.camera?.place] : []), ...(callGap ? [callGap] : [])])).digest('hex').slice(0, 16);
        return sceneVersion + (instance ? ':instance:' + createHash('sha1').update(String(instance)).digest('hex').slice(0, 16) : '') + intimateSlotVersion(store, chatKey, (v => v ? ':time:' + v : '')(timeStateFor(store, records, chatKey, scopedMessages).version)) + (playModeOf(store, chatKey) === 'memory' ? ':memory' : '') + (leaks.length ? ':secrets:' + leaks.map(x => `${x.proof}:${x.事}:${x.谁知道了}`).join('|') : '') + arrivalsVersion + causalVersion + mindVersion + conditionVersion + fulfillmentVersion + inviteVersion + checkVersion + entryVersion + siteVersion + choiceVersion + eventVersion + promiseVersion + refusalVersion + echoVersion + (repair ? `:swipe:${repair}` : '') + (correction ? `:fix:${correction}` : '');
    };
    const stale = { ...shape('', null), pinned: false, mode: 'stale' };
    const retry = () => access.valid()
        ? buildSlot(store, { chatKey, speaker, speakerName, anchor, callAnchor, recent, recentUser, present, room, soft, gapOnly }, records, { assembler, keyMaker, economy, contacts, absence, planner, world, mood, fresh, slot, vectors, pace, factions, situation, drift })
        : stale;
    if (!access.valid()) return stale;
    const version = versionNow();
    const fit = roomFit(room);
    const budget = { ...fit, maxChars: slot?.maxChars ?? SLOT_CHARS, split };
    const budgetKey = JSON.stringify(budget);
    const saved = { chatKey, speaker, anchor };
    const pinned = store.getSlot({ ...saved, ver: version });
    const { parts: savedParts = null, replay = null } = store.getSlotParts?.({ ...saved, withReplay: true }) ?? {};
    const previous = replay?.budget?.version === version ? replay.budget : null;
    const rebudget = previous && previous.key !== budgetKey;
    let refreshTooLong = false;
    if (pinned !== null && !rebudget) {
        const parts = split ? savedParts : null;
        const rebuild = speaker !== CAMERA && !chat.test_slot
            && (!validReplayRanges(pinned, replay?.text) || (parts?.now && !validReplayRanges(parts.now, replay?.now)))
            && store.cachedDeclarations && declaredCard(declarationGroupsOf(store, setupKeyOfChat(store, chat)), speaker);
        const again = rebuild ? null : chat.test_slot ? { text: pinned, parts } : refreshPinned(store, records, { chatKey, speaker, speakerName, present, anchor, recent, recentUser }, pinned, parts, { fresh, pace, replay, holdState: slot?.holdState });
        if (again) {
            if (versionNow() !== version || !access.valid()) return retry();
            const required = displayLength(again, gapOnly, callGap);
            refreshTooLong = fit.spare != null && (fit.spare === 0 || required > (gapOnly ? fit.spare : Math.max(fit.pool, previous?.length ?? 0)));
            if (!refreshTooLong) return { ...shape(again.text, again.parts), pinned: true, ...(callGap && { callGap }) };
        }
    }
    const key = JSON.stringify([storeId(store), chatKey, speaker, anchor, version, access.stamp, access.epoch, access.external, budgetKey, gapOnly]);
    if (!inflight.has(key)) {
        const recallCache = {};
        const reuseAssembly = Boolean(rebudget || refreshTooLong || fit.spare === 0);
        const selection = reuseAssembly ? previous?.selection : null;
        inflight.set(key, measure('compose', () => composeSlot(store, records, { chatKey, speaker, speakerName, anchor, callAnchor, recent, recentUser, present, room, soft, gapOnly }, { assembler, keyMaker, economy, contacts, absence, planner, world, mood, fresh, slot, vectors, pace, factions, situation, drift, recallCache, recordReplay: true, selection, reuseAssembly, previousRecall: previous ? replay.recall : null, get callGap() { return callGap; }, canDeliver: () => versionNow() === version }, access.valid, result => {
                saveSlotDelivery(store, records, result, { saved, gapOnly, version, access, budgetKey, refreshTooLong }, {
                    slotLength,
                    knowsThrough: through => {
                        const name = speakerName || speaker;
                        return slotKnows(store, { chatKey, speaker, name, through }) ?? (r => knowsByName(r, name));
                    },
                });
                return { result, changes: store.changeVersion?.(), access: captureAccess(store, chatKey, { reader: speaker, anchor }) };
            })).finally(() => inflight.delete(key)));
        if (!reuseAssembly && !gapOnly)
            prefetchOthers(store, records, { assembler, keyMaker }, { chatKey, speaker, anchor, recent, recentUser, present, recallCache }).catch(() => {});
    }
    const delivered = await inflight.get(key);
    // 正在等组装时喊停：旧版本不返回给前台，重新取暂停后的那一格。
    if (!delivered?.access.valid() || (delivered.changes !== store.changeVersion?.() && versionNow() !== version)) return retry();
    const { text, mode, contact = null, parts = null } = delivered.result;
    return { ...shape(text, parts), pinned: false, mode, contact, ...(mode !== 'capacity' && callGap && { callGap }) };
}
