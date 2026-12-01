# Omni CLI 0.3.35

Cursor can receive guidance during an active task after a tool call finishes. The current command and its subtasks can continue. When no compatible tool callback occurs, the message stays in the queue for the next turn.

The full CLI adds callbacks to the local Cursor user hooks on first use. Existing hook entries are preserved. Omni Mini is packaged at the same version.

在万物里点击「引导」后，完整版 omni-cli 会等待 Cursor 完成工具调用再投递。当前命令和子任务可以继续运行。如果本轮没有合适的投递时机，消息会保留到下一轮。
