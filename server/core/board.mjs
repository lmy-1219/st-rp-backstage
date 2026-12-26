// 场面表的唯一读口：开场 avatar、隔离区间、进离场记录、开局依据与人工纠正在这里统一裁决。
// 调用方的 present 只供诊断，不能改变事实；住处与时间沿用现有读口。
import { createHash } from 'node:crypto';
import { confirmedContacts } from './contact-verdict.mjs';
import { validAwayPlan, awayStage, isRemote, metInPerson, arrivalStands } from './arrival.mjs';
import { narrationOf, dateOf, calendarOf, weatherOn, PARTS } from './timeline.mjs';
import { lifeSheet } from './life.mjs';
import { awayPlansOf } from './opening.mjs';
import { arrivalState } from './landing.mjs';
import { foldState } from './state.mjs';
import { sameIdentity, resolveIdentity } from './cast.mjs';
import { activeRoster, boardRemoteWay, markCovers, isCard } from '../extension/sync.mjs';
import { presenceAt } from '../extension/presence.mjs';
import { sourceIn, messageIn, sameText, sameSource } from '../extension/source-valid.mjs';
import { knockState } from './knock.mjs';
import { assertKnockReader } from './store.mjs';
import { setupKeyFor, setupKeyOfChat, correctionTag } from './setup-key.mjs';

const CAMERA_NAME = '旁白';   // 镜头那张卡的名字（slot.mjs 也是这个）
const MOVE_WORDS = '走进|走到|进了|进入|来到|到了|回到|下楼到|下楼找到|上楼到|推门进|拐进|踏进|钻进|跟着[^，。；！？,;!?]{0,12}进了';
const PLACE_RE = new RegExp(`(?:${MOVE_WORDS})\\s*([^，。；！？,;!?\\s]{2,12}?)(?=[，。；！？,;!?]|里|内|门口|外|$)`, 'g');
const GENERIC_PLACES = new Set(['家里', '这里', '那里', '外头', '楼下', '楼上', '门口', '屋里', '里面', '外面', '这边', '那边', '前面', '后面', '窗边', '床边', '门外', '屋外']);
// movement 仍供自动离场使用；它的词面结果不进入镜头地点。
const HEAD_RE = /(?:往|朝)\s*([^，。；！？,;!?\s（）()]{2,10}?)\s*(?:走去|走|去|赶|跑|那边去|方向)/g;
const TIME_RE = /凌晨|早上|上午|中午|下午|傍晚|晚上|深夜/g;
const CLEARED_PLACE = /^(没了|没有了|已经没了|无)$/;

const values = value => Array.isArray(value) ? value : Object.values(value ?? {});
const number = value => Number.isFinite(Number(value)) ? Number(value) : null;
const rosterEntry = entry => typeof entry === 'string' ? { name: entry } : entry;

// 场面与事实快照共用纠正归属；全停用时仍保留可唯一核实的历史身份。
function personMarkValue(mark, person, roster, identityChoices = {}) {
    const { avatar, name } = person;
    if (avatar && Object.hasOwn(mark.people ?? {}, avatar)) return mark.people[avatar];
    for (const [key, chosen] of Object.entries(identityChoices)) {
        if (chosen === avatar && Object.hasOwn(mark.people ?? {}, key)) return mark.people[key];
    }
    if (identityChoices[name] && identityChoices[name] !== avatar) return null;
    // 旧标记按名字写：只在在用名册里认，找到唯一一张在用的才算；只剩「不用」的卡就认不到（总规则集第 2 条）
    const active = activeRoster(roster, { choices: identityChoices });
    if (resolveIdentity(active, name).person?.avatar !== avatar) return null;
    return mark.people?.[name] ?? null;
}

// leaving.mjs（自动离场：玩家把镜头挪走、没带他）也用这一路认移动，所以导出
export function movement(text) {
    const source = String(narrationOf(text) ?? '');
    let match, at = -1;
    // 到了哪儿、往哪儿去：同一段里后写的那个算
    for (const candidate of [...source.matchAll(PLACE_RE), ...source.matchAll(HEAD_RE)]) {
        const place = candidate[1].replace(/^(?:自己的|他的|她的|他们的)/, '').replace(/(?:这边|那边|这儿|那儿)$/, '');
        if (place.length >= 2 && !GENERIC_PLACES.has(place) && candidate.index > at) { match = { place, time: source.match(TIME_RE)?.[0] ?? null }; at = candidate.index; }
    }
    return match;
}

function planFor(plans, person, roster) {
    return values(plans).find(plan => sameIdentity(plan, person, roster)) ?? null;
}

function rowAt(timeline, pos, fallback) {
    return (timeline?.rows ?? []).filter(row => number(row.pos) != null && row.pos <= pos).at(-1) ?? fallback;
}

// 住处名去掉"某某的"再比（"甲的公寓"和"城东公寓"是一处；"乙的店"剩下"店"，对不上谁的家）
function homeCore(place) {
    return String(place ?? '').replace(/^\s*(?:[^的]{1,12}的)/, '').trim();
}

function homeFor(homes, place) {
    if (!place) return null;
    const target = homeCore(place);
    const home = values(homes).find(item => {
        const core = homeCore(item?.core ?? item?.name);
        return core && (target === core || target.includes(core) || core.includes(target));
    });
    return home?.owners?.[0] ?? null;
}

function wayOf(arrived) {
    return /电话|来电/.test(arrived?.how ?? '') ? '电话' : '消息';
}

/**
 * 根据已经截好的消息、状态和时间线生成场面表。
 * 输入是 boardAt 的数据对象，输出包含 time、camera、people、fast 四段。
 */
