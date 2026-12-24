import { ARRANGEMENT_RECEIPT, RECEIPT_CORRECTION, citedSentences, conflictingReceiptText,
    disqualifiesReceipt, receiptIdentity, receiptQualification, receiptResourcesFit } from './arrangement-receipt.mjs';
import { actualDeliveryText, authorizedDelivery, deliveryActor, deliveryStepProofs, deliveryTerms, frameOf } from './delivery-proof.mjs';
import { isPrivate, visibleTo } from './visibility.mjs';
import { acceptedLegacyOverrides } from './response-facts.mjs';
import { personWord } from './pronoun.mjs';
import { resolveIdentity, sameIdentity } from './cast.mjs';
import { messageIn, sameText } from '../extension/source-valid.mjs';
// 约定（N-268、D-140，用户 10/1）：角色和玩家自己说好要办的事。按类记、按类给、按类收——
//   眼前（这会儿、等会儿就办）／定了日子（明早九点、后天、下周）／有条件（等某件事成了再办）／畅想（没准日子也没准条件的往后）。
// "以后一直照着做"的规矩是另一回事（记账的"说好的"，slot.agreedLines），不在这里。
// 记账给：类、谁办、跟谁、约在（照原文）；程序管：约在折成第几天、什么时段，到了没有、过了没有，给谁、给几回，过了没说法的怎么收。
// 办了、不办了、改了、没办成，由记账的"了结"关上；程序只替"过了好几天没人再提"的记一笔"就这么过去了"。
// 给前台的是素材，不是待办清单：怎么对待（照办、改期、先顾别的、不去了、瞒着）由角色自己选，正文里有个交代就行；谁在意、在意多少看各人。
// 题材无关：日子、时段从约在的原文和剧情日期来。
import { PARTS, partOf, narrationOf } from './timeline.mjs';
import { parseAmount, amountsIn } from './money.mjs';
import { scaleOf, cnCount, DAY } from './timescale.mjs';
// 时间尺度（章程 G2）：按年、按月走的局，"第几天"是第几年／第几个月，"明天"那一格换成"明年""下个月"；时段是开局单写的那几段。
// 不给尺度就是天，和以前一字不差。

export const KINDS = ['眼前', '定了日子', '有条件', '畅想'];
export const OUTCOMES = ['做了', '不做了', '改了', '没办成'];
// 程序替"过了没人再提"的记的结果（不是记账给的）
export const LAPSED = '过去了';
export const PROMISE_ORIGINAL = Symbol('raw promise before verified correction');

const rank = (p, parts = PARTS) => parts.indexOf(p);
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const hourPart = h => (h < 2 ? '深夜' : h < 5 ? '凌晨' : h < 8 ? '早上' : h < 12 ? '上午' : h < 14 ? '中午' : h < 17 ? '下午' : h < 19 ? '傍晚' : h < 23 ? '晚上' : '深夜');

// 约在（照原文）→ { day, end, part, soon }：从说的那天往后数的第几天（end＝最晚哪天还算没过，"下周"这种是一段）、一天里的什么时候、是不是"等会儿就办"。
// 认不出日子就 null（不算定了日子：放着，聊到了再想起）。weekdayOf(第几天)→0～6（周日＝0），开局单没写日期就没有。
export function dueOf(when, { saidDay = 0, weekdayOf = null, timeScale = DAY } = {}) {
    const t = String(when ?? '').trim();
    if (!t) return null;
    if (/等会|等一下|一会儿?|待会|马上|这就|立刻|现在就|过会儿?|回头就/.test(t)) return { day: saidDay, end: saidDay, part: null, soon: true };
    const ts = scaleOf(timeScale);
    if (ts.unit !== '天') return dueInUnits(t, saidDay, ts);
    let day = null, end = null;
    const word = [[/大后天/, 3], [/后天/, 2], [/明早|明晚|明天|明儿|明日|第二天|次日|隔天/, 1], [/今早|今晚|今夜|今天|今儿|今日/, 0]].find(([re]) => re.test(t));
    if (word) day = saidDay + word[1];
    const n = /(\d+|[一二两三四五六七八九十]+)\s*天(?:以?后|之后)|过\s*(\d+|[一二两三四五六七八九十]+)\s*天/.exec(t);
    if (day == null && n) day = saidDay + (parseAmount(n[1] ?? n[2]) ?? 0);
    if (day == null && /过两天|过几天|这两天|这几天|改天|回头/.test(t)) { day = saidDay + 2; end = saidDay + 4; }
    const now = weekdayOf?.(saidDay) ?? null;
    const mon = d => (d + 6) % 7;   // 一周从周一算
    const wk = /(下个?)?(?:周|星期|礼拜)([一二三四五六日天])/.exec(t);
    if (day == null && wk && now != null) {
        const target = wk[2] === '天' ? 0 : WEEK.indexOf(wk[2]);
        // 下周X＝下一个周一起的那个X；只说周X＝这之后最近的那个X（说的当天不算）
        day = saidDay + (wk[1] ? 7 - mon(now) + mon(target) : (target - now + 7) % 7 || 7);
    }
    if (day == null && /周末/.test(t) && now != null) { day = saidDay + ((6 - now + 7) % 7 || 7); end = day + 1; }
    if (day == null && /下个?(?:周|星期|礼拜)(?![一二三四五六日天])/.test(t)) { day = saidDay + (now != null ? 7 - mon(now) : 7); end = day + 6; }
    if (day == null && /下个月|月底|月初|月中/.test(t)) { day = saidDay + 14; end = saidDay + 45; }
    // 一天里的什么时候：钟点（前面写了早晚的照写的，"晚上八点"）；没写钟点的照"明早""下午"这类词
    let part = null;
    const hour = /(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*(?:点|时)/.exec(t);
    if (hour) {
        const before = partOf(t.slice(Math.max(0, hour.index - 3), hour.index));
        let h = parseAmount(hour[1]) ?? 0;
        if (/明晚|今晚|今夜/.test(t) && h < 12) h += 12;
        part = before ?? hourPart(h);
    }
    part ??= /明早|今早|一早/.test(t) ? '早上' : /明晚/.test(t) ? '晚上' : partOf(t);
    if (day == null) { if (!part) return null; day = saidDay; }   // 只说了"晚上""九点"：当天
    return { day, end: end ?? day, part, soon: false };
}

// 不按天走的局：照这一局的单位认"明年""下个月""三年后"；比这一格小的说法（明天、下周）算在这一格里。时段照开局单写的那几段认。
const UNIT_WORDS = {
    年: { words: [[/大后年/, 3], [/后年/, 2], [/明年|来年|第二年|次年|翌年|明春|明夏|明秋|明冬/, 1], [/今年|年内|年底|年初|年中|今春|今夏|今秋|今冬|这一年/, 0]], n: '年', loose: /过两年|过几年|这两年|这几年|改年|过些年/, smaller: /明天|后天|明早|明晚|下周|下个?星期|周末|下个?月|月底|月初|今晚|今天/, bigger: null },
    月: { words: [[/下下个?月/, 2], [/下个?月|次月|第二个月/, 1], [/这个?月|本月|月底|月初|月中|月内/, 0]], n: '个?月', loose: /过两个?月|过几个?月|这两个?月|这几个?月/, smaller: /明天|后天|明早|明晚|下周|下个?星期|周末|今晚|今天/, bigger: [/明年|来年/, 12] },
    小时: { words: [[/大后天/, 72], [/后天/, 48], [/明早|明晚|明天|明儿|明日|第二天|次日|隔天/, 24], [/今早|今晚|今夜|今天|今儿|今日/, 0]], n: '个?(?:小时|钟头)', loose: /过两个?(?:小时|钟头)|过几个?(?:小时|钟头)/, smaller: null, bigger: null },
};
function dueInUnits(t, saidDay, ts) {
    const u = UNIT_WORDS[ts.unit];
    let day = null, end = null;
    const word = u.words.find(([re]) => re.test(t));
    if (word) day = saidDay + word[1];
    const n = new RegExp(`([0-9一二两三四五六七八九十百几]+)\\s*${u.n}(?:以?后|之后)|过\\s*([0-9一二两三四五六七八九十百几]+)\\s*${u.n}`).exec(t);
    if (day == null && n) day = saidDay + (cnCount(n[1] ?? n[2]) ?? 0);
    if (day == null && u.loose.test(t)) { day = saidDay + 2; end = saidDay + 4; }
    if (day == null && u.bigger?.[0].test(t)) day = saidDay + u.bigger[1];
    if (day == null && u.smaller?.test(t)) day = saidDay;
    const part = partOf(t, ts);
    if (day == null) { if (!part) return null; day = saidDay; }
    return { day, end: end ?? day, part, soon: false };
}

// 有条件的：程序查得了的只有钱（"等我赚到五万""攒够两千"）。查不了的（有空、退休、等他找到零件）不查，聊到了再想起。
export function condOf(when) {
    const t = String(when ?? '');
    if (!/赚|攒|凑|挣|存|有了?.{0,6}钱|手上有/.test(t)) return null;
    const amounts = [...amountsIn(t)];
    return amounts.length ? { money: Math.max(...amounts) } : null;
}

// 记录 → 约定（没有"约定"那一格的不算）。dayOf(位置)→第几天；partAt(位置)→那条消息时是一天里的什么时候。
export function promiseOf(r, { dayOf = () => 0, partAt = () => null, weekdayOf = null, timeScale = DAY } = {}) {
    let p = r?.promise;
    if (typeof p === 'string') { try { p = JSON.parse(p); } catch { p = null; } }
    if (!p || !KINDS.includes(p.kind) || !['说', '想法'].includes(r.type)) return null;
    const saidDay = dayOf(r.pos);
    let due = null;
    if (p.kind === '眼前') due = dueOf(p.when, { saidDay, weekdayOf, timeScale }) ?? { day: saidDay, end: saidDay, part: null, soon: true };
    else if (p.kind === '定了日子') due = dueOf(p.when, { saidDay, weekdayOf, timeScale });
    const names = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()) : []);
    const doers = names(p.doers).length ? names(p.doers) : [r.holder_name ?? r.holder];
    // 跟谁没写：当时在场的别人
    const with_ = names(p.with).length ? names(p.with) : (r.audience ?? []).filter(a => !doers.includes(a));
    return { id: r.id, r, kind: p.kind, when: p.when ?? '', doers, with: with_, saidDay, saidPart: partAt(r.pos), due, cond: p.kind === '有条件' ? condOf(p.when) : null };
}

