use std::collections::BTreeSet;

/// 进程名来源，测试时可注入固定列表。
pub trait ProcessProvider {
    fn process_names(&self) -> Vec<String>;
}

pub struct SystemProcessProvider;

impl ProcessProvider for SystemProcessProvider {
    fn process_names(&self) -> Vec<String> {
        // 仅调试构建：自动化 UI 测试可注入进程列表，避免依赖（或干扰）本机正在运行的 WorkBuddy。
        // 发布构建不包含此分支。
        #[cfg(debug_assertions)]
        if let Ok(raw) = std::env::var("SILLYWORKBUDDY_TEST_PROCESSES") {
            return raw
                .split(',')
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .map(str::to_string)
                .collect();
        }
        let system = sysinfo::System::new_all();
        system
            .processes()
            .values()
            .map(|process| process.name().to_string_lossy().into_owned())
            .collect()
    }
}

/// 会占用数据库的 WorkBuddy 界面进程。远端服务与更新服务不阻塞迁移；
/// SillyWorkbuddy 自己是迁移工具，不算 WorkBuddy。
pub fn workbuddy_processes(provider: &dyn ProcessProvider) -> Vec<String> {
    let mut hits = BTreeSet::new();
    for name in provider.process_names() {
        let lower = name.to_ascii_lowercase();
        if !lower.contains("workbuddy") {
            continue;
        }
        if lower.contains("remote service") || lower.contains("update") {
            continue;
        }
        if lower.contains("sillyworkbuddy") {
            continue;
        }
        hits.insert(name);
    }
    hits.into_iter().collect()
}
