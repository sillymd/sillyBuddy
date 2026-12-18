# SillyWorkbuddy 端到端验证检查单

本文档只使用**合成的测试账号与临时数据目录**，不包含任何真实账号信息。所有检查项均为通用步骤，可以在任意一台装有 WorkBuddy 数据的 Windows / macOS 机器上重复执行。

## 0. 安全原则（每次验证都必须遵守）

- **不要**把测试指向真实数据目录（默认的 `~/.workbuddy` 等）。所有写操作（迁移、恢复）只在临时目录副本上进行。
- 演练期间可以保持真实 WorkBuddy 运行，但必须通过 `WORKBUDDY_DIR` 把应用指向临时副本；不要为了测试去结束真实的 WorkBuddy 进程。
- 不使用、不记录、不截图任何真实 uid、昵称或会话内容。测试数据统一使用 `demo-old` / `demo-new` / `demo-third` 这类假 uid 与假昵称。
- 如需用真实数据做只读冒烟（仅扫描与查看），不要点击任何执行/恢复按钮，且结束后确认真实数据目录的修改时间未变化。

## 1. 质量门（本地与 CI 一致）

在 `SillyWorkbuddy` 目录下执行，三项都必须通过：

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test -p sillyworkbuddy-core
cargo build -p sillyworkbuddy
```

预期：

- `fmt` 无输出、退出码 0。
- `clippy` 无 warning（`-D warnings` 下退出码 0）。
- 核心测试全部通过：`scan_plan_tests`、`migrate_restore_tests`、`switch_process_tests`（覆盖扫描/计划/指纹、合并规则、迁移与备份、校验、恢复与 WAL、切换状态机、进程过滤与启动路径解析）。
- 调试构建产出 `target/debug/SillyWorkbuddy(.exe)`。

## 2. 准备合成测试数据

在任意临时目录（例如系统临时目录下的 `sw-e2e/`）手工构造一个最小数据目录，或改写已有测试夹具脚本后生成：

```
<临时数据目录>/
├── workbuddy.db                          # SQLite
├── settings.json                         # 任意 JSON
├── storage/
│   ├── skeleton/
│   │   └── account-snapshot.json         # {"primary":{"uid":"demo-new","nickname":"演示账号","savedAt":1700000600000}}
│   └── user-demo-old-personal/
│       └── global/
│           ├── skill-picker.json         # 与目标有部分重叠的 JSON
│           └── conversations.json
├── user-demo-old-personal/
│   ├── MEMORY.md
│   └── notes.txt
├── user-demo-new-personal/
│   └── MEMORY.md                         # 与旧账号内容不同，用于验证冲突旁注
├── user-demo-new/
│   └── sidebar-list-snapshot.json
└── user-demo-dironly-personal/
    └── MEMORY.md                         # 仅目录存在、DB 中无记录的第三个账号
