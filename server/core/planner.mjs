import { personWord, renderPronouns, playerWord } from './pronoun.mjs';
import { driveLines } from './drive.mjs';
import { knowsByName, knownIn, TEXT_PARTS, recordParts, materialSources, sliceParts, partsText, partsSources, recordReceiptRows } from './records.mjs';
import { registerPromptDefaults, promptText, promptTier } from './prompt-slots.mjs';
// 规划（白皮书 §5.5、§5.7；N-88：一个主线节点规划一次）：规划者读本局的账，交回一个节点的规划——
// 局面（生活、工作、人际关系眼下怎样、往后很长一段时间会怎样）＋这个节点的目标（怎样算成、怎样算落空）＋节点里各条线会出的事＋往后的方向。
// 用户只给开场，之后的剧情由它规划；⛔ 不按剧情日叫它：节点算成或落空、节点里的事都用完了、用户用 /聊 改方向时才叫（见 needsPlan）。
// 每件事三格——露面（一句，进口袋）、应答（玩家伸手才给，一给给全）、沉底（一直没人理会怎样，一句，不带责备）——外加
// "第几天以后""在哪件之后""知情"。⛔ 不是逐场大纲：是一池子会发生的事，时机归前台（"由你挑时候"），玩家接不接都行。
// 谁来写可换：测试期"排队"（写成外援包，由 AI 窗口写好交回）；api＝调 Fable（按钱封顶），没响应再交给窗口。
// 上菜归程序：到时候的、前面那件已经了结的才进口袋，同时最多一样；过两个剧情日没人碰就沉底。
import { createHash } from 'node:crypto';
import { briefSection, activeIntimate, checkIntimate } from './setup.mjs';
import { HOLD_KEYS, holdOf, heldStateOf, effectivePlanNode, nodeContext, nodeBasis, confirmedFacts, factKnownTo, validNodeRevision, verificationProofLive, correctionRev, possessionLossBases } from './held.mjs';
import { briefSection as relationsSection } from './relations.mjs';
import { repairQuotes } from './extract-output.mjs';
import { diceLines } from './dice.mjs';
import { PULSE_HEADING, pulseLines, romancePulse } from './pulse.mjs';
import { profileParts } from './profile.mjs';
import { RETIRES_POCKET, hisReply } from './store.mjs';
import { OPTIONAL_WAIT, OPTIONAL_WAIT_PLAN, optionalWaitAll, optionalWaitChanges, optionalWaitClaim, optionalWaitClaimLine, optionalWaitLines, optionalWaitRelated, packOptionalWait, sentOptionalWaitMaterial } from './optional-wait.mjs';
import { candidateBlocked, optionalWaitBlocked, evaluationState, VERIFY_VETO, supplyVerdict, ECHO_PREDECESSOR_MISSING, units, mainScene, fulfillmentBlocked, PLAN_FULFILLMENT } from './plan-supply.mjs';
import { scaleOf, scaleNote, DAY, cnCount } from './timescale.mjs';
import { paceOf, paceNote, spreadLine } from './tempo.mjs';
import { dateIn, dayNumber, internalDayOf, internalDayOfDate } from './timeline.mjs';
import { sameName } from './setup.mjs';
import { contactTargetFor, entryPlayerAt, parsePlayerEntry, playerEntryAction } from './player-entry.mjs';
import { MENU_EVIDENCE_PROTOCOL, OFFER_HOLD_SPAN, menuEvidenceVersion, menuRecordVersion, menuBoundaryEvidence, citedMenuProof, menuLinkedRecords, legacyMenuRefusal } from './menu-evidence.mjs';
import { sameText, messageIn } from '../extension/source-valid.mjs';
import { PARSED_RESPONSE_INITIATOR, PARSED_RESPONSE_PARTS, parseResponseParts, publicResponse, publicResponseNote, verifiedResponseEvents } from './response-parts.mjs';
import { activeRoster, resolveIdentity } from '../extension/sync.mjs';
import { isRemote } from './arrival.mjs';
import { PLACE_DESK_ALIASES, blocksIndoorArrival, sameInteriorPlace } from './place.mjs';
import { namedTravelSubjectIn, travelEncounterAction } from './event-groups.mjs';
import { planTravelNoticeId } from './event-material.mjs';
import { ARRANGEMENT_RECEIPT, receiptIdentity, receiptPromiseRecipient, stageReceiptCondition } from './arrangement-receipt.mjs';
import { STAGE_RECEIPT, stageReceiptDeclarations, verifiedStageReceiptNode } from './stage-receipt.mjs';
import { stageEvidenceReader } from './stage-evidence.mjs';
import { promiseDependency, promiseRelationOf, promiseVersion } from './plan-fulfillment.mjs';

export { evaluationState, VERIFY_VETO, isVerifyVeto, supplyVerdict, SUPPLY_EXHAUSTED, ECHO_PREDECESSOR_MISSING, units, mainScene, EXPIRY_REVIEW } from './plan-supply.mjs';

// 【怎么排才好看】（章程 J1；T076 收成九条：八条口味＋一条底线）。基调和类别是和玩家的约定。
// 用户 10/12：开局单的基调写的是日常、喜剧、热血，规划却连着几份排伤病；开局单写好要来的主线在"往后"里推了六份没排进来。
// T076：原来 26 条里带"每个节点至少／每人至少／至多四分之一"的硬配额都改成原则，模型不再被拴成填表；
// 配额的活交给程序（tempo 的节奏档数字）和简报里的账（各条线现状、对账）。这一块单列出来，测试拿它核对 PLAN_SYSTEM 里有它、换过节奏还在。
// 切块（prompt-slots 的三个槽位）：plan.dare＝一、二；plan.shape＝三、四、五；plan.alive＝六、七、八；第九条底线不进任何槽位，用户改不了。
export const PLAN_TASTE = [
    '【怎么排才好看】\n一、基调是和玩家的约定。这一局的基调和类别是玩家选的，玩家选了什么就给什么，别把一局排成一种颜色。怎么编排最好看，你吃过那么多好故事，比规则更懂：节奏、起伏、伏笔、收束，照这一局最合适的样子来，不用套固定的模子。想得到更好看的走法，就走更好看的。',
    '二、要戏，不要平安。转折、代价、意外、真正的险都可以排，坏结果也排，不替〔玩家〕先备好退路。意外要有来路——前面露过一角、某人的性子使然、局势里本来就有的动静——让人回头一想说得通，也写清它是为了什么。守的是前后一致、说得通，不是不出事。',
    '三、节奏自己把握。紧的地方紧，重戏之后给一口气，别三条线同一格一起找上门；宁可少而厚，不要多而薄，别像赶场。悬着可以，原地踏步不行，一条线可以跨节点，每次露面都得往前走一步，局面有升级、有反转，或又多一个人知道。主角单方面受罪的不过夜。一个麻烦有头有尾，原地踏步的收掉。日子要有聚焦：看病、吃药、复查、排队、赶路、办手续、修东西这类过程，写一回就收，或者直接当成已经办好，不排后续，不让人反复问进度。',
    '四、落难是转折，不是禁令。受伤、生病、被困、缺钱、被追、一时没了本事，本身就是剧情点：它改变局面，让某些人欠了谁、得罪了谁、多了非办不可的理由，结束时〔玩家〕多得了点什么（一样本事、一个人情、一条门路）。不长过一个节点。要防的是之后的琐碎：不排治疗、换药、复查、叮嘱、问进度，别让人拦着〔玩家〕不让出门、不让管事、反复提醒、说〔玩家〕弱。〔玩家〕的身体归〔玩家〕自己写，别替〔玩家〕加码。苦头也可以落在别人身上：他们受伤、犯难、闯祸、示弱、使点小心思，由〔玩家〕去救、去帮、去心软、去拆穿。',
    '五、〔玩家〕是主角。事因〔玩家〕而变，让〔玩家〕赢、让〔玩家〕选；也敢让〔玩家〕碰真的险，结局不预先写好，有的难处超出〔玩家〕眼下够得着的，逼〔玩家〕换办法、找人、付代价。别让〔玩家〕一直挨打、一直行动不便、一直被人照顾。',
    "六、人是活的。各人有自己想要的，也会为此主动办事；动机从性格、处境和经历里长出来，写清谁在乎什么、缘由是什么。多数人的生活和心愿在自己与彼此之间，不都围着〔玩家〕转。自己人与对头各有来由，关系亲近也可以有分歧；事件给行动的机会，临场表现留给前台。",
    '七、主角团与关系。事从主角团的心愿、旧账和处境里长出来，路人是调剂。关系靠共同经历变化：先写眼下走到哪、还隔着什么，再排会改变它的事，阶段终点照这一局的方向；进展有推有拉，不一口气走完，也不原地冻住。谁如何表达，由前台照角色卡发挥。',
    '八、该来的会来。开局单里写好要来的人和事，来路是世界送上门（找上门、撞上、捎来消息），不是等〔玩家〕点头；有日子的活动，要让〔玩家〕先有机会知道在哪、哪天、什么事。简报里各条线的现状和它们自己写的门槛，你看得见；用不用、什么时候用，你判断，门槛当真。',
    '九、底线：后台推节奏，不推决定。\n后台可以替〔玩家〕管：琐事快进、别原地绕圈、该过渡就过渡、该来的事按时来。\n后台不可以替〔玩家〕管：走哪条线、见谁、选什么、〔玩家〕的角色怎么想怎么说。\n拿不准的时候，把选择摆在〔玩家〕面前，不替〔玩家〕走。',
];

// 有日子的现场活动配引子（章程 L1，用户 10/12："跟主线挂钩的尽量不要错过，尤其玩家会随机跳时间"）：
// 某处某天有一场活动，邀请只靠在场的人"挑时候"递，紧戏里一直没递；海报要她恰好路过——她不知道，就直接错过了。
// 所以要她在场才有戏、又不是她自己会去的那种"到现场"，同一份里配一件找上门的引子，先让她知道在哪、哪天、什么事。
// 送不到的程序兜底（eventlead.mjs），这里只给口味。测试拿它核对 PLAN_SYSTEM 里有它
export const LEAD_NOTE = '引子——真需要先收到消息才会去的活动，配一件在眼下处境中送得到的邀请或可见迹象，写清谁为何来、怎样到眼前；活动的"引子"指向那件。本人本来就想去办事，用由头接上即可；尚无来路的相遇，留在现场等人走到。';

// T012：用户指定原文，修改措辞须由用户确认；逐字回归锁定。
// 亲密件的五格（T013）；旧件存的是名目、新在哪、走到哪、留下什么，照旧能读
export const INTIMATE_CELLS = ['名目', '玩法', '怎么带', '走到哪', '留下什么'];
export const PLAN_INTIMATE = "【亲密线】这一局开了亲密线（简报里\"亲密线\"那几条：谁和谁、走到哪一格、往上几格、各自怎么主动、底线、可加入的人）。这条线的看头是牵头的一方怎么把对方一步步带下去。每个节点给它排一到两件，进口袋，牵头的是有卡的那一方，不是玩家。\n阶梯是一条往下沉的路：每一格比上一格多走一点——更大胆、更不顾场合、更离不开牵头的一方、更认 TA 立的规矩；对方每下一格，都是被 TA 引着、自己也想要。一格一格走，不跳格；一格可以分几件磨，磨透了再往下。\n每件多写五格：名目——TA 凭什么此刻出手（局势逼的、上回留下的、TA 自己的欲望和性子），要这一刻说得通；玩法——这一件玩的是什么，和上一件换一样：耻感、开发、调教、被看见的风险、道具、惩罚、加人、换个地方（户外、外人就在附近），地方和由头也至少一样和上一件不同；怎么带——TA 主导着怎么走：从哪一步下手，拿什么诱对方踏出下一步（哄、激、设个小局、给甜头、立规矩、讲条件），对方犹豫、嘴硬时 TA 怎么接，到哪一步收手、留着下回；走到哪——成、差一点（被外头打断、被局势拦下）、只是挑起来，别回回都成；留下什么——给下一件的钩子（痕迹、约定、立下的规矩、欠下的、被谁看见）。\n底线写了的不排。加人只从这一条\"可加入\"里挑。只排每个人都愿意的：发起靠由头和欲望，不排强迫、下药、趁睡、催眠这类让对方没法选的事。";
// 纯NSFW 档的口味文字不随系统发（D-228）：放在单独的口味包里，用户自己导入。没导入时纯NSFW 和剧情向用同一份。
const intimateConsent = PLAN_INTIMATE.slice(PLAN_INTIMATE.indexOf('只排每个人都愿意的：'));
// 切块：一、二｜三、四、五｜六、七、八；第九条底线不进槽位（口味包改不了它）
const shapeAt = PLAN_TASTE.findIndex(x => x.startsWith('三、')), aliveAt = PLAN_TASTE.findIndex(x => x.startsWith('六、')), bottomAt = PLAN_TASTE.findIndex(x => x.startsWith('九、'));
const tasteBlocks = [PLAN_TASTE.slice(0, shapeAt).join('\n'), PLAN_TASTE.slice(shapeAt, aliveAt).join('\n'), PLAN_TASTE.slice(aliveAt, bottomAt).join('\n')];
registerPromptDefaults({
    'plan.dare': tasteBlocks[0], 'plan.shape': tasteBlocks[1], 'plan.alive': tasteBlocks[2],
    'plan.intimate': PLAN_INTIMATE.slice(0, -intimateConsent.length), 'intimate.consent': intimateConsent,
}, { 'plan.intimate': ['牵头的是有卡的那一方，不是玩家。', '每件多写五格：', '名目——', '玩法——', '怎么带——', '走到哪——', '留下什么——', '底线写了的不排。加人只从这一条"可加入"里挑。'] });
const intimatePromptFor = opts => promptText('plan.intimate', opts) + promptText('intimate.consent', opts);
export const INTIMATE_PROGRESS_NOTE = '亲密线进度——开了亲密线时，每一对写一行：现在走到阶梯的哪一格（照阶梯原话），依据一句；没往上走就照旧写，不跳格。';
export const INTIMATE_PROGRESS_OUTPUT = `${INTIMATE_PROGRESS_NOTE}\n输出加："亲密线进度": [{"谁和谁": ["甲", "乙"], "现在": "阶梯原话", "依据": "已经发生的依据一句"}]。\n\n`;
export const withIntimate = (system, setup, opts = {}) => promptTier({ ...opts, setup }) !== 'SFW' && activeIntimate(setup, opts).length
    ? `${system.replace('用意只写主线／关系／意外／氛围四个词之一', '用意只写主线／关系／亲密／意外／氛围五个词之一').replace('用意只写那四个词之一', '用意只写那五个词之一')}\n\n亲密线的事件，用意写“亲密”。\n\n${opts.mode === 'beat' ? '' : INTIMATE_PROGRESS_OUTPUT}${intimatePromptFor({ ...opts, setup })}\n\n${INTIMATE_MODE_NOTE}` : system;

export const EVENT_CONTRACT_NOTE = "【逐件写法】\n每件按同一套字段和样例填写。进场只写找上门、到现场、镜头外、眼前；到现场写清在哪，找上门不必编固定地点。时效写当天、三天内、一直，或“只在那场戏”的对象，或“直到”的对象；直到写正文里出现什么就不再用它。前提说明它靠什么还成立，收尾必须写清谁把什么办到哪一步就结束，不能空着。露面条件仍可空，说不清就空着。持续条件这个键要有，没有就写空数组；有条件时写清条件，依据只在材料确实有时引用。不确定就明说不确定，不靠缺少必填字段混过去，也不为填满可空字段编内容。\n心事写的是候选处置，不是已发生。已说过的原表达不能又写成还想第一次说；有沿用编号就沿用，拿不准身份就保留拿不准。机会到了也不等于心意已说出。";
export const PLAN_EVENT_EXAMPLE = {
    "线": "线甲",
    "谁": "角色甲",
    "题": "归还资料",
    "露面": "角色甲带着角色乙借出的资料来到地点乙。",
    "应答": "角色甲带来了资料，也说明了查到的内容。",
    "沉底": "角色甲先保管资料，等合适时再联系角色乙。",
    "知情": "角色甲先前从角色乙处收到这份资料。",
    "来由": "角色乙先前把资料借给角色甲查看。",
    "第几天后": 0,
    "跟着约定": "",
    "用在": "角色甲与角色乙在地点乙闲下来时",
    "进场": "找上门",
    "在哪": "",
    "谁去": "",
    "由头": "",
    "路标": "",
    "入戏依据": null,
    "引子": "",
    "分量": "半轮",
    "母题": "归还借物",
    "类别": "日常",
    "用意": "关系",
    "触发": {
        "场景": "角色甲能当面见到角色乙",
        "目标": "角色甲已经看完资料",
        "时间": ""
    },
    "时效": {
        "直到": "角色甲已把这份资料交还角色乙"
    },
    "前提": "角色甲仍保管着角色乙借出的这份资料。",
    "起因": {
        "记录": 1
    },
    "持续条件": [
        {
            "条件": "角色甲仍保管着这份资料",
            "依据": {
                "记录": 1
            }
        }
    ],
    "接了会怎样": "这次借阅有了着落。",
    "没接会怎样": "角色甲暂时继续保管资料。",
    "露面条件": "角色甲带着资料在角色乙面前提起归还。",
    "收尾": "角色甲把这份资料交还角色乙，交接完成就收。",
    "变数": ""
};
export const EVENT_FIELDS = [
    '每件事写：哪条线；谁牵头（名册或关系表里的人；这个节点要用到名册里没有的人——一个房东、一个同行、一个新搬来的——先在"新面孔"里列出名字、一句是谁：这个人自己是做什么的、过着什么日子，不只写和〔玩家〕的关系、熟不熟（街坊熟人／生人）、没名字时怎么叫（称呼："街角面摊的老板""柜台后那个女人"），就能写他，程序会记进名册；',
    '  生人在露面、应答、知情里只用称呼，不写名字——城里没人知道每个陌生人叫什么，名字留在后台，主角那边问了、查了、看见名牌才用；街坊熟人可以直接叫名字；',
    '只为这一局编，别借原作或别的故事里的人；真不是哪个人牵头的——传闻、某个势力的动静、这个地方本身的变化——才写"世界"）；露面——一句可以被看见的事（它冒出来的样子，不写它怎么收场）；应答——只写这件事给出的内容（带来的东西、查到的事、说出的话的意思）。别排要看玩家怎么接才发生的后续，牵头的人怎么回应交给前台照角色卡演；',
    '沉底——没人理会时世界或局面会怎样，一句，不责备，别写牵头的人怎么退让或体谅；第几天后（今天为0）；用在什么场面（在场的人在哪、干什么时看见它）、分量多大（一句/半轮/一整轮）；',
    '屋里或手边已经有的东西，顺着这幕戏能带上一句的，进场写「眼前」，谁写在场的人或「世界」，其余照下面三种进场方式写。',
    '进场——这件事怎么来到眼前，三选一：找上门（来电、敲门、楼下撞见、捎来的话，到了日子就能冒出来）；到现场（得有人去了那个地方才碰得上：看房碰上的中介、零件摊、包厢里等着的人）——再写"在哪"（几个字）、"谁去"（实际会去的人）、"由头"（这个人凭眼下知道的事，为什么想去；写本人需要，不预告现场的遭遇）、"路标"（玩家已经知道的去处和理由；还不知道就空着）。到场前需要递由头时，"入戏依据"写 {"本人打算":"姓名"}，或 {"记录":[本次材料中的编号]}；自己的打算只交给本人，已有消息保留是谁怎样知道的；镜头外（玩家不在的时候发生在牵头的人身上，他一个人去办事撞上的——那就是他自己的经历，剧情时间真过去了才算发生，提不提、怎么提由他）。能当着玩家发生的，别写成镜头外。',
    LEAD_NOTE,
    '每件事再说清它是干什么用的、什么时候冒出来、什么时候作废、靠什么还成立、接了不接各落下什么、最多走到哪就算完（用意、触发、时效、前提、接了会怎样、没接会怎样、收尾，写法看最后的样例）——用意只写主线／关系／意外／氛围四个词之一，别写句子；其余几格各一两句，写实在的，别复述露面和触发。没接会怎样也照沉底写，写这件事给局面留下什么。',
    '触发里的时间照简报写日期和大概时段，比如「11月5日上午」；只写「上午」就是当天上午。',
    '时效写这件事真正靠什么成立。只在一个时段办的活动过了钟点就散，时效跟着时间。非得在地点乙才有的事，离了那儿就没了，时效跟着地方。',
    '角色甲只要遇上某支车队就有这件事，提前蹲到、绕路追上都算。前提写遇上什么就成立，触发的场景写碰见它，时效用「直到」写什么真发生了才算错过。预计的钟点和地点只放进露面、用在。这样随人或物来到眼前的事写「找上门」，在露面里交代实际撞见才带出来。',
    '找上门的候选若本次材料确有随行对象的告知，前提和露面条件都写明牵头人和同一个完整对象，填写「实际接触」二选一。须实际碰面时写 {"实际接触":{"告知":1,"对象":"队伍乙","条件":"角色甲必须与队伍乙实际碰面。"}}，用本次材料中的告知原号和完整对象称名，条件逐字抄本件的整个前提或露面条件。无需实际接触时写 {"实际接触":null}。明确的电话联系、只用行程单、固定地点及无关候选沿用原写法。',
    '露面条件——正文里出现什么就算这件事露面了，一句，写看得见的动作或话（"他把钥匙交到玩家手上"），不写"办成"；说不清就空着。',
'收尾——这件事最多走到哪就算完、完了落下什么，一句；写清谁把什么办到哪一步，能对着已发生的事核。过程性的（看病、吃药、复查、办手续、赶路、修东西）办完就收，不排后续。变数——这一场的一个意外（让谁受伤或误判、引出后面的事、逼出一个选择、露出谁的性子、制造笑点），一句，写明它为了什么；要紧的戏默认要写，照直来更好看的才空着。',
    // 用户 10/12：以前这句把事一律往"发生在他身上"推，他自己想干的事写不出来；只管他真不在乎的事
    '照牵头的人的性子排：他真不在乎的事（按名册里他的做派、聊天习惯），别写成他的难题——写成世界怎么对他，他怎么接由前台；他在乎的事，他会自己出手（找人、去办、开口、准备），写成他自己的事；',
    '写到开局单、世界书、账里已经有的事，时间、数目、谁、什么东西照原文写，别换说法、别改数（"将近半年里陆续……"别写成"半年前……"）：你写的会一字不差递给前台，换一个说法前台就跟着换，再被记成新的事实。',
    '知情——牵头的人凭自己的经历、收到的话和眼前所见，能知道哪一截，连着来路写。到了现场才会知道的，留到现场；来由——幕后为什么会有这件事，写给后续规划保持一致，不当作人物已经知道；母题——几个字，这件事是哪一类。',
    '新编的隐情可以写进这一份的来由，先在同一份的「心里压着的事」或认知错位线里写清谁知道哪一版、什么在维持、什么会捅破，来由里沿用登记的人名和那件事的原话。账上已经发生的事照旧，不能抵触；没登记的隐情和其他新编的大设定只在整份规划的“下次带上”里当提议；短拍不新编大设定，沿用材料里已确立的设定。别把提议直接写进来由和知情。',
    '事情拿出来以后不会就这么完了：它会挂在知道的人心里，直到正文里有了着落（解决了、弄清了、放下了），或者过了一阵没人追，照"收尾"那句落地；有人问起、去查，就顺着来由往下。所以露面、应答只写这一拍，别替它收尾——它最多走到哪写在"收尾"里。',
    '一件事写一个拍子：露面、应答里别替场面收尾——谁什么时候走、一场戏什么时候散，看玩家和场面；别把离开、道别、"聊到后面"写进去。',
    '【说好的事】是角色和玩家自己定下的：排事以它们为骨架——到了那天会遇上什么、办的时候会撞见谁，排成跟着它的事（"跟着约定"写它的编号）；别排会把它挤掉的事。办不办、怎么办由前台和玩家；',
    '事件若明确接着本次材料里带编号的已发生事实，可以写「起因」：{"记录": 编号}；若接着已有菜单的真实结果，可以写 {"菜单结果": 编号}。拿不准就不写，不能凭同人同地猜。起因说明这件事从哪里长出来，不等于今天还必须成立。必须持续成立的条件另写在“持续条件”里：这个键要有，没有持续条件就写空数组；有条件时每条写非空的“条件”，有本次材料中的依据时再写“依据”，只用 {"记录": 编号}、{"菜单结果": 编号} 或 {"假设": "材料给出的稳定编号"} 之一；没给过的编号不编。尚未确认的写明仍是假设，不拿它当事实。前提照样写清。编号只用于核对，不放进露面、应答或知情。',
    '已经有了结果的（办了、改了、没办成、就这么过去了），按结果排后续：谁因此高兴、失望、起疑、借机、找上门，小事也算，不带责备。有人没去的，他错过了什么、后来从谁那里怎么知道的，也是后续的来路。几件事可以撞在同一天，让人分身乏术——先顾哪件、不顾哪件是角色自己的选择，都会有后果。',
    '【用过的母题】里多的，这一份少用，要用就换个角度；【这一份的骰子】骰子只给你起念头，用得上就用，别为凑数硬排（骰子上的词换成这一局里说得通的样子，怎么长由你）。各格里别提"骰子"。',
    '',
    "玩家的角色的底细（前史里只有〔玩家〕自己知道的那些）是给你安排剧情用的：把冲突、危险卡在〔玩家〕的本事应付得来、或者刚好应付不了的地方，从别的角色眼里、从场面上带出来；别交给任何角色，别写进知情。",
    // 她的身体不排事（章程 J1）：以前"她的身体能由别的角色牵头"等于把她的伤病交给别人一轮轮端上来，越端越重
    "〔玩家〕的钱、〔玩家〕要去找谁这类事能由别的角色或\"世界\"牵头就别写〔玩家〕；〔玩家〕的身体不排事（伤病归〔玩家〕自己写）。非写〔玩家〕不可的，露面和应答写成别人看得见的迹象、别人提起的由头，别替〔玩家〕做决定——程序会交给在场开口的角色，从他眼里带出来。",
    '每一格（露面、应答、知情、来由、用在）单拿出来也得看得懂：前台一次只拿到这一格，看不到你写的别的格和前后文。谁（名字；生人写称呼）对谁、在哪（具体哪一处：谁家、哪条街、哪家店）、什么东西（谁的、从哪来的、是什么）都写出来；别写"那只箱子""那张脸""一个人来""电话这头""要人"这种只有你自己知道指什么的说法——写成"甲从乙那儿拿回来的那只箱子""别带甲来""要乙今晚独自来某处"。"外面""外头""楼下""这边"也是：写哪儿外头（"某楼外头""某店门口"）；东西现在在谁手上、是谁开来的、带来的写明（别写"甲的车停在外头"——写"乙开着甲那辆车来的，停在某店门口"），不然前台会当成眼前这地方、当成甲也来了。',
    '别写台词，别替玩家说、做、想、选；别用原作或设定里的冷门细节（拿不准就写"街角那家"、用新面孔，或者问参谋）；已经发生的事按账本来，别改。',
    '露面、应答、知情、来由里不写给后台或程序的话（"由系统推演""前台不用管""由骰子生成"、文件名、编号说明都不写）：这几格是故事里的事，迟早原样递到角色手上。',
    '人物从自己的处境出发：知道的有来路，想做的有自己的理由；没收到的话、还没去过的现场，仍是未知。来路接不上时，可以让事情换个合理方式来到眼前，也可以先留着。提议、猜想和已发生的事，沿用材料里的语气。',
    '有【势力账】时，各方的动向照它来：不知道实情的一方，照它以为的那样行事（被瞒着的照样信、照样合作，直到有人把事传到它那里）；没了结的约定两边都记着，谁违约、谁翻脸都要有缘由；',
    '一件事传开要有人传、要有时间。各人按自己的处境和本事办事；只跟着别人出现的人，和他跟着的人一起排，"谁"写被跟着的那个；',
    '写了"什么时候才会来"的，条件没到别排。',

    EVENT_CONTRACT_NOTE,
].join('\n');

export const PLAN_SYSTEM = [
    '你在给一部长篇角色扮演做幕后规划。前台是另一个模型，它演角色、写正文，原作（这一局有的话）和设定的细节它比你熟；你写的东西会被程序拆成一格一格，',
    '在合适的时候递给某个角色当"幕后口袋"。你管剧情、阶段和有来路的事实；角色当下的动作、口气和回应，由前台照角色卡与眼前情境发挥。',
    '',
    '这一次规划一个主线节点：从这一局此刻出发，走到一个看得见的阶段目标为止；走多久看实际演出来的结果，不用预先估。',
    '- 先看清局面：主角们眼下的生活、工作、人际关系是什么样；按各人的名望、性格、做过的事，往后很长一段时间会怎样',
    '  （会有什么人和事找上来、有什么旧账和麻烦、有什么温情，各从哪几路来）。',
    '- 再定这个节点：目标写这个节点走完时局面变成什么样（人和人之间、各人的处境），可以接住上一段的结果；算成写一个看得见的收束标志（一场关键的戏或一个结果），不写几件事同时满足；落空也给一个看得见的标志',
    '  （玩家弄断一条线也是一种结果，世界接着走）；焦点——这一段的戏眼，一个冲突或一个钩子，一句，优先从主角团身上找；焦点线填本份线里的一条线名。',
    '- 然后排眼下就用得上的事：按这一局的类别和样子分线，线别太散：一个节点盯焦点一条、加两三条配的，另可一条日常底色；开了亲密线时它占其中一条，类别配的少一条；这个节点不推的线就不排它的事，别每条线都点一下名；和焦点、类别都不沾的事不排。各自在这个节点里从哪走到哪，"收在"写它到什么时候、落成什么样；来往、活计、麻烦、温情、笑料、痛快的场面都可以有。',
    // 这一句按这局的节奏和尺度换（tempo.paceCap；这里是中档、按天）
    "  这一份只排从此刻出发、眼前几场就用得上的事，至多 12 件；往后的事等演出了结果再排，不替未来几天排场面。约好的事、定了日子的事照日子排。它不是逐场大纲：前台挑时候，玩家接不接都行。",
    '  另外，名册里主要、常联系的人，他自己想干的、和节点目标不相干的事也可以有（按他的兴趣和习惯：约人去哪、自己想弄点什么、熟人来邀）——生活感从这里来；',
    // 用户 10/12：以前写"不催、不当任务"，他自己想干的事就成了可有可无的闲笔；改成他会自己去办，只是挑闲的时候
    '  这类事是他自己会去办的："用在"挑写得闲的时候（活干完了、在等、气氛正好），不当成别人交代的任务。',
    '- 往后几个节点大概往哪走（几句，只当方向）；下次再叫你时要带上的东西。这两样按此刻重写，别照抄上一份。',
    '- 这一刻主要几对人之间的关系现状：谁、对谁、现在走到哪一步，还隔着什么，他自己怎样理解这段关系、依据是什么。写此刻完整的样子；程序用它替换旧的关系现状。另有可空的“界线”格，只记已有规矩及来历，供往后规划，不递给角色。',
    '- 这一段留下的：上一份规划到现在，主要几对人之间真走出了哪一步——那时发生了什么、他心里怎么变了，每对一两句，带分量（1 小事、2 明显的变化、3 转折：挑明、翻脸、和好、头一回亲近、认错、生死关头）。写他这一侧心里的；对方那一侧只写当面发生的事。只写戏里已经发生的，不写打算；没走出一步的不写。程序把它接在关系那一行下面的"这一路"里一直留着，"关系现状"会被下一份换掉，这里的不会。',
    "  只写\"谁\"自己的认知、愿望和顾虑；对方一侧以当面发生或确实传来的事为据。〔玩家〕怎么想、为什么那样做，由玩家自己演。",
    "  两人之间眼下真有分寸之争时，\"现在\"里写他自己怎么看这条线（认不认、服不服、想不想试探、怕什么），\"界线\"那一格另写规矩本身（谁划的、不许什么、可以什么、越了算什么）。\"界线\"只给往后的规划排事用，不递给角色；角色那边只看得到\"现在\"。",
    "  没有分寸之争的关系，\"界线\"空着，别给每一行都补。写了就写全，别只写\"不越界\"。",
    // 主角团这一段（章程 K1）：各人自己想干的、想与玩家共同做的、团里当前关系阶段，加一句感情线
    '- 主角团这一段：简报里【主角团】列了谁（没列就从基调、原则、意向里认，写出你认的是谁），除了玩家的角色，每人一条——想干：他自己这阵子想办成的事，按他的性子和处境；下一步：他接下来想做的事（找谁、去哪、弄什么），写成他的打算，不写成"遇到什么就怎么做"。',
    "  拉〔玩家〕：想共同去做的事，供你排事件；帮助也落在有主语、有缘由、条件合适的事件里。",
    "  团里：这一段他与某人的关系处境，写当前阶段、尚未解开的分歧或共同牵挂，以及来历；会改变关系的事另排成事件。想干的是他自己的事。",
    '  下一步、打算、心思只用他眼下已经知道的：别人那边安排给他的、约他的、要派给他的活，他还没收到，就先排成一件事（谁、怎么把话递到他手上），递到了以后他才会去做——别直接写进他的下一步，他会编一个自己怎么知道的来圆。',
    // 心思（用户 10/12，数据约定第 2、3 条）：他背后的用意以前只在"来由"里，前台和他本人都拿不到，多拍的、本人心里有数的事装不下
    '  心思：想要（这几天想从谁那儿得到哪句具体的话、哪个动作或哪个承认，拖下去会失去什么）、出发点（依据经历、处境或性格说明缘由，必须写）；这两格会递给本人。打算（一两步准备办的事）、瞒着（可空）、识破了（可能的局面变化）、到哪为止（阶段终点）只供后台排事。',
    "  写清他在乎什么、为什么仍有顾虑；认知沿用他确实知道的那一版，拿不准就保留拿不准。",
    '  打算属于小心思一类的（示弱、激将、欲擒故纵、吃醋使性子、装糊涂、苦肉计、先斩后奏），心思里加 "小心思": true；一个节点至多一件，出发点必须写。',
    '  主角团以外，这一段有自己打算、会出手的要紧的人，至多再写两个，放在"要紧的人"里，心思照上面写。',
    '  再写感情线：这一段从哪一步走到哪一步，中间哪件共同经历会改变局面。相关的事照样落成事件，"线"写"主角团"。',
    '  感情线落在谁这一侧，就在"想要、出发点"里交代他此刻的理解和未解之处；还没想明白的就照没想明白写。关系阶段给起点和分量，眼前如何回应、亲近或保持距离，由前台照角色卡与当下情境决定。',
    '  单主角的局（【主角团】写着只有主角一个人）："主角团"可以空着，感情线照写；事照样围着主角本人排。',
    // 心里压着的事（held.mjs，用户 10/16：认知错位、性格、剧情条件是节奏和拉扯的来源；"报喜不报忧"也是它）
    '- 心里压着的事：知道不等于会说。这一段里各人知道、别人不知道、会起作用的事（秘密、误会、坏消息、心意、打算——开局单前史里压着的、关系表"开局知道"的、这一段新听说的、他在镜头外遇上的），至多六条，每条写：',
    '  谁（压着它的人，玩家的角色不写）、事（一句）、对谁（被蒙着的、或者他该告诉的人）、处置（瞒着：有意不让对方知道／闷着：心里有事、不愿开口／挑时候说：会说，等合适的时候／直说：不压着）、',
    '  开口条件写可观察的剧情条件；说的场合只写候选时间、地点和在场者，供你排事。',
    '  为什么（过一遍再定：他的性子；两人眼下的温度；他对这件事有多笃定；说了会丢什么——面子、主动权、对方起别的心思；不说保住了什么；外头的压力；有没有别的出口；也可以是这些以外的，写对得上的那几样）。',
    '  开局单或上一份已经写了处置的，照它接着写，这一段变了就改；没写的你补成候选。认知错位（甲知道、乙不知道；甲记得的版本和实际不一样）这一段会起作用的，另当一条线写：谁知道哪一版、什么在维持它、什么会把它捅破、捅破后各人往哪走。',
    '  排事时，揭晓接在条件成立之后；尚未说开的保持未说开，留出发展。镜头外遇到的事也有说与不说的缘由，按人物处境排，别默认回来就汇报。',
    '  心事还没说时，想递给本人一点分量，「不说时外显」可以写「这件事仍挂在心上，分量不重」或「这件事仍压在心上，分量不轻」，也可以不写。',
    '  心事还没揭晓，也可以顺着它排一件口袋件，让玩家从「露面」看见一角，背后的缘故留在「来由」。',
    '',
    // 怎么排才好看（章程 J1，见 PLAN_TASTE）；简报里程序另给三样对账：类别排了几件、拖着的线、该来的还没来（见 buildBrief）
    ...PLAN_TASTE,
    '',
    EVENT_FIELDS,
    '【上一个节点里的事】带着先前的走向；已发生的结果照事实接。没下文的口子逐件答收或续：收写一句落地；续在这一份排接着处理它的事，续成写题。一件最多续一次，标了这次只能收的就收；过程性的、玩家没再追的，收。沉了的事也可以留下影响。',
    '那里面还排着、在口袋里的，每件在“旧件”里按材料给的编号答一句：留（照旧留着，这一份别再写它）、撤（不合眼下了，写依据）、换（这一份里有一件接替它，“换成”写那件唯一的题，写依据）。不按题认旧件，同题的几件也分别答；留只表示保留，不代表前提已经核过。',
    '',
    "{\n  \"局面\": \"角色甲借阅的资料已经看完，正准备与角色乙见面。\",\n  \"节点\": {\n    \"目标\": \"让这次借阅有着落\",\n    \"算成\": \"资料交还，双方确认这次借阅已结束\",\n    \"落空\": \"资料无法归还，双方明确放弃原交接\",\n    \"焦点\": \"角色甲如何解释资料中的分歧\",\n    \"焦点线\": \"线甲\"\n  },\n  \"线\": [\n    {\n      \"名\": \"线甲\",\n      \"走向\": \"从借阅后的分歧走到当面确认\",\n      \"收在\": \"资料交接和分歧有明确结果\"\n    }\n  ],\n  \"往后\": [\n    \"照这次交接的结果决定下一段\"\n  ],\n  \"下次带上\": [],\n  \"关系现状\": [\n    {\n      \"谁\": \"角色甲\",\n      \"对谁\": \"角色乙\",\n      \"现在\": \"角色甲想当面说明自己的看法\",\n      \"界线\": \"\"\n    }\n  ],\n  \"这一段留下的\": [],\n  \"主角团\": [\n    {\n      \"谁\": \"角色甲\",\n      \"想干\": \"把资料归还清楚\",\n      \"下一步\": \"与角色乙当面见面\",\n      \"拉她\": \"邀请玩家一起查看资料\",\n      \"团里\": [\n        {\n          \"跟谁\": \"角色乙\",\n          \"什么\": \"对资料内容仍有分歧\"\n        }\n      ],\n      \"心思\": {\n        \"想要\": \"这两天想听角色乙承认自己没有看过那页批注；再拖下去，他就没有借还资料当面问明白的机会了\",\n        \"出发点\": \"角色甲重视这次借阅的信任\",\n        \"打算\": \"见面时说明看法\",\n        \"瞒着\": \"\",\n        \"识破了\": \"\",\n        \"到哪为止\": \"双方明确彼此的看法\"\n      }\n    }\n  ],\n  \"感情线\": \"从各自猜测到听清彼此的看法\",\n  \"要紧的人\": [],\n  \"心里压着的事\": [\n    {\n      \"谁\": \"角色甲\",\n      \"事\": \"角色甲想说明对资料的一处疑虑\",\n      \"对谁\": \"角色乙\",\n      \"处置\": \"挑时候说\",\n      \"开口条件\": \"双方能单独谈话\",\n      \"说的场合\": \"地点乙没有其他人在场时\",\n      \"为什么\": \"角色甲不想让角色乙当众难堪\",\n      \"沿用\": \"\"\n    }\n  ],\n  \"假设\": [\n    {\n      \"内容\": \"角色乙可能仍愿意听角色甲说明\",\n      \"依据\": \"这是待确认的推想，尚未当面问过\"\n    }\n  ],\n  \"新面孔\": [],\n  \"旧件\": [],\n  \"口子\": [],\n  \"事件\": [\n    {\n      \"线\": \"线甲\",\n      \"谁\": \"角色甲\",\n      \"题\": \"归还资料\",\n      \"露面\": \"角色甲带着角色乙借出的资料来到地点乙。\",\n      \"应答\": \"角色甲带来了资料，也说明了查到的内容。\",\n      \"沉底\": \"角色甲先保管资料，等合适时再联系角色乙。\",\n      \"知情\": \"角色甲先前从角色乙处收到这份资料。\",\n      \"来由\": \"角色乙先前把资料借给角色甲查看。\",\n      \"第几天后\": 0,\n      \"跟着约定\": \"\",\n      \"用在\": \"角色甲与角色乙在地点乙闲下来时\",\n      \"进场\": \"找上门\",\n      \"在哪\": \"\",\n      \"谁去\": \"\",\n      \"由头\": \"\",\n      \"路标\": \"\",\n      \"入戏依据\": null,\n      \"引子\": \"\",\n      \"分量\": \"半轮\",\n      \"母题\": \"归还借物\",\n      \"类别\": \"日常\",\n      \"用意\": \"关系\",\n      \"触发\": {\n        \"场景\": \"角色甲能当面见到角色乙\",\n        \"目标\": \"角色甲已经看完资料\",\n        \"时间\": \"\"\n      },\n      \"时效\": {\n        \"直到\": \"角色甲已把这份资料交还角色乙\"\n      },\n      \"前提\": \"角色甲仍保管着角色乙借出的这份资料。\",\n      \"起因\": {\n        \"记录\": 1\n      },\n      \"持续条件\": [\n        {\n          \"条件\": \"角色甲仍保管着这份资料\",\n          \"依据\": {\n            \"记录\": 1\n          }\n        }\n      ],\n      \"接了会怎样\": \"这次借阅有了着落。\",\n      \"没接会怎样\": \"角色甲暂时继续保管资料。\",\n      \"露面条件\": \"角色甲带着资料在角色乙面前提起归还。\",\n      \"收尾\": \"角色甲把这份资料交还角色乙，交接完成就收。\",\n      \"变数\": \"\"\n    }\n  ]\n}",
].join('\n');

