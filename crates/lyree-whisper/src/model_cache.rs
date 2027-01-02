//! Bounded, thread-safe cache of loaded Whisper model contexts.
//!
//! Loading a ggml model takes ~0.3 s for `tiny` and seconds for `small` /
//! `large-v3-turbo`. The cache keeps recently used loaded values keyed by
//! model path + size + mtime ([`ModelCacheKey`]), so repeated extractions with
//! the same model reuse the context without reloading.
//!
//! Lock poisoning is recovered via `PoisonError::into_inner`: a panic in a
//! loader must not wedge future whisper jobs.

use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

use crate::error::WhisperError;
use crate::types::FileFingerprint;

/// Cache key: canonical lowercase path + size + mtime (milliseconds).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ModelCacheKey {
    pub path: String,
    pub size: u64,
    pub modified_ms: u64,
}

impl ModelCacheKey {
    pub fn from_fingerprint(fingerprint: &FileFingerprint) -> Self {
        Self {
            path: fingerprint.path.to_ascii_lowercase(),
            size: fingerprint.size,
            modified_ms: fingerprint.modified_ms,
        }
    }

    pub fn from_path(path: &Path) -> Result<Self, WhisperError> {
        let fingerprint = FileFingerprint::from_path(path)?;
        Ok(Self::from_fingerprint(&fingerprint))
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ModelCacheStats {
    pub capacity: usize,
    pub entries: usize,
    pub hits: u64,
    pub misses: u64,
    pub loads: u64,
    pub evictions: u64,
}

struct Entry<C> {
    key: ModelCacheKey,
    value: Arc<C>,
    last_used: u64,
}

struct Inner<C> {
    entries: Vec<Entry<C>>,
    clock: u64,
    hits: u64,
    misses: u64,
    loads: u64,
    evictions: u64,
}

/// Bounded LRU cache of model contexts shared between extraction jobs.
pub struct ModelCache<C> {
    capacity: usize,
    inner: Mutex<Inner<C>>,
}

impl<C> ModelCache<C> {
    pub fn new(capacity: usize) -> Self {
        Self {
            capacity,
            inner: Mutex::new(Inner {
                entries: Vec::new(),
                clock: 0,
                hits: 0,
                misses: 0,
                loads: 0,
                evictions: 0,
            }),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Inner<C>> {
        match self.inner.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        }
    }

    /// Returns the cached value for `key` or invokes `load` once. The lock is
    /// held across the load so concurrent jobs requesting the same model do
    /// not load it twice. Errors are never cached.
    pub fn get_or_load(
        &self,
        key: &ModelCacheKey,
        load: impl FnOnce() -> Result<C, WhisperError>,
    ) -> Result<Arc<C>, WhisperError> {
        let mut inner = self.lock();
        inner.clock += 1;
        let tick = inner.clock;
        let hit = inner
            .entries
            .iter_mut()
            .find(|entry| entry.key == *key)
            .map(|entry| {
                entry.last_used = tick;
                entry.value.clone()
            });
        if let Some(value) = hit {
            inner.hits += 1;
            return Ok(value);
        }
        inner.misses += 1;
        if self.capacity == 0 {
            return load().map(Arc::new);
        }
        let value = Arc::new(load()?);
        inner.loads += 1;
        while inner.entries.len() >= self.capacity {
            let Some((index, _)) = inner
                .entries
                .iter()
                .enumerate()
                .min_by_key(|(_, entry)| entry.last_used)
            else {
                break;
            };
            inner.entries.remove(index);
            inner.evictions += 1;
        }
        inner.entries.push(Entry {
            key: key.clone(),
            value: value.clone(),
            last_used: tick,
        });
        Ok(value)
    }

    pub fn clear(&self) {
        let mut inner = self.lock();
        inner.entries.clear();
    }

    pub fn stats(&self) -> ModelCacheStats {
        let inner = self.lock();
        ModelCacheStats {
            capacity: self.capacity,
            entries: inner.entries.len(),
            hits: inner.hits,
            misses: inner.misses,
            loads: inner.loads,
            evictions: inner.evictions,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::time::Duration;

    fn key(path: &str, size: u64, modified_ms: u64) -> ModelCacheKey {
        ModelCacheKey {
            path: path.to_string(),
            size,
            modified_ms,
        }
    }

    #[test]
    fn caches_by_path_size_and_mtime() {
        let cache: ModelCache<String> = ModelCache::new(2);
        let mut loads = 0u32;
        let first = cache
            .get_or_load(&key("c:/models/ggml-tiny.bin", 10, 100), || {
                loads += 1;
                Ok("tiny-v1".to_string())
            })
            .unwrap();
        let again = cache
            .get_or_load(&key("c:/models/ggml-tiny.bin", 10, 100), || {
                loads += 1;
                Ok("should-not-load".to_string())
            })
            .unwrap();
        assert_eq!(*first, "tiny-v1");
        assert!(Arc::ptr_eq(&first, &again));
        assert_eq!(loads, 1);
        assert_eq!(cache.stats().hits, 1);
        assert_eq!(cache.stats().loads, 1);

        // A changed size or mtime is a different key and reloads.
        let resized = cache
            .get_or_load(&key("c:/models/ggml-tiny.bin", 11, 100), || {
                loads += 1;
                Ok("tiny-v2".to_string())
            })
            .unwrap();
        assert_eq!(*resized, "tiny-v2");
        let touched = cache
            .get_or_load(&key("c:/models/ggml-tiny.bin", 11, 101), || {
                loads += 1;
                Ok("tiny-v3".to_string())
            })
            .unwrap();
        assert_eq!(*touched, "tiny-v3");
        assert_eq!(loads, 3);
        assert_eq!(cache.stats().entries, 2); // capacity bound
        assert_eq!(cache.stats().evictions, 1);
    }

    #[test]
    fn evicts_least_recently_used_entries() {
        let cache: ModelCache<u32> = ModelCache::new(2);
        cache.get_or_load(&key("a", 1, 1), || Ok(1)).unwrap();
        cache.get_or_load(&key("b", 1, 1), || Ok(2)).unwrap();
        // Touch "a" so "b" becomes the LRU entry.
        cache.get_or_load(&key("a", 1, 1), || Ok(999)).unwrap();
        cache.get_or_load(&key("c", 1, 1), || Ok(3)).unwrap();
        let mut reloads = 0u32;
        let value = cache
            .get_or_load(&key("a", 1, 1), || {
                reloads += 1;
                Ok(10)
            })
            .unwrap();
        assert_eq!(*value, 1);
        assert_eq!(reloads, 0);
        // "b" was evicted and loads again.
        let value = cache
            .get_or_load(&key("b", 1, 1), || {
                reloads += 1;
                Ok(20)
            })
            .unwrap();
        assert_eq!(*value, 20);
        assert_eq!(reloads, 1);
        assert_eq!(cache.stats().evictions, 2);
    }

    #[test]
    fn errors_are_not_cached() {
        let cache: ModelCache<u32> = ModelCache::new(2);
        let error = cache
            .get_or_load(&key("missing", 1, 1), || {
                Err(WhisperError::ModelLoad("bad".to_string()))
            })
            .unwrap_err();
        assert!(matches!(error, WhisperError::ModelLoad(_)));
        assert_eq!(cache.stats().entries, 0);
        assert_eq!(cache.stats().loads, 0);
        let value = cache.get_or_load(&key("missing", 1, 1), || Ok(7)).unwrap();
        assert_eq!(*value, 7);
        assert_eq!(cache.stats().loads, 1);
    }

    #[test]
    fn zero_capacity_disables_caching() {
        let cache: ModelCache<u32> = ModelCache::new(0);
        let mut loads = 0u32;
        for expected in 1..=2 {
            let value = cache
                .get_or_load(&key("a", 1, 1), || {
                    loads += 1;
                    Ok(expected)
                })
                .unwrap();
            assert_eq!(*value, expected);
        }
        assert_eq!(loads, 2);
        assert_eq!(cache.stats().entries, 0);
    }

    #[test]
    fn recovers_from_poisoned_lock() {
        let cache: ModelCache<u32> = ModelCache::new(2);
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _ = cache.get_or_load(&key("boom", 1, 1), || panic!("loader panic"));
        }));
        assert!(result.is_err());
        assert_eq!(cache.stats().entries, 0);
        let value = cache.get_or_load(&key("boom", 1, 1), || Ok(42)).unwrap();
        assert_eq!(*value, 42);
        assert_eq!(cache.stats().entries, 1);
    }

    #[test]
    fn concurrent_requests_load_once_and_clear_resets() {
        let cache: Arc<ModelCache<u32>> = Arc::new(ModelCache::new(2));
        let loads = Arc::new(AtomicU32::new(0));
        let mut handles = Vec::new();
        for _ in 0..4 {
            let cache = cache.clone();
            let loads = loads.clone();
            handles.push(std::thread::spawn(move || {
                let value = cache
                    .get_or_load(&key("shared", 1, 1), || {
                        loads.fetch_add(1, Ordering::SeqCst);
                        std::thread::sleep(Duration::from_millis(25));
                        Ok(5)
                    })
                    .unwrap();
                *value
            }));
        }
        for handle in handles {
            assert_eq!(handle.join().unwrap(), 5);
        }
        assert_eq!(loads.load(Ordering::SeqCst), 1);
        assert_eq!(cache.stats().loads, 1);
        assert_eq!(cache.stats().hits, 3);

        cache.clear();
        assert_eq!(cache.stats().entries, 0);
    }
}
