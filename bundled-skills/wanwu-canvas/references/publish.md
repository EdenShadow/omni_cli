# 创建与修改

For an authored page that reads shared data, apply the [canvas performance guide](performance.md) before packaging. Test the refresh mode the user requested with representative data and a failed read.

所有命令：`node scripts/canvas.mjs [--scope UUID] ACTION ...`。可原生 Codex 调用，沿用本机运行时发现。`context` 只取简短身份；`context --include sessions` 按需取可绑定会话。

指定 ID 时直接 `get --canvas ID`；没提供 ID 才 `list`。本地建立 manifest JSON：
```json
{
  "title":"团队数据看板",
  "note":"公开的使用说明",
  "tags":["数据看板"],
  "kind":"owned",
  "entry":"index.html",
  "assetDelivery":"cdn",
  "files":[{"path":"index.html","file":"/absolute/work/index.html"},{"path":"app.js","file":"/absolute/work/app.js"}]
}
```
`assetDelivery` 默认 `cdn`。将小图及其 HTML 一并列入 files，使用 `<img loading="lazy" data-wanwu-src="./preview.webp" width="240" height="135" alt="作品预览">`。不另设 src、srcset 或预加载原图。宿主会按可见性申请地址，CLI 在上传的 HTML 副本中为旧宿主添加相对路径回退。若页面用 JS 动态创建此类标签，旧宿主需自行在可见时设置相对 src。避免自行拼接 CDN 域名。显式 `embedded` 用于获准的离线自包含页面，保持原始 HTML 和常规 src。两种模式均保留凭据检查，选项只用于本地发布准备。

`path` 为网页包内相对路径，不得包含 ..、问号、#、% 或反斜杠。网页每文件最多 8 MB，整包最多 32 MB/200 文件。稳定 CDN 地址直接保留在页面或业务清单中，只有本地网页文件列入 manifest.files。各类来源与用户上传使用[轻量首屏与素材发布](files.md#轻量首屏与素材发布)。允许 HTML/CSS/JS/WASM 等资源；所有页面在隔离容器执行，不能访问父窗口、Cookie、文件系统。必须绑定资源清单，不能热链本机路径。

`tags` 为可选字符串数组，用于首页分类，卡片不显示标签；详情中可查看和手动编辑。最多 12 个、每个 1–32 字，不含逗号或换行；去除首尾空格并合并重复标签。更新旧画布时省略此字段保留原标签，传 `[]` 清空。可使用团队已有的分类名称，避免同义分类。

新建默认绑定发起发布的 AI 会话（服务端按可信运行时身份关联，不能用自填 sessionId 冒充）。原生会话未导入时会按需创建映射。更新省略 bindings 会保留原绑定；显式非空数组可换成指定的可访问会话。设备离线、会话被删或无权限时入口隐藏。

创建：`publish --input /absolute/manifest.json --request UUID`。
修改：先下载需要的源文件，manifest 中增加读取到的 `revision`，使用 `publish --canvas ID --input /absolute/manifest.json --request UUID`；也兼容 manifest 中提供 `id`。两处 ID 同时提供时必须一致；更新不能省略 revision。发送完整网页文件集，并保留标题、备注、类型、入口与旧功能、资源和绑定。不同版本不可变，失败不替换正在运行版本。

第三方链接：manifest 使用 `{ "kind":"external", "title":"…", "url":"https://…", "note":"…", "bindings":[] }`。无法绕过网站的 CSP、嵌入或登录限制；不可用万物 API 读取第三方页面内容。不自动截取第三方登录内容。

`publish` 默认截图实际页面；也可在 manifest 的 `cover` 中选择生成图片、专门构建的封面页面或保留旧封面，见 [封面设计与接口](covers.md)。更新网页期间保留原封面，等新封面成功后再替换。封面失败不影响已保存的网页，不重复建画布。

`patch --canvas ID --input /absolute/patch.json --request UUID` 修改标题/标签/备注/绑定，输入包含 revision。
`delete --canvas ID --revision N --request UUID` 删除；用户须明确指定，服务端检查作者/项目主人。

需要自定义服务端逻辑时，将根目录 `wanwu.server.json` 和其 entry 脚本加入完整 files 清单；不是上传到独立外部服务器。发布前会隔离验证脚本，成功更新会关闭旧版本内存房间。先读 [服务端房间](server-rooms.md)。

## 初始分享设置

发布 manifest 可传 `sharing:{"mode":"off"}`、`public` 或 `account`，分别为关闭、公开只读和登录后使用。创建省略默认关闭；更新省略保留当前分享策略。此字段仅创建者和项目管理员可写，不会改变查看/AI 编辑权限；敏感结果不要默认公开。发布时提供标题和封面，回复 `[画布名称](返回的 canvas.openUri)`，会话显示原生封面卡片。

首次发布时，`audience.members` 指定除创建者外可见的项目成员。传空数组即可仅自己可见。例：`{"audience":{"members":["Link"]}}`。不能同时开外部分享。更新既有画布省略 audience。

## AI 编辑权限

按本轮发起人身份执行。新建画布时在发布 manifest 中传 `"editAccess":{"mode":"owner"}`（仅创建者）、`"editAccess":{"mode":"members","members":["Link"]}`（创建者及指定成员），或 `"editAccess":{"mode":"all"}`（全部可查看成员，默认）。编辑范围不会授予查看权限。若用户还要求“只有我和 Link 可见”，同时设置 `"audience":{"members":["Link"]}`。服务端校验成功后一次性创建。

已有画布先运行 `node scripts/canvas.mjs edit-access --canvas ID`。创建者按请求准备含 mode 的 JSON 文件，成员模式另含完整 members 数组，支持项目昵称、账号或用户 ID。追加或移除某人时从刚读到的 memberIds 保留其他成员。重名或找不到人时请用户明确身份。然后运行 `node scripts/canvas.mjs edit-access --canvas ID --input /absolute/policy.json --revision N`，N 取自 edit-access 的返回值。成功后核对返回的 mode、memberIds 和新 revision。并发变更返回 409 时重新读取，写入超时也先回读当前权限。
