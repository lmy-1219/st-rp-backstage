// 第七问：顺逆和松紧都从当前窗口的读口现算。
import { createHash } from 'node:crypto';
import { sameLine, units, ifSunkOf } from './planner.mjs';
import { paceOf } from './tempo.mjs';
import { promiseProgress } from './promises.mjs';
import { actualMenuRecord } from './menu-evidence.mjs';
import { promptText, registerPromptDefaults } from './prompt-slots.mjs';

export const MID_CARD = paceOf().turnCells;
const OUTCOMES = new Map([['做了', '+'], ['没办成', '-']]);
const STAGES = new Map([['说定', '+'], ['在办', '+'], ['了了', '+'], ['违约', '-'], ['破裂', '-']]);
export const TURN_MOTIF = '拐弯';
export const PULSE_HEADING = '【走势对账】';
const PULSE_TASTE = {
    'plan.pulse-turn': '这一份给它排一件够分量的拐弯，从这条线自己的界线、压着的事、没了结的旧账、外头盯着的人里找来路，往哪边拐由你定，别和上一次同向。',
    'plan.pulse-loose': '外头该来一件有分量的事。',
    'plan.pulse-tight': '这一份只排轻的，重的往后放。',
};
registerPromptDefaults(PULSE_TASTE);

function cellCount(base, ...seed) {
    const roll = createHash('sha256').update(JSON.stringify(seed)).digest().readUInt32BE();
    return Math.max(1, base + roll % 3 - 1);
}

export function replayCard(steps, { size = MID_CARD, overflowMax = null } = {}) {
    const ordered = [...steps].sort((a, b) => a.pos - b.pos || Number(a.source === '规划留下') - Number(b.source === '规划留下') || a.id - b.id);
    const full = [], turns = [], sequence = [];
    let capacity = size;
    let streak = [], longest = 0, forward = 0, reverse = 0, lastTurn = null, fullAt = null, avoided = [], yielded = [];
    const reset = () => { streak = []; fullAt = null; avoided = []; capacity = size; };
    for (const step of ordered) {
        const beforeAttempt = step.attempt ? streak.filter(stamp => stamp.pos <= step.attempt.pos) : streak;
        const required = step.attempt?.size ?? capacity;
        const attemptSize = avoided.length ? Math.min(required, capacity) : required;
        if (step.sign === '-') {
            reverse++;
            reset();
            lastTurn = step;
            turns.push(step.pos);
        } else if (overflowMax != null && step.milestone) {
            forward++;
            reset();
            lastTurn = step;
        } else if (overflowMax != null && step.avoided && beforeAttempt.length >= attemptSize) {
            // 上一份已经满过。重掷不抹掉有落账依据的让步。
            capacity = Math.min(capacity, attemptSize);
            fullAt ??= beforeAttempt[capacity - 1].pos;
            avoided.push(step);
            if (avoided.length >= overflowMax) {
                yielded = avoided;
                reset();
            }
        } else {
            forward++;
            streak.push(step);
            longest = Math.max(longest, streak.length);
            if (streak.length === capacity) { full.push(step.pos); fullAt = step.pos; }
        }
        sequence.push({ ...step, cells: Math.min(streak.length, capacity) });
    }
    const history = { forward, reverse, cells: Math.min(streak.length, capacity), full, longest, turns, sequence };
    if (overflowMax == null) return history;
    return { ...history, size: capacity, stamps: streak, streak: streak.length, fullAt, filled: fullAt != null,
        lastTurn, overflow: avoided.length, lastAvoided: avoided.at(-1) ?? null, yielded };
}

// 对多个线名同时命中时保留歧义。只沿唯一一个已知名字归并。
export function lineIndex(names = []) {
    const lines = [];
    const matches = name => {
        const exact = lines.filter(line => line.aliases.includes(name));
        return exact.length ? exact : lines.filter(line => line.aliases.some(alias => sameLine(alias, name, names)));
    };
    return {
        lines,
        declare(name) {
            if (typeof name !== 'string' || !name.trim()) return;
            name = name.trim();
            const hits = matches(name);
            if (hits.length === 1) {
                if (!hits[0].aliases.includes(name)) hits[0].aliases.push(name);
            } else lines.push({ name, aliases: [name], steps: [] });
        },
        find(name) {
            const hits = matches(name);
            return hits.length === 1 ? hits[0] : null;
        },
    };
}