export function boardAt(input = {}) {
    assertKnockReader(input.knockLive, boardAt);
    assertKnockReader(input.sourceState, boardAt);
    const messages = [...(input.messages ?? [])].sort((a, b) => (number(a.pos) ?? 0) - (number(b.pos) ?? 0));
    const last = messages.at(-1) ?? {};
    const pos = number(input.pos) ?? number(last.pos) ?? 0;
    // T150b：确认楼及以后只认 anchors（前端送来的新区间）；进场/自动进离场/arrived/rp_board 标记这几份，楼号在确认楼及以后的一律不看。没有确认楼时下面几个过滤都是原样。
    const confirmFloor = input.confirmFloor == null ? null : number(input.confirmFloor);
    const beforeFloor = at => confirmFloor == null || !(number(at) >= confirmFloor);
    // choices：连确认楼及以后的也在——只用来答「在场的人怎样参与」（T272）；marks 照旧只到确认楼前
    const choices = (input.marks ?? []).map((mark, index) => {
        try { const value = typeof mark === 'string' ? JSON.parse(mark) : mark; return value && typeof value === 'object' ? { ...value, pos: number(value.pos) ?? index } : null; } catch { return null; }
    }).filter(mark => mark && mark.pos <= pos && !messages.find(m => m.pos === mark.pos)?.hidden);
    const marks = choices.filter(mark => beforeFloor(mark.pos));
    const latestPlaceMark = marks.filter(mark => typeof mark.place === 'string' && mark.place.trim())
        .sort((a, b) => a.pos - b.pos).at(-1) ?? null;
    const timeline = input.timeline ?? {};
    const lastRow = timeline.rows?.at(-1) ?? {};
    const today = timeline.today ?? lastRow.day ?? 0;
    const part = timeline.part ?? lastRow.part ?? null;
    const time = {
        day: today,
        part,
        // 不按天走的局（章程 G2）：日期、天气不在这儿按天推（标签、"此刻的样子"那一行按尺度写）
        date: timeline.date ?? (timeline.scale && timeline.scale.unit !== '天' ? null : dateOf(timeline.start?.日期, today, calendarOf(timeline.start))),
        weather: timeline.weather ?? (timeline.scale && timeline.scale.unit !== '天' ? null : weatherOn(timeline.start?.天气, timeline.seed ?? '', today)),
    };

    // 此地只认"地方"那一格（这一场在哪处）："周围"是一整句环境描写，拿它当地方名会压掉快路
    const notes = (input.stateNotes ?? [])
        .filter(note => note?.who === '此地' && note.aspect === '地方' && note.text && (number(note.pos) ?? 0) <= pos)
        .sort((a, b) => (number(a.pos) ?? 0) - (number(b.pos) ?? 0));
    const latestState = notes.at(-1) ?? null;
    const foldedPlace = foldState(notes).find(n => n.who === '此地' && n.aspect === '地方') ?? null;
    const state = latestState && !CLEARED_PLACE.test(latestState.text.trim()) ? foldedPlace : null;
    const candidates = messages.slice(-2).map(message => ({ ...movement(message.text), pos: number(message.pos) ?? pos })).filter(item => item.place);
    const recent = input.recentUser?.text ?? input.recentUser;
    if (recent) {
        const found = movement(recent);
        if (found) candidates.push({ ...found, pos: pos + 1 });
    }
    const fast = candidates.at(-1) ?? { place: null, pos: null, time: null };
    // 清除也占一个位置，不能越过它拾回旧地点；同位置用户标记优先。
    const rank = { mark: 1, state: 0 };
    const cameraCandidates = [
        latestPlaceMark ? { place: latestPlaceMark.place, pos: latestPlaceMark.pos, from: 'mark' } : null,
        latestState ? { place: state?.text ?? null, pos: number(latestState.pos) ?? 0, from: state ? 'state' : null } : null,
    ].filter(Boolean).sort((a, b) => ((a.pos ?? 0) - (b.pos ?? 0)) || ((rank[a.from] ?? 0) - (rank[b.from] ?? 0)));
    const camera = cameraCandidates.at(-1) ?? { place: null, pos: null, from: null };
    const cameraPlace = camera.place;
    const cameraFrom = camera.from;
    const fallbackRow = { day: today, part };
    // 镜头那张卡（旁白）不是人，不进场面表（和 slot.mjs 的 CAMERA_NAME 一样）
    const solo = input.solo && messages.some(m => !m.is_user && m.speaker === input.solo.avatar && m.name === input.solo.name)
        ? input.solo : null;
    const roster = (input.roster ?? []).map(rosterEntry).filter(person => person?.name && person.name !== CAMERA_NAME)
        .filter(person => !solo || person.name !== solo.name || person.avatar === solo.avatar);
    const scope = activeRoster(roster, { choices: input.identityChoices });   // 在用名册：「不用」的卡不存在，不出行
    const matches = (a, b) => sameIdentity(a, b, scope);
    const shown = messages.filter(m => !m.hidden);   // 自动进离场从正文推出：挂版原字（主件 text）
    const basisLive = e => !!messageIn(shown, { pos: e.at, fp: e.fp })
        && (e.throughFp == null || !!messageIn(shown, { pos: e.through, fp: e.throughFp }))
        && (!e.basis || e.basis.every(b => messageIn(shown, b)));
    const departures = values(input.departures).filter(e=>beforeFloor(e.at) && basisLive(e) && input.sourceCurrent?.(e)!==false && e.action!=='undo');
    const came = values(input.came).filter(e=>beforeFloor(e.at) && basisLive(e) && input.sourceCurrent?.(e)!==false);
    const firstUser = messages.findIndex(m => m.is_user);
    const opening = messages.slice(0, firstUser < 0 ? messages.length : firstUser)
        .filter(m => !m.hidden && !m.is_user && m.speaker && !m.extra?.rp_vis);
    // 进场被删掉了（那次进场挂的那条消息没了、换了），隔离扩展的区间却还开着（试玩 10/7：删回去重来，旁白一回话正好落在他当初进场那条的位置上，
    // 他就"在场"了，门上那一行跟着没了）：区间起点对应的进场全作废了就不算；之后又有还算数的进场，从那次算起。没有进场记录的区间照旧
    // T150b：进场记录的 at 与区间 from 同一口径（他看得到的第一条），at ≥ 确认楼的不看
    const entries = values(input.arrivals).filter(e => beforeFloor(e?.at));
    // 每一楼的发送时间（楼号顺序）：主件按区间记下的开段、封段日期把它对到眼下的楼号（删楼以后楼号会挪）
    const dates = messages.some(m => m.sent_at != null) ? messages.reduce((out, m) => { out[number(m.pos) ?? out.length] = m.sent_at == null ? null : String(m.sent_at); return out; }, []) : null;
    // 叩门作废了的（他发来消息、到了门口，玩家没理，knock.mjs）：那次进场不算——他没进过场，开的区间也不算在场（方案 自动进离场与调度）
    const lapsedKnocks = values(input.knocks).filter(k => k?.lapsed && k.who);
    // 进场挂在他进场后那条回复上（landing.arrivalState）：他那条删了、后面换成了别人在说，这次进场就不算
    // ASK-004：给了三态读口（store.sourceStateFor，主件 sourceState 作答）就分「有效 / 作废 / 查不清」；没给照旧只有有效和作废
    const read = input.sourceState ?? input.knockLive;
    const stateWith = (e, list) => (e?.knock && lapsedKnocks.some(k=>matches(k,e) && number(k.at)===number(e.at)))
        || (input.sourceState ? read?.(e, { phase: 'prepare' }) === 'dead' : read?.(e, { phase: 'prepare' }) === false)
        ? 'dead' : arrivalState(e, messages, list, input.anchors, read);
    const liveWith = (e, list) => stateWith(e, list) === 'live';
    const liveEntry = e => liveWith(e, entries);
    const standing = e => stateWith(e, entries) !== 'dead';   // 区间只剔作废的；查不清的照旧（ASK-004，旧档按旧读法）
    // T150f：确认楼起的进场记录不再有资格说"他在场"，但"他怎么来的（方式）、来意"只记在它上面。
    // 新区间（from ≥ 确认楼）说他在场时，取同一个人、起点那一楼上仍有效的进场记录，只拿它的方式和来意；新区间没有他就不取。
    // 新区间自己带了方式（segment.way：当面／远程／电话／消息）的以新区间为准，没带才回落到进场记录。
    const allEntries = values(input.arrivals);
    const carriedArrival = (person, segment) => {
        if (confirmFloor == null || !segment || !(number(segment.from) >= confirmFloor) || segment.way === '当面') return null;
        const from = number(segment.from);
        const found = allEntries.filter(e => matches(e, person) && number(e?.at) === from && liveWith(e, allEntries)).at(-1) ?? null;
        if (!['远程', '电话', '消息'].includes(segment.way)) return found;
        const keep = found && isRemote(found.how) ? found : null;
        const how = segment.way === '电话' ? '打来电话' : segment.way === '消息' ? '发来消息' : keep?.how ?? '发来消息';
        const fp = keep?.fp ?? messages.find(m => m.pos === from - 1)?.fp;
        return fp == null ? found : { ...(keep ?? {}), who: keep?.who ?? person.name, avatar: person.avatar, at: from, fp, how };
    };
    const liveSegment = (segment, person) => {
        if (!segment) return null;
        if (segment.dialed || segment.answered || confirmFloor != null && number(segment.from) >= confirmFloor) return segment;   // 按钮拨出的、玩家点“接”或正文里接起的、确认楼起的新区间：不再拿进场记录核
        const mine = entries.filter(e => matches(e, person));
        const atStart = mine.filter(e => Number(e.at) === segment.from);
        if (!atStart.length || atStart.some(standing)) return segment;
        const again = mine.filter(e => Number(e.at) > segment.from && Number(e.at) <= pos && standing(e)).at(-1);
        return again ? { ...segment, from: Number(again.at) } : null;
    };
    // 他自己最近一条"位置"（此刻的样子里记的），从 from 这条起、到此刻；没有就 null
    const ownSpot = (name, from) => foldState((input.stateNotes ?? []).filter(n => n?.who === name && number(n.pos) != null && n.pos >= from && n.pos <= pos))
        .filter(n => n.aspect === '位置' && String(n.text ?? '').trim()).at(-1)?.text?.trim() ?? null;
    const people = scope.map(person => {
        const avatar = person.avatar;
        // T166 2b：在不在场只问主件（extension/presence.mjs presenceAt，口径 B，总规则集第 3 条）。live 只剔作废的进场开的区间、起点那次作废就挪到后来那次（ASK-004）；
        // 没区间时主件按开场开口（firstSpoke：群聊里开场前当面开过口，远程、叩门进来的不算）和单聊那一位答。
        // 下面其余输入（进场记录、去向、开局去向、标记、人工离场、自动进离场、叩门）只说「怎么在、怎么不在」，不改在不在。
        const spoke = (input.group ?? !input.solo) && opening.find(m => m.speaker === avatar);
        const firstSpoke = spoke && !entries.some(e => matches(e, person) && (isRemote(e.how) || e.knock)) ? spoke : null;
        // 单聊那一位：他名下的进场记录全是作废（dead，2a 三态读口）就不按单聊兜底算在场（同 v6.40）；查不清的照旧算。
        // 单聊兜底只为仍有效的这次联系补资格：较新的去向已经结束它（同 v6.40）。
        // 参数在这里按场面表口径筛，主件不看进场记录（总规则集「另起一套」那一行，含单聊作废进场）
        const metaHere = input.arrived && beforeFloor(input.arrived.at) && matches(input.arrived, person) ? input.arrived : null;
        const mineAll = [...entries.filter(e => matches(e, person) && Number(e.at) <= pos + 1), ...(metaHere ? [metaHere] : [])];
        const plannedHere = planFor(input.awayPlans, person, scope);
        const soloHere = solo?.avatar === avatar && solo.name === person.name && !(mineAll.length && mineAll.every(e => stateWith(e, entries) === 'dead'))
            && !(plannedHere && !plannedHere.seed && Number(plannedHere.at) > Math.max(-1, ...mineAll.filter(e => stateWith(e, entries) !== 'dead').map(e => Number(e.at))));
        const ask = at => presenceAt(input.anchors, avatar, at, { live: x => liveSegment(x, person), dates,
            opening: firstSpoke ? new Map([[avatar, Number(firstSpoke.pos)]]) : null, solo: soloHere ? avatar : null });
        const here = ask(pos), segment = here.segment;
        // 他最近一次还算数的进场（进场记录里带着怎么来的）
        const mineIn = entries.filter(e => matches(e, person) && Number(e.at) <= pos + 1 && liveEntry(e)).sort((a, b) => Number(a.at) - Number(b.at)).at(-1) ?? carriedArrival(person, segment);
        const meta = input.arrived && beforeFloor(input.arrived.at) && matches(input.arrived, person) ? input.arrived : null;
        const arrived = meta && (!mineIn || sameSource({ pos: Number(meta.at), fp: meta.fp }, { pos: Number(mineIn.at), fp: mineIn.fp })) ? meta : mineIn?.how ? { ...mineIn, who: mineIn.who ?? person.name } : null;
        // 开局单里开场不在场的那份去向（opening.mjs）
        const planned = planFor(input.awayPlans, person, scope);
        const plan = planned?.seed ? (messages.some(m => sameText(m.fp, planned.fp)) ? planned : null) : validAwayPlan(planned, messages, input.sourceLive, input.knockLive);
        const events = [
            ...came.filter(c => matches(c, person)).map(c => ({ ...c, kind: 'came' })),
            ...departures.filter(e => matches(e, person)).map(e => ({ ...e, kind: 'leave' })),
        ].sort((a,b) => a.at - b.at || (a.kind === 'leave' ? 1 : -1));
        const markValue = mark => personMarkValue(mark, person, roster, input.identityChoices);
        const personMark = marks.filter(mark => markValue(mark) != null).at(-1);
        const marked = personMark && markValue(personMark);
        const markedStatus = typeof marked === 'object' ? marked?.status : marked;
        // 人工离场的来源随原楼撤销；后来正常进场/人工在场已经生效时不再拦截。
        // 人工离场是玩家在这一楼做的操作，挂楼（D-418）：问主件那一楼还在不在、现在第几楼；改稿不撤，删楼才撤
        const manualAt = plan?.manual === true && !plan.seed ? (plan.manualAt ?? { pos: Number(plan.at) - 1, fp: plan.fp }) : null;
        const manualPos = manualAt && (input.floorOf ?? (ref => sourceIn(messages, ref)))(manualAt);
        const manualSource = [
            ...(['不在', '外头'].includes(markedStatus) ? [{ pos: personMark.pos, fp: messages.find(m => m.pos === personMark.pos)?.fp }] : []),
            ...(manualPos != null && messages.some(m => !m.hidden && m.pos === manualPos) ? [{ ...manualAt, pos: manualPos }] : []),
        ].sort((a, b) => a.pos - b.pos).at(-1);
        const manualAway = manualSource && !(mineIn && Number(mineIn.at) > manualSource.pos)
            && !(segment && segment.from > manualSource.pos)
            && !(['在场', '远程'].includes(markedStatus) && personMark.pos >= manualSource.pos) ? manualSource : null;
        let status, since = here.since, way = null, place = null, stage = null, pending = null;
        if (segment) {
            // 在：远程看区间那一段的方式；没带方式的，看这一段里他最近一次仍有效的远程进场（接通以后当面碰上了就算当面，metInPerson）。他在哪照旧取这次远程进场写的
            const remoteIn = [arrived, ...entries.filter(e => matches(e, person)).reverse()]
                .find(e => e && Number(e.at) >= segment.from && Number(e.at) <= pos + 1 && isRemote(e.how) && liveEntry(e));
            const opener = !segment.way ? remoteIn : null;
            const from = opener ? Math.max(segment.from, Number(opener.at)) : segment.from;
            // 本段里玩家最近一次手动标「在场／远程」：那是对「怎么在」的纠正，优先于进场记录和正文（markCovers，和远程名单同一处）
            const chosen = choices.findLast(mark => markValue(mark) != null);
            const value = chosen && markValue(chosen), status0 = typeof value === 'object' ? value?.status : value;
            // 场面表只跨启用新记法那一楼把区间分开的地方往回认；别处首尾相接的两段是离场后紧接着又进场，算新的一段
            const markedWay = ['在场', '远程'].includes(status0) && markCovers(chosen, status0, here, at => at === confirmFloor - 1 ? ask(at).segment : null,
                (after, upto) => allEntries.some(e => matches(e, person) && Number(e.at) > after && Number(e.at) <= upto && arrivalStands(e, messages, allEntries, input.anchors, read, null))) ? status0 : null;
            // 这一段里他后来本人又当面进过场：这次来访记下的是当面（同远程名单的 faced）
            const faced = !markedWay && allEntries.some(e => matches(e, person) && Number(e.at) > segment.from && Number(e.at) <= pos && !isRemote(e.how)
                && arrivalStands(e, messages, allEntries, input.anchors, read, confirmFloor));
            const remote = markedWay === '在场' || faced ? null : (markedWay && boardRemoteWay(value))
                || (['电话', '消息', '远程'].includes(segment.way) ? (segment.way === '电话' ? '电话' : '消息') : opener ? wayOf(opener) : markedWay ? '消息' : null);
            const met = remote && !markedWay && metInPerson(messages.filter(m => (m.pos ?? 0) >= from), { who: person.name, userName: [...messages].reverse().find(m => m.is_user)?.name ?? null,
                since: from, others: roster.map(p => p.name), notes: (input.stateNotes ?? []).filter(n => messages.some(m => m.pos === n.pos)) });
            status = remote && !met ? 'remote' : 'present'; way = status === 'remote' ? remote : null;
            if (status === 'remote') since = from;
            place = status === 'remote' ? ownSpot(person.name, from) ?? remoteIn?.where ?? null : cameraPlace;
        } else {
            // 不在：去向、开局去向、离场、人工离场、面板标「不在／外头」说明「外头还是不在、去了哪、离开多久」
            const left = here.status === 'away' ? here.since : null;
            const leftBy = events.filter(e => e.kind === 'leave' && Number(e.at) <= pos).at(-1);
            const markedAway = personMark && ['不在', '外头'].includes(markedStatus) && (left == null || personMark.pos >= left - 1) ? markedStatus : null;
            // 怎么不在照旧（v6.40）：面板最后标的「不在／外头」说了算；没标的，有那份去向＝外头，人工离场后面还没有玩家开口＝不在
            status = here.status === 'closed' && !left && !plan && !manualAway ? 'never'
                : markedAway === '不在' ? 'absent'
                : left != null || (plan && !plan.seed) || manualAway || markedAway ? 'away' : plan?.seed ? (plan.absent ? 'absent' : 'unknown') : 'never';
            if (status === 'away' && !plan && !manualAway && leftBy && !messages.some(m => m.is_user && m.pos > leftBy.at) && Number(leftBy.at) >= (left ?? -1)) status = 'absent';
            if (manualAway && !plan && !markedAway && !messages.some(m => !m.hidden && m.is_user && m.pos > manualAway.pos)) status = 'absent';
            since = manualAway?.pos ?? left ?? plan?.at ?? null;
            place = manualAway ? null : (left != null ? ownSpot(person.name, left) : null) ?? plan?.where ?? null;
            if (status === 'away') stage = awayStage(leftBy && since === leftBy.at && Number(plan?.at ?? -1) <= leftBy.at ? null : plan,
                rowAt(timeline, since ?? pos, fallbackRow), fallbackRow, since == null ? 0 : Math.max(0, pos - since + 1), timeline?.parts ?? PARTS);
        }
        // 没卡的人（名册里的面孔）没有隔离区间可写：在不在场只能听面板标记（标「在场／远程」就在，标「不在／外头」就不在）。
        // 这一处在扫描表登记为「另起一套」候选（批 4：面孔的在场记录）。面孔认 face: 前缀（store.memberReaderKind 同一认法），名字碰巧像图片文件名的面孔也算
        const faceOnly = !isCard(person) || String(avatar ?? '').startsWith('face:');
        if (faceOnly && !segment && ['在场', '远程'].includes(markedStatus)) { status = markedStatus === '远程' ? 'remote' : 'present'; since = personMark.pos; way = status === 'remote' ? boardRemoteWay(marked) ?? '消息' : null; place = status === 'present' ? cameraPlace : null; stage = null; }
        // 正在进场／在门口／正在离开（ASK-004、批 4·握手）：后台的意图扩展还没写进区间。只说明、给调度「能不能叫他上来」，不改在不在。
        // 来源被撤（删楼、改稿、叩门作废）时，came/进场/叩门各自的现有核验（cameBasisLive、liveEntry、knockState）先把它剔掉，这里跟着消失。
        const latest = events.filter(e => Number(e.at) <= pos).at(-1);
        const waiting = values(input.knocks).filter(k => matches(k, person) && !k.entered && !k.lapsed && !k.forced).at(-1);
        const door = waiting?.way === '上门' && (since == null || Number(since) <= Number(waiting.at))
            && knockState(waiting, { sourceLive: input.knockLive, messages, knocks: values(input.knocks), roster, relations: input.relations, rowAt: p => rowAt(timeline,p,fallbackRow) });
        // 区间说他在、叩门还候着：他是隔着门在（怎么在＝上门，同 v6.40）；没区间时只是「在门口」，给调度看
        if (segment && door?.state === '候着' && door.message) { status = 'remote'; way = '上门'; since = Number(waiting.at); place = null; }
        else if (door?.state === '候着' && door.message) pending = { kind: 'door', at: Number(waiting.at), way: '上门' };
        else if (!segment && !manualAway && latest?.kind === 'came' && (since == null || Number(since) <= latest.at)) pending = { kind: 'enter', at: latest.at, came: true };
        else if (!segment && !manualAway && arrived && liveEntry(arrived) && Number(arrived.at) === pos + 1
            && (!plan || plan.seed || Number(plan.at) < Number(arrived.at))) pending = { kind: 'enter', at: Number(arrived.at), ...(isRemote(arrived.how) ? { way: wayOf(arrived) } : {}) };
        else if (segment && latest?.kind === 'leave' && !['已落实', '已达成', '被后来取代'].includes(latest.state) && segment.from <= latest.at) pending = { kind: 'leave', at: latest.at };
        return {
            name: person.name,
            avatar: avatar ?? null,
            card: isCard(person),
            status,
            way,
            since,
            place,
            plan,
            stage,
            ...(manualAway ? { manualAway } : {}),
            ...(pending ? { pending } : {}),
            ...(pending?.came ? { enter: { at: pending.at } } : {}),   // 自动进场判到了：扩展照这个开区间（auto.mjs executionFor）
        };
    });

    const called = (input.confirmedContacts ?? []).map(r => ({ who: r.who, avatar: r.avatar,
        way: r.way === '电话' ? '打来电话' : r.way === '上门' ? '上门' : '发来消息' }));
    const identityWarnings = marks.flatMap(mark => Object.keys(mark.people ?? {}).flatMap(key => {
        if (roster.some(p=>p.avatar===key)) return [];
        const result=resolveIdentity(scope,key);
        return result.status==='ambiguous' ? [{ pos: mark.pos, name: key, candidates: result.candidates, reason: '旧场面纠正的身份待确认' }] : [];
    }));
    return {
        identityWarnings,
        pos,
        fp: last.fp ?? null,
        time,
        camera: { place: cameraPlace ?? null, from: cameraFrom, home: homeFor(input.homes?.homes ?? input.homes, cameraPlace), since: camera.pos },
        people,
        fast: { place: fast.place ?? null, moved: !!fast.place, called, time: fast.time ?? null },
    };
}