// 只按时间和条件看约定走到哪一步，场记沿用这些阶段给原有的提醒。
//   later 还早；eve 就是明天（今天傍晚以后提一句）；open 一段时间里哪天都行（"下周""过几天"，还没到最后一天）——不置顶，聊到了再想起；
//   today 今天到时候、还没过；late 今天说好的时段过了；overdue 说好的日子过了；lapse 过了两个剧情日还没说法——记一笔"就这么过去了"，收起来。
//   眼前的：说的那个时段和下一个时段里算 today，再往后 late，跨了天就收（lapse，不另说）。
//   有条件的：cond 还没到；met 到了（钱够了）；查不了的、畅想：open。
export function timingStageOf(p, { today, part = null, balance = () => null, timeScale = DAY }) {
    const parts = scaleOf(timeScale).parts, rank_ = x => rank(x, parts);
    if (p.kind === '有条件' && p.cond?.money) {
        const have = p.doers.map(balance).find(v => v != null);
        return have != null && have >= p.cond.money ? 'met' : 'cond';
    }
    const d = p.due;
    if (!d) return 'open';
    if (d.soon) {
        if (today > d.day) return 'lapse';
        return part && p.saidPart && rank_(part) - rank_(p.saidPart) >= 2 ? 'late' : 'today';
    }
    if (today < d.day - 1) return 'later';
    if (today === d.day - 1) return 'eve';
    if (today > d.end) return today - d.end >= scaleOf(timeScale).lapse ? 'lapse' : 'overdue';
    if (today < d.end) return 'open';
    return d.part && part && rank_(part) > rank_(d.part) ? 'late' : 'today';
}

// 回报只取当前窗的约定了结、推掉链接和时钟。明确做了的了结优先于某个当事人推掉。
export function promiseRefusalView(store, records, chatKey, visible, through) {
    const menuIds = [...new Set(visible.filter(r => r.promise && r.refused_by?.length && Number.isSafeInteger(r.matter?.menu))
        .map(r => r.matter.menu))];
    if (!menuIds.length) return visible;
    const accepted = acceptedLegacyOverrides(store, records, chatKey, { through, menuIds });
    if (!accepted.size) return visible;
    return visible.map(r => {
        const replacements = r.promise && r.refused_by?.length && accepted.get(r.id);
        if (!replacements) return r;
        const descriptors = Object.getOwnPropertyDescriptors(r);
        descriptors.refused_by.value = r.refused_by.filter(link => !replacements.has(link.id));
        return Object.defineProperties({}, descriptors);
    });
}

export function promiseProgress(p, time, end = null) {
    if (end?.outcome === '做了') return { stage: 'report', outcome: '兑现了', cause: 'done', evidence: end };
    if (end?.outcome === '没办成') return { stage: 'report', outcome: '落空了', cause: 'undone', evidence: end };
    if (end?.outcome === LAPSED) return { stage: 'report', outcome: '落空了', cause: 'expired', evidence: end };
    const refusal = p.r?.refused_by?.reduce((latest, link) => !latest || link.pos > latest.pos ? link : latest, null);
    if (!end && refusal) return { stage: 'report', outcome: '落空了', cause: 'refused', evidence: refusal };

    const stage = timingStageOf(p, time);
    if (!end && stage === 'lapse') {
        const day = p.due.end + (p.due.soon ? 1 : scaleOf(time.timeScale).lapse);
        return { stage: 'report', outcome: '落空了', cause: 'expired', day };
    }
    return { stage };
}

// 约定被了结在哪条上（idea_ref → 那条了结）。程序自己记的"就这么过去了"要按眼下的天数再核一遍：记它的时候天数算错了的不算
// （试玩 10/6："从早上到午后"被算成过了一夜，那一拍把当天的五件约定都记成过去了，天数改回来以后它们还关着）。
export function settledBy(visible, options = {}, accepts = () => true) {
    const { dayOf = () => 0, partAt = () => null, weekdayOf = null, timeScale = DAY } = options;
    const promises = new Map(visible.filter(r => r.promise).map(r => [r.id, r]));
    const lapsedThen = r => { const pr = promises.get(r.idea_ref); const p = pr ? promiseOf(pr, { dayOf, partAt, weekdayOf, timeScale }) : null; return !p || ['lapse', 'overdue'].includes(timingStageOf(p, { today: dayOf(r.pos + 0.5), part: partAt(r.pos), timeScale })); };   // 差一天也认（同样的话前后出现过，记在前一处）
    const out = new Map();
    for (const r of visible) {
        if (r.type !== '了结' || r.idea_ref == null || out.get(r.idea_ref)?.pos <= r.pos
            || (r.outcome === LAPSED && !lapsedThen(r))) continue;
        const promise = promises.get(r.idea_ref);
        if (!promise || accepts(promise, r) && promiseClosureFits(promise, r, options, visible)) out.set(r.idea_ref, r);
    }
    return out;
}

export function stageOf(p, time, end = null) {
    return promiseProgress(p, time, end).stage;
}

// 原文里的"明天""后天"按今天改说法（昨天说的"明天"＝今天）：给前台时省得它自己换算。
const dayWord = (delta, kind) => {
    if (delta === 0) return { 天: '今天', 早: '今早', 晚: '今晚' }[kind];
    if (delta === 1) return { 天: '明天', 早: '明早', 晚: '明晚' }[kind];
    if (delta === -1) return { 天: '昨天', 早: '昨天早上', 晚: '昨晚' }[kind];
    if (delta === -2) return { 天: '前天', 早: '前天早上', 晚: '前天晚上' }[kind];
    if (delta === 2) return { 天: '后天', 早: '后天早上', 晚: '后天晚上' }[kind];
    return { 天: `${Math.abs(delta)} 天${delta < 0 ? '前' : '后'}`, 早: `${Math.abs(delta)} 天${delta < 0 ? '前' : '后'}的早上`, 晚: `${Math.abs(delta)} 天${delta < 0 ? '前' : '后'}的晚上` }[kind];
};
const SAID = { 大后天: [3, '天'], 后天: [2, '天'], 明早: [1, '早'], 明晚: [1, '晚'], 明天: [1, '天'], 明儿: [1, '天'], 明日: [1, '天'], 今早: [0, '早'], 今晚: [0, '晚'], 今夜: [0, '晚'], 今天: [0, '天'], 今儿: [0, '天'] };
// 按年、按月走的局（章程 G2）：换的是"今年／明年／去年""这个月／下个月"
const UNIT_SAID = {
    年: { re: /大后年|后年|明年|来年|今年|去年|前年/g, at: { 大后年: 3, 后年: 2, 明年: 1, 来年: 1, 今年: 0, 去年: -1, 前年: -2 }, say: d => ({ 0: '今年', 1: '明年', 2: '后年', [-1]: '去年', [-2]: '前年' }[d] ?? `${Math.abs(d)} 年${d < 0 ? '前' : '后'}`) },
    月: { re: /下下个月|下个月|这个月|上个月|上上个月/g, at: { 下下个月: 2, 下个月: 1, 这个月: 0, 上个月: -1, 上上个月: -2 }, say: d => ({ 0: '这个月', 1: '下个月', 2: '下下个月', [-1]: '上个月', [-2]: '上上个月' }[d] ?? `${Math.abs(d)} 个月${d < 0 ? '前' : '后'}`) },
};
export function retime(text, saidDay, today, timeScale = DAY) {
    const ts = scaleOf(timeScale);
    if (ts.unit !== '天') {
        const u = UNIT_SAID[ts.unit];
        return u ? String(text ?? '').replace(u.re, w => u.say(saidDay + u.at[w] - today)) : String(text ?? '');
    }
    // 一遍换完（分几遍换会把换出来的"今早"再换一次）
    return String(text ?? '').replace(/大后天|后天|明早|明晚|明天|明儿|明日|今早|今晚|今夜|今天|今儿/g, w => dayWord(saidDay + SAID[w][0] - today, SAID[w][1]));
}

// 和他有关的：他是办的人或跟谁里的一个（same＝认名字，别名也认）。
export const partyOf = (p, name, same = (a, b) => a === b) => [...p.doers, ...p.with].some(x => same(x, name));

// 给开口的人的几行（只给当事人；在场开口时才给）。stages：[{p, stage}]；when(日差)→"昨天"之类。
// 每组至多三条；同一件事记了两条的（说法几乎一样）只给一条。
const HEAD = {
    today: (name, user) => `今天说好的（你们自己定下的事，不是要${name}去提醒谁的清单：照办、顺手改个安排、先顾眼前更要紧的、干脆不去了，都由${name}按自己的性子和眼前的场面来——正文里有个交代就行；改了、没办成，都会被记下，往后有人会提起）：`,
    // 玩家累着、难受时的口气（用户 10/2）：说好的事先放着，别催
    hold: (name, user) => `今天说好的事先放着——${user}这会儿起不来、不想动。改期、等${personWord(user)}、自己先去办、还是先顾${personWord(user)}，由${name}按自己的性子来；别一句句催，正文里有个交代就行：`,
    late: (name, user) => `说好了、还没见办的（过了说好的时候；正文里其实已经办了的就当没看见这一行。补上、改天、还是不了了之，看${name}和${user}，别替${user}拿主意）：`,
    overdue: () => '说好了、到日子没办的（还没个说法。谁在意、在意多少，看各人的性子和两人的关系；可以提，可以不提，不必写成记仇）：',
    met: name => `说好"等到那时候再办"的，那时候到了（办不办、什么时候办，由${personWord(name)}）：`,
    eve: () => '明天说好的（记着就行）：',
    lapse: () => '有件说好的事一直没办、也没人再提，就这么过去了（不用特意提起；谁会在意、在意多少，看各人的性子和关系）：',
};
export const ORDER = ['today', 'late', 'met', 'overdue', 'eve', 'lapse'];
// hold＝玩家眼下累着、难受：今天、过了时候的那两组合成一组"先放着"的口气；hold='drop' 时干脆不给（Q 实测：哪怕写着"先放着"，
// 只要约定还在眼前，他照样倒数、下通牒——他本来就记得，不提才是让路）
export function promiseLines(stages, { name, userName = '对方', seenToday, when = d => `${d} 天前`, same = (a, b) => a === b, hold = false, earlierTerms = null, ...legacy }) {
    seenToday ??= legacy.today;
    const out = [];
    for (const stage of ORDER) {
        if (hold && stage === 'late') continue;
        if (hold === 'drop' && stage === 'today') continue;
        const rows = [];
        for (const { p } of stages.filter(x => (hold && stage === 'today' ? x.stage === 'today' || x.stage === 'late' : x.stage === stage) && partyOf(x.p, name, same))) {
            if (rows.some(q => overlap(q.r.text, p.r.text) > 0.6)) continue;
            rows.push(p);
        }
        const planHere = !hold && stage === ORDER[0] && earlierTerms;
        if (planHere) out.push(planHere);
        const shown = rows.slice(0, planHere ? 2 : 3);
        if (!shown.length) continue;
        out.push((hold && stage === 'today' ? HEAD.hold : HEAD[stage])(name, userName), ...shown.map(p => {
            const at = p.due?.part && ['today', 'late', 'eve'].includes(stage) ? `${p.due.part}：` : '';
            const who = [...new Set([...p.doers, ...p.with])].join('、');
            return `· ${at}${retime(p.r.text, p.saidDay, seenToday).replace(/[。．.]+$/, '')}（${who}；${when(seenToday - p.saidDay)}说的）`;
        }));
    }
    return out;
}

