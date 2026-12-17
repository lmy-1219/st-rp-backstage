import { personWord, renderPronouns } from './pronoun.mjs';
import { sameSource } from '../extension/source-valid.mjs';
// 发言前那一格的真实内容：只从"这个角色当时在场、所以知道"的记录里挑，
// 挑和眼下有关的旧事＋和眼下有关的长期状态＋他自己还开着的事。
// 纯程序，不调模型：renderPlain 直接写成几行（原话片段为主，调研 24 §四-5）；
// 开了叙事组装时再给一批更宽的候选（pool），由 assemble.mjs 请模型串成回忆线。相对时间只认记账里的"时间"记录（§5.6）。
// repeatedPhrases 留着备用，不再放进格子（否定式提醒对前台无效）。

import { elapsedUnits, relativeUnit, scaleOf, DAY, timeEvidence, FORWARD } from './timescale.mjs';
import { bareText, similar, knowsByName } from './records.mjs';
import { uniqueSentences } from './mood.mjs';

const RECENT_WINDOW = 30;      // 最近这么多条消息里的事前台自己看得见，不再重复
const MAX_RECALL = 8;
const PLAIN_MAX = 5;          // 纯程序那一格至多给几条旧事（按相关度取前几条）
// 玩家这句在问以前的事（episodes.asksPast，N-284 第二步）：旧事多给些，组装的候选也多些
const MORE = { recall: 14, plain: 10, pool: 36 };
const SENSE_FIRST = 4;        // 按意思（向量）明显对得上的，先占这么多位，剩下的按相关度补（41 句完整流程：3 位 28、4 位 31、5 位 32；留一位给字面直接对上的人名地名）
const MAX_STATE = 4;
const MAX_OPEN = 2;
const TODO_WINDOW = 80;      // 待办只看最近这么多条消息里的
const SOFT_CHARS = 1500;
export const REMOTE_CARRY_WINDOW = 120; // 近期隔空联络滚出 RECENT_WINDOW 后保底回看条数
export const REMOTE_CARRY_DAYS = 2;     // 近期隔空联络保底召回的最大剧情日跨度
export const REMOTE_CARRY_MAX = 2;      // 近期隔空联络保底并入 hits 的最大条数

// "过了多久"换成天数（天尺度）。认法见 timescale.elapsedUnits：以前认得的照旧，另外认得年、季、旬这些大单位（"一走三年"＝1095 天）。
// 留着这个名字给按天写的地方用；按这一局的单位算用 elapsedUnits(text, 尺度)。
export function elapsedDays(text) {
    return elapsedUnits(text, DAY);
}

// 还没记账的消息里明写了时间往前走（"第二天""次日""三天后""过了一周"）：记账记上之前先按这个算，免得新的一天晚一轮才认。
// 只认叙述里的跳转，"明天""下周"这种打算不算；记账记上"时间"以后这条就不再临时算（见 slot.timeMarksFor）。
// 只认叙述（9/27 审计：对白里一句"三天后我们再去一次海边"就让口袋里的事提前沉底）：引号里的对白先去掉；剩下的要在句首
// （开头、句末标点、换行、括号），后面紧跟逗号、句号或"一早""上午"这类——"我第二天就走了"（回忆）、"三天后我们再去"（打算）都不算；
// 逗号后面那一小句是打算（再、要、会、打算、吧……）的也不算。拿不准就不认：记账记上"时间"时自然会算。
const QUOTED = /“[^”]*”|"[^"\n]*"|「[^」]*」|『[^』]*』/g;
// 年、季、旬这些大单位（章程 G2）也认："三年后，""次年开春，"——按年月过的局，跳的是这个。
const SPAN = '[0-9一二两三四五六七八九十百几半]+\\s*(?:天|周|个?星期|个?礼拜|个?月|年|载|个?季度?|旬|个?甲子|个世纪)';
const TIME_OF_DAY = '(?:的)?(?:一大早|一早|清早|早上|早晨|清晨|上午|中午|午后|下午|傍晚|晚上|夜里|深夜|开春|入夏|入秋|入冬|[春夏秋冬][天季]?|[上中下]旬|月初|月中|月底|年初|年中|年底)';
const SKIP = new RegExp(`(?:^|[。！？!?…\\n（(）)】\\]]\\s*)(第二天|次日|隔天|翌日|第[二三四五六七八九十]天|第二年|次年|翌年|来年|次月|${SPAN}(?:之|以)?后|过了\\s*${SPAN})(${TIME_OF_DAY}|\\s*(?:[，,、：:。]|$))([^。！？!?\\n]*)`);
// 逗号、分号后面的一小句（试玩 10/11："这两天没出门，第三天上午才……"认不出）：也认，但后面那半句是打算的（再、要、会……）一律不算。
const SKIP_COMMA = new RegExp(`[，,；;]\\s*(第二天|次日|隔天|翌日|第[二三四五六七八九十]天|第二年|次年|翌年|来年|次月|${SPAN}(?:之|以)?后|过了\\s*${SPAN})(${TIME_OF_DAY}|\\s*(?:[，,、：:。]|$))([^。！？!?\\n]*)`);
const NIGHT = /(一夜过去|天亮了)\s*[。，,！!…]/;
const PLAN = /再|要|会|打算|准备|到时|吧|见|咱们去|我们去/;
const PAST_REF = /那天|头一晚|那次|当时|上回|记得|想起|回忆|曾经/;
const PAST_DONE = /(?:去|见|来|住|睡|待)过/;
const NIGHT_PARTS = new Set(['晚上', '深夜', '凌晨', '夜里']);
const pastAt = (text, index) => {
    const clauses = text.slice(Math.max(0, index - 100), index).split(/[。！？!?\n]/);
    return PAST_REF.test(clauses.slice(-2).join('')) || PAST_DONE.test(clauses.at(-1) ?? '');
};
export function timeSkipIn(text, { previousPart = null } = {}) {
    const t = String(text ?? '').replace(QUOTED, '');
    const m = SKIP.exec(t);
    if (m && !pastAt(t, m.index) && !(/[，,、：:]/.test(m[2]) && PLAN.test(m[3]))) return m[1].replace(/几/g, '三');
    const c = SKIP_COMMA.exec(t);
    // 带上紧跟的时段（"第三天上午"），跨天那条的时段照它
    if (c && !pastAt(t, c.index) && !PLAN.test(c[3])) return `${c[1]}${/[，,、：:。]|^\s*$/.test(c[2]) ? '' : c[2].replace(/^的/, '')}`.replace(/几/g, '三');
    const n = NIGHT.exec(t);
    if (n && !pastAt(t, n.index) && (NIGHT_PARTS.has(previousPart) || (n[1] === '一夜过去' && !previousPart))) return n[1];
    return null;
}