```

`workbuddy.db` 至少包含与迁移相关的表和合成行：

- `sessions`：`demo-old` 若干 `transport='local'` 行 + 若干 `transport='cloud'` 行；`demo-new` 1 行本地；`demo-third` 若干云行；`last_activity_at` / `updated_at` 覆盖秒与毫秒两种单位。
- `spaces`（`user_id`）、`automations`（`owner_user_id`，其中一条 `ACTIVE`）、`automation_delivery_outbox`（`owner_user_id`）、`session_model_switch_events`（`user_id`）。
- 诱饵表 `accounts(account_id)`：用于确认迁移不会改动该表。

启动调试版并隔离环境：

```powershell
# Windows PowerShell 示例；macOS 使用对应的 shell 语法
$env:WORKBUDDY_DIR = "<临时数据目录>"
$env:SILLYWORKBUDDY_TEST_PROCESSES = ""      # 仅调试构建有效：模拟“WorkBuddy 已退出”
& .\target\debug\SillyWorkbuddy.exe
```

> `SILLYWORKBUDDY_TEST_PROCESSES` 只在 `cfg(debug_assertions)` 构建中读取，release 构建不存在该后门；仅用于临时副本演练。针对临时副本时也可以不设置它，改用界面上“WorkBuddy 正在运行”的拒绝提示验证进程保护（见 §5）。

## 3. 核心迁移流程检查单

| # | 操作 | 预期 |
| --- | --- | --- |
| 1 | 打开应用（默认在「数据迁移」页） | 自动发现 `WORKBUDDY_DIR` 指向的目录并扫描；步骤条停在「扫描」；无控制台报错 |
| 2 | 查看账号表 | 列出 `demo-old`、`demo-new`、`demo-third`、`demo-dironly` 四个账号；`demo-new` 带「当前登录」标记，昵称来自快照；`demo-dironly` 来自目录扫描；计数来自数据库 |
| 3 | 检查默认选择 | 目标自动选中当前登录账号 `demo-new`；源自动选中非目标中可迁移行最多的账号；可手动更改 |
| 4 | 选择源 = 目标 | 目标卡禁用并说明原因；无法生成预览 |
| 5 | 选择源 `demo-old`、目标 `demo-new`，点击生成预览 | 预览显示本地会话、空间、自动化、发件箱等计数与文件动作（复制/合并/冲突旁注）；出现风险提示（云会话留在旧账号、活跃自动化提醒）；此时数据目录不应有任何变化 |
| 6 | 不勾选两个确认项 | 「确认并开始迁移」按钮保持禁用 |
| 7 | 勾选两项后点击，弹出确认模态 | 模态列出源/目标与影响摘要；点取消不产生任何写入 |
| 8 | 确认执行 | 先创建 `backup-migrate-<时间>/`；进度出现阶段文案与百分比；最终显示结果：备份路径、数据库行数、文件动作、警告 |
| 9 | 检查备份目录 | 备份中含 `workbuddy.db`（及迁移时的 `-wal`/`-shm`，如有）、`settings.json`、双账号 personal 目录、`affected_rows.json` |
| 10 | 检查结果数据 | 旧账号 `transport='local'` 会话为 0；云会话仍在旧账号；空间/自动化/发件箱归属改为新账号；`accounts(account_id)` 未被修改 |
| 11 | 检查 personal 目录 | 目标缺失文件被复制；相同内容跳过；`skill-picker.json`/`conversations.json` 并集合并；冲突文件在目标侧生成 `<文件名>.from-old-<旧uid前8位><扩展名>` 旁注文件 |
| 12 | 点击「前往校验」 | 自动带入源/目标；8 项检查（`old_local_zero`、`new_took_over`、`cloud_retained`、`leftover`、`quick_check`、`sidebar`、`automations`、`personal`）全部展示，无失败项；有警告项时摘要为「有 N 项需要人工确认」 |
| 13 | 在「迁移校验」页点击「复制报告」 | 剪贴板得到纯文本报告 |
| 14 | 进入「备份与恢复」页 | 列表按时间倒序显示 `backup-migrate-*`，含类型、源→目标、大小、WAL 标记；提供恢复按钮与手动恢复指引 |

### 恢复流程

| # | 操作 | 预期 |
| --- | --- | --- |
| 15 | 在某个备份上点击恢复 | 弹出恢复确认模态；「恢复备份」按钮初始禁用 |
| 16 | 只输入 `RESTORE` 不勾选，或只勾选不输入 | 按钮仍禁用；输入 `RESTORE` 且勾选确认后按钮启用 |
| 17 | 观察选项 | 「恢复个人目录」默认勾选；「恢复 settings.json」默认不勾选（备份不含 settings 时禁用） |
| 18 | 确认恢复 | 先生成 `backup-prerestore-<时间>/`；进度阶段更新；结果显示恢复成功与 pre-restore 备份路径 |
| 19 | 验证恢复结果 | 归属数据回到迁移前（旧账号本地会话、空间、自动化等）；personal 目录恢复；若备份无 WAL，结果中出现“不含 WAL（数据已合并进主数据库）”的提示（属正常）；`quick_check` 通过 |
| 20 | 返回备份列表 | 同时出现 `backup-prerestore-*`（恢复前备份）与 `backup-migrate-*` 两条记录 |

### 异常路径

| # | 场景 | 预期 |
| --- | --- | --- |
| 21 | 生成预览后，用外部工具修改 `workbuddy.db`（如插入一行），再确认迁移 | 执行被拒绝，提示计划已变化（`PLAN_CHANGED`），要求重新扫描预览；无部分写入 |
| 22 | 恢复时选择一个不在数据目录下的目录，或伪造备份名 | 被拒绝（`REFUSED`） |
| 23 | 扫描时把 `WORKBUDDY_DIR` 指向不存在的目录或没有 `workbuddy.db` 的目录 | 显示错误/空态并提供「选择数据目录」「重新扫描」等下一步动作 |
| 24 | 删除 `account-snapshot.json` 后重新扫描 | 不再标记「当前登录」，改为按最近活动时间推断并带「推断」标记与提示 |
| 25 | 选择一个空数据目录（有 `workbuddy.db` 但无账号数据） | 显示空态插画与提示，不崩溃、不出现无意义的 0 值表格 |
| 26 | 执行迁移/恢复过程中尝试关闭窗口 | 关闭被阻止，界面提示当前有操作进行中 |
| 27 | 操作进行中尝试再次启动应用 | 单实例插件唤起已有窗口，不出现第二个写入实例 |

## 4. 引导式账号切换检查单

在「账号与切换」页，使用临时数据目录进行：

| # | 操作 | 预期 |
| --- | --- | --- |
| 1 | 打开页面 | 「当前账号」卡展示运行时检测到的昵称/短 uid/快照时间；未运行 WorkBuddy 时运行状态为未运行；固定显示「只读检测，不改动登录信息」说明；账号列表列出全部扫描账号 |
| 2 | 点击「开始检测切换」 | 状态变为等待中（`waiting`）；按钮变为「停止检测」；页面说明只观察 `account-snapshot.json` 中的账号 ID |
| 3 | 把临时目录的 `account-snapshot.json` 改为不存在的 uid（或删除），保持至少两次轮询 | 进入「已退出登录」（`signedOut`），随后恢复则回到等待中 |
| 4 | 把快照 `primary.uid` 改为 `demo-old`，`nickname` 改为新假昵称 | 状态变为「检测到账号已切换」（`changed`），显示旧→新账号；出现「去迁移这个账号的数据」与「刷新账号列表」 |
| 5 | 点击「去迁移这个账号的数据」 | 切到「数据迁移」页，目标预选 `demo-old`，源自动选为原账号（`demo-new`）；若源与目标相同则目标禁用并提示 |
| 6 | 重新开始检测后，把快照改回检测开始时的同一 uid | 状态为「仍是原账号」（`sameAccountReturned`），提供「重新开始检测」 |
| 7 | 检测中点击「停止检测」 | 状态变为「已停止检测」（`cancelled`），提供重新开始 |
| 8 | 检测开始后不修改快照，等待超过 5 分钟 | 状态变为超时（`timeout`），检测自动结束，可重新开始 |
| 9 | 当前账号卡点击「启动 WorkBuddy」 | 按平台自动探测安装位置并启动；探测失败时给出通用指引，不弹出异常；不会结束任何正在运行的 WorkBuddy 进程 |
| 10 | 切换数据目录 | 正在进行的检测被取消并重置页面 |

## 5. 进程保护与路径限制

| # | 场景 | 预期 |
| --- | --- | --- |
| 1 | 不设置 `SILLYWORKBUDDY_TEST_PROCESSES` 且 WorkBuddy 主程序在运行 | 执行迁移/恢复前被拒绝，提示先完全退出 WorkBuddy（含托盘）；数据目录零写入 |
| 2 | 仅有更新服务、远程服务或 `SillyWorkbuddy` 自身在运行 | 不被判定为 WorkBuddy 主程序在运行（进程过滤器排除 update / remote service / sillyworkbuddy） |
| 3 | 调用打开路径时传入数据目录/日志目录之外的路径 | 被拒绝并提示只允许打开数据目录、备份目录或日志目录内的路径 |

## 6. UI 与可访问性检查单

- **主题**：浅色 / 深色 / 跟随系统三种模式切换正常；刷新后保持（`localStorage.sw.theme`）；四种页面在两种主题下文字对比清晰、无不可读状态。
- **窗口尺寸**：
  - 1120×780（默认）：左导航 232px 正常展示；
  - 960×640（最小）：页面不破版、表格可横向滚动、顶部操作按钮不重叠；
  - <980px：左栏收为图标栏（含 tooltip）；<760px：切为顶部标签栏。
- **加载与空/错状态**：每个列表与页面具备骨架/空态/错误态；空态有插画、说明与下一步按钮。
- **组件状态**：按钮 默认/hover/active/disabled/loading/focus-visible 均可见；进度面板有阶段文案、百分比、可折叠日志与 `aria-live` 播报。
- **模态**：焦点圈定在模态内、Esc 关闭、点击遮罩行为符合预期；危险操作按钮为描边红样式。
- **键盘可达**：仅用 Tab / Shift+Tab / Enter / Space / Esc 可以走完 扫描 → 选择 → 预览 → 确认 → 执行 → 校验 → 备份 → 恢复 全流程。
- **减少动效**：系统开启 `prefers-reduced-motion: reduce` 时过渡与动画归零。
- **控制台与 CSP**：整个走查过程中 DevTools / CDP 控制台无报错、无 CSP 违规（无内联脚本/样式）。
- **中文文案**：无关键中文被截断；数字与单位不折行；uid 长串有 `word-break` 或短 uid 省略展示且可复制。

### 可选：CDP 自动化走查

调试构建可附加 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<端口>`（Windows）后，用任意 CDP 客户端读取页面状态与截图，驱动点击并收集 console/exception 日志。截图只保存在临时目录，**不要提交**；截图中不得出现真实账号信息。