// 两句话字面有多像（同一件事记了两条）：两字组的重合比例，按短的那句算。
function overlap(a, b) {
    const grams = s => { const t = String(s ?? '').replace(/[\s\p{P}]/gu, ''); const out = new Set(); for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2)); return out; };
    const x = grams(a), y = grams(b);
    if (!x.size || !y.size) return 0;
    let n = 0;
    for (const g of x) if (y.has(g)) n++;
    return n / Math.min(x.size, y.size);
}

// 后台排的事和今天的约定是不是一回事：牵头的是约定里的第三个人（当事人或约定里说到的人，names(text)→说到的人；
// 在场的人不算——主角们是几乎每件事的当事人，按人认就全都"有关"了）；或者题目、露面和约定字面很近。
// "用在"（这件事什么场合用）和约定说的是同一种场合：去掉人名后，有一个实在的两字词对得上（"看房""验货"）。
// 试玩 10/5：一件口袋的题目和露面里没有"房"字，"用在"写着"某人出门看房的时候"，和"看完病一起去看房子"判成了无关，口袋一直冻着。
const LIGHT = new Set('的了着过在是不有和与或都也就还很把被让给从到时候们这那个一些么什怎吗呢吧啊去来出上下里后前说要会能想得地他她你我人事回自己以再先又才天今明早晚边旁行');
export const plainOf = (s, names = []) => [...names].filter(Boolean).sort((a, b) => b.length - a.length)
    .reduce((t, n) => t.split(n).join(' '), String(s ?? '')).replace(/[A-Za-z]+/g, ' ');
const solidGrams = (s, names) => {
    const out = new Set();
    for (const run of plainOf(s, names).split(/[\s\p{P}]+/u)) for (let i = 0; i < run.length - 1; i++) {
        const g = run.slice(i, i + 2);
        if (/^[一-鿿]{2}$/.test(g) && !LIGHT.has(g[0]) && !LIGHT.has(g[1])) out.add(g);
    }
    return out;
};
export function sameOccasion(fit, text, names = []) {
    const y = solidGrams(text, names);
    return [...solidGrams(fit, names)].some(g => y.has(g));
}

// byPeople：约定里说到的、不在场的人牵头的事也算跟着它（多半是去办那件事时见到他）。'named'：只认约定里点到的第三个人（"去丁的诊所"之于丁牵头的事），
// 办约定的、约定跟谁的都不算（两个主角几乎件件都有份，按他们挂等于全挂上）——说"是一回事"、事账里两边互记编号这么认；让路时宽着认（true）
// （试玩 10/7：事账按"都是他"把他牵头的每件口袋都挂到他第四天吃过了的烤肉约定上，那一格写着"这件和今天说好的吃烤肉是一回事"）
export function relatedTo(p, item, { same = (a, b) => a === b, names = () => [], present = [], byPeople = true } = {}) {
    if (item.promise_ref != null) return item.promise_ref === p.id;   // 规划者写明了跟着哪件
    const people = (byPeople === 'named' ? names(p.r.text).filter(x => ![...p.doers, ...p.with].some(d => same(d, x))) : [...p.doers, ...p.with, ...names(p.r.text)]).filter(x => !present.some(n => same(n, x)));
    if (byPeople && people.some(x => same(x, item.who))) return true;
    // 字面对得上：人名和英文名先拿掉（短的约定里"某某"几个字就占了一大半，不去掉就件件都"对得上"）
    const who = [...p.doers, ...p.with, item.who].filter(Boolean);
    if (overlap(plainOf(`${item.title ?? ''}${item.surface ?? ''}`, who), plainOf(p.r.text, who)) >= 0.25) return true;
    return !!item.fit && sameOccasion(item.fit, p.r.text, [...present, ...p.doers, ...p.with]);
}

export const HANDOFF = /交货|交付|送交|送达|交给|验货|签收|结单/;
export const HANDED_OVER = /(?:已|已经)(?:交货(?!点)|交付|送交|送达|验货|签收|结单)|交了货|交到.{1,16}手[里中]|送到了|验货通过|签收了|结单了|结清了/;
export const EXPECTED_HANDOFF = /尚未|还没|没有|未能|准备|打算|等到|如果|只要|预计|答应|就能|[?？]/;
// 只认逐字相同的完整编号或带编号的物件词。人名、地点、泛称和局部重合都不能作证。
export const termObjects = r => (r.keys ?? []).filter(key => /^(?:[A-Z]{0,4}\d{3,}[A-Z0-9-]*\p{Script=Han}*|[一二三四五六七八九十百\d]+号\p{Script=Han}{2,})$/u.test(key));

const TRANSFER = /交付(?:给)?|送交|送达|送到|送去|带到|带去|交给|交还|还给|交到|交货(?!点)|验货|签收|结单/;
const RECEIPT = /收妥|收到|收下|签收|接过|接收/;
const STEP = /先[^，,。；;！？]+?再|然后|随后|接着|并(?:且|要)|并(?=[把将])|[，,]\s*再|(?<=完)[再就]/;
const MULTI_STEP = /(?:时|为号)[，,]|(?:时|时候)[^，,。；;]+[，,][^，,。；;]+[，,]/;
const CLAUSE = new RegExp(`${STEP.source}|[，,。．.；;！？!]`);
const UNFINISHED = /没|未|不(?:曾|会|能|用|要|再|肯|去|把|将|送|带|交|验|签|结)|[要会][把将]|将要|将会|尚待|还要|还需|只差|接下来|明[天早晚日]|后天|届时|等会|待会|拒绝|可能|据说|以为|拟/;

const clausesOf = text => text.split(CLAUSE).map(s => s.trim()).filter(Boolean);

// 交付限制需要知道前后关系，拆分仍用原末步的分界。连写的“先…再”额外留下被原判据略过的先行分句。
function deliveryClauses(text) {
    const parts = [];
    let from = 0, join = '';
    for (const match of text.matchAll(new RegExp(CLAUSE.source, 'g'))) {
        const separator = match[0];
        const first = separator.startsWith('先') && separator.endsWith('再');
        const stop = first ? match.index + separator.length - 1 : match.index;
        const part = text.slice(from, stop).trim();
        if (part) parts.push({ text: part, join });
        const next = first ? separator.at(-1) : separator.replace(/[\p{P}\s]/gu, '');
        if (part || next) join = next;
        from = match.index + separator.length;
    }
    const part = text.slice(from).trim();
    if (part) parts.push({ text: part, join });
    return parts;
}
const statedObject = text => /[把将]([^把将]+)$/.exec(text)?.[1];
const ARRIVAL = /^(?:送[交到达去]|带[到去])$/;
const DELIVERY = /^(?:交[给到还]|还给|交付(?:给)?|交货)$/;
const ON_THE_WAY = /^(?:送去|带去)$/;

function deliveryAction(clause) {
    const m = TRANSFER.exec(clause);
    if (!m) return null;
    const tail = clause.slice(m.index + m[0].length).trim();
    const target = tail.replace(/^了|了$/g, '').replace(/(?:的?手[里中])$/, '');
    return { verb: m[0], before: clause.slice(0, m.index), target, completed: tail.startsWith('了') || tail.endsWith('了') };
}

function completesTransfer(action, clause, record) {
    const marked = action.completed || /已(?:经)?(?:[把将][^把将]+)?$/u.test(action.before);
    return !ON_THE_WAY.test(action.verb) && (marked
        || HANDED_OVER.test(clause) && (record.type === '做' || action.verb !== '交到'));
}

const linkedToPromise = (r, x) => x.idea_ref === r.id
    || x.record_links?.some(l => l.to === r.id && ['回答', '证实', '交代'].includes(l.kind));

function confirmsEnd(r, x, end, objects, clauses, linked = linkedToPromise(r, x)) {
    if (!objects.length && !linked) return false;
    if (objects.length && termObjects(x).some(key => !objects.includes(key))) return false;
    const aim = deliveryAction(end);
    const object = deliveryObject(aim) ?? statedObject(/^(.+?)(?:清点|登记|核对|归档|封存)$/.exec(end)?.[1] ?? '');
    return clauses.some(clause => {
        if (objects.length && !objects.every(key => end.includes(key) && clause.includes(key))) return false;
        if (!aim) {
            const detail = clause.replace(/^(?:已(?:经)?)/, '').replace(/(?:完毕|了)$/, '');
            return (objects.length || object) && detail === end && detail !== clause;
        }
        const action = deliveryAction(clause);
        if (!action || TRANSFER.test(action.target)) return false;
        const sameAction = aim.verb === action.verb || [ARRIVAL, DELIVERY].some(re => re.test(aim.verb) && re.test(action.verb));
        if (!sameAction || aim.target !== action.target) return false;
        const actualObject = deliveryObject(action);
        const namedSubject = action.before.replace(/已(?:经)?$/, '');
        if (object && object !== actualObject && !(objects.includes(object) && !actualObject && namedSubject === object)) return false;
        if (!object && !objects.every(key => key === (actualObject ?? namedSubject) || key === action.target)) return false;
        return completesTransfer(action, clause, x);
    });
}

