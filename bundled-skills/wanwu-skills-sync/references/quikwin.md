# 排查画布与项目快赢钥匙串

万物服务端使用团队钥匙串调用快赢。画布从 `Wanwu.services.list()` 发现 `@wanwu/quikwin`。用户只需在万物内授权。无需安装本机代理、配置第二份 Key、解除浏览器隔离或借用 AI 会话身份。页面开发示例见 wanwu-canvas 的 references/quikwin.md。

1. 核对用户指定的项目和原画布 ID、当前内容版本。公开分享页不能使用项目服务。检查团队共享的手动快赢钥匙串是否可用。个人自动绑定账号仅供相应官方技能使用。全程只读元数据。
2. 同时具备画布和团队钥匙串管理权限的人，在「画布详情 → 快赢调用」选择钥匙串，点「授权此画布」。更新画布内容、变更钥匙串或重装绑定服务后要重新检查授权。撤销也在同一处。
3. 在原画布点「检测」。有本轮作用域时，可用同步助手的 `service-list --input FILE` 查询，文件含 `canvasId`。只看当前成员可见的服务和动作。原有 `quikwin-studio` 在授权后可以沿用，项目服务标记为 `source: "project-quikwin"`。已有绑定仍要求成员具备相应服务、设备权限。
4. 只读验证使用 `status.read`。通过同步助手调用时用 `service-invoke --request UUID --input FILE`，文件包含 `canvasId`、当前 `contentRevision`、`service` 填 `@wanwu/quikwin`、`expectedServiceId` 填本次列表里的服务 id、`method` 填 `status.read`、`args` 填空对象。返回 `status: "succeeded"` 且 `state.source: "project"`、`state.configured: true` 表示当前画布已获授权。真实生成由用户在画布发起和确认。
5. 未找到项目服务时，先检查作用域、授权版本和成员权限。旧设备脚本报告 `configured: false` 或 `Native session identity unavailable` 时，说明走了本机脚本或会话凭据路径。不要据此判定项目缺少 Key。保留输入并提示检查画布授权，禁止自动转发给 AI 会话。查询已有快赢任务用 `task.read`，仅限当前授权下本人在该画布提交的任务。
