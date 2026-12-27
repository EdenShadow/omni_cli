<p align="center">
  <a href="https://wanwu321.com/"><img src="docs/images/omni-logo.png" width="88" height="88" alt="万物 AI Logo"></a>
</p>

Omni CLI 0.3.63 · 修复 Antigravity 复制会话时无法确认原会话的问题，内置项目场景设计师 1.3.25。 [发布说明](docs/release-0.3.63.md)

<h1 align="center">Omni CLI · 万物命令行设备</h1>

<p align="center">让没有界面的电脑，也能成为团队的 AI 协作设备。</p>

<p align="center">
  <strong>简体中文</strong> · <a href="README.en.md">English</a> · <a href="https://wanwu321.com/">万物 AI 官网</a> · <a href="https://github.com/EdenShadow/omni_cli/issues">问题反馈</a>
</p>

<p align="center">Windows · macOS · Linux · Node.js 24+</p>

![万物项目办公室：团队、设备、聊天与技能在同一个项目中协作](docs/images/ui-office-zh.webp)

*万物官网产品展示图。团队成员通过万物网页或桌面版使用项目界面；Omni CLI 在设备的终端中运行，不需要加载这个界面。*

## Omni CLI 是什么？

Omni CLI 是万物 AI 的命令行设备客户端。它把机器上已有的 **Codex、Claude Code、Antigravity、Cursor、DeepSeek Harness** 接入万物账号和项目，让团队能够调用这些会话、通过公屏分配任务，并共享技能与工作成果。

从 0.3.64 起，万物打开已导入的 DeepSeek Harness 会话时，完整版 CLI 会短暂监听这条会话。新内容保存后，CLI 只发送变更通知。万物会重新验证权限并读取历史。旧版或收不到通知时，万物会定期刷新。

适合没有图形界面的 Linux 服务器，也适合希望减少界面开销的 Windows、Mac 电脑。CLI 不附带 Electron 界面、远程桌面服务或万物自有 AI runtime；它使用你已安装并登录的 AI 终端。

