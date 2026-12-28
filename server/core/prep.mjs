// 规划前备料（D-109 第 3 步，N-227）：写规划的模型（Opus／Fable）一次读不了太多、读多了贵；Gemini 读得多又便宜。
// 每次叫规划之前，先让 Gemini 把整张卡、关系表、开局单、账本里记下的事、最近的原文、素材资料、最近冒过的兴头读一遍，
// 交回背景、带编号的候选资料（在已有依据上提出新设想，写明怎样来到玩家面前）和点名的储备剧情线，附在给规划者的简报里。

import { pickChunks } from './advisor.mjs';
import { REASONS, PERSONA_MAX, clipSentences, looseJson } from './planner.mjs';
import { reserveRows } from './setup.mjs';

export const PREP_SYSTEM = [
    '你在给一部长篇角色扮演的规划者备料。规划者待会儿要规划这一局接下来的一个阶段；它读不了太多东西，你读得多，替它把用得上的挑出来。',
    '下面是这一局的玩家人设、选题依据、全部在用人物的摘要、角色卡、人物关系、开局单和储备剧情线、账本里记下的事、最近的原文，有的话还有素材资料和最近看场面冒出来的兴头；玩家人设里没写谁知道的内容，按只有玩家角色自己知道处理。',
    '你要交的不是资料摘要。摘要规划者自己能看；它缺的是接下来可以发生什么新的事。读完以后想一想：谁手上可能冒出一件新事，哪两样原本不相干的东西能接到一起。',
    '只输出一个 JSON，不要别的话。格式：{"背景":"…","候选":[{"人物":["…"],"依据":"…","出处":"…","设想":"…","经过":"…"}],"点名":[{"编号":1,"理由":"…"}]}',
    '背景：各人眼下的处境和自己的打算、没收尾的旧事、附近用得上的人和地方。一千五百字以内；不是人人都知道的，注明谁知道。',
    '候选：至多八条，每条是一个新的机会、麻烦、邀约或变化。',
    '人物：用到的人，名册和关系表里有的照那里的写法。',
    '依据：已经有的东西——人、经历或素材里的事，一百字以内；用到不是人人知道的事，写明谁知道。出处写卡、账本、原文、关系表、开局单、人设或资料的文件名；凭自己的记忆写的，写“凭记忆”。',
    '设想：这次新添了什么，一百五十字以内。把素材里的事交给某个人去办，把两项依据接起来，让一个人的打算撞上另一件事，都算新的；把依据换个说法再讲一遍不算。写完回头看：这一格如果规划者照着依据自己就读得出来，就换一条。',
    '经过：这件事怎样来到玩家面前，一百五十字以内——谁先行动、凭什么一步步得知、最后怎样与玩家接触。多想想还没进过场的人：凭自己的职业或处境，什么事会把人带过来。',
    '不必条条围着冲突。有人想做一顿饭、想淘一样东西、想约个伴，同样是好候选。',
    '分寸：玩家角色的过往只用材料里写过的；素材里的事没写玩家角色参与，就不是玩家角色的经历。只有某个人自己知道、外面没留痕迹的事，别人查不到，玩家角色的也一样。证人的说法、人物的推断，照“听说”“猜是”来写，不写成已经确认。备选的事要和已有事实相容。玩家若还没行动，就写现实里已有的机会和所需条件。只写备料。',
    '点名：储备剧情线里哪条和眼下的人或事接得上，写它前面的编号和一句理由，最接得上的排前面；必用的接得上时优先，终局专用的不点；没有就给空数组。',
    '样例（只看写法，题材和人物以这一局为准）：',
    '{"背景":"角色甲在地点乙开修理铺，手头紧，想把后间租出去。角色丙在仓库当班，丢过一批登记在册的零件，还没赔清。","候选":[{"人物":["角色甲","角色丙"],"依据":"角色甲常收旧机器来修；地点乙的仓库丢过一批有编号的零件；玩家角色在铺子里碰见过一个送修的生客。","出处":"卡：角色甲；资料：仓库.md；账本","设想":"那个生客送来的机器里装着丢失零件中的一件。正背着赔偿的角色丙认定经手的人知道其余零件的去向。","经过":"角色丙在旧货摊打听到同批编号的零件进过修理铺，上门查问；角色甲说不清生客的样子，想起玩家角色当时在场，带着角色丙来问。"}],"点名":[]}',
].join('\n');

