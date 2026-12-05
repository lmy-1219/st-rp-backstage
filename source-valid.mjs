// ---- T168：「来源有效」主件（总规则集第 1 条；批 3 消息身份，U-347、D-418）----
// 后台记下的一件事挂在哪个窗的哪一楼、那一楼在本窗还在不在、还是不是原来那条消息，只有这里作答；前后台同引这一份（同 presence.mjs）。
// 本文件不读库、不碰 ST，调用方把本窗的楼（和旧读法要的改稿链读口）递进来。
//
// 口径：
// - 同一楼：extra.rpeSourceId，加上「在哪个窗」（分支和导入件跟源窗同号，所以要连窗一起认）。
//   复制件同号的情况，读的时候查重：同一个窗里同号出现两条，后到的那条当作没号（uniqueIds）。
// - 同一版：编号 + swipe_id + 那一版 swipe_info 里的 send_date。
// - 同样的字：正文指纹。只用来答「字一样不一样」，不许拿来认楼。
// - 没编号的旧消息、后台旧记录：按旧读法认（楼号加指纹，再走改稿链）。这套旧读法只放在这里一处（legacy*），调用方不许自己比。
// - 来源三态（ASK-004）：live / dead / unknown。
//
// 对外只开四个问法：sameFloor、sameVersion、sameText、sourceView(...).state；sourceView(...).sees 是给现有布尔调用方的同一答案（state === 'live'）。

const validSid = id => typeof id === 'string' && id.trim() !== '';

// 同一个窗里同号出现两条（ST「复制这条」整条复制），后到的当没号。输入按楼序。
export function uniqueIds(ids) {
    const seen = new Set();
    return ids.map(id => {
        if (!validSid(id) || seen.has(id)) return null;
        seen.add(id);
        return id;
    });
}

// 补号（U-347 ①）：给没号的楼、复制出来同号的后到那条换新号，并给它各版的 swipe_info[i].extra 补同一个号。
// 只写 extra.rpeSourceId 和 swipe_info[i].extra.rpeSourceId，正文、send_date、swipes、swipe_id 都不动；
// 某一版已有别的号（不该有，T167 量过是 0 条）就不碰它。返回改了几处，0＝不用存。
export function fillIds(messages, newId) {
    const seen = new Set();
    let changed = 0;
    for (const m of messages) {
        if (!m || typeof m !== 'object') continue;
        const old = m.extra?.rpeSourceId;
        let id = old;
        if (!validSid(id) || seen.has(id)) {
            id = newId();
            (m.extra ??= {}).rpeSourceId = id;
            changed++;
        }
        seen.add(id);
        if (Array.isArray(m.swipe_info)) for (const info of m.swipe_info) {
            if (!info || typeof info !== 'object') continue;
            const own = info.extra?.rpeSourceId;
            if (own === id || (validSid(own) && own !== old)) continue;
            (info.extra ??= {}).rpeSourceId = id;
            changed++;
        }
    }
    return changed;
}
// 补号前要不要先找备份：有一处要补就要。借 fillIds 在编号的影子上试算（占位新号 '?'，不碰原消息），返回值是要补的处数
export const needsIds = messages => fillIds(messages.map(m => ({ extra: { rpeSourceId: m?.extra?.rpeSourceId },
    swipe_info: Array.isArray(m?.swipe_info) ? m.swipe_info.map(i => ({ extra: { rpeSourceId: i?.extra?.rpeSourceId } })) : undefined })), () => '?') > 0;

// 同一楼：两边都有编号、在同一条窗线上、编号相同。有一边没号就答 null（不知道），由调用方的旧读法接手——不许拿 null 当 false 用。
// chat：这条在哪个窗记的；line：可选，那个窗看得见哪些窗（分支和父窗同号），没给就只认同一个窗。
export function sameFloor(a, b) {
    if (!validSid(a?.sid) || !validSid(b?.sid)) return null;
    const together = a.chat === b.chat || a.line?.has?.(b.chat) || b.line?.has?.(a.chat);
    return !!together && a.sid === b.sid;
}

