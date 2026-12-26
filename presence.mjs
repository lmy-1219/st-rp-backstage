// 生成时只保留说话人亲历的在场区间；只修改 ST 给拦截器的临时聊天数组。
import { rewindLeaveSegment, undoBoardSegmentEdit, boardEditFor, boardRecordMatches } from './sync.mjs';
import { manualLeavesIn, overlayManualLeaves } from './presence-events.mjs';
const DEFAULT_KEEP_BEFORE = 1;
const DEFAULT_BRIEF = '[以上对话你不在场，没有听见。你从这一刻起才到场。你只知道你自己本来就知道的事，以及你现在亲眼看见、亲耳听见的。其余的一切你只能猜，而且可能猜错。]';
const note = mes => ({ name: '场景', is_user: false, is_system: false, mes, extra: {}, send_date: '' });

// 剧情时间先找之后的第一份总结快照；back=true 只往前找。
export function storyTimeAt(chat, index, back = false) {
    const pick = s => {
        const m = String(s ?? '').match(/^\s*【时间】\s*\n?\s*([^\n]+)/m);
        return m ? m[1].trim() : null;
    };
    if (!back) {
        for (let i = Math.max(0, index); i < chat.length; i++) {
            const t = pick(chat[i]?.extra?.memory);
            if (t) return t;
        }
    }
    for (let i = Math.min(index, chat.length - 1); i >= 0; i--) {
        const t = pick(chat[i]?.extra?.memory);
        if (t) return t;
    }
    return null;
}

// ---- T165：在场主件（总规则集第 3 条；口径 B，U-343、D-415）----
// 谁在第 at 楼在不在场，只有这里作答；别处只问，口径不同就带参数。只读在场区间，不读去向计划、进场记录、面板标记、纠正账。
// 1. 有区间的人：只认区间。封上了、中间一条都没有的空段不算；同一个起点有几段只认最后那段（删回去重来留下的）。
//    区间列表是空的、带 rpeBoardClosed：确知缺席（'closed'）。
// 2. 没有区间的人：一律不在场。只有两种例外，照后台场面表现行口径（core/board.mjs boardAt 的 firstSpoke、soloHere；
//    D-415 第 4 条，12/04 主窗补核）：群聊里开场前（第一句玩家话之前）开过口的人，从他开口那一楼起在场；单聊里那一位成员。
//    不用 residentFromStart（它从第 0 楼算、还算上开局快照里没开口的人，是 C2 口径）。
// 3. 取消静音不算进场（照 T070）；静音只管能不能叫他发言，不进这里。
// 4. 消息本身的可见性（rp_vis：私信、电话）由 seenAt 另答：在场也看不见别人之间的私信。
// 参数（都在这里，不另写函数）：
//   opening  Map(avatar → 楼号)：openingSpeakers() 算的开场前开过口的人；调用方按自己的口径再筛（场面表去掉远程、叩门进来的）
//   solo     单聊那一位的 avatar（群聊不给）
//   live     (segment) => segment|null：区间还算不算数、起点要不要后挪（场面表核进场来源）；默认原样
//   remote   presentAt 里远程算不算在：true（默认，联系着就算）、false（只算当面）、'电话'（当面和电话算，消息不算；生成时看不看得见同屋的话）
//   keepBefore 进场前多给几楼：只用于「生成时看得见哪些楼」，在 cutByPresence 里用，不算在场
//   dates    当前每一楼的发送时间（楼号顺序）：区间按开段、封段那一楼的日期重新对上楼号（删楼、插楼之后），对不上再用记下的楼号；不给就按记下的楼号
// 返回 { status, since, segment, source }：status 为 present（区间里，当面）、remote（区间里，segment.way 是远程/电话/消息）、
// away（进过场、此刻不在）、never（没进过场）、closed（确知缺席）。
const REMOTE_WAYS = ['远程', '电话', '消息'];
// 区间楼号和眼下楼号对上（删楼、插楼之后楼号会挪）：起点按 fromDate（开段时前一楼的发送时间）、终点按 toDate（封段那一楼）找当前位置，
// 找不到再用记下的楼号。dates：当前每一楼的发送时间。cutByPresence（生成裁剪）和 presenceSegments 共用这一份。
const dateIndex = (dates, date) => (date ? dates.findIndex(d => d === String(date)) : -1);   // 区间日期对到眼下哪一楼；cutByPresence 同用
function locateSegment(seg, dates) {
    if (!Array.isArray(dates) || !dates.length) return seg;
    const from = dateIndex(dates, seg.fromDate), to = seg.to == null ? -1 : dateIndex(dates, seg.toDate);
    if (from < 0 && to < 0) return seg;
    const start = from >= 0 ? from + 1 : seg.from;
    const end = seg.to == null ? null : to >= 0 ? to + 1 : seg.to;
    return start === seg.from && end === seg.to ? seg : { ...seg, from: start, to: end == null ? null : Math.max(start, end) };
}
export function presenceSegments(rec, avatar, { opening = null, solo = null, live = s => s, dates = null } = {}) {
    const list = Array.isArray(rec?.segments) ? rec.segments : [];
    const raw = list.filter(s => Number.isInteger(s?.from) && s.from >= 0 && (s.to == null || Number.isInteger(s.to) && s.to >= s.from));
    if (raw.length !== list.length) return { segments: [], source: 'invalid' };   // 区间格式坏了：拿不准，按确知缺席
    const kept = raw.filter((s, i) => raw.findLastIndex(x => x.from === s.from) === i && !(s.to != null && s.to <= s.from));
    if (kept.length) return { segments: kept.map(s => locateSegment(s, dates)).map(live).filter(Boolean), source: 'segments' };
    if (!raw.length && rec && Array.isArray(rec.segments) && rec.rpeBoardClosed) return { segments: [], source: 'closed' };
    // 有过区间记录（哪怕只剩空段：拉进来又移出＝没进过场，T070）的人不走单聊、开场兜底；从来没有区间记录的才走
    if (raw.length) return { segments: [], source: 'empty' };
    if (avatar != null && solo === avatar) return { segments: [{ from: 0, fromDate: '', to: null, toDate: '' }], source: 'solo' };
    const first = opening?.get?.(avatar);
    if (Number.isInteger(first)) return { segments: [{ from: first, fromDate: '', to: null, toDate: '' }], source: 'opening' };
    return { segments: [], source: 'none' };
}
export function presenceAt(anchors, avatar, at, opts = {}) {
    const { segments, source } = presenceSegments(anchors?.[avatar], avatar, opts);
    if (source === 'closed' || source === 'invalid') return { status: 'closed', since: null, segment: null };
    const segment = segments.filter(s => s.from <= at && (s.to == null || at < s.to)).at(-1) ?? null;
    if (segment) return { status: REMOTE_WAYS.includes(segment.way) ? 'remote' : 'present', since: segment.from, segment };
    const left = segments.filter(s => s.to != null && s.to <= at).at(-1);
    return { status: left ? 'away' : 'never', since: left ? left.to : null, segment: null };
}
export const presentAt = (anchors, avatar, at, opts = {}) => {
    const { status, segment } = presenceAt(anchors, avatar, at, opts), remote = opts.remote ?? true;
    return status === 'present' || status === 'remote' && (remote === true || remote === segment.way);
};
// 开场前开过口的人：第一句玩家话之前、没隐藏、不是私信电话的那几楼，每人取最早一楼。speaker(m, i) 返回 avatar（取不到返回 null）
export function openingSpeakers(messages, speaker) {
    const out = new Map(), list = messages ?? [];
    for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (!m || m.is_user) break;
        if (m.is_system || m.hidden || m.extra?.rp_vis) continue;
        const av = speaker(m, i);
        if (av && !out.has(av)) out.set(av, i);
    }
    return out;
}

