import { createHash } from 'node:crypto';
import { actualMenuRecord, currentMenuRecords, menuBoundaryEvidence, menuEvidenceVersion, menuRecordVersion, quotedMenuRecord } from './menu-evidence.mjs';
import { locateNoticeFloor, noticeFloor } from './notice-source.mjs';
import { OPTIONAL_WAIT, isVerifyVeto } from './plan-supply.mjs';
import { visOf } from './visibility.mjs';
import { resolveIdentity } from '../extension/sync.mjs';

// 本模块被 store 引用，不能反过来引用通知核验和请求来源（它们又引用 store）。通知取证由上层登记；没登记就当没有定日送达，保留原安排。
let notices = null;
export const setOptionalWaitNotices = reader => { notices = reader; };
// 字面相关排序同样由上层登记（它引用记录模块）；没登记就只按时间取最近。
let rank = () => [];
export const setOptionalWaitRank = ranker => { rank = ranker; };

export { OPTIONAL_WAIT };
const dimensions = ['结果', '行动', '代价'];
const numbered = value => Number.isSafeInteger(value) && value > 0;
const wording = value => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 200;
const token = (type, value) => type + createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
const kind = row => row?.ttl?.kind;
const built = (value, pattern) => typeof value === 'string' && pattern.test(value);
const cited = (ref, sources) => {
    const found = sources.get(ref?.编号);
    return found && typeof ref.原文 === 'string' && ref.原文 === found.原文 ? found : null;
};

// 材料清单上不随正文发出的附加信息：记录的当事人和关联，送达的场所与双方牵头人。
export const OPTIONAL_WAIT_LINK = Symbol('optionalWaitLink');
const ALL = Symbol('optionalWaitAll');
export const optionalWaitAll = rows => rows?.[ALL] ?? rows;
// 核验附加材料（提示、证据行、声明行）的总字数上限。长度只在这里算。
export const OPTIONAL_WAIT_CHARS = 8000;

// 送达之后与这次邀约有关的记录。文字匹配只用来找材料，不用来认定同一机会或已有变化。
export function optionalWaitRelated(rows, claim, own = {}) {
    const receipt = rows.find(row => row.编号 === claim.receipt && row.类 === '送达');
    if (!receipt) return [];
    const link = receipt[OPTIONAL_WAIT_LINK] ?? {};
    const menus = new Set([claim.prior, receipt.引子, own.id].filter(Number.isSafeInteger));
    const parties = new Set([...(link.owners ?? []), link.resolve?.(own.who)].filter(Boolean));
    const names = [receipt.场地, own.place, receipt.题].filter(wording);
    return rows.filter(row => {
        if (row.类 !== '记录' || row.楼 <= receipt.楼) return false;
        const about = row[OPTIONAL_WAIT_LINK] ?? {};
        return menus.has(about.menu) || names.some(name => row.原文.includes(name))
            || ['钱', '改变'].includes(about.type) && (about.parties ?? []).some(party => parties.has(party));
    });
}
// 强关联之外的余位：字面相关和最近记录轮流取。只靠字面会漏掉没有共同字词的变化（获准之类），还会被相似的问句占住；
// 只靠时间又会被无关的新记录挤掉。两边各占一半。只决定核验请求带哪些材料，不进指纹、接受检查和让位判定。
function fillers(rows, entries, picked) {
    const floors = new Set(), queries = [];
    for (const { claim } of entries) {
        const receipt = rows.find(row => row.编号 === claim.receipt);
        if (!receipt) continue;
        queries.push(receipt.原文, receipt.题, claim.opportunity, claim.action);
        floors.add(receipt.楼);
    }
    const after = Math.min(...floors);
    const recent = rows.filter(row => row.类 === '记录' && row.楼 > after && !picked.has(row) && row.原文.length <= 520).reverse();
    const near = rank(recent.map(row => ({ row, text: row.原文, keys: [], quotes: [] })), queries.filter(wording).join('\n')).map(hit => hit.r.row);
    const order = new Set();
    for (let i = 0; i < Math.max(near.length, recent.length); i++) for (const row of [recent[i], near[i]]) if (row) order.add(row);
    return [...order];
}

