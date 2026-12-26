// 浏览器侧的纯函数：认说话人、算消息指纹、分批。与后台 core/store.mjs 的 fingerprint 必须一致。
// 指纹用纯 JS 的 SHA-256：crypto.subtle 只在 https/localhost 下可用，远程经端口映射玩时是 http。

const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(text) {
    const data = new TextEncoder().encode(text);
    const bitLength = data.length * 8;
    const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6);
    padded.set(data);
    padded[data.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000));
    view.setUint32(padded.length - 4, bitLength >>> 0);
    const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let offset = 0; offset < padded.length; offset += 64) {
        for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4);
        for (let i = 16; i < 64; i++) {
            const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
            const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
        }
        let [a, b, c, d, e, f, g, hh] = h;
        for (let i = 0; i < 64; i++) {
            const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
            const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
            hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
        }
        h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }
    return [...h].map(x => x.toString(16).padStart(8, '0')).join('');
}

export function fingerprint(isUser, speaker, text) {
    return sha256Hex(`${isUser ? 1 : 0}\u0001${speaker}\u0001${text}`).slice(0, 32);
}

// 用户在消息上点的剧情日期：day＝从这条起算新的一天｜same＝这里没有跨天｜d:N＝这条是第 N 天；后面可以带 @时段（10/3）
export const validDayMark = k => typeof k === 'string' && k !== '' && /^(?:day|same|d:\d{1,4})?(?:@(?:早上|上午|中午|下午|傍晚|晚上|深夜|凌晨))?$/.test(k);

// 镜头（N-276）：系统建的"旁白"卡只是让酒馆能生成的载体，它写的消息和 /sys 旁白一样记 narrator——后台不把它当人。
export const CAMERA_FLAG = 'rp_emergence_camera';
export const isCamera = ch => !!ch?.data?.extensions?.[CAMERA_FLAG];
// ---- 认人主件（T163）：「哪几行是名册里在用的」「有没有卡」「是不是路人」只在这里答，别处不自己过滤「不用」 ----
// 在用＝没标「不用」。标了「不用」的卡在任何判断里都不存在。
export const inUse = e => !!e && e.role !== '不用';
// 在用的名册：滤掉「不用」；本局明确选过的卡（cardChoices：{ 名字: 头像 | { avatar } }）照留；face: 新面孔照留。
export function activeRoster(roster, { choices = {} } = {}) {
    const chosen = new Set(Object.values(choices ?? {}).map(c => typeof c === 'object' ? c?.avatar : c).filter(Boolean));
    return (roster ?? []).filter(e => inUse(e) || chosen.has(e?.avatar));
}
// 有卡＝在用、头像是图片。「不用」的卡和 face: 新面孔都不是「有卡」，但只有后者是路人（见 strangersOf）。
export const isCard = e => inUse(e) && /\.(png|webp|jpe?g|gif)$/i.test(String(e.avatar ?? ''));
// 路人＝在用名册（activeRoster 的结果）里没卡的行，而且这个名字没有被在用的卡占着。
export const strangersOf = active => {
    const held = new Set((active ?? []).filter(isCard).map(e => e.name));
    return (active ?? []).filter(e => e?.name && !isCard(e) && !held.has(e.name));
};
// 前后台共用的身份裁决。未给成员范围时只做严格唯一匹配（历史事实等读口）。
// 给了范围则依次认精确文件、本局选择、群内唯一；明确文件失配不能换同名卡。
export function resolveIdentity(roster = [], ref, { missingAvatarFallback = false, members = null, identityChoices = {} } = {}) {
    const value = typeof ref === 'string' ? { name: ref } : ref ?? {};
    const name = value.name ?? value.who;
    const unique = rows => [...new Map(rows.map(e => [e.avatar ?? e.name, e])).values()];
    const failed = rows => ({ status: rows.length ? 'ambiguous' : 'unmatched', person: null, candidates: rows.map(e => e.avatar) });
    if (value.avatar) {
        const exact = unique(roster.filter(e => e.avatar === value.avatar));
        if (exact.length === 1) return { status: 'exact', person: exact[0] };
        if (!missingAvatarFallback) return failed([]);
    }
    const choice = identityChoices?.[name];
    const saved = typeof choice === 'object' ? choice?.avatar : choice;
    if (saved) {
        const chosen = unique(roster.filter(e => e.avatar === saved));
        return chosen.length === 1 ? { status: 'chosen', person: chosen[0] } : failed([]);
    }
    const inside = members == null ? null : new Set(members.map(m => typeof m === 'string' ? m : m?.avatar));
    const matches = unique(roster.filter(e => name && e.name === name
        && (!inside || inside.has(e.avatar) && inUse(e))));
    return matches.length === 1 ? { status: 'unique', person: matches[0] } : failed(matches);
}
export function cardNamedInGroup(characters, groupAvatars, who, avatar = null, identityChoices = {}) {
    return resolveIdentity(characters, { name: who, avatar }, { members: groupAvatars, identityChoices }).person;
}
// 只关原本开着的条目；保留不等于替用户打开原本关着的条目。
export function cameraPromptPlan(order, { keep = [], covered = [], hasPhi = false } = {}) {
    const allowed = new Set(['chatHistory', 'worldInfoBefore', 'worldInfoAfter', 'main', ...keep, ...covered]);
    if (hasPhi) allowed.add('jailbreak');
    return { disable: order.filter(e => e.enabled && !allowed.has(e.identifier)).map(e => e.identifier) };
}
// 全局世界书里可能有规则书（"演他""每个角色都优先抓自己关注的点"），那是给角色的，不该给旁白。
// ST 的选中列表照旧给角色那几轮用；这里只算出旁白那一轮要临时拿掉哪几本（用户取消勾的、而且当下选中的）。
export function cameraBookPlan(selected, books = []) {
    const remove = new Set((books ?? []).filter(b => b?.keep === false).map(b => String(b.name ?? '')));
    return (selected ?? []).filter(name => remove.has(String(name))).map(name => String(name));
}
let cameraAvatar = null;
export function setCamera(avatar) { cameraAvatar = avatar || null; }

// 谁说的：角色认卡文件名（两个同名角色也分得开），用户统一记 user，旁白记 narrator。
export function speakerOf(message, fallbackAvatar = null) {
    if (message.is_user) return 'user';
    if (message.extra?.type === 'narrator') return 'narrator';
    const avatar = message.original_avatar || fallbackAvatar;
    if (cameraAvatar && avatar === cameraAvatar) return 'narrator';
    return avatar || `name:${message.name ?? ''}`;
}

// 同一个消息对象没改过就不重算。
const cache = new WeakMap();
export function fingerprintMessage(message, speaker) {
    const text = String(message.mes ?? '');
    const hit = cache.get(message);
    if (hit && hit.text === text && hit.speaker === speaker && hit.isUser === !!message.is_user) return hit.fp;
    const fp = fingerprint(!!message.is_user, speaker, text);
    cache.set(message, { text, speaker, isUser: !!message.is_user, fp });
    return fp;
}

export function sequenceWindow(chat) {
    let pending = false;
    // 末尾正在生成的那条（酒馆先放一条空的再往里写）不同步：它的指纹是"这个人的空消息"，人人一样，
    // 同步过去会被当成改稿，把好几条不相干的消息串成一条链（试玩 10/7：昨天的"此刻的样子"跑到了今天这条上）
    let end = chat.length;
    while (end > 0 && !chat[end - 1]?.is_user && !String(chat[end - 1]?.mes ?? '').trim()) {
        const m = chat[end - 1];
        if (Array.isArray(m.swipes) && m.swipes.some(s => typeof s === 'string' && s.trim())) { pending = true; break; }
        end--;
    }
    return { end, pending };
}

// 显式选择只在原生发送事件当下给新追加的玩家楼赋号，旧楼补号仍走原来的备份核对。
export function captureRequestChoiceReply(chat, before, pos, newId) {
    if (pos !== before.length || chat.length !== pos + 1 || !before.every((row, i) => row === chat[i])) return null;
    const row = chat[pos];
    if (!row?.is_user || row.is_system || row.hidden || before.includes(row)
        || row.rpeSourceId != null || row.extra?.rpeSourceId != null) return null;
    const sid = newId();
    if (typeof sid !== 'string' || !sid.trim() || chat.some(m => m?.extra?.rpeSourceId === sid || m?.rpeSourceId === sid)) return null;
    row.extra = { ...row.extra, rpeSourceId: sid };
    return { row, pos, sid, fp: fingerprintMessage(row, speakerOf(row)) };
}

export function requestChoiceRowMatches(chat, { pos, sid, fp, row }) {
    const message = chat?.[pos];
    return !!(typeof sid === 'string' && sid.trim() && message?.is_user && !message.is_system && !message.hidden && (!row || row === message)
        && sameFloor({ sid }, { sid: message.extra?.rpeSourceId }) === true
        && (message.rpeSourceId == null || sameFloor({ sid }, { sid: message.rpeSourceId }) === true)
        && chat.filter(m => m?.extra?.rpeSourceId === sid || m?.rpeSourceId === sid).length === 1
        && (fp == null || sameText(fingerprintMessage(message, speakerOf(message)), fp)));
}

export function sequenceRevision(message, speaker, f, generating, tail) {
    let w = Number.isInteger(message.swipe_id) ? message.swipe_id : 0;
    let swipes, pending = false;
    if (Array.isArray(message.swipes)) {
        swipes = Array.from({ length: message.swipes.length }, (_, i) =>
            typeof message.swipes[i] === 'string' && message.swipes[i].trim()
                ? fingerprint(!!message.is_user, speaker, message.swipes[i]) : null);
        if (swipes[w] !== f) {
            const matches = swipes.flatMap((fp, i) => fp === f ? [i] : []);
            if (w >= swipes.length && matches.length === 1 && !generating) w = matches[0];
            else pending = true;
        }
    }
    if (!generating?.preparing && (generating?.message === message || (generating?.active && message === tail && !message.is_user))) pending = true;
    return { w, swipes, pending };
}

// 当前聊天 → 序列（每条的指纹）＋ 按指纹找正文的表。
export function buildSequence(chat, fallbackAvatar = null, generating = null, roster = [], ignoredMarks) {
    const seq = [];
    const bodies = new Map();
    const window = sequenceWindow(chat);
    const { end } = window;
    let pending = window.pending;
    for (const message of liveShares(chat).slice(0, end)) {
        const speaker = speakerOf(message, fallbackAvatar);
        const f = fingerprintMessage(message, speaker);
        const { w, swipes, pending: revisionPending } = sequenceRevision(message, speaker, f, generating, chat[end - 1]);
        if (revisionPending) pending = true;
        const k = message.extra?.rp_day;   // 用户点的剧情日期：day＝从这条起算新的一天｜same＝这里没有跨天｜d:N＝这条是第 N 天
        const draft = !message.is_user && !message.is_system ? message.extra?.rp_status?.[w] : null;
        const status = sameText(draft?.fp, f) && statusMark(draft.raw, { legacy: true });
        let b = message.extra?.rp_board;
        const ignored = ignoredMarks?.get(seq.length);
        if (b?.people && (ignored || Object.values(b.people).some(value => value?.rpeDecision))) {
            const people = Object.fromEntries(Object.entries(b.people).flatMap(([key, value]) => {
                if (ignored?.has(key) || message.hidden || message.is_system) return [];
                if (!liveBoardDecision(value, message, f) || !uniqueBoardDecision(value, message, chat)) return [];
                const way = boardRemoteWay(value);
                return [[key, value?.rpeDecision ? way ? { status: value.status, way } : value.status : value]];
            }));
            b = { ...b, people };
        }
        // w：正在用的是第几版左滑（后台据此分清"改了这一条"和"左滑换了一版"，N-271）
        const v = visibilityTag(message.extra?.rp_vis);
        const audiences = (Array.isArray(message.extra?.rp_call_audience) ? message.extra.rp_call_audience : [])
            .filter(a => sameText(a?.fp, f) && typeof a.avatar === 'string' && CALL_AUDIENCES.includes(a.mode));
        if (audiences.length) b = { ...b, callAudience: audiences };
        // T273：点了「未接通」的那一楼，交给后台补记给对方本人
        const missed = callsOn(message).filter(m => m.type === 'missed');
        if (missed.length) b = { ...b, missedCall: missed.map(m => ({ avatar: m.avatar })) };
        // T275：现场楼上的占位句指向哪个收件人
        // 只有玩家看得见的动作楼：正文不带给后台（记账、场记、规划都读不到）
        if (message.extra?.rp_dm_unseen) b = { ...b, unseen: true };
        const note = dmNoteOf(message);
        if (note) b = { ...b, dmNote: { avatar: note.avatar, name: note.name, ...(note.to ? { to: note.to } : {}), ...(note.quiet ? { quiet: true } : {}) } };
        // i：这一楼的编号（T168；重号由后台主件查重，这里原样带）
        const i = typeof message.extra?.rpeSourceId === 'string' && message.extra.rpeSourceId.trim() ? message.extra.rpeSourceId : null;
        seq.push({
            f, h: !!message.is_system, d: message.send_date == null ? null : String(message.send_date), w,
            ...(swipes ? { swipes } : {}), ...(validDayMark(k) ? { k } : {}),
            ...(status ? { status: { ...status, fp: draft.fp } } : {}),
            ...(b && typeof b === 'object' ? { b: JSON.stringify(b).slice(0, 4000) } : {}), v, ...(i ? { i } : {}),
        });
        // l：生成这条时酒馆真触发的世界书（扩展记在 extra.rp_lore 上）
        const l = Array.isArray(message.extra?.rp_lore) ? message.extra.rp_lore.filter(k => typeof k === 'string') : [];
        if (!bodies.has(f)) bodies.set(f, { f, u: !!message.is_user, s: speaker, n: message.name ?? null,
            t: String(message.mes ?? ''), ...(l.length ? { l } : {}), ...(v ? { v } : {}), ...(message.extra?.rp_dm_unseen ? { x: 1 } : {}) });   // x：只有玩家看得见的动作，后台不存正文
    }
    if (seq.length) seq[0].visVersion = 1; // 序列首楼标协议版本，同一包重送时沿用。
    return { seq, bodies, pending, doorHandoffs: doorHandoffs(chat.slice(0, end), fallbackAvatar, roster) };
}