const cut = (s, n) => String(s ?? '').slice(0, n);
const fill = (items, budget) => {
    const out = [];
    let used = 0;
    for (const x of items) { if (used + x.length > budget) break; out.push(x); used += x.length; }
    return out;
};

// 各块的上限（字）。cards＝全部在用人物的摘要和完整资料合计；library 按写进提示词的样子计长。
export const PREP_BUDGET = { cards: 60000, relations: 15000, setup: 20000, story: 60000, scene: 20000, library: 200000, basis: 12000 };

const libraryEntry = c => `—— ${c.source}｜${c.title}\n${c.text}`;
const librarySize = c => libraryEntry(c).length + 1;   // 连换行

// 素材包取材：放得下就整包（次序照读入的）；放不下按选题依据排序取，余额按原次序补没有匹配词的，放不下的整段跳过。
export function prepLibrary(chunks, query) {
    const budget = PREP_BUDGET.library;
    if (chunks.reduce((n, c) => n + librarySize(c), 0) <= budget) return { chunks, over: false, skipped: 0 };
    const picked = pickChunks(chunks, query, { budget, size: librarySize });
    const taken = new Set(picked);
    let used = picked.reduce((n, c) => n + librarySize(c), 0);
    for (const c of chunks) if (!taken.has(c) && used + librarySize(c) <= budget) { picked.push(c); taken.add(c); used += librarySize(c); }
    return { chunks: picked, over: true, skipped: chunks.length - picked.length };
}

const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const facts = p => [p.now && oneLine(clipSentences(p.now, 200)), p.hook && `钩子：${oneLine(clipSentences(p.hook, 200))}`, p.when && `出场条件：${oneLine(clipSentences(p.when, 200))}`].filter(Boolean).join('；');
const personHead = p => `${p.name}（${p.role}）`;
const summaryLine = p => `· ${personHead(p)}${facts(p) ? `：${facts(p)}` : ''}`;

// 几份记录合成一条的事：只写每一份都知道的人；有一份找不到就不猜。
export function sharedNote(rows) {
    if (!rows.length || !rows.every(Boolean)) return '（知情人未明）';
    const sets = rows.map(r => new Set([r.holder_name, ...(r.audience ?? [])].filter(Boolean)));
    const all = [...sets[0]].filter(n => sets.every(x => x.has(n)));
    return all.length ? `（可知：${all.join('、')}）` : '（知情人未明）';
}

// 只在备料这一侧补的原因说明（共用的 REASONS 进规划简报，不动）
const PREP_REASONS = { reroll: '玩家对上一份规划不满意，要换个思路，别只换说法。' };

// 前两份规划对候选资料的回答（WZ06）：past 早的在前，每份一组；超过上限先省更早那一份，再从末尾省行。
const PAST_MAX = 3000;
function pastBlock(past = []) {
    const head = '前两份规划对候选资料的回答（供参考，早的在前；用过但玩家一直没遇到的，可以换个方式再提）：';
    const group = rows => rows.map(r => `· ${oneLine(r.设想)}｜${r.处理 ? `${r.处理}${r.处理 === '不用' ? '' : r.是否落实 ? '，已落实' : '，采用未落实'}` : '没有回答'}${r.说明 ? `｜${oneLine(r.说明)}` : ''}`);
    let groups = past.filter(rows => rows.length).map(group);
    const text = () => [head, ...groups.flat()].join('\n');
    while (groups.length > 1 && text().length > PAST_MAX) groups = groups.slice(1);
    if (!groups.length) return [];
    return fill(text().split('\n').map(l => `${l}\n`), PAST_MAX).map(l => l.slice(0, -1));
}

