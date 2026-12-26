import { sameSource, sameVersion, sameText } from '../extension/source-valid.mjs';
import { presenceAt } from '../extension/presence.mjs';
import { presenceOpts } from './landing.mjs';
import { knownIn } from './records.mjs';
import { callAudienceOf, isPrivate, visOf, visibleTo } from './visibility.mjs';
import { activeRoster, isCard, resolveIdentity } from '../extension/sync.mjs';
import { sameIdentity } from './cast.mjs';
import { setupKeyOfChat } from './setup-key.mjs';

export function readRequestMeta(value, fallback) {
    try { return JSON.parse(value) ?? fallback; } catch { return fallback; }
}

export const validWords = value => typeof value === 'string' && !!value.trim();
export const substantiveQuote = value => validWords(value) && /[\p{L}\p{N}]/u.test(value);
const withoutEdges = value => value.replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '');
export function quotePosition(text, quote) {
    if (!substantiveQuote(quote)) return null;
    const at = text.indexOf(quote);
    return at >= 0 && at === text.lastIndexOf(quote) ? at : null;
}

const contentEnd = text => text.replace(/[\s\p{P}]+$/u, '').length;

export function requestSentence(text, span) {
    const focus = span.focus ?? span.start + contentEnd(text.slice(span.start, span.end)) - 1;
    if (focus < span.start || focus >= span.end) return null;
    const previous = [...text.slice(0, focus).matchAll(/\p{Sentence_Terminal}+/gu)].at(-1);
    const start = previous ? previous.index + previous[0].length : 0;
    const ending = /\p{Sentence_Terminal}+/u.exec(text.slice(focus));
    const terminal = ending ? focus + ending.index : text.length;
    const end = start + contentEnd(text.slice(start, terminal));
    if (end <= focus || span.end < end) return null;
    return { start, end, following: ending ? terminal + ending[0].length : terminal };
}

const LEGACY_TAIL = 24;
const complete = (fp, sw, time) => validWords(fp) && Number.isSafeInteger(sw) && validWords(time);
const versionKey = (fp, sw, time) => JSON.stringify([fp, sw, time]);

// 只读尾部需要旧读法的行，避免给普通有号同步额外加载正文。
export function numberedRequestSourcesBeforeSync(store, chatKey, seq) {
    if (!seq.slice(-LEGACY_TAIL).some(x => !x.i && !x.h && complete(x.f, x.w, x.d))) return new Map();
    return new Map(store.db.prepare(`select pos, fp, sw, sent_at, sid from chat_seq
        where chat_key = ? and pos >= ? and sid is not null`).all(chatKey, Math.max(0, seq.length - LEGACY_TAIL))
        .map(row => [row.pos, { version: versionKey(row.fp, row.sw, row.sent_at), sid: row.sid }]));
}

// 无编号时只在成功同步的本窗里跟踪连续存在的原稿。补号沿用这次身份，编号消失后不降级。
export function trackRequestSources(store, chatKey, seq, previouslyNumbered) {
    const tail = seq.slice(-LEGACY_TAIL);
    const previous = readRequestMeta(store.getRawMeta(`request_source_life:${chatKey}`), null);
    if (!previous && !tail.some(x => !x.i && !x.h && complete(x.f, x.w, x.d))) return;
    const chat = store.requireChat(chatKey);
    if (!chat.enabled || !chat.extract) return;
    const revision = Number(store.syncRevision(chatKey));
    const old = Number(previous?.revision) === revision - 1 ? previous.active : {};
    const active = {};
    const promoted = { ...previous?.promoted };
    const plan = previous ? store.lastReadyPlan(chatKey) : null;
    const kept = Object.keys(old).map(Number).filter(pos => pos === plan?.anchor_pos || old[pos].pin != null);
    const positions = new Set([...kept, ...tail.map((x, i) => seq.length - tail.length + i)]);
    for (const pos of positions) {
        const x = seq[pos];
        if (x?.h || !complete(x?.f, x?.w, x?.d)) continue;
        const version = versionKey(x.f, x.w, x.d), known = old[pos], prior = previouslyNumbered.get(pos);
        const sid = validWords(x.i) ? x.i : null;
        if (known?.version === version && (!known.sid || known.sid === sid)) {
            active[pos] = { ...known, sid };
            if (known.born && !known.sid && sid) promoted[known.born] = { pos, version, sid };
        } else if (sid == null) {
            const blockedSid = known?.version === version ? known.sid : prior?.version === version ? prior.sid : null;
            active[pos] = { version, sid: blockedSid, born: blockedSid ? null : `${chatKey}:${revision}:${pos}` };
        }
    }
    store.setMeta(`request_source_life:${chatKey}`, Object.keys(active).length || Object.keys(promoted).length
        ? JSON.stringify({ revision, active, promoted }) : null);
}