const promiseEnd = r => {
    const text = r.raw_text ?? r.text ?? '';
    return HANDOFF.test(text) || TRANSFER.test(text) || STEP.test(text) || MULTI_STEP.test(text)
        ? clausesOf(text).at(-1) : null;
};
const deliveryObject = action => statedObject(action?.before ?? '')?.replace(/(?:当面|亲手|直接)$/, '');
const completionWords = /办了|办好了|办完了|做了|做完了|弄好了|搞定了|送到了|付了|签了|拿到了/;
const caseWords = new Intl.Segmenter('zh', { granularity: 'word' });
const wordsOf = text => [...caseWords.segment(text)].filter(part => part.isWordLike).map(part => part.segment);
const rawOf = r => r.raw_text ?? r.text ?? '';
const jsonArray = value => Array.isArray(value) ? value : typeof value === 'string' ? JSON.parse(value) : [];
const safeActual = r => !r.guess && !r.fabricated && !r.unfinished && !r.todo && r.tense !== '将来' && !r.superseded_by;

function sourceUsable(row, source, messages) {
    if (!row.source_unknown) return true;
    // 无版凭据的旧账保留唯一采用稿的读法。带实例凭据但未通过主件核验的记录不能退回这一例。
    const saved = typeof row.source_instance === 'string' ? JSON.parse(row.source_instance) : row.source_instance;
    return !!source && !source.sent_at && !saved?.sentAt && !saved?.sid && !saved?.ambiguous
        && sameIdentity(recordActor(row), messageActor(source))
        && messages?.filter(m => sameText(m.fp, row.fp)).length === 1;
}

// 问句的语气跟着整句，按原文切分后的分句不能把问号漏掉。
function evidenceClauses(text, quotes = null) {
    const sentences = (text.match(/[^。；;！？!?\n]+[！？!?]?/gu) ?? []).filter(s => /[\p{L}\p{N}]/u.test(s));
    return sentences.flatMap((sentence, at) => {
        const tail = sentence.at(-1);
        return clausesOf(sentence).map((clause, i, all) => ({
            sentence: at,
            final: i === all.length - 1,
            text: /[？?]/.test(tail) ? clause + tail : clause,
            cited: !quotes || quotes.some(quote => quote.includes(clause) || clause.includes(quote)),
        }));
    });
}

function sourceClauses(row, { messages, messageOf } = {}) {
    if (!safeActual(row)) return [];
    const source = messageOf ? messageOf(row) : messages?.length ? messageIn(messages, row) : null;
    if (!sourceUsable(row, source, messages)) return [];
    const quotes = jsonArray(row.quotes);
    // 旧接口和派生记录可能没有摘录。正常记账只取当前采用稿中实际出现的原引。
    if (row.job_id == null && !quotes.length) return evidenceClauses(rawOf(row));
    if (source?.hidden || (messageOf || messages?.length) && !source) return [];
    if (!source) return evidenceClauses(quotes.join('。'));
    const adopted = quotes.filter(quote => typeof quote === 'string' && quote && source.text.includes(quote));
    // 原引才能证明做了，同一采用稿未摘出的分句仍可表明这件事其实未办。
    return adopted.length ? evidenceClauses(source.text, adopted) : [];
}
const admissibleClause = text => !EXPECTED_HANDOFF.test(text) && !UNFINISHED.test(text);
const admissibleEnd = evidence => !evidence.some(({ text }) => !admissibleClause(text));
const ongoing = /(?:正在|开始|刚开始|正要|才动手)/;
const observesAnother = /^(?:我(?:亲眼)?(?:看见|看到|见到|目睹|听见|听到)|(?:听说|据说))/;
const remaining = /^(?:还(?:有(?:[零一二两三四五六七八九十几0-9]+[\p{Script=Han}]{1,2})?)?|尚|仍)(?:还|尚|也|都)?(?:没|未|不曾)/u;
const unworkedQuantity = /[零一二两三四五六七八九十几0-9]+[\p{Script=Han}]{1,2}(?:也|都)(?:还|尚)?(?:没|未)/u;
const implicitRemainder = /^(?:还(?:有[零一二两三四五六七八九十几0-9]+\p{Script=Han})?|尚|仍)(?:还|尚|也|都)?(?:没(?:有)?|未|不曾)[做办弄](?:好|完)?$/u;
const doneWithoutObject = /^(?:(?:是)?我)?(?:亲自|已经|已|刚才|终于)*[做办弄](?:好|完)了$/;
const arrivalLead = /^(?:(?:我|本人|亲自|已经|早已|已|刚刚|刚才|刚|终于))*?(?:走进|进入|进了|抵达|到达|来到|到)(?:了)?/;
const promiseLead = /^(?:(?:我|本人|答应|承诺|说好|约定|说|会|将|得|要|按时|亲自|于))+/;

function afterArrival(text) {
    const lead = arrivalLead.exec(text);
    return lead ? text.slice(lead[0].length).trim().replace(/[。．.！!]+$/, '').replace(/了$/, '') : null;
}

// 到场原文只覆盖原约的到场部分时，后面的任务还没有证据。原约直接说任务的，找原文动作。
function stopsAtArrival(text, promisedArrival, action) {
    const arrival = afterArrival(text);
    if (arrival == null) return false;
    if (promisedArrival != null) return promisedArrival !== arrival && promisedArrival.startsWith(arrival);
    return !wordsOf(arrival).includes(action, 1);
}

// 普通单步继续沿用原字面比例和检索词，按顺序确认同件余项与后来的完成。
function ordinaryActionFits(promise, type, evidence, names) {
    const mine = plainOf(rawOf(promise), names);
    const keys = jsonArray(promise.keys).filter(key => key.length >= 2);
    const when = promiseOf(promise)?.when;
    const undertaking = (when ? mine.replace(when, '') : mine).trim().replace(promiseLead, '');
    const promisedArrival = afterArrival(undertaking.replace(/^(?:前往|去往|去|返回|回)/, '到'));
    const [action] = wordsOf(undertaking);
    let done = false, topic = null, observed = false;
    for (const { text: clause, cited } of evidence) {
        const similarity = overlap(plainOf(clause, names), mine);
        const matches = keys.filter(key => clause.includes(key));
        const close = similarity >= 0.4 || matches.length >= 2;
        const other = contradictedTerms(promise, clause);
        if (observesAnother.test(clause)) {
            if (close) { observed = true; topic = null; }
            continue;
        }
        if (!admissibleClause(clause) || ongoing.test(clause)) {
            const continues = topic && (remaining.test(clause) && matches.length > 0 || implicitRemainder.test(clause)
                || unworkedQuantity.test(clause) && matches.some(key => clause.startsWith(key)));
            if (!other && (close || continues)) { done = false; topic = null; }
            continue;
        }
        if (other || !cited || stopsAtArrival(plainOf(clause, names).trim(), promisedArrival, action)) continue;
        if (observed && !clause.startsWith('我')) continue;
        observed = false;
        const direct = type === '做' ? similarity >= 0.3 || matches.length >= 2
            : similarity >= 0.4 && (type === '了结' || completionWords.test(clause));
        const selfReport = type === '说' && topic && doneWithoutObject.test(clause)
            && overlap(plainOf(topic + '，' + clause, names), mine) >= 0.4;
        if (direct || selfReport) done = true;
        topic = close ? clause : null;
    }
    return done;
}

// 明示了结（记账已经指明办成了哪一件）默认采信。只挡原文写明的：还没做、没做完、还剩、正在做、推到以后、做的是同类另一件，
// 以及别人做的。长回复里只认引文所在的整句，和紧接着一句里说到这件东西或这个动作（含省略宾语的“还差一半”）的话。
// unfinished 的捕获字须是约定里的字（说的是这件事）；halfway 整句就能认。
const unfinished = /(?:没(?:有)?|未|不曾|忘(?:了|记)?|不(?=\p{Script=Han}了)|(?<![反真])正在?|(?:明[天早晚儿日]|后天)(?=\p{Script=Han}[吧呢]?$)|(?:明[天早晚儿日]|后天|回头|改天|下[回次]|待会|等会)[^，,]*?(?<!不用|不必)再)(\p{Script=Han})|(\p{Script=Han})(?:不(?!\2)(?:好|完|成|了|出来|起来|动|上去)|了(?:一点点?|一小\p{Script=Han}|几\p{Script=Han})[呢啊]?$)/gu;
const halfway = /还差(?![你我他她点])|^(?:还|只)剩(?:下)?[半零一二两三四五六七八九十几\d大小]+\p{Script=Han}?$|[了到](?:一)?[大小]?半$|(?:过[两几]天|改天|下[回次])(?:再说?)?吧?$|先[欠放搁缓]着|到一半|没(?:做成|弄成)|没(?:弄|顾上)[呢啊]?$/u;
// 这就要去做：动词两个字里有一个是约定里的就算（“归还”对“还给”）
const heading = /(?:这就|马上|我(?:先|就)?)去(?![过了])(\p{Script=Han}{1,2})/u;
const selfDid = /^我(?:自己|亲手|亲自|已经|已|刚刚?|终于)*(\p{Script=Han})/u;

