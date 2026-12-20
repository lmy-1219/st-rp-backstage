import { requestChoiceHtml } from './lifecycle.mjs';
import { fingerprintMessage, requestChoiceRowMatches, speakerOf } from './sync.mjs';

export function mountRequestChoicePanel(document) {
    const sendForm = document.querySelector('#send_form');
    if (typeof sendForm?.before === 'function' && !document.querySelector('#rp-request-choices')) {
        const choices = document.createElement('section');
        choices.id = 'rp-request-choices';
        choices.hidden = true;
        choices.setAttribute('aria-label', '请求回应');
        const style = document.createElement('style');
        style.textContent = `
            #rp-request-choices{box-sizing:border-box;width:100%;padding:.3em .5em;margin:.2em 0;border:1px solid var(--SmartThemeBorderColor,#888);border-radius:.4em;font-size:.9em;overflow-wrap:anywhere;max-height:35vh;overflow:auto}
            #rp-request-choices[hidden]{display:none}
            #rp-request-choices .rpe-request-header,#rp-request-choices .rpe-request-row{display:flex;flex-wrap:wrap;align-items:center;gap:.2em .7em;padding:.2em 0}
            #rp-request-choices .rpe-request-header>small,#rp-request-choices .rpe-request-row>span{flex:1 1 12em}
            #rp-request-choices .rpe-request-header>button{margin-inline-start:auto;min-height:26px;border:0;background:transparent;text-decoration:underline;text-underline-offset:.15em}
            #rp-request-choices .rpe-request-order{margin-inline-end:.55em;color:var(--SmartThemeQuoteColor);white-space:nowrap}
            #rp-request-choices .rpe-request-row small{white-space:nowrap}
            #rp-request-choices .rpe-request-actions{display:flex;gap:.35em;margin-inline-start:auto}
            #rp-request-choices .menu_button,.rpe-request-change.menu_button{display:inline-flex;justify-content:center;width:auto;min-height:32px;margin:0;padding:.15em .6em;white-space:nowrap}
            #rp-request-choices .rpe-request-actions .menu_button{min-width:3.85em}
            .rpe-request-change.menu_button{font-size:.8em;min-height:24px;margin-inline-start:.5em}
            @media(pointer:coarse){#rp-request-choices .menu_button{min-height:40px}}
        `;
        document.head.append(style);
        sendForm.before(choices);
    }
}

export function createRequestChoicePanel({ document, requestChoice, ctx, requestChoiceActive, requestTextbox, escapeHtml,
    cleanRequestChoiceReply, requestChoiceOrigin, requestChoiceGenerating, startRequestChoice, settleRequestChoice }) {
    function render() {
        cleanRequestChoiceReply();
        const panel = document.querySelector?.('#rp-request-choices');
        if (panel?.id !== 'rp-request-choices') return;
        const c = ctx(), active = requestChoiceActive(c);
        const { tail, change, retry, busy } = requestChoice;
        const html = active ? requestChoiceHtml({
            offers: tail?.current() ? requestChoice.offers : [],
            collapsed: !!requestChoice.collapsed?.current(),
            change: change && requestChoiceRowMatches(c.chat, change) ? change : null,
            retry: retry?.origin.current() && requestChoiceRowMatches(c.chat, retry.reply) ? { ...retry.reply, diskPending: retry.diskPending } : null,
            busy: !!busy, hasDraft: !!requestTextbox()?.value.trim(),
        }, escapeHtml) : '';
        if (panel.requestMarkup !== html) {
            panel.innerHTML = html;
            panel.requestMarkup = html;
        }
        panel.hidden = !html;
        const marks = new Map(active ? requestChoice.choices.filter(item => requestChoiceRowMatches(c.chat, item)).map(item => [item.pos, item]) : []);
        for (const button of document.querySelectorAll('#chat [data-request-change]')) {
            if (!marks.has(Number(button.dataset.requestChange))) button.remove();
        }
        for (const pos of marks.keys()) {
            const row = document.querySelector(`#chat .mes[mesid="${pos}"]`);
            if (!row || row.querySelector('[data-request-change]')) continue;
            const place = row.querySelector('.ch_name');
            if (!place) continue;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'menu_button rpe-request-change';
            button.dataset.requestChange = String(pos);
            button.textContent = '更改选项';
            place.append(button);
        }
    }

    function change(item, choice) {
        const c = ctx(), origin = requestChoiceOrigin(c);
        if (!item || choice === item.choice || !origin.current() || requestChoiceGenerating()
            || requestChoice.busy || !requestChoiceRowMatches(c.chat, item)) return;
        const { token, sid, pos, revision } = item, row = c.chat[pos];
        const fp = fingerprintMessage(row, speakerOf(row));
        const task = requestChoice.busy = { origin, token, choice, revision, reply: { row, pos, sid, fp }, rendered: true };
        requestChoice.retry = null;
        render();
        void settleRequestChoice(task);
    }

    function click(target) {
        if (target?.closest?.('[data-request-change]')) {
            const pos = Number(target.closest('[data-request-change]').dataset.requestChange);
            const item = requestChoice.choices.find(entry => entry.pos === pos);
            if (requestChoiceActive(ctx()) && item && requestChoiceRowMatches(ctx().chat, item)) {
                requestChoice.change = item;
                render();
            }
            return;
        }
        const control = target?.closest?.('#rp-request-choices button');
        if (!control) return;
        const data = control.dataset;
        if (Object.hasOwn(data, 'requestToggle')) {
            requestChoice.collapsed = requestChoice.collapsed?.current() ? null : requestChoice.tail;
            render();
        } else if (data.requestChoice) void startRequestChoice(data.requestToken, data.requestChoice);
        else if (data.requestChangeTo) change(requestChoice.change, data.requestChangeTo);
        else if (Object.hasOwn(data, 'requestChangeCancel')) { requestChoice.change = null; render(); }
        else if (Object.hasOwn(data, 'requestRetry') && !requestChoice.busy && requestChoice.retry?.origin.current()) {
            requestChoice.busy = requestChoice.retry;
            render();
            void settleRequestChoice(requestChoice.busy);
        }
    }

    return { render, change, click };
}