export function pulseWindow({ plans, records, items, names = [], canonical = name => name,
    named = name => names.includes(canonical(name)), live = null }) {
    const events = lineIndex(names), pairs = new Map(), unmatched = [];
    const recordById = new Map(records.map(r => [r.id, r]));
    const itemById = new Map(items.map(m => [m.id, m]));
    const itemsByPromise = Map.groupBy(items.filter(m => m.promise_ref != null), m => m.promise_ref);
    function pair(a, b) {
        a = canonical(a); b = canonical(b);
        if (!a || !b || a === b) return null;
        const people = [a, b].sort(), key = JSON.stringify(people);
        if (!pairs.has(key)) pairs.set(key, { name: people.join(' ↔ '), people, steps: [] });
        return pairs.get(key);
    }
    for (const { node } of plans) for (const line of node.线 ?? []) events.declare(line.名);
    for (const { plan, node } of plans) {
        for (const x of node.关系 ?? []) pair(x.谁, x.对谁);
        for (const x of node.留下 ?? []) {
            if (!x.留下的 || !Number.isInteger(plan.anchor_pos) || live && !live.planLeftLive(plan)) continue;
            const line = pair(x.谁, x.对谁);
            if (line && !line.steps.some(step => step.source === '规划留下' && step.text === x.留下的)) {
                const basis = live && records.find(r => r.pos <= plan.anchor_pos && (r.raw_text ?? r.text) === x.留下的
                    && r.relation?.with && canonical(r.holder_name) === canonical(x.谁) && canonical(r.relation.with) === canonical(x.对谁));
                line.steps.push({ sign: '+', source: '规划留下', id: plan.id, pos: plan.anchor_pos, text: x.留下的,
                    ...(basis ? { basisId: basis.id } : {}), ...(live && x.分量 === 3 ? { milestone: true } : {}) });
            }
        }
    }
    const attach = (r, sign, lines, extra = null) => {
        const step = { sign, source: r.type, id: r.id, pos: r.pos, text: live ? (r.raw_text ?? r.text) : r.text, ...extra };
        const found = new Set(lines.filter(Boolean));
        if (!found.size) unmatched.push(step);
        for (const line of found) {
            if (live && line.steps.some(other => other.id === step.id && other.source === step.source)) continue;
            line.steps.push(step);
        }
    };
    const eventsFor = r => {
        if (!r) return [];
        const m = itemById.get(r.matter?.menu);
        if (m) return [events.find(m.line)];
        if (r.faction?.title) return [events.find(r.faction.title)];
        const promised = itemsByPromise.get(r.id) ?? [];
        const hits = new Set(promised.map(item => events.find(item.line)));
        return hits.size === 1 ? [...hits] : [];
    };
    const pairFor = r => r?.relation?.with ? pair(r.holder_name, r.relation.with) : null;
    if (live) for (const r of records) if (r.relation?.with) pairFor(r);
    const titledLines = Map.groupBy([...events.lines, ...pairs.values()], line => line.name);
    const exactLine = name => {
        const hit = titledLines.get(name);
        return hit?.length === 1 ? hit[0] : null;
    };
    const sizeOf = (line, round) => cellCount(live.pace.turnCells, live.story, line.people ?? line.name, round);
    const proposed = Map.groupBy((live?.menu ?? []).filter(m => m.motif === TURN_MOTIF), m => m.plan_id);
    const turnItems = new Set([...proposed.values()].filter(ms => ms.length === 1 && exactLine(ms[0].line) && units(ms[0]) === 3).map(([m]) => m.id));
    const menuById = new Map((live?.menu ?? []).map(m => [m.id, m]));
    const seenTurnPlans = new Set();
    const currentStage = new Map();
    for (const r of records) {
        if (r.type === '关系') pairFor(r);
        if (r.type === '余波' && r.relation?.weight === 3 && r.relation?.with) attach(r, '-', [pairFor(r)]);
        if (r.type === '了结' && OUTCOMES.has(r.outcome)) {
            const target = recordById.get(r.idea_ref);
            if (live && target?.promise) continue; // 约定的了结统一由 promiseProgress 答。
            const menu = menuById.get(target?.matter?.menu);
            const line = menu && turnItems.has(menu.id) ? exactLine(menu.line) : null;
            const turn = line && !seenTurnPlans.has(menu.plan_id) && live.turnVisible(menu, target, r) ? turnResult(menu, r) : null;
            if (turn) {
                seenTurnPlans.add(menu.plan_id);
                const prior = live.planRounds?.get(menu.plan_id);
                const attempt = turn.avoided && prior ? { pos: prior.pos, size: sizeOf(line, prior.round) } : null;
                attach(r, '+', [line], attempt ? { ...turn, attempt } : turn);
            }
            attach(r, OUTCOMES.get(r.outcome), [...eventsFor(target), pairFor(target), line]);
        }
        if (r.type === '协议' && r.faction?.parties?.length === 2) {
            const { parties, title, stage } = r.faction;
            const key = JSON.stringify([[...parties].sort(), title]);
            if (currentStage.get(key) === stage) continue;
            currentStage.set(key, stage);
            if (STAGES.has(stage)) {
                const people = parties.every(named) ? pair(...parties) : null;
                attach(r, STAGES.get(stage), [...eventsFor(r), people]);
            }
        }
    }
    const refused = [];
    for (const to of records) for (const evidence of to.refused_by ?? []) {
        const from = recordById.get(evidence.id);
        if (!from) continue;
        refused.push(from);
        attach(from, '-', [...eventsFor(to), pairFor(to), exactLine(menuById.get(to.matter?.menu)?.line)]);
    }
    for (const promise of live?.promises ?? []) {
        const { cause, evidence, day } = promiseProgress(promise, live.time, live.settled.get(promise.id));
        if (!cause) continue;
        const r = promise.r;
        const namedWith = Array.isArray(r.promise?.with) ? promise.with.filter(n => r.promise.with.includes(n)) : [];
        const people = [...new Set([...promise.doers, ...namedWith].map(canonical).filter(Boolean))];
        const targetLines = [...eventsFor(r), pairFor(r), people.length === 2 ? pair(...people) : null];
        if (cause === 'done' || cause === 'undone') attach(evidence, cause === 'done' ? '+' : '-', targetLines);
        if (cause === 'refused' && recordById.has(evidence.id)) attach(recordById.get(evidence.id), '-', targetLines);
        if (cause === 'expired') {
            if (evidence) attach(evidence, '-', targetLines);
            else {
                const at = live.messages.find(m => !m.hidden && m.pos > r.pos && live.dayOf(m.pos) >= day);
                if (at) attach(r, '-', targetLines, { pos: at.pos, text: `${r.raw_text ?? r.text}（过期没办）` });
            }
        }
    }
    const card = line => {
        if (!live) return replayCard(line.steps);
        return replayCard(line.steps, { size: sizeOf(line, live.round), overflowMax: live.pace.turnOverflow });
    };
    return {
        lines: [
            ...events.lines.map(l => ({ kind: '事', name: l.name, aliases: l.aliases, ...card(l) })),
            ...[...pairs.values()].map(l => ({ kind: '关系', name: l.name, ...(live ? { people: l.people } : {}), ...card(l) })),
        ],
        unmatched,
        ...(live ? { breathing: breathingCard(live, records, refused, menuById) } : {}),
    };
}

