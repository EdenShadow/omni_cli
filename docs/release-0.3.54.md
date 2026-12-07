# Omni CLI 0.3.54

启用本机共享后，DeepSeek Harness 可以保持打开。万物会等待当前任务结束，再把消息提交到同一条 Harness 会话。取消等待会保留正在执行的原生任务。

首次启用时，等当前任务结束，退出 Harness，运行 `omni runtimes harness-sharing enable`，再打开 Harness。升级 CLI 后重启常驻的 `omni start`。两端的权限、计划模式和显式模型选择需匹配。可用 `omni runtimes harness-sharing status` 查看设置，用 `disable` 关闭。

With native sharing enabled, Omni CLI waits for a busy Harness conversation and submits the message to that same session. To enable it, quit Harness after its current task, run `omni runtimes harness-sharing enable`, and reopen Harness. Restart the Omni CLI process after upgrading. Keep the session permissions, plan mode and explicit model selection aligned across both clients.
