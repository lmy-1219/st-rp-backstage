// 模型口味层（规划和检查默认自动认，前台/旁白出厂不补，显式选自动认或一家才启用）。
// 提示词＝通用底＋按这一环节此刻用的型号认出家族、在末尾补一小段口味。10/11 规划三家对比看到的：Claude 系缺"敢"（边界感强、剧情平淡），
// Gemini 系缺"守"（越界、把格填成句子），DeepSeek 缺"新"（没新意）；前台 Gemini 3 要收着点、Gemini 4 偏软要有棱角。
// 只补三到六句目标和口味（N-43～N-46），不复制整套提示词；认不出家族、面板关了、指定了"不补"，都只用通用底。
// 四类环节：plan 规划｜act 前台演绎（第五块"纠偏"的文字，扩展按前台型号放进预设，主窗接）｜judge 转向检查、节点检查这类要 JSON 的短活｜camera 旁白卡补的一段。
// 题材无关（D-37）：这里的字只说写法和口味，不出现任何剧情、人名、世界观用语。

import { registerPromptDefaults, promptText } from './prompt-slots.mjs';
export const KINDS = ['plan', 'act', 'judge', 'camera'];
export const DEFAULT_TASTE_CHOICES = Object.freeze({ plan: 'auto', act: 'off', judge: 'auto', camera: 'off' });
// 面板上每类环节能选的（config.taste.<kind>）：auto 按型号认；off 不补；其余指定按哪一家补（指定到厂商就行，哪一代按型号再认）
export const TASTE_CHOICES = ['auto', 'off', 'claude', 'gemini', 'deepseek', 'doubao'];
const PLAN_TASTE_CHOICES = [...TASTE_CHOICES, 'gpt'];
export const tasteChoicesFor = kind => kind === 'plan' ? PLAN_TASTE_CHOICES : TASTE_CHOICES;
export const CHOICE_LABELS = { auto: '自动认', off: '不补', claude: '按 Claude 系', gemini: '按 Gemini 系', deepseek: '按 DeepSeek', doubao: '按豆包', gpt: '按 GPT 系' };

// 规划认 GPT 文本型号的代号、规格、日期和渠道版本。
const GPT_TEXT_MODEL = new RegExp([
    /^(?:(?:chat)?gpt-[1-9]\d?(?:\.\d{1,2})*o?|gpt-oss-[1-9]\d{0,3}b)/.source,
    /(?:-(?:mini|nano|pro|turbo|preview|latest|chat|codex|spark|max|instruct|thinking|instant|sol|astra|\d{1,3}k|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])))*/.source,
    /(?:-\d{4}-\d{2}-\d{2})?/.source,
    /(?:-\d+:\d+|:(?:free|nitro|floor|exacto|online|extended|thinking))?$/.source,
].join(''));
function isGptTextModel(bare) {
    const model = bare.replace(/^(?:(?:us|eu|apac|global)\.)?openai\./, '');
    return model === 'gpt' || GPT_TEXT_MODEL.test(model);
}

// 型号 → 家族：claude｜gemini-<代>（gemini-3、gemini-4……）｜gemini（认不出哪一代）｜deepseek｜doubao｜gpt｜other；空的给 null。
// 认前缀：去掉厂商路径（google/、anthropic/、us.anthropic.），不分大小写
export function familyOf(modelId, kind = 'plan') {
    const s = String(modelId ?? '').trim().toLowerCase();
    if (!s) return null;
    const bare = s.split('/').pop().replace(/^(?:us|eu|apac|global)\.anthropic\./, '');
    if (bare.includes('claude')) return 'claude';
    if (bare.includes('gemini')) { const m = bare.match(/gemini[-_ .]?(\d+)/); return m ? `gemini-${m[1]}` : 'gemini'; }
    if (bare.includes('deepseek')) return 'deepseek';
    if (bare.includes('doubao')) return 'doubao';
    if (kind === 'plan' && isGptTextModel(bare)) return 'gpt';
    return s.includes('豆包') ? 'doubao' : 'other';
}
// 厂商那一级：gemini-3 → gemini；claude → claude
export const vendorOf = family => (typeof family === 'string' && family ? family.split('-')[0] : null);