function uptoAnchor(messages, anchor) {
    const match = /^(\d+):(.+)$/.exec(String(anchor ?? ''));
    if (!match) return messages;
    const count = Number(match[1]);
    if (!Number.isInteger(count) || count < 1 || !sameText(messages[count - 1]?.fp, match[2])) return messages;
    return messages.slice(0, count);
}

function soloMember(chat, roster) {
    if (chat.group_id != null && chat.group_id !== '') return null;
    let members;
    try { members = JSON.parse(chat.members ?? '[]'); } catch { return null; }
    if (!Array.isArray(members)) return null;
    const active = members.filter(Boolean);
    if (active.length !== 1) return null;
    const member = active[0];
    if (!member.avatar || !member.name || member.name === CAMERA_NAME) return null;
    const matches = roster.filter(p => p.avatar === member.avatar && p.name === member.name);
    return matches.length === 1 ? { avatar: member.avatar, name: member.name } : null;
}

function messageMarks(messages) {
    return messages.map(m => {
        if (m.hidden) return null;
        try {
            const mark = typeof m.boardMark === 'string' ? JSON.parse(m.boardMark) : m.boardMark;
            return mark && typeof mark === 'object' ? { ...mark, pos: m.pos } : null;
        } catch { return null; }
    });
}

function cacheVersion(store, chat, chatKey, present, recentUser, marks) {
    const notes = store.stateNotesOf?.(chatKey) ?? [];
    const statusPlaces = notes.filter(n => n.source === 'status' && n.aspect === '地方').map(n => [n.pos, n.text]);
    const arrived = store.getMeta?.(`arrived:${chatKey}`) ?? '';
    const plans = store.getMeta?.(`away_plan:${chatKey}`) ?? '';
    return JSON.stringify({
        notes: [notes.length, notes.findLast(n => n.id != null)?.id ?? null],
        ...(statusPlaces.length ? { statusPlaces: createHash('sha1').update(JSON.stringify(statusPlaces)).digest('hex') } : {}),
        group: chat.group_id ?? null,
        members: chat.members ?? null,
        cast: (store.getCast?.(setupKeyOfChat(store, chat)) ?? []).map(p => [p.avatar, p.name, p.role]),
        relations: store.relationsOf?.(setupKeyOfChat(store, chat)) ?? null,
        anchors: createHash('sha256').update(String(chat.anchors ?? '')).digest('hex'),
        arrived,
        arrivals: store.getMeta?.(`arrivals:${chatKey}`) ?? '',
        knocks: store.getMeta?.(`knocks:${chatKey}`) ?? '',
        came: store.getMeta?.(`auto_came:${chatKey}`) ?? '',
        departures: store.getMeta?.(`auto_leave_events:${chatKey}`) ?? '',
        ...(store.getMeta?.(`confirm_floor:${chatKey}`) == null ? {} : { confirmFloor: store.getMeta(`confirm_floor:${chatKey}`) }),
        plans,
        correctionRev: typeof correctionTag === 'function' ? correctionTag(store, chat) : (store.getMeta?.(`correction_rev:${chat.story_id}`) ?? ''),
        identityChoices: store.getMeta?.(`card_choices:${chatKey}`) ?? '',
        contacts: store.getMeta?.(`contact_verdict_revision:${chatKey}`) ?? '',
        setup: store.setupOf?.(setupKeyOfChat(store, chat))?.id ?? null,
        recentUser: recentUser ?? '',
        // 纠正是存在各条上的 JSON 文本：哪几条有、写了什么，都进版本（试玩 10/7：只数条数，改了纠正还拿到旧表）
        marks: (marks ?? []).map((m, i) => (m ? `${i}:${m}` : '')).filter(Boolean).join('|'),
    });
}

