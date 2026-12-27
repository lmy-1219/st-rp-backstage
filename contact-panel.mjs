// T273：电话按钮的界面。只画和转发点击，谁能打、打完怎样都在 index.js 里判。
const MISSED_NOTE = '现在不会真的联系上对方。对方会知道有你的未接来电，过一阵可能主动来找你。';

export function createContactPanel({ document, view, hideButtons, dial, hangup, send, answer, dismiss, draft, stopDraft, shows = () => [], share, escapeHtml }) {
    let drafting = null;   // 正在拟稿的收件人；stopped＝玩家点了停，结果不再填入
    let open = false, picked = null, editing = null;   // editing＝楼下“遮住几条”展开的那一楼
    // 私信框：to＝收件人（按点的先后），drafts＝各人那段字（重画不丢）；show＝随这次给谁看；quiet＝悄悄；unseen＝只有我看得见
    let writing = false, to = [], show = new Set(), quiet = false, unseen = '';
    const drafts = new Map();
    const close = () => { writing = false; };   // 关框不丢字；发出去以后才清
    const reset = () => { close(); to = []; show = new Set(); quiet = false; unseen = ''; drafts.clear(); };
    const named = (model, p) => p.name + (model.people.filter(x => x.name === p.name).length > 1 ? `（${p.avatar}）` : '');
    const toggle = (action, text, avatar, on) => button(action, (on ? '✓ ' : '') + text, avatar);
    function dmHtml(model) {
        if (!writing) return '';
        const order = model.messageOrder ?? [];
        const names = [...model.people].sort((a, b) => order.indexOf(a.avatar) - order.indexOf(b.avatar)).map(p => toggle('to', escapeHtml(named(model, p)), p.avatar, to.includes(p.avatar))).join('');
        const chosen = to.map(a => model.people.find(p => p.avatar === a)).filter(Boolean);
        if (!chosen.length) return `<div class="rpe-contact-list">${names || '<small>没有可以发消息的角色卡。</small>'}</div>`;
        const fields = chosen.map(p => `<div class="rpe-dm-row"><small>发给${escapeHtml(p.name)}</small>${!draft ? '' : drafting?.avatar === p.avatar ? `<small>拟稿中…</small>${button('draft-stop', '停', p.avatar)}` : button('draft', '拟稿', p.avatar, '让模型替你写这一条，写完可以改；框里写几个字当作意思提示')}</div><textarea class="text_pole rpe-dm-text" data-for="${escapeHtml(p.avatar)}" rows="2">${escapeHtml(drafts.get(p.avatar) ?? '')}</textarea>`).join('');
        const lookers = (model.here ?? []).filter(p => !to.includes(p.avatar));
        const giving = lookers.length ? `<div class="rpe-dm-row">给看：${lookers.map(p => toggle('look', escapeHtml(p.name), p.avatar, show.has(p.avatar))).join('')}</div>` : '';
        const shown = lookers.filter(p => show.has(p.avatar)).map(p => p.name);
        const all = chosen.map(p => p.name).join('、');
        const preview = quiet ? '旁人只看到你有点心不在焉。' : `旁人会看到“给${all}${chosen.length > 1 ? '各' : ''}发了条消息${shown.length ? `，拿给${shown.join('、')}看了` : ''}。”和你剩下的话；整条只有私信时，旁人只知道你发了消息。`;
        const hidden = `<small>只有我看得见</small><textarea class="text_pole rpe-dm-unseen" rows="2">${escapeHtml(unseen)}</textarea>${unseen ? button('unhide', '移回现场') : ''}`;
        const extra = quiet || unseen ? hidden : '';
        return `<div class="rpe-contact-list">${names}<div class="rpe-dm-form">${fields}${giving}<div class="rpe-dm-row">${toggle('quiet', '悄悄', '', quiet)}${button('dm-send', `发给${escapeHtml(all)}`, '')}</div>${extra}<small>${preview}</small></div></div>`;
    }
    const button = (action, text, avatar = '', title = '', label = '', pos = '') => `<button type="button" class="menu_button" data-contact="${action}" data-avatar="${escapeHtml(avatar)}"${pos ? ` data-pos="${pos}"` : ''}${title ? ` title="${escapeHtml(title)}"` : ''}${label ? ` aria-label="${escapeHtml(label)}"` : ''}>${text}</button>`;
    function html(model) {
        const phone = model.names?.phone ?? {}, message = model.names?.message ?? {};
        if (phone.hidden) { open = false; picked = null; }
        const actionsBar = [
            !phone.hidden && button('toggle', escapeHtml(phone.label || '电话'), '', '给一个角色打电话'),
            send && !message.hidden ? button('dm', escapeHtml(message.label || '消息'), '', '给一个角色发私信；先在输入框里选中那几句再点，选中的就是私信') : writing && button('dm', '关闭', '', '关掉私信框'),
            hideButtons && (!phone.hidden || !message.hidden) && button('hide-buttons', '隐藏', '', '在所有聊天中隐藏电话和消息按钮'),
            model.call && button('hangup', '发送并挂断', model.call.avatar, `把输入框里的话发出去，然后挂断和${model.call.name}的电话`),
        ].filter(Boolean).join('');
        const bar = actionsBar ? `<div class="rpe-contact-bar">${actionsBar}</div>` : '';
        if (!open) return bar + dmHtml(model);
        // 同名多张卡时把卡文件名写出来，好选
        const same = name => model.people.filter(p => p.name === name).length > 1;
        const names = model.people.map(p => button('pick', escapeHtml(p.name + (same(p.name) ? `（${p.avatar}）` : '')), p.avatar)).join('');
        const who = model.people.find(p => p.avatar === picked);
        const actions = who ? `<div class="rpe-contact-actions">${button('answer', `接通 ${escapeHtml(who.name)}`, who.avatar, '对方接起电话，先开口')}${button('out', '出去打', who.avatar, '走开去接：现场的人暂时不接话，挂断后恢复', `出去打给 ${who.name}`)}${button('missed', '未接通', who.avatar, MISSED_NOTE, `未接通 ${who.name}`)}<small>未接通：${MISSED_NOTE}</small></div>` : '';
        return `${bar}<div class="rpe-contact-list">${names || '<small>没有可以打电话的角色卡。</small>'}${actions}</div>`;
        // （电话菜单开着时不画私信框）
    }
    function render() {
        const panel = document?.querySelector?.('#rpe_contact');
        if (panel?.id !== 'rpe_contact') return;
        const model = view();
        const text = model ? html(model) : '';
        panel.hidden = !text;
        // 框里的字记在 drafts 里，重画会带回来；正在打字时内容没变就不重画
        const key = text.replace(/(<textarea[^>]*>)[\s\S]*?<\/textarea>/g, '$1');
        if (panel.shownKey !== key) { panel.innerHTML = text; panel.shownKey = key; }
        for (const old of document.querySelectorAll?.('#chat .rpe-hangup, #chat .rpe-owed, #chat .rpe-show, #chat .rpe-unread') ?? []) old.remove();
        for (const floor of model ? shows() : []) {
            const block = document.querySelector(`#chat .mes[mesid="${floor.pos}"] .mes_block`);
            if (!block) continue;
            const at = String(floor.pos);
            const give = floor.give.map(p => button('give', `给${escapeHtml(p.name)}看`, p.avatar, '', '', at)).join('');
            const state = floor.shown.length ? `<small>给${escapeHtml(floor.shown.join('、'))}看了</small>${button('cover', '遮住几条', '', '', '', at)}${(floor.watchers?.length > 1 ? floor.watchers : [null]).map(w => button('stop', w ? `停止给${escapeHtml(w.name)}看` : '停止给看', w?.avatar ?? '', '', '', at)).join('')}` : '';
            const list = editing === floor.pos ? floor.items.map(i => button('hide', `${i.hidden ? '已遮住：' : ''}${escapeHtml(i.text)}`, i.id, '点一下遮住或放开', '', at)).join('') : '';
            if (!give && !state) continue;
            const row = document.createElement('div');
            row.className = 'rpe-show';
            row.innerHTML = state + give + list;
            const body = block.querySelector?.('.mes_text');
            if (body?.after) body.after(row); else block.append(row);
        }
        // T277：对方发来消息而你没回，他那条旁一行小字，可以点掉
        for (const who of model?.unread ?? []) {
            const block = document.querySelector(`#chat .mes[mesid="${who.pos}"] .mes_block`);
            if (!block) continue;
            const line = document.createElement('div');
            line.className = 'rpe-unread';
            line.innerHTML = `<small>你还没有回复${escapeHtml(who.name)}</small> ${button('dismiss', '×', who.avatar, '收起这行字（不算回应）', '收起', String(who.pos))}`;
            const body = block.querySelector?.('.mes_text');
            if (body?.after) body.after(line); else block.append(line);
        }
        // T275：还没回的小字，挂在最后一条上；不写进聊天、不发给模型
        const tail = model?.owed?.length && document.querySelector(`#chat .mes[mesid="${model.replyAt}"] .mes_block`);
        if (tail) for (const who of model.owed) {
            const line = document.createElement('div');
            line.className = 'rpe-owed';
            line.innerHTML = who.unsure
                ? `<small>不确定${escapeHtml(who.name)}是不是已经回了</small> ${button('reply-now', '让他回', who.avatar)}${button('replied', '已经回了', who.avatar)}`
                : `<small>${escapeHtml(who.name)}还没回复消息</small> ${button('reply-now', '让他现在回', who.avatar)}${button('replied', '已经回了', who.avatar)}`;
            tail.append(line);
        }
        const block = model?.reply && document.querySelector(`#chat .mes[mesid="${model.replyAt}"] .mes_block`);
        if (!block) return;
        const row = document.createElement('div');
        row.className = 'rpe-hangup';
        row.innerHTML = button('hang', '挂断', model.reply.avatar, `挂断和${model.reply.name}的电话`);
        const body = block.querySelector?.('.mes_text');
        if (body?.after) body.after(row); else block.append(row);
    }
    function click(event) {
        const target = event.target?.closest?.('[data-contact]');
        if (!target) return;
        const { contact: action, avatar } = target.dataset;
        if (action === 'hide-buttons') { close(); return hideButtons(); }
        if (action === 'reply-now' || action === 'replied') return void Promise.resolve(answer(avatar, action === 'replied' ? 'done' : 'now')).then(render)
            .catch(error => globalThis.toastr?.warning(`没叫成：${String(error.message).slice(0, 100)}`, 'RP：幕后'));
        if (action === 'dismiss') return void Promise.resolve(dismiss(Number(target.dataset.pos))).then(render)
            .catch(error => globalThis.toastr?.warning(`没做成：${String(error.message).slice(0, 100)}`, 'RP：幕后'));
        if (['give', 'stop', 'hide'].includes(action)) return void Promise.resolve(share(Number(target.dataset.pos), action, avatar || null)).then(render)
            .catch(error => globalThis.toastr?.warning(`没做成：${String(error.message).slice(0, 100)}`, 'RP：幕后'));
        if (action === 'cover') { const pos = Number(target.dataset.pos); editing = editing === pos ? null : pos; return render(); }
        if (action === 'look') { show.has(avatar) ? show.delete(avatar) : show.add(avatar); return render(); }
        if (action === 'quiet') {
            // 选中现场框里的几句再点：那几句移到“只有我看得见”
            const box = document.querySelector('#send_textarea'), from = box?.selectionStart ?? 0, end = box?.selectionEnd ?? 0;
            if (box && end > from) { unseen = [unseen, box.value.slice(from, end)].filter(Boolean).join(''); box.value = box.value.slice(0, from) + box.value.slice(end); box.dispatchEvent(new Event('input', { bubbles: true })); quiet = true; }
            else quiet = !quiet;
            return render();
        }
        if (action === 'unhide') {
            const box = document.querySelector('#send_textarea');
            box.value += unseen; unseen = ''; box.dispatchEvent(new Event('input', { bubbles: true }));
            return render();
        }
        if (action === 'dm') {
            writing = !writing; open = false;
            // 选中了输入框里的几句再点：那几句搬进私信框
            const box = document.querySelector('#send_textarea'), from = box?.selectionStart ?? 0, end = box?.selectionEnd ?? 0;
            if (writing && box && end > from) {
                const who = to[0] ?? '';   // 选过收件人的归第一位那段；还没选的先放着，点第一个名字时归他
                drafts.set(who, (drafts.get(who) ?? '') + box.value.slice(from, end));
                box.value = box.value.slice(0, from) + box.value.slice(end);
                box.dispatchEvent(new Event('input', { bubbles: true }));
            }
            return render();
        }
        if (action === 'to') {
            // 点名字加一段，再点一下去掉
            to = to.includes(avatar) ? to.filter(a => a !== avatar) : [...to, avatar];
            if (drafts.has('') && to.length === 1) { drafts.set(avatar, drafts.get('')); drafts.delete(''); }
            show.delete(avatar);
            return render();
        }
        if (action === 'draft') {
            if (drafting || !draft) return;
            const task = drafting = { avatar, stopped: false }, before = drafts.get(avatar) ?? '';
            const name = view()?.people.find(p => p.avatar === avatar)?.name ?? '';
            render();
            return void Promise.resolve(draft(avatar, name, before)).catch(() => null).then(text => {
                if (drafting !== task) return;
                drafting = null;
                // 停了、没成、框关了或这位收件人已经去掉：框里保持原样
                if (text && !task.stopped && to.includes(avatar) && (drafts.get(avatar) ?? '') === before) drafts.set(avatar, text);
                render();
            });
        }
        if (action === 'draft-stop') {
            if (drafting?.avatar !== avatar) return;
            drafting.stopped = true; drafting = null;
            stopDraft?.();
            return render();
        }
        if (action === 'dm-send') {
            const parts = to.map(a => ({ avatar: a, words: drafts.get(a) ?? '' })).filter(p => p.words.trim());
            if (!parts.length) return;
            return void Promise.resolve(send(parts, { show: [...show], quiet, unseen })).then(ok => { if (ok) { reset(); render(); } })
                .catch(error => globalThis.toastr?.warning(`消息没发出去：${String(error.message).slice(0, 100)}`, 'RP：幕后'));
        }
        if (action === 'toggle') { open = !open; picked = null; close(); return render(); }
        if (action === 'pick') { picked = avatar; return render(); }
        open = false; picked = null;
        const work = action === 'answer' || action === 'out' || action === 'missed' ? dial(avatar, action) : hangup(avatar, action === 'hangup');
        render();
        Promise.resolve(work).catch(error => globalThis.toastr?.warning(`电话操作没完成：${String(error.message).slice(0, 100)}`, 'RP：幕后'));
    }
    function mount() {
        const form = document?.querySelector?.('#send_form');
        if (typeof form?.before !== 'function' || document.querySelector('#rpe_contact')) return;
        const panel = document.createElement('div');
        panel.id = 'rpe_contact';
        const style = document.createElement('style');
        style.textContent = '.rpe-unread{opacity:.75;font-size:.85em;margin:.2em 0}.rpe-unread .menu_button{display:inline-flex;width:auto;margin:0;padding:0 .4em}#rpe_contact{box-sizing:border-box;max-width:100%;font-size:.9em;overflow-wrap:anywhere}#rpe_contact .rpe-contact-list .menu_button{white-space:normal;max-width:100%}#rpe_contact .menu_button,.rpe-hangup .menu_button{display:inline-flex;width:auto;margin:0;padding:.1em .6em;white-space:nowrap}#rpe_contact [data-contact="hide-buttons"]{font-size:.85em;align-self:center}#rpe_contact .rpe-contact-bar{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:.3em}#rpe_contact .rpe-contact-list{display:flex;flex-wrap:wrap;align-items:center;gap:.3em;max-height:35vh;overflow:auto;padding:.15em 0}#rpe_contact .rpe-contact-actions{flex:1 0 100%;display:flex;flex-wrap:wrap;align-items:center;gap:.3em}#rpe_contact small{display:block;flex:1 1 100%;min-width:0;white-space:normal;overflow:visible}#rpe_contact .rpe-dm-form{flex:1 0 100%;min-width:0}#rpe_contact .rpe-dm-row,.rpe-show{display:flex;flex-wrap:wrap;align-items:center;gap:.3em}.rpe-show{font-size:.85em;margin:.2em 0 1.8em}.rpe-show .menu_button{display:inline-flex;width:auto;max-width:100%;margin:0;padding:.1em .6em;white-space:normal}.rpe-show small{flex:1 1 100%;white-space:normal}.rpe-owed small{white-space:normal}.rpe-hangup{display:flex;justify-content:flex-start;font-size:.9em;margin:.25em 0 1.8em}';
        document.head.append(style);
        form.before(panel);
        panel.addEventListener('click', click);
        panel.addEventListener('input', event => {
            if (event.target?.classList?.contains('rpe-dm-text')) drafts.set(event.target.dataset.for, event.target.value);
            if (event.target?.classList?.contains('rpe-dm-unseen')) unseen = event.target.value;
        });
        document.querySelector('#chat')?.addEventListener('click', click);
    }
    // 来电“转消息”：打开发给他的私信框，光标放进去
    function write(avatar) { open = false; writing = true; to = to.includes(avatar) ? to : [...to, avatar]; render(); document?.querySelector?.('.rpe-dm-text')?.focus(); }
    return { mount, render, html, write };
}
