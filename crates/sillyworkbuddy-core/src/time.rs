use chrono::{Local, TimeZone, Utc};

/// 当前时间（毫秒时间戳）。
pub fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

/// 把秒 / 毫秒 / 微秒 / 纳秒时间戳统一为毫秒。
pub fn normalize_to_ms(value: i64) -> i64 {
    let abs = value.abs();
    if abs >= 100_000_000_000_000_000 {
        value / 1_000_000
    } else if abs >= 100_000_000_000_000 {
        value / 1_000
    } else if abs >= 100_000_000_000 {
        value
    } else if abs >= 100_000_000 {
        value.saturating_mul(1_000)
    } else {
        value
    }
}

/// 本地时间 `YYYYmmdd-HHMMSS`，用于备份目录名。
pub fn stamp_from_ms(ms: i64) -> String {
    Local
        .timestamp_millis_opt(ms)
        .single()
        .unwrap_or_else(|| Local.timestamp_opt(0, 0).unwrap())
        .format("%Y%m%d-%H%M%S")
        .to_string()
}

/// ISO-8601 本地时间，用于日志与报告展示。
pub fn iso_from_ms(ms: i64) -> String {
    Local
        .timestamp_millis_opt(ms)
        .single()
        .unwrap_or_else(|| Local.timestamp_opt(0, 0).unwrap())
        .to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

/// 解析快照里的 savedAt：既可能是数字时间戳，也可能是 ISO 字符串。
pub fn parse_datetime_ms(value: &serde_json::Value) -> Option<i64> {
    if let Some(n) = value.as_i64() {
        return Some(normalize_to_ms(n));
    }
    if let Some(n) = value.as_f64() {
        return Some(normalize_to_ms(n as i64));
    }
    let text = value.as_str()?.trim();
    if text.is_empty() {
        return None;
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(text) {
        return Some(dt.timestamp_millis());
    }
    for fmt in ["%Y-%m-%d %H:%M:%S", "%Y/%m/%d %H:%M:%S"] {
        if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(text, fmt) {
            return Some(Local.from_local_datetime(&dt).single()?.timestamp_millis());
        }
    }
    None
}
