# Omni CLI 0.3.39

完整版支持 Antigravity 运行中引导。点击「立即引导」后，模型在当前工具步骤结束时读取补充消息。连续发送的引导会依次提交。

内置万物画布技能增加 `Wanwu.sessions.listLinked()` 和 `Wanwu.ui.setComposerVisible()` 的用法。画布页面可查询当前成员可见的关联会话，并在当前画布上展开或收起指定会话的输入框。接口由支持该能力的万物 Web 或桌面客户端执行。技能还提供按需刷新、合并读取和降低网络开销的画布示例。

安装完整版后重启 `omni start` 以使用新的设备桥接。Omni Mini 随本次发布更新版本号。

The full CLI delivers guidance to a running Antigravity session between tool steps. Canvas authors can use the bundled skill to list the viewer’s linked AI sessions and control the active canvas composer in a supported Wanwu host.