/** 原地裁剪生成用聊天。已能看到全部时返回 null。
 * 在不在场问主件：presence 是 presenceAt 的参数（opening、solo），avatar 是这张卡。给了 presence（本窗已接入）时，
 * 没有区间又不是开场开过口、单聊那位的＝不在场，什么都看不见。不给 presence（没接入的窗，系统不管，N-40）时没记录就原样不动。 */
export function cutByPresence(chat, rec, { full = [], dateOf = m => String(m?.send_date ?? ''), storyTimeAt: timeAt = () => null,
    protectedView = null, avatar = null, presence = null, granted = null } = {}) {
    if (protectedView) {
        const { visible, privateTo, through, ceiling, thirdParty, origins, granted = () => false } = protectedView;
        const byRow = new Map(full.flatMap((row, pos) => row.is_system ? [] : [[row, pos]]));
        const original = [...byRow.keys()];
        const byExtra = Map.groupBy(original.filter(row => row.extra), row => row.extra);
        const locate = row => byRow.has(row) ? row : byExtra.get(row.extra)?.length === 1 ? byExtra.get(row.extra)[0]
            : Number.isInteger(row.index) && original[row.index]?.mes === row.mes ? original[row.index] : null;
        const allowed = Map.groupBy(ceiling, locate);
        const pieces = Map.groupBy(rec.ownFragments, piece => piece.at);
        const pending = new Set(rec.fragmentDeductions.map(r => r.at));
        const rows = [], sent = full.map(() => []);
        for (const row of chat) {
            const source = locate(row), at = byRow.get(source);
            if (at == null || at > through || source.hidden || rec.closed || !row.mes || !visible(source)) continue;
            const offset = source.mes.indexOf(row.mes);
            if (offset < 0 || source.mes.lastIndexOf(row.mes) !== offset) continue;
            const shown = !thirdParty && granted(source);   // 玩家给他看的（T276）：从给看那一刻起读得到，不论他当时在不在
            const grant = shown || !thirdParty && rec.ranges.some(r => r.grant && r.from <= at && at < r.to);
            if (!grant && !allowed.get(source)?.some(old => old.mes.includes(row.mes))) continue;
            const keep = (piece, start) => {
                const end = start + piece.mes.length;
                if (sent[at].some(([lo, hi]) => lo < end && start < hi)) return;
                sent[at].push([start, end]);
                rows.push(piece); origins.set(piece, at);
            };
            if (shown || !pending.has(at) && (!rec.blocks(at) || privateTo(source))) keep(row, offset);
            else for (const { range: [from, to] } of pieces.get(at) ?? []) {
                const start = Math.max(from, offset), end = Math.min(to, offset + row.mes.length);
                if (start < end) keep({ ...row, mes: source.mes.slice(start, end) }, start);
            }
        }
        chat.splice(0, chat.length, ...(!thirdParty && rows.length < original.length ? [note(DEFAULT_BRIEF)] : []), ...rows);
        return;
    }
    // T165：在不在场问主件。空段带 rpeBoardClosed＝确知缺席；接入的窗里，没有区间又不是开场开过口、单聊那位的＝不在场
    if (!presence && !rec?.segments?.length && !(rec && Array.isArray(rec.segments) && rec.rpeBoardClosed)) return null;
    const view = presenceSegments(rec, avatar, presence ?? {});
    rec = { ...(rec ?? {}), segments: view.source === 'segments' ? rec.segments : view.segments };
    const before = chat.length;
    const brief = () => String(rec.brief || '').trim() || DEFAULT_BRIEF;
    const closed = () => {
        chat.splice(0, chat.length, note(brief()));
        return { before, after: chat.length, spans: 0 };
    };
    if (!rec.segments.length) return closed();
    try {
        const keep = Number.isInteger(rec.keepBefore) ? rec.keepBefore : DEFAULT_KEEP_BEFORE;
        const toCore = i => {
            let n = 0;
            for (let k = 0, lim = Math.min(i, full.length); k < lim; k++) if (!full[k].is_system) n++;
            return n;
        };
        const locate = (index, date) => {
            const at = dateIndex(chat.map(dateOf), date);
            if (at >= 0) return { at, byDate: true };
            if (Number.isInteger(index) && index >= 0) return { at: Math.min(index, chat.length), byDate: false };
            return { at: -1, byDate: false };
        };

        // 先合并原始区间，再加边距。否则边距会吞掉两段之间的缺席说明。
        const raw = [];
        for (const seg of rec.segments) {
            if (!seg || !Number.isInteger(seg.from) || seg.from < 0 ||
                (seg.to != null && (!Number.isInteger(seg.to) || seg.to < seg.from))) return closed();
            const cutShort = seg.to != null && seg.toDate && !chat.some(m => dateOf(m) === seg.toDate);
            const s = locate(seg.from, seg.fromDate);
            if (s.at < 0) continue;
            const start = s.byDate ? s.at + 1 : Math.min(toCore(seg.from), chat.length);
            let end;
            if (seg.to == null) {
                end = chat.length;
            } else if (seg.to <= 0) {
                continue;
            } else if (cutShort) {
                const limit = Date.parse(seg.toDate);
                let last = -1;
                if (Number.isFinite(limit)) chat.forEach((m, n) => {
                    const t = Date.parse(dateOf(m));
                    if (Number.isFinite(t) && t < limit) last = n;
                });
                end = last + 1;
            } else {
                const e = locate(seg.to - 1, seg.toDate);
                if (e.at < 0) continue;
                end = e.byDate ? Math.min(e.at + 1, chat.length) : Math.min(toCore(seg.to), chat.length);
            }
            // 刚进场还没有新消息时，开放段仍可用边距形成最小窗口。
            if (end > start || seg.to == null) raw.push({ start, end, segFrom: seg.from, segTo: seg.to, lead: seg.dialed ? 0 : keep });
        }
        raw.sort((a, b) => a.start - b.start);
        const merged = [];
        for (const span of raw) {
            const tail = merged[merged.length - 1];
            if (tail && span.start <= tail.end) {
                if (span.end > tail.end) { tail.end = span.end; tail.segTo = span.segTo; }
            } else merged.push({ ...span });
        }
        merged.forEach((span, i) => {
            const floor = i === 0 ? 0 : merged[i - 1].end;
            span.start = Math.max(floor, span.start - span.lead);
        });
        if (!merged.length) return closed();
        if (merged.length === 1 && merged[0].start === 0 && merged[0].end === chat.length) return null;

        const out = [];
        merged.forEach((span, i) => {
            if (i === 0) {
                if (span.start > 0) out.push(note(brief()));
            } else {
                const t1 = timeAt((merged[i - 1].segTo ?? 0) - 1, true);
                const t2 = timeAt(span.segFrom ?? 0);
                const gap = (t1 && t2 && t1 !== t2)
                    ? `你上次在场到「${t1}」，现在是「${t2}」。`
                    : (t2 ? `现在是「${t2}」。` : '中间过了一段时间。');
                out.push(note(`[你离开了一段时间。${gap}这中间发生的事你不在场，不知道，也没人告诉过你。以下是你回来之后的事。]`));
            }
            out.push(...chat.slice(span.start, span.end));
        });
        // 玩家给他看的楼（T276）：不在他在场的区间里也留着，回到原来的先后
        if (granted) {
            const keep = new Set(out), order = new Map(chat.map((m, i) => [m, i]));
            for (const row of chat) if (!keep.has(row) && granted(row)) {
                const next = out.findIndex(m => order.get(m) > order.get(row));
                out.splice(next < 0 ? out.length : next, 0, row);
            }
        }
        chat.splice(0, chat.length, ...out);
        return { before, after: chat.length, spans: merged.length };
    } catch {
        return closed();
    }
}


