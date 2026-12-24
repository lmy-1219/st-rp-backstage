import { createHash } from 'node:crypto';
import { sameText } from '../extension/source-valid.mjs';
import { absenceMarks } from './absence.mjs';
import { dayIndex, timeSkipIn } from './recall.mjs';
import { setupKeyFor, setupKeyOfChat } from './setup-key.mjs';
import { timeline, weekdayIndex, withNoteMarks, sceneHeading, noteTime, timeRecordsWithStatus } from './timeline.mjs';
import { scaleOf, DAY } from './timescale.mjs';
import { sameName } from './setup.mjs';
import { personOf } from './relations.mjs';
import { ARRANGEMENT_RECEIPT } from './arrangement-receipt.mjs';
import { PROMISE_ORIGINAL, promiseOutcomes } from './promises.mjs';

const relations = new Set(['只为办成', '办成后']);
export function promiseVersion(r) {
    const original = r[PROMISE_ORIGINAL] ?? { text: r.raw_text ?? r.text, promise: r.promise };
    return createHash('sha256').update(JSON.stringify([
        r.id, r.fp, r.holder, r.holder_name, original.text, original.promise,
    ])).digest('hex');
}

export function promiseRelationOf(event, sourceIds) {
    const rows = event.持续条件;
    if (!Array.isArray(rows)) return null;
    const declarations = rows.filter(row => row != null && Object.hasOwn(row, '约定关系'));
    if (declarations.length !== 1) return null;
    const [row] = declarations, kind = row.约定关系;
    const basis = row.依据, id = basis?.记录, version = sourceIds?.promiseVersions?.get(id);
    if (!relations.has(kind) || Object.keys(row).length !== 3 || typeof row.条件 !== 'string' || !row.条件.trim() || !version
        || !Number.isSafeInteger(id) || id <= 0 || Object.keys(basis).length !== 1) return null;
    if (event.跟着约定 != null && event.跟着约定 !== '' && event.跟着约定 !== id) return null;
    const onlyBasis = event.起因 == null || event.起因 === '' ||
        (event.起因.记录 === id && Object.keys(event.起因).length === 1);
    const entry = event.入戏依据;
    const ownBasis = entry == null || (Object.keys(entry).length === 1 && Object.hasOwn(entry, '记录')
        && Array.isArray(entry.记录) && entry.记录.length === 1 && entry.记录[0] === id);
    if (kind === '只为办成' && (rows.length !== 1 || !onlyBasis || !ownBasis || event.在哪件之后)) return null;
    return { row, kind, version };
}

export const promiseDependency = m => m.conditions?.find(c => relations.has(c.relation)
    && c.basis?.type === 'record' && c.promiseVersion);

export function promiseProofReader({ rows, messages, clock, same, receiptRows, receiptRoster }) {
    const promises = new Map(rows.filter(r => r.promise).map(r => [r.id, r]));
    const receiptVersions = new Map();
    if (receiptRows) {
        const byId = new Map(receiptRows.map(row => [row.id, row]));
        for (const current of receiptRows) {
            for (const id of current[ARRANGEMENT_RECEIPT]?.ids ?? []) {
                const original = byId.get(id);
                receiptVersions.set(id, { original, current });
            }
        }
    }
    let results, receipts;
    const outcomes = rows => {
        const time = clock();
        const parts = new Map(time.rows.map(r => [r.pos, r.part]));
        return promiseOutcomes(rows, { messages, same, receiptRoster, dayOf: time.dayOf, partAt: pos => parts.get(pos) ?? null,
            weekdayOf: d => weekdayIndex(time.start, d), timeScale: time.scale });
    };
    return dependency => {
        const id = dependency.basis.id, receipt = receiptVersions.get(id);
        const original = receipt?.original ?? promises.get(id);
        if (!original || promiseVersion(original) !== dependency.promiseVersion) return null;
        if (receipt) {
            receipts ??= outcomes(receiptRows);
            // 牵头人仍须知道实际交收，另一人的较晚确认不能替代这份依据。
            return receipts.get(receipt.current.id)?.receipt ?? null;
        }
        results ??= outcomes(rows);
        const result = results.get(id);
        return result?.done ? result.evidence : null;
    };
}

