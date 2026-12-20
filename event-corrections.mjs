const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const shown = value => escapeHtml(value) || '未记载';
const choicesOf = field => [...new Set(field.choices.filter(value =>
    typeof value === 'string' && value.trim() && value !== String(field.value ?? ''),
))];

function fieldHtml(field, at) {
    const choices = choicesOf(field);
    const editor = choices.length ? `<label>纠正为 <select class="text_pole" data-event-choice>
        <option value="">请选择原文支持的值</option>
        ${choices.map((value, i) => `<option value="${i}">${escapeHtml(value)}</option>`).join('')}
        </select></label> <button class="menu_button" type="button" data-event-action="correct" title="用选中的原文值纠正这条记录。">纠正记录</button>` : '';
    const undo = field.canUndo ? '<button class="menu_button" type="button" data-event-action="undo" title="恢复这项记录上一次纠正前的值。">撤销上一次修正</button>' : '';
    return `<div data-event-field="${escapeHtml(field.key)}" data-event-at="${at}">
        <p><strong>${escapeHtml(field.label)}</strong> · 原记 ${shown(field.original)} · 现值 ${shown(field.value)}</p>
        ${editor} ${undo}
        </div>`;
}

function itemHtml(item, gi, ii) {
    const history = item.history.map(entry => {
        const label = item.fields.find(field => field.key === entry.field)?.label ?? entry.field;
        const action = entry.action === 'undo' ? '撤销修正' : '纠正记录';
        const proof = entry.proof ? `<br><small>依据：${escapeHtml(entry.proof)}</small>` : '';
        return `<li>${action} · ${escapeHtml(label)} · ${shown(entry.original)} → ${shown(entry.value)}${proof}</li>`;
    }).join('');
    const quotes = item.quotes.map(quote => `<blockquote>${escapeHtml(quote)}</blockquote>`).join('');
    return `<section><h4>第 ${escapeHtml(item.pos)} 楼 · ${escapeHtml(item.type)}</h4><p>${shown(item.text)}</p>
        ${quotes ? `<div><strong>原引</strong>${quotes}</div>` : ''}
        ${item.fields.map((field, fi) => fieldHtml(field, [gi, ii, fi].join(':'))).join('')}
        ${history ? `<details data-event-history><summary>修正历史</summary><ul>${history}</ul></details>` : ''}
        </section>`;
}

function viewHtml(view, expanded) {
    const notices = view.notices.map(notice => `<li>${escapeHtml(notice)}</li>`).join('');
    const groups = view.groups.map((group, gi) => `<details data-event-group="${escapeHtml(group.id)}"${expanded.has(group.id) ? ' open' : ''}>
        <summary>${escapeHtml(group.object)}</summary>${group.items.map((item, ii) => itemHtml(item, gi, ii)).join('')}</details>`).join('');
    return (notices ? `<h4>需要澄清</h4><ul data-event-notices>${notices}</ul>` : '') +
        (groups || '<p>这个窗口还没有可查阅的委托组。</p>');
}

export function mountEventCorrections(root, { current, ready, revision, request }) {
    root.innerHTML = '<h3>按组查阅与纠正记录</h3><p><small>纠正已有总结中的记录。付款、验收和改约仍按剧情正文核定。</small></p>' +
        '<button class="menu_button" type="button" data-event-action="refresh" title="重新读取当前窗口的委托记录。">刷新</button>' +
        '<p data-event-status role="status"></p><div data-event-view></div>';
    const status = root.querySelector('[data-event-status]');
    const body = root.querySelector('[data-event-view]');
    let active = true, busy = false, view = null, seenRevision = null;
    const setBusy = value => {
        busy = value;
        for (const control of root.querySelectorAll('button[data-event-action], select[data-event-choice]')) control.disabled = value;
    };

    function dispose(message = '') {
        if (!active) return;
        active = false;
        view = null;
        root.removeEventListener('click', click);
        body.textContent = '';
        status.textContent = message;
        setBusy(true);
    }

    function recheck() {
        if (active && !current()) dispose('当前窗口已切换或停用，请关闭后重新打开。');
        return active;
    }

    async function submit(payload) {
        if (busy || !recheck()) return;
        if (!ready()) {
            status.textContent = '当前消息还在同步，请同步完成后刷新。';
            return;
        }
        const sourceRevision = revision();
        if (payload.action !== 'view' && seenRevision !== sourceRevision) {
            status.textContent = '当前消息已变化，请刷新后核对。';
            return;
        }
        setBusy(true);
        status.textContent = payload.action === 'view' ? '正在读取…' : '正在保存…';
        try {
            const next = await request(payload);
            if (!recheck()) return;
            if (revision() !== sourceRevision || !ready()) {
                status.textContent = '当前消息已变化，请刷新后核对。';
                return;
            }
            if (Array.isArray(next?.records)) {
                seenRevision = null;
                status.textContent = '当前后台暂不支持按组纠正记录。';
                return;
            }
            if (typeof next?.version !== 'string' || !next.version || !Array.isArray(next.groups) || !Array.isArray(next.notices)) {
                throw new Error('后台未返回有效的委托组。');
            }
            const expanded = new Set([...body.querySelectorAll('details[data-event-group][open]')].map(group => group.dataset.eventGroup));
            body.innerHTML = viewHtml(next, expanded);
            view = next;
            seenRevision = sourceRevision;
            status.textContent = { view: '', correct: '已纠正。', undo: '已撤销。' }[payload.action];
        } catch (error) {
            if (!recheck()) return;
            if (error.status === 409) seenRevision = null;
            status.textContent = error.status === 409 ? error.message + ' 请刷新后核对。' : error.message;
        } finally {
            if (active) setBusy(false);
        }
    }

    function click(event) {
        const button = event.target.closest?.('button[data-event-action]');
        if (!button || !root.contains(button) || button.disabled || busy || !recheck()) return;
        const action = button.dataset.eventAction;
        if (action === 'refresh') return submit({ action: 'view' });
        if (!view || !['correct', 'undo'].includes(action)) return;
        const editor = button.closest('[data-event-at]');
        if (!editor) return;
        const [gi, ii, fi] = editor.dataset.eventAt.split(':').map(Number);
        const group = view.groups[gi], item = group?.items[ii], field = item?.fields[fi];
        if (!field || field.key !== editor.dataset.eventField) return;
        const payload = { action, version: view.version, groupId: group.id, recordId: item.recordId, field: field.key };
        if (action === 'undo') {
            if (!field.canUndo) return;
        } else {
            const selected = editor.querySelector('[data-event-choice]')?.value;
            const value = selected && choicesOf(field)[Number(selected)];
            if (!value) {
                status.textContent = '请先选择原文支持的值。';
                return;
            }
            payload.value = value;
        }
        return submit(payload);
    }

    root.addEventListener('click', click);
    return { refresh: () => submit({ action: 'view' }), recheck, dispose };
}