const cache = new Map();
const loaderCache = new Map();

/**
 * 从 store 读取场面表输入，按锚点截断并做至多 32 项的 LRU 缓存。
 * 输入为 store、records、chatKey 和可选筛选项，输出与 boardAt 相同。
 */
// 装一次料、按位置算多次（10/16 提速）：事账要算每条"要求"那会儿的场面表，以前一条一次全量重读（785 条的局一轮 39 秒）。
// at(anchor)／atPos(pos) 按截到的位置算，同一位置只算一次；料和 boardFor 一样
export function boardLoader(store, records, chatKey, { present = null, recentUser = null, timeline = null } = {}) {
    const chat = store.requireChat(chatKey);
    const all = store.currentMessages(chatKey);
    let anchors = null, arrived = null, arrivals = [], knocks = [], came = [], departures = [], confirmFloor = null;
    try { anchors = chat.anchors ? JSON.parse(chat.anchors) : null; } catch {}
    try { arrived = JSON.parse(store.getMeta?.(`arrived:${chatKey}`) ?? 'null'); } catch {}
    try { arrivals = JSON.parse((store.getRawMeta ?? store.getMeta)?.(`arrivals:${chatKey}`) ?? '[]') ?? []; } catch {}
    try { knocks = JSON.parse(store.getMeta?.(`knocks:${chatKey}`) ?? '[]') ?? []; } catch {}
    try { came = JSON.parse(store.getMeta?.(`auto_came:${chatKey}`) ?? '[]') ?? []; } catch {}
    try { departures = JSON.parse(store.getMeta?.(`auto_leave_events:${chatKey}`) ?? '[]') ?? []; } catch {}
    try { confirmFloor = store.getMeta?.(`confirm_floor:${chatKey}`) ?? null; confirmFloor = confirmFloor == null ? null : Number(confirmFloor); if (!Number.isSafeInteger(confirmFloor)) confirmFloor = null; } catch {}
    const awayPlans = awayPlansOf(store, chatKey, { messages: all });
    const visible = records?.visible?.(chatKey) ?? records ?? [];
    const homes = lifeSheet(visible).homes;
    const stateNotes = store.stateNotesOf?.(chatKey) ?? [];
    const roster = store.getCast?.(setupKeyOfChat(store, chat)) ?? [];
    const relations = store.relationsOf?.(setupKeyOfChat(store, chat)) ?? null;
    const solo = soloMember(chat, roster);
    let identityChoices={};try{identityChoices=JSON.parse(store.getMeta?.(`card_choices:${chatKey}`)??'{}');}catch{}
    const sourceCurrent=e=>factCurrent(e,{messages:all,roster,identityChoices});
    const contactStore = { ...store, currentMessages: () => all, requireChat: () => chat, getCast: () => roster, relationsOf: () => relations };
    const done = new Map();
    let history = null;
    const liveByEntry = new WeakMap();
    const at = (anchor = null) => {
        const messages = uptoAnchor(all, anchor);
        const key = `${messages.length}|${messages.at(-1)?.fp ?? ''}`;
        if (done.has(key)) return done.get(key);
        const through = messages.at(-1)?.pos ?? -1;
        const readKnock = store.knockLiveFor?.(chatKey, { through });
        const knockLive = readKnock == null ? null : store.deriveReader(readKnock, { through }, { cache: liveByEntry });
        const sourceState = store.sourceStateFor?.(chatKey, { through }) ?? null;
        const value = boardAt({ sourceState, confirmedContacts: confirmedContacts(contactStore, chatKey, messages.slice(-2), { phase: 'fact' }), messages, marks: messageMarks(messages), stateNotes, anchors, roster, relations, solo, identityChoices, group: !!chat.group_id, arrived, ...(confirmFloor == null ? {} : { confirmFloor }), arrivals, knocks, knockLive, came, departures, sourceCurrent, awayPlans, floorOf: store.historyOf ? ref => (history ??= store.historyOf(chatKey)).where({ origin: chatKey, ...ref, anchor: 'floor' }) : undefined, sourceLive: source => store.sourceLive?.(chatKey, source) !== false, recentUser, timeline: timeline ?? {}, homes });
        done.set(key, value);
        return value;
    };
    const atPos = pos => { const row = all.find(m => m.pos === pos) ?? all[pos - 1]; return at(row ? `${pos + 1}:${row.fp}` : null); };
    return { at, atPos, messages: all };
}