// 一段文字里说到了谁（别名也认）、两个称呼是不是同一个人。别名至少两个字才认（一个字的太容易撞上别的词）；名册里的名字照认。
export function nameFinder(rel, rosterNames = []) {
    const aliases = [...(rel?.人 ?? []).flatMap(p => [p.名, ...(p.又名 ?? [])].map(a => [a, p.名])).filter(([a]) => String(a ?? '').length >= 2), ...rosterNames.filter(Boolean).map(n => [n, n])];
    const names = text => [...new Set(aliases.filter(([a]) => String(text).includes(a)).map(([, n]) => n))];
    const same = (a, b) => a === b || sameName(a, b, rosterNames) || (!!rel && !!personOf(rel, a, rosterNames) && personOf(rel, a, rosterNames) === personOf(rel, b, rosterNames));
    return { names, same };
}
export function scaleFor(store, chatKey) {
    try { return scaleOf(store.setupOf?.(setupKeyFor(store, chatKey))?.data ?? null); } catch { return DAY; }
}

function timeNotesFor(store, chatKey, messages) {
    const notes = store.stateNotesOf?.(chatKey) ?? [];
    if (!notes.some(n => n.source === 'status')) return notes;
    const byPos = new Map(messages.map(m => [m.pos, m.fp]));
    return notes.filter(n => n.source !== 'status' || sameText(byPos.get(n.pos), n.fp));
}

export function timeMarksFor(store, records, chatKey, messages = store.currentMessages(chatKey), { provisional: includeProvisional = true, context: givenContext = null } = {}) {
    const storyId = store.requireChat(chatKey).story_id; const SK = setupKeyFor(store, chatKey);
    const rolled = new Set(givenContext?.rows.filter(r => r.statusRollover).map(r => r.pos));
    const pending = includeProvisional ? messages.slice(-8).filter(m => !rolled.has(m.pos) && !(records?.isDone?.(storyId, m.fp))) : [];
    const ts = scaleFor(store, chatKey);
    const notes = timeNotesFor(store, chatKey, messages);
    const timeRecs = timeRecordsWithStatus((records?.visible?.(chatKey) ?? []).filter(r => r.type === '时间'), notes);
    const start = store.setupOf?.(SK)?.data?.时间 ?? null;
    const headings = pending.map(m => ({ m, head: sceneHeading(m.text, ts) }))
        .filter(x => x.head).map(x => {
            const ambiguous = x.head.units > 0 && notes.some(n => n.aspect === '时段' && n.source !== 'status' && n.pos < x.m.pos && x.m.pos - n.pos <= 3
                && messages.some(m => m.pos === n.pos && records?.isDone?.(storyId, m.fp)) && noteTime(n.text, ts).word === x.head.elapsed);
            return { pos: x.m.pos, ...x.head, ...(ambiguous ? { units: 0, clock: { unsure: true } } : {}), fromHeader: true, provisional: true };
        });
    const isDone = m => !!records?.isDone?.(storyId, m.fp);
    const context = !pending.length ? [] : givenContext
        ? timeline({ messages, timeRecs: [], marks: headings, notes: [], start, isDone, noteDays: false, base: givenContext }).rows
        : timeline({ messages, timeRecs, marks: headings, notes, start, isDone }).rows;
    const provisional = pending.flatMap(m => {
        const i = messages.indexOf(m), head = headings.find(h => h.pos === m.pos);
        const previousPart = context[i - 1]?.part ?? null;
        const phrase = timeSkipIn(m.text, { previousPart });
        return [
            ...(head ? [head] : []),
            ...(phrase && !head?.units && !head?.clock?.unsure ? [{ pos: m.pos, elapsed: phrase, provisional: true }] : []),
        ];
    });
    // 用户在消息"…"菜单里点的（最高权威，N-265）：从这条起算新的一天／这条是第几天（d:N，N 是标签上的天数）／这里没有跨天
    const base = Number.isInteger(store.setupOf?.(SK)?.data?.时间?.第几天) ? store.setupOf(SK).data.时间.第几天 : 1;
    // 手动定的时段（"…@下午"）只管时段，这里只看前半截的天
    const user = messages.filter(m => String(m.mark ?? '').split('@')[0]).map(m => ({ ...m, mark: String(m.mark).split('@')[0] })).map(m => {
        if (m.mark === 'day') return { pos: m.pos, elapsed: scaleFor(store, chatKey).nextText, manual: true };
        if (m.mark === 'same') return { pos: m.pos, cancel: true };
        const n = /^d:(\d{1,4})$/.exec(m.mark)?.[1];
        return n ? { pos: m.pos, setDay: Number(n) - base, manual: true } : null;
    }).filter(Boolean);
    // 此刻的样子报的跨天：所在消息记过账才确认；未记账的只供暂定显示。时段照常可确认。
    const doneAt = new Map(messages.map(m => [m.pos, !!records?.isDone?.(storyId, m.fp)]));
    return withNoteMarks([...absenceMarks(store.absences?.(chatKey) ?? []), ...provisional, ...user], notes, timeRecs, ts, pos => doneAt.get(pos) === true);
}

