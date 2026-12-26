// 按消息的可见（方案 自动进离场与调度 第二节第 1 条"认知隔离"第二层，N-377）：他发给玩家的消息、他电话里说的话，同屋别的有卡的人看不见
//（电话只听得见玩家这头说出口的）；本人、玩家、旁白看得见。这类消息带 extra.rp_vis = { from, way, to? }（和 rp_lore、rp_fresh 一样跟着聊天文件走）；
// 找上门的那条（敲门、在门口）屋里的人都听得见；没带记号的普通消息照旧谁都看得见。
// 这里只有判定：visibleTo／visibleMessages；扩展的拦截器按开口的人筛是主窗 1c 的事，后台场记那一侧（N-375、章程第 2 条）另算。题材无关。


// 方式归成三种：电话、消息、上门；认不出的照原样留着
import { sameIdentity } from './cast.mjs';
import { visibleTo as readerCanSee, visibilityTag, visibilityWay as wayOf, callAudienceOf } from '../extension/sync.mjs';
export { visibilityTag, wayOf, callAudienceOf };
// 只有这两种是私密的
const PRIVATE = new Set(['消息', '电话']);

// 挂在消息上的记号：from 谁发来的／谁那头说的，way 消息／电话／上门，to 发给谁（玩家回他的那条可以带，让他看得见）
export function visTag(from, way, to = null, { fromAvatar = null, toAvatar = null } = {}) {
    return { from: String(from ?? '').trim() || null, way: wayOf(way), ...(to ? { to: String(to).trim() } : {}), ...(fromAvatar ? { fromAvatar } : {}), ...(toAvatar ? { toAvatar } : {}) };
}

// 读一条消息上的记号（对象或 JSON 文本都认）；没有就 null
export function visOf(message) {
    return visibilityTag(message?.extra?.rp_vis);
}

// 玩家发出的私信楼（T275）。消息读口、记录读口、叩门、记账都用这一个判断。
export const isPlayerDm = message => { const v = !!message?.is_user && visOf(message); return !!v && v.way === '消息' && !!(v.to || v.toAvatar); };
// 给“谁走了”这类判断用：角色的来信只说发来一条消息，正文不给
export const briefText = m => !m.is_user && visOf(m)?.way === '消息' ? '（发来一条消息）' : null;
// 这条私信是发给他的吗：有头像按头像，只有名字按名字
// to、who 都是 { avatar, name }；认人走现有的 sameIdentity（有头像认头像）
export const dmReaches = (to, who) => !!who && sameIdentity({ avatar: to.avatar ?? undefined, name: to.name }, who);
export const dmTo = (message, who) => { const v = isPlayerDm(message) && visOf(message); return !!v && dmReaches({ avatar: v.toAvatar, name: v.to }, who); };

// 现场楼的占位标记（随同步放在 boardMark 里）：占位句说的那个人。认不出就当没有
export const dmNoteIn = message => { try { const m = typeof message?.boardMark === 'string' ? JSON.parse(message.boardMark) : message?.boardMark; return m?.dmNote ?? null; } catch { return null; } };
// 占位句里说到的是不是他（几位收件人时逐个认）
export const dmNoted = (note, who) => !!note && (note.to ?? [note]).some(to => dmReaches(to, who));

export const isPrivate = message => { const v = visOf(message); return v === false || PRIVATE.has(v?.way) || callAudienceOf(message)?.mode === '私密'; };

/**
 * 这条消息 viewer 看不看得见。
 * message：{ speaker, name, is_user, extra: { rp_vis: { from, way, to? } } }；viewer：要看的人的名字（'user'／玩家名＝玩家，'旁白'／'narrator'＝旁白）；
 * userName：玩家的名字；same：可选的同名比较（关系表认同一个人的几张卡）。没说是谁在看（不是替某个角色生成）就照旧看得见。
 */
export function visibleTo({ message, viewer = null, userName = null, roster = [] } = {}) {
    return readerCanSee(message, viewer, userName, roster);
}

// 给某人看的那份序列：筛掉他看不见的
export const visibleMessages = (messages, viewer, opts = {}) => (messages ?? []).filter(m => visibleTo({ message: m, viewer, ...opts }));
