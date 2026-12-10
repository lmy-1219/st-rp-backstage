import { AsyncLocalStorage } from 'node:async_hooks';

const context = new AsyncLocalStorage();
const sharedContext = new AsyncLocalStorage();
const sharedSpans = new WeakMap();
const names = ['sync.decode', 'sync.tx', 'snapshot', 'store.sync', 'advance', 'compose', 'modelWait', 'compose.modelWait'];
const turnPhases = ['turn.autoBusy', 'turn.contact', 'turn.arrive', 'turn.queue'];
export function requestTrace() {
    return { started: performance.now(), ended: null, stage: 'body', failedStage: null, spans: [] };
}
export const withTrace = (trace, run) => context.run(trace, run);

function modelSpans(spans, start, end) {
    return spans.filter(s => s.name === 'modelWait').flatMap(span => {
        const from = Math.max(start, span.start), to = Math.min(end, span.end ?? end);
        return span.shared ? modelSpans(span.shared, from, to) : [{ start: from, end: to }];
    });
}

// 区间取并集：并发模型不重复累计，后台未等待的工作只算返回前的部分。
export function traceView(trace) {
    const end = trace.ended ?? performance.now();
    const model = modelSpans(trace.spans, trace.started, end);
    const timingNames = trace.spans.some(s => turnPhases.includes(s.name))
        ? [...names, ...turnPhases.flatMap(name => [name, `${name}.modelWait`])] : names;
    const phases = Object.fromEntries(timingNames.map(name => {
        const selected = name.endsWith('.modelWait')
            ? trace.spans.filter(s => s.name === name.slice(0, -'.modelWait'.length)).flatMap(phase => model
                .map(s => ({ start: Math.max(s.start, phase.start), end: Math.min(s.end ?? end, phase.end ?? end) })))
            : name === 'modelWait' ? model : trace.spans.filter(s => s.name === name);
        const spans = selected.map(s => [s.start, Math.min(s.end ?? end, end)]).sort((a,b) => a[0]-b[0]);
        let ms=0,last=-Infinity;
        for(const [start,stop] of spans){if(stop>Math.max(start,last))ms+=stop-Math.max(start,last);last=Math.max(last,stop);}
        return [name, Math.round(ms * 100) / 100];
    }));
    return { ...phases, total: Math.round((end-trace.started)*100)/100, stage: trace.failedStage ?? trace.stage };
}

export function measure(name, run) {
    const trace=context.getStore();
    const shared = name === 'modelWait' ? sharedContext.getStore() : null;
    const tracing = trace && trace.ended === null;
    if (!tracing && !shared) return run();
    if (!tracing) return recordModelWait(shared, run);
    const span={name,start:performance.now(),end:null};trace.spans.push(span);
    shared?.push(span);
    const previous=trace.stage;trace.stage=name;
    const finish=()=>{span.end=performance.now();if(trace.ended===null&&trace.stage===name)trace.stage=previous;};
    const fail=error=>{if(trace.ended===null)trace.failedStage??=name;throw error;};
    try {
        const result=run();
        if(result&&typeof result.then==='function')return result.catch(fail).finally(finish);
        finish();return result;
    } catch(error) { finish();return fail(error); }
}

function recordModelWait(shared, run) {
    const span = { name: 'modelWait', start: performance.now(), end: null };
    shared.push(span);
    return Promise.resolve().then(run).finally(() => { span.end = performance.now(); });
}

export function trackModelWaits(run) {
    const spans = [];
    const work = context.exit(() => sharedContext.run(spans, run));
    sharedSpans.set(work, spans);
    return work;
}

// 归到等待者的只是在等的那段，任务结束后也不会再往旧请求补计时。
export async function waitForShared(work, signal) {
    const spans = sharedSpans.get(work);
    if (!spans) return abortable(signal, () => work);
    const span = { name: 'modelWait', start: performance.now(), end: null, shared: spans };
    const trace = context.getStore();
    if (trace?.ended === null) trace.spans.push(span);
    sharedContext.getStore()?.push(span);
    try { return await abortable(signal, () => work); }
    finally { span.end = performance.now(); }
}

export function abortable(signal, run) {
    if (!signal) return run();
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        Promise.resolve().then(() => {
            signal.throwIfAborted();
            return run();
        }).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
}
