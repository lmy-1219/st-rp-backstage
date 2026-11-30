// 生成时只保留说话人亲历的在场区间；只修改 ST 给拦截器的临时聊天数组。
import { fingerprintMessage, rewindLeaveSegment, undoBoardSegmentEdit } from './sync.mjs';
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

/** 原地裁剪生成用聊天。没有记录或已能看到全部时返回 null。 */
export function cutByPresence(chat, rec, { full = [], dateOf = m => String(m?.send_date ?? ''), storyTimeAt: timeAt = () => null,
    protectedView = null } = {}) {
    if (protectedView) {
        const { visible, privateTo, through, ceiling, thirdParty, origins } = protectedView;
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
            const grant = !thirdParty && rec.ranges.some(r => r.grant && r.from <= at && at < r.to);
            if (!grant && !allowed.get(source)?.some(old => old.mes.includes(row.mes))) continue;
            const keep = (piece, start) => {
                const end = start + piece.mes.length;
                if (sent[at].some(([lo, hi]) => lo < end && start < hi)) return;
                sent[at].push([start, end]);
                rows.push(piece); origins.set(piece, at);
            };
            if (!pending.has(at) && (!rec.blocks(at) || privateTo(source))) keep(row, offset);
            else for (const { range: [from, to] } of pieces.get(at) ?? []) {
                const start = Math.max(from, offset), end = Math.min(to, offset + row.mes.length);
                if (start < end) keep({ ...row, mes: source.mes.slice(start, end) }, start);
            }
        }
        chat.splice(0, chat.length, ...(!thirdParty && rows.length < original.length ? [note(DEFAULT_BRIEF)] : []), ...rows);
        return;
    }
    // T158：明确空段（rpeBoardClosed）＝确知他一直缺席，按缺席裁；没有记录、或空列表没有这个标记＝没资料，照旧全看得见
    if (!rec?.segments?.length && !(rec && Array.isArray(rec.segments) && rec.rpeBoardClosed)) return null;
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
            if (date) {
                const at = chat.findIndex(m => dateOf(m) === date);
                if (at >= 0) return { at, byDate: true };
            }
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
            if (end > start || seg.to == null) raw.push({ start, end, segFrom: seg.from, segTo: seg.to });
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
            span.start = Math.max(floor, span.start - keep);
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
export function windowAnchors(c) {
    return c?.chatMetadata?.contextIsolation?.anchors;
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
    'rpeBoardApplied': { registry: 'E4', rule: '撤+删', ruler: ['第k-1条纠正', '第k条纠正', '跨切点纠正链', '未applied的decision'], why: '纠正账：认领第一步撤完后整本清空；本窗消息上还在的标记由对账当新纠正重放。备份在 rpeBranchLedgerBackup' },
    'rpeLeaveEvents': { registry: 'E4', rule: '截', ruler: ['手动离场与返场'], floor: r => r?.after?.to, why: '离场回执：结束边界晚于切点时撤回并截掉' },
    'rpeExecution': { registry: 'E4', rule: '截', ruler: ['自动准备'], floor: e => e?.at, why: '接话执行账：按记账楼数截，撤回失去来源的自动准备' },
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
    'rpeBranchClaim': { registry: 'E5', rule: '带走', ruler: null, why: '认领章（认领时写）' },
    'rpeBranchBase': { registry: 'E5', rule: '删', ruler: null, why: '第二轮遗留键，认领时删' },
    'rpeBranchParentAnchors': { registry: 'E5', rule: '带走', ruler: null, why: '新分支区间备份：只许认领写入、restoreBranchBackup 读' },
    'rpeBranchLegacyAnchors': { registry: 'E5', rule: '带走', ruler: null, why: '旧分支区间备份：同上' },
    'rpeBranchLedgerBackup': { registry: 'E5', rule: '带走', ruler: null, why: '纠正账备份：同上' },
    'main_chat': { registry: 'E5', rule: '带走', ruler: null, why: 'ST 写的分支标记；只许接入和认领这条路读' },
};
// 备份键：判定代码一律不许读（tests/extension/t158-keys.test.mjs 扫描）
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

// 备份只许「恢复」读：把认领前的区间和纠正账原样放回去，并摘掉认领章（供人工回退用，判定代码不调用）
export function restoreBranchBackup(c) {
    const meta = c?.chatMetadata, anchors = meta?.contextIsolation?.anchors;
    const saved = meta?.rpeBranchLegacyAnchors ?? meta?.rpeBranchParentAnchors;
    if (!record(saved) || !record(anchors)) return false;
    writeInPlace(anchors, structuredClone(saved));
    if (record(meta.rpeBranchLedgerBackup)) {
        const journal = meta.rpeBoardApplied ??= {};
        for (const key of Object.keys(journal)) delete journal[key];
        Object.assign(journal, structuredClone(meta.rpeBranchLedgerBackup));
    }
    delete meta.rpeBranchClaim;
    return true;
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
                const prep = r.preparation;
                if (key === 'rpeExecution' && prep) {
                    if (!prep.muteRelinquished && (prep.muteOwned || prep.wasDisabled && !prep.disabledAfter)) affected.add(r.avatar);
                    const sourceGone = prep.owner?.source && !c.chat.slice(0, k).some(m => m.extra?.rpeSourceId === prep.owner.source);
                    if (segments && prep.segmentOwned && sourceGone)
                        base[r.avatar].segments = segments.filter(s => !prep.segments?.includes(fingerprintMessage({ mes: JSON.stringify(s) }, r.avatar)));
                }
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
    return hasLedger ? { undone: report.undone.length, skipped: report.skipped.length,
        failed: report.failed.map(({ avatar, pos, status, reason }) => ({ avatar, pos, status, reason })) } : {};
}

// 认领前备份原样记录，盖章后由原对账重放本窗消息上的纠正。
export function claimBranch(c, { k = null, chatKey, legacy = false, standalone = false } = {}) {
    const meta = c?.chatMetadata;
    if (!meta || chatKey == null || claimedFor(meta, chatKey)) return false;
    const anchors = meta.contextIsolation?.anchors;
    if (record(anchors)) {
        if (!standalone) meta[legacy ? 'rpeBranchLegacyAnchors' : 'rpeBranchParentAnchors'] = structuredClone(anchors);
        if (record(meta.rpeBoardApplied) && Object.keys(meta.rpeBoardApplied).length)
            meta.rpeBranchLedgerBackup = structuredClone(meta.rpeBoardApplied);
    }
    delete meta.rpeBranchBase;
    const undo = cutFuture(c, standalone ? null : k, { chatKey, legacy });
    meta.rpeBranchClaim = { chatKey, at: Number.isSafeInteger(k) ? k : null, ...(undo.failed ? { undo } : {}) };
    return true;
}