// T154c：分支只继承切出（共有前缀 k 楼）以前的在场区间（D-403）。ST 开分支时把父窗的元数据整份复制过来，里面带着父窗 k 楼以后的区间；
// 分支自己后来写的区间要留下。区分办法：起点（fromDate）那一楼的发送时间在分支自己的序列里、而且位置在 k 以后，才算分支自己的。
// - 起点 from > k：只收起点是分支自己那一楼的；from === k：起点那条是共有的、分辨不出，父窗那边有一模一样的一段就当是父窗带来的丢掉，否则收；
// - 起点在 k 以前、结尾 to ≥ k：结尾那条是分支自己的就留着，否则截到 k（还开着，和父窗删回 k 楼那时一样）；
// - 拿不准（没记时间）按父窗带来的算。k 不是整数就原样还回去。parentRaw：父窗存的原样区间（认 from === k 那一种）。
// 后台同步用它截前端送来的区间；前端只在旧分支认领时借它的规则（foldLegacy）。
export function cutBranchAnchors(anchors, { k, dates = [], parentRaw = null } = {}) {
    if (!anchors || typeof anchors !== 'object' || !Number.isSafeInteger(k) || k < 0) return anchors;
    const own = (d, from) => !!d && from - 1 >= k && dates[from - 1] === String(d);   // 起点那一楼在分支序列里的同一位置对得上才算；只是别处出现过不算
    const parentHas = (key, s) => (parentRaw?.[key]?.segments ?? []).some(p => p && p.from === s.from && (p.fromDate ?? '') === (s.fromDate ?? ''));
    const out = {};
    for (const [key, rec] of Object.entries(anchors)) {
        if (!rec || !Array.isArray(rec.segments)) { out[key] = rec; continue; }
        const segments = [];
        for (const s of rec.segments) {
            if (!s || typeof s !== 'object' || !Number.isFinite(s.from)) { segments.push(s); continue; }
            if (s.from > k ? !own(s.fromDate, s.from) : s.from === k && parentHas(key, s)) continue;
            // 结尾超过切出点：那是父窗未来才发生的离场，分支不继承（D-403），按还开着算；只有结尾那一楼和分支序列同一位置对得上（分支自己写的离场）才收
            const ownEnd = s.toDate && s.to - 1 >= k && dates[s.to - 1] === String(s.toDate);
            segments.push(s.to != null && s.to > k && !ownEnd ? { ...s, to: null, ...('toDate' in s ? { toDate: '' } : {}) } : s);
        }
        out[key] = { ...rec, segments };
    }
    return out;
}