export function confirmedDayFor(store, records, chatKey, messages = store.currentMessages(chatKey), readTimeline = timelineFor) {
    const notes = timeNotesFor(store, chatKey, messages);
    // 有状态板时段才需要逐楼比较时段来推断跨天。
    if (notes.some(n => n.source === 'status' && n.statusPart)) return readTimeline(store, records, chatKey, messages).dayOf;
    const timeRecs = timeRecordsWithStatus((records?.visible?.(chatKey) ?? []).filter(r => r.type === '时间'), notes);
    const marks = timeMarksFor(store, { ...records, visible: () => timeRecs }, chatKey, messages);
    return dayIndex([...timeRecs, ...firmTimeMarks(store, records, chatKey, messages, timeRecs, marks)], messages.at(-1)?.pos ?? 0, scaleFor(store, chatKey), { start: store.setupOf?.(setupKeyFor(store, chatKey))?.data?.时间 });
}

function firmTimeMarks(store, records, chatKey, messages, timeRecs, marks) {
    const storyId = store.requireChat(chatKey).story_id; const SK = setupKeyFor(store, chatKey);
    const notes = timeNotesFor(store, chatKey, messages);
    return withNoteMarks(marks.filter(m => !m.provisional), notes, timeRecs, scaleFor(store, chatKey),
        pos => messages.some(m => m.pos === pos && records?.isDone?.(storyId, m.fp))).filter(m => !m.provisional);
}

// 这个窗口的剧情日期（timeline.mjs）：默认确认；仅显示和供料显式请求暂定视图。
export function timelineFor(store, records, chatKey, messages = store.currentMessages(chatKey), { seen = false } = {}) {
    const chat = store.requireChat(chatKey);
    const start = store.setupOf?.(setupKeyOfChat(store, chat))?.data?.时间 ?? null;
    const notes = timeNotesFor(store, chatKey, messages), baseMarks = timeMarksFor(store, records, chatKey, messages, { provisional: false });
    const timeRecs = timeRecordsWithStatus((records?.visible?.(chatKey) ?? []).filter(r => r.type === '时间'), notes);
    const isDone = m => !!records?.isDone?.(chat.story_id, m.fp);
    // 暂定头只在 seen 中压过邻近 note；确认视图从已记账 note 独立重建日期记号。
    const firmMarks = firmTimeMarks(store, records, chatKey, messages, timeRecs, baseMarks);
    // 确认视图保留已记账消息的叙述时段，以及记账、手标和已落库的时段 note；未记账叙述只供暂定显示。
    const firm = timeline({ messages: messages.map(m => isDone(m) ? m : { ...m, text: '' }), timeRecs,
        marks: firmMarks, notes, start, isDone, noteDays: false, confirmedParts: true });
    const pending = messages.some(m => !isDone(m)) || baseMarks.some(m => m.provisional);
    const marks = seen && pending ? timeMarksFor(store, records, chatKey, messages, { context: firm }) : baseMarks;
    const statusNotes = seen && pending ? notes.filter(n => n.source === 'status' && n.aspect === '时段') : [];
    const seenTimeline = seen && pending ? timeline({ messages, timeRecs: timeRecs.filter(r => statusNotes.some(n => n.pos === r.pos)),
        marks: marks.filter(m => m.provisional), notes: statusNotes, start, isDone, noteDays: false, base: firm }) : firm;
    return { start, seed: chat.story_id, ...(seen ? seenTimeline : firm), timeView: seen ? 'seen' : 'firm', firmDayOf: firm.dayOf, firmToday: firm.today, firmPart: firm.part, firmRows: firm.rows };
}
