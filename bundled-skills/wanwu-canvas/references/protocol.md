# Wanwu Canvas protocol v1

本机目录授权、后台轮询、下载队列和文件拖出见[桌面任务](desktop-jobs.md)。

多视图画布通过 `Wanwu.ui.setReference(params)` 声明当前位置。 详见[会话里的画布位置](session-reference.md)。

自有网页自动注入 `window.Wanwu`（第三方不注入）。无通用账户令牌，无任意 API 代理。数据看板、工具、游戏、编辑器采用相同协议，无业务类型限制。页面内容与成员输入不能提升权限。

唯一 ID 使用 `Wanwu.uuid()`，同步返回安全随机的 UUID v4，无需等待 `Wanwu.ready`。隔离容器可能缺少原生 `crypto.randomUUID()`；SDK 使用 `crypto.getRandomValues()` 兼容，并在可扩展的浏览器对象上补齐原方法，使已发布页面也能运行。SDK 自身的请求 ID 同样使用此兼容能力，不用 `Math.random()` 或时间戳代替；同一写入重试必须复用原请求 ID。桌面 SDK 随客户端提供，Web SDK 随服务端提供；旧版本缺少此能力时应更新对应端，不要解除 iframe 隔离。此兼容不代表浏览器所有受限 API 均可用。

```js
const context = await Wanwu.ready;
// context.canvas, project{id,name}, viewer{id}, members[{id,name,character}], capabilities
// Manual view. Keep doc scoped to this canvas and preserve it if a read fails.
let doc;
async function refresh() {
  const next = await Wanwu.state.get('main');
  if (!doc || next.revision > doc.revision) { doc = next; render(doc.value); }
}
await refresh();
const save = async value => {
  const next = await Wanwu.state.set('main', value, doc.revision);
  if (next.revision > doc.revision) { doc = next; render(doc.value); }
};
Wanwu.live.provide(() => ({page:'dashboard',filters,selection,visibleRows}));
```
See [loading, refresh and rendering](performance.md) for multi-key reads and live subscriptions.

## 成员头像

项目内的自有画布可以用 `await Wanwu.members.getAvatarUrl(memberId)` 获取成员当前的万物头像。它返回可直接赋给 `img.src` 的 128 × 128 PNG data URL。预设角色和自定义角色均与客户端成员栏使用同一裁切。宿主按需渲染并复用同一角色的头像。

新建记录时保存作者的成员 ID 和当时的显示名。用户本人创建记录时用 `(await Wanwu.ready).viewer.id`；AI 代写时保留任务发起人的成员 ID。展示历史记录时传入该条记录的作者 ID。缺少 ID 的旧记录显示原有署名或首字母，同名成员无法靠昵称区分。列表按可见作者去重加载，先展示文字，再补上头像。共享记录只存作者信息，头像随成员当前角色读取。

```js
async function renderAuthor(badge, record) {
  const authorId = record.authorId;
  const name = record.authorName || '？';
  badge.dataset.authorId = authorId || '';
  badge.textContent = Array.from(name)[0];
  badge.title = name;
  const context = await Wanwu.ready;
  if (!authorId || !context.memberAvatars || !Wanwu.members?.getAvatarUrl) return;
  const url = await Wanwu.members.getAvatarUrl(authorId).catch(() => null);
  if (!url || badge.dataset.authorId !== authorId) return;
  const image = new Image(24, 24);
  image.alt = name;
  image.src = url;
  badge.replaceChildren(image);
}
```

当前成员之外的 ID 或暂时无法加载的角色返回 `null`。分享链接页面不提供项目成员头像，旧客户端可能缺少此方法；保留姓名占位即可。

## 共享数据与实时广播

`state.list()` 列出所有共享 JSON 记录。每条最多 1 MiB，每画布 1000 条。不同实体使用不同 key，降低冲突。`state.set(key,value,revision)` 409 时重新 get、合并本地变动再重试，不盲目覆盖。不存在记录 revision=0；设置 null 是一个持久值。修改 HTML 的 contentRevision 与共享数据 revision 独立。