// T275：一次发送的两条。私信楼 extra.rp_vis＋rp_dm={ id, … }；现场楼 extra.rp_dm_note={ id, avatar, name }（占位句是程序写的）
export const dmNoteOf = message => { const n = message?.is_user ? message.extra?.rp_dm_note : null; return n?.name ? n : null; };
// 现场楼那一句（程序写的）：names 收件人，shown 这次给谁看了，quiet 悄悄（旁人只看见小动作）
export const dmNoteText = (names, { shown = [], quiet = false } = {}) => quiet ? '有点心不在焉，手上有小动作。'
    : `给${[names].flat().join('、')}${[names].flat().length > 1 ? '各' : ''}发了条消息${shown.length ? `，拿给${shown.join('、')}看了` : ''}。`;
// 点旧消息给看时给在场人的一句：who 正要接话的角色，names 给看给了谁
export const showNotice = (names, who, userName = '玩家', peerName = '对方') => names.includes(who) ? `（${userName}刚把和${peerName}的消息拿给你看了。）` : `（${userName}只把和${peerName}的消息给${names.join('、')}看了，没给你看。）`;

// 玩家发出的私信楼
export const isDmRow = m => !!m?.is_user && !!m.extra?.rp_dm;
export function dmNotice(chat, through, avatar, userName = '玩家', present = () => false) {
    const names = [];
    for (let at = Math.min(through, chat.length - 1); at >= 0 && chat[at]; at--) {
        const row = chat[at];
        if (row.is_system) continue;
        if (!row.is_user) break;
        if (dmNoteOf(row) || !isDmRow(row)) break;
        const to = row.extra.rp_vis;
        if (to.toAvatar === avatar || !present(avatar, at) || to.seen?.[avatar]?.on) return '';
        if (!to.quiet) names.unshift(to.to);
    }
    return names.length ? `${userName}刚给${names.join('、')}${names.length > 1 ? '各' : ''}发了条消息，内容没给你看。` : '';
}

// 回信（LX05）。一切记在私信楼的 extra.rp_dm 上：{ id, roll（掷到回／没回，false＝没回）, asked（点过“让他现在回”）, done（点过“已经回了”） }
// 不另存“回过没有”：私信楼之后有他的回复楼，或某一楼的代回行报了他，就算回过。全按楼上现有内容算，改稿、左滑、删楼自己跟着变
const LINE = /^【代回｜([^【】\r\n]{1,120})】$/;
export const proxyMark = line => { const m = typeof line === 'string' && LINE.exec(line.trim()); return m ? m[1].split(/[、,，]/).map(x => x.trim()).filter(x => x && x !== '无') : null; };
// 从末尾最多看两行，和状态行各读各的；返回 { names, text（去掉代回行的正文） }
export function takeProxyLine(text) {
    const lines = String(text ?? '').trimEnd().split('\n');
    for (let at = lines.length - 1; at >= Math.max(0, lines.length - 2); at--) {
        if (lines[at].trim().startsWith('【代回')) return { names: proxyMark(lines[at]), text: [...lines.slice(0, at), ...lines.slice(at + 1)].join('\n').trimEnd() };
    }
    return null;
}
// 代回记在那条回复的这一稿上（换稿从 extra 里取当前稿号的那份）
const proxyOf = m => m?.extra?.rp_proxy?.[m.swipe_id ?? 0] ?? null;
export function captureProxy(message) {
    if (!message || message.is_user || message.is_system) return false;
    const found = takeProxyLine(message.mes);
    if (!found) return false;
    const swipe = message.swipe_id ?? 0;
    message.mes = found.text;
    if (Array.isArray(message.swipes)) message.swipes[swipe] = found.text;
    if (found.names) message.extra = { ...message.extra, rp_proxy: { ...message.extra?.rp_proxy, [swipe]: found.names } };
    return true;
}
const replyFrom = (m, to) => !m.is_user && !m.is_system && (m.original_avatar ?? '') === to.toAvatar;
/**
 * 还在等回信的收件人：[{ avatar, name, at（最后一条私信的楼）, row, asked, done, roll, unsure }]。同一人的几条并成一项（只回一次）。
 * unsure＝掷到过回以外的情形：等回信的几轮里在场角色写了话却没报代回行（状态栏开着时代回行是要报的）
 */
export function waitingReplies(chat, { expectProxy = false } = {}) {
    const open = new Map();
    for (const [at, m] of (chat ?? []).entries()) {
        if (isDmRow(m)) {
            const { toAvatar: avatar, to: name } = m.extra.rp_vis ?? {};
            if (avatar) open.set(avatar, { avatar, name, at, row: m, roll: m.extra.rp_dm.roll, asked: !!m.extra.rp_dm.asked, done: !!m.extra.rp_dm.done, unsure: false, quiet: !!m.extra.rp_vis.quiet });
            continue;
        }
        if (m.is_user || m.is_system) continue;
        for (const [avatar, item] of open) {
            if (replyFrom(m, { toAvatar: avatar }) && (m.extra?.rp_vis?.way === '消息' || m.extra?.rp_dm_reply)) { open.delete(avatar); continue; }
            const names = proxyOf(m);
            if (names?.includes(item.name)) open.delete(avatar);
            else if (expectProxy && item.roll === true && !names && !replyFrom(m, { toAvatar: avatar })) item.unsure = true;
        }
    }
    return [...open.values()].filter(x => !x.done);
}
// 掷一次：enabled=false 就是每次都回
export const rollReply = (percent, random = Math.random) => random() * 100 < (Number.isFinite(percent) ? percent : 50);
// 这一回该叫谁回信：掷到回的、或点了“让他现在回”的。代回情况不明的不自动叫
export const dueReplies = list => list.filter(x => x.asked || x.roll === true && !x.unsure);
export const PROXY_PROMPT = names => `${names.join('、')}在等回信。如果你这一段里替谁写了给{{user}}的回信，在状态行前面单独多写一行：【代回｜名字】；没有替人写就写【代回｜无】。`;

// 等回应的一套计数（T277；未接通回找、对方追加消息共用）：隔满 12 条或过一个时段算一次
export const WAIT_MSGS = 12, MAX_TRIES = 3;
export function partsBetween(a, b, parts) {
    const days = (b?.day ?? 0) - (a?.day ?? 0);
    const i = parts.indexOf(a?.part), j = parts.indexOf(b?.part);
    return days * (parts.length || 1) + (i >= 0 && j >= 0 ? j - i : 0);   // 一格里不分时段的（小时尺度）：一格算一段
}
export const waitedEnough = (fromPos, lastPos, gap = 0) => lastPos - fromPos >= WAIT_MSGS || gap >= 1;
// 对方发来消息、玩家还没回的：[{ avatar, name, at（他最后一条）, count（这一串里他发了几条）, quiet, stopped, seen }]
// 全按楼上现有内容算：发给他私信、接通过电话就清掉；改稿、左滑、删楼自己跟着变
export function followThreads(chat) {
    const open = new Map(), quiet = new Set();
    for (const [at, m] of (chat ?? []).entries()) {
        const v = m.extra?.rp_vis;
        if (isDmRow(m)) {
            if (v?.toAvatar) { open.delete(v.toAvatar); if (v.quiet) quiet.add(v.toAvatar); else quiet.delete(v.toAvatar); }
            continue;
        }
        for (const e of m.extra?.rpePresenceOpen ?? []) if (e?.way === '电话') open.delete(e.avatar);
        const avatar = v?.fromAvatar ?? m.original_avatar;
        if (!m.is_user && !m.is_system && v?.way === '消息' && !v.toAvatar && avatar) {
            const old = open.get(avatar);
            open.set(avatar, { avatar, name: v.from ?? m.name, at, count: (old?.count ?? 0) + 1, quiet: quiet.has(avatar), stopped: !!old?.stopped, seen: !!m.extra.rp_follow_seen });
        }
        for (const stopped of m.extra?.rp_follow_stop ?? []) { const x = open.get(stopped); if (x) x.stopped = true; }
    }
    return [...open.values()];
}
// 这一轮该谁追加：玩家最后一句以后还没人追加过；没打住、不满三次、等够了的里面等得最久的
export function followNext(chat, gap = () => 0, skip = () => false) {
    const round = (chat ?? []).findLastIndex(m => m.is_user);
    if ((chat ?? []).slice(round + 1).some(m => m.extra?.rp_follow || m.extra?.rp_follow_stop)) return null;
    return followThreads(chat).filter(x => !x.stopped && x.count <= MAX_TRIES && !skip(x) && waitedEnough(x.at, chat.length - 1, gap(x)))
        .sort((a, b) => a.at - b.at)[0] ?? null;
}
export const followStop = text => /^[\s"“”「」]*【不发】[\s。"“”「」]*$/.test(String(text ?? ''));
// from、to：{ day, part }；读不到剧情时间＝null
export function followSpan(from, to, scale) {
    if (!from || !to || !Number.isFinite(to.day - from.day)) return null;
    const days = to.day - from.day;
    if (scale?.unit && scale.unit !== '天') return days > 0 ? `${days}${scale.word}` : '好一会儿';
    if (days <= 0) return from.part === to.part ? '好一会儿' : '半天';
    return days === 1 ? '从昨天起' : days === 2 ? '从前天起' : `${days}天`;
}
export const followPrompt = ({ userName = '对方', span = null, last = '' }) => `（${userName}${span ? `已经${span}没有回复你了` : '有一阵子没有回复你了'}。你上次发的是：「${String(last).slice(0, 200)}」。你可以再发一条消息：催一句、关心一下、说别的，都按你自己的性子来；也可以就此打住。决定打住就只回复【不发】。）`;

