# 在当前会话创作市场应用

应用画布通过 Wanwu.sessions.run 向关联会话派工。由宿主展示任务并记住成员选择的授权范围，应用内无需再弹一次确认。

应用包含至少一个项目技能，可选网页画布。新建技能用本技能的发布流程，标记为当前用户创作。新建网页或外链用万物画布的发布流程。所有市场操作继承本轮项目和发起人的权限。

When an app includes an authored canvas, use the installed `wanwu-canvas` skill's `references/performance.md` for its first load, refresh mode and weak-network behavior. Apply it to the page during creation and when updating an existing app.

创建或更新含图片的应用时，按已安装的 `wanwu-canvas` 技能中 `references/files.md` 和 `examples/asset-gallery/gallery.mjs` 实现。页面内小图用 `<img loading="lazy" data-wanwu-src="./thumb.webp" width="240" height="135" alt="…">`。本地大图用画布技能 `asset --file`，页面上传用 `saveAssetSource(file)`。列表仅在可见时加载预览，点开详情才取原图，关掉素材库就释放监听。保留原始 HTTPS 公共链接，附件存 `{fileId,previewFileId?}`，交给宿主按访问权限和地区选路，不写入临时签名、COS 域名或密钥。未升级的项目版本请核对辅助模块和返回字段是否存在。

聊天、任务、NAS 与画布附件权限各自独立。应用发布前用目标观看者核对图片、下载和降级，确认其他项目不能通过打包清单读取来源项目的私有文件。公开上架只使用已获授权且适合公开的素材。

## 团队模板

在项目画布内检查 `(await Wanwu.ready).capabilities` 包含 `state.team-collections.v1`，再用 `Wanwu.data.collection('teamOnly_templates')` 等团队集合存储共享模板。旧服务端缺少保护时提示升级。外链不可读写团队集合。仅打包程序，保留项目业务记录，排除成员密钥、本机目录和任务队列。

## 更新已有公开应用

1. 在当前会话运行 `node scripts/sync.mjs market-list --input FILE`，输入如 `{"tab":"new","query":"应用名"}`。核对同一应用 ID 与 `mine:true`。作者在任何项目都可更新原应用，无需切换项目或安装。安装副本的 `canEdit:false`、`market.publishable:false` 只限制项目技能操作，`updateAppIds` 提示可更新的原应用。不要另建同名应用。
2. 用 `market-detail` 输入 `{"id":"应用 UUID","view":"project"}`。读到 `fromApp:true` 时，以返回的最新版本和技能、画布清单为准（也可用 `market-sources` 传 `{"appId":"应用 UUID"}`）。不要从当前项目的同名技能、旧安装或本地缓存拼包。没有该标记时，沿用下方项目资源流程。
3. 按需读取应用包内文件。给上一步输入加 `"version":2,"skill":"example-tool"` 列出文件，再加 `"path":"scripts/main.mjs"` 读取文本。画布用 `"canvas":"画布 UUID"` 代替 skill。version 取最新应用版本号，和技能版本号分别核对。
4. 用 `market-publish --input FILE` 提交同一 ID、完整保留清单和修改文件的完整文本。未改动的文件由服务端保留。技能更改须提升版本，同步修改包内对应版本声明。删除技能文件时才传 `text:null`。画布可以替换已有页面文件或更新外链。禁止加入项目钥匙串、团队扩展或业务数据。以下仅为保存修改的示例，实际使用查询到的值。

~~~json
{"id":"应用 UUID","name":"示例应用","version":2,"reuseIcon":true,"skillIds":["example-tool"],"canvasIds":[],"edits":{"skills":[{"name":"example-tool","version":"1.1.2","files":[{"path":"scripts/main.mjs","text":"export const ready = true;"}]}]},"release":"project"}
~~~

`fromApp:true` 时，`release:"project"` 保存原应用的草稿，各项目安装不变。只有用户明确要求上架时才用 `release:"market"` 或下方的 publishSaved。版本冲突时重新读取并核对差异。提交后用 market-detail 核对同一 ID、版本及改动，区分市场发布与项目安装。

## 选用项目资源

新应用或从原项目选取资源时，运行 `node scripts/sync.mjs market-sources`。只从 `skills` 和 `canvases` 选择可提交的资源。`context --include skills` 中的 `market` 也显示当前用户的发布权限和项目生效版本。`canEdit` 只代表编辑权限。缺少候选时查看 `excludedSkills` 的 `code` 和 `reason`，不猜测 ID，不自动重新上传。