export const optionalWaitClaimLine = ({ claim, own }) => JSON.stringify({ 事: own.id, 前事: claim.prior, 机会: claim.opportunity, 动作: claim.action, 送达: claim.receipt });
const checkSize = (rows, entries) => [...optionalWaitLines(rows, true), ...entries.map(optionalWaitClaimLine)].join('\n').length;

// 一次核验能带的声明：每条连同送达、原引和全部有关记录整体装入，装不下的本次不问；余位放最近的其他记录。
export function packOptionalWait(rows, entries) {
    const byId = new Map(rows.map(row => [row.编号, row])), chosen = [], picked = new Set();
    const inOrder = set => rows.filter(row => set.has(row));
    for (const entry of entries) {
        const needed = [entry.claim.receipt, ...entry.claim.basis.map(ref => ref.id)].map(id => byId.get(id));
        if (needed.some(row => !row)) continue;
        const next = new Set([...picked, ...needed, ...optionalWaitRelated(rows, entry.claim, entry.own)]);
        if (checkSize(inOrder(next), [...chosen, entry]) > OPTIONAL_WAIT_CHARS) continue;
        chosen.push(entry);
        for (const row of next) picked.add(row);
    }
    let room = 12;
    if (chosen.length) for (const row of fillers(rows, chosen, picked)) {
        if (room && checkSize(inOrder(new Set([...picked, row])), chosen) <= OPTIONAL_WAIT_CHARS) { picked.add(row); room--; }
    }
    return { rows: inOrder(picked), entries: chosen };
}
// 单独一条声明就超过上限时永远排不进核验，按证据不足处理：不让位，也不接受。
export const optionalWaitFits = (rows, claim, own = {}) => packOptionalWait(rows, [{ claim, own }]).entries.length === 1;

// C36 的声明绑定本次实际发送的证据清单。回包异常时，这个可选字段不参与去留。
export function optionalWaitClaim(value, supplied, own = {}) {
    if (!value || !supplied || !numbered(value.前事) || !wording(value.机会) || !wording(value.动作)
        || ![value.可选, value.同一机会, value.同一动作, value.仅待回应].every(flag => flag === true)) return null;
    const receipt = supplied.get(value.送达);
    if (receipt?.类 !== '送达' || receipt.前事 !== value.前事) return null;
    for (const key of dimensions) {
        const cell = value[key], basis = cited(cell?.依据, supplied);
        if (!wording(cell?.现状) || !basis || (basis.类 === '送达' && basis.编号 !== receipt.编号)) return null;
    }
    const claim = { prior: value.前事, receipt: receipt.编号, opportunity: value.机会, action: value.动作,
        basis: dimensions.map(key => ({ id: value[key].依据.编号, quote: value[key].依据.原文, value: value[key].现状 })) };
    const all = supplied.all ?? [...supplied.values()];
    // 送达之后的有关记录必须全部随本次材料送出。
    if (optionalWaitRelated(all, claim, own).some(row => !supplied.has(row.编号)) || !optionalWaitFits(all, claim, own)) return null;
    return claim;
}

export function optionalWaitChanges(rows, supplied, menu) {
    if (!Array.isArray(rows) || !rows.length || !supplied?.size) return [];
    const byItem = Map.groupBy(rows, row => row?.事);
    return menu.flatMap(item => {
        const claim = item[OPTIONAL_WAIT]?.claim, variants = byItem.get(item.id);
        if (!claim || variants?.length !== 1) return [];
        const [row] = variants;
        const fact = cited(row.依据, supplied), receipt = supplied.get(claim.receipt);
        if (row.前事 !== claim.prior || row.机会 !== claim.opportunity || row.动作 !== claim.action
            || !dimensions.includes(row.变化) || fact?.类 !== '记录' || !receipt || fact.楼 <= receipt.楼
            || claim.basis.some(ref => ref.id === fact.编号 || ref.quote === fact.原文)) return [];
        return [{ item: item.id, claim, fact, dimension: row.变化 }];
    });
}