// 选题依据。超长时先把兴趣习惯截短，还超再从末尾整行省人物行（onDrop 收省掉的行数）。exclusions：当检索查询用时不带“不得选用”的姓名。
export function prepBasisText(b, { exclusions = true, onDrop = null } = {}) {
    if (!b) return '';
    const list = (title, rows) => (rows?.length ? [title, ...rows] : []);
    const render = likes => [
        ...(b.reason ? [`本次规划的原因：${PREP_REASONS[b.reason] ?? REASONS[b.reason] ?? b.reason}`] : []),
        ...(b.verdict ? [`判断依据：${oneLine(b.verdict)}${b.thread ? `（对得上开局单的储备线「${b.thread}」）` : ''}`] : []),
        ...list('玩家给规划留的话：', b.notes?.map(n => `· /${n.kind} ${oneLine(n.text)}`)),
        ...(exclusions && b.foreign?.length ? [`不属于本局、不得选用：${b.foreign.join('、')}`] : []),
        ...(b.place ? [`当前地点：${oneLine(b.place)}`] : []),
        ...(b.categories?.length ? [`开局单类别：${b.categories.join('、')}`] : []),
        ...(b.lines?.length ? [`在用的剧情线：${b.lines.join('、')}`] : []),
        ...(b.reserves?.length ? [`储备剧情线（全文见下面另列的一块）：${b.reserves.join('、')}`] : []),
        ...pastBlock(b.past),
        ...list('上一份规划写的愿望和打算：', b.wishes?.map(w => `· ${w.name}：${oneLine(w.text)}`)),
        ...list('主角团的地盘和本事：', b.crew?.map(c => `· ${c.name}：${[c.turf && `地盘：${oneLine(c.turf)}`, c.skill && `本事：${oneLine(c.skill)}`].filter(Boolean).join('；')}`)),
        ...list('未了结的事：', b.open?.map(t => `· ${oneLine(t.text).slice(0, 200)}${t.note}`)),
        ...list('在场、主要、常联系的人：', b.close?.map(p => {
            const liked = likes ? oneLine(p.likes).slice(0, likes) : '';
            return `· ${p.name}（${p.here ? '在场，' : ''}${p.role}）${[p.hook && `钩子：${oneLine(p.hook)}`, liked && `兴趣和习惯：${liked}`].filter(Boolean).map((x, i) => `${i ? '；' : '：'}${x}`).join('')}`;
        })),
        ...(b.never ?? []).map(p => `· 还没进过场：${summaryLine(p).slice(2)}`),
    ];
    let lines = [];
    for (const likes of [220, 80, 30, 0]) {
        lines = render(likes);
        if (lines.join('\n').length + 8 <= PREP_BUDGET.basis) break;
    }
    const kept = fill(lines.map(l => `${l}\n`), PREP_BUDGET.basis - 8);
    if (kept.length < lines.length) onDrop?.(lines.length - kept.length);
    return kept.join('').trimEnd();
}

function personaBlock(p, userName) {
    const name = String(p?.name ?? '').trim();
    const raw = String(p?.text ?? '').replace(/\{\{user\}\}/gi, name || userName).replace(/\r/g, '').replace(/\n\s*\n/g, '\n').trim();
    if (!raw) return [];
    return ['', '【玩家的角色】（玩家卡里的原文；没写明谁知道的内容，按只有玩家角色自己知道处理）', ...(name ? [`名字：${name}`] : []), clipSentences(raw, PERSONA_MAX)];
}

