import { personWord } from './pronoun.mjs';
import { sameName } from './setup.mjs';
import { knowsByName, knownIn, verifiedQuotes } from './records.mjs';
import { personOf } from './relations.mjs';
import { resolveIdentity, sameIdentity } from './cast.mjs';
import { messageIn, sameSource } from '../extension/source-valid.mjs';
// 钱：从"钱"型记录算出谁欠谁、谁答应给谁、谁开了价还没成、最近的进出。
// 纪律（白皮书 §7.1、事实书 skill）：没明说金额不动账；报价不扣款；说定≠付了；欠着的钱还了才减。
// 只算记录里写明的进出；手上还剩多少（N-266）只给开局单写了开场钱数的人算：开场的数＋写明的付了、花了、还了，不猜别的。

const DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNIT = { 十: 10, 百: 100, 千: 1000 };
const BIG = { 万: 1e4, 亿: 1e8 };

// "两百万""一千五""1,500""2万""1.5万""三十万" → 整数；认不出返回 null。
export function parseAmount(input) {
    const s = String(input ?? '').replace(/[\s,，_]/g, '').replace(/[kK](?![a-zA-Z])/g, '千');
    const tokens = s.match(/\d+(?:\.\d+)?|[零〇一二两三四五六七八九]|[十百千]|[万亿]/g);
    if (!tokens) return null;
    let total = 0, section = 0, number = null, lastUnit = 0, lastWasDigitAfterUnit = false;
    for (const t of tokens) {
        if (/^\d/.test(t) || t in DIGIT) {
            number = /^\d/.test(t) ? Number(t) : DIGIT[t];
            lastWasDigitAfterUnit = lastUnit > 0;
        } else if (t in UNIT) {
            section += (number ?? 1) * UNIT[t]; lastUnit = UNIT[t]; number = null; lastWasDigitAfterUnit = false;
        } else if (t in BIG) {
            section += number ?? 0;
            total += (section || 1) * BIG[t]; section = 0; number = null; lastUnit = BIG[t]; lastWasDigitAfterUnit = false;
        }
    }
    // 口语省掉末位单位："一千五"＝1500、"一万五"＝15000、"两百五"＝250
    if (number != null) section += lastWasDigitAfterUnit && lastUnit >= 100 && number < 10 ? number * (lastUnit / 10) : number;
    const value = Math.round(total + section);
    return Number.isFinite(value) && value > 0 ? value : null;
}

// 一段正文里像金额的说法各值多少（核对模型给的金额是不是原文里真有的）。
export function amountsIn(text) {
    const s = String(text ?? '').replace(/(\d),(?=\d{3})/g, '$1');
    const out = new Set();
    for (const m of s.matchAll(/\d+(?:\.\d+)?\s*[万亿千百kK]?|[零〇一二两三四五六七八九十百千万亿]{2,}/g)) {
        const v = parseAmount(m[0]);
        if (v) out.add(v);
    }
    return out;
}

// "得了"：抢来、捡来、赢来的、赏金、卖东西得的——没有付款人也进账（试玩 10/7：清道夫箱子里那两万只在"说"里，手上的钱算不上）
export const STAGES = ['报价', '说定', '付了', '欠着', '还了', '花了', '得了'];
// 现钱真动了的几种：付了、花了、还了、得了（钱到了收款人手上）；报价、说定、欠着不算
const CASH = new Set(['付了', '花了', '还了', '得了']);

