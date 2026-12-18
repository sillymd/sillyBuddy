# SillyWorkbuddy

把 WorkBuddy 旧账号的本地任务数据安全迁移到当前登录账号的桌面工具，并提供引导式账号切换、迁移校验与备份恢复。用 Rust + Tauri v2 编写，同时支持 Windows 与 macOS。

> 非官方工具，与 WorkBuddy 官方无任何关联。本工具**从不读取、修改或保存工作账号的登录凭证**，也不会自动切换账号。

## 功能

应用共四个页面，所有账号信息都在运行时从本机数据目录扫描得出，不内置任何 uid、昵称或本机路径：

| 页面 | 作用 |
| --- | --- |
| **数据迁移** | 四步向导：扫描账号 → 选择源/目标账号 → 预览影响与风险 → 二次确认后执行。执行前自动备份，执行后展示行数、文件动作与警告。 |
| **账号与切换** | 展示自动检测到的当前登录账号（昵称、短 uid、快照时间）与 WorkBuddy 运行状态；「引导式账号切换」只读监听账号快照，在你于 WorkBuddy 内手动切换账号后提示并预选迁移目标。 |
| **迁移校验** | 对上次迁移做 8 项检查：旧账号本地会话归零、新账号接管计数、云会话保留说明、预期/非预期残留、数据库 `quick_check`、侧栏快照、到期自动化提醒、个人目录；可复制报告。 |
| **备份与恢复** | 列出每次迁移/恢复前的备份；选择备份恢复数据库与个人目录（恢复前再自动做一份安全备份），或按页面提示手工回滚。 |

### 迁移语义

- **只迁移本地会话**：`sessions.transport = 'local'` 的行改归新账号；云会话仍留在旧账号，并在预览与结果中明确报告。
- **整迁归属数据**：`spaces.user_id`、`automations.owner_user_id`、`automation_delivery_outbox.owner_user_id`，以及旧账号本地会话的 `session_model_switch_events`。
- **个人目录合并**：`user-<uid>-personal/` 与 `storage/user-<uid>-personal/` 复制到新账号；目标已有同名文件时，`skill-picker.json` / `conversations.json` 做并集合并，其余保留目标版本并把旧文件存为 `<文件名>.from-old-<uid前8位><扩展名>` 旁注文件。
- **安全护栏**：
  - 执行前检测 WorkBuddy 主程序是否在运行（`WorkBuddy-app.exe` 等；排除更新服务、远程服务与本应用自身），运行中则拒绝写入。
  - 计划指纹（数据库大小/修改时间 + 旧/新账号计数）在真正写入前复核，期间数据有变化则要求重新预览。
  - 数据库变更在单个 `BEGIN IMMEDIATE` 事务内完成，并断言行数与预览一致；任一步失败整体回滚。
  - 每次迁移/恢复前自动创建 `backup-migrate-<时间>/` 或 `backup-prerestore-<时间>/` 备份。
  - 关闭窗口时若有操作进行中会阻止关闭；单实例运行，防止两个窗口同时写库。

## 安全边界

- **绝不触碰登录信息**：不读取也不写入 auth/token/keyblob、DPAPI 数据或 Chromium 会话文件。
- **只读快照**：仅读取 `storage/skeleton/account-snapshot.json` 中的 `primary.uid` / `primary.nickname` / `primary.savedAt` 用于识别当前账号和检测切换；读不到时回退为「最近活动最高的账号」并明确标注为推断。
- **引导式切换**：切换到新账号始终由你在 WorkBuddy 内手动完成，本工具不做任何自动登录、代填或凭据操作。
- **默认不写真实目录**：应用启动时只做只读扫描；只有在你完成预览并二次确认后才写入数据目录，且写入前强制备份。
- **无隐私数据入库**：仓库、测试与文档中不含任何真实账号数据；测试使用临时目录中合成的假 uid。

## 数据目录自动发现

按顺序查找，取第一个包含 `workbuddy.db` 的目录：

1. 环境变量 `WORKBUDDY_DIR`（设置后优先使用）
2. `~/.workbuddy`
3. Windows：`%APPDATA%\WorkBuddy`、`%APPDATA%\CodeBuddyExtension`、`%LOCALAPPDATA%\WorkBuddy`、`%LOCALAPPDATA%\CodeBuddyExtension`
4. macOS：`~/Library/Application Support/WorkBuddy`、`~/Library/Application Support/CodeBuddyExtension`

