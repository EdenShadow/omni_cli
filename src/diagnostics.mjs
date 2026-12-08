// The service and the shared desktop runtime also serve Chinese clients.
// Apply this only to diagnostic messages. Project data and chat content are verbatim.
const messages = new Map([
  ['请先登录万物 AI', 'Sign in to Wanwu first.'],
  ['你不是这个项目的成员', 'You are not a member of this project.'],
  ['只有项目创建者可以编辑项目', 'Only the project creator can edit this project.'],
  ['只能控制自己绑定的设备', 'You can only control devices bound to your account.'],
  ['设备凭据仅用于会话桥接', 'Device credentials can only be used for session bridging.'],
  ['需要设备凭据', 'Device credentials are required.'],
  ['设备绑定与当前账号不匹配', 'The device binding belongs to a different account.'],
  ['不支持这个 Runtime', 'Unsupported runtime.'],
  ['请选择 Runtime', 'Select a runtime.'],
  ['请先绑定当前设备', 'Bind this device first with omni bind.'],
  ['请先结束当前设备任务，再更新绑定', 'Finish the active tasks before updating the device binding.'],
  ['还有未同步的任务消息，请同步完成后再恢复其他设备绑定', 'Sync pending task messages before restoring another device binding.'],
  ['设备正在同步，请稍后重试绑定', 'The device is syncing. Try binding again when it finishes.'],
  ['请选择 1–500 条会话', 'Select between 1 and 500 sessions.'],
  ['请刷新本机会话列表后重试', 'Refresh the local session list and try again.'],
  ['请在原电脑重新导入此会话，未找到本地工作目录', 'The local workspace was not found. Import the session again on its original computer.'],
  ['请先在原电脑确认导入这条会话', 'Confirm the session import on its original computer first.'],
  ['请选择存在的工作目录', 'Select an existing working directory.'],
  ['技能目录不在当前终端的技能库中', 'The skill directory is outside the skill library for this runtime.'],
  ['技能备份目录不能位于待替换的技能中', 'Choose a backup directory outside the skill being replaced.'],
  ['本地安装记录异常', 'The local installation record is invalid.'],
  ['本地 Claude 会话不存在', 'Local Claude session not found.'],
  ['历史位置已变化，请重新打开会话', 'The history position changed. Reopen the session.'],
  ['项目不存在', 'Project not found.'],
  ['请使用账号登录后恢复设备', 'Sign in with your account to restore this device.'],
  ['原设备仍在线，请先退出原设备上的万物 AI，稍后重试', 'The original device is still online. Quit Wanwu on that device and try again.'],
  ['运行时文件权限无效', 'Invalid runtime file permissions.'],
  ['运行时目录权限无效', 'Invalid runtime directory permissions.'],
  ['无效的本机运行时地址', 'Invalid local runtime address.'],
  ['运行时不可用', 'Runtime unavailable.'],
  ['请先打开并登录新版万物 AI；不需要粘贴上下文或账号凭据。', 'Open the latest Wanwu app and sign in before continuing.'],
  ['万物运行时未响应，请打开并登录新版万物 AI；不能复用旧任务令牌。', 'The Wanwu runtime did not respond. Open the latest Wanwu app and sign in.'],
  ['请先运行 context 并选择目标项目或运行时', 'Run context first and select the project or runtime.'],
  ['运行时没有返回有效授权', 'The runtime did not return a valid authorization.'],
  ['--include 支持 skills,devices,sessions', 'Use skills, devices or sessions with --include.'],
  ['--path 用于 NAS 共享目录内的相对路径', 'Use --path for a relative path within the NAS share.'],
]);

export const projectDeviceDenied = '这台电脑你没有权限使用，请联系管理员 / You do not have permission to use this computer. Contact a project admin.';

export function englishDiagnostic(message) {
  return String(message).split('\n').map(line => {
    if (line === projectDeviceDenied) return line;
    if (messages.has(line)) return messages.get(line);
    const missing = line.match(/^没有找到 (.+)，请先安装并登录$/u);
    if (missing) return `Install and sign in to ${missing[1]} before continuing.`;
    if (line.startsWith('安装目录包含符号链接，未写入：')) return line.replace('安装目录包含符号链接，未写入：', 'Skipped a symbolic link in the installation directory: ');
    if (line.startsWith('技能包含无法备份的文件：')) return line.replace('技能包含无法备份的文件：', 'Cannot back up this skill file: ');
    const option = line.match(/^(参数缺少值|无法识别参数)：(.*)$/u);
    if (option) return (option[1] === '参数缺少值' ? 'Missing value for ' : 'Unknown argument: ') + option[2];
    const conflict = line.match(/^Project skill version conflict \/ 项目技能版本冲突：(.*)（(.*)）。请在项目 Skills 中选择一致版本后重试 \/ (.*)$/u);
    if (conflict) return `Project skill version conflict: ${conflict[1]} (${conflict[2]}). ${conflict[3]}`;
    // Shared diagnostics conventionally end in " / English translation".
    const bilingual = line.match(/^(.+?) \/ ([A-Za-z][^\p{Script=Han}]*)$/u);
    if (bilingual && /\p{Script=Han}/u.test(bilingual[1])) return bilingual[2];
    return line;
  }).join('\n');
}
