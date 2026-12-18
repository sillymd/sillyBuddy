use thiserror::Error;

/// 核心逻辑的统一错误类型。`code` 会传给前端用于分类展示。
#[derive(Debug, Error)]
pub enum CoreError {
    #[error("文件读写失败：{0}")]
    Io(#[from] std::io::Error),

    #[error("数据库操作失败：{0}")]
    Db(#[from] rusqlite::Error),

    #[error("JSON 解析失败：{0}")]
    Json(#[from] serde_json::Error),

    #[error("{0}")]
    Refused(String),

    #[error("预览已过期：数据在预览后发生了变化，请重新扫描并预览")]
    PlanChanged,

    #[error("参数不合法：{0}")]
    InvalidInput(String),

    #[error("未找到：{0}")]
    NotFound(String),

    #[error("操作不受支持：{0}")]
    Unsupported(String),

    #[error("操作已取消")]
    Cancelled,
}

impl CoreError {
    pub fn code(&self) -> &'static str {
        match self {
            CoreError::Io(_) => "IO_ERROR",
            CoreError::Db(_) => "DB_ERROR",
            CoreError::Json(_) => "JSON_ERROR",
            CoreError::Refused(_) => "REFUSED",
            CoreError::PlanChanged => "PLAN_CHANGED",
            CoreError::InvalidInput(_) => "INVALID_INPUT",
            CoreError::NotFound(_) => "NOT_FOUND",
            CoreError::Unsupported(_) => "UNSUPPORTED",
            CoreError::Cancelled => "CANCELLED",
        }
    }

    pub fn refused(message: impl Into<String>) -> Self {
        CoreError::Refused(message.into())
    }
}

impl From<std::convert::Infallible> for CoreError {
    fn from(_: std::convert::Infallible) -> Self {
        unreachable!("Infallible cannot be constructed")
    }
}

pub type Result<T> = std::result::Result<T, CoreError>;