const WAIVE = /(?:免了|免除|免掉|抹掉|不用还|不用付)/;
const OFFSET = /(?:已经用来抵|已抵|抵平|抵清|抵扣|冲抵|折回)/;
const ADVANCE = /(?:垫付|垫出去|代垫|替[^，。；\n]{0,12}垫)/;
const CONDITIONAL = /(?:要是|如果|出了事|出事就|待追偿|再追偿|再找[^，。；\n]{0,12}报销)/;
const CUSTODY = /(?:转交|转手|经手|代收|代转)(?!费)|(?:代为|交由[^，。；\n]{0,12}|替[^，。；\n]{1,12})保管|暂存|先(?:搁|放)[^，。；\n]{1,12}(?:那儿|那里|手里)/;
const OFFER = /(?:开价|报价|还没答应|还没同意|单方|要求|要价|现在就(?:打|给|付)|你(?:能|肯|愿意).*给吗)/;
const ACCEPT = /(?:同意|接受|答应|说定|就这么定|成交)/;
export const explicitAcceptance = quote => ACCEPT.exec(quote)?.[0] ?? null;
const FINAL = /(?:结清|尾款|结算款|结单款|两清|两边都兑现完|当面点清)/;
const FULL = /(?:全额|全部|全免|全平|一笔勾销|不用再[还付给]|已(?:经)?抵[平清]|结清|还清|两清|办完)/;
const NEGATED = /(?:没(?:有)?|尚未|并未|不曾|未)(?:免除|抹掉|抵扣|抵清|付清|结清|还清)/;
const CARRIER = /(?:[黑白红蓝绿灰银金]色(?:的)?(?:加密|密封|封签|带编号)(?:的)?(?:U盘|芯片|信封|袋)|(?:编号|封签号)[A-Za-z0-9-]{2,}(?:的)?(?:U盘|芯片|信封|袋))/gi;
const SOURCE_CLAIM = /(?:那[只枚个份封张笔]|原来那|同一|先前|早前|原先)/;

const textOf = row => row.raw_text ?? row.text ?? '';
const refsOf = row => new Set([row.idea_ref, ...(row.record_links ?? []).filter(link => ['交代', '改掉', '证实'].includes(link.kind)).map(link => link.to)].filter(Number.isInteger));
const order = (first, second) => first.pos - second.pos || first.id - second.id;
const earlier = (old, next) => order(old, next) < 0;

function evidenceOf(row, messages, sourceFor) {
    const quote = (row.quotes ?? []).join('；');
    const message = sourceFor(row);
    const verified = verifiedQuotes(row, message);
    if (verified.length) return { quote: verified.join('；'), source: message.text };
    if (row.money?.stage === '欠着' && !row.job_id && row.known?.some(item => item.key?.startsWith('setup:开场:'))) return { quote: row.money.raw, source: '' };
    if (row.fp && messages.size) return { quote: '', source: '' };
    return { quote: quote || (!row.fp ? textOf(row) : ''), source: '' };
}

export function moneyEvidence(row, { quote, source = '' }) {
    const summary = textOf(row);
    const said = pattern => pattern.test(quote) || (pattern.test(summary) && pattern.test(source));
    const amount = row.money.amount;
    if (said(CUSTODY)) return 'custody';
    if (said(WAIVE) && !NEGATED.test(quote) && !CONDITIONAL.test(quote) && (amount == null || amountsIn(quote).has(amount))) return 'waiver';
    if (row.money.stage === '欠着' && said(ADVANCE) && CONDITIONAL.test(`${quote}；${source}`)) return 'advance';
    if (['说定', '欠着'].includes(row.money.stage) && said(OFFSET) && !NEGATED.test(quote) && !CONDITIONAL.test(quote)) return 'offset';
    if (row.money.stage === '说定' && !row.money.monthly && ((OFFER.test(quote) && (!ACCEPT.test(quote) || /还没(?:答应|同意)/.test(quote)))
        || (/提起.*(?:报酬|总价)/.test(summary) && /你以为/.test(quote)))) return 'offer';
    return null;
}