export function boardFor(store, records, chatKey, { anchor = null, present = null, recentUser = null, timeline = null } = {}) {
    const chat = store.requireChat(chatKey);
    const all = store.currentMessages(chatKey);
    const messages = uptoAnchor(all, anchor);
    const presentList = present ?? [];
    const marks = messages.map(message => message.boardMark);
    // 消息序列（删改稿、左滑换版都变）和时间进版本，但只放一个哈希，键别有几千字
    const seqHash = createHash('sha1').update(messages.map(m => `${m.pos}:${m.fp}:${!!m.hidden}:${m.sent_at ?? ''}:${m.mark ?? ''}`).join('|')).digest('hex').slice(0, 16);
    const allSeqHash = createHash('sha1').update(all.map(m => `${m.pos}:${m.fp}:${!!m.hidden}:${m.sent_at ?? ''}:${m.mark ?? ''}`).join('|')).digest('hex').slice(0, 16);
    const allMarks = all.map(message => message.boardMark);
    const rowsHash = createHash('sha1').update((timeline?.rows ?? []).map(r => `${r.pos}:${r.day}:${r.part ?? ''}`).join('|')).digest('hex').slice(0, 16);
    const key = `${chatKey}|${seqHash}|${timeline?.timeView ?? 'firm'}:${timeline?.today ?? ''}:${timeline?.part ?? ''}:${rowsHash}|${anchor ?? ''}|${cacheVersion(store, chat, chatKey, presentList, recentUser, marks)}`;
    if (cache.has(key)) {
        const value = cache.get(key);
        cache.delete(key);
        cache.set(key, value);
        return value;
    }
    const loaderKey = `${chatKey}|${allSeqHash}|${timeline?.timeView ?? 'firm'}:${timeline?.today ?? ''}:${timeline?.part ?? ''}:${rowsHash}|${cacheVersion(store, chat, chatKey, presentList, recentUser, allMarks)}`;
    let loader = loaderCache.get(loaderKey);
    if (loader) loaderCache.delete(loaderKey);
    else loader = boardLoader(store, records, chatKey, { present: presentList, recentUser, timeline });
    loaderCache.set(loaderKey, loader);
    while (loaderCache.size > 8) loaderCache.delete(loaderCache.keys().next().value);
    const value = { ...loader.at(anchor), sourceVersion: sourceVersion(store, chatKey, messages.at(-1)?.pos ?? -1) };
    cache.set(key, value);
    while (cache.size > 32) cache.delete(cache.keys().next().value);
    return value;
}

