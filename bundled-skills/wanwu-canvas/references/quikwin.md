# 画布使用项目快赢钥匙串

在自有画布里，快赢通过万物的 `Wanwu.services` 接口调用。服务端向快赢发送请求，画布只接收结果。保留页面隔离，禁止将 Key 放进网页、共享数据、日志或设备脚本。不要让用户向终端粘贴第二份 Key。

## 授权和检测

1. 发布或更新原画布后，由同时具备画布管理权限和团队钥匙串管理权限的人打开「画布详情 → 快赢调用」，选择团队共享的手动快赢钥匙串，点「授权此画布」。可在同一处撤销。授权绑定画布内容版本及钥匙串版本，更新任一项后都要复查。日常保存画布数据无需重新授权。
2. 等待 `Wanwu.ready`。公开分享页无法调用该服务。检查 `device.services.v1` 和服务列表，优先用 `@wanwu/quikwin`。已绑定 `quikwin-studio` 的画布沿用服务授权范围，只有 `source === 'project-quikwin'` 才能认作项目直连。设备在线、旧脚本的 `configured: false` 都不足以判断项目里有没有 Key。
3. 打开、点击「检测」或从授权设置返回时重新查询。检测期间显示「正在检测快赢」，网络失败提供重试，缺少服务时提示「请联系管理员在画布详情 → 快赢调用中检查授权和设备权限」。保留表单和草稿。仅在用户明确点选 AI 会话方式时才发送会话任务。

以下检查只读取授权状态。它能验证当前用户和画布可使用项目服务，实际额度和生成结果以快赢响应为准。

```js
async function checkQuikwin() {
  const ctx = await Wanwu.ready;
  if (!ctx.capabilities?.includes('device.services.v1') || !Wanwu.services) {
    throw Error('请在万物中打开项目内的原画布');
  }
  const {items} = await Wanwu.services.list();
  const projectServices = items.filter(item => item.source === 'project-quikwin');
  const service = projectServices.find(item => item.name === '@wanwu/quikwin')
    ?? projectServices.find(item => item.name === 'quikwin-studio');
  if (!service?.online || !service.actions.some(a => a.name === 'status.read')) {
    throw Error('请联系管理员在画布详情 → 快赢调用中检查授权和设备权限');
  }
  const job = await Wanwu.services.invoke(service.name, 'status.read', {});
  if (job.status !== 'succeeded' || job.state?.source !== 'project' || !job.state.configured) {
    throw Error('项目快赢授权待检查，请重新检测');
  }
  return service;
}
```

## 提交、回读和恢复

只展示服务实际列出的动作。用户点击生成时，按本次操作创建并保留 `requestId = Wanwu.uuid()`。宿主会展示提交内容和计费确认。取消即停止。示例使用 `Wanwu.services.invoke(service.name, 'image.generate', {model: 'gpt-image-2.6-1k', prompt}, {requestId})`，其中 `service` 来自上面的检查，`prompt` 取自用户输入。

- 脚本用 `script.generate`，可附 `brand`、`platform`、`duration`，读取结果的 `text` 字段。
- 图片和视频用 `image.generate`、`video.generate`，支持 `aspect_ratio`、`resolution` 和两个 HTTPS 参考图字段 `ref_image_url_1`、`ref_image_url_2`。视频可传整数 `seconds` 和 `ref_audio_url`。
- 配音用 `tts.generate`，可附 `language`、`voice_description` 和 `ref_audio_url`。生成参数均需含受支持的 `model` 和非空 `prompt`。只发送动作支持的字段。

先读返回的万物任务。若为 `running` 或 `queued`，用 `Wanwu.services.watch(job.id, callback)` 等待，页面卸载时调用返回的停止函数。也可用 `Wanwu.services.status(job.id)` 恢复。万物任务 `succeeded` 后再看 `job.state`。若快赢仍在处理，用 `Wanwu.services.invoke(service.name, 'task.read', {task_id: job.state.taskId})` 间隔数秒查询，直到返回的 `state.status` 为 `completed`、`failed` 或 `cancelled`。成果链接见 `state.urls`。查询限原项目、原画布、原授权和本人任务。

超时先查询原任务。重试同一次提交复用原参数和 requestId。遇到 `needs_review` 先核对快赢记录，避免重复计费。权限变化时停止轮询并重新检测。