// ---- T158 第三轮：分支窗接入时认领一次 ----
// 规则只有一条：分支窗接入时，把复制来的在场区间就地折算成「直接父窗在切点的有效经历」，写回本窗自己的 contextIsolation.anchors，盖认领章 rpeBranchClaim。
// 此后本窗记录就是本窗的实际经历：读和写都用同一份（windowAnchors 只是具名读口），认领后不再靠楼号、日期去认「谁写的」。
const datesOf = chat => (chat ?? []).map(m => (m?.send_date == null ? null : String(m.send_date)));
const record = v => !!v && typeof v === 'object' && !Array.isArray(v);
const claimedFor = (meta, key) => key != null && meta?.rpeBranchClaim?.chatKey === key;

// 带分支标记（main_chat）、已接入后台、但本窗还没盖认领章：进离场写入要等认领（先认领、后写）
export function unclaimedBranch(c) {
    const meta = c?.chatMetadata, key = meta?.rp_emergence?.chatKey;
    return !!meta?.main_chat && key != null && !claimedFor(meta, key);
}

// 确知缺席：原始记录里有区间（或已是明确空段）、折算后一条不剩；原始记录里没有的人不造记录
function markAbsent(src, eff) {
    for (const [key, rec] of Object.entries(src ?? {})) {
        if (!rec || !Array.isArray(rec.segments) || !(rec.segments.length || rec.rpeBoardClosed)) continue;
        if (eff[key] && Array.isArray(eff[key].segments) && !eff[key].segments.length) eff[key] = { ...eff[key], rpeBoardClosed: true };
    }
    return eff;
}

// 旧分支取证（有本窗切点标记、没有认领章）：逐个角色、逐条区间看切点 k 之后的端点，借 cutBranchAnchors 的认法：
// 带日期、和本窗同一楼发送时间对得上＝本窗自己的，留；带日期对不上＝父窗的未来，起点丢掉、终点重新敞开；
// 原始有区间、折算后一条不剩（被丢的每一条都带日期）＝确知缺席 rpeBoardClosed。
// 被丢的区间里有不带日期的（分不清是本窗面板写的还是父窗带来的）：这个人的记录原样不动，和 v6.35 一样。原始里没有的人、空记录：不造记录。
export function foldLegacy(raw, { k, dates = [] } = {}) {
    if (!record(raw) || !Number.isSafeInteger(k) || k < 0) return raw;
    const out = {};
    for (const [key, rec] of Object.entries(raw)) {
        if (!rec || !Array.isArray(rec.segments)) { out[key] = rec; continue; }
        // 切点之后的端点没有日期（起点在切点后没日期；或结尾跨过切点没日期）：分不清是本窗面板写的还是父窗带来的
        const undated = rec.segments.some(s => s && Number.isFinite(s.from) && (s.from > k && !s.fromDate || s.to != null && s.to > k && !s.toDate));
        if (undated) { out[key] = rec; continue; }
        const folded = cutBranchAnchors({ [key]: rec }, { k, dates })[key];
        out[key] = rec.segments.length && !folded.segments.length ? { ...folded, rpeBoardClosed: true } : folded;
    }
    return out;
}

// 某个窗此刻的有效区间（给下一层分支当父窗用）：已认领、非分支窗＝原始记录；有本窗切点标记却没认领＝旧分支按取证规则折算
function effectiveOf(meta, dates, given = null) {
    const raw = given ?? meta?.contextIsolation?.anchors, cut = meta?.rpeBranchCut;
    // 元数据是 ST 整份复制来的：带着任何一个认领章，说明这份记录已经是那个窗认领过的有效经历（认领章的 chatKey 是父窗的，不是正在接入的子窗）
    if (!record(raw) || !cut || !Number.isSafeInteger(cut.at) || cut.at < 0 || meta.rpeBranchClaim) return raw;
    return foldLegacy(raw, { k: cut.at, dates });
}