// 缓存前提：名册和关系表当只读用；内容变了就换新对象，不要原地修改。
// 资料对象换了就重新判；同一份资料下复用结果，避免反复扫描关系表。
const SAME_MEMO = new WeakMap(), NO_REL = {}, EMPTY_ROSTER = [];
const memoOf = (roster, relation) => {
    let byRel = SAME_MEMO.get(roster);
    if (!byRel) SAME_MEMO.set(roster, byRel = new WeakMap());
    const key = relation ?? NO_REL;
    let memo = byRel.get(key);
    if (!memo) byRel.set(key, memo = new Map());
    if (memo.size > 20000) memo.clear();
    return memo;
};
// 全名一致，或名册里唯一的前半名，或关系表登记的又名；包含关系不代表同一方。
export function samePerson(a, b, { roster = EMPTY_ROSTER, relation = null } = {}) {
    const memo = memoOf(roster, relation), key = JSON.stringify([a, b]);
    if (!memo.has(key)) memo.set(key, samePersonRaw(a, b, roster, relation));
    return memo.get(key);
}
const WHO = new WeakMap();
function whoOf(roster, relation) {
    let byRel = WHO.get(roster);
    if (!byRel) WHO.set(roster, byRel = new WeakMap());
    let who = byRel.get(relation);
    if (!who) {
        const names = new Map();
        who = name => {
            const key = String(name ?? '');
            if (!names.has(key)) names.set(key, personOf(relation, name, roster));
            return names.get(key);
        };
        byRel.set(relation, who);
    }
    return who;
}
function samePersonRaw(a, b, roster, relation) {
    const norm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();
    const na = norm(a), nb = norm(b);
    if (!na || !nb || na === '不明' || nb === '不明') return false;
    if (na === nb || (roster.length && sameName(a, b, roster))) return true;
    if (!relation) return false;
    const who = whoOf(roster, relation), pa = who(a), pb = who(b);
    if (!pa || pa !== pb) return false;
    // personOf 默认也认前半名；没给名册时，只接受明确登记的全名／又名。
    return !!roster.length || [na, nb].every(n => [pa.名, ...(pa.又名 ?? [])].some(x => norm(x) === n));
}
// 同一方：一样的人，或者一边写的是"外人／不明"、另一边不是有名有卡的人（记账一条写"维修工"、下一条照规矩写"外人"，同一笔两头对不上——试玩 10/6 的门）。
// named 是这一局有名字的人（名册）；没给就照严的来。
const OUTSIDE = new Set(['外人', '不明']);
// 有名有姓的一方：名册里除"新面孔"（维修工、摊主这类记账顺手入册的叫法）之外的人，加上玩家
export const namedParties = (cast = [], userName = null) => [...cast.filter(e => e?.name && e.role !== '新面孔').map(e => e.name), userName].filter(Boolean);
export function sameParty(a, b, named = [], { roster = named, relation = null } = {}) {
    const identity = { roster, relation };
    if (samePerson(a, b, identity)) return true;
    if (!named.length || !a || !b) return false;
    const isNamed = n => named.some(x => samePerson(x, n, identity)
        || (x.length >= 2 && n.length >= 2 && (x.includes(n) || n.includes(x)))
        || sameName(x, n, roster));
    return (OUTSIDE.has(a) && !OUTSIDE.has(b) && !isNamed(b)) || (OUTSIDE.has(b) && !OUTSIDE.has(a) && !isNamed(a));
}

const carriersOf = ({ quote, source }) => new Set([...`${quote}；${source}`.matchAll(CARRIER)].map(match => match[0].toLowerCase().replace(/的/g, '')));

function cashFold(rows, evidence, identity, sameOrigin) {
    const moves = [], aliases = new Map(), byAmount = new Map(), carriers = new Map();
    const same = (first, second) => sameParty(first, second, identity.named ?? [], identity);
    const { cast, relation, roster } = identity;
    const person = name => ({ name: personOf(relation, name, roster)?.名 ?? name });
    const sameHandler = (recipient, row) => {
        const { holder, holder_name: holderName, money } = row;
        const left = person(recipient);
        const right = person(holderName ?? money.from);
        if (holder && !holder.startsWith('name:') && !['user', 'narrator', '?'].includes(holder)) right.avatar = holder;
        const resolved = resolveIdentity(cast, left);
        if (resolved.status === 'ambiguous') return false;
        // 无卡的经手人也可认全名，有卡时必须认到同一张卡。
        const scope = resolved.person || right.avatar ? cast : [];
        return sameIdentity(left, right, scope);
    };
    for (const row of rows) {
        const current = row.money, proof = evidence.get(row);
        if (!proof.usable || ['waiver', 'offset', 'advance'].includes(proof.role)) continue;
        const onCarrier = carriersOf(proof), linked = refsOf(row);
        const candidates = (byAmount.get(current.amount) ?? []).filter(old => {
            const previous = old.money;
            const sameDirection = same(previous.from, current.from) && same(previous.to, current.to);
            if (linked.has(old.id) || [...linked].some(id => aliases.get(id) === old.id)) {
                return sameDirection || (proof.role === 'custody' && same(previous.to, current.from));
            }
            if (sameDirection && sameOrigin(row, old) && row.quotes?.some(part => old.quotes?.includes(part))) return true;
            if (!SOURCE_CLAIM.test(`${proof.quote}；${proof.source}`) || !sameHandler(previous.to, row)) return false;
            return [...carriers.get(old)].some(carrier => onCarrier.has(carrier))
                && /(?:预付|实收|交给|交付|转交|放在|扔在|递给|推到)/.test(textOf(row));
        });
        if (candidates.length === 1) aliases.set(row.id, candidates[0].id);
        else if (!proof.role) {
            moves.push(row);
            if (current.amount != null) {
                if (!byAmount.has(current.amount)) byAmount.set(current.amount, []);
                byAmount.get(current.amount).push(row);
                carriers.set(row, onCarrier);
            }
        }
    }
    return { moves, aliases };
}

