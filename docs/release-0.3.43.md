# Omni CLI 0.3.43

完整版修复了 Antigravity 会话在含空格或中文的目录中无法导入、继续时提示 ENOENT 的问题。升级后，CLI 会在启动时修正能匹配到本机目录的旧会话路径。 原本就含有 %20 等字样的实际目录会保留。

Antigravity sessions in folders with spaces or non-ASCII names can now be imported and resumed. The full CLI also repairs previously saved escaped paths when the local folder is available. Existing literal directory names such as %20 are preserved.

Omni Mini 同步版本号。
