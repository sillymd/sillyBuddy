use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

use sillyworkbuddy_core::progress::CancelToken;
use sillyworkbuddy_core::CoreError;

struct OperationSlot {
    id: String,
    cancel: CancelToken,
}

struct WatchSlot {
    id: u64,
    cancel: CancelToken,
}

/// 应用级运行状态：同一时间只允许一个写操作（迁移/恢复）和一个账号监听。
#[derive(Default)]
pub struct AppState {
    operation: Mutex<Option<OperationSlot>>,
    watch: Mutex<Option<WatchSlot>>,
    next_id: AtomicU64,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl AppState {
    pub fn next_op_id(&self, prefix: &str) -> String {
        let seq = self.next_id.fetch_add(1, Ordering::Relaxed);
        format!("{prefix}-{}-{seq}", sillyworkbuddy_core::time::now_ms())
    }

    pub fn is_busy(&self) -> bool {
        lock(&self.operation).is_some()
    }

    /// 开始一个写操作；已有操作进行中时拒绝。
    pub fn begin_operation(&self, id: &str) -> Result<CancelToken, CoreError> {
        let mut slot = lock(&self.operation);
        if let Some(current) = slot.as_ref() {
            return Err(CoreError::refused(format!(
                "已有操作正在进行（{}），请等待完成或取消后再试",
                current.id
            )));
        }
        let token = CancelToken::new();
        *slot = Some(OperationSlot {
            id: id.to_string(),
            cancel: token.clone(),
        });
        Ok(token)
    }

    pub fn finish_operation(&self, id: &str) {
        let mut slot = lock(&self.operation);
        if slot
            .as_ref()
            .map(|current| current.id == id)
            .unwrap_or(false)
        {
            *slot = None;
        }
    }

    pub fn cancel_operation(&self) -> bool {
        let slot = lock(&self.operation);
        match slot.as_ref() {
            Some(current) => {
                current.cancel.cancel();
                true
            }
            None => false,
        }
    }

    pub fn next_watch_id(&self) -> u64 {
        self.next_id.fetch_add(1, Ordering::Relaxed) + 1
    }

    /// 登记新的账号监听，并取消旧的监听。
    pub fn set_watch(&self, id: u64, cancel: CancelToken) {
        let mut slot = lock(&self.watch);
        if let Some(old) = slot.take() {
            old.cancel.cancel();
        }
        *slot = Some(WatchSlot { id, cancel });
    }

    pub fn cancel_watch(&self) -> bool {
        let slot = lock(&self.watch);
        match slot.as_ref() {
            Some(current) => {
                current.cancel.cancel();
                true
            }
            None => false,
        }
    }

    pub fn clear_watch(&self, id: u64) {
        let mut slot = lock(&self.watch);
        if slot
            .as_ref()
            .map(|current| current.id == id)
            .unwrap_or(false)
        {
            *slot = None;
        }
    }
}