## 7. 打包验证

- **Windows**：安装 Tauri v2 CLI（`cargo install tauri-cli --version "^2"`），执行 `cargo tauri build`。预期在 `target/release/bundle/` 下生成：
  - `nsis/SillyWorkbuddy_<version>_x64-setup.exe`（当前用户安装，不需要管理员权限）
  - `msi/SillyWorkbuddy_<version>_x64_en-US.msi`
  - 安装后程序名、开始菜单与卸载项均为 `SillyWorkbuddy`；首次运行若出现 SmartScreen 提示属于未签名构建的预期行为。
- **macOS**：在 macOS 机器或 CI 的 `macos-latest` 上执行 `cargo tauri build`，预期生成 `target/release/bundle/macos/SillyWorkbuddy.app` 与 `target/release/bundle/dmg/SillyWorkbuddy_<version>_<arch>.dmg`；最低系统版本 10.15；首次打开若被 Gatekeeper 拦截属于未签名构建的预期行为。
- **CI**：推送或发起 PR 后，`.github/workflows/sillyworkbuddy.yml` 在 Windows 与 macOS 两个平台上完成 fmt / clippy / 核心测试 / 构建，`bundle` job 上传安装包 artifacts；可在 Actions 页面下载对应平台的产物并在干净环境安装冒烟。

## 8. 验证记录模板

```
日期：
平台 / 版本：
数据来源：合成夹具（临时目录） / 只读冒烟（未修改）
质量门：fmt [ ] clippy [ ] core tests [ ] build [ ]
迁移流程 §3：通过 __ / 失败 __（备注）
恢复流程 §3：通过 __ / 失败 __（备注）
异常路径：通过 __ / 失败 __（备注）
引导式切换 §4：通过 __ / 失败 __（备注）
进程与路径保护 §5：通过 __ / 失败 __（备注）
UI 走查 §6：通过 __ / 失败 __（备注）
打包 §7：通过 __ / 失败 __（备注）
结论：
```
