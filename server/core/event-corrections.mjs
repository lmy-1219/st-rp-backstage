import { createHash } from 'node:crypto';
import { parseAmount } from './money.mjs';
import { dueOf } from './promises.mjs';
import { messageIn, sameSource, sameVersion } from '../extension/source-valid.mjs';

const labels = { amount: '金额', when: '约定时间', text: '记载' };
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const json = JSON.stringify;
const clauseEnd = /[，。！？；;!?\n]|(?<!\d),(?!\d)/gu;
const sentencesOf = text => text.split(/[。！？；!?;\n]+/u).map(sentence => sentence.trim()).filter(Boolean);
const clausesOf = text => text.split(clauseEnd).filter(clause => clause.trim());
function citedClauses(text, quote) {
    const start = text.indexOf(quote), end = start + quote.length;
    if (start < 0) return [];
    let from = 0;
    const spans = [];
    for (const delimiter of [...text.matchAll(clauseEnd), { index: text.length }]) {
        if (from < end && delimiter.index > start) spans.push(text.slice(from, delimiter.index).trim());
        from = delimiter.index + 1;
    }
    return spans;
}
const uniqueExcerpt = (text, part) => !!part && text.indexOf(part) >= 0 && text.indexOf(part) === text.lastIndexOf(part);
const plain = text => text.trim().replace(/[。．.]$/u, '');
const number = /\d+(?:[,_]\d{3})*(?:\.\d+)?(?:\s*(?:[万亿千百]|[kK](?![A-Za-z])))?|[零〇一二两三四五六七八九十百千万亿]+/gu;
const unitText = /^[\p{L}\p{M}\p{Sc}]+(?:\s+[\p{L}\p{M}\p{Sc}]+)*$/u;
const wordParts = new Intl.Segmenter('zh', { granularity: 'word' });

function rawAmount(raw) {
    if (typeof raw !== 'string') return null;
    const [token, other] = [...raw.matchAll(number)];
    if (!token || other) return null;
    const prefix = raw.slice(0, token.index).trim(), suffix = raw.slice(token.index + token[0].length).trim();
    // 单独的份数单位不能指定款项币种。
    if ((!prefix && (!suffix || suffix === '份')) || [prefix, suffix].some(part => part && !unitText.test(part))) return null;
    return { raw, amount: parseAmount(token[0]), unit: json([prefix, suffix]), prefix, suffix };
}

function unitEnds(tail) {
    if (!tail || /^[\s\p{P}]|^(?:的|作(?:为)?)?报酬/u.test(tail)) return true;
    // 无间隔的受事前置要能分开单位和紧邻的收件关系，不能把单位的一截当作整项。
    const firstWord = wordParts.segment(tail)[Symbol.iterator]().next().value?.segment;
    return firstWord?.endsWith('给') || /^付给/u.test(tail);
}