// 每条消息位置 → 第几天（从 0 起）。只看看得见的"时间"记录；
// 同来源的同一时间点只算一次；独立的近邻跳转分别计算。
// 用户离开的那段（absence.mjs 记的，absence: true）之后不远，有人说起"昏了十一天""已经过了十一天"，是在交代那段空白，
// 记账偶尔会记成"时间"（实测一连三条）：天数和离开的差不多的，算那一次，不再加。
// 隔远了也一样（质量窗 9/29：醒来二十多条后他说"你躺的那十一天里"，又被记成过了十一天，剧情日从 20 跳到 31）：
// 天数对得上、原话里又没有"又过了""N 天后"这类往前走的说法，就是在回头说那一段。
const ABSENCE_ECHO = 12;
const recalls = m => m.quotes.length > 0 && !FORWARD.test(m.quotes.join(' '));
// 用户在消息上点的（N-265，最高权威）：manual＝"从这条起算新的一天"；setDay＝"这条是第几天"（从开场算起、开场＝0；
// "第六天一早"这种只说第几天的，程序算不出隔了几天）；cancel＝"这里没有跨天"——那条和它后面三条以内
// 系统认的跨天都不算（系统认的跨天落在一组的第一条上，标签也挂在那里）。记账标了"拿不准"（clock.unsure）的不推进，等用户点。
// timeScale：这一局的尺度（timescale.scaleOf；不给就是天）。按单位数；年、月这类尺度下"三个月"记成 0.25 年累加，最后四舍五入。
export function dayIndex(timeRecords, lastPos, timeScale = DAY, { start = null } = {}) {
    const ts = scaleOf(timeScale);
    const cancels = timeRecords.filter(r => r.cancel).map(r => r.pos);
    const cancelled = r => !r.manual && !r.absence && cancels.some(p => r.pos >= p && r.pos <= p + 3);
    // 只采用已规范化的时间证据；摘要正文不补时长。
    // units：已经折成这一局格数的（此刻的样子报的"第二天·早上"，timeline.noteMarks）
    const pending = [];
    const raw = timeRecords.filter(r => !r.cancel && !cancelled(r)).flatMap(r => {
        const e = timeEvidence(r, ts, { start });
        if (e.status !== 'confirmed') { pending.push({ pos: r.pos, ...e }); return []; }
        return [{ pos: r.pos, add: e.units, setDay: e.setDay ?? null, typed: !!e.typed,
            hasElapsed: e.hasElapsed, source: r.clock?.source ?? r.fp ?? null, point: r.clock?.point ?? null,
            legacyNight: !e.typed && !r.clock?.source && r.clock?.point == null && /一[夜宿晚]/.test(r.elapsed ?? '') && !/又|再|另/.test([r.elapsed, ...(r.quotes ?? [])].join(' ')),
            absence: !!r.absence, manual: !!r.manual, quotes: Array.isArray(r.quotes) ? r.quotes.map(String) : [] }];
    }).filter(m => m.add > 0 || m.setDay != null).sort((a, b) => a.pos - b.pos || Number(a.manual) - Number(b.manual));
    const marks = [];
    let away = null;
    for (const m of raw) {
        const prev = marks[marks.length - 1];
        // 离开三天以上时差一天也算同一次（"昏了十一天"对上离开十二天）；离开没几天时要一样才算
        // （质量窗 9/28：离开一天后说"两天后的深夜"，被当成交代那一天吞掉了）。
        if (!m.typed && !m.absence && !m.manual && away && Math.abs(m.add - away.add) <= (away.add >= 3 ? 1 : 0) && (m.pos - away.pos <= ABSENCE_ECHO || recalls(m))) continue;
        if (m.absence) away = m;
        // 无出处字段的旧相邻同夜复述只确认一夜；不把任意近邻跳时合成一次。
        if (prev?.legacyNight && m.legacyNight && !prev.manual && !m.manual && !prev.absence && !m.absence
            && m.pos === prev.pos + 1 && m.add === 1 && prev.add === 1) continue;
        // 同楼／同来源时间点合并；旧手标的邻楼纠正保持兼容。
        if (prev && !(m.manual && prev.manual) && (
            m.pos === prev.pos || (m.point != null && m.point === prev.point && m.source === prev.source)
            || ((m.manual || prev.manual) && !m.typed && !prev.typed && m.pos - prev.pos <= 3))) {
            if (!m.manual && (prev.conflict || (prev.typed && m.typed && prev.hasElapsed && m.hasElapsed && prev.add !== m.add))) {
                prev.conflict = true; prev.add = 0; prev.setDay = null;
                pending.push({ pos: prev.pos, reason: '同来源时长证据矛盾' }); continue;
            }
            prev.add = Math.max(prev.add, m.add);
            if (!prev.manual && m.setDay != null) {
                if (prev.setDay != null && prev.setDay !== m.setDay) { pending.push({ pos: m.pos, reason: '同楼日期证据矛盾' }); prev.conflict = true; prev.add = 0; prev.setDay = null; }
                else prev.setDay = m.setDay;
            }
            prev.hasElapsed ||= m.hasElapsed;
            if (m.manual && !prev.manual) Object.assign(prev, m, { conflict: false });
        } else marks.push({ ...m });
    }
    // 定了第几天的：这一处加多少按前面已经算到第几天倒推（系统多算了的也能往回改）
    let running = 0;
    for (const m of marks) {
        if (m.conflict) { m.add = 0; continue; }
        if (m.setDay != null) {
            if (m.hasElapsed && Math.abs(m.setDay - running - m.add) > 1e-8) { pending.push({ pos: m.pos, reason: '日期与时长矛盾' }); m.add = 0; continue; }
            m.add = m.setDay - running;
        }
        running += m.add;
    }
    const sum = pos => marks.reduce((d, m) => (m.pos <= pos ? d + m.add : d), 0);
    const result = pos => Math.round(sum(pos));
    result.marks = marks; result.pending = pending.filter(p => !timeRecords.some(r => r.pos === p.pos && (r.manual || r.cancel)));
    return result;
}

// 交代、要办的事过没过期（质量窗：联系机会里列着几天前"今晚把车倒进巷子"这种当天的交代）。age＝记下它以来过了几个剧情日。
// 说"今晚、马上、等会儿"的过了当天就不算；说"明天"的过了第二天；别的两周以后不算（按这一局的单位：age 是过了几格，"两周"见 timescale 的 expire）。
const SAME_DAY = /今晚|今天|今早|今夜|天亮前|晚点|晚些|等会|等一下|一会儿|马上|现在就|待会|这就|立刻/;
const NEXT_DAY = /明天|明早|明晚|明儿|天一亮|天亮以后|天亮后/;
// 只管那一时的：说了今晚、半夜、等会儿、明天的，过了那个时候就不算。写着"以后""别再""每次"的是一直照着做的，不按时候过期。
const FOREVER = /以后|今后|往后|从今|[今明]天起|每次|每回|每天|一直|永远|再也|别再|不许再|下次/;
export function timedOut(r, age, timeScale = DAY) {
    if (!(age > 0)) return false;
    const t = String(r?.text ?? '');
    return !FOREVER.test(t) && ((SAME_DAY.test(t) && age >= 1) || (NEXT_DAY.test(t) && age >= 2));
}
export function expiredTodo(r, age, timeScale = DAY) {
    if (r?.todo_kind === 'action') return false;
    if (!(age > 0)) return false;
    const t = String(r?.text ?? '');
    return (SAME_DAY.test(t) && age >= 1) || (NEXT_DAY.test(t) && age >= 2) || age >= scaleOf(timeScale).expire;
}

// 多久以前怎么说（"昨天""3 天前"；年尺度"去年""5 年前"）。不给尺度就是天，和以前一字不差。
export function relativeDay(delta, timeScale = DAY) {
    return relativeUnit(delta, timeScale);
}

