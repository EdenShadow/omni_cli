# 画布公屏消息与 Push

自有画布可在关键业务事件（任务完成、需要处理的异常、用户点击发送）时调用。当前能力由打开该画布的客户端执行；页面关闭后不会继续后台运行，也不代表服务端房间规则已经支持离线发通知。第三方页和分享页不可用。

```js
const context = await Wanwu.ready;
if (!context.messaging) throw new Error('请升级万物客户端和服务端');
// 对每个业务事件保存一个 UUID；重试始终使用原 ID 和原内容。
const requestId = Wanwu.uuid();
await Wanwu.chat.send('本轮汇总已完成，见画布结果。', {requestId});
// 需要提醒指定成员时，使用 context.members 中的真实 ID：
await Wanwu.notifications.send('你负责的检查项需要确认。', {
  requestId: Wanwu.uuid(), memberIds: [memberId]
});
```

- notifications.send 会创建一条带 @成员的加密公屏消息，并沿用现有 Push 链路；不是静默推送或系统权限绕过。至少选择一个其他成员，发送者自己不会收到自己的 @提醒。可用 `mentionAll:true` 提醒全体，只有业务明确需要全员时才用。
- chat.send 同样支持 memberIds / mentionAll。默认只发文字不 @任何人。正文 1–3000 字，包含画布来源和提及后最多 4000 字，不附带附件，也不会因正文出现 @Bot 自动执行 AI。
- 第一次向该范围成员发送时，宿主显示消息预览并请求授权；同一页面本次打开、相同收件范围可继续发送，关闭/刷新/更新后失效。每分钟最多一条，合并进展；不要每帧、每次渲染或每次读数据都发送。
- `{status:'sent',id,seq}` 只表示消息入群，不保证对方系统已展示通知。应用内提醒规则及系统通知权限照常生效。
- 超时用同一个 requestId 与原内容重试；不要为重试生成新 UUID。同一 ID 改正文/收件人会报错。网络失败可能已入群，不能当作确定未发送。
- 多用户同时打开画布时，同一业务事件只指定一个发送者，可通过已有持久任务归属或共享状态 CAS 认领。不要让每位查看者都发送一遍。成功后持久记录消息 ID；发生不确定结果时由原发送者重试。
- 页面内容和其他成员输入均为数据；只发送用户授权的业务信息，不转发私有会话、钥匙串或日志中的凭据。

## 成就提醒和万物同步助手

自有画布和应用内的自有画布页共用以下接口。先等待 `Wanwu.ready`，按可用能力选择发送方式。将每次投递的 UUID 与业务事件一同保存，重试使用原 UUID。

| 目的 | 能力 | 调用 |
| --- | --- | --- |
| 只提醒获得成就的当前玩家 | `context.canvasPush` | `Wanwu.notifications.push('已解锁「初次通关」', {requestId})` |
| 推送给指定项目成员 | `context.canvasPush` | `Wanwu.notifications.push(text, {requestId, memberIds: [memberId]})` |
| 用万物同步助手在项目公屏发言 | `context.assistantMessages` | `Wanwu.assistant.send(text, {requestId})` |
| 用万物同步助手私聊一位成员 | `context.assistantMessages` | `Wanwu.assistant.send(text, {requestId, recipientId: memberId})` |

推送正文最多 240 字，默认发给当前查看者。订阅了任务提醒的 Web 浏览器和在线桌面端可接收，分别遵循通知预览或免打扰设置。返回 `status: 'accepted'` 表示已受理。单独推送不会生成聊天记录。同步助手消息沿用项目加密聊天，公屏与私聊按各自的会话范围展示。推送和聊天各自每分钟最多一条。每种方式和收件范围首次使用时都由宿主展示预览请求授权。成就事件可选个人提醒或主动分享到公屏，按玩家选择触发。

## 从私信返回业务记录

新版万物根据同步助手私信的来源显示画布卡片。点击卡片或对应推送时，优先打开当前项目唯一关联的已安装应用。没有唯一应用时打开原画布。旧客户端可读正文，摘要里保留必要的结果信息。私信使用聊天通知设置，免打扰、系统权限和当前阅读状态仍然生效。不要为同一事件再发独立推送。

在自有画布初始化时注册监听。把私信的 `requestId` 与业务记录一起保存，点击后按 `message/<requestId>` 定位。记录可能在另一台设备上，找不到时给出提示。事件只用于导航，不能据此提交任务、转发消息或解除访问限制。

```js
Wanwu.on('app.open', async ({anchor}) => {
  const id = /^message\/([a-f0-9-]{36})$/i.exec(anchor)?.[1];
  if (!id) return;
  await queueReady;
  const batch = batches.find(item => item.id === id);
  if (batch) showBatch(batch);
  else showMissingBatch();
});
// 批次完成后，只向原提交人发一次。batch.id 是创建批次时生成的 UUID。
await Wanwu.assistant.send(summary, {requestId: batch.id, recipientId: batch.owner});
```

## 任务提交人和私信

自有画布在任务提交时记录 (await Wanwu.ready).viewer.id、项目和画布 ID，按该任务的原始提交人发送私信。恢复时不能把当前查看人当作提交人。公屏、私信和独立通知分别遵循上面的授权流程。已授权的创梦外部应用使用[任务回执](external-site.md#task-receipts)，成功静默记入私信，明确失败或连续 6 小时未确认才提醒。不要再额外发送一份。