// 来源版本只覆盖判断实际读过的前缀；后来的新段不会使较早的事件失效。
// 纠正版本的标记＝按局那份＋（本窗有私有提议时）本窗那份；没有时和以前逐值相同，已存的判断不会因升级失效。内联写，按函数名拆源码的测试夹具取不到外面的常量\r
// rowsOnly：只认楼号和正文指纹。隐藏旧楼（省上下文）不算改动，隐藏楼上的记录照样有效；名册、纠正、场面标记变了也不算
export function sourceVersion(store, chatKey, through = null, { rowsOnly = false } = {}) {
    if (rowsOnly) return createHash('sha256').update(JSON.stringify(store.currentMessages(chatKey).filter(m => through == null || m.pos <= through).map(m => [m.pos, m.fp]))).digest('hex');
    const chat = store.requireChat(chatKey);
    return versionOf({messages:store.currentMessages(chatKey),roster:store.getCast?.(setupKeyOfChat(store, chat))??[],correctionRev:typeof correctionTag==='function'?correctionTag(store,chat):(store.getMeta?.(`correction_rev:${chat.story_id}`)??''),identityChoices:store.getMeta?.(`card_choices:${chatKey}`)??''},through);
}
function versionOf({messages,roster,correctionRev,identityChoices},through) {
    const rows=messages.filter(m=>through==null||m.pos<=through);
    return createHash('sha256').update(JSON.stringify({
        rows: rows.map(m => [m.pos, m.fp, !!m.hidden, m.boardMark ?? null]),
        cast:roster.map(p=>[p.avatar,p.name,p.role]),correctionRev,identityChoices,
    })).digest('hex');
}

