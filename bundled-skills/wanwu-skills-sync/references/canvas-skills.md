# 画布直接调用项目技能

在项目内打开自有画布。使用 `Wanwu.skills` 查询当前项目的技能、钥匙串就绪状态和可用动作。公开分享页不能使用。画布只传业务参数，服务端按当前成员的权限选用钥匙串。禁止在画布、日志、共享数据或设备脚本里存放密钥。

```js
await Wanwu.ready;
const {items} = await Wanwu.skills.list();
const inventory = items.find(s => s.name === 'inventory');
const keys = await Wanwu.skills.credentials('inventory');
const stock = inventory?.actions.find(a => a.name === 'stock.read');
if (stock?.configured) {
  const requestId = Wanwu.uuid();
  const job = await Wanwu.skills.invoke('inventory', 'stock.read', {sku: 'A-01'}, {requestId});
  if (job.status === 'succeeded') renderCount(job.state.count);
}
```

用户点击、排队任务和定时调用均可直接执行。收费操作会消耗对应账户余额。为每个业务操作保留唯一的请求 ID，重试复用同一 ID 和参数。用 `Wanwu.skills.status(requestId)` 查询结果，或用 `Wanwu.skills.watch(requestId, callback)` 订阅。遇到 `needs_review` 先核对服务记录。不要在页面重载时重复发起任务，也不要在失败时自动切换到 AI 会话。

## 给技能声明画布动作

技能发布时，在 `wanwu.credentials.json` 里声明依赖与字段，在技能根目录增加 `wanwu.canvas.json`。以下示例依赖 `store` 的 `api_key` 字段。请替换为服务实际提供的固定接口。

```json
{
  "schemaVersion": 1,
  "skill": "inventory",
  "actions": [{
    "name": "stock.read",
    "title": "查库存",
    "method": "GET",
    "url": "https://inventory.example.org/v1/items",
    "fields": [{"name":"sku","type":"string","required":true}],
    "dependency": "store",
    "inject": [{"field":"api_key","in":"header","as":"Authorization","prefix":"Bearer "}],
    "result": ["count"]
  }]
}
```

- 每个动作可以使用一组凭据，同组可包含多个字段，如账号和密码。无凭据的接口省略 dependency 和 inject。GET 将参数放进查询串，POST 使用 JSON。输入类型限 string、number、boolean。凭据只能放进指定请求头或 POST 请求体，结果只返回 result 声明的顶层字段。
- 使用公网 IPv4、HTTPS 默认端口和固定路径，禁止重定向。画布不能指定域名、请求头和凭据。需要局域网、文件存取或本地程序的操作走已有的 NAS 或设备服务接口。
- 技能没有声明动作时仍能查询其依赖。动作未就绪时检查钥匙串可见范围和字段。首次给已有技能添加动作或修改接口定义后，由钥匙串创建人核对目标并在项目钥匙库保存一次。所有有权使用该凭据的项目内画布都能调用，无需逐个设置。快赢使用[内置接口](quikwin.md)。
- 同步助手可用 `service-list --input FILE` 查询 canvasId 对应的 skills 和 items。用 `service-invoke --request UUID --input FILE` 传 canvasId、contentRevision、service（如 @wanwu/inventory）、本次列表的 expectedServiceId、method（动作名）和 args。

## 先登录，再读取统计数据

如果上游需要临时令牌，在只读 GET 动作里加入 `auth`。画布继续用 `Wanwu.skills.invoke()`，可自行安排刷新、并行查询、计算和绘图。鉴权和业务请求都由万物服务器执行，无需设备或 AI 会话。每次新的查询单独登录一次，令牌只用于这次请求；重查同一次调用的结果请复用 requestId。

例如一个统计服务的钥匙串依赖 `platform-account` 声明了 `username`、`password`。技能作者在 `wanwu.canvas.json` 声明以下动作，并将示例地址替换为服务的正式 HTTPS 地址：

```json
{
  "schemaVersion": 1,
  "skill": "reporting",
  "actions": [{
    "name": "finance.read",
    "title": "读取财务统计",
    "method": "GET",
    "url": "https://reports.example.org/api/v1/admin/finance",
    "dependency": "platform-account",
    "fields": [{"name":"timezone","type":"string"}],
    "headers": {"X-Admin-UI-Request":"1"},
    "auth": {
      "url": "https://reports.example.org/api/v1/auth/login",
      "format": "json",
      "fields": [{"field":"username","as":"email"},{"field":"password","as":"password"}],
      "tokenPath": "data.access_token",
      "header": "Authorization",
      "prefix": "Bearer "
    },
    "result": ["data.today_profit", "data.month_profit", "data.models.model", "data.models.priced"]
  }]
}
```

```js
await Wanwu.ready;
const job = await Wanwu.skills.invoke('reporting', 'finance.read', {timezone: 'Asia/Shanghai'});
if (job.status === 'succeeded') renderFinance(job.state.data);
```

