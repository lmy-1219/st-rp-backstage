// 接入和读取的可见状态；只记阶段与时间，不保存聊天正文。
export function choiceMessageBody(draft, choice) {
    if (!['accept', 'reject'].includes(choice) || /^\s*\//.test(draft)) return null;
    return draft.trim() ? draft : choice === 'accept' ? '行' : '不';
}

export function requestChoiceHtml({ offers, collapsed, change, retry, busy, hasDraft }, escape = String) {
    const button = (attr, text, extra = '') => `<button type="button" class="menu_button" ${attr} ${extra}>${text}</button>`;
    const decision = (attr, accept, reject) => [button(`${attr}="accept"`, '同意', accept), button(`${attr}="reject"`, '拒绝', reject)].join('');
    const disabled = busy ? 'disabled' : '';
    const sections = [];
    if (offers.length) {
        const toggle = button('data-request-toggle', collapsed ? `展开请求（${offers.length}）` : '收起请求', `aria-expanded="${!collapsed}" aria-controls="rp-request-offers"`);
        const hint = hasDraft ? '点选只发送输入框中的正文。' : '输入框空白时，同意发送「行」，拒绝发送「不」。';
        sections.push(`<div class="rpe-request-header">${collapsed ? '' : `<small>${hint} 直接发送会收起选项。</small>`}${toggle}</div>`);
        sections.push(`<div id="rp-request-offers"${collapsed ? ' hidden' : ''}>${collapsed ? '' : offers.map(({ token, who, pos, order }) => {
            const location = offers.length > 1 || order != null ? `<small>#${pos} 楼</small>` : '';
            const item = order == null ? '' : `<strong class="rpe-request-order">第 ${order} 项</strong>`;
            const attrs = `data-request-token="${escape(token)}" ${disabled}`;
            return `<div class="rpe-request-row"><span>${item}${escape(who)}刚刚向你发起了一个请求 ${location}</span><div class="rpe-request-actions">${decision('data-request-choice', attrs, attrs)}</div></div>`;
        }).join('')}</div>`);
    }
    if (change) {
        const current = change.choice === 'accept' ? '同意' : '拒绝';
        sections.push(`<div class="rpe-request-row"><span>更改 #${change.pos} 楼的选项 · 已选${current}</span><div class="rpe-request-actions">${decision('data-request-change-to', busy || current === '同意' ? 'disabled' : '', busy || current === '拒绝' ? 'disabled' : '')}${button('data-request-change-cancel', '取消', disabled)}</div></div><small>更改选项只更新决定，正文照旧。</small>`);
    }
    if (retry) sections.push(`<div class="rpe-request-row" role="status"><span>#${retry.pos} 楼的选项待确认${retry.diskPending ? '<br><small>请先在酒馆恢复聊天存盘，再补确认。</small>' : ''}</span>${button('data-request-retry', '补确认', disabled)}</div>`);
    return sections.join('');
}

export function failureView(error, step = '这一步') {
    if (error?.code === 'unknown_chat' || error?.message === 'unknown_chat') return { kind: 'unknown', text: '这个窗口带着旧标记，后台没有它的记录；可以重新接入。' };
    if (error?.kind === 'network' || error?.code === 'core_unavailable') return { kind: 'network', text: '后台暂时连不上，会自动重试；ST 照常可用。' };
    const reason = String(error?.message || '原因未知').replace(/[\r\n]+/g, ' ').slice(0, 100);
    return { kind: 'step', text: `${step}没走通${error?.status ? `（HTTP ${error.status}）` : ''}：${reason}；可重试。` };
}

export function setStage(state, name, status, detail = '') {
    const stages = state.stages ??= {};
    stages[name] = { status, detail, lastOk: status === '成功' ? Date.now() : stages[name]?.lastOk ?? null };
}

export function stageHtml(stages = {}, escape = String) {
    return [['connection', '连接'], ['open', '接入'], ['sync', '消息同步'], ['boards', '场面读取']].map(([key, label]) => {
        const s = stages[key];
        return `<div>${label}：${escape(s?.status ?? '未开始')}${s?.detail ? ` · ${escape(s.detail)}` : ''}<small> · 最后成功：${s?.lastOk ? new Date(s.lastOk).toLocaleTimeString() : '尚无'}</small></div>`;
    }).join('');
}

export function cardChoiceHtml(choices = {}, escape = String) {
    return Object.entries(choices).map(([name, choice]) => {
        const status = choice.status === 'pending' ? '待确认' : choice.status === 'cancelled' ? '取消' : choice.avatar ? choice.synced ? '已确认' : '后台未保存' : choice.asked ? '取消' : '待确认';
        return `<div>${escape(name)}：${status} <button type="button" class="menu_button" data-action="card-retry" data-name="${escape(name)}" title="重新选择这个名字在本局使用的卡。">重新认卡</button></div>`;
    }).join('');
}