// 调 API 写的规划附这一段：每格写短些，一次写得完、不被截断。
// 件数（至多几件）、怎么摊只在 system 里说一遍（三家对比：两处说法打架，有的理解成"只排今天"），这里只管每格多长。
export const BEAT_INTRO = "眼下这个节点照旧。下面先给正在演的这一场和刚发生的结果，再给这个节点的目标和已有的算成、落空条件，最后给还挂着的事、相关人物和他们各自知道的来路。先看接下来几场缺不缺事：正在演的戏自己有劲，或当前正在占着场面、马上要接的那件约定还在推进，就不补，交回 {\"事件\": []}；几天后的约定照日子等，不占住眼下。\n节点的算成、落空只供接续参考，和单件的收尾各管各的。没依据就别猜哪部分办成了、哪部分还没办成，时段过去不等于拒绝或双方取消。阶段结果仍由原核验决定，人物也得有自己的消息来路。\n缺的话，补零到三件此刻就用得上的，从刚发生的结果和已有来由里长出来，接住眼前的冲突，不替往后几天排。这次材料已证实办完的部分就别重排，有依据可以接还没办完的部分或写别的事，也可以交空表。不写“在哪件之后”。\n顶层只写“事件”，需要新增人物时可另写“新面孔”；不写节点、线、旧件、口子、下次带上、关系现状、这一段留下的、亲密线进度或其他顶层格。事件为空数组时，新面孔也不带来任何旧状态的修改。只输出 JSON。";
export const INTIMATE_MODE_NOTE = "这里的一到两件是整个节点合计的数，已经排了的不重新配；短拍先看输入里的本节点已排亲密件和当前进度，只接眼下有依据的下一拍，不另交“亲密线进度”。";
export const BEAT_EXAMPLE = "{\n  \"事件\": [\n    {\n      \"线\": \"线甲\",\n      \"谁\": \"角色甲\",\n      \"题\": \"归还资料\",\n      \"露面\": \"角色甲带着角色乙借出的资料来到地点乙。\",\n      \"应答\": \"角色甲带来了资料，也说明了查到的内容。\",\n      \"沉底\": \"角色甲先保管资料，等合适时再联系角色乙。\",\n      \"知情\": \"角色甲先前从角色乙处收到这份资料。\",\n      \"来由\": \"角色乙先前把资料借给角色甲查看。\",\n      \"第几天后\": 0,\n      \"跟着约定\": \"\",\n      \"用在\": \"角色甲与角色乙在地点乙闲下来时\",\n      \"进场\": \"找上门\",\n      \"在哪\": \"\",\n      \"谁去\": \"\",\n      \"由头\": \"\",\n      \"路标\": \"\",\n      \"入戏依据\": null,\n      \"引子\": \"\",\n      \"分量\": \"半轮\",\n      \"母题\": \"归还借物\",\n      \"类别\": \"日常\",\n      \"用意\": \"关系\",\n      \"触发\": {\n        \"场景\": \"角色甲能当面见到角色乙\",\n        \"目标\": \"角色甲已经看完资料\",\n        \"时间\": \"\"\n      },\n      \"时效\": {\n        \"直到\": \"角色甲已把这份资料交还角色乙\"\n      },\n      \"前提\": \"角色甲仍保管着角色乙借出的这份资料。\",\n      \"起因\": {\n        \"记录\": 1\n      },\n      \"持续条件\": [\n        {\n          \"条件\": \"角色甲仍保管着这份资料\",\n          \"依据\": {\n            \"记录\": 1\n          }\n        }\n      ],\n      \"接了会怎样\": \"这次借阅有了着落。\",\n      \"没接会怎样\": \"角色甲暂时继续保管资料。\",\n      \"露面条件\": \"角色甲带着资料在角色乙面前提起归还。\",\n      \"收尾\": \"角色甲把这份资料交还角色乙，交接完成就收。\",\n      \"变数\": \"\"\n    }\n  ],\n  \"新面孔\": []\n}";

export const API_PLAN_NOTE = '【这次的篇幅】少而准：名册里的人自己想干、和节点目标不相干的事也要有份（按兴趣和习惯，别全给主线）；露面一两句，应答至多 60 字，知情一两句，沉底一句，后果两格各一句。';

// 不是哪个人牵头的事（新闻、传闻、势力的动静）：规划里"谁"写这个。
export const WORLD = '世界';

// 玩家的角色提了新想法时看一眼（便宜模型）：是不是认真要长期去做的新方向、对不对得上这一局备着的哪条线。是就重新规划（N-72：当引力，不当轨道）。
export const PLAYER_FACT_NOTE = "这些事实是玩家已确认的本局事实，优先于模型候选、角色猜测和冲突的新回忆。引用时给出事实编号和原文，按明确的作用范围判断；“谁知道”为空数组表示所有人都知道，任何角色都算知情；非空时只有名单中的人知情，不扩大到其他角色。未确认的建议不在此列。认旧话只核对应心事是否已说出，穿新衣只核对应等待机会是否已到，物件已取回只核对应的件，不顺带关闭别的事。对象对不上就拿不准。";
export const REVISION_NOTE = "【局部修订的写法】\n只修材料给过稳定编号的四类格。目标：现在只写真或假，对应 JSON 的 true 或 false；线：现在只写“还在”或“暂停”；假设：现在只写“还在”“被推翻”或“拿不准”；心事：现在写 {\"状态\":\"已说出|机会已到过|还成立|拿不准\",\"机会\":\"机会已到过时引用旧机会原话，其他写空字符串\"}。\n每条修订写“哪格”“哪条”“现在”“引用”“解释”；引用是来源编号与原文短摘的数组，解释单独写判断。只有目标判断允许多条相关原话共同支持推断，每条短摘都须含目标中的完整分句，不能拿别的目标、别人的事凑证。心事只有机会过时就只撤那个机会，心事本身仍未说出的留着。拿不准不冒充还成立，不凭一个局部变化判整个目标失效。";
export const VERIFICATION_NOTE = '【核验依据】候选、心事和节点修订都把“引用”和“解释”分开：引用给来源编号和原文短摘，确认事实用完整事实编号；解释不能代替原话。事实前提、持续条件逐项核对；还成立只允许尝试，不代表演过或办完。演过、办完分别依据同件露面、完整收尾的正文证明关系，并引用其中的实际记录；确认前史、要求复述和计划文本都不能代替发生。拿出不等于交付，交付不等于收到；表达本身完成不代表表达中声称的别的事为真。对象、受众或边界不全就拿不准，不拼接别条记录补人，也不照收尾全文相等认完成。顶层目标判断也用引用与解释，或写成带稳定编号的目标修订。';
export const TURN_CHECK_SYSTEM = [
    VERIFICATION_NOTE,
    "下面是一部长篇角色扮演眼下这个阶段的规划、这一局备着的几条线，以及刚发生的事和与核对对象相关的历史原话。",
    "判断下面八件事：",
    "一、有没有玩家认真提出的、要长期去做的新方向——不是随口一说、不是气话玩笑、不是眼前的小事，也不在眼下这个阶段的规划里（转向）。",
    "二、玩家有没有明确不要眼下这个阶段里的某件事、某条线了——拒绝、放弃、推给别人、翻脸、毁掉（弄断）。随口抱怨、犹豫、\"再说吧\"不算。",
    "三、别的角色（不是玩家）有没有认真起了一个要长期去做的新念头（念头）——比如要去找一个人、要换个活法、要了结一桩旧事；眼下这个阶段的规划里没有它。随口一说、气话、眼前的小事不算。",
    "四、刚发生的变化有没有让这个阶段规划时设想的局面不成立了（变了）——关系、人员、秘密发生变化，或某件事、某条支线提前办成，以致规划里的线、关系、往后的打算有一截对不上。整段收束标志达成归第八问算成；只是往规划方向走了一步，不算变了。变了或局部弄断时，再核目标还在不在；目标还在就只修那一截，不整段重排。目标还在只答布尔值，不能确认就留空，不猜。",
    "五、刚发生的事里有没有会在外头发酵的（闹大了）——当众亮了身份、报了名号；动了手、伤了人、死了人；得罪了有来头的人或一伙人；放了狠话；大笔钱进出；被不该看见的人看见了；有人说要把话传出去。会有人听说、会有人找上门、会引来反应的才算；两个人关起门说的话、日常小事不算。",
    "六、对【逐件核对】里每一件，按已经发生的原话答：还成立／前提没了／演过了／办完了／拿不准。办完了优先于演过了：要引原话，严格对上这件事的对象、动作和收尾；收尾模糊、否定、打算、同人同线都不足以认办完。演过了只表示正文露过面，剩余应答照交。露面条件空着表示没有露面门槛，不因此认已露面、已办完或其他条件通过。前提没了包括承诺改了、换了办法、对象换了，以及持续条件被推翻或时效写的“直到”已经发生；只是还没到时候不算。还成立要有正向依据，覆盖前提、持续条件及结束条件，不能因为没看到反证就答还成立。每件都引本次给出的原话；漏掉、材料不足、冲突不能确认的答拿不准。另对【心事与开口条件】逐条答已说出／机会已到过／还成立／拿不准，也引原话；机会已到只撤原来等待机会的那截，不表示话已说出，不替角色决定要说。已说出优先于仅机会已到过。引用【玩家已确认的事实】时带给出的事实编号和原文，按它的范围、谁知道核；有效确认优先于模型候选、角色猜测和冲突的新回忆。只处理严格对上的对象，不因一个物件已取回就关闭其他事。",
    "七、【各人心里的缘由】里哪条出发点已经被刚发生的事或聊天里已发生的事带过去了（缘由过了）？例如说“还没”“不肯”“气对方不来”的那件事已经当面说开、问过答过或办了；只是仍挂在心上、还没解决的不算，拿不准就算没过。",
    "八、这一段的收束标志已经在正文里发生了吗（算成）？逐字对照【怎样算成】和已发生的事实；条件是双方谈妥时，核对本人明确同意同一项。收到、提议和打算不算谈妥，谈妥不代表履行或付清。只有一条支线办成不等于整段算成，切换焦点也不能代替全段条件。拿不准就算没有。",
    "只按原话判断，不猜。候选、心事和目标的核对拿不准就按各自约定留未知；“没有”、空白不算还成立。节点修订只写目标、线、心事、假设：哪格、材料给的稳定编号、现在、原话依据。线只答还在或暂停；假设只答还在、被推翻或拿不准；心事只写状态与机会原话。目标现在只写布尔值，且与目标还在一致；没有证据就不写目标修订。不改关系或其他格。其余布尔判断拿不准按没有，沿用原八问。只输出下面形状的 JSON，没有的数组给空数组。",
    "对本次阶段判断用到的事实，有编号时在阶段引用里逐项抄完整原句，保留说话人原意、限定和否定。仅拒绝一个办法时按拒绝范围核，暂时受阻或还有等效途径时保留原方向；查明必要条件已无法恢复、没有合法替代，或已实际失败，再按原来判断处理。已办成的事和独立义务各按自己的依据核。没有可引的编号原话就省去阶段引用。",
    "{",
    "  \"算成\": false,",
    "  \"算成依据\": \"\",",
    "  \"阶段引用\": [{\"记录\":1,\"原文\":\"本次实际用到的完整原句\"}],",
    "  \"转向\": false,",
    "  \"弄断\": false,",
    "  \"变了\": true,",
    "  \"目标还在\": true,",
    "  \"发酵\": false,",
    "  \"发酵的\": [],",
    "  \"发酵依据\": \"\",",
    "  \"候选\": [",
    "    {",
    "      \"事\": 1,",
    "      \"现在\": \"办完了\",",
    "      \"引用\": [{\"来源\":2,\"原文\":\"角色甲把这份资料交还角色乙，角色乙确认已经收到。\"}],",
    "      \"解释\": \"对象、交还动作和收尾均已发生。\"",
    "    }",
    "  ],",
    "  \"心事核对\": [",
    "    {",
    "      \"心事\": \"心事:1:1\",",
    "      \"现在\": \"机会已到过\",",
    "      \"机会\": \"等角色乙第一次穿这件衣服\",",
    "      \"引用\": [{\"来源\":3,\"原文\":\"角色乙已经当面穿过这件衣服。\"}],",
    "      \"解释\": \"原来等待的机会已经到过。\"",
    "    }",
    "  ],",
    "  \"节点修订\": [",
    "    {",
    "      \"哪格\": \"心事\",",
    "      \"哪条\": \"心事:1:1\",",
    "      \"现在\": {",
    "        \"状态\": \"机会已到过\",",
    "        \"机会\": \"等角色乙第一次穿这件衣服\"",
    "      },",
    "      \"引用\": [{\"来源\":3,\"原文\":\"角色乙已经当面穿过这件衣服。\"}],",
    "      \"解释\": \"只撤旧机会。\"",
    "    }",
    "  ],",
    "  \"缘由过了\": [],",
    "  \"缘由依据\": \"\",",
    "  \"对得上\": \"\",",
    "  \"依据\": \"角色乙已经当面穿过这件衣服，旧机会需要修订，阶段目标仍在。\",",
    "  \"念头\": null",
    "}",
].join('\n');
// waiting：还等着的事（排着的、在口袋里的）连前提——转向检查本来就要跑时顺带看一眼前提还在不在（章程 F1：不另加调用）
export function mindReasons(node) {
    return [...(Array.isArray(node?.主角团) ? node.主角团 : []), ...(Array.isArray(node?.要紧的人) ? node.要紧的人.slice(0, 2) : [])]
        .filter(x => x && typeof x === 'object' && String(x.谁 ?? '').trim() && x.心思 && typeof x.心思 === 'object')
        .map((x, i) => ({ id: i + 1, who: String(x.谁).trim(), why: x.心思.出发点 ?? '' }));
}
function verificationPromptNode(node, verification) {
    if (verification?.allowedKeys && node) {
        const selected = type => (node.核验条目?.[type] ?? node[type] ?? []).filter(x => verification.allowedKeys.includes(x.编号));
        return { ...node, 线: selected('线'), 假设: selected('假设'), 核验条目: { ...node.核验条目, 线: selected('线'), 假设: selected('假设') } };
    }
    return node;
}
export function turnCheckPrompt({ node = null, reserve = [], main = [], ideas = [], others = [], changes = [], acts = [], outside = [], waiting = [], completed = [], onEvidence = null, verification = null, stageCheck = null }) {
    node = verificationPromptNode(node, verification);
    const offerStageEvidence = stageEvidenceReader(stageCheck);
    const cut = (t, n) => {
        const text = Array.isArray(t) ? partsText(t) : String(t ?? '');
        const clipped = text.length > n ? `${text.slice(0, n)}…` : text;
        if (!Array.isArray(t)) return clipped;
        const parts = sliceParts(t, n);
        if (clipped.length > n) parts.push({ text: clipped.slice(n), sources: [] });
        return parts;
    };
    // 标签模板沿用原来的拼接顺序；插入的正文片段及其截断来源一起进入最终序列。
    if (verification) verification.sentHistory = [];
    const material = (r, parts) => {
        onEvidence?.(r, parts);
        if (verification && Number.isInteger(r?.id) && r.fp)
            verification.sentHistory.push({ ...r, raw_text: r.raw_text ?? r.text, [TEXT_PARTS]: parts });
        return partsText(parts);
    };
    const render = (r, numbered = false, numberStageLine = false) => (strings, ...values) => {
        const parts = strings.flatMap((text, i) => [
            { text, sources: materialSources(r) },
            ...(i < values.length ? Array.isArray(values[i]) ? values[i] : [{ text: String(values[i]), sources: materialSources(r) }] : []),
        ]);
        const text = material(r, parts);
        const offered = (numbered || numberStageLine) && offerStageEvidence(r, parts, text, numberStageLine);
        return offered && numberStageLine ? `[记录${r.id}] ${text}` : text;
    };
    const valueParts = (r, value) => [{ text: String(value ?? ''), sources: materialSources(r) }];
    const stageHeading = [{ text: '【眼下这个阶段】', sources: materialSources(node) }];
    if (node) material(node, stageHeading);
    const reasons = mindReasons(node);
    const rowsOrNone = rows => rows.length ? rows : ['（没有）'];
    const boundaryProofs = (item, boundary) => menuBoundaryEvidence(item, boundary, {
        visible: verification.evidenceRecords ?? verification.history, messages: verification.messages, facts: verification.facts,
    }).proofs.filter(pair => [pair.action, pair.result].every(r => verification.history.some(h => h.id === r.id)))
        .map(pair => ({ action: pair.action.id, result: pair.result.id }));
    return [
        partsText(stageHeading), ...(verification?.allowedKeys ? [`本次只核这些编号，其余只作上下文：${verification.allowedKeys.join('、')}`] : []), ...(verification ? [node ? `目标编号：${node.目标编号}；目标：${node.目标}；目标核验：${node.目标状态 === true ? '已核还在' : node.目标状态 === false ? '已核失效' : '未核'}` : '（还没有阶段规划）',
            `焦点：${node?.焦点 ?? '（没有）'}`, '【可修订的线】', ...rowsOrNone((node?.核验条目?.线 ?? node?.线 ?? []).map(x => JSON.stringify(x))),
            '【节点假设】', ...rowsOrNone((node?.核验条目?.假设 ?? node?.假设 ?? []).map(x => JSON.stringify(x)))]
            : [node?.目标 ? `目标：${node.目标}` : '（还没有阶段规划）', ...(node?.线 ?? []).map(l => `· ${l.名}：${l.走向}`)]),
        ...(node?.算成 ? [`【怎样算成】${node.算成}`, '【这一段已发生的事实】', ...completed.slice(-60).map(t => render(t, false, true)`${cut(recordParts(t), 240)}`)] : []),
        ...(node?.局面 ? [`规划时看的局面：${cut(node.局面, 500)}`] : []),
        ...(node?.关系?.length ? ['规划时各人的关系：', ...node.关系.map(r => `· ${r.谁}对${r.对谁}：${cut(r.现在, 120)}`)] : []),
        ...(node?.往后?.length ? ['规划时想的往后：', ...node.往后.map(x => `· ${cut(x, 120)}`)] : []),
        ...(reasons.length ? ['', '【各人心里的缘由】', ...reasons.map(r => `· [心${r.id}] ${r.who}：${cut(r.why, 120)}`)] : []),
        '', '【这一局备着的线】', ...(reserve.length ? reserve.map(x => render(x)`· ${x.名}：${sliceParts(valueParts(x, x.内容 ?? ''), 160)}`) : ['（没有）']),
        ...(main.length ? ['', '【主线（只当主题）】', ...main.map(x => render(x)`· ${x.名}：${sliceParts(valueParts(x, x.内容 ?? ''), 120)}`)] : []),
        '', '【玩家刚提出的想法、刚说的话】', ...(ideas.length ? ideas.map(r => render(r, true)`· [${r.id}] ${recordParts(r)}${r.quotes?.length ? `（原话：${r.quotes.join('……')}）` : ''}`) : ['（没有）']),
        ...(others.length ? ['', '【别的角色刚起的念头】', ...others.map(r => render(r, true)`· [${r.id}] ${r.holder_name ?? r.holder}：${recordParts(r)}${r.quotes?.length ? `（原话：${r.quotes.join('……')}）` : ''}`)] : []),
        ...(changes.length ? ['', '【刚发生的变化】（关系、一直算数的改变）', ...changes.map(r => render(r, true)`· [${r.id}] ${r.holder_name ?? r.holder}：${recordParts(r)}${r.relation?.now ? `（现在：${r.relation.now}）` : ''}`)] : []),
        ...(outside.length ? ['', '【镜头外刚有的动向、传开】（局势推演刚记下的；看它让规划设想的局面还成不成立——"变了"）', ...outside.map(t => render(t)`· ${cut(recordParts(t), 160)}`)] : []),
        ...(acts.length ? ['', '【这一轮各人做的、说的】（在场＝当时看见听见的人）', ...acts.map(r => render(r, true)`· [${r.id}] ${r.holder_name ?? r.holder}：${cut(recordParts(r), 160)}（在场：${[...new Set([r.holder_name, ...(r.audience ?? [])].filter(Boolean))].join('、')}）`)] : []),
        ...(!verification && waiting.length ? ['', '【还等着的事和它们的前提】（后台排着、还没拿出来的；前提＝这件事成立靠的什么还没变——看刚发生的事有没有让它不成立了）',
            ...waiting.map(w => render(w)`· [事${w.id}] ${w.who}「${w.title}」：${cut(valueParts(w, w.premise ?? ''), 120)}`)] : []),
        ...(verification ? ['', '【逐件核对】（后台排着、在口袋里，以及已经露面但应答还没交的；逐件核已经发生的事，不把候选当事实）',
            ...expiryReviewLines(verification.expiries),
            ...verification.menu.map(w => render(w)`${JSON.stringify({ 编号: w.id, 谁: w.who, 题: w.title, 状态: w.status === 'shown' ? 'shown，待应答' : w.status,
                露面: w.surface ?? null, 露面条件: w.showCondition ?? null, 前提: w.premise ?? null, 收尾: w.closeText ?? null, 时效: w.ttl ?? null, 持续条件: w.conditions ?? [],
                进场: entryOf(w), 在哪: w.place ?? null,
                露面证明: boundaryProofs(w, '露面'), 真实结果: boundaryProofs(w, '收尾'), 来源记录: [w.cause?.type === 'record' ? w.cause.id : null].filter(Boolean) })}`),
            '【心事与开口条件】（这是本人候选处置；已说出、机会已到过、仍未说清分开核）', ...verification.hearts.map(h => JSON.stringify({ 编号: h.编号, 谁: h.谁, 对谁: h.对谁, 事: h.事, 处置: h.处置, 为什么: h.为什么,
                开口条件: h.开口条件, 说的场合: h.说的场合, 以前核验: h.状态 ?? '未核', 相关历史记录: verification.history.filter(r => r.holder_name === h.谁 || r.audience?.includes(h.谁)).map(r => r.id) })),
            '【与这些对象相关的已发生原话】（可早于本规划；只取当前分支、检查截止前、实际给出的证据）',
            ...rowsOrNone(verification.history.map(r => render(r, true)`[记录${r.id}] ${r.holder_name ?? r.holder}：${recordParts(r)}（谁看见或听见：${(r.audience ?? []).join('、')}）`)),
            '【玩家已确认的事实】（只列已确认开局单中常驻为 true、且不是“某人记得的版本”的前史；空表不代表事实不存在）',
            ...verification.facts.map(f => JSON.stringify({ 编号: f.id, 原前史序号: f.index, 开局单版本: f.setupVersion, 事: f.text, 作用范围: f.scope, 谁知道: f.knownBy })),
            PLAYER_FACT_NOTE, REVISION_NOTE, VERIFICATION_NOTE] : []),
    ].concat(optionalWaitReviewLines(verification)).join('\n');
}

function optionalWaitReviewLines(snapshot) {
    if (!snapshot?.optionalMaterial?.length) return [];
    const pack = packOptionalWait(snapshot.optionalMaterial, snapshot.menu.flatMap(m => m[OPTIONAL_WAIT]?.claim ? [{ claim: m[OPTIONAL_WAIT].claim, own: m }] : []));
    if (!pack.entries.length) return [];
    const lines = optionalWaitLines(pack.rows, true);
    snapshot.sentOptionalWait = sentOptionalWaitMaterial(lines.join('\n'), pack.rows);
    return [...lines, ...pack.entries.map(optionalWaitClaimLine)];
}

function expiryReviewLines(expiries) {
    if (!expiries?.length) return [];
    return ['这些事按原时效已到期。看原话核它真正靠什么发生。确实只有那时那地才有的戏，过去了就答前提没了。钟点和地点只是预估的，核眼下还能不能遇上原来的人、物或事。没有依据就答拿不准。', ...expiries.map(({ id, why }) => `· [事${id}] ${why}`)];
}
// 转向检查先程序初筛（10/16，试玩七天 266 次里 259 次什么都没判出来、每次 47 秒）：玩家的"说"里没有拿主意的字眼、做的事里没有闹大的字眼，不叫模型；
// 有新想法（玩家的、角色的）、关系变了、一直算数的改变照问；只因做的事而问的，和上一回只因做的事而问的至少隔 every 条。
// 这一轮被筛掉的记录照样记成看过（不回头再问）。题材无关：字眼只是拿主意、闹大这两类的常用词
export const TURN_CUE = /不接|不去|不干|不做了|不管了|放弃|算了|不要了|拉倒|我要|打算|决定|想去|想试|换个|从今|以后|再也不|退出|散伙|断了|翻脸|滚|不干了|不玩了|走人/;
export const LOUD_CUE = /枪|开火|打了|打伤|揍|动手|砍|捅|杀|死|伤|血|炸|报了?名|亮(?:了|出)?身份|名号|狠话|威胁|转账|大笔|得罪|闹|砸|抢|绑|警|公开|当众|曝光|入侵|偷|盗|毁|烧|举报|签|合同|交易|订金|定金|放话|翻脸|撕/;
export const TURN_ACTS_EVERY = 8;
export function turnWorth({ ideas = [], others = [], changes = [], acts = [], outside = [], lastPos = 0, actsAt = null, every = TURN_ACTS_EVERY } = {}) {
    if (others.length || changes.length || outside.length) return { worth: true, why: others.length ? '角色起了新念头' : changes.length ? '关系、持续的改变' : '镜头外有动向' };
    if (ideas.some(r => r.type === '想法' || TURN_CUE.test(String(r.text ?? '')) || (r.quotes ?? []).some(q => TURN_CUE.test(String(q))))) return { worth: true, why: '玩家拿主意的话' };
    const loud = acts.filter(r => LOUD_CUE.test(String(r.text ?? '')));
    if (!loud.length) return { worth: false, why: ideas.length ? '玩家随口说的，没有拿主意的字眼' : acts.length ? '做的事里没有闹大的字眼' : '没有新的' };
    if (Number.isFinite(Number(actsAt)) && lastPos - Number(actsAt) < every) return { worth: false, why: `只因做的事而问的才隔了 ${lastPos - Number(actsAt)} 条（要隔够 ${every} 条）` };
    return { worth: true, why: '做的事里有闹大的字眼', actsOnly: true };
}

function stageReferencesOf(strict, raw, text) {
    if (strict && Object.hasOwn(strict, '阶段引用')) return { stageReferences: strict.阶段引用 };
    // 旧答仍按原协议读取；修过格式的新引用不能借旧协议落判。
    return !strict && (raw && Object.hasOwn(raw, '阶段引用') || /["“]阶段引用["”]\s*:/u.test(text)) ? { stageReferences: null } : {};
}

