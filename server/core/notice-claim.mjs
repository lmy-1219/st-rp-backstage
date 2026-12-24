import { menuEvidenceVersion, menuSource } from './menu-evidence.mjs';
import { quotePosition, requestSourceContext, retainRequestSources } from './request-source.mjs';
import { blocksIndoorArrival, sameInteriorPlace } from './place.mjs';
import { locateNoticeFloor, noticeClaimKey, noticeClaimRows, noticeFloor } from './notice-source.mjs';

export const NOTICE_CLAIM_SYSTEM = '逐场核实采用稿实际传达的活动。分清已经明确确认同场、同址另场、改期、取消、待定、假设或询问。场地和时间恰好相同仍要核对具体活动。读完本楼再判，不能只取肯定的前半句。只有意思明确时才写确认。核实时逐字回填本楼实际完整原句和其中具体的时间、场地。只核本次列出的场次和待记楼，在同一记账数组另写 {"型":"通知核实","场次":整数,"消息号":整数,"结果":"确认/他场/改期/取消/待定","原句":"本楼完整原文","时间":"原句中实际通知的时间原文","地点":"原句中该场完整场所原文"}。非确认可省略时间、地点。独立转达同时给转达者实际说的原句，并写先前通知的「原通知楼」。不依据计划补正文，不改普通记账或露面。';

const trim = value => String(value ?? '').trim();
const titleOf = value => trim(value).match(/「([^」]+)」/u)?.[1]?.trim() || trim(value);

// 调度、记账与结果读取共用同一规划下唯一同题引子。
export function leadOf(event, rows = []) {
    const title = titleOf(event?.lead);
    if (!title) return null;
    const hits = rows.filter(m => m.id !== event.id && m.plan_id === event.plan_id && titleOf(m.title) === title);
    return hits.length === 1 ? hits[0] : null;
}

function forMenu(event, lead) {
    return { id: event.id, plan: event.plan_id, lead: lead.id, venue: event.place, title: event.title, ready_day: event.ready_day,
        time: event.trigger?.time ?? null, fit: event.fit ?? null, surface: event.surface,
        version: menuEvidenceVersion(event), leadVersion: menuEvidenceVersion(lead),
        start: Math.max(menuSource(event)?.pos ?? Infinity, menuSource(lead)?.pos ?? Infinity) };
}

const bodyOf = ({ title, venue, time, ready_day, fit, surface, id, lead }) => ({
    场次: id, 引子: lead, 活动: title, 地点: venue, 触发: time, 原定日期: ready_day, 安排: fit, 活动内容: surface,
});
const stateVersion = item => JSON.stringify(item);
const usable = rows => rows.filter(m => m.entry === '到现场' && m.lead && m.place
    && ['waiting', 'pocket', 'expired'].includes(m.status) && Number.isFinite(m.ready_day));
const retained = (m, plan) => m.plan_id === plan || m.kept_pos != null;

export function captureNoticeClaims(store, chatKey, pocket, window, prior, clean) {
    if (!store?.menuOf || !window.length || !pocket.length) return null;
    const plan = store.lastReadyPlan(chatKey);
    if (!plan) return null;
    const catalog = store.menuOf(chatKey, { all: true, readOnly: true });
    const sent = new Set(pocket.map(m => m.id));
    const items = usable(catalog).filter(event => retained(event, plan.id)).flatMap(event => {
        const lead = leadOf(event, catalog);
        return lead && sent.has(lead.id) ? [forMenu(event, lead)] : [];
    });
    if (!items.length) return null;
    const context = requestSourceContext(store, chatKey);
    const sources = window.flatMap(m => {
        const raw = clean(m.text);
        const at = raw && raw === m.text && noticeFloor(context, context.byPos.get(m.pos), chatKey);
        return at && !m.is_user && items.some(item => m.pos > item.start) ? [{ at, raw }] : [];
    });
    const previous = prior.flatMap(m => {
        const raw = clean(m.text);
        const at = raw && raw.length <= 800 && raw === m.text && noticeFloor(context, context.byPos.get(m.pos), chatKey);
        return at ? [{ at, raw }] : [];
    });
    return sources.length ? { items, sources, previous } : null;
}

export function noticeClaimPrompt(snapshot) {
    return snapshot ? '\n\n【本批已给的通知场次】\n' + snapshot.items.map(item => JSON.stringify(bodyOf(item))).join('\n')
        + '\n待核通知楼：' + snapshot.sources.map(({ at }) => at.pos).join('、') : '';
}

const states = new Set(['确认', '他场', '改期', '取消', '待定']);
export const declaresNoticeClaim = item => item?.型 === '通知核实';

