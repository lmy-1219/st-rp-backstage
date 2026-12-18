import { promptOptionsFor } from './prompt-slots.mjs';
import { setupKeyOfChat } from './setup-key.mjs';

// 总闸只读配置，不改各功能开关；暂停总结时下游一律停。
export function playModeOf(store, chatKey, config = null) {
    const chat = store.requireChat(chatKey);
    if (chat.extract === 0 || chat.extract === false) return 'memory';
    const own = store.setupOf?.(setupKeyOfChat(store, chat))?.data?.玩法;
    if (own === '完整') return 'full';
    if (own === '只记忆') return 'memory';
    const cfg = config ?? promptOptionsFor(store, chatKey).config;
    return cfg?.play?.mode === 'memory' ? 'memory' : 'full';
}
export function playStop(store, chatKey, config = null) {
    return playModeOf(store, chatKey, config) === 'full' ? null : { ok: true, skipped: true, reason: store.requireChat(chatKey).extract === 0 || store.requireChat(chatKey).extract === false ? '要先开每条总结' : '这一局是只记忆' };
}
