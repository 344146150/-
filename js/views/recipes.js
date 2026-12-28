(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;
  const $ = function (id) { return document.getElementById(id); };

  let editingRecipeId = null;
  let draft = null;
  let formReady = false;

  function esc(value) {
    return store.util.escapeHtml(value);
  }

  function ensureWriteForm() {
    if (formReady || typeof document === 'undefined') return;
    const form = $('writeForm');
    if (!form) return;
    form.noValidate = true;
    form.addEventListener('submit', saveRecipe);
    if ($('addRecipeRow')) $('addRecipeRow').addEventListener('click', function () {
      const pending = [...$('recipeRows').children].find(row =>
        !row.querySelector('.recipe-name').dataset.stockId || !row.querySelector('.recipe-amount').value);
      if (pending) {
        const field = pending.querySelector('.recipe-name');
        if (!field.dataset.stockId) field.focus();
        else pending.querySelector('.recipe-amount').click();
        return;
      }
      addRecipeRow();
      $('recipeRows').lastElementChild.querySelector('.recipe-name').focus();
    });
    if ($('recipeGoGarden')) $('recipeGoGarden').addEventListener('click', function () {
      draft = collectDraft();
      HCF.app.closeSheets();
      HCF.router.go('pantry');
    });
    if ($('closeSheetBtn')) $('closeSheetBtn').addEventListener('click', function () {
      if (HCF.router.current() === 'recipes') HCF.router.back('home');
      else HCF.app.closeSheets();
    });
    formReady = true;
  }

  function showHint(message, isError) {
    const hint = $('recipeHint');
    if (!hint) return;
    hint.textContent = message || '';
    hint.classList.toggle('is-error', Boolean(isError));
  }

  function renderHint() {
    showHint(editingRecipeId ? '修改菜谱不会再次扣库存。' :
      '保存时扣库存，首次做饭只扣超出部分。常备食材不扣。', false);
  }

  function addRecipeRow(value) {
    ensureWriteForm();
    const rows = $('recipeRows');
    if (!rows) return;
    const row = document.createElement('div');
    row.className = 'recipe-row w1-recipe-row';
    row.innerHTML = `<input class="recipe-name" data-food data-garden aria-label="原料名称" placeholder="搜索小菜园" autocomplete="off">
      <button class="recipe-remove" type="button" aria-label="移除此原料">×</button>
      <div class="garden-amount" hidden>
        <input class="recipe-amount" type="number" min="0.001" step="0.001" readonly inputmode="none" data-pad="原料用量" aria-label="原料用量" placeholder="填用量">
        <span></span><small aria-live="polite"></small>
      </div>`;
    const nameInput = row.querySelector('.recipe-name');
    const panel = row.querySelector('.garden-amount');
    const amount = panel.querySelector('input');
    const note = panel.querySelector('small');
    function preview() {
      const stock = store.get().pantry.find(item => item.id === nameInput.dataset.stockId);
      if (!stock) return;
      const used = amount.value ? decimal.parse(amount.value) : 0;
      const left = stock.amount - (editingRecipeId ? 0 : used);
      note.classList.toggle('is-error', !stock.staple && left < 0);
      note.textContent = stock.staple ? '常备 · 不扣库存' :
        '现有 ' + decimal.format(stock.amount) + stock.unit +
        (left < 0 ? ' · 库存不足' : used && !editingRecipeId ? ' · 余 ' + decimal.format(left) + stock.unit : '');
    }
    function pick(stock) {
      if (!stock) return;
      nameInput.dataset.stockId = stock.id;
      amount.dataset.ingName = stock.name;
      amount.dataset.ingUnit = stock.unit;
      panel.querySelector('span').textContent = stock.unit;
      panel.hidden = false;
      preview();
      renderHint();
    }
    amount.addEventListener('input', preview);
    nameInput.addEventListener('input', () => {
      delete nameInput.dataset.stockId;
      amount.value = '';
      panel.hidden = true;
    });
    nameInput.addEventListener('gardenpick', () => {
      const stock = store.get().pantry.find(item => item.name === nameInput.value);
      if (nameInput.dataset.stockId !== stock?.id) amount.value = '';
      pick(stock);
      if (!panel.hidden) amount.click();
    });
    if (value) {
      nameInput.value = value.name || '';
      amount.value = value.amountText || (value.amount ? decimal.format(value.amount) : '');
      pick(store.get().pantry.find(item => item.name === value.name &&
        (value.stockId === undefined || item.id === value.stockId) && item.unit === value.unit));
    }
    row.querySelector('.recipe-remove').addEventListener('click', function () { row.remove(); });
    rows.appendChild(row);
  }

  function applyFields(fields) {
    const form = $('writeForm');
    if (!form || !fields) return;
    if (fields.portion !== undefined) form.elements.portion.value = fields.portion;
    if (fields.name !== undefined) form.elements.name.value = fields.name;
    if (fields.cat !== undefined && form.elements.cat) form.elements.cat.value = fields.cat;
    if (fields.kcalPer100g !== undefined) form.elements.kcalPer100g.value = fields.kcalPer100g;
  }

  function openSheet(recipeId) {
    ensureWriteForm();
    const model = store.get();
    const recipe = recipeId ? store.util.findRecipe(model, recipeId) : null;
    editingRecipeId = recipe ? recipe.id : null;
    const form = $('writeForm');
    if (!form) return;
    form.reset();
    form.elements.cat.value = 'hot';
    if ($('writeTitle')) $('writeTitle').textContent = recipe ? '编辑菜谱' : '写一道新菜';
    if ($('recipeRows')) $('recipeRows').innerHTML = '';
    const matchingDraft = draft && draft.recipeId === editingRecipeId ? draft : null;
    if (recipe) {
      applyFields({
        name: recipe.name,
        cat: recipe.category,
        portion: recipe.portion ? decimal.format(recipe.portion) : '',
        kcalPer100g: recipe.kcalPer100g === null ? '' : decimal.format(recipe.kcalPer100g)
      });
    }
    if (!matchingDraft) HCF.views.thumbnail.picker(form.querySelector('.thumb-field'),recipe);
    if (matchingDraft) {
      applyFields(matchingDraft.fields || {});
      (matchingDraft.rows || []).forEach(function (row) { addRecipeRow(row); });
      draft = null;
    } else if (recipe && recipe.ingredients && recipe.ingredients.length) {
      recipe.ingredients.forEach(function (item) { addRecipeRow(item); });
    }
    if (!$('recipeRows') || !$('recipeRows').children.length) addRecipeRow();
    HCF.views.fields.category(form.elements.cat, form.elements.cat.value || 'hot');
    renderHint();
    HCF.app.openSheet('writeSheet');
  }

  function collectFormInput() {
    const form = $('writeForm');
    return {
      name: form.elements.name.value,
      category: form.elements.cat.value,
      portionText: form.elements.portion.value,
      kcalText: form.elements.kcalPer100g.value,
      ingredients: Array.from($('recipeRows').querySelectorAll('.recipe-row')).map(function (row) {
        return {
          name: row.querySelector('.recipe-name').value,
          stockId: row.querySelector('.recipe-name').dataset.stockId || '',
          unit: row.querySelector('.recipe-amount').dataset.ingUnit,
          amountText: row.querySelector('.recipe-amount').value
        };
      })
    };
  }

  function collectDraft() {
    const form = $('writeForm');
    return {
      recipeId: editingRecipeId,
      fields: {
        name: form.elements.name.value,
        cat: form.elements.cat.value,
        portion: form.elements.portion.value,
        kcalPer100g: form.elements.kcalPer100g.value
      },
      rows: collectFormInput().ingredients
    };
  }

  async function saveRecipe(event) {
    event.preventDefault();
    const input = collectFormInput();
    const id = editingRecipeId;
    const result = await HCF.views.thumbnail.save(event.target,model => HCF.domain.recipes.saveFromGarden(model,input,id));
    if (!result) return;
    if (!result.ok) {
      showHint(result.error, true);
      HCF.app.toast(result.error);
      return;
    }
    const target = result.item;
    editingRecipeId = null;
    draft = null;
    HCF.app.closeSheets();
    HCF.router.go('home', { replace: true });
    setTimeout(function () {
      if (HCF.router.current() === 'home' && HCF.views.home) HCF.views.home.jumpToRecipe(target.id,true);
    }, 50);
    HCF.app.toast(result.created ? '已收进手账菜单' : '配方已更新');
  }

  function resumeDraft() {
    if (!draft) return;
    openSheet(draft.recipeId);
  }

  function openFromRoute(params) {
    const state = params || {};
    openSheet(state.recipeId || null);
  }

  function render() {
    if (typeof document === 'undefined') return;
    ensureWriteForm();
  }

  function mount() {
    ensureWriteForm();
  }

  HCF.registerModule('views.recipes', {
    owner: 'W1',
    mount: mount,
    render: render,
    open: openSheet,
    openFromRoute: openFromRoute,
    resumeDraft: resumeDraft
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