export function parseTurnCheck(text) {
    const m = String(text ?? '').match(/\{[\s\S]*\}/);
    let raw = null;
    raw = m ? looseJson(m[0]) : null;   // 正文里的半角引号修一遍（B 段实测：转向检查判对了"弄断"，引号没转义整句丢了）
    let strict = null;
    try { strict = m ? JSON.parse(m[0]) : null; } catch {}
    const doneWhy = typeof strict?.['算成依据'] === 'string' ? strict['算成依据'].trim().slice(0, 300) : '';
    const idea = raw?.['念头'] && typeof raw['念头'] === 'object' && typeof raw['念头']['谁'] === 'string' && raw['念头']['谁'].trim() && typeof raw['念头']['什么'] === 'string' && raw['念头']['什么'].trim()
        ? { who: raw['念头']['谁'].trim().slice(0, 40), what: raw['念头']['什么'].trim().slice(0, 200) } : null;
    const loudIds = (Array.isArray(raw?.['发酵的']) ? raw['发酵的'] : []).map(n => Number(String(n).replace(/^#/, ''))).filter(Number.isInteger);
    const loud = raw?.['发酵'] === true ? { ids: loudIds, why: typeof raw?.['发酵依据'] === 'string' ? raw['发酵依据'].slice(0, 200) : '' } : null;
    // 前提没了（第六问）：编号写成"事12""#12"或 {"编号": 12} 都认
    const goneIds = [...new Set((Array.isArray(raw?.['前提没了']) ? raw['前提没了'] : []).map(n => Number(String(n && typeof n === 'object' ? n['编号'] ?? '' : n).replace(/^\D+/, ''))).filter(n => Number.isInteger(n) && n > 0))];
    const gone = goneIds.length ? { ids: goneIds, why: typeof raw?.['前提依据'] === 'string' ? raw['前提依据'].slice(0, 200) : '' } : null;
    const staleIds = [...new Set((Array.isArray(raw?.['缘由过了']) ? raw['缘由过了'] : []).map(n => {
        const value = n && typeof n === 'object' ? n['编号'] : n;
        const match = String(value ?? '').trim().match(/^(?:心)?(\d+)$/);
        return match ? Number(match[1]) : 0;
    }).filter(n => Number.isSafeInteger(n) && n > 0))];
    const stale = staleIds.length ? { ids: staleIds, why: typeof raw?.['缘由依据'] === 'string' ? raw['缘由依据'].trim().slice(0, 200) : '' } : null;
    return { ...stageReferencesOf(strict, raw, m?.[0]), target: typeof strict?.目标还在 === 'boolean' ? strict.目标还在 : null,
        ...(strict && Object.hasOwn(strict, '引用') ? { 引用: strict.引用, 解释: strict.解释 } : {}),
        ...(strict?.邀约复核 !== undefined ? { optionalWait: strict.邀约复核 } : {}),
        checks: Array.isArray(strict?.候选) ? strict.候选 : [], heartChecks: Array.isArray(strict?.心事核对) ? strict.心事核对 : [], revisions: Array.isArray(strict?.节点修订) ? strict.节点修订 : [],
        done: strict?.['算成'] === true && !!doneWhy, doneWhy, turn: raw?.['转向'] === true, broke: raw?.['弄断'] === true, shift: raw?.['变了'] === true, thread: typeof raw?.['对得上'] === 'string' ? raw['对得上'].slice(0, 40) : '', why: typeof raw?.['依据'] === 'string' ? raw['依据'].slice(0, 300) : '', idea, loud, ...(gone ? { gone } : {}), ...(stale ? { stale } : {}) };
}

export function verificationSnapshot(store, records, chatKey, planId, through = Infinity, selection = null) {
    const messages = store.currentMessages(chatKey).filter(m => m.pos <= through);
    const plan = planId == null ? null : store.planById(planId), node = effectivePlanNode(store, chatKey, plan, { messages });
    const catalog = store.menuOf(chatKey);
    const menu = catalog.filter(m => ['waiting', 'pocket', 'shown'].includes(m.status));
    const hearts = node?.核验条目?.心事 ?? node?.心事 ?? [];
    const people = new Set([...catalog.map(m => m.who), ...hearts.flatMap(h => [h.谁, h.对谁])].filter(Boolean));
    const ids = new Set(menu.flatMap(m => [m.cause?.type === 'record' ? m.cause.id : null, ...(m.conditions ?? []).filter(c => c.basis?.type === 'record').map(c => c.basis.id)]).filter(Boolean));
    // 历史段只补这些对象的材料，不把旧段截掉或没有发送的普通近况完整重送。
    const visible = records.visible(chatKey, { through }).filter(r => r.pos <= through
        && partsSources(recordParts(r)).filter(s => s?.fp || Number.isInteger(s?.pos)).every(s => messages.some(m =>
            (!Number.isInteger(s.pos) || s.pos === m.pos) && (!s.fp || sameText(s.fp, m.fp)))));
    const history = visible.filter(r => ids.has(r.id) || people.has(r.holder_name) || r.audience?.some(n => people.has(n)) || menu.some(m => r.matter?.menu === m.id)).slice(-60);
    // 新近变化仍能触发旧转向检查；是否额外补进历史段与是否触发检查分别决定。
    const recent = visible.filter(r => r.pos > (plan?.anchor_pos ?? -1) && ['想法', '说', '做', '钱', '关系', '改变'].includes(r.type)).slice(-60);
    const facts = confirmedFacts(store, chatKey).filter(f => f.objective);
    const optionalMaterial = menu.some(m => m[OPTIONAL_WAIT]?.claim) ? optionalWaitAll(store.optionalWaitMaterial?.(chatKey, through)) : null;
    const snapshot = { chatKey, planId, optionalMaterial, requested: store.lastPlan(chatKey)?.id, node, nodeText: plan?.node, nodeBasis: nodeBasis(node, store, chatKey, planId), messages, menu, catalog, hearts, history, recent, facts, evidenceRecords: visible,
        correction: correctionRev(store, chatKey), through: messages.at(-1)?.pos ?? -1 };
    return selection ? selectVerification(snapshot, { state: evaluationState(store, chatKey), ...selection }) : snapshot;
}
export function saveEvaluation(store, chatKey, patch) {
    const value = { ...evaluationState(store, chatKey), ...patch };
    const key = `plan_eval:${chatKey}`, text = JSON.stringify(value);
    if (store.getMeta?.(key) !== text) store.setMeta?.(key, text);
    return value;
}
export function signalEvaluation(store, chatKey, signal) {
    const state = evaluationState(store, chatKey), pending = state.pending ?? [];
    if (!pending.some(x => JSON.stringify(x) === JSON.stringify(signal))) pending.push(signal);
    return saveEvaluation(store, chatKey, { pending: pending.slice(-20) });
}
const vetoed = (m, opts) => supplyVerdict(m, opts).state === '否决';
// 返回布尔照旧：可供或未知 → true。合同件／开着核验时，否决的不交付（已露面待应答的照旧交后半截）；其余件照旧不看核验。
export const deliveryVerified = (store, chatKey, m, exhausted = null) => !candidateBlocked(m)
    && (!(m.contract === 1 || evaluationState(store, chatKey).enforce) || m.status === 'shown' || !vetoed(m, { exhausted }));
export const facesForItems = (faces, items) => faces.filter(f => items.some(m => m.who === f.name || JSON.stringify(m).includes(f.name)));
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// 依据里不放现实时间，也不放末条消息的位置：光是来了一楼新消息，依据不变。依据变，只因为原材料删改（相关的人的记录、新近变化）、
// 节点修订、确认事实、场面（日子、时段、地点、在场的人等）变了。所以核验耗尽（同一依据下失败到上限）要等依据变了才重新核，不是来一楼就重新核。
// 全局材料只收相关人物的历史和新近变化；每件再带自己的同件关联记录（结构字段改了也算），无关旧记录改删不重开别件的预算。
const itemBasis = (m, snapshot) => [menuEvidenceVersion(m), m.ttl, m.ready_day,
    menuLinkedRecords(m, snapshot.evidenceRecords ?? snapshot.history).map(menuRecordVersion),
    // 只计有关记录：无关记录不重置无结论的累计次数。
    ...(m[OPTIONAL_WAIT]?.claim ? [m[OPTIONAL_WAIT].claim, optionalWaitRelated(snapshot.optionalMaterial ?? [], m[OPTIONAL_WAIT].claim, m).map(row => row.编号)] : [])];
export function evaluationBasis(snapshot, scene = {}, { includeStageReceipt = true } = {}) {
    return digest([snapshot.planId, snapshot.requested, snapshot.nodeBasis, snapshot.correction, snapshot.facts,
        [...new Map([...snapshot.history, ...(snapshot.recent ?? [])].map(r => [r.id, r])).values()].map(r => [menuRecordVersion(r), partsText(recordParts(r)), partsSources(recordParts(r))]),
        (snapshot.catalog ?? snapshot.menu).map(m => [m.id, ...itemBasis(m, snapshot)]),
        snapshot.hearts.map(({ 状态, ...h }) => h),
        [scene.today, scene.part, scene.place, scene.here, !!scene.hold, scene.stacked, !!scene.awaiting, scene.echoes, scene.results, scene.world],
        ...(includeStageReceipt && snapshot.node?.[STAGE_RECEIPT] ? [snapshot.node[STAGE_RECEIPT].basis] : [])]);
}
// 补进一个新候选不等于事实升版；失败旧件不能因此重新获得无限预算。
export function verificationMaterial(snapshot, scene = {}) {
    return evaluationBasis({ ...snapshot, menu: [], catalog: [] }, scene, { includeStageReceipt: false });
}
export function verificationAgenda(snapshot, scene, state = {}, nowMs = Date.now()) {
    const material = verificationMaterial(snapshot, scene);
    const expiries = new Map((scene.expiries ?? []).map(({ id, why }) => [id, why]));
    const rows = [
        ...snapshot.menu.map(m => ({ key: `事:${m.id}`, content: itemBasis(m, snapshot), expiry: expiries.get(m.id) })),
        ...snapshot.hearts.map(({ 状态, ...h }) => ({ key: h.编号, content: h })),
        { key: snapshot.node?.目标编号 ?? `目标:${snapshot.planId}`, content: snapshot.node?.目标 },
        ...['线', '假设'].flatMap(type => (snapshot.node?.核验条目?.[type] ?? snapshot.node?.[type] ?? [])
            .map(({ 状态, ...row }) => ({ key: row.编号, content: row }))),
    ];
    return rows.map(row => {
        const basis = digest(row.expiry ? [material, row.content, row.expiry] : [material, row.content]), old = state.verification?.[row.key];
        const previous = old?.basis === basis ? old : null;
        // T149a：依据含相关历史、新近变化和场面——来的那一楼记出了相关的新记录或场面变了，依据才变，previous 随之作废。另记一份只认这一行自身内容的累计账（tally）：
        // 内容不变就接着数，不因新来一楼清零；只用于"缺料时核验不再挡补拍"，不改核验结论、不改供给资格。
        const content = digest(row.content ?? null), tally = old?.tally?.content === content ? old.tally : null;
        return { key: row.key, basis, previous, content, tally, ...(row.expiry && { expiry: row.expiry }),
            due: !previous || (previous.unknown && previous.failures < (state.retryMax ?? 3) && nowMs >= previous.coolUntil) };
    });
}
// 这一行（同一内容）已经有过结果：核出了结论，或者累计没结论到上限。拿它不能再挡住缺料时的补拍（D-298 第四条）。
export const verificationSettled = (row, max = 3) => !!row?.tally && (!row.tally.unknown || (row.tally.failures ?? 0) >= max);
// 别再问（T173 1b）：这一行同一内容累计没结论到上限（12/05 那种每次被截断）。不论缺不缺料都不再为它发核验——依据怎么变都一样；
// 件的内容一变，tally 不认，照常重核。原来这道刹车只在缺料时（stuck）生效，1b 让没核出结论的件算供给以后不再缺料，所以收到这里。
export const verificationSpent = (row, max = 3) => !!row?.tally?.unknown && (row.tally.failures ?? 0) >= max;
export const askableAgenda = (agenda, max = 3) => agenda.map(x => (x.due && verificationSpent(x, max) ? { ...x, due: false, spent: true } : x));
const liveMark = (mark, messages) => !!mark && Number.isInteger(mark.pos)
    && (!Array.isArray(messages) || !messages.length || (mark.fp ? !!messageIn(messages, mark) : messages.some(m => m.pos === mark.pos)));
export function beatsInPeriod(scene, marks = []) {
    const period = scene.periodAt?.(scene.at);
    return period ? marks.filter(mark => liveMark(mark, scene.messages) && scene.periodAt(mark.pos)?.index === period.index) : [];
}
export function firstVerificationDue(agenda, state, basis) {
    // 无逐项账的旧状态仍兼容 checked；有账后由同依据的尝试记录决定，不能挡下一批。
    if (state.checked === basis && !Object.keys(state.verification ?? {}).length) return false;
    return agenda.some(x => x.due && !x.previous?.attempted);
}
const optionalWaitFitsAlone = (snapshot, entry) => packOptionalWait(snapshot.optionalMaterial ?? [], [entry]).entries.length === 1;
// 先让冷却、耗尽和已知项让位，再限制请求大小；三个宿主共用同一批编号。
export function selectVerification(snapshot, { scene = {}, state = {}, keys, nowMs = Date.now() } = {}) {
    const wanted = askableAgenda(verificationAgenda(snapshot, scene, state, nowMs), state.retryMax ?? 3).filter(x => keys ? keys.includes(x.key) : x.due);
    // 邀约声明的材料有总上限：最久没问过的先装，装不下的整件留到下一批，不记次数。
    const asked = x => state.verification?.[x.key]?.sequence ?? 0;
    const claims = wanted.toSorted((a, b) => asked(a) - asked(b)).flatMap(x => {
        const own = snapshot.menu.find(m => `事:${m.id}` === x.key);
        return own?.[OPTIONAL_WAIT]?.claim ? [{ claim: own[OPTIONAL_WAIT].claim, own, key: x.key }] : [];
    });
    const fits = new Set(claims.length ? packOptionalWait(snapshot.optionalMaterial ?? [], claims).entries.map(entry => entry.key) : []);
    const later = new Set(claims.filter(entry => !fits.has(entry.key) && optionalWaitFitsAlone(snapshot, entry)).map(entry => entry.key));
    const items = wanted.filter(x => !later.has(x.key))
        .sort((a, b) => Number(!!b.expiry) - Number(!!a.expiry)).slice(0, 20);
    const allowedKeys = items.map(x => x.key);
    return { ...snapshot, allowedKeys, menu: snapshot.menu.filter(m => allowedKeys.includes(`事:${m.id}`)),
        hearts: snapshot.hearts.filter(h => allowedKeys.includes(h.编号)), items };
}
// 所有入口共用的供给分类；口袋件只暂移自己的容量占位。
// T140b 第三项（D-300）原来让「本依据下核验未得结论且预算已尽」的件暂不作供给；T173（1b，D-420①）起耗尽算未知、按可供，
// exhaustedSupply 只用来决定别再发起核验（和写原因），不再拦供给。仍然只认 agenda 已按依据配上的那一行，不落新状态、不改 menu.verification。
// 已露面待应答的、已递给某人还在锁期内或等记账确认的（已递出待承接）不算耗尽。
export function exhaustedSupply(agenda, state = {}, { at = null, span = OFFER_HOLD_SPAN, awaiting = m => m.awaiting === true } = {}) {
    const max = state.retryMax ?? 3;
    const ids = new Set(agenda.filter(x => x.key.startsWith('事:') && x.previous?.attempted && x.previous.unknown && (x.previous.failures ?? 0) >= max).map(x => x.key.slice(2)));
    const handed = m => awaiting(m) || (!!m.held_by && (!Number.isFinite(at) || !Number.isFinite(m.held_pos) || at - m.held_pos < span));
    return m => !!m && ids.size > 0 && ids.has(String(m.id)) && m.status !== 'shown' && !handed(m);
}
export function classifySupply(menu, ctx) {
    const atPlace = m => atEventPlace(m, ctx.place, ctx.placeNames);
    if (!ctx.notHere && typeof ctx.place === 'string' && ctx.place.trim()) ctx = { ...ctx, notHere: m => !atPlace(m) };
    const waitingGate = pocketGate(menu, ctx);
    const allocation = menu.some(hasPocketAccess) ? pocketAvailability(menu, ctx) : null;
    const allocatingTriggered = allocation && [...allocation.values()].some(row => row.entry === 'triggered');
    return menu.map(m => {
        let kind, reason;
        const place = allocation?.get(m.id);
        const verdict = m.status === 'shown' ? null : supplyVerdict(m, { exhausted: ctx.exhausted });
        if (['void', 'expired', 'used', 'sunk', 'sunk_told'].includes(m.status)) kind = '退出';
        else if (m.purpose === '亲密' && ctx.allowIntimate?.(m) !== true) { kind = '未核'; reason = '核心亲密资格未通过'; }
        else if (ctx.refusalHold?.(m.id)) { kind = '让路'; reason = '相关安排待核'; }
        else if (m.status === 'shown') kind = '待应答';
        else if (optionalWaitBlocked(m)) { kind = '暂停'; reason = verdict.reason; }
        else if (fulfillmentBlocked(m)) {
            kind = m[PLAN_FULFILLMENT].relation === '办成后' ? '未到' : '退出';
            reason = verdict.reason;
        }
        else if (verdict.state === '否决') { kind = '退出'; reason = verdict.reason; }
        else if (place?.entry === 'waiting') { kind = '待玩家发起'; reason = place.reason; }
        else if (place?.entry === 'unverified') { kind = '未核'; reason = place.reason; }
        else if (place?.entry === 'triggered' && !place.allowed) { kind = '让路'; reason = place.reason; }
        else if (!entryOf(m) || (entryOf(m) === '到现场' && !m.place)) { kind = '未核'; reason = '还没写清怎么露面'; }
        else if ((ctx.today < m.ready_day && !(place?.entry === 'triggered' && impulsePocket(m))) || !triggerTimeReady(m, ctx.part, ctx) || afterBlocked(m, menu, x => x.status, ctx)) kind = '未到';
        else if (entryOf(m) === '到现场' && !ctx.place) { kind = '未核'; reason = '还不知道镜头在哪儿'; }
        else if (entryOf(m) === '到现场' && !atPlace(m)) { kind = '不适用'; reason = '还没到这件事发生的地方'; }
        else if (entryOf(m) === '镜头外') { kind = '不适用'; reason = '这件事在镜头外发生'; }
        else {
            const gate = m.status === 'pocket' ? pocketGate(menu, { ...ctx, statusOf: x => x.id === m.id ? 'waiting' : x.status }) : waitingGate;
            reason = place?.entry === 'triggered' || (allocatingTriggered && m.status === 'waiting') ? place?.reason : gate.blockedBy(m.id);
            kind = reason ? '让路' : '可用';
            if (!allocatingTriggered && kind === '可用' && m.status === 'waiting') waitingGate.take(m);
        }
        return { id: m.id, kind, ...(reason ? { reason } : {}), ...(place?.review ? { followup: place.followup, review: place.review } : {}) };
    });
}
export function planningDecision({ snapshot, menu = snapshot.menu, scene, state = {}, lastPlan, verdict = null, running = false, nowMs = Date.now(), exhausted = null, usedUp = false }) {
    const basis = evaluationBasis(snapshot, scene);
    const agenda = verificationAgenda(snapshot, scene, state, nowMs);
    const supply = classifySupply(menu, { ...scene, exhausted: exhausted ?? exhaustedSupply(agenda, state, { at: scene.at }) });
    const result = (kind, why, extra = {}) => ({ kind, why, basis, supply, ...extra });
    if (running || state.checking) return result('wait', '正在核验或请求');
    // T149a（D-298 第四条）：场面缺料（没有可用、让路、待应答的件）时，核验得不出结论不能一直挡住补拍。
    // 越过核验的两种情况：跳时间清过口袋、还没补过（refill）；或者到期的每一行都已有过结果（核出结论，或同一内容累计没结论到上限）。
    // 有可用供给时不走这里，行为照旧；从没核过的新件仍先核。stuck 的结果不再被改回核验（见 slot.planningEvaluation）。
    const max = state.retryMax ?? 3;
    const starved = !supply.some(x => ['可用', '让路', '待应答'].includes(x.kind));
    const refill = liveMark(state.refill, scene.messages) && (state.refill.planId == null || state.refill.planId === snapshot.planId)
        && (!Number.isFinite(state.refill.until) || !Number.isFinite(scene.at) || scene.at <= state.refill.until);
    const stuck = starved && agenda.some(x => x.due) && (refill || agenda.every(x => !x.due || verificationSettled(x, max)));
    const decided = (kind, why) => result(kind, why, stuck ? { stuck: true } : {});
    // T173 1b：同一内容已核到上限没结论的行不再问（askableAgenda），缺不缺料都一样；stuck（缺料补拍）的判法照旧用原议程
    const ask = askableAgenda(agenda, max);
    if (ask.some(x => x.expiry && x.due)) return result('verify', '先核到期大戏的前提');
    if (!stuck && (snapshot.menu.length || snapshot.hearts.length) && ask.some(x => x.due)
        && (firstVerificationDue(ask, state, basis) || ask.some(x => x.due && x.previous?.unknown))) return result('verify', '先核旧件与心事');
    const full = needsPlan({ lastPlan, nodeOver: verdict?.result, target: snapshot.node?.目标状态, usedUp });
    if (full && ask.some(x => x.expiry && !verificationSpent(x, max) && x.previous?.unknown && x.previous.failures < max))
        return result('wait', '等到期大戏的前提核验');
    // 「全部用完」还要等待记账完成：没记的那几楼可能改变逐件的处置。
    if (full === 'used_up' && scene.awaiting) return decided('wait', '场面正在承接');
    if (full) return decided('full', full);
    if (!lastPlan || lastPlan.status !== 'ready') return decided('wait', '没有就绪节点');
    if (scene.hold || scene.stacked > 0 || scene.awaiting || supply.some(x => x.kind === '待应答')) return decided('wait', '场面正在承接');
    if (supply.some(x => x.kind === '让路')) return decided('wait', '保留容量与资格让路');
    if (supply.some(x => x.kind === '可用')) return decided('wait', '已有可用供给');
    const last = liveMark(state.beatAt, scene.messages) ? state.beatAt : null;
    const freshRefill = refill && (!last || last.pos < state.refill.pos);
    const period = scene.periodAt?.(scene.at), lastPeriod = last && scene.periodAt?.(last.pos);
    const beats = beatsInPeriod(scene, state.periodBeats);
    const beatWait = beats.filter(mark => mark.empty).length >= 2 ? '连空两回'
        : !freshRefill && (beats.length || (period && lastPeriod?.index === period.index)) ? '这一时段已补拍过' : null;
    if (beatWait) return { ...decided('wait', beatWait), beatWait };
    // 本依据核验耗尽的件（T140b 第三项，D-300）：无论曾否核成"还成立"，一律不算可递供给、也不占容量，不在此拦截；
    // 事实层旧结论原样保留（见 classifySupply 不改 menu.verification）。场面缺料就照常落到下面的补拍，
    // 补拍仍受 empty/supplemented 同事实防重拍与全局补拍上限约束；已 shown、已递出待承接的件在 exhaustedSupply 里已排除。
    if (state.empty === basis) return decided('wait', '同依据成功空表');
    if (state.supplemented === verificationMaterial(snapshot, scene)) return decided('wait', '同事实已补短拍，等待新依据');
    if ((state.failures ?? 0) >= (state.retryMax ?? 3) || nowMs < (state.coolUntil ?? 0)) return decided('wait', '失败上限或冷却');
    // 时段不明时，越过核验的补拍仍按发起楼数间隔；跳时间后的首次补货沿用豁免。
    if (stuck && !freshRefill && last && (!period || !lastPeriod) && Number.isFinite(scene.at)
        && scene.at - last.pos < (state.stuckGap ?? RETRY_AUTO.stuckGap.default)) return decided('wait', '缺料补拍间隔未到');
    return decided('beat', refill ? '跳时间后补货' : stuck ? '核验没结论，此刻缺料' : '此刻缺料');
}
function verificationProof(row, snapshot, infer = false) {
    if (row && Object.hasOwn(row, '引用')) {
        if (!Array.isArray(row.引用) || !row.引用.length || typeof row.解释 !== 'string' || !row.解释.trim()) return null;
        const proofs = [];
        for (const q of row.引用) {
            if (typeof q?.原文 !== 'string' || q.原文.trim().length < 3) return null;
            const fact = snapshot.facts.find(f => f.id === q.来源);
            if (!fact && (!Number.isInteger(q.来源) || !(snapshot.sentHistory ?? snapshot.history).some(r => r.id === q.来源))) return null;
            const proof = verificationProof({ 依据: fact ? `${fact.id}：${q.原文.trim()}` : q.原文.trim(), 记录: [q.来源] }, snapshot);
            if (!proof) return null;
            proofs.push(proof);
        }
        return { because: row.解释.trim(), quotes: row.引用.map(q => ({ source: q.来源, quote: q.原文.trim() })),
            evidence: [...new Map(proofs.flatMap(p => p.evidence).map(a => [`${a.pos}:${a.fp}`, a])).values()],
            records: [...new Map(proofs.flatMap(p => p.records).map(r => [r.id, r])).values()],
            facts: [...new Map(proofs.flatMap(p => p.facts).map(f => [f.id, f])).values()], through: snapshot.through };
    }
    if (typeof row?.依据 !== 'string' || row.依据.trim().length < 3) return null;
    const basis = row.依据.trim(), selected = [];
    const evidence = [], facts = [], records = [];
    const sent = snapshot.sentHistory ?? snapshot.history;
    const candidates = infer ? sent : sent.filter(r => Array.isArray(row.记录) && row.记录.includes(r.id));
    for (const r of candidates) {
        const text = partsText(recordParts(r));
        if (r.guess || r.fabricated || !text.includes(basis)) continue;
        const sources = partsSources(recordParts(r)).filter(a => Number.isInteger(a.pos) && a.fp);
        if (!sources.length) continue;
        evidence.push(...sources.map(a => ({ pos: a.pos, fp: a.fp })));
        records.push({ id: r.id, text: r.raw_text ?? r.text, fp: r.fp, version: menuRecordVersion(r) }); selected.push(r.id);
    }
    for (const fact of snapshot.facts) if (basis.includes(fact.id)) {
        const quote = basis.replace(fact.id, '').replace(/^[\s：:、\[\]（）()]+|[\s\[\]（）()]+$/g, '');
        if (quote.length >= 3 && fact.text.includes(quote)) facts.push(fact);
    }
    if (!evidence.length && !facts.length) return null;
    return { because: basis, evidence: [...new Map(evidence.map(a => [`${a.pos}:${a.fp}`, a])).values()], records, facts, through: snapshot.through };
}
// 新协议的事实结论逐项对上原措辞；不拿自由解释补事实，也不做词语相似度猜配。
const assertionText = text => String(text ?? '').trim().replace(/[。.!！]+$/, '');
function proofUnits(proof, snapshot) {
    const quotes = proof.quotes ?? [
        ...proof.records.map(r => ({ source: r.id, quote: proof.because })),
        ...proof.facts.map(f => ({ source: f.id, quote: proof.because.replace(f.id, '').replace(/^[：:\s]+/, '') })),
    ];
    return quotes.map(q => ({ ...q, record: snapshot.history.find(r => r.id === q.source), fact: proof.facts.find(f => f.id === q.source) }));
}
// 只认完整、直接的事实陈述或已有结构化事实属性；短摘不能切掉条件/否定来升级事实。
function directAssertion(unit, text) {
    const wanted = assertionText(text), source = unit.fact?.text ?? unit.record?.text;
    if (!wanted || !unit.quote.includes(wanted) || !source) return false;
    const r = unit.record;
    if (r && (r.tense === '将来' || r.todo || r.promise || r.guess || r.fabricated || ['想法', '心里'].includes(r.type))) return false;
    return assertionText(source) === wanted;
}
function candidateProofMatches(proof, item, state, snapshot) {
    if (state === '拿不准') return true;
    const units = proofUnits(proof, snapshot);
    const contradicts = (u, text) => directAssertion({ ...u, quote: u.fact?.text ?? u.record?.text ?? '' }, `并非${assertionText(text)}`)
        || (u.record?.type === '改变' && assertionText(u.record.life?.gone) === assertionText(text) && directAssertion(u, u.record.text));
    if (state === '还成立') {
        // D-400（T149e）："还成立"只准许拿出来试，不写事实。引文出自所引记录或事实（verificationProof）、来源有效（verificationProofLive）由调用方把关；
        // 这里只核所引内容没有直接否定前提或任一持续条件。不再要求前提与记录全文相等（规划写前提用的是自己的话，全等永远对不上）。
        const premises = [item.premise, ...(item.conditions ?? []).map(c => c.condition)].filter(s => String(s ?? '').trim());
        return units.length > 0 && !premises.some(text => units.some(u => contradicts(u, text)));
    }
    if (state === '办完了' || state === '演过了') {
        return menuBoundaryEvidence(item, state === '办完了' ? '收尾' : '露面', {
            visible: snapshot.evidenceRecords ?? snapshot.history, messages: snapshot.messages, facts: snapshot.facts,
        }).proofs.some(pair => citedMenuProof(pair, proof.records));
    }
    const premises = [item.premise, ...(item.conditions ?? []).map(c => c.condition)].map(assertionText).filter(Boolean);
    // 撤前提也须精确核那个条件；已有改变属性明确指出被替换的旧事实时可用。
    return units.some(u => premises.some(p => directAssertion(u, `并非${p}`)
        || (u.record?.type === '改变' && assertionText(u.record.life?.gone) === p
            && u.record.life?.who === item.who && directAssertion(u, u.record.text))));
}
// 只提交每项确实使用的原文；解析失败或失效项不会把旧结论写空。
export function commitVerification(store, chatKey, snapshot, result) {
    if (snapshot.chatKey !== chatKey || snapshot.requested !== snapshot.planId || store.lastReadyPlan(chatKey)?.id !== snapshot.planId || store.lastPlan(chatKey)?.id !== snapshot.requested
        || store.planById(snapshot.planId)?.node !== snapshot.nodeText || correctionRev(store, chatKey) !== snapshot.correction
        || nodeBasis(effectivePlanNode(store, chatKey, store.planById(snapshot.planId)), store, chatKey, snapshot.planId) !== snapshot.nodeBasis) return [];
    const ctx = nodeContext(store, chatKey), accepted = [], current = store.menuOf(chatKey);
    for (const change of optionalWaitChanges(result.optionalWait, snapshot.sentOptionalWait, snapshot.menu)) {
        if (store.commitOptionalWaitChange?.(chatKey, snapshot.through, change)) accepted.push({ item: change.item, state: '邀约已有实际变化' });
    }
    for (const row of result.checks ?? []) {
        const item = snapshot.menu.find(m => m.id === row?.事), now = current.find(m => m.id === row?.事);
        if (!item || !now || (snapshot.allowedKeys && !snapshot.allowedKeys.includes(`事:${item.id}`)) || !['还成立', '前提没了', '演过了', '办完了', '拿不准'].includes(row.现在)) continue;
        if (row.现在 === '办完了' && !String(item.closeText ?? '').trim()) continue;
        const proof = verificationProof(row, snapshot);
        const liveSnapshot = { ...snapshot, evidenceRecords: store.menuEvidenceRecords?.(chatKey, { through: snapshot.through }) ?? snapshot.evidenceRecords };
        if (!proof || !verificationProofLive(proof, ctx) || menuEvidenceVersion(now) !== menuEvidenceVersion(item)) continue;
        const matched = candidateProofMatches(proof, item, row.现在, liveSnapshot);
        const possessionBases = !matched && row.现在 === '前提没了' && ['waiting', 'pocket'].includes(now.status)
            ? possessionLossBases(now, proof.quotes, { menuRecords: liveSnapshot.evidenceRecords, messages: snapshot.messages }) : [];
        if (!matched && !possessionBases.length) continue;
        const key = `menu_checks:${chatKey}:${item.id}`, raw = store.getMeta(key);
        let old; try { old = raw == null ? [] : JSON.parse(raw); } catch { store.logEvent(chatKey, 'verification_invalid_log', { item: item.id }); continue; }
        if (!Array.isArray(old)) { store.logEvent(chatKey, 'verification_invalid_log', { item: item.id }); continue; }
        const value = { ...proof, state: row.现在, source: JSON.stringify(item.sourceAt ?? null), nodeBasis: snapshot.nodeBasis,
            ...(possessionBases.length ? { possessionBases, candidateVersion: menuEvidenceVersion(item) } : {}),
            ...(['办完了', '演过了'].includes(row.现在) ? { protocol: MENU_EVIDENCE_PROTOCOL, candidateVersion: menuEvidenceVersion(item) } : {}) };
        if (!old.some(r => JSON.stringify(r) === JSON.stringify(value))) {
            store.setMeta(key, JSON.stringify([...old, value]));
            // 核验否决留痕（T173 1b）：menu_log 记一步 veto，why 写是哪一类；挂在这次核验看到的最后一楼。只留痕，去留照旧读时现算
            const last = snapshot.messages?.at(-1);
            if (Object.hasOwn(VERIFY_VETO, row.现在) && last && store.updateMenu)
                store.updateMenu(chatKey, item.id, { status: 'veto', why: VERIFY_VETO[row.现在], at: { pos: last.pos, fp: last.fp } });
        }
        accepted.push({ item: item.id, state: row.现在 });
    }
    const revisions = (result.revisions ?? []).map(r => ({ ...r, type: r?.哪格, ref: r?.哪条, value: r?.现在, origin: 'revision' }));
    if (typeof result.target === 'boolean' && !revisions.some(r => r.type === '目标'))
        revisions.push({ ...result, type: '目标', ref: snapshot.node?.目标编号, value: result.target, 依据: result.why, origin: 'revision' });
    for (const row of result.heartChecks ?? []) revisions.push({ type: '心事', ref: row?.心事, value: { 状态: row?.现在, 机会: row?.机会 ?? '' }, ...row, origin: 'check' });
    const fresh = [];
    for (const row of revisions) {
        if (snapshot.allowedKeys && !snapshot.allowedKeys.includes(row.ref)) continue;
        if (row.type === '心事' && revisions.some(r => r.ref === row.ref && r.origin !== row.origin && JSON.stringify(r.value) !== JSON.stringify(row.value))) continue;
        const proof = verificationProof(row, snapshot, true), value = { type: row.type, ref: row.ref, value: row.value, ...proof };
        if (!proof || !verificationProofLive(proof, ctx) || !validNodeRevision(value, snapshot.node)) continue;
        if (row.type === '目标' && (result.target === null || row.value !== result.target)) continue;
        if (proof.quotes) {
            if (row.type === '目标') {
                const clauses = String(snapshot.node?.目标 ?? '').split(/[，。；！？,;!?\n]/).map(s => s.trim()).filter(Boolean);
                if (!clauses.length || !proof.quotes.every(q => clauses.some(s => q.quote.includes(s)))) continue;
            } else if (row.type !== '心事') {
                const subject = snapshot.hearts.find(h => h.编号 === row.ref);
                const assertion = subject ? row.value?.状态 === '机会已到过' ? subject.开口条件 : subject.事
                    : (snapshot.node?.核验条目?.[row.type] ?? snapshot.node?.[row.type] ?? []).find(x => x.编号 === row.ref)?.[row.type === '线' ? '走向' : '内容'];
                if (!proofUnits(proof, snapshot).some(u => directAssertion(u, assertion))) continue;
            }
        }
        const heart = snapshot.hearts.find(h => h.编号 === row.ref);
        if (heart && !proofUnits(proof, snapshot).some(u => {
            if (u.fact && row.value.状态 === '已说出') {
                // “双方知道这件事”不是“本人说过”；无记录身份的前史须自身明确记载完整表达。
                const expression = `${heart.谁}${heart.对谁 ? `对${heart.对谁}` : ''}说：${heart.事}`;
                return directAssertion(u, expression) && factKnownTo(u.fact, heart.谁) && (!heart.对谁 || factKnownTo(u.fact, heart.对谁));
            }
            if (!directAssertion(u, row.value.状态 === '机会已到过' ? heart.开口条件 : heart.事)) return false;
            if (u.fact) return factKnownTo(u.fact, heart.谁) && (row.value.状态 !== '已说出' || !heart.对谁 || factKnownTo(u.fact, heart.对谁));
            const r = u.record;
            return row.value.状态 !== '已说出' || (r?.type === '说' && r.holder_name === heart.谁 && (!heart.对谁 || knownIn(r.audience, heart.对谁)));
        })) continue;
        if (!fresh.some(r => JSON.stringify(r) === JSON.stringify(value))) fresh.push(value);
    }
    if (fresh.length) {
        const key = `mind_stale:${snapshot.planId}`, raw = store.getMeta(key);
        let old; try { old = raw == null ? [] : JSON.parse(raw); } catch { store.logEvent(chatKey, 'verification_invalid_log', { plan: snapshot.planId }); return accepted; }
        if (!Array.isArray(old)) { store.logEvent(chatKey, 'verification_invalid_log', { plan: snapshot.planId }); return accepted; }
        const unique = fresh.filter(r => !old.some(x => JSON.stringify(x) === JSON.stringify(r)));
        if (unique.length) store.setMeta(key, JSON.stringify([...old, ...unique]));
        accepted.push(...fresh.map(r => ({ ref: r.ref, value: r.value })));
    }
    return accepted;
}

// 转向检查里列给它看的"还等着的事"（排着的、在口袋里的、写了前提的），至多 20 件；它答"前提没了"的编号对上这里的才撤（premiseVoids）
export const premiseWaiting = menu => (menu ?? []).filter(m => (m.status === 'waiting' || m.status === 'pocket') && String(m.premise ?? '').trim())
    .slice(0, 20).map(m => ({ ...m }));
export const premiseVoids = (waiting, gone) => (gone?.ids ?? []).map(id => waiting.find(w => w.id === id)).filter(Boolean)
    .map(w => ({ ...w, why: `前提不成立：${gone.why || `「${w.premise}」已经不是这样了`}` }));

// 每个剧情日看一眼节点算成／落空没有（便宜模型，一天一次）：只判断，不写剧情。
// 章程 K1（方案"收尾与聚焦"二.2）：不再挑"接了却没后续的"催规划（每件事只往下长、收不住）——只看规划说了要续的那几件接上没有。
export const NODE_CHECK_SYSTEM = [
    '下面是一部长篇角色扮演眼下这个阶段的目标，以及最近记下的事。判断这个阶段算成了、明显落空了，还是都还没有。',
    '另外看一眼【续了的那几件】（上一份规划里拿出来了还没下文、这一份说要接着写的：原来那件 → 接着它的那件）：在最近记下的事和【还排着的事】里看接着它的那件接上没有（冒出来了、有人接着办、有了结果）。没接上的，把原来那件的题写进"没接上"——只是提醒，不因此改结果。别的事有没有后续不用管。',
    '核全段条件。条件是双方谈妥时，核对本人明确同意同一项。收到、提议和打算不算谈妥，谈妥不代表履行或付清。切换焦点照旧核全段。临时受阻、只拒绝一个办法或还有等效途径时保留待核；必要条件已无法恢复且没有合法替代，或已实际失败时，再核落空。已办事项和独立义务各按自己的依据核。',
    '只按记下的事判断，不猜；拿不准就算"还没"。阶段引用只列本次判断实际用到的编号和完整原句，保留限定和否定；没有可引的编号原话就省去这格。只输出一个 JSON：{"结果": "算成|落空|还没", "依据": "一句，引记下的事", "阶段引用": [{"记录":1,"原文":"本次实际用到的完整原句"}], "没接上": ["续了还没接上的那几件的题"], "漏了": [{"事": "原事文", "谁知道了": "名字", "怎么": "谁说的或亲眼撞见", "依据": "引用聊天或账里的原话"}]}。没有漏了就空数组。',
].join('\n');

const knowersOf = r => [...new Set([r.holder_name, ...(r.audience ?? [])].filter(Boolean))].join('、');
const knownNote = r => knowersOf(r) ? `（可知：${knowersOf(r)}）` : '';
const personSituation = e => e?.status ? `；处境：${e.status === 'away' ? '外头' : e.status}${e.way ? `，${e.way}` : ''}${e.place ? `，确知在${e.place}` : ''}` : '';
const lineOf = r => `· [${r.id}] ${r.when} ${r.holder_name ?? r.holder}：${r.text}${knownNote(r)}`;

// 规划简报：本局此刻的账（只给已经确立的事实和候选状态，给规划者看的幕后材料）。
// s.ts：这一局的时间尺度（章程 G2）；按年、按月走的局，开头先说一句"天"按什么读，"第几天"写成第几年。
const PLAYER_ENTRY_NOTE = [
    '【起步】必要事件、可选机会和固定地点的事，只要希望玩家遇到，就假定玩家毫不知情、照自己的打算行动。写清谁能先迈一步、此刻想做什么及为什么、第一步的目的和眼下凭什么能做，以及这一步之前谁需要知道什么。',
    '「谁」写实际发起人。到现场的事，用「谁去」写前往者，用「由头」写他的当前打算和动机，按上文填「入戏依据」。本人「知情」写清他要用到什么，以及是他新起的念头，还是承接已有事实。新起的念头可以直接写给本人；承接旧事要有本人知情的依据。别把别人的秘密或尚未知晓的现场遭遇写给他。',
    '有资格先行动的人到场前就可拿到本人的打算。固定地点的事实际到场再用「露面」，写当下可见的来意和必要条件。只写可尝试的方向，别预写动作、台词或完成结果，别替玩家决定。安排不出可行的起步路径就先补足；仍写不出就留作不承担必要职责、到期即退的纯探索彩蛋，或撤下。',
    '非联系动作不作唯一入口。真要等玩家主动联系才开始的事，仍可用可选的「起步」。若有人或眼前的变化能让这件事先开始，就照那条路写。',
    '例如 {"起步":{"唯一入口":"玩家主动","主动行动":[{"谁":"玩家","对象":"角色甲","方式":"电话","目的":"联系"}]}}。谁、对象、方式和目的都写清。方式只填电话、消息或上门，后续留给实际联系之后。',
].join('\n');

const RESPONSE_PARTS_NOTE = [
    '「露面」写眼下能看见的来意。角色为什么此刻想开口、有什么开口时能用的准备，写进本人「知情」，连着他怎样知道的写清楚。普通邀请照常让正文接续，可能有不同结果并不需要分项。',
    '「应答」照常写完整一段。没有必须先取得玩家同意才能提供的材料，把「含接受后专属材料」填 false，无需写分项。有就填 true，并用「应答分项」数组按原序逐字写全段，例如一件事里的这三格：{"应答":"地点已公开。甲的安排。乙的安排。","含接受后专属材料":true,"应答分项":[{"请求":null,"内容":"地点已公开。"},{"请求":"参加甲","内容":"甲的安排。"},{"请求":"参加乙","内容":"乙的安排。"}]}。普通内容的「请求」用 null，依旧按原权限和时机提供；每个独立请求单独命名，同一请求即使有几步也只写一项。',
    '专属下文写已经备好的内容或打算，未发生的后续仍是打算。玩家怎样回答、角色怎样接都交给正文，别预写拒绝后的表演，也别把专属内容另写进露面等其他材料。',
].join('\n');

const STAGE_RECEIPT_NOTE = '若算成中有一项只依本次给出的某个原约收件，单独写完整姓名、收件动作和该约的物件或“依本约收件”，再在节点加“随约收件”，逐字列这一项、收件人和原约记录号。格式为 "随约收件":[{"条件":"依本约由角色甲收件","收件人":"角色甲","依据":{"记录":12},"关系":"仅依本约"}]。这项只写一次收件，独立验收和其他要求各自写开。说不准则省略声明。';

export function planSystem(options = {}) {
    const base = options.mode === 'beat' ? [BEAT_INTRO, ...PLAN_TASTE, EVENT_FIELDS, BEAT_EXAMPLE].join('\n') : PLAN_SYSTEM;
    const system = options.accessContract
        ? base.replace('"谁"写被跟着的那个', '「谁」写实际发起的人，仍由被跟着的人带他进场')
            .replace('"谁去"（实际会去的人）', '"谁去"（有理由、也有条件先动身的人）')
            .replace('尚无来路的相遇，留在现场等人走到。', '需要分别知道的活动，各写自己的通知，通知的题名要能区分。')
            .replace(EVENT_CONTRACT_NOTE, [EVENT_CONTRACT_NOTE, RESPONSE_PARTS_NOTE, PLAYER_ENTRY_NOTE,
                '在持续条件的一条依据写本次给出的约定记录号，可以加「约定关系」。完整规划可用【说好的事】里的约定编号，例如「约12」写作 {"记录":12}。「只为办成」只用于整件事唯一用处就是办成这个约定的安排；若还有自己的用处，照常写。「办成后」表示该约定办成是这件事的必要条件。',
                ...(options.mode === 'beat' ? [] : [STAGE_RECEIPT_NOTE])].join('\n\n')) : base;
    return ['plan.dare', 'plan.shape', 'plan.alive'].reduce((text, id, i) => text.replace(tasteBlocks[i], promptText(id, options)), system);
}

// 上一份心思只供规划接着排事。输入顺序是主角团在前、要紧的人在后，超预算从末尾删。
export function previousMindLines(minds = []) {
    const cell = value => typeof value === 'string' ? value.trim() : '';
    const rows = minds.flatMap(p => {
        const cells = MIND_KEYS.filter(k => cell(p?.心思?.[k])).map(k => `${k}${cell(p.心思[k]).slice(0, 80)}`);
        return p?.谁 && cells.length ? [`· ${p.谁}${p.心思.小心思 === true ? '（小心思）' : ''}：${cells.join('；')}`] : [];
    });
    const head = ['【上一份写的心思】', '上一份给这些人写的心思（角色只拿到想要和出发点；其余供你排事）：这一份接着往下写，走到了就换新的，别原样再抄一遍。'];
    while (rows.length && [...head, ...rows].join('\n').length > 900) rows.pop();
    return rows.length ? [...head, ...rows] : [];
}

function briefNode(node) {
    return node ? { ...node, 心事: [...(node.心事 ?? []), ...(node.已说出的心事 ?? [])],
        往后: [...(node.往后 ?? []), ...(node.假设 ?? []).map(h => JSON.stringify({ 假设: h }))] } : null;
}
const heartLabel = h => `${h.编号 ?? '未核'} ${h.谁}（${h.状态 ?? '未核'}；${h.核验依据 ?? ''}；${h.为什么 ?? ''}）`;

function missedSceneLine({ id, title, missed }) {
    return `· [事${id}] 上一份的主线戏《${title.replace(/\s+/g, ' ').trim()}》没演成，原因：${missed.replace(/\s+/g, ' ').trim()}。可在旧件里答换／撤。`;
}

const OPEN_TEXT_LIMIT = 60;

function clippedOpenEventText({ text, ids, required = [] }, max) {
    // 只接受与当前正文、原号都对得上的取材片段，不能将旧正文的限制挪到改过的行上。
    const parts = required.filter(part => part?.body === text && ids.includes(part.sourceId)
        && Number.isInteger(part.start) && Number.isInteger(part.end)
        && part.start >= 0 && part.end > max && part.end > part.start && part.end <= text.length
        && text.slice(part.start, part.end) === part.text).sort((a, b) => a.start - b.start);
    let kept = text.slice(0, max), end = max;
    for (const part of parts) {
        if (part.end <= end) continue;
        if (part.start > end) kept += '…';
        kept += text.slice(Math.max(part.start, end), part.end);
        end = part.end;
    }
    return kept;
}

function planEventLines(items = [], max = Infinity, onOpenEvidence) {
    return items.map(item => {
        const text = item.text.length <= max ? item.text : clippedOpenEventText(item, max);
        if (text.length > max) onOpenEvidence?.(OPEN_BRIEF_BLOCK);
        return '· ' + item.ids.map(id => '[' + id + ']').join(' ') + ' ' + text;
    });
}

function appendEventProgress(out, previous, hasNode) {
    if (!previous?.length) return;
    if (!hasNode) out.push('', '【上一个节点】');
    out.push('这一段实际发生的事', ...planEventLines(previous));
}

export function buildBrief(s, { onIntimateHistory, onOpenEvidence } = {}) {
    const out = [];
    if (s.secretLeaks?.length) out.push(...s.secretLeaks, '');
    const ts = scaleOf(s.ts ?? DAY);
    const start = s.start ?? s.setup?.时间 ?? null;
    const date = dateIn(start, s.day);
    const dayName = d => dateIn(start, d)?.week ?? ts.nth(dayNumber(start, d));
    const setup = date && s.setup?.时间 ? { ...s.setup, 时间: { ...s.setup.时间, 从哪天算: null } } : s.setup;
    const part = s.part ?? (start ? null : s.clock?.now ?? null);
    if (scaleNote(ts)) out.push(scaleNote(ts), '');
    // 节奏口味只在 planSystemOf 的 system 中追加。
    if (setup) out.push(...briefSection(checkIntimate(setup, { names: [...(s.cast ?? []).map(x => x.name), s.userName].filter(Boolean) }), { open: s.openReserve ? x => s.openReserve.has(x.名) : null, skipShut: true }), ...(setup.玩家性别 === '其他' ? ["玩家的角色不用'他''她'称呼，直接叫名字。"] : []), '');
    // 各条线现状（T076）：开局单里的主线、储备线，加上最近几份规划里各排了几件；只摆事实，不评语不命令
    const lineRows = lineStatusLines(s.setup, s.lineHist, { names: (s.cast ?? []).map(x => x.name) });
    if (lineRows.length) out.push(LINES_TITLE, ...lineRows, '');
    if (s.relations?.人?.length) out.push(...relationsSection(s.relations, { current: s.currentRelations, keep: s.relKeep ?? null }),
        ...(s.relations.人.some(p => p.派活?.length) ? ['（表里派活的人，只派自己那一片、那几档的活。）'] : []), '');
    if (s.factions?.length) out.push(...s.factions, '');
    if (s.prices?.length) out.push(...s.prices, '');
    if (s.facts?.length) out.push(...s.facts, '');
    // 备料、参谋备忘放在设定之后、局面之前（三家对比：接在最末尾离输出最近，三家都从里面直接搬，连过时的说法一起）
    if (s.prep?.length) out.push(PREP_NOTE, ...s.prep.flatMap(p => [p, '']));
    out.push(`【本局此刻】${date?.week ?? `剧情${dayName(s.day)}`}${part ? `，${part}` : ''}${s.clock?.weather ? `，${ts.this}${s.clock.weather}` : ''}。玩家：${s.userName ?? '玩家'}。在场：${s.present.join('、') || '不明'}。`,
        date ? `（触发时间写日期和大概时段；事件的"第几天后"从${ts.this}起算，0＝${ts.this}）`
            : `（简报里凡写第几${ts.unit === '天' ? '天' : ts.word}都是这一套数法，和聊天里的日期标签一致；事件的"第几天后"从${ts.this}起算，0＝${ts.this}）`);
    if (s.reason) out.push(`【这次为什么叫你】${REASONS[s.reason] ?? s.reason}${s.verdict ? `（依据：${s.verdict}${s.thread ? `；对得上开局单的储备线「${s.thread}」` : ''}）` : ''}`);
    if (RETIRES_POCKET.has(s.reason)) out.push('上一个节点里还在口袋里、还没放出来的事，这次不答就一并撤下；原样还用得上的在"旧件"里答留，要照现在的局面重写的答换。');
    if (s.notes.length) out.push('', '【玩家最近说的】（原话）', ...s.notes.map(n => `· /${n.kind} ${n.text}`));
    // 兴趣和习惯、往事（读卡写的，D-109、D-112）：各人自己想干的事从这里长
    const likes = e => profileParts(e.interests)['兴趣和习惯'].join('；').slice(0, 220);
    const tales = e => profileParts(e.interests)['往事'].join('；').slice(0, 200);
    const rosterLine = e => `${e.name}：${e.role}，${e.level}${e.hook ? `；钩子：${e.hook}` : ''}${likes(e) ? `；兴趣和习惯：${likes(e)}` : ''}${tales(e) ? `；往事：${tales(e)}` : ''}`;
    out.push('', '【名册】（档位、亲疏、钩子、兴趣和习惯、往事）', ...s.cast.map(e => `· ${rosterLine(e) + personSituation(e)}`),
        // 简报压过时（章程 H4）：最近没露面的只列名字·档位
        ...(s.castQuiet?.length ? [`· 其余的人（${QUIET_NOTE}）：${s.castQuiet.map(e => `${e.name}·${e.role}`).join('、')}`] : []));
    // 这一局到现在：账本里的要事按剧情日排（做了什么、改变了什么、了结了什么、时间、钱），给规划者看清前情；不是原文，是记下的事。
    // 同一人同一句只留头一回（三家对比：同一句"当面办过了"重复了二十来行）
    const story = dedupeStory(s.story ?? []);
    const storyIds = s.storyLayer ? new Set(story.flatMap(day => day.items.map(row => row.id))) : null;
    const groupHistory = planEventLines([
        ...(s.eventGroups?.history ?? []).filter(row => !storyIds || storyIds.has(row.recordId)),
        ...(s.eventGroups?.retellingConditions ?? []),
        ...(s.eventGroups?.retellings ?? []),
    ]);
    if (story.length || groupHistory.length) out.push('', s.storyLayer ? `【这一局到现在】（${s.storyLayer}）` : `【这一局到现在】（从账本里挑的要事，按剧情日排；〔一直〕＝到现在还算数的改变${s.storyCut ? `；更早的零碎事略去了 ${s.storyCut} 条` : ''}）`,
        ...story.flatMap(d => [`${dayName(d.day)}（${d.when}）`, ...d.items.map(r => (r.scene ? `· 〔一场〕${r.place ? `${r.place}：` : ''}${r.text}`
            : `· [${r.id}] ${r.holder_name ?? r.holder}：${r.text}${r.type === '改变' && LASTING.includes(r.duration) ? '〔一直〕' : ''}${knownNote(r)}`))]));
    if (groupHistory.length) out.push(...groupHistory);
    if (s.lasting?.length) out.push('', '【一直有效的改变】（到现在还算数的）', ...s.lasting.map(lineOf));
    if (s.away?.length) out.push('', ...s.away);
    // 看场面冒出来的兴头（D-109）：规划顺着角色真实的心气走——冒过什么、给没给到前台
    if (s.impulses?.length) out.push('', '【最近冒出来的兴头】（看场面冒的；接没接看账本）', ...s.impulses.map(i => `· ${i.kind}：${i.who}——${i.what}${i.used ? '' : '（还没轮到合适的人开口）'}`));
    if (s.scene?.length) out.push('', '【前台最后几条原文】（谁是谁、在哪、在干什么，以这里和账本为准；上一个节点写的局面跟这里对不上的，照这里改；每条截短了）', ...s.scene);
    // 全给，不丢条；多了（40 条以上）每条截短一点。
    const openGroups = s.eventGroups?.open ?? [];
    const openCount = s.open.length + openGroups.length;
    if (openCount) out.push('', `【还开着的想法和答应过的事】${openCount > 40 ? `（${openCount} 条，每条截短了）` : ''}`,
        ...s.open.map(r => openCount > 40 ? lineOf({ ...r, text: String(r.text).slice(0, OPEN_TEXT_LIMIT) }) : lineOf(r)),
        ...planEventLines(openGroups, openCount > 40 ? OPEN_TEXT_LIMIT : Infinity, onOpenEvidence));
    if (s.matters?.length) out.push('', ...s.matters);
    if (s.loose?.length) out.push('', '【没着落的改变】（在场的人自己弄出来、还没人收拾的：弄坏的、弄乱的、借了的。几天没人碰，就该长成后果——有人找上门、东西出毛病、被人钻了空子；不是要角色去修的清单）', ...s.loose.slice(0, 8).map(l => `· ${l.who}留下的：${l.text}（${l.when}）`));
    // 玩家在路标卡上选过的（T074）：只是兴趣方向，不是必须办的清单
    if (s.signPicks?.length) out.push('', '【玩家在路标上选过的】（最近的在后；选了哪条、当时没选的是哪几条。这是玩家的兴趣方向，顺着排，不是必须办的清单；一直没被选的线可以收）', ...s.signPicks.map(pickLine));
    if (s.promises?.length) out.push('', '【说好的事】（角色和玩家自己定下的；编号、谁和谁、什么、约在哪天、眼下到哪一步；最近有了结果的也在这里）', ...s.promises);
    if (s.money.length) out.push('', '【钱上没了结的】', ...s.money);
    if (s.recent?.length) out.push('', '【最近的要紧变化】', ...s.recent.map(lineOf));
    if (s.absent.length) out.push('', '【不在场、有事挂着的人】', ...s.absent.map(p => `· ${p.person}（${p.role}，${p.level}，${p.status ?? '外头'}）上次露面${p.lastSeen}${p.hook ? `；钩子：${p.hook}` : ''}`));
    // 一条长线会跨好几个节点：更早的节点各一行（目标、结局），免得规划者只看得见上一个。
    // 简报压过时（章程 H4）：最近 5 个一行，更早的并成一段"开局到现在"的大意（pastSofar：{ text, count }）
    const sofar = s.pastSofar?.text ? s.pastSofar : null;
    if (s.pastNodes?.length || sofar) out.push('', '【之前的节点】（从早到晚）', ...(sofar ? [`· 第 1${sofar.count > 1 ? `～${sofar.count}` : ''} 个的大意：${sofar.text}`] : []),
        ...(s.pastNodes ?? []).map((n, i) => `· 第 ${i + 1 + (sofar?.count ?? 0)} 个：${n.目标}${n.verdict ? ` → ${n.verdict.result}${n.verdict.why ? `（${n.verdict.why}）` : ''}` : ''}`));
    const node = briefNode(s.lastNode);
    if (s.drive?.length) out.push(...driveLines(s.drive, { focus: node?.焦点线, goal: node?.目标, all: true }));
    if (node?.目标) out.push('', '【上一个节点】', `目标：${node.目标}${node.算成 ? `；算成：${node.算成}` : ''}${node.落空 ? `；落空：${node.落空}` : ''}`,
        ...(node.局面 ? [`当时看的局面：${node.局面}`] : []), ...(node.往后?.length ? [`当时想的往后：${node.往后.join('；')}`] : []),
        // 关系现状原样带上（三家对比：只写"不越界"，界线在哪各理解各的）——这一份接着写，写到分寸的写明界线
        ...(node.关系?.length ? ['当时写的关系现状（原样；这一份照它接着写，写到分寸的写明界线是什么、谁定的、越了算什么）：', ...node.关系.map(r => `· ${r.谁}对${r.对谁}：${r.现在}${r.界线 ? `；界线：${r.界线}` : ''}`)] : []),
        // 旧规划仍可读；外显动作不回放给下一份规划。
        ...(node.心事?.length ? ['心里压着的事及已说出的历史（编号保持；已说出的只作历史约束，不再写成还想第一次说；机会已到过不等于心事已表达）：', ...node.心事.map(r => `· ${heartLabel(r)}：${r.事}${r.对谁 ? `（对${r.对谁}）` : ''}——${HOLD_KEYS.filter(k => k !== '不说时外显' && r[k]).map(k => `${k}：${r[k]}`).join('；')}`)] : []));
    appendEventProgress(out, s.eventGroups?.previous, !!node?.目标);
    // 三样对账（章程 J1：基调和类别要算数、拖着的要收、该来的要来）：数是程序数的，见 categoryCounts、draggingLines、overdueAhead。
    if (s.rhythm?.length) out.push('', `上一份排完，程序看到：${s.rhythm.join('；')}。`);
    const trajectory = pulseLines(s.pulse, s.pulseOptions);
    if (trajectory.length) out.push(...(s.rhythm?.length ? [] : ['', PULSE_HEADING]), ...trajectory);
    // 放在上一个节点之后、它里面的事之前，算进"上一个节点"那一块（不压）
    if (s.mix?.length) out.push('', '【类别排了几件】（开局单的类别，最近两份规划里各排了几件）',
        ...s.mix.map(p => `· ${p.which}：${p.counts.map(([c, n]) => `${c} ${n}`).join('、')}${p.other ? `（另有 ${p.other} 件写的不是开局单里的类别）` : ''}`));
    if (s.dragging?.length) out.push('', '【拖着的线】（同一条线连着好几份规划都还在）',
        ...s.dragging.map(d => `· 「${d.name}」连着 ${d.n} 份规划里都有`));
    if (s.overdue?.length) out.push('', '【该来的还没来】（"往后"里写了好几份、一直没排进来的）',
        ...s.overdue.map(d => `· ${clip(d.text, 160)}——已经在往后里写了 ${d.n} 份`));
    // 主角团、还没下文的口子（章程 K1）：和三样对账挨着，算进"上一个节点"那一块（不压）
    // crew：{ names: 主角团（含玩家的角色）, player: 其中是玩家的角色的那几个名字, last: 上一份 node.主角团, cast, ties }；
    // 只有玩家的角色一个人＝单主角：写"这一局的主角是某某（单主角）"，不出团里两两的关系
    // 玩家的角色（用户 10/12，方案"角色有心思"第四节 1）：规划不知道她是什么样的人，排不出谁会怎么待她、谁知道她吃哪一套。
    // 扩展交来的玩家人设（数据约定第 1 条，meta persona:<窗口>）原文给，截到 PERSONA_MAX 字以内（按句截）；没有就不出这一块。放在【主角团】前面
    if (activeIntimate(s.setup).length && s.intimateProgress?.length) out.push('', intimateProgressBrief(s.intimateProgress, { onHistory: onIntimateHistory }));
    out.push(...personaLines(s.persona, { setup: s.setup }));
    const crew = s.crew?.names?.length ? s.crew : null;
    if (crew) {
        const isPlayer = n => (crew.player ?? [s.userName]).includes(n);
        const entry = n => [...(crew.cast ?? []), ...s.cast].find(e => e.name === n) ?? null;
        const lastOf = n => (crew.last ?? []).find(p => p?.谁 === n) ?? null;
        const said = p => [p.想干 && `想干：${p.想干}`, p.下一步 && `下一步：${p.下一步}`, p.拉她 && `拉她：${p.拉她}`,
            p.团里?.length && `团里：${p.团里.map(t => `跟${t.跟谁}——${t.什么}`).join('；')}`].filter(Boolean).join('；');
        const solo = crew.names.every(isPlayer);
        out.push('', solo ? `【主角团】这一局的主角是${crew.names.join('、')}（单主角）：焦点和大多数事从${playerWord({ setup: s.setup, name: s.userName })}身上长，"围着主角团排"那几条用在${playerWord({ setup: s.setup, name: s.userName })}身上`
            : '【主角团】（故事围着转的这几个人，玩家的角色也在里面；焦点和大多数事从他们身上长）',
            ...(solo ? [] : crew.names.flatMap(n => [`· ${isPlayer(n) ? `${n}（玩家的角色）` : entry(n) ? rosterLine(entry(n)) + personSituation(entry(n)) : n}`,
                ...(lastOf(n) && said(lastOf(n)) ? [`  上一份写的：${said(lastOf(n))}`] : [])])),
            ...(!solo && crew.ties?.length ? ['团里两两眼下的关系：', ...crew.ties.map(t => `· ${t.谁}对${t.对谁}：${clip(t.现在, 160)}`)] : []),
            ...(crew.romance ? [romancePulse(`上一份写的感情线（走到哪了照聊天和账本里发生的；这一段接着往下挪一步，别从头再来，也别原地再写一遍）：${clip(crew.romance, 300)}`, s.pulse?.romanceTurn)] : []));
    }
    const minds = previousMindLines(s.minds);
    if (minds.length) out.push('', ...minds);
    if (s.gaps?.length) out.push('', GAPS_NOTE,
        ...s.gaps.map(g => `· ${g.who}「${g.title}」：挂了${g.age > 0 ? ` ${ts.span(g.age)}` : `不到一${ts.word}`}（收期 ${ts.span(g.close)}${g.age >= g.close ? '，已经过了' : ''}）`
            + `${g.closeText ? `；上一份写的收尾：${clip(g.closeText, 100)}` : g.ifTaken ? `；没写收尾（接了会怎样：${clip(g.ifTaken, 100)}）` : ''}${g.cont >= 1 ? '；已经续过一次，这次只能收' : ''}`));
    // 旧件带一行露面（三家对比：只给题，有的同题重写了七件，口袋里会有两份），并说清怎么处理
    const oldSketch = m => {
        if (m.refusalPending || !['void', 'expired'].includes(m.status)) return '';
        const sentence = (value, left) => { const t = String(value ?? '').trim(); if (t.length <= left) return t; return [...t.matchAll(/[。！？；;]/g)].map(x => t.slice(0, x.index + 1)).filter(x => x.length <= left).at(-1) ?? ''; };
        let line = '旧安排的来由/设想（未据此认定已发生）';
        for (const [label, value] of [['撤下缘由', m.why], ['原来由', m.origin], ['接了会怎样', m.refusalPending || m.response?.refused || m.response?.choices.length ? '' : ifTakenOf(m)]]) {
            const part = sentence(value, 240 - line.length - label.length - 2);
            if (part) line += `；${label}：${part}`;
        }
        return line;
    };
    if (s.menu.length || s.handovers?.length) out.push('', node?.目标 ? '【上一个节点里的事】' : '【上一张菜单的情况】', MENU_NOTE,
        ...s.menu.flatMap(m => [`· ${Number.isSafeInteger(m.id) ? `[事${m.id}] ` : ''}${m.line ? `〔${m.line}〕` : ''}${m.who}「${m.title}」：${responseResultLine(m, m.response)}`,
        ...(!m.refusalPending && String(m.surface ?? '').trim() ? [`  露面：${clip(m.surface, 60)}`] : []), ...(oldSketch(m) ? [`  ${oldSketch(m)}`] : [])]),
        ...(s.handovers ?? []).map(m => m.refusalPending || m.response?.shown || m.response?.completed || m.response?.refused || hasScopedResponse(m.response)
            ? `· [事${m.id}] 「${m.title}」：${responseResultLine(m, m.response)}`
            : m.missed ? missedSceneLine(m) : `· 事${m.id}「${m.title.replace(/\s+/g, ' ').trim()}」：上一份没作答，已不在菜单里，可在旧件里答留／换`));
    if (s.bringNext?.length) out.push('', '【上次你说下次要带上的】', ...s.bringNext.map(x => `· ${x}`));
    // 母题账和骰子（白皮书 §5.7：多样性只能来自程序掷骰＋用过的母题记账）
    if (s.motifs?.length) out.push('', '【用过的母题】（这一局出过的事按类数的，多的在前）', ...s.motifs.slice(0, 16).map(m => `· ${m.motif} ×${m.n}`));
    if (s.dice?.length) out.push('', '【这一份的骰子】（类别 × 调性 × 尺度 × 物件 × 地点；只给你起念头，用得上就用，别为凑数硬排）', ...diceLines(s.dice));
    if (s.reroll) {
        out.push('', `这是重排。上一次（几次）排的是：${s.reroll.titles.map(t => `「${t}」`).join('') || '没有尚未拿出的件'}。玩家要重排，这次换个思路，别照着重写；已经拿出来的那几件照旧接着。`);
        if (s.reroll.changes.length) out.push('开局单在上一次规划之后改过，改动的是：', ...s.reroll.changes, ...(s.reroll.more ? [`还有 ${s.reroll.more} 行。`] : []), '这次要用上。');
    }
    return out.join('\n');
}

const LASTING = ['直到被改变', '永久'];

// 【玩家的角色】那一块（用户 10/12）：标题只写"脾气和喜好"——这一块给规划排谁会怎么待她，不当成可以拿来对付她的东西，标题和说明里不用"弱点"一类的字。
// 人设原文可能分行、带小标题：每行缩两格，免得被当成简报里的一块；{{user}} 换成她的名字
export const PERSONA_MAX = 1500;
export const PERSONA_TITLE = "【玩家的角色】〔玩家〕的脾气和喜好（玩家卡里写的；给你排谁会怎么待〔玩家〕用，原文）";
// 截到 max 字以内：落在最后一个句末（句号、问号、叹号、分号、省略号、换行）；句末离得太远（前一半里都没有）就硬截
export function clipSentences(text, max) {
    const s = String(text ?? '');
    if (s.length <= max) return s;
    const head = s.slice(0, max);
    const at = Math.max(...['。', '！', '？', '!', '?', '；', ';', '…', '\n'].map(c => head.lastIndexOf(c)));
    return at >= max / 2 ? head.slice(0, at + 1).trimEnd() : head;
}
export function personaLines(p, { setup = null } = {}) {
    const name = String(p?.name ?? '').trim();
    const raw = String(p?.text ?? '').replace(/\{\{user\}\}/gi, name || playerWord({ setup, name })).replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (!raw) return [];
    const text = clipSentences(raw, PERSONA_MAX);
    return ['', renderPronouns(PERSONA_TITLE, { setup, name }), ...(name ? [`  名字：${name}`] : []), ...text.split('\n').map(l => `  ${l}`.trimEnd()),
        ...(text.length < raw.length ? ['  （后面太长，略去了）'] : [])];
}
const clip = (t, n) => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };

// 上一份的事怎么处理（三家对比：只给题、没说会不会留着，同一拍子被重写，口袋里出两份；第二轮：说了"别重复"照样重写，
// 过时的旧件也没人撤——章程 H3 改成每件还排着的都答留／撤／换，程序照答办）
// 章程 K1：拿出来了、用上了的不再一律"接着写后续"（每件事只往下长、收不住）——还没下文的在【还没下文的口子】里答收还是续
export const MENU_NOTE = '（拿出来却没着落的，在口子里答收或续；撤下、过期只是旧安排的结局，结合撤下缘由与事实，看尚合理的影响能怎样接续。玩家已放下的尊重其选择。还排着、在口袋里的逐件答留、撤或换，留下的沿用。）';

// ---------- 还没下文的口子（章程 K1，方案"收尾与聚焦"二.2） ----------
// 拿出来了（shown／used）、记成了"碰上的事"（matters.mjs）、还没了结的那几件：规划逐件答收还是续，程序照答办（K2）。
// 只认记成了"碰上的事"的（程序只收得了这些；没记成的多半是启用"碰上的事"以前拿出来的老件）；它那条"碰上了"被了结关上了就算完。
// 旧的在前，至多 GAP_MAX 件。挂了多久按这一局的单位数（today、dayOf 是这一局的格）；close：收期几格（节奏表的 close，K2 加；没有就按档 CLOSE_UNITS）；
// cont(编号)：续过几次（meta matter_cont:<窗口>:<编号>，K2 写）。
export const GAP_MAX = 12;
export const CLOSE_UNITS = Object.freeze({ 慢: 3, 中: 2, 快: 1 });
export const closeTextOf = m => String(m?.closeText ?? m?.close_text ?? '').trim();
export const GAPS_NOTE = '【还没下文的口子】（拿出来了、还没了结的事，旧的在前；每件在"口子"里答：收——"落地"写它是怎么落地的；续——这一份排一件接着它的，"续成"写那件的题。一件最多续一次）';
const MISSED_KIND = '没人接';   // matters.MISSED：沉了没人接，牵头的人心里那一笔，不算这件事拿出来了
export function openGaps(menu, visible, { dayOf = () => 0, today = 0, close = CLOSE_UNITS.中, cont = () => 0, max = GAP_MAX, refusalHold = () => false } = {}) {
    const recs = new Map();
    for (const r of visible ?? []) {
        const id = r?.matter?.menu;
        if (id == null || r.matter.kind === MISSED_KIND || r.superseded_by) continue;
        if (!recs.has(id)) recs.set(id, []);
        recs.get(id).push(r);
    }
    const ended = r => !!r.closed_by && !r.closed_by.kind;   // matters.settledMatter：了结关上的（回答、证实带着 kind，不算）
    const open = m => { const rs = recs.get(m.id) ?? []; return rs.some(r => !ended(r)) && !rs.some(r => !r.matter.kind && ended(r)); };
    return (menu ?? []).filter(m => !refusalHold(m.id) && (m.status === 'shown' || m.status === 'used') && Number.isFinite(m.settled_pos) && open(m)
        && !(m.response ? (m.response.refused || m.response.completed) : refusedOf(m, recs.get(m.id))))
        .sort((a, b) => a.settled_pos - b.settled_pos || a.id - b.id).slice(0, max)
        .map(m => ({ id: m.id, who: m.who, title: m.title, age: Math.max(0, today - dayOf(m.settled_pos)), close: Math.max(1, Number(close) || CLOSE_UNITS.中),
            closeText: hasScopedResponse(m.response) && !m.response.accepted ? '' : closeTextOf(m),
            ifTaken: hasScopedResponse(m.response) && !m.response.accepted ? '' : ifTakenOf(m), cont: Math.max(0, Number(cont(m.id)) || 0) }));
}
// 备料、参谋备忘：放在设定之后、局面之前，标明时效
export const PREP_NOTE = '【下面是规划前另查的备料】（从开局单、卡、资料里挑的候选，里面的说法可能还是开局时的样子；和账本、局面对不上的，以账本为准）';
// 已经攒好的简报（要规划那一下攒的）补上备料：插在【本局此刻】前面；找不到就接在末尾
export function placePrep(brief, extras = []) {
    const add = extras.filter(Boolean);
    if (!add.length) return brief;
    const block = [PREP_NOTE, ...add.flatMap(p => [p, ''])].join('\n');
    const at = String(brief).indexOf('【本局此刻】');
    return at < 0 ? `${brief}\n\n${block}` : `${brief.slice(0, at)}${block}\n${brief.slice(at)}`;
}
// "这一局到现在"按（谁、哪句）去重，只留头一回；去完空了的那天不列
export function dedupeStory(days) {
    const seen = new Set();
    return days.map(d => ({ d, items: (d.items ?? []).filter(r => { const k = `${r.holder_name ?? r.holder}\u0000${String(r.text ?? '').trim()}`; if (seen.has(k)) return false; seen.add(k); return true; }) }))
        .filter(x => x.items.length || !x.d.items?.length).map(x => ({ ...x.d, items: x.items }));
}

// ---------- 简报里的三样对账（章程 J1，用户 10/12） ----------
// 起因：开局单的基调写的是日常、喜剧、热血，规划却连着几份排伤病；开局单写好要来的主线在"往后"里推了六份没排进来。
// 提示词里说了（PLAN_TASTE）还不够，程序把账摆到规划者眼前：
//   类别排了几件——最近两份规划里开局单的各类别排了几件（没写类别的旧件不算），没排到的写 0；
//   拖着的线——同一条线连着三份以上（含上一份）都在，点名让它收尾或转到幕后；
//   该来的还没来——"往后"里同一件写了三份以上（上一份还在写），点名这一份排它的第一步。
// 都是纯函数；plans 是最近的几份规划，新的在前：[{ node: { 线, 往后 }, items: [{ category }] }]。
export const DRAG_PLANS = 3;     // 同一条线连着几份算拖着
export const AHEAD_PLANS = 3;    // "往后"里同一件写了几份算该来没来
export const AHEAD_MAX = 4;      // 该来的还没来至多列几条
export const LOOKBACK_PLANS = 8; // 往回看几份规划

// 一件事的"类别"撑没撑到开局单里的某一样：写的里头有它（"甲类、乙类"撑两样），或者写的是它的一截（两个字以上）
const catParts = cat => String(cat ?? '').split(/[、，,／/|｜;；\s]+/).map(x => x.trim()).filter(Boolean);
export const coversCategory = (cat, c) => {
    const want = String(c ?? '').trim(), got = String(cat ?? '').trim();
    return !!want && !!got && (got.includes(want) || catParts(got).some(p => p.length >= 2 && want.includes(p)));
};
const categoryList = categories => [...new Set((Array.isArray(categories) ? categories : []).map(c => String(c ?? '').trim()).filter(Boolean))];
// 开局单里这一份一件都没撑到的类别（parsePlan 记提醒用）
export const missedCategories = (items, categories = []) => categoryList(categories).filter(c => !(items ?? []).some(i => coversCategory(i.category, c)));
// 最近两份规划里各类别排了几件：[{ which: 上一份｜再上一份, counts: [[类别, 件数]], other: 写了类别、但不是开局单里的那几件 }]。
// 没有开局单类别不给；一件都没写类别的那份（有这一格以前的旧规划）不列——列出来全是 0，是假的
export function categoryCounts(plans, categories = []) {
    const cats = categoryList(categories);
    if (!cats.length) return [];
    return (plans ?? []).slice(0, 2).map((p, i) => ({ which: i ? '再上一份' : '上一份', items: (p?.items ?? []).filter(m => String(m?.category ?? '').trim()) }))
        .filter(p => p.items.length)
        .map(p => ({ which: p.which, counts: cats.map(c => [c, p.items.filter(m => coversCategory(m.category, c)).length]),
            other: p.items.filter(m => !cats.some(c => coversCategory(m.category, c))).length }));
}
// 字的二元组：只在连着的字里取（标点、空格断开）
const wordRuns = t => String(t ?? '').match(/[\p{L}\p{N}]+/gu) ?? [];
const charPairs = t => new Set(wordRuns(t).flatMap(w => { const c = [...w]; return c.slice(0, -1).map((x, i) => x + c[i + 1]); }));
const jaccard = (a, b) => {
    const x = charPairs(a), y = charPairs(b);
    if (!x.size || !y.size) return 0;
    let n = 0;
    for (const w of x) if (y.has(w)) n++;
    return n / (x.size + y.size - n);
};
const namesIn = (t, names) => [...new Set(names)].filter(n => n && String(t ?? '').includes(n)).sort();
// 同一条线：名字一样；去掉标点后一个包含另一个（短的至少两个字）；或者字的二元组重合（Jaccard）≥ 0.5——
// 后一种两边点到的名册里的人得一样（"甲的活计""乙的活计"二元组重合一半，却是两条线）
export function sameLine(a, b, names = []) {
    const x = wordRuns(a).join(''), y = wordRuns(b).join('');
    if (!x || !y) return false;
    if (x === y) return true;
    const [short, long] = x.length <= y.length ? [x, y] : [y, x];
    if (short.length >= 2 && long.includes(short)) return true;
    if (namesIn(x, names).join('\u0000') !== namesIn(y, names).join('\u0000')) return false;
    return jaccard(x, y) >= 0.5;
}
// "往后"里同一件：字的二元组 Jaccard ≥ 0.3；或者两句都点到两个以上同样的名册里的人、名字以外还有一个同样的二字词
export function sameAhead(a, b, names = []) {
    if (jaccard(a, b) >= 0.3) return true;
    if (namesIn(a, names).filter(n => String(b ?? '').includes(n)).length < 2) return false;
    const strip = t => [...names].filter(Boolean).sort((p, q) => q.length - p.length).reduce((s, n) => s.split(n).join(' '), String(t ?? ''));
    const y = charPairs(strip(b));
    return [...charPairs(strip(a))].some(w => y.has(w) && !weakPair(w));
}
// 拖着的线：上一份里的每条线，往回一份一份找同一条（接着上一份认出的那个名字比，名字慢慢变了也跟得上），连着几份；
// 到 DRAG_PLANS 份的列出来：[{ name: 上一份里的线名, n: 连着几份 }]
export function draggingLines(plans, { names = [] } = {}) {
    const recent = (plans ?? []).slice(0, LOOKBACK_PLANS).map(p => (Array.isArray(p?.node?.线) ? p.node.线 : []).map(l => String(l?.名 ?? '').trim()).filter(Boolean));
    const out = [];
    for (const name of recent[0] ?? []) {
        let cur = name, n = 1;
        for (const lines of recent.slice(1)) {
            const hit = lines.find(l => sameLine(cur, l, names));
            if (!hit) break;
            cur = hit;
            n++;
        }
        if (n >= DRAG_PLANS && !out.some(o => sameLine(o.name, name, names))) out.push({ name, n });
    }
    return out;
}
// 该来的还没来：上一份"往后"里的每一句，往回看几份里有几份写过同一件（不必连着：中间一份漏写了也是还没来）；
// 到 AHEAD_PLANS 份的列出来，写得最久的在前，至多 AHEAD_MAX 条：[{ text: 上一份那一句, n: 写了几份 }]
export function overdueAhead(plans, { names = [] } = {}) {
    const recent = (plans ?? []).slice(0, LOOKBACK_PLANS).map(p => (Array.isArray(p?.node?.往后) ? p.node.往后 : []).map(x => String(x ?? '').trim()).filter(Boolean));
    const out = [];
    for (const text of recent[0] ?? []) {
        const seen = [text];
        for (const list of recent.slice(1)) {
            const hit = list.find(x => seen.some(g => sameAhead(g, x, names)));
            if (hit) seen.push(hit);
        }
        if (seen.length >= AHEAD_PLANS && !out.some(o => sameAhead(o.text, text, names))) out.push({ text, n: seen.length });
    }
    return out.sort((a, b) => b.n - a.n).slice(0, AHEAD_MAX);
}

// 各条线现状（T076）：开局单里的线现在什么样，只摆事实。主线（"只当主题"的）一行：线名、内容、最近几份规划里排过几件、最近一次是哪一份；
// 储备线再带开局单的原话：条件（没写就写"条件没写"）、门槛、露法、必用／可选、终局专用。数法和拖着的线同一套：看最近 LOOKBACK_PLANS 份规划里
// 每件事写的"线"，名字对得上（sameLine）才算；不另立账。plans 新的在前：[{ items: [{ line }] }]；没给就不写数。
export const LINES_TITLE = '【各条线现状】（开局单里的线，和它们最近在规划里排了几件；条件、门槛是开局单自己写的原话。条件看着对上了的储备线，可以在"线"里写它的名字起这条线，下一次给你全文）';
const LINE_CLIP = { 内容: 80, 条件: 120, 门槛: 120, 露法: 100 };
export function lineCounts(plans, name, { names = [] } = {}) {
    const recent = (plans ?? []).slice(0, LOOKBACK_PLANS);
    if (!recent.length) return null;
    const per = recent.map(p => (p?.items ?? []).filter(m => String(m?.line ?? '').trim() && sameLine(String(m.line), name, names)).length);
    const total = per.reduce((a, b) => a + b, 0), at = per.findIndex(n => n > 0);
    return { plans: recent.length, total, last: at < 0 ? null : at + 1 };
}
export function lineStatusLines(setup, plans, { names = [] } = {}) {
    const tail = x => {
        const c = lineCounts(plans, x.名, { names });
        if (!c) return null;
        return c.total ? `最近 ${c.plans} 份排过 ${c.total} 件，最近一次是${c.last === 1 ? '上一份' : `往前第 ${c.last} 份`}` : `最近 ${c.plans} 份没排过`;
    };
    const cell = (k, v) => clip(v, LINE_CLIP[k]);
    const main = (setup?.主线 ?? []).filter(x => x?.名).map(x => `· 主线「${x.名}」：${[cell('内容', x.内容), tail(x)].filter(Boolean).join('；')}`);
    const reserve = (setup?.储备线 ?? []).filter(x => x?.名).map(x => `· 储备线「${x.名}」：${[cell('内容', x.内容), x.条件 ? `条件：${cell('条件', x.条件)}` : '条件没写',
        x.门槛 && `门槛：${cell('门槛', x.门槛)}`, x.露法 && `露法：${cell('露法', x.露法)}`, x.可选 ? '可选' : '必用', x.终局 && '终局专用', !x.可选 && tail(x)].filter(Boolean).join('；')}`);
    return [...main, ...reserve];
}

// 账本要事（规划简报"这一局到现在"）：做、改变、了结、时间、钱，按剧情日分组；太多时先略去早先的零碎（做、短暂的改变），
// 会持续的改变、了结、时间、钱都留着。dayOf(位置)→剧情日，when(日差)→"昨天"之类。
export const DIGEST_TYPES = new Set(['做', '改变', '了结', '时间', '钱', '关系']);
// 必留的：改变（会持续的）、了结、时间、钱、关系；做的、短暂的改变是零碎事
const mustKeep = r => r.type !== '做' && !(r.type === '改变' && !LASTING.includes(r.duration));
export function storyDigest(records, { dayOf, today, when, max = 220 }) {
    let keep = records.filter(r => DIGEST_TYPES.has(r.type));
    let cut = 0;
    if (keep.length > max) {
        const essential = keep.filter(mustKeep), minor = keep.filter(r => !mustKeep(r));
        const room = Math.max(0, max - essential.length);
        cut = minor.length - room;
        keep = [...essential, ...minor.slice(minor.length - room)].sort((a, b) => a.pos - b.pos || a.id - b.id);
    }
    const days = new Map();
    for (const r of keep) {
        const d = dayOf(r.pos);
        if (!days.has(d)) days.set(d, []);
        days.get(d).push(r);
    }
    return { days: [...days].map(([day, items]) => ({ day, when: when(today - day), items })), cut };
}

// ---------- 规划简报的预算（章程 H4，用户 10/11） ----------
// 简报至多 BRIEF_CHARS 字（可配：planner.briefChars）。没超：一个字不动（和以前一样）。超了按"远的先压"收，压过就记一句、面板上提示一下。
// 每块一个配额（占总预算的份）：
//   设定        0.17   本局设定、时间尺度、节奏、势力账、行情、常识……（不压，超了照给、只提示）
//   关系表      0.17   人物关系表、关系的最新变化（压：只给活着的人）
//   名册        0.07   名册（压：只给活着的人，其余一行"名字·档位"）
//   这一局到现在 0.20   账本要事、一直有效的改变（压：最近 R 格逐条、再往前到上一个节点开始按场次、更早的看之前的节点）
//   之前的节点   0.03   一个节点一行（压：最近 5 个一行，更早的并成一段大意）
//   上一个节点   0.10   上一个节点、它里面的事、下次带上的、类别排了几件、拖着的线、该来的还没来、主角团、还没下文的口子（不压）
//   开着的事     0.10   还开着的想法、碰上了的、说好的、钱、没着落的、不在场挂着的（不压）
//   备料        0.06   规划前另查的备料、参谋备忘（压：截半）
//   其余        0.10   本局此刻、前台最后几条、兴头、母题、骰子……
// 压的先后：名册关系表 → 这一局到现在（逐条那层 R → R-1 → … → 1 格） → 之前的节点 → 备料。头一轮只压超了自己配额的块，
// 还超就第二轮不看配额接着压。设定、上一个节点、开着的事不压。
export const BRIEF_CHARS = 60000;
const OPEN_BRIEF_BLOCK = '开着的事';
export const BRIEF_SHARES = Object.freeze({ 设定: 0.17, 关系表: 0.17, 名册: 0.07, 这一局到现在: 0.2, 之前的节点: 0.03, 上一个节点: 0.1, [OPEN_BRIEF_BLOCK]: 0.1, 备料: 0.06, 其余: 0.1 });
export const UNSQUEEZED = ['设定', '上一个节点', OPEN_BRIEF_BLOCK];
const BLOCK_OF = {
    这一局的时间: '设定', 这局的节奏: '设定', 本局设定: '设定', 各条线现状: '设定', 势力账: '设定', 镜头外的动向: '设定', 还在路上的话: '设定', 行情: '设定', 这个世界的常识: '设定',
    人物关系表: '关系表', 关系的最新变化: '关系表', 名册: '名册',
    这一局到现在: '这一局到现在', 一直有效的改变: '这一局到现在', 之前的节点: '之前的节点',
    上一个节点: '上一个节点', 上一个节点里的事: '上一个节点', 上一张菜单的情况: '上一个节点', 上次你说下次要带上的: '上一个节点',
    类别排了几件: '上一个节点', 拖着的线: '上一个节点', 该来的还没来: '上一个节点', 走势对账: '上一个节点',   // 对账跟着上一个节点，不压
    主角团: '上一个节点', 还没下文的口子: '上一个节点',   // 章程 K1：主角团、还没下文的口子，和三样对账挨着，不压
    玩家的角色: '上一个节点',   // 玩家的人设（用户 10/12）：挨着主角团，不压
    还开着的想法和答应过的事: '开着的事', '碰上了、还没下文的事': '开着的事', 没着落的改变: '开着的事', 说好的事: '开着的事', 钱上没了结的: '开着的事', '不在场、有事挂着的人': '开着的事',
};
// 简报 → 各块多少字（按【标题】认块；备料那段从它的说明起到【本局此刻】为止，里面各家的标题不一）
export function briefBlocks(text) {
    const sizes = Object.fromEntries(Object.keys(BRIEF_SHARES).map(k => [k, 0]));
    let cur = '设定', prep = false;
    for (const line of String(text ?? '').split('\n')) {
        const m = line.match(/^【([^】]+)】/);
        if (m) {
            if (line.startsWith(PREP_NOTE.slice(0, 12))) prep = true;
            else if (m[1] === '本局此刻') prep = false;
            cur = prep ? '备料' : BLOCK_OF[m[1]] ?? '其余';
        }
        sizes[cur] += line.length + 1;
    }
    return sizes;
}
export const QUIET_NOTE = '最近没露面、上一个节点里也没有，只列名字·档位；要排他们的事，先问参谋要他们的底子，问不了就只用名字和档位，别编来历';
const SCENE_LINE = 320;   // 一场经过一行，至多这么长

// "这一局到现在"分三层（章程 H4；只在简报超了预算时用）。格＝这一局的单位（dayOf 数出来的就是这一局的格：天尺度是天，年尺度是年）。
//   最近 recent 格：账本要事逐条（和以前一样）；
//   再往前到上一个节点开始（nodeStart，那一格）为止：按场次经过给，一场一行；没写经过的那几条退回逐条，但只给必留的；
//   更早的不列（看【之前的节点】）。
// 一直算数的改变不按远近，单列一块（lasting）：去重，只留还成立的。
export function storyLayers(records, { dayOf, today, when, recent, nodeStart = -Infinity, episodes = [], max = 220 }) {
    const lastingChange = r => r.type === '改变' && LASTING.includes(r.duration);
    const from = today - Math.max(1, recent) + 1;
    const rest = records.filter(r => DIGEST_TYPES.has(r.type) && !lastingChange(r));
    const near = storyDigest(rest.filter(r => dayOf(r.pos) >= from), { dayOf, today, when, max }).days;
    const covered = r => episodes.some(e => r.pos >= e.from_pos && r.pos <= e.to_pos);
    const scenes = episodes.filter(e => String(e.text ?? '').trim() && dayOf(e.from_pos) < from && dayOf(e.to_pos) >= nodeStart)
        .map(e => ({ scene: true, pos: e.from_pos, day: Math.max(dayOf(e.from_pos), nodeStart), place: String(e.place ?? '').trim(), text: clip(e.text, SCENE_LINE) }));
    const loose = rest.filter(r => { const d = dayOf(r.pos); return d >= nodeStart && d < from && mustKeep(r) && !covered(r); }).map(r => ({ ...r, day: dayOf(r.pos) }));
    const mid = new Map();
    for (const x of [...scenes, ...loose].sort((a, b) => a.pos - b.pos)) { if (!mid.has(x.day)) mid.set(x.day, []); mid.get(x.day).push(x); }
    const days = [...[...mid].sort((a, b) => a[0] - b[0]).map(([day, items]) => ({ day, when: when(today - day), items })), ...near];
    const lasting = stillStanding(records.filter(lastingChange)).map(r => ({ ...r, when: when(today - dayOf(r.pos)) }));
    return { days, lasting };
}
// 一直算数的改变里还成立的：了结了的不要；同一人同一句只留一条；同一人同一类生活状况（住处……）只留最晚的
export function stillStanding(list) {
    const byKey = new Map();
    for (const r of [...list].sort((a, b) => a.pos - b.pos || a.id - b.id)) {
        if (r.closed_by) continue;
        const who = r.holder_name ?? r.holder;
        byKey.set(r.life?.kind ? `life\u0000${r.life.who ?? who}\u0000${r.life.kind}` : `text\u0000${who}\u0000${String(r.text ?? '').trim()}`, r);
    }
    return [...byKey.values()].sort((a, b) => a.pos - b.pos || a.id - b.id);
}
// 简报里"这一局到现在"标题括号里那句（三层时）
export function layerNote(recent, ts = DAY, { node = false } = {}) {
    const t = scaleOf(ts);
    return `从账本里挑的，按${t.story}排：最近 ${recent} ${t.word}逐条给；再往前${node ? '到上一个节点开始' : ''}按场次经过给，〔一场〕一行，没写经过的那几${t.word}只给要紧的`
        + `${node ? '；更早的看【之前的节点】' : ''}；一直算数的改变单列在【一直有效的改变】`;
}

// "开局到现在"的大意（章程 H4）：之前的节点多了，最近 5 个各一行，更早的并成一段。便宜那档写，一个节点续写一回（只给上一段大意＋这个节点的目标和结果）。
export const SOFAR_SYSTEM = [
    '你在给一部长篇角色扮演续写"开局到现在"的大意，给后台写规划的人看前情。',
    '下面是到上一回为止的大意（可能还没有），和接下来这个阶段的目标、结果。把这个阶段并进去，重写成一段连贯的大意：按先后，人和人之间、各人的处境怎么一步步走到现在；早的并得粗些，近的留清楚些。',
    '只用给你的内容，不加没写的事，不评价。四百字以内，只输出这一段。',
].join('\n');
export function sofarPrompt(prev, node) {
    const v = node.verdict;
    return [
        '【到上一回为止的大意】', String(prev ?? '').trim() || '（还没有：这是头一个阶段）', '',
        '【这个阶段】', `目标：${node.目标}`, `结果：${v?.result ? `${v.result}${v.why ? `（${v.why}）` : ''}` : '没有判定（换成了下一个节点）'}`,
    ].join('\n');
}
export const parseSofar = text => String(text ?? '').replace(/^\s*```[a-z]*\s*|\s*```\s*$/gi, '').replace(/^【[^】]*】\s*/, '').trim().slice(0, 800);

const REASONS = {
    first: '这一局还没有规划：从开场出发，规划第一个节点。',
    node_done: '上一个节点算成了：规划下一个节点。',
    node_failed: '上一个节点明显落空了：从眼下的局面重新规划一个节点。',
    used_up: '手上的事都有了结果：重新安排接下来的一段。上一段写了目标的，先对照已有结果看它到了哪一步，没达成就接着往下走，已经达成就接下一段。已有的结果都要承接。',
    notes: '玩家用 /聊 说了新的想法：照着调整，规划这个节点。',
    turn: '玩家的角色认真提出了一个新的长期方向（见依据）：接住它，规划一个节点——可以和手上的线并行，也可以放到前面；对得上开局单哪条储备线，就照那条的写法（条件、露法、门槛、拉扯）来；它是引力，不是轨道，别一口气写完。',
    // 用户 10/4：两人当场在一起了，规划里"关系慢慢来"、"他去附近租房"一截对不上，转向检查却只看玩家有没有提出新方向
    shift: '原节点的目标已经被明确事实推翻（见依据）：从眼下的局面规划新的节点。已经发生的事照事实接，还独立成立的候选先保留并逐件核，不把局部变化当成整个目标失效。',
    user: '玩家在面板上要一份新的规划。',
    // 9/27 审计：角色自己起的新念头要等这个节点放完才进规划。分量够的，给眼下这个节点补几件，不整个重排。
    idea: '一个角色认真起了一个新念头（见依据）；从这个念头长出来的事由他牵头，或者因此找上门，别一口气办完。是否缺料先按上面的短拍任务判断，不必为这个信号单独凑件数。',
    // 用户 10/6（N-293）：一个人去了某个地方，开局单里一条储备线的条件写着"在那儿"，规划里却一件都没有——剧情走到储备线写明的地方，展开那条线、补几件
    place: '剧情走到了开局单里一条储备线写明的地方（见依据，下面给了那条线的全文）。到了地点只满足地点这一项，其他条件、门槛和知情仍要核；用不用、怎么用看眼前，不因到了地方就展开。',
    // 玩家停得够久、一直没有新事（路标卡 guide.stall，T077）：口袋递不动了，给眼下这个节点补几件此刻就能用上的
    stall: '玩家已经连着好几轮没有新的事情发生了；先看这一场是不是该被尊重，要补就从【世界里的劲】里长出来，接着焦点线走，不要每股劲各生一件。',
    // 旧规则留下的（按剧情日、按菜单剩几条叫的）
};

// 规划的 JSON：先原样，再修正文里的半角引号。
function looseJson(body) {
    try { return JSON.parse(body); } catch {}
    try { return JSON.parse(repairQuotes(body)); } catch {}
    return null;
}
// 写到一半被截断（到了输出上限）：截到"事件"里最后一件写完整的，补上括号；事件前面的各格照用。
export function salvageEvents(text) {
    const at = text.indexOf('"事件"');
    if (at < 0) return null;
    for (let end = text.lastIndexOf('}'); end > at; end = text.lastIndexOf('}', end - 1)) {
        const raw = looseJson(`${text.slice(0, end + 1)}]}`);
        if (raw && Array.isArray(raw['事件'])) return { ...raw, 截断: true };
    }
    return null;
}

// 六格（章程 F1，用户 10/10）：用意、触发、时效、前提、接了会怎样、没接会怎样。程序照格办事：
// 用意定进口袋的先后和份数；时效定什么时候过期（和沉底分开）；前提没了就撤。
// 沉底、没接会怎样都写世界或局面的后果。角色怎么回应玩家由前台演。
// 菜单项上的字段：purpose、trigger（{scene, goal, time}）、ttl（{kind, follow, what}）、premise、ifTaken、ifSunk。
export const PURPOSES = ['主线', '关系', '亲密', '意外', '氛围'];
export const TTL_KINDS = ['只在那场戏', '当天', '三天内', '一直'];
export const SCENE_TTL = '只在那场戏';
const PART_WORDS = [['凌晨', '凌晨'], ['今早', '早上'], ['清早', '早上'], ['早上', '早上'], ['上午', '上午'], ['中午', '中午'], ['下午', '下午'], ['傍晚', '傍晚'], ['黄昏', '傍晚'], ['今晚', '晚上'], ['晚上', '晚上'], ['夜里', '深夜'], ['半夜', '深夜'], ['深夜', '深夜']];
const TIME_TEXT = /第[一二三四五六七八九十\d]+天|[今明昨]天|[今明昨][早晚]|凌晨|早上|上午|中午|下午|傍晚|黄昏|晚上|夜里|半夜|深夜|点钟|[\d一二三四五六七八九十]+点|时段|那一?天/;
// 用意只该是四个词之一（章程 H5，第三轮对比：有一家把用意写成了句子，整份一件都没收下）：写成别的按字面归——
// 主线／关系（两人、亲近）／意外（惊喜、变故）／氛围（日常、生活）；归不出来的返回空，parsePlan 记成氛围、不整件退
export function purposeOf(v) {
    const s = typeof v === 'string' ? v.trim() : '';
    if (PURPOSES.includes(s)) return s;
    return /主线/.test(s) ? '主线' : /关系|两人|亲近/.test(s) ? '关系' : /意外|惊喜|变故/.test(s) ? '意外' : /氛围|日常|生活/.test(s) ? '氛围' : /^主/.test(s) ? '主线' : '';
}
// 知情、来由里"某人不知道……"那半句删掉（章程 H5：不知道的事一写出来，就把它交给了前台）：从那半句起头删到句号、分号、换行；
// 前面剩下的逗号去掉，连着的句末留最后一个。整格只剩这类句子就成了空的
const UNKNOWN_CLAUSE = /(?<=^|[，,。；;！!？?\n])[^，,。；;！!？?\n]*?(?:不知道|不知情|不晓得|蒙在鼓里)[^。；;\n]*/g;
export const stripUnknown = (text, registered = null) => String(text ?? '').replace(UNKNOWN_CLAUSE,
    clause => registered ? clause.split(/[，,]/).filter(registered).join('，') : '')
    .replace(/[，,]+(?=[。；;\n]|$)/g, '').replace(/[。；;]+(?=[。；;])/g, '').replace(/^[，,。；;\s]+/, '').trim();

const unknownClaim = /^(\S+?)(?:还|仍|并|却|也)?(?:不知道|不知情|不晓得|蒙在鼓里)[：:\s]*(.*)$/;
const factText = text => text.trim().replace(/[。！!]$/, '').trim();

// 只对来由放行。对不上具体的人和整件事，照旧删；同一个词或一截相似的文字都不算登记。
function registeredOrigin(held, lines, samePerson, nonPlayer) {
    const claims = held.filter(r => r.处置 !== '直说' && r.对谁 && nonPlayer(r.谁))
        .map(r => ({ who: r.对谁, fact: factText(r.事) }));
    for (const line of lines) {
        const parts = line.走向.split(/[，,。；;\n]/).map(s => s.trim()).filter(Boolean);
        const versions = parts.filter(s => !unknownClaim.test(s)).map(s => s.match(/^(\S+?)(?:已经|早就|才)?知道[：:\s]*(.+)$/))
            .filter(m => m && nonPlayer(m[1]));
        for (const part of parts) {
            const unknown = part.match(unknownClaim);
            if (!unknown) continue;
            const [, who, text] = unknown;
            const fact = factText(text);
            if (versions.some(([, holder, version]) => !samePerson(holder, who) && factText(version) === fact)) claims.push({ who, fact });
        }
    }
    if (!claims.length) return null;
    return clause => {
        const unknown = clause.trim().match(unknownClaim);
        if (!unknown) return false;
        const [, who, text] = unknown;
        const fact = factText(text);
        return fact.length >= 4 && claims.some(c => c.fact === fact && samePerson(c.who, who));
    };
}
// 应答超过 120 字（章程 H5：提示词要至多 60 字，有的写到两倍）：截到 120 字以内最后一个句末；一个句末都没有就硬截
export const RESPOND_MAX = 120;
export function clipRespond(text) {
    const s = String(text ?? '');
    if (s.length <= RESPOND_MAX) return s;
    const head = s.slice(0, RESPOND_MAX);
    const at = Math.max(...['。', '！', '？', '!', '?'].map(c => head.lastIndexOf(c)));
    if (at < 0) return head;
    return s.slice(0, at + 1 + (/^[”」』"]/.test(s.slice(at + 1)) && at + 1 < RESPOND_MAX ? 1 : 0));
}
export function triggerOf(v) {
    const t = x => (typeof x === 'string' ? x.trim().slice(0, 120) : '');
    let out = {};
    if (v && typeof v === 'object' && !Array.isArray(v)) out = { scene: t(v['场景']), goal: t(v['目标']), time: t(v['时间']) };
    else if (Array.isArray(v)) for (const x of v) Object.entries(triggerOf(x) ?? {}).forEach(([k, val]) => { if (val && !out[k]) out[k] = val; });
    else if (t(v)) out = TIME_TEXT.test(t(v)) && !/镜头|在场/.test(t(v)) ? { time: t(v) } : /办成|没办成|之后|以后/.test(t(v)) ? { goal: t(v) } : { scene: t(v) };
    out = Object.fromEntries(Object.entries(out).filter(([, val]) => val));
    return Object.keys(out).length ? out : null;
}
// "只在那场戏"跟着什么：写了"人：／地方：／时间："就照写的；没写按字面猜——有名册里的名字算人，有时间词算时间，别的算地方
function sceneTtl(v, names = []) {
    const t = x => (typeof x === 'string' ? x.trim().slice(0, 60) : '');
    if (v && typeof v === 'object' && !Array.isArray(v)) {
        const k = ['人', '地方', '时间'].find(k => t(v[k]));
        if (k) return { kind: SCENE_TTL, follow: k, what: t(v[k]) };
        const f = ['人', '地方', '时间'].find(k => t(v['跟着']).includes(k));
        return { kind: SCENE_TTL, follow: f ?? '地方', what: t(v['是'] ?? v['什么']) };
    }
    const s = t(v).replace(/^跟着/, '');
    const m = s.match(/^(人|地方|时间)[：:\s]*(.*)$/);
    if (m) return { kind: SCENE_TTL, follow: m[1], what: m[2].trim() };
    const follow = names.some(n => n && (s === n || (n.length >= 2 && s.includes(n)))) ? '人' : TIME_TEXT.test(s) ? '时间' : '地方';
    return { kind: SCENE_TTL, follow, what: s };
}
export function ttlFrom(v, names = []) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
        if (Object.keys(v).length === 1 && typeof v.直到 === 'string' && v.直到.trim()) return { kind: '直到', until: v.直到.trim() };
        const k = Object.keys(v).find(k => /那场戏/.test(k));
        if (k) return sceneTtl(v[k], names);
        const kind = TTL_KINDS.find(x => Object.keys(v).includes(x));
        return kind ? { kind } : null;
    }
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s) return null;
    if (/那场戏/.test(s)) return sceneTtl(s.replace(/^.*?那场戏[：:，,\s]*/, ''), names);
    if (/一直/.test(s)) return { kind: '一直' };
    if (/三天/.test(s)) return { kind: '三天内' };
    if (/当天|今天|这一天/.test(s)) return { kind: '当天' };
    return null;
}

// 规划者交回的 JSON → 核对过的菜单。谁得是名册里不是"不用"的人；缺格的丢掉。
// leaderOf(谁)：这个人只跟着别人出现（关系表的"跟着"），就改成他跟着的那个人牵头。
// 节点规划（"事件"）和老格式（"菜单"）都认。
// 一个节点至多 12 件（章程 F1，用户 10/10："够"）：少而准；放完了会再叫规划者接着排。
// cells：六格核对（用意、触发、时效、前提缺一不收）。收规划者交回的规划都走 relations.planRoster，它带 cells: true；
// 只拿来读旧规划、拆格的调用不核。
export const MAX_EVENTS = 12;
// 新事件的合同；mode 未给时仅用于存量兼容读取，生产请求显式选择 full / beat。
const eventTextRequired = '线 谁 题 露面 应答 沉底 知情 来由 用在 分量 类别 用意 进场 前提 接了会怎样 没接会怎样 收尾'.split(' ');
const eventTextEmpty = '露面条件 在哪 谁去 由头 路标 引子 变数'.split(' ');
// 合同件整件不收的格（T173 先规整再核）：没法知道谁、哪件（题）、露面、应答、进场的；前提为空的先照旧拦（等 1b 再判）
const CONTRACT_FATAL = ['谁', '题', '露面', '应答', '进场', '前提'];
const NEAR_OUTSIDE_SURFACE = /(?:外头|外面|门外|屋外)(?:有人来|来人|来了人|来了(?:一位|一个|个))|找上门|敲门|来电|打来/;
const NEAR_OUTSIDE_REASON = '眼前件写了外头来人';
const objectOf = v => !!v && typeof v === 'object' && !Array.isArray(v);
const nonemptyText = v => typeof v === 'string' && !!v.trim();
function referenceOf(v, sourceIds, assumption = true) {
    if (!objectOf(v) || Object.keys(v).length !== 1) return null;
    const [key] = Object.keys(v), id = v[key];
    if (key === '假设') return assumption && nonemptyText(id) && sourceIds?.assumptions?.has(id) ? { type: 'assumption', id } : null;
    return Number.isSafeInteger(id) && id > 0 && ((key === '记录' && sourceIds?.records?.has(id)) || (key === '菜单结果' && sourceIds?.menuResults?.has(id)))
        ? { type: key === '记录' ? 'record' : 'menu_result', id } : null;
}
function conditionReference(row, sourceIds, relation) {
    return row === relation?.row ? { type: 'record', id: row.依据.记录 } : referenceOf(row.依据, sourceIds);
}

export function validateEvent(m, { sourceIds = null, hasEchoCause = false, promiseRelation = null } = {}) {
    const errors = [];
    if (!objectOf(m)) return ['事件类型非法'];
    const text = (key, empty = false) => {
        if (!Object.hasOwn(m, key)) errors.push(`缺键：${key}`);
        else if (typeof m[key] !== 'string') errors.push(`类型非法：${key}`);
        else if (!empty && !m[key].trim()) errors.push(`空值非法：${key}`);
    };
    eventTextRequired.forEach(k => text(k));
    eventTextEmpty.forEach(k => {
        if (m.进场 !== '眼前' || !['在哪', '谁去', '由头'].includes(k) || Object.hasOwn(m, k)) text(k, true);
    });
    for (const key of ['第几天后', '触发', '时效', '持续条件', '入戏依据']) if (!Object.hasOwn(m, key)) errors.push(`缺键：${key}`);
    if (Object.hasOwn(m, '第几天后') && (!Number.isSafeInteger(m.第几天后) || m.第几天后 < 0)) errors.push('类型或值非法：第几天后');
    if (nonemptyText(m.进场) && !ENTRIES.includes(m.进场)) errors.push('不认识的值：进场');
    if (nonemptyText(m.分量) && !['一句', '半轮', '一整轮'].includes(m.分量)) errors.push('不认识的值：分量');
    if (Object.hasOwn(m, '触发')) {
        if (!objectOf(m.触发) || Object.keys(m.触发).some(k => !['场景', '目标', '时间'].includes(k) || typeof m.触发[k] !== 'string')) errors.push('类型非法：触发');
        else if (!Object.values(m.触发).some(nonemptyText)) errors.push('空值非法：触发');
    }
    if (Object.hasOwn(m, '时效')) {
        const v = m.时效;
        if (typeof v !== 'string' && !objectOf(v)) errors.push('类型非法：时效');
        else if ((typeof v === 'string' && !v.trim()) || (objectOf(v) && !Object.keys(v).length)) errors.push('空值非法：时效');
        else {
            const key = objectOf(v) && Object.keys(v).length === 1 ? Object.keys(v)[0] : '';
            const scene = key === '只在那场戏' && (nonemptyText(v[key]) || (objectOf(v[key]) && Object.keys(v[key]).length === 1 && ['人', '地方', '时间'].includes(Object.keys(v[key])[0]) && nonemptyText(Object.values(v[key])[0])));
            if (!(typeof v === 'string' && ['当天', '三天内', '一直'].includes(v)) && !(key === '直到' && nonemptyText(v[key])) && !scene) errors.push('不认识的值：时效');
        }
    }
    if (Object.hasOwn(m, '持续条件')) {
        if (!Array.isArray(m.持续条件)) errors.push('类型非法：持续条件');
        else for (const row of m.持续条件) {
            if (!objectOf(row) || !nonemptyText(row.条件)) errors.push('条件非法：持续条件');
            else if (Object.hasOwn(row, '依据') && !conditionReference(row, sourceIds, promiseRelation)) errors.push('引用非法：持续条件');
        }
    }
    if (Object.hasOwn(m, '入戏依据') && m.入戏依据 !== null && !objectOf(m.入戏依据)) errors.push('类型非法：入戏依据');
    if (m.进场 === '到现场') for (const k of ['在哪', '谁去', '由头']) if (!nonemptyText(m[k])) errors.push(`到现场缺内容：${k}`);
    if (m.进场 === '眼前' && typeof m.露面 === 'string' && NEAR_OUTSIDE_SURFACE.test(m.露面)) errors.push(NEAR_OUTSIDE_REASON);
    if (Object.hasOwn(m, '起因') && !hasEchoCause && !referenceOf(m.起因, sourceIds, false)) errors.push('引用非法：起因');
    if (Object.hasOwn(m, '母题') && typeof m.母题 !== 'string') errors.push('类型非法：母题');
    if (Object.hasOwn(m, '跟着约定') && m.跟着约定 !== '' && (!Number.isSafeInteger(m.跟着约定) || !sourceIds?.promises?.has(m.跟着约定))) errors.push('引用非法：跟着约定');
    if (Object.hasOwn(m, '在哪件之后')) errors.push('新件不生成：在哪件之后');
    return errors;
}
// afterCap："第几天后"最多几格（天尺度 60；年尺度 20，见 timescale）；maxEvents：一个节点至多几件（按这局的节奏，慢档 8，见 tempo）
// categories：这一局开局单的类别（章程 J1）——给了的话，这一份里一件都没撑到的类别记一句提醒（不退件）
// crew：主角团名单（章程 K1，setup.crewOf，含玩家的角色）——主角团的事不到六成提醒一句；不给就用这一份自己写的"主角团"
export function sourceIdsFromBrief(brief = '') {
    const text = String(brief);
    return {
        records: new Set([...text.matchAll(/\[([1-9]\d*)\]/g)].map(m => Number(m[1]))),
        menuResults: new Set([...text.matchAll(/\[事([1-9]\d*)\]/g)].map(m => Number(m[1]))),
    };
}
const travelContactClauses = text => String(text ?? '').split(/[，,：:。；;！!\n]+/u);

// 前提和露面条件决定是否要求实际接触；场景只是规划对触发时机的描述。
export function travelEncounterTargets(item) {
    const ttl = item.ttl;
    if (entryOf(item) !== '找上门' || (ttl?.kind !== '直到' && (ttl?.kind !== SCENE_TTL || ttl.follow !== '时间'))) return [];
    const requirements = [item.premise, item.showCondition, ...(item.conditions ?? []).map(row => row.condition)];
    const targets = [];
    for (const text of requirements) {
        for (const part of travelContactClauses(text)) {
            const clause = part.trim();
            const named = clause.startsWith(item.who) ? clause.slice(item.who.length).trim() : clause;
            const action = travelEncounterAction.exec(named);
            if (!action || isRemote(named)) continue;
            const context = named.slice(0, action.index).trim();
            if (context && context !== '实际' && !/^在[^，。；！？]+$/u.test(context)) continue;
            const target = named.slice(action.index + action[0].length).trim()
                .replace(/^(?:了)?(?:整.)?/u, '').replace(/^[「“]/u, '').trim();
            if (target) targets.push(target);
        }
    }
    return targets;
}

export const travelEncounterNames = (targets, subject) => targets.some(target =>
    target.startsWith(subject) && namedTravelSubjectIn(target, subject));

function travelChoiceMissing(item, sourceIds) {
    const conditionClauses = [item.premise, item.showCondition].map(text => travelContactClauses(text)
        .filter(clause => !isRemote(clause) && namedTravelSubjectIn(clause, item.who)));
    if (conditionClauses.some(clauses => !clauses.length)) return false;
    const notices = sourceIds?.travelNoticesFor?.(item.who) ?? [];
    const relevant = notices.filter(({ subject }) =>
        conditionClauses.every(clauses => clauses.some(clause => namedTravelSubjectIn(clause, subject))));
    if (!relevant.length) return false;
    const targets = travelEncounterTargets(item);
    return !relevant.some(({ subject }) => travelEncounterNames(targets, subject));
}

// 规划回包说明是否必须接触。程序逐项核原条件、完整称名和该次材料中的实际告知。
function readPlannedTravelContact(raw, who, sourceIds) {
    const claim = raw.实际接触;
    if (!objectOf(claim) || Object.keys(claim).length !== 3 || typeof claim.对象 !== 'string'
        || typeof claim.条件 !== 'string' || !Number.isSafeInteger(claim.告知) || claim.告知 <= 0) return null;
    const subject = claim.对象.trim(), condition = claim.条件.trim();
    if (![raw.前提, raw.露面条件].some(text => typeof text === 'string' && text.trim() === condition)
        || !namedTravelSubjectIn(condition, who) || !namedTravelSubjectIn(condition, subject) || isRemote(condition)) return null;
    const actor = sourceIds?.travelNoticeActor?.(claim.告知, subject, who);
    return actor ? { noticeId: claim.告知, subject, actor, condition } : null;
}

// 短拍条件照常交给模型；程序取据只从去掉这两项的副本读取。
function withoutBeatStageConditions(text) {
    if (!text.startsWith('【正在演的这一场和刚发生的结果】\n')) return text;
    const heading = '\n【眼下这个节点】\n';
    // 前面的走势可以有原样多行文字。真正的节点栏在后面，动态正文按 JSON 单行输出。
    const index = text.lastIndexOf(heading);
    if (index < 0) return text;
    const from = index + heading.length;
    const to = text.indexOf('\n', from);
    if (to < 0 || text[from] !== '{') return text;
    let node;
    try { node = JSON.parse(text.slice(from, to)); } catch { return text; }
    if (!Object.hasOwn(node, '算成') && !Object.hasOwn(node, '落空')) return text;
    delete node.算成;
    delete node.落空;
    return text.slice(0, from) + JSON.stringify(node) + text.slice(to);
}

// 这里只授权新关系的依据。完整简报的约定小栏不增加普通记录、起因及跟着约定的引用资格。
const PROMISE_BRIEF_HEADING = '【说好的事】（角色和玩家自己定下的；编号、谁和谁、什么、约在哪天、眼下到哪一步；最近有了结果的也在这里）';
function sentPromiseIds(material) {
    const parts = material.split(`\n${PROMISE_BRIEF_HEADING}\n`);
    if (parts.length !== 2) return new Set();
    const lines = [];
    for (const line of parts[1].split('\n')) {
        const id = /^· \[约([1-9]\d*)\] .+（约在：/.exec(line)?.[1];
        if (!id) break;
        lines.push(Number(id));
    }
    return new Set(lines);
}

export function verifiedPlanSourceIds(store, records, chatKey, brief, through = null) {
    const material = withoutBeatStageConditions(String(brief));
    const ids = sourceIdsFromBrief(material);
    const visible = records?.visible(chatKey, { through: through ?? Infinity }) ?? [];
    const recordIds = new Set(visible.map(r => r.id));
    const matters = new Map(visible.filter(r => r.type === '做' && r.matter?.menu != null && !r.matter.kind).map(r => [r.id, r.matter.menu]));
    const results = new Set(visible.filter(r => r.type === '了结' && r.outcome && matters.has(r.idea_ref)).map(r => matters.get(r.idea_ref)));
    const node = effectivePlanNode(store, chatKey, store.lastReadyPlan(chatKey));
    const verifiedRecords = new Set([...ids.records].filter(id => recordIds.has(id)));
    const optionalWait = material.includes(OPTIONAL_WAIT_PLAN) ? sentOptionalWaitMaterial(material, store.optionalWaitMaterial?.(chatKey, through ?? Infinity) ?? []) : null;
    let travelNotices, roster;
    const travelNoticesFor = who => {
        if (!verifiedRecords.size) return [];
        roster ??= activeRoster(store.getCast?.(store.setupKeyOf?.(chatKey)));
        const actor = resolveIdentity(roster, { name: who }).person?.avatar;
        if (!actor) return [];
        if (!travelNotices) {
            const lines = material.split('\n');
            const groups = records?.eventGroups?.(chatKey, { through: through ?? Infinity }) ?? [];
            travelNotices = groups.flatMap(group => group.members.map(member => member.travel)).filter(proof =>
                proof?.kind === 'notice' && verifiedRecords.has(proof.recordId)
                && lines.some(line => planTravelNoticeId(line, proof.subject) === proof.recordId
                    || line.startsWith('[' + proof.recordId + '] {')));
        }
        return travelNotices.filter(proof => proof.parties.includes(actor))
            .map(({ recordId, subject }) => ({ recordId, subject, actor }));
    };
    const travelNoticeActor = (id, subject, who) =>
        travelNoticesFor(who).find(proof => proof.recordId === id && proof.subject === subject)?.actor;
    const promises = visible.filter(r => r.promise && ids.records.has(r.id));
    const sentPromises = sentPromiseIds(material);
    const promiseVersions = new Map(visible.filter(r => r.promise && !r.superseded_by && (verifiedRecords.has(r.id) || sentPromises.has(r.id)))
        .map(r => [r.id, promiseVersion(r)]));
    let stageGroups, stageChanges;
    const stageReceiptSource = (id, name, condition) => {
        const version = promiseVersions.get(id);
        if (!version) return null;
        const row = visible.find(r => r.id === id);
        const messages = store.currentMessages(chatKey).filter(m => m.pos <= (through ?? Infinity) && !m.hidden);
        const source = messageIn(messages, row), player = messages.findLast(m => m.is_user)?.name;
        const recipient = receiptPromiseRecipient(row, source, player);
        if (recipient?.name !== name) return null;
        const people = store.receiptRosterOf?.(chatKey) ?? [];
        if (!receiptIdentity(name, people, messages)
            || [...people.map(p => p.name), ...messages.map(m => m.name)]
                .some(other => other && other !== name && condition.includes(other))) return null;
        // 栏里的号只是入口，必须还能看到该号完整的原约措辞。
        const shown = material.split('\n').some(line => {
            const numbered = /^· ((?:\[\d+\] )+)/u.exec(line)?.[1]?.includes('[' + id + '] ');
            const promise = sentPromises.has(id) && line.startsWith('· [约' + id + '] ');
            const text = promise ? line.slice(0, line.indexOf('（约在：')) : numbered ? line : '';
            return text.includes(recipient.sentence);
        });
        if (!shown) return null;
        stageGroups ??= records?.eventGroups?.(chatKey, { through }) ?? [];
        const members = stageGroups.flatMap(group => group.members.filter(member => member.recordId === id).map(member => member.object));
        stageChanges ??= (store.db && recordReceiptRows(store.db, chatKey, through)) || [];
        const changed = stageChanges.flatMap(r => {
            const receipt = r[ARRANGEMENT_RECEIPT];
            return receipt?.ids.includes(id) ? [receipt.object] : [];
        });
        const objects = [...new Set([...members, ...changed].filter(Boolean))];
        return objects.length === 1 && stageReceiptCondition(condition, recipient, objects[0], stageGroups.map(group => group.object))
            ? version : null;
    };
    return { records: verifiedRecords, menuResults: new Set([...ids.menuResults].filter(id => results.has(id))),
        contactTarget: contactTargetFor(store, chatKey),
        travelNoticeActor, travelNoticesFor,
        sourcePlayer: () => entryPlayerAt(store.currentMessages(chatKey), through ?? Infinity),
        promises: new Set(promises.map(r => r.id)),
        promiseVersions, stageReceiptSource, optionalWait,
        assumptions: new Set((node?.假设 ?? []).filter(h => material.includes(h.编号)).map(h => h.编号)),
        minds: new Set([...(node?.心事 ?? []), ...(node?.已说出的心事 ?? [])].filter(h => material.includes(h.编号)).map(h => h.编号)) };
}
export function parsePlan(text, { mode = null, names = [], foreign = [], leaderOf = () => null, resolvePerson = n => names.find(x => sameName(x, n, names)) ?? null, player = [], cells = false, afterCap = 60, maxEvents = MAX_EVENTS, unitCap = 3, strictFormat = false, categories = [], crew = [], intimate = null, intimateProgress = [], carded = null, pace = null, sourceIds = null, repairSource = null, offeredEchoes = null } = {}) {
    if (mode != null && !['full', 'beat'].includes(mode)) throw new Error('plan_bad_mode');
    const contract = mode != null;
    if (mode === 'beat') maxEvents = 3;
    const s = String(text ?? '').replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '');
    const body = s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1);
    let raw, intact = true;
    if (strictFormat || contract) {
        try { raw = JSON.parse(s.trim()); } catch (cause) { throw new Error('plan_bad_json', { cause }); }
        if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !(Array.isArray(raw.事件) || Array.isArray(raw.菜单))) throw new Error('plan_bad_structure');
    } else {
        try { raw = JSON.parse(body); } catch {
            intact = false;
            raw = looseJson(body) ?? salvageEvents(s.slice(s.indexOf('{')));
        }
    }
    if (!raw) throw new Error('plan_bad_json');
    if (contract && !Array.isArray(raw.事件)) throw new Error('plan_bad_structure');
    if (mode === 'beat' && Object.keys(raw).some(k => !['事件', '新面孔'].includes(k))) throw new Error('plan_bad_top_level');
    if (mode === 'beat' && raw.新面孔 !== undefined && !Array.isArray(raw.新面孔)) throw new Error('plan_bad_structure');
    const str = (v, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const REL_MAX = 400, LEFT_MAX = 160;
    const atStop = (t, max) => { if (t.length <= max) return t; const cut = t.slice(0, max); const i = Math.max(...['。', '；', '！', '？'].map(c => cut.lastIndexOf(c))); return i >= max / 2 ? cut.slice(0, i + 1) : cut; };
    const list = (v, n, max) => (Array.isArray(v) ? v : []).map(x => str(x, max)).filter(Boolean).slice(0, n);
    const items = [], dropped = [], warnings = [], echoSources = new Map();
    // 新面孔（D-107）：这个节点要用到、名册里没有的人。别的故事的人（名册里"不用"的）不收；只记真有事由他牵头的。
    const head = n => String(n).split(/[（(]/)[0].trim();
    // 合同件的新面孔写成了"名字"键（T173）：规整成"名"，下面照旧过认人
    const rawFaces = (Array.isArray(raw['新面孔']) ? raw['新面孔'] : []).map(f => {
        if (!contract || !objectOf(f) || Object.hasOwn(f, '名') || !nonemptyText(f.名字)) return f;
        warnings.push(`新面孔「${str(f.名字, 20)}」：原写"名字"键，规整成"名"`);
        const { 名字, ...rest } = f;
        return { 名: 名字, ...rest };
    });
    const faces = rawFaces.map(f => ({ name: str(f?.['名'], 20), who: str(f?.['是谁'], 200),
        ...(str(f?.['称呼'], 20) ? { call: str(f['称呼'], 20) } : {}), ...(str(f?.['熟不熟'], 10) ? { known: !/生/.test(str(f['熟不熟'], 10)) } : {}) }))
        .filter(f => f.name.length >= 2 && f.name !== WORLD && !names.includes(f.name)
            && !foreign.some(n => head(n).length >= 2 && (head(n) === head(f.name) || f.name.includes(head(n)) || head(f.name).includes(head(n)))))
        .slice(0, 12);
    const allowed = [...names, ...faces.map(f => f.name)];
    const eventKey = Array.isArray(raw.事件) ? '事件' : '菜单';
    const events = Array.isArray(raw[eventKey]) ? raw[eventKey] : [];
    const verifiedParts = intact && events.some(event => event?.含接受后专属材料 === true)
        ? verifiedResponseEvents(body, eventKey, repairSource) : [];
    const n = raw['节点'] && typeof raw['节点'] === 'object' ? raw['节点'] : null;
    const lines = (Array.isArray(raw['线']) ? raw['线'] : []).map(l => ({ 名: str(l?.['名'], 30), 走向: str(l?.['走向'], 400), ...(str(l?.['收在'], 200) ? { 收在: str(l['收在'], 200) } : {}) })).filter(l => l.名).slice(0, 12);
    // 心事的处置是候选，只存在这份规划里；外显只收整句确认过的状态和分量。
    const held = (Array.isArray(raw['心里压着的事']) ? raw['心里压着的事'] : []).map(r => {
        const { 不说时外显, ...hold } = holdOf(r, 160) ?? {};
        const state = heldStateOf({ 处置: hold.处置, 不说时外显: r?.不说时外显 });
        return { 谁: str(r?.['谁'], 40), 事: atStop(str(r?.['事'], 600), 200), 对谁: str(r?.['对谁'], 40), ...hold,
            ...(state ? { 不说时外显: state } : {}), 为什么: str(r?.['为什么'], 300), ...(sourceIds?.minds?.has(r?.沿用) ? { 编号: r.沿用 } : {}) };
    }).filter(r => r.谁 && r.事 && r.处置 && !player.includes(r.谁)).slice(0, 6);
    const registeredPerson = name => resolvePerson(name) ?? (allowed.includes(name) || player.includes(name) ? name : null);
    const samePerson = (a, b) => {
        const person = registeredPerson(a);
        return person != null && person === registeredPerson(b);
    };
    const nonPlayer = who => registeredPerson(who) != null && !player.some(p => samePerson(p, who));
    const keepOrigin = (n || raw['局面']) && mode !== 'beat' ? registeredOrigin(held, lines, samePerson, nonPlayer) : null;
    const basisOf = (rawBasis, goer, title) => {
        if (rawBasis == null) return null;
        const keys = rawBasis && typeof rawBasis === 'object' && !Array.isArray(rawBasis) ? Object.keys(rawBasis) : [];
        const resolve = name => resolvePerson(name) ?? faces.find(f => f.name === name)?.name ?? player.find(n => n === name) ?? null;
        const whole = resolve(String(goer ?? '').trim());
        const goers = whole ? [whole] : String(goer ?? '').split(/[、,，和与及]/).map(x => resolve(x.trim())).filter(Boolean);
        const fail = () => { warnings.push(`「${title}」入戏依据无效，到场前不投影`); return null; };
        if (keys.length !== 1 || !goers.length) return fail();
        if (keys[0] === '本人打算') {
            const person = typeof rawBasis.本人打算 === 'string' ? resolve(rawBasis.本人打算.trim()) : null;
            if (!person || person === WORLD || player.some(n => sameName(n, person, names)) || !goers.some(n => sameName(n, person, names))) return fail();
            return { self: person };
        }
        if (keys[0] === '记录' && Array.isArray(rawBasis.记录) && rawBasis.记录.length) {
            const ids = rawBasis.记录;
            if (ids.some(id => !Number.isSafeInteger(id) || id <= 0 || !sourceIds?.records?.has(id))) return fail();
            return { records: [...new Set(ids)] };
        }
        return fail();
    };
    const diagnosticParts = new WeakMap();
    // 分项只核原输入，原有校验继续使用清洗、限长后的整个应答。
    const clean = v => str(v).replace(/[（(][^（()）]*骰子[^（()）]*[)）]/g, '').replace(/[一这]?骰子长出来的[——：:，,s]*/g, '').trim();
    for (const [index, given] of events.entries()) {
        let m = given;
        let echoCause = null;
        if (mode === 'beat' && objectOf(given?.起因) && Object.hasOwn(given.起因, '回响')) {
            const ids = Array.isArray(given.起因.回响) ? given.起因.回响 : [given.起因.回响];
            if (Object.keys(given.起因).length !== 1 || !ids.length || new Set(ids).size !== ids.length
                || ids.some(id => typeof id !== 'string' || !offeredEchoes?.has(id))) {
                dropped.push({ item: given, reason: '回响编号不在本次简报里或重复' });
                continue;
            }
            echoCause = ids.map(id => offeredEchoes.get(id));
        }
        const respond = clipRespond(clean(given?.应答));
        const responseParts = verifiedParts[index] ? parseResponseParts(given, respond) : null;
        if (responseParts) diagnosticParts.set(given, responseParts);
        if (contract) {
            const errors = validateEvent(m, { sourceIds, hasEchoCause: echoCause != null, promiseRelation: promiseRelationOf(given, sourceIds) });
            // 先规整再核（T173）：只有认不出谁、题、露面、应答、进场，或前提为空的整件不收；其余格规整得了就规整，规整不了留空，整件照收，逐格记一笔
            const keyOf = e => e.slice(e.indexOf('：') + 1);
            const fatal = errors.filter(e => e === '事件类型非法' || e === NEAR_OUTSIDE_REASON || e.startsWith('到现场缺内容') || CONTRACT_FATAL.includes(keyOf(e)));
            if (fatal.length) {
                const onlyPremise = fatal.every(e => keyOf(e) === '前提');
                dropped.push({ item: m, reason: onlyPremise ? `前提为空（${errors.join('；')}）` : errors.join('；') });
                continue;
            }
            if (errors.length) {
                m = { ...given };
                const relation = promiseRelationOf(given, sourceIds);
                if (responseParts) diagnosticParts.set(m, responseParts);
                const title = str(given.题, 30);
                const shown = v => v === undefined ? '没写' : String(JSON.stringify(v)).slice(0, 60);
                const note = (key, after) => warnings.push(`「${title}」${key}：原写${shown(given[key])}，${after}`);
                for (const key of new Set(errors.map(keyOf))) {
                    if (key === '用意') { m.用意 = '氛围'; note(key, '记成氛围'); }
                    else if ([...eventTextRequired, ...eventTextEmpty, '母题'].includes(key)) { m[key] = ''; note(key, '留空'); }
                    else if (key === '第几天后') {
                        const v = given.第几天后, n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : null;
                        m.第几天后 = n ?? 0; note(key, n == null ? '留空，按第 0 天算' : `规整成 ${n}`);
                    } else if (key === '触发') {
                        // 只收对象里认得的那几格（triggerOf 的对象读法）；写成一句话、数组的分不出是场景、目标还是时间，不猜，留空
                        const t = objectOf(given.触发) ? triggerOf(given.触发) : null;
                        m.触发 = t ? Object.fromEntries(Object.entries(t).map(([k, v]) => [{ scene: '场景', goal: '目标', time: '时间' }[k], v])) : null;
                        note(key, t ? `规整成 ${JSON.stringify(m.触发)}` : '留空');
                    }
                    else if (key === '时效') {
                        // 只认无歧义的两种：前后多了空白的 "当天"，和 {"当天":true} 这样单键、值为 true 的对象；别的（"一直到明天"之类）不猜，留空
                        const v = given.时效, kinds = TTL_KINDS.filter(k => k !== SCENE_TTL);
                        const k = typeof v === 'string' ? v.trim() : objectOf(v) && Object.keys(v).length === 1 && v[Object.keys(v)[0]] === true ? Object.keys(v)[0] : '';
                        m.时效 = kinds.includes(k) ? k : undefined;
                        note(key, m.时效 ? `规整成 ${m.时效}` : '留空');
                    } else if (key === '持续条件') {
                        const rows = Array.isArray(given.持续条件) ? given.持续条件 : null;
                        m.持续条件 = (rows ?? []).filter(row => objectOf(row) && nonemptyText(row.条件))
                            .map(row => Object.hasOwn(row, '依据') && !conditionReference(row, sourceIds, relation) ? (({ 依据, ...rest }) => rest)(row) : row);
                        note(key, rows ? `去掉没写条件的行和对不上的依据，留 ${m.持续条件.length} 行` : '留空');
                    } else if (key === '入戏依据') { m.入戏依据 = null; note(key, '留空'); }
                    else if (key === '起因') { delete m.起因; note(key, given.起因 == null || given.起因 === '' ? '视同没写' : '编号对不上，去掉这条引用'); }
                    else if (key === '跟着约定') { m.跟着约定 = ''; note(key, '编号对不上，去掉这条引用'); }
                    else if (key === '在哪件之后') { delete m.在哪件之后; note(key, '新件不写这一格，去掉'); }
                }
            }
        }
        if (!objectOf(m)) { dropped.push({ item: m, reason: '事件类型非法' }); continue; }
        const near = m.进场 === '眼前';
        if (!contract && near && typeof m.露面 === 'string' && NEAR_OUTSIDE_SURFACE.test(m.露面)) {
            dropped.push({ item: m, reason: NEAR_OUTSIDE_REASON }); continue;
        }
        const rawCause = m?.['起因'];
        let cause = null;
        if (!echoCause && rawCause != null && rawCause !== '') {
            const keys = rawCause && typeof rawCause === 'object' && !Array.isArray(rawCause) ? Object.keys(rawCause) : [];
            const key = keys.length === 1 ? keys[0] : '';
            const id = Number(rawCause?.[key]);
            if (Number.isSafeInteger(id) && id > 0 && ((key === '记录' && sourceIds?.records?.has(id)) || (key === '菜单结果' && sourceIds?.menuResults?.has(id))))
                cause = { type: key === '记录' ? 'record' : 'menu_result', id };
            else {
                const reason = `「${String(m?.['题'] ?? '').slice(0, 30)}」起因编号不在本次可核材料里，整件不收`;
                dropped.push({ item: m, reason }); warnings.push(reason); continue;
            }
        }
        // 写进各格的"骰子"说明删掉（实测会写"一骰子长出来的——""（骰子：……）"，这一格前台看得见）
        const item = { who: str(m['谁'], 40), title: str(m['题'], 30), surface: clean(m['露面']), respond, sink: clean(m['沉底']), ...(cause ? { cause } : {}),
            afterDays: Math.max(0, Math.min(afterCap, Math.round(Number(m['第几天后']) || 0))), fit: str(m['用在'], 120), weight: str(m['分量'], 40), know: stripUnknown(str(m['知情'], 300)), origin: stripUnknown(clean(m['来由']).slice(0, 300), keepOrigin),
            line: str(m['线'], 30), after: str(m['在哪件之后'], 30), motif: str(m['母题'], 12),
            promiseRef: Number(String(m['跟着约定'] ?? '').replace(/^\D+/, '')) || null,
            offscreen: !near && (m['镜头外'] === true || m['进场'] === '镜头外' || OFFSCREEN_FIT.test(str(m['用在'], 120))),
            ...(ENTRIES.includes(m['进场']) ? { entry: m['进场'] } : {}), place: str(m['在哪'], 40), goer: str(m['谁去'], 40), errand: str(m['由头'], 200), signpost: str(m['路标'], 80),
            category: str(m['类别'], 20), purpose: purposeOf(m['用意']), trigger: triggerOf(m['触发']), ttl: ttlFrom(m['时效'], [...names, ...faces.map(f => f.name), ...player]), premise: clean(m['前提']).slice(0, 200),
            ifTaken: clean(m['接了会怎样']).slice(0, 200), ifSunk: clean(m['没接会怎样']).slice(0, 200),
            // 收尾（最多走到哪就算完、完了落下什么）、变数（打的戏会出的意外）：章程 K1
            showCondition: str(m['露面条件'], 120), closeText: clean(m['收尾']).slice(0, 200), twist: clean(m['变数']).slice(0, 200),
            // 引子（章程 L1）：有日子的现场活动配的那件找上门的题；没写就没有这一格
            ...(str(m['引子'], 30) ? { lead: str(m['引子'], 30) } : {}),
            ...(m['入戏依据'] != null ? { entryBasis: basisOf(m['入戏依据'], m['谁去'], str(m['题'], 30)) } : {}) };
        // 从原回包判断整件是否专用。归正时去掉一条坏依据，不能让剩下的一条取得唯一资格。
        const relation = intact ? promiseRelationOf(given, sourceIds) : null;
        const optionalWait = intact && !item.promiseRef && !item.offscreen && !['主线', '亲密'].includes(item.purpose)
            ? optionalWaitClaim(m.邀约等待, sourceIds?.optionalWait, item) : null;
        // 新件与前事都写了场所、现有地点判定认不出是同一处时，不接受声明。
        const priorPlace = optionalWait && sourceIds.optionalWait.get(optionalWait.receipt).场地;
        if (optionalWait && (!item.place || !priorPlace || atEventPlace(item, priorPlace) && atEventPlace({ place: priorPlace }, item.place)))
            item[OPTIONAL_WAIT] = { claim: optionalWait };
        if (contract) {
            item.contract = 1;
            item.premise = m.前提.trim(); item.closeText = m.收尾.trim();
            item.conditions = m.持续条件.map(row => ({ condition: row.条件.trim(), ...(row.依据 ? { basis: conditionReference(row, sourceIds, relation) } : {}),
                ...(row === relation?.row ? { relation: relation.kind, promiseVersion: relation.version } : {}) }));
            if (!relation && Array.isArray(given.持续条件) && given.持续条件.some(row => row != null && Object.hasOwn(row, '约定关系')))
                warnings.push(`「${item.title}」约定关系未核实，照常使用持续条件`);
            if (m.入戏依据 !== null && !item.entryBasis) item.entryBasis = null;   // 引用对不上（T173）：去掉这条依据照收，basisOf 已记一笔
        } else if (relation) {
            // 保留历史直交合同的其余入口行为，只落下本次有有效原约号的关系。
            item.conditions = [{ condition: relation.row.条件.trim(), basis: conditionReference(relation.row, sourceIds, relation),
                relation: relation.kind, promiseVersion: relation.version }];
        }
        if (echoCause) echoSources.set(item, echoCause);
        if (responseParts) diagnosticParts.set(item, responseParts);
        const access = parsePlayerEntry(given.起步, { player, contactTarget: sourceIds?.contactTarget, sourcePlayer: sourceIds?.sourcePlayer });
        if (access) {
            item.access = access;
            if (access.actionUnverified) warnings.push(`「${item.title}」玩家主动行动的起步条件未核实`);
        }
        // 用意写成了归不出来的话：记成氛围，照收；收下了在 dropped 里记一句（kept：这件收下了）
        const guessed = !item.purpose && str(m['用意'], 40);
        if (guessed) item.purpose = '氛围';
        if (!item.who || !item.title || !item.surface || !item.respond) { dropped.push({ item, reason: '缺格' }); continue; }
        // 六格里用意、触发、时效、前提缺一不收（退回时报哪件缺什么）；接了会怎样、没接会怎样缺了空着
        // 合同件的触发、时效规整不了已留空照收并记过一笔（T173），这里只拦前提
        const lacks = [['用意', item.purpose], ['触发', item.trigger], ['时效', item.ttl], ['前提', item.premise]].filter(([k, v]) => !v && !(contract && ['触发', '时效'].includes(k))).map(([k]) => k);
        if (cells && lacks.length) { dropped.push({ item, reason: `「${item.title}」缺${lacks.join('、')}` }); continue; }
        const backstage = [item.surface, item.respond, item.know, item.origin].map(t => t.match(BACKSTAGE)?.[0]).find(Boolean);
        if (backstage) { dropped.push({ item, reason: `「${item.title}」写了给后台的话：${backstage}` }); continue; }
        const stranger = foreign.find(n => `${item.title}${item.surface}${item.respond}${item.know}${item.sink}${item.origin}`.includes(String(n).split(/[（(]/)[0].trim()));
        if (stranger) { dropped.push({ item, reason: `写到了这一局用不上的人：${stranger}` }); continue; }
        const leader = leaderOf(item.who);
        if (item.purpose === '亲密' && player.includes(item.who)) { dropped.push({ item, reason: '亲密线的件要由有卡的角色牵头' }); continue; }
        if (leader && leader !== item.who) {
            Object.defineProperty(item, PARSED_RESPONSE_INITIATOR, { value: item.who });
            item.who = leader;
        }
        if (item.purpose === '亲密') {
            if (player.includes(item.who) || item.who === WORLD || (carded && !carded(item.who))) { dropped.push({ item, reason: '亲密线的件要由有卡的角色牵头' }); continue; }
            if (intimate && !intimate.some(x => x.ok !== false && x.成年 === true && x.谁?.includes(item.who))) { dropped.push({ item, reason: '没有生效的亲密线' }); continue; }
            // 五格（T013）：名目、玩法、怎么带、走到哪、留下什么；还写着"新在哪"的旧口径照存，不算缺玩法
            item.intimate = Object.fromEntries(INTIMATE_CELLS.map(k => [k, str(m[k], 400)]));
            const oldNew = str(m['新在哪'], 400);
            if (oldNew) item.intimate.新在哪 = oldNew;
            const missing = INTIMATE_CELLS.filter(k => !item.intimate[k] && !(k === '玩法' && oldNew));
            if (missing.length) dropped.push({ item, kept: true, reason: `「${item.title}」亲密线缺${missing.join('、')}，照收` });
            // 加入：只能是牵头人所在那条生效亲密线"可加入"里的人
            const join = [...new Set((Array.isArray(m['加入']) ? m['加入'] : String(m['加入'] ?? '').split(/[、,，/;；\s]+/)).map(x => String(x ?? '').trim()).filter(Boolean))];
            if (join.length > 4 || (join.length && !(intimate ?? []).some(x => x.ok !== false && x.成年 === true && x.谁?.includes(item.who) && join.every(n => (x.可加入 ?? []).includes(n))))) { dropped.push({ item, reason: '加入的人不在这条亲密线的可加入里' }); continue; }
            if (join.length) item.intimate.加入 = join;
        }
        if (item.who !== WORLD && names.length && !allowed.some(n => n === item.who || n.includes(item.who) || item.who.includes(n))) { dropped.push({ item, reason: `名册和关系表里都没有：${item.who}` }); continue; }
        if (contract && item.entry === '找上门') {
            if (given.实际接触 != null) {
                item.travelContact = readPlannedTravelContact(given, item.who, sourceIds);
                if (!item.travelContact) warnings.push(`「${item.title}」实际接触的条件或告知依据待核`);
            } else if (!Object.hasOwn(given, '实际接触') && travelChoiceMissing(item, sourceIds)) {
                item.travelContact = null;
                warnings.push(`「${item.title}」实际接触的选择待核`);
            }
        }
        if (guessed) dropped.push({ item, kept: true, reason: `「${item.title}」用意按字面归的：写的是“${guessed.slice(0, 20)}”，记成氛围` });
        if (responseParts) Object.defineProperty(item, PARSED_RESPONSE_PARTS, { value: responseParts });
        items.push(item);
    }
    // 焦点（这一段的戏眼）、线的收在（到什么时候、落成什么样）：章程 K1；写了才有这一格（老规划读出来和以前一样）
    const focus = str(n?.['焦点'], 200);
    const node = n || raw['局面'] ? {
        局面: str(raw['局面'], 2000), 目标: str(n?.['目标'], 300), 算成: str(n?.['算成'], 300), 落空: str(n?.['落空'], 300), 跨度: str(n?.['跨度'], 60),
        ...(focus ? { 焦点: focus } : {}),
        线: lines,
        往后: list(raw['往后'], 6, 300),
        // 现在：至多 REL_MAX 字，超了截在最后一个句读上（用户 10/14：160 字一刀切在"人却跟着去，离"，后半句的界线、走到哪一步全没了）
        关系: (Array.isArray(raw['关系现状']) ? raw['关系现状'] : []).map(r => ({ 谁: str(r?.['谁'], 40), 对谁: str(r?.['对谁'], 40), 现在: atStop(str(r?.['现在'], 2000), REL_MAX), ...(str(r?.['界线'], 2000) ? { 界线: atStop(str(r['界线'], 2000), REL_MAX) } : {}) })).filter(r => r.谁 && r.对谁 && r.现在 && !player.includes(r.谁)).slice(0, 24),
        // 这一段留下的（方案"场记的分量与连续性"第 4 步）：上一份到现在真走出的那一步，带分量；接进"这一路"，不随下一份换掉
        留下: (Array.isArray(raw['这一段留下的']) ? raw['这一段留下的'] : []).map(r => ({ 谁: str(r?.['谁'], 40), 对谁: str(r?.['对谁'], 40), 留下的: atStop(str(r?.['留下的'], 600), LEFT_MAX), 分量: [1, 2, 3].includes(Number(r?.['分量'])) ? Number(r['分量']) : 2 })).filter(r => r.谁 && r.对谁 && r.留下的 && !player.includes(r.谁)).slice(0, 16),
        心事: held,
        ...(contract ? { 假设: (Array.isArray(raw.假设) ? raw.假设 : []).filter(x => objectOf(x) && nonemptyText(x.内容) && nonemptyText(x.依据)).map(x => ({ 内容: x.内容.trim(), 依据: x.依据.trim() })) } : {}),
    } : null;
    for (const item of items.slice(maxEvents)) dropped.push({ item, reason: `超过 ${maxEvents} 件` });
    const kept = items.slice(0, maxEvents);
    // 主角团这一段、感情线、口子（章程 K1；字段名照规划 JSON 的中文原样，submitPlan 存进 node）
    const crewPlan = crewPlanOf(raw['主角团'], player);
    // 要紧的人（主角团以外有自己打算的，至多两个；数据约定第 2 条）：submitPlan 存进 node.要紧的人
    const keyPeople = keyPeopleOf(raw['要紧的人'], { player, crew: crewPlan.map(p => p.谁) });
    const romance = str(raw['感情线'], 300);
    const gaps = gapsOf(raw['口子']);
    // 头一格太密（章程 H5）：第 0 格（现在就行的）超过节奏表每格上限，提醒一句，不退件
    const first = kept.filter(i => !i.afterDays).length;
    if (unitCap > 0 && first > unitCap) warnings.push(`头一格排了 ${first} 件，节奏表每格至多 ${unitCap}`);
    // 开局单的类别这一份一件都没撑到（章程 J1）：只提醒，不退件
    const missed = missedCategories(kept, categories);
    if (missed.length) warnings.push(`这一份没排到：${missed.join('、')}`);
    // 事件配比和打的戏（章程 K1，方案"主角团规划"二.3）：都只提醒、不退件
    // 角色是活的（用户 10/12）：没自己出手的人、小心思超过一件、"想要"冲着她的过半，也只提醒
    warnings.push(...mixWarnings(kept, { crew: crew.length ? crew : crewPlan.length ? [...crewPlan.map(p => p.谁), ...player] : [], player, faces: faces.map(f => f.name),
        minds: [...crewPlan, ...keyPeople].map(p => p.心思).filter(Boolean), pace }));
    // 整份节点规划（写了局面的）没写焦点；只补几件的（念头、到了地方）不查
    if (node && raw['局面'] && !focus) warnings.push('节点没写焦点');
    if (mode !== 'beat' && intact && node && n?.随约收件 && verifiedStageReceiptNode(body, n, repairSource)) {
        const receipts = stageReceiptDeclarations(n, node.算成, sourceIds?.stageReceiptSource);
        if (receipts.length) node.随约收件 = receipts;
    }
    if (node && n?.['焦点线'] != null) {
        const compact = value => typeof value === 'string' ? value.replace(/\s/g, '') : '';
        const wanted = compact(n['焦点线']);
        const line = wanted && node.线.find(l => compact(l.名) === wanted);
        if (line) node.焦点线 = line.名;
        else { node.焦点线 = ''; warnings.push('节点焦点线不在本份线里'); }
    }
    const progress = validateIntimateProgress(raw['亲密线进度'], intimate ?? [], intimateProgress);
    dropped.push(...progress.dropped);
    const faceMaterial = kept.map(item => item[PARSED_RESPONSE_PARTS] ? { ...item, respond: publicResponse(item[PARSED_RESPONSE_PARTS]) } : item);
    return { ...(contract ? { mode, empty: events.length === 0, ok: events.length === 0 || kept.length > 0, ...(events.length && !kept.length ? { failure: 'plan_all_rejected' } : {}) } : {}), written: events.length, warnings, goal: str(n?.['目标'] ?? raw['目标'], 300), node, items: kept, bringNext: list(raw['下次带上'], 8, 200), dropped: dropped.map(note => publicResponseNote(note, diagnosticParts.get(note.item))), faces: faces.filter(f => faceMaterial.some(i => i.who === f.name || JSON.stringify(i).includes(f.name))), olds: oldsOf(raw['旧件'], { byId: contract }),
        crew: crewPlan, keyPeople, romance, gaps, ...(progress.items.length ? { intimateProgress: progress.items } : {}),
        ...(kept.some(item => echoSources.has(item)) ? { echoSources: new Map(kept.filter(item => echoSources.has(item)).map(item => [item, echoSources.get(item)])) } : {}) };
}

export const intimatePair = people => JSON.stringify([...people].sort());
export function validateIntimateProgress(raw, lines, current = []) {
    const items = [], dropped = [], seen = new Set();
    if (raw === undefined) return { items, dropped };
    if (!Array.isArray(raw)) return { items, dropped: [{ reason: '亲密线进度须是数组' }] };
    for (const row of raw) {
        const people = row?.['谁和谁'], value = row?.现在, basis = row?.依据;
        const key = Array.isArray(people) && people.length === 2 && people.every(n => typeof n === 'string') && new Set(people).size === 2 ? intimatePair(people) : null;
        const line = key && lines.find(x => x.ok !== false && x.成年 === true && intimatePair(x.谁) === key);
        const previous = line && current.find(x => intimatePair(x['谁和谁']) === key);
        const at = previous?.现在 ?? line?.现在;
        const steps = line?.阶梯 ?? [];
        const valid = line && typeof value === 'string' && (value === line.现在 || steps.includes(value));
        const jumps = valid && value !== line.现在 && steps.indexOf(value) > steps.indexOf(at) + 1;
        const reason = !line ? '不是生效亲密线里的这一对' : seen.has(key) ? '同一对重复交回' : !valid ? '现在不在阶梯或开局原文里' : jumps ? '一次不能跳过一格' : typeof basis !== 'string' || !basis.trim() ? '缺少依据' : '';
        if (key) seen.add(key);
        if (reason) { dropped.push({ reason: `亲密线进度：${reason}` }); continue; }
        items.push({ 谁和谁: [...line.谁], 现在: value, 依据: basis.trim().slice(0, 300) });
    }
    return { items, dropped };
}

// 只给规划者；已经演过的件与仍在排队的件分开，预算超了先删最旧的一件。
export function intimateProgressBrief(rows, { limit = 600, onHistory } = {}) {
    const data = rows.map(r => ({ ...r, history: (r.history ?? []).slice(-8), stops: (r.stops ?? []).slice(-3) }));
    const render = () => ['【亲密线进度】', ...data.flatMap(r => {
        const played = r.history.filter(m => m.completed);
        const plays = [...new Set(played.map(m => m.play).filter(p => p && p !== '未记'))];
        const places = [...new Set(played.map(m => m.place).filter(Boolean))];
        return [
            `· ${r.people.join('、')}：现在：${r.current}${r.day != null ? `（第${r.day + 1}天更新）` : '（开局原文）'}`,
            ...(r.history.length ? ['  相关事件：'] : []),
            ...r.history.map(m => `  第${m.day + 1}天；${m.title ?? m.play}${m.place ? `；场景：${m.place}` : ''}；${m.result}${m.reached ? `；走到哪：${m.reached}` : ''}${m.left ? `；留下什么：${m.left}` : ''}`),
            ...(plays.length ? [`  已经解锁的玩法：${plays.join('、')}`] : []),
            ...(places.length ? [`  已经解锁的场景：${places.join('、')}`] : []),
            ...r.stops.map(s => `  玩家喊停：第${s.day + 1}天，${s.place || '地点未记'}${s.part ? `，${s.part}` : ''}`),
            ...(r.pushes ? [`  玩家推开：${r.pushes}次`] : []), ...(r.refusals ? [`  玩家明确说不：${r.refusals}次`] : []),
        ];
    })].join('\n');
    let text = render();
    while (text.length > limit && data.some(r => r.history.length)) {
        const oldest = data.filter(r => r.history.length).sort((a,b) => (a.history[0].pos ?? a.history[0].id) - (b.history[0].pos ?? b.history[0].id) || a.history[0].id - b.history[0].id)[0];
        oldest.history.shift(); text = render();
    }
    while (text.length > limit && data.some(r => r.stops.length)) { data.find(r => r.stops.length).stops.shift(); text = render(); }
    onHistory?.(data.flatMap(r => r.history.map(m => m.id)));
    return text.length <= limit ? text : text.slice(0, Math.max(0, limit - 1)) + '…';
}

// 规划交回的"主角团"那一块（章程 K1）：[{谁, 想干, 下一步, 拉她, 团里: [{跟谁, 什么}], 心思?}]，旧"为她"忽略；
// 玩家的角色那一条不收（他的打算由玩家自己演）。心思（用户 10/12，M 数据约定第 2 条）：写了才有这一格
export function crewPlanOf(v, player = []) {
    const str = (x, max) => (typeof x === 'string' ? x.trim().slice(0, max) : '');
    return (Array.isArray(v) ? v : []).map(p => {
        const mind = mindOf(p?.['心思'], p?.['小心思']);
        return { 谁: str(p?.['谁'], 40), 想干: str(p?.['想干'], 200), 下一步: str(p?.['下一步'], 200), 拉她: str(p?.['拉她'], 200),
            团里: (Array.isArray(p?.['团里']) ? p['团里'] : []).map(t => ({ 跟谁: str(t?.['跟谁'], 40), 什么: str(t?.['什么'], 200) })).filter(t => t.跟谁 && t.什么).slice(0, 6),
            ...(mind ? { 心思: mind } : {}) };
    }).filter(p => p.谁 && !player.includes(p.谁) && (p.想干 || p.下一步 || p.拉她 || p.团里.length || p.心思)).slice(0, 8);
}
// 心思（用户 10/12，M 数据约定第 2、3 条）：{想要, 出发点, 打算, 瞒着, 识破了, 到哪为止}，每格一句、截 MIND_MAX 字，六格都留着（没写的是空串）；
// 打算属于小心思一类的标 小心思: true（写在心思里、写在那个人那一条上都认）。六格全空不算写了心思
export const MIND_KEYS = ['想要', '出发点', '打算', '瞒着', '识破了', '到哪为止'];
export const MIND_MAX = 160;
export function mindOf(v, flag = false) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const str = x => (typeof x === 'string' ? x.trim().slice(0, MIND_MAX) : '');
    const m = Object.fromEntries(MIND_KEYS.map(k => [k, str(v[k] ?? (k === '识破了' ? v['被识破了'] : undefined))]));
    if (!MIND_KEYS.some(k => m[k])) return null;
    const trick = [v['小心思'], flag].some(x => x === true || x === 'true' || x === '是');
    return { ...m, ...(trick ? { 小心思: true } : {}) };
}
// 要紧的人：主角团以外有自己打算的，至多 KEY_PEOPLE_MAX 个：[{谁, 心思}]；玩家的角色、主角团里的人不收；心思格子平铺在那一条上的也认
export const KEY_PEOPLE_MAX = 2;
export function keyPeopleOf(v, { player = [], crew = [] } = {}) {
    const str = (x, max) => (typeof x === 'string' ? x.trim().slice(0, max) : '');
    return (Array.isArray(v) ? v : []).map(p => ({ 谁: str(p?.['谁'], 40), 心思: mindOf(p?.['心思'] ?? p, p?.['小心思']) }))
        .filter(p => p.谁 && p.心思 && !player.includes(p.谁) && !crew.includes(p.谁)).slice(0, KEY_PEOPLE_MAX);
}
// 规划对还没下文的口子的回答（章程 K1，数据约定第 4 条）：[{题, 处理: 收|续, 落地, 续成}]；认不出处理的不收。K2 照答办（收→记一条了结，续→续的次数＋1）
export const GAP_ACTIONS = ['收', '续'];
export function gapsOf(v) {
    const str = (x, max) => (typeof x === 'string' ? x.trim().slice(0, max) : '');
    const how = x => { const s = str(x, 20); return /续|接着|再排|延/.test(s) ? '续' : /收|了结|落地|结束|完/.test(s) ? '收' : null; };
    return (Array.isArray(v) ? v : []).map(g => ({ 题: str(g?.['题'], 30), 处理: how(g?.['处理']), 落地: str(g?.['落地'], 200), 续成: str(g?.['续成'], 30) }))
        .filter(g => g.题 && g.处理).slice(0, 24);
}
// 事件配比（章程 K1）：
//   有主角在场或冲着主角来的事不到六成——"主角团的事只占 N 件里的 M 件"（单主角："主角的事……"）。算在场或冲着来：
//   主角团里谁（含玩家的角色）牵头、去那儿，或者名字写在题、露面、应答、知情、用在、由头里；或者找上门来的（冒在主角眼前）。
//   单主角的局这条基本都满足，不会误报；没有主角团名单不查。
//   "世界"和名册外的人（这一份的新面孔）牵头的超过四分之一；
//   （"这一份一件意外都没有"那条 D-212 加、T076 11/03 去掉：不再查意外）
//   同一天挤得太多、同一天两件一整轮（D-213：别像赶场）
export const CREW_SHARE = 0.6, FILLER_SHARE = 0.25;
// 打的戏：只认通用的字（"冷战""挑战""观战""论战""战友"不算）
export const FIGHT = /打斗|打架|打起来|开打|打一架|打一场|打赢|打输|挨打|殴打|厮打|斗殴|(?<![冷论观挑])战(?![友术略])|交火|伏击|对峙|追杀|突袭|围攻|火并|械斗|决斗|枪战|格斗/;
// minds：这一份写的心思（主角团、要紧的人）；不给（只看事件配比的老调用）就不查"角色是活的"那三条
export function mixWarnings(items, { crew = [], player = [], faces = [], minds = null, pace = null } = {}) {
    const out = [];
    const total = items.length;
    if (!total) return out;
    out.push(...rhythmWarnings(items, { pace }));
    const all = [...new Set(crew.map(x => String(x ?? '').trim()))].filter(x => x && x !== WORLD);
    const others = all.filter(x => !player.includes(x));
    const near = (a, b) => !!a && !!b && (a === b || (a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a))));
    const inText = i => [i.title, i.surface, i.respond, i.know, i.fit, i.errand].join(' ');
    if (all.length) {
        const ours = items.filter(i => all.some(c => near(c, i.who) || near(c, i.goer) || (c.length >= 2 && inText(i).includes(c))) || entryOf(i) === '找上门').length;
        if (ours < total * CREW_SHARE) out.push(`${others.length ? '主角团' : '主角'}的事只占 ${total} 件里的 ${ours} 件`);
    }
    const filler = items.filter(i => i.who === WORLD || faces.includes(i.who)).length;
    if (filler > total * FILLER_SHARE) out.push(`"世界"和名册外的人牵头的有 ${filler} 件，超过 ${total} 件的四分之一`);
    const bare = items.filter(needsLead(player)).map(i => `「${i.title}」`);
    if (bare.length) out.push(`到现场、要${personWord(player[0] ?? '玩家的角色')}在场却没配引子：${bare.join('')}`);
    if (minds) out.push(...aliveWarnings(items, { others, minds, player }));
    return out;
}
// 一天的松紧（D-213，用户 10/18）——只提醒、不退件；整份少于 3 件不查，镜头外的、局势排的"后续·当下"不算件数：
//   （T076，11/03：原先"这一份一件意外都没有"那条去掉了——正文放开、后面又催回去，规矩大过目的）同一个"第几天后"（第 0 格除外，那一格有"头一格"那条）件数超过这局一格的上限加一；同一天两件以上一整轮的重戏
export function rhythmWarnings(items, { pace = null } = {}) {
    const counted = (items ?? []).filter(i => entryOf(i) !== '镜头外' && i.motif !== NOW_MOTIF);
    if (counted.length < 3) return [];
    const out = [];
    const p = pace?.perUnit ? pace : paceOf(pace);
    const days = new Map();
    for (const i of counted) { const d = Math.max(0, Math.round(Number(i.afterDays) || 0)); days.set(d, [...(days.get(d) ?? []), i]); }
    const dayName = d => (d === 0 ? '今天' : `第 ${d} 天`);
    for (const [d, list] of [...days].sort((a, b) => a[0] - b[0])) {
        // 头一格（第 0 格）另有"头一格排了几件"那条（章程 H5），这里不重复报件数
        if (d > 0 && list.length > p.perUnit[1] + 1) out.push(`${dayName(d)}挤了 ${list.length} 件`);
        const heavy = list.filter(i => units(i) === 3).length;
        if (heavy >= 2) out.push(`${dayName(d)}有 ${heavy} 件一整轮的重戏`);
    }
    return out;
}
// 角色是活的（用户 10/12：规划太保守，名册里的人只等事情找上门、不自己出手；可改完又不能人人都冲着她来、都在打小主意）——三条只提醒、不退件：
//   主角团里（玩家的角色除外）有人这一份没有自己出手的事。算他自己出手：谁去是他；或者他牵头、而且不是冲他来的——
//     到现场的算；找上门、镜头外的看露面：他的名字头一回出现时是做事的那个（前面不是"找、给、往、被……"，后面不是"被、的、家、收到……"）；
//     "有人往他家门缝里塞了张条子""他被人堵在路口"是冲他来的，不算；
//   标了小心思的超过一件（一个节点至多一件）；
//   心思里"想要"冲着她（写了她的名字或"她"）的超过一半。
const AT_HIM = /[找给向对把让被冲朝跟往叫请催逼堵拦约替帮]$/;
const HIS_THING = /^(?:被|的|家|收到|接到|挨|遭)/;
const doesIt = (surface, c) => {
    const s = String(surface ?? ''), at = s.indexOf(c);
    return at >= 0 && !AT_HIM.test(s.slice(0, at)) && !HIS_THING.test(s.slice(at + c.length));
};
export function ownMove(i, c) {
    const same = n => !!n && !!c && (n === c || (n.length >= 2 && c.length >= 2 && (n.includes(c) || c.includes(n))));
    if (same(String(i?.goer ?? '').trim())) return true;
    if (!same(String(i?.who ?? '').trim())) return false;
    return entryOf(i) === '到现场' || doesIt(i.surface, c);
}
const towardHer = (want, player = []) => /她/.test(want) || player.some(p => p && want.includes(p));
export function aliveWarnings(items, { others = [], minds = [], player = [] } = {}) {
    const out = [];
    const idle = others.filter(c => !(items ?? []).some(i => ownMove(i, c)));
    if ((items ?? []).length && idle.length) out.push(`主角团里这一份没有自己出手的事：${idle.join('、')}`);
    const ms = (minds ?? []).filter(Boolean);
    const tricks = ms.filter(m => m.小心思 === true).length;
    if (tricks > 1) out.push(`标了小心思的有 ${tricks} 件，一个节点至多一件`);
    const wants = ms.map(m => String(m.想要 ?? '').trim()).filter(Boolean);
    const toHer = wants.filter(w => towardHer(w, player)).length;
    if (toHer * 2 > wants.length) out.push(`心思里"想要"冲着${personWord(player[0] ?? '玩家的角色')}的有 ${toHer} 个，超过 ${wants.length} 个的一半`);
    return out;
}
// 到现场、要她在场却没配引子（章程 L1，用户 10/12：她不知道就错过了）——只提醒、不退件：
// 要她在场＝露面、用在里有她的名字（别人自己去办事、去取东西的不算）；谁去是她自己的（她自己会去）不报
const herName = (n, player = []) => { const s = String(n ?? '').trim(); return !!s && (/^(?:玩家|主角)/.test(s) || player.some(p => p && (p === s || (p.length >= 2 && s.length >= 2 && (p.includes(s) || s.includes(p)))))); };
export const needsLead = (player = []) => i => entryOf(i) === '到现场' && !String(i.lead ?? '').trim() && !herName(i.goer, player)
    && player.some(p => p && (p.length >= 2 || /^[A-Za-z0-9]$/.test(p)) && `${i.surface ?? ''} ${i.fit ?? ''}`.includes(p));

