/**
 * Tencent Cloud EdgeOne Pages / Makers Edge Function
 * Route: /api/wishes
 *
 * Shared cloud danmaku store for 《上海电力大学四季音乐剧团 2026 年度音乐报告》 (TO 2027):
 * - Automatically persists to EdgeOne Pages Blob (`@edgeone/pages-blob`) with strong consistency,
 *   or EdgeOne KV (`WISHES_KV`) if explicitly bound.
 * - GET    /api/wishes -> returns shared 2027 wishes list
 * - POST   /api/wishes -> validates, rate-limits, and appends a wish { name, text }
 * - DELETE /api/wishes -> admin-only deletion guarded by Authorization: Bearer <ADMIN_TOKEN>
 */

import { getStore } from '@edgeone/pages-blob';

const MAX_WISHES = 200;
const MAX_BODY_BYTES = 4096;
const BLOB_STORE_NAME = 'fourseasons-2026-annual-wishes';
const BLOB_KEY = 'wishes/2027.json';

// Best-effort isolate-level per-IP rate limiting (guards against burst spam & auth brute-force)
const ipPostHits = new Map();
const ipAuthHits = new Map();

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function getStorage(env) {
  const kv =
    (env && env.WISHES_KV) ||
    (typeof globalThis !== 'undefined' && globalThis.WISHES_KV) ||
    null;

  if (kv) {
    return {
      backend: 'kv',
      async read() {
        const raw = await kv.get(BLOB_KEY);
        if (!raw) return [];
        try {
          const parsed = JSON.parse(raw);
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      },
      async write(list) {
        await kv.put(BLOB_KEY, JSON.stringify(list));
      },
    };
  }

  try {
    const store = getStore({ name: BLOB_STORE_NAME, consistency: 'strong' });
    return {
      backend: 'blob',
      async read() {
        const data = await store.get(BLOB_KEY, {
          type: 'json',
          consistency: 'strong',
        });
        return Array.isArray(data) ? data : [];
      },
      async write(list) {
        await store.setJSON(BLOB_KEY, list, { cacheControl: 'no-store' });
      },
    };
  } catch {
    return null;
  }
}

function getAdminToken(env) {
  if (env && typeof env.ADMIN_TOKEN === 'string' && env.ADMIN_TOKEN.trim()) {
    return env.ADMIN_TOKEN.trim();
  }
  if (
    typeof globalThis !== 'undefined' &&
    typeof globalThis.ADMIN_TOKEN === 'string' &&
    globalThis.ADMIN_TOKEN.trim()
  ) {
    return globalThis.ADMIN_TOKEN.trim();
  }
  return '';
}

async function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a.length || !b.length) {
    return false;
  }
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const enc = new TextEncoder();
      const [ha, hb] = await Promise.all([
        crypto.subtle.digest('SHA-256', enc.encode(a)),
        crypto.subtle.digest('SHA-256', enc.encode(b)),
      ]);
      const va = new Uint8Array(ha);
      const vb = new Uint8Array(hb);
      let diff = 0;
      for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
      return diff === 0;
    }
  } catch {
    // Fall back to byte comparison
  }
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (i < a.length ? a.charCodeAt(i) : 0) ^ (i < b.length ? b.charCodeAt(i) : 0);
  }
  return diff === 0;
}

async function checkAdminAuth(request, env) {
  const expected = getAdminToken(env);
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: '服务端尚未配置 ADMIN_TOKEN 环境变量。',
    };
  }
  const authHeader = request.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const provided = match ? match[1].trim() : '';
  const valid = await constantTimeEqual(provided, expected);
  if (!valid) {
    return {
      ok: false,
      status: 401,
      error: '管理员口令不正确。',
    };
  }
  return { ok: true };
}

function checkSameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function checkRateLimit(request) {
  const ip =
    request.headers.get('EO-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown';
  const now = Date.now();
  const prev = (ipPostHits.get(ip) || []).filter((ts) => now - ts < 60_000);
  if (prev.length > 0 && now - prev[prev.length - 1] < 2500) {
    return { ok: false, error: '发射太快啦，请稍等两秒再写下一条愿望～' };
  }
  if (prev.length >= 8) {
    return { ok: false, error: '发送频率稍高，请一分钟后再试～' };
  }
  prev.push(now);
  ipPostHits.set(ip, prev);
  if (ipPostHits.size > 500) {
    for (const [k, v] of ipPostHits) {
      if (!v.length || now - v[v.length - 1] > 120_000) ipPostHits.delete(k);
    }
  }
  return { ok: true };
}

function checkAuthRateLimit(request) {
  const ip =
    request.headers.get('EO-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown';
  const now = Date.now();
  const prev = (ipAuthHits.get(ip) || []).filter((ts) => now - ts < 60_000);
  if (prev.length >= 12) {
    return { ok: false, error: '管理员校验过于频繁，请一分钟后再试。' };
  }
  prev.push(now);
  ipAuthHits.set(ip, prev);
  if (ipAuthHits.size > 500) {
    for (const [k, v] of ipAuthHits) {
      if (!v.length || now - v[v.length - 1] > 120_000) ipAuthHits.delete(k);
    }
  }
  return { ok: true };
}

function clampText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Slice by Unicode code points so emoji surrogate pairs are never split
  return Array.from(cleaned).slice(0, maxLen).join('').trim();
}

export async function onRequest({ request, env }) {
  const method = request.method.toUpperCase();
  const allowHeader = { Allow: 'GET, POST, DELETE, OPTIONS' };

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: allowHeader });
  }

  if (method !== 'GET' && method !== 'POST' && method !== 'DELETE') {
    return json({ error: `Method ${method} not allowed.` }, 405, allowHeader);
  }

  const storage = getStorage(env);
  if (!storage) {
    return json(
      { error: 'STORAGE_UNAVAILABLE', message: '云端弹幕存储尚未就绪。' },
      503,
    );
  }

  try {
    if (method === 'GET') {
      const list = await storage.read();
      return json({
        mode: 'remote',
        backend: storage.backend,
        wishes: list,
      });
    }

    if (!checkSameOrigin(request)) {
      return json({ error: '非法跨站请求。' }, 403);
    }

    const contentLen = Number(request.headers.get('Content-Length') || 0);
    if (contentLen > MAX_BODY_BYTES) {
      return json({ error: '请求内容过大。' }, 413);
    }

    let body = {};
    try {
      const rawText = await request.text();
      if (rawText.length > MAX_BODY_BYTES) {
        return json({ error: '请求内容过大。' }, 413);
      }
      const parsed = JSON.parse(rawText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return json({ error: '请求体必须为 JSON 对象。' }, 400);
      }
      body = parsed;
    } catch {
      return json({ error: '请求体必须为有效 JSON。' }, 400);
    }

    if (method === 'POST') {
      if (body.action === 'verify-admin') {
        const authRate = checkAuthRateLimit(request);
        if (!authRate.ok) return json({ ok: false, error: authRate.error }, 429);
        const auth = await checkAdminAuth(request, env);
        if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
        return json({ ok: true });
      }

      const rate = checkRateLimit(request);
      if (!rate.ok) return json({ error: rate.error }, 429);

      const text = clampText(body.text, 80);
      if (!text) {
        return json({ error: '先写一句送给 2027 年的自己吧～' }, 400);
      }
      const name = clampText(body.name, 12) || '匿名同学';

      const list = await storage.read();
      const now = Date.now();
      const dup = list.find(
        (item) =>
          item.text === text &&
          item.name === name &&
          Math.abs(now - Number(item.time || 0)) < 15_000,
      );
      if (dup) {
        return json({
          mode: 'remote',
          backend: storage.backend,
          wish: dup,
          wishes: list,
        });
      }

      const created = {
        id: `d_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        name,
        text,
        time: now,
      };
      // Single-key strong-consistency blob write (fits school troupe traffic cleanly)
      const next = [...list, created].slice(-MAX_WISHES);
      await storage.write(next);

      return json({
        mode: 'remote',
        backend: storage.backend,
        wish: created,
        wishes: next,
      });
    }

    if (method === 'DELETE') {
      const authRate = checkAuthRateLimit(request);
      if (!authRate.ok) return json({ error: authRate.error }, 429);
      const auth = await checkAdminAuth(request, env);
      if (!auth.ok) return json({ error: auth.error }, auth.status);

      if (body.clearAll === true) {
        await storage.write([]);
        return json({ mode: 'remote', backend: storage.backend, wishes: [] });
      }

      const targetId = clampText(body.id, 64);
      if (!targetId) return json({ error: '缺少弹幕 ID。' }, 400);

      const list = await storage.read();
      const next = list.filter((item) => item.id !== targetId);
      await storage.write(next);
      return json({
        mode: 'remote',
        backend: storage.backend,
        wishes: next,
      });
    }
  } catch (err) {
    console.error('[api/wishes]', err);
    return json({ error: '云端弹幕读写异常，请稍后重试。' }, 500);
  }
}