// 读口：第四轮起所有窗都直接返回原始记录（认领之后分支窗和普通窗没有区别）。
// 还没认领的分支窗不另立读法：前端的 anchorsUnknown() 在这段时间返回 true，生成时按看不见处理（和「在场资料还没同步好」同一个状态）。
// T169 第 1 组：窗口读口＝存下来的区间＋本窗消息上挂楼的手动离场事件（overlayManualLeaves）。没有事件时原样返回同一个对象。
// 同步给后台的区间也取这一份（index.js anchorMap）：后台拿到的是叠好的结果，事件本身不同步，后台看不出哪段是事件盖出来的。
// T169 第 2 组①（主窗 12/05 裁定 A）：面板纠正也在这里叠，windowAnchors 仍是唯一读口（classify、发令查在场、presentAt 都看得见）。
// 认人要名册、群名单、证据，留在 index.js：启动时 registerBoardOverlay(fn) 注册钩子。
//   fn(c) → null 或 [{ avatar, name, at, status, evidence, resident }]：第 at 楼起他「在场／远程／不在／外头」（status），
//   evidence 是这个人的佐证端点（截短在场段用），resident 是他没有区间时算不算从头在场。叠法同原来对账的投影：按楼号顺序逐条 boardEditFor。
// 旧纠正账 rpeBoardApplied 遗留只读、不再写：有钩子时先在读出来的副本上把它投影过的改动撤掉（undoLedger，不落盘），再按消息上现有的标记重叠。
// 没注册钩子（后台复用、测试环境）或钩子不答这个窗时和以前一字不差。
// 钩子只答它自己那个窗（不是就返回 null）；同一进程里有几个页面（测试）时各注册各的，取第一个答了的。返回注销函数。
const boardOverlays = new Set();
export function registerBoardOverlay(fn) { if (typeof fn === 'function') boardOverlays.add(fn); return () => boardOverlays.delete(fn); }
// T169 ③：自动准备的进场记录（segment-open，opKey＝「prep:执行编号|起点差」）这一刻算不算、从哪一楼起，
// 答案是对账时后台回的（来源还在不在、他后来自己开口、后来的进场），只放在前端内存里：fn(c) → null 或 Map(opKey → { at })。不落盘。
// 没答（刚写上、还没对过账）时按挂版核对：承载楼的编号、指纹、稿位都对上才算。
const preparationOverlays = new Set();
export function registerPreparationOverlay(fn) { if (typeof fn === 'function') preparationOverlays.add(fn); return () => preparationOverlays.delete(fn); }
function preparationReader(c) {
    let answers = null;
    for (const fn of preparationOverlays) if ((answers = fn(c)) != null) break;
    // opKey 以「prep:」开头、尾巴是「|起点差」的是自动准备（手动进场的 opKey 是随机编号，不会撞上）
    return { owns: id => /^prep:.*\|-?\d+$/.test(id), offset: id => Number(id.slice(id.lastIndexOf('|') + 1)), answer: id => answers?.get?.(id) };
}
function overlayBoard(anchors, chat, marks, prep) {
    if (!Array.isArray(marks) || !marks.length) return anchors;
    const dates = (chat ?? []).map(m => (m?.send_date == null ? null : String(m.send_date)));
    const list = marks.filter(m => m && Number.isInteger(m.at)).map(m => ({ ...m, pos: m.at })).sort((a, b) => a.pos - b.pos), out = { ...(anchors ?? {}) };
    // 人工电话可能只存在于投影里，第一次叠离场时没有区间可封。把已核验的离场保留为这类纠正的区间终点。
    const leaves = list.some(mark => mark.way === '电话') ? manualLeavesIn(chat, prep).filter(e => e.action === 'leave') : [];
    for (const mark of list) {
        const rec = out[mark.avatar];
        if (rec != null && (!record(rec) || !Array.isArray(rec.segments))) continue;
        const initial = rec?.segments ?? (mark.resident ? [{ from: 0, fromDate: '', to: null, toDate: '' }] : []);
        // 在场标记那一楼已经有一段存下来的从这里起（标记之后的写入口在叠出来的那段上写了封段、换段）：那段就是标记的延续，
        // 只把盖过这一楼的旧段截到这一楼，不再另开、也不让旧段在后面复活（同原来投影一次、后来的写入口接着写的结果）
        const at = i => { const d = dates.indexOf(String(i ?? '')); return d >= 0 ? d + 1 : null; };
        const from = s => (s.fromDate ? at(s.fromDate) ?? s.from : s.from);
        const taken = ['在场', '远程'].includes(mark.status) && initial.some(s => record(s) && from(s) === mark.pos);
        const leave = mark.way === '电话' && leaves.find(e => e.avatar === mark.avatar && e.at > mark.pos);
        const boundary = leave && { avatar: mark.avatar, pos: leave.at + 1 };
        const limits = boundary ? [...list, boundary].sort((a, b) => a.pos - b.pos) : list;
        const segments = taken ? initial.map(s => record(s) && from(s) < mark.pos && (s.to == null || s.to > mark.pos) ? { ...s, to: mark.pos, toDate: dates[mark.pos - 1] ?? '' } : s)
            : boardEditFor(initial, mark, limits, dates, mark.evidence).after;
        out[mark.avatar] = { ...(rec ?? { name: mark.name }), segments };
    }
    return out;
}
// 旧纠正账倒序撤不动的人（原来对账会把他标成待核对、冻住；账删了以后读时同法算出来，不落盘）。同步包也照这个扣掉他身上的旧标记
export function ledgerFrozen(c) {
    const raw = c?.chatMetadata?.contextIsolation?.anchors, ledger = c?.chatMetadata?.rpeBoardApplied;
    if (!record(raw) || !record(ledger) || !Object.keys(ledger).length) return new Set();
    // 旧账上已经标着待核对的人（同原来 frozenBoardAvatars）＋倒序撤不动的人
    return new Set([...Object.values(ledger).filter(r => r?.review).map(r => r.avatar), ...undoLedger(raw, ledger).report.failed.map(f => f.avatar)]);
}
export function windowAnchors(c) {
    const meta = c?.chatMetadata, prep = preparationReader(c);
    let raw = meta?.contextIsolation?.anchors;
    let marks = null;
    for (const fn of boardOverlays) if ((marks = fn(c)) != null) break;
    if (marks == null) return overlayManualLeaves(raw, c?.chat, prep);
    // 旧账（同原来对账的 rebase）：账上投影过、标记还在且没变的，存下来的区间里已经有它（后来的写入口也接着写过），不撤不重叠；
    // 某人只要有一条变了（标记没了、改了、新加了），他的旧账倒序撤到撤不动为止，再按眼下的标记重叠。撤不动的那条起保持原样（旧账上的待核对）
    const ledger = record(meta?.rpeBoardApplied) ? meta.rpeBoardApplied : {};
    if (record(raw) && Object.keys(ledger).length) {
        // 旧账上待核对的人冻住（同原来 frozenBoardAvatars）：不撤不重叠，他身上没带编号的旧标记不叠
        const held = new Set(Object.values(ledger).filter(r => r?.review).map(r => r.avatar));
        const byKey = new Map(marks.map(m => [m.key, m])), rebase = new Set(marks.filter(m => !ledger[m.key]).map(m => m.avatar));
        // 同原来对账：标记没了／改了、没投影上，或者按眼下的边界重算出来和当初投影的不一样（新版本修了投影法），这个人都要重叠
        const dates = (c.chat ?? []).map(m => (m?.send_date == null ? null : String(m.send_date))), all = marks.map(m => ({ ...m, pos: m.at }));
        // 只比楼号边界：日期是后来版本补填的（T166），只差日期不算投影变了（原来对账会顺手写回，读时不写，比日期会让旧窗每次都重叠）
        const ends = list => JSON.stringify((list ?? []).map(s => [s.from, s.to]));
        const moved = (id, r) => r.applied && r.edit && byKey.has(id) && ends(boardEditFor(r.edit.before, { ...byKey.get(id), pos: byKey.get(id).at }, all, dates, byKey.get(id).evidence).after) !== ends(r.edit.after);
        for (const [id, r] of Object.entries(ledger)) if (r && !r.review && (!boardRecordMatches(byKey.get(id), r) || r.undone || !r.applied || moved(id, r))) rebase.add(r.avatar);
        for (const a of held) rebase.delete(a);
        const settled = new Set(Object.keys(ledger).filter(id => byKey.has(id) && !rebase.has(ledger[id]?.avatar)));
        marks = marks.filter(m => !settled.has(m.key));
        const { anchors, report } = undoLedger(raw, Object.fromEntries(Object.entries(ledger).filter(([, r]) => rebase.has(r?.avatar))));
        for (const f of report.failed) if (record(anchors[f.avatar])) anchors[f.avatar] = { ...anchors[f.avatar], segments: f.segments };
        raw = anchors;
        // 撤不动的人＝旧账上的待核对（原来对账会给他标 review、冻住）：他身上没带编号的旧标记不再叠，带编号的新纠正照叠（同原来 takesOver）
        const frozen = ledgerFrozen(c);
        marks = marks.filter(m => !(frozen.has(m.avatar) && !m.decision));
    }
    return overlayBoard(overlayManualLeaves(raw, c?.chat, prep), c?.chat, marks, prep);
}