function statedCloseFits(promise, evidence, quotes, agreement, ownRecord, context) {
    const raw = rawOf(promise);
    const names = [...agreement.doers, ...agreement.with];
    const mine = plainOf(raw, names);
    const keys = jsonArray(promise.keys).filter(key => key.length >= 2);
    const undertaking = (agreement.when ? mine.replace(agreement.when, '') : mine).trim().replace(promiseLead, '');
    const promisedArrival = afterArrival(undertaking.replace(/^(?:前往|去往|去|返回|回)/, '到'));
    const [action] = wordsOf(undertaking);
    const others = [...new Set((context.messages ?? []).filter(m => !m.hidden && m.speaker !== 'narrator').map(m => m.name))]
        .filter(name => name && !names.some(party => context.same(party, name)));
    // 说法开头（答应、说好）和人名不是要办的事
    const about = c => !!c && !LIGHT.has(c) && undertaking.includes(c);
    // 出现过反面说法后，算数的那一句得说得上约定的检索词
    const subject = new Set(keys.join('') || raw);
    // 分步的约定：别的步做完了补不回写明没做的那一步，所以说到约定里东西的未办句都算数
    const steps = promiseEnd(promise);
    let done = false, doubted = false, topical = false, left = false;
    const onTopic = clause => [...clause].some(c => subject.has(c) && !LIGHT.has(c));
    const undone = clause => [...clause.matchAll(unfinished)].some(m => about(m[1] ?? m[2]));
    // 分句前头带着上一段的收尾括号、引号时，按去掉标点后的文字认引文；只剩标点的不算话
    const bare = text => text.replace(/^[^\p{L}\p{N}]+/u, '');
    const quoted = ({ text, cited }) => !!bare(text) && (cited || quotes.some(quote => quote.includes(bare(text))));
    const at = new Set(evidence.filter(quoted).map(clause => clause.sentence));
    for (const part of evidence) {
        const { text: clause, sentence } = part;
        if (!at.has(sentence) && !(at.has(sentence - 1)
            && (onTopic(clause) || undone(clause) || halfway.test(clause) || implicitRemainder.test(clause)))) continue;
        // 另一件：引文所在整句里同一名词换了限定语，而且同一分句还说着原约里这个词以外的事
        const other = at.has(sentence) && contradictedTerms(promise, clause, true);
        if (other && [...clause].some(c => !other.includes(c) && about(c))) { doubted = true; continue; }
        if ([...heading.exec(clause)?.[1] ?? ''].some(c => !'你我他她它的了把将给'.includes(c) && raw.includes(c))) continue;
        if (halfway.test(clause) || undone(clause) || steps && UNFINISHED.test(clause) && onTopic(clause)
            || ongoing.test(clause) && keys.some(key => clause.includes(key))
            || !admissibleClause(clause) && (implicitRemainder.test(clause)
                || remaining.test(clause) && keys.some(key => clause.includes(key))
                || unworkedQuantity.test(clause) && keys.some(key => clause.startsWith(key)))) {
            done = topical = false;
            doubted = left = true;
            continue;
        }
        // 问句、打算、如果这类不算数（现有判词）；整句的问号只算在末分句上，前面逗号隔开的陈述照算
        if (EXPECTED_HANDOFF.test(part.final ? clause : clause.replace(/[？?]$/, ''))) continue;
        // 另一个人：第三人做的，或不是办事人的记录人说是自己做的
        const body = receiptLead(clause.replace(observesAnother, ''));
        const self = !ownRecord && selfDid.exec(body)?.[1];
        if (self && ('把将给替帮'.includes(self) || about(self)) || others.some(name => body.includes('是' + name)
            || body.startsWith(name) && !/^[的家]/.test(body.slice(name.length)))) { doubted = true; continue; }
        if (!quoted(part) || stopsAtArrival(plainOf(clause, names).trim(), promisedArrival, action)) continue;
        done = true;
        topical ||= onTopic(clause);
    }
    return done && (!doubted || topical && !(left && steps));
}

const actorKey = r => typeof r?.holder === 'string' && !r.holder.startsWith('name:') && r.holder !== '?'
    ? r.holder : null;
const recordActor = row => ({ avatar: actorKey(row), name: row.holder_name });
const messageActor = row => ({ avatar: row.speaker, name: row.name });
function actsAs(promise, record, name, { same = (a, b) => a === b, messages = [] } = {}) {
    const actor = recordActor(record), author = recordActor(promise);
    const known = messages.filter(m => m.pos <= promise.pos && !m.hidden && same(name, m.name)).map(messageActor);
    if (same(name, author.name) && author.avatar && actor.avatar) return sameIdentity(author, actor);
    if (known.length && actor.avatar) {
        const identity = resolveIdentity(known.map(person => ({ ...person, name })), { name });
        return !!identity.person && sameIdentity(identity.person, actor);
    }
    return same(name, record.holder_name);
}

// 不因为少写一个检索词判成错物。原约中的限定名与采用稿同一名词的另一限定冲突时，从严保留原约。
function contradictedTerms(promise, clause, reorderable = false) {
    const words = wordsOf(clause);
    return jsonArray(promise.keys).find(key => {
        if (!rawOf(promise).includes(key) || clause.includes(key)) return false;
        const term = wordsOf(key);
        if (term.length < 2) return false;
        // 检索词的各个词都在、只是换了语序的（“换土”写成“盆土换过”），说的还是它
        if (reorderable && term.every(word => clause.includes(word))) return false;
        const last = term.at(-1);
        return words.some((word, i) => word === last && i > 0 && words[i - 1] !== term.at(-2));
    });
}

const RECEIPT_TIME = /^(?:(?:后来|终于|刚(?:刚|才)?|已(?:经)?|如今|现在|当天|本人|亲自|亲手|当面|确实))+/;
const RECEIPT_CONTEXT = /说|听|得知|陪|看见|见到|等|准备|打算|会|将|曾|过(?=来|去)|什么时候/;
const receiptLead = text => text.replace(RECEIPT_TIME, '');

function positiveReceiptFrame(prefix, speakerName, object) {
    let subject = receiptLead(prefix);
    const topic = object && subject.startsWith(object);
    if (topic) subject = receiptLead(subject.slice(object.length));
    if (subject.startsWith('我')) subject = subject.slice(1);
    else if (speakerName && subject.startsWith(speakerName)) subject = subject.slice(speakerName.length);
    const rest = receiptLead(subject);
    if (rest && (!/^[在于][\p{L}\p{N}「」《》\-]{2,24}$/u.test(rest) || RECEIPT_CONTEXT.test(rest))) return null;
    return { topic };
}

function receivedByParty(promise, record, aim, clauses, context) {
    const p = promiseOf(promise);
    if (!p || !p.with.some(name => context.same(name, aim.target) && actsAs(promise, record, name, context))) return false;
    const object = deliveryObject(aim), speaker = recordActor(record);
    const roster = (context.messages ?? []).filter(m => !m.hidden).map(messageActor);
    const people = [...new Set([...roster.map(person => person.name), ...p.doers, ...p.with].filter(Boolean))];
    return clauses.some(clause => {
        if (!admissibleClause(clause)) return false;
        const handover = deliveryAction(clause);
        if (handover?.target === '我' && HANDED_OVER.test(clause)
            && (!object || deliveryObject(handover) === object)) {
            const by = handover.before.split(/[把将]/)[0];
            return p.doers.some(name => by.startsWith(name) && positiveReceiptFrame(by, name));
        }
        const receipt = RECEIPT.exec(clause);
        if (!receipt) return false;
        const prefix = clause.slice(0, receipt.index);
        if (people.some(name => prefix.includes(name)
            && !sameIdentity(speaker, { name }, roster))) return false;
        const frame = positiveReceiptFrame(prefix, speaker.name, object);
        if (!frame) return false;
        const target = clause.slice(receipt.index + receipt[0].length).replace(/^(?:了|的是)/, '').trim();
        if (!object) return !!target || /了$/.test(clause);
        // 受事要落到完整原物。前置为话题时只允许已经从该话题承接的空宾语。
        return frame.topic && target === '' || target === object || target.endsWith('的' + object);
    });
}

const receiptMotion = '(?:送交|交付|转交|递交|交还|交回|交|递|送|还)';
const receiptModifier = new RegExp('^(?:由)?(.+?)' + receiptMotion + '(来|回|给|到)(?:了)?([^的]*)的(.+)$', 'u');
const receiptDelivery = new RegExp('^(.+?)[把将](.+?)(' + receiptMotion + ')(给|到|来|回)?(?:了)?(.+?)(?:了)?$', 'u');
const actualFrame = /^(?:实际(?:上)?|事实上|其实|确实|原来|不过|但)+/u;
const receiptCustody = /^(.+?)(?:(始终|一直)|(?:仍(?:然)?|还|尚|现在|最终|最后|眼下))?(?:留|落|回到|握|攥|拿)?在(.+?)(?:的)?手[里中上]$/u;

function receiptPerson(text, receiver, narrated) {
    const label = text?.trim().replace(/(?:的?手[里中上]|(?:已经|刚才|刚刚|随后|后来|又|才|也|已)+)$/u, '');
    if (!label || label === '我' || label === '本人') return narrated ? null : receiver;
    return label;
}

// 定语和独立交付分句都归到同一施事、实物与实际接收方向。来、回的指向由当句接件人的口吻限定。
function receiptTransfer(text, receipt, narrated, relative = false) {
    if (!text || !admissibleClause(text)) return null;
    const input = text.replace(actualFrame, '');
    if (relative) {
        const match = receiptModifier.exec(input);
        if (!match) return null;
        const [, actor, toward, destination, object] = match;
        if (!destination && toward !== '来' && toward !== '回') return null;
        return { from: receiptPerson(actor, receipt.name, narrated), object,
            to: destination ? receiptPerson(destination, receipt.name, narrated) : receipt.name };
    }
    const match = receiptDelivery.exec(input);
    if (!match) return null;
    const [, actor, object, verb, toward, destination] = match;
    if (!(toward === '给' || toward === '到' || !toward && /^(?:送交|交付|转交|递交)$/u.test(verb))) return null;
    return { from: receiptPerson(actor, receipt.name, narrated), object,
        to: receiptPerson(destination, receipt.name, narrated) };
}

const namesReceiptParty = (label, expected) => sameIdentity({ name: label }, { name: expected });
const receiptTransferFits = (transfer, receipt) => transfer?.object === receipt.object
    && namesReceiptParty(transfer.from, receipt.player) && namesReceiptParty(transfer.to, receipt.name);

function readReceiptClause(text, receipt, narrated, identifiesCourier = false) {
    if (!admissibleClause(text)) return null;
    const action = RECEIPT.exec(text);
    if (!action) return null;
    const prefix = text.slice(0, action.index).replace(actualFrame, '');
    if (narrated && !receiptLead(prefix).startsWith(receipt.name)) return null;
    const frame = positiveReceiptFrame(prefix, receipt.name, receipt.object);
    if (!frame) return null;
    const tail = text.slice(action.index + action[0].length).replace(/^了/u, '').trim();
    const identifiesObject = tail.startsWith('的是');
    const target = identifiesObject ? tail.slice(2).trim() : tail;
    const delegate = identifiesCourier && /^(.+?)代(?:为)?(?:交付|交|送交|送)(?:给我)?的(.+)$/u.exec(target);
    const transfer = receiptTransfer(target, receipt, narrated, true) ?? (delegate
        ? { from: receiptPerson(delegate[1], receipt.name, narrated), object: delegate[2], to: receipt.name } : null);
    return { transfer, object: transfer?.object ?? target.replace(/^这(?:本|份|件|个)?/u, ''),
        identifiesObject, signed: action[0] === '签收', place: /(?:在|于)(.+?)(?:当面|亲自|亲手)?$/u.exec(prefix)?.[1] ?? null };
}

