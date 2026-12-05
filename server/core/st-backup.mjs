// T168 补号前的备份核对（U-347 ①「改之前先备份」）：沿用 ST 自带的聊天备份，不另造。
// ST 每次存聊天都在 data/default-user/backups 下按「chat_<名>_<时间>.jsonl」留一份（名：群聊是聊天文件名，单聊是角色头像名去掉 .png，
// 非字母数字一律换成下划线、转小写）。名字会撞（中文名全变成下划线），所以只拿文件名找候选，再读内容核对：
// 聊天头的 integrity 一致、消息条数一致、最后一条的 send_date 一致，才算「这个窗现在这份」已经有备份。只读，不写 ST。
import fs from 'node:fs';
import path from 'node:path';

const STAMP = /^\d{8}-\d{6}\.jsonl$/;
// 照 ST 的 sanitize-filename 再把非字母数字换成下划线（src/endpoints/chats.js backupChat）
export function backupName(name) {
    const clean = String(name ?? '').replace(/[\/?<>\\:*|"]/g, '').replace(/[\x00-\x1f\x80-\x9f]/g, '')
        .replace(/^\.+$/, '').replace(/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i, '').replace(/[. ]+$/, '');
    return clean.replace(/[^a-z0-9]/gi, '_').toLowerCase();
}

export function findChatBackup({ stRoot, name, count, lastDate = null, integrity = null, tries = 5 }) {
    if (!stRoot || !name || !Number.isSafeInteger(count)) return { found: false, why: '缺参数' };
    const dir = path.join(stRoot, 'data', 'default-user', 'backups'), prefix = `chat_${backupName(name)}_`;
    let files;
    try { files = fs.readdirSync(dir).filter(f => f.startsWith(prefix) && STAMP.test(f.slice(prefix.length))).sort().reverse().slice(0, tries); }
    catch { return { found: false, why: '读不到 ST 备份目录' }; }
    for (const file of files) {
        let lines;
        try { lines = fs.readFileSync(path.join(dir, file), 'utf8').split('\n').filter(l => l.trim()); } catch { continue; }
        if (lines.length - 1 !== count) continue;
        try {
            const head = JSON.parse(lines[0]), last = count ? JSON.parse(lines.at(-1)) : null;
            if (integrity && head?.chat_metadata?.integrity !== integrity) continue;
            if (count && String(last?.send_date ?? '') !== String(lastDate ?? '')) continue;
        } catch { continue; }
        return { found: true, file };
    }
    return { found: false, why: files.length ? '有备份但不是现在这份' : '没有这个窗的备份' };
}