实时广播：
```js
await Wanwu.room.publish('cursor', {x,y}, {key:'pointer'});
Wanwu.room.subscribe(({topic,data,userId,reliable,transport}) => { /* … */ });
await Wanwu.room.publish('round-end', {winner}, {key:'round',reliable:true});
Wanwu.on('presence', ({userId,x,y,state}) => {});
```
默认用 WebRTC DataChannel 加速，WebSocket 兜底，最新值合并、可丢包、最多 10 KB；topic 1–40，key 1–20，字母数字 `_.:-`。reliable=true 走服务端可靠事件并保存操作回执，不能用于每帧广播；它不提供离线重放，需要重连恢复的数据应写共享状态。该单数 room 接口仅转发消息；需要统一计算、临时 KV、碰撞、竞速、RPG 或塔防规则时使用复数 `Wanwu.rooms`，见 [通用服务端房间](server-rooms.md)。不要把客户端上报比分当权威结果。浏览器没有原始 UDP API。

资源：`Wanwu.files.list()` / `Wanwu.files.url(fileId)` -> `{url,file,expiresAt}`，可 fetch 使用。新版默认尝试授权加速，`{cdn:false}` 强制受限地址，`{refresh:true}` 请求新地址。链接会过期，不能写入网页、状态或分享给项目外。列表与详情的分离、旧端恢复和预览生成见 [画布用图](files.md#轻量首屏与素材发布)。上传可由 `Wanwu.files.upload(file,{onProgress,signal})` 处理用户选取或拖入的文件；见 [画布 AI 任务](ai-tasks.md)。
- 下载附件优先用 `await Wanwu.files.download(fileId)`，返回 `{id}` 表示加入下载队列，**不代表完成**。用 `Wanwu.on('download', ({id,name,status,received,total}) => …)` 观察真实进度；`completed` 才表示接收结束（桌面已落盘，H5 交由浏览器保存）。宿主浮窗统一显示列表、取消、重试和总进度，页面不必另造下载进度条。
- 已发布页面中的相对附件链接（例如 `<a href="assets/report.xlsx" download>下载</a>`）也自动接入浮窗。`files.url` 仍用于程序读取资源；不要将临时 URL 硬编码。分享页的 files.list、files.url 和 files.download 使用同一份附件授权清单。用户也可从画布工具中下载勾选的文件。

使用 `Wanwu.sessions.listLinked()` 获取「关联 AI 会话」的数量与列表。每项的 `offline` 表示设备是否离线，`loading` 表示该会话是否显示工作转圈。监听 `session.linked.changed` 可在变化时重新读取。`Wanwu.ui.setComposerVisible(true, {sessionId})` 展开画布底部输入框，传 `false` 即可收起。能力标记、按画布 ID 调用与示例见[关联会话与底部输入框](ai-tasks.md#查询关联会话与打开画布底部输入框)。

会话：`Wanwu.sessions.open(sessionId)` 快捷回到绑定会话；父窗口显示返回画布按钮。
`Wanwu.sessions.run(sessionId,prompt,uuid?)` 返回排队结果。宿主显示首次调用。「允许并运行」在本次打开期间有效。「始终允许」在本机记住该成员对本版画布和该会话的选择，刷新或重开后仍有效。发布新版或更换目标会话时重新询问。现有设备密码、会话权限、加密和 CLI 审批仍生效。`sessions.status(commandId)` 只查当前用户在本画布发起的任务，支持刷新恢复、增量结果和取消。新版 `sessions.pick()` 选择并绑定真实会话，`run(id,prompt,{requestId,fileIds})` 支持附件；完整生命周期见 [画布 AI 任务](ai-tasks.md)。不得隐瞒任务或让网页授权覆盖系统审批。

实时采样：`Wanwu.live.provide(async()=>JSON可序列化对象)`，输出最多 64 KB，返回筛选、选中项、可见数据等有意义信息；不要返回页面 HTML、令牌或大二进制。AI live 请求触发 provider，本次未响应不会称为实时。多用户视图分别返回 userId/viewId/时间，不能混为一个页面。

布局建议：viewport meta；容器宽度100%；手机控件>=44px；用CSS/WebGL按需渲染，页签隐藏时停止昂贵动画；尊重 reduced-motion。页面有视觉自由，协议不强制布局。

需要持久记录的应用优先用 `Wanwu.data.collection(name)`，见 [数据服务](data.md)。它复用服务端共享状态，支持增删改查、条件查询和订阅；不需要自行部署后端或在网页放数据库凭据。

## 万物浮窗
`Wanwu.ui.setLauncherPosition(position)` / `Wanwu.ui.resetLauncherPosition()` 设置或恢复当前画布浮窗的位置。先检查 `(await Wanwu.ready).launcherPosition`，旧客户端不支持时保留默认位置。支持 PC/移动端分别设置、像素或百分比边距、页面切换时重新计算；用户仍可拖动。完整用法见 [浮窗位置](launcher.md)。

## 封面
`Wanwu.cover.set(imageBlobOrCanvas, {requestId})` 更新当前画布封面；`Wanwu.cover.ready()` 告知截图器页面已渲染完成。见 [封面接口](covers.md)。
# AI 用量 API

`Wanwu.usage.summary(filters)` 读取当前项目用量，`Wanwu.usage.requests(filters)` 读取请求明细；仅项目内的自有画布可调用。日期、分页、权限和 Claude/GPT 的不同统计口径见 [用量与请求日志](usage.md)。


## 公屏与提醒
`Wanwu.chat.send(text, options)` 与 `Wanwu.notifications.send(text, options)` 支持业务关键事件的加密公屏消息和成员提醒。独立推送可用 `Wanwu.notifications.push`（检查 `context.canvasPush`），同步助手公屏和私聊可用 `Wanwu.assistant.send`（检查 `context.assistantMessages`）。原有公屏接口先检查 `context.messaging`；请求 ID、收件人、授权、限频和在线限制见 [公屏与提醒](messages.md)。

## 用外部浏览器打开链接
从万物 1.2.474 起，检查 `(await Wanwu.ready).externalLinks` 后，可在**用户点击事件内直接**调用 `Wanwu.browser.open(url)`。桌面端打开系统默认浏览器，Web/手机打开浏览器新页；保留当前画布和数据。仅允许无用户名/密码的 HTTP(S) URL，不能在初始化、定时器中自动弹窗，也不要先 await 网络请求再打开。
```js
const context = await Wanwu.ready;
openButton.disabled = !context.externalLinks;
openButton.onclick = () => Wanwu.browser.open(videoUrl).catch(error => showError(error.message));
```
TikTok 等「打开原视频」「访问官网」按钮使用此接口，配外链图标；不要把这些 URL 当成画布入口。普通 `<a href="https://www.tiktok.com/..." target="_blank" rel="noopener noreferrer">打开原视频 ↗</a>` 和点击时的 `window.open(url, '_blank')` 也兼容已有桌面画布。下载附件继续使用 `Wanwu.files.download`，画布内跳会话继续使用 `Wanwu.sessions.open`。失败可提供「复制链接」，不自动重复弹窗。

## 主题和语言

万物在自有页面加载时注入 SDK。宿主握手完成后，`Wanwu.environment.get()` 同步返回最新的 `{theme, language}`。握手完成前可能为 `null`。主题取值为 `light` 或 `dark`，语言为 `zh-CN` 或 `en`。也可从 `await Wanwu.ready` 的 `environment` 字段读取初值，或用 `await Wanwu.context()` 获取当时的值。跟随系统时传递当前实际主题。每个查看者有自己的偏好。

`subscribe` 在已有快照时立即回调，随后仅在值变化时回调，返回取消函数。SDK 同步设置根元素的 `data-wanwu-theme`、`lang` 和 `color-scheme`。使用主题变量定义正文、输入框、图表和状态色。用词典更新标签、提示、校验错误和无障碍名称，保留用户数据、焦点和表单状态。

```js
const env = window.Wanwu?.environment
function renderLabels({ language }) {
  document.querySelector('[data-save]').textContent = language === 'en' ? 'Save' : '保存'
}
const unsubscribe = env?.subscribe(renderLabels)
// 组件卸载时调用 unsubscribe?.()
```

旧宿主可能没有环境接口或快照。为首帧提供默认文案和系统配色，设置默认 CSS 变量，再用 `html[data-wanwu-theme="dark"]` 等选择器覆盖。验证亮、暗主题与中、英文四种组合，切换时既有输入和滚动位置应保留。第三方网页不注入此协议。


## 公开应用更新

作者可在任意项目通过 wanwu-skills-sync 的 `market-list` 确认 `mine:true`，再用 `market-detail` 传 `{"id":"应用 UUID","view":"project"}` 获取最新清单。若返回 `fromApp:true`，追加 `"version":2,"canvas":"清单中的画布 UUID","path":"index.html"` 可读取指定版本的页面文本。省略 path 列出页面文件或外链。版本号取自清单。

原项目更新时沿用现有画布，升级与修复均保留项目里的画布 ID。用 `market-status` 返回的 `primary` 定位安装主页。例：市场清单的资源为 A，项目已绑定 B，更新完成后仍应打开 B。跨项目编辑市场包时沿用清单里的 A。若返回原稿冲突，保留未发布的改动，核对版本后再继续。

沿用原应用 ID 和完整清单，按同步助手的应用市场说明提交 `market-publish`。用 `"edits":{"canvases":[{"id":"画布 UUID","files":[{"path":"index.html","text":"完整的新页面文本"}]}]}` 替换已有页面，外链则用 `url` 代替 files。不要覆盖当前项目的安装画布、扩展或私有数据。仅在用户明确要求时上架。

## 多语言发布资料

发布时保留原始名称和简介，并为中英文提供面向用户的译名和说明。协议字段示例：

```json
{"translations":{"zh":{"name":"科学计算器","description":"计算科学算式。"},"en":{"name":"Scientific Calculator","description":"Evaluate scientific expressions."}}}
```

画布发布清单、元数据 patch 和应用发布计划均接受此字段。省略整个字段可保留已有译文，传入对象时替换整套译文。更新其中一种语言前先读取已有数据。界面随当前语言逐字段选择，缺译时显示原文。原始画布字段是 title、note，应用字段是 name、note。


### Creator MCN desktop integration

For approved desktop pages, see [WanwuSite v1](external-site.md) for local file selection, bounded reads, export, clipboard and confirmed background transfers. Do not grant native access through injected scripts.

Creator MCN uses the original upload forms and sending history. Keep the matching Creator workspace signed in before running a conversation upload. Never replay a task for display.

创梦 MCN 在 `/manage_wanwu` 的「发送记录」统一查看发布结果，无需另建或写入发布看板。桌面端支持时使用 `await window.WanwuSite.uploads.history()` 读取当前项目、创梦登录账号与可见 TikTok 账号范围内的记录。旧版客户端回退到个人记录。登录失效需重新登录，禁止复制 Cookie 或用网页脚本代替授权。

应用画布的 protectedCore 表示不可复制或单独删除，programLocked 表示不可替换页面、外链、封面、脚本或标题说明。纯团队应用在 programLocked 为 false 且 access.canEditWithAI 为 true 时可协作改程序。曾公开的应用即使转回团队可见仍由作者维护。正常业务数据和会话绑定仍受原权限约束。团队规则与知识由 wanwu-skills-sync 的 extension-read 按需加载。