未自动找到或想操作副本时，可在界面中手动选择数据目录（选择会保存在本机 localStorage，可随时更改）。

## 构建与运行

环境要求：

- Rust stable（edition 2021），Cargo
- Windows 10/11 需要系统自带的 WebView2 Runtime
- macOS 10.15+
- 无需 Node.js：前端是 `ui/` 下的静态 HTML/CSS/JS，直接嵌入可执行文件

```bash
# 在 SillyWorkbuddy 目录下

# 1. 运行核心测试（纯逻辑，不需要 GUI 与真实数据）
cargo test -p sillyworkbuddy-core

# 2. 构建并运行调试版
cargo build -p sillyworkbuddy
cargo run -p sillyworkbuddy

# 3. 质量门（与 CI 一致）
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
```

注意：`src-tauri/tauri.conf.json` 使用静态 `frontendDist: "../ui"`，修改 `ui/` 下任何文件后需要重新 `cargo build -p sillyworkbuddy` 才会生效。

图标已随仓库提交（`src-tauri/icons/`、`assets/icon.png`、`ui/assets/logo.png`）。如需重新生成：`python scripts/make_icons.py`（需要 Pillow），或安装 Tauri CLI 后运行 `cargo tauri icon assets/icon.png`。

## 打包与安装包

先安装 Tauri v2 CLI（本仓库未依赖 `tauri-cli` 作为 cargo 依赖）：

```bash
cargo install tauri-cli --version "^2"
```

然后在 `SillyWorkbuddy` 目录执行：

```bash
cargo tauri build
```

- **Windows**（配置见 `src-tauri/tauri.windows.conf.json`）：产出 NSIS 安装包 `target/release/bundle/nsis/SillyWorkbuddy_<version>_x64-setup.exe`（按当前用户安装，无需管理员权限）与 MSI `target/release/bundle/msi/SillyWorkbuddy_<version>_x64_en-US.msi`。
- **macOS**（配置见 `src-tauri/tauri.macos.conf.json`）：仅在 macOS 上构建，产出 `target/release/bundle/macos/SillyWorkbuddy.app` 与 `target/release/bundle/dmg/SillyWorkbuddy_<version>_<arch>.dmg`，最低系统版本 10.15。

**关于未签名构建**：默认产物未做代码签名。Windows 首次运行会触发 SmartScreen 提示（“更多信息 → 仍要运行”）；macOS 首次打开会被 Gatekeeper 拦截（可在“系统设置 → 隐私与安全性”中放行，或右键打开）。正式分发时可在本地或 CI 中通过环境变量提供 Tauri 的 Windows 证书（`TAURI_SIGNING_PRIVATE_KEY` 为更新签名，另需配置 `certificateThumbprint` 等）与 macOS 签名/公证凭据；签名不是构建成功的必要条件。

### CI

`.github/workflows/sillyworkbuddy.yml` 在 `windows-latest` 与 `macos-latest` 上运行 fmt / clippy / 核心测试并构建应用，随后分别打包 Windows（NSIS + MSI）与 macOS（DMG）安装包并上传为 artifacts。

该工作流假定 **`SillyWorkbuddy` 目录本身是仓库根目录**（与本仓库中各子项目自包含的组织方式一致）。如果把这个目录放在某个 monorepo 的子目录中，请把工作流移动到仓库根的 `.github/workflows/`，并为所有 `run` 步骤指定 `working-directory: SillyWorkbuddy`（artifact 路径相应改为 `SillyWorkbuddy/target/release/bundle/...`）。

## 恢复与手工回滚

优先使用「备份与恢复」页面：选择备份 → 勾选确认并输入 `RESTORE` → 恢复。

- 恢复对象：`workbuddy.db`（若备份含 `-wal` 一并还原，不还原 `-shm`）、旧/新账号的 personal 目录（默认勾选）；`settings.json` 默认不还原，可按需勾选。
- 恢复前会自动创建 `backup-prerestore-<时间>/` 安全备份，恢复后执行 `quick_check`。
- 兼容旧格式备份（仅含数据库）：会只还原本数据库并给出告警。

手工回滚步骤（不使用本应用时）：

1. 完全退出 WorkBuddy 和 SillyWorkbuddy。
2. 打开数据目录，删除 `workbuddy.db-wal` 与 `workbuddy.db-shm`（如存在）。
3. 从备份目录 `backup-migrate-<时间>/` 复制 `workbuddy.db` 到数据目录覆盖；若备份里有 `workbuddy.db-wal`，也一并复制回去。
4. 用备份中的 `user-<旧uid>-personal/`、`user-<新uid>-personal/`（以及 `storage/` 下对应目录，如存在）覆盖回数据目录中的对应位置；`settings.json` 同理（可选）。
5. 启动 WorkBuddy 检查数据。

