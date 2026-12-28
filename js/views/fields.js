(function (HCF) {
  'use strict';
  const home = HCF.views.home;
  const choices = home.categories.slice(1);

  function label(value) {
    const item = choices.find(c => c.id === value) || choices[0];
    return home.categoryArt(item.icon) + item.name + '<span aria-hidden="true">⌄</span>';
  }

  function category(button, value) {
    button.value = value;
    button.innerHTML = label(value);
  }

  function choose(button) {
    const dialog = HCF.app.sheet('选择分类', '<div class="category-grid">' +
      choices.map(c => '<button type="button" aria-pressed="' + (button.value === c.id) +
        '" data-choice="' + c.id + '">' + home.categoryArt(c.icon) + c.name + '</button>').join('') + '</div>');
    dialog.querySelector('.category-grid').onclick = e => {
      const item = e.target.closest('[data-choice]');
      if (!item) return;
      category(button, item.dataset.choice);
      dialog.close();
    };
  }

  function mount() {
    const strip = document.createElement('div');
    strip.className = 'food-hints';
    let field;
    function reveal() {
      if (!strip.isConnected) return;
      requestAnimationFrame(() => {
        if (strip.isConnected && document.activeElement === field)
          strip.scrollIntoView({block:'nearest',inline:'nearest'});
      });
    }
    window.addEventListener('resize', reveal);
    function suggest(input) {
      field = input;
      const model = HCF.store.get();
      const names = new Set(HCF.domain.pantry.listNames(model));
      const garden = field.hasAttribute('data-garden');
      if (!garden) for (const recipe of model.recipes) for (const item of recipe.ingredients) names.add(item.name);
      const q = field.value.trim().toLowerCase();
      const used = new Set([...field.closest('form').querySelectorAll('[data-food]')].filter(el => !garden || el !== field && el.dataset.stockId).map(el => el.value.trim()));
      for (const name of field.excludedFoods || []) used.add(name);
      strip.replaceChildren();
      for (const name of names) {
        if (!name || used.has(name) || !name.toLowerCase().includes(q)) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = name;
        strip.append(button);
      }
      if (!strip.childElementCount) {
        if (!garden) return strip.remove();
        strip.textContent = q ? '没有可选的匹配食材，请先去小菜园添加' : '暂无可选食材，请先去小菜园添加';
      }
      const row = field.closest('.recipe-row,.prep-row');
      if (row) row.append(strip);
      else field.after(strip);
      strip.scrollLeft = 0;
      reveal();
    }
    strip.onpointerdown = e => e.preventDefault();
    strip.onclick = e => {
      const choice = e.target.closest('button');
      if (!choice) return;
      field.value = choice.textContent;
      if (field.hasAttribute('data-garden')) {
        strip.remove();
        field.dispatchEvent(new Event('gardenpick'));
        return;
      }
      field.dispatchEvent(new Event('input', {bubbles:true}));
      field.dispatchEvent(new Event('change', {bubbles:true}));
      field.focus();
      strip.remove();
    };
    document.addEventListener('click', e => {
      const button = e.target.closest('.category-field');
      if (button) choose(button);
    });
    for (const type of ['input','focusin']) {
      document.addEventListener(type, e => {
        if (e.target.matches('[data-food]') && !e.isComposing) suggest(e.target);
      });
    }
    document.addEventListener('focusout', e => {
      if (e.target === field || strip.contains(e.target)) {
        if (!strip.contains(e.relatedTarget)) strip.remove();
      }
    });
  }
  HCF.registerModule('views.fields', {mount, category, label});
})(window.HCF);