function numbers(text, layout) {
    return [...text.matchAll(number)].map(token => {
        const start = token.index, end = start + token[0].length;
        const left = text.slice(0, start).trimEnd(), right = text.slice(end).trimStart();
        const { prefix, suffix, unit } = layout;
        const afterUnit = suffix ? right.slice(suffix.length) : text.slice(end);
        const index = prefix ? left.length - prefix.length : start;
        const closesPrefix = !prefix || left.endsWith(prefix) && !(/[A-Za-z]/u.test(prefix[0]) && /[A-Za-z]$/u.test(left.slice(0, index)));
        const closesSuffix = (!suffix || right.startsWith(suffix)) && unitEnds(afterUnit);
        const amount = parseAmount(token[0]);
        if (!closesPrefix || !closesSuffix) return { raw: token[0], amount, unit: null, index: start };
        const stop = suffix ? text.length - afterUnit.length : end;
        return { raw: text.slice(index, stop), amount, unit, index };
    });
}
const sameAmount = (a, b) => a.amount === b.amount && a.unit === b.unit;
function paymentAmounts(text, row, claim, layout, { checkConflict = false } = {}) {
    const [to, from] = claim.parties;
    const payerForms = row.holder === from ? ['我', row.money.from] : [row.money.from];
    const payeeForms = row.holder === to ? ['我', row.money.to] : [row.money.to];
    return clausesOf(text).flatMap(clause => numbers(clause, layout).filter(value => {
        if (!value.amount) return false;
        const before = clause.slice(0, value.index).replace(/\s+/gu, '');
        const after = clause.slice(value.index + value.raw.length).replace(/\s+/gu, '');
        // 已核的双方必须出现在该数的收付结构内。钱数可以跟在收件人后，
        // 也可作把／将的受事，由后面的给与关系标明收件人。
        const related = payerForms.some(payer => {
            const at = before.lastIndexOf(payer);
            if (at < 0) return false;
            const between = before.slice(at + payer.length);
            return payeeForms.some(payee => {
                if (between.endsWith(payee) && /[付给](?:给|了)?$/u.test(between.slice(0, -payee.length))) return true;
                if (!/[把将]$/u.test(between)) return false;
                const recipient = after.indexOf('给' + payee);
                return recipient >= 0 && recipient <= 2 && !/^[的这那]/u.test(after);
            });
        });
        // 无名的同段报酬表述可能和已核数冲突，本身不能签发。
        return related || checkConflict && /报酬(?:是|为|共|计|[:：])?$/u.test(before);
    }));
}
const units = '[一二两三四五六七八九十百0-9]+';
const day = '(?:大?后天|明[天早晚日]|今[天早晚日夜]|(?:下个?)?(?:周|星期|礼拜)[一二三四五六日天]|周末|下个?月|月底|月初|月中|' + units + '(?:天|年|个月)(?:以后|之后|后))';
const part = '(?:凌晨|早上|上午|中午|下午|傍晚|晚上|深夜)';
const hour = '(?:' + units + '\\s*[点时](?:半|' + units + '分)?|\\d{1,2}:\\d{2})';
const clock = new RegExp('(?:' + day + '(?:\\s*' + part + ')?(?:\\s*' + hour + ')?|' + part + '(?:\\s*' + hour + ')?|' + hour + ')(?:之前|之后|以前|以后|前|后)?', 'gu');
const statedTimes = text => [...text.matchAll(clock)].map(match => match[0]);
const stripAction = text => text.trim().replace(/^[（(]|[）)]$/gu, '').trim();
const wholeStatement = (quote, context) => {
    const literal = clausesOf(quote).map(stripAction);
    return !/^[“"「『]/u.test(quote.trim()) && json(literal) === json(context.map(stripAction));
};

function fieldFor(row, claim, context, statement, object) {
    const text = row.raw_text ?? row.text;
    if (row.money) {
        const original = rawAmount(row.money.raw);
        if (!original || original.amount !== row.money.amount) return null;
        const cited = paymentAmounts(claim.quote, row, claim, original);
        const [value] = cited;
        const summary = numbers(text, original).filter(amount => amount.unit);
        const references = statement.flatMap(part => paymentAmounts(part, row, claim, original, { checkConflict: true }));
        if (cited.length !== 1 || !value.unit
            || !context.some(clause => paymentAmounts(clause, row, claim, original).some(a => sameAmount(a, value)))
            || summary.length !== 1 || !uniqueExcerpt(text, summary[0].raw)
            || !(sameAmount(original, summary[0]) || sameAmount(value, summary[0]))
            || references.some(x => !sameAmount(x, value))) return null;
        const corrected = sameAmount(value, summary[0]) ? text : text.replace(summary[0].raw, value.raw);
        return { key: 'amount', original: row.money.raw, choice: value.raw, proof: claim.quote,
            patch: { text: corrected, money: { ...row.money, amount: value.amount, raw: value.raw } } };
    }
    if (row.promise) {
        if (row.promise.kind !== '定了日子') return null;
        const obligation = clausesOf(claim.quote).filter(clause => clause.includes(object));
        if (obligation.length !== 1) return null;
        const [value, alternative] = statedTimes(obligation[0]);
        const original = row.promise.when;
        const [summary, otherTime] = statedTimes(text);
        if (!value || alternative || !dueOf(value, { weekdayOf: () => 0 }) || !original || !value.includes(original)
            || !summary || otherTime || !summary.includes(original) || !value.includes(summary)
            || !uniqueExcerpt(text, summary) || !context.some(clause => clause.includes(object) && statedTimes(clause).includes(value))
            || statement.flatMap(statedTimes).some(when => when !== value)) return null;
        const corrected = summary === value ? text : text.replace(summary, value);
        return { key: 'when', original, choice: value, proof: claim.quote,
            patch: { text: corrected, promise: { ...row.promise, when: value } } };
    }
    if (!['说', '做'].includes(row.type) || row.standing || row.todo || row.quotes.length !== 1
        || !claim.quote.includes(object) || !wholeStatement(claim.quote, context)) return null;
    return { key: 'text', original: text, choice: claim.quote, proof: claim.quote, patch: { text: claim.quote } };
}

// 只有仍在本窗、仍由原归属主管确认的原始行，才能作为纠正目标。投影后的值不参与本次重核。
function candidatesOf(rows, snapshot, messages, mayManage, through, sameOrigin) {
    const byId = new Map(rows.filter(row => !row.superseded_by).map(row => [row.id, row]));
    const objects = [...new Set([...snapshot.groups.values()].map(group => group.object))];
    const candidates = [];
    for (const group of snapshot.groups.values()) {
        const originRow = byId.get(group.originId), originMessage = messages.get(group.pos);
        if (!originRow || !originMessage || group.superseded) continue;
        const originQuotes = originRow.quotes.filter(quote => uniqueExcerpt(originMessage, quote));
        const originStatements = originQuotes.map(quote => citedClauses(originMessage, quote));
        const origin = { source: group.source, quote: group.quote, parties: group.parties, destination: group.destination,
            quotes: originQuotes, statements: originStatements };
        for (const member of group.members) {
            const row = byId.get(member.recordId), claim = snapshot.evidence.get(member.recordId);
            const message = messages.get(row?.pos);
            if (!row || !claim || !message || row.pos > through) continue;
            const context = citedClauses(message, claim.quote);
            const related = row.money ? sentencesOf(message).filter(sentence => sentence.includes(group.object)
                    || !objects.some(other => other !== group.object && sentence.includes(other)))
                : row.promise ? clausesOf(message).filter(clause => clause.includes(group.object)) : [];
            const permitted = mayManage(row);
            let field = originQuotes.length !== originRow.quotes.length || !uniqueExcerpt(message, claim.quote)
                ? null : fieldFor(row, claim, context, related, group.object);
            if (field?.key === 'amount' && hasAmountConflict({ row, group, field, snapshot, byId, messages, sameOrigin })) field = null;
            const scope = row.money ? moneyScope(row.money)
                : row.promise ? json([row.promise.kind, row.promise.doers, row.promise.with])
                    : json([row.about, row.tense, row.reach, !!row.todo, row.todo_kind]);
            const identity = { object: group.object, kind: claim.kind, type: row.type, holder: row.holder,
                holderName: row.holder_name, scope, quote: claim.quote, statements: context, source: claim.source, origin };
            candidates.push({ group, row, permitted, field, identity });
        }
    }
    return candidates;
}

function hasAmountConflict({ row, group, field, snapshot, byId, messages, sameOrigin }) {
    const obligations = [...snapshot.evidence.values()].filter(claim => claim.kind === 'money'
        && claim.object === group.object && claim.pos > row.pos && claim.originId);
    return obligations.some(claim => {
        const other = byId.get(claim.recordId), origin = snapshot.saved.get(claim.originId);
        if (!other?.money || moneyScope(other.money) !== moneyScope(row.money) || origin?.quote !== group.quote
            || json(origin.parties) !== json(group.parties) || origin.destination !== group.destination
            || !sameOrigin(origin.source, group.source)) return false;
        const message = messages.get(claim.pos);
        if (!message || !uniqueExcerpt(message, claim.quote)) return false;
        const original = rawAmount(other.money.raw), proposed = rawAmount(field.choice);
        return original && paymentAmounts(claim.quote, other, claim, original).some(value =>
            value.unit && value.amount === other.money.amount && !sameAmount(value, proposed));
    });
}
const moneyScope = money => json([money.from, money.to, money.stage, money.every, money.monthly]);

function sameAdoptedSource(before, after, source, previous) {
    if (!before || !after || !before.sentAt || before.sentAt !== after.sentAt || !Number.isInteger(before.sw)
        || before.sw !== after.sw || (before.revision ?? null) !== (after.revision ?? null)) return false;
    if ((before.sid || after.sid) && sameVersion(before, after) !== true) return false;
    const adopted = messageIn(source, before, 'version', previous);
    return !!adopted && !adopted.hidden && sameSource(after, adopted);
}

function sameFact(saved, candidate, sameOrigin) {
    const active = candidate.identity;
    return saved.object === active.object && saved.kind === active.kind && saved.type === active.type
        && saved.holder === active.holder && saved.holderName === active.holderName && saved.scope === active.scope
        && saved.quote === active.quote && json(saved.statements) === json(active.statements)
        && saved.origin.quote === active.origin.quote && saved.origin.destination === active.origin.destination
        && json(saved.origin.quotes) === json(active.origin.quotes) && json(saved.origin.statements) === json(active.origin.statements)
        && json(saved.origin.parties) === json(active.origin.parties)
        && sameOrigin(saved.source, active.source) && sameOrigin(saved.origin.source, active.origin.source);
}

const conflictNotice = '有原修正需要重新核对，原始依据、归属或适用范围目前无法唯一确认。';
const unresolved = '。原引无法唯一复核可纠正的值。';
const publicHistory = op => ({ field: op.field, original: op.original, value: op.value, action: op.action, proof: op.proof });
const fieldValue = (candidate, active) => active?.value ?? candidate.field.original;

function readEventCorrections({ candidates, operations, sameOrigin, limits }) {
    const states = new Map(), affected = new Map(), notices = new Set();
    const byField = Map.groupBy(candidates.filter(candidate => candidate.field), candidate => candidate.field.key);
    for (const op of operations) {
        const cut = limits.get(op.chat_key);
        const matches = (byField.get(op.field) ?? []).filter(candidate => candidate.row.pos < cut && candidate.group.pos < cut
            && sameFact(op.identity, candidate, sameOrigin) && candidate.field.proof === op.proof
            && (op.action === 'undo' || candidate.field.choice === op.value));
        if (matches.length !== 1) { notices.add(conflictNotice); continue; }
        const [candidate] = matches;
        const state = states.get(candidate) ?? { stack: [], history: [] };
        if (op.action === 'correct') state.stack.push(op);
        else if (op.target === state.stack.at(-1)?.id) state.stack.pop();
        else { notices.add(conflictNotice); continue; }
        state.history.push(op);
        states.set(candidate, state);
    }
    for (const [candidate, state] of states) if (state.stack.length) affected.set(candidate.row.id, candidate.field.patch);
    return { candidates, affected, states, notices, operations, sameOrigin };
}

export function eventCorrectionModel({ rows, snapshot, operations, messages, source, mayManage, previous, limits, through = Infinity }) {
    const sameOrigin = (before, after) => sameAdoptedSource(before, after, source, previous);
    const candidates = candidatesOf(rows, snapshot, messages, mayManage, through, sameOrigin);
    const model = readEventCorrections({ candidates, operations, sameOrigin, limits });
    const adoptedMessage = ref => messageIn(source, ref, 'version', previous);
    return { ...model, adoptedMessage };
}

export function eventCorrectionVersion(model) {
    return model.operations.length ? digest([model.operations.map(op => op.id), [...model.affected]]) : '';
}

export function correctionView(chatKey, revision, model) {
    const notices = new Set(model.notices);
    const rows = model.candidates.filter(candidate => candidate.permitted);
    const groups = [];
    for (const [group, candidates] of Map.groupBy(rows, candidate => candidate.group)) {
        const items = candidates.map(candidate => {
            const { row, field } = candidate, state = model.states.get(candidate);
            const active = state?.stack.at(-1);
            const value = field ? fieldValue(candidate, active) : null;
            if (!field && (row.money || row.promise || ['说', '做'].includes(row.type))) {
                notices.add(group.object + '的第' + (row.pos + 1) + '条消息' + unresolved);
            }
            return { recordId: row.id, pos: row.pos, type: row.type, text: model.affected.get(row.id)?.text ?? row.raw_text ?? row.text,
                quotes: [...row.quotes], fields: field ? [{ key: field.key, label: labels[field.key],
                    original: field.original, value, choices: field.key === 'text' && plain(field.choice) === plain(value)
                        || field.choice === value ? [] : [field.choice], canUndo: !!active }] : [],
                history: (state?.history ?? []).map(publicHistory) };
        });
        groups.push({ id: group.id, object: group.object, originId: group.originId, items });
    }
    const version = digest([chatKey, revision, groups, [...notices], model.operations.map(op => op.id)]);
    return { version, groups, notices: [...notices] };
}

const error = (status, message) => Object.assign(new Error(message), { status });

export function correctionOperation(request, view, model) {
    const { action, version, groupId, recordId, field, value } = request ?? {};
    if (!['correct', 'undo'].includes(action) || typeof version !== 'string' || !version
        || typeof groupId !== 'string' || !groupId || !Number.isSafeInteger(recordId) || recordId < 1
        || typeof field !== 'string' || !Object.hasOwn(labels, field) || (action === 'correct' ? typeof value !== 'string' || !value.trim() : value != null))
        throw error(400, '纠正请求缺少有效的目标或操作。');
    if (version !== view.version) throw error(409, '窗口记录已变化，请刷新后再操作。');
    const candidate = model.candidates.find(row => row.group.id === groupId && row.row.id === recordId && row.permitted && row.field?.key === field);
    const offered = view.groups.find(group => group.id === groupId)?.items.find(row => row.recordId === recordId)?.fields.find(f => f.key === field);
    if (!candidate || !offered) throw error(409, '当前窗口不能唯一核对这条记载的修正依据。');
    const duplicates = model.candidates.filter(row => row.field?.key === field && sameFact(row.identity, candidate, model.sameOrigin));
    if (duplicates.length !== 1) throw error(409, '这项记载有多条可能的原始依据，请先澄清。');
    if (action === 'correct' && !offered.choices.includes(value)) throw error(400, '只可选择原文已核对且尚未采用的值。');
    const state = model.states.get(candidate);
    const active = state?.stack.at(-1);
    if (action === 'undo' && !active) throw error(409, '没有可撤销的有效修正。');
    return { action, groupId, recordId, field, identity: candidate.identity, proof: candidate.field.proof,
        original: action === 'correct' ? candidate.field.original : active.value,
        value: action === 'correct' ? value : fieldValue(candidate, state.stack.at(-2)), target: action === 'undo' ? active.id : null };
}