// T278 拟稿：只用 generateRaw——不带任何角色卡、场记、状态板提示词，也不过生成拦截器。材料在这儿拼齐
// 聊天只给正文和玩家与这位收件人的往来；别人的私信、隐藏楼不给
export function draftRequest({ chat, peer, name, userName = '对方', persona = '', outside = '', hint = '', preset = '' }) {
    const lines = (chat ?? []).filter(m => !m.is_system && !m.extra?.rp_dm_unseen && (m.extra?.rp_vis?.way !== '消息' || (m.is_user ? m.extra.rp_vis.toAvatar : m.extra.rp_vis.fromAvatar) === peer))
        .slice(-20).map(m => `${m.extra?.rp_vis?.way === '消息' ? `（${m.is_user ? '发给' + name : name + '发来'}的消息）` : ''}${m.name}：${String(m.mes ?? '').slice(0, 600)}`);
    return {
        systemPrompt: (preset ? `${preset}\n\n以下是这一次的要求，和上面冲突时以这里为准。\n` : '') + `你替${userName}拟一条发给${name}的手机消息。只写消息正文，短，像随手打的字；不写动作、旁白、引号和称呼自己的前缀。${userName}明说了不提的事不要写进去。`,
        prompt: [persona ? `【${userName}是谁】\n${String(persona).slice(0, 1500)}` : '', lines.length ? `【最近的经过】\n${lines.join('\n')}` : '',
            outside.trim() ? `【${userName}这会儿在现场写的（不会发给${name}）】\n${outside.trim()}` : '', hint.trim() ? `【想说的意思】\n${hint.trim()}` : '',
            `现在写${userName}发给${name}的这一条消息。`].filter(Boolean).join('\n\n'),
    };
}
// 预设里启用着的文字提示词（聊天补全的 global 顺序）。会展开成某张角色卡内容的宏、写着本扩展宏（场记、状态板）的条目整条跳过；结构不认得＝空
const NOT_FOR_DRAFT = /\{\{\s*(?:char|description|personality|scenario|mesExamples|charPrompt|charInstruction|charJailbreak|charDepthPrompt|creatorNotes|group|rpe_)/i;
export const PRESET_MAX = 4000;
export function presetText(settings, substitute = s => s) {
    const order = Array.isArray(settings?.prompt_order) ? settings.prompt_order.find(x => x?.character_id === 100001)?.order : null;
    if (!Array.isArray(order) || !Array.isArray(settings.prompts)) return '';
    return order.filter(x => x?.enabled).map(x => settings.prompts.find(p => p?.identifier === x.identifier))
        .filter(p => p && !p.marker && typeof p.content === 'string' && !NOT_FOR_DRAFT.test(p.content))
        .map(p => substitute(p.content).trim()).filter(Boolean).join('\n\n').slice(0, PRESET_MAX);
}
// 模型输出里的状态行、代回行、开头的「消息：」、整段外面的引号去掉
export function cleanDraft(text) {
    let out = String(text ?? '').trim();
    out = (takeProxyLine(out)?.text ?? out).trim();
    const at = out.lastIndexOf('\n') + 1;
    if (statusMark(out.slice(at).trim())) out = out.slice(0, at).trim();
    out = out.replace(/^(消息|短信|发给[^：:\n]{0,12})[：:]\s*/, '').trim();
    const quoted = /^(?:“([^“”]*)”|「([^「」]*)」|"([^"]*)")$/.exec(out);
    return (quoted ? quoted[1] ?? quoted[2] ?? quoted[3] : out).trim();
}

// T273：电话按钮记在那一楼上的经过（extra.rp_calls：{ type: hangup|missed, avatar, name }）
export const callsOn = message => (Array.isArray(message?.extra?.rp_calls) ? message.extra.rp_calls : []).filter(m => m?.avatar && m.name);
// 给接话的在场角色的一句：挂断、未接通都只给标记以后第一位接话的在场角色（那条重新生成时还给）
// present(avatar, at)：第 at 楼他是不是当面在场（调用方用 presenceAt 答）。标记以后又拨过、接过电话的，这一句作废
export function callNotice(chat, through, avatar, userName = '玩家', present = () => false) {
    for (let at = Math.min(through, chat.length - 1); at >= 0; at--) {
        const mark = callsOn(chat[at]).at(-1);
        if (!mark) continue;
        if (mark.avatar === avatar || chat.slice(at).some(m => m.extra?.rpePresenceOpen?.some(e => e?.way === '电话'))) return '';
        if (!present(avatar, at) || !present(avatar, through + 1)) return '';
        // 旁白按卡上的标记认（speakerOf 答 narrator），不按名字
        const answered = chat.slice(at + 1, through + 1).some(m => !m.is_user && !m.is_system
            && !['narrator', mark.avatar].includes(speakerOf(m)) && present(speakerOf(m), at));
        if (answered) return '';
        return mark.type === 'hangup' ? `（${userName}刚挂断了和${mark.name}的电话。）` : `（${userName}刚才给${mark.name}打电话，没人接。）`;
    }
    return '';
}

// 按大致字节数分批上传，避免单次请求太大。
export function batches(items, maxChars = 400_000) {
    const out = [];
    let current = [], size = 0;
    for (const item of items) {
        const n = item.t.length * 3 + 200;
        if (current.length && size + n > maxChars) { out.push(current); current = []; size = 0; }
        current.push(item); size += n;
    }
    if (current.length) out.push(current);
    return out;
}

// 只送最近几轮（质量窗 9/29，用户：每轮送进提示词的聊天固定为多少轮，让素材、召回、对话示例和系统提示压过历史消息）：
// ST 按上下文长度把历史塞满，塞不下的对话示例先被挤掉（实测 32k 里历史占了三十来轮、两万三千字，示例时有时无）。
// historyRounds＝N 时只留最后 N 个"用户开口"起的消息；0＝不管（默认）。在别的扩展（群聊隔离）裁完之后再裁（manifest 的 loading_order 排在它后面）。
export function keepRecentRounds(chat, rounds, keep = null) {
    if (!(rounds > 0) || !Array.isArray(chat)) return 0;
    let seen = 0;
    for (let i = chat.length - 1; i >= 0; i--) {
        if (!chat[i]?.is_user || ++seen < rounds) continue;
        // keep：写给开口人的那几条（原楼序）留着；只留最新的一批，够他接话
        const kept = keep ? chat.slice(0, i).filter(keep).slice(-SHOW_LAST) : [];
        if (i > 0) chat.splice(0, i, ...kept);
        return i - kept.length;
    }
    return 0;
}

// ST 世界书按开口的角色筛（§5.4、N-252；后台 core/lore.mjs 判谁知道）：ST 加载条目时（WORLDINFO_ENTRIES_LOADED）
// 把开口的人不在名单里的条目拿掉（就地删，ST 接着用这几个数组）。后台还没判过的、内容改过的照留，收进 unknown 交给后台判。
// 名字对得上：一样，或者一个是另一个"·（"前面那截（和后台 sameLoreName 一样）。
const loreNorm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();
const loreHead = s => loreNorm(s).split(/[·（(]/)[0];
export const sameLoreName = (a, b) => !!a && !!b && (loreNorm(a) === loreNorm(b) || loreHead(a) === loreNorm(b) || loreNorm(a) === loreHead(b) || (!!loreHead(a) && loreHead(a) === loreHead(b)));
export function loreHash(text) {
    let h = 5381;
    const s = String(text ?? '');
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(16);
}
export function filterLore(lists, verdicts = {}, name = '') {
    const unknown = [];
    let removed = 0;
    for (const list of lists) {
        if (!Array.isArray(list)) continue;
        for (let i = list.length - 1; i >= 0; i--) {
            const e = list[i];
            if (!e || e.disable) continue;
            const key = `${e.world ?? ''}|${e.uid}`, hash = loreHash(e.content);
            const v = verdicts[key];
            if (!v || v.hash !== hash) { unknown.push({ key, hash, world: e.world ?? '', title: e.comment || (Array.isArray(e.key) ? e.key.join('、') : ''), text: String(e.content ?? '') }); continue; }
            if (name && !v.all && !(v.who ?? []).some(n => sameLoreName(n, name))) { list.splice(i, 1); removed++; }
        }
    }
    return { unknown, removed };
}

// 早些的回复换成大意（N-231）：哪几条要换——角色的回复里，最近 keep 条以外的（用户的话、系统消息、玩家第一次开口前的开场白不换）。返回下标，从后往前。
export function olderReplies(chat, keep = 8) {
    const out = [];
    let seen = 0;
    const k = Math.max(2, Number(keep) || 8);
    const opening = (chat ?? []).findIndex(m => m?.is_user);
    for (let i = (chat?.length ?? 0) - 1; i > Math.max(-1, opening); i--) {
        const m = chat[i];
        if (!m || m.is_user || m.is_system) continue;
        if (++seen > k) out.push(i);
    }
    return out;
}

// 后台那一格的几块放哪（D-116，用户 9/29：想在面板和 ST 的提示词管理里自己调位置）：
// 当前预设里有对应条目的（条目内容里写着 {{rpe_底子}} 这类宏、条目开着），交给宏，位置由预设定——用户在 ST 的提示词管理里拖拽、改深度；
// 预设里没有的，按面板设的位置用扩展提示放（places：各块插在倒数第几条之前；不设就用后台给的默认）。
// 返回 live（宏此刻的值）和 puts（要用扩展提示放的：[键, 文字, 位置 0＝跟在主提示词后面／1＝插进聊天, 深度]）。
// 用户 10/5（照 ST 文档：影响角色怎么做的写在角色定义之后，单纯的背景写在之前；记忆插在聊天记录之前）：
// 背景（world）跟在主提示词后面；想起的（recall）不再插进聊天里——后台没明说深度（depths.recall 是负数或没给）就放在聊天记录之前。
// 预设里没有条目时，ST 只能把"不插进聊天"的放在主提示词后面；要挪到角色定义之后、聊天记录之前，得把这几块加进预设。
export const SLOT_MACROS = ['rule', 'world', 'base', 'mid', 'recall', 'now', 'status'];
export function presetSlots(content) {
    return [...String(content ?? '').matchAll(/\{\{rpe_(rule|world|base|mid|recall|now|status)\}\}/gi)].map(match => match[1].toLowerCase());
}

export function planPlacement({ rule = '', text = '', parts = null, status = '', covered = new Set(), places = {}, depths = {} }) {
    const live = Object.fromEntries(SLOT_MACROS.map(k => [k, '']));
    const puts = [];
    const depth = (k, def) => (Number.isInteger(places[k]) && places[k] >= 0 ? places[k] : Number.isInteger(depths[k]) && depths[k] >= 0 ? depths[k] : def);
    const placeStatus = () => {
        if (covered.has('status')) live.status = status;
        else if (status) puts.push(['status', status, 1, depth('status', 0)]);
        return { live, puts };
    };
    if (covered.has('rule')) live.rule = rule;
    if (!parts) {
        if (!covered.has('rule') && rule) puts.push(['rule', rule, 0, 0]);
        if (covered.has('now')) live.now = text; else if (text) puts.push(['slot', text, 1, depth('now', 0)]);
        return placeStatus();
    }
    if (covered.has('world')) live.world = parts.world ?? ''; else if (parts.world) puts.push(['world', parts.world, 0, 0]);
    if (covered.has('base')) live.base = parts.base ?? '';
    const head = [covered.has('rule') ? '' : rule, covered.has('base') ? '' : parts.base].filter(Boolean).join('\n');
    if (head) puts.push(['rule', head, 0, 0]);
    const inChat = Number.isInteger(depths.recall) && depths.recall >= 0;
    if (covered.has('recall')) live.recall = parts.recall ?? '';
    else if (parts.recall) puts.push(inChat ? ['recall', parts.recall, 1, depths.recall] : ['recall', parts.recall, 0, 0]);
    for (const [k, key, def] of [['mid', 'mid', 4], ['now', 'slot', 4]]) {
        if (covered.has(k)) live[k] = parts[k] ?? '';
        else if (parts[k]) puts.push([key, parts[k], 1, depth(k, def)]);
    }
    return placeStatus();
}

const STATUS_PROMPT = `<status_board>
[状态板] 正文写完以后，最后单独起一行写状态板，格式照下面这行，一个字都不改：
【状态｜时段｜地点｜过夜：无/是｜跳过：无/具体多久｜场面：日常/亲密/紧张】
- 时段：早上、上午、中午、下午、傍晚、晚上、深夜，选一个。后半夜、天还没亮也写深夜。
- 地点：{{user}} 此刻在哪，或者正往哪去；隔着电话、消息的人在哪不写。
- 过夜：这一条里有人睡过了一夜、天亮了写「是」；午睡、打盹、睡下还没醒都写「无」。
- 跳过：这一条和上一条之间跳过了一段时间，就写多久（「3 天」「2 年」）；正文里只说「若干年后」就写「若干年」；没跳写「无」。
- 场面看这一条正在写什么。正在写和 {{user}} 的亲热、床戏，写「亲密」。正在打、逃、追，或写到正在发生的枪火、刀光，写「紧张」。其余写「日常」，拿不准写「不明」。
- 拿不准的那一栏写「不明」。这一行只给后台看，不算正文，不计字数。
</status_board>`;
export const statusPrompt = ({ active, user }) => active ? STATUS_PROMPT.replaceAll('{{user}}', () => user || '玩家') : '';

const STATUS_UNIT = '(?:天|日|年|载|个?月|旬|个?星期|个?礼拜|周|个?小时|个?钟头)';
export const vagueStatusSkip = new RegExp(`^(?:若干|数|几)\\s*${STATUS_UNIT}$`);
export const numericStatusSkip = new RegExp(`^((?=[0-9０-９]*[1-9１-９])[0-9０-９]{1,6}|[一二两三四五六七八九十百千万][零〇一二两三四五六七八九十百千万]{0,7})\\s*(${STATUS_UNIT})$`);
const STATUS_LINE = /^【状态｜(早上|上午|中午|下午|傍晚|晚上|深夜|凌晨|不明)｜([^｜【】\r\n]{1,160})｜过夜：(无|是|不明)｜跳过：([^｜【】\r\n]{1,24})(?:｜场面：([^｜【】\r\n]*))?】$/;
export function statusMark(line, { legacy = false } = {}) {
    if (typeof line !== 'string' || line.length > 220 || /[\r\n\u2028\u2029]/.test(line)) return null;
    // 已经剥离过的旧状态行保留地点、时段和跳时，睡下或醒来无法证明过了一夜。
    if (legacy) line = line.replace(/｜睡醒：(无|睡下|醒来|不明)｜跳过：/, (_, sleep) => `｜过夜：${sleep === '无' ? '无' : '不明'}｜跳过：`);
    const match = STATUS_LINE.exec(line);
    if (!match) return null;
    const [, part, place, overnight, skip, scene] = match;
    if (!place.trim() || !(['无', '不明'].includes(skip) || vagueStatusSkip.test(skip) || numericStatusSkip.test(skip))) return null;
    return { part, place: place.trim(), overnight, skip, raw: line,
        ...(scene === undefined ? {} : { scene: ['日常', '亲密', '紧张'].includes(scene) ? scene : '不明' }) };
}

export function captureStatusBoard(message, speaker, event = 'read', active = true) {
    if (!message || message.is_user || message.is_system || (!active && event !== 'edit')) return false;
    const swipe = message.swipe_id ?? 0, text = String(message.mes ?? '').trimEnd();
    const lineStart = text.lastIndexOf('\n') + 1;
    const mark = active ? statusMark(text.slice(lineStart).trim()) : null;
    const old = message.extra?.rp_status?.[swipe];
    const swipeInfo = message.swipe_info?.[swipe];
    if (mark) {
        message.mes = text.slice(0, lineStart).trimEnd();
        if (Array.isArray(message.swipes)) message.swipes[swipe] = message.mes;
    }
    const fp = fingerprintMessage(message, speaker);
    // ST 换稿会从 swipe_info 取回 extra，删除某稿时还会移动后面的稿号。
    const saved = !old && event !== 'edit' ? Object.values(swipeInfo?.extra?.rp_status ?? {}) : [];
    const shifted = saved.length === 1 && sameText(saved[0]?.fp, fp) && statusMark(saved[0].raw, { legacy: true });
    if (!mark && !shifted && !(old && (event === 'edit' || !sameText(old.fp, fp)))) return false;
    const extra = message.extra ??= {}, drafts = extra.rp_status ??= {};
    const report = mark || shifted;
    const current = report ? { ...report, fp } : null;
    if (current) drafts[swipe] = current;
    else delete drafts[swipe];
    if (swipeInfo) (swipeInfo.extra ??= {}).rp_status = current ? { [swipe]: current } : {};
    return true;
}

// 旁白那段的叙述（括号里）用了"我"——写成了某个人的口吻（D-169，试玩 10/6）。引号里是没卡的人开口说的话，不算。
export function narratorSaysI(text) {
    const t = String(text ?? '').replace(/"[^"]*"|“[^”]*”|「[^」]*」|『[^』]*』/g, '');
    return (t.match(/（[^）]*）|\([^)]*\)/g) ?? []).some(x => x.includes('我'));
}
// 旁白这一段末尾写到他了没有（D-169：要他露面时要求点名；没点名就不问玩家让不让他进场）。名字可以是卡名里的一截（"甲乙"里的"甲"）
export function namedIn(text, names = []) {
    const tail = String(text ?? '').slice(-300);
    const parts = [...new Set(names.flatMap(n => [n, ...String(n ?? '').split(/[\s·・.]+/)]).filter(n => n && n.length >= 2))];
    return parts.some(n => tail.includes(n));
}

// 和后台 core/door.mjs 的 MARK 是同一份（名字里可以带一层括号，T135），两处一起改
// 和 core/door.mjs 同步：空白每处至多 3 个，姓名（含内层括号）至多 40 字。
const DOOR_MARK = /[（(]\s{0,3}该来\s{0,3}[:：]\s{0,3}(?!\s)((?:(?!\s{4})[^()（）\r\n/／]|[（(](?:(?!\s{4})[^()（）\r\n/／]){0,38}[）)]){1,40}?)\s{0,3}(?:[/／]\s{0,3}(去找他|他过来|消息|电话)\s{0,3})?[）)]/g;
export function doorMark(text) {
    const s = String(text ?? '');
    const valid = who => who === who.trim() && who.length > 0 && who.length <= 40 && !/\s{4}/.test(who);
    const all = [...s.matchAll(DOOR_MARK)].filter(m => valid(m[1]));
    if (!all.length) return { who: null, way: null, text: s };
    const hit = all.at(-1);
    return { who: hit[1].trim(), way: hit[2] ?? null, text: s.replace(DOOR_MARK, (mark, who) => valid(who) ? '' : mark).replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trimEnd() };
}

// 记号剥去后按稿本保留交接；正文指纹不能分辨“相同正文、无记号”的另一稿。
export function captureDoorHandoff(message, speaker, event = 'read') {
    if (!message || message.is_user || speaker !== 'narrator') return false;
    const mark = doorMark(message.mes), swipe = message.swipe_id ?? 0;
    const extra = message.extra ??= {}, drafts = extra.rp_door ??= {};
    if (mark.who) {
        message.mes = mark.text;
        if (Array.isArray(message.swipes)) message.swipes[swipe] = mark.text;
        extra.rp_door_version = (extra.rp_door_version ?? 0) + 1;
        drafts[swipe] = { who: mark.who, way: mark.way ?? '', fp: fingerprintMessage(message, speaker), revision: `${swipe}:${extra.rp_door_version}` };
        return true;
    }
    const old = drafts[swipe];
    if (old && (event === 'edit' || !sameText(old.fp, fingerprintMessage(message, speaker)))) {
        delete drafts[swipe];
        return true;
    }
    return false;
}

export function doorHandoffs(chat, fallbackAvatar = null, roster = []) {
    const start = Math.max(0, chat.length - 5); // 现有亮门只在四条内有效；旧稿依据仍保存在原消息上
    return chat.slice(start).flatMap((message, index) => {
        const pos = start + index;
        const speaker = speakerOf(message, fallbackAvatar);
        if (message.is_user || message.is_system || speaker !== 'narrator') return [];
        const fp = fingerprintMessage(message, speaker), swipe = message.swipe_id ?? 0;
        const draft = message.extra?.rp_door?.[swipe];
        const live = sameText(draft?.fp, fp) ? draft : null;
        const person = live ? resolveIdentity(activeRoster(roster), live.who).person : null;
        return [{ pos, fp, revision: live?.revision ?? `${swipe}:none`, who: live?.who ?? null, way: live?.way ?? '', avatar: person?.avatar ?? null }];
    });
}

export function visibilityWay(way) {
    if (/电话|来电|通话|语音/.test(way ?? '')) return '电话';
    if (/消息|短讯|短信|信息/.test(way ?? '')) return '消息';
    if (/门|来找|找上/.test(way ?? '')) return '上门';
    return String(way ?? '').trim() || null;
}

export function visibilityTag(value) {
    if (value == null || value === '') return null;
    if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return false; } }
    if (!value || typeof value.way !== 'string') return false;
    const name = ref => typeof ref === 'string' ? ref.trim() || null : null;
    const { from, to } = value, way = visibilityWay(value.way);
    const validEndpoint = ref => ref == null || typeof ref === 'string' || (typeof ref === 'object' && !Array.isArray(ref)
        && [ref.name, ref.avatar].every(v => v == null || typeof v === 'string'));
    if (![from, to].every(validEndpoint) || [value.fromAvatar, value.toAvatar].some(v => v != null && typeof v !== 'string')) return false;
    const sender = name(from?.name ?? from), recipient = name(to?.name ?? to);
    const fromAvatar = name(value.fromAvatar ?? from?.avatar), toAvatar = name(value.toAvatar ?? to?.avatar);
    if (way !== '上门' && way !== '消息' && way !== '电话') return false;
    const seen = seenTag(value.seen);
    return { from: sender, way, ...(seen ? { seen } : {}), ...(value.quiet === true ? { quiet: true } : {}), ...(recipient ? { to: recipient } : {}),
        ...(fromAvatar ? { fromAvatar } : {}), ...(toAvatar ? { toAvatar } : {}) };
}