// 旧件按稳定编号逐件回答留／撤／换；换成须精确唯一对应最终入库的新件。
// 认不出处理的不收；submitPlan 照答办，没答到的照 F1 的规矩
export const OLD_ACTIONS = ['留', '撤', '换'];
export function oldsOf(v, { byId = false } = {}) {
    const str = (x, max) => (typeof x === 'string' ? x.trim().slice(0, max) : '');
    const how = x => { const s = str(x, 20); return /换|替/.test(s) ? '换' : /撤|删|去掉|不要|作废|收/.test(s) ? '撤' : /留|保留|不动|照旧/.test(s) ? '留' : null; };
    return (Array.isArray(v) ? v : []).map(o => ({ ...(byId ? { id: o?.编号 } : { title: str(o?.['题'], 30) }), how: how(o?.['处理']), to: str(o?.['换成'], 30) }))
        .filter(o => (byId ? Number.isSafeInteger(o.id) && o.id > 0 : o.title) && o.how).slice(0, 48);
}
// 写给后台、程序的话（章程 H3，第二轮对比：五处"前台不用管""由系统推演""由骰子生成"、文件名混进了递给前台的格子）：
// 露面、应答、知情、来由里有这类字样的那件退回。只认说给后台的固定说法——故事里本来就会有的"酒店前台""门禁系统""后台化妆间"
// "交给前台处理""由骰子决定输赢"不拦，所以动词只认推演、生成、演、写、发挥这类只有写幕后的人才会用的
export const BACKSTAGE = new RegExp([
    '由(?:系统|程序|后台|骰子|规划)(?:来|去)?(?:推演|生成)',
    '(?:系统|程序|后台|规划)(?:会|自动|来)?推演',
    '骰子(?:生成|长出)',
    '前台(?:不用|不必|无需|自行)(?:管|演|写|交代|发挥)',
    '(?:交给|递给|留给)前台(?:去|来)?(?:演|写|发挥)',
    '前台模型',
    '角色卡|世界书|开局单|详见',
    '[\\w\\-]+\\.(?:json|md|txt|mjs|js|png|jpe?g|ya?ml|docx?|pdf)\\b',
    '\\[\\d+\\]',
    '(?:约定|事件|条目)编号|编号说明',
].join('|'), 'i');

