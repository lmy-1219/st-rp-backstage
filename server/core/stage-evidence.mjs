import { sameSource, sameVersion } from '../extension/source-valid.mjs';

const sentenceEnd = /[。！？!?\r\n]/u;
const sentences = text => String(text ?? '').split(/(?<=[。！？!?])|\r?\n/u).map(s => s.trim()).filter(Boolean);

function wholeQuote(text, quote) {
    const source = String(text ?? '').trim();
    for (let at = source.indexOf(quote); at >= 0; at = source.indexOf(quote, at + 1)) {
        const before = source.slice(0, at).trimEnd();
        const after = source.slice(at + quote.length);
        if ((!before || sentenceEnd.test(before.at(-1)) || source[at - 1] === '\n')
            && (!after || sentenceEnd.test(after[0]) || sentenceEnd.test(quote.at(-1)))) return true;
    }
    return false;
}

function stageSource(history, messages, chatKey, ref, through) {
    if (!Number.isInteger(ref?.pos) || !ref.fp) return null;
    const current = history.where({ ...ref, origin: ref.origin ?? chatKey, anchor: 'text' });
    return current != null && current <= through ? messages.get(current) ?? null : null;
}

export function stageEvidenceReader(check) {
    if (!check?.at || !check.store.historyOf) return () => false;
    const { store, chatKey, at } = check;
    const messages = new Map(store.currentMessages(chatKey, { includePrivate: true }).map(m => [m.pos, m]));
    check.offered = [];
    return (row, parts, rendered, addNumber = false) => {
        if (!Number.isSafeInteger(row?.id) || row.id <= 0 || row.pos > at.pos || row.source_basis || row.guess || row.fabricated) return false;
        // 普通记录的读口已投到当前采用稿位置，核对该楼和原记账身份后再登记实发原话。
        const message = messages.get(row.pos);
        if (!message || !sameSource(message, row) || message.speaker !== row.holder) return false;
        const sent = parts.filter(part => part.sources.some(ref => ref?.id === row.id && sameSource(ref, row))).map(part => part.text);
        const original = message.text;
        if (!sent.some(part => sentences(original).some(quote => part.includes(quote)))) return false;
        // 旧记录可留在普通材料。原实例待核时，只能识别判词确实引用了它，不能给它挂现在的楼或版本。
        const source = row.source_unknown ? null : { origin: chatKey, pos: row.pos, fp: row.fp, sid: message.sid, sw: message.sw, sentAt: message.sent_at };
        const author = row.holder_name ?? message.name;
        const headings = author ? [`${author}：`, `${author}:`] : [];
        const marker = `[记录${row.id}]`;
        const named = headings[0];
        const atName = named ? rendered.indexOf(named) : -1;
        const actual = atName < 0 ? null : rendered.slice(0, atName + named.length);
        if (actual) headings.push(actual);
        if (addNumber && source || actual?.startsWith(marker)) {
            if (author) headings.push(`${marker} ${author}：`, `${marker} ${author}:`);
            if (addNumber && source && actual) headings.push(`${marker} ${actual}`);
        }
        check.offered.push({ id: row.id, author, headings, original, sent, source });
        return source !== null;
    };
}

function legacyQuotes(why) {
    const text = String(why ?? '').trim();
    const quoted = [];
    // 引号及紧挨着的署名用于逐字对号。引号内部的句号仍属于原文。
    const rest = text.replace(/“([^”]+)”|「([^」]+)」|"([^"]+)"/gu, (match, curly, corner, straight, at) => {
        const prefix = text.slice(0, at);
        const author = /(?:^|[、，；。！？”」\r\n])\s*([^、，；。！？“”「」：:\r\n]{1,40})[：:]\s*$/u.exec(prefix)?.[1]?.trim();
        quoted.push(...sentences(curly ?? corner ?? straight).map(quote => ({ quote, author })));
        return '。';
    });
    return [...quoted, ...sentences(rest).map(quote => ({ quote }))];
}

export function stageProof(check, why, references) {
    const offered = check?.offered ?? [];
    const find = (row, quote) => wholeQuote(row.original, quote) && row.sent.some(part => part.includes(quote));
    const sameStageSource = (a, b) => a.origin === b.origin && sameSource(a, b);
    const sources = [];
    const add = source => { if (!sources.some(s => sameStageSource(s, source))) sources.push(source); };
    if (references !== undefined) {
        if (!Array.isArray(references) || !references.length) return null;
        for (const ref of references) {
            if (!Number.isSafeInteger(ref?.记录) || typeof ref?.原文 !== 'string' || !ref.原文.trim()) return null;
            const row = offered.find(r => r.id === ref.记录 && find(r, ref.原文.trim()));
            if (!row?.source) return null;
            add(row.source);
        }
    }
    // 解释里自己引了原句也有依赖，即使模型漏在明列里。概括和同文多处都不猜。
    for (const { quote, author } of legacyQuotes(why)) {
        const matches = offered.filter(r => (!author || author === r.author) && (find(r, quote)
            || r.headings.some(heading => quote.startsWith(heading) && !!quote.slice(heading.length).trimStart()
                && find(r, quote.slice(heading.length).trimStart()))));
        const first = matches[0];
        if (!first || !matches.every(row => row.id === first.id || row.source && first.source && sameStageSource(row.source, first.source))) continue;
        if (!first.source) return null;
        add(first.source);
    }
    return sources.length ? sources : undefined;
}

export function stageVerdictRef(verdict) {
    if (!verdict?.evidence) return null;
    const { origin, at, evidence } = verdict;
    return { origin, at, evidence };
}

export function stageVerdictLive(store, chatKey, verdict, through = Infinity) {
    if (!verdict?.evidence) return true;
    const cutoff = store.historyOf(chatKey).where({ ...verdict.at, origin: verdict.origin ?? chatKey, anchor: 'version' });
    return cutoff != null && cutoff <= through && stageProofLive(store, chatKey, verdict.evidence, cutoff);
}

export function requireStageVerdict(store, chatKey, verdict, through) {
    if (!stageVerdictLive(store, chatKey, verdict, through)) {
        throw Object.assign(new Error('plan_late：阶段依据已改变'), { status: 409, responseLate: true, stageVerdict: true });
    }
}

export function stageProofLive(store, chatKey, evidence, through) {
    const history = store.historyOf(chatKey);
    const messages = new Map(store.currentMessages(chatKey, { includePrivate: true }).map(m => [m.pos, m]));
    return evidence.every(ref => {
        const message = stageSource(history, messages, chatKey, ref, through);
        if (!message) return false;
        if (!ref.sid || ref.sw == null || ref.sentAt == null) return true;
        return sameVersion({ ...ref, chat: chatKey }, { sid: message.sid, sw: message.sw, sentAt: message.sent_at, chat: chatKey }) === true;
    });
}