## 测试与调试

- 核心逻辑测试：`cargo test -p sillyworkbuddy-core`，全部基于临时目录中合成的数据库与假 uid，不接触真实数据。
- 端到端检查单见 [`docs/verification.md`](docs/verification.md)（通用步骤，不含任何真实账号数据）。
- 环境变量 `WORKBUDDY_DIR`：指定数据目录（测试时指向临时副本即不会触碰真实目录）。
- 环境变量 `SILLYWORKBUDDY_TEST_PROCESSES`（**仅调试构建有效**，`cfg(debug_assertions)`，release 构建中不存在）：覆盖进程检测看到的 WorkBuddy 进程列表；设为空字符串时视为没有 WorkBuddy 在运行，用于在不关闭真实 WorkBuddy 的情况下对临时副本做端到端演练。

应用日志写入系统应用日志目录（通常 Windows 为 `%LOCALAPPDATA%\com.sillymd.sillyworkbuddy\logs`，macOS 为 `~/Library/Logs/com.sillymd.sillyworkbuddy`），同时输出到标准输出。后端的「打开路径」命令仅允许打开数据目录（含备份目录）或日志目录内的路径，其余路径一律拒绝。

## 项目结构

```
SillyWorkbuddy/
├── Cargo.toml                     # workspace：核心库 + Tauri 壳
├── crates/sillyworkbuddy-core/    # 纯 Rust 核心库（无 GUI 依赖）
│   ├── src/
│   │   ├── paths.rs               # 数据目录发现、uid 校验、路径包含判断
│   │   ├── db.rs                  # SQLite 打开/可写探测/checkpoint
│   │   ├── snapshot.rs            # 读取 account-snapshot.json（防半写重试）
│   │   ├── scan.rs                # 三源并集扫描账号、计数、推断当前账号
│   │   ├── plan.rs                # 迁移计划与指纹
│   │   ├── merge.rs               # personal 目录合并规则
│   │   ├── backup.rs              # 迁移/恢复前备份与备份列表
│   │   ├── migrate.rs             # 事务化迁移执行
│   │   ├── verify.rs              # 8 项迁移校验
│   │   ├── restore.rs             # 备份恢复（含 WAL 处理）
│   │   ├── switch.rs              # 引导式切换状态机
│   │   ├── processes.rs           # WorkBuddy 进程检测
│   │   ├── launch.rs              # 启动 WorkBuddy（Windows 注册表/路径；macOS open）
│   │   └── models.rs / error.rs / progress.rs / fsutil.rs / time.rs
│   └── tests/                     # 扫描/计划、迁移/恢复、切换/进程/启动测试
├── src-tauri/                     # Tauri v2 壳
│   ├── src/main.rs                # 插件注册、命令注册、窗口事件
│   ├── src/commands.rs            # 全部 Tauri 命令（重 IO 走 spawn_blocking）
│   ├── src/state.rs / events.rs / error.rs / dialog.rs
│   ├── tauri.conf.json            # 应用配置、窗口、CSP、打包
│   ├── tauri.windows.conf.json    # NSIS(perUser) + MSI
│   ├── tauri.macos.conf.json      # app + dmg，最低 10.15
│   ├── capabilities/default.json
│   └── icons/
├── ui/                            # 静态前端（无构建步骤）
│   ├── index.html
│   ├── js/ (tauri.js, api.js, ui.js, state.js, theme.js, app.js, views/*.js)
│   ├── styles/ (tokens.css, base.css, components.css, views.css)
│   └── assets/logo.png
├── assets/icon.png                # 1024×1024 图标源
├── scripts/make_icons.py          # 可选：代码生成全部图标
├── docs/verification.md           # 端到端检查单
└── .github/workflows/sillyworkbuddy.yml
```

## 免责声明

SillyWorkbuddy 是社区性质的本地工具，与 WorkBuddy 官方无关。它只操作本机用户数据目录中的数据库与个人文件，且每次写入前都会备份；请在操作前自行确认已退出 WorkBuddy，并在需要时保留额外的数据副本。因使用本工具造成的任何数据问题，请优先通过「备份与恢复」或上述手工步骤回滚。
