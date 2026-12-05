import { timeTag } from './timeline.mjs';
import { personWord, renderPronouns } from './pronoun.mjs';
import { messageIn } from '../extension/source-valid.mjs';
// 时间结算只理材料和结果；落账由 main 挂到消息指纹上。
export const SETTLE_SYSTEM = [
    '一部长篇角色扮演里，有个有卡的人在外头，过了一段时间（几个时段或几天）。你替后台做一次时间结算，记下〔当事人〕这段时间办到哪儿了，给〔当事人〕自己心里有数。',
    '照〔当事人〕走时说要办的事、〔当事人〕的兴趣和习惯、〔当事人〕和玩家的关系、〔当事人〕等着的回音来写。只处理输入里列的事，事名照输入原文；过去没多久就只写这点时间能办到的。别编大事、别编新的人和东西。',
    '没回音多久算久，看这个人和事的轻重，不按固定天数。再联系、上门、放下、还等都可以；放下也要有一句〔当事人〕怎么想，再联系的内容要像〔当事人〕这个人会说的。',
    '〔当事人〕找过玩家、玩家一直没接的（【〔当事人〕找过玩家、还没人接】）也算等回音：照〔当事人〕这个人、你们的关系、事情急不急定——再发一条、改打电话、直接找上门、先放下、还等；连着几回没人接，会更急，也可能冷下来。找上门就在"联系"里写上门、〔当事人〕到了那儿什么样。',
    '〔当事人〕和别人约好、还没办的事（【〔当事人〕和别人约好、还没办的】）：要是〔当事人〕找过去的那个地方，约〔当事人〕的那人此刻正好也在（看【玩家此刻】和【别的人此刻在哪】），可以顺便把那件事提前到眼下办——在"顺带"里写；不顺理成章就别提前，"顺带"留空。',
    '联系写〔当事人〕想发的那条、想说的那句；上门写〔当事人〕到了门口什么样。这只是〔当事人〕的打算，还没递给对方，不当成对方已经收到。住处只在真换了时写新住处，心里只写这段时间多出的一层，没有就留空；写〔当事人〕怎么看玩家的角色，照平辈同伴写（照关系表和聊天里两人实际的样子），别写成居高临下地看〔玩家〕——小丫头、看〔玩家〕站不站得稳、等着看〔玩家〕出丑这类。',
    '〔当事人〕自己惦记的事（【〔当事人〕自己惦记的事】，〔当事人〕这阵子自己想办成的、下一步要去做的）：这段时间〔当事人〕会照着去办——在"打算"里写〔当事人〕办到了哪：办了、没办成、碰了钉子，一句，按〔当事人〕的本事和这点时间写，别一步办成大事、别编新的人和东西。要当着玩家的面才发生的（约〔玩家〕、带〔玩家〕去、上门找〔玩家〕、在〔玩家〕会去的地方碰上、当着〔玩家〕做的事）不在这里办，只写〔当事人〕为此做了什么准备（报了名、打听到了、备好了东西、到了附近）。没有这一块，"打算"留空。',
    '只输出一个 JSON：{"办到哪儿":[{"事":"照输入的原文","结果":"办了|没办成|还在办","怎么回事":"一句"}],"打算":{"结果":"办了|没办成|碰了钉子","怎么回事":"一句；没有【〔当事人〕自己惦记的事】就空着"},"等回音":[{"事":"照输入的原文","〔当事人〕":"再联系|上门|放下|还等","怎么回事":"一句"}],"联系":{"方式":"消息|电话|上门|不","说什么":"一句，〔当事人〕要发的那条、要说的那句；上门就写〔当事人〕到了门口什么样"},"顺带":{"约定":"照输入原文，提前的那件；不提前就空着","露面":"〔当事人〕到了以后约〔当事人〕的那人那边看得见的头一下，一两句","应答":"两人接着怎么谈、谈到什么份上，一两句"},"住处":"换了住处就写新住处，没换留空","心里":"这段时间〔当事人〕心里多了一层什么，一句；没有留空"}',
].join('\n');