// 给看（LX02）：读得到哪条，记在那一条自己身上：seen＝{ 头像: { name, on, since } }。on false＝遮住；since＝点给看时最后一条玩家楼的编号
function seenTag(value) {
    const list = Object.entries(value && typeof value === 'object' ? value : {}).filter(([avatar, x]) => avatar && typeof x?.on === 'boolean')
        .map(([avatar, x]) => [avatar, { name: typeof x.name === 'string' ? x.name : null, on: x.on, ...(typeof x.since === 'string' && x.since ? { since: x.since } : {}), ...(typeof x.by === 'string' && x.by ? { by: x.by } : {}) }]);
    return list.length ? Object.fromEntries(list) : null;
}
export const SHOW_LAST = 6;   // 给看时默认带上的最近往来条数
// 这一楼是哪位角色和玩家之间的私信往来（头像）；不是给 null
export const dmPeerOf = m => m?.extra?.rp_vis?.way === '消息' ? (m.is_user ? m.extra.rp_vis.toAvatar : m.extra.rp_vis.fromAvatar ?? m.original_avatar) ?? null : null;
// 悄悄发的那一次，和回它的回信
export const quietLine = (chat, m) => !!m.extra?.rp_vis?.quiet || !!m.extra?.rp_dm_reply && chat.some(x => x.extra?.rp_vis?.quiet && x.extra.rp_dm?.id === m.extra.rp_dm_reply);
// 写一位读者在一条上的记录；各稿一起写，换回旧稿也不变
export function setSeen(m, avatar, entry) {
    for (const extra of new Set([m.extra, ...(m.swipe_info ?? []).map(i => i?.extra)])) if (extra?.rp_vis) extra.rp_vis = { ...extra.rp_vis, seen: { ...extra.rp_vis.seen, [avatar]: entry } };
}
// 给看：最近几条里还没有他记录的写上，悄悄的写遮住，已有的不动；fresh＝这次要落的几条，一律给
export function giveShare(chat, peer, viewer, { since, newId, by = since, fresh = [] }) {
    const all = [...chat, ...fresh.filter(m => !chat.includes(m))];
    for (const m of all.filter(m => !m.is_system && dmPeerOf(m) === peer).slice(-SHOW_LAST)) {
        m.extra.rpeSourceId ??= newId();
        if (fresh.includes(m) || !m.extra.rp_vis.seen?.[viewer.avatar]) setSeen(m, viewer.avatar, { name: viewer.name, on: fresh.includes(m) || !quietLine(all, m), since, by });
    }
}
// 开关开着时新落的往来：读者当面在场、不是悄悄的那一次，就给他写上
export function markSeen(chat, row, sharing, present, newId) {
    const peer = dmPeerOf(row);
    if (!peer || quietLine(chat, row)) return;
    for (const v of sharing?.[peer] ?? []) if (!row.extra.rp_vis.seen?.[v.avatar] && present(v.avatar) && (!v.by || chat.some(m => m.extra?.rpeSourceId === v.by))) { row.extra.rpeSourceId ??= newId(); setSeen(row, v.avatar, { name: v.name, on: true, ...(v.by ? { by: v.by } : {}) }); }
}
// 发起给看的那一楼删掉了，那次给看不算（读 seen 之前按整份聊天过一遍；只改返回的副本）
export function liveShare(m, ids) {
    const seen = m?.extra?.rp_vis?.seen;
    if (!seen || !Object.values(seen).some(x => x.by && !ids.has(x.by))) return m;
    return { ...m, extra: { ...m.extra, rp_vis: { ...m.extra.rp_vis, seen: Object.fromEntries(Object.entries(seen).filter(([, x]) => !x.by || ids.has(x.by))) } } };
}
export function liveShares(chat) {
    const ids = new Set((chat ?? []).map(m => m?.extra?.rpeSourceId).filter(Boolean));
    return (chat ?? []).map(m => liveShare(m, ids));
}
// 左滑换稿后 ST 换掉 extra：这一楼的私信记号连同给看记录从别的稿上补回
export function keepSeen(m) {
    const old = (m?.swipe_info ?? []).map(i => i?.extra).findLast(x => x?.rp_vis?.seen);
    if (!old || !m.extra || m.extra.rp_vis?.seen) return false;
    m.extra.rp_vis = { ...(m.extra.rp_vis ?? old.rp_vis), seen: old.rp_vis.seen };
    return true;
}

