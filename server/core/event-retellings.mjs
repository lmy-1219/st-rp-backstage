const words = new Intl.Segmenter('zh', { granularity: 'word' });
const clausesOf = text => text.split(/[\p{P}\n]+/u).map(part => part.trim()).filter(Boolean);
const wordParts = text => [...words.segment(text)].filter(part => part.isWordLike).map(part => part.segment);

// 原引以所在稿本的字位核对。括号前后是不同范围，同楼另一段话不能给本条扩引。
function quoteScope(text, end) {
    let depth = 0, scope = 0;
    for (const char of text.slice(0, end)) {
        if (char === '（' || char === '(') {
            if (depth++ === 0) scope++;
        } else if ((char === '）' || char === ')') && depth > 0) {
            if (--depth === 0) scope++;
        }
    }
    return { spoken: depth === 0, scope };
}

function locatedQuotes(row, text) {
    return [...new Set(row.quotes)].flatMap(quote => {
        const offset = text.indexOf(quote);
        if (offset < 0 || text.lastIndexOf(quote) !== offset || /[()（）]/u.test(quote)) return [];
        return [{ quote, offset, ...quoteScope(text, offset) }];
    }).sort((a, b) => a.offset - b.offset);
}

function continuousQuotes(excerpts, text, anchor) {
    const local = excerpts.filter(part => part.scope === anchor.scope);
    if (local.length <= 1) return local;
    const [first, second] = local;
    const end = first.offset + first.quote.length;
    return end <= second.offset && /^[\s\p{P}]*$/u.test(text.slice(end, second.offset)) ? local : [anchor];
}

export function originalActionQuotes(row, text, primary, belongs) {
    const excerpts = locatedQuotes(row, text);
    const anchor = excerpts.find(part => part.quote === primary);
    return anchor && belongs(anchor.quote)
        ? continuousQuotes(excerpts, text, anchor).filter(part => belongs(part.quote)).map(part => part.quote) : [];
}

function supportedActionExcerpt(quote, summary, object, names, objectSpan) {
    const participants = names.filter(name => objectSpan(quote, name));
    if (!participants.length) return false;
    const matchingClauses = clausesOf(summary).filter(clause => objectSpan(clause, object)
        && participants.some(name => objectSpan(clause, name)));
    if (!matchingClauses.length) return false;
    const details = [...words.segment(quote)].filter(part => part.isWordLike && part.segment.length >= 2
        && !names.includes(part.segment) && part.segment !== object);
    return details.some((first, index) => {
        const next = details[index + 1];
        return next && matchingClauses.some(clause => clause.includes(quote.slice(first.index, next.index + next.segment.length)));
    });
}

function otherObligationIn(quote, group, groups, before, objectSpan) {
    const boundaries = new Set([...words.segment(quote)].map(part => part.index).concat(quote.length));
    const obligations = other => other.members.filter(member => member.pos < before && (member.requirement || member.moneyQuote));
    return groups.some(other => {
        if (other.id === group.id) return false;
        // 简称本身不定归属。只排除同时有独立物件称呼和该单专有原依据的片段。
        const distinctObject = [...words.segment(other.object)].some(({ index }) => {
            const suffix = other.object.slice(index);
            if (!index || suffix.length < 3 || group.object.endsWith(suffix)) return false;
            const span = objectSpan(quote, suffix);
            return span && boundaries.has(span.start) && boundaries.has(span.end);
        });
        if (!distinctObject) return false;
        return obligations(other).some(member => {
            const originParts = member.requirement ? [member.requirement] : clausesOf(member.moneyQuote)
                .flatMap(clause => objectSpan(clause, other.object)?.after || []);
            return originParts.some(origin => {
                const parts = [...words.segment(origin)].filter(part => part.isWordLike);
                const terms = member.requirement ? [member.requirement] : parts.flatMap((part, index) => {
                    const next = parts[index + 1];
                    return next ? [part.segment, origin.slice(part.index, next.index + next.segment.length)] : [part.segment];
                });
                return terms.some(term => term.length >= 2 && objectSpan(quote, term)
                    && !groups.some(candidate => candidate.id !== other.id && obligations(candidate).some(proof =>
                        (proof.requirement ?? proof.moneyQuote).includes(term))));
            });
        });
    });
}