export function requestFloorBirth(store, chatKey, message) {
    if (!message || validWords(message.sid)) return null;
    const life = readRequestMeta(store.getRawMeta(`request_source_life:${chatKey}`), null);
    if (Number(life?.revision) !== Number(store.syncRevision(chatKey))) return null;
    const active = life.active[message.pos];
    return !active?.sid && active?.version === versionKey(message.fp, message.sw, message.sent_at) ? active.born : null;
}

export function requestFloorBirthLive(store, chatKey, ref, message) {
    if (!ref.birth) return true;
    if (!message.sid) return requestFloorBirth(store, chatKey, message) === ref.birth;
    const life = readRequestMeta(store.getRawMeta(`request_source_life:${chatKey}`), null);
    const promotion = life?.promoted?.[ref.birth];
    return promotion?.sid === message.sid && promotion.version === versionKey(ref.fp, ref.sw, ref.sentAt);
}

export function retainRequestSources(store, chatKey, plan, refs) {
    if (!refs.some(ref => ref?.birth && ref.origin === chatKey)) return;
    const life = readRequestMeta(store.getRawMeta(`request_source_life:${chatKey}`), null);
    if (!life || Number(life.revision) !== Number(store.syncRevision(chatKey))) return;
    let changed = false;
    for (const ref of refs) {
        const current = ref?.origin === chatKey ? life.active[ref.pos] : null;
        if (!ref?.birth || current?.born !== ref.birth || current.pin === plan) continue;
        current.pin = plan;
        changed = true;
    }
    if (changed) store.setMeta(`request_source_life:${chatKey}`, JSON.stringify(life));
}

function adoptedRequestSource(origin, message, birth = null) {
    if (message?.hidden || !complete(message?.fp, message?.sw, message?.sent_at)
        || !validWords(message?.text) || (!validWords(message?.sid) && !birth)) return null;
    return {
        origin, pos: message.pos, sid: message.sid ?? null, birth, sw: message.sw, sentAt: message.sent_at, fp: message.fp,
        identity: message.is_user ? 'user' : message.speaker, name: message.name ?? null,
        channel: JSON.stringify([visOf(message), callAudienceOf(message) ?? null, message.callContext?.room ?? null]),
    };
}

