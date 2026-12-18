use std::time::Duration;

use crate::models::{CurrentAccount, SwitchState};

/// 引导式切换的状态机。只根据 account-snapshot.json 的 uid 变化判定结果。
#[derive(Debug, Clone)]
pub struct SwitchMonitor {
    initial_uid: String,
    signed_out_streak: u8,
    was_signed_out: bool,
}

impl SwitchMonitor {
    pub fn new(initial_uid: impl Into<String>) -> Self {
        Self {
            initial_uid: initial_uid.into(),
            signed_out_streak: 0,
            was_signed_out: false,
        }
    }

    pub fn initial_uid(&self) -> &str {
        &self.initial_uid
    }

    /// 每次轮询调用一次；返回需要上报的状态（None 表示继续等待）。
    pub fn observe(&mut self, current: Option<&CurrentAccount>) -> Option<SwitchState> {
        match current {
            None => {
                self.signed_out_streak = self.signed_out_streak.saturating_add(1);
                if self.signed_out_streak >= 2 {
                    self.signed_out_streak = 0;
                    self.was_signed_out = true;
                    Some(SwitchState::SignedOut)
                } else {
                    None
                }
            }
            Some(account) => {
                self.signed_out_streak = 0;
                if account.uid != self.initial_uid {
                    Some(SwitchState::Changed {
                        uid: account.uid.clone(),
                        nickname: account.nickname.clone(),
                    })
                } else if self.was_signed_out {
                    Some(SwitchState::SameAccountReturned {
                        uid: account.uid.clone(),
                    })
                } else {
                    None
                }
            }
        }
    }
}

/// 前 30 秒每秒轮询，之后每 2 秒，降低长时间等待时的开销。
pub fn poll_interval(elapsed: Duration) -> Duration {
    if elapsed < Duration::from_secs(30) {
        Duration::from_secs(1)
    } else {
        Duration::from_secs(2)
    }
}