export function captureRetelling(row, message, groups, { objectSpan, references, outOfScope, partyNames, outsideParties }) {
    if (row.type !== '说' || row.promise || row.todo || row.standing || row.tense === '将来') return null;
    const excerpts = locatedQuotes(row, message.text).filter(part => part.spoken);
    const mentioned = groups.filter(group => excerpts.some(({ quote }) => objectSpan(quote, group.object)));
    if (mentioned.length !== 1) return null;
    const [group] = mentioned;
    if (groups.some(other => other.id !== group.id && other.members.some(member => references.includes(member.recordId)))) return null;
    const anchors = excerpts.filter(part => objectSpan(part.quote, group.object));
    const [anchor] = anchors;
    if (anchors.some(part => part.scope !== anchor.scope || outOfScope(part.quote))) return null;
    const local = continuousQuotes(excerpts, message.text, anchor)
        .filter(part => !outOfScope(part.quote) && !otherObligationIn(part.quote, group, groups, row.pos, objectSpan));
    if (!local.includes(anchor) || outsideParties(group.parties).some(name => local.some(({ quote }) => objectSpan(quote, name)))) return null;
    const previous = group.members.filter(member => member.pos < row.pos);
    const condition = previous.find(member => member.requirement && local.some(part => objectSpan(part.quote, member.requirement))
        && !groups.some(other => other.id !== group.id && other.members.some(ref => ref.requirement === member.requirement)));
    const parties = partyNames(group.parties);
    const detailsOf = member => member.actionQuotes.flatMap(clausesOf).filter(clause => !objectSpan(clause, group.object));
    const [proof] = previous.flatMap(member => {
        if (!member.actionQuotes?.length || !member.quote) return [];
        const detail = detailsOf(member);
        const detailWords = new Set(detail.flatMap(wordParts).filter(word => word.length >= 2 && !parties.includes(word)));
        const detailsRecalled = local.some(({ quote }) => wordParts(quote).some(word => detailWords.has(word)));
        const partyRecalled = parties.some(name => member.actionQuotes.some(quote => objectSpan(quote, name))
            && local.some(({ quote }) => objectSpan(quote, name)));
        const independent = detailsRecalled && partyRecalled || row.tense === '当时'
            && detail.some(clause => wordParts(clause).length >= 2 && clause.length >= 4
                && local.some(({ quote }) => quote.includes(clause)));
        if (!independent && !(condition && (detailsRecalled || row.tense === '当时'))) return [];
        return [{ action: member, conditionRequired: !independent }];
    });
    if (!proof) return null;
    const { action, conditionRequired } = proof;

    // 连续说法的另一引也要能在原动作、原条件或已经说定的款项找到出处。
    const terms = detailsOf(action).flatMap(wordParts)
        .filter(word => word.length >= 2 && !parties.includes(word));
    const moneyTerms = member => wordParts(member.moneyQuote.replace(group.object, ''))
        .filter(word => word.length >= 2 && !parties.includes(word));
    const talksAboutMoney = (member, { quote }) => wordParts(quote).some(word => moneyTerms(member).includes(word));
    const agreedMoney = previous.filter(member => member.moneyQuote);
    const originalParticipants = parties.filter(name => action.actionQuotes.some(quote => objectSpan(quote, name)));
    const summary = row.raw_text ?? row.text;
    const classified = local.flatMap(part => {
        const { quote } = part;
        if (anchors.includes(part) || wordParts(quote).some(word => terms.includes(word))
            || supportedActionExcerpt(quote, summary, group.object, originalParticipants, objectSpan)) return [{ quote, sources: [] }];
        const sources = agreedMoney.filter(member => talksAboutMoney(member, part)).map(member => member.recordId);
        if (condition && objectSpan(quote, condition.requirement)) sources.push(condition.recordId);
        return sources.length ? [{ quote, sources }] : [];
    });
    return { groupId: group.id, actionId: action.recordId, conditionId: condition?.recordId ?? null, conditionRequired,
        actionQuotes: action.actionQuotes, quotes: classified.map(part => part.quote), quoteSources: classified.map(part => part.sources) };
}