export const isSelfLabel = (name, userName) => ['user','玩家','旁白','narrator'].includes(name) || name === userName;

export const CALL_AUDIENCES = ['外放', '只听这头', '私密'];

export function callAudienceOf(message, context = message?.callContext) {
    const v = visibilityTag(message?.extra?.rp_vis);
    if (!context || v === false || (v && v.way !== '电话')) return null;
    if (message.is_user) return context.calls.find(call => call.mode === '私密') ?? null;
    if (v?.way !== '电话') return null;
    const sender = message.original_avatar ?? message.speaker;
    const avatar = (sender && !sender.startsWith('name:') ? sender : null) ?? v.fromAvatar;
    return context.calls.find(call => avatar ? call.avatar === avatar : call.name === v.from) ?? null;
}

// 电话的听法由当前楼的通话区间派生；其余私标仍按原来的收发身份判。
export function visibleTo(message, viewer, userName = null, roster = [], context = message?.callContext) {
    const v = visibilityTag(message?.extra?.rp_vis);
    if (message?.extra?.rp_dm_unseen) return false;   // 只有玩家看得见的动作：取消了隐藏也一样
    if (v && typeof viewer === 'object' && v.seen?.[viewer?.avatar]?.on) return true;
    const call = callAudienceOf(message, context);
    if (!call && (v === null || v.way === '上门')) return true;
    if (!viewer) return true;
    const name = typeof viewer === 'object' ? viewer.name : viewer;
    const explicit = typeof viewer === 'object' ? viewer.avatar : null;
    // 旁白和在场旁听的人一个标准（D-487）：走到这里的只剩私密内容，只有外放的通话听得见。
    // 只有名字时，跟玩家同名的按玩家算。
    if (explicit === 'narrator' || !explicit && name !== userName && ['旁白', 'narrator'].includes(name)) return call?.mode === '外放';
    if (!explicit && isSelfLabel(name, userName)) return true;
    if (v === false) return false;
    const unique = n => {
        const found = n ? roster.filter(p => p.name === n) : [];
        return found.length === 1 ? found[0].avatar : null;
    };
    const viewerAvatar = explicit ?? (roster.some(p => p.avatar === viewer) ? viewer : unique(name));
    if (call && (context.room === null || context.room.includes(viewerAvatar) || !viewerAvatar && call.mode === '私密')) return call.mode === '外放';
    if (v === null) return true;
    if (!viewerAvatar) return false;
    const sender = !message.is_user ? (message.original_avatar ?? message.speaker) : null;
    const from = (sender && !sender.startsWith('name:') ? sender : null) ?? v.fromAvatar ?? unique(v.from);
    return viewerAvatar === from || viewerAvatar === (v.toAvatar ?? unique(v.to));
}
// 发出去的那份聊天按开口的人筛（就地改数组：ST 拿的就是这个数组）；返回拿掉了几条
export function filterVisible(chat, viewer, userName = null, roster = [], onUnmatched = null, contextOf = null, full = chat) {
    if (!Array.isArray(chat) || !viewer) return 0;
    let n = 0, warned = false;
    const ids = chat.some(m => m?.extra?.rp_vis?.seen) ? new Set(full.map(m => m?.extra?.rpeSourceId).filter(Boolean)) : null;
    for (let i = chat.length - 1; i >= 0; i--) if (!visibleTo(ids ? liveShare(chat[i], ids) : chat[i], viewer, userName, roster, contextOf?.(chat[i]))) {
        const message = chat[i], v = message?.extra?.rp_vis;
        const ambiguous = name => name && roster.filter(p => p.name === name).length > 1;
        if (!warned && onUnmatched && (ambiguous(typeof viewer === 'string' ? viewer : null)
            || (!v?.toAvatar && ambiguous(v?.to))
            || (!v?.fromAvatar && !message.original_avatar && !message.speaker && ambiguous(v?.from)))) {
            onUnmatched(); warned = true;
        }
        chat.splice(i, 1); n++;
    }
    return n;
}
// 叩门候着的那一个（方案 自动进离场与调度 第二节第 3 条）：接／让他进来／不理，不替玩家写字
export function knockHtml(waiting, escape = s => String(s ?? '')) {
    if (!waiting?.who) return '';
    const way = waiting.way === '电话' ? '打来电话' : waiting.way === '上门' ? '在门口' : '发来消息';
    const yes = waiting.way === '上门' ? `让${escape(waiting.who)}进来` : `接${escape(waiting.who)}的${waiting.way === '电话' ? '电话' : '消息'}`;
    const b = (answer, text) => `<button type="button" class="menu_button rpe-knock-answer" data-who="${escape(waiting.who)}" data-avatar="${escape(waiting.avatar ?? '')}" data-answer="${answer}">${text}</button>`;
    return `<div class="rpe-door-title">${escape(waiting.who)}${way}，候着</div><div class="rpe-door-list"><div class="rpe-door-item rpe-door-lit"><span class="rpe-door-who">你回不回都行；打字回${escape(waiting.who)}也算</span>${b('接', yes)}${b('不理', '不理')}</div></div>`;
}

// T273：来电先弹提示，对方还没开口。样式、位置同候着那一行
export function ringHtml(ringing, escape = s => String(s ?? '')) {
    if (!ringing?.who) return '';
    const b = (answer, text) => `<button type="button" class="menu_button rpe-knock-answer" data-who="${escape(ringing.who)}" data-avatar="${escape(ringing.avatar ?? '')}" data-answer="${answer}">${text}</button>`;
    return `<div class="rpe-door-title">${escape(ringing.who)}来电</div><div class="rpe-door-list"><div class="rpe-door-item rpe-door-lit"><span class="rpe-door-who">接了对方先开口；不接，对方知道你没接</span>${b('接', '接')}${b('不接', '不接')}${b('转消息', '转消息')}</div></div>`;
}

// 「接下来」路标卡（T074）：浮在输入框上方，不是聊天消息。只画界面，不替玩家发字——点一条只把那句填进输入框（括号包着，玩家能改）。
// 样式沿用门那一套类（rpe-door-*）。items：[{ kind: 'sign'|'skip', text, fill }]；open＝卡是不是展开着。常驻一个小按钮随时能点开。
export function guideHtml({ open = false, items = [] } = {}, escape = s => String(s ?? '')) {
    const bar = `<button type="button" class="menu_button rpe-guide-open" title="看看接下来可以去哪、做什么">接下来</button>`;
    if (!open) return `<div class="rpe-guide-bar">${bar}</div>`;
    const row = (item, label) => `<div class="rpe-door-item rpe-door-lit"><span class="rpe-door-who">${escape(item.text)}</span><button type="button" class="menu_button rpe-guide-pick" data-kind="${item.kind === 'skip' ? 'skip' : 'sign'}" data-fill="${escape(item.fill)}" data-text="${escape(item.text)}">${label}</button></div>`;
    const rows = items.map(i => row(i, i.kind === 'skip' ? '跳过去' : '去')).join('');
    return `<div class="rpe-guide-card"><div class="rpe-door-title">接下来</div><div class="rpe-door-list">${rows}<div class="rpe-door-item"><span class="rpe-door-who">都不想选，自己写</span><button type="button" class="menu_button rpe-guide-write">自己写</button></div></div></div>`;
}