// 记账时填的收件依据（T263），由 records 读出时挂在行上；只用来否决现行句式的误认。
export const RECEIPT_CLAIM = Symbol('record receipt claim');

// 只有收下者对得上代收人才否决。「我」指这一楼的发言者，只有代收人本人的楼里才是代收人。
const deniesReceipt = (claim, receipt, ownFloor) => !!claim && (claim.实况 === '未实际发生' || claim.退还 === '是')
    && (claim.收下者 === '我' ? ownFloor : namesReceiptParty(claim.收下者, receipt.name));

function contradictsReceiptRelation(text, receipt, narrated, acceptedText) {
    const acceptedAt = text.indexOf(acceptedText);
    return evidenceClauses(text).some(({ text: clause }) => {
        if (!admissibleClause(clause)) return false;
        const received = readReceiptClause(clause, receipt, narrated);
        if (received?.identifiesObject && received.object && received.object !== receipt.object) return true;
        if (received?.transfer && received.object === receipt.object && !receiptTransferFits(received.transfer, receipt)) return true;
        const held = receiptCustody.exec(clause);
        const after = text.indexOf(clause) > acceptedAt;
        if (held?.[1] === receipt.object && (after || held[2])
            && !namesReceiptParty(receiptPerson(held[3], receipt.name, narrated), receipt.name)) return true;
        const delivery = after && receiptTransfer(clause, receipt, narrated);
        return delivery?.object === receipt.object && delivery.to
            && !namesReceiptParty(delivery.to, receipt.name);
    });
}

const DIALOGUE = /“[^”]*”|‘[^’]*’|"[^"\n]*"|'[^'\n]*'|＂[^＂]*＂|「[^」]*」|『[^』]*』/g;

