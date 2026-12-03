# Omni CLI 0.3.45

完整版新增 `omni canvas lock`、`unlock` 和 `lock-status`。画布创建者或项目发起人登录后，可以用项目 ID 和画布 ID 管理新访客的个人会话。CLI 与万物客户端共享锁状态。该命令可与运行中的设备桥接进程同时使用。Omni Mini 仍为团队聊天客户端。

The full CLI adds canvas lock, unlock and status commands for the canvas creator and project owner. The CLI uses the same server-side setting as the desktop app. Locking keeps existing conversations and stops automatic personal session creation for new visitors. The commands require Wanwu server 1.2.557 or later.