export function dedupeCash(rows, identity = {}) {
    const ledger = buildLedger(rows.map(row => row.type ? row : { ...row, type: '钱' }), identity);
    const kept = new Set(ledger.moves.map(row => row.id));
    return rows.filter(row => !CASH.has(row.money.stage) || kept.has(row.id));
}

function legacySettlement(payment, proof, rows, evidence, same, sameOrigin) {
    if (payment.money.stage !== '付了' || !proof.source || !FINAL.test(textOf(payment))) return null;
    const marker = proof.source.match(/这单([\p{L}\d]{4,16})的(?:活儿|委托|任务)总价是([^。；，\n]+)/u);
    const agreement = rows.some(row => row.type === '协议' && sameOrigin(row, payment) && FINAL.test(textOf(row)) && evidence.get(row)?.source);
    if (!marker || !agreement || !/尾款[^。；\n]{0,48}里头一共是/.test(proof.source) || !amountsIn(proof.quote).has(payment.money.amount)) return null;
    const scope = marker[1], total = parseAmount(marker[2]);
    const payer = payment.money.from, payee = payment.money.to;
    const matchesScope = row => [scope + '这单', scope + '委托', scope + '的委托'].some(phrase => textOf(row).includes(phrase));
    const advance = proof.source.match(/(?:已经用来抵了|已抵了)我替你垫的(?:那)?([^，。；\n]+)/);
    const offset = advance && parseAmount(advance[1]);
    const superseded = proof.source.match(/([零〇一二两三四五六七八九十百千万亿\d,.]+)(?:欧|元)?那是早上[^，。；\n]{0,45}(?:底价|报价)/);
    const mistaken = superseded && parseAmount(superseded[1]);
    const eligible = rows.filter(row => row.money && earlier(row, payment) && evidence.get(row).source);
    const claims = offset && eligible.filter(row => evidence.get(row).role === 'advance' && row.money.amount === offset
        && same(row.money.from, payer) && same(row.money.to, payee) && evidence.get(row).quote.includes(advance[1] + '的垫付款'));
    return eligible.filter(row => {
        const { role, source } = evidence.get(row);
        if (role === 'advance') return claims?.length === 1 && claims[0] === row;
        if (!matchesScope(row) || !same(row.money.from, payer) || !same(row.money.to, payee)) return false;
        if (role === 'offer' && mistaken && /这单总价/.test(source)) return amountsIn(source.match(/这单总价[^，。；\n]+/)?.[0]).has(mistaken);
        return ['报价', '说定'].includes(row.money.stage) && row.money.amount === total && amountsIn(source).has(total);
    });
}