// 这些事件一来，旧的路标卡就过期了（选项每轮清空，防过期）：先收起再说；只有手动点开才总是现取
export const GUIDE_STALE_EVENTS = Object.freeze(['MESSAGE_RECEIVED', 'MESSAGE_SENT', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_EDITED', 'CHAT_CHANGED']);
export function guideStaleOn(eventName) { return GUIDE_STALE_EVENTS.includes(eventName); }
export function guideClosed() { return { open: false, items: [] }; }

// solo：单聊（T070）——单聊进不了场，不画进场按钮，每项后面写一句怎么让他进场
export function doorHtml(items = [], lit = null, escape = s => String(s ?? ''), { solo = false } = {}) {
    if (!items.length) return '';
    const reason = { narrator: '旁白觉得该来了', named: `旁白写到了${lit?.who ?? ''}`, program: '到时候了' };
    const ordered = [...items].sort((a, b) => Number(lit?.who === b.who) - Number(lit?.who === a.who));
    const blocks = ordered.map(item => {
        const isLit = lit?.who === item.who;
        const labels = { '去找他': `你去找${item.who}`, '他过来': `让${item.who}过来`, 消息: `${item.who}发消息`, 电话: `${item.who}打电话` };
        const ways = solo
            ? `<span class="rpe-door-reason">要让${escape(item.who)}进场：把这个聊天转成群聊、把${escape(item.who)}拉进群</span>`
            : (item.ways ?? []).map(way => `<button type="button" class="menu_button rpe-door-way" data-who="${escape(item.who)}" data-avatar="${escape(item.avatar ?? '')}" data-way="${escape(way)}">${escape(labels[way] ?? way)}</button>`).join('');
        const display = item.display ?? item.label ?? '';
        return `<div class="rpe-door-item${isLit ? ' rpe-door-lit' : ''}"><span class="rpe-door-who" title="${escape(display)}">${escape(item.who)} · ${escape(display)}</span>${ways}<button type="button" class="menu_button rpe-door-cancel" data-who="${escape(item.who)}">×</button></div>`;
    }).join('');
    const note = lit ? `<span class="rpe-door-reason">${escape(reason[lit.by] ?? '')}</span>` : '';
    return `<div class="rpe-door-title">外头的人${note}</div><div class="rpe-door-list">${blocks}</div>`;
}

// 群成员名单比较：玩家在群面板里直接把卡移出群（不是静音）时，后台的在场区间不会自己关。
// 上一次看到的名单里有、这次没有的，就是被移走的；旁白（镜头）卡不算人；没有上一次名单（刚打开、刚换聊天）不触发。
// prev / now：成员的 avatar 列表；返回被移走的 avatar（去重，保持原顺序）
export function removedMembers(prev, now, { camera = null } = {}) {
    if (!Array.isArray(prev) || !Array.isArray(now)) return [];
    const still = new Set(now);
    return [...new Set(prev)].filter(a => a && a !== camera && !still.has(a));
}

// 有卡的人在场时旁白要不要问后台一次（场记章程 #7、B4）：玩家最近那句之后已经有人答了、还没有旁白答过，
// 返回那句的位置和记号（同一句只问一次：done 是上次问过的那个记号）；玩家那句还没人答、旁白已经接过、问过了，返回 null。
// chat：ST 的消息数组；speaker：认谁说的（扩展传 speakerOf 带上兜底的卡）
export function cameraJoinPoint(chat, { speaker = m => speakerOf(m), done = null } = {}) {
    if (!Array.isArray(chat) || !chat.length) return null;
    let at = -1;
    for (let i = chat.length - 1; i >= 0; i--) if (chat[i]?.is_user) { at = i; break; }
    if (at < 0) return null;
    const after = chat.slice(at + 1).filter(Boolean);
    if (after.some(m => speaker(m) === 'narrator') || !after.some(m => !m.is_system)) return null;
    const key = `${at}:${fingerprintMessage(chat[at], 'user')}`;
    return key === done ? null : { at, key };

}

// 玩家在群面板里直接把卡拉进群（场记章程 B1）：和上一次看到的名单比，多了的就是新拉进来的，走一遍进场（和点门一样）。
// 旁白（镜头）卡不算人；skip：扩展自己正在拉进来的（enterChar 已经在走进场）；没有上一次名单（刚打开、刚换聊天）不触发。
// prev / now：成员的 avatar 列表；返回新拉进来的 avatar（去重，保持原顺序）
export function addedMembers(prev, now, { camera = null, skip = [] } = {}) {
    if (!Array.isArray(prev) || !Array.isArray(now)) return [];
    const had = new Set(prev), mine = new Set(skip ?? []);
    return [...new Set(now)].filter(a => a && a !== camera && !had.has(a) && !mine.has(a));
}

// 手动拉进群的人按门上他那一项的方式进场：那一项只给消息、电话（他是发消息、打电话来的），就按那种远程进；
// 门上没有他、或者能上门的，就当他过来了
export function arriveOpts(item) {
    const ways = Array.isArray(item?.ways) ? item.ways : [];
    return ways.length && ways.every(w => w === '消息' || w === '电话') ? { mode: 'remote', way: ways[0] } : { mode: 'come' };
}
// 玩家手动取消静音（T070 三）：上一次和这一次都在群里、上一次静音着、这一次没静音的。旁白卡、扩展自己正在取消的（skip）不算；
// 换了群／窗口（key 不同）、上一次没记静音名单的不触发
export function unmutedMembers(prev, now, { camera = null, skip = [] } = {}) {
    if (!prev || !now || prev.key !== now.key || !Array.isArray(prev.disabled) || !Array.isArray(now.disabled) || !Array.isArray(prev.members) || !Array.isArray(now.members)) return [];
    const off = new Set(now.disabled), was = new Set(prev.members), mine = new Set(skip ?? []);
    return [...new Set(prev.disabled)].filter(a => a && a !== camera && was.has(a) && now.members.includes(a) && !off.has(a) && !mine.has(a));
}

// 玩家的人设（用户 10/12，N-368；数据约定第 1 条）：规划得知道玩家的角色是什么脾气、喜欢什么，才写得出身边的人怎么冲着她使心思。
// c：ST 的 getContext()——name1 是眼下的人设名，powerUserSettings.persona_description 是眼下这个人设的描述（ST 切人设时就换掉它）。
// 描述里的 {{user}} 换成人设名。名字或描述拿不到就不发（null）；key 用来比"跟上次发的一样不一样"，一样就不再发
export function personaPayload(c, chatKey) {
    if (!chatKey) return null;
    const name = String(c?.name1 ?? '').trim().slice(0, 200);
    const raw = c?.powerUserSettings?.persona_description;
    if (!name) return null;
    const text = (typeof raw === 'string' ? raw : '').replace(/\{\{user\}\}/gi, name).trim().slice(0, 4000);
    return { body: { chatKey, name, text }, key: `${chatKey}\n${name}\n${text}` };
}

// 旧酒馆没有 PERSONA_CHANGED：只读名字，事件和三秒检查共用一份基线。
export function createPersonaWatch({ current, onChange, setTimer = setTimeout, clearTimer = clearTimeout }) {
    let key = null, name = null, timer = null;
    const check = () => {
        clearTimer(timer); timer = null;
        const next = current();
        if (!next?.key) { key = null; name = null; return; }
        const changed = key === next.key && name != null && next.name && name !== next.name;
        const previous = name; key = next.key; name = next.name;
        if (changed) onChange(previous, name);
        timer = setTimer(check, 3000);
    };
    return { check, pause() { clearTimer(timer); timer = null; }, reset() { clearTimer(timer); timer = null; key = null; name = null; } };
}

// 后台未明确回答关闭时，不显示旧门。solo（单聊，T070）：自动进离场开没开都画门（不带进场按钮），单聊里不叩门
export function autoDoorHtml({on=null,unavailable=false,buttons=true,waiting=null,ringing=null,items=[],lit=null,solo=false},escape) {
    if(solo) return doorHtml(items,lit,escape,{solo:true});
    if(unavailable) return '<div style="color:gray">后台连不上，进离场先停着</div>';
    if(on===null) return '';
    return on ? (ringing ? ringHtml(ringing,escape) : buttons ? knockHtml(waiting,escape) : '') : doorHtml(items,lit,escape);
}
// 单聊门上的提示（T070）：同一窗口同一人同一件事只弹一次。件＝source.type:source.id，没有就用 label
export function doorNoticeKey(item) {
    const s = item?.source;
    return `${item?.avatar || item?.who || ''}|${s?.type != null && s?.id != null ? `${s.type}:${s.id}` : `label:${item?.label ?? ''}`}`;
}
// 门上到时候了（ready）、还没弹过的：返回要弹的那几项（同一件只出一次），seen 是已经弹过的键
export function freshDoorNotices(items = [], seen = []) {
    const done = new Set(Array.isArray(seen) ? seen : []), out = [];
    for (const item of Array.isArray(items) ? items : []) {
        if (!item?.ready || !item.who) continue;
        const key = doorNoticeKey(item);
        if (done.has(key)) continue;
        done.add(key); out.push({ item, key });
    }
    return out;
}
export function soloDoorToast(item) {
    const who = item.who;
    return `${who}该来了（${item.label ?? ''}）。单聊里拉不进来：要${who}进场，把这个聊天转成群聊、把${who}拉进群；不管${who}也行，${who}就一直在门上等着。`;
}
// ---------- 拉人进群按场面判（T070 二） ----------
// 攒一批：玩家在群面板连着点好几个人，ST 每点一次发一次 GROUP_UPDATED；最后一次加进来 wait 毫秒内没再加才一起处理。
// key 变了（换了窗口、换了群）就把攒着的那批作废、从新的重攒；同一个人只记第一次（count 是他进来那一刻的条数）
export function createArrivalBatcher({ wait, run, setTimer = setTimeout, clearTimer = clearTimeout }) {
    let key = null, items = [], timer = null;
    const drop = () => { clearTimer(timer); timer = null; key = null; items = []; };
    return {
        add(k, item) {
            if (key !== k) drop();
            key = k;
            if (!items.some(x => x.avatar === item.avatar)) items.push(item);
            clearTimer(timer);
            timer = setTimer(() => { const at = key, list = items; drop(); if (list.length) run(at, list); }, wait);
        },
        cancel: drop,
        size: () => items.length,
    };
}
// 隔离扩展自己监听 GROUP_UPDATED，拉进来那一刻就给新人开了一段区间（from＝当时条数）。先把这一段就地封成零长度（to＝from），
// 后台问场面时才不会因为这段开着判他在场。条件从严，任何一条不满足就不封（返回 why，调用方照现状进场）：
// 属于这批新人、是最后一段、to 为空、from 等于入队时条数、前面没有别的开着的段。写法照 closeIsolationAt；只改内存，写盘和核实由调用方做
export function sealArrival(c, { avatar, count, batch = [] }) {
    if (!batch.includes(avatar)) return { ok: false, why: '不在这批新人里' };
    const segs = c?.chatMetadata?.contextIsolation?.anchors?.[avatar]?.segments;
    if (!Array.isArray(segs) || !segs.length) return { ok: false, why: '没有区间记录' };
    const last = segs.at(-1);
    if (!last || typeof last !== 'object' || last.to != null) return { ok: false, why: '最后一段不是开着的' };
    if (segs.slice(0, -1).some(s => s?.to == null)) return { ok: false, why: '有不止一段开着' };
    if (!Number.isInteger(last.from) || last.from !== count) return { ok: false, why: `区间起点 ${last.from} 不是拉进来那一刻的 ${count}` };
    const before = { to: last.to, toDate: last.toDate };
    last.to = last.from;
    last.toDate = last.from > 0 ? String(c.chat?.[last.from - 1]?.send_date ?? '') : '';
    return { ok: true, before, sealed: { from: last.from, to: last.to, toDate: last.toDate } };
}
// 读回核实：最后一段就是封上的那段
export function sealedHolds(c, { avatar, sealed }) {
    const last = c?.chatMetadata?.contextIsolation?.anchors?.[avatar]?.segments?.at?.(-1);
    return !!last && last.from === sealed.from && last.to === sealed.to && last.toDate === sealed.toDate;
}
// 之后 sync／board 失败：最后一段还是封上的那段才还原（to/toDate 回到封之前的空值），别的不碰
export function unsealArrival(c, { avatar, sealed, before }) {
    if (!sealedHolds(c, { avatar, sealed })) return false;
    const last = c.chatMetadata.contextIsolation.anchors[avatar].segments.at(-1);
    last.to = before?.to ?? null; last.toDate = before?.toDate ?? '';
    return true;
}
// 分拣：场面明确说他在这儿（present）或在联系（remote）的进场，其余（away／absent／never、场面里没这个人）静音。
// board 没答上来返回 null（调用方照现状全进场）。认人照扩展里问 board 的现有写法：头像先认，没对上再认名字。
// since 早于他被拉进来那一刻（场面本来就记他在场）才带上：隔离区间从那条开起
export function sortArrivals(people = [], board) {
    const rows = Array.isArray(board?.people) ? board.people : null;
    if (!rows) return null;
    const enter = [], mute = [];
    for (const p of people) {
        const row = rows.find(x => x?.avatar && x.avatar === p.avatar) ?? rows.find(x => x?.name && x.name === p.name) ?? null;
        if (row && (row.status === 'present' || row.status === 'remote')) {
            const since = Number.isInteger(row.since) && row.since >= 0 && row.since < p.count ? row.since : null;
            enter.push({ ...p, status: row.status, since, way: row.way ?? null });
        } else mute.push({ ...p, status: row?.status ?? null });
    }
    return { enter, mute };
}
// 进场那一行（拉进群判在场、手动取消静音共用）。from：他这一段从第几条起（隔离扩展记的，零起算＝之前有几条）；
// since：从场面记的那条开起；earlier：之前进过场（看得见以前在场那几段）；from 拿不到（没装隔离扩展）就只说从这条起
export function arrivalLine({ who, from = null, since = null, earlier = false, how = null }) {
    const by = how ? `（${who}是${how}来的）` : '';
    if (!Number.isInteger(from)) return `${who}已进场${by}：从这条起${who}在场。`;
    if (earlier) return `${who}已进场${by}：从第${from}条起${who}在场，${who}不在场那阵子的事${who}没听见。`;
    if (since != null) return `${who}已进场${by}：第${from}条之前的${from}条消息${who}看不见。`;
    return `${who}已进场${by}：此前${from}条消息${who}看不见。`;
}
// 合并成一条提示的几行：先谁被拉进来、谁不在场被静音，再在场的一人一行。全在场不写"其中…"，全不在场不写进场那几行
export function arrivalToastLines({ all = [], entered = [], muted = [] }) {
    const lines = [];
    if (all.length) lines.push(`当前已拉入：${all.join('、')}。${muted.length ? `其中${muted.join('、')}判定为不在场，看不到当前对话消息，已静音。如果现在需要不在场的角色进场，直接关闭那个角色的静音即可。` : ''}`);
    for (const e of entered) lines.push(arrivalLine(e));
    if (entered.length) lines.push('要谁说话就点谁。');
    return lines;
}
export function autoTurnEnabled(reply) { return reply?.enabled===true && reply.turnEnabled!==false; }
// 玩家在打字（T071）：打字框里有非空白的字，或者最近 TYPING_RECENT_MS 毫秒内按过键。角色说完这条，玩家在打字就不再叫下一个
export const TYPING_RECENT_MS = 3000;
export function playerTyping(text, lastKeyAt, now, recentMs = TYPING_RECENT_MS) {
    if (String(text ?? '').trim()) return true;
    const at = Number(lastKeyAt);
    return Number.isFinite(at) && at > 0 && now - at >= 0 && now - at < recentMs;
}
// ST 群面板的"自动模式"开着、谁接话又交给了后台：两边抢着叫人，提示一次（T071）。told＝这次打开窗口已经提示过的群；读不到（不是 true）不提示
export function automodeHintDue({ turnEnabled, automode, groupId, told = null }) {
    return turnEnabled === true && automode === true && !!groupId && told !== groupId;
}
// close / mute 必须验证实际状态；确认失败时也允许再次执行这两个幂等步骤。
export async function applyLeaveEvent(event,{close,mute,reopen,unmute,ack}) {
    if(event.action==='undo') { await reopen(); await unmute(); }
    else { await close(); await mute(); }
    if(event.id) await ack({id:event.id,version:event.version,action:event.action});
}

// 只在明确执行 /isolate-leave 的源头记人工操作，不从普通区间差量猜来源。
const manualLeaveCallbacks = new WeakMap();
export function observeManualLeaveCommand(c, { enabled = () => true, onLeave, speaker = speakerOf } = {}) {
    const command = c?.SlashCommandParser?.commands?.['isolate-leave'];
    if (typeof command?.callback !== 'function') return false;
    const installed = manualLeaveCallbacks.get(command.callback);
    if (installed) { installed.context = c; installed.options = { enabled, onLeave, speaker }; return true; }
    const original = command.callback, record = { context: c, options: { enabled, onLeave, speaker } };
    command.callback = async function (...args) {
        const c = record.context, options = record.options, chat = c.chat, meta = c.chatMetadata;
        const active = options.enabled();
        const before = active ? structuredClone(meta?.contextIsolation?.anchors ?? {}) : {};
        const result = await original.apply(this, args);
        if (!active || !options.enabled() || c.chat !== chat || c.chatMetadata !== meta) return result;
        for (const [avatar, anchor] of Object.entries(meta?.contextIsolation?.anchors ?? {})) {
            const person = c.characters?.find(p => p.avatar === avatar);
            if (!person) continue;
            const closed = anchor.segments?.filter(s => Number.isInteger(s.to) && s.to > s.from
                && !before[avatar]?.segments?.some(b => b.from === s.from && b.to === s.to));
            if (closed?.length !== 1) continue;
            const at = closed[0].to - 1, message = chat?.[at];
            if (!message || message.is_system) continue;
            anchor.rpeManualRevision=crypto.randomUUID();
            await c.saveMetadata?.();
            await options.onLeave?.({ who: person.name, avatar, anchor: { at, fp: fingerprintMessage(message, options.speaker(message)) } });
        }
        return result;
    };
    manualLeaveCallbacks.set(command.callback, record);
    return true;
}


// 在场账：读现状、分类、写入并核验。
import { windowAnchors, unclaimedBranch, presenceAt, presentAt } from './presence.mjs';
import { manualLeavesIn } from './presence-events.mjs';
import { sameFloor, sameText } from './source-valid.mjs';
// T158：分支窗还没认领（后台首次同步确认切点之前）时，进离场不落盘：先认领、后写
const needClaim=c=>{if(typeof unclaimedBranch==='function'&&unclaimedBranch(c))throw Error('分支窗还在接入，稍等一下再试');};
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
// T158：进离场按本窗区间判（分支窗里父窗切点以后的离场、返场不算）；写仍落在原始区间里对得上的那一段
const windowSegments=(c,avatar)=>windowAnchors(c)?.[avatar]?.segments;
const rawSegment=(r,s)=>s&&r?.segments?.find(x=>x.from===s.from&&(x.fromDate??'')===(s.fromDate??''));
function presenceRecord(c,avatar,name,create=false) {
    const meta=c?.chatMetadata;
    if(!object(meta)) throw Error('聊天元数据不可用');
    if(meta.contextIsolation!=null&&!object(meta.contextIsolation)) throw Error('隔离元数据格式不符');
    if(meta.contextIsolation?.anchors!=null&&!object(meta.contextIsolation.anchors)) throw Error('隔离名册格式不符');
    const r=meta.contextIsolation?.anchors?.[avatar];
    if(r!=null&&!object(r)) throw Error('角色隔离记录格式不符');
    if(r&&(!Array.isArray(r.segments)||!r.segments.every(s=>object(s)&&Number.isInteger(s.from)&&s.from>=0&&(s.to==null||Number.isInteger(s.to)&&s.to>=s.from)))) throw Error('隔离区间格式不符');
    if(r||!create)return r??null;
    return ((meta.contextIsolation??={anchors:{}}).anchors??={})[avatar]={name,segments:[],brief:'',keepBefore:1};
}
export function residentFromStart(c,{avatar,name,firstSnapshot}={}) {
    const chat=c?.chat??[],first=chat.findIndex(m=>m?.is_user),limit=first<0?chat.length:first;
    return chat.slice(0,limit).some(m=>m&&!m.is_user&&!m.is_system&&!m.hidden&&!m.extra?.rp_vis
        &&(m.original_avatar?m.original_avatar===avatar:m.name===name))
        ||!!(firstSnapshot?.at===0&&firstSnapshot.members?.includes(avatar)&&!firstSnapshot.disabled?.includes(avatar));
}
export function classify({kind,segments=[],at,disabled=false,resident=false,sourceValid=true}={}) {
    if(!Array.isArray(segments))return{status:'correction',reason:'隔离区间格式不符'};
    if(!sourceValid||!Number.isInteger(at)||at<0)return{status:'correction',reason:'来源或区间不明确'};
    const open=segments.filter(s=>s?.to==null);
    if(open.length>1)return{status:'correction',reason:'存在多个开放区间'};
    if(kind==='open'){
        if(open[0])return resident&&segments.length===1&&open[0].from>0?{status:'correction',reason:'常驻角色有晚起点首段'}:open[0].from<=at?{status:'achieved',segment:open[0]}:{status:'correction',reason:'已有更晚起点的开放区间'};
        if(!segments.length&&resident)return{status:'achieved',resident:true};
        if(segments.some(s=>s?.to>s.from&&s.to>at))return{status:'correction',reason:'进场起点与已有区间重叠'};
        return{status:'apply'};
    }
    if(kind!=='close')return{status:'correction',reason:'操作不明确'};
    const later=segments.find(s=>s?.from>at&&(s.to==null||s.to>s.from));
    if(later)return{status:'superseded',segment:later};
    const owners=segments.filter(s=>s?.from<=at&&(s.to==null||s.to>=at));
    if(owners.length>1)return{status:'correction',reason:'来源同时贴着多个在场区间'};
    const own=owners[0];
    if(own?.to!=null)return{status:'achieved',segment:own,needsMute:!disabled};
    if(own?.to==null)return{status:'apply',segment:own};
    if(segments.every(s=>s?.to===s?.from)&&resident)return{status:'apply',resident:true};
    return{status:'correction',reason:'找不到这次离场所属的在场区间'};
}
async function saved(c,avatar,check){await c.saveMetadata();if(!check(presenceRecord(c,avatar)))throw Error('隔离区间保存后核实失败');}
// way：远程联系（消息／电话）进场时写进这一段（T165：进场记录要影响在不在，得经这个写入口落到区间上）；当面不写
export async function openSegment(c,{avatar,name,at,resident=false,onOpen,way=null,dialed=false}={}){
    needClaim(c);
    if(!Array.isArray(c?.chat)||!Number.isInteger(at)||at<0||at>c.chat.length)throw Error('进场条号无效');
    const r=presenceRecord(c,avatar),v=classify({kind:'open',segments:(r&&windowSegments(c,avatar))||r?.segments||[],at,resident});
    if(v.status==='correction')throw Error(v.reason);
    if(v.status==='achieved')return v;
    const seg={from:at,fromDate:at?String(c.chat[at-1]?.send_date??''):'',to:null,toDate:'',...(['消息','电话'].includes(way)?{way}:{}),...(dialed?{dialed}:{}),...(dialed==='private'?{audience:'私密'}:{})};
    const target=presenceRecord(c,avatar,name,true);target.name=name;target.segments.push(seg);
    try { onOpen?.(target, seg, c.chat[at - 1]); }
    catch { /* 观察失败不影响旧开段保存。 */ }
    await saved(c,avatar,r=>r?.segments?.some(s=>s.from===at&&s.to==null));
    return{status:'applied',segment:seg};
}
export async function closeSegment(c,{avatar,name,at,resident=false,disabled=false,onClose}={}){
    needClaim(c);
    if(!Array.isArray(c?.chat)||!Number.isInteger(at)||at<0||at>=c.chat.length)throw Error('来源条号无效');
    const r=presenceRecord(c,avatar),v=classify({kind:'close',segments:(r&&windowSegments(c,avatar))||r?.segments||[],at,resident,disabled});
    if(v.status==='correction')throw Error(v.reason);
    if(v.status==='superseded')return v;
    if(v.status==='achieved'){await saved(c,avatar,()=>windowSegments(c,avatar)?.some(s=>s.from===v.segment.from&&s.to===v.segment.to));return v;}   // T169：已封可能是消息上的手动离场盖出来的，按窗口读口核
    const target=presenceRecord(c,avatar,name,true),seg=rawSegment(target,v.segment)??(v.segment?structuredClone(v.segment):{from:0,fromDate:'',to:null,toDate:''});
    if(!target.segments.includes(seg))target.segments.push(seg);
    const end=at+1,date=String(c.chat[at]?.send_date??'');seg.to=end;seg.toDate=date;
    try { onClose?.(seg, c.chat[at]); }
    catch { /* 附加记录失败不影响旧封段保存。 */ }
    await saved(c,avatar,r=>r?.segments?.some(s=>s.from===seg.from&&s.to===end&&s.toDate===date));
    return{status:'applied',segment:seg};
}

export function rewindLeaveSegment(segs,{after,before,later}){
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    const i=segs?.findIndex(s=>same(s,after))??-1;
    if(i<0||before?.segments?.some(s=>same(s,after)))return false;
    const prior=before?.segments?.findLast(s=>s.to==null);
    if(prior)segs[i]={...structuredClone(prior),...(later?{to:later.to,toDate:later.toDate}:{})};
    else if(later&&!before)segs[i]={from:0,fromDate:'',to:later.to,toDate:later.toDate};
    else segs.splice(i,1);
    return true;
}
export async function restoreSegment(c,{avatar,after,before,later}={}){
    needClaim(c);
    const segs=presenceRecord(c,avatar)?.segments;
    if(!rewindLeaveSegment(segs,{after,before,later}))return false;
    await saved(c,avatar,r=>JSON.stringify(r?.segments)===JSON.stringify(segs));
    return true;
}
export async function ensureCameraPresence(c,{avatar,name}){
    needClaim(c);
    const r=presenceRecord(c,avatar,name,true);
    const first=r.segments[0];
    if(!first){r.segments.push({from:0,fromDate:'',to:null,toDate:''});}
    else {first.from=0;first.fromDate='';first.to=null;first.toDate='';r.segments.splice(1);}
    await saved(c,avatar,x=>x?.segments?.length===1&&x.segments[0].from===0&&x.segments[0].to==null);
}
export async function repairResidentSegment(c,{avatar,name,firstSnapshot=null}){
    needClaim(c);
    const r=presenceRecord(c,avatar);
    if(!r?.segments?.length||r.segments[0].from===0) return false;
    if(!residentFromStart(c,{avatar,name,firstSnapshot})) throw Error('没有从头在场的证据');
    r.segments[0].from=0;r.segments[0].fromDate='';
    await saved(c,avatar,x=>x?.segments?.[0]?.from===0);
    return true;
}
export const closeIsolationAt=closeSegment;

// 旧日期找不到时，留下后台仍认的历史窗口。截短处没有新的离场来源。
export function boardSegmentEdit(segments, { at, until = null, present, dates = null }) {
    const before=structuredClone(segments??[]), bounds=[];
    const live=before.flatMap(s=>{
        const fromAt=dates&&s.fromDate?dates.indexOf(String(s.fromDate)):-1;
        const toAt=dates&&s.to!=null&&s.toDate?dates.indexOf(String(s.toDate)):-1;
        const cutShort=dates&&s.to!=null&&s.toDate&&toAt<0;
        const from=fromAt>=0?fromAt+1:s.from;
        let to=toAt>=0?toAt+1:s.to;
        if(cutShort){
            const limit=Date.parse(s.toDate);
            to=dates.findLastIndex(d=>Date.parse(d??'')<limit)+1;
            if(to<=from)return [];
        }
        if(!dates||!s.fromDate||fromAt>=0)bounds.push(from);
        if(!cutShort)bounds.push(to);
        return [from===s.from&&to===s.to?s:{...s,from,to}];
    });
    bounds.push(until);
    const later=bounds.filter(n=>Number.isInteger(n)&&n>at);
    const end=later.length?Math.min(...later):null;
    const after=[];
    // 日期和 openSegment/closeSegment 同一口径（区间 from/to 是楼号边界）：开段记前一楼（from-1）的发送时间，封段记最后一楼（to-1）的发送时间；拿不到留空串。
    // 界限沿用已有区间的端点（旧段的起点、终点）时照抄那一端原来的日期，不拿眼下的楼补：旧段没日期就仍没日期（分支截取按它原来的证据认）
    const dateAt=i=>i>=0&&dates?.[i]!=null?String(dates[i]):'';
    const dateOf=(n,side)=>{const old=live.find(s=>s[side]===n);return old?String((side==='to'?old.toDate:old.fromDate)??''):dateAt(n-1);};
    for(const s of live){
        if((s.to!=null&&s.to<=at)||(end!=null&&s.from>=end)){after.push(s);continue;}
        if(s.from<at)after.push({...s,to:at,toDate:dateAt(at-1)});
        if(end!=null&&(s.to==null||s.to>end))after.push({...s,from:end,fromDate:dateOf(end,'from')});
    }
    if(present)after.push({from:at,fromDate:dateAt(at-1),to:end,toDate:end==null?'':dateOf(end,'to')});
    after.sort((a,b)=>a.from-b.from);
    // until 是纠正意图的后继界限；end 只是本轮投影结果，不能作为下轮输入。
    return {before,after,at,until,end};
}
export function frozenBoardAvatars(metadata) {
    return new Set(Object.values(metadata?.rpeBoardApplied ?? {}).filter(r => r.review).map(r => r.avatar));
}
export const boardRemoteWay = value => value?.status === '远程' && ['电话', '消息'].includes(value.way) ? value.way : null;
// T272：这个人最近一条手动选择（rp_board 标记，谁写的都一样）是不是还属于眼下这一段参与。场面表、远程名单、回复补标记都问这里；它不答在不在场。
// mark { pos }；here＝presenceAt 在眼下那条的结果；segmentAt(i)＝第 i 条盖住他的区间；cameBetween(a, b)＝标记以后到本段起点之间又进过场没有。
// 「在场／远程」沿首尾相接的在场区间往回认（启用新记法时区间在那一楼断开）；离场有空隙就停。
export function markCovers(mark, status, here, segmentAt, cameBetween = () => false) {
    let from = here.since ?? 0;
    if (['在场', '远程'].includes(status) && here.segment && mark.pos < from && !cameBetween(mark.pos, from)) {
        while (from > mark.pos) {
            const previous = segmentAt(from - 1);
            if (!previous) break;
            from = previous.from;
        }
    }
    return mark.pos >= from;
}
const uniqueBoardDecision = (value, message, chat) => !value?.rpeDecision || !!value.rpeDecision.id
    && !chat.some(row => row !== message && Object.values(row.extra?.rp_board?.people ?? {}).some(v => v?.rpeDecision?.id === value.rpeDecision.id));

// 面板纠正挂「版」（T168，状态登记表）：同一楼的同一版。带了楼编号（sid）的按主件「同一楼」认，改稿不换编号，自然还认；
// 没带编号的旧纠正照旧读法比指纹（旧读法只这一种，旧纠正不改写，U-347 ②）。
const liveBoardDecision = (value, message, fp) => !value?.rpeDecision
    || (value.rpeDecision.sid ? sameFloor({ sid: value.rpeDecision.sid }, { sid: message.extra?.rpeSourceId }) === true : sameText(value.rpeDecision.fp, fp))
    && value.rpeDecision.sw === (message.swipe_id ?? 0);

export function readBoardMarks(c, { boardCast, chatKey }, group, fallback, positions = c.chat.keys()) {
    const wanted = new Map();
    const scope = (boardCast?.length ? boardCast : c.characters ?? []).filter(p => inUse(p) && !isCamera(p));
    for (const pos of positions) {
        const m = c.chat[pos];
        if (!m || m.is_system || m.hidden) continue;
        for (const [key, value] of Object.entries(m.extra?.rp_board?.people ?? {})) {
            // 认人问主件 resolveIdentity（T170）：精确文件、本局选择、群内唯一在用；群外唯一不再认（总规则集第 2 条：找到唯一一个在用的才算）
            const ch = resolveIdentity(scope, scope.some(p => p.avatar === key) ? { avatar: key } : { name: key },
                { members: group.members, identityChoices: c.chatMetadata.rpeCardChoices?.[chatKey] ?? {} }).person;
            const status = typeof value === 'object' ? value?.status : value;
            if (!ch || !['在场','远程','不在','外头'].includes(status)) continue;
            const fp = fingerprintMessage(m, speakerOf(m, fallback));
            if (!liveBoardDecision(value, m, fp) || !uniqueBoardDecision(value, m, c.chat)) continue;
            const way = boardRemoteWay(value);
            wanted.set(boardMarkKey(ch.avatar, pos, fp, value?.rpeDecision), { avatar: ch.avatar, name: ch.name, pos, fp, status, ...(way && { way }), markKey: key,
                key: boardMarkKey(ch.avatar, pos, fp, value?.rpeDecision), ...(value?.rpeDecision ? { decision: value.rpeDecision.id, window: value.rpeDecision.window } : {}) });
        }
    }
    return wanted;
}
// T272：收到回复时，这个人本段最近一次手动选的「在场／远程」（没有、或那是上一段的选择＝null）。anchors、presence 是主件的参数
export function choiceHere(c, state, group, avatar, fallback, at, { anchors, presence = {} }) {
    const choice = boardOverlayInput(c, state, group, fallback)?.findLast(m => m.avatar === avatar);
    if (!['在场', '远程'].includes(choice?.status)) return null;
    const here = presenceAt(anchors, avatar, at, presence);
    // 前端拿不到进场记录：当面回来的新段不带方式，改用消息上的离场记录判断中间有没有离开过（首尾相接时两段中间没有空隙）
    return here.segment && markCovers(choice, choice.status, here, i => presenceAt(anchors, avatar, i, presence).segment,
        (after, upto) => manualLeavesIn(c.chat).some(e => e.avatar === avatar && e.action === 'leave' && e.at >= after && e.at < upto)) ? choice : null;
}

// T169 ①：窗口读口叠面板纠正的钩子内容（index.js 注册给 presence.mjs 的 registerBoardOverlay）。旧账里卡在「待核对」的那条照旧不叠（旧档只读，同 boardDecision）。
// imported：取佐证的函数，只有在场、远程标记才取（截短在场段用）。
export function boardOverlayInput(c, state, group, fallback, { imported = null, firstSnapshot = null } = {}) {
    if (!group || !Array.isArray(group.members) || !c?.chatMetadata || !Array.isArray(c.chat)) return null;
    const journal = c.chatMetadata.rpeBoardApplied ?? {};
    // 认人照主件 resolveIdentity（readBoardMarks，T170 统一）
    const marks = [...readBoardMarks(c, state, group, fallback).values()]
        .filter(m => !(journal[m.key]?.review && boardRecordMatches(m, journal[m.key])));
    const evidence = marks.some(m => ['在场', '远程'].includes(m.status)) ? imported?.() : null;
    return marks.map(m => ({ ...m, at: m.pos, evidence: evidence?.byAvatar?.[m.avatar], resident: residentFromStart(c, { avatar: m.avatar, name: m.name, firstSnapshot }) }));
}
// 纠正账（rpeBoardApplied）的键：带编号的纠正按「人:楼:编号」记，改稿换了字键不变；旧纠正照旧「人:楼:指纹」
export const boardMarkKey = (avatar, pos, fp, decision) => [avatar, pos, decision?.sid ? 'sid:' + decision.sid : fp].join(':');
export const boardRecordMatches = (mark, record) => !!mark && mark.status === record.status && mark.decision === record.decision;

export function boardEditFor(segments, mark, marks, dates, evidence) {
    const next = marks.find(m => m.avatar === mark.avatar && m.pos > mark.pos)?.pos ?? null;
    const present = ['在场', '远程'].includes(mark.status);
    const edit = boardSegmentEdit(segments, { at: mark.pos, until: next, present, dates });
    const end = present ? boardEvidenceEnd(evidence, mark.pos, edit.end ?? Infinity, 'absent') : null;
    if (end != null) edit.after.find(s => s.from === mark.pos).to = edit.end = end;
    return edit;
}

function boardEvidenceEnd(evidence, from, to, state) {
    return (evidence?.endpoints ?? []).reduce((end, e) => e.verdict === 'proven' && (!state || e.state === state)
        && from < e.effectiveAt && e.effectiveAt < (end ?? to) ? e.effectiveAt : end, null);
}

// T150c：confirm（{ anchors, floor }，本窗确认楼 active 且没开第三方隔离扩展时才给）：确认楼及以后的标记不再看。
// T165：在不在场只问主件（presence.mjs presenceAt，只读区间）；面板标记只提供「怎么来的」：远程标记盖住的那段带上方式（电话／消息），
// 本窗「在场」纠正的放行（grant）照旧。presence：主件的 opening、solo 参数。不给 confirm 就读 anchors。
export function boardDecision(c, state, group, avatar, fallback, { through = c.chat.length - 1, imported, confirm = null, anchors = null, presence = {} } = {}) {
    const floor = confirm?.floor ?? null, early = at => floor == null || at < floor;
    const all = confirm ? confirm.anchors : anchors ?? c.chatMetadata.contextIsolation?.anchors, rec = all?.[avatar], journal = c.chatMetadata.rpeBoardApplied ?? {};
    const marks = [...readBoardMarks(c, state, group, fallback).values()].filter(m => m.avatar === avatar && m.pos <= through && early(m.pos));
    const evidence = imported?.byAvatar?.[avatar];
    // T169 ①：认领不再靠撤旧账打上确知缺席标记；明确记着空区间（进过名单、没进过场）的人同样要按「没在场」给出拦截
    if (!marks.length && !rec?.rpeBoardClosed && !(Array.isArray(rec?.segments) && !rec.segments.length)) return null;
    const ranges = marks.flatMap((mark, i) => {
        const record = journal[mark.key];
        if (record?.review && boardRecordMatches(mark, record)) return [];
        const limit = Math.min(marks[i + 1]?.pos ?? Infinity, record?.edit?.end ?? Infinity);
        const to = ['不在', '外头'].includes(mark.status) ? limit : boardEvidenceEnd(evidence, mark.pos, limit) ?? limit;
        const remote = evidence?.endpoints.find(e => e.verdict === 'proven' && e.effectiveAt === mark.pos && e.state === 'remote');
        const channel = mark.status === '远程' ? (mark.way === '电话' ? 'phone' : mark.way === '消息' ? 'message' : remote?.channel ?? 'message') : null;
        const local = mark.window != null && mark.markKey === avatar && mark.window === JSON.stringify(state.loadedWindow?.ids);
        return [{ from: mark.pos, to: floor == null ? to : Math.min(to, floor), status: mark.status, channel,
            ...(mark.way && { way: mark.way }), grant: local && mark.status === '在场' }];
    });
    const contains = (span, at) => span.from <= at && at < (span.to ?? Infinity);
    const live = s => { const r = ranges.find(r => r.channel && r.from === s.from); return r ? { ...s, way: r.channel === 'phone' ? '电话' : '消息' } : s; };
    const opts = { ...presence, live };
    const closed = presenceAt(all, avatar, 0, opts).status === 'closed';
    const granted = at => ranges.some(r => r.grant && contains(r, at));
    const isPresent = at => granted(at) || presentAt(all, avatar, at, opts);
    // 生成时看得见：当面在场、或隔着电话（话筒收得到这头说出口的）；隔着消息的看不见同屋的公开楼
    const blocks = at => !granted(at) && !presentAt(all, avatar, at, { ...opts, remote: '电话' });
    // 私信、电话楼（rp_vis）里没核过归属的片段照旧扣掉：这是消息本身的可见性，不是在场（在场只问上面的主件）
    const fragmentDeductions = imported?.unresolved.filter(r => r.reason === 'fragment-unverified' && (r.avatar === avatar || r.avatar == null)
        && c.chat[r.at]?.extra?.rp_vis) ?? [];
    return { ranges, closed, isPresent, blocks, fragmentDeductions, ownFragments: (evidence?.ownFragments ?? []).filter(p => early(p.at)), version: imported?.window.version };
}

export function undoBoardSegmentEdit(segments, edit) {
    const same=({fromDate='',toDate='',...a},{fromDate:from='',toDate:to='',...b})=>
        fromDate===from&&toDate===to&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&JSON.stringify(a[k])===JSON.stringify(b[k]));
    const removed=edit.before.filter(s=>!edit.after.some(a=>same(a,s)));
    const added=edit.after.filter(s=>!edit.before.some(a=>same(a,s)));
    const kept=structuredClone(segments??[]);
    let later=null;
    for(const s of added){
        let i=kept.findIndex(a=>same(a,s));
        if(i<0&&s.to==null){i=kept.findIndex(a=>a.to!=null&&a.to>s.from&&same({...a,to:null,toDate:''},{...s,to:null,toDate:''}));if(i>=0)later=kept[i];}
        if(i<0)return {ok:false,reason:'纠正所属区间已被后续操作修改，请核对'};
        kept.splice(i,1);
    }
    for(const s of removed){
        const next=kept.filter(a=>a.from>=edit.at&&a.from>s.from).sort((a,b)=>a.from-b.from)[0]?.from;
        const end=s.to==null?(later?.to??next??null):s.to;
        const restored={...s,...(end!=null&&s.to==null?{to:end,toDate:later?.toDate??''}:{})};
        if(!kept.some(a=>same(a,restored)))kept.push(restored);
    }
    kept.sort((a,b)=>a.from-b.from);
    return {ok:true,segments:kept};
}
export async function runLeaveAttempt({failures,key,event,attempt,save}) {
    const version=`${event.version??0}:${event.action??'leave'}`;
    if(failures[key]?.version===version && failures[key].count>=3) return false;
    const previous=failures[key];
    try {
        await attempt();delete failures[key];await save();return true;
    } catch(error) {
        const reason=String(error?.message??error).slice(0,300);
        failures[key]={who:event.who,version,reason,count:previous?.version===version&&previous.reason===reason?previous.count+1:1};
        await save();throw error;
    }
}
export function resetLeaveAttempt(failures,key) { delete failures[key]; }
export function leaveRetryView(failures={},escape=s=>String(s??'')) {
    const blocked=Object.entries(failures).filter(([,r])=>r?.count>=3);
    return {
        message:blocked.map(([,r])=>`${r.who}离场没落实：${r.reason}`).join('；'),
        html:blocked.map(([key,r])=>`<button type="button" class="menu_button rpe-leave-check" data-leave-key="${escape(key)}">${escape(r.who)}：核对在场</button>`).join('')
    };
}
