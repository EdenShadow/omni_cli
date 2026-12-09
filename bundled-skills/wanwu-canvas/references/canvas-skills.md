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
