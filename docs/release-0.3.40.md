# Omni CLI 0.3.40

新绑定或尚未保存目录偏好的设备，默认允许有设备访问权限的项目成员在目录选择器中浏览和选择系统账号可访问的文件夹。成员选定的文件夹会成为新会话的工作目录。工作区访问、计划模式、设备审批和操作系统文件权限继续生效。

Cursor 和 Antigravity 会话沿用原生目录授权。完全访问模式允许单次外部文件读写，计划模式拒绝编辑、删除、移动、执行命令及未识别的工具审批请求。

之前保存的「仅导入目录」会沿用。希望放开的设备可以先停止常驻进程，在 `omni access` 把第一项设为 2，再运行 `omni start`。第二项控制附件和委派文件的共享范围，第三项控制命令审批。Omni Mini 同步版本号。

Authorized project members can select folders available to the device’s OS account. Existing preferences are preserved. Run `omni access` to configure folder selection, file sharing and command approvals independently.
