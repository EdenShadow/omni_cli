# Omni CLI 0.3.52

恢复 Claude Code 会话时，上一轮后台任务的停止通知有时会先于新回复到达。完整版 CLI 现在会继续等待本条消息的结果。若运行结束时仍无法确认处理结果，万物会提示先检查会话再重试。原始请求只发送一次。

After a Claude Code session resumes, a background task can report that it stopped before the new reply arrives. Omni CLI now waits for the current message’s result. If the session ends without confirming the message, check the conversation before retrying.