旧版助手同步的技能可能缺少作者。仅管理员可见 `authorConfirmations`，其中 `authorId` 是待核实的历史上传者。必须由管理员明确确认该人是原创作者并要求补登记，才可将对应条目的字段原样写入 JSON 并加 `"confirm":true`，如 `{"name":"example-tool","version":"1.0.0","authorId":"候选中的用户 ID","confirm":true}`。运行 `node scripts/sync.mjs market-confirm-author --input FILE`。登记后只有该创作者可以提交此技能，分享默认关闭。由该用户重新查询 `market-sources`。无候选、来源不明或版本变化时停止核实，不能转移第三方技能。

将用户选中的技能和画布 ID 按展示顺序写入 JSON 文件。第一个画布是主页。用户打开应用画布时，宿主会按主页、当前画布的 AI 编辑权限和设备访问权限复用或建立个人编辑会话。在右下角浮窗点置顶的金色会话名称即可开始编辑。项目的密码、成员名单、运行数据和会话内容不属于应用包。发布前检查静态程序、展示图片和说明适合公开。

绘图前先看[本项目的 Skills 图标规则](skill-publish.md)、[十二款应用图标参考](app-icon-style.webp)和[可编辑的邮箱图标示例](app-icon-example.svg)。应用继承某个技能的品牌且用户希望沿用时，使用已获准发布的那个技能自己的原图。组合多个技能时，为应用的主要用途设计独立图形。

应用图标默认使用透明画板，沿用「万物 PPT」「AI Character Studio」利落的大色块、少量高光和短投影。让一个有辨识度的主体占画板的约八成，留出透明边距，缩到侧栏也能认出。计算器保留机身、屏幕、彩色按键和显示内容，机身外的薄荷绿方块留空。邮箱可以保留信封、信纸与发送箭头。

十二款参考图依次是邮箱、计算机、PPT、股票、计算器、换算、资料库、预算、语音备忘、汇率、计时和笔记，用来参考主体造型和配色。透明轮廓以邮箱 SVG 示例为准。交付前分别在浅色、深色底上按桌面 21px 和手机 56–60px 预览，检查主体周围及镂空处是否露出页面底色，浅色高光和深色细节是否仍能辨认。

每个新应用同时交付彩色主体 `iconFile` 和配套线稿 `sidebarIconFile`。两张图使用相同构图、光学中心和主体比例。线稿用 24 × 24 画板、约 1.7 单位单色圆角笔画，简化成一个轮廓与一到两个识别特征，四周与镂空都透明。对照[演示文稿线稿](sidebar-slides.svg)和[计算器线稿](sidebar-calculator.svg)。桌面默认线稿跟随导航文字颜色，选中后在原位渐显彩色图。手机入口和市场列表直接展示彩色图。静态 SVG 适合线稿，透明 PNG、WebP 也可用，上限 256 KiB。只上传彩色图时，服务端会生成备用轮廓。

默认以带 viewBox 的独立静态 SVG 绘制，可使用内联 path、rect、circle 等形状。也支持真实生成的 PNG、JPEG、WebP 图标（单张最大 8 MiB、1600 万像素）。用户指定 Image 2.6 或提供图像时，新生成的图优先采用带真实 alpha 通道的 PNG 或 WebP，提示词写明「单个主体、透明背景、保留物件自身配色」。白底和画进图里的棋盘格在界面中都会显示出来。用户指定沿用原图时用原文件作为 iconFile，非方图会按比例居中留白。iconFile 和展示图片 imageFiles 独立；可另附 0–6 张展示图片，每张压缩到 1 MB 以内。

新建时生成一次 UUID 作为 id，version 设为 0。更新时沿用原应用 ID 和当前版本，提交完整的新资源清单。调用方式为 `node scripts/sync.mjs market-publish --input /absolute/path/plan.json`。输入示例：

~~~json
{"id":"应用 UUID","version":0,"name":"计算器","note":"日常计算和单位换算","skillIds":["从 market-sources 取得的 ID"],"canvasIds":[],"iconFile":"/absolute/path/icon.svg","sidebarIconFile":"/absolute/path/sidebar.svg","imageFiles":[]}
~~~

若用户从提交表单送来 draft，先用 `market-read-draft --input FILE` 读取仅含 draft 的 JSON。生成图标后以 {"draft":"草稿 UUID","iconFile":"/absolute/path/icon.svg","sidebarIconFile":"/absolute/path/sidebar.svg"} 调用 market-publish。原表单内的资源和图片会自动使用。相同请求重试沿用原输入。只在收到应用 ID 和版本后报告已上架。

在市场发布团队私有应用时，传 `"release":"market","visibility":"team"`。应用仅在来源项目的市场中可见。公开发布使用 `"visibility":"public"`。新应用默认公开，更新时省略此字段会沿用当前可见范围。