function turnResult(menu, result) {
    if (result.outcome !== '做了' || !actualMenuRecord(result)) return null;
    const plain = s => String(s ?? '').trim().replace(/[。！？.!?]+$/u, '');
    const evidence = [plain(result.raw_text ?? result.text)];
    if (result.quotes?.length === 1) evidence.push(plain(result.quotes[0]));
    const matches = text => !!plain(text) && evidence.includes(plain(text));
    const avoided = matches(ifSunkOf(menu)), milestone = matches(menu.closeText);
    if (avoided === milestone) return null;
    return avoided ? { avoided: true } : { milestone: true };
}

function breathingCard(live, records, refusals, menuById) {
    const current = live.periodAt(live.at);
    if (!current) return null;
    const periods = new Map();
    for (const m of live.messages) {
        if (m.hidden || m.pos > live.at) continue;
        const period = live.periodAt(m.pos);
        if (period && !periods.has(period.index)) periods.set(period.index, { ...period, records: [], menu: [] });
    }
    const periodFor = pos => periods.get(live.periodAt(pos)?.index);
    const tightRecords = new Set([...refusals, ...records.filter(r => r.type === '了结' && r.outcome === '没办成'
        || r.type === '余波' && r.relation?.weight >= 2)]);
    for (const r of tightRecords) periodFor(r.pos)?.records.push(r.id);
    for (const use of live.used) {
        const menu = menuById.get(use.id);
        if (menu && units(menu) === 3) periodFor(use.pos)?.menu.push(use.id);
    }
    const isTight = p => !!(p.records.length || p.menu.length);
    const latest = periods.get(current.index);
    if (!latest) return null;
    const tight = isTight(latest), stamps = [];
    for (let index = current.index; periods.has(index) && isTight(periods.get(index)) === tight; index--) stamps.unshift(periods.get(index));
    const size = cellCount(tight ? live.pace.tightPeriods : live.pace.loosePeriods, live.story, '呼吸', live.round);
    return { tight, size, count: stamps.length, filled: stamps.length >= size, stamps: stamps.slice(-size) };
}

