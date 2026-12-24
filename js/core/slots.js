(function (root, factory) {
  'use strict';
  const api = factory();
  root.HCF = root.HCF || {};
  root.HCF.slots = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SLOT_NAMES = Object.freeze({
    HOME_TODAY: 'home.today',
    HOME_RECOMMENDATION: 'home.recommendation',
    PANTRY_CAN_COOK: 'pantry.canCook',
    ME_GOAL: 'me.goal',
    ME_HISTORY: 'me.history',
    ME_INTAKE: 'me.intake',
    ME_SHOPPING: 'me.shopping',
    ME_BACKUP: 'me.backup'
  });

  const registry = new Map();
  let lastContext = {};
  let sequence = 0;

  function findHost(name) {
    if (typeof document === 'undefined') return null;
    return document.querySelector('[data-slot="' + String(name).replace(/"/g, '\\"') + '"]');
  }

  function isRenderableNode(value) {
    return Boolean(value && typeof value === 'object' && value.nodeType);
  }

  function render(name, context) {
    if (context) lastContext = context;
    const host = findHost(name);
    if (!host) return false;
    const entries = registry.get(name) || [];
    host.innerHTML = '';
    if (!entries.length) {
      host.hidden = true;
      return false;
    }
    entries.forEach(function (entry) {
      const result = entry.renderer(host, lastContext);
      if (isRenderableNode(result)) host.appendChild(result);
      else if (typeof result === 'string' && result.trim()) host.insertAdjacentHTML('beforeend', result);
    });
    const hasContent = Boolean(host.childNodes.length);
    host.hidden = !hasContent;
    return hasContent;
  }

  function renderAll(context) {
    if (context) lastContext = context;
    const names = new Set(registry.keys());
    if (typeof document !== 'undefined') {
      document.querySelectorAll('[data-slot]').forEach(function (host) {
        if (host.dataset && host.dataset.slot) names.add(host.dataset.slot);
      });
    }
    names.forEach(function (name) { render(name, lastContext); });
    return lastContext;
  }

  function register(name, renderer, options) {
    if (!name || typeof renderer !== 'function') throw new TypeError('slot name and renderer are required');
    const opts = options || {};
    const entries = registry.get(name) || [];
    const entry = {
      renderer: renderer,
      priority: Number(opts.priority) || 0,
      order: sequence++,
      owner: opts.owner || ''
    };
    entries.push(entry);
    entries.sort(function (left, right) {
      return right.priority - left.priority || left.order - right.order;
    });
    registry.set(name, entries);
    render(name, lastContext);
    return function unregister() {
      const current = registry.get(name) || [];
      const next = current.filter(function (item) { return item !== entry; });
      if (next.length) registry.set(name, next);
      else registry.delete(name);
      render(name, lastContext);
    };
  }

  function unregister(name, renderer) {
    const entries = registry.get(name);
    if (!entries) return;
    const next = renderer ? entries.filter(function (entry) { return entry.renderer !== renderer; }) : [];
    if (next.length) registry.set(name, next);
    else registry.delete(name);
    render(name, lastContext);
  }

  function clear(name) {
    registry.delete(name);
    render(name, lastContext);
  }

  function list(name) {
    const entries = registry.get(name) || [];
    return entries.map(function (entry) { return { owner: entry.owner, priority: entry.priority }; });
  }

  return Object.freeze({
    NAMES: SLOT_NAMES,
    register: register,
    unregister: unregister,
    clear: clear,
    render: render,
    renderAll: renderAll,
    list: list
  });
});