// 路标选择的一行：选了什么（自己写／跳到下一件的另说）、当时给了哪几条
export const SIGN_PICKS_MAX = 10;   // 简报里至多带最近几次选择（T074）
export const pickLine = p => p.kind === 'write' ? `· 没选，自己写（当时给的：${(p.offered ?? []).join('、') || '无'}）`
    : `· 选了「${p.picked}」${p.kind === 'skip' ? '（跳到下一件事）' : ''}；没选的：${(p.offered ?? []).filter(x => x !== p.picked).join('、') || '无'}`;

// 该不该叫规划者（N-88：一个主线节点规划一次）：还没有规划；玩家用 /聊 说了新的方向；上一个节点算成或明显落空了
// （每个剧情日由便宜模型看一眼，见 NODE_CHECK_SYSTEM）；节点里的事都放完了（接了或沉了）。⛔ 不按剧情日、不按菜单剩几条叫。
export function needsPlan({ lastPlan, usedUp = false, newNotes, directNotes = false, nodeOver = null, target = null }) {
    if (!lastPlan) return 'first';
    if (lastPlan.status !== 'ready') return null;   // 已经在等了（或没成，等用户在面板上再要）
    if (newNotes && directNotes) return 'notes';
    if (nodeOver === '算成') return 'node_done';
    if (nodeOver === '落空') return 'node_failed';
    if (nodeOver === '转向') return 'turn';
    if (target === false) return 'shift';
    if (usedUp) return 'used_up';   // 本份规划的事逐件都有了实际处置（plan-usage.mjs）
    return null;
}

