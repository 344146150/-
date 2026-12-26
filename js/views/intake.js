(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;

  function esc(value) {
    return store.util.escapeHtml(value);
  }

  function formatDate(dateText) {
    const parts = String(dateText || '').split('-');
    if (parts.length !== 3) return dateText;
    return parts[0] + '年' + Number(parts[1]) + '月' + Number(parts[2]) + '日';
  }

  function dayTotal(day) {
    const known = day.meals.filter(m => Number.isSafeInteger(m.kcal)).length;
    if (!known) return '未记录热量';
    return (known < day.count ? '已计 ' : '') + decimal.format(day.total) + ' kcal';
  }

  function ingredientRow(row = {}) {
    return `<div class="meal-row">
      <input name="ingredient" maxlength="200" aria-label="原料" placeholder="原料" value="${esc(row.name || '')}">
      <input name="amount" readonly inputmode="none" data-pad="原料用量" aria-label="用量" placeholder="用量"
        value="${row.amount == null ? '' : decimal.format(row.amount)}">
      <input name="measure" readonly maxlength="64" data-units aria-label="单位" value="${esc(row.unit || '克')}">
      <button type="button" class="text-btn" aria-label="移除原料" data-drop>×</button></div>`;
  }

  function editEntry(id) {
    const meal = store.get().meals.find(m => m.id === id);
    if (!meal) return;
    const dialog = HCF.app.sheet('编辑饮食记录', `<form class="meal-edit">
      <label>菜名<input name="dish" required maxlength="120" value="${esc(meal.recipeName)}"></label>
      <div class="form-row"><label>日期<input name="date" type="date" required value="${esc(meal.date)}"></label>
      <label>时间<input name="time" type="time" required value="${esc(meal.cookedAt.slice(11,16))}"></label></div>
      <label>整道菜热量 · kcal<input name="kcal" readonly inputmode="none" data-pad="本次热量"
        placeholder="未记录" value="${meal.kcal == null ? '' : decimal.format(meal.kcal)}"></label>
      <div class="meal-row-head">原材料用量<button class="text-btn" type="button" data-add-row>＋ 添加原料</button></div>
      <div class="meal-rows">${meal.ingredients.map(ingredientRow).join('')}</div>
      <small>更正记录不会重复扣库存。修改用量后，可在上方一并更正热量。</small>
      <p role="alert" hidden></p><button class="primary-btn">保存修改</button></form>`);
    const form = dialog.querySelector('form');
    const rows = form.querySelector('.meal-rows');
    form.querySelector('[data-add-row]').onclick = () => {
      rows.insertAdjacentHTML('beforeend',ingredientRow());
      rows.lastElementChild.querySelector('input').focus();
    };
    rows.onclick = e => {
      if (e.target.closest('[data-drop]')) e.target.closest('.meal-row').remove();
    };
    form.onsubmit = e => {
      e.preventDefault();
      const next = store.util.clone(store.get());
      const input = Object.fromEntries(new FormData(form));
      input.rows = [...rows.children].map(el => ({
        name:el.querySelector('[name=ingredient]').value, amount:el.querySelector('[name=amount]').value,
        unit:el.querySelector('[name=measure]').value
      }));
      const result = HCF.domain.intake.editMeal(next,meal,input);
      if (result.ok && store.commitMeal(next)) return dialog.close();
      const warning = form.querySelector('[role=alert]');
      warning.textContent = result.error || '保存失败，请检查存储空间';
      warning.hidden = false;
    };
  }

  function diaryContent() {
    const days = HCF.domain.intake.history(store.get(),true);
    const today = store.util.localDate();
    const list = days.map(day => {
      const entries = day.meals.slice().reverse().map(meal => {
        const time = meal.cookedAt?.slice(11,16) || '';
        const calories = meal.kcal == null ? '未记录热量' : decimal.format(HCF.domain.intake.personal(meal)) + ' kcal' + (meal.share ? ' · '+meal.share+'%' : '');
        return '<button class="meal-entry" data-meal="' + esc(meal.id) + '"><time>' + esc(time) + '</time><strong>' + esc(meal.recipeName) +
          '</strong><span>' + calories + '</span><b>编辑</b></button>';
      }).join('');
      return '<article><h4>' + (day.date === today ? '今天 · ' : '') + esc(formatDate(day.date)) +
        '<small>' + day.count + ' 道 · ' + dayTotal(day) + '</small></h4>' + entries + '</article>';
    }).join('');
    return list || '<p class="intake-empty">在做饭页确认吃完后，就能在这里查看每一餐。</p>';
  }

  function showDiary() {
    const dialog = HCF.app.sheet('每日吃了什么', '<div class="diary-days">' + diaryContent() + '</div>');
    const days = dialog.querySelector('.diary-days');
    days.onclick = e => {
      const entry = e.target.closest('[data-meal]');
      if (entry) editEntry(entry.dataset.meal);
    };
    const off = store.subscribe(() => { days.innerHTML = diaryContent(); });
    dialog.addEventListener('close', off, {once:true});
  }

  function renderSlot(host, context) {
    if (typeof document === 'undefined') return '';
    const model = context?.model || store.get();
    const today = store.util.localDate();
    const days = HCF.domain.intake.history(model,true);
    const latest = days[0];
    const current = days.find(day => day.date === today);
    const missing = current?.meals.filter(m => m.kcal == null).length || 0;
    const summary = latest ? (latest.date === today ? '今天' : formatDate(latest.date)) + ' · ' +
      latest.count + ' 道 · ' + dayTotal(latest) : '做饭后确认吃完，菜名就会记在这里';
    return '<section class="intake-card" aria-label="饮食记录">' +
      '<div class="intake-today"><span class="intake-kicker">今日已记录热量</span>' +
        '<div class="intake-today-value"><strong data-today-kcal>' +
          (missing && missing === current.count ? '—' : decimal.format(current?.total || 0)) + '</strong> <span>kcal</span></div>' +
        '<p>' + esc(formatDate(today)) + (missing ? ' · 另有 ' + missing + ' 道未记录热量' : '') + '</p></div>' +
      '<button type="button" class="intake-history" data-diary aria-haspopup="dialog">' +
        '<span class="intake-history-head"><strong>每日吃了什么</strong><span>全部记录 ›</span></span>' +
        (latest ? '<b>' + esc(latest.meals.map(m=>m.recipeName).join('、')) + '</b>' : '') +
        '<small>' + summary + '</small></button></section>';
  }

  function mount() {
    document.addEventListener('click', e => {
      if (e.target.closest('[data-diary]')) showDiary();
    });
  }

  if (HCF.slots) {
    HCF.slots.register('me.intake', renderSlot, { owner: 'W7', priority: 0 });
  }

  HCF.registerModule('views.intake', {
    owner: 'W7',
    ready: true,
    mount,
    renderSlot: renderSlot
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
