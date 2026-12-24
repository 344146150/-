(function (root, factory) {
  'use strict';
  const api = factory();
  root.HCF = root.HCF || {};
  root.HCF.router = api.router;
  root.HCF.events = api.events;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ROUTES = Object.freeze({
    primary: Object.freeze(['home', 'cook', 'pantry', 'me']),
    overlays: Object.freeze(['recipes', 'search']),
    aliases: Object.freeze({ garden: 'pantry', favorites: 'cook', cart: 'cook' })
  });

  let current = 'home';
  let currentParams = {};
  const stack = [];
  const listeners = new Set();

  function resolve(route) {
    const value = String(route || '').trim();
    return ROUTES.aliases[value] || value;
  }

  function known(route) {
    return ROUTES.primary.indexOf(route) >= 0 || ROUTES.overlays.indexOf(route) >= 0;
  }

  function snapshot() {
    return { route: current, params: currentParams };
  }

  function notify() {
    const state = snapshot();
    listeners.forEach(function (listener) { listener(state); });
  }

  function go(route, options) {
    const next = resolve(route);
    if (!known(next)) return current;
    const opts = options || {};
    const previous = current;
    if (opts.reset) stack.length = 0;
    if (!opts.replace && next !== previous) {
      stack.push({ route: previous, params: currentParams });
    }
    current = next;
    currentParams = opts.params && typeof opts.params === 'object' ? opts.params : {};
    notify();
    return current;
  }

  function back(fallback) {
    const previous = stack.pop();
    if (previous) {
      current = previous.route;
      currentParams = previous.params || {};
    } else {
      current = resolve(fallback || 'home');
      currentParams = {};
    }
    notify();
    return current;
  }

  function replace(route, options) {
    return go(route, Object.assign({}, options || {}, { replace: true }));
  }

  function onChange(listener) {
    listeners.add(listener);
    return function () { listeners.delete(listener); };
  }

  const eventHandlers = new Map();

  function on(name, handler) {
    if (typeof handler !== 'function') return function () {};
    if (!eventHandlers.has(name)) eventHandlers.set(name, new Set());
    eventHandlers.get(name).add(handler);
    return function () { off(name, handler); };
  }

  function off(name, handler) {
    const set = eventHandlers.get(name);
    if (!set) return;
    if (handler) set.delete(handler);
    else set.clear();
    if (!set.size) eventHandlers.delete(name);
  }

  function emit(name, detail) {
    const set = eventHandlers.get(name);
    if (!set) return;
    set.forEach(function (handler) { handler(detail || {}); });
  }

  return {
    router: Object.freeze({
      ROUTES: ROUTES,
      go: go,
      back: back,
      replace: replace,
      current: function () { return current; },
      state: snapshot,
      onChange: onChange,
      resolve: resolve
    }),
    events: Object.freeze({ on: on, off: off, emit: emit })
  };
});
