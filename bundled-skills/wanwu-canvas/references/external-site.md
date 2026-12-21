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