// 截到 k 条：丢掉未来起点、打开未来终点。末条保留楼上有日期证据的进场仍属于共有经历。
// 父窗本身是分支时先按它自己的认领状态取有效区间（已认领＝它的记录；没认领＝按旧规则折算），它排除掉的祖窗事件不会回来。
export function branchBase(c, k, given = null) {
    const meta = c?.chatMetadata;
    if (!(given ?? meta?.contextIsolation?.anchors) || !Number.isSafeInteger(k) || k < 0 || !Array.isArray(c.chat)) return null;
    const dates = datesOf(c.chat), view = effectiveOf(meta, dates, given), out = {};
    for (const [key, rec] of Object.entries(view)) {
        if (!rec || !Array.isArray(rec.segments)) { out[key] = rec; continue; }
        out[key] = { ...rec, segments: rec.segments.filter(s => !(s?.from >= k && !(s.from === k && s.fromDate && s.fromDate === dates[k - 1])))
            .map(s => (s && s.to != null && s.to > k ? { ...s, to: null, ...('toDate' in s ? { toDate: '' } : {}) } : s)) };
    }
    return structuredClone(markAbsent(view, out));
}

// 逐键改内容、不换对象：第三方和本扩展都可能握着 anchors、某个人的记录、segments 数组的引用
function writeInPlace(target, next) {
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    for (const key of Object.keys(target)) if (!Object.hasOwn(next, key)) delete target[key];
    for (const [key, rec] of Object.entries(next)) {
        const cur = target[key];
        if (same(cur, rec)) continue;
        if (!record(cur) || !record(rec)) { target[key] = structuredClone(rec); continue; }
        for (const field of Object.keys(cur)) if (!Object.hasOwn(rec, field)) delete cur[field];
        for (const [field, value] of Object.entries(rec)) {
            if (same(cur[field], value)) continue;
            if (field === 'segments' && Array.isArray(cur.segments) && Array.isArray(value)) cur.segments.splice(0, cur.segments.length, ...structuredClone(value));
            else cur[field] = structuredClone(value);
        }
    }
}