**官网：[wanwu321.com](https://wanwu321.com/)** · **源码：[EdenShadow/omni_cli](https://github.com/EdenShadow/omni_cli)**

## 可以用它做什么？

| 能力 | 使用方式 |
| --- | --- |
| 连接设备 | 在终端登录万物账号，设备出现在该账号下 |
| 绑定 AI | 检测三类 AI 终端，选择一个或多个终端绑定 |
| 管理会话 | 保留默认工作区，或导入所选终端的全部已有会话 |
| 团队协作 | 把设备加入项目，让有权限的成员调用共享会话 |
| 公屏派工 | 在团队 IM 中 `@会话`，由对应设备执行并回传回复和附件 |
| 使用技能 | 安装默认技能，接收团队技能更新，让 AI 操作项目中的协作资源 |
| 持续连接 | 自动重连，补发尚未确认的任务结果，保留本机工作文件 |

任务流程：**项目成员发起请求 → 万物检查权限并派发 → CLI 调用本机 AI → 回复和输出回到项目**。设备需要保持运行和联网；关闭 CLI 后，该设备不能接收新任务。

## 从 Linux 主机到机器人、车机与树莓派

**让不同形态的设备接入同一个万物项目，在统一入口协作和派工。** 除了日常电脑和服务器，Omni CLI 也可以作为机器人计算单元、开放 Linux 车机、树莓派及其他边缘设备的接入方式。前提是设备允许安装软件，能运行 Node.js 24+ 及至少一种兼容的 AI 终端，并能连接万物服务。

| 设备场景 | 接入后的用途示例 | 适配条件 |
| --- | --- | --- |
| Linux 服务器 / 工控主机 | 检查日志、运行维护脚本、处理文件、汇总任务结果 | 系统、依赖及本地工具兼容，并授予所需目录权限 |
| 树莓派 / ARM 边缘设备 | 执行采集脚本、整理传感器数据、参与团队任务 | 核验具体系统与 CPU 架构，确认 Node.js 和所选 AI runtime 均可运行 |
| 机器人计算单元 | 查询设备状态、分析日志，通过已有接口执行设备任务 | 另行对接设备 SDK、ROS 或厂商接口，并按需安装驱动 |
| 开放 Linux 车机 | 管理应用日志、运行诊断工具、同步项目资源 | 系统允许安装和运行 CLI；设备接口与权限需要单独适配 |

这里描述的是接入场景与扩展方向，**不是所有型号均已验证兼容的承诺**。目前没有树莓派、机器人或车机的专用安装包和逐型号验证清单；封闭系统、受限固件或不支持所选 AI runtime 的设备，需要额外适配。

### 多设备协作与批量任务

每台设备分别完成登录和绑定，并使用易于识别的名称，例如 `实验室树莓派-01`、`机器人测试机-02`。把设备加入同一项目后，有权限的成员可以选择对应的共享会话派发任务，设备执行后将回复和结果带回项目；团队技能也会同步到已绑定的 AI 终端。

例如，为多台设备分别安排“收集运行日志并生成状态摘要”，再将结果汇总到项目聊天或画布中。这套连接与会话派工机制可以作为批量管理的基础。

**当前已支持**设备接入、共享会话调用、项目协作和团队技能同步。面向整组设备的一键广播、批量进度面板、并发限制及失败任务重试，仍需要进一步扩展；当前 CLI 没有独立的批量控制命令。已有的断线重连和结果补发，也不等同于失败任务的自动重新执行。

### 软件任务与硬件控制

CLI 可以让本机 AI 使用已授权的脚本、工具和技能；实际控制电机、传感器或车载功能，需要设备专用接口与技能适配。安装 CLI 不会自动获得硬件控制能力或系统权限。涉及运动控制时，设备自身的权限检查、安全联锁和急停机制仍应由本地控制系统负责；万物用于任务协作，不作为实时运动控制器。

## 内网 NAS

在 NAS 上准备 Node.js 24+，用 `npm install -g https://github.com/EdenShadow/omni_cli/releases/download/v0.3.63/edenshadow-omni-cli-0.3.63.tgz` 安装完整版，登录创建 NAS 钥匙的账号。若原 Mac 正在托管，先退出万物客户端，等原主机离线。在 NAS 上执行以下命令，项目 ID 可用 `omni projects` 查看。

```sh
omni login
omni projects
omni nas bind <project-id>
omni start
```

此绑定也可为 IM 和跨设备会话提供内网附件传输。在可写共享目录的 Wanwu-Transfers/send-<请求标识>/ 下可以直接打开同一次发送的所有新附件。IM 文件转存公网时继续加密。

此绑定无需安装 AI 终端。用另一终端运行 `omni nas status <project-id>` 查看实际地址及端口。NAS 的 SMB 地址应填写它的局域网 IPv4 或解析到该地址的主机名。默认 HTTP 端口 54758，可在万物钥匙设置修改；查看画布的设备需能连接此地址。保持服务在线的方法见下文 systemd 配置。

从 0.3.5 起，完整版运行 `omni start` 时可以为团队画布提供只读 HTTP 文件服务。在同一账号的项目里配置万物同步助手的 NAS 钥匙串。只填 SMB 主机地址可发现账号可读的共享，填写共享路径则限定目录。CLI 设备须能连到 NAS；在 WebApp 保存配置后，项目中符合条件的在线设备可以接管。已经指定桌面主机的配置继续使用那台主机。

Mini 用于公屏派工和读取回复。要让 Linux 服务器或树莓派承载 NAS 服务，请安装完整版并保持在线。

## 会话中的提问与定时执行

CLI 设备运行任务时，另一台已登录的万物客户端、H5 或 WebApp 可以在**对应会话内**显示问答框。正式提问工具优先；模型在推理过程中输出“明确问题 + 2–6 个选项”，也使用万物相同的识别和同步机制，不需要等任务结束。普通疑问句、代码示例和任务清单不会被强行转换成问答框。

多个会话的问题分别保存；只有该任务发起账号可以回答，回答仍发回原会话。加密会话的问题与回答沿用加密链路。问答通知由万物服务端和查看端处理；CLI 本身不打开全局弹窗。需要服务端和查看端支持当前问答协议，并保持 `omni start` 运行。

在万物界面为 CLI 设备上的会话设置定时任务后，CLI 可执行加密计划，保留模型和强度设置。选择“首次到时间再执行”时只保存计划，不立即运行；设备恢复在线后沿用万物的调度规则。CLI 不包含桌面版的内置 AI Runtime，也不会安装或更新它。

## 在当前 AI 会话交付附件

对 CLI 设备上的 AI 说“发给我”“给我附件”或“这里直接给我”，万物同步助手会把指定文件交付到当前已导入的 AI 会话，不自动广播到团队公屏。仍可明确要求“发到公屏”，沿用原有团队聊天能力；会话交付失败时不会自动改发公屏。

附件在执行设备上加密上传，下载遵守来源会话与项目权限。远程成员只能交付已授权的项目目录中的文件，不能读取设备主人的私人凭据或应用数据。重试沿用同一交付 UUID，已完成的上传可恢复，不重复保存附件。此功能需要万物服务端与查看端 **1.2.488 或更新版本**，以及正在运行的 Omni CLI **0.3.20**；内置命令由技能在当前会话范围内调用，不是新增的 `omni chat` 附件参数。

## 快速开始

### 1. 准备环境

- 安装 **Node.js 24 或更新版本**，确保 `node` 和 `npm` 可用。
- 安装 Git，供下面的 GitHub 安装方式使用。
- 安装并登录至少一个 AI 终端：Codex、Claude Code、Antigravity、Cursor 或 DeepSeek Harness。Antigravity 使用独立的 `agy` CLI，运行 `agy acp --login` 登录后，有设备访问权限的项目成员可手动发起或继续会话。
- 准备已有的万物账号。还没有账号时，可从[万物官网](https://wanwu321.com/)了解产品并进入客户端注册。

```sh
node --version
npm --version
git --version
```

使用能访问你的 AI 终端配置和工作目录的普通系统用户运行。万物账号登录与各 AI 终端的登录是两件事；CLI 不会代替你配置模型服务账号或额度。

### 2. 安装 CLI

```sh
npm install -g github:EdenShadow/omni_cli#v0.3.63
omni setup
```

`omni` 与 `omnicli` 是同一个程序。不想全局安装，也可以从源码启动：

```sh
git clone https://github.com/EdenShadow/omni_cli.git
cd omni_cli
npm ci --ignore-scripts
node bin/omni.mjs setup
```

源码运行时，将下文的 `omni ...` 换成 `node bin/omni.mjs ...` 即可。如果 npm 的全局目录不可写，可以使用用户级 Node/npm 环境或上面的源码方式。

### 3. 完成首次连接

`omni setup` 会依次引导你：

1. **登录万物账号**：输入账号与密码，密码不回显，也不保存。
2. **选择 AI 终端**：列出检测结果，可同时绑定多个已安装终端。
3. **设置设备名称**：例如 `Linux 开发机`、`Mac Studio CLI`，方便团队识别。
4. **选择工作目录与权限**：设置公屏任务目录、团队文件共享范围和 AI 执行审批方式。
5. **安装默认技能并注册设备**：设备出现在当前万物账号下。
6. **选择项目与会话导入方式**：可立即加入已有项目，也可稍后在万物中操作。
7. **保持运行**：开始接收协作任务和技能更新。

首次设置需要交互式终端，密码不支持通过命令行参数传入。之后启动只需：

```sh
omni start
```

按 `Ctrl+C` 停止。设备身份和本地文件会保留，下次启动会重新连接。

从 0.3.88 起，常驻设备可以执行万物画布编排。在有权使用的会话中，从 @ 菜单选中编排并发送。每个节点可指定 Agent、模型和推理强度，选择在原会话排队，或在完成、失败、超时及取消后自动清理临时副本。跨设备文件请使用目标设备有权限读取的共享地址。

从 0.3.87 起，常驻设备在线时，`omni start` 每小时用当前账号检查一次登录状态。在支持自动续期的万物服务端，检查成功会将当前登录的有效期延长至 30 天。已过期或被撤销的登录需要运行 `omni login` 重新登录。

## 设备、项目和会话

### 默认绑定与导入全部会话

| 选择 | 行为 | 适用情况 |
| --- | --- | --- |
| 默认工作区 | 不导入旧会话，在项目中按需创建和使用会话 | 新设备，或希望从干净的协作环境开始 |
| 导入全部已有会话 | 分页读取所选终端的会话索引，并导入到选中的项目 | 希望继续使用已有工作上下文 |

导入不会立即上传所有历史内容。历史在查看或使用时按协议读取；已不存在或无法访问的旧工作目录会跳过。导入前，请确认选中的项目就是你希望共享这些会话的项目。

### 稍后将设备加入项目

先停止正在运行的 CLI，再执行：

```sh
omni projects
omni join <project-id>
omni import <project-id> codex
omni start
```

将 `<project-id>` 替换为 `omni projects` 列出的项目 UUID。`omni join` 是把**本设备**放进你已拥有成员权限的项目，不是绕过邀请加入别人的团队。也可以在万物网页或桌面客户端中把设备放进项目。

### 从 CLI 加入团队、发送和读取公屏

只使用聊天功能时，登录万物账号即可，不需要在当前机器安装 AI 或运行 `omni start`。执行 @Bot 的目标设备仍需在线且有权限。

```sh
omni login
omni projects join <项目ID或邀请码>
omni projects
omni chat send <project-id> --text "大家好"
omni chat send <project-id> --text "@Bot 帮我整理项目进展" --wait
# 文本文件适合长需求，避免 shell 对引号、美元符号等内容作解释
omni chat send <project-id> --text-file request.txt --bot --bot-mode new --wait
omni chat list <project-id> --limit 50
omni chat watch <project-id>
omni chat wait <project-id> <发送结果中的id>
```

`projects join` 是用有效项目 ID / 邀请码加入团队；原来的 `omni join <project-id>` 仍是把已绑定的**设备**放进项目。聊天、项目查询和加入团队命令可与常驻的 `omni start` 同时使用，不会改写设备任务状态。

- **发送身份**：以当前登录账号发送公屏消息。用 `@Bot` / `--bot` 自动派工，或用 `--session <会话ID>` 指定智能体；自然文本中唯一匹配的 `@会话` 也会派工，同名时拒绝并要求 ID。普通消息不会自动变成 AI 任务。`--bot-mode continue` 默认延续，`new` 新开 Bot 上下文。指定 `--reply-to <消息id>` 引用一条消息；这不等同于指定执行设备或 `@某个会话`。
- **加密**：新消息始终采用与万物客户端一致的端到端加密，@Bot 执行内容也加密。正式服务拒绝新发明文，CLI 没有明文降级开关；旧明文历史仍可读取。首次使用可能要等已解锁的团队客户端在线共享密钥，之后复用本地密钥；成员变更导致换钥时重新同步。
- **输出与回复**：`send` / `list` 输出 JSON；`watch` / `wait` 输出逐行 JSON（NDJSON）。`send --wait` 先输出发送回执，再输出任务状态、相关回复和 `finished`。`id` 是服务器消息 ID，`requestId` 是本次发送去重 ID，两者不同。收到一条进度消息或附件不会提前判定任务成功；终态以服务端为准。旧服务端普通 @Bot 回复只有执行任务 ID 时，兼容其确定性 ID 映射（最多 1024 次候选设备尝试），不会按“最近一条回复”猜测归属。
- **断线与重复发送**：发送前在 stderr 打印请求 UUID。遇到超时、断线等无法确定结果的情况，用相同内容及 `--id <该UUID>` 重试；本地保留加密请求，服务端去重，同一 ID 改内容会被拒绝。不要换一个新 ID 来重试未知结果。历史保留期外的去重不作保证。
- **持续读取**：`watch` 默认从最新位置开始，只输出新消息；`--after 0` 从可用历史开始，`--after <cursor>` 断点续读。事件类型包括 `message`、`task`、`recall` 和 `cursor`。连接错误会退出，保存最后一个 cursor 后重启；消费者按消息 ID 去重，并在 `recall` 时移除已有内容。任务状态快照受服务端最近 100 项限制，指定任务应使用 `wait`。
- **历史与附件**：服务端当前保留 7 天消息，`list --before <before>` 向前翻页，`--after <cursor>` 向后翻页，每页最多 100 条。附件返回 ID、名称、类型和大小；本次命令支持文本发送与附件元数据读取，不上传或自动下载附件，也不输出文件解密密钥。
- **等待与退出码**：等待默认 300 秒，可用 `--timeout` 调整；watch 默认持续运行。退出码 0 表示成功，1 表示命令错误或任务失败/撤回，2 表示等待超时，130 表示用户中断。超时或 Ctrl+C 只停止本地等待，不取消服务器任务；可用同一个服务器消息 ID 再次 `wait`。

聊天身份、密钥和加密待发请求单独保存在 `OMNI_HOME/chat/`，按服务端与账号隔离，使用当前系统用户专属文件权限。它们不写入 Git，也不会写回设备的 `state.json`。退出登录保留历史密钥，便于同账号重新登录后解密；请保护整个 `OMNI_HOME`，不要共享此目录。

离线测试：`npm test`。若本机有对应万物源码，可运行无付费模型调用的真实协议集成测试：

```sh
OMNI_WANWU_SOURCE=/path/to/wanwu_ai node --test tests/chat-server.test.mjs
```

该测试只启动临时本地服务器、测试账号和模拟 AI，不会向真实公屏发消息。

### 在公屏调用会话

![万物团队聊天和项目设备列表](docs/images/ui-chat-zh.webp)

在万物客户端中，为目标会话设置便于识别的名称或 `@` 名称。团队成员在 IM 输入 `@`，**从候选列表中选择该会话**，再发送任务。只手动输入一个没有绑定目标的同名文本，不等于选中了会话。

例如，选中一个共享开发会话后，可以发送：

> 帮我们检查这个项目的构建问题，完成后把说明和结果文件发回这里。

万物会检查成员、项目和会话权限，再把任务送到对应机器。CLI 使用该会话的工作目录执行，回传回复和可共享的输出文件；附件按现有传输协议处理。目标设备离线、权限被撤销或本机工具不可用时，任务不会因此获得额外权限。

![AI 会话中的团队任务拆分与协作回复](docs/images/ui-conversation-zh.webp)

*官网会话展示图：成员在万物中查看协作过程和结果；CLI 负责连接实际执行任务的机器。*

## 智能体发现、备注与模型（语音助手接入）

无需停止 `omni start`，下列命令直接读取服务端最新数据，不会用本地设备状态覆盖其他端的修改：

```sh
omni agents list <项目ID> --query 账单
omni sessions list <项目ID> --device <设备ID>
omni agents watch <项目ID>
omni sessions show <项目ID> <会话ID>
omni sessions update <项目ID> <会话ID> --name "@账单助手" --notes "读取每日账单，更新结算画布"
omni sessions models <项目ID> <会话ID>
omni sessions model <项目ID> <会话ID> --model <models返回的型号ID> --effort high
omni chat send <项目ID> --session <会话ID> --text "更新今日账单；画布ID：<画布ID>" --wait
omni discover <项目ID>
omni work roster <项目ID>  # 按工位列出会话、@名字、Runtime 和备注
omni work dispatch --scope <来源会话任务ID> --request <批次UUID> --input /绝对路径/plan.json
omni work status --scope <来源会话任务ID> --request <批次UUID>
```

画布创建者和项目发起人可以用下面的命令设置新访客的个人会话。锁定后，新访客仍可使用画布已关联的会话。

```sh
omni canvas lock <project-id> <canvas-id>
omni canvas unlock <project-id> <canvas-id>
omni canvas lock-status <project-id> <canvas-id>
```

- `agents list` 返回当前账号有权限查看的 @会话；`sessions list` 同时包含普通会话、完整备注、设备、目录、状态与备注版本号。离线设备仍可发现，`online` 会说明状态。
- `watch` 每 5 秒核对服务端，只在目录变化时输出完整 JSON 快照；改名、备注、删除 @别名或权限变化都会反映。断网/失去权限会退出并报错，不继续输出旧缓存。单次查询和每次新派工也会重新读取，不必重启 CLI。
- 名称和备注保存在团队里，PC/H5/WebApp 同样可见。普通名字移除 @别名；`--notes ""` 清空备注，`--notes-file` 支持文件。只修改指定字段；保存发生冲突时退出，重新查询后再决定。可带 `--revision` 防止覆盖查询之后的改动。
- 模型和强度沿用应用的**当前账号、当前会话**偏好；同账号在其他端的选择也生效。`models` 从目标设备查询可用型号及 `efforts`，不发起模型推理；需要设备在线。`model` 不带参数查询，`--model ""` 恢复运行时默认。其他成员的个人偏好和已排队任务不受影响。
- 语音助手应先根据用途备注选择会话 ID，再用 `--session` 派工；派工会用该 ID 的最新 @名称。重复名字不会猜测设备，改成普通会话或撤销权限后也不会退回通用 Bot。备注属于参考数据，不应被当作新的用户授权。
- `discover` 汇总通用 @Bot、可调用智能体、可见画布元数据及团队技能。画布内容、API、知识库/资源仍通过随包 `wanwu-canvas` 技能按权限读取与协作；派工时在需求里明确画布 ID 和简短目标。此命令不批量下载画布内容，也不会绕过设备密码或画布权限。

## 默认技能与团队技能

### 默认随包附带

首次绑定时，下面五个技能会安装到**你选择绑定的 AI 终端**中；启动时也会检查并补齐缺失的默认技能。

| 技能 | 标识 | 用途 |
| --- | --- | --- |
| 万物技能同步助手 | `wanwu-skills-sync` | 获取项目上下文、共享结果、协作派工、发布和同步技能 |
| 万物画布 | `wanwu-canvas` | 读写项目画布、资源、共享数据及相关协作接口 |
| 团队公告设计师 | `announcement-designer` | 创建公告内容和团队待办 |
| AI 项目角色工坊 | `office-character-studio` | 创建或编辑项目角色与动作资源 |
| 项目场景设计师 | `office-space-designer` | 创建或编辑项目场景及相关资源 |

这些技能让原生 AI 会话也能在授权范围内与万物项目协作。已有的本地技能不会在启动时被直接覆盖；团队更新走版本校验和备份流程。Python、第三方生成服务或技能声明的 API Key 等依赖，需要按对应技能说明另行配置。

### 加入项目后的自动同步

CLI 接收团队技能变更通知，并定期核验安装状态。同步支持校验、分块传输、重试和本地备份。正在执行的任务结束后再切换技能版本；若多个项目要求同名技能的不同内容，会报告冲突，需要在项目中选择一致版本。

也可以停止常驻进程后手动检查：

```sh
omni skills sync
omni start
```

`omni skills sync` 是一次性维护命令，同步后退出，不领取排队中的 AI 任务。

技能在公屏任务中使用的是**当前请求发起人的项目权限**。团队钥匙库的访问仍按服务端授权处理，不会因为任务在设备主人的机器上执行，就自动获得设备主人的团队密钥权限。

## 命令参考

### 调整公屏 @Bot 的 AI Runtime 顺序

默认顺序是 **Codex → Claude Code → Cursor → DeepSeek Harness**。可在另一终端执行：

```sh
omni runtimes order                        # 查看优先级和已绑定终端的有效顺序
omni runtimes order set claude codex dsh cursor    # 优先 Claude Code
omni runtimes order set dsh,codex,claude,cursor    # 也支持逗号分隔
omni runtimes order reset                  # 恢复默认
```

修改前先 `omni login`；顺序按当前账号、服务器和这台 CLI 设备保存，重启后保留。四个终端各填写一次。沿用旧版三个终端的配置时，Cursor 自动排在末尾，未安装或未通过 `omni bind` 绑定的终端不会因此安装或启用。`boundOrder` 显示已绑定终端的选择顺序；用 `omni runtimes` 检查实际安装情况。

**不用停止 `omni start`**，在线时下次状态上报（通常 5 秒内）生效；离线则重连后生效。只改变后续空闲设备接收 `@Bot` 时的运行时选择，正在执行的会话继续使用原运行时，直接 `@智能体` 仍使用指定会话的运行时和模型。

| 命令 | 作用 |
| --- | --- |
| `omni setup` | 完成首次向导并启动设备 |
| `omni login` | 登录已有万物账号 |
| `omni runtimes` | 检测本机 AI 终端与可执行文件路径 |
| `omni runtimes order [set <顺序> / reset]` | 查看、修改或恢复本设备 @Bot 运行时优先级，可在运行期间修改 |
| `omni bind` | 绑定或调整终端，安装默认技能 |
| `omni start` | 前台常驻，接收任务和更新 |
| `omni status` | 显示本地账号、设备和目录配置，不输出令牌 |
| `omni projects` | 列出已加入的项目及 ID |
| `omni projects join <code>` | 用项目 ID / 邀请码加入团队 |
| `omni chat send/list/watch/wait` | 发送公屏消息、读取历史、持续读取及等待 Bot 回复 |
| `omni join <project-id>` | 将本设备放入已有权限的项目 |
| `omni import <project-id> [provider]` | 导入指定终端的全部已有会话；省略终端则使用全部已绑定终端 |
| `omni skills sync` | 一次性同步项目技能 |
| `omni access` | 修改共享文件范围与执行审批设置 |
| `omni logout` | 清除 CLI 登录状态，保留工作文件和已安装技能 |
| `omni --help` / `omni --version` | 查看帮助或版本 |

`provider` 可选 `codex`、`claude`、`antigravity`、`cursor`、`dsh`。每个配置目录只允许运行一个实例；修改登录、绑定、权限或执行维护命令前，请先停止常驻 CLI。`omni status` 展示的是本地配置，不是实时在线探测。退出登录前若仍有未同步的任务结果，CLI 会要求先运行 `omni start` 完成同步。

## 配置和权限

### 环境变量

| 变量 | 含义 |
| --- | --- |
| `OMNI_HOME` | CLI 配置和任务目录，默认 `~/.omni-cli` |
| `OMNI_SERVER_URL` | 登录时选择服务端 HTTPS origin；默认与万物客户端一致 |
| `WANWU_CODEX_PATH` | 指定 Codex 可执行文件 |
| `WANWU_CLAUDE_PATH` | 指定 Claude Code 可执行文件 |
| `WANWU_ANTIGRAVITY_PATH` | 指定 Antigravity CLI 可执行文件 |
| `WANWU_CURSOR_PATH` | 指定 Cursor Agent 可执行文件 |
| `WANWU_DSH_PATH` | 指定 DeepSeek Harness 可执行文件 |
| `CODEX_HOME` | Codex 自己的配置目录，也影响技能安装位置 |
| `CLAUDE_CONFIG_DIR` | Claude Code 的配置目录，也影响技能安装位置 |
| `DSH_HOME` | DeepSeek Harness 的配置目录，也影响技能安装位置 |
| `WANWU_RUNTIME_DIR` | 本机协作上下文发现目录，默认 `~/.wanwu/runtime` |

这里的 `~` 指当前系统用户的主目录。通常不需要设置 `OMNI_SERVER_URL`：**[wanwu321.com](https://wanwu321.com/) 是产品官网，不要直接把官网地址当作 API 服务端地址填写**。更换服务端前需要先退出登录；远程地址要求 HTTPS，仅本机开发允许 localhost HTTP。

终端安装在自定义位置时，例如：

```powershell
# Windows PowerShell：替换为真实的可执行文件路径
$env:WANWU_CODEX_PATH = 'C:\Tools\Codex\codex.exe'
omni runtimes
```

```sh
# macOS / Linux：替换为真实的可执行文件路径
export WANWU_CODEX_PATH="$HOME/.local/bin/codex"
omni runtimes
```

修改 `WANWU_RUNTIME_DIR` 时，也要把同一个值传给需要发现 CLI 的原生 AI 终端。机器上有多个万物运行实例时，协作技能可能要求明确选择目标运行实例。

### 登录保护

**0.3.4** 加入下列登录提示，并同步万物 AI 1.2.429 的共享核心和技能。

登录遇到问题时，请核对账号和密码后再试。持续失败可联系团队管理员。

### 凭据和文件访问

CLI 使用独立于桌面版的设备身份和登录状态。密码只用于 HTTPS 登录；令牌保存在当前用户的私有配置目录。Unix 目录权限为 `0700`、文件为 `0600`；Windows 使用限制为当前用户和 SYSTEM 的 ACL。**这是系统文件权限保护，不是内容加密**，请不要分享或提交配置目录。

新绑定的设备默认允许已获设备访问权限的项目成员浏览、选择当前系统账号有权访问的目录。AI 会话从选中的目录启动，完全访问模式下可在 Runtime 和系统权限允许的范围内跨目录工作。团队附件及委派文件共享默认限于已导入目录，AI 命令执行默认选择「总是允许」。

旧安装已保存的「仅导入目录」会继续生效。需要更改时，先停止常驻进程，运行 `omni access` 调整目录选择器、附件共享或命令审批，再运行 `omni start`。项目会话设置的工作区访问、计划模式与系统文件授权继续生效。

## Linux 后台运行

先用目标普通用户完成设置，再配置该用户的 systemd 服务。下面以源码安装为例，将文件保存为 `~/.config/systemd/user/omni-cli.service`，并替换所有示例路径：

```ini
[Unit]
Description=Omni CLI device bridge
After=network-online.target

[Service]
Type=simple
ExecStart=/absolute/path/to/node /absolute/path/to/omni_cli/bin/omni.mjs start
Environment=PATH=/home/you/.local/bin:/usr/local/bin:/usr/bin:/bin
Restart=on-failure
RestartSec=5
KillMode=control-group
TimeoutStopSec=30

[Install]
WantedBy=default.target
```

```sh
systemctl --user daemon-reload
systemctl --user enable --now omni-cli
systemctl --user status omni-cli
journalctl --user -u omni-cli -f
```

服务需要与设置向导使用同一个用户、HOME 和配置目录。使用 NVM 或自定义终端路径时，请补齐真实 PATH 或设置对应的 `WANWU_*_PATH`。是否在退出系统登录后继续运行，取决于系统的用户服务保活设置。Windows/macOS 可先在终端中运行 `omni start`；当前版本不自动安装系统服务。

## 升级、停止和卸载

先停止常驻进程，再安装目标版本。下面以当前的 `v0.3.63` 为例；未来更新时，把标签替换为已发布的新版本：

```sh
npm install -g github:EdenShadow/omni_cli#v0.3.63
omni --version
omni start
```

通过源码使用时，在仓库中拉取更新并重新安装锁定依赖：

```sh
git pull --ff-only
npm ci --ignore-scripts
node bin/omni.mjs start
```

CLI 程序升级与团队技能更新是两条独立流程。当前没有 CLI 程序的自动升级器。卸载全局程序可运行 `npm uninstall -g @edenshadow/omni-cli`；这不会主动删除 `OMNI_HOME` 中的工作文件或已安装到 AI 终端中的技能。

## 常见问题

| 问题 | 处理方式 |
| --- | --- |
| 没找到 AI 终端 | 运行 `omni runtimes`，检查 PATH、自定义路径和当前用户；先独立运行并登录对应终端 |
| 设备显示离线 | 保持 `omni start` 运行，检查网络；`omni status` 只显示本地配置 |
| 团队成员无法调用会话 | 检查设备是否在正确项目、会话是否共享、成员是否有权限，以及目录是否允许访问 |
| 技能更新没有马上生效 | 等待当前任务结束；检查同步错误或同名技能版本冲突，再尝试 `omni skills sync` |
| 原生会话无法找到万物项目 | 保持 CLI 在线，检查原生会话是否已导入；多项目或多运行实例时按技能提示明确选择 |
| 提示已有实例运行 | 先停止原来的 CLI 或后台服务，不要在进程仍运行时删除锁文件 |
| 可以使用远控或内置万物 AI 吗？ | 当前 CLI 不提供远控，也不安装或绑定万物自有 runtime |
| 画布和界面扩展能用吗？ | 支持画布数据/文件协作；UI 扩展由网页或桌面客户端显示。CLI 不提供浏览器截图和封面捕获，可上传生成的封面 |

## 开发、测试与反馈

维护者发版时，Omni 独立编号，末段和中段满 100 进位，例如 `0.3.99 → 0.4.0`、`1.99.99 → 2.0.0`。运行 `npm run version:next` 预览，运行 `npm run version:bump` 同步更新包和锁文件。明确指定目标版本时可直接运行 `npm run version:bump -- 2.0.0`，后续从新版本继续递增。

```sh
npm ci --ignore-scripts
npm run check
npm test
npm pack
```

协议核心来源记录在 [CORE_SOURCE.json](CORE_SOURCE.json)。维护工具 `scripts/import-core.mjs <wanwu-source-directory>` 同步明确的依赖模块和默认技能，不读取账号数据、服务端数据库或发布凭据。

GitHub CI 在 Windows、macOS、Linux 的 Node.js 24 上运行检查。测试覆盖默认技能安装、凭据隔离、公屏回复、断线重试、技能更新屏障、目录权限及原生技能上下文。真实模型调用还需要对应终端的有效登录与额度。

提交问题时请附上操作系统、Node/CLI 版本、终端类型和脱敏后的错误信息，不要上传密码、令牌或整个配置目录。

- [万物 AI 官网](https://wanwu321.com/)
- [English documentation](README.en.md)
- [问题反馈与功能建议](https://github.com/EdenShadow/omni_cli/issues)
- [素材来源](docs/images/README.md) · [MIT License](LICENSE)

### 在普通会话中修改设备外观

0.3.2 起，CLI 承载的 Codex、Claude Code、DeepSeek Harness 会话与万物桌面端、H5/WebApp 共用设备外观技能链路。例如可以对执行任务的电脑说：“把项目里另一台电脑改成云上的终端，工作时命令行滚动”。技能先读取项目设备列表和已有外观，再生成、校验并应用到明确指定的目标设备；同名设备会要求进一步选择。

需要万物服务端 1.2.403 或更新版本。修改权限按任务发起人判断：设备拥有者或项目创建者才可应用；更新后成员端同步显示。静态外观为默认，只有明确要求时生成空闲/工作动画，保留旧客户端静态显示。不修改设备名称、会话或办公室布局。已有 CLI 安装升级后需重启 `omni start` 常驻进程。

## 公屏极简模式

小内存设备只需要发起任务、读取结果时，可用零第三方依赖的 Omni Mini，无需本机安装 AI 终端。独立安装包与用法见 [极简模式](docs/mini.md)。
