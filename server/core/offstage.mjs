import { personWord, renderPronouns } from './pronoun.mjs';
// 镜头外的人也在这个世界里（用户 10/8）：
// ① 别处交代了他的事（他不在场，别人——角色、旁白——说出了他这些年在哪、做了什么），那就是正史，他自己知道（"最近和某人的剧情里提到过
//    某方的行踪……应该记为正史并让该角色知道自己发生了什么，不然就会变成前者是编的，前后对不上"）。玩家说的不算（玩家可以撒谎）；
//    猜的、编的、心里想的、将来会怎样的不算。
// ② 东西、话、钱经别人的手送到不在场的人那儿（记账标的"到谁手上"），他那边就收到了：记成他碰上的一件事（matters），这几天他开口都带着
//    （"我让中介替我置办了东西送到他那去，我得主动拉他进来复述一遍……否则他可能就不知道"）。
// ③ 在场的人隔着消息、电话问不在场的人（"给某某发了条消息问……"）：后台替那个人照他知道的回一句，问和答两边都知道
//    （"我跟他撒了谎，扭曲了某人的原话，那么他其实可以自己和某人求证，并双方都对此求证过程知情"）。
// 题材无关：人名都来自名册和聊天。
import { contactChannelHint } from './arrival.mjs';
import { sameName } from './setup.mjs';
import { personOf } from './relations.mjs';
import { rankByOverlap } from './recall.mjs';
import { knowsByName, validOffstageExchange } from './records.mjs';
import { activeRoster, isCard } from '../extension/sync.mjs';
import { setupKeyOfChat } from './setup-key.mjs';
import { sameText } from '../extension/source-valid.mjs';
import { cardMeta, messageIsPerson, resolveIdentity, sameIdentity } from './cast.mjs';

const CAMERA_NAME = '旁白';
export const TOLD_LINK = '交代';   // 替他记的那条接着原来那条：原来那条删了、改了，看得见的链接跟着没了
const FACT_TYPES = new Set(['说', '做', '改变']);
const clip = (s, n) => String(s ?? '').trim().slice(0, n);
const tidy = t => String(t ?? '').trim().replace(/[。．.；;，,]+$/, '');

// 名册里有卡的人（镜头那张卡不算）
export const cardedOf = (roster = []) => roster.filter(e => isCard(e) && e.name !== CAMERA_NAME);

// "关于谁"写的是一方、一伙（不是人名）：关系表里"现在""跟着""地盘"写着它的人就是它的人
export function membersOf(rel, about, roster = []) {
    const a = String(about ?? '').trim();
    if (!rel?.人 || a.length < 2) return [];
    return rel.人.filter(p => [p.现在, p.跟着, p.地盘, ...(p.又名 ?? [])].some(f => f && String(f).includes(a))).map(p => p.名);
}

// 去掉开头的"某某说／报告／对某某说："——记成他自己的事时，谁说的他不知道，也不该知道（说的人在记录里可能用的是别名，不按名字认）
const SAID = /^[^，。：:；！？]{1,12}?(?:对[^，。：:]{1,8})?(?:说起|说|称|报告|讲|答|补充|提到|交代|透露|确认|告诉[^：:，,]{0,8})[：:，,]?\s*/;
export function ownWords(text) {
    const t = String(text ?? '');
    const out = t.replace(SAID, '');
    return out.length >= 6 && !/^[的了着地得]/.test(out) ? out : t;
}
// 看法、推断、修辞不是他的事（"以他的脾气，要是……就会……""查的是……不是找……"）：只收事情本身
const OPINION = /脾气|性子|要是[^，。]{0,14}(?:就|准|会)|准会|肯定|多半|想必|无非|其实|不过是|说白了|图的是|查的是|为的是|不是为了|不是找|心思|会不会|怕是|不管[^，。]{0,18}(?:还是|都)|在[^，。]{0,6}眼里|看来|算是|等于/;