// ---- 认领：键规则表（全项目唯一一张；core/state-registry.mjs 的 E 类由 tests/extension/t158-keys.test.mjs 对着它核）----
// rule：撤＝先按纠正账倒序撤销；截＝按切点折算；删＝认领时删；带走＝原样带走（读的一边自己认归属）；待判＝本轮不处理，写明现状
// ruler：量尺（tests/extension/t158-ruler.test.mjs）里哪一例在用它；带走的键 ruler 为 null
export const BRANCH_KEY_RULES = {
    'contextIsolation': { registry: 'E2', rule: '撤+截', ruler: ['手动离场与返场', '纠正拉进', '手动拉进', '自动准备', '第k-1条纠正', '第k条纠正'], why: '在场区间：先撤纠正账里的改动（原样区间上倒序），再按切点折算（branchBase / 旧分支按日期取证）；撤不动的角色区间保持原样' },
    'rpeBoardApplied': { registry: 'E4', rule: '撤+删', ruler: ['第k-1条纠正', '第k条纠正', '跨切点纠正链', '未applied的decision'], why: '纠正账，遗留只读，不再写（T169 ①：纠正由窗口读口按消息上的标记叠）：她已有的旧账，认领第一步照旧撤完后清空；没认领的窗由读口在副本上撤' },
    'rpeLeaveEvents': { registry: 'E4', rule: '截', ruler: ['手动离场与返场'], floor: r => r?.after?.to, why: '离场回执，遗留只读，不再写（T169 ②：自动离场改记在推出它的那一楼上，挂版，读口叠）：她已有的旧回执，结束边界晚于切点时照旧撤回并截掉' },
    'rpeExecution': { registry: 'E4', rule: '截', ruler: ['自动准备'], floor: e => e?.at, why: '接话执行账：按记账楼数截。T169 ③：新的自动准备记在触发楼的进场记录上（删楼、切分支跟着楼走，不用截），账上只剩 open／muteOwned；旧格式 preparation.owner／segments 遗留只读，不再写，截法只给旧数据用' },
    'rpeLeaveRetries': { registry: 'E4', rule: '待判', ruler: null, why: '离场重试计数：不影响谁在场，本轮不动，原样带走' },
    'rpeCardChoices': { registry: 'E4', rule: '待判', ruler: null, why: '认卡选择：按 chatKey 分桶，别窗的桶无人读；本轮不动' },
    'rpeMuteRecovery': { registry: 'E4', rule: '待判', ruler: null, why: '静音找回记录：本轮不动' },
    'rpeDoorNoticed': { registry: 'E4', rule: '待判', ruler: null, why: '门口提示已看记录：本轮不动' },
    'rpeManualMuted': { registry: 'E3', rule: '截', ruler: ['手动静音'], why: '手动静音：按 At 楼号截，By 是本窗的留下（T154e2）' },
    'rpeManualMutedAt': { registry: 'E3', rule: '截', ruler: ['手动静音'], why: '同上，记楼数' },
    'rpeManualMutedBy': { registry: 'E3', rule: '截', ruler: ['手动静音'], why: '同上，记归属 chatKey' },
    'rp_emergence': { registry: 'E1', rule: '带走', ruler: null, why: '窗口标记 chatKey 由接入改写；openingMuted 原样带走；cutMutes 只结算本窗截断涉及的静音' },
    'rpeConfirmHint': { registry: 'E5', rule: '带走', ruler: null, why: '删楼提示：读的一边要求 hint.chatKey 等于本窗，别窗的提示读不到' },
    'rpeConfirmReverted': { registry: 'E5', rule: '带走', ruler: null, why: '确认退回标记：读的一边要求 opKey、楼位、指纹与本窗消息上的确认记录一致，对不上就无效' },
    'rpeBranchCut': { registry: 'E5', rule: '带走', ruler: null, why: '本窗切点标记（认领时写）；判定不读，只用于旧分支补认领' },
    'rpeBranchClaim': { registry: 'E5', rule: '带走', ruler: null, why: '认领章（认领时写 chatKey、at）；旧章里的 undo（撤销报告、静音计划）遗留只读，不再写，也不再结算（T169 ④）' },
    'rpeBranchBase': { registry: 'E5', rule: '删', ruler: null, why: '第二轮遗留键，认领时删' },
    'rpeBranchParentAnchors': { registry: 'E5', rule: '带走', ruler: null, why: '遗留只读，不再写（T169 第 2 组删写入口，主窗 12/05）：旧版认领留下的新分支区间备份，她已有的原样带走，代码不读' },
    'rpeBranchLegacyAnchors': { registry: 'E5', rule: '带走', ruler: null, why: '遗留只读，不再写：旧分支区间备份，同上' },
    'rpeBranchLedgerBackup': { registry: 'E5', rule: '带走', ruler: null, why: '遗留只读，不再写：纠正账备份，同上' },
    'main_chat': { registry: 'E5', rule: '带走', ruler: null, why: 'ST 写的分支标记；只许接入和认领这条路读' },
};
// 遗留备份键：不再写、也不许读（tests/extension/t158-keys.test.mjs 扫描）
export const BACKUP_KEYS = ['rpeBranchParentAnchors', 'rpeBranchLegacyAnchors', 'rpeBranchLedgerBackup'];

// 第一步「撤」：对纠正账里有改动记录的每个角色，在原样区间上按 pos 倒序用现有的 undoBoardSegmentEdit 撤销（不分父窗还是本窗），再把账清空。
// 纯计算：只返回新区间和报告，不碰静音（静音交给认领之后的 alignMutes）。
// - 没 applied 的 decision / takesOver、已 undone 的、带 review 的：不改区间，直接删；
// - 某个角色撤不动：区间回到他撤之前的样子，条目照删，报告记下形状（reason、pos、status）。
export function undoLedger(anchors, journal) {
    const next = structuredClone(anchors ?? {}), report = { undone: [], skipped: [], failed: [], mutes: [] };
    const entries = Object.entries(journal ?? {}), byAvatar = new Map();
    for (const [id, r] of entries) {
        if (!r || !r.avatar) continue;
        if (!r.edit || r.undone || r.review) { report.skipped.push({ id, pos: r.pos, why: r.review ? 'review' : r.undone ? 'undone' : 'no-edit' }); continue; }
        (byAvatar.get(r.avatar) ?? byAvatar.set(r.avatar, []).get(r.avatar)).push([id, r]);
    }
    for (const [avatar, list] of byAvatar) {
        const rec = next[avatar];
        let segments = structuredClone(rec?.segments ?? []), failure = null;
        for (const [id, r] of list.sort((a, b) => b[1].pos - a[1].pos)) {
            // 没 applied 的（写区间之前就断了）：区间还是「改前」的样子就当没改过，不用撤
            if (!r.applied && JSON.stringify(segments) === JSON.stringify(r.edit.before)) { report.skipped.push({ id, pos: r.pos, why: 'not-applied' }); continue; }
            const undo = undoBoardSegmentEdit(segments, r.edit);
            if (!undo.ok) { failure = { id, pos: r.pos, status: r.status, reason: undo.reason, segments: structuredClone(segments), edit: structuredClone(r.edit) }; break; }
            segments = undo.segments; report.undone.push({ id, pos: r.pos, status: r.status });
        }
        if (failure) { report.failed.push({ avatar, ...failure }); continue; }
        const changed = list.filter(([, r]) => r.muteChanged);
        if (changed.length) {
            const latest = changed.reduce((a, b) => (b[1].pos > a[1].pos ? b : a)), earliest = list.reduce((a, b) => (b[1].pos < a[1].pos ? b : a));
            report.mutes.push({ avatar, to: !!earliest[1].wasDisabled, expect: !!latest[1].disabledAfter });
        }
        if (rec) rec.segments = segments;
        else if (segments.length) next[avatar] = { name: list[0][1].name ?? avatar, segments, keepBefore: 0 };
    }
    return { anchors: next, report };
}

