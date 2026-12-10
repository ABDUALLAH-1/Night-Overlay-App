// ============================================================
// Night Town API - ER:LC Enterprise Rate-Limit Queue & Mutex
// Prevents 429s, implements Token Bucket, Command Mutex, and Retry-After
// ============================================================

const { config } = require('../config');
const logger = require('../logger');

const MAX_TOKENS = 30; // Conservative limit (ER:LC limit is 35/min)
const TOKEN_REFILL_RATE_MS = 2000; // 1 token every 2 seconds
const COMMAND_INTERVAL_MS = 5200; // PRC official rate-limit: 1 command per 5 seconds on /v2/server/command

class ErlcQueue {
  constructor() {
    this.tokens = MAX_TOKENS;
    this.lastRefill = Date.now();
    this.waitQueue = [];
    this.commandMutexActive = false;
    this.commandQueue = [];
    this.pausedUntil = 0;
    this.lastCommandTime = 0;

    // Periodic token refill timer
    this.refillTimer = setInterval(() => this._refillTokens(), TOKEN_REFILL_RATE_MS);
    if (this.refillTimer.unref) this.refillTimer.unref();
  }

  _refillTokens() {
    const now = Date.now();
    const elapsed = now - this.lastRefill;
    const tokensToAdd = Math.floor(elapsed / TOKEN_REFILL_RATE_MS);
    if (tokensToAdd > 0) {
      this.tokens = Math.min(MAX_TOKENS, this.tokens + tokensToAdd);
      this.lastRefill = now;
      this._drainQueue();
    }
  }

  _drainQueue() {
    const now = Date.now();
    if (now < this.pausedUntil) {
      return;
    }

    while (this.waitQueue.length > 0 && this.tokens > 0) {
      this.tokens--;
      const nextRequest = this.waitQueue.shift();
      nextRequest.resolve();
    }
  }

  async acquireToken() {
    this._refillTokens();
    const now = Date.now();

    if (now < this.pausedUntil) {
      const waitTime = this.pausedUntil - now;
      await new Promise(res => setTimeout(res, waitTime));
    }

    if (this.tokens > 0) {
      this.tokens--;
      return;
    }

    // Queue request
    return new Promise((resolve, reject) => {
      this.waitQueue.push({ resolve, reject });
    });
  }

  pauseQueue(seconds) {
    const duration = Math.max(1, seconds || 5);
    this.pausedUntil = Date.now() + duration * 1000;
    logger.warn(`[ERLC-Queue] Queue paused for ${duration}s due to upstream rate limit (429)`);
  }

  async sendRequest(endpoint, options = {}, retries = 2) {
    if (!config.erlc.configured) {
      throw new Error('ERLC is not configured');
    }

    await this.acquireToken();

    const url = endpoint.startsWith('http') ? endpoint : `https://api.erlc.gg/v2${endpoint.startsWith('/') ? endpoint : '/' + endpoint}`;
    const method = options.method || 'GET';

    try {
      const response = await fetch(url, {
        method,
        headers: {
          'Server-Key': config.erlc.key,
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'NightOS-NightUi/2.0',
          ...(options.headers || {}),
        },
        body: options.body ? (typeof options.body === 'string' ? options.body : JSON.stringify(options.body)) : undefined,
        signal: AbortSignal.timeout(options.timeout || 8000),
      });

      if (response.status === 429) {
        let retryAfter = 5;
        const headerRetry = Number(response.headers.get('retry-after'));
        if (Number.isFinite(headerRetry) && headerRetry > 0) {
          retryAfter = headerRetry;
        } else {
          try {
            const body = await response.json();
            if (body && typeof body.retry_after === 'number') retryAfter = body.retry_after;
          } catch (_) {}
        }

        this.pauseQueue(retryAfter);

        if (retries > 0) {
          logger.info(`[ERLC-Queue] Retrying request to ${endpoint} after ${retryAfter}s (attempts left: ${retries})`);
          await new Promise(res => setTimeout(res, (retryAfter + 1) * 1000));
          return this.sendRequest(endpoint, options, retries - 1);
        }
        throw new Error(`ERLC 429 Rate Limit Exceeded (Retry-After: ${retryAfter}s)`);
      }

      // Proactive rate limit tracking from PRC response headers
      const remaining = response.headers.get('x-ratelimit-remaining');
      if (remaining === '0') {
        const resetEpoch = Number(response.headers.get('x-ratelimit-reset'));
        if (Number.isFinite(resetEpoch) && resetEpoch > 0) {
          const waitSec = Math.max(1, Math.ceil((resetEpoch * 1000 - Date.now()) / 1000));
          logger.warn(`[ERLC-Queue] Rate limit bucket exhausted, pausing queue for ${waitSec}s`);
          this.pauseQueue(waitSec);
        }
      }

      if (!response.ok) {
        throw new Error(`ERLC HTTP ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();
      return data;
    } catch (err) {
      if (retries > 0 && (err.name === 'TimeoutError' || err.message.includes('fetch failed'))) {
        logger.warn(`[ERLC-Queue] Network error on ${endpoint}, retrying in 2s: ${err.message}`);
        await new Promise(res => setTimeout(res, 2000));
        return this.sendRequest(endpoint, options, retries - 1);
      }
      throw err;
    }
  }

  // Mutex-protected command execution (ensures 1 command every ~1.1s)
  async executeCommand(commandString) {
    return new Promise((resolve, reject) => {
      this.commandQueue.push({ command: commandString, resolve, reject });
      this._processCommandQueue();
    });
  }

  async _processCommandQueue() {
    if (this.commandMutexActive || this.commandQueue.length === 0) {
      return;
    }

    this.commandMutexActive = true;
    const item = this.commandQueue.shift();

    try {
      const now = Date.now();
      const timeSinceLast = now - this.lastCommandTime;
      if (timeSinceLast < COMMAND_INTERVAL_MS) {
        await new Promise(res => setTimeout(res, COMMAND_INTERVAL_MS - timeSinceLast));
      }

      const res = await this.sendRequest('/server/command', {
        method: 'POST',
        body: { command: item.command },
      });

      this.lastCommandTime = Date.now();
      item.resolve(res);
    } catch (err) {
      item.reject(err);
    } finally {
      this.commandMutexActive = false;
      if (this.commandQueue.length > 0) {
        setTimeout(() => this._processCommandQueue(), 50);
      }
    }
  }
}

const erlcQueue = new ErlcQueue();

module.exports = {
  ErlcQueue,
  erlcQueue,
};