// ① 别处交代的他自己的事。visible：这个窗口看得见的记录；since：上回看到的最大记录号；player：玩家的几个叫法；
// rel：关系表（规整过的）；roster：名册。返回要补的记录（调用方落账）。
export function offstageFacts({ visible = [], since = 0, roster = [], rel = null, player = [], userName = null } = {}) {
    // 只给不常在场的人：主要角色几乎场场都在，别人说起他的多半是看法、当面的话，记给他等于让他听见了别人背后怎么说他（用户 10/8）
    const carded = cardedOf(roster).filter(e => e.role !== '主要');
    const names = roster.map(e => e.name);
    const isPlayer = n => !!n && [userName, ...player].filter(Boolean).some(p => sameName(p, n, names));
    const out = [];
    for (const r of visible) {
        // 只收会一直算数的事本身（记账标了"长"）：他在哪、做了什么、发生在他身上的；看法、修辞、一时的小事不算
        if (!(r.id > since) || r.job_id == null || !FACT_TYPES.has(r.type) || !r.lasting || r.guess || r.fabricated || r.tense === '将来' || !r.about) continue;
        if (!r.holder_name || isPlayer(r.holder_name) || OPINION.test(r.text)) continue;
        const direct = carded.filter(e => sameName(e.name, r.about, names));
        const party = direct.length ? [] : membersOf(rel, r.about, names).map(n => carded.find(e => sameName(e.name, n, names))).filter(Boolean);
        for (const e of [...direct, ...party]) {
            if (knowsByName(r, e.name, (a, b) => sameName(a, b, names))) continue;
            // 内容里得点到他（或他那一伙）的名：关于谁填串了的不收
            const called = [e.name, ...(direct.length ? [] : [r.about]), ...(personOf(rel, e.name, names)?.又名 ?? [])].filter(Boolean);
            if (!called.some(n => String(r.text).includes(n))) continue;
            const body = tidy(ownWords(r.text));
            if (!body) continue;
            out.push({ source: r.id, fp: r.fp, type: '做', text: `${e.name}自己的事（别处交代的，${personWord(e.name)}自己知道）：${body}`.slice(0, 200), holder: e.avatar, holderName: e.name, audience: [e.name], about: e.name, keys: r.keys ?? [], links: [{ to: r.id, kind: TOLD_LINK }] });
        }
    }
    return out;
}

// ② 送到他那儿的：记成他碰上的一件事（只他知道，这几天他开口都带着，有了着落记账"了结"）
// 托人转告、带话的：话还在转告的人手上，不算送到（等转告的那条再说）
const RELAY = /转告|带话|带句话|捎句话|捎话|传话|替[^，。]{0,6}告诉|让[^，。]{0,8}告诉|帮[^，。]{0,6}问/;
// "到谁手上"那一列：原来只是名字；联系经过（T271）存成 { who, kind, knows }。
function reachesOf(value) {
    if (!value) return [];
    try {
        const contact = JSON.parse(value);
        if (contact?.who && contact.knows) return [contact, ...(contact.also ? [{ who: contact.also, kind: null }] : [])];
    } catch {}
    return [{ who: value, kind: null }];
}
export function reachDeliveries({ visible = [], since = 0, roster = [] } = {}) {
    const carded = cardedOf(roster);
    const names = roster.map(e => e.name);
    const out = [], once = new Map();   // 值：给过他这一句的那几条带联系经过的记录号
    for (const r of visible) for (const { who, kind, knows } of reachesOf(r.reach)) {
        // 没联系上、他回过话：只给他自己那边知道的那一句，不照抄原记录（原记录常带来意）
        if (!(r.id > since) || !kind && RELAY.test(r.text)) continue;
        const e = carded.find(x => sameName(x.name, who, names));
        if (!e || knowsByName(r, e.name, (a, b) => sameName(a, b, names))) continue;
        // 同一条消息、同一个人、同一类只出一条；这条记录已给过他那一句的，换个称呼也不再照抄原话给他
        const own = JSON.stringify([r.id, e.avatar]), key = kind ? JSON.stringify([r.fp, e.avatar, kind]) : own;
        if (once.has(key)) { if (kind) once.set(own, once.get(key)).get(key).push(r.id); continue; }
        const from = kind ? [r.id] : [];
        if (kind) once.set(key, from).set(own, from);
        const body = tidy(kind ? knows : r.text);
        out.push({ from, source: r.id, fp: r.fp, type: '做', text: kind ? body : `${e.name}这边收到了（送到${personWord(e.name)}那儿、带给${personWord(e.name)}的）：${body}`.slice(0, 220), holder: e.avatar, holderName: e.name, audience: [e.name], about: e.name, keys: kind ? [] : r.keys ?? [],
            // 这两类不接原记录的链接：读记录时"这件事"一类的指代会顺着链接把原记录（带来意）接在后面
            matter: { kind: kind ?? '收到', title: clip(body, 24), entry: '镜头外', who: e.name }, links: kind ? [] : [{ to: r.id, kind: TOLD_LINK }] });
    }
    return out;
}