// 在原样区间上撤账，再截到前 k 条。随后同步会重放保留楼上的纠正并结算静音。
export function cutFuture(c, k, { chatKey, tail = false, legacy = false } = {}) {
    const meta = c.chatMetadata, rules = BRANCH_KEY_RULES;
    const anchors = meta.contextIsolation?.anchors, ledger = meta.rpeBoardApplied;
    const hasLedger = record(anchors) && record(ledger) && Object.keys(ledger).length > 0;
    const { anchors: base, report } = undoLedger(anchors, hasLedger ? ledger : null);
    if (tail && report.failed.length) return null;   // 保持试接的降级：由原对账核对撤不动的纠正
    const affected = new Set(report.mutes.map(m => m.avatar));
    if (hasLedger) for (const r of Object.values(ledger)) if (r?.undone && r.muteChanged && !r.review) affected.add(r.avatar);
    const truncate = Number.isSafeInteger(k) && k >= 0 && Array.isArray(c.chat);
    if (truncate && !legacy) {
        const drop = (at, owner) => Number.isFinite(at) && at > k && (tail || owner !== chatKey);
        for (const [key, rule] of Object.entries(rules)) {
            if (rule.rule !== '截' || !rule.floor) continue;
            const book = meta[key], future = Object.entries(book ?? {}).filter(([, r]) => drop(rule.floor(r), r.chatKey));
            // 先撤离场才能还原被离场封上的自动准备段，段指纹也才能核对。
            for (const [id, r] of future.sort((a, b) => rule.floor(b[1]) - rule.floor(a[1]))) {
                const segments = base[r.avatar]?.segments;
                if (key === 'rpeLeaveEvents' && !r.undone) {
                    if (r.muted || r.muting) affected.add(r.avatar);
                    if (r.closed && Object.hasOwn(r, 'before')) {
                        const later = Object.values(book).filter(x => x?.avatar === r.avatar && x.closed && !x.undone
                            && x.after?.to > r.after.to && !drop(rule.floor(x), x.chatKey)).sort((a, b) => a.after.to - b.after.to)[0]?.after;
                        rewindLeaveSegment(segments, { ...r, later });
                    }
                }
                // 执行账只按楼数截、结算它解过的静音；不按段指纹删段（T169 ④：新准备挂在触发楼上跟着楼走，旧格式段所有权遗留只读，同 ③）
                const prep = r.preparation;
                if (key === 'rpeExecution' && prep && !prep.muteRelinquished && (prep.muteOwned || prep.wasDisabled && !prep.disabledAfter)) affected.add(r.avatar);
                delete book[id];
            }
        }
        if (rules.rpeManualMuted.rule === '截') {
            const at = meta.rpeManualMutedAt ?? {}, by = meta.rpeManualMutedBy ?? {};
            for (const avatar of Object.keys(meta.rpeManualMuted ?? {})) {
                if (!drop(at[avatar], by[avatar])) continue;
                if (meta.rpeManualMuted[avatar]) affected.add(avatar);
                delete meta.rpeManualMuted[avatar]; delete at[avatar]; delete by[avatar];
            }
        }
    }
    if (record(anchors) && (hasLedger || truncate)) {
        const next = truncate ? (legacy ? foldLegacy(base, { k, dates: datesOf(c.chat) }) : branchBase(c, k, base)) : base;
        for (const { avatar } of report.failed) if (Object.hasOwn(anchors, avatar)) next[avatar] = anchors[avatar];
        writeInPlace(anchors, truncate ? markAbsent(anchors, next) : next);
    }
    if (hasLedger) for (const key of Object.keys(ledger)) delete ledger[key];
    if (affected.size || tail) {
        const mark = meta.rp_emergence ??= {};
        const prior = mark.cutMutes?.chatKey === chatKey ? mark.cutMutes.avatars : [];
        mark.cutMutes = { chatKey, avatars: [...new Set([...prior, ...affected].filter(Boolean))], ...(tail ? { tail: k } : {}) };
    }
    return {};
}

// 认领：按切点截区间、撤纠正账，盖认领章；随后由原对账重放本窗消息上的纠正。（T169：不再写认领前备份）
export function claimBranch(c, { k = null, chatKey, legacy = false, standalone = false } = {}) {
    const meta = c?.chatMetadata;
    if (!meta || chatKey == null || claimedFor(meta, chatKey)) return false;
    delete meta.rpeBranchBase;
    // T169 ④：认领章只记「这一窗已按切点认过」，不再记撤销报告（rpeBranchClaim.undo 遗留只读，不再写，也没人读）
    cutFuture(c, standalone ? null : k, { chatKey, legacy });
    meta.rpeBranchClaim = { chatKey, at: Number.isSafeInteger(k) ? k : null };
    return true;
}
