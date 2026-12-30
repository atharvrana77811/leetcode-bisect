/**
 * Pure trigger context router for Run/Submit requests.
 * Keeps the submission-start snapshot boundary and origin session so verdicts
 * are delivered to the session that actually submitted them, even after SPA
 * navigation or while the user keeps typing.
 */
var LC_BISECT_TRIGGER_ROUTER = (() => {
  const MAX_CONTEXTS = 60;

  function slugFromUrl(urlLike) {
    if (!urlLike) return null;
    try {
      const pathname = new URL(urlLike, "https://leetcode.com").pathname;
      const match = /^\/problems\/([^/]+)/.exec(pathname);
      return match ? match[1] : null;
    } catch {
      const match = /\/problems\/([^/]+)/.exec(String(urlLike));
      return match ? match[1] : null;
    }
  }

  function hasOwn(obj, key) {
    return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function isEventBeforeErase(timestamp, erasedAt) {
    if (!Number.isFinite(timestamp) || !Number.isFinite(erasedAt) || erasedAt <= 0) {
      return false;
    }
    return timestamp < erasedAt;
  }

  function createTriggerRouter(options = {}) {
    const maxContexts =
      Number.isInteger(options.maxContexts) && options.maxContexts > 0
        ? options.maxContexts
        : MAX_CONTEXTS;
    const contexts = new Map();
    let lastContext = null;

    function remember(context) {
      const ctx = { ...context };
      if (ctx.triggerId) {
        contexts.delete(ctx.triggerId);
        contexts.set(ctx.triggerId, ctx);
        while (contexts.size > maxContexts) {
          const oldest = contexts.keys().next().value;
          contexts.delete(oldest);
        }
      }
      lastContext = ctx;
      return ctx;
    }

    function recordStart(event, snapshot = {}) {
      if (!event || typeof event !== "object") return null;
      const pageUrl = event.pageUrl || event.url || null;
      const slug =
        event.slug ||
        slugFromUrl(event.url) ||
        slugFromUrl(pageUrl) ||
        snapshot.fallbackSlug ||
        null;
      if (!slug) return null;
      return remember({
        triggerId: event.triggerId || null,
        kind: event.kind || event.sourceType || "submit",
        slug,
        pageUrl: pageUrl || null,
        startedAt: Number.isFinite(event.startedAt) ? event.startedAt : null,
        sessionId: snapshot.sessionId ?? null,
        boundary: hasOwn(snapshot, "boundary") ? snapshot.boundary : null,
      });
    }

    function resolveVerdict(event) {
      if (!event || typeof event !== "object") return null;
      const hintSlug =
        event.originSlug ||
        slugFromUrl(event.originUrl) ||
        slugFromUrl(event.url) ||
        null;
      const kind = event.sourceType || null;
      const triggeredAt = Number.isFinite(event.triggeredAt) ? event.triggeredAt : null;

      if (event.triggerId && contexts.has(event.triggerId)) {
        const ctx = contexts.get(event.triggerId);
        if (!hintSlug || ctx.slug === hintSlug) return ctx;
      }

      const reversed = [...contexts.values()].reverse();
      if (triggeredAt !== null) {
        const exact = reversed.find(
          (ctx) =>
            ctx.startedAt === triggeredAt &&
            (!hintSlug || ctx.slug === hintSlug) &&
            (!kind || ctx.kind === kind)
        );
        if (exact) return exact;
      }

      if (hintSlug) {
        const match = reversed.find(
          (ctx) => ctx.slug === hintSlug && (!kind || ctx.kind === kind)
        );
        if (match) return match;
      }

      if (
        lastContext &&
        (!hintSlug || lastContext.slug === hintSlug) &&
        (!kind || lastContext.kind === kind)
      ) {
        return lastContext;
      }
      return null;
    }

    function get(triggerId) {
      return contexts.get(triggerId) || null;
    }

    function clear() {
      contexts.clear();
      lastContext = null;
    }

    function size() {
      return contexts.size;
    }

    return { recordStart, resolveVerdict, remember, get, clear, size };
  }

  /**
   * Decides where a normalized verdict should be recorded.
   * - active: the recorder currently open in this tab owns the origin session.
   * - stored: the origin recorder already ended/navigated away; update that stored
   *   session by id (never create a new session, avoiding late-verdict ghosts).
   * - none: no origin session can be resolved; ignore the event.
   */
  function planVerdictDelivery({ event, router, active }) {
    if (!event || typeof event !== "object") return null;
    const trigger = router ? router.resolveVerdict(event) : null;
    const slug =
      (trigger && trigger.slug) ||
      event.originSlug ||
      slugFromUrl(event.originUrl) ||
      slugFromUrl(event.url) ||
      (active && active.slug) ||
      null;
    if (!slug) return null;

    const boundaryOptions = trigger
      ? { snapshotIndex: hasOwn(trigger, "boundary") ? trigger.boundary : null }
      : null;

    const activeMatchesTrigger =
      active &&
      trigger &&
      trigger.sessionId &&
      active.sessionId === trigger.sessionId &&
      active.slug === slug;

    if (trigger && trigger.sessionId && !activeMatchesTrigger) {
      return {
        target: "stored",
        slug,
        sessionId: trigger.sessionId,
        boundaryOptions,
        trigger,
      };
    }

    if (active && active.slug === slug) {
      return {
        target: "active",
        slug,
        sessionId: active.sessionId,
        boundaryOptions,
        trigger,
      };
    }

    if (trigger) {
      return {
        target: "stored",
        slug,
        sessionId: trigger.sessionId || null,
        boundaryOptions,
        trigger,
      };
    }

    return { target: "none", slug, sessionId: null, boundaryOptions: null, trigger: null };
  }

  const api = {
    MAX_CONTEXTS,
    slugFromUrl,
    isEventBeforeErase,
    createTriggerRouter,
    planVerdictDelivery,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  return api;
})();