export function prepPrompt({ userName = '玩家', persona = null, basis = null, people = [], cards = [], relations = '', setup = '', reserve = '', story = [], scene = [], library = [], impulses = [] }) {
    const summaries = people.map(summaryLine);
    const room = PREP_BUDGET.cards - summaries.reduce((n, x) => n + x.length + 1, 0);
    const full = fill(cards.map(c => `—— ${c.name}（${c.role}）\n${c.text}\n`), room).map(x => x.slice(0, -1));
    const basisBody = prepBasisText(basis);
    return [
        `【玩家】${userName}`,
        ...personaBlock(persona, userName),
        ...(basisBody ? ['', '【选题依据】', basisBody] : []),
        ...(summaries.length ? ['', '【全部在用人物】', ...summaries] : []),
        '', '【角色卡】', ...(full.length ? full : ['（没有）']),
        ...(relations ? ['', '【人物关系】', cut(relations, PREP_BUDGET.relations)] : []),
        ...(setup ? ['', '【开局单】', cut(setup, PREP_BUDGET.setup)] : []),
        ...(reserve ? ['', '【储备剧情线】', reserve] : []),
        '', '【账本里记下的事】（新的在前）', ...(story.length ? fill(story, PREP_BUDGET.story) : ['（还没有）']),
        '', '【最近的原文】', ...(scene.length ? scene.slice(-Math.max(1, fill([...scene].reverse(), PREP_BUDGET.scene).length)) : ['（没有）']),
        ...(library.length ? ['', '【素材资料】', ...library.map(libraryEntry)] : []),
        ...(impulses.length ? ['', '【最近看场面冒出来的兴头】', ...impulses.map(i => `· ${i.kind}：${i.who}——${i.what}`)] : []),
    ].join('\n');
}