// 已确认事实只依赖自己的身份和相关裁决；全局修订仅用于缓存和待回包。
export function factBasis(item, { messages, roster, identityChoices = {} }) {
    const chosen = !item.avatar && identityChoices[item.who ?? item.name];
    const person = resolveIdentity(roster, chosen ? { avatar: chosen } : item).person;
    const through = item.through ?? item.checkedAt ?? item.at;
    const marks = messages.filter(m => !m.hidden && m.pos <= through).flatMap(m => {
        let people; try { people = (typeof m.boardMark === 'string' ? JSON.parse(m.boardMark) : m.boardMark)?.people; } catch { return []; }
        if (!people) return [];
        const value = person && personMarkValue({ people }, person, roster, identityChoices);
        return value == null ? [] : [[m.pos, m.fp, value]];
    });
    return { identity: person ? [person.avatar, person.name] : null, choice: chosen || null, marks };
}
export function factCurrent(item, input) {
    const now = factBasis(item, input);
    if (!now.identity) return false;
    if (item.factBasis) return JSON.stringify({ ...item.factBasis, choice: item.avatar ? null : item.factBasis.choice }) === JSON.stringify(now);
    return !now.marks.some(([pos]) => pos >= item.at);
}
export function factInput(store, chatKey) {
    const chat = store.requireChat(chatKey);
    let identityChoices = {}; try { identityChoices = JSON.parse(store.getMeta?.(`card_choices:${chatKey}`) ?? '{}'); } catch {}
    return { messages: store.currentMessages(chatKey), roster: store.getCast?.(setupKeyOfChat(store, chat)) ?? [], identityChoices };
}