// T273：电话按钮点了「未接通」的楼（同步带来的 missedCall 标记）
export function missedCalls(messages = []) {
    return messages.filter(m => !m.hidden && m.boardMark?.includes('missedCall')).flatMap(m => {
        let list; try { list = JSON.parse(m.boardMark).missedCall; } catch {}
        return (Array.isArray(list) ? list : []).filter(x => x?.avatar).map(x => ({ avatar: x.avatar, pos: m.pos, fp: m.fp }));
    });
}
// 由程序记给对方本人，形状和去重同总结记下的「没联系上」；挂在那一楼上，楼删了就看不见
export function recordMissedCalls(store, records, chatKey) {
    const messages = store.currentMessages(chatKey), calls = missedCalls(messages);
    if (!calls.length) return 0;
    const chat = store.requireChat(chatKey), roster = store.getCast(setupKeyOfChat(store, chat)) ?? [];
    const userName = [...messages].reverse().find(m => m.is_user)?.name ?? '玩家';
    const all = records.visible(chatKey, { all: true });
    let made = 0;
    for (const call of calls) {
        const who = roster.find(p => p.avatar === call.avatar)?.name;
        if (!who || all.some(r => sameText(r.fp, call.fp) && (r.holder === call.avatar || knowsByName(r, who)) && r.matter?.kind === '没联系上')) continue;
        const text = `${userName}给${who}打过电话，${who}没接到。`;
        records.addDerived({ storyId: chat.story_id, fp: call.fp, type: '做', text, holder: call.avatar, holderName: who, audience: [who], about: who,
            matter: { kind: '没联系上', title: text, entry: '镜头外', who } });
        made++;
    }
    return made;
}