// 备料交回的东西 → 存进 plan_prep 的字符串。读得成结构就存结构（点名的编号换成那一条的名称和内容），读不成就当背景原文。
const CELL = { 依据: 100, 设想: 150, 经过: 150, 出处: 80 };
const BACKGROUND_MAX = 1500, IDEA_MAX = 8, RAW_MAX = 3000;
// 备料模型常见的小毛病：字符串里直接换行、末尾多一个逗号、结尾漏右括号。只在备料这一侧修（规划回包的解析不动）。
// 返回 { body, stack, ends }：stack＝还没合上的括号，ends＝每合上一层时的位置和那时还开着的括号。
function tidyJson(s) {
    let body = '', quoted = false;
    const stack = [], ends = [];
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quoted) {
            if (c === '\\') { body += c + (s[i + 1] ?? ''); i++; continue; }
            if (c === '\n' || c === '\r' || c === '\t') { body += { '\n': '\\n', '\r': '', '\t': ' ' }[c]; continue; }
            // 引号后面跟的是 : , } ] 或到头了，才算字符串结束（正文里的半角引号照留给 looseJson 修）
            if (c === '"' && /^\s*(?:[:,}\]]|```|$)/.test(s.slice(i + 1))) quoted = false;
        } else if (c === '"') quoted = true;
        else if (c === '{' || c === '[') stack.push(c === '{' ? '}' : ']');
        else if (c === '}' || c === ']') {
            body = body.replace(/,\s*$/, '');
            stack.pop();
            body += c;
            ends.push({ at: body.length, stack: [...stack] });
            if (!stack.length) break;   // 最外层合上了，后面的话不要
            continue;
        }
        body += c;
    }
    return { body, stack, ends, quoted };
}
const known = v => !!v && typeof v === 'object' && !Array.isArray(v) && ['背景', '候选', '点名'].some(k => k in v);
// 最外层对象里，或最外层对象的某个数组里（两条之间）
const between = stack => stack.length === 1 || stack.length === 2 && stack[1] === ']';
const closeJson = (body, stack) => looseJson(body.replace(/\s*```\s*$/, '').replace(/,\s*$/, '') + [...stack].reverse().join(''));
// 回 { value, broken }。broken：写到一半断掉、丢了最后那一条
function readJson(text) {
    const s = String(text ?? '');
    for (const { index } of [...s.matchAll(/\{/g)].slice(0, 12)) {
        const t = tidyJson(s.slice(index));
        if (!t.stack.length) { const v = looseJson(t.body); if (known(v)) return { value: v }; continue; }
        // 没合上。停在两条之间或两格之间的，只差右括号，直接补；停在某一条中间的，退到最后一个写完整的地方
        const open = t.body.replace(/\s*```[^"{}\[\]]*$/, '');
        if (!t.quoted && between(t.stack) && (t.stack.length > 1 ? /[}\]]\s*,?\s*$/ : /[}\]"\d]\s*$/).test(open)) {
            const v = closeJson(open, t.stack);
            if (known(v)) return { value: v };
        }
        for (const { at, stack } of t.ends.filter(e => between(e.stack)).reverse()) {
            const v = closeJson(t.body.slice(0, at), stack);
            if (known(v)) return { value: v, broken: /[^\s,\]}`]/.test(t.body.slice(at)) };
        }
    }
    return null;
}
export function prepResult(text, { reserves = [], log = () => {} } = {}) {
    const read = readJson(text);
    if (!read) {
        const body = prepMemoText(text);
        if (body) log(`备料读不成结构，原文当背景用${String(text).trim().length > RAW_MAX ? `，超过 ${RAW_MAX} 字的部分略去` : ''}`);
        return body;
    }
    const raw = read.value;
    if (read.broken) log('备料写到一半断掉，断掉那一条不收');
    let clipped = 0, missing = 0, odd = 0;
    // 一格文字：文字、数字照用；文字数组用“；”连；别的丢掉并记数
    const cellText = v => {
        if (Array.isArray(v)) return v.map(cellText).filter(Boolean).join('；');
        if (typeof v === 'string' || typeof v === 'number') return String(v).trim();
        if (v != null) odd++;
        return '';
    };
    const rows = v => [v].flat().filter(x => x != null);
    const names = v => rows(v).flatMap(x => {
        const name = typeof x === 'string' ? x : x?.名 ?? x?.姓名 ?? x?.名字 ?? x?.name;
        if (typeof name !== 'string') { odd++; return []; }
        return name.split(/[、，,/]/).map(n => n.trim()).filter(Boolean);
    });
    const clip = (s, max) => { const out = clipSentences(s, max); if (out.length < s.length) clipped++; return out; };
    const background = clip(cellText(raw.背景), BACKGROUND_MAX);
    const ideas = rows(raw.候选).map(c => ({ 人物: names(c?.人物), ...Object.fromEntries(Object.keys(CELL).map(k => [k, cellText(c?.[k])])) }))
        .filter(c => {
            const ok = ['依据', '设想', '经过'].every(k => c[k]);
            if (!ok) missing++;
            return ok;
        });
    const 候选 = ideas.slice(0, IDEA_MAX).map(c => ({ 人物: c.人物, ...Object.fromEntries(Object.entries(CELL).map(([k, max]) => [k, oneLine(clip(c[k], max))])) }));
    const 点名 = [], seen = new Set();
    for (const p of rows(raw.点名)) {
        const n = Number(p?.编号), x = Number.isInteger(n) ? reserves[n - 1] : null;
        if (!x) log(`点名忽略：编号不存在（${oneLine(p?.编号)}）`);
        else if (x.终局) log(`点名忽略：第 ${n} 条是终局专用`);
        else if (!seen.has(n)) { seen.add(n); 点名.push({ 名: x.名 ?? '', 内容: x.内容 ?? '', 理由: oneLine(clip(cellText(p.理由), CELL.经过)), 全文: reserveRows([x])[0].replace(/^1\. /, '') }); }
    }
    if (odd) log(`备料类型不对丢掉 ${odd} 项`);
    if (missing) log(`备料候选缺格不收 ${missing} 条`);
    if (ideas.length > IDEA_MAX) log(`备料候选超过 ${IDEA_MAX} 条，略去 ${ideas.length - IDEA_MAX} 条`);
    if (clipped) log(`备料超长截短 ${clipped} 格`);
    if (!background && !候选.length && !点名.length) { log('备料什么也没交，这次不带'); return null; }
    return JSON.stringify({ 备料: 1, 背景: background, 候选, 点名 });
}

export function prepMemoText(text) {
    const body = String(text ?? '').replace(/^\s*```[a-z]*\s*|\s*```\s*$/g, '').trim();
    return body ? `【Gemini 备料】（规划前读了整张卡、账本、原文、资料挑出来的候选，标了出处；不是事实，用不用由你定）\n${body.slice(0, RAW_MAX)}` : null;
}
