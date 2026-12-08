# Omni CLI 0.3.56

项目创建者和管理员现在可以在终端查看和修改成员的设备权限。

- 用 `omni projects members <project-id>` 查看成员 ID，用 `omni projects devices <project-id>` 查看原机、分身及当前账号的访问状态。
- 用 `omni projects device-access <project-id> <member-id>` 查看授权。末尾加 `all` 授权当前和今后新增的项目设备，加 `none` 收回权限，加 `selected <设备ID> ...` 仅授权选中的原机或分身。
- 只获准使用分身的成员可以列出和切换该分身会话的模型。撤权后再次访问会提示「这台电脑你没有权限使用，请联系管理员」。

Project owners and admins can manage device access from the CLI. The all-devices grant covers future computers and copies. Members with access to a single copy can list and switch models on that copy. Run `omni projects --help` for usage.
