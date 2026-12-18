use serde::Serialize;
use sillyworkbuddy_core::CoreError;

/// 返回给前端的结构化错误。`code` 用于前端分流（例如 PLAN_CHANGED 需要重新预览）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CmdError {
    pub code: String,
    pub message: String,
}

impl CmdError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new("INTERNAL", message)
    }
}

impl From<CoreError> for CmdError {
    fn from(err: CoreError) -> Self {
        Self::new(err.code(), err.to_string())
    }
}

impl From<std::io::Error> for CmdError {
    fn from(err: std::io::Error) -> Self {
        Self::new("IO_ERROR", format!("文件读写失败：{err}"))
    }
}

pub type CmdResult<T> = Result<T, CmdError>;

/// 把阻塞任务的 JoinError 转成统一错误。
pub fn join_error(err: impl std::fmt::Display) -> CmdError {
    CmdError::internal(format!("后台任务异常终止：{err}"))
}
