export const OPTIONAL_WAIT = Symbol('optionalWait');
export const optionalWaitBlocked = item => item?.[OPTIONAL_WAIT]?.blocked;
export const candidateBlocked = item => optionalWaitBlocked(item) || fulfillmentBlocked(item);

export function evaluationState(store, chatKey) {
    try { const value = JSON.parse(store.getMeta?.(`plan_eval:${chatKey}`) ?? '{}'); return value && !Array.isArray(value) ? value : {}; }
    catch { return {}; }
}

export const PLAN_FULFILLMENT = Symbol('planFulfillment');
export const fulfillmentBlocked = m => m?.[PLAN_FULFILLMENT]?.blocked;
export const fulfillmentWithdraws = m => m?.[PLAN_FULFILLMENT]?.relation === '只为办成';

export const SUPPLY_EXHAUSTED = '本依据核验未得结论且预算已尽';
// 核验三态读口（T173，ASK-005 1b，D-420①）：这件此刻在核验上算 可供／否决／未知，外加原因。
// 交付（deliveryVerified）、供给分类（classifySupply）、入袋（pocketGate）、门上谁有资格上门（door.mjs）都只问它，不各写各的判断。
// 否决只认核验明确答了三类（commitVerification 只收「还成立／前提没了／演过了／办完了／拿不准」五个值，
// 读出时 held.mjs verifyMenuItem 按依据挑最新一组）：前提没了、演过了、办完了。
// 未知＝没核过（未核）、拿不准、调用失败或被截断（没落库，读出来仍是未核）、核验耗尽（exhausted），一律按可供。
// 模型答了别的值（比如「不成立」却说不出属于哪一类）本来就不落库，读出来是未核 → 未知 → 可供。
// 这是从严选的方向：拿不准就放行，交给现场那一眼判断；不拿一次没核成的调用把件扣下。
// exhausted 只用来写原因（「别再问」由 verificationAgenda 的 due 管），不拦供给。
// 可选邀约暂停（C36）同「等约定办成」一样返回否决：属于可恢复的供给限制，不是核验结论，所以不带 kind。
export const VERIFY_VETO = { 前提没了: '核验否决：前提没了', 演过了: '核验否决：已经演过了', 办完了: '核验否决：已经办完了' };
// 核验答的这一类是不是否决（三类只在 VERIFY_VETO 一处）。
export function isVerifyVeto(state) { return Object.hasOwn(VERIFY_VETO, state ?? ''); }
export function supplyVerdict(m, { exhausted = null } = {}) {
    const state = m?.verification?.state;
    if (optionalWaitBlocked(m)) return { state: '否决', reason: optionalWaitBlocked(m) };
    if (fulfillmentBlocked(m)) return { state: '否决', reason: fulfillmentBlocked(m) };
    if (state === '还成立') return { state: '可供', reason: '核验还成立' };
    if (isVerifyVeto(state)) return { state: '否决', reason: VERIFY_VETO[state], kind: state };
    if (m?.exhausted || exhausted?.(m)) return { state: '未知', reason: `${SUPPLY_EXHAUSTED}，按可供` };
    return { state: '未知', reason: state === '拿不准' ? '核验拿不准，按可供' : '没核出结论（没核过或调用没成），按可供' };
}

export const ECHO_PREDECESSOR_MISSING = Symbol('echoPredecessorMissing');

export const units = m => (/一整轮|整轮/.test(m.weight ?? '') ? 3 : /半轮/.test(m.weight ?? '') ? 2 : /一句/.test(m.weight ?? '') ? 1 : 2);
export const mainScene = m => m.purpose === '主线' || units(m) === 3;
export const EXPIRY_REVIEW = '时效核验';
