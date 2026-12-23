# 画布数据服务

记录型页面要接入真实的云端持久化。万物已提供团队和画布隔离的 JSON 数据服务；技能生成页面、数据结构和读写逻辑即可，不必开端口或部署独立数据库。适用于 TODO、备忘录、表单、台账和轻量看板；不是任意后端代码托管或 SQL 服务。

等 `Wanwu.ready` 后使用 `Wanwu.data`（需万物 1.2.248+）：
```js
const todos = Wanwu.data.collection('todos');
const record = await todos.create({title:'准备周会',week:'2026-10-12',done:false});
// record: {id,data,revision,updated,authorId}；id 自动生成，也可第二参数 {id: UUID}
const current = await todos.get(record.id); // 不存在或删除后是 null
const week = await todos.list({where:{week:'2026-10-12'},sort:'updated',descending:true});
await todos.update(record.id,{done:true}); // 只合并传入字段，保留其他字段
await todos.remove(record.id); // 软删除，其他成员和后续列表不再看到
```

- 数据写在万物服务端，刷新、关闭再打开和换设备仍保留；画布发布新 HTML 版本不会重置数据。首次打开空库应展示空态，不自动写示例数据，不重复创建记录。
- 集合名 1–32 位，以英文字母开头，后续字母/数字/`_`/`-`。记录 ID 1–60 位同样字符（可用 UUID）。每条数据为 JSON 对象。每画布最多 1000 条状态记录（含软删除），每条 1 MiB；大文件用附件。大量历史应分期归档到附件或另一个画布。
- `list` 的 `where` 做顶层字段精确匹配；`sort` 可为 `updated`、`id` 或数据字段；`descending` 默认 true；`limit` 为 1–1000。时间保存为 ISO 日期或时间戳；周归属使用用户本地周一的日期，避免 UTC 导致跨日。
- 当前项目成员均可读写此画布数据；不能用 UI 隐藏来声称实现成员级私有记录。项目外、无权成员、第三方网页不能访问。页面不含访问令牌或数据库密码。
- `update` / `remove` 先读最新记录，再用 revision 写入；冲突最多重新读取合并 3 次。删除后的记录不能被旧编辑复活。编辑长文本时传 `{revision: record.revision}`，409 时保留用户草稿并提示重新读取，不能自动覆盖别人的编辑。
- 超时意味着结果未确认，不等于未保存。创建时先生成并保留 ID；不确定时 `get(id)` 核实，避免重复提交。写入成功再显示“已保存”；失败保留草稿和可重试入口。离线不要伪称云端已保存。
- For a live collection, subscribe before the initial list. Merge `{id, record, deleted, revision}` into the visible view. On `{reset:true}`, reconcile the active collection once. Dispose of the listener on teardown. A manual view reads on entry and explicit refresh.

## 团队内部数据

仅供当前项目中有画布访问权的成员使用的记录，保存在以 `teamOnly_` 开头的集合中。先验证服务端能力，缺少时提示升级。普通集合会随画布链接提供给访客，不能作为降级方案。示例只读取模板。

```js
const ctx = await Wanwu.ready
if (ctx.shared || !ctx.project?.id || !ctx.capabilities?.includes('state.team-collections.v1')) {
  throw Error('请在支持团队数据的项目画布内打开')
}
const templates = Wanwu.data.collection('teamOnly_templates')
const items = await templates.list()
```

对应的 `data.teamOnly_` 状态键在外链的列表、单条读取、写入和订阅中均不可用。项目成员可以读写这些记录，钥匙串、个人队列、草稿和本机路径仍须分开存放。不要把内部数据复制到广播、公开封面或应用包。

## 加载与交互性能

Use the [performance guide](performance.md) to select a refresh mode, preserve partial results and measure network and rendering costs independently.

- 新版客户端和服务端支持 `state.collection-list.v1` 时，集合 `list()` 只读取该集合；相同集合的并发读取合并。旧客户端退回全量读取并合并同时发起的请求。不缓存已经完成的查询；`where/sort/limit` 仍在客户端应用，`limit:10` 不代表服务端只传 10 条。
- For live lists, `event.deleted === true` removes `event.id` from the view. Keep its revision so a late list response cannot restore the row. Reapply the view's filter, ordering and limit to changed rows, including rows that no longer match. Reconcile the relevant collection when the view lacks the next row needed for a limited result.
- 撤销、重做和拖动先更新本地视图，再后台提交。为操作保留顺序和 pending 状态；失败时撤回对应乐观修改或明确提示待重试，不能回滚其他人或后续操作。不要等 `get → update → list` 全部结束才更新画面。
- 大型画作采用版本化附件快照 + 小体积增量记录，先显示快照再补增量；快照版本与增量序号必须匹配，不能用旧快照覆盖更新的笔迹。不要把整幅作品 JSON 在每次光标移动或撤销时反复读取/重写。
- 首次加载尚未完成时显示“恢复作品”状态，不能先声称空画板；按帧分批重建笔迹，避免长时间占用主线程。绘制结果按图层/区块缓存，撤销只重建受影响区块；纹理笔刷不要每次从头重放全图。
- 发布前至少以数百条笔迹/数 MB 数据验证首次打开、重连、连点撤销、两人并发修改；分别记录网络请求数/字节、首幅画面时间、点击到本地反馈时间。离线模拟测试不能当公网或真实移动端测速。

AI 读取、编辑保存的数据（无需页面打开）：
```sh
node scripts/canvas.mjs state-list --canvas UUID
node scripts/canvas.mjs state --canvas UUID --key data.todos.RECORD_ID
```
原始记录键为 `data.COLLECTION.ID`，value 为 `{ "schema":"wanwu-record/1", "data":{...}, "deleted":false }`。AI 写入前读取原记录，只合并用户要求的字段；用文件 `{key,value,revision}` 调用 `state --canvas UUID --input /absolute/change.json --request UUID`，409 重读。删除保留原 revision 并写 `{schema:'wanwu-record/1',deleted:true}`，不要清空整个集合。

可运行示例：[每周 TODO](../examples/weekly-todo/index.html)。创建后至少验证：新增 → 刷新仍在 → 修改/勾选 → 另一个成员读取 → 删除后消失；发布 HTML 更新仍保留数据。截图预览只读，因此不要在加载时执行写入。


多会话同时编辑、批量累加/追加和持续同步请看 [实时更新](live-updates.md)。新接口在服务器内合并，避免客户端读改写的冲突重试。