// 同一版：同一楼，再加 swipe_id 和那一版的 send_date。从严：两项都要两边都有、都对上才算 true；
// 有一项对不上答 false；有一项只有一边有（或两边都没有），对得上的部分再多也答 null（不知道），不算通过。
export function sameVersion(a, b) {
    const floor = sameFloor(a, b);
    if (floor !== true) return floor;
    const has = v => v !== undefined && v !== null;
    const pairs = [[a.sw, b.sw, (x, y) => x === y], [a.sentAt, b.sentAt, (x, y) => String(x) === String(y)]];
    if (pairs.some(([x, y, eq]) => has(x) && has(y) && !eq(x, y))) return false;
    return pairs.every(([x, y]) => has(x) && has(y)) ? true : null;
}
// 同样的字：正文指纹相同。只答字，不答楼。
export const sameText = (a, b) => typeof a === 'string' && a !== '' && a === b;

// ---- 旧读法（只在这里）：楼号加指纹，指纹对不上再走改稿链 ----
// 改稿链：previous(fp) 给出这条字改稿前的那条字（后台 meta fresh_from）。异常元数据兜底：已访问集合防环，256 只防损坏的超长链。
export function* freshChain(fp, previous) {
    const seen = new Set();
    for (let i = 0; fp && i < 256 && !seen.has(fp); i++) {
        seen.add(fp);
        yield fp;
        fp = previous(fp);
    }
}
export function freshAncestorIn(fp, seen, previous) {
    for (const p of freshChain(fp, previous)) if (seen.has(p)) return true;
    return false;
}
// 现在这楼的字 currentFp，是不是记下时那条字 anchorFp（本身，或改稿改出来的）
export function legacySame(currentFp, anchorFp, previous) {
    return freshAncestorIn(currentFp, new Set([anchorFp]), previous);
}

