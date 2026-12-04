# Omni CLI 0.3.49

完整版 CLI 在设备凭据过期并重新连接时保留运行中的任务。Antigravity 在同一会话内复用执行进程，根据实际活动检测停滞，并在当前执行结束后应用技能更新。工具步骤中断后可由用户选择继续。

The full CLI preserves active commands across device credential renewal. Antigravity reuses workers within their session scope, tracks turn activity, and defers skill updates while a turn is running. Interrupted tool steps can be continued explicitly. Omni Mini is packaged under the same version.