// 持有人代写别人收件时，只读这一楼的叙述。返回可以独立取证的叙述句；分不清叙述与对白就返回 null。
function relayedSentences(message, messages) {
    const marked = text => !!narrationOf(text.replace(DIALOGUE, '')); // 有括号或星号写法
    if (/[“”‘’"'＂「」『』]/.test(message.text.replace(DIALOGUE, ''))) return null;
    const bracketed = marked(message.text);
    // 这一楼没有括号、星号时看此人此前的写法：用它们写叙述且不带引号对白的，这一楼是说出口的话。
    // 带引号对白的楼里的括号是小说写法的插注，不算这种习惯。
    if (!bracketed && messages.some(m => !m.hidden && m.speaker === message.speaker && m.pos < message.pos
        && marked(m.text) && m.text.search(DIALOGUE) < 0)) return null;
    // 成句的对白换成分界；句中引语留下空引号，不把前后两截拼成一句。
    let narration = (bracketed ? narrationOf(message.text) : message.text)
        .replace(DIALOGUE, quote => /[。！？!?].$/u.test(quote) ? '\n' : '“”');
    if (bracketed) narration = narration.replace(/(?<![，,：:、\s])[）)*](?=\n|$)/g, '。').replace(/[（）()*]/g, '');
    const sentences = (narration.match(/[^。；;！？!?\n]+[。；;！？!?]*/gu) ?? []).map(s => s.trim()).filter(Boolean);
    return sentences.filter((_, i) => !i || /[。；;！？!?]$/.test(sentences[i - 1]));
}

const RECEIPT_STEP = /^(?:并|又)?(?:(签)(?:了|过|完)|(?:用了|盖了|开具了?|出具了?|填了|登记到))(.+)$/u;

// 收件分句须在叙述里自成一句；同句前面只允许同一次交接，后面只允许办手续。
const relayedClause = (sentences, clause, receipt) => sentences.some(sentence => {
    const at = sentence.indexOf(clause), before = sentence.slice(0, at);
    const after = sentence.slice(at + clause.length).replace(/[。；;！!]+$/, '').split(/[，,：:—…]+/).filter(Boolean);
    return at >= 0 && after.every(part => RECEIPT_STEP.test(part))
        && (!before || /[，,]$/.test(before) && before.slice(0, -1).split(/[，,]/)
            .every(part => receiptTransferFits(receiptTransfer(part, receipt, true), receipt)));
});

function receiptAction(row, message, receipt, relayed = null) {
    const narrated = !!relayed || message.speaker === 'narrator';
    const sources = citedSentences(row, message);
    const candidates = sources.flatMap(sentence => {
        // 原文按句号切开后，句首尾可能带着括号或上一句对白的收尾引号。
        const evidence = evidenceClauses(relayed
            ? sentence.replace(/^[^\p{L}\p{N}]+|[”’」』"'＂）)*\s]+$/gu, '') : sentence, row.quotes);
        const parts = evidence.map(clause => clause.text);
        if (parts.some(part => !admissibleClause(part))) return [];
        return parts.flatMap((text, index) => {
            const received = readReceiptClause(text, receipt, narrated);
            if (!received || relayed && (message.text.indexOf(text) !== message.text.lastIndexOf(text)
                || !relayedClause(relayed, text, receipt))) return [];
            const twoSteps = !received.transfer && (!received.object || received.object === receipt.object);
            const transfer = received.transfer ?? (twoSteps && receiptTransfer(parts[index - 1], receipt, narrated));
            if (!receiptTransferFits(transfer, receipt) || !evidence[index].cited && !(twoSteps && evidence[index - 1]?.cited)) return [];
            const used = [], signatures = [];
            for (const part of parts.slice(index + 1)) {
                const operation = RECEIPT_STEP.exec(part);
                if (!operation) break;
                if (operation[1]) signatures.push(operation[2]);
                used.push(operation[2]);
            }
            if (receipt.operation === '验收') return [];
            return [{ transfer, text, used, signatures, signed: received.signed, place: received.place }];
        });
    });
    const [accepted] = candidates;
    // 代写楼的反证要连括号、引号里的话一起查，标记换成分界后才认得出主语；这一楼的“我”是发这楼的人。
    const checked = relayed ? message.text.replace(/[（）()*“”‘’「」『』"'＂]+/g, '\n').replaceAll('我', message.name) : message.text;
    if (!accepted || candidates.some(candidate => accepted.place && candidate.place && accepted.place !== candidate.place)
        || contradictsReceiptRelation(checked, receipt, narrated, accepted.text)) return null;
    return candidates.reduce((result, candidate) => ({
        ...result, signed: result.signed || candidate.signed, place: result.place ?? candidate.place,
        used: [...new Set([...result.used, ...candidate.used])],
        signatures: [...new Set([...result.signatures, ...candidate.signatures])],
    }));
}

function receiptFor(current, records, context) {
    const receipt = current[ARRANGEMENT_RECEIPT];
    const { messages = [], dayOf } = context;
    const receiptRoster = context.receiptRoster?.() ?? [];
    const name = receipt.name, scoped = messages.filter(m => m.pos >= receipt.originalPos);
    if (receiptIdentity(name, receiptRoster, messages) !== receipt.avatar) return null;
    const byPos = new Map(scoped.map(message => [message.pos, message]));
    const others = [...new Set([current.holder_name, receipt.player, ...receiptRoster.map(person => person.name)]
        .filter(other => other && !sameIdentity({ name: other }, { name })))];
    const admissibleSource = (row, message) => safeActual(row) && row.job_id != null && !row.source_basis
        && !row.source_unknown && !row[RECEIPT_CORRECTION] && !!message?.sent_at && Number.isInteger(message.sw) && !message.hidden
        && (!isPrivate(message) || visibleTo({ message, viewer: { avatar: 'user', name: receipt.player, kind: 'user' },
            userName: receipt.player, roster: receiptRoster }));
    const sameSigner = (row, message) => message.speaker === 'narrator'
        ? row.holder === 'name:' + name
        : sameIdentity({ avatar: receipt.avatar }, recordActor(row), receiptRoster)
            && sameIdentity(recordActor(row), messageActor(message), receiptRoster);
    // 收件人没有角色卡时，现约持有人本人楼里的叙述也能写明这次收件。
    const holderWrote = (row, message) => receipt.avatar === 'name:' + name && !!recordActor(current).avatar
        && !['user', 'narrator'].includes(message.speaker)
        && sameIdentity(recordActor(current), recordActor(row), receiptRoster)
        && sameIdentity(recordActor(row), messageActor(message), receiptRoster);
    const related = records.filter(row => row.promise && !row.superseded_by && row.promise.when === receipt.when);
    const unambiguous = related.every(row => receipt.ids.includes(row.id));
    const actual = records.filter(row => row.pos > current.pos && row.type === '做' && linkedToPromise(current, row));
    const relevant = new Set([...receipt.ids, ...records.filter(row => row.promise).map(row => row.id)]);
    const valid = actual.flatMap(row => {
        const message = byPos.get(row.pos);
        const relay = !!message && holderWrote(row, message);
        if (!admissibleSource(row, message) || !relay && !sameSigner(row, message) || conflictingReceiptText(message.text, receipt)
            || !(dayOf(row.pos) - dayOf(current.pos) <= 2)
            || [row.idea_ref, ...(row.record_links ?? []).map(link => link.to)]
                .some(id => id !== current.id && relevant.has(id))) return [];
        if (sourceClauses(row, { ...context, messageOf: () => message }).some(({ text }) => !admissibleClause(text))) return [];
        const relayed = relay ? relayedSentences(message, messages) : null;
        const action = (!relay || relayed) && receiptAction(row, message, receipt, relayed);
        const denied = deniesReceipt(row[RECEIPT_CLAIM], receipt, !relay && message.speaker !== 'narrator');
        return action && !denied ? [{ row, ...action }] : [];
    });
    if (valid.length !== 1 || actual.some(row => row !== valid[0].row)) return null;
    const [handoff] = valid;
    const contextRows = records.flatMap(row => {
        const message = byPos.get(row.pos);
        if (row.pos <= receipt.originalPos || row.pos >= handoff.row.pos || !admissibleSource(row, message)) return [];
        if (![current.holder, receipt.avatar].includes(message.speaker) && !sameSigner(row, message)) return [];
        return [{ row, message }];
    });
    const qualifications = contextRows.flatMap(({ row, message }) => {
        if (row.type !== '做' || conflictingReceiptText(message.text, receipt, true)) return [];
        const refs = [row.idea_ref, ...(row.record_links ?? []).map(link => link.to)].filter(id => relevant.has(id));
        if (refs.some(id => !receipt.ids.includes(id))) return [];
        return citedSentences(row, message).flatMap(sentence => {
            const qualification = receiptQualification(sentence, receipt, others, refs.length > 0, unambiguous);
            return qualification ? [{ qualification, pos: row.pos }] : [];
        });
    });
    const [proof] = qualifications;
    if (qualifications.length !== 1 || !receiptResourcesFit(proof.qualification, handoff, receipt.operation)
        || proof.qualification.place && proof.qualification.place !== handoff.place
        || contextRows.some(({ message }) => message.pos >= proof.pos && disqualifiesReceipt(message.text, receipt, proof.qualification))) return null;
    return handoff.row;
}

function deliverySource(row, context) {
    const adopted = messageIn(context.messages ?? [], row);
    return typeof adopted?.text === 'string' ? adopted : context.messageOf?.(row);
}

function promisedDeliveryAction(text) {
    const action = deliveryAction(text);
    return action && DELIVERY.test(action.verb) ? { ...action, object: deliveryObject(action) } : null;
}

function restrictedDelivery(row, context) {
    const source = deliverySource(row, context);
    const proof = !row.source_unknown && sourceUsable(row, source, context.messages)
        && (!source || sameIdentity(recordActor(row), messageActor(source))) ? source : null;
    return deliveryTerms(row, rawOf(row), proof, promisedDeliveryAction, deliveryClauses);
}

function deliveryParty(name, messages, roster, pos, author = null) {
    if (sameIdentity(author, { name })) return author;
    const heard = messages.filter(message => !message.hidden && message.pos <= pos).map(messageActor);
    const known = resolveIdentity([...roster, ...heard], { name });
    return known.status === 'ambiguous' ? null : known.person ?? { name };
}

function deliveryReferences(row) {
    return [row.idea_ref, ...(row.record_links ?? []).filter(link =>
        ['回答', '证实', '交代'].includes(link.kind)).map(link => link.to)].filter(id => id != null);
}

function deliveryFor(promise, agreement, terms, record, records, context, original = promise) {
    if (terms.blocked || agreement.cond?.money || record.pos <= promise.pos
        || !agreement.with.some(name => context.same(name, terms.target))) return null;
    const numbered = termObjects(promise);
    const promises = new Set(records.filter(row => row.promise).map(row => row.id));
    const originalIds = new Set([original.id, promise.id]);
    const related = row => {
        const references = deliveryReferences(row);
        const objects = termObjects(row);
        return !references.some(id => !originalIds.has(id) && promises.has(id))
            && (references.some(id => originalIds.has(id)) || numbered.length > 0 && numbered.every(key => objects.includes(key)))
            && objects.every(key => numbered.includes(key));
    };
    const qualifiedSource = row => {
        const message = deliverySource(row, context);
        return safeActual(row) && row.job_id != null && !row.source_basis && !row.source_unknown
            && message?.sent_at && !message.hidden && sameIdentity(recordActor(row), messageActor(message))
            && related(row) ? message : null;
    };
    const message = qualifiedSource(record);
    if (!message) return null;
    const { target, object } = terms;
    const adopted = context.messages ?? [];
    const roster = context.receiptRoster?.() ?? [];
    const people = [...roster, ...adopted.filter(row => row.pos <= record.pos && !row.hidden).map(messageActor)];
    const recipient = deliveryParty(target, adopted, roster, promise.pos);
    if (!recipient) return null;
    const authoredByRecipient = (row, source) => actsAs(promise, row, target, context)
        && sameIdentity(messageActor(source), recipient, people);
    const receipt = { name: target, object };
    const recipientReports = (row, source) => authoredByRecipient(row, source)
        ? sourceClauses(row, context).flatMap(({ text, cited }) => {
            const received = actualDeliveryText(text) && readReceiptClause(text, receipt, false, true);
            return received && cited && received.object === object ? [{ ...received, part: text }] : [];
        }) : [];
    const closeReceipts = recipientReports(record, message);
    const directAction = (row, source) => {
        const fromSource = sourceClauses(row, context);
        if (!fromSource.length || !admissibleEnd(fromSource)) return null;
        const candidates = fromSource.flatMap(({ text, cited }) => {
            const action = deliveryAction(text);
            if (!action || deliveryObject(action) !== object || !DELIVERY.test(action.verb) || !actualDeliveryText(text)) return [];
            const person = deliveryActor(action, source, people, terms.route);
            return [{ person, action, part: text, actual: cited && completesTransfer(action, text, row) }];
        });
        const [hit] = candidates.filter(({ person, action, actual }) => actual && person && context.same(action.target, target));
        if (!hit || candidates.some(candidate => !context.same(candidate.action.target, target)
            || candidate.person && !sameIdentity(candidate.person, hit.person, people))) return null;
        if (source.speaker !== 'narrator' && !sameIdentity(hit.person, messageActor(source), people)) return null;
        return { row, person: hit.person, part: hit.part };
    };
    const closure = record.type === '了结';
    const soleReceiptIsValid = closeReceipts.length && !sourceClauses(record, context).some(({ text }) =>
        !actualDeliveryText(text) && (text.includes(object) || /^(?:其实|实际(?:上)?|但)?(?:我)?(?:还没|没有|未)(?:收到|收妥|签收)/u.test(text)));
    const proofs = records.filter(row => row.pos > promise.pos && row.pos <= record.pos && !row.superseded_by)
        .flatMap(row => {
            const source = qualifiedSource(row);
            return source ? [{ row, message: source }] : [];
        }).sort((a, b) => a.row.pos - b.row.pos || a.row.id - b.row.id);
    const parties = names => names.map(name => deliveryParty(name, adopted, roster, promise.pos, recordActor(promise))).filter(Boolean);
    const doers = parties(agreement.doers);
    const receivers = parties(agreement.with);
    const isDoer = person => doers.some(doer => sameIdentity(person, doer, people));
    const terminalProof = action => {
        if (!terms.terminal) return null;
        const { order, text: end } = terms.terminal;
        return proofs.find(({ row, message: source }) => {
            if (row.promise || !['做', '说', '了结'].includes(row.type)
                || order === 'after' && row.pos < action.row.pos || order === 'before' && row.pos > action.row.pos
                || row.type === '了结' && row.outcome && row.outcome !== '做了') return false;
            const evidence = sourceClauses(row, context);
            if (!admissibleEnd(evidence)) return false;
            const sameFloor = order && row.pos === action.row.pos;
            const orderAt = sameFloor ? source.text.indexOf(action.part) : -1;
            if (sameFloor && orderAt < 0) return false;
            return evidence.some(({ text, cited }) => {
                if (!cited) return false;
                if (sameFloor) {
                    const stepAt = source.text.indexOf(text);
                    if (stepAt < 0 || (order === 'after' ? stepAt <= orderAt : stepAt >= orderAt)) return false;
                }
                const frame = frameOf(text, source, people);
                if (!frame || !isDoer(frame.person) && !sameIdentity(frame.person, action.person, people)) return false;
                // 末步仍查原动作。原引明确的第一人称完成助词留给原末步判词。
                const lead = text.slice(0, text.length - frame.body.length);
                const stated = /已(?:经)?/u.test(lead) ? '已' + frame.body : frame.body;
                return confirmsEnd(promise, row, end, numbered, [stated], true);
            });
        })?.row ?? null;
    };
    const provesAction = action => {
        if (!isDoer(action.person) && !authorizedDelivery(terms, action, proofs, doers, receivers, people,
            adopted.findLast(row => row.is_user && row.pos <= action.row.pos)?.name)) return null;
        const steps = deliveryStepProofs(terms, action, proofs, people);
        if (!steps) return null;
        const signature = terms.signature && proofs.find(({ row, message: source }) => row.pos >= action.row.pos
            && recipientReports(row, source).some(received => received.signed))?.row;
        if (terms.signature && !signature) return null;
        const terminal = terminalProof(action);
        if (terms.terminal && !terminal) return null;
        return { steps, signature, terminal };
    };
    const direct = directAction(record, message);
    if (direct && provesAction(direct)) return record;
    const preceding = proofs.filter(({ row }) => row.pos < record.pos && ['做', '说'].includes(row.type) && !row.promise)
        .map(({ row, message: source }) => directAction(row, source)).filter(Boolean);
    const receiptMatches = action => soleReceiptIsValid && closeReceipts.every(({ transfer }) => !transfer || sameIdentity(
        deliveryParty(transfer.from, adopted, roster, action.row.pos, recordActor(promise)), action.person, people));
    for (const action of preceding) {
        if (typeof context.dayOf !== 'function' || !(context.dayOf(action.row.pos) - context.dayOf(promise.pos) <= 2)) continue;
        const proof = provesAction(action);
        if (!proof) continue;
        if (proof.terminal?.id === record.id || !closure && (proof.steps.includes(record.id) || proof.signature?.id === record.id)
            || closure && receiptMatches(action)) return record;
    }
    if (preceding.length || !closure || !soleReceiptIsValid) return null;
    // 收件者的原话可以直接指认原执行人交付。时间笼统的收条不能替代代办人的实际行动，或把晚到的授权往前挪。
    return closeReceipts.some(({ transfer, part, place }) => {
        if (!transfer?.from || transfer.object !== object || !context.same(transfer.to, target)
            || terms.route && (terms.route.kind !== 'place' || terms.route.label !== place)) return false;
        const person = deliveryParty(transfer.from, adopted, roster, record.pos, recordActor(promise));
        return person && isDoer(person) && provesAction({ row: record, person, part });
    }) ? record : null;
}

// 明示了结仍按有效原约号接入。转交须由原引证明末步；原约号和摘要不能代替交收。
export function promiseClosureFits(promise, record, options = {}, records = []) {
    if (record.outcome != null && record.outcome !== '' && record.outcome !== '做了') return true;
    const context = { same: (a, b) => a === b, ...options };
    const agreement = promiseOf(promise);
    const terms = agreement && restrictedDelivery(promise, context);
    // 只有末步是交收的约定要求原话写到末步；多步里的末分句只是叙述顺序
    const end = promiseEnd(promise), aim = end && deliveryAction(end);
    // 记账有时把同一楼的另一项要求标在了结这条上：末步不是交收的约定，办没办成看原文，不因“待办”整条作废
    const stated = record.todo && record.type === '了结' && record.outcome === '做了' && !terms && !aim;
    if (!safeActual(stated ? { ...record, todo: false } : record)) return false;
    if (terms) return record.idea_ref === promise.id && !!deliveryFor(promise, agreement, terms, record, records, context);
    if (record.outcome !== '做了') return true;
    if (record.job_id == null && !jsonArray(record.quotes).length) return !record.source_unknown;
    if (!agreement || ![...agreement.doers, ...agreement.with].some(name => actsAs(promise, record, name, context))) return false;
    const evidence = sourceClauses(stated ? { ...record, todo: false } : record, context);
    const cited = evidence.filter(clause => clause.cited).map(clause => clause.text);
    const clauses = cited.filter(clause => admissibleClause(clause) && !contradictedTerms(promise, clause));
    if (!aim) {
        const source = context.messageOf?.(record) ?? messageIn(context.messages ?? [], record);
        const stored = typeof record.source_instance === 'string' ? JSON.parse(record.source_instance) : record.source_instance;
        // 分步的约定不凭分句合格直接采信，要逐步看
        if (!end && !stored?.sentAt && !stored?.sid && !stored?.ambiguous && source && !source.hidden
            && context.messages?.filter(m => sameText(m.fp, record.fp)).length === 1
            && sameIdentity(recordActor(record), messageActor(source)) && sourceUsable(record, source, context.messages)
            && (cited.length ? evidence.every(({ text }) => admissibleClause(text)) : !jsonArray(record.quotes).length && source.text.includes(rawOf(record)))) return true;
        return record.idea_ref === promise.id && statedCloseFits(promise, evidence, jsonArray(record.quotes), agreement,
            agreement.doers.some(name => actsAs(promise, record, name, context)), context);
    }
    if (!clauses.length) return false;
    const done = confirmsEnd(promise, record, end, termObjects(promise), clauses);
    if (done && agreement.doers.some(name => actsAs(promise, record, name, context))) return true;
    if (receivedByParty(promise, record, aim, clauses, context)) return true;
    // 事后确认可引用普通履约原判的真实送达。代收接件是额外校验，不能借它扩大明示了结的原判。
    return clauses.some(clause => RECEIPT.test(clause) && clause.includes(aim.target))
        && typeof context.dayOf === 'function'
        && settledByDoing([promise], records.filter(r => r.pos < record.pos), { ...context, ordinaryOnly: true }).has(promise.id);
}

// 复用原单步比例、检索词和两格期限。只有采用稿中的实际分句参加普通行动或自述取证。
export function settledByDoing(list, records, options = {}) {
    const { dayOf = () => 0, same = (a, b) => a === b } = options;
    const context = { ...options, same };
    const out = new Map();
    const agreements = new Set([ ...list.map(r => r.id), ...records.filter(r => r.promise).map(r => r.id) ]);
    for (const r of list) {
        const p = promiseOf(r);
        if (!options.ordinaryOnly && p && r[ARRANGEMENT_RECEIPT] && !r.superseded_by) {
            const receipt = !p.cond?.money && receiptFor(r, records, { ...context, dayOf });
            if (receipt) out.set(r.id, { id: receipt.id, pos: receipt.pos });
            continue;
        }
        if (!p || !['眼前', '定了日子'].includes(p.kind) || r.superseded_by
            || !sourceUsable(r, context.messageOf?.(r) ?? messageIn(context.messages ?? [], r), context.messages)) continue;
        const names = [...p.doers, ...p.with];
        const said = dayOf(r.pos), end = promiseEnd(r);
        const terms = restrictedDelivery(r, context);
        const done = records.find(x => {
            if (terms) return !x.promise && ['做', '说'].includes(x.type) && dayOf(x.pos) - said <= 2
                && !!deliveryFor(r, p, terms, x, records, context);
            if (x.pos <= r.pos || !['做', '说'].includes(x.type) || x.promise || !(dayOf(x.pos) - said <= 2)
                || !p.doers.some(d => actsAs(r, x, d, context))) return false;
            if ([x.idea_ref, ...(x.record_links ?? []).filter(l => ['回答', '证实', '交代'].includes(l.kind)).map(l => l.to)]
                .some(id => id !== r.id && agreements.has(id))) return false;
            const evidence = sourceClauses(x, context);
            const clauses = evidence.filter(({ text, cited }) => cited && admissibleClause(text) && !contradictedTerms(r, text))
                .map(clause => clause.text);
            if (end && !admissibleEnd(evidence)) return false;
            if ((!x.job_id && !jsonArray(x.quotes).length) && !admissibleClause(rawOf(x))) return false;
            if (end) return confirmsEnd(r, x, end, termObjects(r), clauses);
            return ordinaryActionFits(r, x.type, evidence, names);
        });
        if (done) out.set(r.id, { id: done.id, pos: done.pos });
    }
    return out;
}

// 同一件约定记了好几条（试玩 10/5：四条"明天去老维那儿"，诊所看完了结了一条，另外三条一直挂着"今天要办"）：
// 只连带完成结果之前说的、执行人有交集、字面很像且物件词和检索词都对得上的约定。
// settled：约定编号 → 了结记录。旧调用只给消息位置时按默认完成处理。
export function settledTwins(list, settled, matched = null, accepts = () => true) {
    const of = r => { let p = r.promise; if (typeof p === 'string') { try { p = JSON.parse(p); } catch { p = null; } } return p; };
    const doersOf = r => (Array.isArray(of(r)?.doers) && of(r).doers.length ? of(r).doers : [r.holder_name ?? r.holder]);
    const sameKeys = (a, b) => {
        if (!a.keys?.length && !b.keys?.length) return true;
        const names = new Set([...doersOf(a), ...doersOf(b)]);
        for (const r of [a, b]) {
            const others = of(r)?.with;
            if (Array.isArray(others)) for (const name of others) names.add(name);
        }
        const keysOf = r => (r.keys ?? []).filter(key => key.length >= 2 && !names.has(key));
        const aKeys = keysOf(a), bKeys = keysOf(b);
        const aText = a.raw_text ?? a.text ?? '', bText = b.raw_text ?? b.text ?? '';
        return aKeys.every(key => bKeys.includes(key) || bText.includes(key))
            && bKeys.every(key => aKeys.includes(key) || aText.includes(key));
    };
    const sameDoer = (a, b) => {
        const first = recordActor(a), second = recordActor(b);
        return doersOf(a).some(name => doersOf(b).includes(name) && (name !== first.name || name !== second.name
            || !first.avatar || !second.avatar || sameIdentity(first, second)));
    };
    const done = [];
    for (const r of list) {
        const close = settled.get(r.id);
        if (close == null) continue;
        const { pos, outcome } = typeof close === 'number' ? { pos: close } : close;
        if (outcome == null || outcome === '' || outcome === '做了') {
            done.push({ r, pos, objects: new Set(termObjects(r)) });
        }
    }
    const out = new Set();
    for (const r of list) {
        if (settled.has(r.id) || !of(r)) continue;
        const objects = new Set(termObjects(r));
        const twin = done.find(c => c.pos > (r.pos ?? 0) && c.objects.size === objects.size
            && [...objects].every(key => c.objects.has(key)) && sameDoer(c.r, r)
            && overlap(plainOf(c.r.text), plainOf(r.text)) >= 0.4 && sameKeys(c.r, r) && accepts(r, c.r));
        if (twin) { out.add(r.id); matched?.set(r.id, twin.r.id); }
    }
    return out;
}

// 事账、场记与候选读取同一笔结果及其实际依据。连带只取明确了结，行动推定不回灌。
export function promiseOutcomes(records, options = {}) {
    const promises = records.filter(r => r.promise && !r.superseded_by);
    const ordinary = promises.filter(r => !r[ARRANGEMENT_RECEIPT]);
    const delegated = promises.filter(r => r[ARRANGEMENT_RECEIPT]);
    const receipts = delegated.length ? settledByDoing(delegated, records, options) : new Map();
    const results = settledBy(records, options, (promise, close) =>
        !promise[ARRANGEMENT_RECEIPT] || close.outcome !== '做了' || receipts.get(promise.id)?.pos < close.pos);
    const twinOf = new Map();
    const context = { same: (a, b) => a === b, ...options };
    settledTwins(ordinary, results, twinOf, (promise, completed) => {
        const terms = restrictedDelivery(promise, context);
        if (!terms) return true;
        if (terms.blocked) return false;
        const origin = restrictedDelivery(completed, context) ?? promisedDeliveryAction(promiseEnd(completed) ?? '');
        if (!origin || origin.blocked || origin.object !== terms.object || !context.same(origin.target, terms.target)) return false;
        return !!deliveryFor(promise, promiseOf(promise), terms, results.get(completed.id), records, context, completed);
    });
    const pending = ordinary.filter(r => !results.has(r.id) && !twinOf.has(r.id) && !r.refused_by?.length);
    const inferred = settledByDoing(pending, records, options);
    const byId = new Map(records.map(r => [r.id, r]));
    const out = new Map();
    for (const p of promises) {
        const close = results.get(p.id), twin = twinOf.get(p.id);
        const refused = p.refused_by?.reduce((last, link) => !last || link.pos > last.pos ? link : last, null);
        const receipt = byId.get(receipts.get(p.id)?.id);
        const action = inferred.get(p.id);
        if (close) out.set(p.id, { kind: 'explicit', done: close.outcome === '做了' || close.outcome == null || close.outcome === '',
            evidence: close, ...(close.outcome === '做了' && receipt ? { receipt } : {}) });
        else if (refused) out.set(p.id, { kind: 'refused', done: false, evidence: refused });
        else if (twin != null) out.set(p.id, { kind: 'twin', done: true, evidence: results.get(twin), twin });
        else if (receipt) out.set(p.id, { kind: 'action', done: true, evidence: receipt, receipt });
        else if (action) out.set(p.id, { kind: 'action', done: true, evidence: byId.get(action.id) });
    }
    return out;
}