export function buildLedger(records, { knower = null, named = [], roster = named, cast = [], relation = null, messages = [], history = null } = {}) {
    const identity = { named, roster, cast, relation };
    const same = (first, second) => sameParty(first, second, named, identity);
    const rows = records.filter(row => !knower || knowsByName(row, knower, (first, second) => samePerson(first, second, identity))).sort(order);
    const sourceMessages = new Map(messages.map(message => [message.pos, message]));
    const compareSource = history?.sameSource ?? sameSource;
    const sameOrigin = (a, b) => !a.source_unknown && !b.source_unknown && compareSource(a, b);
    const sourceFor = row => {
        if (row.sid) return messageIn(messages, row);
        const message = sourceMessages.get(row.pos);
        return message && sameOrigin(row, message) ? message : null;
    };
    const evidence = new Map(), states = new Map(), settlements = new Set();
    const moneyRows = rows.filter(row => row.type === '钱' && row.money);
    for (const row of rows) {
        if (!row.money && !['了结', '协议'].includes(row.type)) continue;
        const proof = evidenceOf(row, sourceMessages, sourceFor);
        if (row.money) {
            proof.role = moneyEvidence(row, proof);
            proof.usable = !!(proof.quote || proof.source) && !row.guess && !row.fabricated
                && (row.money.stage === '得了' || row.money.from !== '不明' && !!row.money.from)
                && (row.money.stage === '花了' || row.money.to !== '不明' && !!row.money.to);
        }
        evidence.set(row, proof);
    }
    const { moves, aliases } = cashFold(moneyRows.filter(row => CASH.has(row.money.stage)), evidence, identity, sameOrigin);
    const paid = new Set(moves.map(row => row.id));
    const finish = (state, row, why) => Object.assign(state, { kind: 'closed', settledBy: row, why });
    const reduce = (state, row, amount, full, why) => {
        if (full || (amount != null && state.left != null && amount >= state.left)) finish(state, row, why);
        else if (amount != null && state.left != null) Object.assign(state, { left: state.left - amount, settledBy: row, why });
    };
    for (const row of rows) {
        const proof = evidence.get(row), entry = row.money;
        if (!proof) continue;
        const targets = [...refsOf(row)].map(id => states.get(id)).filter(Boolean);
        const open = targets.filter(state => ['quote', 'deal', 'debt', 'advance'].includes(state.kind) && earlier(state.row, row));
        if (!entry) {
            if (row.type !== '了结' || !['做了', '不做了'].includes(row.outcome) || !proof.quote || NEGATED.test(proof.quote) || CONDITIONAL.test(proof.quote)) continue;
            const waived = WAIVE.test(proof.quote), offset = OFFSET.test(proof.quote);
            const amounts = amountsIn(proof.quote);
            const full = FULL.test(proof.quote) || ((waived || offset) && amounts.size === 0 && /这笔|该笔/.test(proof.quote));
            if ((!waived && !offset) && !FINAL.test(proof.quote) && !FULL.test(proof.quote)) continue;
            if (open.length === 1 && !open[0].row.money.monthly) reduce(open[0], row, amounts.size === 1 ? [...amounts][0] : null, full, waived ? '已免除' : offset ? '已抵扣' : '已结清');
            continue;
        }
        const role = proof.role;
        const kind = aliases.has(row.id) || role === 'custody' || role === 'waiver' || role === 'offset' ? 'history'
            : !proof.usable ? 'review' : role === 'advance' ? 'advance' : role === 'offer' || entry.stage === '报价' ? 'quote'
                : entry.stage === '说定' ? 'deal' : entry.stage === '欠着' ? 'debt' : 'history';
        const state = { row, kind, left: entry.amount };
        states.set(row.id, state);
        if (kind === 'advance' || kind === 'review' || aliases.has(row.id)) continue;
        if (role === 'waiver' || role === 'offset') {
            if (open.length === 1 && !open[0].row.money.monthly) reduce(open[0], row, entry.amount, FULL.test(proof.quote), role === 'waiver' ? '已免除' : '已抵扣');
            continue;
        }
        if (kind === 'quote' || kind === 'deal' || kind === 'debt' || paid.has(row.id)) {
            const sameParties = open.filter(target => same(target.row.money.from, entry.from) && same(target.row.money.to, entry.to));
            const sameDeal = sameParties.find(target => target.kind === 'deal' && kind === 'deal'
                && target.row.money.amount === entry.amount && target.row.money.every === entry.every);
            if (sameDeal) state.kind = 'history';
            const principal = sameParties.filter(target => target.kind === 'deal' || target.kind === 'debt');
            for (const target of sameParties) {
                const old = target.row.money;
                if (old.monthly) continue;
                if (target.kind === 'quote') finish(target, row, kind === 'quote' ? '报价已更正' : '报价已过');
                if (principal.length !== 1) continue;
                if (target.kind === 'deal' && paid.has(row.id)) reduce(target, row, entry.amount, FULL.test(proof.quote) || old.amount == null && entry.amount != null, '已付款');
                if (target.kind === 'debt' && entry.stage === '还了' && paid.has(row.id)) reduce(target, row, entry.amount, FULL.test(proof.quote), '已还清');
            }
        }
        if (paid.has(row.id)) {
            const closed = legacySettlement(row, proof, rows, evidence, same, sameOrigin);
            if (closed || entry.stage === '付了' && entry.amount != null && FINAL.test(proof.quote) && !NEGATED.test(proof.quote)) settlements.add(row.id);
            for (const prior of closed ?? []) {
                const target = states.get(prior.id);
                if (target && target.kind !== 'closed' && !prior.money.monthly) finish(target, row, '委托已净结');
            }
        }
    }
    const ofKind = kind => [...states.values()].filter(state => state.kind === kind);
    return {
        quotes: ofKind('quote').map(state => state.row), deals: ofKind('deal').map(state => ({ ...state.row, left: state.left })),
        debts: ofKind('debt').map(state => ({ ...state.row, left: state.left })), advances: ofKind('advance').map(state => state.row),
        review: ofKind('review').map(state => state.row), moves, settlements, states,
    };
}