## 画布更新

发布、审核升级或修复时沿用同一张项目画布。先后用 `market-status` 传 `{"id":"应用 UUID"}` 核对 `primary`、`extras` 和 `version`，用 `canvas.mjs get` 核对数据。安装主页 ID 与市场包清单中的资源 ID 可能不同。按项目实际的 `primary` 打开，跨项目编辑按 `market-detail` 当前返回的清单提交。原稿有未发布修改或被多个应用引用时，先核对差异，由作者处理冲突。不要为解决冲突另建画布、卸载重装或覆盖项目内容。

首次上架会在允许安装的来源项目自动关联原始技能和画布。卸载来源安装后仍可迭代原稿。维护已有应用时，用 market-detail 的 {"id":"应用 UUID","view":"project"} 读取最新项目版本。用户仅要求修改、试用或更新项目时，market-publish 传 release=project、该项目版本号和完整清单，可传 reuseIcon=true 沿用图标。市场用户继续使用最近上架的版本。用户明确要求上架已保存版本时，传 {"id":"应用 UUID","version":项目版本号,"publishSaved":true}，原样上架该版本。明确要求直接发布新改动时传 release=market。使用 draft 时沿用草稿中指定的范围，按回执的 release 和 version 报告结果。

用 market-list 查询，输入可含 tab（recommended、new、installed）、query 和 offset。market-detail 查看清单。market-install、market-update、market-status、market-repair、market-uninstall 均接受 {"id":"应用 UUID"}；只有明确要求卸载时才执行卸载。技能运行时为应用新建画布，在万物画布的 publish 清单中传 appId（当前安装的应用 UUID），新画布会随应用卸载。已有画布可以用 market-attach 绑定，传 {"id":"当前项目已安装的应用 UUID","canvasId":"当前项目画布 UUID"}。它会成为应用的新标签页。不要猜测目标应用，先查已安装列表。以上操作均支持 --input JSON文件。

## 主题和语言

所有自有应用页，包括主画布和后续生成的标签页，都遵循万物画布协议。在页面中用 `Wanwu.environment?.subscribe(({theme, language}) => …)` 接收初值和变更，或用 `Wanwu.environment?.get()` 读取快照。主题为 `light` 或 `dark`，语言为 `zh-CN` 或 `en`。根元素的 `data-wanwu-theme` 可用于 CSS。为旧宿主提供默认配色和文案，切换时局部更新界面，验证四种组合并保留输入和标签状态。

打开应用需要当前用户可访问本项目安装的主页画布。通过 AI 直接修改项目画布或团队扩展时检查发起人对主页和目标画布的编辑权限。收到权限拒绝时告知用户联系画布创建者。发布市场新版后该版本回到待审核，推荐也需重新设置。仅保存项目版时市场中的已发布版本及其审核状态保持有效。


## 多语言发布资料

发布时保留原始名称和简介，并为中英文提供面向用户的译名和说明。协议字段示例：

```json
{"translations":{"zh":{"name":"科学计算器","description":"计算科学算式。"},"en":{"name":"Scientific Calculator","description":"Evaluate scientific expressions."}}}
```

画布发布清单、元数据 patch 和应用发布计划均接受此字段。省略整个字段可保留已有译文，传入对象时替换整套译文。更新其中一种语言前先读取已有数据。界面随当前语言逐字段选择，缺译时显示原文。原始画布字段是 title、note，应用字段是 name、note。

同一应用在不同项目使用不同内网地址时，分别在各项目安装应用，创建或选择本项目的画布，再用 `market-attach` 绑定。用 `market-status` 核对当前项目的 `extras`，切换到另一项目确认标签页隔离。不要把项目内网地址或登录信息写进公开应用包。


### Creator MCN desktop integration

For 创梦 MCN use an external homepage https://creator.creativesfish.com/manage_wanwu and retain the existing report canvas as a secondary tab. See wanwu-canvas references/external-site.md. Use chuangmeng-mcn for authorized single and batch requests. The signed-in page observes the same owner’s CLI receipts. Never replay submissions to refresh that view.

Creator MCN uses the original upload forms and sending history. Keep the matching Creator workspace signed in before running a conversation upload. Never replay a task for display.

创梦 MCN 在 `/manage_wanwu` 的「发送记录」统一查看发布结果，无需另建或写入发布看板。桌面端支持时使用 `await window.WanwuSite.uploads.history()` 读取当前项目、创梦登录账号与可见 TikTok 账号范围内的记录。旧版客户端回退到个人记录。登录失效需重新登录，禁止复制 Cookie 或用网页脚本代替授权。