// 规划没连上自己再试（T074）：只认"连得上就能好"的失败；格式坏了、写一半断了、被拦了、没正文的再试多半还是坏的，不自动花钱。
// attempts：这一份规划的尝试，新的在前（store.planAttempts 的样子）。拿不准（时间读不出、没有失败记录）一律当不到时候。
export const RETRY_FAILURES = Object.freeze(['connection', 'timeout', 'overloaded', 'unavailable']);
export const RETRY_AUTO = Object.freeze({ gapMin: { default: 10, min: 1, max: 1440 }, max: { default: 3, min: 1, max: 10 },
    // T149a：时间主件答不出时段时，越过核验的补拍两次之间至少隔几楼
    stuckGap: { default: 8, min: 2, max: 60 } });
export const retryKnob = (v, k) => { const r = RETRY_AUTO[k], n = Number(v); return v != null && v !== '' && Number.isInteger(n) && n >= r.min && n <= r.max ? n : r.default; };
export function planRetryDue({ plan, attempts = [], running = false, nowMs = Date.now(), gapMin, max } = {}) {
    if (!plan || plan.status !== 'requested' || running) return false;
    const mine = attempts.filter(a => a.planId === plan.id);
    const latest = mine[0];
    if (!latest || latest.status !== 'failed' || !RETRY_FAILURES.includes(latest.failure)) return false;
    if (mine.filter(a => a.source === 'auto-retry').length >= retryKnob(max, 'max')) return false;
    const done = Date.parse(latest.finishedAt);
    return Number.isFinite(done) && nowMs - done >= retryKnob(gapMin, 'gapMin') * 60000;
}