// unanswered：〔当事人〕找过玩家、玩家一直没接的（waiting.mjs），也算进等回音；promises：〔当事人〕和别人约好、还没办的；here：玩家此刻在哪、身边有谁；around：别的有卡的人此刻在哪
// own：〔当事人〕是主角团的人，最新一份规划里写的〔当事人〕自己的打算 { want: 想干, next: 下一步 }（用户 10/12，N-363：角色没有自己的驱动，和没后台时一样——
// 不在场时按〔当事人〕的打算往前推一步，〔当事人〕下次露面带着结果来）
export function settlementTimes(tl, { departure = null, previous = null } = {}) {
    const end = tl.today;
    const crossed = tl.rows.filter(r => r.crossed).at(-1);
    const from = Number.isFinite(previous?.day) ? previous.day : crossed ? tl.dayOf(crossed.pos - 1) : tl.rows[0]?.day;
    const tag = day => timeTag(day, { start: tl.start, today: end, timeScale: tl.scale });
    const world = Number.isFinite(from) ? { from, to: end, span: end - from,
        text: `${tag(from)}至${tag(end)}，共${tl.scale.span(Math.max(0, end - from))}（已确认）` } : null;
    const row = departure == null ? null : tl.rows.filter(r => r.pos < departure).at(-1) ?? tl.rows.find(r => r.pos === departure);
    return { world, departureDay: row?.day ?? null, away: row ? `从${tag(row.day)}至${tag(end)}，共${tl.scale.span(Math.max(0, end - row.day))}` : '离开起点不明，离开多久未确认' };
}
// 门上长期没人时的兜底（T149b）：玩家每说一句算一轮，从头一回看到"门上没人到时候"那条起数；
// 有人到点（门上有到时候的、有候着的叩门）就清零；数够 turns 轮就该跑一次。上一回兜底挂在哪条上（runs），那条删了冷却跟着撤。
// turns、cooldown 由调用方从配置给（core/config.mjs auto.fallbackTurns／fallbackCooldown）；没给就不跑
const liveMark = (mark, messages) => !!mark && !!messageIn(messages, mark);   // 结算标记挂版原字（主件 text）
const userSince = (messages, pos, inclusive) => messages.filter(m => m.is_user && (inclusive ? m.pos >= pos : m.pos > pos)).length;
export function fallbackStep(prev = {}, { messages = [], ready = false, turns = null } = {}) {
    const n = Number(turns) > 0 ? Number(turns) : Infinity;
    const last = messages.at(-1);
    const runs = Object.fromEntries(Object.entries(prev?.runs ?? {}).filter(([, m]) => liveMark(m, messages)));
    if (!last || ready) return { next: { from: null, runs }, due: false, count: 0 };
    const from = liveMark(prev?.from, messages) ? prev.from : { pos: last.pos, fp: last.fp };
    const count = userSince(messages, from.pos, true);
    return { next: { from, runs }, due: count >= n, count };
}
// 同一人兜底过以后，玩家还没说够 cooldown 句：先不再替他兜
export const fallbackCooling = (run, messages = [], cooldown = 0) => liveMark(run, messages) && userSince(messages, run.pos, false) < (Number(cooldown) > 0 ? Number(cooldown) : 0);
// 末楼时间没确认时往回找最近一条时间已确认的（T149b）。messages：当前稿本（按楼序）；confirmed(前缀)→这段前缀末楼的时间确认了没有；
// back：至多往回退几条。返回能用的前缀长度：末楼本身已确认就是 messages.length；退 back 条内都没有确认的返回 0（不跑）
export function confirmedPrefix(messages = [], confirmed = () => false, back = 0) {
    for (let k = messages.length; k > 0 && messages.length - k <= back; k--) if (confirmed(messages.slice(0, k))) return k;
    return 0;
}

