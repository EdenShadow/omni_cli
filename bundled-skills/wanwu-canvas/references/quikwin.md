# 画布使用项目快赢钥匙串

在自有画布里，快赢通过万物的 `Wanwu.services` 接口调用。服务端向快赢发送请求，画布只接收结果。保留页面隔离，禁止将 Key 放进网页、共享数据、日志或设备脚本。不要让用户向终端粘贴第二份 Key。

## 连接检测

项目已有可用的团队快赢钥匙串时，万物自动接入。可直接调用 `Wanwu.skills.invoke('quikwin', 'status.read')`。快赢只使用手动添加的团队 Key，个人自动账号不会用于画布。公开分享页不可调用。已绑定 quikwin-studio 的画布保留成员和设备权限，旧接口可继续使用。

打开画布或点击「检测」时可用下面的只读检查。保留用户输入，失败时提示检查项目钥匙串和设备权限。不要降级为 AI 会话，不要提示使用终端或另存 Key。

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
    throw Error('请检查项目快赢团队钥匙串和设备权限');
  }
  const job = await Wanwu.services.invoke(service.name, 'status.read', {});
  if (job.status !== 'succeeded' || job.state?.source !== 'project' || !job.state.configured) {
    throw Error('项目快赢钥匙串待检查，请重新检测');
  }
  return service;
}
```

## 提交、回读和恢复

只展示服务实际列出的动作。用户点击生成时，按本次操作创建并保留 `requestId = Wanwu.uuid()`。点击和后台自动调用都会直接执行并使用对应账户余额。示例使用 `Wanwu.services.invoke(service.name, 'image.generate', {model: 'gpt-image-2.6-1k', prompt}, {requestId})`，其中 `service` 来自上面的检查，`prompt` 取自用户输入。

- 脚本用 `script.generate`，可附 `brand`、`platform`、`duration`，读取结果的 `text` 字段。
- 图片和视频用 `image.generate`、`video.generate`，支持 `aspect_ratio`、`resolution` 和两个 HTTPS 参考图字段 `ref_image_url_1`、`ref_image_url_2`。视频可传整数 `seconds` 和 `ref_audio_url`。
- 配音用 `tts.generate`，可附 `language`、`voice_description` 和 `ref_audio_url`。生成参数均需含受支持的 `model` 和非空 `prompt`。只发送动作支持的字段。

先读返回的万物任务。若为 `running` 或 `queued`，用 `Wanwu.services.watch(job.id, callback)` 等待，页面卸载时调用返回的停止函数。也可用 `Wanwu.services.status(job.id)` 恢复。万物任务 `succeeded` 后再看 `job.state`。若快赢仍在处理，用 `Wanwu.services.invoke(service.name, 'task.read', {task_id: job.state.taskId})` 间隔数秒查询，直到返回的 `state.status` 为 `completed`、`failed` 或 `cancelled`。成果链接见 `state.urls`。查询限原项目、原画布、原钥匙串和本人任务。

超时先查询原任务。重试同一次提交复用原参数和 requestId。遇到 `needs_review` 先核对快赢记录，避免重复计费。权限变化时停止轮询并重新检测。