// 一件事的后果两格（方案 口袋细调 第二节；F1 给规划加格之前，没接会怎样先拿"沉底"那句顶）
// 没接会怎样和沉底都写局面怎么变，别替牵头的人写退让。
export const ifTakenOf = m => String(m?.ifTaken ?? m?.if_taken ?? '').trim();
export const ifSunkOf = m => String(m?.ifSunk ?? m?.if_sunk ?? m?.sink ?? '').trim();
// 原调度相关性：用上了，或后续玩家文本碰到了这件事。
export const takenOf = (m, messages = []) => m?.status === 'used' || (m?.status === 'shown' && Number.isFinite(m.settled_pos) && messages.some(x => x.is_user && x.pos > m.settled_pos && reachedFor(m, x.text)));
export const refusedOf = legacyMenuRefusal;

const RESPONSE_STATUS = {
    waiting: '还排着，没放出来', pocket: '还排着，在口袋里', shown: '场记留有露面记录',
    used: '场记留有回应材料调度记录', sunk: '沉底了', sunk_told: '沉底了', void: '不成立了，撤了', expired: '没赶上，过期了',
};

export const hasScopedResponse = fact => !!fact && (fact.choices.length > 0 || fact.parts?.some(p => p.accepted || p.refused));

export function responseSummary(fact) {
    if (!fact) return '';
    const results = [];
    if (fact.refused) results.push(fact.legacyRefused && !fact.choices.length ? '被推掉了' : '玩家明确拒绝');
    if (fact.accepted) results.push('玩家明确同意');
    if (!fact.accepted && !fact.refused && hasScopedResponse(fact)) {
        const parts = fact.parts.filter(p => p.received).toSorted((a, b) =>
            (a.receivedPos ?? Infinity) - (b.receivedPos ?? Infinity)
            || (a.receiptOrder ?? Infinity) - (b.receiptOrder ?? Infinity) || a.part - b.part);
        for (const part of parts) {
            results.push(`「${part.request}」${part.accepted ? '已同意' : part.refused ? '已拒绝' : '未确认回应'}`);
        }
    }
    if (fact.completed) results.push('已经办完');
    return results.join('；');
}

export function responseResultLine(menu, fact, { situation = false, missed = '', held = menu.refusalPending } = {}) {
    const sunk = menu.status === 'sunk' || menu.status === 'sunk_told';
    const missedResponse = sunk && !menu.answeredBeforeSinking && !hasScopedResponse(fact);
    const state = missedResponse && situation ? (missed ? `${missed}，沉了` : '一直没人接，沉了') : RESPONSE_STATUS[menu.status] ?? menu.status;
    const shown = fact?.shown;
    const summary = responseSummary(fact);
    let result = shown ? '拿出来了' : summary ? '' : state;
    if (summary) result += `${result ? '，' : ''}${summary}`;
    if ((shown || summary) && ['void', 'expired', 'sunk', 'sunk_told'].includes(menu.status)) result += `；调度：${state}`;
    if (held) return result + '；相关安排待核';
    if (fact?.accepted && ifTakenOf(menu)) return `${result}（接了往后可考虑：${ifTakenOf(menu)}）`;
    if ((fact?.legacyRefused && fact.refused && !fact.choices.length && !fact.completed) || missedResponse) {
        if (ifSunkOf(menu)) result += `（${situation || fact?.legacyRefused ? '没接会怎样' : '没接'}：${ifSunkOf(menu)}）`;
    }
    return result;
}

// 节点检查那一问：目标、算成、落空＋最近记下的事。
// continued：续了的那几件（这一份规划"口子"里答了续的：原来那件 → 接着它的那件，见 slot.nodeCheckTaken）；queued：还排着的事——
// 节点检查顺带看续了的接上没有（只提醒，不强制重规划；章程 K1）
export function nodeCheckPrompt(node, lines, { continued = [], queued = [], secrets = [], sceneSkip = [], stageCheck = null } = {}) {
    const offerStageEvidence = stageEvidenceReader(stageCheck);
    const recent = lines.map(row => typeof row === 'string' ? row
        : offerStageEvidence(row, recordParts(row), row.text, true) ? `[记录${row.id}] ${row.text}` : row.text);
    return [`【这个阶段的目标】${node.目标}`, `【怎样算成】${node.算成 || '（没写）'}`, `【怎样算落空】${node.落空 || '（没写）'}`, '', '【最近记下的事】', ...recent,
        ...sceneSkip,
        ...(continued.length ? ['', '【续了的那几件】（原来那件 → 接着它的那件）', ...continued] : []), ...(continued.length && queued.length ? ['', '【还排着的事】', ...queued] : []),
        ...(secrets.length ? ['', '【有人瞒着的事】下面这些事有人瞒着谁。看聊天和账，被瞒的人现在是不是已经知道了；知道了写哪件、谁知道了、怎么知道的、依据一句。亲耳听到、亲眼看到、被人告诉才算；猜测不算，拿不准就不算。事文和名字照原文。', ...secrets.map(x => `· ${x.事}；知道的人：${x.知道.join('、')}；瞒着：${x.不让.join('、')}`)] : [])].join('\n');
}
export function parseNodeCheck(text) {
    const m = String(text ?? '').match(/\{[\s\S]*\}/);
    let raw = null;
    raw = m ? looseJson(m[0]) : null;   // 正文里的半角引号修一遍（B 段实测：转向检查判对了"弄断"，引号没转义整句丢了）
    let strict = null;
    try { strict = m ? JSON.parse(m[0]) : null; } catch {}
    const result = ['算成', '落空', '还没'].includes(raw?.['结果']) ? raw['结果'] : '还没';
    // 续了还没接上的（章程 K1）：写进判词里，规划和日志都看得见；不改结果
    const loose = (Array.isArray(raw?.['没接上']) ? raw['没接上'] : []).map(x => String(x ?? '').trim().replace(/^「|」$/g, '')).filter(Boolean).slice(0, 8);
    const why = typeof raw?.['依据'] === 'string' ? raw['依据'].slice(0, 300) : '';
    const leaks = (Array.isArray(raw?.漏了) ? raw.漏了 : []).filter(x => x && ['事', '谁知道了', '怎么', '依据'].every(k => typeof x[k] === 'string' && x[k].trim())).slice(0, 20).map(x => Object.fromEntries(['事', '谁知道了', '怎么', '依据'].map(k => [k, x[k].trim().slice(0, k === '事' ? 2000 : 300)])));
    return { ...stageReferencesOf(strict, raw, m?.[0]), result, ...(loose.length ? { stageWhy: why } : {}), why: loose.length ? `${why}${why ? '；' : ''}续了还没接上：${loose.map(t => `「${t}」`).join('')}` : why, ...(leaks.length ? { leaks } : {}) };
}

// 掷骰（可复现）：同一条、同一天，结果不变。
// shown＝角色已经把这件事拿出来了（记账认出来的，D-100）；接下来给后半截，然后算 used。
export const SETTLED = new Set(['used', 'shown', 'sunk', 'sunk_told', 'void', 'expired']);
// 只读当前可见记录；结果必须能用原文核实，任何相反结论都阻断成功。
export function menuSuccessEvidence(m, context = {}) {
    return menuBoundaryEvidence(m, '收尾', context).proofs;
}
// 后件只凭同一窗口里有原文依据的实际成功解锁；菜单状态不是办成的证据。
export function afterBlocked(m, menu = [], statusOf = x => x.status, context = {}) {
    if (!m?.after_title) return false;
    if (m[ECHO_PREDECESSOR_MISSING]) return true;
    const same = menu.filter(x => x.plan_id === m.plan_id && x.title === m.after_title);
    const prior = same.length ? same : menu.filter(x => x.plan_id < m.plan_id && x.title === m.after_title);
    if (prior.length !== 1 || prior[0].id === m.id) return true;
    return !menuSuccessEvidence(prior[0], context).length;
}

export const roll = (key, sides) => parseInt(createHash('sha256').update(String(key)).digest('hex').slice(0, 8), 16) % sides;

// 口袋：到时候的才进，每件每个剧情日掷一次（三次里两次进）；在口袋里过两个剧情日没人碰就沉底。
// 同时放几件看事态（用户 9/27 定，不固定一样）：按分量折成份数（一句 1、半轮 2、一整轮 3，没写算 2），口袋装得下多少份——
// 平时 3 份（一件重的，或一件半轮加一件一句）；到时候的事积得多（4 件以上、8 件以上）各多 1 份；最近放出去的两件接连沉底（玩家顾不上）就收回到 2 份。
// 这是中档的数；慢档平时 2 份、最多 2 份，快档平时 4 份、最多 5 份（pace：tempo.paceOf，章程 H2）。
// dayOf(消息位置)：按现在的剧情日算"进口袋那天"（记账落后时当时记下的天数会偏小，追上来后不能因此一下子沉底）。
export function pocketBudget(menu, ready, pace = null) {
    const p = paceOf(pace);
    const settled = menu.filter(m => entryOf(m) !== '眼前' && SETTLED.has(m.status) && m.status !== 'void' && m.status !== 'expired' && Number.isFinite(m.pocket_pos)).sort((a, b) => a.pocket_pos - b.pocket_pos || a.id - b.id);
    const lastTwo = settled.slice(-2);
    if (lastTwo.length === 2 && lastTwo.every(m => m.status !== 'used' && m.status !== 'shown')) return p.backoff;
    return Math.min(p.pocketMax, p.pocket + (ready >= 4 ? 1 : 0) + (ready >= 8 ? 1 : 0));
}
// firm：记下的日子和时段。沉底只按确认时间算；进不进口袋按眼下的日子。
// hold（N-268、D-140：场面 > 约定 > 口袋）：今天有说好的事、还没到办完的时候——和它无关的先不进口袋，口袋里的也先不沉；
// 和它是一回事的（hold.related）不掷骰子、不占份数，到了就进。
// 闹大了的事眼下的后续（局势排的，D-170）：就是冲着眼前这一摊来的——今天有说好的事也不先放着，到了就进、不掷骰子
export const NOW_MOTIF = '后续·当下';
// gone(m)：过期或前提没了（expiredPocket、premiseGone，章程 F1）——和沉底分开：返回 { status: 'expired'|'void', why } 的那件先收掉，不再沉、不再进
// timeScale：这一局的尺度；时间主件答不出两端的时段时，兜底照旧比较剧情日和条数。
// pace：这局的节奏（章程 H2，tempo.paceOf）——份数、沉底的时段数和条数、氛围意外各几件、一场戏叠几件；不给就是中档。
// stacked：此刻这场戏里已经拿出来、还没下文的有几件（stackedHere）；到了这一档的上限，别的先不进口袋（镜头外的、局势排的"当下"、跟着约定的不算）。
export function stepPocket(menu, ctx) {
    const { today, dayOf = null, at = 0, firm = null, hold = null, refusalHold = () => false, keep = () => false, gone = null, timeScale = DAY, pace = null, contentTier = null } = ctx;
    const ts = scaleOf(timeScale);
    const basePace = paceOf(pace, ts);
    const intimateFirst = contentTier === '纯NSFW';
    const p = intimateFirst ? { ...basePace, mix: { ...basePace.mix, 亲密: basePace.name === '慢' ? 1 : 2 } } : basePace;
    const now = m => m.motif === NOW_MOTIF;
    const held = m => entryOf(m) !== '眼前' && !!hold && !hold.related(m) && !now(m);
    const changes = [];
    const expiryHeld = new Set();
    if (gone) for (const m of menu.filter(m => !fulfillmentBlocked(m) && (m.status === 'pocket' || m.status === 'waiting' ||
        (m.status === 'void' && ['waiting', 'pocket'].includes(m.beforeVerification) && expiryNeedsVerification(m))))) {
        const g = gone(m);
        if (g?.holdExpiry) expiryHeld.add(m.id);
        if (g?.status) changes.push({ id: m.id, status: g.status, why: g.why ?? '', ...(Number.isFinite(g.basisDay) ? { basisDay: g.basisDay } : {}), ...(g.basisPart ? { basisPart: g.basisPart } : {}), ...(g.by ? { by: g.by } : {}) });
    }
    const out = m => changes.some(c => c.id === m.id);
    const sink = firm ?? { today, dayOf };
    const pocketDay = m => (sink.dayOf && Number.isFinite(m.pocket_pos) ? sink.dayOf(m.pocket_pos) : m.pocket_day);
    // 中档两时段，等着去那儿或在镜头外的五时段。旧件缺入袋楼、时间账缺时段时，用原来的日数或条数兜底。
    const slow = m => entryOf(m) !== '找上门' && entryOf(m) !== '眼前';
    const agedByDay = m => sink.today - pocketDay(m) >= (slow(m) ? p.slow : p.sink);
    const agedByMessages = m => at && Number.isFinite(m.pocket_pos) && at - m.pocket_pos >= (slow(m) ? p.slowMsgs : p.sinkMsgs);
    const staleBy = m => {
        const from = sink.periodAt?.(m.pocket_pos), to = sink.periodAt?.(at);
        if (from && to) return to.index - from.index >= (slow(m) ? p.slowParts : p.sinkParts) ? to : null;
        if (agedByMessages(m)) return {};
        return agedByDay(m) ? { day: sink.today } : null;
    };
    // 跟着一件还没办的约定的（"看完病一起去看房"之于看房时碰上的那件）：等那件事去办，不按时间沉（keep，试玩 10/5）
    // 但递出去好几次（offerMax）都没人接的，这层豁免不再成立（T077，试玩局一件"说好的相关"的事被挑了 87 次、前台一次没演，口袋里待了 147 楼）：照常按上面的时间沉
    const worn = m => (m.offered_n ?? 0) >= p.offerMax;
    for (const m of menu.filter(m => m.status === 'pocket' && !out(m) && !fulfillmentBlocked(m) && !refusalHold(m.id) && !held(m) && !expiryHeld.has(m.id) && (!keep(m) || worn(m)))) {
        const basis = staleBy(m);
        if (!basis) continue;
        const entry = capacityEntry(m, ctx).entry;
        // 暂停的可选邀约不因久放沉底（沉底会当成已放下），原有期限照走。
        if (entry === 'normal' && optionalWaitBlocked(m)) continue;
        const change = entry === 'normal'
            ? { id: m.id, status: 'sunk', ...(keep(m) ? { why: `递了 ${m.offered_n} 次没人接，不再等说好的那件事` } : {}) }
            : { id: m.id, status: 'expired', why: entry === 'waiting' ? '等玩家主动行动的期限已过' : '复查期限已过，尚未交付后续' };
        if (Number.isFinite(basis.day)) Object.defineProperty(change, 'basisDay', { value: basis.day });
        if (basis.part) Object.defineProperty(change, 'basisPart', { value: basis.part });
        changes.push(change);
    }
    const statusOf = m => changes.find(c => c.id === m.id)?.status ?? m.status;
    for (const { item, allowed } of pocketAvailability(menu, { ...ctx, today: sink.today, statusOf }).values()) {
        if (allowed && statusOf(item) === 'waiting') changes.push({ id: item.id, status: 'pocket', pocket_day: sink.today });
    }
    return changes;
}

export const hasPocketAccess = m => m?.access?.onlyPlayer === true || m?.access?.actionUnverified === true;
const impulsePocket = m => m.status === 'pocket' && m.pocket_by === '兴头';

function capacityEntry(m, ctx) {
    if (!hasPocketAccess(m) || !['waiting', 'pocket'].includes(m.status)
        || (m.status === 'pocket' && m.promise_ref != null && ctx.hold?.related(m))) return { entry: 'normal' };
    if (m.access.actionUnverified || !m.access.action?.actor || !m.access.action?.target || !m.access.action?.way || !m.access.action?.purpose)
        return { entry: 'unverified' };
    const action = playerEntryAction(m, ctx);
    if (!action) return { entry: 'waiting' };
    const reply = m.held_reply;
    const adopted = reply && messageIn(ctx.messages, reply);
    const deliveredAction = adopted && !adopted.hidden
        && (action.pos <= reply.offerPos ? action : playerEntryAction(m, ctx, reply.offerPos));
    return { entry: 'triggered', action: deliveredAction || action, ...(deliveredAction ? { retained: true } : {}) };
}

