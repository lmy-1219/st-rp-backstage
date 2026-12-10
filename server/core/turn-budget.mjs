import { measure } from './request-timing.mjs';

// 起点：短判定和叩门简报分别限时，整轮给 30 秒转发留出 12 秒余量。
export const TURN_WAIT_MS = Object.freeze({ contact: 5000, knock: 5000, arrive: 8000, total: 18000 });

export function createTurnBudget(limit = TURN_WAIT_MS.total) {
    let remaining = limit;
    return {
        async wait(name, run) {
            const start = performance.now();
            const signal = remaining > 0 ? AbortSignal.timeout(Math.ceil(remaining))
                : AbortSignal.abort(new DOMException('调度等待预算用尽', 'TimeoutError'));
            try { return await measure(name, () => run(signal)); }
            finally { remaining -= performance.now() - start; }
        },
    };
}