// 闭段是投影，只有仍有效的离场事件或明确人工裁决才是离场来源。
export function departureSource(store, chatKey, avatar, end) {
    const input=factInput(store,chatKey),person=input.roster.find(p=>p.avatar===avatar);
    if(!person)return null;
    const live=input.messages.filter(m=>!m.hidden);
    let events=[];try{events=JSON.parse(store.getMeta?.(`auto_leave_events:${chatKey}`)??'[]')??[];}catch{}
    const event=events.findLast(e=>e.avatar===avatar&&e.action!=='undo'&&e.at===end-1
        &&messageIn(live,{pos:e.at,fp:e.fp,sid:e.sid})?.pos===e.at&&factCurrent(e,input)
        &&(e.throughFp==null||!!messageIn(live,{pos:e.through,fp:e.throughFp}))
        &&(!e.basis||e.basis.every(b=>messageIn(live,b))));
    if(event)return {at:event.at,fp:event.fp,how:event.how??'自动离场',manual:false};
    const marked=live.find(m=>m.pos===end);
    if(marked){
        let mark;try{mark=typeof marked.boardMark==='string'?JSON.parse(marked.boardMark):marked.boardMark;}catch{}
        const value=mark&&typeof mark==='object'?personMarkValue(mark,person,input.roster,input.identityChoices):null;
        if(['不在','外头'].includes(typeof value==='object'?value?.status:value))
            return {at:marked.pos,fp:marked.fp,how:'人工纠正',manual:true};
    }
    let plans={};try{plans=JSON.parse(store.getMeta?.(`away_plan:${chatKey}`)??'{}')??{};}catch{}
    const plan=Object.values(plans).find(p=>p?.avatar===avatar&&p.manual===true&&!p.seed);
    const source=plan?.manualAt??(plan?{pos:Number(plan.at)-1,fp:plan.fp}:null);
    const at=source&&(store.historyOf?store.historyOf(chatKey).where({origin:chatKey,...source,anchor:'floor'}):sourceIn(live,source));
    return at!=null&&at===end-1&&live.some(m=>m.pos===at)?{at,fp:live.find(m=>m.pos===at).fp,how:'人工离场',manual:true}:null;
}