// 本窗视图：一个窗看得见的楼、各窗切点，问「记在 origin 窗第 pos 楼（指纹 fp）上的一步，这个窗认不认」。
//   chatKey   本窗
//   fps       本窗按楼序的指纹
//   limits    Map(窗 → 切点)：本窗 Infinity，父窗是共有前缀条数；不在表里的窗看不见。
//             分支和父窗同号，所以按编号认时切点照旧按楼号比（找到的楼号 at < cut）：父窗在切点之后新写的楼，分支里答 dead。
//   previous  旧读法的改稿链读口
//   ids       可选，本窗按楼序的 rpeSourceId（第 2 组起后台才有；没有就全走旧读法）
// 挂法 anchor（每类记录挂楼还是挂版，见 core/state-registry.mjs）：
//   swipes    可选，本窗按楼序的版本表（每楼各版的指纹，同步带来、chat_seq.swipes）；挂「楼」的旧记录靠它认出「同一楼换了一版」
//   'floor' 挂楼：同一楼就认，改稿、左滑换版都不撤。带编号的按编号；旧记录除楼号加指纹（含改稿链）外，旧字和现在的字在这一楼同一张版本表里也认。
//   'version' 挂版（默认，和原来的闸一样）：同一楼且还是记下时那一版的字（含改稿链）。带编号的先按编号找楼，再核字。
//   'text' 挂版且字不许变：同一楼、记下时那一版的字原样还在（不走改稿链）。改稿、换版、删后重发都不认。
// 怎么选（D-418 及 12/05 主窗判断）：在这一楼发生的操作（规划、口袋、纠正）挂楼；从正文推出来的记录（离场事件、去向）挂版、含指纹——字一改，推出它的依据就没了。
// 三态 state：live 认、dead 不认、unknown 凭据不够判不了。
//   - 来源带编号：本窗找到这个号 → 按切点（挂版再核字）答 live/dead；找不到，而记下的那一楼在本窗没号（还没补号）→ unknown；那一楼有别的号 → dead。
//   - 来源没带编号（旧记录）：走旧读法。旧读法答不了的 → unknown：记了楼号却缺指纹（缺锚点）；
//     那楼还在、字对不上、改稿链也接不上，但旧字出现在本窗别的楼上（楼号漂移，分不清删了重发还是挪了位置）。
// sees 是 state === 'live' 的布尔形，给老调用方用：unknown 在 sees 里读作不认，调用方要区分就改问 state（ASK-004：三态不混进布尔读口）。
export function sourceView({ chatKey, fps, limits, previous, ids = null, swipes = null }) {
    const last = fps.length - 1;
    const sid = ids ? uniqueIds(ids) : null;
    const at = new Map();
    sid?.forEach((id, pos) => { if (id) at.set(id, pos); });
    const byCut = (pos, cut) => cut === Infinity || pos < cut ? 'live' : 'dead';
    let places = null;   // 指纹 → 出现的楼号；只在旧读法对不上时才建
    const elsewhere = (fp, pos) => (places ??= Map.groupBy(fps.map((f, i) => [f, i]), ([f]) => f)).get(fp)?.some(([, i]) => i !== pos) ?? false;
    const localSameText = (pos, fp) => legacySame(fps[pos], fp, previous);
    const otherVersion = (pos, fp) => Array.isArray(swipes?.[pos]) && swipes[pos].includes(fp) && swipes[pos].includes(fps[pos]);
    const state = ({ origin, pos = null, fp = null, sid: ref = null, anchor = 'version' } = {}) => {
        const cut = limits.get(origin);
        if (cut == null) return 'dead';                         // 别的窗、或分支线以外
        if (validSid(ref)) {
            if (at.has(ref)) {
                const here = at.get(ref);
                if (anchor !== 'floor' && fp != null && !(anchor === 'text' ? fps[here] === fp : localSameText(here, fp))) return 'dead';
                return byCut(here, cut);
            }
            // 号找不到：记下的那一楼在本窗还没号 → 判不了；那一楼有别的号、或楼已经没了 → 作废
            const outOfRange = !(Number.isInteger(pos) && pos >= 0 && pos < fps.length);
            const missingId = !outOfRange && !sid?.[pos];
            return missingId ? 'unknown' : 'dead';
        }
        // 旧读法
        if (pos == null) return cut === Infinity ? 'live' : 'dead';   // 没有锚点的旧数据：只认本窗口
        if (pos >= 0 && fp == null) return 'unknown';                  // 缺锚点
        if (pos >= 0 && !(anchor === 'text' ? fps[pos] === fp : localSameText(pos, fp)) && !(anchor === 'floor' && otherVersion(pos, fp)))
            return pos < fps.length && elsewhere(fp, pos) ? 'unknown' : 'dead';
        // 分叉的那条本身是共有的：记在它上面的也带过去（D-100 改 D-67②）
        return byCut(pos, cut);
    };
    const sees = (origin, pos, fp, ref = null, anchor = 'version') => state({ origin, pos, fp, sid: ref, anchor }) === 'live';
    // 认得的话，那一楼现在在第几楼（带编号的按编号找，楼号会因中间删楼挪动）；不认答 null
    const where = ref => state(ref) !== 'live' ? null : validSid(ref.sid) && at.has(ref.sid) ? at.get(ref.sid) : ref.pos;
    // 新记录挂在 pos 楼（记下时那条字是 fp）上，取那一楼的编号；字已经不是那条（中途变了）就不挂号，按旧读法存
    const sidFor = (pos, fp) => Number.isInteger(pos) && pos >= 0 && localSameText(pos, fp) ? sid?.[pos] ?? null : null;
    return { chatKey, last, lastFp: fps[last] ?? null, sidFor, keys: [...limits.keys()], limits, sees, state, where, sameSource: (a, b) => sameSource(a, b), sameText };
}
// 没有后台读口时（场面表、去向这些纯算）：拿手上这几楼（带 pos、fp，有号带 sid）当本窗，问「这条来源现在在第几楼」，不认答 null。
// anchor 照挂法（floor／version／text）；previous 是旧读法的改稿链读口，不给就不走链
export function sourceIn(messages, ref, anchor = 'floor', previous = () => null) {
    const fps = [], ids = [];
    for (const m of messages ?? []) if (Number.isInteger(m?.pos) && m.pos >= 0) { fps[m.pos] = m.fp; ids[m.pos] = m.sid ?? null; }
    return sourceView({ chatKey: 0, fps: Array.from(fps), limits: new Map([[0, Infinity]]), previous, ids: Array.from(ids) })
        .where({ origin: 0, pos: ref?.pos, fp: ref?.fp, sid: ref?.sid, anchor });
}
// 同上，答那一楼的消息本身（不认答 null）。默认挂版且原字不变：从正文推出来的依据（引文、证据楼）用它
export function messageIn(messages, ref, anchor = 'text', previous) {
    const at = sourceIn(messages, ref, anchor, previous);
    return at == null ? null : (messages ?? []).find(m => m?.pos === at) ?? null;
}
// 两条记下的来源是不是同一楼同一版的字：两边都有编号按编号认楼，否则旧读法楼号；再比字
export function sameSource(a, b) {
    const floor = sameFloor({ sid: a?.sid, chat: 0 }, { sid: b?.sid, chat: 0 });
    return !!(floor ?? (Number.isInteger(a?.pos) && a.pos === b?.pos)) && sameText(a?.fp, b?.fp);
}