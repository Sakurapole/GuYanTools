use std::sync::Mutex;
use std::time::{Duration, Instant};

struct Budget {
    kib: u32,
    updated: Instant,
    tokens: f64,
}

pub struct RateLimit(Mutex<Budget>);

impl RateLimit {
    pub fn new(kib: u32) -> Self {
        Self(Mutex::new(Budget {
            kib,
            updated: Instant::now(),
            tokens: 0.0,
        }))
    }

    pub fn set(&self, kib: u32) {
        let mut budget = self.0.lock().unwrap();
        if budget.kib != kib {
            *budget = Budget {
                kib,
                updated: Instant::now(),
                tokens: 0.0,
            };
        }
    }

    pub async fn take(&self, available: usize) -> usize {
        loop {
            let delay = {
                let mut budget = self.0.lock().unwrap();
                if budget.kib == 0 {
                    return available;
                }
                let rate = f64::from(budget.kib) * 1024.0;
                let burst = (rate / 8.0).clamp(128.0, 64.0 * 1024.0);
                let size = available.min(burst as usize);
                let now = Instant::now();
                budget.tokens =
                    (budget.tokens + rate * (now - budget.updated).as_secs_f64()).min(burst);
                budget.updated = now;
                if budget.tokens >= size as f64 {
                    budget.tokens -= size as f64;
                    return size;
                }
                Duration::from_secs_f64((size as f64 - budget.tokens) / rate)
                    .max(Duration::from_millis(1))
            };
            tokio::time::sleep(delay).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn concurrent_transfers_share_one_budget() {
        let limit = RateLimit::new(4);
        let start = Instant::now();
        let transfer = async {
            let mut remaining = 1024;
            while remaining != 0 {
                remaining -= limit.take(remaining).await;
            }
        };
        tokio::join!(transfer, async {
            let mut remaining = 1024;
            while remaining != 0 {
                remaining -= limit.take(remaining).await;
            }
        });
        assert!(start.elapsed() >= Duration::from_millis(475));
        limit.set(0);
        assert_eq!(limit.take(16384).await, 16384);
    }
}