export function pocketAvailability(menu, ctx = {}) {
    return pocketGate(menu, ctx).allocate();
}

// 普通入袋和兴头提前共用；唯一可免的是候选件的 ready_day。
// statusOf 让普通步进看见本轮先过期／沉底的结果；提前按写入前的最新菜单重建。
// 核验：问 supplyVerdict（T173 1b）。开着核验或合同件，只有核验否决的不进袋；没核过、拿不准、调用失败、耗尽都按可供，
// 入袋时仍按各自的进场类型核容量和类别。exhausted 参数还收着（调用方照传），只交给读口写原因，不再拦。
export function pocketGate(menu, ctx = {}) {
    const { today, start = null, part = null, at = 0, hold = null, gone = null, pace = null, stacked = 0, contentTier = null, timeScale = DAY,
        statusOf = m => m.status, visible = [], messages = [], refusalHold = () => false, notHere = () => false, verified = false, exhausted = () => false } = ctx;
    const base = paceOf(pace, scaleOf(timeScale)), intimateFirst = contentTier === '纯NSFW';
    const p = intimateFirst ? { ...base, mix: { ...base.mix, 亲密: base.name === '慢' ? 1 : 2 } } : base;
    const now = m => m.motif === NOW_MOTIF;
    const blocked = m => afterBlocked(m, menu, statusOf, { visible, messages });
    const entries = new Map(menu.map(m => [m.id, capacityEntry(m, ctx)]));
    const entry = m => entries.get(m.id).entry;
    const retained = m => statusOf(m) === 'pocket' && entries.get(m.id).retained === true;
    const applies = m => statusOf(m) === 'waiting' || (statusOf(m) === 'pocket' && entry(m) === 'triggered' && !retained(m));
    const byId = new Map(menu.map(m => [m.id, m]));
    const expiries = new Map();
    const expiryOf = m => {
        if (!expiries.has(m.id)) expiries.set(m.id, gone?.(m));
        return expiries.get(m.id);
    };
    const valid = m => {
        if (candidateBlocked(m) || !applies(m) || ['waiting', 'unverified'].includes(entry(m))
            || ((verified || m.contract === 1 || entry(m) === 'triggered') && vetoed(m, { exhausted }))) return false;
        if (entry(m) === 'triggered' && m.purpose === '亲密' && ctx.allowIntimate && !ctx.allowIntimate(m)) return false;
        const expiry = expiryOf(m);
        return !expiry?.status && !expiry?.pendingExpiry && !blocked(m);
    };
    const readyDay = m => today >= m.ready_day || (entry(m) === 'triggered' && impulsePocket(m));
    const time = { today, start };
    const hasTriggered = [...entries.values()].some(e => e.entry === 'triggered');
    const order = m => hold?.related(m) ? 0 : 1;
    const otherwiseReady = menu.filter(m => valid(m) && (readyDay(m) || m.id === ctx.earlyId) && triggerTimeReady(m, part, time))
        .sort((a, b) => (hasTriggered ? order(a) - order(b) : 0) || rankOf(a, intimateFirst) - rankOf(b, intimateFirst) || a.ready_day - b.ready_day || a.id - b.id);
    const ready = otherwiseReady.filter(m => !refusalHold(m.id));
    const stillIn = menu.filter(m => !candidateBlocked(m) && statusOf(m) === 'pocket' && entryOf(m) !== '眼前'
        && (retained(m) || ['normal', 'unverified'].includes(entry(m))));
    // 同锚点重取时，本轮已正常入袋的件仍计入本轮扩容量尺。
    const newlyAdmitted = hasTriggered ? stillIn.filter(m => m.pocket_pos === at && !m.pocket_by && entry(m) === 'normal').length : 0;
    const budget = pocketBudget(menu, otherwiseReady.filter(m => entryOf(m) !== '眼前' && today >= m.ready_day).length + newlyAdmitted, p);
    const countsForBudget = m => !['眼前', '镜头外', '到现场'].includes(entryOf(m));
    let used = stillIn.filter(countsForBudget).reduce((sum, m) => sum + units(m), 0);
    const kinds = new Map(Object.keys(p.mix).map(k => [k, stillIn.filter(m => entryOf(m) !== '到现场' && m.purpose === k).length]));
    const blockedBy = (id, { ignoreReadyDay = false } = {}) => {
        const m = byId.get(id);
        if (candidateBlocked(m)) return candidateBlocked(m);
        if (m && refusalHold(id)) return '相关安排待核';
        if (m && entry(m) === 'waiting') return '待玩家发起';
        if (m && entry(m) === 'unverified') return '玩家主动行动的起步条件未核实';
        if (m && entry(m) === 'triggered') {
            const expiry = expiryOf(m);
            if (expiry?.status) return expiry.why || '事件期限已经过了';
            if (expiry?.pendingExpiry) return '在等核实事件期限';
            const verdict = supplyVerdict(m, { exhausted });
            if (verdict.state === '否决') return verdict.reason;
            if (blocked(m)) return '在等前置事件办成';
        }
        if (m && retained(m)) return null;
        if (!m || !valid(m) || !triggerTimeReady(m, part, time) || (!ignoreReadyDay && !readyDay(m))) return '还没到出场的时候';
        const e = entryOf(m);
        if (entry(m) === 'triggered' && e === '到现场' && notHere(m)) return '还没到这件事发生的地方';
        if (e === '眼前' || e === '镜头外') return null;
        if (hold && !hold.related(m) && !now(m)) return '在等今天这件约';
        if (e !== '到现场' && !now(m) && kinds.has(m.purpose) && kinds.get(m.purpose) >= p.mix[m.purpose]) return '同类的事已经排满';
        if (!now(m) && !hold?.related?.(m) && (stacked >= p.stack || (m.purpose === '亲密' && stacked > 0))) return '在等眼下的事有下文';
        if (e === '到现场' || hold || now(m) || !used || used + units(m) <= budget) return null;
        return '口袋已经排满';
    };
    const take = m => {
        if (!countsForBudget(m)) return;
        used += units(m);
        if (kinds.has(m.purpose)) kinds.set(m.purpose, kinds.get(m.purpose) + 1);
    };
    const full = () => used >= budget;
    const row = (m, reason) => ({
        item: m, allowed: !reason, reason, ...entries.get(m.id),
        ...(entry(m) === 'triggered' && reason ? {
            followup: '只交付尚未发生的后续', review: { ttl: ttlOf(m), pocketPos: m.pocket_pos ?? null,
                when: '原期限内下一次符合时点、场景和人物权限的回复' },
        } : {}),
    });
    const allocate = () => {
        const results = new Map();
        let stop = false;
        for (const m of ready) {
            const e = entryOf(m);
            const stops = stop && e !== '眼前' && e !== '到现场';
            const reason = stops ? '口袋已经排满' : blockedBy(m.id, { ignoreReadyDay: m.id === ctx.earlyId });
            results.set(m.id, row(m, reason));
            if (reason) continue;
            take(m);
            if (countsForBudget(m) && !hold && !now(m) && full()) stop = true;
        }
        for (const m of menu) if (!results.has(m.id)) results.set(m.id, row(m,
            candidateBlocked(m) || refusalHold(m.id) || applies(m) || retained(m) || ['waiting', 'unverified'].includes(entry(m)) ? blockedBy(m.id) : null));
        return results;
    };
    return { ready, blockedBy, canEnter: (id, options) => !blockedBy(id, options), take, full, allocate };
}

const RANK = { 主线: 0, 关系: 1, 亲密: 1.75, 意外: 2, 氛围: 3 };
const rankOf = (m, intimateFirst = false) => intimateFirst && m.purpose === '亲密' ? -1 : RANK[m.purpose] ?? 1.5;

// 过期（章程 F1，用户 10/10："有的口袋实际上应该过期了……只有那场戏会用到，没用就该过期"）：时机过了，没人错过什么——
// 静静撤，不给沉底那句、不进局势结果、不记后果；和沉底（触发了、拿出来了、玩家没接）分开。时效跟着这件事绕着什么转：
// 跟着人——那人进口袋时（或递出去时）在场、现在不在了；跟着地方——镜头那时在那儿、现在离开了；跟着时间——那个时段、那一天过了。
// "当天"过了那个剧情日；"三天内"照旧按沉底规矩；"一直"只等触发。
// 没写时效的旧件按字面猜（露面里"刚走出／刚进门／这会儿／正要"＝只在那场戏、跟着地方：在哪，没写就用"用在"的头一截）；猜不出的照旧按时间沉。
const SCENE_NOW = /刚走出|刚进门|这会儿|正要/;
export function ttlOf(m) {
    if (m?.ttl?.kind) return m.ttl;
    if (SCENE_NOW.test(m?.surface ?? '')) return { kind: SCENE_TTL, follow: '地方', what: m.place || String(m.fit ?? '').split(/[，,；;、]/)[0] || '', guessed: true };
    return null;
}
export function expiryNeedsVerification(m) {
    const follow = ttlOf(m)?.follow;
    return mainScene(m) && (follow === '时间' || follow === '地方');
}
const partIn = text => PART_WORDS.find(([w]) => String(text ?? '').includes(w))?.[1] ?? null;
// 地方对不对得上：写的那个地方和镜头所在的地方（场面表 camera.place）互相认得出（nearPlace 的认法）；抽不出实在的字就当认不出
const samePlace = (what, place, names = []) => !!place && /[一-鿿]{2,}/.test(what) && /[一-鿿]{2,}/.test(place) && (nearPlace({ place: what }, place, names) || nearPlace({ place }, what, names));
// ctx：today、dayOf（消息位置→剧情日）、at（最后一条）、partAt（消息位置→时段）、placeAt(pos)／placeNow（镜头在哪）、presentAt(pos)／presentNow（谁在场）、same(a, b)
export function expiredPocket(m, ctx = {}) {
    if (m?.status !== 'pocket' && m?.status !== 'waiting') return null;
    const t = ttlOf(m);
    if (!t || t.kind === '一直' || t.kind === '三天内' || t.kind === '直到') return null;
    const { today = 0, dayOf = null, at = 0, partAt = () => null, placeAt = () => null, placeNow = null, presentAt = () => [], presentNow = [], same = (a, b) => a === b, names = [] } = ctx;
    const inPocket = m.status === 'pocket' && Number.isFinite(m.pocket_pos);
    const day = inPocket && dayOf ? dayOf(m.pocket_pos) : (inPocket && Number.isFinite(m.pocket_day) ? m.pocket_day : m.ready_day);
    const dayGone = Number.isFinite(day) && today > day;
    if (t.kind === '当天') return dayGone ? { status: 'expired', why: '没赶上：那一天已经过了', basisDay: today } : null;
    const what = String(t.what ?? '').trim();
    if (t.follow === '时间') {
        const p = PART_ORDER.indexOf(partIn(what)), nowPart = PART_ORDER.indexOf(partAt(at));
        return dayGone || (today === day && p >= 0 && nowPart > p) ? { status: 'expired', why: `没赶上：${what || '那个时候'}已经过了`, basisDay: today, ...(!dayGone ? { basisPart: partAt(at) } : {}) } : null;
    }
    // 跟着人、跟着地方：得先在过（进口袋那一下、递出去那一下），现在不在了才算过期；一直没到过的照旧按时间沉
    const seenAt = [inPocket ? m.pocket_pos : null, Number.isFinite(m.held_pos) ? m.held_pos : null].filter(Number.isFinite);
    if (!seenAt.length) return null;
    if (t.follow === '人') {
        const who = what.replace(/^(?:跟着|绕着)/, '').split(/[，,、；;（(\s]/)[0];
        if (!who) return null;
        const has = names => (names ?? []).some(n => n === who || same(n, who));
        return seenAt.some(p => has(presentAt(p))) && !has(presentNow) ? { status: 'expired', why: `没赶上：${who}已经不在场了` } : null;
    }
    const place = what || m.place || String(m.fit ?? '').split(/[，,；;、]/)[0] || '';
    return seenAt.some(p => samePlace(place, placeAt(p), names)) && !samePlace(place, placeNow, names) ? { status: 'expired', why: `没赶上：镜头离开了${place}` } : null;
}
// 一场戏里已经叠了几件（章程 H2）：拿出来了（shown）、还没有下文（没用上、没沉）的那几件，拿出来那条上的场面和此刻是同一场戏——
// 同一个剧情日、同一个地方（镜头在哪，都认不出也算同一处）、同一拨在场的人。纯程序：场面表认地方和人。
// sceneAt(pos)／now：{ place, present }；dayOf(pos)、today 给了才比日子
export function stackedHere(menu, { sceneAt = () => null, now = null, same = (a, b) => a === b, dayOf = null, today = null, names = [] } = {}) {
    if (!now) return 0;
    const placeOk = (a, b) => (!a && !b) || (!!a && !!b && (a === b || samePlace(a, b, names)));
    const sameCrowd = (a = [], b = []) => a.length === b.length && a.every(x => b.some(y => same(x, y))) && b.every(y => a.some(x => same(x, y)));
    return (menu ?? []).filter(m => entryOf(m) !== '眼前' && m.status === 'shown' && Number.isFinite(m.settled_pos)).filter(m => {
        if (dayOf && Number.isFinite(today) && dayOf(m.settled_pos + 0.5) !== today) return false;
        const then = sceneAt(m.settled_pos);
        return !!then && placeOk(then.place, now.place) && sameCrowd(then.present ?? [], now.present ?? []);
    }).length;
}

// 前提里程序认得出的那一种（章程 F1）："某人还没来找她／还没见到她／还没进场"——那人之后进过场（landing.enteredSince），前提就不成立了。
// names：名册里的名字；entered(谁, 从哪条起)：他从那条以后进没进过场；since(m)：这件是在哪条上排的（规划那条、补进来的那条）
const NOT_YET = '还没(?:有)?(?:来找|找上门|找来|找过|见到|见过|见上|碰上|碰到|进场|露面|上门|来过|来|回来|到)';
const escRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function premiseGone(m, { names = [], entered = () => false, since = () => null } = {}) {
    if (m?.status !== 'pocket' && m?.status !== 'waiting') return null;
    const premise = String(m?.premise ?? '');
    if (!premise.includes('还没')) return null;
    const pos = since(m);
    if (!Number.isFinite(pos)) return null;
    for (const n of [...names].filter(Boolean).sort((a, b) => b.length - a.length)) {
        if (!new RegExp(`${escRe(n)}[^，。；,;]{0,4}${NOT_YET}`).test(premise)) continue;
        if (entered(n, pos)) return { status: 'void', why: `前提不成立：${n}已经来过了` };
    }
    return null;
}

// 玩家伸手了没有：他这句话碰到了口袋里那件事的字眼（题目或露面里的实词，两个以上）。
// 暂用字面；抽取开着时应改由记账判断（白皮书 §5.7"用掉没有交抽取层判"）。
// 虚的两个字（"那个""一个""亮了"、带"的了是"的）不算——长句取头尾两个字时最常出这种，光凭它们会误认
// （D-171，试玩 10/6：玩家打斗那句里有"那个""一个"，某人"那个号码响了"那件就被当成接了，那通电话再没出现）
const WEAK_PAIR = new Set(['那个', '一个', '这个', '那张', '这张', '一张', '一句', '一声', '一眼', '一下', '一点', '什么', '没有', '自己', '知道', '时候', '起来', '出来', '过来', '回来', '进来', '出去', '已经', '还是', '就是', '不是', '亮了', '响了', '来了', '走了', '好了', '名字', '一样', '这样', '那样']);
export const weakPair = w => WEAK_PAIR.has(w) || /^[的了是着在也就都和与把被给让向从到很还又再才只么吗呢吧啊]|[的了是着吗呢吧啊]$/.test(w);
export function reachedFor(item, userText) {
    const t = String(userText ?? '');
    const words = [...new Set(`${item.title} ${item.surface}`.match(/[一-鿿]{2,}/g) ?? [])].flatMap(w => (w.length <= 4 ? [w] : [w.slice(0, 2), w.slice(-2)])).filter(w => !weakPair(w));
    return words.filter(w => t.includes(w)).length >= 2;
}

// 待核实闸（T081）：口袋件递给某人后、那人已回但那条回复还没完成记账（isDone），这件先不算可再递、门上也不算 ready；
// 超过 AWAIT_SPAN 条或没有 isDone／记账关了就放行，免得记账挂了把件卡死。
export const AWAIT_SPAN = 10;
export function awaitingExtract(m, { messages = [], isDone = null, record = true, same = (a, b) => a === b, span = AWAIT_SPAN } = {}) {
    if (record === false || typeof isDone !== 'function' || m?.status !== 'pocket' || !m.held_by || !Number.isFinite(m.held_pos)) return false;
    const reply = (messages ?? []).find(row => Number.isFinite(row?.pos) && row.pos > m.held_pos && hisReply(row, m.held_by, same));
    if (!reply?.fp) return false;
    const lastPos = messages.at(-1)?.pos ?? reply.pos;
    return lastPos - reply.pos <= span && !isDone(reply.fp);
}

// 规划者写的"知情"：这件事拿出来时牵头的人知道什么、看到什么（只给到他身上，别让他多知道）。
// 规划者常顺手写"他不知道……"：那一句本身就把他不知道的交给了前台（试玩 9/30：点破了玩家角色的底细），那一句去掉。
const NOT_KNOWN = /不知道|不清楚|不知情|并不知|还不知|没意识到|蒙在鼓里|不晓得|没察觉|没发现/;
export const knownOnly = text => String(text ?? '').split(/(?<=[。；;！!？?，,])/).filter(s => s.trim() && !NOT_KNOWN.test(s)).join('').replace(/[，,、\s]+$/, '').trim();
// 牵头的人知道的只给他自己（N-277，用户 10/2：递给别的开口的人会串知、身份混乱）；"世界"牵头的是外面都看得见的，谁拿到都给。
export const knowLine = (m, speaker = null) => {
    if (speaker && m.who !== speaker && m.who !== WORLD) return [];
    const know = knownOnly(m.know);
    return know ? [m.who === WORLD ? `  （这时外面知道的、看得见的：${know}）` : `  （这时${m.who}知道的、看到的：${know}）`] : [];
};
// 起因由组格处按当前收件人的知情范围筛过；不能回退到可能含幕后内情的 origin。
const eventLine = (m, text, speaker) => {
    const body = String(text ?? '').trim();
    const reason = String(m.causeText || m.early_why || '').trim().replace(/^因为/, '').replace(/[。．.!！；;]+$/, '');
    if (reason) return `· ${m.who}因为${reason}，${body.startsWith(m.who) ? body.slice(m.who.length).replace(/^[：:，,\s]+/, '') : body}`;
    return `· ${body.startsWith(m.who) ? body : `${m.who}：${body}`}`;
};
// 镜头外（试玩 10/1：规划写了"或者某人回来说起这一趟"，前台就让他在玩家床边一五一十讲了一遍早上一个人去办事撞上的事——按他的性子他根本不在乎那件事）：
// 在玩家不在时发生在牵头的人身上的，是他自己的经历——提不提、怎么提、说几分由他；"用在"里"或者某人回来说起"那一截不递给前台。
export const OFFSCREEN_FIT = /回来(?:说起|讲起|提起|说|讲)|事后(?:说|讲|提)|回头(?:说|讲|提)起/;

// 口袋怎么进场（质量窗 10/5 方案，用户 10/5："那个口袋应该是现场找房才合理的……否则又变成莫名其妙几分钟内跳了个'去找过中介了'"）：
// 找上门——到了日子就能冒出来（老样子）；到现场——镜头到了那儿、或者正在去的路上才递，没去之前只给"谁去"那个人一句由头；
// 镜头外——当场不递，剧情时间真过去了（跨天、时段跳了两档以上、离开过）才在牵头的人下次开口时给他一句"这段时间你自己碰上过……"。
// 不让剧情去凑口袋，让口袋等着剧情去。规划者没写"进场"的旧口袋，按"用在"的字面猜。
// 储备线"条件"里写明的地方："在某处"后面那几个字（"她出现在人多的地方、在某酒吧、接活……"→ 某酒吧；"人多的地方"这种带"的"的泛说法不算）
export const placesIn = cond => [...String(cond ?? '').matchAll(/在([^，、。；,;的\s]{2,8}?)(?=[，、。；,;]|的时候|时|里|$)/g)].map(m => m[1]);
export const ENTRIES = ['找上门', '到现场', '镜头外', '眼前'];
const ONSITE_FIT = /第一站|去[^，,。；;]{0,10}(的时候|那天|那趟|路上)|到了[^，,。；;]{1,12}|走进|进了|来到|路过|逛|看房|赴约|在[^，,。；;]{1,12}(里|门口|摊|店|铺|包厢|诊所|酒吧|市场|中介)/;
const CALLING = /找上门|打来|发来|捎|来电|敲门|来找|上门|寄来|送来/;
export function entryOf(m) {
    if (ENTRIES.includes(m?.entry)) return m.entry;
    if (m?.contract) return null;
    if (m?.offscreen || OFFSCREEN_FIT.test(m?.fit ?? '')) return '镜头外';
    return ONSITE_FIT.test(m?.fit ?? '') && !CALLING.test(m?.fit ?? '') ? '到现场' : '找上门';
}
// 到现场的那件：最近几条正文、此刻的样子里写到了那个地方（或正在去那儿）没有。地方取"在哪"，没写就拿"用在"比；人名、时间词不算。
// 规划者写了"在哪"：中文的地名中心词在尾巴上（"正规中介"看"中介"），也认带着地方字的那一截（"在零件摊前等人"看"零件摊"）。
// 只有"用在"可比的旧口袋（猜的）：放宽——用在里任一个实在的两字词正文里有就算到了（"两人去酒馆赴约"对上"进了酒馆"）；认错了也只是回到原来的递法。
const PLACE_STOP = /的时候|时候|出门|一起|那儿|那里|这里|路上|地方|去的|到了|之后|以后|回来|一趟|接上|第[一二三]站|[今明昨]天|[今明昨][早晚]|早上|上午|中午|下午|傍晚|晚上|夜里|深夜|凌晨|两人|那个|这个|一个/g;
const PLACE_END = /[摊店铺厅馆所院室场楼房吧介厢街巷站市库仓台]/;
const PLACE_MODIFIERS = /[那这][家间个]|(?<=[\p{L}\p{N}])的(?=[\p{L}\p{N}])/gu;
const placeWords = text => text.replace(PLACE_MODIFIERS, '').trim();
const placeFinder = names => Array.isArray(names)
    ? { names: text => names.filter(n => n && String(text).includes(n)), same: (a, b) => sameName(a, b, names) }
    : names;
export function nearPlace(m, sceneText, names = []) {
    const place = String(m?.place ?? '').trim().replace(/^在/, '').replace(/[「」]/g, '');
    const scene = String(sceneText ?? '');
    if (place.length < 2 || !scene.trim()) return false;
    const finder = placeFinder(names);
    const named = finder?.names ?? finder?.named ?? (() => []);
    const same = finder?.same ?? ((a, b) => a === b);
    const parts = text => {
        const clean = String(text).replace(/[「」]/g, '').trim();
        const words = placeWords(clean);
        const people = named(clean);
        const end = words.split('').findLastIndex(c => PLACE_END.test(c));
        const center = end > 0 ? words.slice(end - 1, end + 1) : '';
        // 识别地区时，沿用原文里分隔地区和场所的「的」或空格。
        const originalEnd = clean.split('').findLastIndex(c => PLACE_END.test(c));
        const before = originalEnd > 0 ? clean.slice(0, originalEnd - 1) : '';
        const regionWord = (before.match(/^(.+?)(?:的|\s)/)?.[1] ?? '').trim();
        const region = !people.length && /^(?:地区|城|镇|街|区|路|巷|村|市|省|州|县|坊|院区|园区)|[街巷镇区县市省州村]$/.test(regionWord) ? regionWord : '';
        return { words, center, end, people, region: placeWords(region) };
    };
    const a = parts(place), b = parts(scene);
    const desk = a.center.endsWith('台');
    // 裸中心词不是具体地点，不能仅凭原样出现就放行。
    const bare = a.words === a.center && (desk || (!a.people.length && !a.region));
    if (a.words.length < 2 || bare) return false;
    if (b.words.includes(a.words)) return true;
    const alias = PLACE_DESK_ALIASES[a.center];
    if (alias && b.words.includes(a.words.slice(0, a.end - 1) + alias + a.words.slice(a.end + 1))) return true;
    // 台要连同场所或区域限定一起对上。同一区域或同一个人可以出现在不同场所的台边。
    if (desk || !a.center || a.center !== b.center) return false;
    if (a.people.some(x => b.people.some(y => same(x, y)))) return true;
    return !!a.region && !!b.region && (b.words.includes(a.region) || a.words.includes(b.region));
}
// 到场先核对明确的外部地点，再比较原同址与完整场所。
export function atEventPlace(m, scenePlace, names = []) {
    if (blocksIndoorArrival(m?.place, scenePlace)) return false;
    return nearPlace(m, scenePlace, names) || sameInteriorPlace(m?.place, scenePlace, placeFinder(names));
}
// 镜头外的那件：进口袋以后剧情时间真过去了没有（跨天、时段跳了两档以上）。partAt(pos)：那条的时段。
const PART_ORDER = ['早上', '上午', '中午', '下午', '傍晚', '晚上', '深夜', '凌晨'];
export const triggerTimeReady = (m, part, { today, start = null } = {}) => {
    const text = m?.trigger?.time;
    const hasToday = Number.isInteger(today);
    let day = null;
    if (text) {
        const date = internalDayOfDate(start, text, m.said_day ?? m.ready_day ?? today);
        const ordinal = /第\s*([0-9０-９零〇一二两三四五六七八九十百千万]+)\s*天(?![后以之])/.exec(text);
        const n = ordinal ? cnCount(ordinal[1]) : null;
        day = date ?? (Number.isSafeInteger(n) && n > 0 ? internalDayOf(start, n) : null);
        const current = date != null && scaleOf(start).unit === '小时' ? Math.floor(today / 24) * 24 : today;
        if (hasToday && day != null && day !== current) return current > day;
    }
    const wanted = PART_ORDER.indexOf(partIn(text));
    const actual = PART_ORDER.indexOf(part);
    return wanted < 0 || actual >= wanted || (actual < 0 && (day == null || hasToday));
};
export function timePassed(m, { at, dayOf = null, partAt = () => null, away = false } = {}) {
    if (away) return true;
    if (!Number.isFinite(m?.pocket_pos) || !dayOf) return false;
    if (dayOf(at) > dayOf(m.pocket_pos)) return true;
    const a = PART_ORDER.indexOf(partAt(m.pocket_pos)), b = PART_ORDER.indexOf(partAt(at));
    return a >= 0 && b >= 0 && b - a >= 2;
}
const eventBullet = text => `· ${text}`;
export function offscreenLines(m, { userName = '玩家' } = {}) {
    if (!m.surface && !m.respond) return [];
    const prior = priorIntentNote(m);
    return [prior
        ? `这段时间里${m.who}原先想过的一件事（${userName}不在跟前的时候）：`
        : `这段时间里${m.who}自己碰上过一件事（${userName}不在跟前的时候）：`,
        m.surface && m.respond ? `· ${m.surface}——${m.respond}` : eventBullet(m.surface || m.respond),
        prior
            ? `  （${prior}只把确知发生的部分当作自己的经历。提不提、什么时候提、怎么提、说几分，照${personWord(m.who)}的性子；要是这段时间${personWord(m.who)}一直守在${userName}身边、没离开过，就当没发生，别提）`
            : `  （这是${m.who}自己的经历：提不提、什么时候提、怎么提、说几分，照${personWord(m.who)}的性子；要是这段时间${personWord(m.who)}一直守在${userName}身边、没离开过，就当没发生，别提）`];
}
export function errandLines(m, { goer }) {
    const what = String(m.entryText ?? '').trim();
    return what ? [`${goer}想去办的一件事：${what}——去不去、什么时候去，照${personWord(goer)}的性子和眼下的场面定。`] : [];
}
// 只取这次真正能见到的记录。记录型沿原话和提议语气；找不到整句就留待后面。
function linkedProjection(first, m, visible, viewer, same, leadId = null, strictSentence = false) {
    const sources = Array.isArray(first) ? first : [first];
    const firstPos = Math.min(...sources.map(r => r.pos ?? -Infinity));
    const rows = visible.filter(r => sources.some(s => (r.id === s.id || r.idea_ref === s.id) && (r.pos == null || s.pos == null || r.pos >= s.pos))
        || ((r.matter?.menu === m.id || (leadId != null && r.matter?.menu === leadId)) && (r.pos == null || r.pos >= firstPos)))
        .sort((a, b) => a.pos - b.pos || a.id - b.id);
    if (rows.some(r => !knowsByName(r, viewer, same))) return null;
    const parts = rows.map(r => ({ text: String(r.text ?? '').trim(), pos: r.pos }));
    if (parts.some(p => !p.text || p.text.length > 180 || (strictSentence && /[^。！？!?；;]$/.test(p.text) && p.text.length > 120))
        || parts.map(p => p.text).join('；').length > 400) return null;
    return { text: parts.map(p => p.text).join('；'), mode: 'records', records: rows.map(r => r.id), parts };
}
export function entryProjection(m, { viewer, visible = [], same = (a, b) => a === b, player = false, menu = [] } = {}) {
    const basis = m?.entryBasis;
    if (!viewer) return null;
    if (basis?.self) {
        if (!player) return same(basis.self, viewer) && String(m.errand ?? '').trim()
            ? { text: String(m.errand).trim(), mode: 'self', parts: [{ text: String(m.errand).trim(), day: m.said_day }] } : null;
        const said = visible.filter(r => r.type === '说' && same(r.holder_name, basis.self)
            && (r.matter?.menu === m.id || (m.cause?.type === 'record' && m.cause.id === r.id)) && knowsByName(r, viewer, same)).at(-1);
        return said ? linkedProjection(said, m, visible, viewer, same) : null;
    }
    if (!basis) {
        if (!player) return null;
        const leads = menu.filter(x => x.plan_id === m.plan_id && x.title === m.lead && ['shown', 'used'].includes(x.status));
        if (leads.length !== 1) return null;
        const lead = leads[0];
        const said = visible.filter(r => r.type === '说' && same(r.holder_name, lead.who) && knowsByName(r, viewer, same)
            && (r.matter?.menu === lead.id || (r.pos === lead.settled_pos && String(r.text).trim() === String(lead.surface).trim()))).at(-1);
        return said ? linkedProjection(said, m, visible, viewer, same, lead.id) : null;
    }
    if (!Array.isArray(basis.records) || !basis.records.length) return null;
    const rows = basis.records.map(id => visible.find(r => r.id === id));
    if (rows.some(r => !r)) return null;
    return linkedProjection(rows, m, visible, viewer, same, null, true);
}
const fitShown = fit => String(fit ?? '').replace(/[，,；;]?\s*或者[^，,；;]*(?:说起|讲起|提起|回来说|回来讲)[^，,；;]*/g, '').trim();
const OFFSCREEN_NOTE = "要是它在玩家不在的时候发生在〔当事人〕身上，那就是〔当事人〕自己的经历：提不提、什么时候提、怎么提、说给谁、说几分，照〔当事人〕自己的性子——不在乎的可能懒得提，也可能一句带过、当笑话讲、瞒着、改天再说；别为了交代它专门停下来讲一段";

// 这里只说明原材料怎么用。是否已经办成仍由原约的履行依据决定。
export function priorIntentNote(m) {
    return promiseDependency(m)?.relation === '只为办成'
        ? '这是先前的打算。按当事人自己知道的最新经过往下接。已经办过的不用重来，确知还缺什么才催什么。情况不明就别断言没办。'
        : null;
}

// 给前台的口气（用户 10/1：角色不是报幕的主持人）：口袋里的是可能发生在他身边、或者他手上有的一件事，不是要他宣布、转交的消息；
// 写到它冒出来、他有了自己的反应就停。他怎么看它、接不接、告诉谁、说多少、瞒不瞒，照他自己的性子——瞒下的、说错的，往后可能被翻出来。
// camera：镜头（N-276，玩家一个人时的旁白）——它不是人，没有"他的反应"：写到冒出来就停，后面看玩家
export function pocketLines(m, { userName = '玩家', speaker = null, camera = false, faceLead = false } = {}) {
    if (!m.surface) return [];
    const prior = priorIntentNote(m);
    if (entryOf(m) === '眼前') return [
        prior ? '幕后口袋（眼前的一件事，合适才随口带一句）：' : '幕后口袋（这件事就在眼前，不用等空当，看见什么随口带一句进戏里）：',
        ...(prior ? [prior] : []),
        eventLine(m, m.surface, speaker),
        ...knowLine(m, speaker),
    ];
    const own = !camera && speaker && m.who === speaker;
    const away = !!m.offscreen || OFFSCREEN_FIT.test(m.fit ?? '');
    const fit = fitShown(m.fit);
    const notes = [fit ? `用在：${fit}` : '', m.weight ? `分量：${m.weight}` : '',
        own ? renderPronouns("这是〔当事人〕自己想做的事：做不做、什么时候做、做成什么样，由〔当事人〕", { person: speaker ?? m.who }) : camera ? `${faceLead ? renderPronouns("这件事由〔当事人〕带出来：〔当事人〕怎么开口、说几分、带不带自己的算盘，照〔当事人〕的性子和处境；", { person: m.who }) : ''}写到它冒出来就停：${userName}看没看见、接不接、怎么接，是${userName}的事` : `写到它冒出来、${personWord(speaker ?? m.who)}有了自己的反应就停——怎么看它、接不接、跟谁说、说多少，照${personWord(speaker ?? m.who)}自己的性子；后面的看${userName}和场面`,
        away ? renderPronouns(OFFSCREEN_NOTE, { person: m.who }) : ''].filter(Boolean);
    return [
        camera ? `幕后口袋（可能发生在${userName}身边的一件事；由你挑时候：有自然的空当就让它冒出来；场面对不上就一直放着）：`
            : renderPronouns("幕后口袋（可能发生在〔当事人〕身边、或者〔当事人〕手上有的一件事；由你挑时候：有自然的空当就让它冒出来，正说到要紧处就先放着；场面对不上就一直放着）：", { person: speaker ?? m.who }),
        ...(prior ? [prior] : []),
        `${eventLine(m, m.surface, speaker)}（${notes.join('；')}）`,
        ...knowLine(m, speaker),
    ];
}
// 玩家伸手了：该给的别吊着、别挤牙膏（B 段实测：一点点往外挤，一件事拖十几轮）；但怎么给是他的——可以讲条件、留一手、打自己的算盘，那也是他的选择。
const HIS_WAY = "怎么说、说到什么份上由〔当事人〕：可以讲条件、留一手、打自己的算盘——那是〔当事人〕的选择，瞒下的以后可能被翻出来";
const eventHeading = (m, text) => m.title ? text : text.replace(/「(?:undefined|null)?」/, '');
export function respondLines(m, { userName = '玩家', speaker = null, faceLead = false } = {}) {
    if (!m.respond) return [];
    const prior = priorIntentNote(m);
    const lead = prior
        ? `${userName}这回提到了「${m.title}」这件事，照这次的问法和话头接，该说的别吊着、别挤牙膏`
        : `${userName}伸手接了「${m.title}」这件事，这回别吊着、别挤牙膏`;
    return [eventHeading(m, `${lead}（${renderPronouns(HIS_WAY, { person: faceLead ? m.who : speaker ?? m.who })}；这场戏什么时候散看${userName}和场面，别替它收尾、别让谁提前走）：`),
        ...(prior ? [prior] : []), eventLine(m, m.respond, speaker), ...knowLine(m, speaker)];
}
// 角色已经把这件事拿出来了（记账认出来的）：下一次它牵头的人开口时交出后半截——玩家接了、问了就别吊着，没接不硬塞。
export function shownLines(m, { userName = '玩家', speaker = null, faceLead = false } = {}) {
    if (!m.respond) return [];
    const prior = priorIntentNote(m);
    return [eventHeading(m, `「${m.title}」这件事已经冒出来了：${userName}要是接了、问了，这回别吊着；没接就不用硬塞（${renderPronouns(HIS_WAY, { person: faceLead ? m.who : speaker ?? m.who })}；这场戏什么时候散看${userName}和场面，别替它收尾）：`),
        ...(prior ? [prior] : []), eventLine(m, m.respond, speaker), ...knowLine(m, speaker)];
}
export function sinkLines(m) {
    if (!m.sink) return [];
    return [renderPronouns("有件事一直没人接，就这么过去了（〔当事人〕知道的话，提不提、怎么提随〔当事人〕；不带责备）：", { person: m.who }), `· ${m.sink}`];
}