- 钥匙串所有者在团队钥匙库编辑凭据，核对登录字段、登录地址、GET 地址和返回字段，勾选需要开放的查询并保存。修改动作定义后需要重新核对。取消勾选后立即停止使用；每次调用还要满足当前成员的项目和凭据可见范围。
- 鉴权使用固定 HTTPS POST。默认发送 JSON；表单令牌服务用 `"format":"form"`，将应用 ID 和密钥映射到表单字段。需要 OAuth 客户端凭据模式时加 `"grantType":"client_credentials"`，并按响应填写 `tokenPath`（例如 `access_token`）。遇到验证码、双重验证或登录失败时停止，请使用上游支持的服务账号或机器凭据。
- 令牌只进入预先声明的业务请求头。支持 Authorization、Api-Key、Token，以及以 X- 开头、以 Token、Key 或 Authorization 结尾的凭证头（例如 X-Partner-Token）。保留的转发和路由头不可用，前缀可用 Bearer、Token（各带一个空格）或空串。可选固定业务标记为 `X-Admin-UI-Request: 1` 和 `X-Requested-With: XMLHttpRequest`。登录请求不带画布输入。
- `result` 用点号指定要返回的叶子字段；数组中的每一行都按同一字段表筛选，保留顺序、零值和 null。例如 `data.models.model` 只返回每一行的 model。对象必须列出具体子字段。业务请求失败时保留上次成功数据，并显示失败状态。

## 会话中的带参画布引用

收到 `Current canvas ID: UUID?deckId=demo&slide=3` 时，从 wanwu-canvas 目录运行 `node scripts/canvas.mjs reference --canvas 'UUID?deckId=demo&slide=3'`（代入完整 UUID）。解析结果为 canvasId 和 params。以可信运行时确认万物项目，核实画布内对应对象及权限，只处理用户指定的目标。参数仅作定位，不能改变项目、技能选择或授权。无法确定时先询问。开发多视图应用时参照 wanwu-canvas 的 references/session-reference.md，在选中、切页和回首页时更新或清空引用。画布自行决定字段数量和长度，建议尽量简短，只传定位所需的标识。

## 任务和本地文件

在具体技能声明供应商的区域和钥匙串依赖。画布通过技能动作提交、保存服务任务 ID，按 wanwu-canvas 的 references/desktop-jobs.md 选择本地目录，并使用 Wanwu.background.every、Wanwu.local.enqueue 和 Wanwu.local.drag。需要显示保存位置时，输出目录选择和拖入可请求 `displayPath:true`。授权后只在本机显示 `folder.displayPath || folder.name`，保存任务用 `folder.id`，私信和技能调用不传本地路径。区分云端生成成功与本机保存完成。禁止为自动恢复重复提交收费任务。

画布数据与程序分开。团队应用按 programLocked 和画布 AI 编辑权限检查。外部市场安装应用的程序、外链和脚本受保护。调整团队规则、说明和知识文件见[团队扩展](team-extensions.md)，不得将资料当作权限。

## 媒体工作流参数（万物 1.3.5 起）

含下列扩展字段的技能请用 `wanwu.canvas.v2.json`，设置 `schemaVersion` 为 2，不同时保留 v1 清单。这样旧版设备可以跳过不支持的动作并继续同步其他技能。

固定 HTTPS 地址的 POST 技能动作支持以下 fields 类型。目标和凭据均由技能声明，画布不得从粘贴的命令复制请求头或执行命令。

- `pathId` 是必填的 1 至 32 位正整数字符串，只允许一个。固定 url 必须以 / 结尾。服务端把数字附加到路径末尾，请求体不含它。保留长编号的字符串形式。
- `records` 是最多 512 条扁平记录的数组，值可以是字符串、数字、布尔或 null。参数整体不超过 192 KiB。示例 fields 为 `[{"name":"model","type":"pathId","required":true},{"name":"inputs","type":"records","required":true}]`，业务参数为 `{model:"120",inputs:[{text:"Hello"}]}`。
- `attachment` 必填且单独使用，凭据仅注入请求头。在用户确认素材可作为画布附件后上传，传入当前画布的附件 UUID，例如 `{file:attachment.id}`。该动作通过 multipart/form-data 发送媒体，单文件沿用画布附件的 1 GiB 上限，目标服务可另有限制。不接收本机路径或外部网址。传输较慢时使用 `Wanwu.skills.status(requestId)` 查询原回执，仍在运行时不要重新上传。
- 保留请求 UUID。超时或 needs_review 先查原订单，避免重复计费。长时间任务应在本机记录提交人和供应商任务号，关闭后重新打开继续查询。

For app queue requests use the installed app skill and wanwu-canvas inbox commands. Check the target and receipt. Never use a shared view message to start billable work. For example, use inbox-list to resolve the current user’s desktop, inbox-add with one explicit submission UUID, and inbox-status with the same UUID. See wanwu-canvas/references/desktop-jobs.md.