export function selectTurn({ lines, breathing }, focus, names = []) {
    if (breathing?.tight) return null;
    const full = lines.filter(l => l.filled);
    if (!full.length) return null;
    const exact = lines.filter(l => (l.aliases ?? [l.name]).includes(focus));
    const focused = exact.length ? exact : lines.filter(l => (l.aliases ?? [l.name]).some(alias => sameLine(alias, focus, names)));
    return focused.length === 1 && focused[0].filled ? focused[0] : full.sort((a, b) => a.fullAt - b.fullAt)[0] ?? null;
}

const refOf = step => step.source === '规划留下' && step.basisId == null ? `[规划${step.id}]` : `[${step.basisId ?? step.id}]`;
export function pulseLines(pulse, options) {
    const lines = [];
    const { turn, breathing } = pulse ?? {};
    if (turn) {
        const last = turn.lastTurn ? `上一次拐弯：${refOf(turn.lastTurn)}「${turn.lastTurn.text}」` : '还没拐过';
        const avoided = turn.lastAvoided ? `上次排的拐弯被化解了 ${refOf(turn.lastAvoided)}；` : '';
        lines.push(`· 「${turn.name}」顺了 ${turn.streak} 步（${turn.stamps.map(refOf).join('、')}）；${last}；${avoided}${promptText('plan.pulse-turn', options)}排这件时，「线」写「${turn.name}」，「母题」写「${TURN_MOTIF}」。`);
    }
    if (breathing?.filled) lines.push(breathing.tight
        ? `· 连着紧了 ${breathing.count} 个时段，${promptText('plan.pulse-tight', options)}`
        : `· 已经松了 ${breathing.count} 个时段，${promptText('plan.pulse-loose', options)}`);
    return lines;
}

export function romancePulse(line, turn) {
    return turn ? line.replace('这一段接着往下挪一步', '这一段该拐一个弯') : line;
}

export function projectPulse({ lines, breathing }, records, knows) {
    const byId = new Map(records.map(r => [r.id, r]));
    const knownRecord = r => r && knows(r) ? { id: r.id, pos: r.pos, text: r.raw_text ?? r.text } : null;
    const stampOf = stamp => {
        const row = byId.get(stamp.source === '规划留下' ? stamp.basisId : stamp.id);
        const evidence = knownRecord(row);
        return evidence ? { ...evidence, ...(stamp.pos !== row.pos ? { text: stamp.text } : {}) } : { hidden: true };
    };
    return {
        lines: lines.map(l => ({ kind: l.kind, name: l.name, size: l.size, filled: l.filled,
            stamps: l.stamps.slice(0, l.size).map(stampOf), lastTurn: l.lastTurn ? stampOf(l.lastTurn) : null,
            overflow: l.overflow, yielded: l.yielded.map(stampOf) })),
        breathing: breathing ? { tight: breathing.tight, size: breathing.size, count: breathing.count, filled: breathing.filled,
            stamps: breathing.stamps.map(p => ({ day: p.day, part: p.part,
                evidence: [...p.records.map(id => knownRecord(byId.get(id)) ?? { hidden: true }),
                    ...p.menu.map(id => knownRecord(records.find(r => r.matter?.menu === id && !r.matter?.kind && knows(r))) ?? { hidden: true })] })) } : null,
    };
}

