# Desktop integrations for external pages (WanwuSite v1)

For location hints alone use the [session reference protocol](session-reference.md). It requires no WanwuSite permissions.

Publish an external canvas with URL `https://creator.creativesfish.com/manage_wanwu`. Keep any existing CLI report canvas as a separate tab. Do not inject a page script to implement this integration. Normal /manage, login, unrelated sites, subframes, shared previews and certificate exceptions have no authorized local access. New origins require explicit desktop registration and review. No Wanwu login tokens or absolute paths are returned.

On the approved page, feature detect after load. Keep the ordinary web interface when unavailable. Example for a user-clicked import and explicit export:

```js
const site = window.WanwuSite
if (site && (await site.context()).capabilities.includes('fs.pickDirectory')) {
  choose.onclick = async () => {
    const files = await site.fs.pickDirectory(true)
    for (const file of files) {
      try {
        const header = await site.fs.read(file.id, 0, 1024)
        showMetadata(file.name, header)
      } finally {
        URL.revokeObjectURL(file.url)
        await site.fs.release(file.id)
      }
    }
  }
  save.onclick = () => site.fs.saveAs('report.json', JSON.stringify(report))
}
```

context returns version, projectId, canvasId, platform and capabilities. pickFiles and pickDirectory accept optional true for video only. Each result includes id, name, size, relativePath and temporary url. Handles belong to this document. Limit 500 nonempty files, 4 GB each, read up to 4 MiB per call. saveAs requires the system picker and a new file (16 MiB maximum). clipboard.writeText requires a click.

Creator only: uploads.start accepts 1–100 rows {fileId, account, title, duration (seconds), cover (integer milliseconds), privacy, ai} on click with explicit OS confirmation. Check creator permissions and let the user choose visibility. uploads.list(), uploads.subscribe(callback) returning an unsubscribe function, uploads.retry(id) and uploads.cancel(id) operate on the signed-in account and canvas. Stopping transfer cannot retract a post. Check unclear platform outcomes before retrying. Confirmed transfers survive guest page reload while the desktop process runs. Do not claim persistence across logout, app exit or shutdown. Existing chuangmeng-mcn CLI tasks are observed via Creator receipts, never submitted again by the page.

## Inline Creator uploads (desktop 1.2.615+)

The existing single and batch forms keep control of permissions, AI titles, cover, schedule, commercial disclosure and one platform initialization. For local videos, the approved page transfers the selected File via a same-origin MessageChannel (wanwu.direct.v1), then observes uploads.directStatus(accountId,publishId) or calls directCancel. Only the preload resolves the file path. Check the original publication when a reply is lost. Never start a second publish to display or recover a transfer. A browser without uploads.direct uses the standard form.

The Creator skill requires a signed-in Creator workspace for the same Wanwu project, initiating member and Creator login. Keep the workspace open. Session records appear in the ordinary sending history, keyed by TikTok open_id and task ID. Do not send credentials or integration identifiers to chat.

创梦 MCN 在 `/manage_wanwu` 的「发送记录」统一查看发布结果，无需另建或写入发布看板。桌面端支持时使用 `await window.WanwuSite.uploads.history()` 读取当前项目、创梦登录账号与可见 TikTok 账号范围内的记录。旧版客户端回退到个人记录。登录失效需重新登录，禁止复制 Cookie 或用网页脚本代替授权。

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

万物桌面 1.3.0 起，已授权的创梦入口可使用以下协议。创建任务时记录宿主返回的提交人、项目、画布和作用域。使用创梦当前登录账号作为 owner。恢复时必须核对原记录，旧任务缺少归属时跳过。服务端通过签名校验提交人，页面无法指定其他收件人。

```js
const site = window.WanwuSite
const ctx = await site?.context()
if (ctx?.capabilities.includes('notifications.task') && ctx.viewer?.id) {
  const submitter = {actorId: ctx.viewer.id, projectId: ctx.projectId, canvasId: ctx.canvasId}
  // 创建任务时保存 submitter。以下调用仅用于该提交人已确认失败的原任务。
  if (job.owner === owner && job.status === 'failed' && job.failureConfirmed &&
      Object.keys(submitter).every(k => job.wanwuSubmitter?.[k] === submitter[k])) {
    await site.notifications.task({owner, scope: ctx.creatorScope, taskId: job.id,
      state: 'failed', reason: 'quota', account: job.account.username, batch: job.batchId})
  }
}
```

每项成功以 success 静默同步私信。明确失败用 failed，连续 6 小时无有效进展或结果未确认用 unconfirmed，才会触发提醒。中途退避、短暂断网、轮询超时和取消均不提醒。重复回执沿用原任务 ID，禁止为了补通知重发视频。可附带 done 和 total 表示已结束数和总数。只提交分类原因，勿传原始错误、凭据或文件路径。

点击消息后，万物优先打开当前项目安装的应用，发送 wanwu.canvas.view.v1 消息，source 为 wanwu，topic 为 app.open，data.anchor 为 records/任务ID。核对可信来源和任务格式，只定位发送记录。普通第三方网页没有此接口。公屏或指定收件人的一般消息见 [messages](messages.md)。

## Schedule wake-up

An approved, bound desktop page can request a single wake-up for its next queued task.
The page must save media and queue state first. A wake may be early, late or repeated.
Reload the queue on navigation, check due time and session ownership, claim the task
under its lock and recheck its status before submitting. Keep the browser fallback.
Cancel with null. A later call replaces the previous one. A wake is lost on navigation,
sign-out or app exit. Closing the app or sleeping can delay a scheduled post.
uploads.start only accepts the immediate fields above and rejects scheduling options.

```js
const uploads = window.WanwuSite?.uploads
if (uploads?.wakeAt && uploads.onWake) {
  const unsubscribe = uploads.onWake(async () => {
    await checkScheduledTasks()
    await uploads.wakeAt(nextDueTimeInMsOrNull())
  })
  await uploads.wakeAt(nextDueTimeInMsOrNull())
  window.addEventListener('pagehide', unsubscribe, { once: true })
}
```
