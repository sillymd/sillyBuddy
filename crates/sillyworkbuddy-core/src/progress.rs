use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use crate::error::{CoreError, Result};
use crate::models::MigrationProgress;

pub type ProgressSink<'a> = dyn Fn(MigrationProgress) + Send + Sync + 'a;

/// 只在 preflight / backup 等可安全中断的阶段检查。
#[derive(Debug, Clone, Default)]
pub struct CancelToken(Arc<AtomicBool>);

impl CancelToken {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn cancel(&self) {
        self.0.store(true, Ordering::SeqCst);
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }

    pub fn check(&self) -> Result<()> {
        if self.is_cancelled() {
            Err(CoreError::Cancelled)
        } else {
            Ok(())
        }
    }
}

pub fn emit(
    sink: &ProgressSink<'_>,
    operation_id: &str,
    stage: &str,
    percent: u8,
    message: impl Into<String>,
) {
    sink(MigrationProgress {
        operation_id: operation_id.to_string(),
        stage: stage.to_string(),
        percent: percent.min(100),
        message: message.into(),
    });
}