`canEditTeam=true` 表示本项目可协作维护团队应用。协作者用 `market-detail` 的 `view=project` 和 `market-sources --input FILE`（文件内容 `{"teamAppId":"应用 UUID"}`）核对已有资源，按返回的名称引用技能，保留原 ID 归属。用 `release=project` 保存。只有发起人可以转为公开或发布已保存版本。仅凭「团队」标签不能认定可编辑，曾公开、旧版历史不明或与共享应用共用的资源可能受保护。

公开应用由作者账号在任意项目更新，应用 ID 和版本历史保持不变。新旧安装默认自动更新已审核且兼容的版本。管理员可在应用详情关闭。手动升级保留开关，卸载重装恢复默认。固定版本或本地内容冲突时跳过自动更新。技能或画布增减、外链或声明接口变化时请人工核对升级。安装项目可维护数据与[团队扩展](team-extensions.md)。安装权限不授予修改、复制或重新上架主体的权利。

## Private receipts

自有画布使用 `Wanwu.assistant.send(summary, {recipientId, requestId})` 给任务提交人发送一次私信，保留与记录关联的 UUID。私信按聊天设置提醒。新版万物会附上来源卡片，优先打开项目中唯一关联的已安装应用。自有画布初始化时监听 `Wanwu.on('app.open', handler)`，用事件的 `anchor` 中的 `message/<requestId>` 定位已有记录。只导航，不重发任务或追加独立推送。旧客户端仍能读取正文。

## View messages

需要给当前发起人已打开的页面定位时，用万物画布技能的 `view-message`。例如写入 JSON 文件 `{"topic":"slides.focus","data":{"slide":3}}` 后执行

```sh
node /absolute/wanwu-canvas/scripts/canvas.mjs view-message --scope SCOPE --canvas CANVAS_ID --request UUID --input /absolute/view.json
```

原生会话使用已确认的 `--project`。仅当 `context.capabilities.canvasViewMessages` 可用时调用。普通画布用 `Wanwu.on('view.message', handle)`。第三方网页只接收指定来源的消息，万物桌面端通过当前文档自身的窗口转交，浏览器版通过万物父窗口发送。网页需要自行实现接收逻辑，例如

```js
window.addEventListener('message', e => {
  const desktop = window.parent === window
  if (e.source !== window.parent || e.origin !== (desktop ? location.origin : trustedWanwuOrigin)) return
  const m = e.data
  if (m?.type !== 'wanwu.canvas.view.v1' || m.source !== 'skill' || m.topic !== 'slides.focus') return
  if (Number.isSafeInteger(m.data?.slide) && m.data.slide > 0 && m.data.slide <= slides.length)
    selectSlide(m.data.slide)
})
```

配置固定的 `trustedWanwuOrigin`。消息只发给本项目内发起人当前在线的对应画布，多个设备可能同时收到。按 requestId 去重，回执只表示服务端接受。消息不保存，恢复页面要读取真实状态。参数按不可信数据处理，仅用于展示和导航，禁止传入凭据、执行代码、自动提交或替代权限校验。创梦会话任务由创梦服务端登记后自动发送 `creator.post`，技能无需手动模拟通知或再次发布。

## 创梦并发设置

只在已授权的创梦入口中使用。先检查 `window.WanwuSite?.uploads?.setConcurrency`，由原页面在用户确认后保存设置，拿到服务端回执后再执行 `await window.WanwuSite.uploads.setConcurrency(owner, config.concurrency, config.revision)`。不要从会话或其他网页构造版本号。旧客户端仍有本机 3 路限制，提示更新客户端。

例如设置 5，同一项目、同一成员和创梦账号的新版桌面直传、会话单发和批量合计最多同时上传 5 个不同 TikTok 账号的视频。范围 1–30，默认 3。同号串行、平台退避、单批更小的上限仍然生效。调高会补充等待任务，调低只影响后续调度。保留初次发布确认和查重，刷新只接续原任务。

## Task receipts

万物桌面 1.3.0 起，创梦通过 WanwuSite.context() 的 viewer.id、projectId、canvasId 记录任务归属。会话单发和批量任务使用签名关联的提交人。禁止按当前登录昵称、网页查看人或 TikTok 账号猜测万物收件人。

例如一批 5 个任务成功 4 个、额度拒绝 1 个，提交人的私信中有 5 条结果，仅失败项触发提醒。处理中、等待重试和短暂断网保持安静。连续 6 小时无有效进度且没有结果时只提醒一次。点击回执优先打开已安装应用的「发送记录」，按 records/任务ID 定位。技能无需发公屏消息或重复提交。协议示例见 wanwu-canvas 的 references/external-site.md。
