// ============================================================
// Night Town API - Dual-Mode Cache Service (Redis + In-Memory Fallback)
// Zero-cost, resilient caching: seamlessly works without Redis,
// but automatically leverages Redis when REDIS_URL is available.
// ============================================================

const logger = require('../logger');

class CacheService {
  constructor(options = {}) {
    this.memoryCache = new Map();
    this.redisClient = null;
    this.redisAvailable = false;
    this.forceMemory = Boolean(options.forceMemory);
    this.prefix = options.prefix || 'nighttown:';

    // Periodic sweep for expired memory keys (runs every 60s)
    this.cleanupTimer = setInterval(() => this._cleanupExpiredMemory(), 60000);
    if (this.cleanupTimer.unref) this.cleanupTimer.unref();

    if (!this.forceMemory && options.redisUrl) {
      this._initRedis(options.redisUrl, options.connectTimeoutMs || 3000);
    }
  }

  _initRedis(redisUrl, connectTimeoutMs) {
    try {
      // Loaded only when Redis is configured, so a host without the optional
      // ioredis package still starts on the memory cache.
      const Redis = require('ioredis');
      this.redisClient = new Redis(redisUrl, {
        connectTimeout: connectTimeoutMs,
        maxRetriesPerRequest: 1,
        retryStrategy(times) {
          if (times > 3) return null; // Stop retrying after 3 attempts, rely on memory fallback
          return Math.min(times * 500, 2000);
        },
        lazyConnect: true,
      });

      this.redisClient.on('connect', () => {
        this.redisAvailable = true;
        logger.info('[CacheService] Connected to Redis successfully.');
      });

      this.redisClient.on('ready', () => {
        this.redisAvailable = true;
      });

      this.redisClient.on('error', (err) => {
        if (this.redisAvailable) {
          logger.warn('[CacheService] Redis connection error, falling back to memory:', { error: err.message });
        }
        this.redisAvailable = false;
      });

      this.redisClient.on('close', () => {
        this.redisAvailable = false;
      });

      // Non-blocking connection attempt
      this.redisClient.connect().catch((err) => {
        logger.warn('[CacheService] Redis initial connection failed, running on in-memory cache:', { error: err.message });
        this.redisAvailable = false;
      });
    } catch (err) {
      logger.warn('[CacheService] Failed to initialize Redis client, using memory:', { error: err.message });
      this.redisAvailable = false;
      this.redisClient = null;
    }
  }

  _cleanupExpiredMemory() {
    const now = Date.now();
    for (const [key, item] of this.memoryCache.entries()) {
      if (item.expiresAt && item.expiresAt <= now) {
        this.memoryCache.delete(key);
      }
    }
  }

  isRedis() {
    return Boolean(this.redisAvailable && this.redisClient);
  }

  getMode() {
    return this.isRedis() ? 'redis' : 'memory';
  }

  _formatKey(key) {
    return `${this.prefix}${key}`;
  }

  async get(key) {
    const fullKey = this._formatKey(key);

    if (this.isRedis()) {
      try {
        const raw = await this.redisClient.get(fullKey);
        if (raw === null || raw === undefined) return null;
        try {
          return JSON.parse(raw);
        } catch {
          return raw;
        }
      } catch (err) {
        logger.warn('[CacheService] Redis get error, attempting memory fallback:', { key, error: err.message });
      }
    }

    // In-memory fallback
    const item = this.memoryCache.get(fullKey);
    if (!item) return null;

    if (item.expiresAt && item.expiresAt <= Date.now()) {
      this.memoryCache.delete(fullKey);
      return null;
    }

    return item.value;
  }

  async set(key, value, ttlSeconds = 60) {
    const fullKey = this._formatKey(key);
    const ttlMs = Math.max(1, ttlSeconds) * 1000;

    // Always update in-memory cache as instant fallback
    this.memoryCache.set(fullKey, {
      value,
      expiresAt: Date.now() + ttlMs,
    });

    if (this.isRedis()) {
      try {
        const payload = typeof value === 'object' ? JSON.stringify(value) : String(value);
        await this.redisClient.set(fullKey, payload, 'EX', Math.max(1, ttlSeconds));
      } catch (err) {
        logger.warn('[CacheService] Redis set error, maintained in memory:', { key, error: err.message });
      }
    }

    return true;
  }

  async del(key) {
    const fullKey = this._formatKey(key);
    this.memoryCache.delete(fullKey);

    if (this.isRedis()) {
      try {
        await this.redisClient.del(fullKey);
      } catch (err) {
        logger.warn('[CacheService] Redis del error:', { key, error: err.message });
      }
    }

    return true;
  }

  async close() {
    clearInterval(this.cleanupTimer);
    this.memoryCache.clear();
    if (this.redisClient) {
      try {
        await this.redisClient.quit();
      } catch {
        this.redisClient.disconnect();
      }
      this.redisClient = null;
      this.redisAvailable = false;
    }
  }
}

// Config-based singleton initialization
let defaultInstance = null;

function getCacheService() {
  if (!defaultInstance) {
    const { config } = require('../config');
    const redisUrl = config?.redis?.url;
    defaultInstance = new CacheService({
      redisUrl: redisUrl || undefined,
      prefix: 'nighttown:',
    });
  }
  return defaultInstance;
}

module.exports = {
  CacheService,
  cacheService: getCacheService(),
};