const MATERIAL_PREFIX = '邀约证据 ';
export const OPTIONAL_WAIT_PLAN = '【可选邀约核对】以下证据只供幕后规划。若一件事纯属可选，且与已经送达的同一次机会相比，只等玩家决定同一个动作，实际已保留的结果、双方可做的行动和实际代价各自有原引可核且都相同，可在该事件加「邀约等待」。格式为 {"前事":旧事编号,"送达":"送达编号","机会":"具体机会","动作":"同一个待决定动作","可选":true,"同一机会":true,"同一动作":true,"仅待回应":true,"结果":{"现状":"这项实际结果","依据":{"编号":"证据编号","原文":"完整原引"}},"行动":{"现状":"双方各能做什么","依据":{"编号":"证据编号","原文":"完整原引"}},"代价":{"现状":"实际代价","依据":{"编号":"证据编号","原文":"完整原引"}}}。同场、同题、换人、换物件、没有新记录或没有答复都不能证明没变。独立义务、危机、感情、承诺和另一场机会照常写。拿不准，或三项任何一项有变化，省略此声明。已明确拒绝的原动作不可重提。';
export const OPTIONAL_WAIT_CHECK = '【可选邀约核对】只有记录明确显示同一次机会的实际结果、可做的行动或实际代价发生改变，且新情况已生效，才在原回包加「邀约复核」数组。每项为 {"事":候选编号,"前事":旧事编号,"机会":"照候选原样","动作":"照候选原样","变化":"结果/行动/代价中的一项","依据":{"编号":"记录编号","原文":"完整原引"}}。换人、换票据、重新表达同一来意、玩家沉默或未证实的打算不算变化。拿不准省略。已明确拒绝的原动作不可重提。';
export const optionalWaitLines = (rows, check = false) => rows.some(row => row.类 === '送达')
    ? [check ? OPTIONAL_WAIT_CHECK : OPTIONAL_WAIT_PLAN, ...rows.map(row => MATERIAL_PREFIX + JSON.stringify(row))]
    : [];

// 规划简报有字数上限时，邀约证据至多占四分之一：先去与任何送达都无关的记录，再去较早的记录和送达。证据不够只会保留原安排。
export function optionalWaitWithin(rows, budget) {
    const kept = [...rows];
    const related = new Set(rows.filter(row => row.类 === '送达')
        .flatMap(row => optionalWaitRelated(rows, { receipt: row.编号, prior: row.前事 })));
    while (budget > 0 && optionalWaitLines(kept).join('\n').length > budget / 4) {
        let at = kept.findIndex(row => row.类 === '记录' && !related.has(row));
        if (at < 0) at = kept.findIndex(row => row.类 === '记录');
        kept.splice(at >= 0 ? at : 0, 1);
    }
    return optionalWaitLines(kept);
}

// 规划简报：邀约证据占简报预算，先扣掉它的字数再压其余部分，然后接在末尾。
export function withOptionalWait(rows, budget, build) {
    const text = optionalWaitWithin(rows, budget).join('\n');
    const brief = build(text && budget > 0 ? Math.max(1, budget - text.length - 1) : budget);
    return text ? [brief, text].join('\n') : brief;
}

export function sentOptionalWaitMaterial(brief, rows) {
    const sent = new Set(brief.split('\n'));
    return Object.assign(new Map(rows.filter(row => sent.has(MATERIAL_PREFIX + JSON.stringify(row))).map(row => [row.编号, row])), { all: optionalWaitAll(rows) });
}