export function requestSourceContext(store, chatKey, through = Infinity, { historical = false } = {}) {
    const chat = store.requireChat(chatKey), history = store.historyOf(chatKey);
    const currentMessages = store.currentMessages(chatKey, { includePrivate: true });   // T275：这里逐条自判谁读得到
    const messages = currentMessages.filter(m => m.pos <= through);
    const byPos = new Map(messages.map(m => [m.pos, m]));
    const life = readRequestMeta(store.getRawMeta(`request_source_life:${chatKey}`), null);
    const active = Number(life?.revision) === Number(store.syncRevision(chatKey)) ? life.active : {};
    const versions = Map.groupBy(messages, m => versionKey(m.fp, m.sw, m.sent_at));
    const ids = Map.groupBy(currentMessages.filter(m => validWords(m.sid)), m => m.sid);
    const origins = new Map([[chatKey, life]]);
    const playerFloor = m => {
        if (!m?.is_user || m.hidden || !validWords(m.sid) || !validWords(m.text)
            || !validWords(m.sent_at) || ids.get(m.sid)?.length !== 1 || history.sidFor(m.pos, m.fp) !== m.sid) return null;
        return { origin: chatKey, pos: m.pos, sid: m.sid, fp: m.fp, sentAt: m.sent_at };
    };
    const locatePlayerFloor = ref => {
        if (!validWords(ref?.sid)) return null;
        const m = byPos.get(history.where({ ...ref, anchor: 'floor' }));
        return playerFloor(m)?.sentAt === ref.sentAt ? m : null;
    };
    const choices = readRequestMeta(store.getMeta(`card_choices:${chatKey}`), {});
    const cast = new Map(store.getCast(setupKeyOfChat(store, chat)).map(person => [person.avatar, person]));
    const rawMembers = readRequestMeta(chat.members, []);
    const members = activeRoster(rawMembers.map(m => ({ ...m, role: cast.get(m.avatar)?.role ?? m.role })), { choices });
    const speakers = members.filter(m => m.disabled !== true);
    const byName = (name, scope = speakers, identityChoices = choices) => resolveIdentity(scope, { name }, { identityChoices }).person;
    const namedAs = (person, name) => sameIdentity(byName(name, [person], {}), person);
    const anchors = readRequestMeta(chat.anchors, null);
    const arrivals = Object.values(store.arrivalsAt?.(chatKey, messages.at(-1)?.pos ?? -1)
        ?? readRequestMeta(store.getMeta(`arrivals:${chatKey}`), {}))
        .filter(a => Number.isSafeInteger(a?.at) && a.at <= through);
    const dates = messages.map(m => m.sent_at);
    const group = !!chat.group_id;
    const presence = { ...presenceOpts(messages, { arrivals, group, members: speakers }), dates };
    const priorPresence = { ...presenceOpts(messages, { arrivals, group, members, solo: !group && members.length === 1 ? members[0].avatar : null }), dates };
    const memberByAvatar = Map.groupBy(members, m => m.avatar);
    const player = pos => messages.findLast(m => m.is_user && !m.hidden && validWords(m.name) && m.pos < pos);
    const fromMessage = message => {
        if (!message) return null;
        const version = versionKey(message.fp, message.sw, message.sent_at);
        const life = active[message.pos];
        const birth = life?.version === version && life.sid === (message.sid ?? null) ? life.born : null;
        const ref = adoptedRequestSource(chatKey, message, birth);
        if (!ref) return null;
        return ref.sid ? ids.get(ref.sid)?.length === 1 && history.sidFor(ref.pos, ref.fp) === ref.sid ? ref : null
            : versions.get(version)?.length === 1 ? ref : null;
    };
    const locate = ref => {
        if (!ref || !ref.sid && !ref.birth) return null;
        let promotedSid = null;
        if (!ref.sid) {
            if (!history.limits.has(ref.origin)) return null;
            if (!origins.has(ref.origin)) origins.set(ref.origin, readRequestMeta(store.getRawMeta(`request_source_life:${ref.origin}`), null));
            const match = origins.get(ref.origin)?.promoted?.[ref.birth];
            if (match) {
                if (match.pos !== ref.pos || match.version !== versionKey(ref.fp, ref.sw, ref.sentAt)) return null;
                promotedSid = match.sid;
            } else if (ref.origin !== chatKey) return null;
        }
        const pos = history.where({ ...ref, sid: ref.sid ?? promotedSid, anchor: 'text' });
        if (pos == null) return null;
        const m = byPos.get(pos), now = fromMessage(m);
        // historyOf 已核分支切点，编号只在这条共同历史里比较。
        if (!now || !sameText(ref.fp, now.fp) || ref.identity !== now.identity || ref.name !== now.name || ref.channel !== now.channel)
            return null;
        const sid = ref.sid ?? promotedSid;
        const same = sid ? sameVersion({ ...ref, sid, chat: chatKey }, { ...now, chat: chatKey }) === true
            : now.birth === ref.birth && ref.pos === now.pos && sameSource(ref, now) && ref.sw === now.sw && ref.sentAt === now.sentAt
                && versions.get(versionKey(now.fp, now.sw, now.sentAt))?.length === 1;
        return same ? m : null;
    };
    const canRead = (message, viewer, participants) => {
        if (visOf(message) === false) return false;
        if (viewer.avatar === (message.is_user ? 'user' : message.speaker)) return true;
        const roster = new Map(members.map(person => [person.avatar, person]));
        for (const person of participants) if (!roster.has(person.avatar)) roster.set(person.avatar, person);
        return visibleTo({ message, viewer, roster: [...roster.values()] });
    };
    const knowledgeReaders = new Map();
    const knowsFromAudience = (record, { avatar, name }, kind) => {
        if (!Array.isArray(record.audience) || !knownIn(record.audience, name)) return false;
        const key = JSON.stringify([avatar, name]);
        if (!knowledgeReaders.has(key)) {
            const read = store.recordKnowledgeFor?.({ chatKey, avatar, kind }, { speakerName: name, through, projected: true });
            knowledgeReaders.set(key, read);
        }
        return knowledgeReaders.get(key)?.(record).allow === true;
    };
    const playerReadsRecord = (message, record) => {
        if (message.is_user) return visOf(message) !== false;
        const prior = player(message.pos);
        if (!prior || !isPrivate(message) && anchors?.user && status('user', message.pos, true) !== 'present') return false;
        const viewer = { avatar: 'user', name: prior.name };
        const direct = visOf(message)?.toAvatar === viewer.avatar;
        if (!direct) {
            const roster = [...members.filter(person => person.avatar !== viewer.avatar), viewer];
            if (!sameIdentity(byName(viewer.name, roster, {}), viewer)) return false;
        }
        return canRead(message, viewer, [viewer]) && knowsFromAudience(record, viewer, 'user');
    };
    const recordWitnesses = (message, record) => speakers.filter(person =>
        memberByAvatar.get(person.avatar)?.length === 1 && sameIdentity(byName(person.name, members, {}), person)
        && status(person.avatar, message.pos, true) === 'present'
        && canRead(message, person, []) && knowsFromAudience(record, person, 'card'));
    const stableSourceId = ref => {
        const birth = ref?.birth;
        if (birth || !ref?.sid) return birth ?? null;
        // 升号后的共同历史使用原出生号。在别处另录同字同号时，仍须实际位于共同历史。
        for (const origin of history.keys) {
            if (!origins.has(origin)) origins.set(origin, readRequestMeta(store.getRawMeta('request_source_life:' + origin), null));
            for (const [born, promotion] of Object.entries(origins.get(origin)?.promoted ?? {})) {
                if (promotion.sid !== ref.sid || promotion.version !== versionKey(ref.fp, ref.sw, ref.sentAt)) continue;
                if (history.where({ ...ref, origin, pos: promotion.pos, anchor: 'text' }) === ref.pos) return born;
            }
        }
        return ref.sid;
    };

    const quoteAt = (ref, quote) => {
        const m = locate(ref);
        return m && quotePosition(m.text, quote) != null ? m : null;
    };
    // 静音只限制现在的核验。已核过的旧事实仍核原卡、采用稿和发生时的区间。
    const status = (avatar, pos, verified) => presenceAt(anchors, avatar, pos, verified ? priorPresence : presence).status;
    // 后台复核已存证据时，采用稿的原卡可以已经退群。在场仍按原楼独立核对。
    const departedActor = m => {
        if (!historical || memberByAvatar.has(m.speaker)) return null;
        const person = { avatar: m.speaker, name: m.name };
        return isCard(person) ? person : null;
    };
    const rosterActor = (m, verified) => {
        if (!m || m.hidden || m.is_user || ['user', 'narrator'].includes(m.speaker)) return null;
        const group = memberByAvatar.get(m.speaker);
        const person = group?.length === 1 ? resolveIdentity(verified ? members : speakers, { avatar: m.speaker }).person : null;
        const sender = person ?? (verified ? departedActor(m) : null);
        return sender && namedAs(sender, m.name) ? sender : null;
    };
    const actor = (m, verified) => fromMessage(m) ? rosterActor(m, verified) : null;
    const sourceMatchesSender = (m, sender, tag) => !!sender && tag !== false
        && (!tag?.fromAvatar || tag.fromAvatar === sender.avatar) && (!tag?.from || namedAs(sender, tag.from))
        && (tag?.way !== '电话' || callAudienceOf(m)?.avatar === sender.avatar);
    const channelOf = (m, { verified = false } = {}) => {
        const sender = actor(m, verified), tag = visOf(m);
        if (!sourceMatchesSender(m, sender, tag)) return null;
        if (tag?.way === '消息') return '消息';
        if (tag?.way === '电话') return '电话';
        return status(sender.avatar, m.pos, verified) === 'present' ? '当面' : null;
    };
    const addressedTo = (tag, recipient, scope) => {
        if (!tag?.to && !tag?.toAvatar || tag?.toAvatar && tag.toAvatar !== recipient.avatar) return false;
        if (!tag.to || tag.to === 'user' && recipient.avatar === 'user') return true;
        return tag.toAvatar ? namedAs(recipient, tag.to) : sameIdentity(byName(tag.to, scope, {}), recipient);
    };
    const isTarget = (m, who, { verified = false } = {}) => {
        if (who === 'user') return true;
        if (!validWords(who) || who === 'narrator') return false;
        const group = memberByAvatar.get(who);
        return who !== m.speaker && group?.length === 1 && (verified || group[0].disabled !== true);
    };
    const directlyCalledAt = (text, start, name) => {
        const left = text.slice(0, start).replace(/[^\S\r\n]+$/u, '');
        const right = text.slice(start + name.length).replace(/^[^\S\r\n]+/u, '');
        return (!left || /[\p{P}\r\n]$/u.test(left)) && /^[\p{P}\r\n]/u.test(right);
    };
    const crossesAddressee = (text, from, to, address, recipient, scope) => {
        const names = new Set(scope.map(person => person.name));
        for (const name of names) {
            if (!validWords(name) || sameIdentity(byName(name, scope, {}), recipient)) continue;
            let at = text.indexOf(name, from);
            while (at >= 0 && at < to) {
                const outside = at + name.length <= address || at >= address + recipient.name.length;
                const label = text.slice(at + name.length, to).trimStart().startsWith('：')
                    || text.slice(at + name.length, to).trimStart().startsWith(':');
                if (outside && (directlyCalledAt(text, at, name) || label)) return true;
                at = text.indexOf(name, at + name.length);
            }
        }
        return false;
    };

    const speechQuotes = new Map([['“', '”'], ['‘', '’'], ['「', '」'], ['『', '』'], ['"', '"']]);
    const speechBlocks = text => {
        const active = [], blocks = [];
        for (let at = 0; at < text.length; at++) {
            const mark = text[at];
            if (active.at(-1)?.close === mark) {
                const { start } = active.pop();
                if (!active.length) blocks.push({ start, end: at + 1 });
            } else if (speechQuotes.has(mark)) {
                active.push({ start: at, close: speechQuotes.get(mark) });
            }
        }
        if (active.length) blocks.push({ start: active[0].start, end: text.length });
        return blocks;
    };
    const crossesSpeech = (text, afterName, address, start, end) => speechBlocks(text).some(block => {
        if (block.start < address && address < block.end)
            return end > block.end && contentEnd(text.slice(block.end, end)) > 0;
        return block.start >= afterName && block.start < end && block.end > start
            && /\p{Sentence_Terminal}/u.test(text.slice(afterName, block.start));
    });
    const sameAddress = (message, quote, utterance, recipient, audienceAt, scope, matter, earlier) => {
        const from = quotePosition(message.text, quote), requestAt = quotePosition(quote, utterance);
        if (from == null || requestAt == null || audienceAt == null) return false;
        const start = from + requestAt, address = from + audienceAt, end = start + utterance.length;
        const named = quotePosition(utterance, matter);
        const focus = start + (named ?? contentEnd(utterance));
        const afterName = address + recipient.name.length;
        const text = message.text;
        if (focus < afterName || !directlyCalledAt(text, address, recipient.name)
            || /\p{Sentence_Terminal}/u.test(text.slice(Math.min(start, address), address))
            || crossesSpeech(text, afterName, address, start, end)
            || crossesAddressee(text, Math.min(start, address), end, address, recipient, scope)) return false;
        // 称呼所在句可以引出请求。再越过一整句时，该句须有同楼已逐项核实的请求原文。
        const between = text.slice(afterName, focus);
        const marks = [...between.matchAll(/\p{Sentence_Terminal}+/gu)];
        return marks.slice(1).every((mark, i) => {
            const previous = marks[i];
            const lineStart = afterName + previous.index + previous[0].length;
            const lineEnd = lineStart + contentEnd(text.slice(lineStart, afterName + mark.index));
            return lineEnd === lineStart || earlier.some(span => {
                const sentence = requestSentence(text, span);
                return sentence?.start === lineStart && sentence.end === lineEnd;
            });
        });
    };

    const firstHop = (m, who, way, quote, { verified = false, earlier = [], preview = false } = {}) => {
        if (!way || way !== channelOf(m, { verified }) || m.speaker === who || who === 'user') return null;
        const group = memberByAvatar.get(who);
        if (group?.length !== 1 || !verified && group[0].disabled === true) return null;
        const recipient = group[0], scope = verified ? [recipient] : speakers;
        const tag = visOf(m), call = callAudienceOf(m);
        const directed = () => addressedTo(tag, recipient, scope);
        if (way === '消息') return directed() ? {} : null;
        if (way === '电话') return call && (directed()
            || !tag?.to && !tag?.toAvatar && call.mode === '外放' && m.callContext.room?.includes(who)) ? {} : null;
        if (status(who, m.pos, verified) !== 'present') return null;
        if (tag?.to || tag?.toAvatar) return directed() ? {} : null;
        if (!sameIdentity(byName(recipient.name, scope, {}), recipient)) return null;
        if (preview) return quote.includes(recipient.name) ? {} : null;
        const prior = player(m.pos), start = quotePosition(m.text, quote);
        if (start == null) return null;
        const listeners = prior ? [...members, { avatar: 'user', name: prior.name }] : members;
        const own = quotePosition(quote, recipient.name);
        if (sameAddress(m, quote, quote, recipient, own, listeners, null, [])) return { address: start + own };
        // 原稿同楼的另一分项已证明向此人提出，才可以续用那一处称呼。
        const previous = earlier.findLast(span => Number.isSafeInteger(span.address) && span.end <= start
            && contentEnd(m.text.slice(span.end, start)) === 0);
        if (previous && sameAddress(m, m.text, quote, recipient, previous.address, listeners, null, earlier))
            return { address: previous.address };
        return null;
    };
    const hear = (m, who, way, quote, playerSource = null, {
        verified = false, audience = null, utterance = null, matter = null, earlier = [], preview = false,
    } = {}) => {
        if (who !== 'user') return !!firstHop(m, who, way, quote, { verified, earlier, preview });
        if (!way || way !== channelOf(m, { verified }) || m.speaker === who) return false;
        const tag = visOf(m);
        const prior = player(m.pos);
        if (!prior || prior !== locate(playerSource)) return false;
        const recipient = { avatar: 'user', name: prior.name }, scope = verified ? [recipient] : [...speakers, recipient];
        const audienceAt = quotePosition(quote, audience?.引文);
        const utteranceAt = quotePosition(quote, utterance);
        if (audience?.身份 !== 'user' || audienceAt == null || utteranceAt == null) return false;
        const directed = addressedTo(tag, recipient, scope);
        if (tag?.to || tag?.toAvatar) {
            if (!directed) return false;
        }
        if (way === '消息' || way === '电话') return audience.方式 === '指定接收' && directed;
        if (['电话', '消息'].includes(visOf(prior)?.way) || callAudienceOf(prior) || visOf(prior) === false) return false;
        if (audience.方式 === '指定接收') return directed;
        if (audience.方式 === '单聊') return (verified ? priorPresence : presence).solo === m.speaker
            || verified && !group && !!departedActor(m);
        return audience.方式 === '直呼' && namedAs(recipient, audience.引文)
            && sameIdentity(byName(prior.name, scope, {}), recipient)
            && sameAddress(m, quote, utterance, recipient, audienceAt, [...members, recipient], matter, earlier);
    };
    const initiator = (m, owner, { verified = false } = {}) => {
        const sender = actor(m, verified);
        return !!sender && sender.avatar === owner;
    };
    // 记录的来源已定位到采用稿。用落账时核实的牵头卡复核当时的真实发言者。
    const recordSpeaker = (m, holder, owner) => {
        if (!m || m.hidden || m.is_user || !isCard({ avatar: m.speaker })) return false;
        const sender = { avatar: m.speaker, name: m.name };
        return sender.avatar === holder && sender.avatar === owner && sourceMatchesSender(m, sender, visOf(m));
    };
    const playerReference = (playerSource, ref, utterance) => {
        const prior = locate(playerSource);
        if (!prior?.is_user || ref?.身份 !== 'user' || quotePosition(utterance, ref.引文) == null || ref.引文 === utterance) return false;
        const recipient = { avatar: 'user', name: prior.name };
        return !members.some(person => validWords(person.name) && !namedAs(recipient, person.name) && ref.引文.includes(person.name));
    };
    // 称呼可以证明受话者或主体；单独出现时不能证明提出、转述、撤回或所求行动。
    const requestExcerpt = (message, scope, quote) => {
        if (quotePosition(scope, quote) == null) return false;
        const text = withoutEdges(quote), prior = player(message.pos);
        const subjects = prior ? [...members, { avatar: 'user', name: prior.name }] : members;
        return !subjects.some(person => validWords(person.name) && namedAs({ ...person, name: withoutEdges(person.name) }, text));
    };
    const requestQuoteAt = (ref, quote) => {
        const message = locate(ref);
        return message && requestExcerpt(message, message.text, quote) ? message : null;
    };
    return { history, messages, byPos, player, playerFloor, locatePlayerFloor, fromMessage, stableSourceId, canRead, playerReadsRecord, recordWitnesses, locate, quoteAt, requestQuoteAt, requestExcerpt, initiator, recordSpeaker, channelOf, hear, firstHop, isTarget, playerReference };
}
