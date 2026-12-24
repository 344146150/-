(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;
  const $ = function (id) { return document.getElementById(id); };

  let mounted = false;
  let renderedDate = null;
  let photoSeq = 0;
  let photoUrls = [];

  function esc(value) {
    return store.util.escapeHtml(value);
  }

  function servingsDomain() {
    return HCF.domain && HCF.domain.servings ? HCF.domain.servings : null;
  }

  function goalDomain() {
    return HCF.domain && HCF.domain.goal ? HCF.domain.goal : null;
  }

  function todayDate() {
    const domain = servingsDomain();
    return domain ? domain.localDate(new Date()) : store.util.localDate(new Date());
  }

  function todayLabel() {
    return store.util.localTodayLabel(new Date());
  }

  function findBatch(model, batchId) {
    if (!batchId || !model || !Array.isArray(model.batches)) return null;
    return model.batches.find(function (item) { return item.id === batchId; }) || null;
  }

  function sourceLabel(serving) {
    const domain = servingsDomain();
    if (domain && typeof domain.sourceLabel === 'function') return domain.sourceLabel(serving);
    if (serving.source === 'weight') return '重量换算';
    if (serving.source === 'manual') return '手动总热量';
    return '未填';
  }

  function servingDetail(serving) {
    const unfilled = serving.kcal === null || serving.kcal === undefined || serving.source === 'unfilled';
    if (unfilled) return Number.isSafeInteger(serving.weight) ? '重量 ' + decimal.format(serving.weight) + ' 克 · 未填' : '未填';
    if (serving.source === 'weight') {
      if (Number.isSafeInteger(serving.weight)) {
        return '重量 ' + decimal.format(serving.weight) + ' 克 · ' + decimal.format(serving.kcal) + ' 千卡 · ' + sourceLabel(serving);
      }
      return decimal.format(serving.kcal) + ' 千卡 · ' + sourceLabel(serving);
    }
    return '总热量 ' + decimal.format(serving.kcal) + ' 千卡 · ' + sourceLabel(serving);
  }

  function releasePhotoUrls() {
    if (HCF.files && typeof HCF.files.revokePhotoUrl === 'function') {
      photoUrls.forEach(function (url) { HCF.files.revokePhotoUrl(url); });
    }
    photoUrls = [];
  }

  function hydrateCovers() {
    if (typeof document === 'undefined' || !HCF.files || typeof HCF.files.getPhotoUrl !== 'function') return;
    releasePhotoUrls();
    const seq = ++photoSeq;
    const groups = new Map();
    document.querySelectorAll('#view-home [data-w3-cover-id]').forEach(function (node) {
      const photoId = node.dataset.w3CoverId;
      if (!photoId) return;
      if (!groups.has(photoId)) groups.set(photoId, []);
      groups.get(photoId).push(node);
    });
    groups.forEach(function (nodes, photoId) {
      HCF.files.getPhotoUrl(photoId).then(function (url) {
        if (!url) return;
        if (seq !== photoSeq) {
          HCF.files.revokePhotoUrl(url);
          return;
        }
        photoUrls.push(url);
        nodes.forEach(function (node) {
          if (!node.isConnected) return;
          const image = document.createElement('img');
          image.src = url;
          image.alt = '';
          image.setAttribute('aria-hidden', 'true');
          node.innerHTML = '';
          node.classList.remove('is-empty');
          node.appendChild(image);
        });
      }).catch(function () {});
    });
  }

  function servingRowHTML(serving, model) {
    const batch = findBatch(model, serving.batchId);
    const cover = batch && batch.coverPhotoId
      ? '<span class="w3-cover w3-cover-sm" data-w3-cover-id="' + esc(batch.coverPhotoId) + '"></span>'
      : '';
    const again = batch
      ? '<button type="button" class="w3-mini-btn" data-w3-serving-again="' + esc(serving.id) + '">再吃一份</button>'
      : '';
    return '<div class="w3-serving-row" data-w3-serving-id="' + esc(serving.id) + '">' +
      cover +
      '<div class="w3-row-main">' +
        '<strong>' + esc(serving.recipeName) + '</strong>' +
        '<span>' + esc(servingDetail(serving)) + '</span>' +
      '</div>' +
      '<div class="w3-row-actions">' + again +
        '<button type="button" class="w3-mini-btn is-danger" data-w3-serving-delete="' + esc(serving.id) + '" aria-label="删除 ' + esc(serving.recipeName) + ' 的食用记录">删除</button>' +
      '</div>' +
    '</div>';
  }

  function batchStripHTML(model) {
    const batches = (model.batches || []).slice().sort(function (left, right) {
      const leftKey = String(left.cookedAt || left.date || '');
      const rightKey = String(right.cookedAt || right.date || '');
      return leftKey < rightKey ? 1 : leftKey > rightKey ? -1 : 0;
    }).slice(0, 4);
    if (!batches.length) return '<p class="w3-empty-line">最近还没有做饭批次，做好一顿饭就会出现在这里。</p>';
    return '<div class="w3-batch-strip">' + batches.map(function (batch) {
      const cover = batch.coverPhotoId
        ? '<span class="w3-cover w3-cover-batch" data-w3-cover-id="' + esc(batch.coverPhotoId) + '"></span>'
        : '<span class="w3-cover w3-cover-batch is-empty" aria-hidden="true"></span>';
      return '<button type="button" class="w3-batch-mini" data-w3-batch-open="' + esc(batch.id) + '">' +
        cover +
        '<span class="w3-batch-meta"><strong>' + esc(batch.recipeName || '未命名菜品') + '</strong><small>' + esc(batch.date || '') + '</small></span>' +
      '</button>';
    }).join('') + '</div>';
  }

  function renderSlot(host, context) {
    if (typeof document === 'undefined') return '';
    const model = (context && context.model) || store.get();
    const date = todayDate();
    const label = todayLabel();
    renderedDate = date;
    const domain = servingsDomain();
    const goalApi = goalDomain();
    const items = domain ? domain.servingsOn(model, date) : [];
    const known = domain ? domain.knownKcal(model, date) : 0;
    const unfilled = domain ? domain.unfilledCount(model, date) : 0;
    const goalState = goalApi ? goalApi.evaluate(model, date, known, date) : { applies: false };
    const goalInfo = goalApi ? goalApi.getGoal(model) : { enabled: false, kcal: null };

    let goalHtml;
    if (goalState.applies) {
      if (goalState.excess !== null) {
        goalHtml = '<span class="w3-goal-pill is-over">目标 ' + decimal.format(goalState.target) + ' 千卡 · 已超出 ' + decimal.format(goalState.excess) + ' 千卡</span>';
      } else {
        goalHtml = '<span class="w3-goal-pill">目标 ' + decimal.format(goalState.target) + ' 千卡 · 剩余 ' + decimal.format(goalState.remaining) + ' 千卡</span>';
      }
    } else {
      goalHtml = '<span class="w3-goal-pill is-off">' + (goalInfo.enabled ? '今日目标未生效' : '目标未开启') + '</span>';
    }

    let unfilledNote = '';
    if (unfilled > 0) {
      unfilledNote = '<p class="w3-unfilled-note" id="w3TodayUnfilled">' +
        (goalState.applies
          ? '另有 ' + unfilled + ' 条未填，剩余按已知热量计算'
          : '另有 ' + unfilled + ' 条未填') +
      '</p>';
    }

    const listHtml = items.length
      ? '<div class="w3-today-list">' + items.map(function (serving) { return servingRowHTML(serving, model); }).join('') + '</div>'
      : '<p class="w3-empty-line">今天还没有食用记录</p>';

    const html = '<section class="w3-today-card" aria-label="今日状态">' +
      '<div class="w3-today-head">' +
        '<div class="w3-today-summary">' +
          '<span class="w3-kicker">今日状态 · ' + esc(label) + '</span>' +
          '<div class="w3-today-kcal" id="w3TodayKcal">今日摄入 <strong>' + decimal.format(known) + '</strong> 千卡</div>' +
        '</div>' +
        '<div class="w3-today-actions">' +
          '<button type="button" class="w3-pill-btn" data-w3-open-goal>设置目标</button>' +
          '<button type="button" class="w3-pill-btn" data-w3-open-history>全部历史</button>' +
        '</div>' +
      '</div>' +
      '<div class="w3-today-goal" id="w3TodayGoal">' + goalHtml + '</div>' +
      unfilledNote +
      '<div class="w3-section-title"><span>今天的食用记录</span><small>' + items.length + ' 条</small></div>' +
      listHtml +
      '<div class="w3-section-title"><span>最近做饭批次</span></div>' +
      batchStripHTML(model) +
      '</section>';

    setTimeout(hydrateCovers, 0);
    return html;
  }

  function checkDate() {
    const current = todayDate();
    if (current === renderedDate) return false;
    const changed = renderedDate !== null;
    renderedDate = current;
    if (!changed) return false;
    if (HCF.app && typeof HCF.app.refresh === 'function') HCF.app.refresh();
    else if (HCF.slots) HCF.slots.renderAll(HCF.app && typeof HCF.app.context === 'function' ? HCF.app.context() : undefined);
    return true;
  }

  function handleClick(event) {
    const deleteButton = event.target.closest('[data-w3-serving-delete]');
    if (deleteButton) {
      HCF.events.emit('serving:delete', { servingId: deleteButton.dataset.w3ServingDelete });
      return;
    }
    const againButton = event.target.closest('[data-w3-serving-again]');
    if (againButton) {
      const serving = (store.get().servings || []).find(function (item) {
        return item.id === againButton.dataset.w3ServingAgain;
      });
      const batch = serving ? findBatch(store.get(), serving.batchId) : null;
      if (!batch) {
        HCF.app.toast('原做饭批次已删除，无法再吃一份');
        return;
      }
      HCF.events.emit('serving:open', { batchId: batch.id, date: todayDate() });
      return;
    }
    const batchButton = event.target.closest('[data-w3-batch-open]');
    if (batchButton) {
      HCF.events.emit('batch:open', { batchId: batchButton.dataset.w3BatchOpen });
      return;
    }
    if (event.target.closest('[data-w3-open-goal]')) {
      HCF.events.emit('goal:open', {});
      return;
    }
    if (event.target.closest('[data-w3-open-history]')) {
      HCF.router.go('me');
      setTimeout(function () {
        const historySlot = document.querySelector('[data-slot="me.history"]');
        if (historySlot && typeof historySlot.scrollIntoView === 'function') {
          historySlot.scrollIntoView({ block: 'start', behavior: 'smooth' });
        }
      }, 60);
    }
  }

  function mount() {
    if (mounted || typeof document === 'undefined') return;
    const view = $('view-home');
    if (view) view.addEventListener('click', handleClick);
    setInterval(checkDate, 15000);
    document.addEventListener('visibilitychange', checkDate);
    mounted = true;
  }

  function render(context) {
    if (typeof document === 'undefined') return;
    renderedDate = context && context.today && context.today.date ? context.today.date : todayDate();
  }

  if (HCF.slots) {
    HCF.slots.register('home.today', renderSlot, { owner: 'W3', priority: 0 });
  }

  HCF.registerModule('views.today', {
    owner: 'W3',
    ready: true,
    mount: mount,
    render: render,
    renderSlot: renderSlot,
    todayDate: todayDate,
    checkDate: checkDate,
    getRenderedDate: function () { return renderedDate; }
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
