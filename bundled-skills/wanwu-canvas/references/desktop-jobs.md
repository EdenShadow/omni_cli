# 本地素材、后台任务和原生拖出

适用于万物桌面端 1.2.617 起的自有画布。先检查 `await Wanwu.ready` 中的 `localFiles` 和 `backgroundClock`。浏览器、分享页面、第三方网页和旧客户端不提供这些权限，继续提供普通文件选择与手动下载。不要模拟成功或要求关闭安全设置。

## 由用户选择目录

在用户实际点击后调用。取消返回 null。只保存返回的 id，不能假设其他成员、电脑、版本或项目有同一目录。各成员的选择保存在本机，不写入共享数据。输入和输出分别授权，画布工具里的“本地目录授权”可以全部撤销。

```js
const caps = await Wanwu.ready
if (caps.localFiles) {
  chooseInput.onclick = async () => {
    const f = await Wanwu.local.pickFolder('input')
    if (f) renderMedia((await Wanwu.local.list(f.id)).items)
  }
  chooseOutput.onclick = async () => {
    const f = await Wanwu.local.pickFolder('output', {child:'成品'})
    if (f) outputFolderId = f.id
  }
}
```

省略 child 直接选已有目录。child 只能是单层子目录名。1.3.5 起输出可以复用已存在的真实子目录，不能是符号链接。`folders()` 返回本机已授权目录的 id、name 和 mode。`revoke(folderId)` 停止此目录任务并清除记录，保留磁盘文件。输入目录只列第一层常见音视频、图片、字幕和 PDF，最多 5000 项，检查 truncated。忽略隐藏文件、符号链接和硬链接。重新打开画布后先 list。按需调用 `read(folderId,fileId,offset)`，返回 {bytes:Uint8Array,size}，每次最多 1 MiB，按实际 bytes.length 前移。素材只在用户明确要求时上传，不批量扫描个人目录。

## 后台执行的边界

- 页面还挂载时用 `const stop = await Wanwu.background.every(5000, async () => { … })`。最小间隔 1000 毫秒，同一回调不并发，最多 16 个。原生时钟支持窗口隐藏、最小化、保留的后台标签。用 `stop()` 停止，异常通过 `Wanwu.on('background.error', …)` 上报。页面销毁后不执行页面代码。先保存业务任务 ID，重新打开按 ID 查状态，不自动重提计费请求。
- 原生队列可在关闭画布后继续查询已提交的万物异步服务任务或下载公开 HTTPS 成果。整机休眠、退出客户端期间不执行，重新启动并登录原账号后恢复未完成的下载。重试从头下载，不承诺断点续传。第三方业务状态、区域、密钥和请求协议由具体项目技能处理，项目钥匙串通过 [技能动作](canvas-skills.md) 使用，禁止向页面返回明文密钥。
- 直接下载用 url。已有万物服务任务可改传 jobId 和 outputPath，路径从成功任务的 state 开始，例如 outputs.0.url。这个 jobId 必须是同画布的万物服务任务 UUID，不能传供应商订单号。服务端返回 queued 或 running 时约每 5 秒再查，最长 7 天。自定义轮询需要页面保留，取得结果后再交给原生下载。每个输出使用唯一且重试时不变的 UUID。

```js
const job = await Wanwu.local.enqueue({
  id: savedRequestId, folderId: outputFolderId, name:'作品.mp4',
  jobId: serviceJob.id, outputPath:'outputs.0.url'
})
// 如果已取得下载链接，换用 {id,folderId,name,url}，不要同时传 jobId。
const stop = await Wanwu.background.every(2000, async () => {
  const rows = await Wanwu.local.jobs()
  renderJobs(rows)
  if (!rows.some(r => ['queued','waiting','downloading','retrying'].includes(r.status))) stop()
})
function bindResult(row, item) {
  row.draggable = item.status === 'completed'
  row.ondragstart = event => Wanwu.local.drag(event,item.id).catch(showError)
  row.ondblclick = () => Wanwu.local.reveal(item.id).catch(showError)
}
```

结果仅接受公网 HTTPS 直链（默认端口，可带短期签名，不能附加 Cookie 或登录头），单文件最多 4 GiB。一次最多 3 个并行，单画布最多 100 个待处理任务。只显示本机任务。网络失败最多尝试 5 次，`retry(id,newUrl?)` 可换新链接，`cancel(id)` 只停止本地处理，`forget(id)` 只清理终态记录。检查 received、total、error 和 status，写入完成后才显示 completed，同名自动编号，使用返回的 name。Windows 和 Mac 由用户从真实 dragstart 拖出已完成条目到资源管理器、Finder 或支持文件的剪辑软件。目标软件是否接受还取决于其窗口和编解码支持。

## 本地草稿和拖入目录

当 `(await Wanwu.ready).localState` 为真，可在 drop 回调中同步调用 `Wanwu.local.dropFolder(event,{child:'成品'})`。只接受一个真实目录，由系统确认输出授权。普通点击仍用 pickFolder。

`const {version,data}=await Wanwu.local.load()` 读取本机账号、项目、画布和内容版本隔离的草稿。初始为 0 和 null。`const next=await Wanwu.local.save(version,{jobs})` 使用 next.version 继续，冲突时停止写入并重新读取，不能覆盖另一窗口的任务。限制为 1 MiB JSON。不要存密钥或素材正文。该接口只保存数据，不会在页面关闭后执行页面脚本。