// 中文不分词：按两字组＋三字组算重合（中文关键词多是两个字：发烧、冷汗、医院），
// 出现得太普遍的字组自动降权（类 IDF）。
const grams = text => {
    const s = String(text).replace(/[\s，。！？、；：“”‘’（）()「」…—\-,.!?;:"'【】\[\]<>#0-9A-Za-z]/g, '');
    const out = new Set();
    for (let i = 0; i + 2 <= s.length; i++) out.add(s.slice(i, i + 2));
    for (let i = 0; i + 3 <= s.length; i++) out.add(s.slice(i, i + 3));
    return out;
};

// 虚字：一个字组里虚字占多数（"下来""不下""停不下"）就不拿来比，"不醒""冷汗""发烧"照常。
// 人称和"自己"也算（试玩 10/5：检索词"你就是我自己"拆出来的"我自己"，撞上"我自己在家待着就行"，拿了全场最高分）
const FUNCTION_CHARS = new Set('不了的着得又都就也还很来去下上出过起在是有这那个一把被给让和与或而且就会要能可次第我你他她它们咱自己');
const isContent = gram => [...gram].filter(c => FUNCTION_CHARS.has(c)).length * 2 < gram.length + (gram.length === 2 ? 1 : 0);

// 找和眼下有关的记录：主要看记录的"检索词"有没有出现在眼下这段话里（检索词含同义说法，能跨过换说法），
// 越少见的词分越高；字面重合只作次要参考。没配检索词的旧数据照字面重合算。
// textToo：query 本身就是概念词（模型给用户那句话配的检索词）时，和记录正文字面对上的也算，分数打对折排在后面
// （记录的检索词有时漏了正文里明写的地名物名）。
export function rankByOverlap(candidates, queryText, { textToo = false } = {}) {
    const text = String(queryText ?? '');
    const n = candidates.length;
    if (!n || !text.trim()) return [];
    const literal = rankByGrams(candidates, text);
    if (!candidates.some(r => r.keys?.length)) return literal;
    // 检索词拆成两字组/三字组再和眼下的话比："冒冷汗"能对上"冷汗"，"旧伤发作"能对上"旧伤又犯了"。
    // 检索词都是概念词，拆开也不会有"好不容易"这类填充词来捣乱。
    const q = grams(text);
    // 一个检索词只算一次（取它对上的字组里分最高的那个）：以前每个字组都加，四个字的词（地名）对上一次就顶得上三四个不同的词，
    // 一句话里说了几件事时，字长的那件把别的几件压到底（试玩 10/5：一句里先说了个四字地名、后说到一个老熟人留的保障，那熟人的那几条一条没进前五）。
    const keyGrams = new Map(candidates.map(r => [r, (r.keys ?? []).map(k => [...grams(k)].filter(isContent)).filter(g => g.length)]));
    const df = new Map();
    for (const ks of keyGrams.values()) for (const t of new Set(ks.flat())) if (q.has(t)) df.set(t, (df.get(t) ?? 0) + 1);
    const cap = Math.max(2, n * 0.1);
    const gram = new Map(literal.map(x => [x.r, x.score]));
    const top = literal[0]?.score || 1;
    const weight = t => (q.has(t) && df.get(t) <= cap ? Math.log(1 + n / df.get(t)) * (t.length === 3 ? 1.5 : 1) : 0);
    const scored = candidates.map(r => {
        let keyScore = 0;
        const used = new Set();   // 同一条里两个词对上同一个字组（"码头""码头外"）只算一回
        for (const k of keyGrams.get(r)) {
            const best = k.filter(t => !used.has(t)).reduce((b, t) => (weight(t) > weight(b ?? '') ? t : b), null);
            if (best && weight(best) > 0) { keyScore += weight(best); used.add(best); }
        }
        const g = (gram.get(r) ?? 0) / top;
        return { r, score: keyScore + g, keyScore, g };
    });
    // 有检索词命中就只看命中的（字面重合只作排序参考）；一个都没命中才退回字面重合。
    const hits = scored.filter(x => x.keyScore > 0);
    if (textToo) {
        const floor = Math.min(...hits.map(x => x.score), Infinity);
        const extra = scored.filter(x => !x.keyScore && x.g > 0).map(x => ({ ...x, score: Math.min(x.g * 0.5 * (Number.isFinite(floor) ? floor : 1), floor) }));
        return [...hits, ...extra].sort((a, b) => b.score - a.score);
    }
    return hits.length ? hits.sort((a, b) => b.score - a.score) : literal;
}

function rankByGrams(candidates, queryText) {
    const q = grams(queryText);
    if (!q.size || !candidates.length) return [];
    const docs = candidates.map(r => ({ r, g: grams(`${r.text} ${r.quotes.join(' ')}`) }));
    const df = new Map();
    for (const { g } of docs) for (const t of g) if (q.has(t)) df.set(t, (df.get(t) ?? 0) + 1);
    const n = docs.length;
    const avg = docs.reduce((s, d) => s + d.g.size, 0) / n || 1;
    // 太常见的字组（一成以上的记录都有）不计分；按记录长度归一，免得长记录天然占便宜。
    return docs.map(({ r, g }) => {
        let score = 0;
        for (const t of g) if (q.has(t) && df.get(t) <= Math.max(2, n * 0.1)) score += Math.log(1 + n / df.get(t));
        return { r, score: score / (0.25 + 0.75 * g.size / avg) };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
}

// 某人最近几条回复里反复出现的说法（4～10 字），给前台一句"不用再说"。
export function repeatedPhrases(texts, { minCount = 3, max = 3 } = {}) {
    const clean = texts.map(t => String(t).replace(/<#[0-9.]+#>|\([A-Za-z][A-Za-z ]{0,24}\)/g, ''));
    const found = new Map();
    for (let len = 10; len >= 4; len--) {
        const counts = new Map();
        clean.forEach((t, i) => {
            const seen = new Set();
            for (let k = 0; k + len <= t.length; k++) {
                const piece = t.slice(k, k + len);
                if (/[\s\n]/.test(piece) || seen.has(piece)) continue;
                seen.add(piece);
                counts.set(piece, (counts.get(piece) ?? 0) + 1);
            }
        });
        for (const [piece, c] of counts) {
            if (c < minCount || /^[，。！？、…—（）()「」“”\s]/.test(piece) || /[（(「“]$/.test(piece)) continue;
            // 和已收的说法大半重叠（只是错开一两个字）的不再收
            if ([...found.keys()].some(p => p.includes(piece) || overlapRatio(p, piece) > 0.5)) continue;
            found.set(piece, c);
        }
    }
    return [...found.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, max).map(([p]) => p);
}

function overlapRatio(a, b) {
    const ga = grams(a), gb = grams(b);
    if (!ga.size || !gb.size) return 0;
    let shared = 0;
    for (const g of gb) if (ga.has(g)) shared++;
    return shared / Math.min(ga.size, gb.size);
}

const quote = r => r.quotes.length ? `（原话：「${r.quotes[0]}」）` : '';
const involves = (r, names) => names.some(n => n && ((r.about ?? '').includes(n) || r.text.includes(n) || r.holder_name === n));

// 名字去掉括号里的后缀后相同（同一个人的两个版本）⇒ 算名字相近，前台容易把对方的话当成自己的。
const baseName = n => String(n ?? '').replace(/[（(][^）)]*[）)]s*$/, '').trim();
const similarNames = (a, b) => a && b && a !== b && baseName(a) === baseName(b);
const sameNameLoose = (a, b) => !!a && !!b && (a === b || baseName(a) === baseName(b));
// 隔空判定看结构，不猜记账模型的措辞（T079 返工）。顺序：
// ① 我们自己生成的格式 `${问的人}（电话|消息）问|回`（offstage.exchangeRecords）；② 结构类型 type === '消息'（situation 派生，隔空送到的）；
// ③ 那一刻场面表里持有人或本人是 remote／away（boardAt(pos)，惰性装载；不给就只看前两条）。
// 区间有没有不用来判隔空：静音旁听也没有区间，分不开。
const OWN_REMOTE_FORMAT = /^[^（）\n]{1,30}（(?:电话|消息)）(?:问|回)/;
const REMOTE_STATUS = new Set(['remote', 'away']);
function remoteOnBoard(r, boardAt, name) {
    if (typeof boardAt !== 'function' || !Number.isFinite(Number(r?.pos))) return false;
    const who = [r.holder_name, name].filter(Boolean);
    if (!who.length) return false;
    try {
        const people = boardAt(r.pos)?.people;
        return Array.isArray(people) && people.some(p => REMOTE_STATUS.has(p?.status) && who.some(n => sameNameLoose(n, p.name)));
    } catch { return false; }
}
export const isRemoteRecord = (r, { boardAt = null, name = null } = {}) => !!r
    && (OWN_REMOTE_FORMAT.test(String(r.text ?? '')) || r.type === '消息' || remoteOnBoard(r, boardAt, name));
const isOffstageDerived = (r, ctx) => isRemoteRecord(r, ctx)
    || r?.type === '听说'
    || r?.matter?.entry === '镜头外'
    || (Array.isArray(r?.links) && r.links.some(l => l?.kind === '交代'));
export function lastPhysicalPresence(segs = [], current = null, { boardAt = null, avatar = null, messages = [] } = {}) {
    if (!avatar || typeof boardAt !== 'function') return null;
    const ends = segs.filter(s => s !== current && Number.isFinite(s.from) && Number.isFinite(s.to) && s.to > s.from
        && (!current || s.to <= current.from)).sort((a, b) => b.to - a.to);
    for (const s of ends) {
        const pos = s.to - 1;
        if (!messages.some(m => m.pos === pos && !m.hidden)) continue;
        try {
            const people = boardAt(pos)?.people ?? [];
            if (people.some(p => p.avatar === avatar && p.status === 'present')) return pos;
        } catch {}
    }
    return null;
}
function checkEntry(mine, segs, current, lastPos, ctx = {}) {
    if (!current || !(lastPos - current.from <= 3)) return { show: false, lastSeen: null };
    // 首次开段前已有明确当面旁听记录时，保留原有不报刚到场的行为。
    const hasEarlierSegment = segs.some(s => s !== current && s.to != null && s.to > s.from && s.to <= current.from);
    if (!hasEarlierSegment && mine.some(r => r.pos < current.from && !isOffstageDerived(r, ctx))) return { show: false, lastSeen: null };
    const lastPosInPerson = lastPhysicalPresence(segs, current, ctx);
    return { show: true, lastSeen: lastPosInPerson == null ? null : { pos: lastPosInPerson } };
}
const parsePromiseField = p => {
    if (!p) return null;
    if (typeof p === 'object') return p;
    try { return JSON.parse(p); } catch { return null; }
};
// "已回应"共用一个从严的判定（事账 pending.todoItems 和各人那一格的 open 都用它）。拿不准就当没回应。
// targets＝这件事冲着谁；成立任一条：(a) 有 closed_by；(b) 紧接着的回应：r.pos 之后 targets 里的人开口的第一条，
// 中间只隔着提问人或玩家的消息、不超过 2 条（"行""好"也算）；(c) 后来 targets 里的人说的话和托付文字有至少 2 字的实词重合
// （不看单字、不看虚字、人名先去掉）。其余（乙随口说了句无关的话）不算。
export const ANSWER_GAP = 2;
const hasFunctionChar = g => [...g].some(c => FUNCTION_CHARS.has(c));
// FUNCTION_CHARS 定义在前面（const，模块顶层），此处只在函数调用时用
export function contentGrams(text, ignore = []) {
    let s = String(text ?? '');
    for (const n of [...ignore].filter(x => x && String(x).length >= 1).sort((a, b) => String(b).length - String(a).length)) s = s.split(String(n)).join(' ');
    return new Set([...grams(s)].filter(g => g.length >= 2 && !hasFunctionChar(g)));
}
export function answeredTodo(r, { messages = [], targets = [], asker = null, same = (a, b) => a === b, speakerOf = m => m.name ?? m.speaker, isPlayer = m => !!m.is_user, ignore = [], remote = false } = {}) {
    if (r?.closed_by) return { pos: r.closed_by.pos ?? null, how: 'closed' };
    if (r?.todo_kind === 'action') return null;
    const tg = (targets ?? []).filter(Boolean);
    if (!tg.length) return null;
    const after = (messages ?? []).filter(m => (m.pos ?? 0) > r.pos).sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0));
    const fromTarget = m => tg.some(n => same(n, speakerOf(m))) && !(asker && same(speakerOf(m), asker));
    const viaAsker = m => !!asker && !!m.text && String(m.text).includes(asker);
    const ok = m => !remote || viaAsker(m);
    let gap = 0;
    for (const m of after) {
        if (fromTarget(m)) { if (ok(m)) return { pos: m.pos, how: 'next' }; break; }
        if ((asker && same(speakerOf(m), asker)) || isPlayer(m)) { if (++gap > ANSWER_GAP) break; continue; }
        break;
    }
    const mineWords = contentGrams(r.text, [asker, ...tg, ...ignore]);
    if (!mineWords.size) return null;
    for (const m of after) {
        if (!fromTarget(m) || !ok(m)) continue;
        for (const g of contentGrams(m.text, [asker, ...tg, ...ignore])) if (mineWords.has(g)) return { pos: m.pos, how: 'overlap' };
    }
    return null;
}
function openForPerson(r, name, mine, messages = []) {
    if (r.holder_name === name) return true;
    if (r.type === '想法' && !r.promise) return false;
    const text = String(r.text ?? '');
    if (r.promise) {
        const p = parsePromiseField(r.promise);
        const doers = Array.isArray(p?.doers) ? p.doers : [];
        const withs = Array.isArray(p?.with) ? p.with : [];
        if (doers.some(n => sameNameLoose(n, name)) || withs.some(n => sameNameLoose(n, name))) return true;
        if (doers.length || withs.length) return text.includes(name) || sameNameLoose(r.about, name);
        return text.includes(name) || sameNameLoose(r.about, name) || (r.audience ?? []).filter(Boolean).length <= 2;
    }
    if (r.todo && !r.promise && r.type !== '想法') {
        const others = (r.audience ?? []).filter(a => a && !sameNameLoose(a, r.holder_name));
        const targeted = text.includes(name) || sameNameLoose(r.about, name) || (others.length > 0 && others.every(a => sameNameLoose(a, name)));
        if (!targeted) return false;
        const answered = answeredTodo(r, { messages, targets: [name], asker: r.holder_name, same: sameNameLoose, ignore: (r.audience ?? []) });
        return !answered;
    }
    return false;
}
function carryRemoteRecords({ old, hits, plainHits, state, open, lastPos, today, toDay, recalled, ctx = {} }) {
    const cands = old.filter(r => r.type !== '时间' && r.type !== '余波' && r.type !== '想法' && r.type !== '了结'
        && !(r.matter && !r.closed_by)
        && lastPos - r.pos <= REMOTE_CARRY_WINDOW
        && today - toDay(r.pos) <= REMOTE_CARRY_DAYS
        && !recalled.has(r.id)
        && isRemoteRecord(r, ctx)).sort((a, b) => a.pos - b.pos || a.id - b.id);
    if (!cands.length) return [];
    const maxPos = cands.at(-1).pos;
    const carried = cands.filter(r => r.pos >= maxPos - 1).slice(-REMOTE_CARRY_MAX);
    const inOther = r => state.some(s => s.id === r.id) || open.some(o => o.id === r.id);
    const forHits = carried.filter(r => !hits.some(h => h.id === r.id) && !inOther(r));
    if (forHits.length) {
        hits.push(...forHits);
        hits.sort((a, b) => a.pos - b.pos);
    }
    const forPlain = carried.filter(r => !plainHits.some(p => p.id === r.id) && !inOther(r));
    if (forPlain.length) {
        plainHits.push(...forPlain);
        plainHits.sort((a, b) => a.pos - b.pos);
    }
    return carried;
}

const WIDE_WEIGHT = 1.5;         // 宽说法（大类、场合）对上的分量；用户原话、检索词对上是 2。质量窗 9/27 考题：1.5～3 都比不加强，取偏轻的
const POOL_RELEVANT = 24;      // 给叙事组装的候选：相关的这么多条
const POOL_LITERAL = 6;        // ＋和用户原话字面最接近的这么多条（检索词对不上时按意思挑由模型来）
const POOL_CHANGES = 12;       // ＋沾边的"改变"（人和东西的状态变化）再多给这么多条：状态怎么一步步变过来的，是串线的骨架
const POOL_EPISODE = 10;       // ＋相关记录扎堆的那段戏里的"改变"，每段至多这么多条
const EPISODE_GAP = 25;        // 相关记录前后相隔不超过这么多条消息，算同一段戏
const LESSON_MAX = 2;          // 记住的一回（认过的错、对方受用的一手）：一格至多想起这么多
const LESSON_POOL = 4;         // 给叙事组装的：在场那个人的、最近的这么多回，由模型看眼下像不像
const LESSON_GAP = 2;          // 刚刚那两条里的不算（前台就看得见）
const PIECE_FLOOR = 0.5;      // 用户那句一句一句算时：哪句最对得上的那条，够不上几句里最强那句的这么多，就不往上抬
const PIECE_MAX = 6;
// 用户那句拆成一句一句（句号、问号、叹号、分号、换行；太短的不算一句）
export const piecesOf = text => String(text ?? '').split(/[。！？!?；;\n…]+/).map(s => s.trim()).filter(s => s.replace(/[\s\p{P}]/gu, '').length >= 6).slice(0, PIECE_MAX);

// 记住的一回（extract 的"认错""受用"）：{kind: 错|好, who 学到它的人, with 对方, did, effect, when 情形}。
// 先前记的只有 {with, did, cost}：当成说话人自己认的错。
export const lessonOf = r => {
    const l = r?.lesson;
    if (!l?.with || !l?.did) return null;
    return { kind: l.kind === '好' ? '好' : '错', who: l.who ?? r.holder_name, with: l.with, did: l.did, effect: l.effect ?? l.cost ?? '', when: Array.isArray(l.when) ? l.when : [] };
};
const clip = t => String(t ?? '').replace(/[。．.；;]+$/, '');
export const lessonText = (r, when) => {
    const l = lessonOf(r);
    return `· ${when(r)}，对${l.with}：${clip(l.did)}${l.effect ? `——${clip(l.effect)}` : ''}${l.kind === '错' ? renderPronouns("；〔当事人〕认了这个错", { person: l.who }) : ''}`;
};

// 位置扎堆：相邻两个相隔不超过 EPISODE_GAP 的连成一段；至少两条才算一段。
function clusters(positions) {
    const sorted = [...new Set(positions)].sort((a, b) => a - b);
    const out = [];
    let start = null, prev = null, count = 0;
    for (const p of sorted) {
        if (prev !== null && p - prev <= EPISODE_GAP) { prev = p; count++; continue; }
        if (count >= 2) out.push([start, prev]);
        start = prev = p; count = 1;
    }
    if (count >= 2) out.push([start, prev]);
    return out;
}

// 挑材料（纯程序）。messages＝窗口当前消息（带 pos）；records＝本窗口看得见的记录；recent＝前台刚看到的几句正文。
// 返回分好类的记录；pool＝给叙事组装模型的更宽一批候选（pool: true 时才算）。
// recalled：这个角色最近几格里已经用过的记录（编号 → 几格）。眼下这句话不是正冲着它说的，就不再给，
// 免得同一件旧事轮轮被想起（组装候选里留着但标出来、往后排）。
// timeMarks：记录以外的"过了多久"（用户离开期间剧情里过去的天数，absence.mjs）。
// 记账时认出"和设定不一样"的（质量窗 10/2；N-279，试玩：设定"将近半年陆续划走"，嘴里说成"半个月就抽空"，记账照记、一轮轮喂回去就坐实了）：
// 那是当时有人这么说，不是事实——给的时候带上"以设定为准"。只有和开局单、真触发的世界书对不上才算（用户 10/2：疑罪从无）。
const clashes = r => (Array.isArray(r?.known) ? r.known : []).filter(k => k?.clash);
export const withClash = r => (clashes(r).length ? { ...r, text: `${String(r.text).replace(/[。．.]+$/, '')}（这是当时的说法，和「${clashes(r).map(k => k.title).join('」「')}」对不上，以那条为准）` } : r);

const PUT_IN = '放进|塞进|装进|收进|放入|塞入|装入|放到|放在|进';
const HAND_OVER = '交给|递给|交到|送到|交还|归还';
const TAKE_AWAY = '带走|拿走|取走';
const DRY = '烘干|晾干|晒干|吹干';
const ACTION = `${PUT_IN}|${HAND_OVER}|${TAKE_AWAY}|${DRY}|放|塞|交`;
const OBJECT = '[\\p{L}\\p{N}]{1,20}';
const OBJECTS = '[\\p{L}\\p{N}、]{1,48}?';
const placeName = text => (text ?? '').replace(/(?:里面|里边|里|内|中)$/, '').replace(/^(?:进去|去|那里|这里)$/, '');
const ACTION_KIND = new Map(Object.entries({ put: PUT_IN + '|放|塞', hand: HAND_OVER + '|交', take: TAKE_AWAY, dry: DRY })
    .flatMap(([kind, verbs]) => verbs.split('|').map(verb => [verb, kind])));
const QUESTION = new RegExp(`^(?<object>${OBJECT}?)(?<aux>(?:是不是|有没有|有没|是否|已经|也该|该|还|都|也)*)(?<verb>怎么样|咋样|怎样|如何|在不在|还在|处理好|处理完|办好|做好|${ACTION}|在)(?<place>${OBJECT}?)??(?<end>了没有|了没|了吗|了么|了吧|没有|吗|么|了)?$`, 'u');
const DONE = new RegExp(`^(?:[^把将]{0,18}[把将])?(?<objects>${OBJECTS})(?<already>已经|已)?(?<verb>${ACTION})(?<done>了)?(?<place>${OBJECT}?)?(?<finished>了)?$`, 'u');
const QUOTE_OBJECTS = new RegExp(`^[^把]{0,18}把(${OBJECTS})(?:(?:团|卷|叠)(?:在一起|成一[团叠捆堆])|${ACTION})`, 'u');
const NON_FACT = new RegExp(`没|尚未|别|并非|不是|打算|计划|准备|想要|想把|要把|要将|将要|会把|可以|应该|如果|假如|可能|似乎|差点|据说|(?:未|不|会|要)(?:${ACTION})|(?:吧|的话|就好|就行)$|[?？]`);
const REMOVED = /^(?:自己)?(?:脱|换)下(?:来)?的/;
const actionObjects = text => text.replace(REMOVED, '').split(/和|以及|、/).map(t => t.replace(REMOVED, ''));

function askedAction(text) {
    const questions = [];
    for (const [, raw, stop] of String(text).matchAll(/([^。！？!?；;\n，,]+)([。！？!?；;\n，,]|$)/g)) {
        const clause = raw.replace(/\s/g, '').replace(/^[“「『"]|[”」』"]$/g, '');
        const prefix = /^(?:你|他|她)?(有没有|有没|是不是|是否)(?:把|将)?/.exec(clause);
        const q = QUESTION.exec(prefix ? clause.slice(prefix[0].length) : clause)?.groups;
        if (!q) continue;
        const kind = ACTION_KIND.get(q.verb);
        const asksDone = /有没/.test(prefix?.[1] ?? q.aux);
        const interrogative = !!prefix || asksDone || /[吗么没]/.test(q.end ?? '') || /[？?]/.test(stop);
        const asksStatus = !kind && /^(?:怎么样|咋样|怎样|如何|在不在)$/.test(q.verb);
        if (!interrogative && !asksStatus) continue;
        // 单问「放进去吗」也可能是征求安排。动作问句要有已办问法。
        if (kind && !asksDone && !/^(?:了|没有)/.test(q.end ?? '')) continue;
        const worn = /^(?:你|他|她)?(?:昨天|昨晚|前天|原先|原来|之前)?穿来的/.exec(q.object);
        const object = worn ? q.object.slice(worn[0].length) : q.object;
        if (!object || /^(?:这|那)(?:个|件|条)?$|^(?:它|他|她|东西|事情)$/.test(object)) continue;
        const place = placeName(q.place);
        if (place && kind !== 'put' && kind !== 'hand' && !/^(?:还在|在不在|在)$/.test(q.verb)) continue;
        questions.push({ object, worn: !!worn, kind, place });
    }
    return questions.length === 1 ? questions[0] : null;
}

function doneActions(r) {
    if (!['做', '了结', '改变'].includes(r.type) || r.tense === '将来' || r.todo || r.promise || r.guess || r.fabricated || clashes(r).length
        || (r.type === '了结' && r.outcome && r.outcome !== '做了')) return [];
    return bareText(r.text).split(/[，,。；;！？!\n]/).flatMap(part => {
        const clause = part.trim();
        if (NON_FACT.test(clause)) return [];
        const a = DONE.exec(clause)?.groups;
        if (!a || !(a.already || a.done || a.finished || r.outcome === '做了')) return [];
        const kind = ACTION_KIND.get(a.verb);
        const place = placeName(a.place);
        if (place && kind !== 'put' && kind !== 'hand') return [];
        return [{ r, kind, place, verb: a.verb, removed: REMOVED.test(a.objects),
            objects: actionObjects(a.objects) }];
    });
}

function recallDoneAction(question, candidates, usable) {
    const q = askedAction(question);
    if (!q) return null;
    const actions = candidates.filter(usable).flatMap(doneActions);
    const matches = actions.filter(a => a.verb !== '进' && (!q.kind || a.kind === q.kind || q.kind === 'dry' && a.kind === 'put')
        && (!q.place || a.place === q.place));
    // 同楼的泛述要能从自己的引句指回具体物件，才能用具体去处补它。
    const summaryFor = (a, object) => actions.find(b => b.r !== a.r && !a.r.source_basis && !b.r.source_basis && sameSource(a.r, b.r)
        && b.kind === a.kind && b.place && a.place.endsWith(b.place)
        && (a.place === b.place ? b.verb === '进' : /^\p{Script=Han}{2,}$/u.test(b.place))
        && (b.objects.includes(object) || b.r.quotes?.some(t => {
            const span = QUOTE_OBJECTS.exec(t)?.[1];
            return span && actionObjects(span).join('、') === a.objects.join('、');
        })));
    const exact = matches.filter(a => (!q.worn || a.removed) && a.objects.includes(q.object));
    if (exact.length === 1) return { r: exact[0].r, summary: summaryFor(exact[0], q.object)?.r };
    if (exact.length || !q.worn) return null;
    // 「穿来的」只接同楼引句能对上的「脱下的」物件。简称必须对上完整词尾，且只能有一个候选。
    const short = q.object.replace(/子$/, '');
    const referred = matches.filter(a => a.removed).flatMap(a => a.objects.filter(o => short && o.endsWith(short)).flatMap(o => {
        const summary = summaryFor(a, o);
        return summary ? [{ r: a.r, summary: summary.r }] : [];
    }));
    return referred.length === 1 ? referred[0] : null;
}

const GENERIC_OBJECT = /^(?:东西|物件|物品|用品|装备|衣物|衣服|外衣|裤子|钱|款项|事情|它|他|她)$/;
const OTHER_OBJECT = /^(?:(?:这|那|另)(?:一)?[件条只把双个]|(?:昨[天晚]|前天|原先|原来|之前)(?:的|穿来的|用过的))/;
const DISTINCT_OBJECTS = /不是|并非|而是|另(?:一[件条只把双个]|[拿取换])|(?:这[件条只把双个].*那[件条只把双个]|那[件条只把双个].*这[件条只把双个])/;
const HANDLING = new RegExp(`^(?:在(?<place>${OBJECT}?)(?:里面|里边|里|内|中))?(?:正在|正|刚刚|刚|顺手|伸手)?(?:检查|查看|看了看|打量|指着|找|翻找|拿起|拿着|捡起|拎起|取出|穿上|套上|脱下|换上|处理|提到)(?:了)?(?<objects>${OBJECTS})$`, 'u');

function recallMentionedAction(name, recent, recentUser, candidates, usable) {
    const mentions = new Map(), stated = new Set(), ambiguous = [];
    // recent 已经由组格按发言者的可见性和生成锚裁过，自身上一楼也走这一路。
    for (const text of new Set([...recent.slice(-3), recentUser])) {
        if (timeSkipIn(text)) { mentions.clear(); stated.clear(); ambiguous.length = 0; }
        for (const [, sentence, stop] of String(text).matchAll(/([^。！？!?；;\n]+)([。！？!?；;\n]|$)/g)) {
            if (DISTINCT_OBJECTS.test(sentence)) { ambiguous.push(sentence); continue; }
            if (NON_FACT.test(sentence) || /[?？]/.test(stop)) continue;
            for (const raw of sentence.split(/[，,]/)) {
                let clause = raw.trim().replace(/^[*“「『"]+|[*”」』"]+$/g, '');
                if (name && clause.startsWith(name)) clause = clause.slice(name.length);
                clause = clause.trimStart().replace(/^[我你他她]/, '').trimStart();
                const action = DONE.exec(clause)?.groups;
                if (action && (action.already || action.done || action.finished)) {
                    for (const object of actionObjects(action.objects)) stated.add(object);
                    continue;
                }
                const m = HANDLING.exec(clause)?.groups;
                if (!m) continue;
                for (const object of actionObjects(m.objects)) {
                    if (!object || GENERIC_OBJECT.test(object) || OTHER_OBJECT.test(object)) continue;
                    const places = mentions.get(object) ?? new Set();
                    places.add(m.place ?? '');
                    mentions.set(object, places);
                }
            }
        }
    }
    for (const object of mentions.keys()) {
        if (stated.has(object) || ambiguous.some(sentence => sentence.includes(object))) mentions.delete(object);
    }
    if (!mentions.size) return null;

    const matches = candidates.filter(r => !r.closed_by && usable(r)).flatMap(doneActions).flatMap(a => {
        if (a.verb === '进') return [];
        const places = a.objects.map(object => mentions.get(object)).filter(Boolean);
        const exactPlace = places.some(p => a.place && p.has(a.place));
        if (!exactPlace && !places.some(p => p.size === 1 && p.has(''))) return [];
        const concrete = !!a.place || a.kind === 'dry' || a.kind === 'take';
        return [{ r: a.r, exactPlace, concrete }];
    });
    matches.sort((a, b) => Number(b.exactPlace) - Number(a.exactPlace) || Number(b.concrete) - Number(a.concrete) || b.r.pos - a.r.pos);
    const best = matches[0];
    if (!best || matches.some(m => m.r !== best.r && m.exactPlace === best.exactPlace && m.concrete === best.concrete && m.r.pos === best.r.pos)) return null;
    return best;
}

export function selectMaterial({ name, present = [], messages, records: given, openIdeaIds, recent = [], recentUser = '', queryKeys = [],
    queryWide = [], sense = null, recalled = new Map(), timeMarks = [], timeRecs = null, anchors = null, sawAt = null, avatar = null, pool: wantPool = false,
    skipOpen = null, more = false, scale = 1, plainScale = scale, timeScale = DAY, tag = null, boardAt = null, timeStart = null, dayOf = null, knowsRecord }) {
    if (!Array.isArray(recent)) recent = recent ? [String(recent)] : [];
    // scale：跟着 ST 的上下文大小（slot.roomFit，N-288）：旧事给几条照它放宽、收窄，至少一条
    const n = k => Math.max(1, Math.round(k * (Number(scale) > 0 ? scale : 1)));
    const records = given.map(withClash);
    const lastPos = messages.length ? messages[messages.length - 1].pos : 0;
    const recentFrom = lastPos - RECENT_WINDOW;
    // 算日子用全部的"时间"记录（timeRecs）：给他看的那份筛过（伤病那道闸拿掉了写着推药的"睡了一夜"），拿它算会少跨几天，
    // 旧事全往近里说（试玩 10/12：第 8 天的场记里第 5、6 天的事成了"昨天""今天早些时候"）
    const toDay = dayOf ?? dayIndex([...(timeRecs ?? records.filter(r => r.type === '时间')), ...timeMarks], lastPos, timeScale, { start: timeStart });
    const today = toDay(lastPos + 0.5);   // 最后一条之后刚离开过（离开记在那条之后半格）：回来先开口的这一轮，今天已经是离开之后
    // tag(第几格, 今天)：场记里说"哪天"的同一种写法（timeline.timeTag）；没给照旧说离今天多远
    const when = r => (tag ? tag(toDay(r.pos), today) : relativeDay(today - toDay(r.pos), timeScale));
    const mine = records.filter(r => knowsByName(r, name) || r.holder === avatar && knowsRecord?.(r));
    // 最近几条里记的不当"旧事"想（聊天里看得见）；后台替他补记的（镜头外自己碰上的、这段时间干了什么、听说的）不在正文里，最近的也算
    // （试玩 10/7：中介那件交给他、他那条没提，下一条被问起时它还在"最近"里，就没想起来）
    // 最近的也只算他看得见的：那一楼他在不在问主件（sawAt，T166 第 3 组，口径 B：没区间的只认开场开口、单聊那位，空段＝没进过场），没在场（刚进场前、远程）的那部分他看不见，哪怕在最近几条里也算旧事（章程 #9）。
    // 旁白看得见全部；没给 sawAt（系统不管的窗，N-40）照老样子：没记区间＝看得见
    const mySegs = name === '旁白' ? null : anchors?.[avatar]?.segments;
    const inSight = r => name === '旁白' || (sawAt ? sawAt(r.pos) : !Array.isArray(mySegs) || !mySegs.length || mySegs.some(s => r.pos >= s.from && (s.to == null || r.pos < s.to)));
    const old = mine.filter(r => r.pos < recentFrom || !inSight(r) || (r.job_id == null && !['了结', '时间'].includes(r.type)));
    const used = new Set();
    // 说这话/做这事的是名字相近的另一个人：写明不是他，免得前台把对方的话当成自己说过的。
    const who = r => similarNames(r.holder_name, name) ? `（这是另一位「${r.holder_name}」的事，不是${name}自己）` : '';

    // 刚进场：他不在场时的事他不知道。
    let entry = null;
    // 空段（拉进来又移出、一句没说，to ≤ from）＝没进过场，不算「上次在场」（T166 第 3 组顺手认空段）
    const segs = avatar && anchors?.[avatar]?.segments?.filter(s => !(s?.to != null && s.to <= s.from));
    const current = segs?.find(s => s.to == null);
    const entryInfo = checkEntry(mine, segs, current, lastPos, { boardAt, name, avatar, messages });
    if (entryInfo.show) {
        const lastSeen = entryInfo.lastSeen;
        entry = lastSeen
            ? `${name}刚到场。${name}上次在场是${when(lastSeen)}；那之后这里发生的事，${name}没看见，除非有人当面告诉过${name}。`
            : `${name}刚到场。进门之前这里发生的事、说过的话，${name}没看见也没听见，除非有人当面告诉过${name}。`;
    }

    // 和眼下有关的旧事：用户刚说的那句加倍算，前面几条只作补充。
    // 碰上了、还没下文的事（matters.mjs）有自己那一块，这里不重复；有了着落以后就是一段普通的记忆
    const candidates = old.filter(r => r.type !== '时间' && r.type !== '余波' && !(r.matter && !r.closed_by));
    // 两边各自按最高分缩到 0～1 再合：长的旧消息分数天然高，不缩的话"加倍"压不住。
    const scoreOf = (q, opts) => {
        const ranked = q ? rankByOverlap(candidates, q, opts) : [];
        const top = ranked[0]?.score || 1;
        return new Map(ranked.map(x => [x.r.id, x.score / top]));
    };
    // queryKeys：模型给用户那句话配的检索词（和记录的检索词同一种说法），能接住字面对不上的换说法。
    const byRest = scoreOf(recent.join('\n')), byKeys = scoreOf(queryKeys.join(' '), { textToo: true });
    // 用户那句里说了几件事（一句一件）：每一句也各按自己最对得上的算，取高的——不然整段一起比，最对得上的那件定了分母，
    // 别的几件都排到它的三成以下，既进不了前几条，也不算"正冲着说的"（试玩 10/5：说到一个老熟人留的保障，他当初那整段经过一条没给）。
    // 只字面沾一点的那句不往上抬：分母至少是几句里最强那句的一半。
    const { byUser, whole, leads } = (() => {
        const whole = scoreOf(recentUser, { textToo: true });
        const parts = piecesOf(recentUser);
        if (parts.length < 2) return { byUser: whole, whole, leads: [] };
        const ranked = parts.map(p => rankByOverlap(candidates, p, { textToo: true }));
        const strongest = Math.max(0, ...ranked.map(rs => rs[0]?.score ?? 0)) || 1;
        const out = new Map(whole), leads = [];
        ranked.forEach((rs, i) => {
            const top = Math.max(rs[0]?.score ?? 0, strongest * PIECE_FLOOR);
            for (const x of rs) out.set(x.r.id, Math.max(out.get(x.r.id) ?? 0, x.score / top));
            if (rs[0] && rs[0].score >= strongest * PIECE_FLOOR && !leads.some(l => l.id === rs[0].r.id)) leads.push({ id: rs[0].r.id, piece: parts[i] });
        });
        return { byUser: out, whole, leads };
    })();
    // 宽一点的说法（大类、场合：记录的 wide，眼下这句的 queryWide）：只在具体的词对不上时帮着接上，分量给得轻。
    const wideOf = new Map(candidates.filter(r => r.wide?.length).map(r => [r.id, r.wide]));
    let byWide = new Map();
    if (queryWide.length && wideOf.size) {
        const ranked = rankByOverlap(candidates.map(r => ({ ...r, keys: [...(r.keys ?? []), ...(wideOf.get(r.id) ?? [])] })), queryWide.join(' '));
        const top = ranked[0]?.score || 1;
        byWide = new Map(ranked.map(x => [x.r.id, x.score / top]));
    }
    // sense：按意思（向量）明显对得上的，0～1（vectors.senseScores）；字面对不上的换说法靠它接住。
    const bySense = id => sense?.get(id) ?? 0;
    const relevance = new Map(candidates.map(r => [r.id, 2 * (byUser.get(r.id) ?? 0) + (byRest.get(r.id) ?? 0) + 2 * (byKeys.get(r.id) ?? 0) + WIDE_WEIGHT * (byWide.get(r.id) ?? 0) + 3 * bySense(r.id)]));
    const ranked = candidates.filter(r => relevance.get(r.id) > 0).sort((a, b) => relevance.get(b.id) - relevance.get(a.id));
    // 正冲着它说的（用户这句话直接对上）照给；否则最近几格用过的算"说过了"。
    // 一句一句算的只认每句最对得上的那条（不然一段话五六句，句句都抬出一串来）
    const direct = new Set(candidates.filter(r => (whole.get(r.id) ?? 0) >= 0.3 || leads.some(l => l.id === r.id) || (byKeys.get(r.id) ?? 0) >= 0.3 || bySense(r.id) >= 0.6).map(r => r.id));
    const isStale = id => recalled.has(id) && !direct.has(id);
    // 有向量时，按意思最对得上的几条先占位：字面打分分不清真相关和撞了词（"合成面"撞上一堆"合成肉排""合成蛋白棒"，
    // 把换了说法的"微波炉罢工"挤出去；9/29 并入质量窗后 41 句的完整流程从 31 掉到 25）。
    const senseFirst = sense?.size ? candidates.filter(r => bySense(r.id) > 0 && !isStale(r.id)).sort((a, b) => bySense(b.id) - bySense(a.id)).slice(0, SENSE_FIRST) : [];
    // 记住的一回（认过的错、对方受用的一手）：不常驻，要用的时候才想起（用户 10/5："这种事越来越多……常驻会干扰剧情，
    // 明明当前跟这个没关系，剧情硬扯上这个。不能做成需要的时候才召回吗"）。在场有那个人，而眼下对得上当时的情形——
    // 对方这句话（又不肯照他的安排）、或者他自己上一条（又放了狠话）——才给。叙事组装那条路上另由模型看像不像（pool）。
    const same = (a, b) => !!a && !!b && baseName(a) === baseName(b);
    const lessonCands = mine.filter(r => { const l = lessonOf(r); return l && same(l.who, name) && present.some(p => same(p, l.with)) && r.pos <= lastPos - LESSON_GAP; });
    let lessons = [];
    if (lessonCands.length) {
        const keyed = lessonCands.map(r => ({ ...r, keys: [...lessonOf(r).when, ...(r.keys ?? [])] }));
        const own = [...messages].reverse().find(m => m.pos > lastPos - 6 && m.text && (m.name === name || (avatar && m.speaker === avatar)))?.text ?? '';
        const hitBy = text => new Set(text?.trim() ? rankByOverlap(keyed, text).filter(x => x.keyScore > 0).map(x => x.r.id) : []);
        const byLine = hitBy(recentUser), byOwn = hitBy(own);
        // 最近几格刚想起过的，除非眼下又对上了（对方这句、或者他上一条又那样做了），不再给
        lessons = lessonCands.filter(r => (byLine.has(r.id) || byOwn.has(r.id) || bySense(r.id) >= 0.6) && (!recalled.has(r.id) || byLine.has(r.id) || byOwn.has(r.id)))
            .sort((a, b) => b.pos - a.pos).slice(0, LESSON_MAX).sort((a, b) => a.pos - b.pos);
        lessons.forEach(r => used.add(r.id));
    }
    // 明确回问优先，近文主动提到同一物件时也可用这一席。已有泛述占位时照旧保留。
    const usableAction = r => r.pos < lastPos && !r.source_unknown && !used.has(r.id) && !isStale(r.id)
        && (!knowsRecord || knowsRecord(r));
    const asked = recallDoneAction(recentUser, candidates, usableAction);
    const mention = asked ? null : recallMentionedAction(name, recent, recentUser, candidates, usableAction);
    const done = asked ?? mention;
    const take = (rows, limit) => {
        const top = rows.slice(0, limit);
        if (!done || top.includes(done.r)) return top;
        if (top.length === limit) top.splice(limit > 1 && top.at(-1) === done.summary ? limit - 2 : limit - 1, 1);
        top.push(done.r);
        return top;
    };
    // 用户那句里每一件事最对得上的那条，先占位（一件事至少想起一条）
    const leadRecs = leads.map(l => candidates.find(r => r.id === l.id)).filter(r => r && relevance.get(r.id) > 0 && !isStale(r.id) && !used.has(r.id));
    const order = [...new Set([...senseFirst, ...leadRecs, ...ranked.filter(r => !isStale(r.id))])].filter(r => !used.has(r.id));
    const hits = take(order, n(more ? MORE.recall : MAX_RECALL)).sort((a, b) => a.pos - b.pos);
    hits.forEach(r => used.add(r.id));
    // 纯程序那一格少给几条（D-100 起第一个开口的人更常拿到它，得读着顺、不像流水账）：按相关度取前 5 条；原话只给最相关的两条。
    // 不按"够不上最相关那条的几成"筛：字面打的分分不清真相关和撞了词（实测"今晚谁睡沙发"筛掉了四百条前沙发弹簧断了，
    // "排异又犯了"却留下了只沾"神经接口"的芯片）。组装那条路照旧用 hits（候选宽一点，挑由模型来）。
    const plainCount = k => Math.max(1, Math.round(k * plainScale));
    const plainOrder = plainScale === scale ? hits : take(order, plainCount(more ? MORE.recall : MAX_RECALL));
    const firsts = [...new Set([...senseFirst, ...leadRecs])].filter(r => plainOrder.includes(r));
    const byScore = [...firsts, ...plainOrder.filter(r => !firsts.includes(r)).sort((a, b) => relevance.get(b.id) - relevance.get(a.id))];
    const plainHits = take(byScore, plainCount(more ? MORE.plain : PLAIN_MAX)).sort((a, b) => a.pos - b.pos);
    const quoted = new Set(byScore.slice(0, 2).map(r => r.id));

    // 长期或永久的改变：只在和眼下有关、或他刚到场时给。每轮都给会被前台当成每轮都要处理的事
    // （实测：一条医嘱类的持续约束让角色几十轮都围着它转）。
    const lasting = mine.filter(r => r.type === '改变' && ['直到被改变', '永久'].includes(r.duration) && !used.has(r.id) && r.pos < recentFrom);
    const stateRank = r => (relevance.get(r.id) ?? 0) * 10 + (involves(r, [name, ...present]) ? 1 : 0);
    const state = [];
    for (const r of [...lasting].filter(r => (entry || relevance.get(r.id) > 0) && !isStale(r.id)).sort((a, b) => stateRank(b) - stateRank(a) || b.pos - a.pos)) {
        if (state.length >= MAX_STATE) break;
        if (state.some(s => overlapRatio(s.text, r.text) > 0.5)) continue;   // 同一件事记了两条的只给一次
        state.push(r);
    }
    state.sort((a, b) => a.pos - b.pos).forEach(r => used.add(r.id));

    // 他自己还开着的想法和答应过的事（别人的打算、名字相近的另一位的，不放这里）。
    // "想法"等到了结才关；"待办"没人去关，太久以前的（多半早办完或过期了）不再提。
    // 约定（N-268）：了结了才关；今天到时候的、过了没办的另有一块（slot 的"今天说好的"，skipOpen），这里不重复；畅想只在聊到了时想起。
    // 打算里写明只管那一时的（"等天一亮再说""今晚先……"），过了那个时候不再惦记（约定另有到期那一套）
    const openAll = mine.filter(r => ((r.type === '想法' && openIdeaIds.has(r.id) && (r.promise || !timedOut(r, today - toDay(r.pos), timeScale))) || (r.promise && openIdeaIds.has(r.id)) || (r.todo && !r.closed_by && r.type !== '想法' && !r.promise && (r.todo_kind === 'action' || (lastPos - r.pos <= TODO_WINDOW && !expiredTodo(r, today - toDay(r.pos), timeScale)))))
        && !(r.promise?.kind === '畅想' && !(relevance.get(r.id) > 0)) && !skipOpen?.has(r.id)
        && !used.has(r.id) && openForPerson(r, name, mine, messages) && !isStale(r.id));
    const open = [...openAll.filter(r => r.pos < recentFrom), ...openAll.filter(r => r.pos >= recentFrom)].slice(-MAX_OPEN).sort((a, b) => a.pos - b.pos);
    const remoteCarry = carryRemoteRecords({ old, hits, plainHits, state, open, lastPos, today, toDay, recalled, ctx: { boardAt, name } });

    // 给叙事组装的候选：相关的（再用最相关几条的检索词扩一轮，接住换了说法的）、它们前后挨着的、
    // 以及他知道的人和东西的状态变化。模型从里面挑、串成线；这里宽一点，挑由它来。
    let pool = [];
    if (wantPool && (ranked.length || mention)) {
        const seeds = ranked.slice(0, 6).flatMap(r => r.keys ?? []);
        const expand = seeds.length ? rankByOverlap(candidates, seeds.join(' ')) : [];
        const top2 = expand[0]?.score || 1;
        const more = new Map(expand.map(x => [x.r.id, x.score / top2]));
        const score = r => ((relevance.get(r.id) ?? 0) + 0.5 * (more.get(r.id) ?? 0)) * (isStale(r.id) ? 0.4 : 1);
        const picked = new Map();
        const scored = candidates.filter(r => score(r) > 0).sort((a, b) => score(b) - score(a));
        const poolLimit = more ? MORE.pool : POOL_RELEVANT;
        for (const r of (mention ? take(scored, poolLimit) : scored.slice(0, poolLimit))) picked.set(r.id, r);
        // 和用户原话字面最接近的几条也放进来：检索词对不上、只在字面沾一点的（"加热器又不转了"和"微波炉罢工"只沾"这破"），
        // 分数排不进前面，可只要在候选里，组装的模型能按意思挑出来（实测三个模型都挑中了）。
        for (const x of rankByGrams(candidates, recentUser).slice(0, POOL_LITERAL)) picked.set(x.r.id, x.r);
        const near = new Set(ranked.slice(0, 8).map(r => r.pos));
        for (const r of old) if ([...near].some(p => Math.abs(r.pos - p) <= 1)) picked.set(r.id, r);
        // "时间"记录有时带着要紧的内容（"醒来发现症状一次比一次轻"），沾边的也给。
        const times = old.filter(r => r.type === '时间');
        if (times.length) for (const x of rankByOverlap(times, [recentUser, ...recent, ...queryKeys, seeds.join(' ')].join('\n')).slice(0, 4)) picked.set(x.r.id, x.r);
        for (const r of scored.filter(r => r.type === '改变').slice(0, POOL_CHANGES)) picked.set(r.id, r);
        // 相关的几条扎堆在同一段（同一场戏）里：这段里的状态变化都给上——
        // 那场戏怎么收场的（比如"当场昏了过去"）往往不含眼下的字眼，却是这条线的一环。
        for (const [from, to] of clusters(ranked.slice(0, 12).map(r => r.pos))) {
            for (const r of candidates.filter(r => r.type === '改变' && r.pos >= from && r.pos <= to).slice(0, POOL_EPISODE)) picked.set(r.id, r);
        }
        for (const r of state) picked.set(r.id, r);
        pool = [...picked.values()].sort((a, b) => a.pos - b.pos || a.id - b.id);
    }
    // 记住的一回：在场那个人的、最近几回都放进组装的候选（标出来），像不像眼下由模型看；字面对上的那几回也在里面
    const lessonPool = wantPool ? [...new Set([...lessons, ...[...lessonCands].sort((a, b) => b.pos - a.pos).slice(0, LESSON_POOL)])] : [];
    const extraPool = wantPool ? [...lessonPool, ...remoteCarry] : [];
    if (extraPool.length) pool = [...new Map([...pool, ...extraPool].map(r => [r.id, r])).values()].sort((a, b) => a.pos - b.pos || a.id - b.id);
    const stale = new Set(pool.filter(r => isStale(r.id)).map(r => r.id));
    return { name, entry, hits, plainHits, quoted, state, open, pool, stale, when, who, relevance, direct, more, leads, lessons, lessonIds: new Set(lessonPool.map(r => r.id)) };
}

// 眼下对上了的那一回（认过的错、对方受用的一手）：只说他想起来了，怎么做由他
export const lessonLines = ({ name, lessons = [], when }) => (lessons.length
    ? [`眼下的情形，让${name}想起自己以前的一回（${personWord(name)}记得；这回怎么做由${personWord(name)}，不用特意提起）：`, ...lessons.map(r => lessonText(r, when))] : []);

// 纯程序版的一格：按时间顺序给，同一天的并成一行（读着像一段话，不像清单）；原话只挂在最相关的两条上。
export function renderPlain({ name, entry, hits, plainHits = null, quoted = null, state, open, when, historyWhen = when, who, lessons = [] }, projection = null, { cap, ids = [] } = {}) {
    const lines = [], sources = [], kept = projection && [], required = [];
    const addGroup = (block, rows, protect = false) => {
        if (!block.length) return;
        lines.push(...block);
        sources.push([], ...rows.map(r => !projection || projection.allowed.has(r) ? [r.id] : []));
        if (protect) required.push(...block.slice(1));
        if (kept) kept.push(null, ...rows.map((r, i) => projection.allowed.has(r) ? [block[0], block[i + 1]] : null));
    };
    if (entry) {
        lines.push(entry);
        sources.push([]);
        kept?.push([null, entry]);
    }
    addGroup(lessonLines({ name, lessons, when }), lessons);
    const shown = plainHits ?? hits;
    if (shown.length) {
        const head = `${name}记得的、和眼下有关的旧事：`;
        lines.push(head);
        sources.push([]);
        kept?.push(null);
        const groups = [];
        for (const r of shown) {
            const w = historyWhen(r), g = groups.at(-1);
            if (g && g.when === w) g.items.push(r); else groups.push({ when: w, items: [r] });
        }
        for (const g of groups) {
            const earlier = new Map(), approved = kept && [], lineIds = [];
            const items = g.items.map(r => {
                const owner = who(r), tail = `${owner}${!quoted || quoted.has(r.id) ? quote(r) : ''}`;
                let text = uniqueSentences(String(r.text), earlier.get(owner) ?? '');
                if (!text && tail) text = String(r.text);
                if (!text) return '';
                earlier.set(owner, `${earlier.get(owner) ?? ''}\n${text}`);
                const item = `${text.replace(/[。．.]+$/, '')}${tail}`;
                if (item && projection?.allowed.has(r)) approved.push(item);
                if (item && (!projection || projection.allowed.has(r))) lineIds.push(r.id);
                return item;
            }).filter(Boolean);
            const dateLine = items => `· ${g.when}：${items.join('；')}。`;
            if (items.length) {
                lines.push(dateLine(items));
                sources.push(lineIds);
                kept?.push(approved.length ? [head, dateLine(approved)] : null);
            }
        }
    }
    if (state.length) addGroup([`${name}知道的、一直算数的现状：`, ...state.map(r => `· ${r.text}${who(r)}（${when(r)}起）`)], state, true);
    renderOpen({ name, open, when, who }, addGroup);
    const text = finish(name, lines, undefined, index => {
        sources.splice(index, 1);
        kept?.splice(index, 1);
    }, cap, cap != null, line => required.includes(line));
    ids.push(...sources.flat());
    const arrived = projection?.arrival && text ? projection.arrival(text) : text;
    if (kept) {
        const survives = line => !projection.arrival || `\n${arrived}\n`.includes(`\n${line}\n`);
        let previous = null;
        const approved = [];
        for (const [head, line] of kept.filter((row, i) => row && (!row[0] || survives(lines[i])))) {
            if (head && head !== previous) approved.push(head);
            approved.push(head ? line : (projection.arrival?.(line) ?? line));
            previous = head;
        }
        projection.text = finish(name, approved, () => 0);
    }
    return arrived;
}

// 他问过、要过对方、还没回音的（他自己的"待办"里不是约定、不是想法的那些）单列：和他自己要办的混在"挑一件眼下就能做的"里，
// 前台会把"你自己穿还是我替你塞"这种逼人的话当成待办再逼一遍（试玩 10/3）。对方没接话也是一种回答。
export const askedOther = r => !!r.todo && !r.promise && r.type !== '想法';
const askedByOwner = (r, name) => (!r.holder_name || r.holder_name === name) && !r.promise && askedOther(r);
export function renderOpen({ name, open, when, who }, addGroup = null) {
    if (!open.length) return [];
    const line = r => `· ${r.text}${who(r)}（${when(r)}）`;
    const mine = open.filter(r => !askedByOwner(r, name)), asked = open.filter(r => askedByOwner(r, name));
    const group = (rows, head) => {
        if (!rows.length) return [];
        const block = [head, ...rows.map(line)];
        addGroup?.(block, rows);
        return block;
    };
    return [
        ...group(mine, `${name}惦记着、想办的（挑一件眼下就能做或能问的；提不提、什么时候提由${personWord(name)}）：`),
        ...group(asked, `${name}问过、要过对方，还没回音的（对方没接也是一种回答；要不要再提由${personWord(name)}，别一句句追着要）：`),
    ];
}

export function finish(name, lines, renderedLength = text => text.length, onDrop = null, cap = SOFT_CHARS, strict = false, required = () => false) {
    if (!lines.length) return '';
    const head = `以下是${name}自己知道、此刻可能用得上的事，只供参考：\n`;
    let text = head + lines.join('\n');
    const removable = l => l.startsWith('· ') && (!strict || !required(l));
    while (renderedLength(text) > cap && lines.filter(removable).length > (strict ? 0 : 1)) {
        const index = lines.findIndex(removable);
        lines.splice(index, 1);
        onDrop?.(index);
        if (strict && !lines[index]?.startsWith('· ') && /：$/.test(lines[index - 1] ?? '')) {
            lines.splice(index - 1, 1);
            onDrop?.(index - 1);
        }
        text = lines.length ? head + lines.join('\n') : '';
    }
    return text;
}

export function assembleSlot(args) {
    return renderPlain(selectMaterial(args));
}


// 旁白只按镜头所在的地方和眼前没卡的人召回旧事，避免把个人底子塞进镜头。
// when(行)→"昨天""3 天前"这类说法（行有 pos 或 from_pos）；地方的中心词取末两三字（"廖姐的便利店"看"便利店"）；
// 最近 RECENT_WINDOW 条里的不算旧事（前台自己看得见）
// 眼前没卡的人（旁白演他）：和玩家打过的交道按分量挑，钱和东西、说定的、要办的、他自己说过做过的在前（用户 10/13：
// 旁白演的那个手艺人一直没提订的那件东西用的什么料，写成了普通的——下单那天说的料子、价钱、定金都在账上，只是按"最近四条"挑，挑到的全是这两天催尺寸的话）
const FACE_MAX = 8;
const recallWeight = (r, own) => 1 + (r.money || r.type === '钱' ? 3 : 0) + (r.promise || r.todo ? 2 : 0) + (r.type === '了结' ? 2 : 0) + (own && ['说', '做'].includes(r.type) ? 1 : 0);

// 旁白演到这个人时，只从他知道的旧账里挑；心里和余波不借旁听扩大到别人。
export function faceRecall({ visible = [], name, same = (a, b) => a === b, lastPos = Infinity, max = 4 } = {}) {
    const own = r => !!r.holder_name && same(r.holder_name, name);
    const candidates = visible.filter(r => (Number(r.pos) || 0) < lastPos - RECENT_WINDOW && r.type !== '时间'
        && knowsByName(r, name, same) && (!['心里', '余波'].includes(r.type) || own(r)));
    const picked = [];
    for (const r of candidates.sort((a, b) => recallWeight(b, own(b)) - recallWeight(a, own(a)) || (Number(b.pos) || 0) - (Number(a.pos) || 0))) {
        if (picked.length >= Math.min(4, max)) break;
        if (!picked.some(p => similar(p.text, r.text) >= 0.6)) picked.push(r);
    }
    return picked;
}
export function placeRecall({ visible = [], episodes = [], board = null, faces = [], when = () => '之前', max = 4, lastPos = Infinity, userName = null } = {}) {
    const place = String(board?.camera?.place ?? '').trim();
    if (!place && !faces.some(Boolean)) return [];
    // 中心词先去掉末尾的方位词（"工作台边"取了"台边"，撞上"吧台边"；试玩 10/13），"的"打头的不要
    const base = place.replace(/(?:旁边|边上|门口|外头|里头|附近|跟前|[边前里外旁口上下内中])$/, '') || place;
    const cores = [...new Set([place, base, base.slice(-3), base.slice(-2)])].filter(w => w.length >= 2 && !w.startsWith('的'));
    const names = new Set(faces.filter(Boolean).map(String));
    const hay = row => [row?.text, row?.about, ...(Array.isArray(row?.keys) ? row.keys : [row?.keys])].filter(Boolean).join(' ');
    const atPlace = row => cores.some(w => hay(row).includes(w));
    const old = visible.filter(r => (Number(r.pos) || 0) < lastPos - RECENT_WINDOW && r.type !== '时间'
        // 玩家心里想的、已经作为消息递过来的（场记另有一块"刚收到的消息"）不在这儿重复
        && r.type !== '消息' && r.type !== '余波' && !(r.type === '心里' && userName && r.holder_name === userName));
    const pos = r => Number(r.pos) || 0;
    const by = n => r => r.holder_name === n || String(r.text ?? '').startsWith(n);
    const weight = (r, n) => recallWeight(r, by(n)(r));
    const picked = [];
    for (const n of names) {
        const mine = [];
        for (const r of old.filter(r => by(n)(r) || hay(r).includes(n)).sort((a, b) => weight(b, n) - weight(a, n) || pos(b) - pos(a))) {
            if (mine.length >= FACE_MAX) break;
            if (mine.some(p => similar(p.text, r.text) >= 0.6) || picked.includes(r)) continue;
            mine.push(r);
        }
        picked.push(...mine);
    }
    // 眼前有他演的人、和他打过交道，镜头的地方又只是叙述里随口带的一处（"工作台边""门口"，board 的 fast）：只给这个人的交道，
    // 不按地方名捞（捞来的是别处工作台上的事，试玩 10/13）；地方是正经认下的，照旧给几条，有交道时少给
    const loose = picked.length > 0 && board?.camera?.from === 'fast';
    const here = loose ? [] : old.filter(r => atPlace(r) && !picked.includes(r)).sort((a, b) => pos(b) - pos(a)).slice(0, picked.length ? Math.min(2, max) : max);
    const rows = [...picked, ...here].sort((a, b) => pos(a) - pos(b))
        .map(r => `· ${when(r)}：${String(r.text || r.about).replace(/[。．.]+$/, '')}`);
    const samePlace = e => {
        const ep = String(e?.place ?? '');
        return place && ep && (ep === place || ep.includes(place) || place.includes(ep) || cores.some(w => ep.includes(w)));
    };
    // 场次经过：这地方的，和眼前没卡的人在场的（下单那一场在他的工坊，眼下在他的门店前，地方名对不上）——头一回打交道那场和最近一场
    // 他在场的场次优先（只是被提到一句的排后）
    const withFace = e => [...names].some(n => (e?.present ?? []).includes(n));
    const mentions = e => [...names].some(n => String(e?.text ?? '').includes(n));
    const usable = e => (e.text || e.story) && (Number(e.to_pos) || 0) < lastPos - RECENT_WINDOW;
    const byPos = (a, b) => (Number(a.from_pos) || 0) - (Number(b.from_pos) || 0);
    const met = episodes.filter(e => usable(e) && (withFace(e) || (!loose && samePlace(e)))).sort(byPos);
    const eps = met.length ? met : episodes.filter(e => usable(e) && mentions(e)).sort(byPos);
    const passed = [...new Set([eps[0], eps.at(-1)].filter(Boolean))]
        .map(e => `· ${when(e)}，${samePlace(e) ? '在这儿' : `在${e.place || '别处'}`}：${e.text || e.story}`);
    return [...rows, ...passed];
}