export function settlePrompt({ who, userName = '玩家', span = '', worldTime = null, leaving = '', errands = [], waits = [], profile = '', tie = '', place = '', unanswered = [], promises = [], here = '', around = [], own = null, quiet = null }) {
    const mine = own && (own.want || own.next) ? [renderPronouns("【〔当事人〕自己惦记的事】（这阵子〔当事人〕自己想办成的、下一步要去做的；这段时间〔当事人〕会照着去办，写进\"打算\"）", { person: who }), ...(own.want ? [`· 想办成：${own.want}`] : []), ...(own.next ? [`· 下一步：${own.next}`] : [])] : [];
    return [
        `【在外头的人】${who}`,
        `【玩家角色】${userName}`,
        `【过了多久】${span || '不清楚过了多久'}`,
        `【已确认世界时间区间】${worldTime?.text ?? '区间未确认'}`,
        leaving ? `【${personWord(who)}走前那两条】${leaving}` : '',
        profile ? `【${personWord(who)}的兴趣和习惯】${profile}` : '',
        tie ? `【${personWord(who)}和${userName}】${tie}` : '',
        place ? `【${personWord(who)}在哪】${place}` : '',
        '【去办（事账原文）】',
        ...errands.map(e => `· ${e.text ?? e}（${e.status ?? '排着'}）`),
        '【等回音（事账原文）】',
        ...waits.map(w => `· ${w.text}（等${(w.with ?? []).join('、') || '对方'}；${w.elapsed || w.why || '等了多久不清楚'}）`),
        ...mine,
        ...(quiet ? [`【${personWord(who)}有一阵没和${userName}照面了】（${quiet.turns ? `${userName}那边又过了 ${quiet.turns} 句` : '有一阵了'}）照${personWord(who)}自己这阵子的处境、和${userName}的关系定：找不找${userName}、怎么找（发消息、打电话、上门），或者先不找——写进"联系"，不找就写"不"`] : []),
        ...(unanswered.length ? [`【${personWord(who)}找过${userName}、还没人接】（也写进"等回音"，事名照这里的原文）`, ...unanswered.map(u => `· ${u.text}（${u.elapsed}；这是第 ${u.n} 回没人接）`)] : []),
        ...(promises.length ? [renderPronouns("【〔当事人〕和别人约好、还没办的】", { person: who }), ...promises.map(p => `· ${p}`)] : []),
        ...(here ? [`【${userName}此刻】${here}（${personWord(who)}不一定知道：找上门得是${personWord(who)}找得到的地方——${personWord(who)}知道${userName}去了哪儿、或者问得到；不知道就别写${personWord(who)}直接找到那儿）`] : []),
        ...(around.length ? ['【别的人此刻在哪】', ...around.map(a => `· ${a}`)] : []),
    ].filter(Boolean).join('\n');
}

export function parseSettle(text) {
    const s = String(text ?? '');
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try {
        const v = JSON.parse(s.slice(a, b + 1));
        const str = (x, n = 200) => typeof x === 'string' ? x.trim().slice(0, n) : '';
        const rows = (xs, field, allowed) => (Array.isArray(xs) ? xs : []).filter(x => x && str(x.事) && allowed.includes(x[field])).map(x => ({ text: str(x.事, 1000), result: x[field], note: str(x.怎么回事) }));
        return {
            errands: rows(v.办到哪儿, '结果', ['办了', '没办成', '还在办']),
            waits: rows(v.等回音, '他', ['再联系', '上门', '放下', '还等']),
            contact: { way: ['消息', '电话', '上门', '不'].includes(v.联系?.方式) ? v.联系.方式 : '不', text: str(v.联系?.说什么) },
            // 顺带（用户 10/9）：他找上门的那地方约他的人正好在，顺便把约好的那件提前到眼下
            pull: str(v.顺带?.约定, 300) ? { promise: str(v.顺带.约定, 300), surface: str(v.顺带.露面, 300), respond: str(v.顺带.应答, 300) } : null,
            // 他按自己的打算办到哪（主角团的人，见 settlePrompt 的 own）
            own: ['办了', '没办成', '碰了钉子'].includes(v.打算?.结果) ? { result: v.打算.结果, note: str(v.打算?.怎么回事) } : null,
            home: str(v.住处, 60),
            mind: str(v.心里),
        };
    } catch { return null; }
}