// ④ 约定或安排牵扯到不在场的有卡人：先挑出有可能该知会的人，再让模型判哪部分会告诉他。
export function informCandidates({ visible = [], since = 0, first = false, roster = [], rel = null, player = [], userName = null } = {}) {
    const carded = cardedOf(roster);
    const names = roster.map(e => e.name);
    const isPlayer = n => !!n && [userName, ...player].filter(Boolean).some(p => sameName(p, n, names));
    const out = [], seen = new Set();
    for (const r of visible) {
        if (!first && !(r.id > since)) continue;
        // 首次回溯也只补还开着的事；已经了结或改掉的约定不再提前知会。
        if ((!r.todo && !r.promise && r.type !== '协议') || !['将来', '现在'].includes(r.tense) || r.fabricated || r.guess || r.closed_by || r.superseded_by) continue;
        for (const e of carded) {
            if (isPlayer(e.name)) continue;
            const p = personOf(rel, e.name, names);
            const called = [e.name, ...(p?.又名 ?? [])].filter(Boolean);
            const place = String(p?.地盘 ?? '').trim();
            if (!called.some(n => String(r.text ?? '').includes(n)) && !(place.length >= 2 && String(r.text ?? '').includes(place))) continue;
            const same = n => !!n && [e.name, ...(p?.又名 ?? [])].some(a => sameName(a, n, names));
            if (knowsByName(r, e.name, a => same(a))) continue;
            const key = `${r.id}:${e.name}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({ source: r.id, fp: r.fp, text: r.text, who: e.name, avatar: e.avatar, keys: r.keys ?? [], holderName: r.holder_name, audience: r.audience ?? [] });
        }
    }
    return out;
}

export const INFORM_SYSTEM = [
    '这些约定或安排牵扯到当时不在场的人。照常理，办事的人会事先让这个人知道哪些部分？只写会被告知的，例如要送来什么、什么时候、谁来、要准备什么。',
    '没听见且没人会特意告诉他的谈价、垫钱、威胁、算计，不要写。突袭、瞒着他、只是提到名字等照常理不会提前知会的，不列出。',
    '只输出 JSON 数组：[{"编号": 记录号, "谁": "名字", "知道": "一句，以这个人为主语", "谁告诉的": "名字"}]。不会知道的项不要列出。每个编号和人只写一次。'
].join('\n');
export function informPrompt(candidates = []) {
    return candidates.map(c => `【编号 ${c.source}；不在场的人 ${c.who}】当时知道的人：${[c.holderName, ...c.audience].filter(Boolean).join('、') || '未记下'}\n${c.text}`).join('\n\n');
}
export function parseInform(text, candidates = []) {
    const s = String(text ?? ''), a = s.indexOf('['), b = s.lastIndexOf(']');
    if (a < 0 || b <= a) return null;
    let rows;
    try { rows = JSON.parse(s.slice(a, b + 1)); } catch { return null; }
    if (!Array.isArray(rows)) return null;
    const out = [], seen = new Set();
    for (const row of rows) {
        if (!row || !Number.isInteger(row['编号'])) continue;
        const c = candidates.find(x => x.source === row['编号'] && x.who === row['谁']);
        if (!c) continue;
        const known = String(row['知道'] ?? '').trim(), teller = String(row['谁告诉的'] ?? '').trim();
        const key = `${c.source}:${c.who}`;
        if (known.length < 8 || known.length > 120 || !teller || teller.length > 40 || seen.has(key)) continue;
        seen.add(key);
        out.push({ source: c.source, fp: c.fp, type: '说', text: `${c.who}事先听${teller}说了：${known}`, holder: c.avatar, holderName: c.who, audience: [c.who], about: c.who, keys: c.keys, links: [{ to: c.source, kind: TOLD_LINK }] });
    }
    return out;
}

// ③ 在场的有卡的人隔着消息、电话问不在场的有卡的人。messages：最近几条（已经看过的不算）；absent(name, person)：核对已确认的目标是否缺席。
// 叙述（括号里）点了那个人的名，又写着发消息、打电话、联系、问他；他说出口的话（括号外）就是问的内容，没有就取那一段叙述
const NOT_CONTACT = /要不要|要不(?!是)|不如|还是先|打算|准备|想给|想去|改天|回头再|等会儿再|还没|没给|没有给|没打|没拨|没发|别给|不用给|先别/;
// 联系动作和对象必须在同一小句；只提名字、问在场的人那人说过什么，都不是隔空联系。
const hasContact = (block, name, asker, names) => {
    const target = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const action = new RegExp(`(?:给|向|对|跟)${target}(?:打(?:了?个?)?电话|通了?电话|发(?:了?条?|去|过去)?消息|发了?条|联系|问|求证|核实|留言|传讯|回信|转告|捎话|告诉)|(?:拨通|拨给|打给|联系|致电|去电|发给|问|求证|核实|告诉|转告|捎话|留言)${target}|(?:打(?:了?个?)?电话|发(?:了?条?)?消息)(?:给|向|对)${target}`);
    return String(block).split(/[，。；;,？！?!]/).some(part => {
        const m = action.exec(part);
        if (!m || NOT_CONTACT.test(part.slice(0, m.index + 1))) return false;
        const before = part.slice(0, m.index);
        if (/(?:你|玩家)(?:[^我他她]{0,8})$/.test(before)) return false;
        if (names.some(n => n !== asker && n !== name && before.includes(n))) return false;
        return true;
    });
};
export function askIdentityOptions(store, chat) {
    let members = null, identityChoices = {};
    try { members = JSON.parse(chat.members ?? 'null'); } catch {}
    try { identityChoices = JSON.parse(store.getMeta?.(`card_choices:${chat.key}`) ?? '{}'); } catch {}
    return { members, identityChoices };
}

export function asksAway(messages = [], { roster = [], absent = () => false, userName = null, player = [], members = null, identityChoices = {} } = {}) {
    const carded = cardedOf(activeRoster(roster, { choices: identityChoices }));
    const names = roster.map(e => e.name);
    const isPlayer = n => !!n && [userName, ...player].filter(Boolean).some(p => sameName(p, n, names));
    const targets = [...new Set(carded.map(e => e.name))].map(name => {
        const match = resolveIdentity(carded, { name }, { identityChoices });
        return match.status === 'ambiguous' && members?.length
            ? resolveIdentity(carded, { name }, { members, identityChoices }).person : match.person;
    }).filter(Boolean);
    const out = [];
    for (const m of messages) {
        if (m.is_user || !m.name || isPlayer(m.name) || m.name === CAMERA_NAME || m.speaker === 'narrator') continue;
        const speaker = m.speaker ?? m.original_avatar;
        const avatar = speaker && !speaker.startsWith('name:') ? speaker : null;
        const asker = resolveIdentity(carded, { name: m.name, avatar }).person;
        if (!asker || !messageIsPerson(m, asker, carded)) continue;
        const text = String(m.text ?? '');
        const blocks = text.match(/（[^）]*）|\([^)]*\)/g) ?? [];
        const spoken = tidy(text.replace(/（[^）]*）|\([^)]*\)/g, ' ').replace(/<#[0-9.]+#>|\([a-z ]+\)/g, ' ').replace(/\s+/g, ' '));
        for (const e of targets) {
            if (sameIdentity(e, asker, carded)) continue;
            const block = blocks.find(b => b.includes(e.name) && hasContact(b, e.name, asker.name, names));
            if (!block || !absent(e.name, e)) continue;
            const way = contactChannelHint(block, [e.name]) === '打来电话' || /电话|拨|打给|打通|致电|去电|通话|语音|扩音|免提/.test(block) ? '电话' : '消息';
            const asked = (spoken || tidy(block.slice(1, -1))).slice(0, 300);
            if (asked.length < 2) continue;
            out.push({ pos: m.pos, fp: m.fp, asker: asker.name, askerAvatar: asker.avatar, target: e.name, targetAvatar: e.avatar, way, text: asked, block: tidy(block.slice(1, -1)).slice(0, 200) });
        }
    }
    return out;
}

export function readOffstageReply(store, chat, person, roster, readLegacy) {
    if (!isCard(person) || !person.avatar || !store.getMeta) return null;
    const cardKey = `offstage_reply:${chat.key}:${person.avatar}`;
    let owner = person.avatar;
    const { value } = cardMeta(key => {
        if (key === cardKey) return store.getMeta(cardKey);
        owner = person.name;
        return readLegacy();
    }, 'offstage_reply', chat, person.name, person.avatar, roster);
    return { value, owner };
}

// 替不在场的人回一句：给他自己知道的（他名下、他在场听过的记录里和这句最沾边的），他和问的人的关系，读卡写的习惯
export const ASK_SYSTEM = [
    "一部长篇角色扮演里，有个角色这会儿不在镜头里；镜头里的另一个人隔着消息或电话问了〔当事人〕一句。你替不在镜头里的这个人回一句，像〔当事人〕本人会回的那样。",
    "只照【〔当事人〕知道的】来：知道的照实说（怎么说、说多少照〔当事人〕的性子和〔当事人〕跟问的人的关系）；不知道的就说不知道、反问或者不接；问的人说的和〔当事人〕知道的对不上，照〔当事人〕知道的说，可以指出来。别替〔当事人〕编新的事、新的人。",
    "发消息的回一两行字；电话里的回一两句话。只输出一个 JSON：{\"回\": \"〔当事人〕回的话（照〔当事人〕的口吻，第一人称）\", \"顺便\": \"〔当事人〕顺手告诉对方的一件〔当事人〕知道、对方多半想知道的事，一句；没有就空\"}",
].join('\n');
export function askPrompt({ asker, target, way, text, tie = '', profile = '', known = [], where = '' }) {
    return [
        `【不在镜头里的人】${target}${where ? `（这会儿${where}）` : ''}`,
        `【问${personWord(target)}的人】${asker}（${way === '电话' ? '打电话' : '发消息'}问的）`,
        tie ? `【${target}和${asker}】${tie}` : '',
        profile ? `【${target}的习惯】${profile.slice(0, 400)}` : '',
        '', renderPronouns("【〔当事人〕知道的】（〔当事人〕自己说过、做过、在场听过的）", { person: target }), ...(known.length ? known.map(k => `· ${k}`) : ['（没有记下的）']),
        '', `【${asker}问的】`, text,
    ].filter(l => l !== '').join('\n');
}
export function parseAsk(text) {
    const s = String(text ?? '');
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try {
        const v = JSON.parse(s.slice(a, b + 1));
        const reply = clip(v['回'], 400), aside = clip(v['顺便'], 200);
        return reply ? { reply, aside } : null;
    } catch { return null; }
}
// 他知道的里和这句最沾边的几条（按字面、检索词），加上最近的几条
export function knownFor(visible, { knows, text, when = () => '', max = 10 }) {
    if (typeof knows !== 'function') return [];
    const mine = visible.filter(r => !['时间', '了结'].includes(r.type) && knows(r)?.allow === true).map(r => ({ ...r, quotes: r.quotes ?? [], keys: r.keys ?? [] }));
    const hit = rankByOverlap(mine, text).filter(x => x.score > 0).slice(0, max).map(x => x.r);
    const recent = mine.slice(-4);
    return [...new Set([...hit, ...recent])].sort((a, b) => a.pos - b.pos).map(r => `${when(r)}${when(r) ? '：' : ''}${r.text}`);
}

// 问和答记成两条（挂在问的那条消息上）：问的人、被问的人都知道
export function exchangeRecords({ ask, reply, aside = '' }) {
    const { askerAvatar, targetAvatar, way } = ask;
    const offstageExchange = { askerAvatar, targetAvatar, way };
    const evidence = validOffstageExchange(offstageExchange) ? { known: [{ offstageExchange }] } : {};
    const q = { fp: ask.fp, type: '说', text: `${ask.asker}（${way}）问${ask.target}：${ask.text}`.slice(0, 200), holder: askerAvatar, holderName: ask.asker, audience: [ask.asker, ask.target], about: ask.target, keys: [], ...evidence };
    const a = { fp: ask.fp, type: '说', text: `${ask.target}（${way}）回${ask.asker}：${reply}${aside ? `；顺便说：${aside}` : ''}`.slice(0, 200), holder: targetAvatar, holderName: ask.target, audience: [ask.target, ask.asker], about: null, keys: [], ...evidence };
    return [q, a];
}

// 问的人下一回开口时那一行（只给一回；他那条删了就没有）
export function replyLines(r, { name }) {
    if (!r?.reply || !r?.target) return [];
    return [`（${r.target}回了${name}${r.way === '电话' ? '电话里' : '发过去的消息'}问的${r.question ? `「${tidy(r.question).slice(0, 100)}」` : '那句'}：「${tidy(r.reply)}」${r.aside ? `，顺便说：${tidy(r.aside)}` : ''}——这段来往只有${name}和${r.target}知道；信不信、提不提、怎么用由${name}。）`];
}

