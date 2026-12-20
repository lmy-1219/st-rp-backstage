// 只从已确认的地点标签取室内落点。完整场所限定仍须对得上。
export const PLACE_DESK_ALIASES = { 前台: '柜台', 柜台: '前台' };

const LINK = '\\s*(?:的\\s*)?';
const DIGIT = '\\p{Nd}零〇一二两三四五六七八九十百千万';
// 楼栋编号可能连写，也可能带分隔符。楼层不能从该标识中间开始。
const NUMBERED_ID_EDGE = '[\\p{Script=Latin}' + DIGIT + '](?:\\s*[·-]\\s*|\\s+)?';
const FLOOR = '(?:第|地下|地上|(?<!' + NUMBERED_ID_EDGE + '))[' + DIGIT + ']+[楼层]';
const CORNER = '[东南西北]{0,2}角(?:落)?';
const INSIDE = '(?:室内|内(?:部|侧)?|里(?:面)?)(?:' + LINK + '(?:' + CORNER + '|靠[^的外「」]+的' + CORNER + '))?';
const DESK = Object.keys(PLACE_DESK_ALIASES).join('|');
// 只取没有独立场所限定的建筑部位，无须先写楼层。
const INTERIOR_SPACE = '(?:(?!外)\\p{Script=Han})[厅廊](?:' + LINK + CORNER + ')?';
const ENCLOSED_DETAIL = [DESK, INSIDE, INTERIOR_SPACE].join('|');
const FLOOR_DETAIL = '(?:' + ENCLOSED_DETAIL + '|' + CORNER + ')';
const INDOOR = new RegExp('^(.+?)' + LINK + '(?:' + FLOOR + '(?:' + LINK + FLOOR_DETAIL + ')?|' + ENCLOSED_DETAIL + ')$', 'u');
const RELATIVE_CORNER = new RegExp('^(.+?)' + LINK + CORNER + '$', 'u');
const LABEL = /^[\p{L}\p{N}\p{Zs}「」·-]+$/u;
// 只用地区作为明确限定，比较时仍保留余下的专名、设施、楼栋等全部文字。
const DISTRICT = /^(地区[\p{L}\p{N}]|(?:[A-Za-z0-9]+|\p{Script=Han}{2,}?)[省州市县区镇村街巷])(?:\s*的)?\s*(?:[那这][家间个])?\s*/u;

function ownerOf(label, finder) {
    const named = finder?.names ?? finder?.named;
    if (!named) return null;
    const declared = /^(.+?)(?:的|\s+)(.+)$/u.exec(label);
    if (declared) {
        const owners = named(declared[1]).filter(n => n === declared[1] || finder.same?.(n, declared[1]));
        if (owners.length === 1) return { owner: owners[0], venue: declared[2] };
    }
    const prefixes = named(label).filter(n => label.startsWith(n) && label.length - n.length >= 2);
    return prefixes.length === 1 ? { owner: prefixes[0], venue: label.slice(prefixes[0].length).replace(/^的/, '').trim() } : null;
}

function indoorSite(place, finder) {
    const label = String(place ?? '').trim().replace(/^在/, '');
    if (!LABEL.test(label)) return null;
    const indoor = INDOOR.exec(label);
    const parent = (indoor ?? RELATIVE_CORNER.exec(label))?.[1]?.trim();
    if (!parent || parent.endsWith('外')) return null;

    const district = DISTRICT.exec(parent);
    const region = district?.[1] ?? '';
    const qualified = district ? parent.slice(district[0].length) : parent;
    const person = ownerOf(qualified, finder);
    const venue = person?.venue ?? qualified;
    const hasQuotedName = /「[^「」]{2,}」/u.test(venue);
    if ((!region && !person && !hasQuotedName) || venue.replace(/[「」\s]/g, '').length < 2) return null;
    return { region, indoor: !!indoor, owner: person?.owner ?? '', venue: venue.replace(/[「」]/g, '').trim() };
}

export function sameInteriorPlace(eventPlace, scenePlace, finder) {
    const event = indoorSite(eventPlace, finder);
    if (!event) return false;
    const scene = indoorSite(scenePlace, finder);
    // 角落只确定相对位置，至少一边还要有同一场所的明确室内落点。
    return !!scene && (event.indoor || scene.indoor)
        && event.region === scene.region && event.owner === scene.owner && event.venue === scene.venue;
}
