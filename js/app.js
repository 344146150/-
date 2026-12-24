(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const router = HCF.router;
  const events = HCF.events;
  const slots = HCF.slots;
  const $ = function (id) { return document.getElementById(id); };

  let activeSheet = null;
  let lastPrimary = 'home';
  let toastTimer = null;

  function toast(message) {
    if (typeof document === 'undefined') return;
    const element = $('toast');
    if (!element) return;
    element.textContent = String(message || '');
    element.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { element.classList.remove('show'); }, 1800);
  }

  function sheet(title, content) {
    const dialog = document.createElement('dialog');
    dialog.className = 'cook-sheet';
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = `<section><header><h3>${store.util.escapeHtml(title)}</h3>
      <button class="text-btn" data-dismiss>关闭</button></header>${content}</section>`;
    $('appShell').append(dialog);
    dialog.addEventListener('click', e => {
      if (e.target === dialog || e.target.closest('[data-dismiss]')) dialog.close();
    });
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    dialog.showModal();
    return dialog;
  }

  function openSheet(id) {
    if (typeof document === 'undefined') return;
    closeSheets();
    activeSheet = id;
    if ($('sheetMask')) $('sheetMask').classList.add('open');
    const sheet = $(id);
    if (sheet) {
      sheet.classList.add('open');
      sheet.setAttribute('aria-hidden', 'false');
    }
  }

  function closeSheets() {
    if (typeof document === 'undefined') return;
    const mask = $('sheetMask');
    if (mask) mask.classList.remove('open');
    ['writeSheet', 'stockSheet'].forEach(function (id) {
      const sheet = $(id);
      if (!sheet) return;
      sheet.classList.remove('open');
      sheet.setAttribute('aria-hidden', 'true');
    });
    activeSheet = null;
  }

  function context() {
    const state = router.state();
    return {
      model: store.get(),
      route: state.route,
      params: state.params,
      today: { date: store.util.localDate(new Date()), label: store.util.localTodayLabel(new Date()) }
    };
  }

  function renderViews() {
    Object.keys(HCF.views || {}).forEach(function (name) {
      const view = HCF.views[name];
      if (view && typeof view.render === 'function') view.render(context());
    });
  }

  function renderSlots() {
    slots.renderAll(context());
  }

  function refresh() {
    if (typeof document === 'undefined') return;
    renderViews();
    renderSlots();
  }

  function setActiveRoute(route) {
    const primary = router.ROUTES.primary.indexOf(route) >= 0;
    if (primary) lastPrimary = route;
    document.querySelectorAll('.view').forEach(function (view) {
      view.classList.toggle('active', view.id === 'view-' + lastPrimary);
    });
    document.querySelectorAll('.nav-btn[data-route]').forEach(function (button) {
      button.classList.toggle('active', button.dataset.route === lastPrimary);
    });
    if ($('appShell')) $('appShell').dataset.tab = lastPrimary;
  }

  function handleRoute(state) {
    const route = state.route;
    setActiveRoute(route);
    if (HCF.views.search) {
      if (route === 'search') HCF.views.search.open();
      else HCF.views.search.close();
    }
    if (route === 'recipes') {
      if (HCF.views.recipes) HCF.views.recipes.openFromRoute(state.params);
    } else if (activeSheet === 'writeSheet') {
      closeSheets();
    }
    if (activeSheet === 'stockSheet' && route !== 'pantry') closeSheets();
    refresh();
  }

  function mountViews() {
    Object.keys(HCF.views || {}).forEach(function (name) {
      const view = HCF.views[name];
      if (view && typeof view.mount === 'function') view.mount(context());
    });
  }

  function handleDocumentClick(event) {
    if (event.target.matches('[data-pad]')) return HCF.views.keypad.open(event.target);
    if (event.target.matches('[data-units]')) return HCF.views.wheel.chooseUnit(event.target);
    const routeButton = event.target.closest('[data-route]');
    if (routeButton) {
      event.preventDefault();
      router.go(routeButton.dataset.route);
      return;
    }
    if (event.target.closest('#writeFab')) {
      router.go('recipes');
    }
  }

  function handleSheetMask() {
    if (router.current() === 'recipes') router.back('home');
    else closeSheets();
  }

  function handleEscape() {
    if (router.current() === 'search') {
      router.back('home');
      return;
    }
    if (router.current() === 'recipes' && activeSheet === 'writeSheet') {
      router.back('home');
      return;
    }
    if (HCF.views.home && typeof HCF.views.home.closeOpenDish === 'function' && HCF.views.home.closeOpenDish()) {
      return;
    }
    closeSheets();
  }

  function installZoomLock() {
    if (typeof document === 'undefined' || document.documentElement.dataset.zoomLocked === '1') return;
    document.documentElement.dataset.zoomLocked = '1';
    const block = function (event) { event.preventDefault(); };
    document.addEventListener('gesturestart', block, { passive: false });
    document.addEventListener('gesturechange', block, { passive: false });
    document.addEventListener('dblclick', block, { passive: false });
    document.addEventListener('touchstart', function (event) {
      if (event.touches && event.touches.length > 1) event.preventDefault();
    }, { passive: false });
    document.addEventListener('touchmove', function (event) {
      if (event.touches && event.touches.length > 1) event.preventDefault();
    }, { passive: false });
    document.addEventListener('wheel', function (event) {
      if (event.ctrlKey) event.preventDefault();
    }, { passive: false });
  }

  function boot() {
    if (typeof document === 'undefined') return;
    installZoomLock();
    store.load();
    store.save();
    mountViews();
    if ($('sheetMask')) $('sheetMask').addEventListener('click', handleSheetMask);
    document.addEventListener('click', handleDocumentClick);
    document.addEventListener('keydown', function (event) {
      if (event.target.matches?.('[data-units],[data-pad]') && ['Enter',' '].includes(event.key)) {
        event.preventDefault();
        event.target.click();
        return;
      }
      if (event.key !== 'Escape') return;
      const dialogs = document.querySelectorAll('dialog[open]');
      if (dialogs.length) {
        event.preventDefault();
        event.stopImmediatePropagation();
        dialogs[dialogs.length - 1].close();
      } else handleEscape();
    }, true);
    store.subscribe(function () { refresh(); });
    router.onChange(handleRoute);
    events.on('ui:toast', function (detail) { toast(detail && detail.message ? detail.message : detail); });
    handleRoute(router.state());
  }

  HCF.registerModule('app', {
    owner: 'W0',
    boot: boot,
    refresh: refresh,
    toast: toast,
    sheet,
    openSheet: openSheet,
    closeSheets: closeSheets,
    context: context
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof globalThis !== 'undefined' ? globalThis : this);