// 手上还剩多少（N-266）。start＝开局单"钱"那一格（[{谁, 多少, 谁知道}]）；people＝另外要看的人（玩家、开口的人）。
// 只有现钱真动了的才算：付了、花了、还了（钱从付款人到了收款人手上）；报价、说定、欠着（赊的、垫的说不清现钱动没动）不算。
// 实付是否同一笔，沿用钱账的来源和关联证据。
// knower 给了就只算他知道的那几笔（前台：据他所知）。开场钱数没写的，只有进出、没有"还剩"。
export function balances(records, { start = [], people = [], knower = null, roster = [], cast = [], relation = null, messages = [], history = null } = {}) {
    const identity = { roster, relation };
    const names = [...(start ?? []).map(s => s.谁), ...people].filter(Boolean);
    const out = new Map();
    const of = n => {
        const k = names.find(x => samePerson(x, n, identity));
        if (!k) return null;
        if (!out.has(k)) out.set(k, { name: k, start: (start ?? []).find(x => samePerson(x.谁, k, identity))?.多少 ?? null, in: 0, out: 0, moves: 0 });
        return out.get(k);
    };
    names.forEach(of);
    for (const r of buildLedger(records, { knower, messages, history, cast, ...identity }).moves) {
        const m = r.money;
        if (m.amount == null) continue;
        const a = of(m.from), b = of(m.to);
        if (a && a !== b) { a.out += m.amount; a.moves++; }
        if (b && a !== b) { b.in += m.amount; b.moves++; }
    }
    return [...out.values()].map(x => ({ ...x, now: x.start == null ? null : x.start + x.in - x.out }));
}
const money = (n, currency) => `${Math.round(n).toLocaleString('en-US')}${currency ? ` ${currency}` : ''}`;
// 给人看的一行（/账、面板）。
export function balanceText(x, currency = '') {
    if (x.now != null) return `${x.name}：现在约 ${money(x.now, currency)}（开场 ${money(x.start, currency)}${x.moves ? `，之后进 ${money(x.in, currency)}、出 ${money(x.out, currency)}` : '，之后没有写明金额的进出'}）`;
    return x.moves ? `${x.name}：开场以来进 ${money(x.in, currency)}、出 ${money(x.out, currency)}（开局单"钱"那一格写上开场时有多少，就能算出还剩多少）` : '';
}
// 给开口的人的：他自己的；开局单写了他知道谁的开场钱数的，那个人的（按他知道的进出算）。
export function balanceLines(records, { name, start = [], currency = '', roster = [], cast = [], relation = null, messages = [], history = null }) {
    const identity = { roster, relation };
    const lines = [];
    for (const s of start ?? []) {
        const mine = samePerson(s.谁, name, identity);
        if (!mine && !knownIn(s.谁知道, name, (a, b) => samePerson(a, b, identity))) continue;
        const x = balances(records, { start: [s], knower: name, messages, history, cast, ...identity })[0];
        if (x?.now == null) continue;
        lines.push(mine ? `· ${name}自己手上大概还有 ${money(x.now, currency)}` : `· 据${name}所知，${x.name}手上大概还有 ${money(x.now, currency)}（${personWord(name)}不在场时的进出不算）`);
    }
    return lines;
}