function playerReceipt(context, message, quote, owner) {
    const way = context.channelOf(message, { verified: true });
    const prior = context.player(message.pos), playerAt = context.fromMessage(prior);
    if (!way || !playerAt || !context.initiator(message, owner, { verified: true })) return false;
    const tag = visOf(message);
    const proofs = tag?.to || tag?.toAvatar ? [['指定接收', quote]]
        : way === '当面' ? [['直呼', prior.name], ['单聊', quote]] : [];
    return proofs.some(([方式, 引文]) => context.hear(message, 'user', way, quote, playerAt,
        { verified: true, audience: { 身份: 'user', 方式, 引文 }, utterance: quote }));
}

function directPairs(context, prior, chatKey, dayAt, today, records) {
    const ttl = kind(prior);
    if (!['一直', '当天', '三天内', '直到'].includes(ttl) || prior.requestWithdrawn || !prior.responseOwner) return [];
    if (ttl === '直到' && isVerifyVeto(prior.verification?.state)) return [];
    // 「当天」限应到日，「三天内」限应到日起连续三个剧情日；送达、决定和当前都须在内。
    const within = day => ttl === '当天' ? day === prior.ready_day : ttl === '三天内' ? day >= prior.ready_day && day <= prior.ready_day + 2 : true;
    if (menuBoundaryEvidence(prior, '露面', { visible: records, messages: context.messages }).conflicts.length) return [];
    return prior.shownProofs.flatMap(proof => {
        const message = context.byPos.get(proof.evidence.pos);
        const receiptAt = proof.noticeSource ?? proof.optionalAt;
        // 原引可以只是整楼里的一句；须仍在这一楼正文里。
        if (!message || !receiptAt || locateNoticeFloor(context, receiptAt) !== message || !proof.quote || !message.text.includes(proof.quote)) return [];
        const day = dayAt(message.pos);
        if (!Number.isFinite(day) || day < prior.ready_day || !within(day) || !within(today)
            || !playerReceipt(context, message, proof.quote, prior.responseOwner)) return [];
        const player = context.player(message.pos);
        const scope = [{ name: player?.name, avatar: 'user' }];
        const turn = context.messages.find(m => m.is_user && !m.hidden && m.pos > message.pos && resolveIdentity(scope, { name: m.name }).person?.avatar === 'user'
            && m.text?.trim() && within(dayAt(m.pos)));
        if (!turn) return [];
        const at = noticeFloor(context, turn, chatKey);
        return at ? [{ quote: proof.quote, receipt: { at: receiptAt, day }, decision: { at, day: dayAt(turn.pos) }, lead: prior.id }] : [];
    });
}

