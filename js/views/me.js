(function (HCF) {
  'use strict';
  const {store} = HCF;
  const {escapeHtml:esc, localDate, newId} = store.util;
  const host = document.getElementById('meChecklist');

  function render() {
    const today = localDate();
    const plans = store.get().prefs.plans.filter(p => !p.completed || p.completed === today)
      .sort((a,b) => Number(!!a.completed) - Number(!!b.completed));
    const old = new Map([...host.children].map(row => [row.dataset.plan,{
      top:row.getBoundingClientRect().top,done:row.classList.contains('is-done')
    }]));
    host.innerHTML = plans.map(p => {
      const id = esc(p.id), name = esc(p.name);
      return `<div class="list-card${p.completed ? ' is-done' : ''}" data-plan="${id}">
        <label class="round-check"><input type="checkbox" aria-label="完成 ${name}" data-me-check="${id}" ${p.completed ? 'checked' : ''}><span></span></label>
        <div class="list-main"><div class="list-title">${name}</div></div>
        <button type="button" class="text-btn" data-remove-plan="${id}" aria-label="删除 ${name}">删除</button></div>`;
    }).join('') || '<p class="plan-empty">还没有计划，记下今天要做的第一步吧。</p>';
    if (!host.offsetHeight || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const row of host.children) {
      const prev = old.get(row.dataset.plan);
      if (!prev) continue;
      const delta = prev.top - row.getBoundingClientRect().top;
      if (Math.abs(delta)>1 || prev.done !== row.classList.contains('is-done'))
        row.animate([{transform:'translateY('+delta+'px) scale('+(prev.done ? .955 : 1)+')',opacity:prev.done ? .62 : 1},{}],
        {duration:330,easing:'cubic-bezier(.22,1,.36,1)'});
    }
  }

  function save(plans) {
    const model = store.get();
    if (store.commitMeal({...model,prefs:{...model.prefs,plans}})) return true;
    render();
    HCF.app.toast('保存失败，请检查存储空间');
    return false;
  }

  function mount() {
    document.getElementById('addPlan').onclick = () => {
      const dialog = HCF.app.sheet('添加步骤', '<form id="planForm"><label>今天要做什么？' +
        '<input maxlength="120" required autocomplete="off" placeholder="例如，提前腌好鸡翅"></label>' +
        '<button class="primary-btn">加入今日计划</button></form>');
      const input = dialog.querySelector('input');
      input.focus();
      dialog.querySelector('form').onsubmit = e => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) { input.value = ''; input.reportValidity(); return; }
        if (save([...store.get().prefs.plans,{id:newId('plan'),name,completed:''}])) dialog.close();
      };
    };
    host.onchange = e => {
      const id = e.target.dataset.meCheck;
      if (!id) return;
      const completed = e.target.checked ? localDate() : '';
      const plans = store.get().prefs.plans.map(p => p.id === id ? {...p,completed} : p);
      if (completed) plans.push(...plans.splice(plans.findIndex(p => p.id === id),1));
      save(plans);
    };
    host.onclick = e => {
      const id = e.target.dataset.removePlan;
      if (id) save(store.get().prefs.plans.filter(p => p.id !== id));
    };
  }

  HCF.registerModule('views.me',{mount,render});
})(window.HCF);