// 同一分句中找完整地点主体；“场所旁另一处”按原室内及外部地点口径处理。
const placeQualifier = /^(?:的)?(?:附近|隔壁|旁边|旁|对面|外面|外|门口|门外|停车场|[东南西北中][栋楼馆门厅室区角侧翼][^，,。！？?；;]*)/u;
function boundClaimPlace(text, time, place) {
    const placeWord = /^[「『“"]?\s*(?:在|于|到)?\s*[「『“"]?$/u;
    const matches = text.split(/[。！？!?，,；;：:\r\n]+/u).filter(clause => {
        const timeAt = quotePosition(clause, time), placeAt = quotePosition(clause, place);
        if (timeAt == null || placeAt == null) return false;
        if (timeAt < placeAt) {
            if (!placeWord.test(clause.slice(timeAt + time.length, placeAt).trim())) return false;
            const afterPlace = clause.slice(placeAt + place.length).replace(/^[」』”"]/u, '');
            const suffix = placeQualifier.exec(afterPlace)?.[0];
            const actual = suffix && place + suffix;
            return !actual || !blocksIndoorArrival(place, actual) && sameInteriorPlace(place, actual);
        }
        return placeWord.test(clause.slice(0, placeAt).trim())
            && /^[」』”"]?\s*(?:将于|于)?\s*$/u.test(clause.slice(placeAt + place.length, timeAt));
    });
    return matches.length === 1;
}

export function parseNoticeClaims(items, snapshot, store, chatKey) {
    if (!snapshot || !store) return [];
    const rows = items.filter(declaresNoticeClaim);
    const context = requestSourceContext(store, chatKey);
    const claims = rows.flatMap(row => {
        const item = snapshot.items.find(item => item.id === row.场次);
        const from = snapshot.sources.find(source => source.at.pos === row.消息号);
        const m = locateNoticeFloor(context, from?.at);
        // 确认与否定共用整楼采用稿，模型不能裁去一句中的假设或后半句。
        if (!item || !m || m.is_user || m.pos <= item.start || m.text !== from.raw || trim(row.原句) !== m.text.trim() || !states.has(row.结果)) return [];
        if (row.结果 === '确认' && !(typeof row.时间 === 'string' && row.时间.trim() && typeof row.地点 === 'string'
            && trim(row.地点) === trim(item.venue) && boundClaimPlace(m.text, row.时间, row.地点))) return [];
        const previous = row.原通知楼 != null && [...snapshot.previous, ...snapshot.sources].find(source => source.at.pos === row.原通知楼);
        const originalMessage = previous && locateNoticeFloor(context, previous.at);
        if (row.原通知楼 != null && (!originalMessage || originalMessage.text !== previous.raw || originalMessage.pos <= item.start || originalMessage.pos >= m.pos)) return [];
        return [{ item, at: from.at, stance: row.结果, quote: m.text,
            ...(row.结果 === '确认' ? { time: row.时间, venue: row.地点 } : {}),
            ...(originalMessage ? { original: previous.at } : {}) }];
    });
    return [...Map.groupBy(claims, row => JSON.stringify([row.item.id, row.at.pos])).values()].map(group => {
        const [first] = group;
        if (group.every(row => JSON.stringify(row) === JSON.stringify(first))) return first;
        // 只有合格的同场同楼行会冲突。冲突不能通过该楼的旧露面原引重新变成肯定。
        return { item: first.item, at: first.at, quote: first.quote, stance: '冲突' };
    });
}

export function commitNoticeClaims(store, chatKey, claims) {
    if (!claims?.length) return;
    const plan = store.lastReadyPlan(chatKey);
    const rows = new Map(store.menuOf(chatKey, { all: true, readOnly: true }).map(m => [m.id, m]));
    const context = requestSourceContext(store, chatKey);
    const live = claims.filter(({ item, at, quote }) => {
        const event = rows.get(item.id), lead = rows.get(item.lead), message = locateNoticeFloor(context, at);
        return event && lead && retained(event, plan?.id) && ['waiting', 'pocket', 'expired'].includes(event.status)
            && !['void', 'unavailable'].includes(lead.status)
            && stateVersion(item) === stateVersion(forMenu(event, lead)) && message?.text === quote;
    });
    for (const [id, entries] of Map.groupBy(live, row => row.item.id)) {
        const prior = noticeClaimRows(store.getRawMeta, chatKey, id);
        const rowsByValue = new Map([...prior, ...entries].map(row => [JSON.stringify(row), row]));
        if (prior.length !== rowsByValue.size) store.setMeta(noticeClaimKey(chatKey, id), JSON.stringify([...rowsByValue.values()]));
        retainRequestSources(store, chatKey, entries[0].item.plan, entries.flatMap(row => [row.at, row.original]));
    }
}

export function readNoticeClaims(store, context, event, lead) {
    const { history } = context;
    return history.keys.flatMap(origin => noticeClaimRows(store.getRawMeta, origin, event.id)).flatMap(row => {
        const item = row.item, message = locateNoticeFloor(context, row.at);
        if (!message || message.text !== row.quote || item.plan !== event.plan_id || item.lead !== lead.id || item.version !== menuEvidenceVersion(event)
            || item.leadVersion !== menuEvidenceVersion(lead) || item.title !== event.title || item.venue !== event.place || item.time !== (event.trigger?.time ?? null)) return [];
        return [{ ...row, message, originalMessage: locateNoticeFloor(context, row.original) }];
    });
}