// 写给前台的几行：他知道的、还没了结的钱上的事，外加最近几笔进出。
// 对外人、对"不明"的开价只是在说行情（"别墅起租至少十万"），不算两个人之间谈着的价。
const outsider = n => !n || n === '不明' || n === '外人';
export function moneyLines(ledger, { name, when, currency = '', involves = [], max = 5, roster = [], relation = null }) {
    const identity = { roster, relation };
    const amount = n => `${Math.round(n).toLocaleString('en-US')}${currency ? ` ${currency}` : ''}`;
    const touches = r => !involves.length || involves.some(n => samePerson(r.money.from, n, identity) || samePerson(r.money.to, n, identity));
    const mine = r => samePerson(r.money.from, name, identity) || samePerson(r.money.to, name, identity);
    const rows = [];
    for (const d of ledger.debts.filter(touches)) {
        const partial = ledger.states?.get(d.id)?.why === '已还清' ? '已还一部分' : '已处理一部分';
        rows.push([d, `· 欠着：${d.text}${d.left == null ? '（数目不明）' : d.left < d.money.amount ? `（${partial}，还欠 ${amount(d.left)}）` : ''}（${when(d)}）`]);
    }
    for (const r of ledger.deals.filter(touches)) {
        const paid = r.money.monthly && ledger.moves.findLast(move => refsOf(move).has(r.id) && samePerson(move.money.from, r.money.from, identity) && samePerson(move.money.to, r.money.to, identity));
        const remainder = r.left < r.money.amount ? `（还有 ${amount(r.left)} 未给）` : '';
        rows.push([r, r.money.monthly ? `· 按期给的：${r.text}（${when(r)}说定${paid ? `；最近一期${when(paid)}付过` : ''}）` : `· 说定了、钱还没给：${r.text}${remainder}（${when(r)}）`]);
    }
    for (const r of ledger.quotes.filter(r => touches(r) && !outsider(r.money.from) && !outsider(r.money.to))) rows.push([r, `· 开过价、还没成：${r.text}（${when(r)}）`]);
    for (const r of (ledger.advances ?? []).filter(touches)) rows.push([r, `· 垫付待追偿，不是已欠：${r.text}（${when(r)}）`]);
    const knownMoves = ledger.moves.filter(touches);
    const final = knownMoves.findLast(r => ledger.settlements?.has(r.id) && mine(r)) ?? knownMoves.findLast(r => ledger.settlements?.has(r.id));
    for (const r of knownMoves.filter(r => r !== final).slice(final ? -1 : -2)) rows.push([r, `· ${when(r)}：${r.text}`]);
    const ranked = [...rows.filter(([r]) => mine(r)), ...rows.filter(([r]) => !mine(r))];
    for (const r of (ledger.review ?? []).filter(touches)) ranked.push([r, `· 待核，不计进出或冲销：${r.text}（${when(r)}）`]);
    const reserved = final && max > 0 ? [`· 实付结单款 ${amount(final.money.amount)}（${when(final)}）：${final.text}`] : [];
    const lines = [...reserved, ...ranked.slice(0, Math.max(0, max - reserved.length)).map(([, line]) => line)];
    return lines.length ? [`${name}知道的钱上的事：`, ...lines] : [];
}