// 五家规划口味（T292）。
const PLAN_CLAUDE = '【这一份的口味】敢排戏。两个人想要的东西偏偏不能兼得时，别急着替他们找折中的办法。照各自的性子和手里的筹码，谁有本事抢先一步？他要是得手了，谁的打算就得变？别把冲突都写成商量，把已经能发生的事又写成预告。招来的祸可以真落下来，攒了许久的本事也可以让人赢得痛快。';
const PLAN_GPT = '【这一份的口味】先把玩家可能给的答复放到一边。这个人自己想把事情办成什么样？哪怕旁人觉得吃亏、冒险，甚至荒唐，他也可能觉得值。哪一步他自己就有理由去做，哪一步确实需要别人答应？';
const PLAN_GEMINI = '【这一份的口味】往后可以大胆想，往回要对得上。事情发生的那一刻，谁已经到场，谁已经知道了什么、从哪儿知道的，还有哪个条件没凑齐？把人物猜的、打算做的和已经做成的分开。要是某个后果取决于玩家还没做的事，把这个条件写清楚。每一格照样例的样子填，用意只写那四个词之一，格里不写解说。';
const PLAN_DEEPSEEK = '【这一份的口味】把人名和地名换掉，这件事还能原样搬到别的故事里吗？找找这群人独有的经历、彼此欠下的人情，或这个地方特有的规矩。试着抽掉其中一条，看看谁就不会来，哪一步就办不成，事情又会落到谁头上。把真正起作用的那一条写进事情的来由。';
const PLAN_DOUBAO = '【这一份的口味】这件事一来，眼前有什么变化？挑一处写具体，让人看得出谁手里多了什么，谁刚得知了什么，或者原先行得通的办法怎么突然不管用了。旧事再来，就从上一次的结果接着写，让人看见这回有了什么新走法。';
// 要 JSON 的短活（转向检查、节点检查）：Gemini、DeepSeek 爱加解说、爱猜；Claude 系已稳，不补
const JUDGE_STRICT = '【答法】只输出要求的 JSON，不加解说、不加前后缀、不复述材料；拿不准的格按要求留空或写"没有"，不猜。';
// 前台演绎（第五块"纠偏"）：Claude 系放开；Gemini 3 收着点、别复读、别替玩家动；Gemini 4 偏软，要有棱角；DeepSeek、豆包待测，先不补
const ACT_CLAUDE = '（人物各有自己的打算，彼此知道的事可能不同。）';
const ACT_GEMINI = '（上文中已经用过的比喻和开头，不必沿用。）';
const ACT_GEMINI_4 = '（上一段里已经说过的话、做过的事，都算在眼下的处境里。）';
// 旁白卡补的一段
const CAMERA_CLAUDE = '（镜头里是眼前可见的变化和没卡的人物。）';
const CAMERA_GEMINI = '（镜头写眼前可见的变化和没卡的人物。有卡的角色由各自的卡出演。姓名和地址沿用已知材料。）';

// 家族 → 各类环节的补丁。写了哪一代（gemini-4）的只盖那一格，别的格落回厂商那一级；空字符串＝这一家这一类不补
export const PATCHES = {
    claude: { plan: PLAN_CLAUDE, act: ACT_CLAUDE, judge: '', camera: CAMERA_CLAUDE },
    gpt: { plan: PLAN_GPT },
    gemini: { plan: PLAN_GEMINI, act: ACT_GEMINI, judge: JUDGE_STRICT, camera: CAMERA_GEMINI },
    'gemini-4': { act: ACT_GEMINI_4 },
    deepseek: { plan: PLAN_DEEPSEEK, act: '', judge: JUDGE_STRICT, camera: '' },
    doubao: { plan: PLAN_DOUBAO, act: '', judge: JUDGE_STRICT, camera: '' },
};

// 这一家、这一类环节补什么；没有就空字符串
registerPromptDefaults(Object.fromEntries(['plan', 'act', 'camera'].flatMap(kind =>
    ['claude', 'gemini', 'deepseek', 'doubao', ...(kind === 'plan' ? ['gpt'] : kind === 'act' ? ['gemini-4'] : [])].map(family =>
        [`taste.${kind}.${family}`, PATCHES[family]?.[kind] ?? PATCHES[vendorOf(family)]?.[kind] ?? '']))), {
    'taste.plan.gemini': ['每一格照样例的样子填，用意只写那四个词之一，格里不写解说。'],
});
export function patchFor(kind, family, options = {}) {
    if (!KINDS.includes(kind) || !family) return '';
    const own = PATCHES[family]?.[kind];
    if (typeof own === 'string') return kind === 'judge' ? own : promptText(`taste.${kind}.${family}`, options);
    const vendor = PATCHES[vendorOf(family)]?.[kind];
    return typeof vendor === 'string' ? kind === 'judge' ? vendor : promptText(`taste.${kind}.${vendorOf(family)}`, options) : '';
}

// 这一次该补什么：{ family, text }，不补返回 null。规划/检查默认自动认，前台/旁白默认不补；配置、调用侧的缺省和无效值用同一组默认。
export function tasteFor({ kind, model = null, config = null, ...options } = {}) {
    const t = config?.taste ?? {};
    if (t.enabled === false) return null;
    const choice = tasteChoicesFor(kind).includes(t[kind]) ? t[kind] : (DEFAULT_TASTE_CHOICES[kind] ?? 'auto');
    if (choice === 'off') return null;
    const family = choice === 'auto' ? familyOf(model, kind) : choice;
    const text = patchFor(kind, family, { ...options, config });
    return text ? { family, text } : null;
}

// 通用底后面接补丁；已经接过的不重复接；不补就原样
export function withTaste(system, opts = {}) {
    const base = String(system ?? '');
    const t = tasteFor(opts);
    if (!t || base.includes(t.text)) return base;
    return `${base}\n\n${t.text}`;
}