// 需要到场的活动只走原通知核验。没有活动原件的直邀仍要求已采纳露面证明、实际受话人和下一次玩家发言。
export function optionalWaitSources(store, chatKey, { through, menu, clock, evidence, context, priorIds = null }) {
    const dayOf = clock.firmDayOf, dayAt = pos => dayOf(pos + 0.5);
    const today = dayAt(context.messages.at(-1)?.pos ?? -1);
    const records = currentMenuRecords({ visible: evidence, messages: context.messages, through });
    const available = menu.filter(m => !['void', 'expired', 'sunk', 'sunk_told'].includes(m.status));
    const timers = notices ? menu.filter(m => m.entry === '到现场' && m.lead) : [];
    // 没有登记通知取证时，定日场次的引子也不走直邀取证。
    const leads = new Set(notices ? timers.map(m => notices.leadOf(m, menu)?.id)
        : menu.filter(m => menu.some(site => site.entry === '到现场' && site.lead && site.lead === m.title)).map(m => m.id));
    const relevant = available.filter(m => !priorIds || priorIds.has(m.id));
    const shown = new Map(store.responseMenuHistory(chatKey, { through,
        menuIds: relevant.filter(m => !leads.has(m.id) && m.entry !== '到现场' && ['shown', 'used'].includes(m.status)).map(m => m.id) }).map(m => [m.id, m]));
    const timed = relevant.filter(m => timers.includes(m) && today <= m.ready_day);
    const notice = timed.length ? notices.noticeEvidenceFor(store, null, chatKey, {
        menu, through, today, dayOf, partAt: clock.partAt, start: clock.start,
    }) : null;
    const roster = store.getCast(store.setupKeyOf(chatKey));
    const resolve = name => name ? resolveIdentity(roster, { name }).person?.avatar ?? null : null;
    const rows = relevant.flatMap(item => {
        const prior = shown.get(item.id), lead = timed.includes(item) && notices.leadOf(item, menu);
        const pairs = lead ? notice(item, lead).pairs ?? [] : prior ? directPairs(context, { ...prior, ready_day: item.ready_day, verification: item.verification }, chatKey, dayAt, today, records) : [];
        return pairs.flatMap(pair => {
            const message = locateNoticeFloor(context, pair.receipt.at);
            const decision = locateNoticeFloor(context, pair.decision.at);
            // 送达只带核实过的原引；定日送达的配对不带引文，仍用整楼，超长则不取。决定楼只作核对用，超长截短。
            const said = pair.quote ?? message?.text;
            if (!said || said.length > 520 || !decision?.text) return [];
            // 编号只认这一楼送达本身：不含窗口标识和决定楼，分支与原窗对同一次送达得到同一编号。
            const { pos, fp, sid = null, sentAt = null } = pair.receipt.at;
            const id = token('送达', [item.id, lead?.id ?? item.id, menuEvidenceVersion(prior ?? item), pos, fp, sid, sentAt]);
            const owners = [item, lead].filter(Boolean).map(row => resolve(row.who)).filter(Boolean);
            return [{ [OPTIONAL_WAIT_LINK]: { owners, resolve }, 类: '送达', 编号: id, 前事: item.id, 引子: lead?.id ?? item.id, 题: item.title,
                场地: item.place || undefined, 日期: item.ready_day, 时段: item.trigger?.time || undefined,
                楼: message.pos, 原文: said, 决定楼: decision.pos, 决定时原文: decision.text.slice(0, 350) }];
        });
    });
    if (!rows.length) return [];
    const factual = records.filter(r => Number.isSafeInteger(r.id) && actualMenuRecord(r) && quotedMenuRecord(r, context.messages)
        && !r.todo && !r.promise && ['做', '说', '钱', '改变', '关系', '了结', '消息'].includes(r.type));
    return [...new Map(rows.map(row => [row.编号, row])).values(),
        ...factual.flatMap(r => {
            const text = r.raw_text ?? r.text;
            if (!built(text, /\S/u)) return [];
            let money = r.money;
            if (typeof money === 'string') try { money = JSON.parse(money); } catch { money = null; }
            const holder = resolveIdentity(roster, { avatar: r.holder }).person?.avatar ?? resolve(r.holder_name);
            const parties = [holder, resolve(money?.from), resolve(money?.to), resolve(r.life?.who)].filter(Boolean);
            return [{ [OPTIONAL_WAIT_LINK]: { menu: r.matter?.menu, type: r.type, parties }, 类: '记录', 编号: token('记录', menuRecordVersion(r)),
                记录: r.id, 楼: r.pos, 原文: text }];
        })];
}

export function boundedOptionalWaitMaterial(rows, claims = []) {
    const receipts = rows.filter(row => row.类 === '送达').slice(-8);
    const picked = new Set([
        ...receipts,
        ...receipts.flatMap(row => optionalWaitRelated(rows, { receipt: row.编号, prior: row.前事 })),
        ...rows.filter(row => row.类 === '记录' && row.原文.length <= 520).slice(-12),
    ]);
    const needed = new Set(claims.flatMap(claim => [claim.receipt, ...claim.basis.map(ref => ref.id)]));
    return Object.assign(rows.filter(row => picked.has(row) || needed.has(row.编号)), { [ALL]: rows });
}
